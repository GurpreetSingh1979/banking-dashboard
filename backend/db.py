import hashlib
import hmac
import os
import secrets
import sqlite3
from pathlib import Path

DATA_DIR = Path(__file__).resolve().parent.parent / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "banking.db"
SECRET_KEY = os.environ.get("APP_SECRET_KEY", "dev-banking-dashboard-secret-change-in-prod")


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def hash_password(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt, expected = stored_hash.split("$", 1)
        return hmac.compare_digest(hash_password(password, salt).split("$", 1)[1], expected)
    except ValueError:
        return False


def create_token(username: str, role: str) -> str:
    payload = f"{username}:{role}"
    sig = hmac.new(SECRET_KEY.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}:{sig}"


def verify_token(token: str) -> dict | None:
    if not token or token.count(":") != 2:
        return None
    username, role, sig = token.split(":", 2)
    payload = f"{username}:{role}"
    expected = hmac.new(SECRET_KEY.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    return {"username": username, "role": role}


def init_db() -> None:
    conn = get_conn()
    cur = conn.cursor()

    cur.execute("""
        CREATE TABLE IF NOT EXISTS users (
            username TEXT PRIMARY KEY,
            full_name TEXT NOT NULL,
            role TEXT NOT NULL,
            password_hash TEXT NOT NULL
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS transactions (
            id TEXT PRIMARY KEY,
            date TEXT NOT NULL,
            bank TEXT NOT NULL,
            account TEXT NOT NULL,
            narration TEXT NOT NULL,
            type TEXT NOT NULL,
            amount REAL NOT NULL,
            tx_id TEXT DEFAULT '',
            balance REAL,
            source TEXT NOT NULL,
            email_matched INTEGER DEFAULT 0
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS email_alerts (
            id TEXT PRIMARY KEY,
            date TEXT NOT NULL,
            bank TEXT NOT NULL,
            account TEXT NOT NULL,
            narration TEXT NOT NULL,
            payee TEXT DEFAULT '',
            type TEXT NOT NULL,
            amount REAL NOT NULL,
            matched_tx_id TEXT DEFAULT ''
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS payment_requests (
            req_id TEXT PRIMARY KEY,
            date TEXT NOT NULL,
            payee TEXT NOT NULL,
            payee_account TEXT DEFAULT '',
            ifsc TEXT DEFAULT '',
            from_account TEXT NOT NULL,
            amount REAL NOT NULL,
            mode TEXT NOT NULL,
            remarks TEXT NOT NULL,
            status TEXT NOT NULL,
            tx_id TEXT DEFAULT '',
            created_by TEXT DEFAULT '',
            validated_by TEXT DEFAULT '',
            paid_by TEXT DEFAULT ''
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS bulk_upload_batches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            filename TEXT NOT NULL,
            uploaded_by TEXT NOT NULL,
            uploaded_at TEXT NOT NULL,
            row_count INTEGER NOT NULL,
            total_amount REAL NOT NULL,
            csv_content TEXT NOT NULL
        )
    """)

    cur.execute("""
        CREATE TABLE IF NOT EXISTS email_sync_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            imap_host TEXT DEFAULT '',
            imap_port INTEGER DEFAULT 993,
            imap_user TEXT DEFAULT '',
            imap_password TEXT DEFAULT '',
            imap_folder TEXT DEFAULT 'INBOX',
            last_sync_at TEXT DEFAULT ''
        )
    """)

    # Seed default 3-person users if empty
    cur.execute("SELECT COUNT(*) FROM users")
    if cur.fetchone()[0] == 0:
        default_users = [
            ("maker1", "Person 1 (Request Maker)", "MAKER", hash_password("maker123")),
            ("validator1", "Person 2 (Validator)", "VALIDATOR", hash_password("valid123")),
            ("payer1", "Person 3 (Payment Maker)", "PAYER", hash_password("payer123")),
        ]
        cur.executemany(
            "INSERT INTO users (username, full_name, role, password_hash) VALUES (?, ?, ?, ?)",
            default_users,
        )

    conn.commit()
    conn.close()
