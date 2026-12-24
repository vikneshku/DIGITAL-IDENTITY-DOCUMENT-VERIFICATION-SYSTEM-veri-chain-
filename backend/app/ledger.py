"""Permissioned proof-of-authority ledger + registry rules (the on-chain "smart contract").

Blocks are hash-linked, contain Merkle-rooted signed transactions and carry signatures from a validator committee.
State (DID registry, issuer registry, credential registry, biometric anchors) is derived ONLY by replaying blocks,
so editing the SQLite database cannot silently change a credential's status: the integrity audit would fail.
"""
import json, threading, time
from nacl.signing import SigningKey
from . import cryptoutil as cu
from .config import DATA, N_VALIDATORS

HEX64 = set("0123456789abcdef")
ZERO = "0" * 64


def is_hex32(s) -> bool:
    return isinstance(s, str) and len(s) == 64 and set(s.lower()) <= HEX64 and s != ZERO


class LedgerError(Exception):
    pass


def tx_message(tx: dict) -> str:
    return cu.canonical({"type": tx["type"], "payload": tx["payload"], "signer": tx["signer"], "ts": tx["ts"]})


def tx_id(tx: dict) -> str:
    return cu.sha256_hex(cu.canonical(tx))


class State:
    def __init__(self):
        self.dids, self.issuers, self.credentials, self.biometrics = {}, {}, {}, {}
        self.owner_pub = None

    def apply(self, tx: dict, height: int, block_ts: int, txid: str):
        t, p, signer = tx["type"], tx["payload"], tx["signer"]
        if t == "REGISTER_DID":
            pub = p.get("pub", "")
            if p.get("did") != f"did:veri:{pub}" or signer != p["did"]:
                raise LedgerError("DID must be derived from the signing public key")
            if p["did"] in self.dids:
                raise LedgerError("DID already registered")
            if not cu.ed25519_verify(pub, tx_message(tx), tx["sig"]):
                raise LedgerError("Bad signature")
            self.dids[p["did"]] = {"pub": pub, "height": height, "ts": block_ts}
            return
        if t == "SET_ISSUER":
            if signer != "OWNER" or not cu.ed25519_verify(self.owner_pub, tx_message(tx), tx["sig"]):
                raise LedgerError("Only the registry owner can authorize issuers")
            if p["did"] not in self.dids:
                raise LedgerError("Issuer DID is not registered")
            self.issuers[p["did"]] = {"active": bool(p["active"]), "name": p.get("name", ""), "height": height}
            return
        # all remaining types are signed with a registered DID key
        if t in ("ISSUE", "ANCHOR_BIOMETRIC") or (t == "REVOKE" and signer != "OWNER"):
            if signer not in self.dids:
                raise LedgerError("Signer DID not registered")
            if not cu.ed25519_verify(self.dids[signer]["pub"], tx_message(tx), tx["sig"]):
                raise LedgerError("Bad signature")
        if t == "ISSUE":
            if not self.issuers.get(signer, {}).get("active"):
                raise LedgerError("Not authorized issuer")
            cid = p.get("credentialId")
            if not is_hex32(cid) or not is_hex32(p.get("documentHash")) or not is_hex32(p.get("claimsRoot")):
                raise LedgerError("Invalid credential ID / hash")
            if cid in self.credentials:
                raise LedgerError("Credential exists")
            if p["holderDid"] not in self.dids:
                raise LedgerError("Holder DID is not registered")
            self.credentials[cid] = {
                "documentHash": p["documentHash"], "claimsRoot": p["claimsRoot"], "issuer": signer,
                "holder": p["holderDid"], "credType": p.get("credType", ""), "issuedAt": block_ts,
                "expiresAt": p.get("expiresAt"), "revoked": False, "revokedAt": None, "reasonCode": None,
                "height": height, "txId": txid}
            return
        if t == "REVOKE":
            c = self.credentials.get(p.get("credentialId"))
            if not c:
                raise LedgerError("Not found")
            if signer == "OWNER":
                if not cu.ed25519_verify(self.owner_pub, tx_message(tx), tx["sig"]):
                    raise LedgerError("Bad owner signature")
            elif signer != c["issuer"]:
                raise LedgerError("Not permitted")
            if c["revoked"]:
                raise LedgerError("Already revoked")
            c.update(revoked=True, revokedAt=block_ts, reasonCode=p.get("reasonCode", "UNSPECIFIED"), revokeTx=txid)
            return
        if t == "ANCHOR_BIOMETRIC":
            if not is_hex32(p.get("commitment")):
                raise LedgerError("Invalid commitment")
            self.biometrics.setdefault(signer, []).append(
                {"commitment": p["commitment"], "method": p.get("method", "face"), "ts": block_ts, "height": height, "txId": txid})
            return
        raise LedgerError(f"Unknown transaction type {t}")


class Ledger:
    def __init__(self, db):
        self.db = db
        self.lock = threading.RLock()
        self.validators = self._load_keys("validators.json", N_VALIDATORS)
        self.owner = self._load_keys("owner.json", 1)[0]
        self.state = State()
        self.state.owner_pub = self.owner["pub"]
        self.blocks_cache = []
        self.healthy, self.errors = True, []
        db.execute("CREATE TABLE IF NOT EXISTS blocks(height INTEGER PRIMARY KEY, hash TEXT, json TEXT)")
        if db.one("SELECT COUNT(*) c FROM blocks")["c"] == 0:
            self._genesis()
        self.reload()

    # ----- keys (validator/owner NODE keys only; user keys never touch the server) -----
    def _load_keys(self, name, n):
        p = DATA / "keys" / name
        if not p.exists():
            ks = [SigningKey.generate() for _ in range(n)]
            p.write_text(json.dumps([k.encode().hex() for k in ks]))
            try:
                p.chmod(0o600)
            except OSError:
                pass
        out = []
        for i, seed in enumerate(json.loads(p.read_text())):
            sk = SigningKey(bytes.fromhex(seed))
            out.append({"id": f"validator-{i + 1}" if n > 1 else "owner", "sk": sk, "pub": sk.verify_key.encode().hex()})
        return out

    def _header_hash(self, b):
        return cu.sha256_hex(cu.canonical({"height": b["height"], "ts": b["ts"], "prev": b["prev"], "merkle": b["merkle"],
                                           "txCount": len(b["txs"]), "extra": b.get("extra", {})}))

    def _seal(self, b):
        b["hash"] = self._header_hash(b)
        b["sigs"] = [{"validator": v["pub"], "id": v["id"], "sig": v["sk"].sign(b["hash"].encode()).signature.hex()} for v in self.validators]
        return b

    def _genesis(self):
        b = {"height": 0, "ts": int(time.time()), "prev": ZERO, "txs": [], "merkle": cu.merkle_root([]),
             "extra": {"message": "VeriChain ID genesis", "validators": [v["pub"] for v in self.validators], "owner": self.owner["pub"]}}
        self._seal(b)
        self.db.execute("INSERT INTO blocks VALUES(?,?,?)", (0, b["hash"], json.dumps(b)))

    def reload(self):
        with self.lock:
            self.blocks_cache = [json.loads(r["json"]) for r in self.db.all("SELECT json FROM blocks ORDER BY height")]
            rep = self.audit()
            self.healthy, self.errors = rep["ok"], rep["errors"]
            self.state = self._replay(self.blocks_cache, tolerant=True)

    def _replay(self, blocks, tolerant=False, errors=None):
        st = State()
        st.owner_pub = self.owner["pub"]
        for b in blocks[1:]:
            for tx in b["txs"]:
                try:
                    st.apply(tx, b["height"], b["ts"], tx_id(tx))
                except LedgerError as e:
                    if errors is not None:
                        errors.append(f"block {b['height']}: {e}")
                    if not tolerant:
                        raise
        return st

    # ----- integrity audit (used by startup, Audit Ledger tab, verification) -----
    def audit(self):
        errors, blocks = [], self.blocks_cache
        if not blocks:
            return {"ok": False, "errors": ["empty chain"], "height": -1, "checks": 0}
        g = blocks[0]
        committee = g.get("extra", {}).get("validators", [])
        quorum = -(-2 * len(committee) // 3)
        checks = 0
        for i, b in enumerate(blocks):
            checks += 1
            if b["height"] != i:
                errors.append(f"block {i}: height mismatch")
            if self._header_hash(b) != b["hash"]:
                errors.append(f"block {i}: header hash mismatch (block content altered)")
            if i and b["prev"] != blocks[i - 1]["hash"]:
                errors.append(f"block {i}: previous-hash link broken")
            if cu.merkle_root([tx_id(t) for t in b["txs"]]) != b["merkle"]:
                errors.append(f"block {i}: transaction Merkle root mismatch")
            good = 0
            for s in b["sigs"]:
                if s["validator"] in committee and cu.ed25519_verify(s["validator"], b["hash"], s["sig"]):
                    good += 1
            if good < quorum:
                errors.append(f"block {i}: only {good}/{len(committee)} valid validator signatures (quorum {quorum})")
        try:
            self._replay(blocks, tolerant=False, errors=errors)
        except LedgerError as e:
            errors.append(f"state replay failed: {e}")
        return {"ok": not errors, "errors": errors[:20], "height": len(blocks) - 1, "checks": checks,
                "validators": len(committee), "quorum": quorum}

    # ----- submit -----
    def submit(self, tx: dict) -> dict:
        with self.lock:
            if not self.healthy:
                raise LedgerError("Ledger integrity check failed; refusing new transactions")
            if abs(int(time.time()) - int(tx.get("ts", 0))) > 600:
                raise LedgerError("Transaction timestamp out of range")
            tid = tx_id(tx)
            if any(tid == tx_id(t) for b in self.blocks_cache[-50:] for t in b["txs"]):
                raise LedgerError("Duplicate transaction")
            last = self.blocks_cache[-1]
            b = {"height": last["height"] + 1, "ts": int(time.time()), "prev": last["hash"], "txs": [tx],
                 "merkle": cu.merkle_root([tid]), "extra": {}}
            self.state.apply(tx, b["height"], b["ts"], tid)  # raises LedgerError, state untouched on failure*
            self._seal(b)
            self.db.execute("INSERT INTO blocks VALUES(?,?,?)", (b["height"], b["hash"], json.dumps(b)))
            self.blocks_cache.append(b)
            return {"txId": tid, "height": b["height"], "blockHash": b["hash"], "ts": b["ts"]}

    def owner_tx(self, type_, payload):
        tx = {"type": type_, "payload": payload, "signer": "OWNER", "ts": int(time.time())}
        tx["sig"] = self.owner["sk"].sign(tx_message(tx).encode()).signature.hex()
        return tx

    # ----- reads -----
    def height(self):
        return self.blocks_cache[-1]["height"]

    def block(self, h):
        return self.blocks_cache[h] if 0 <= h < len(self.blocks_cache) else None

    def find_tx(self, tid):
        for b in reversed(self.blocks_cache):
            for t in b["txs"]:
                if tx_id(t) == tid:
                    return b, t
        return None, None
