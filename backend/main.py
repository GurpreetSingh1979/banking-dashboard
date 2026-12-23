import csv
import io
import re
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel

from db import create_token, get_conn, init_db, verify_password, verify_token

BASE_DIR = Path(__file__).resolve().parent.parent
SAMPLE_DIR = BASE_DIR / "sample_data"

app = FastAPI(title="Consolidated Bank & Payment Dashboard")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    init_db()


# ---------- Auth ----------
class LoginPayload(BaseModel):
    username: str
    password: str


def get_current_user(authorization: Optional[str] = Header(default=None)) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required")
    token = authorization.split(" ", 1)[1].strip()
    user = verify_token(token)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid or expired session")
    return user


def require_role(allowed_roles: set[str]):
    def checker(user: dict = Depends(get_current_user)) -> dict:
        if user["role"] not in allowed_roles:
            raise HTTPException(status_code=403, detail=f"Role {user['role']} is not permitted for this action")
        return user
    return checker


@app.post("/api/login")
def login(payload: LoginPayload):
    conn = get_conn()
    row = conn.execute(
        "SELECT username, full_name, role, password_hash FROM users WHERE username = ?",
        (payload.username.strip(),),
    ).fetchone()
    conn.close()
    if not row or not verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid username or password")
    token = create_token(row["username"], row["role"])
    return {
        "token": token,
        "username": row["username"],
        "full_name": row["full_name"],
        "role": row["role"],
    }


@app.get("/api/me")
def me(user: dict = Depends(get_current_user)):
    return user


# ---------- CSV & Email Alert Parsing ----------
def parse_amount(raw: str) -> float:
    cleaned = re.sub(r"[₹,\s]", "", str(raw or ""))
    try:
        return float(cleaned)
    except ValueError:
        return 0.0


def normalize_last4(acc: str) -> str:
    m = re.search(r"(\d{4})\b", str(acc or ""))
    return m.group(1) if m else str(acc or "").upper()


def infer_bank_and_account(filename: str, headers: list[str]) -> tuple[str, str]:
    name = (filename or "").lower()
    lower_h = [h.lower() for h in headers]
    if "hdfc" in name or any("chq./ref.no." in h for h in lower_h):
        bank = "HDFC Bank"
    elif "icici" in name or any("transaction remarks" in h for h in lower_h):
        bank = "ICICI Bank"
    elif "sbi" in name:
        bank = "SBI"
    elif "axis" in name:
        bank = "Axis Bank"
    else:
        bank = "Other Bank"

    m = re.search(r"(?:xx|x{2,}|ac[_-]?)(\d{4})", filename or "", re.I) or re.search(r"(\d{4})", filename or "")
    account = f"XX{m.group(1)}" if m else "XX0000"
    return bank, account


def pick_column(headers: list[str], candidates: list[str]) -> int:
    lower = [h.lower().strip() for h in headers]
    for cand in candidates:
        if cand in lower:
            return lower.index(cand)
    for cand in candidates:
        for idx, h in enumerate(lower):
            if cand in h:
                return idx
    return -1


def parse_csv_text(text: str, filename: str) -> list[dict]:
    clean = text.lstrip("\ufeff")
    rows = [r for r in csv.reader(io.StringIO(clean)) if any(cell.strip() for cell in r)]
    if len(rows) < 2:
        return []

    keywords = ("date", "narration", "remarks", "description", "particulars", "amount", "withdrawal", "deposit", "debit", "credit")
    header_idx = 0
    for i, row in enumerate(rows[:20]):
        hits = sum(1 for c in row if any(k in c.lower() for k in keywords))
        if hits >= 3:
            header_idx = i
            break

    headers = rows[header_idx]
    bank, account = infer_bank_and_account(filename, headers)

    col_date = pick_column(headers, ["transaction date", "txn date", "date", "value dt", "value date"])
    col_narr = pick_column(headers, ["narration", "transaction remarks", "description", "particulars", "remarks"])
    col_txid = pick_column(headers, ["transaction id", "txn id", "chq./ref.no.", "utr", "ref no", "reference no", "reference"])
    col_debit = pick_column(headers, ["withdrawal amt.", "withdrawal amount (inr )", "withdrawal", "debit", "dr"])
    col_credit = pick_column(headers, ["deposit amt.", "deposit amount (inr )", "deposit", "credit", "cr"])
    col_bal = pick_column(headers, ["closing balance", "balance (inr )", "balance"])

    parsed = []
    for i, r in enumerate(rows[header_idx + 1 :], start=header_idx + 1):
        date = r[col_date].strip() if 0 <= col_date < len(r) else ""
        narr = r[col_narr].strip() if 0 <= col_narr < len(r) else ""
        if not date and not narr:
            continue
        debit = parse_amount(r[col_debit]) if 0 <= col_debit < len(r) else 0.0
        credit = parse_amount(r[col_credit]) if 0 <= col_credit < len(r) else 0.0
        if debit == 0 and credit == 0:
            continue
        tx_type = "CREDIT" if credit > 0 else "DEBIT"
        amount = credit if credit > 0 else debit
        tx_id = r[col_txid].strip() if 0 <= col_txid < len(r) else ""
        bal = parse_amount(r[col_bal]) if (0 <= col_bal < len(r) and r[col_bal].strip()) else None
        parsed.append({
            "id": f"{bank}-{account}-{date}-{amount}-{tx_id or i}",
            "date": date,
            "bank": bank,
            "account": account,
            "narration": narr or "Bank Transaction",
            "type": tx_type,
            "amount": amount,
            "tx_id": tx_id,
            "balance": bal,
            "source": "CSV",
            "email_matched": 0,
        })
    return parsed


def parse_email_alert_text(text: str) -> dict:
    clean = re.sub(r"\s+", " ", text).strip()
    amt_m = re.search(r"(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)", clean, re.I)
    acc_m = re.search(r"account\s*(?:no\.?|number)?\s*(?:ending\s*(?:in|with))?\s*([x*\d]*\d{4})", clean, re.I)
    payee_m = re.search(r"transfer to payee\s+([a-z0-9 &._-]+?)(?:\s+via|\.|,|$)", clean, re.I)

    amount = parse_amount(amt_m.group(1)) if amt_m else 0.0
    tx_type = "CREDIT" if re.search(r"(credited|received|deposited)", clean, re.I) else "DEBIT"
    account = f"XX{normalize_last4(acc_m.group(1))}" if acc_m else "XX0000"

    bank = "Bank"
    for b_key, b_name in [("hdfc", "HDFC Bank"), ("icici", "ICICI Bank"), ("sbi", "SBI"), ("axis", "Axis Bank")]:
        if re.search(b_key, clean, re.I):
            bank = b_name
            break

    payee = payee_m.group(1).strip() if payee_m else ""
    narration = f"Email Alert: Transfer to payee {payee}" if payee else f"Email Alert: {tx_type} of INR {amount:.2f}"
    return {
        "id": f"ALERT-{int(time.time() * 1000)}",
        "date": datetime.now().strftime("%d/%m/%Y"),
        "bank": bank,
        "account": account,
        "narration": narration,
        "payee": payee,
        "type": tx_type,
        "amount": amount,
    }


def reconcile_alerts_in_db(conn) -> None:
    conn.execute("DELETE FROM transactions WHERE source = 'EMAIL'")
    conn.execute("UPDATE transactions SET email_matched = 0 WHERE source = 'CSV'")
    alerts = conn.execute("SELECT * FROM email_alerts").fetchall()
    csv_rows = conn.execute("SELECT * FROM transactions WHERE source = 'CSV'").fetchall()

    used_csv_ids = set()
    for alert in alerts:
        acc4 = normalize_last4(alert["account"])
        matched_row = None
        for row in csv_rows:
            if row["id"] in used_csv_ids:
                continue
            if (
                normalize_last4(row["account"]) == acc4
                and row["type"] == alert["type"]
                and abs(row["amount"] - alert["amount"]) < 0.01
            ):
                if alert["payee"] and alert["payee"].lower() not in row["narration"].lower():
                    continue
                matched_row = row
                break

        if matched_row:
            used_csv_ids.add(matched_row["id"])
            conn.execute("UPDATE transactions SET email_matched = 1 WHERE id = ?", (matched_row["id"],))
            conn.execute("UPDATE email_alerts SET matched_tx_id = ? WHERE id = ?", (matched_row["tx_id"], alert["id"]))
        else:
            conn.execute(
                """INSERT OR REPLACE INTO transactions
                   (id, date, bank, account, narration, type, amount, tx_id, balance, source, email_matched)
                   VALUES (?, ?, ?, ?, ?, ?, ?, '', NULL, 'EMAIL', 0)""",
                (alert["id"], alert["date"], alert["bank"], alert["account"], alert["narration"], alert["type"], alert["amount"]),
            )


# ---------- Transactions Endpoints ----------
@app.get("/api/transactions")
def list_transactions(user: dict = Depends(get_current_user)):
    conn = get_conn()
    rows = [dict(r) for r in conn.execute("SELECT * FROM transactions ORDER BY rowid DESC").fetchall()]
    conn.close()
    return rows


@app.post("/api/transactions/upload-csv")
async def upload_csv(files: list[UploadFile] = File(...), user: dict = Depends(get_current_user)):
    conn = get_conn()
    inserted = 0
    for f in files:
        content = (await f.read()).decode("utf-8", errors="replace")
        for row in parse_csv_text(content, f.filename or "statement.csv"):
            conn.execute(
                """INSERT OR IGNORE INTO transactions
                   (id, date, bank, account, narration, type, amount, tx_id, balance, source, email_matched)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (row["id"], row["date"], row["bank"], row["account"], row["narration"], row["type"], row["amount"], row["tx_id"], row["balance"], row["source"], row["email_matched"]),
            )
            inserted += 1
    reconcile_alerts_in_db(conn)
    conn.commit()
    conn.close()
    return {"inserted": inserted}


class EmailAlertPayload(BaseModel):
    text: str


@app.post("/api/transactions/email-alert")
def add_email_alert(payload: EmailAlertPayload, user: dict = Depends(get_current_user)):
    alert = parse_email_alert_text(payload.text)
    conn = get_conn()
    conn.execute(
        """INSERT INTO email_alerts (id, date, bank, account, narration, payee, type, amount, matched_tx_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')""",
        (alert["id"], alert["date"], alert["bank"], alert["account"], alert["narration"], alert["payee"], alert["type"], alert["amount"]),
    )
    reconcile_alerts_in_db(conn)
    conn.commit()
    conn.close()
    return {"ok": True}


@app.post("/api/transactions/load-demo")
def load_demo(user: dict = Depends(get_current_user)):
    conn = get_conn()
    conn.execute("DELETE FROM transactions")
    conn.execute("DELETE FROM email_alerts")
    conn.execute("DELETE FROM payment_requests")

    alert_file = BASE_DIR / "email alert.txt"
    if alert_file.exists():
        alert = parse_email_alert_text(alert_file.read_text(encoding="utf-8", errors="replace"))
        conn.execute(
            """INSERT INTO email_alerts (id, date, bank, account, narration, payee, type, amount, matched_tx_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')""",
            (alert["id"], alert["date"], alert["bank"], alert["account"], alert["narration"], alert["payee"], alert["type"], alert["amount"]),
        )

    for csv_path in sorted(SAMPLE_DIR.glob("*.csv")):
        for row in parse_csv_text(csv_path.read_text(encoding="utf-8", errors="replace"), csv_path.name):
            conn.execute(
                """INSERT OR IGNORE INTO transactions
                   (id, date, bank, account, narration, type, amount, tx_id, balance, source, email_matched)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (row["id"], row["date"], row["bank"], row["account"], row["narration"], row["type"], row["amount"], row["tx_id"], row["balance"], row["source"], row["email_matched"]),
            )

    demo_reqs = [
        ("REQ-101", "21/12/2026", "Apex Office Supplies", "918273645501", "HDFC0001234", "HDFC Bank (XX7790)", 14500.0, "NEFT", "Stationery & Printer Ink", "PENDING_VALIDATION", "", "maker1", "", ""),
        ("REQ-102", "21/12/2026", "Metro Logistics", "502000112233", "ICIC0000412", "ICICI Bank (XX4412)", 32000.0, "IMPS", "December Freight Charges", "VALIDATED", "", "maker1", "validator1", ""),
        ("REQ-103", "18/12/2026", "Seer", "881122334455", "HDFC0000991", "HDFC Bank (XX7790)", 70000.0, "NEFT", "Transfer to payee Seer", "PAID", "HDFC000948271654", "maker1", "validator1", "payer1"),
    ]
    conn.executemany(
        """INSERT INTO payment_requests
           (req_id, date, payee, payee_account, ifsc, from_account, amount, mode, remarks, status, tx_id, created_by, validated_by, paid_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        demo_reqs,
    )

    reconcile_alerts_in_db(conn)
    conn.commit()
    conn.close()
    return {"ok": True}


@app.delete("/api/transactions/clear")
def clear_all(user: dict = Depends(get_current_user)):
    conn = get_conn()
    conn.execute("DELETE FROM transactions")
    conn.execute("DELETE FROM email_alerts")
    conn.execute("DELETE FROM payment_requests")
    conn.commit()
    conn.close()
    return {"ok": True}


# ---------- Payment Approvals Workflow ----------
class PaymentRequestPayload(BaseModel):
    payee: str
    payee_account: str = ""
    ifsc: str = ""
    from_account: str
    amount: float
    mode: str
    remarks: str


class ValidatePayload(BaseModel):
    decision: str  # APPROVE or REJECT


class PayPayload(BaseModel):
    tx_id: str


@app.get("/api/requests")
def list_requests(user: dict = Depends(get_current_user)):
    conn = get_conn()
    rows = [dict(r) for r in conn.execute("SELECT * FROM payment_requests ORDER BY rowid DESC").fetchall()]
    conn.close()
    return rows


@app.post("/api/requests")
def create_request(payload: PaymentRequestPayload, user: dict = Depends(require_role({"MAKER"}))):
    if payload.amount <= 0 or not payload.payee.strip():
        raise HTTPException(status_code=400, detail="Valid payee and positive amount are required")
    conn = get_conn()
    count = conn.execute("SELECT COUNT(*) FROM payment_requests").fetchone()[0]
    req_id = f"REQ-{101 + count}"
    today = datetime.now().strftime("%d/%m/%Y")
    conn.execute(
        """INSERT INTO payment_requests
           (req_id, date, payee, payee_account, ifsc, from_account, amount, mode, remarks, status, tx_id, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_VALIDATION', '', ?)""",
        (req_id, today, payload.payee.strip(), payload.payee_account.strip(), payload.ifsc.strip().upper(), payload.from_account, payload.amount, payload.mode, payload.remarks.strip(), user["username"]),
    )
    conn.commit()
    conn.close()
    return {"req_id": req_id}


@app.post("/api/requests/{req_id}/validate")
def validate_request(req_id: str, payload: ValidatePayload, user: dict = Depends(require_role({"VALIDATOR"}))):
    conn = get_conn()
    req = conn.execute("SELECT * FROM payment_requests WHERE req_id = ?", (req_id,)).fetchone()
    if not req:
        conn.close()
        raise HTTPException(status_code=404, detail="Request not found")
    if req["status"] != "PENDING_VALIDATION":
        conn.close()
        raise HTTPException(status_code=400, detail="Request is not pending validation")

    new_status = "VALIDATED" if payload.decision.upper() == "APPROVE" else "REJECTED"
    conn.execute(
        "UPDATE payment_requests SET status = ?, validated_by = ? WHERE req_id = ?",
        (new_status, user["username"], req_id),
    )
    conn.commit()
    conn.close()
    return {"req_id": req_id, "status": new_status}


@app.post("/api/requests/{req_id}/pay")
def mark_paid(req_id: str, payload: PayPayload, user: dict = Depends(require_role({"PAYER"}))):
    utr = payload.tx_id.strip()
    if not utr:
        raise HTTPException(status_code=400, detail="Transaction ID / UTR is required")
    conn = get_conn()
    req = conn.execute("SELECT * FROM payment_requests WHERE req_id = ?", (req_id,)).fetchone()
    if not req:
        conn.close()
        raise HTTPException(status_code=404, detail="Request not found")
    if req["status"] != "VALIDATED":
        conn.close()
        raise HTTPException(status_code=400, detail="Only VALIDATED requests can be marked paid")

    conn.execute(
        "UPDATE payment_requests SET status = 'PAID', tx_id = ?, paid_by = ? WHERE req_id = ?",
        (utr, user["username"], req_id),
    )

    bank_part, _, acc_part = req["from_account"].partition(" (")
    account = acc_part.rstrip(")") if acc_part else "XX0000"
    conn.execute(
        """INSERT OR REPLACE INTO transactions
           (id, date, bank, account, narration, type, amount, tx_id, balance, source, email_matched)
           VALUES (?, ?, ?, ?, ?, 'DEBIT', ?, ?, NULL, 'CSV', 0)""",
        (f"PAID-{req_id}-{utr}", req["date"], bank_part or "Bank", account, f"{req['mode']} TO {req['payee'].upper()} - {req['remarks']}", req["amount"], utr),
    )
    conn.commit()
    conn.close()
    return {"req_id": req_id, "status": "PAID", "tx_id": utr}


@app.get("/api/requests/export-bulk")
def export_bulk_payment_csv(user: dict = Depends(require_role({"PAYER", "VALIDATOR"}))):
    conn = get_conn()
    rows = conn.execute("SELECT * FROM payment_requests WHERE status = 'VALIDATED' ORDER BY rowid ASC").fetchall()
    conn.close()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Req_ID", "Payment_Mode", "From_Account", "Beneficiary_Name", "Beneficiary_Account_UPI", "IFSC", "Amount_INR", "Remarks"])
    for r in rows:
        writer.writerow([r["req_id"], r["mode"], r["from_account"], r["payee"], r["payee_account"], r["ifsc"], f"{r['amount']:.2f}", r["remarks"]])

    return Response(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="bank_bulk_payments_{datetime.now().strftime("%Y-%m-%d")}.csv"'},
    )


# ---------- Static Frontend ----------
@app.get("/")
def serve_index():
    return FileResponse(BASE_DIR / "index.html")


@app.get("/styles.css")
def serve_css():
    return FileResponse(BASE_DIR / "styles.css")


@app.get("/app.js")
def serve_js():
    return FileResponse(BASE_DIR / "app.js")
