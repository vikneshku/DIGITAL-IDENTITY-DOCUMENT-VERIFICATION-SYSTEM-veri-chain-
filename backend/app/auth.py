import base64, hmac, hashlib, json, time
from fastapi import HTTPException, Request
from .config import SESSION_SECRET


def make_token(uid: int, ttl=60 * 60 * 12) -> str:
    body = base64.urlsafe_b64encode(json.dumps({"uid": uid, "exp": int(time.time()) + ttl}).encode()).decode().rstrip("=")
    sig = hmac.new(SESSION_SECRET, body.encode(), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def read_token(tok: str):
    try:
        body, sig = tok.split(".")
        if not hmac.compare_digest(sig, hmac.new(SESSION_SECRET, body.encode(), hashlib.sha256).hexdigest()):
            return None
        data = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        return data["uid"] if data["exp"] > time.time() else None
    except Exception:
        return None


def bearer(request: Request):
    h = request.headers.get("authorization", "")
    return h[7:] if h.lower().startswith("bearer ") else request.query_params.get("token", "")


class RateLimiter:
    def __init__(self, limit, window):
        self.limit, self.window, self.hits = limit, window, {}

    def check(self, key):
        now = time.time()
        q = [t for t in self.hits.get(key, []) if now - t < self.window]
        if len(q) >= self.limit:
            raise HTTPException(429, "Too many attempts. Please wait a minute and try again.")
        q.append(now)
        self.hits[key] = q
