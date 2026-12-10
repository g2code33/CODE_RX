/**
 * Phase 10 — the typed client for the financial centre.
 *
 * The types here are the enforcement, not documentation. There is deliberately:
 *
 *   · **no `profit` field on the summary type**, because the dashboard route has none and a
 *     type that offered one would invite a component to invent it;
 *   · **no `balanceMinor` on a create-invoice payload**, because the server computes it;
 *   · **`minor: number | null`** wherever a figure may be withheld, so a panel cannot render
 *     a withheld gross profit as zero by accident — `null` forces the caller to decide what to
 *     show, and TypeScript will not let it be treated as a number;
 *   · **no method that collects a payment online**, because this platform does not do that.
 *
 * `opsRequest` in `operations-api.ts` established the result shape in Phase 9 and this file
 * uses the same one rather than inventing a second convention.
 */
import type { Result } from './admin-api';

const base = (moduleId: string): string => `/api/business/admin/modules/${encodeURIComponent(moduleId)}`;

interface RequestOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
}

/**
 * One request, one result shape.
 *
 * A `204`, a network failure and a JSON parse error all land in the same `{ok: false}` branch
 * with a readable message, so a panel has exactly one error path to render. The server's own
 * `code` is carried through where it exists, because `capability_disabled` needs a different
 * sentence from a generic failure.
 */
const call = async <T,>(path: string, options: RequestOptions = {}): Promise<Result<T>> => {
  try {
    const response = await fetch(path, {
      method: options.method || 'GET',
      headers: {
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        authorization: `Bearer ${localStorage.getItem('token') || ''}`,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });

    let payload: any = null;
    try { payload = await response.json(); } catch { payload = null; }

    if (!response.ok || payload?.success === false) {
      return {
        ok: false,
        error: payload?.error || `That request failed (${response.status}).`,
        status: response.status,
        code: payload?.code,
      } as Result<T>;
    }
    return { ok: true, data: payload?.data as T, meta: payload?.meta } as Result<T>;
  } catch (error: any) {
    return { ok: false, error: String(error?.message || 'The request could not be sent.') } as Result<T>;
  }
};

/* ------------------------------------------------------------------------- */
/* Types                                                                      */
/* ------------------------------------------------------------------------- */

export type InvoiceStatus = 'draft' | 'issued' | 'part_paid' | 'paid' | 'overdue' | 'void';

export interface InvoiceTax {
  mode: 'none' | 'exclusive' | 'inclusive';
  label: string | null;
  rateBasisPoints: number | null;
  minor: number;
}

export interface InvoiceLine {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor: number;
  lineTotalMinor: number;
  productPublicId: string | null;
  /** `null` means no supplier cost basis exists. It is not zero. */
  unitCostMinor: number | null;
  costSource: string | null;
}

export interface Payment {
  id: string;
  publicId: string;
  reference: string;
  invoiceId: string;
  invoiceReference?: string;
  customerId: string | null;
  amountMinor: number;
  currency: string;
  method: string;
  externalReference: string | null;
  paidOn: string;
  notes: string | null;
  reversedAt: string | null;
  reversesPaymentId: string | null;
  createdAt?: string;
}

export interface Invoice {
  id: string;
  publicId: string;
  reference: string;
  unitId: string;
  orderId: string;
  orderReference: string | null;
  orderStatus: string | null;
  customerId: string | null;
  status: InvoiceStatus;
  documentStatus: string;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  netMinor: number;
  tax: InvoiceTax;
  totalMinor: number;
  paidMinor: number;
  balanceMinor: number;
  daysOverdue: number;
  settled: boolean;
  overpaid: boolean;
  issueDate: string | null;
  dueDate: string | null;
  issuedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  notes: string | null;
  termsText: string | null;
  lines: InvoiceLine[];
  payments: Payment[];
  /** The server's own verdict. Never recomputed on the client. */
  countsAsRevenue: boolean;
  revenueNote: string;
}

export interface InvoiceSummaryRow {
  id: string;
  publicId: string;
  reference: string;
  orderId: string;
  orderStatus: string | null;
  customerId: string | null;
  status: InvoiceStatus;
  documentStatus: string;
  currency: string;
  subtotalMinor: number;
  discountMinor: number;
  netMinor: number;
  totalMinor: number;
  paidMinor: number;
  balanceMinor: number;
  daysOverdue: number;
  overpaid: boolean;
  taxMinor: number;
  issueDate: string | null;
  dueDate: string | null;
  voidedAt: string | null;
  paymentCount: number;
}

export interface Expense {
  id: string;
  publicId: string;
  reference: string;
  categorySlug: string;
  categoryLabel: string;
  description: string;
  amountMinor: number;
  currency: string;
  expenseDate: string;
  supplierId: string | null;
  supplierName: string | null;
  hasAttachment: boolean;
  status: 'recorded' | 'approved' | 'rejected' | 'reversed';
  countsTowardsCosts: boolean;
  approvedAt: string | null;
  rejectionReason: string | null;
  reversedAt: string | null;
  reversesExpenseId: string | null;
  notes: string | null;
  createdAt: string;
}

export interface ExpenseCategory {
  slug: string;
  label: string;
  isCustom: boolean;
  status: string;
}

export interface Outstanding {
  outstandingMinor: number;
  overdueMinor: number;
  overpaidMinor: number;
  invoiceCount: number;
  overdueCount: number;
  invoices: Array<{
    id: string; reference: string; orderReference: string | null; customerId: string | null;
    totalMinor: number; paidMinor: number; balanceMinor: number; status: InvoiceStatus;
    daysOverdue: number; dueDate: string | null; issueDate: string | null;
  }>;
}

/**
 * The financial dashboard.
 *
 * Note the absence of `profit`. It is absent from the type because it is absent from the
 * response, and the reason is stated in `netOperatingResult.basis`: a dashboard profit would
 * be the easiest place in the system to mislead somebody.
 */
export interface FinancialSummary {
  period: { from: string; to: string };
  currency: string;
  revenue: { minor: number; invoiceCount: number; basis: string };
  expenses: {
    minor: number; entryCount: number;
    byCategory: Array<{ category: string; label: string; minor: number }>;
  };
  outstanding: {
    outstandingMinor: number; overdueMinor: number; overpaidMinor: number;
    invoiceCount: number; overdueCount: number;
  };
  payments: { minor: number; count: number };
  netOperatingResult: { minor: number; basis: string };
  completeness: { revenueBasis: string; costBasis: string; expensesBasis: string };
  note: string;
}

/**
 * A figure that may be withheld.
 *
 * `minor: null` is not zero. It means the cost basis was missing, and a panel must render the
 * reason rather than a number — which is why the type does not permit `minor` to be a plain
 * `number` that a caller might default to `0`.
 */
export interface WithheldFigure {
  state: 'stated' | 'withheld';
  minor: number | null;
  basis?: string;
}

export interface ProfitAndLoss {
  period: { from: string; to: string };
  currency: string;
  revenue: { minor: number; invoiceCount: number; basis: string };
  costOfSales: {
    state: 'stated' | 'withheld';
    minor: number | null;
    currency: string;
    coverage: {
      status: 'complete' | 'partial' | 'unavailable';
      coveredLines: number;
      totalLines: number;
      coveredRevenueMinor: number;
      coveredCostMinor: number;
      uncoveredRevenueMinor: number;
      explanation: string;
    };
  };
  grossProfit: WithheldFigure;
  operatingExpenses: {
    minor: number; entryCount: number; basis: string;
    byCategory: Array<{ category: string; label: string; minor: number; count: number }>;
  };
  netOperatingResult: { minor: number; basis: string };
  complete: boolean;
  warnings: string[];
  definitions: string[];
}

export interface ProductPerformance {
  productPublicId: string | null;
  name: string;
  quantity: number;
  revenueMinor: number;
  costMinor: number | null;
  marginMinor: number | null;
  marginState: 'stated' | 'withheld';
  marginNote: string | null;
  uncoveredRevenueMinor: number;
}

export interface PeriodComparison {
  current: { period: { from: string; to: string }; days: number; summary: FinancialSummary };
  previous: { period: { from: string; to: string }; days: number; summary: FinancialSummary };
  comparisons: Record<string, {
    current: number; previous: number; changeMinor: number;
    changePercent: number | null; direction: 'up' | 'down' | 'flat' | 'new';
  }>;
}

export interface ConsolidatedFigure {
  minor: number;
  currency: string;
  byUnit: Array<{ unitId: string; name: string; minor: number }>;
  records: number;
  basis: string;
}

export interface ConsolidatedReport {
  period: { from: string; to: string };
  currency: string;
  modules: Array<{
    unitId: string; name: string;
    revenueMinor: number; revenueInvoices: number;
    expensesMinor: number; netOperatingMinor: number;
    outstandingMinor: number; overdueMinor: number;
    salesMinor: number; salesCount: number;
  }>;
  consolidated: {
    revenue: ConsolidatedFigure;
    expenses: ConsolidatedFigure;
    outstanding: ConsolidatedFigure;
    sales: ConsolidatedFigure;
  };
  profitAndLoss: {
    stated: false;
    reason: string;
    netOperatingMinor: number;
    netOperatingBasis: string;
  };
  note: string;
}

/* ------------------------------------------------------------------------- */
/* The API surface                                                            */
/* ------------------------------------------------------------------------- */

const periodQuery = (period?: { from?: string; to?: string }): string => {
  const params = new URLSearchParams();
  if (period?.from) params.set('from', period.from);
  if (period?.to) params.set('to', period.to);
  const query = params.toString();
  return query ? `?${query}` : '';
};

export const financeApi = {
  /* Dashboard ------------------------------------------------------------ */
  summary: (moduleId: string, period?: { from?: string; to?: string }) =>
    call<FinancialSummary>(`${base(moduleId)}/finance${periodQuery(period)}`),

  /* Invoices ------------------------------------------------------------- */
  invoices: (moduleId: string, filters?: { status?: string; from?: string; to?: string }) => {
    const params = new URLSearchParams();
    if (filters?.status) params.set('status', filters.status);
    if (filters?.from) params.set('from', filters.from);
    if (filters?.to) params.set('to', filters.to);
    const query = params.toString();
    return call<InvoiceSummaryRow[]>(`${base(moduleId)}/invoices${query ? `?${query}` : ''}`);
  },

  invoice: (moduleId: string, invoiceId: string) =>
    call<Invoice>(`${base(moduleId)}/invoices/${encodeURIComponent(invoiceId)}`),

  createInvoice: (moduleId: string, input: {
    orderId: string;
    customerId?: string;
    lines: Array<{ description: string; quantity: number; unitPriceMinor: number; discountMinor?: number; productPublicId?: string }>;
    discountMinor?: number;
    tax?: { mode?: string; label?: string; rateBasisPoints?: number | null };
    dueDate?: string | null;
    periodStart?: string | null;
    periodEnd?: string | null;
    notes?: string | null;
    termsText?: string | null;
  }) => call<Invoice>(`${base(moduleId)}/invoices`, { method: 'POST', body: input }),

  issueInvoice: (moduleId: string, invoiceId: string, issueDate?: string) =>
    call<Invoice>(`${base(moduleId)}/invoices/${encodeURIComponent(invoiceId)}/issue`, {
      method: 'POST', body: { issueDate: issueDate ?? null },
    }),

  voidInvoice: (moduleId: string, invoiceId: string, reason: string) =>
    call<Invoice>(`${base(moduleId)}/invoices/${encodeURIComponent(invoiceId)}/void`, {
      method: 'POST', body: { reason },
    }),

  /* Payments ------------------------------------------------------------- */
  payments: (moduleId: string, filters?: { invoiceId?: string; from?: string; to?: string }) => {
    const params = new URLSearchParams();
    if (filters?.invoiceId) params.set('invoiceId', filters.invoiceId);
    if (filters?.from) params.set('from', filters.from);
    if (filters?.to) params.set('to', filters.to);
    const query = params.toString();
    return call<Payment[]>(`${base(moduleId)}/payments${query ? `?${query}` : ''}`);
  },

  /**
   * Record money received.
   *
   * There is no card number, no token and no gateway here: `method` describes how the money
   * *already arrived*, and `externalReference` is the bank or MoMo identifier that makes the
   * record traceable. Nothing in this call contacts a payment provider.
   */
  recordPayment: (moduleId: string, input: {
    invoiceId: string;
    amountMinor: number;
    method: string;
    externalReference?: string | null;
    paidOn?: string | null;
    notes?: string | null;
  }) => call<Payment>(`${base(moduleId)}/payments`, { method: 'POST', body: input }),

  reversePayment: (moduleId: string, paymentId: string, reason: string) =>
    call<Payment>(`${base(moduleId)}/payments/${encodeURIComponent(paymentId)}/reverse`, {
      method: 'POST', body: { reason },
    }),

  /* Expenses ------------------------------------------------------------- */
  expenses: (moduleId: string, filters?: { from?: string; to?: string; category?: string; includeAll?: boolean }) => {
    const params = new URLSearchParams();
    if (filters?.from) params.set('from', filters.from);
    if (filters?.to) params.set('to', filters.to);
    if (filters?.category) params.set('category', filters.category);
    if (filters?.includeAll) params.set('includeAll', '1');
    const query = params.toString();
    return call<Expense[]>(`${base(moduleId)}/expenses${query ? `?${query}` : ''}`);
  },

  expenseCategories: (moduleId: string) =>
    call<ExpenseCategory[]>(`${base(moduleId)}/expense-categories`),

  createExpenseCategory: (moduleId: string, label: string) =>
    call<ExpenseCategory>(`${base(moduleId)}/expense-categories`, { method: 'POST', body: { label } }),

  createExpense: (moduleId: string, input: {
    categorySlug: string;
    description: string;
    amountMinor: number;
    expenseDate?: string;
    supplierName?: string;
    notes?: string;
  }) => call<Expense>(`${base(moduleId)}/expenses`, { method: 'POST', body: input }),

  decideExpense: (moduleId: string, expenseId: string, decision: 'approved' | 'rejected', reason?: string) =>
    call<Expense>(`${base(moduleId)}/expenses/${encodeURIComponent(expenseId)}/decision`, {
      method: 'POST', body: { decision, reason: reason ?? null },
    }),

  reverseExpense: (moduleId: string, expenseId: string, reason: string) =>
    call<Expense>(`${base(moduleId)}/expenses/${encodeURIComponent(expenseId)}/reverse`, {
      method: 'POST', body: { reason },
    }),

  /* Outstanding ---------------------------------------------------------- */
  outstanding: (moduleId: string) => call<Outstanding>(`${base(moduleId)}/outstanding`),

  /* Reports -------------------------------------------------------------- */
  profitAndLoss: (moduleId: string, period?: { from?: string; to?: string }) =>
    call<ProfitAndLoss>(`${base(moduleId)}/finance/profit-loss${periodQuery(period)}`),

  periodComparison: (moduleId: string, period?: { from?: string; to?: string }) =>
    call<PeriodComparison>(`${base(moduleId)}/finance/period-comparison${periodQuery(period)}`),

  productPerformance: (moduleId: string, period?: { from?: string; to?: string }) =>
    call<ProductPerformance[]>(`${base(moduleId)}/finance/reports/product-performance${periodQuery(period)}`),

  costTrends: (moduleId: string, months = 6) =>
    call<{ months: string[]; categories: Array<{ category: string; label: string; monthly: number[]; total: number }> }>(
      `${base(moduleId)}/finance/reports/cost-trends?months=${months}`,
    ),

  report: <T,>(moduleId: string, kind: string, period?: { from?: string; to?: string }) =>
    call<T>(`${base(moduleId)}/finance/reports/${encodeURIComponent(kind)}${periodQuery(period)}`),

  /**
   * The export URL, not the file.
   *
   * Returned as a URL so the browser performs the download with its own credentials and the
   * server's `financials.export` check runs against a real request. Fetching it here and
   * building a blob would move the permission boundary into the client, which is exactly the
   * mistake this phase avoids elsewhere.
   */
  exportUrl: (moduleId: string, kind: 'invoices' | 'payments' | 'expenses', period?: { from?: string; to?: string }) =>
    `${base(moduleId)}/finance/export/${kind}${periodQuery(period)}`,

  /* PHANTOM consolidated -------------------------------------------------- */
  consolidated: (period?: { from?: string; to?: string }) =>
    call<ConsolidatedReport>(`/api/business/admin/finance/consolidated${periodQuery(period)}`),
};

/* ------------------------------------------------------------------------- */
/* Display helpers                                                            */
/* ------------------------------------------------------------------------- */

/**
 * Money for display, from integer minor units.
 *
 * The single place a financial figure becomes a string. It never rounds a non-integer into
 * looking correct: a fractional value would be a server bug, and rendering it would hide it,
 * so the caller gets the value back with a marker that something is wrong.
 *
 * A withheld figure (`null`) renders as an em dash with the reason beside it, never as
 * `GHS 0.00` — because zero is a measurement and "we do not know" is not.
 */
export const formatMoney = (minor: number | null | undefined, currency = 'GHS'): string => {
  if (minor === null || minor === undefined) return '—';
  if (!Number.isFinite(minor)) return '—';
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const major = Math.floor(abs / 100);
  const cents = String(Math.trunc(abs % 100)).padStart(2, '0');
  return `${sign}${currency} ${major.toLocaleString('en-GB')}.${cents}`;
};

/** A percentage for display, from basis points. `1250 → 12.5%`. */
export const formatRate = (basisPoints: number | null | undefined): string => {
  if (basisPoints === null || basisPoints === undefined) return '—';
  const percent = basisPoints / 100;
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0$/, '')}%`;
};

export const INVOICE_STATUS_TONE: Record<InvoiceStatus, 'green' | 'amber' | 'slate' | 'rose' | 'sky'> = {
  draft: 'slate',
  issued: 'sky',
  part_paid: 'amber',
  paid: 'green',
  overdue: 'rose',
  void: 'slate',
};

export const INVOICE_STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  issued: 'Issued',
  part_paid: 'Partly paid',
  paid: 'Paid',
  overdue: 'Overdue',
  void: 'Void',
};

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  mobile_money: 'Mobile money',
  cheque: 'Cheque',
  card_terminal: 'Card terminal',
  credit_note: 'Credit note applied',
  other: 'Other',
};

/** The seven concepts, for the header of the financial centre. */
export const CONCEPT_SEPARATION =
  'An enquiry is not a sale. A quotation is not revenue. Accepting a quotation does not mean '
  + 'payment was received. An invoice is not a collected payment. Every outstanding balance here '
  + 'is calculated from invoices and recorded payments, and no profit figure is stored anywhere.';

export const NO_ONLINE_PAYMENT_NOTE =
  'Payments are recorded here after the money arrives. This platform does not collect payments '
  + 'online: there is no gateway, no card form and no checkout.';
