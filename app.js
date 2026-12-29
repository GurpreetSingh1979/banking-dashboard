// Consolidated Bank & Payment Dashboard (FastAPI + SQLite Edition)

const API_BASE = ""; // Same origin when served by FastAPI

const state = {
  token: localStorage.getItem("bank_dash_token") || "",
  user: JSON.parse(localStorage.getItem("bank_dash_user") || "null"),
  transactions: [],
  paymentRequests: [],
  bulkUploads: [],
  activeTab: "SUMMARY",
  filters: {
    search: "",
    bank: "ALL",
    type: "ALL",
  },
};

const SAMPLE_EMAIL_ALERT = `Dear Customer,

Thank you for banking with HDFC Bank.

Rs. 70000 has been deducted from your Account No. ending in XX7790 for a Transfer to payee Seer via HDFC Bank Online Banking.

Not you?Call 18002586161/SMS 'BLOCK OB' to 7308080808 from your registered mobile number.

Warm Regards,
HDFC Bank`;

const el = {
  userBadge: document.getElementById("userBadge"),
  btnLogout: document.getElementById("btnLogout"),
  btnLoadDemo: document.getElementById("btnLoadDemo"),
  csvFileInput: document.getElementById("csvFileInput"),
  btnOpenAlertModal: document.getElementById("btnOpenAlertModal"),
  btnOpenSyncModal: document.getElementById("btnOpenSyncModal"),
  btnCloseAlertModal: document.getElementById("btnCloseAlertModal"),
  btnExportCsv: document.getElementById("btnExportCsv"),
  btnClearAll: document.getElementById("btnClearAll"),
  alertModal: document.getElementById("alertModal"),
  syncModal: document.getElementById("syncModal"),
  btnCloseSyncModal: document.getElementById("btnCloseSyncModal"),
  syncConfigForm: document.getElementById("syncConfigForm"),
  imapHost: document.getElementById("imapHost"),
  imapPort: document.getElementById("imapPort"),
  imapUser: document.getElementById("imapUser"),
  imapPassword: document.getElementById("imapPassword"),
  syncStatusMsg: document.getElementById("syncStatusMsg"),
  btnRunEmailSync: document.getElementById("btnRunEmailSync"),
  upiModal: document.getElementById("upiModal"),
  btnCloseUpiModal: document.getElementById("btnCloseUpiModal"),
  upiSummaryText: document.getElementById("upiSummaryText"),
  upiQrImg: document.getElementById("upiQrImg"),
  upiDeepLink: document.getElementById("upiDeepLink"),
  alertTextInput: document.getElementById("alertTextInput"),
  btnUseSampleAlert: document.getElementById("btnUseSampleAlert"),
  btnParseAlert: document.getElementById("btnParseAlert"),
  loginModal: document.getElementById("loginModal"),
  loginForm: document.getElementById("loginForm"),
  loginUsername: document.getElementById("loginUsername"),
  loginPassword: document.getElementById("loginPassword"),
  loginError: document.getElementById("loginError"),
  searchInput: document.getElementById("searchInput"),
  filterBank: document.getElementById("filterBank"),
  filterType: document.getElementById("filterType"),
  kpiTotalTx: document.getElementById("kpiTotalTx"),
  kpiAccountsCount: document.getElementById("kpiAccountsCount"),
  kpiTotalCredits: document.getElementById("kpiTotalCredits"),
  kpiCreditCount: document.getElementById("kpiCreditCount"),
  kpiTotalDebits: document.getElementById("kpiTotalDebits"),
  kpiDebitCount: document.getElementById("kpiDebitCount"),
  kpiNetFlow: document.getElementById("kpiNetFlow"),
  kpiIdCoverageSub: document.getElementById("kpiIdCoverageSub"),
  accountsSection: document.getElementById("accountsSection"),
  accountsGrid: document.getElementById("accountsGrid"),
  tableCount: document.getElementById("tableCount"),
  txTableBody: document.getElementById("txTableBody"),
  tableCard: document.querySelector(".table-card"),
  tabSummary: document.getElementById("tabSummary"),
  tabApprovals: document.getElementById("tabApprovals"),
  badgePendingApprovals: document.getElementById("badgePendingApprovals"),
  summaryView: document.getElementById("summaryView"),
  approvalsView: document.getElementById("approvalsView"),
  roleHelpText: document.getElementById("roleHelpText"),
  btnApproveSelected: document.getElementById("btnApproveSelected"),
  btnRejectSelected: document.getElementById("btnRejectSelected"),
  btnApproveAll: document.getElementById("btnApproveAll"),
  btnPaySelected: document.getElementById("btnPaySelected"),
  btnPayAll: document.getElementById("btnPayAll"),
  btnExportBulk: document.getElementById("btnExportBulk"),
  wfSelectAll: document.getElementById("wfSelectAll"),
  makerFormCard: document.getElementById("makerFormCard"),
  bulkUploadsCard: document.getElementById("bulkUploadsCard"),
  bulkUploadsList: document.getElementById("bulkUploadsList"),
  btnDownloadBulkTemplate: document.getElementById("btnDownloadBulkTemplate"),
  bulkReqCsvInput: document.getElementById("bulkReqCsvInput"),
  paymentRequestForm: document.getElementById("paymentRequestForm"),
  reqPayee: document.getElementById("reqPayee"),
  reqPayeeAcc: document.getElementById("reqPayeeAcc"),
  reqIfsc: document.getElementById("reqIfsc"),
  reqAccount: document.getElementById("reqAccount"),
  reqAmount: document.getElementById("reqAmount"),
  reqMode: document.getElementById("reqMode"),
  reqRemarks: document.getElementById("reqRemarks"),
  wfPendingVal: document.getElementById("wfPendingVal"),
  wfReadyPay: document.getElementById("wfReadyPay"),
  wfPaid: document.getElementById("wfPaid"),
  wfRejected: document.getElementById("wfRejected"),
  wfTableCount: document.getElementById("wfTableCount"),
  wfTableBody: document.getElementById("wfTableBody"),
};

// ---------- Helpers ----------
function formatINR(num) {
  if (num === null || num === undefined || Number.isNaN(num)) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token) {
    headers["Authorization"] = `Bearer ${state.token}`;
  }
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (res.status === 401) {
    logoutUser();
    throw new Error("Session expired. Please sign in again.");
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Request failed" }));
    throw new Error(err.detail || "Request failed");
  }
  return res;
}

// ---------- Auth ----------
function showLoginModal() {
  el.loginModal.hidden = false;
  el.userBadge.hidden = true;
  el.btnLogout.hidden = true;
}

function setLoggedIn(userData, token) {
  state.user = userData;
  state.token = token;
  localStorage.setItem("bank_dash_token", token);
  localStorage.setItem("bank_dash_user", JSON.stringify(userData));
  el.loginModal.hidden = true;
  el.userBadge.textContent = `${userData.full_name} (${userData.role})`;
  el.userBadge.hidden = false;
  el.btnLogout.hidden = false;
}

function logoutUser() {
  state.user = null;
  state.token = "";
  localStorage.removeItem("bank_dash_token");
  localStorage.removeItem("bank_dash_user");
  state.transactions = [];
  state.paymentRequests = [];
  state.bulkUploads = [];
  render();
  showLoginModal();
}

async function syncAllData() {
  if (!state.token) return;
  const [txRes, reqRes, batchRes] = await Promise.all([
    apiFetch("/api/transactions"),
    apiFetch("/api/requests"),
    apiFetch("/api/requests/bulk-uploads"),
  ]);
  state.transactions = await txRes.json();
  state.paymentRequests = await reqRes.json();
  state.bulkUploads = await batchRes.json();
  render();
}

// ---------- Rendering ----------
function getFilteredTransactions() {
  const { search, bank, type } = state.filters;
  const q = search.trim().toLowerCase();
  return state.transactions.filter((tx) => {
    if (bank !== "ALL" && tx.bank !== bank) return false;
    if (type !== "ALL" && tx.type !== type) return false;
    if (q) {
      const hay = `${tx.narration} ${tx.tx_id} ${tx.bank} ${tx.account} ${tx.date}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function updateFilterDropdowns() {
  const banks = [...new Set(state.transactions.map((t) => t.bank))].sort();
  const currentBank = state.filters.bank;
  el.filterBank.innerHTML = `<option value="ALL">All Banks</option>` +
    banks.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join("");
  el.filterBank.value = banks.includes(currentBank) ? currentBank : "ALL";
  state.filters.bank = el.filterBank.value;
}

function renderKPIs(allTx) {
  const credits = allTx.filter((t) => t.type === "CREDIT");
  const debits = allTx.filter((t) => t.type === "DEBIT");
  const totalCredit = credits.reduce((s, t) => s + t.amount, 0);
  const totalDebit = debits.reduce((s, t) => s + t.amount, 0);
  const net = totalCredit - totalDebit;
  const withId = allTx.filter((t) => Boolean(t.tx_id)).length;
  const uniqueAccounts = new Set(allTx.map((t) => `${t.bank}-${t.account}`)).size;

  el.kpiTotalTx.textContent = String(allTx.length);
  el.kpiAccountsCount.textContent = `${uniqueAccounts} account${uniqueAccounts === 1 ? "" : "s"}`;
  el.kpiTotalCredits.textContent = formatINR(totalCredit);
  el.kpiCreditCount.textContent = `${credits.length} entr${credits.length === 1 ? "y" : "ies"}`;
  el.kpiTotalDebits.textContent = formatINR(totalDebit);
  el.kpiDebitCount.textContent = `${debits.length} entr${debits.length === 1 ? "y" : "ies"}`;
  el.kpiNetFlow.textContent = formatINR(net);
  el.kpiNetFlow.className = `kpi-value ${net >= 0 ? "text-credit" : "text-debit"}`;
  el.kpiIdCoverageSub.textContent = `${withId} with Transaction ID`;
  el.btnExportCsv.disabled = allTx.length === 0;
}

function renderAccounts(allTx) {
  if (allTx.length === 0) {
    el.accountsSection.hidden = true;
    el.accountsGrid.innerHTML = "";
    return;
  }

  const byAccount = new Map();
  for (const tx of allTx) {
    const key = `${tx.bank}::${tx.account}`;
    if (!byAccount.has(key)) {
      byAccount.set(key, { bank: tx.bank, account: tx.account, credits: 0, debits: 0, count: 0 });
    }
    const entry = byAccount.get(key);
    entry.count++;
    if (tx.type === "CREDIT") entry.credits += tx.amount;
    else entry.debits += tx.amount;
  }

  el.accountsSection.hidden = false;
  el.accountsGrid.innerHTML = [...byAccount.values()]
    .map((acc) => {
      const isActive = state.filters.bank === acc.bank;
      return `
        <div class="account-card ${isActive ? "active" : ""}" data-bank="${escapeHtml(acc.bank)}">
          <div class="account-card-top">
            <span class="account-bank">${escapeHtml(acc.bank)}</span>
            <span class="account-no">${escapeHtml(acc.account)}</span>
          </div>
          <div class="account-stats">
            <span class="text-credit">+${formatINR(acc.credits)}</span>
            <span class="text-debit">-${formatINR(acc.debits)}</span>
            <span>${acc.count} txns</span>
          </div>
        </div>`;
    })
    .join("");

  el.accountsGrid.querySelectorAll(".account-card").forEach((card) => {
    card.addEventListener("click", () => {
      const b = card.dataset.bank;
      state.filters.bank = state.filters.bank === b ? "ALL" : b;
      el.filterBank.value = state.filters.bank;
      render();
    });
  });
}

function renderTable(filtered) {
  el.tableCount.textContent = `Showing ${filtered.length} of ${state.transactions.length} transactions`;

  if (filtered.length === 0) {
    el.txTableBody.innerHTML = `
      <tr class="empty-row">
        <td colspan="7">
          <div class="empty-state">
            <p><strong>No matching transactions.</strong></p>
            <p>Click <strong>Load Demo Data</strong>, upload bank CSV files, or adjust your filters.</p>
          </div>
        </td>
      </tr>`;
    return;
  }

  el.txTableBody.innerHTML = filtered
    .map((tx) => {
      const typeBadge =
        tx.type === "CREDIT"
          ? `<span class="badge badge-credit">CREDIT</span>`
          : `<span class="badge badge-debit">DEBIT</span>`;

      const txIdCell = tx.tx_id
        ? `<span class="tx-id-cell">${escapeHtml(tx.tx_id)}</span>`
        : `<span class="tx-id-pending">Pending CSV</span>`;

      let statusBadge = `<span class="badge badge-csv">CSV</span>`;
      if (tx.email_matched) {
        statusBadge = `<span class="badge badge-matched">Email + CSV</span>`;
      } else if (!tx.tx_id) {
        statusBadge = `<span class="badge badge-pending">Email Only</span>`;
      }

      return `
        <tr>
          <td>${escapeHtml(tx.date)}</td>
          <td>
            <strong>${escapeHtml(tx.bank)}</strong><br/>
            <span class="account-no">${escapeHtml(tx.account)}</span>
          </td>
          <td class="narration-main">${escapeHtml(tx.narration)}</td>
          <td>${typeBadge}</td>
          <td class="num ${tx.type === "CREDIT" ? "text-credit" : "text-debit"}">
            ${tx.type === "CREDIT" ? "+" : "-"}${formatINR(tx.amount)}
          </td>
          <td>${txIdCell}</td>
          <td>${statusBadge}</td>
        </tr>`;
    })
    .join("");
}

const ROLE_DESCRIPTIONS = {
  MAKER: "Person 1 (Request Maker): Create or bulk-upload payment requests. Log in as validator1 to approve.",
  VALIDATOR: "Person 2 (Validator): Review pending requests and Approve or Reject them.",
  PAYER: "Person 3 (Payment Maker): Download Bank Bulk File for NetBanking & record UTRs.",
};

function renderWorkflow() {
  const role = state.user?.role || "";
  const reqs = state.paymentRequests;
  const pendingVal = reqs.filter((r) => r.status === "PENDING_VALIDATION").length;
  const readyPay = reqs.filter((r) => r.status === "VALIDATED").length;
  const paid = reqs.filter((r) => r.status === "PAID").length;
  const rejected = reqs.filter((r) => r.status === "REJECTED").length;

  el.wfPendingVal.textContent = String(pendingVal);
  el.wfReadyPay.textContent = String(readyPay);
  el.wfPaid.textContent = String(paid);
  el.wfRejected.textContent = String(rejected);

  const actionNeeded = pendingVal + readyPay;
  el.badgePendingApprovals.textContent = String(actionNeeded);
  el.badgePendingApprovals.hidden = actionNeeded === 0;

  el.roleHelpText.textContent = ROLE_DESCRIPTIONS[role] || "Sign in to act on payment requests.";
  el.makerFormCard.hidden = role !== "MAKER";
  el.btnApproveSelected.hidden = role !== "VALIDATOR";
  el.btnRejectSelected.hidden = role !== "VALIDATOR";
  el.btnApproveAll.hidden = role !== "VALIDATOR";
  el.btnApproveSelected.disabled = pendingVal === 0;
  el.btnRejectSelected.disabled = pendingVal === 0;
  el.btnApproveAll.disabled = pendingVal === 0;

  el.btnPaySelected.hidden = role !== "PAYER";
  el.btnPayAll.hidden = role !== "PAYER";
  el.btnPaySelected.disabled = readyPay === 0;
  el.btnPayAll.disabled = readyPay === 0;

  el.btnExportBulk.hidden = !(role === "PAYER" || role === "VALIDATOR");
  el.btnExportBulk.disabled = readyPay === 0;
  if (el.wfSelectAll) {
    el.wfSelectAll.checked = false;
    el.wfSelectAll.hidden = !(role === "VALIDATOR" || role === "PAYER");
  }
  if (el.bulkUploadsCard && el.bulkUploadsList) {
    const batches = state.bulkUploads || [];
    el.bulkUploadsCard.hidden = batches.length === 0;
    el.bulkUploadsList.innerHTML = batches
      .map(
        (b) => `
          <div style="display:flex;align-items:center;gap:10px;padding:8px 12px;border:1px solid var(--border);border-radius:8px;background:var(--surface-alt, #f8fafc);">
            <div>
              <div style="font-weight:600;font-size:0.9rem;">${escapeHtml(b.filename)}</div>
              <div style="font-size:0.78rem;color:var(--text-muted);">By ${escapeHtml(b.uploaded_by)} &bull; ${escapeHtml(b.uploaded_at)} &bull; ${b.row_count} rows &bull; ${formatINR(b.total_amount)}</div>
            </div>
            <button type="button" class="btn btn-outline btn-sm" data-download-batch="${b.id}" data-filename="${escapeHtml(b.filename)}">Download CSV</button>
            <button type="button" class="btn btn-secondary btn-sm" data-delete-batch="${b.id}" title="Remove CSV from list">Remove</button>
          </div>`
      )
      .join("");
  }
  el.wfTableCount.textContent = `${reqs.length} payment request${reqs.length === 1 ? "" : "s"}`;

  if (reqs.length === 0) {
    el.wfTableBody.innerHTML = `
      <tr class="empty-row">
        <td colspan="9">
          <div class="empty-state">
            <p><strong>No payment requests yet.</strong></p>
            <p>Sign in as <strong>maker1</strong> to submit a request or click <strong>Load Demo Data</strong>.</p>
          </div>
        </td>
      </tr>`;
    return;
  }

  el.wfTableBody.innerHTML = reqs
    .map((r) => {
      let statusBadge = `<span class="badge badge-pending">Pending Validation</span>`;
      if (r.status === "VALIDATED") statusBadge = `<span class="badge badge-info">Validated (Ready to Pay)</span>`;
      else if (r.status === "PAID") statusBadge = `<span class="badge badge-matched">Paid</span>`;
      else if (r.status === "REJECTED") statusBadge = `<span class="badge badge-debit">Rejected</span>`;

      const canSelect = (role === "VALIDATOR" && r.status === "PENDING_VALIDATION") ||
                        (role === "PAYER" && r.status === "VALIDATED");
      const checkHtml = canSelect
        ? `<input type="checkbox" class="wf-check" value="${escapeHtml(r.req_id)}" />`
        : "";

      let actionHtml = `<span style="color:var(--text-muted);font-size:0.8rem;">—</span>`;
      if (role === "VALIDATOR" && r.status === "PENDING_VALIDATION") {
        actionHtml = `
          <div class="action-group">
            <button type="button" class="btn btn-success btn-sm" data-wf-action="APPROVE" data-id="${escapeHtml(r.req_id)}">Approve</button>
            <button type="button" class="btn btn-secondary btn-sm" data-wf-action="REJECT" data-id="${escapeHtml(r.req_id)}">Reject</button>
          </div>`;
      } else if (role === "PAYER" && r.status === "VALIDATED") {
        const canUpi = r.mode === "UPI" || (r.payee_account && r.payee_account.includes("@"));
        const upiBtn = canUpi
          ? `<button type="button" class="btn btn-outline btn-sm" data-wf-action="UPI_QR" data-id="${escapeHtml(r.req_id)}">UPI QR</button>`
          : "";
        actionHtml = `
          <div class="action-group">
            ${upiBtn}
            <button type="button" class="btn btn-primary btn-sm" data-wf-action="PAY" data-id="${escapeHtml(r.req_id)}">Mark Paid &amp; Add UTR</button>
          </div>`;
      }

      const accInfo = r.payee_account ? ` • Acc: ${escapeHtml(r.payee_account)} ${escapeHtml(r.ifsc || "")}` : "";
      return `
        <tr>
          <td>${checkHtml}</td>
          <td><strong>${escapeHtml(r.req_id)}</strong></td>
          <td>${escapeHtml(r.date)}</td>
          <td class="narration-main">
            <strong>${escapeHtml(r.payee)}</strong><br/>
            <span style="color:var(--text-muted);font-size:0.8rem;">${escapeHtml(r.mode)} &bull; ${escapeHtml(r.remarks)}${accInfo}</span>
          </td>
          <td>${escapeHtml(r.from_account)}</td>
          <td class="num text-debit">${formatINR(r.amount)}</td>
          <td>${statusBadge}</td>
          <td>${r.tx_id ? `<span class="tx-id-cell">${escapeHtml(r.tx_id)}</span>` : `<span class="tx-id-pending">Pending</span>`}</td>
          <td>${actionHtml}</td>
        </tr>`;
    })
    .join("");
}

function render() {
  updateFilterDropdowns();
  const filtered = getFilteredTransactions();
  renderKPIs(state.transactions);
  renderAccounts(state.transactions);
  renderTable(filtered);
  renderWorkflow();
}

// ---------- Actions ----------
async function handleFiles(fileList) {
  const formData = new FormData();
  for (const f of fileList) formData.append("files", f);
  await apiFetch("/api/transactions/upload-csv", { method: "POST", body: formData });
  await syncAllData();
}

function exportConsolidatedCSV() {
  const rows = getFilteredTransactions();
  if (!rows.length) return;
  const headers = ["Date", "Bank", "Account", "Narration", "Type", "Amount (INR)", "Transaction ID / UTR", "Status"];
  const csvLines = [headers.join(",")];

  for (const tx of rows) {
    const status = tx.email_matched ? "Email + CSV" : tx.tx_id ? "CSV" : "Email Only";
    const vals = [
      tx.date,
      tx.bank,
      tx.account,
      tx.narration,
      tx.type,
      tx.amount.toFixed(2),
      tx.tx_id || "PENDING",
      status,
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`);
    csvLines.push(vals.join(","));
  }

  const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `consolidated_bank_summary_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ---------- Event Listeners ----------
document.querySelectorAll("[data-quick-user]").forEach((btn) => {
  btn.addEventListener("click", () => {
    el.loginUsername.value = btn.dataset.quickUser;
    el.loginPassword.value = btn.dataset.quickPass;
  });
});

el.loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.loginError.hidden = true;
  try {
    const res = await fetch(`${API_BASE}/api/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: el.loginUsername.value.trim(),
        password: el.loginPassword.value,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: "Login failed" }));
      throw new Error(err.detail || "Login failed");
    }
    const data = await res.json();
    setLoggedIn({ username: data.username, full_name: data.full_name, role: data.role }, data.token);
    await syncAllData();
  } catch (err) {
    el.loginError.textContent = err.message;
    el.loginError.hidden = false;
  }
});

el.btnLogout.addEventListener("click", logoutUser);

el.btnLoadDemo.addEventListener("click", async () => {
  await apiFetch("/api/transactions/load-demo", { method: "POST" });
  await syncAllData();
});

el.csvFileInput.addEventListener("change", async (e) => {
  if (e.target.files?.length) await handleFiles(e.target.files);
  e.target.value = "";
});

el.btnClearAll.addEventListener("click", async () => {
  await apiFetch("/api/transactions/clear", { method: "DELETE" });
  await syncAllData();
});

el.btnExportCsv.addEventListener("click", exportConsolidatedCSV);

el.btnExportBulk.addEventListener("click", async () => {
  const res = await apiFetch("/api/requests/export-bulk");
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `bank_bulk_payments_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

el.searchInput.addEventListener("input", (e) => { state.filters.search = e.target.value; render(); });
el.filterBank.addEventListener("change", (e) => { state.filters.bank = e.target.value; render(); });
el.filterType.addEventListener("change", (e) => { state.filters.type = e.target.value; render(); });

el.btnOpenAlertModal.addEventListener("click", () => { el.alertModal.hidden = false; });
el.btnCloseAlertModal.addEventListener("click", () => { el.alertModal.hidden = true; });
el.alertModal.addEventListener("click", (e) => {
  if (e.target === el.alertModal) el.alertModal.hidden = true;
});

el.btnOpenSyncModal.addEventListener("click", async () => {
  el.syncModal.hidden = false;
  try {
    const res = await apiFetch("/api/email-sync/config");
    const cfg = await res.json();
    el.imapHost.value = cfg.imap_host || "imap.gmail.com";
    el.imapPort.value = cfg.imap_port || 993;
    el.imapUser.value = cfg.imap_user || "";
    el.imapPassword.value = "";
    el.syncStatusMsg.textContent = cfg.last_sync_at
      ? `Last synced: ${cfg.last_sync_at}`
      : cfg.has_password ? "Saved settings ready." : "Enter IMAP details & App Password to enable.";
  } catch (err) {
    el.syncStatusMsg.textContent = err.message;
  }
});
el.btnCloseSyncModal.addEventListener("click", () => { el.syncModal.hidden = true; });
el.syncModal.addEventListener("click", (e) => {
  if (e.target === el.syncModal) el.syncModal.hidden = true;
});

el.syncConfigForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  el.syncStatusMsg.textContent = "Saving...";
  try {
    await apiFetch("/api/email-sync/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imap_host: el.imapHost.value.trim(),
        imap_port: parseInt(el.imapPort.value, 10) || 993,
        imap_user: el.imapUser.value.trim(),
        imap_password: el.imapPassword.value,
      }),
    });
    el.syncStatusMsg.textContent = "Settings saved.";
  } catch (err) {
    el.syncStatusMsg.textContent = err.message;
  }
});

el.btnRunEmailSync.addEventListener("click", async () => {
  el.syncStatusMsg.textContent = "Checking inbox for bank CSVs & alerts...";
  try {
    const res = await apiFetch("/api/email-sync/run", { method: "POST" });
    const data = await res.json();
    el.syncStatusMsg.textContent = `Checked ${data.emails_checked} emails: imported ${data.csv_imported} CSV rows, ${data.alerts_imported} alerts.`;
    await syncAllData();
  } catch (err) {
    el.syncStatusMsg.textContent = err.message;
  }
});

el.btnCloseUpiModal.addEventListener("click", () => { el.upiModal.hidden = true; });
el.upiModal.addEventListener("click", (e) => {
  if (e.target === el.upiModal) el.upiModal.hidden = true;
});
el.btnUseSampleAlert.addEventListener("click", () => {
  el.alertTextInput.value = SAMPLE_EMAIL_ALERT;
});
el.btnParseAlert.addEventListener("click", async () => {
  const txt = el.alertTextInput.value.trim();
  if (!txt) return;
  await apiFetch("/api/transactions/email-alert", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: txt }),
  });
  el.alertTextInput.value = "";
  el.alertModal.hidden = true;
  await syncAllData();
});

function switchTab(tab) {
  state.activeTab = tab;
  el.tabSummary.classList.toggle("active", tab === "SUMMARY");
  el.tabApprovals.classList.toggle("active", tab === "APPROVALS");
  el.summaryView.hidden = tab !== "SUMMARY";
  el.approvalsView.hidden = tab !== "APPROVALS";
}
el.tabSummary.addEventListener("click", () => switchTab("SUMMARY"));
el.tabApprovals.addEventListener("click", () => switchTab("APPROVALS"));

el.btnDownloadBulkTemplate.addEventListener("click", () => {
  const sample = [
    "Payee,Payee_Account,IFSC,From_Account,Amount,Mode,Remarks",
    "Apex Office Supplies,918273645501,HDFC0001234,HDFC Bank (XX7790),14500,NEFT,Stationery Invoice 108",
    "Metro Logistics,metro@okicici,,ICICI Bank (XX4412),22000,UPI,Freight Charges",
  ].join("\n");
  const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "bulk_payment_requests_template.csv";
  a.click();
  URL.revokeObjectURL(url);
});

el.bulkReqCsvInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  const formData = new FormData();
  formData.append("file", file);
  await apiFetch("/api/requests/bulk-upload", { method: "POST", body: formData });
  await syncAllData();
});

if (el.bulkUploadsList) {
  el.bulkUploadsList.addEventListener("click", async (e) => {
    const delBtn = e.target.closest("[data-delete-batch]");
    if (delBtn) {
      const batchId = delBtn.dataset.deleteBatch;
      if (!window.confirm("Remove this uploaded CSV file from the list?")) return;
      await apiFetch(`/api/requests/bulk-uploads/${batchId}`, { method: "DELETE" });
      await syncAllData();
      return;
    }
    const btn = e.target.closest("[data-download-batch]");
    if (!btn) return;
    const batchId = btn.dataset.downloadBatch;
    const filename = btn.dataset.filename || `bulk_upload_${batchId}.csv`;
    const res = await apiFetch(`/api/requests/bulk-uploads/${batchId}/download`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  });
}

function getSelectedReqIds() {
  return [...document.querySelectorAll(".wf-check:checked")].map((c) => c.value);
}

if (el.wfSelectAll) {
  el.wfSelectAll.addEventListener("change", (e) => {
    document.querySelectorAll(".wf-check").forEach((c) => { c.checked = e.target.checked; });
  });
}

async function runBulkValidate(decision) {
  const ids = getSelectedReqIds();
  if (!ids.length) { alert("Please select at least one pending request."); return; }
  try {
    await apiFetch("/api/requests/bulk-validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ req_ids: ids, decision }),
    });
    await syncAllData();
  } catch (err) {
    alert(err.message || "Bulk validation failed");
  }
}

el.btnApproveSelected.addEventListener("click", () => runBulkValidate("APPROVE"));
el.btnRejectSelected.addEventListener("click", () => runBulkValidate("REJECT"));

el.btnApproveAll.addEventListener("click", async () => {
  try {
    await apiFetch("/api/requests/validate-all", { method: "POST" });
    await syncAllData();
  } catch (err) {
    alert(err.message || "Could not approve requests");
  }
});

async function runBulkPay(ids) {
  const defaultUtr = `BATCH${Date.now().toString().slice(-6)}`;
  const countLabel = ids.length ? `${ids.length} selected request(s)` : "ALL validated requests";
  const utr = window.prompt(`Enter Batch Reference / UTR prefix for ${countLabel}:`, defaultUtr);
  if (!utr || !utr.trim()) return;
  try {
    await apiFetch("/api/requests/bulk-pay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ req_ids: ids, tx_id: utr.trim() }),
    });
    await syncAllData();
  } catch (err) {
    alert(err.message || "Bulk payment failed");
  }
}

el.btnPaySelected.addEventListener("click", () => {
  const ids = getSelectedReqIds();
  if (!ids.length) { alert("Please select at least one validated request."); return; }
  runBulkPay(ids);
});

el.btnPayAll.addEventListener("click", () => runBulkPay([]));

el.paymentRequestForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  await apiFetch("/api/requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      payee: el.reqPayee.value.trim(),
      payee_account: el.reqPayeeAcc.value.trim(),
      ifsc: el.reqIfsc.value.trim(),
      from_account: el.reqAccount.value,
      amount: parseFloat(el.reqAmount.value),
      mode: el.reqMode.value,
      remarks: el.reqRemarks.value.trim(),
    }),
  });
  el.paymentRequestForm.reset();
  await syncAllData();
});

el.wfTableBody.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-wf-action]");
  if (!btn) return;
  const action = btn.dataset.wfAction;
  const reqId = btn.dataset.id;

  if (action === "APPROVE" || action === "REJECT") {
    await apiFetch(`/api/requests/${encodeURIComponent(reqId)}/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision: action }),
    });
  } else if (action === "UPI_QR") {
    const req = state.paymentRequests.find((r) => r.req_id === reqId);
    if (!req) return;
    const upiId = req.payee_account || "";
    const upiUrl = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(req.payee)}&am=${req.amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(req.remarks || req.req_id)}`;
    el.upiSummaryText.textContent = `Pay ${formatINR(req.amount)} to ${req.payee} (${upiId || "No UPI ID"})`;
    el.upiQrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(upiUrl)}`;
    el.upiDeepLink.href = upiUrl;
    el.upiModal.hidden = false;
    return;
  } else if (action === "PAY") {
    const defaultUtr = `UTR${Date.now().toString().slice(-8)}`;
    const utr = window.prompt(`Enter Bank Transaction ID / UTR for ${reqId}:`, defaultUtr);
    if (!utr || !utr.trim()) return;
    await apiFetch(`/api/requests/${encodeURIComponent(reqId)}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tx_id: utr.trim() }),
    });
  }
  await syncAllData();
});

["dragenter", "dragover"].forEach((evt) => {
  el.tableCard.addEventListener(evt, (e) => {
    e.preventDefault();
    el.tableCard.classList.add("drag-over");
  });
});
["dragleave", "drop"].forEach((evt) => {
  el.tableCard.addEventListener(evt, (e) => {
    e.preventDefault();
    el.tableCard.classList.remove("drag-over");
  });
});
el.tableCard.addEventListener("drop", async (e) => {
  if (e.dataTransfer?.files?.length) await handleFiles(e.dataTransfer.files);
});

// Boot
if (state.token && state.user) {
  setLoggedIn(state.user, state.token);
  syncAllData().catch(() => showLoginModal());
} else {
  showLoginModal();
}
