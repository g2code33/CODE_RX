/**
 * Phase 10 — the financial centre panels.
 *
 * Five panels: the financial dashboard, invoices, payments, expenses and the profit and loss
 * report. They follow the Phase 9 conventions, and there is one more that only exists here:
 *
 *   **A withheld figure is rendered as a refusal, not as a zero.**
 *
 * `grossProfit.minor` is `number | null`. When it is `null` the panel prints the server's
 * explanation — "no sold line has a cost basis" — instead of a currency figure. This is the
 * visible half of the rule that stops a report from claiming a margin the business cannot
 * support, and it is why the type is nullable: a plain `number` would have been defaulted to
 * `0` somewhere in a refactor and nobody would notice a 100 % margin on screen.
 */
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Download, Loader2, Plus, RefreshCw, Scale } from 'lucide-react';
import { appDialog } from '../../AppDialog';
import {
  financeApi,
  formatMoney,
  formatRate,
  INVOICE_STATUS_LABEL,
  INVOICE_STATUS_TONE,
  PAYMENT_METHOD_LABELS,
  CONCEPT_SEPARATION,
  NO_ONLINE_PAYMENT_NOTE,
  type ConsolidatedReport,
  type Expense,
  type ExpenseCategory,
  type FinancialSummary,
  type Invoice,
  type InvoiceSummaryRow,
  type Payment,
  type PeriodComparison,
  type ProductPerformance,
  type ProfitAndLoss,
} from '../../../lib/business/finance-api';

/* ------------------------------------------------------------------------- */
/* Shared pieces                                                              */
/* ------------------------------------------------------------------------- */

const Notice = ({ tone, children }: { tone: 'error' | 'info' | 'warn'; children: React.ReactNode }) => {
  const styles = {
    error: 'border-rose-200 bg-rose-50 text-rose-800',
    info: 'border-sky-200 bg-sky-50 text-sky-800',
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
  }[tone];
  return (
    <p role={tone === 'error' ? 'alert' : undefined}
      className={`rounded-lg border px-3 py-2 text-[12px] leading-snug ${styles}`}>
      {children}
    </p>
  );
};

const Card = ({ title, children, action }: {
  title: string; children: React.ReactNode; action?: React.ReactNode;
}) => (
  <section className="rounded-xl border border-slate-200 bg-white p-4">
    <div className="mb-3 flex items-center justify-between gap-2">
      <h3 className="text-[13px] font-bold text-slate-800">{title}</h3>
      {action}
    </div>
    {children}
  </section>
);

const Stat = ({ label, value, note }: { label: string; value: string | number; note?: string }) => (
  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
    <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className="mt-0.5 text-lg font-bold tabular-nums text-slate-900">{value}</p>
    {note && <p className="mt-0.5 text-[10px] leading-tight text-slate-500">{note}</p>}
  </div>
);

const Badge = ({ tone, children }: { tone: 'green' | 'amber' | 'slate' | 'rose' | 'sky'; children: React.ReactNode }) => {
  const styles = {
    green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    amber: 'bg-amber-50 text-amber-800 border-amber-200',
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
    rose: 'bg-rose-50 text-rose-700 border-rose-200',
    sky: 'bg-sky-50 text-sky-700 border-sky-200',
  }[tone];
  return (
    <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${styles}`}>
      {children}
    </span>
  );
};

type Load<T> = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; data: T };

const useLoad = <T,>(loader: () => Promise<{ ok: boolean; data?: T; error?: string }>, deps: unknown[]) => {
  const [value, setValue] = useState<Load<T>>({ state: 'loading' });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    void (async () => {
      const result = await loader();
      if (!live) return;
      if (result.ok) setValue({ state: 'ready', data: (result.data ?? []) as T });
      else setValue({ state: 'error', message: result.error || 'That could not be loaded.' });
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  return { value, reload };
};

/** The period selector, shared by every financial panel so they all report the same window. */
const PeriodBar = ({ from, to, onChange }: {
  from: string; to: string; onChange: (next: { from: string; to: string }) => void;
}) => (
  <div className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
    <label className="text-[11px] font-semibold text-slate-600">
      From
      <input type="date" value={from} onChange={(event) => onChange({ from: event.target.value, to })}
        className="ml-1 rounded border border-slate-300 px-2 py-1 text-[12px] text-slate-800" />
    </label>
    <label className="text-[11px] font-semibold text-slate-600">
      To
      <input type="date" value={to} onChange={(event) => onChange({ from, to: event.target.value })}
        className="ml-1 rounded border border-slate-300 px-2 py-1 text-[12px] text-slate-800" />
    </label>
  </div>
);

const defaultPeriod = () => {
  const today = new Date().toISOString().slice(0, 10);
  return { from: `${today.slice(0, 7)}-01`, to: today };
};

/* ------------------------------------------------------------------------- */
/* 1. The financial dashboard                                                 */
/* ------------------------------------------------------------------------- */

export const FinanceDashboardPanel = ({ moduleId }: { moduleId: string }) => {
  const [period, setPeriod] = useState(defaultPeriod);
  const { value, reload } = useLoad<FinancialSummary>(
    () => financeApi.summary(moduleId, period),
    [moduleId, period.from, period.to],
  );

  if (value.state === 'loading') {
    return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading finances…</p>;
  }
  if (value.state === 'error') return <Notice tone="error">{value.message}</Notice>;

  const d = value.data;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PeriodBar from={period.from} to={period.to} onChange={setPeriod} />
        <button type="button" onClick={reload}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
          <RefreshCw className="h-3 w-3" /> Refresh
        </button>
      </div>

      {/* The rule, stated before the figures rather than after them. */}
      <Notice tone="info">{CONCEPT_SEPARATION}</Notice>

      <Card title="Revenue and cost">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Revenue" value={formatMoney(d.revenue.minor, d.currency)}
            note={`${d.revenue.invoiceCount} issued invoice${d.revenue.invoiceCount === 1 ? '' : 's'}`} />
          <Stat label="Operating expenses" value={formatMoney(d.expenses.minor, d.currency)}
            note={`${d.expenses.entryCount} entr${d.expenses.entryCount === 1 ? 'y' : 'ies'}`} />
          <Stat label="Payments received" value={formatMoney(d.payments.minor, d.currency)}
            note={`${d.payments.count} recorded`} />
          {/* Named a net operating result, never profit. The note says why. */}
          <Stat label="Net operating result" value={formatMoney(d.netOperatingResult.minor, d.currency)}
            note="Not profit — no cost of sales is subtracted" />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{d.netOperatingResult.basis}</p>
      </Card>

      <Card title="Outstanding balances">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Outstanding" value={formatMoney(d.outstanding.outstandingMinor, d.currency)}
            note={`${d.outstanding.invoiceCount} invoice${d.outstanding.invoiceCount === 1 ? '' : 's'}`} />
          <Stat label="Overdue" value={formatMoney(d.outstanding.overdueMinor, d.currency)}
            note={`${d.outstanding.overdueCount} past the due date`} />
          <Stat label="Overpaid (credit owed)" value={formatMoney(d.outstanding.overpaidMinor, d.currency)}
            note="Money received beyond the total" />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          Every figure is total minus recorded payments, calculated when you asked for it. No outstanding
          amount is stored, so none can drift from the transactions behind it.
        </p>
      </Card>

      {d.expenses.byCategory.length > 0 && (
        <Card title="Expenses by category">
          <ul className="grid gap-1">
            {d.expenses.byCategory.map((row) => (
              <li key={row.category} className="flex items-center justify-between border-b border-slate-100 py-1 text-[12px] last:border-0">
                <span className="text-slate-700">{row.label}</span>
                <span className="font-semibold tabular-nums text-slate-900">{formatMoney(row.minor, d.currency)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <p className="text-[11px] leading-relaxed text-slate-500">{d.note}</p>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* 2. Invoices                                                                */
/* ------------------------------------------------------------------------- */

export const InvoicesPanel = ({ moduleId }: { moduleId: string }) => {
  const [period, setPeriod] = useState(defaultPeriod);
  const [status, setStatus] = useState('');
  const { value, reload } = useLoad<InvoiceSummaryRow[]>(
    () => financeApi.invoices(moduleId, { from: period.from, to: period.to, status: status || undefined }),
    [moduleId, period.from, period.to, status],
  );
  const [open, setOpen] = useState<Invoice | null>(null);
  const [busy, setBusy] = useState('');

  const openInvoice = async (id: string) => {
    setBusy(id);
    const result = await financeApi.invoice(moduleId, id);
    setBusy('');
    if (!result.ok) { await appDialog.alert({ title: 'Could not open the invoice', message: result.error, tone: 'danger' }); return; }
    setOpen(result.data);
  };

  const issue = async (invoice: Invoice) => {
    const confirmed = await appDialog.confirm({
      title: 'Issue this invoice?',
      message: `Issuing ${invoice.reference} records a demand for ${formatMoney(invoice.totalMinor, invoice.currency)}. `
        + 'It does not record a payment, and it becomes revenue only when the order is fulfilled.',
      confirmLabel: 'Issue invoice',
    });
    if (!confirmed) return;
    setBusy(invoice.id);
    const result = await financeApi.issueInvoice(moduleId, invoice.id);
    setBusy('');
    if (!result.ok) { await appDialog.alert({ title: 'Could not issue', message: result.error, tone: 'danger' }); return; }
    setOpen(result.data);
    reload();
  };

  const voidIt = async (invoice: Invoice) => {
    const reason = await appDialog.prompt({
      title: 'Void this invoice',
      label: 'Why is it being voided?',
      requiredMessage: 'A void needs a reason, so the record explains itself later.',
      multiline: true,
    });
    if (!reason) return;
    setBusy(invoice.id);
    const result = await financeApi.voidInvoice(moduleId, invoice.id, reason);
    setBusy('');
    if (!result.ok) { await appDialog.alert({ title: 'Could not void', message: result.error, tone: 'danger' }); return; }
    setOpen(result.data);
    reload();
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <PeriodBar from={period.from} to={period.to} onChange={setPeriod} />
        <select value={status} onChange={(event) => setStatus(event.target.value)}
          aria-label="Filter by status"
          className="rounded border border-slate-300 px-2 py-1 text-[12px] text-slate-800">
          <option value="">Every status</option>
          <option value="draft">Draft</option>
          <option value="issued">Issued</option>
          <option value="outstanding">Outstanding</option>
        </select>
      </div>

      <Notice tone="info">
        A draft invoice has not been issued and no customer can see it. An issued invoice is a demand for
        payment, which is not the same as a payment received.
      </Notice>

      {value.state === 'loading' && <p className="text-sm text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading invoices…</p>}
      {value.state === 'error' && <Notice tone="error">{value.message}</Notice>}
      {value.state === 'ready' && value.data.length === 0 && (
        <Notice tone="info">No invoices in this period. An invoice is raised against a fulfilled order from the Orders section.</Notice>
      )}

      {value.state === 'ready' && value.data.length > 0 && (
        <Card title={`${value.data.length} invoice${value.data.length === 1 ? '' : 's'}`}>
          <ul className="grid gap-1">
            {value.data.map((invoice) => (
              <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-1.5 text-[12px] last:border-0">
                <button type="button" onClick={() => void openInvoice(invoice.id)}
                  className="text-left font-semibold text-emerald-700 underline-offset-2 hover:underline">
                  {invoice.reference}
                </button>
                <Badge tone={INVOICE_STATUS_TONE[invoice.status]}>{INVOICE_STATUS_LABEL[invoice.status]}</Badge>
                <span className="tabular-nums text-slate-700">{formatMoney(invoice.totalMinor, invoice.currency)}</span>
                <span className={`tabular-nums ${invoice.balanceMinor > 0 ? 'font-semibold text-rose-700' : 'text-slate-500'}`}>
                  {formatMoney(invoice.balanceMinor, invoice.currency)} outstanding
                </span>
                {invoice.daysOverdue > 0 && <Badge tone="rose">{invoice.daysOverdue}d late</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {open && (
        <Card title={`${open.reference} · ${INVOICE_STATUS_LABEL[open.status]}`}
          action={
            <button type="button" onClick={() => setOpen(null)}
              className="rounded border border-slate-300 px-2 py-0.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50">
              Close
            </button>
          }>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Total" value={formatMoney(open.totalMinor, open.currency)} />
            <Stat label="Paid" value={formatMoney(open.paidMinor, open.currency)} />
            <Stat label="Outstanding" value={formatMoney(open.balanceMinor, open.currency)} />
            <Stat label="Tax" value={formatMoney(open.tax.minor, open.currency)}
              note={open.tax.mode === 'none' ? 'No tax applied' : `${open.tax.label} at ${formatRate(open.tax.rateBasisPoints)}`} />
          </div>

          {/* Whether it counts as revenue, in the server's own words. */}
          <p className={`mt-2 rounded-lg border px-3 py-2 text-[11px] leading-snug ${
            open.countsAsRevenue ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}>
            {open.revenueNote}
          </p>

          <div className="mt-3">
            <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">Lines</p>
            <ul className="grid gap-1">
              {open.lines.map((line, index) => (
                <li key={index} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-1 text-[12px] last:border-0">
                  <span className="text-slate-700">{line.description} × {line.quantity}</span>
                  <span className="tabular-nums text-slate-900">{formatMoney(line.lineTotalMinor, open.currency)}</span>
                  <span className="text-[10px] text-slate-500">
                    {line.unitCostMinor === null
                      ? 'No supplier cost basis — no margin can be stated'
                      : `cost ${formatMoney(line.unitCostMinor, open.currency)}/unit`}
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {open.payments.length > 0 && (
            <div className="mt-3">
              <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">Payments received</p>
              <ul className="grid gap-1">
                {open.payments.map((payment) => (
                  <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-1 text-[12px] last:border-0">
                    <span className="text-slate-700">{payment.paidOn} · {PAYMENT_METHOD_LABELS[payment.method] || payment.method}</span>
                    <span className={`tabular-nums ${payment.reversesPaymentId ? 'text-rose-700' : 'text-slate-900'}`}>
                      {payment.reversesPaymentId ? '−' : ''}{formatMoney(payment.amountMinor, open.currency)}
                    </span>
                    {payment.reversesPaymentId && <Badge tone="rose">Correction</Badge>}
                    {payment.reversedAt && !payment.reversesPaymentId && <Badge tone="slate">Reversed</Badge>}
                    {payment.externalReference && <span className="text-[10px] text-slate-500">{payment.externalReference}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-3 flex flex-wrap gap-2">
            {open.status === 'draft' && (
              <button type="button" disabled={busy === open.id} onClick={() => void issue(open)}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-[12px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
                {busy === open.id ? <Loader2 className="h-3 w-3 animate-spin" /> : null} Issue this invoice
              </button>
            )}
            {open.status !== 'void' && open.paidMinor === 0 && (
              <button type="button" disabled={busy === open.id} onClick={() => void voidIt(open)}
                className="rounded-lg border border-rose-300 px-3 py-1.5 text-[12px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
                Void
              </button>
            )}
            {open.paidMinor > 0 && open.status !== 'void' && (
              <p className="self-center text-[11px] text-slate-500">
                This invoice cannot be voided: payments have been recorded and money actually arrived.
                Issue a credit adjustment instead.
              </p>
            )}
          </div>
        </Card>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* 3. Payments                                                                */
/* ------------------------------------------------------------------------- */

export const PaymentsPanel = ({ moduleId }: { moduleId: string }) => {
  const [period, setPeriod] = useState(defaultPeriod);
  const { value, reload } = useLoad<Payment[]>(
    () => financeApi.payments(moduleId, { from: period.from, to: period.to }),
    [moduleId, period.from, period.to],
  );
  const [busy, setBusy] = useState('');

  const reverse = async (payment: Payment) => {
    const reason = await appDialog.prompt({
      title: 'Reverse this payment',
      label: 'Why is it being reversed?',
      requiredMessage: 'A reversal needs a reason, so the correction explains itself later.',
      multiline: true,
    });
    if (!reason) return;
    setBusy(payment.id);
    const result = await financeApi.reversePayment(moduleId, payment.id, reason);
    setBusy('');
    if (!result.ok) { await appDialog.alert({ title: 'Could not reverse', message: result.error, tone: 'danger' }); return; }
    reload();
  };

  const net = value.state === 'ready'
    ? value.data.reduce((sum, p) => sum + (p.reversesPaymentId ? -p.amountMinor : p.amountMinor), 0)
    : 0;

  return (
    <div className="grid gap-3">
      <PeriodBar from={period.from} to={period.to} onChange={setPeriod} />
      <Notice tone="info">{NO_ONLINE_PAYMENT_NOTE}</Notice>

      {value.state === 'loading' && <p className="text-sm text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading payments…</p>}
      {value.state === 'error' && <Notice tone="error">{value.message}</Notice>}

      {value.state === 'ready' && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="Received in period (net)" value={formatMoney(net)}
              note="Corrections are subtracted, not ignored" />
            <Stat label="Records" value={value.data.length} />
            <Stat label="Corrections" value={value.data.filter((p) => p.reversesPaymentId).length} />
          </div>

          {value.data.length === 0 ? (
            <Notice tone="info">No payments recorded in this period. A payment is recorded from the invoice it settles.</Notice>
          ) : (
            <Card title="Payments received">
              <ul className="grid gap-1">
                {value.data.map((payment) => (
                  <li key={payment.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-1.5 text-[12px] last:border-0">
                    <span className="font-semibold text-slate-800">{payment.reference}</span>
                    <span className="text-slate-600">{payment.paidOn}</span>
                    <span className="text-slate-600">{PAYMENT_METHOD_LABELS[payment.method] || payment.method}</span>
                    <span className={`tabular-nums ${payment.reversesPaymentId ? 'text-rose-700' : 'text-slate-900'}`}>
                      {payment.reversesPaymentId ? '−' : ''}{formatMoney(payment.amountMinor, payment.currency)}
                    </span>
                    {payment.invoiceReference && <span className="text-[10px] text-slate-500">{payment.invoiceReference}</span>}
                    {payment.reversesPaymentId
                      ? <Badge tone="rose">Correction</Badge>
                      : payment.reversedAt
                        ? <Badge tone="slate">Reversed</Badge>
                        : (
                          <button type="button" disabled={busy === payment.id} onClick={() => void reverse(payment)}
                            className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                            {busy === payment.id ? 'Reversing…' : 'Reverse'}
                          </button>
                        )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* 4. Expenses                                                                */
/* ------------------------------------------------------------------------- */

export const ExpensesPanel = ({ moduleId }: { moduleId: string }) => {
  const [period, setPeriod] = useState(defaultPeriod);
  const [showAll, setShowAll] = useState(false);
  const { value, reload } = useLoad<Expense[]>(
    () => financeApi.expenses(moduleId, { from: period.from, to: period.to, includeAll: showAll }),
    [moduleId, period.from, period.to, showAll],
  );
  const { value: categories } = useLoad<ExpenseCategory[]>(
    () => financeApi.expenseCategories(moduleId),
    [moduleId],
  );
  const [busy, setBusy] = useState('');

  const addExpense = async () => {
    const options = categories.state === 'ready' ? categories.data : [];
    const categorySlug = await appDialog.prompt({
      title: 'Record an expense',
      label: `Category — one of: ${options.map((c) => c.slug).join(', ')}`,
      requiredMessage: 'Choose a category, so the expense can be reported against something.',
      initialValue: options[0]?.slug || 'rent',
    });
    if (!categorySlug) return;

    const description = await appDialog.prompt({
      title: 'Record an expense',
      label: 'What was it for?',
      requiredMessage: 'An expense needs a description of what was bought or paid for.',
    });
    if (!description) return;

    const amountText = await appDialog.prompt({
      title: 'Record an expense',
      label: 'Amount in pesewas (whole units — GH₵ 120.00 is 12000)',
      requiredMessage: 'An amount is required, in whole minor units.',
    });
    if (!amountText) return;

    const amountMinor = Number(amountText);
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      await appDialog.alert({ title: 'That amount is not valid', message: 'Use a whole number of pesewas, greater than zero.', tone: 'danger' });
      return;
    }

    setBusy('new');
    const result = await financeApi.createExpense(moduleId, { categorySlug, description, amountMinor });
    setBusy('');
    if (!result.ok) { await appDialog.alert({ title: 'Could not record the expense', message: result.error, tone: 'danger' }); return; }
    reload();
  };

  const decide = async (expense: Expense, decision: 'approved' | 'rejected') => {
    let reason: string | null = null;
    if (decision === 'rejected') {
      reason = await appDialog.prompt({
        title: 'Reject this expense',
        label: 'Why is it being rejected?',
        requiredMessage: 'A rejection needs a reason, so the person who recorded it knows what to fix.',
        multiline: true,
      });
      if (!reason) return;
    } else {
      const confirmed = await appDialog.confirm({
        title: 'Approve this expense?',
        message: `${formatMoney(expense.amountMinor, expense.currency)} — ${expense.description}. Approval is recorded in the audit trail.`,
        confirmLabel: 'Approve',
      });
      if (!confirmed) return;
    }
    setBusy(expense.id);
    const result = await financeApi.decideExpense(moduleId, expense.id, decision, reason ?? undefined);
    setBusy('');
    if (!result.ok) { await appDialog.alert({ title: 'Could not record the decision', message: result.error, tone: 'danger' }); return; }
    reload();
  };

  const reverse = async (expense: Expense) => {
    const reason = await appDialog.prompt({
      title: 'Reverse this expense',
      label: 'Why is it being reversed?',
      requiredMessage: 'A reversal needs a reason, so the correction explains itself later.',
      multiline: true,
    });
    if (!reason) return;
    setBusy(expense.id);
    const result = await financeApi.reverseExpense(moduleId, expense.id, reason);
    setBusy('');
    if (!result.ok) { await appDialog.alert({ title: 'Could not reverse', message: result.error, tone: 'danger' }); return; }
    reload();
  };

  const total = value.state === 'ready'
    ? value.data.filter((e) => e.countsTowardsCosts).reduce((sum, e) => sum + e.amountMinor, 0)
    : 0;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <PeriodBar from={period.from} to={period.to} onChange={setPeriod} />
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-[11px] font-semibold text-slate-600">
            <input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} />
            Include rejected and reversed
          </label>
          <button type="button" onClick={() => void addExpense()} disabled={busy === 'new'}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-[12px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
            {busy === 'new' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />} Record expense
          </button>
        </div>
      </div>

      <Notice tone="info">
        An expense is money the business spent on running itself. A purchase order is a commitment, not an
        expense, and goods received into stock are an asset until they are sold. Rejected and reversed
        entries stay in the record but leave the totals.
      </Notice>

      {value.state === 'loading' && <p className="text-sm text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading expenses…</p>}
      {value.state === 'error' && <Notice tone="error">{value.message}</Notice>}

      {value.state === 'ready' && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Stat label="Counting toward costs" value={formatMoney(total)} />
            <Stat label="Entries" value={value.data.length} />
            <Stat label="Awaiting a decision"
              value={value.data.filter((e) => e.status === 'recorded').length} />
          </div>

          {value.data.length === 0 ? (
            <Notice tone="info">No expenses recorded in this period.</Notice>
          ) : (
            <Card title="Expenses">
              <ul className="grid gap-1">
                {value.data.map((expense) => (
                  <li key={expense.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-1.5 text-[12px] last:border-0">
                    <span className="text-slate-600">{expense.expenseDate}</span>
                    <span className="font-semibold text-slate-800">{expense.categoryLabel}</span>
                    <span className="min-w-0 flex-1 truncate text-slate-700">{expense.description}</span>
                    <span className={`tabular-nums ${expense.countsTowardsCosts ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                      {formatMoney(expense.amountMinor, expense.currency)}
                    </span>
                    <Badge tone={
                      expense.status === 'approved' ? 'green'
                        : expense.status === 'recorded' ? 'amber'
                          : expense.status === 'rejected' ? 'rose' : 'slate'
                    }>
                      {expense.status}
                    </Badge>
                    {expense.status === 'recorded' && (
                      <span className="flex gap-1">
                        <button type="button" disabled={busy === expense.id} onClick={() => void decide(expense, 'approved')}
                          className="rounded border border-emerald-300 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50">
                          Approve
                        </button>
                        <button type="button" disabled={busy === expense.id} onClick={() => void decide(expense, 'rejected')}
                          className="rounded border border-rose-300 px-2 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
                          Reject
                        </button>
                      </span>
                    )}
                    {expense.status !== 'reversed' && (
                      <button type="button" disabled={busy === expense.id} onClick={() => void reverse(expense)}
                        className="rounded border border-slate-300 px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                        Reverse
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* 5. Profit and loss                                                         */
/* ------------------------------------------------------------------------- */

export const ProfitAndLossPanel = ({ moduleId }: { moduleId: string }) => {
  const [period, setPeriod] = useState(defaultPeriod);
  const { value, reload } = useLoad<ProfitAndLoss>(
    () => financeApi.profitAndLoss(moduleId, period),
    [moduleId, period.from, period.to],
  );
  const { value: comparison } = useLoad<PeriodComparison>(
    () => financeApi.periodComparison(moduleId, period),
    [moduleId, period.from, period.to],
  );
  const { value: products } = useLoad<ProductPerformance[]>(
    () => financeApi.productPerformance(moduleId, period),
    [moduleId, period.from, period.to],
  );

  if (value.state === 'loading') {
    return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Calculating…</p>;
  }
  if (value.state === 'error') return <Notice tone="error">{value.message}</Notice>;

  const p = value.data;
  const withheld = p.grossProfit.state === 'withheld';

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PeriodBar from={period.from} to={period.to} onChange={setPeriod} />
        <div className="flex items-center gap-2">
          <a href={financeApi.exportUrl(moduleId, 'invoices', period)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
            <Download className="h-3 w-3" /> Invoices CSV
          </a>
          <a href={financeApi.exportUrl(moduleId, 'expenses', period)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
            <Download className="h-3 w-3" /> Expenses CSV
          </a>
          <button type="button" onClick={reload}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>
      </div>

      {/* The withholding rule, stated before the figures so the reader knows what to expect. */}
      <Notice tone="info">
        Gross profit is stated only when every sold line has a recorded supplier cost basis. Where a product
        has never been bought through the system there is no cost, and this report withholds the figure
        rather than reporting a 100 % margin.
      </Notice>

      <Card title="Profit and loss">
        <ul className="grid gap-1 text-[13px]">
          <li className="flex items-center justify-between border-b border-slate-100 py-1.5">
            <span className="font-semibold text-slate-800">Revenue</span>
            <span className="font-bold tabular-nums text-slate-900">{formatMoney(p.revenue.minor, p.currency)}</span>
          </li>
          <li className="flex items-center justify-between border-b border-slate-100 py-1.5">
            <span className="text-slate-700">Cost of sales</span>
            <span className={`tabular-nums ${withheld ? 'text-slate-400' : 'text-slate-900'}`}>
              {withheld ? 'withheld' : formatMoney(p.costOfSales.minor, p.currency)}
            </span>
          </li>
          <li className={`flex items-center justify-between border-b border-slate-100 py-1.5 ${withheld ? 'bg-amber-50/40' : ''}`}>
            <span className="font-semibold text-slate-800">Gross profit</span>
            <span className={`tabular-nums ${withheld ? 'text-amber-800' : 'font-bold text-slate-900'}`}>
              {withheld ? 'Not stated' : formatMoney(p.grossProfit.minor, p.currency)}
            </span>
          </li>
          <li className="flex items-center justify-between border-b border-slate-100 py-1.5">
            <span className="text-slate-700">Operating expenses</span>
            <span className="tabular-nums text-slate-900">{formatMoney(p.operatingExpenses.minor, p.currency)}</span>
          </li>
          <li className="flex items-center justify-between py-1.5">
            <span className="font-semibold text-slate-800">Net operating result</span>
            <span className="font-bold tabular-nums text-slate-900">{formatMoney(p.netOperatingResult.minor, p.currency)}</span>
          </li>
        </ul>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{p.netOperatingResult.basis}</p>
      </Card>

      {/* The refusal, with the numbers that make the gap actionable. */}
      {withheld && (
        <Notice tone="warn">
          <span className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {p.warnings[0] || p.costOfSales.coverage.explanation}
              <br />
              <span className="mt-1 inline-block font-semibold">
                {p.costOfSales.coverage.coveredLines} of {p.costOfSales.coverage.totalLines} sold lines have a
                cost basis. {formatMoney(p.costOfSales.coverage.uncoveredRevenueMinor, p.currency)} of revenue
                has none, so no margin is claimed on it.
              </span>
            </span>
          </span>
        </Notice>
      )}

      {p.operatingExpenses.byCategory.length > 0 && (
        <Card title="Operating expenses by category">
          <ul className="grid gap-1">
            {p.operatingExpenses.byCategory.map((row) => (
              <li key={row.category} className="flex items-center justify-between border-b border-slate-100 py-1 text-[12px] last:border-0">
                <span className="text-slate-700">{row.label} <span className="text-slate-400">({row.count})</span></span>
                <span className="font-semibold tabular-nums text-slate-900">{formatMoney(row.minor, p.currency)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {comparison.state === 'ready' && (
        <Card title="Against the previous period">
          <p className="mb-2 text-[11px] text-slate-500">
            {comparison.data.previous.period.from} to {comparison.data.previous.period.to}
            {' '}({comparison.data.previous.days} days, the same length as this one).
          </p>
          <ul className="grid gap-1">
            {Object.entries(comparison.data.comparisons).map(([key, row]) => (
              <li key={key} className="flex items-center justify-between border-b border-slate-100 py-1 text-[12px] last:border-0">
                <span className="capitalize text-slate-700">{key.replace(/([A-Z])/g, ' $1')}</span>
                <span className="tabular-nums text-slate-900">{formatMoney(row.current)}</span>
                <span className={`text-[11px] ${row.direction === 'up' ? 'text-emerald-700' : row.direction === 'down' ? 'text-rose-700' : 'text-slate-500'}`}>
                  {row.changePercent === null
                    ? (row.direction === 'new' ? 'new this period' : 'no change')
                    : `${row.changePercent > 0 ? '+' : ''}${row.changePercent}%`}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-slate-500">
            A percentage is omitted when the earlier period recorded nothing: growth from zero is a new line of
            business, not a percentage.
          </p>
        </Card>
      )}

      {products.state === 'ready' && products.data.length > 0 && (
        <Card title="Product performance">
          <ul className="grid gap-1">
            {products.data.map((product) => (
              <li key={product.productPublicId || product.name} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 py-1 text-[12px] last:border-0">
                <span className="min-w-0 flex-1 truncate text-slate-700">{product.name}</span>
                <span className="text-slate-500">×{product.quantity}</span>
                <span className="tabular-nums text-slate-900">{formatMoney(product.revenueMinor)}</span>
                {product.marginState === 'stated' ? (
                  <Badge tone="green">{formatMoney(product.marginMinor)} margin</Badge>
                ) : (
                  <Badge tone="amber">Margin withheld</Badge>
                )}
              </li>
            ))}
          </ul>
          {products.data.some((product) => product.marginState === 'withheld') && (
            <p className="mt-2 text-[11px] text-slate-500">
              {products.data.find((product) => product.marginNote)?.marginNote}
            </p>
          )}
        </Card>
      )}

      <details className="rounded-xl border border-slate-200 bg-white p-4">
        <summary className="cursor-pointer text-[13px] font-bold text-slate-800">How each figure is calculated</summary>
        <ul className="mt-2 grid gap-1.5">
          {p.definitions.map((definition, index) => (
            <li key={index} className="text-[11px] leading-relaxed text-slate-600">· {definition}</li>
          ))}
        </ul>
      </details>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* 6. PHANTOM consolidated view                                               */
/* ------------------------------------------------------------------------- */

export const ConsolidatedFinancePanel = () => {
  const [period, setPeriod] = useState(defaultPeriod);
  const { value, reload } = useLoad<ConsolidatedReport>(
    () => financeApi.consolidated(period),
    [period.from, period.to],
  );

  if (value.state === 'loading') {
    return <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Consolidating…</p>;
  }
  if (value.state === 'error') return <Notice tone="error">{value.message}</Notice>;

  const r = value.data;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PeriodBar from={period.from} to={period.to} onChange={setPeriod} />
        <button type="button" onClick={reload}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50">
          <RefreshCw className="h-3 w-3" /> Refresh
        </button>
      </div>

      <Notice tone="info">
        Every figure carries the modules that produced it, and the breakdown always sums to the total. An
        invoice belongs to exactly one module, so the same sale cannot be counted twice.
      </Notice>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Consolidated revenue" value={formatMoney(r.consolidated.revenue.minor, r.currency)}
          note={`${r.consolidated.revenue.records} invoices`} />
        <Stat label="Consolidated expenses" value={formatMoney(r.consolidated.expenses.minor, r.currency)} />
        <Stat label="Outstanding" value={formatMoney(r.consolidated.outstanding.minor, r.currency)} />
        <Stat label="Sales value" value={formatMoney(r.consolidated.sales.minor, r.currency)}
          note={`${r.consolidated.sales.records} fulfilled orders`} />
      </div>

      <Card title="Per module">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">
                <th className="py-1 pr-2">Module</th>
                <th className="py-1 pr-2 text-right">Revenue</th>
                <th className="py-1 pr-2 text-right">Expenses</th>
                <th className="py-1 pr-2 text-right">Net operating</th>
                <th className="py-1 pr-2 text-right">Outstanding</th>
                <th className="py-1 text-right">Overdue</th>
              </tr>
            </thead>
            <tbody>
              {r.modules.map((row) => (
                <tr key={row.unitId} className="border-b border-slate-100 last:border-0">
                  <td className="py-1 pr-2 font-semibold text-slate-800">{row.name}</td>
                  <td className="py-1 pr-2 text-right tabular-nums text-slate-900">{formatMoney(row.revenueMinor, r.currency)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums text-slate-700">{formatMoney(row.expensesMinor, r.currency)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums text-slate-900">{formatMoney(row.netOperatingMinor, r.currency)}</td>
                  <td className="py-1 pr-2 text-right tabular-nums text-slate-700">{formatMoney(row.outstandingMinor, r.currency)}</td>
                  <td className="py-1 text-right tabular-nums text-rose-700">
                    {row.overdueMinor > 0 ? formatMoney(row.overdueMinor, r.currency) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Consolidated figure provenance">
        <ul className="grid gap-2">
          {(['revenue', 'expenses', 'outstanding', 'sales'] as const).map((key) => {
            const figure = r.consolidated[key];
            const sum = figure.byUnit.reduce((total, entry) => total + entry.minor, 0);
            return (
              <li key={key} className="rounded-lg border border-slate-200 p-2">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold capitalize text-slate-800">{key}</span>
                  <span className="text-[12px] font-bold tabular-nums text-slate-900">{formatMoney(figure.minor, r.currency)}</span>
                </div>
                <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
                  {figure.byUnit.map((entry) => (
                    <li key={entry.unitId} className="text-[10px] text-slate-500">
                      {entry.name}: {formatMoney(entry.minor, r.currency)}
                    </li>
                  ))}
                </ul>
                {/* The arithmetic guarantee, shown rather than claimed. */}
                <p className={`mt-1 text-[10px] font-semibold ${sum === figure.minor ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {sum === figure.minor ? 'Modules sum to the total' : `Breakdown does not sum: ${sum} vs ${figure.minor}`}
                </p>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card title="Consolidated profit and loss">
        <Notice tone="warn">
          <span className="flex items-start gap-1.5">
            <Scale className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{r.profitAndLoss.reason}</span>
          </span>
        </Notice>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Stat label="Net operating result" value={formatMoney(r.profitAndLoss.netOperatingMinor, r.currency)} />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{r.profitAndLoss.netOperatingBasis}</p>
      </Card>

      <p className="text-[11px] leading-relaxed text-slate-500">{r.note}</p>
    </div>
  );
};
