"""Optional: populate a running VeriChain server with a demo university, student and credentials using the REAL API.
Usage:  python run.py   (in one terminal)   then   python scripts/seed_demo.py
Creates wallet backup files in data/demo/ that you can import in the browser (Digital ID -> Import wallet)."""
import base64, json, os, sys, time, hashlib
from pathlib import Path
import httpx
from nacl.signing import SigningKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

BASE = os.environ.get("BASE", "http://localhost:8000")
PW = "Demo@12345"
OUT = Path(__file__).resolve().parents[1] / "data" / "demo"; OUT.mkdir(parents=True, exist_ok=True)


def canonical(v): return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
def tx_msg(t): return canonical({"type": t["type"], "payload": t["payload"], "signer": t["signer"], "ts": t["ts"]})


class W:
    def __init__(self, email):
        self.email, self.sk = email, SigningKey.generate()
        self.pub = self.sk.verify_key.encode().hex(); self.did = "did:veri:" + self.pub

    def tx(self, type_, payload):
        t = {"type": type_, "payload": payload, "signer": self.did, "ts": int(time.time())}
        t["sig"] = self.sk.sign(tx_msg(t).encode()).signature.hex(); return t

    def backup(self, pw):
        salt, iv = os.urandom(16), os.urandom(12)
        key = PBKDF2HMAC(hashes.SHA256(), 32, salt, 250000).derive(pw.encode())
        ct = AESGCM(key).encrypt(iv, self.sk.encode(), None)
        b = lambda x: base64.b64encode(x).decode()
        p = OUT / f"{self.email.split('@')[0]}-wallet-backup.json"
        p.write_text(json.dumps({"v": 1, "did": self.did, "pub": self.pub, "salt": b(salt), "iv": b(iv), "ct": b(ct)})); return p


def main():
    c = httpx.Client(base_url=BASE + "/api", timeout=30)
    def reg(email, name, role, **x):
        w = W(email)
        r = c.post("/auth/register", json={"email": email, "password": PW, "name": name, "role": role, "did": w.did, "tx": w.tx("REGISTER_DID", {"did": w.did, "pub": w.pub}), **x})
        if r.status_code == 409: sys.exit(f"{email} already exists. Delete the data/ folder to re-seed from scratch.")
        r.raise_for_status(); return w, {"Authorization": "Bearer " + r.json()["token"]}
    uni, uh = reg("registrar@demo-university.edu", "Registrar Office", "issuer", orgName="Demo Institute of Technology", registrationRef="DIT-ACC-2026-014")
    stu, sh = reg("asha.raman@example.com", "Asha Raman", "holder")
    ad = {"Authorization": "Bearer " + c.post("/auth/login", json={"email": os.environ.get("VERICHAIN_ADMIN_EMAIL", "admin@verichain.local"), "password": os.environ.get("VERICHAIN_ADMIN_PASSWORD", "Admin@12345")}).json()["token"]}
    iid = c.get("/admin/institutions", headers=ad).json()[0]["id"]
    c.post(f"/admin/institutions/{iid}/decision", headers=ad, json={"approve": True}).raise_for_status()
    def issue(ctype, title, claims):
        p = c.post("/credentials/prepare", headers=uh, data={"holder": stu.did, "cred_type": ctype, "title": title, "claims": json.dumps(claims), "mode": "generate"}); p.raise_for_status(); p = p.json()
        tx = p["tx"]; tx["sig"] = uni.sk.sign(tx_msg(tx).encode()).signature.hex()
        c.post(f"/credentials/{p['credentialId']}/commit", headers=uh, json={"tx": tx}).raise_for_status(); return p["credentialId"]
    a = issue("education", "Bachelor of Technology", {"holderName": "Asha Raman", "program": "Computer Science & Engineering", "grade": "First Class with Distinction", "graduationDate": "2025-05-30", "dob": "2000-01-15"})
    b = issue("professional", "x", {}) if False else issue("license", "Certified Network Engineer", {"holderName": "Asha Raman", "licenseNumber": "CNE-2025-88121", "category": "Network Engineering", "validUntil": "2030-05-30", "dob": "2000-01-15"})
    pu, ps = uni.backup(PW), stu.backup(PW)
    print(f"""
Demo data created on {BASE}
  Institution : registrar@demo-university.edu / {PW}   wallet backup: {pu}
  Student     : asha.raman@example.com / {PW}          wallet backup: {ps}
  Admin       : {os.environ.get('VERICHAIN_ADMIN_EMAIL', 'admin@verichain.local')} / (your admin password)
  Public verify link: {BASE}/verify/{a}
To sign in the browser as these users: sign in, open 'Digital ID (DID)' -> Import wallet, choose the backup file, password {PW}.""")


if __name__ == "__main__":
    main()
