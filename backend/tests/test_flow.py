"""End-to-end acceptance test mirroring section 14.3 of the implementation guide. Browser wallet is simulated with PyNaCl."""
import os, sys, tempfile, time, json, hashlib, io
os.environ["VERICHAIN_DATA"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import pytest
from fastapi.testclient import TestClient
from nacl.signing import SigningKey
from app import cryptoutil as cu
from app.main import app, db, ledger
from app.ledger import tx_message

c = TestClient(app)


class Wallet:
    def __init__(self):
        self.sk = SigningKey.generate()
        self.pub = self.sk.verify_key.encode().hex()
        self.did = "did:veri:" + self.pub

    def tx(self, type_, payload):
        t = {"type": type_, "payload": payload, "signer": self.did, "ts": int(time.time())}
        t["sig"] = self.sk.sign(tx_message(t).encode()).signature.hex()
        return t

    def schnorr(self, context):  # reference prover (same math as the browser)
        import hashlib, secrets
        L = cu.L
        h = hashlib.sha512(self.sk.encode()).digest()
        x = int.from_bytes(bytearray(h[:32]), "little")
        x &= (1 << 254) - 8; x |= 1 << 254
        from nacl import bindings as nb
        r = int.from_bytes(secrets.token_bytes(64), "little") % L
        R = nb.crypto_scalarmult_ed25519_base_noclamp(r.to_bytes(32, "little"))
        cc = int.from_bytes(hashlib.sha512(b"verichain-zk-v1" + R + bytes.fromhex(self.pub) + context.encode()).digest(), "little") % L
        return {"R": R.hex(), "s": ((r + cc * x) % L).to_bytes(32, "little").hex()}


def register(email, role, w, **extra):
    r = c.post("/api/auth/register", json={"email": email, "password": "Passw0rd!", "name": email.split("@")[0], "role": role, "did": w.did,
                                           "tx": w.tx("REGISTER_DID", {"did": w.did, "pub": w.pub}), **extra})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["token"]}


@pytest.fixture(scope="module")
def world():
    iw, hw = Wallet(), Wallet()
    ih = register("registrar@uni.edu", "issuer", iw, orgName="Demo University", registrationRef="REG-1")
    hh = register("student@mail.com", "holder", hw)
    ah = {"Authorization": "Bearer " + c.post("/api/auth/login", json={"email": "admin@verichain.local", "password": "Admin@12345"}).json()["token"]}
    return dict(iw=iw, hw=hw, ih=ih, hh=hh, ah=ah)


def issue(world, mode="generate", pdf=None):
    claims = {"holderName": "Asha Raman", "program": "B.Tech Computer Science", "graduationDate": "2025-05-30", "grade": "A", "dob": "2000-01-15"}
    files = {"file": ("c.pdf", pdf, "application/pdf")} if pdf else None
    r = c.post("/api/credentials/prepare", headers=world["ih"], data={"holder": "student@mail.com", "cred_type": "education", "title": "Bachelor Degree",
               "claims": json.dumps(claims), "mode": mode}, files=files)
    assert r.status_code == 200, r.text
    j = r.json()
    tx = j["tx"]; tx["sig"] = world["iw"].sk.sign(tx_message(tx).encode()).signature.hex()
    r2 = c.post(f"/api/credentials/{j['credentialId']}/commit", headers=world["ih"], json={"tx": tx})
    assert r2.status_code == 200, r2.text
    return j["credentialId"]


def test_unapproved_issuer_cannot_issue(world):
    r = c.post("/api/credentials/prepare", headers=world["ih"], data={"holder": "student@mail.com", "cred_type": "education", "title": "x", "claims": "{}"})
    assert r.status_code == 403


def test_full_lifecycle(world):
    insts = c.get("/api/admin/institutions", headers=world["ah"]).json()
    assert c.post(f"/api/admin/institutions/{insts[0]['id']}/decision", headers=world["ah"], json={"approve": True}).status_code == 200
    cid = issue(world)
    v = c.get(f"/api/verify/{cid}").json()
    assert v["status"] == "valid" and v["issuerName"] == "Demo University"
    # original file matches
    pdf = c.get(f"/api/credentials/{cid}/file", headers=world["hh"]).content
    assert pdf.startswith(b"%PDF")
    ok = c.post(f"/api/verify/{cid}/file", files={"file": ("a.pdf", pdf)}).json()
    assert ok["result"] == "MATCH"
    # modified copy
    bad = c.post(f"/api/verify/{cid}/file", files={"file": ("a.pdf", pdf + b"\n%tampered")}).json()
    assert bad["result"] == "MISMATCH"
    # lookup by hash only (no QR)
    assert c.post("/api/verify-file", files={"file": ("a.pdf", pdf)}).json()["result"] == "MATCH"
    assert c.post("/api/verify-file", files={"file": ("z.pdf", b"%PDF-unknown")}).json()["result"] == "NOT_RECORDED"
    # selective disclosure + ZK proof
    pkg = c.get(f"/api/credentials/{cid}/disclosure", headers=world["hh"]).json()
    pick = [x for x in pkg["claims"] if x["key"] == "age_over_18"]
    body = {"v": 1, "credentialId": cid, "holderDid": world["hw"].did, "disclosed": [{"key": p["key"], "value": p["value"], "salt": p["salt"], "proof": p["proof"]} for p in pick],
            "audience": "Employer Ltd", "nonce": "abc", "ts": int(time.time())}
    sig = world["hw"].sk.sign(cu.canonical(body).encode()).signature.hex()
    zk = world["hw"].schnorr(cu.sha256_hex(cu.canonical(body)))
    pr = c.post("/api/presentations", headers=world["hh"], json={"body": body, "sig": sig, "zk": zk})
    assert pr.status_code == 200, pr.text
    out = c.get("/api/presentations/" + pr.json()["token"]).json()
    assert out["valid"] and out["revealed"] == {"age_over_18": True} and "dob" not in out["revealed"]
    # forged ZK proof is rejected
    zk2 = dict(zk); zk2["s"] = "00" * 31 + "01"
    assert c.post("/api/presentations", headers=world["hh"], json={"body": body, "sig": sig, "zk": zk2}).status_code == 400
    # unauthorized revoke (holder) rejected, issuer revoke accepted
    t = world["hw"].tx("REVOKE", {"credentialId": cid, "reasonCode": "X"})
    assert c.post(f"/api/credentials/{cid}/revoke", headers=world["hh"], json={"tx": t}).status_code in (400, 403)
    t = world["iw"].tx("REVOKE", {"credentialId": cid, "reasonCode": "ISSUED_IN_ERROR"})
    assert c.post(f"/api/credentials/{cid}/revoke", headers=world["ih"], json={"tx": t}).status_code == 200
    r = c.post(f"/api/verify/{cid}/file", files={"file": ("a.pdf", pdf)}).json()
    assert r["result"] == "REVOKED" and r["hashMatches"] is True
    assert c.get("/api/presentations/" + pr.json()["token"]).json()["valid"] is False
    assert c.get("/api/verify/" + "ab" * 32).json()["status"] == "unknown"


def test_upload_mode_and_rules(world):
    from reportlab.pdfgen import canvas
    buf = io.BytesIO(); cv = canvas.Canvas(buf); cv.drawString(50, 750, "my own transcript"); cv.save()
    cid = issue(world, "upload", buf.getvalue())
    assert c.post(f"/api/verify/{cid}/file", files={"file": ("t.pdf", buf.getvalue())}).json()["result"] == "MATCH"
    r = c.post("/api/credentials/prepare", headers=world["ih"], data={"holder": "student@mail.com", "cred_type": "education", "title": "x",
               "claims": json.dumps({"holderName": "A", "program": "B", "graduationDate": "2020-01-01"}), "mode": "upload"}, files={"file": ("e.pdf", b"not a pdf")})
    assert r.status_code == 400  # file-signature validation
    # biometric anchor
    t = world["hw"].tx("ANCHOR_BIOMETRIC", {"commitment": cu.sha256_hex("face-template+salt"), "method": "face"})
    assert c.post("/api/tx", headers=world["hh"], json={"tx": t}).status_code == 200
    assert c.get("/api/did/" + world["hw"].did).json()["ledger"]["biometricAnchors"] == 1


def test_exports_and_tamper_detection(world):
    assert c.get("/api/export/ledger.csv").text.count("\n") > 5
    assert c.get("/api/export/audit-report.pdf").content.startswith(b"%PDF")
    assert c.get("/api/export/credentials.csv", headers=world["hh"]).text.count("\n") >= 2
    assert c.get("/api/ledger/audit").json()["ok"] is True
    row = db.one("SELECT json FROM blocks WHERE height=3")
    b = json.loads(row["json"]); b["txs"][0]["payload"]["name"] = "evil"
    db.execute("UPDATE blocks SET json=? WHERE height=3", (json.dumps(b),))
    rep = c.get("/api/ledger/audit").json()
    assert rep["ok"] is False
    assert c.get("/api/verify/" + "ab" * 32).json()["status"] == "unavailable"
