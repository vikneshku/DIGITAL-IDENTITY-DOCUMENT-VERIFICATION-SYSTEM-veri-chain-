"""Cryptographic primitives: canonical JSON, SHA-256, Ed25519, Schnorr ZK proof, Merkle trees, file encryption."""
import hashlib, hmac, json, os, secrets
from nacl import bindings as nb
from nacl.signing import VerifyKey
from nacl.exceptions import BadSignatureError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

L = 2**252 + 27742317777372353535851937790883648493


def canonical(v) -> str:
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256_hex(data) -> str:
    if isinstance(data, str):
        data = data.encode()
    return hashlib.sha256(data).hexdigest()


def new_credential_id() -> str:
    return secrets.token_hex(32)  # 32 random bytes -> bytes32


def ed25519_verify(pub_hex: str, message: str, sig_hex: str) -> bool:
    try:
        VerifyKey(bytes.fromhex(pub_hex)).verify(message.encode(), bytes.fromhex(sig_hex))
        return True
    except (BadSignatureError, ValueError, TypeError):
        return False


def _scalar(n: int) -> bytes:
    return (n % L).to_bytes(32, "little")


def schnorr_verify(pub_hex: str, context: str, proof: dict) -> bool:
    """Verify non-interactive Schnorr proof of knowledge of the secret scalar for pub (Fiat-Shamir)."""
    try:
        A = bytes.fromhex(pub_hex)
        R = bytes.fromhex(proof["R"])
        s = bytes.fromhex(proof["s"])
        if len(A) != 32 or len(R) != 32 or len(s) != 32 or int.from_bytes(s, "little") >= L:
            return False
        h = hashlib.sha512(b"verichain-zk-v1" + R + A + context.encode()).digest()
        c = int.from_bytes(h, "little") % L
        left = nb.crypto_scalarmult_ed25519_base_noclamp(s)
        right = nb.crypto_core_ed25519_add(R, nb.crypto_scalarmult_ed25519_noclamp(_scalar(c), A))
        return hmac.compare_digest(left, right)
    except Exception:
        return False


# ---------- Merkle tree (selective disclosure of claims) ----------
def _h(a: str, b: str) -> str:
    return sha256_hex(bytes.fromhex(a) + bytes.fromhex(b))


def merkle_root(leaves: list[str]) -> str:
    if not leaves:
        return "00" * 32
    level = list(leaves)
    while len(level) > 1:
        if len(level) % 2:
            level.append(level[-1])
        level = [_h(level[i], level[i + 1]) for i in range(0, len(level), 2)]
    return level[0]


def merkle_proof(leaves: list[str], index: int) -> list[dict]:
    proof, level, idx = [], list(leaves), index
    while len(level) > 1:
        if len(level) % 2:
            level.append(level[-1])
        sib = idx ^ 1
        proof.append({"hash": level[sib], "side": "right" if sib > idx else "left"})
        level = [_h(level[i], level[i + 1]) for i in range(0, len(level), 2)]
        idx //= 2
    return proof


def merkle_verify(leaf: str, proof: list[dict], root: str) -> bool:
    cur = leaf
    for p in proof:
        cur = _h(cur, p["hash"]) if p["side"] == "right" else _h(p["hash"], cur)
    return cur == root


def claim_leaf(key: str, value, salt: str) -> str:
    return sha256_hex(f"{salt}:{key}:{canonical(value)}")


# ---------- off-chain file encryption (AES-256-GCM) ----------
def encrypt_blob(master_key: bytes, data: bytes) -> bytes:
    nonce = os.urandom(12)
    return nonce + AESGCM(master_key).encrypt(nonce, data, b"verichain-file")


def decrypt_blob(master_key: bytes, blob: bytes) -> bytes:
    return AESGCM(master_key).decrypt(blob[:12], blob[12:], b"verichain-file")


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or os.urandom(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return salt.hex() + "$" + dk.hex()


def check_password(password: str, stored: str) -> bool:
    salt_hex, _ = stored.split("$")
    return hmac.compare_digest(hash_password(password, bytes.fromhex(salt_hex)), stored)
