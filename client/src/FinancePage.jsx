import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownToLine,
  Check,
  CircleDollarSign,
  CreditCard,
  FileText,
  Plus,
  Wallet,
  X,
} from "lucide-react";
import PageHeader from "./PageHeader.jsx";
import { apiGet, apiPatch, apiPost, downloadStudentInvoice } from "./api.js";

function todayValue() {
  return new Date().toISOString().slice(0, 10);
}

function dueDateValue() {
  const date = new Date();
  date.setDate(date.getDate() + 14);
  return date.toISOString().slice(0, 10);
}

function formatAmount(minor, currency = "NGN") {
  const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format((minor || 0) / (10 ** digits));
}

function formatDate(value) {
  if (!value) return "—";
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, day)));
}

function personName(membership) {
  return [membership?.user?.firstName, membership?.user?.lastName].filter(Boolean).join(" ") || "Student";
}

function FinanceModal({ title, description, onClose, children, wide = false }) {
  return (
    <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className={`modal finance-modal ${wide ? "finance-modal-wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="finance-modal-title">
        <div className="modal-heading">
          <div>
            <p className="eyebrow">SCHOOL FINANCE</p>
            <h2 id="finance-modal-title">{title}</h2>
            <p>{description}</p>
          </div>
          <button className="icon-button modal-close" type="button" aria-label="Close dialog" onClick={onClose}><X size={19} /></button>
        </div>
        {children}
      </section>
    </div>
  );
}

export default function FinancePage({ role, organizationId, students = [], refreshKey = 0 }) {
  const isAdmin = role === "admin";
  const [tab, setTab] = useState(isAdmin ? "dashboard" : "wallet");
  const [invoices, setInvoices] = useState([]);
  const [wallet, setWallet] = useState({ currency: "NGN", balanceMinor: 0, ratePerSessionMinor: null });
  const [teacherWallets, setTeacherWallets] = useState([]);
  const [walletTransactions, setWalletTransactions] = useState([]);
  const [dashboardSummary, setDashboardSummary] = useState({ revenueByCurrency: [], paymentCount: 0 });
  const [financeTransactions, setFinanceTransactions] = useState([]);
  const [nextTransactionCursor, setNextTransactionCursor] = useState("");
  const [hasMoreFinanceTransactions, setHasMoreFinanceTransactions] = useState(false);
  const [selectedTeacher, setSelectedTeacher] = useState(null);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [transactionsLoading, setTransactionsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modal, setModal] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [invoiceForm, setInvoiceForm] = useState({
    studentMembershipId: "",
    dueDate: dueDateValue(),
    items: [{ description: "", quantity: "1", unitAmount: "" }],
    note: "",
  });
  const [paymentForm, setPaymentForm] = useState({
    amount: "",
    paidOn: todayValue(),
    method: "bank_transfer",
    reference: "",
    note: "",
  });
  const [paymentEdit, setPaymentEdit] = useState(null);
  const [walletForm, setWalletForm] = useState({ amount: "", paidOn: todayValue(), method: "bank_transfer", reference: "", note: "" });
  const [rateAmount, setRateAmount] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    if (isAdmin) {
      setTransactionsLoading(true);
      setFinanceTransactions([]);
      setNextTransactionCursor("");
      setHasMoreFinanceTransactions(false);
    }
    const requests = isAdmin
      ? [
        apiGet("/finance/invoices?limit=100", organizationId),
        apiGet("/finance/teacher-wallets", organizationId),
        apiGet("/finance/dashboard", organizationId),
        apiGet("/finance/transactions?limit=25", organizationId),
      ]
      : role === "student"
        ? [apiGet("/finance/invoices?limit=100", organizationId)]
        : [apiGet("/finance/teacher-wallet", organizationId)];
    Promise.all(requests)
      .then((responses) => {
        if (!active) return;
        if (isAdmin) {
          setInvoices(responses[0].data || []);
          setTeacherWallets(responses[1].data || []);
          setDashboardSummary(responses[2].data || { revenueByCurrency: [], paymentCount: 0 });
          setFinanceTransactions(responses[3].data || []);
          setNextTransactionCursor(responses[3].pagination?.nextCursor || "");
          setHasMoreFinanceTransactions(Boolean(responses[3].pagination?.hasMore));
        } else if (role === "student") {
          setInvoices(responses[0].data || []);
        } else {
          setWallet(responses[0].data?.wallet || { currency: "NGN", balanceMinor: 0, ratePerSessionMinor: null });
          setWalletTransactions(responses[0].data?.transactions || []);
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setTransactionsLoading(false);
        }
      });
    return () => { active = false; };
  }, [isAdmin, organizationId, refreshKey, reloadKey, role]);

  const sortedInvoices = useMemo(
    () => [...invoices].sort((first, second) => second.issueDate.localeCompare(first.issueDate)),
    [invoices],
  );

  async function loadMoreFinanceTransactions() {
    if (!hasMoreFinanceTransactions || !nextTransactionCursor || transactionsLoading) return;
    setTransactionsLoading(true);
    setError("");
    const query = new URLSearchParams({ limit: "25", cursor: nextTransactionCursor });
    try {
      const response = await apiGet(`/finance/transactions?${query}`, organizationId);
      setFinanceTransactions((current) => [...current, ...(response.data || [])]);
      setNextTransactionCursor(response.pagination?.nextCursor || "");
      setHasMoreFinanceTransactions(Boolean(response.pagination?.hasMore));
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setTransactionsLoading(false);
    }
  }

  function closeModal() {
    if (!busy) setModal("");
  }

  async function openInvoice(invoiceId) {
    setBusy(true);
    setError("");
    try {
      const response = await apiGet(`/finance/invoices/${invoiceId}`, organizationId);
      setSelectedInvoice(response.data);
      setModal("invoice");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function openTeacherTransactions(teacher) {
    setBusy(true);
    setError("");
    try {
      const response = await apiGet(`/finance/teacher-wallets/${teacher.teacherId}/transactions`, organizationId);
      setSelectedTeacher(teacher);
      setWalletTransactions(response.data || []);
      setModal("transactions");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  function openPayment(invoice, payment = null) {
    setSelectedInvoice(invoice);
    setPaymentEdit(payment);
    setPaymentForm(payment
      ? {
        amount: String(payment.amountMinor / (10 ** new Intl.NumberFormat("en", { style: "currency", currency: invoice.currency }).resolvedOptions().maximumFractionDigits)),
        paidOn: payment.paidOn,
        method: payment.method,
        reference: payment.reference || "",
        note: payment.note || "",
      }
      : { amount: "", paidOn: todayValue(), method: "bank_transfer", reference: "", note: "" });
    setModal(payment ? "edit-payment" : "payment");
  }

  async function submitInvoice(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiPost("/finance/invoices", {
        studentMembershipId: invoiceForm.studentMembershipId,
        dueDate: invoiceForm.dueDate,
        items: invoiceForm.items.map((item) => ({
          description: item.description,
          quantity: Number(item.quantity),
          unitAmount: item.unitAmount,
        })),
        note: invoiceForm.note,
      }, organizationId);
      setModal("");
      setInvoiceForm({
        studentMembershipId: "",
        dueDate: dueDateValue(),
        items: [{ description: "", quantity: "1", unitAmount: "" }],
        note: "",
      });
      setNotice("Invoice created.");
      setReloadKey((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitPayment(event) {
    event.preventDefault();
    if (!selectedInvoice) return;
    setBusy(true);
    setError("");
    try {
      if (paymentEdit) {
        await apiPatch(`/finance/payments/${paymentEdit._id}`, paymentForm, organizationId);
      } else {
        await apiPost(`/finance/invoices/${selectedInvoice._id}/payments`, paymentForm, organizationId);
      }
      const invoiceId = selectedInvoice._id;
      setModal("");
      setNotice(paymentEdit ? "Payment record updated." : "Payment recorded.");
      setReloadKey((value) => value + 1);
      await openInvoice(invoiceId);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitTeacherRate(event) {
    event.preventDefault();
    if (!selectedTeacher) return;
    setBusy(true);
    setError("");
    try {
      await apiPatch(`/finance/teacher-wallets/${selectedTeacher.teacherId}/rate`, { amountPerSession: rateAmount }, organizationId);
      setModal("");
      setNotice("Teacher session rate updated.");
      setReloadKey((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitPayout(event) {
    event.preventDefault();
    if (!selectedTeacher) return;
    setBusy(true);
    setError("");
    try {
      await apiPost(`/finance/teacher-wallets/${selectedTeacher.teacherId}/payouts`, walletForm, organizationId);
      setModal("");
      setNotice("Salary payout recorded.");
      setReloadKey((value) => value + 1);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function downloadInvoice(invoice) {
    setBusy(true);
    setError("");
    try {
      await downloadStudentInvoice(invoice._id, organizationId, invoice.invoiceNumber);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  const openNewInvoice = () => {
    setError("");
    setInvoiceForm((current) => ({ ...current, studentMembershipId: students[0]?._id || "" }));
    setModal("create-invoice");
  };

  return (
    <section className="finance-page">
      <PageHeader
        variant="hero"
        eyebrow={role === "teacher" ? "YOUR EARNINGS" : "BILLING & PAYMENTS"}
        title="Finance"
        description={isAdmin
          ? "Manage student invoices, payment records, and teacher salaries."
          : role === "teacher" ? "Track completed-session earnings and salary payments." : "View your invoices and payment history."}
        icon={role === "teacher" ? Wallet : CircleDollarSign}
        action={isAdmin && <button className="button button-primary" type="button" onClick={openNewInvoice}><Plus size={17} />Create invoice</button>}
      />

      {error && <div className="error-banner" role="alert"><span>{error}</span><button className="button button-small" type="button" onClick={() => setError("")}>Dismiss</button></div>}
      {notice && <div className="notice-banner" role="status"><Check size={17} />{notice}<button type="button" aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={16} /></button></div>}

      {isAdmin && (
        <div className="finance-tabs" role="tablist" aria-label="Finance sections">
          <button type="button" className={tab === "dashboard" ? "is-active" : ""} role="tab" aria-selected={tab === "dashboard"} onClick={() => setTab("dashboard")}><CircleDollarSign size={16} />Overview</button>
          <button type="button" className={tab === "invoices" ? "is-active" : ""} role="tab" aria-selected={tab === "invoices"} onClick={() => setTab("invoices")}><FileText size={16} />Student invoices</button>
          <button type="button" className={tab === "wallets" ? "is-active" : ""} role="tab" aria-selected={tab === "wallets"} onClick={() => setTab("wallets")}><Wallet size={16} />Teacher wallets</button>
        </div>
      )}

      {isAdmin && tab === "dashboard" && (
        <>
          <section className="finance-revenue-panel">
            <div className="finance-panel-heading">
              <div><h2>Total revenue received</h2><p>Student payments recorded to date, shown separately by currency.</p></div>
              <span className="finance-count">{dashboardSummary.paymentCount} payments</span>
            </div>
            {loading ? <div className="finance-loading">Calculating revenue…</div> : dashboardSummary.revenueByCurrency.length === 0 ? (
              <div className="finance-revenue-empty">Revenue totals will appear after the first student payment is recorded.</div>
            ) : (
              <div className="finance-revenue-grid">
                {dashboardSummary.revenueByCurrency.map((entry) => (
                  <article className="finance-revenue-card" key={entry.currency}>
                    <span>{entry.currency}</span>
                    <strong>{formatAmount(entry.totalMinor, entry.currency)}</strong>
                    <small>{entry.paymentCount} recorded {entry.paymentCount === 1 ? "payment" : "payments"}</small>
                  </article>
                ))}
              </div>
            )}
          </section>
          <section className="finance-panel">
            <div className="finance-panel-heading">
              <div><h2>Transaction history</h2><p>Student payments, teacher session credits, and salary payouts.</p></div>
              <span className="finance-count">{financeTransactions.length} shown</span>
            </div>
            <FinanceTransactions
              transactions={financeTransactions}
              loading={loading}
              loadingMore={transactionsLoading}
              hasMore={hasMoreFinanceTransactions}
              onLoadMore={loadMoreFinanceTransactions}
            />
          </section>
        </>
      )}

      {(isAdmin ? tab === "invoices" : role === "student") && (
        <section className="finance-panel">
          <div className="finance-panel-heading">
            <div><h2>{isAdmin ? "Student invoices" : "Your invoices"}</h2><p>{isAdmin ? "Open an invoice to record or update payments." : "Download a PDF copy or review your payment history."}</p></div>
            <span className="finance-count">{sortedInvoices.length} {sortedInvoices.length === 1 ? "invoice" : "invoices"}</span>
          </div>
          {loading ? <div className="finance-loading">Loading invoices…</div> : sortedInvoices.length === 0 ? (
            <div className="finance-empty"><FileText size={25} /><strong>No invoices yet</strong><span>{isAdmin ? "Create an invoice to start tracking a student balance." : "Your school has not issued any invoices."}</span></div>
          ) : (
            <div className="finance-table-wrap">
              <table className="finance-table">
                <thead><tr>{isAdmin && <th>Student</th>}<th>Invoice</th><th>Due date</th><th>Status</th><th>Total</th><th>Balance</th><th aria-label="Actions" /></tr></thead>
                <tbody>{sortedInvoices.map((invoice) => (
                  <tr key={invoice._id}>
                    {isAdmin && <td><strong>{invoice.studentName || "Student"}</strong><small>{invoice.studentEmail}</small></td>}
                    <td><strong>{invoice.invoiceNumber}</strong><small>Issued {formatDate(invoice.issueDate)}</small></td>
                    <td>{formatDate(invoice.dueDate)}</td>
                    <td><span className={`finance-status finance-status-${invoice.status}`}>{invoice.status.replaceAll("_", " ")}</span></td>
                    <td>{formatAmount(invoice.totalMinor, invoice.currency)}</td>
                    <td><strong>{formatAmount(invoice.balanceMinor, invoice.currency)}</strong></td>
                    <td><div className="finance-row-actions">
                      <button className="button button-quiet button-small" type="button" disabled={busy} onClick={() => openInvoice(invoice._id)}>View</button>
                      <button className="finance-icon-action" type="button" aria-label={`Download ${invoice.invoiceNumber}`} disabled={busy} onClick={() => downloadInvoice(invoice)}><ArrowDownToLine size={16} /></button>
                    </div></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {isAdmin && tab === "wallets" && (
        <section className="finance-panel">
          <div className="finance-panel-heading">
            <div><h2>Teacher wallets</h2><p>Completed sessions add the configured rate to a teacher’s balance.</p></div>
            <span className="finance-count">{teacherWallets.length} teachers</span>
          </div>
          {loading ? <div className="finance-loading">Loading teacher wallets…</div> : teacherWallets.length === 0 ? (
            <div className="finance-empty"><Wallet size={25} /><strong>No teachers to show</strong><span>Teacher wallets will appear here when teachers join your school.</span></div>
          ) : (
            <div className="finance-wallet-list">
              {teacherWallets.map((teacher) => (
                <article className="finance-wallet-row" key={teacher.teacherId}>
                  <div className="finance-wallet-person"><span className="finance-avatar">{personName({ user: { firstName: teacher.teacherName } }).split(" ").map((word) => word[0]).slice(0, 2).join("")}</span><span><strong>{teacher.teacherName}</strong><small>{teacher.teacherEmail}</small></span></div>
                  <div className="finance-wallet-rate"><small>Per session</small><strong>{teacher.ratePerSessionMinor === null ? "Not set" : formatAmount(teacher.ratePerSessionMinor, "NGN")}</strong></div>
                  <div className="finance-wallet-balance"><small>Available balance</small><strong>{formatAmount(teacher.balanceMinor, "NGN")}</strong></div>
                  <div className="finance-row-actions">
                    <button className="button button-quiet button-small" type="button" disabled={busy} onClick={() => { setSelectedTeacher(teacher); setRateAmount(teacher.ratePerSessionMinor === null ? "" : String(teacher.ratePerSessionMinor / 100)); setModal("rate"); }}>Set rate</button>
                    <button className="button button-primary button-small" type="button" disabled={busy || teacher.balanceMinor < 1} onClick={() => { setSelectedTeacher(teacher); setWalletForm({ amount: "", paidOn: todayValue(), method: "bank_transfer", reference: "", note: "" }); setModal("payout"); }}>Pay salary</button>
                    <button className="finance-icon-action" type="button" aria-label={`View ${teacher.teacherName} wallet transactions`} disabled={busy} onClick={() => openTeacherTransactions(teacher)}><CreditCard size={16} /></button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {role === "teacher" && (
        <>
          <section className="finance-wallet-overview">
            <div className="finance-wallet-overview-icon"><Wallet size={21} /></div>
            <div><span>Available balance</span><strong>{formatAmount(wallet.balanceMinor, "NGN")}</strong><small>Current session rate: {wallet.ratePerSessionMinor === null ? "Not configured" : formatAmount(wallet.ratePerSessionMinor, "NGN")}</small></div>
          </section>
          <section className="finance-panel">
            <div className="finance-panel-heading"><div><h2>Wallet activity</h2><p>Session credits and salary payouts.</p></div></div>
            <WalletTransactions transactions={walletTransactions} loading={loading} />
          </section>
        </>
      )}

      {modal === "create-invoice" && (
        <FinanceModal title="Create student invoice" description="Add one or more billable items. Currency is based on the student's country of residence." onClose={closeModal} wide>
          <form className="modal-form" onSubmit={submitInvoice}>
            <label className="form-field"><span>Student</span><select required value={invoiceForm.studentMembershipId} onChange={(event) => setInvoiceForm((current) => ({ ...current, studentMembershipId: event.target.value }))}>
              <option value="">Select a student</option>
              {students.filter((student) => student.status === "active").map((student) => <option value={student._id} key={student._id}>{personName(student)}{student.profile?.studentNumber ? ` · ${student.profile.studentNumber}` : ""}</option>)}
            </select></label>
            <label className="form-field"><span>Due date</span><input type="date" required value={invoiceForm.dueDate} onChange={(event) => setInvoiceForm((current) => ({ ...current, dueDate: event.target.value }))} /></label>
            <p className="form-section-title"><FileText size={14} /> INVOICE ITEMS</p>
            {invoiceForm.items.map((item, index) => (
              <div className="finance-invoice-item" key={index}>
                <label className="form-field"><span>Description</span><input required maxLength={160} placeholder="Tuition, materials, registration…" value={item.description} onChange={(event) => setInvoiceForm((current) => ({ ...current, items: current.items.map((line, lineIndex) => lineIndex === index ? { ...line, description: event.target.value } : line) }))} /></label>
                <label className="form-field"><span>Quantity</span><input type="number" min="1" max="10000" step="1" required value={item.quantity} onChange={(event) => setInvoiceForm((current) => ({ ...current, items: current.items.map((line, lineIndex) => lineIndex === index ? { ...line, quantity: event.target.value } : line) }))} /></label>
                <label className="form-field"><span>Unit amount</span><input type="number" min="0.01" step="0.01" required value={item.unitAmount} onChange={(event) => setInvoiceForm((current) => ({ ...current, items: current.items.map((line, lineIndex) => lineIndex === index ? { ...line, unitAmount: event.target.value } : line) }))} /></label>
                <button className="finance-remove-item" type="button" aria-label="Remove item" disabled={invoiceForm.items.length === 1} onClick={() => setInvoiceForm((current) => ({ ...current, items: current.items.filter((_, lineIndex) => lineIndex !== index) }))}><X size={16} /></button>
              </div>
            ))}
            <button className="finance-add-item" type="button" disabled={invoiceForm.items.length >= 20} onClick={() => setInvoiceForm((current) => ({ ...current, items: [...current.items, { description: "", quantity: "1", unitAmount: "" }] }))}><Plus size={15} />Add item</button>
            <label className="form-field"><span>Note (optional)</span><textarea rows="3" maxLength={1000} value={invoiceForm.note} onChange={(event) => setInvoiceForm((current) => ({ ...current, note: event.target.value }))} /></label>
            {error && <div className="form-error" role="alert">{error}</div>}
            <div className="modal-actions"><button className="button button-quiet" type="button" disabled={busy} onClick={closeModal}>Cancel</button><button className="button button-primary" type="submit" disabled={busy || students.length === 0}>{busy ? "Creating…" : "Create invoice"}</button></div>
          </form>
        </FinanceModal>
      )}

      {(modal === "payment" || modal === "edit-payment") && selectedInvoice && (
        <FinanceModal title={paymentEdit ? "Update payment record" : "Record payment"} description={`Invoice ${selectedInvoice.invoiceNumber} · balance ${formatAmount(selectedInvoice.balanceMinor, selectedInvoice.currency)}`} onClose={closeModal}>
          <form className="modal-form" onSubmit={submitPayment}>
            <label className="form-field"><span>Amount ({selectedInvoice.currency})</span><input type="number" min="0.01" step="0.01" required value={paymentForm.amount} onChange={(event) => setPaymentForm((current) => ({ ...current, amount: event.target.value }))} /></label>
            <div className="form-two">
              <label className="form-field"><span>Payment date</span><input type="date" required value={paymentForm.paidOn} onChange={(event) => setPaymentForm((current) => ({ ...current, paidOn: event.target.value }))} /></label>
              <label className="form-field"><span>Method</span><select value={paymentForm.method} onChange={(event) => setPaymentForm((current) => ({ ...current, method: event.target.value }))}>
                <option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="card">Card</option><option value="mobile_money">Mobile money</option><option value="cheque">Cheque</option><option value="other">Other</option>
              </select></label>
            </div>
            <label className="form-field"><span>Reference (optional)</span><input maxLength={100} value={paymentForm.reference} onChange={(event) => setPaymentForm((current) => ({ ...current, reference: event.target.value }))} /></label>
            <label className="form-field"><span>Note (optional)</span><textarea rows="2" maxLength={500} value={paymentForm.note} onChange={(event) => setPaymentForm((current) => ({ ...current, note: event.target.value }))} /></label>
            {error && <div className="form-error" role="alert">{error}</div>}
            <div className="modal-actions"><button className="button button-quiet" type="button" disabled={busy} onClick={closeModal}>Cancel</button><button className="button button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : paymentEdit ? "Save changes" : "Record payment"}</button></div>
          </form>
        </FinanceModal>
      )}

      {modal === "invoice" && selectedInvoice && (
        <FinanceModal title={selectedInvoice.invoiceNumber} description={`${selectedInvoice.studentName || "Your invoice"} · due ${formatDate(selectedInvoice.dueDate)}`} onClose={closeModal} wide>
          <div className="finance-invoice-summary">
            <span><small>Total</small><strong>{formatAmount(selectedInvoice.totalMinor, selectedInvoice.currency)}</strong></span>
            <span><small>Paid</small><strong>{formatAmount(selectedInvoice.paidMinor, selectedInvoice.currency)}</strong></span>
            <span><small>Balance</small><strong>{formatAmount(selectedInvoice.balanceMinor, selectedInvoice.currency)}</strong></span>
          </div>
          <div className="finance-detail-items">
            <h3>Invoice items</h3>
            {selectedInvoice.items.map((item, index) => <div className="finance-detail-item" key={`${item.description}-${index}`}><span>{item.description}<small>{item.quantity} × {formatAmount(item.unitAmountMinor, selectedInvoice.currency)}</small></span><strong>{formatAmount(item.totalMinor, selectedInvoice.currency)}</strong></div>)}
          </div>
          {selectedInvoice.note && <p className="finance-invoice-note">{selectedInvoice.note}</p>}
          <div className="finance-detail-items">
            <h3>Payment history</h3>
            {selectedInvoice.payments.length === 0 ? <p className="finance-muted">No payments recorded.</p> : selectedInvoice.payments.map((payment) => (
              <div className="finance-detail-item" key={payment._id}>
                <span>{formatDate(payment.paidOn)} · {payment.method.replaceAll("_", " ")}<small>{payment.reference || payment.note || `Recorded by ${payment.recordedByName}`}</small></span>
                <strong>{formatAmount(payment.amountMinor, payment.currency)}{isAdmin && <button className="finance-edit-payment" type="button" onClick={() => openPayment(selectedInvoice, payment)}>Edit</button>}</strong>
              </div>
            ))}
          </div>
          <div className="modal-actions">
            <button className="button button-quiet" type="button" disabled={busy} onClick={() => downloadInvoice(selectedInvoice)}><ArrowDownToLine size={15} />Download PDF</button>
            {isAdmin && selectedInvoice.balanceMinor > 0 && <button className="button button-primary" type="button" onClick={() => openPayment(selectedInvoice)}><Plus size={15} />Record payment</button>}
            <button className="button button-quiet" type="button" onClick={closeModal}>Close</button>
          </div>
        </FinanceModal>
      )}

      {modal === "rate" && selectedTeacher && (
        <FinanceModal title="Set session rate" description={`${selectedTeacher.teacherName} · paid in NGN`} onClose={closeModal}>
          <form className="modal-form" onSubmit={submitTeacherRate}>
            <label className="form-field"><span>Amount per completed session (NGN)</span><input type="number" min="0.01" step="0.01" required value={rateAmount} onChange={(event) => setRateAmount(event.target.value)} /></label>
            <p className="finance-muted">The configured rate is credited once when a class session is marked completed.</p>
            {error && <div className="form-error" role="alert">{error}</div>}
            <div className="modal-actions"><button className="button button-quiet" type="button" disabled={busy} onClick={closeModal}>Cancel</button><button className="button button-primary" type="submit" disabled={busy}>{busy ? "Saving…" : "Save rate"}</button></div>
          </form>
        </FinanceModal>
      )}

      {modal === "payout" && selectedTeacher && (
        <FinanceModal title="Record salary payout" description={`${selectedTeacher.teacherName} · available ${formatAmount(selectedTeacher.balanceMinor, "NGN")}`} onClose={closeModal}>
          <form className="modal-form" onSubmit={submitPayout}>
            <label className="form-field"><span>Amount (NGN)</span><input type="number" min="0.01" max={selectedTeacher.balanceMinor / 100} step="0.01" required value={walletForm.amount} onChange={(event) => setWalletForm((current) => ({ ...current, amount: event.target.value }))} /></label>
            <div className="form-two">
              <label className="form-field"><span>Payment date</span><input type="date" required value={walletForm.paidOn} onChange={(event) => setWalletForm((current) => ({ ...current, paidOn: event.target.value }))} /></label>
              <label className="form-field"><span>Method</span><select value={walletForm.method} onChange={(event) => setWalletForm((current) => ({ ...current, method: event.target.value }))}><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="card">Card</option><option value="mobile_money">Mobile money</option><option value="cheque">Cheque</option><option value="other">Other</option></select></label>
            </div>
            <label className="form-field"><span>Reference (optional)</span><input maxLength={100} value={walletForm.reference} onChange={(event) => setWalletForm((current) => ({ ...current, reference: event.target.value }))} /></label>
            <label className="form-field"><span>Note (optional)</span><textarea rows="2" maxLength={500} value={walletForm.note} onChange={(event) => setWalletForm((current) => ({ ...current, note: event.target.value }))} /></label>
            {error && <div className="form-error" role="alert">{error}</div>}
            <div className="modal-actions"><button className="button button-quiet" type="button" disabled={busy} onClick={closeModal}>Cancel</button><button className="button button-primary" type="submit" disabled={busy}>{busy ? "Recording…" : "Record payout"}</button></div>
          </form>
        </FinanceModal>
      )}

      {modal === "transactions" && selectedTeacher && (
        <FinanceModal title={`${selectedTeacher.teacherName}'s wallet`} description={`Balance ${formatAmount(selectedTeacher.balanceMinor, "NGN")} · rate ${selectedTeacher.ratePerSessionMinor === null ? "not set" : formatAmount(selectedTeacher.ratePerSessionMinor, "NGN")} per session`} onClose={closeModal} wide>
          <WalletTransactions transactions={walletTransactions} />
          <div className="modal-actions"><button className="button button-quiet" type="button" onClick={closeModal}>Close</button></div>
        </FinanceModal>
      )}
    </section>
  );
}

function WalletTransactions({ transactions, loading = false }) {
  if (loading) return <div className="finance-loading">Loading wallet activity…</div>;
  if (transactions.length === 0) return <div className="finance-empty"><Wallet size={25} /><strong>No transactions yet</strong><span>Completed-session credits and salary payouts will appear here.</span></div>;
  return (
    <div className="finance-table-wrap">
      <table className="finance-table">
        <thead><tr><th>Date</th><th>Activity</th><th>Details</th><th>Amount</th></tr></thead>
        <tbody>{transactions.map((transaction) => (
          <tr key={transaction._id}>
            <td>{formatDate(transaction.effectiveDate)}</td>
            <td><span className={`finance-transaction-type finance-transaction-${transaction.type}`}>{transaction.type === "session_credit" ? "Session credit" : "Salary payout"}</span></td>
            <td><strong>{transaction.schoolClass?.name || transaction.note || "—"}</strong><small>{transaction.reference || transaction.method?.replaceAll("_", " ") || ""}</small></td>
            <td className={transaction.type === "session_credit" ? "finance-credit" : "finance-debit"}>{transaction.type === "salary_payout" ? "−" : "+"}{formatAmount(transaction.amountMinor, transaction.currency)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function FinanceTransactions({ transactions, loading, loadingMore, hasMore, onLoadMore }) {
  if (loading) return <div className="finance-loading">Loading transaction history…</div>;
  if (transactions.length === 0) {
    return <div className="finance-empty"><CreditCard size={25} /><strong>No transactions yet</strong><span>Student payments and teacher wallet activity will be recorded here.</span></div>;
  }
  const activityLabels = {
    student_payment: "Student payment",
    session_credit: "Teacher session credit",
    salary_payout: "Teacher salary payout",
  };
  return (
    <>
      <div className="finance-table-wrap">
        <table className="finance-table finance-history-table">
          <thead><tr><th>Date</th><th>Activity</th><th>Student / teacher</th><th>Reference</th><th>Amount</th></tr></thead>
          <tbody>{transactions.map((transaction) => (
            <tr key={`${transaction.type}-${transaction.id}`}>
              <td>{formatDate(transaction.effectiveDate)}<small>Recorded {formatDate(transaction.createdAt)}</small></td>
              <td><span className={`finance-transaction-type finance-transaction-${transaction.type}`}>{activityLabels[transaction.type]}</span><small>{transaction.description}</small></td>
              <td><strong>{transaction.partyName}</strong></td>
              <td><strong>{transaction.reference || "—"}</strong><small>{transaction.method.replaceAll("_", " ")}</small></td>
              <td className={transaction.direction === "income" ? "finance-credit" : "finance-debit"}>
                {transaction.direction === "income" ? "+" : "−"}{formatAmount(transaction.amountMinor, transaction.currency)}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {hasMore && <div className="finance-load-more"><button className="button button-quiet button-small" type="button" disabled={loadingMore} onClick={onLoadMore}>{loadingMore ? "Loading…" : "Load older transactions"}</button></div>}
    </>
  );
}
