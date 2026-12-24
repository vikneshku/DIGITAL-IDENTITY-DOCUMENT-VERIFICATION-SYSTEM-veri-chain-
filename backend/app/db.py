import sqlite3, threading
from .config import DATA


class DB:
    def __init__(self, path=None):
        self.conn = sqlite3.connect(str(path or DATA / "verichain.db"), check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.lock = threading.RLock()
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.executescript(SCHEMA)
        self.conn.commit()

    def execute(self, sql, args=()):
        with self.lock:
            cur = self.conn.execute(sql, args)
            self.conn.commit()
            return cur

    def one(self, sql, args=()):
        with self.lock:
            return self.conn.execute(sql, args).fetchone()

    def all(self, sql, args=()):
        with self.lock:
            return self.conn.execute(sql, args).fetchall()


SCHEMA = """
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  pw_hash TEXT NOT NULL, role TEXT NOT NULL, did TEXT, pub TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS institutions(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER UNIQUE, name TEXT,
  registration_ref TEXT, status TEXT DEFAULT 'pending', reviewed_at INTEGER);
CREATE TABLE IF NOT EXISTS credentials(id TEXT PRIMARY KEY, holder_user_id INTEGER, holder_did TEXT, issuer_user_id INTEGER,
  issuer_did TEXT, cred_type TEXT, title TEXT, doc_hash TEXT, claims_root TEXT, claims_json TEXT, storage_key TEXT,
  file_name TEXT, mime TEXT, tx_id TEXT, height INTEGER, issued_at INTEGER, status TEXT, prepared_at INTEGER);
CREATE TABLE IF NOT EXISTS presentations(token TEXT PRIMARY KEY, credential_id TEXT, holder_did TEXT, body TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS audit_logs(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, actor TEXT, action TEXT, ref TEXT, detail TEXT);
CREATE TABLE IF NOT EXISTS verifications(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, credential_id TEXT, mode TEXT, result TEXT, ms REAL);
"""
