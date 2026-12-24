"""VeriChain ID - Blockchain-based Digital Identity & Document Verification System (FastAPI backend)."""
import csv, io, json, re, secrets, time, datetime as dt
from fastapi import FastAPI, HTTPException, Request, UploadFile, File, Form, Depends
from fastapi.responses import FileResponse, JSONResponse, Response, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from . import cryptoutil as cu, docs
from .auth import make_token, read_token, bearer, RateLimiter
from .config import *
from .db import DB
from .ledger import Ledger, LedgerError, tx_message, tx_id

db = DB()
ledger = Ledger(db)
app = FastAPI(title="VeriChain ID API", version="1.0.0")
login_limiter = RateLimiter(10, 60)
now = lambda: int(time.time())
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def log(actor, action, ref="", detail=""):
    db.execute("INSERT INTO audit_logs(ts,actor,action,ref,detail) VALUES(?,?,?,?,?)", (now(), actor, action, ref, detail))


# ---------- bootstrap: platform administrator ----------
if not db.one("SELECT 1 FROM users WHERE role='admin'"):
    db.execute("INSERT INTO users(email,name,pw_hash,role,created_at) VALUES(?,?,?,?,?)",
               (ADMIN_EMAIL, "Platform Administrator", cu.hash_password(ADMIN_PASSWORD), "admin", now()))


def user_or_none(request: Request):
    uid = read_token(bearer(request))
    return db.one("SELECT * FROM users WHERE id=?", (uid,)) if uid else None


def need_user(request: Request):
    u = user_or_none(request)
    if not u:
        raise HTTPException(401, "Please sign in to continue.")
    return u


def need_role(*roles):
    def dep(request: Request):
        u = need_user(request)
        if u["role"] not in roles:
            raise HTTPException(403, "Your role does not allow this action.")
        return u
    return dep


def institution_of(u):
    return db.one("SELECT * FROM institutions WHERE user_id=?", (u["id"],))


def user_json(u):
    inst = institution_of(u) if u["role"] == "issuer" else None
    return {"id": u["id"], "email": u["email"], "name": u["name"], "role": u["role"], "did": u["did"], "pub": u["pub"],
            "institution": ({"name": inst["name"], "status": inst["status"], "registrationRef": inst["registration_ref"]} if inst else None)}


# ---------- generic helpers ----------
def chain_record(cid):
    c = ledger.state.credentials.get(cid)
    if not c:
        return None
    iss = ledger.state.issuers.get(c["issuer"], {})
    return {**c, "issuerName": iss.get("name", ""), "issuerActive": bool(iss.get("active"))}


def status_of(rec):
    if not ledger.healthy:
        return "unavailable"
    if not rec:
        return "unknown"
    if rec["revoked"]:
        return "revoked"
    if rec.get("expiresAt") and rec["expiresAt"] < now():
        return "expired"
    return "valid"


def public_view(cid):
    rec = chain_record(cid)
    st = status_of(rec)
    out = {"credentialId": cid, "status": st, "chainHealthy": ledger.healthy, "height": ledger.height()}
    if rec:
        out.update({"issuerDid": rec["issuer"], "issuerName": rec["issuerName"], "issuerActive": rec["issuerActive"],
                    "holderDid": rec["holder"], "credType": rec["credType"],
                    "credTypeLabel": docs.TYPES.get(rec["credType"], {}).get("label", rec["credType"]),
                    "issuedAt": rec["issuedAt"], "expiresAt": rec["expiresAt"], "revoked": rec["revoked"],
                    "revokedAt": rec["revokedAt"], "reasonCode": rec["reasonCode"], "documentHash": rec["documentHash"],
                    "claimsRoot": rec["claimsRoot"], "block": rec["height"], "txId": rec["txId"],
                    "verifyUrl": f"{BASE_URL}/verify/{cid}"})
    return out


def read_upload(f: UploadFile, data: bytes, pdf_only=False):
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "File is larger than 10 MB.")
    if len(data) == 0:
        raise HTTPException(400, "The file is empty.")
    if pdf_only and not data.startswith(b"%PDF-"):
        raise HTTPException(400, "Only genuine PDF files are accepted (file signature check failed).")


def record_verification(cid, mode, result, t0):
    db.execute("INSERT INTO verifications(ts,credential_id,mode,result,ms) VALUES(?,?,?,?,?)",
               (now(), cid, mode, result, (time.perf_counter() - t0) * 1000))


def tx_summary(tx):
    t, p = tx["type"], tx["payload"]
    return {"REGISTER_DID": "DID registered", "SET_ISSUER": ("Issuer authorized" if p.get("active") else "Issuer deactivated"),
            "ISSUE": f"Credential issued ({docs.TYPES.get(p.get('credType'), {}).get('label', 'credential')})",
            "REVOKE": "Credential revoked", "ANCHOR_BIOMETRIC": "Biometric commitment anchored"}.get(t, t)


def block_view(b, full=False):
    v = {"height": b["height"], "hash": b["hash"], "prev": b["prev"], "ts": b["ts"], "merkle": b["merkle"],
         "txCount": len(b["txs"]), "sigs": len(b["sigs"]),
         "txs": [{"id": tx_id(t), "type": t["type"], "signer": t["signer"], "summary": tx_summary(t),
                  **({"payload": t["payload"], "sig": t["sig"]} if full else {})} for t in b["txs"]]}
    if b["height"] == 0:
        v["txs"] = [{"id": "-", "type": "GENESIS", "signer": "-", "summary": "Genesis block: validator committee sealed"}]
    return v


# ======================== PUBLIC ========================
@app.get("/api/health")
def health():
    return {"status": "ok", "ledgerHealthy": ledger.healthy, "height": ledger.height()}


@app.get("/api/meta")
def meta():
    return {"baseUrl": BASE_URL, "validators": [{"id": v["id"], "pub": v["pub"]} for v in ledger.validators], "ownerPub": ledger.owner["pub"],
            "types": {k: {"label": v["label"], "fields": [{"key": f[0], "label": f[1], "required": f[2]} for f in v["fields"]]} for k, v in docs.TYPES.items()}}


@app.get("/api/stats")
def stats():
    st, blocks = ledger.state, ledger.blocks_cache
    types, per_day = {}, {}
    for b in blocks[1:]:
        for t in b["txs"]:
            types[t["type"]] = types.get(t["type"], 0) + 1
        d = dt.datetime.fromtimestamp(b["ts"]).strftime("%Y-%m-%d")
        per_day[d] = per_day.get(d, 0) + len(b["txs"])
    days = [(dt.date.today() - dt.timedelta(days=i)).isoformat() for i in range(13, -1, -1)]
    vr = {r["result"]: r["c"] for r in db.all("SELECT result, COUNT(*) c FROM verifications GROUP BY result")}
    avg = db.one("SELECT AVG(ms) a, COUNT(*) c FROM verifications")
    creds = st.credentials.values()
    last = blocks[-12:][::-1]
    return {"height": ledger.height(), "healthy": ledger.healthy, "validators": len(ledger.validators),
            "quorum": -(-2 * len(ledger.validators) // 3), "txTotal": sum(types.values()), "txTypes": types,
            "dids": len(st.dids), "issuers": sum(1 for i in st.issuers.values() if i["active"]),
            "credentials": len(st.credentials), "revoked": sum(1 for c in creds if c["revoked"]),
            "valid": sum(1 for c in creds if not c["revoked"]), "biometricAnchors": sum(len(v) for v in st.biometrics.values()),
            "timeline": [{"day": d, "tx": per_day.get(d, 0)} for d in days], "verifications": vr,
            "verificationTotal": avg["c"], "avgVerifyMs": round(avg["a"] or 0, 2),
            "latest": [block_view(b) for b in last], "lastBlockTs": blocks[-1]["ts"], "serverTime": now()}


@app.get("/api/blocks")
def blocks(limit: int = 30, offset: int = 0):
    bs = ledger.blocks_cache
    total = len(bs)
    sel = bs[::-1][offset:offset + min(limit, 200)]
    return {"total": total, "blocks": [block_view(b) for b in sel]}


@app.get("/api/blocks/{h}")
def block_detail(h: int):
    b = ledger.block(h)
    if not b:
        raise HTTPException(404, "Block not found")
    return {**block_view(b, full=True), "signatures": [{"id": s["id"], "validator": s["validator"], "sig": s["sig"]} for s in b["sigs"]]}


@app.get("/api/ledger/audit")
def ledger_audit():
    t0 = time.perf_counter()
    ledger.blocks_cache = [json.loads(r["json"]) for r in db.all("SELECT json FROM blocks ORDER BY height")]
    rep = ledger.audit()
    ledger.healthy, ledger.errors = rep["ok"], rep["errors"]
    if rep["ok"]:
        ledger.state = ledger._replay(ledger.blocks_cache, tolerant=True)
    rep["ms"] = round((time.perf_counter() - t0) * 1000, 1)
    return rep


@app.get("/api/did/{did:path}")
def resolve_did(did: str):
    d = ledger.state.dids.get(did)
    if not d:
        raise HTTPException(404, "DID not found on the ledger")
    issuer = ledger.state.issuers.get(did)
    return {"@context": ["https://www.w3.org/ns/did/v1"], "id": did,
            "verificationMethod": [{"id": did + "#key-1", "type": "Ed25519VerificationKey2020", "controller": did, "publicKeyHex": d["pub"]}],
            "authentication": [did + "#key-1"], "assertionMethod": [did + "#key-1"],
            "ledger": {"registeredAtBlock": d["height"], "registeredAt": d["ts"], "issuer": issuer,
                       "biometricAnchors": len(ledger.state.biometrics.get(did, []))}}


@app.get("/api/verify/{cid}")
def verify(cid: str, log: int = 1):
    t0 = time.perf_counter()
    v = public_view(cid.lower())
    if log:
        record_verification(cid, "lookup", v["status"].upper(), t0)
    return v


def _verify_file(cid, data, t0, mode):
    h = cu.sha256_hex(data)
    v = public_view(cid)
    rec = v if v["status"] in ("valid", "revoked", "expired") else None
    match = bool(rec) and rec["documentHash"] == h
    if v["status"] == "unavailable":
        result = "UNAVAILABLE"
    elif not rec:
        result = "UNKNOWN"
    elif v["status"] == "revoked":
        result = "REVOKED"
    elif not match:
        result = "MISMATCH"
    elif v["status"] == "expired":
        result = "EXPIRED"
    else:
        result = "MATCH"
    record_verification(cid, mode, result, t0)
    return {"result": result, "computedHash": h, "recordedHash": v.get("documentHash"), "hashMatches": match, "record": v}


@app.post("/api/verify/{cid}/file")
async def verify_file(cid: str, file: UploadFile = File(...)):
    t0 = time.perf_counter()
    data = await file.read()
    read_upload(file, data)
    return _verify_file(cid.lower(), data, t0, "file")


@app.post("/api/verify-file")
async def verify_file_by_hash(file: UploadFile = File(...)):
    t0 = time.perf_counter()
    data = await file.read()
    read_upload(file, data)
    h = cu.sha256_hex(data)
    for cid, c in ledger.state.credentials.items():
        if c["documentHash"] == h:
            return _verify_file(cid, data, t0, "file-lookup")
    record_verification("-", "file-lookup", "NOT_RECORDED", t0)
    return {"result": "NOT_RECORDED", "computedHash": h, "recordedHash": None, "hashMatches": False, "record": None}


@app.get("/api/credentials/{cid}/qr.png")
def qr(cid: str):
    if cid not in ledger.state.credentials:
        raise HTTPException(404, "Unknown credential")
    return Response(docs.qr_png(f"{BASE_URL}/verify/{cid}"), media_type="image/png")


@app.get("/api/qr")
def qr_any(data: str):
    if not data.startswith(BASE_URL + "/") and not data.startswith("http://localhost") and not data.startswith("http://127.0.0.1"):
        raise HTTPException(400, "QR codes are only generated for links to this VeriChain instance.")
    return Response(docs.qr_png(data[:500]), media_type="image/png")


@app.post("/api/ocr/pdf-text")
async def pdf_text(file: UploadFile = File(...)):
    data = await file.read()
    read_upload(file, data, pdf_only=True)
    from pypdf import PdfReader
    r = PdfReader(io.BytesIO(data))
    return {"pages": len(r.pages), "text": "\n".join((p.extract_text() or "") for p in r.pages[:10])}


# ======================== AUTH ========================
@app.post("/api/auth/register")
async def register(request: Request):
    b = await request.json()
    email, pw, name, role = (b.get("email") or "").strip().lower(), b.get("password") or "", (b.get("name") or "").strip(), b.get("role")
    if not EMAIL.match(email) or len(pw) < 8 or len(name) < 2 or role not in ("holder", "issuer"):
        raise HTTPException(400, "Enter a valid email, a name and a password of at least 8 characters.")
    if db.one("SELECT 1 FROM users WHERE email=?", (email,)):
        raise HTTPException(409, "An account with this email already exists.")
    tx = b.get("tx") or {}
    if tx.get("type") != "REGISTER_DID" or tx["payload"].get("did") != b.get("did"):
        raise HTTPException(400, "A signed DID registration is required.")
    org = (b.get("orgName") or "").strip()
    if role == "issuer" and len(org) < 2:
        raise HTTPException(400, "Institution name is required for issuer accounts.")
    try:
        res = ledger.submit(tx)
    except LedgerError as e:
        raise HTTPException(400, str(e))
    cur = db.execute("INSERT INTO users(email,name,pw_hash,role,did,pub,created_at) VALUES(?,?,?,?,?,?,?)",
                     (email, name, cu.hash_password(pw), role, b["did"], tx["payload"]["pub"], now()))
    if role == "issuer":
        db.execute("INSERT INTO institutions(user_id,name,registration_ref,status) VALUES(?,?,?,'pending')",
                   (cur.lastrowid, org, (b.get("registrationRef") or "").strip()))
    log(email, "REGISTER", b["did"], role)
    u = db.one("SELECT * FROM users WHERE id=?", (cur.lastrowid,))
    return {"token": make_token(u["id"]), "user": user_json(u), "block": res["height"]}


@app.post("/api/auth/login")
async def login(request: Request):
    b = await request.json()
    login_limiter.check(request.client.host if request.client else "x")
    u = db.one("SELECT * FROM users WHERE email=?", ((b.get("email") or "").strip().lower(),))
    if not u or not cu.check_password(b.get("password") or "", u["pw_hash"]):
        raise HTTPException(401, "Email or password is incorrect.")
    log(u["email"], "LOGIN")
    return {"token": make_token(u["id"]), "user": user_json(u)}


@app.get("/api/me")
def me(u=Depends(need_user)):
    return user_json(u)


# ======================== ISSUER ========================
def cred_row_json(r, with_claims=False):
    rec = chain_record(r["id"])
    out = {"id": r["id"], "title": r["title"], "credType": r["cred_type"], "credTypeLabel": docs.TYPES.get(r["cred_type"], {}).get("label"),
           "holderDid": r["holder_did"], "issuerDid": r["issuer_did"], "docHash": r["doc_hash"], "txId": r["tx_id"], "height": r["height"],
           "issuedAt": r["issued_at"], "status": status_of(rec) if r["status"] == "issued" else r["status"], "fileName": r["file_name"],
           "issuerName": (rec or {}).get("issuerName", ""), "verifyUrl": f"{BASE_URL}/verify/{r['id']}"}
    if rec:
        out["reasonCode"], out["revokedAt"] = rec["reasonCode"], rec["revokedAt"]
    if with_claims:
        out["claims"] = [{"key": c["key"], "value": c["value"]} for c in json.loads(r["claims_json"])]
    return out


@app.post("/api/credentials/prepare")
async def prepare(request: Request, u=Depends(need_role("issuer")), holder: str = Form(...), cred_type: str = Form(...),
                  title: str = Form(...), claims: str = Form(...), mode: str = Form("generate"), expires: str = Form(""),
                  file: UploadFile | None = File(None)):
    inst = institution_of(u)
    if not inst or inst["status"] != "approved" or not ledger.state.issuers.get(u["did"], {}).get("active"):
        raise HTTPException(403, "Your institution is not authorized on the ledger yet. Wait for administrator approval.")
    if cred_type not in docs.TYPES:
        raise HTTPException(400, "Unknown credential type.")
    h = holder.strip().lower()
    hu = db.one("SELECT * FROM users WHERE role='holder' AND (lower(email)=? OR did=?)", (h, holder.strip()))
    if not hu:
        raise HTTPException(404, "No holder wallet found for that email or DID. Ask the holder to create a VeriChain wallet first.")
    try:
        data = {k: str(v).strip() for k, v in json.loads(claims).items() if str(v).strip() != ""}
    except Exception:
        raise HTTPException(400, "Credential fields are malformed.")
    for key, label, req in docs.TYPES[cred_type]["fields"]:
        if req and key not in data:
            raise HTTPException(400, f"“{label}” is required.")
    if "dob" in data:
        data.update(docs.age_predicates(data["dob"]))
    expires_at = None
    if expires:
        try:
            expires_at = int(dt.datetime.fromisoformat(expires).timestamp())
        except ValueError:
            raise HTTPException(400, "Expiry date is invalid.")
    cid = cu.new_credential_id()
    url = f"{BASE_URL}/verify/{cid}"
    if mode == "upload":
        if not file:
            raise HTTPException(400, "Choose the PDF to issue.")
        pdf = await file.read()
        read_upload(file, pdf, pdf_only=True)
        fname = re.sub(r"[^\w.\- ]", "_", file.filename or "credential.pdf")
    else:
        pdf = docs.certificate_pdf(title=title, issuer_name=inst["name"], credential_id=cid, verify_url=url, claims=data,
                                   type_label=docs.TYPES[cred_type]["label"])
        fname = re.sub(r"[^\w\-]", "_", title)[:40] + ".pdf"
    doc_hash = cu.sha256_hex(pdf)
    ordered = sorted(data.items())
    cl = [{"key": k, "value": v, "salt": secrets.token_hex(16)} for k, v in ordered]
    leaves = [cu.claim_leaf(c["key"], c["value"], c["salt"]) for c in cl]
    root = cu.merkle_root(leaves)
    skey = cid + ".bin"
    (DATA / "files" / skey).write_bytes(cu.encrypt_blob(FILE_KEY, pdf))
    db.execute("INSERT INTO credentials(id,holder_user_id,holder_did,issuer_user_id,issuer_did,cred_type,title,doc_hash,claims_root,claims_json,"
               "storage_key,file_name,mime,status,prepared_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
               (cid, hu["id"], hu["did"], u["id"], u["did"], cred_type, title.strip(), doc_hash, root, json.dumps(cl), skey, fname,
                "application/pdf", "prepared", now()))
    payload = {"credentialId": cid, "documentHash": doc_hash, "claimsRoot": root, "holderDid": hu["did"], "credType": cred_type, "expiresAt": expires_at}
    return {"credentialId": cid, "documentHash": doc_hash, "claimsRoot": root, "holder": {"name": hu["name"], "did": hu["did"]},
            "tx": {"type": "ISSUE", "payload": payload, "signer": u["did"], "ts": now()}, "sizeBytes": len(pdf), "claimCount": len(cl)}


@app.post("/api/credentials/{cid}/commit")
async def commit(cid: str, request: Request, u=Depends(need_role("issuer"))):
    b = await request.json()
    row = db.one("SELECT * FROM credentials WHERE id=? AND issuer_user_id=? AND status='prepared'", (cid, u["id"]))
    if not row:
        raise HTTPException(404, "No pending credential with that ID.")
    tx = b.get("tx")
    p = (tx or {}).get("payload", {})
    if not tx or tx.get("type") != "ISSUE" or tx.get("signer") != u["did"] or p.get("credentialId") != cid \
            or p.get("documentHash") != row["doc_hash"] or p.get("claimsRoot") != row["claims_root"] or p.get("holderDid") != row["holder_did"]:
        raise HTTPException(400, "The signed transaction does not match the prepared credential.")
    try:
        res = ledger.submit(tx)
    except LedgerError as e:
        raise HTTPException(400, str(e))
    db.execute("UPDATE credentials SET status='issued', tx_id=?, height=?, issued_at=? WHERE id=?", (res["txId"], res["height"], res["ts"], cid))
    log(u["email"], "ISSUE", cid, row["cred_type"])
    return {"credential": cred_row_json(db.one("SELECT * FROM credentials WHERE id=?", (cid,))), "block": res}


@app.post("/api/credentials/{cid}/revoke")
async def revoke(cid: str, request: Request, u=Depends(need_role("issuer"))):
    b = await request.json()
    row = db.one("SELECT * FROM credentials WHERE id=? AND issuer_user_id=? AND status='issued'", (cid, u["id"]))
    tx = b.get("tx") or {}
    if not row or tx.get("type") != "REVOKE" or tx.get("signer") != u["did"] or tx["payload"].get("credentialId") != cid:
        raise HTTPException(400, "Revocation must be signed by the issuing institution for one of its own credentials.")
    try:
        res = ledger.submit(tx)
    except LedgerError as e:
        raise HTTPException(400, str(e))
    log(u["email"], "REVOKE", cid, tx["payload"].get("reasonCode", ""))
    return {"credential": cred_row_json(row), "block": res}


@app.get("/api/issuer/credentials")
def issuer_creds(u=Depends(need_role("issuer"))):
    rows = db.all("SELECT * FROM credentials WHERE issuer_user_id=? AND status='issued' ORDER BY issued_at DESC", (u["id"],))
    return [cred_row_json(r) for r in rows]


# ======================== HOLDER ========================
@app.get("/api/me/credentials")
def my_creds(u=Depends(need_role("holder"))):
    rows = db.all("SELECT * FROM credentials WHERE holder_user_id=? AND status='issued' ORDER BY issued_at DESC", (u["id"],))
    return [cred_row_json(r, with_claims=True) for r in rows]


def own_cred(cid, u):
    r = db.one("SELECT * FROM credentials WHERE id=? AND status='issued'", (cid,))
    if not r or u["role"] not in ("holder", "issuer", "admin") or \
       (u["role"] == "holder" and r["holder_user_id"] != u["id"]) or (u["role"] == "issuer" and r["issuer_user_id"] != u["id"]):
        raise HTTPException(404, "Credential not found in your account.")
    return r


@app.get("/api/credentials/{cid}")
def cred_detail(cid: str, u=Depends(need_user)):
    return cred_row_json(own_cred(cid, u), with_claims=True)


@app.get("/api/credentials/{cid}/file")
def cred_file(cid: str, u=Depends(need_user)):
    r = own_cred(cid, u)
    data = cu.decrypt_blob(FILE_KEY, (DATA / "files" / r["storage_key"]).read_bytes())
    log(u["email"], "DOWNLOAD", cid)
    return Response(data, media_type=r["mime"], headers={"Content-Disposition": f'attachment; filename="{r["file_name"]}"'})


@app.get("/api/credentials/{cid}/vc")
def cred_vc(cid: str, u=Depends(need_user)):
    r = own_cred(cid, u)
    rec = chain_record(cid)
    cl = json.loads(r["claims_json"])
    return {"@context": ["https://www.w3.org/2018/credentials/v1"], "id": f"{BASE_URL}/verify/{cid}",
            "type": ["VerifiableCredential", "VeriChainCredential"], "issuer": r["issuer_did"],
            "issuanceDate": dt.datetime.fromtimestamp(r["issued_at"], dt.timezone.utc).isoformat(),
            "credentialSubject": {"id": r["holder_did"], "credentialType": r["cred_type"], "claims": {c["key"]: c["value"] for c in cl}},
            "proof": {"type": "VeriChainLedgerAnchor2026", "claimsMerkleRoot": r["claims_root"], "documentSha256": r["doc_hash"],
                      "transaction": r["tx_id"], "block": r["height"], "status": status_of(rec)},
            "disclosure": [{"key": c["key"], "salt": c["salt"]} for c in cl]}


@app.get("/api/credentials/{cid}/disclosure")
def disclosure_pkg(cid: str, u=Depends(need_role("holder"))):
    r = own_cred(cid, u)
    cl = json.loads(r["claims_json"])
    leaves = [cu.claim_leaf(c["key"], c["value"], c["salt"]) for c in cl]
    return {"credentialId": cid, "claimsRoot": r["claims_root"], "claims": [{**c, "proof": cu.merkle_proof(leaves, i)} for i, c in enumerate(cl)]}


@app.get("/api/me/biometrics")
def my_bio(u=Depends(need_role("holder", "issuer"))):
    return ledger.state.biometrics.get(u["did"], [])


@app.post("/api/tx")
async def submit_tx(request: Request, u=Depends(need_role("holder", "issuer"))):
    tx = (await request.json()).get("tx") or {}
    if tx.get("type") != "ANCHOR_BIOMETRIC" or tx.get("signer") != u["did"]:
        raise HTTPException(400, "Only your own biometric anchors can be submitted here.")
    try:
        res = ledger.submit(tx)
    except LedgerError as e:
        raise HTTPException(400, str(e))
    log(u["email"], "BIOMETRIC_ANCHOR", u["did"], tx["payload"].get("method", ""))
    return res


# ---------- presentations (selective disclosure + ZK proof of key control) ----------
def check_presentation(body, sig, zk):
    checks = []
    add = lambda name, ok, detail="": checks.append({"name": name, "ok": bool(ok), "detail": detail})
    cid = body.get("credentialId", "")
    rec = chain_record(cid)
    add("Credential anchored on ledger", rec is not None, f"block #{rec['height']}" if rec else "no record")
    if not rec:
        return checks, {}
    add("Credential not revoked", not rec["revoked"], rec.get("reasonCode") or "")
    add("Issuer authorized on ledger", rec["issuerActive"], rec["issuerName"])
    add("Presenter is the credential holder", body.get("holderDid") == rec["holder"])
    hpub = ledger.state.dids.get(rec["holder"], {}).get("pub", "")
    add("Holder signature (Ed25519)", cu.ed25519_verify(hpub, cu.canonical(body), sig or ""))
    add("Zero-knowledge proof of DID key control (Schnorr)", cu.schnorr_verify(hpub, cu.sha256_hex(cu.canonical(body)), zk or {}),
        "holder proved knowledge of the DID private key without revealing it")
    revealed, ok_all = {}, True
    for d in body.get("disclosed", []):
        ok = cu.merkle_verify(cu.claim_leaf(d["key"], d["value"], d["salt"]), d.get("proof", []), rec["claimsRoot"])
        ok_all &= ok
        if ok:
            revealed[d["key"]] = d["value"]
    add(f"{len(body.get('disclosed', []))} disclosed claim(s) match issuer's Merkle root", ok_all and bool(body.get("disclosed")))
    add("Presentation is fresh (< 24 h)", abs(now() - int(body.get("ts", 0))) < 86400)
    return checks, revealed


@app.post("/api/presentations")
async def create_presentation(request: Request, u=Depends(need_role("holder"))):
    b = await request.json()
    body = b.get("body", {})
    if body.get("holderDid") != u["did"]:
        raise HTTPException(400, "You can only present your own credentials.")
    checks, _ = check_presentation(body, b.get("sig"), b.get("zk"))
    if not all(c["ok"] for c in checks):
        raise HTTPException(400, "Presentation failed verification: " + ", ".join(c["name"] for c in checks if not c["ok"]))
    tok = secrets.token_urlsafe(18)
    db.execute("INSERT INTO presentations VALUES(?,?,?,?,?)", (tok, body["credentialId"], u["did"], json.dumps(b), now()))
    log(u["email"], "PRESENT", body["credentialId"], ",".join(d["key"] for d in body["disclosed"]))
    return {"token": tok, "url": f"{BASE_URL}/present/{tok}"}


@app.get("/api/presentations/{tok}")
def get_presentation(tok: str):
    t0 = time.perf_counter()
    r = db.one("SELECT * FROM presentations WHERE token=?", (tok,))
    if not r:
        raise HTTPException(404, "This presentation link does not exist.")
    b = json.loads(r["body"])
    checks, revealed = check_presentation(b["body"], b.get("sig"), b.get("zk"))
    ok = all(c["ok"] for c in checks)
    record_verification(b["body"]["credentialId"], "presentation", "MATCH" if ok else "FAILED", t0)
    return {"valid": ok, "checks": checks, "revealed": revealed, "audience": b["body"].get("audience"),
            "holderDid": b["body"]["holderDid"], "credential": public_view(b["body"]["credentialId"]), "createdAt": r["created_at"],
            "hiddenClaims": "All other claims remain private to the holder."}


# ======================== ADMIN ========================
@app.get("/api/admin/institutions")
def admin_inst(u=Depends(need_role("admin"))):
    rows = db.all("SELECT i.*, u.email, u.did FROM institutions i JOIN users u ON u.id=i.user_id ORDER BY i.id DESC")
    return [{"id": r["id"], "name": r["name"], "email": r["email"], "did": r["did"], "registrationRef": r["registration_ref"], "status": r["status"],
             "onChainActive": bool(ledger.state.issuers.get(r["did"], {}).get("active"))} for r in rows]


@app.post("/api/admin/institutions/{iid}/decision")
async def admin_decide(iid: int, request: Request, u=Depends(need_role("admin"))):
    b = await request.json()
    approve = bool(b.get("approve"))
    r = db.one("SELECT i.*, u.did FROM institutions i JOIN users u ON u.id=i.user_id WHERE i.id=?", (iid,))
    if not r:
        raise HTTPException(404, "Institution not found")
    try:
        res = ledger.submit(ledger.owner_tx("SET_ISSUER", {"did": r["did"], "name": r["name"], "active": approve}))
    except LedgerError as e:
        raise HTTPException(400, str(e))
    db.execute("UPDATE institutions SET status=?, reviewed_at=? WHERE id=?", ("approved" if approve else "rejected", now(), iid))
    log(u["email"], "APPROVE_ISSUER" if approve else "DEACTIVATE_ISSUER", r["did"])
    return {"ok": True, "block": res}


@app.get("/api/admin/activity")
def admin_activity(u=Depends(need_role("admin"))):
    return [dict(r) for r in db.all("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 100")]


# ======================== EXPORTS ========================
@app.get("/api/export/ledger.csv")
def export_ledger():
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["height", "timestamp_utc", "block_hash", "tx_id", "tx_type", "signer", "summary", "merkle_root"])
    for b in ledger.blocks_cache:
        v = block_view(b)
        for t in v["txs"] or [{"id": "", "type": "", "signer": "", "summary": ""}]:
            w.writerow([b["height"], dt.datetime.fromtimestamp(b["ts"], dt.timezone.utc).isoformat(), b["hash"], t["id"], t["type"], t["signer"], t["summary"], b["merkle"]])
    return Response(out.getvalue(), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="verichain-ledger.csv"'})


@app.get("/api/export/credentials.csv")
def export_creds(u=Depends(need_role("holder", "issuer"))):
    col = "holder_user_id" if u["role"] == "holder" else "issuer_user_id"
    rows = db.all(f"SELECT * FROM credentials WHERE {col}=? AND status='issued' ORDER BY issued_at", (u["id"],))
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["credential_id", "title", "type", "holder_did", "issuer_did", "status", "issued_utc", "block", "tx_id", "document_sha256", "verify_url"])
    for r in rows:
        j = cred_row_json(r)
        w.writerow([r["id"], r["title"], r["cred_type"], r["holder_did"], r["issuer_did"], j["status"],
                    dt.datetime.fromtimestamp(r["issued_at"], dt.timezone.utc).isoformat(), r["height"], r["tx_id"], r["doc_hash"], j["verifyUrl"]])
    return Response(out.getvalue(), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="credentials.csv"'})


@app.get("/api/export/audit-report.pdf")
def export_report():
    from .report import audit_report_pdf
    rep = ledger_audit()
    return Response(audit_report_pdf(stats(), rep, ledger.blocks_cache[-15:][::-1]), media_type="application/pdf",
                    headers={"Content-Disposition": 'attachment; filename="verichain-audit-report.pdf"'})


# ======================== SPA ========================
app.mount("/static", StaticFiles(directory=str(FRONTEND)), name="static")


@app.get("/")
@app.get("/verify/{rest:path}")
@app.get("/present/{rest:path}")
def spa(rest: str = ""):
    return FileResponse(FRONTEND / "index.html", headers={"Cache-Control": "no-store"})
