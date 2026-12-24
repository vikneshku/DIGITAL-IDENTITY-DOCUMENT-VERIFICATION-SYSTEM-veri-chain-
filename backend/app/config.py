import os, secrets, json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = Path(os.environ.get("VERICHAIN_DATA", ROOT / "data"))
DATA.mkdir(parents=True, exist_ok=True)
(DATA / "files").mkdir(exist_ok=True)
(DATA / "keys").mkdir(exist_ok=True)
FRONTEND = ROOT / "frontend"
BASE_URL = os.environ.get("VERICHAIN_BASE_URL", "http://localhost:8000").rstrip("/")
ADMIN_EMAIL = os.environ.get("VERICHAIN_ADMIN_EMAIL", "admin@verichain.local")
ADMIN_PASSWORD = os.environ.get("VERICHAIN_ADMIN_PASSWORD", "Admin@12345")
N_VALIDATORS = 5
MAX_UPLOAD = 10 * 1024 * 1024


def _secret(name: str, nbytes: int = 32) -> bytes:
    p = DATA / "keys" / name
    if not p.exists():
        p.write_bytes(secrets.token_bytes(nbytes))
        try:
            os.chmod(p, 0o600)
        except OSError:
            pass
    return p.read_bytes()


SESSION_SECRET = _secret("session.key")
FILE_KEY = _secret("storage_aes256.key")
