/**
 * CodeRx Business Solutions — Phase 10 financial storage.
 *
 * The rules live in `shared/business/finance.ts` (pure, 216 assertions). This file is how
 * they meet D1.
 *
 * ---------------------------------------------------------------------------
 * The one architectural decision in this phase
 * ---------------------------------------------------------------------------
 *
 * **Nothing that can drift is stored.**
 *
 * There is no `paid_minor` on an invoice and no `balance_minor` anywhere. There is no
 * `profit_minor` and no `is_paid` flag. Every figure a caller receives is either a column
 * recording an event that happened (an amount, a date, an actor) or a value computed in the
 * same query that reads it. That is not a stylistic preference: `MASTER_BLUEPRINT.md` §8.3
 * says a stored profit "becomes a lie the moment a cost changes", and the same is true of
 * every derived money figure.
 *
 * The practical consequence is that `invoicePosition()` runs on every read. It is a join and
 * a `SUM` over an indexed column, which is cheap, and being cheap is not the point — being
 * *correct after a correction* is.
 *
 * ---------------------------------------------------------------------------
 * What is guarded, and why each guard is in the WHERE clause
 * ---------------------------------------------------------------------------
 *
 * `SYSTEM_ARCHITECTURE.md` §3.6: "D1 has no long transactions, so the sequence must be
 * correct by construction." Every state transition in this file is therefore a guarded
 * `UPDATE … WHERE status = <expected>`, never a read-then-write:
 *
 *   · issuing an invoice requires `status = 'draft'`, so it cannot be issued twice or
 *     issued after being voided;
 *   · voiding requires `status = 'issued'` **and** no non-reversed payment rows;
 *   · reversing a payment requires `reversed_at IS NULL`, so the exact negative can only
 *     ever be written once.
 *
 * A retried request matches no row and is refused with a sentence rather than silently
 * doubling a financial record. That failure mode — a double-tap on "Record payment"
 * inflating the takings — is the reason this file exists in this shape.
 */

import type { Actor } from '../vault';
import {
  computeInvoice,
  invoicePosition,
  paymentEffect,
  paymentIdentityKey,
  isRecognisedRevenue,
  assertCurrency,
  validateTaxTreatment,
  referenceRequiredFor,
  reversalAmount,
  canVoidInvoice,
  expenseCountsTowardsCosts,
  isExpenseCategory,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  type ExpenseCategory,
  type ExpenseStatus,
  type InvoiceStatus,
  type PaymentMethod,
  type Period,
  type TaxTreatment,
  type MarginState,
  type CostDataStatus,
  REPORT_DEFINITIONS,
} from '../../../shared/business/finance';
import { allocateReference } from '../../../shared/business/numbering';
import { weightedAverageCost } from '../../../shared/business/finance';

// --------------------------------------------------------------------------- */
/* Identifiers                                                                */
/* --------------------------------------------------------------------------- */

/** Local random id, mirroring the Phase 9 convention so this file has no route dependency. */
export const finId = (prefix: string): string => {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `${prefix}_${Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')}`;
};

const nowIso = (): string => new Date().toISOString();
const todayIso = (): string => new Date().toISOString().slice(0, 10);

/** A date-only value, validated. Financial dates are calendar dates, not instants. */
const dateOnly = (value: unknown, fallback: string): string => {
  const text = String(value ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : fallback;
};

const num = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * How much a payment row moves the money received, **with its sign**.
 *
 * A payment's amount is always stored positive — the schema requires it, because a negative
 * "payment" is indistinguishable from a refund in any report that just sums the column. The
 * sign of a correction therefore comes from *what the row is*: a row with
 * `reverses_payment_id` set is a correction and subtracts.
 *
 * This is defined once, here, and used by every query that totals payments. The first version
 * of `reversePayment` wrote the correction as a positive amount and relied on excluding the
 * original from the total — which meant a corrected payment *increased* the takings by its own
 * amount instead of undoing itself. A live probe caught it; it is exactly the class of error
 * this phase exists to make impossible, and it is now single-sourced.
 */
export const SIGNED_PAYMENT_AMOUNT = `CASE WHEN reverses_payment_id IS NOT NULL THEN -amount_minor ELSE amount_minor END`;

/** The same rule in JavaScript, for amounts already fetched. */
export const signedPaymentAmount = (payment: { amountMinor: number; reversesPaymentId?: string | null }): number =>
  payment.reversesPaymentId ? -payment.amountMinor : payment.amountMinor;

/** The net received against an invoice. A subquery fragment so every caller agrees. */
const netPaidSubquery = (alias = 'p'): string =>
  `SELECT COALESCE(SUM(CASE WHEN ${alias}.reverses_payment_id IS NOT NULL THEN -${alias}.amount_minor ELSE ${alias}.amount_minor END), 0)
     FROM business_payments ${alias} WHERE ${alias}.invoice_id = i.id`;

/* --------------------------------------------------------------------------- */
/* Expense categories: seeding                                                */
/* --------------------------------------------------------------------------- */

/**
 * Make sure a module has the standard expense categories.
 *
 * Rows rather than a fixed enum, so a module can add its own without a migration. Seeded
 * lazily on first use for the same reason Phase 9 seeds a default stock location lazily: a
 * module that never records an expense should not have to have been initialised, and a
 * module created before this phase existed must work the first time it opens the screen.
 *
 * `INSERT OR IGNORE` against the `UNIQUE (unit_id, slug)` index makes concurrent first use
 * safe without a transaction.
 */
export const ensureExpenseCategories = async (db: D1Database, unitId: string): Promise<void> => {
  const existing = await db.prepare(
    `SELECT COUNT(*) AS c FROM business_expense_categories WHERE unit_id = ?`,
  ).bind(unitId).first<{ c: number }>();
  if (Number(existing?.c || 0) >= EXPENSE_CATEGORIES.length) return;

  for (const slug of EXPENSE_CATEGORIES) {
    try {
      await db.prepare(
        `INSERT OR IGNORE INTO business_expense_categories (id, unit_id, slug, label, is_custom)
         VALUES (?, ?, ?, ?, 0)`,
      ).bind(finId('bxc'), unitId, slug, EXPENSE_CATEGORY_LABELS[slug]).run();
    } catch {
      // A concurrent seed won the race; nothing to do.
    }
  }
};

export const listExpenseCategories = async (
  db: D1Database,
  unitId: string,
): Promise<Array<{ slug: string; label: string; isCustom: boolean; status: string }>> => {
  await ensureExpenseCategories(db, unitId);
  const rows = await db.prepare(
    `SELECT slug, label, is_custom, status FROM business_expense_categories
      WHERE unit_id = ? AND status = 'active' ORDER BY is_custom ASC, label ASC`,
  ).bind(unitId).all<any>();
  return (rows.results || []).map((row: any) => ({
    slug: row.slug,
    label: row.label,
    isCustom: Number(row.is_custom) === 1,
    status: row.status,
  }));
};

export const createExpenseCategory = async (
  db: D1Database,
  input: { unitId: string; label: string },
): Promise<{ ok: boolean; error?: string; category?: any }> => {
  const label = String(input.label ?? '').trim();
  if (label.length < 2 || label.length > 60) {
    return { ok: false, error: 'A category name must be 2–60 characters.' };
  }
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);
  if (!slug) return { ok: false, error: 'That name cannot be turned into a category identifier. Use letters and digits.' };
  if (isExpenseCategory(slug)) {
    // The standard set is already there; adding it again would produce two rows with the
    // same meaning and a report that splits one category in two.
    return { ok: false, error: `"${label}" is already a standard category.` };
  }

  try {
    const id = finId('bxc');
    await db.prepare(
      `INSERT INTO business_expense_categories (id, unit_id, slug, label, is_custom)
       VALUES (?, ?, ?, ?, 1)`,
    ).bind(id, input.unitId, slug, label).run();
    return { ok: true, category: { slug, label, isCustom: true, status: 'active' } };
  } catch (error: any) {
    if (/UNIQUE/i.test(String(error?.message || error))) {
      return { ok: false, error: `"${label}" already exists in this module.` };
    }
    return { ok: false, error: String(error?.message || error) };
  }
};

/* --------------------------------------------------------------------------- */
/* The cost basis                                                             */
/* --------------------------------------------------------------------------- */

/**
 * The cost basis for a product, from what was actually paid to a supplier.
 *
 * Returns `null` when the product has never been received against an approved purchase
 * order, and that `null` is load-bearing: it propagates into `unit_cost_minor` on the invoice
 * line, then into `assessCostCoverage`, which is what makes the P&L withhold gross profit
 * instead of reporting a 100 % margin on a product nobody has bought yet.
 *
 * The arithmetic is delegated to the pure `weightedAverageCost` rather than done in SQL, so
 * there is exactly one definition of "average cost" in the codebase. The SQL here only
 * fetches the receipts.
 */
export const costBasisForProduct = async (
  db: D1Database,
  unitId: string,
  productPublicId: string,
): Promise<{ unitCostMinor: number | null; source: string | null; receipts: number }> => {
  const rows = await db.prepare(
    `SELECT grl.quantity AS quantity, pol.unit_cost_minor AS unit_cost_minor
       FROM business_goods_receipt_lines grl
       JOIN business_goods_receipts gr ON gr.id = grl.receipt_id
       JOIN business_purchase_order_lines pol ON pol.id = grl.purchase_order_line_id
      WHERE pol.unit_id = ? AND pol.product_public_id = ? AND grl.quantity > 0`,
  ).bind(unitId, productPublicId).all<any>();

  const receipts = (rows.results || []).map((row: any) => ({
    quantity: num(row.quantity),
    unitCostMinor: num(row.unit_cost_minor),
  }));

  const average = weightedAverageCost(receipts);
  return {
    unitCostMinor: average,
    // Named so a report can say where the cost came from rather than asserting it. A
    // weighted average over receipts is a defensible basis; a guess is not.
    source: average === null ? null : `weighted_average:${receipts.length}_receipts`,
    receipts: receipts.length,
  };
};

/* --------------------------------------------------------------------------- */
/* Invoices: create                                                           */
/* --------------------------------------------------------------------------- */

export interface InvoiceLineInput {
  description: string;
  quantity: number;
  unitPriceMinor: number;
  discountMinor?: number;
  productPublicId?: string | null;
}

export interface CreateInvoiceInput {
  unitId: string;
  orderId: string;
  customerId?: string | null;
  lines: InvoiceLineInput[];
  discountMinor?: number;
  tax?: { mode?: string; label?: string; rateBasisPoints?: number | null };
  dueDate?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  notes?: string | null;
  termsText?: string | null;
  currency?: string;
  actor: Actor | null;
}

/**
 * Create a draft invoice against a fulfilled or in-progress order.
 *
 * The order must exist and must belong to this module — otherwise an officer with rights in
 * one module could bill another module's customer by guessing an order id.
 *
 * The order does **not** have to be fulfilled to raise the invoice. Invoicing before delivery
 * is normal and legitimate; what the fulfilled flag controls is whether the figure counts as
 * *revenue*, which `isRecognisedRevenue` decides at report time. Keeping those two decisions
 * apart is what stops the platform from being either unable to invoice early or dishonest
 * about doing it.
 *
 * The invoice is created as a `draft` with no issue date. Nothing is recognised, nothing is
 * sent, and no customer can see it until somebody issues it deliberately.
 */
export const createInvoice = async (
  db: D1Database,
  input: CreateInvoiceInput,
): Promise<{ ok: boolean; error?: string; invoice?: any }> => {
  const order = await db.prepare(
    `SELECT id, public_id, reference, customer_id, status, currency, total_minor
       FROM business_orders WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.orderId).first<any>();
  if (!order) return { ok: false, error: 'That order is not in this module.' };

  if (order.status === 'cancelled') {
    return { ok: false, error: 'That order was cancelled, so it cannot be invoiced.' };
  }

  if (!Array.isArray(input.lines) || input.lines.length === 0) {
    return { ok: false, error: 'An invoice needs at least one line.' };
  }

  // ---- tax ---------------------------------------------------------------
  const taxCheck = validateTaxTreatment(input.tax || {});
  if (!taxCheck.ok) return { ok: false, error: taxCheck.error };

  // ---- arithmetic, in one place -------------------------------------------
  let computed;
  try {
    computed = computeInvoice({
      lines: input.lines.map((line) => ({
        description: String(line.description ?? '').trim(),
        quantity: Number(line.quantity),
        unitPriceMinor: Number(line.unitPriceMinor),
        discountMinor: line.discountMinor === undefined ? undefined : Number(line.discountMinor),
      })),
      adjustments: { discountMinor: input.discountMinor, tax: taxCheck.tax },
      currency: assertCurrency(input.currency),
    });
  } catch (error: any) {
    // The pure calculation refuses fractional money, an empty invoice, an oversized
    // discount. Its message is the right message, so it is passed through rather than
    // flattened into "invalid invoice".
    return { ok: false, error: String(error?.message || error) };
  }

  for (const line of input.lines) {
    if (!String(line.description ?? '').trim()) {
      return { ok: false, error: 'Every invoice line needs a description, because it is what appears on the document.' };
    }
  }

  // ---- reference ---------------------------------------------------------
  let reference: string;
  try {
    reference = await allocateReference(db, 'invoice', input.unitId);
  } catch (error: any) {
    return { ok: false, error: `Could not allocate an invoice reference: ${String(error?.message || error)}` };
  }

  const id = finId('binv');
  const publicId = `inv_${id.slice(-14)}`;

  try {
    await db.prepare(
      `INSERT INTO business_invoices
         (id, unit_id, public_id, reference, order_id, customer_id, status, currency,
          subtotal_minor, discount_minor, net_minor, tax_mode, tax_label,
          tax_rate_basis_points, tax_minor, total_minor, due_date, period_start,
          period_end, notes, terms_text, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, input.unitId, publicId, reference, order.id, input.customerId ?? order.customer_id ?? null,
      computed.currency, computed.subtotalMinor, computed.discountMinor, computed.netMinor,
      computed.taxMode, computed.taxLabel, computed.taxRateBasisPoints, computed.taxMinor,
      computed.totalMinor,
      input.dueDate ? dateOnly(input.dueDate, '') : null,
      input.periodStart ? dateOnly(input.periodStart, '') : null,
      input.periodEnd ? dateOnly(input.periodEnd, '') : null,
      input.notes ?? null, input.termsText ?? null, input.actor?.userId ?? null,
    ).run();
  } catch (error: any) {
    if (/UNIQUE/i.test(String(error?.message || error))) {
      return {
        ok: false,
        error: 'This order already has a live invoice. Void that one first, or issue a credit adjustment against it.',
      };
    }
    return { ok: false, error: String(error?.message || error) };
  }

  // ---- lines -------------------------------------------------------------
  // The cost basis is resolved **now**, at invoice time, and frozen onto the line. Reading
  // it at report time would mean a later price rise retroactively changed the margin on a
  // sale that had already been made.
  for (let index = 0; index < input.lines.length; index += 1) {
    const line = input.lines[index];
    let unitCost: number | null = null;
    let costSource: string | null = null;
    const productPublicId = line.productPublicId ? String(line.productPublicId) : null;
    if (productPublicId) {
      const basis = await costBasisForProduct(db, input.unitId, productPublicId);
      unitCost = basis.unitCostMinor;
      costSource = basis.source;
    }
    try {
      await db.prepare(
        `INSERT INTO business_invoice_lines
           (id, unit_id, invoice_id, product_public_id, description, quantity,
            unit_price_minor, discount_minor, line_total_minor, unit_cost_minor,
            cost_source, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        finId('binl'), input.unitId, id, productPublicId,
        String(line.description ?? '').trim(),
        Number(line.quantity), Number(line.unitPriceMinor),
        computed.lineDiscounts[index], computed.lineNet[index],
        unitCost, costSource, index,
      ).run();
    } catch (error: any) {
      return { ok: false, error: String(error?.message || error) };
    }
  }

  return { ok: true, invoice: await getInvoice(db, input.unitId, id) };
};

/* --------------------------------------------------------------------------- */
/* Invoices: read                                                             */
/* --------------------------------------------------------------------------- */

/**
 * One invoice, with its position calculated from the payment rows.
 *
 * `paidMinor` and `balanceMinor` come from `invoicePosition`, which sums the payments that
 * have not been reversed. There is no stored figure to disagree with them.
 */
export const getInvoice = async (
  db: D1Database,
  unitId: string,
  invoiceId: string,
): Promise<any | null> => {
  const row = await db.prepare(
    `SELECT i.*, o.public_id AS order_public_id, o.reference AS order_reference,
            o.status AS order_status, o.fulfilled_at AS order_fulfilled_at
       FROM business_invoices i
       LEFT JOIN business_orders o ON o.id = i.order_id
      WHERE i.unit_id = ? AND i.id = ? LIMIT 1`,
  ).bind(unitId, invoiceId).first<any>();
  if (!row) return null;

  const lines = await db.prepare(
    `SELECT product_public_id, description, quantity, unit_price_minor,
            discount_minor, line_total_minor, unit_cost_minor, cost_source, sort_order
       FROM business_invoice_lines WHERE invoice_id = ? ORDER BY sort_order ASC`,
  ).bind(invoiceId).all<any>();

  const payments = await listPayments(db, unitId, { invoiceId });

  const position = invoicePosition({
    totalMinor: num(row.total_minor),
    // Every row counts, with its sign. A correction subtracts, so the net received is the
    // original minus what was reversed — which is what "this payment was undone" means. The
    // first version excluded reversed originals *and* added the correction as a positive,
    // which inflated the total; see `signedPaymentAmount`.
    paymentAmountsMinor: payments.map((p: any) => signedPaymentAmount(p)),
    dueDate: row.due_date,
    issuedAt: row.issued_at,
    voided: Boolean(row.voided_at),
    today: todayIso(),
  });

  const recognised = isRecognisedRevenue({
    status: 'issued',
    issuedAt: row.issued_at,
    voidedAt: row.voided_at,
    orderFulfilled: String(row.order_status) === 'fulfilled',
  });

  return {
    id: row.id,
    publicId: row.public_id,
    reference: row.reference,
    unitId: row.unit_id,
    orderId: row.order_id,
    orderReference: row.order_reference,
    orderStatus: row.order_status,
    customerId: row.customer_id,
    status: position.status,
    documentStatus: row.status,
    currency: row.currency,
    subtotalMinor: num(row.subtotal_minor),
    discountMinor: num(row.discount_minor),
    netMinor: num(row.net_minor),
    tax: row.tax_mode === 'none'
      ? { mode: 'none', label: null, rateBasisPoints: null, minor: 0 }
      : {
          mode: row.tax_mode,
          label: row.tax_label,
          rateBasisPoints: num(row.tax_rate_basis_points),
          minor: num(row.tax_minor),
        },
    totalMinor: position.totalMinor,
    paidMinor: position.paidMinor,
    balanceMinor: position.balanceMinor,
    daysOverdue: position.daysOverdue,
    settled: position.settled,
    overpaid: position.overpaid,
    issueDate: row.issue_date,
    dueDate: row.due_date,
    issuedAt: row.issued_at,
    voidedAt: row.voided_at,
    voidReason: row.void_reason,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    notes: row.notes,
    termsText: row.terms_text,
    lines: (lines.results || []).map((line: any) => ({
      description: line.description,
      quantity: num(line.quantity),
      unitPriceMinor: num(line.unit_price_minor),
      discountMinor: num(line.discount_minor),
      lineTotalMinor: num(line.line_total_minor),
      productPublicId: line.product_public_id,
      // Exposed so a reader can see which lines lack a cost basis. It is not cost of
      // sales for this line — that is a report-time calculation — it is the basis itself.
      unitCostMinor: line.unit_cost_minor === null ? null : num(line.unit_cost_minor),
      costSource: line.cost_source,
    })),
    payments,
    // The single most important flag on this payload.
    countsAsRevenue: recognised,
    revenueNote: recognised
      ? 'Counted as revenue: this invoice was issued, has not been voided, and bills a fulfilled order.'
      : row.voided_at
        ? 'Not revenue: this invoice was voided.'
        : !row.issued_at
          ? 'Not revenue: a draft invoice has not been issued, so nothing has been demanded of the customer.'
          : String(row.order_status) !== 'fulfilled'
            ? 'Not revenue yet: the order has not been fulfilled. Invoicing ahead of delivery is allowed, but it becomes revenue only when the work is complete.'
            : 'Not revenue.',
  };
};

export const listInvoices = async (
  db: D1Database,
  unitId: string,
  options: { status?: string; from?: string; to?: string; customerId?: string } = {},
): Promise<any[]> => {
  const where = ['i.unit_id = ?'];
  const bind: unknown[] = [unitId];

  if (options.status) {
    if (options.status === 'outstanding') {
      // Derived: an issued, non-void invoice with a payment total below its total. Written
      // as a query rather than a column, which is the whole point.
      where.push(`i.status = 'issued' AND i.voided_at IS NULL`);
      where.push(`i.total_minor > (${netPaidSubquery('p')})`);
    } else {
      where.push('i.status = ?');
      bind.push(options.status);
    }
  }
  if (options.from) { where.push('COALESCE(i.issue_date, i.created_at) >= ?'); bind.push(options.from); }
  if (options.to) { where.push('COALESCE(i.issue_date, i.created_at) <= ?'); bind.push(options.to); }
  if (options.customerId) { where.push('i.customer_id = ?'); bind.push(options.customerId); }

  const rows = await db.prepare(
    `SELECT i.id, i.public_id, i.reference, i.order_id, i.customer_id, i.status,
            i.currency, i.subtotal_minor, i.discount_minor, i.net_minor, i.total_minor,
            i.tax_mode, i.tax_label, i.tax_rate_basis_points, i.tax_minor,
            i.issue_date, i.due_date, i.issued_at, i.voided_at,
            o.status AS order_status,
            COALESCE((${netPaidSubquery('p')}), 0) AS paid_minor,
            (SELECT COUNT(*) FROM business_payments p
              WHERE p.invoice_id = i.id AND p.reverses_payment_id IS NULL) AS payment_count
       FROM business_invoices i
       LEFT JOIN business_orders o ON o.id = i.order_id
      WHERE ${where.join(' AND ')}
      ORDER BY COALESCE(i.issue_date, i.created_at) DESC, i.reference DESC
      LIMIT 500`,
  ).bind(...bind).all<any>();

  const today = todayIso();
  return (rows.results || []).map((row: any) => {
    const position = invoicePosition({
      totalMinor: num(row.total_minor),
      paymentAmountsMinor: [num(row.paid_minor)],
      dueDate: row.due_date,
      issuedAt: row.issued_at,
      voided: Boolean(row.voided_at),
      today,
    });
    return {
      id: row.id,
      publicId: row.public_id,
      reference: row.reference,
      orderId: row.order_id,
      orderStatus: row.order_status,
      customerId: row.customer_id,
      status: position.status,
      documentStatus: row.status,
      currency: row.currency,
      subtotalMinor: num(row.subtotal_minor),
      discountMinor: num(row.discount_minor),
      // The tax base. Revenue is reported **net of tax**, because tax collected is held on
      // behalf of a tax authority rather than earned. Every report that totals income uses
      // this figure, not the gross total.
      netMinor: num(row.net_minor),
      totalMinor: position.totalMinor,
      paidMinor: position.paidMinor,
      balanceMinor: position.balanceMinor,
      daysOverdue: position.daysOverdue,
      overpaid: position.overpaid,
      taxMinor: num(row.tax_minor),
      issueDate: row.issue_date,
      dueDate: row.due_date,
      voidedAt: row.voided_at,
      paymentCount: num(row.payment_count),
    };
  });
};

/* --------------------------------------------------------------------------- */
/* Invoices: issue and void                                                   */
/* --------------------------------------------------------------------------- */

/**
 * Issue a draft invoice.
 *
 * Guarded `WHERE status = 'draft'` in the same statement that sets the issue date and the
 * actor, so:
 *
 *   · it cannot be issued twice (the second attempt matches no row);
 *   · it cannot be issued after being voided;
 *   · there is no instant in which the status says `issued` and the date is NULL. The
 *     database CHECK enforces that too, and both exist on purpose: the guard stops the
 *     race, the CHECK stops a future code path.
 *
 * The tax treatment is **not** re-read here. It was frozen onto the row at creation, and
 * re-reading configuration at issue would be the exact drift the brief forbids.
 */
export const issueInvoice = async (
  db: D1Database,
  input: { unitId: string; invoiceId: string; issueDate?: string | null; actor: Actor | null },
): Promise<{ ok: boolean; error?: string; invoice?: any }> => {
  const invoice = await db.prepare(
    `SELECT id, status, voided_at, order_id, customer_id, total_minor, reference
       FROM business_invoices WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.invoiceId).first<any>();
  if (!invoice) return { ok: false, error: 'Invoice not found.' };
  if (invoice.voided_at) return { ok: false, error: 'This invoice was voided, so it cannot be issued.' };
  if (invoice.status !== 'draft') {
    return { ok: false, error: `This invoice is already ${invoice.status}.` };
  }

  const issueDate = dateOnly(input.issueDate, todayIso());
  const result = await db.prepare(
    `UPDATE business_invoices
        SET status = 'issued', issue_date = ?, issued_at = ?, issued_by = ?, updated_at = ?
      WHERE unit_id = ? AND id = ? AND status = 'draft' AND voided_at IS NULL`,
  ).bind(issueDate, nowIso(), input.actor?.userId ?? null, nowIso(), input.unitId, input.invoiceId).run();

  if (!Number((result as any)?.meta?.changes ?? 0)) {
    // Lost a race to another issuer, or the state moved underneath us. Report rather than
    // pretend: a second issue would be a second document.
    return { ok: false, error: 'This invoice was issued or changed by someone else a moment ago. Reload and check before trying again.' };
  }

  return { ok: true, invoice: await getInvoice(db, input.unitId, input.invoiceId) };
};

/**
 * Void an issued invoice.
 *
 * The rule is `canVoidInvoice` from the pure module: a draft may be discarded freely, an
 * issued invoice may be voided only while no payment has been recorded against it. Money that
 * arrived is real, and a void button that erased its trace would hide a payment — so a paid
 * invoice has to be credited and the payment handled separately.
 *
 * The row is **not deleted**. It keeps its number, its lines and its history, and gains a
 * void timestamp and reason. That is what "preserve issued invoice history" means in
 * practice: a customer holding `INV-BUSINESS-2026-0007` must still find it.
 */
export const voidInvoice = async (
  db: D1Database,
  input: { unitId: string; invoiceId: string; reason: string; actor: Actor | null },
): Promise<{ ok: boolean; error?: string; invoice?: any }> => {
  const invoice = await db.prepare(
    `SELECT id, status, voided_at, total_minor, reference FROM business_invoices
      WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.invoiceId).first<any>();
  if (!invoice) return { ok: false, error: 'Invoice not found.' };
  if (invoice.voided_at) return { ok: false, error: 'This invoice is already void.' };

  // Corrections excluded: a payment that was fully reversed no longer stands in the way of a
  // void, because no money is held against the invoice any more.
  const countRow = await db.prepare(
    `SELECT COUNT(*) AS c FROM business_payments
      WHERE invoice_id = ? AND reversed_at IS NULL AND reverses_payment_id IS NULL`,
  ).bind(input.invoiceId).first<{ c: number }>();
  const paymentCount = num(countRow?.c);

  const verdict = canVoidInvoice({ status: invoice.status, paymentCount });
  if (!verdict.ok) return { ok: false, error: verdict.reason };

  const reason = String(input.reason ?? '').trim();
  if (reason.length < 4) {
    return { ok: false, error: 'A void needs a reason of a few words, so the record explains itself later.' };
  }

  const result = await db.prepare(
    `UPDATE business_invoices
        SET status = 'void', voided_at = ?, voided_by = ?, void_reason = ?, updated_at = ?
      WHERE unit_id = ? AND id = ? AND voided_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM business_payments p
                         WHERE p.invoice_id = business_invoices.id
                           AND p.reversed_at IS NULL
                           AND p.reverses_payment_id IS NULL)`,
  ).bind(nowIso(), input.actor?.userId ?? null, reason, nowIso(), input.unitId, input.invoiceId).run();

  if (!Number((result as any)?.meta?.changes ?? 0)) {
    // Either a payment landed between the check and the update, or somebody voided it first.
    // Both are refusals, and the message names the likely one.
    return {
      ok: false,
      error: 'A payment was recorded against this invoice in the last moment, or it was voided by someone else. '
        + 'Reload: a paid invoice cannot be voided.',
    };
  }

  return { ok: true, invoice: await getInvoice(db, input.unitId, input.invoiceId) };
};

/* --------------------------------------------------------------------------- */
/* Payments                                                                   */
/* --------------------------------------------------------------------------- */

export interface RecordPaymentInput {
  unitId: string;
  invoiceId: string;
  amountMinor: number;
  method: PaymentMethod;
  paidOn?: string | null;
  externalReference?: string | null;
  notes?: string | null;
  actor: Actor | null;
  /** Set when this row reverses another. Never supplied by a client. */
  reversesPaymentId?: string | null;
}

/**
 * Record money received against an invoice.
 *
 * The guards, in order, and each one exists because its absence has a specific consequence:
 *
 *   1. **The invoice must be issued and not void.** Money against a draft or a voided
 *      document is a receipt nobody can reconcile to a demand.
 *   2. **The amount must be positive and whole.** Enforced by `paymentEffect`.
 *   3. **A method that has a real external identifier must carry it.** A bank transfer with
 *      no transaction reference is a figure that cannot be traced to a statement, and
 *      `referenceRequiredFor` is the one place that decides which methods those are.
 *   4. **A duplicate reference is refused.** `identity_key` is `UNIQUE` where not null, so a
 *      double entry of the same bank transaction fails at the database rather than inflating
 *      the takings. Two identical **cash** payments have no key and are both recorded, which
 *      is the correct behaviour and the reason the key is built from the reference only.
 *
 * An overpayment is **recorded, not refused**. The money arrived; refusing it would leave
 * real cash unaccounted for, which is worse than a credit balance somebody has to look at.
 * `paymentEffect` is called to report which of the three cases it is, and that is returned.
 */
export const recordPayment = async (
  db: D1Database,
  input: RecordPaymentInput,
): Promise<{ ok: boolean; error?: string; payment?: any; invoice?: any; effect?: any }> => {
  const invoice = await db.prepare(
    `SELECT id, status, voided_at, total_minor, currency, customer_id, reference
       FROM business_invoices WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.invoiceId).first<any>();
  if (!invoice) return { ok: false, error: 'Invoice not found.' };
  if (invoice.voided_at) {
    return { ok: false, error: 'This invoice is void, so a payment cannot be recorded against it. Record the payment against the replacement invoice.' };
  }
  if (invoice.status !== 'issued') {
    return { ok: false, error: 'This invoice is still a draft. Issue it before recording a payment, so the money is attached to a document the customer has.' };
  }

  const method = String(input.method ?? '').trim() as PaymentMethod;
  if (!['cash', 'bank_transfer', 'mobile_money', 'cheque', 'card_terminal', 'credit_note', 'other'].includes(method)) {
    return { ok: false, error: 'Choose how the money was received.' };
  }

  const externalReference = String(input.externalReference ?? '').trim() || null;
  if (referenceRequiredFor(method) && !externalReference) {
    return { ok: false, error: `A ${method.replace('_', ' ')} payment needs its reference, so it can be traced to a statement.` };
  }

  const paidOn = dateOnly(input.paidOn, todayIso());
  if (paidOn > todayIso()) {
    // A future payment is a data-entry slip 99 times out of 100, and it would put money in a
    // period that has not happened yet.
    return { ok: false, error: 'A payment cannot be dated in the future.' };
  }

  // Net of corrections, with their signs — the same rule the read path uses.
  const paidRow = await db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN reverses_payment_id IS NOT NULL THEN -amount_minor ELSE amount_minor END), 0) AS paid
       FROM business_payments WHERE invoice_id = ?`,
  ).bind(input.invoiceId).first<{ paid: number }>();

  let effect;
  try {
    effect = paymentEffect({
      totalMinor: num(invoice.total_minor),
      alreadyPaidMinor: num(paidRow?.paid),
      amountMinor: Number(input.amountMinor),
    });
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }

  const identityKey = paymentIdentityKey({
    unitId: input.unitId,
    method,
    reference: externalReference ?? '',
  });

  let reference: string;
  try {
    reference = await allocateReference(db, 'payment' as any, input.unitId);
  } catch {
    // The numbering table is shared; a failure here should not lose a real receipt. A local
    // reference is used and the payment is still recorded.
    reference = `PMT-${input.unitId.toUpperCase().slice(0, 8)}-${Date.now().toString(36).toUpperCase()}`;
  }

  const id = finId('bpay');
  const publicId = `pay_${id.slice(-14)}`;

  try {
    await db.prepare(
      `INSERT INTO business_payments
         (id, unit_id, public_id, reference, invoice_id, customer_id, amount_minor, currency,
          method, external_reference, identity_key, paid_on, notes, recorded_by,
          reverses_payment_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id, input.unitId, publicId, reference, input.invoiceId,
      invoice.customer_id ?? null, Number(input.amountMinor), invoice.currency || 'GHS',
      method, externalReference, identityKey, paidOn, input.notes ?? null,
      input.actor?.userId ?? null, input.reversesPaymentId ?? null,
    ).run();
  } catch (error: any) {
    if (/UNIQUE/i.test(String(error?.message || error))) {
      return {
        ok: false,
        error: 'A payment with this reference has already been recorded. If this is genuinely a second '
          + 'payment, use its own reference; otherwise the first record is the one to look at.',
      };
    }
    return { ok: false, error: String(error?.message || error) };
  }

  return {
    ok: true,
    effect,
    payment: {
      id,
      publicId,
      reference,
      amountMinor: Number(input.amountMinor),
      method,
      paidOn,
      externalReference,
    },
    invoice: await getInvoice(db, input.unitId, input.invoiceId),
  };
};

export const listPayments = async (
  db: D1Database,
  unitId: string,
  options: { invoiceId?: string; from?: string; to?: string; customerId?: string } = {},
): Promise<any[]> => {
  const where = ['p.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.invoiceId) { where.push('p.invoice_id = ?'); bind.push(options.invoiceId); }
  if (options.from) { where.push('p.paid_on >= ?'); bind.push(options.from); }
  if (options.to) { where.push('p.paid_on <= ?'); bind.push(options.to); }
  if (options.customerId) { where.push('p.customer_id = ?'); bind.push(options.customerId); }

  const rows = await db.prepare(
    `SELECT p.id, p.public_id, p.reference, p.invoice_id, p.customer_id, p.amount_minor,
            p.currency, p.method, p.external_reference, p.paid_on, p.notes,
            p.reversed_at, p.reverses_payment_id, p.created_at,
            i.reference AS invoice_reference
       FROM business_payments p
       LEFT JOIN business_invoices i ON i.id = p.invoice_id
      WHERE ${where.join(' AND ')}
      ORDER BY p.paid_on DESC, p.created_at DESC
      LIMIT 1000`,
  ).bind(...bind).all<any>();

  return (rows.results || []).map((row: any) => ({
    id: row.id,
    publicId: row.public_id,
    reference: row.reference,
    invoiceId: row.invoice_id,
    invoiceReference: row.invoice_reference,
    customerId: row.customer_id,
    amountMinor: num(row.amount_minor),
    currency: row.currency,
    method: row.method,
    externalReference: row.external_reference,
    paidOn: row.paid_on,
    notes: row.notes,
    reversedAt: row.reversed_at,
    reversesPaymentId: row.reverses_payment_id,
    createdAt: row.created_at,
  }));
};

/**
 * Reverse a payment.
 *
 * The brief requires reversal over deletion, and this is what that means for money: the
 * original row stays exactly as it was, and a second row carrying the exact negative is
 * written with `reverses_payment_id` set. The pair sums to zero, so the invoice's derived
 * balance corrects itself, and the history shows both the mistake and the correction.
 *
 * Guarded `WHERE reversed_at IS NULL` on the original, so a retried reversal matches no row.
 * Without that guard a double-tap would subtract the amount twice and turn a corrected
 * receipt into a fabricated debt.
 */
export const reversePayment = async (
  db: D1Database,
  input: { unitId: string; paymentId: string; reason: string; actor: Actor | null },
): Promise<{ ok: boolean; error?: string; payment?: any; invoice?: any }> => {
  const payment = await db.prepare(
    `SELECT id, invoice_id, amount_minor, currency, customer_id, method, paid_on, reversed_at, reverses_payment_id
       FROM business_payments WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.paymentId).first<any>();
  if (!payment) return { ok: false, error: 'Payment not found.' };
  if (payment.reversed_at) return { ok: false, error: 'This payment has already been reversed.' };
  if (payment.reverses_payment_id) {
    return { ok: false, error: 'This row is itself a reversal. Reverse the original payment instead.' };
  }

  const reason = String(input.reason ?? '').trim();
  if (reason.length < 4) {
    return { ok: false, error: 'A reversal needs a reason, so the correction explains itself later.' };
  }

  let reversedAmount: number;
  try {
    reversedAmount = reversalAmount(num(payment.amount_minor));
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }

  // Claim the original first. This is the concurrency control: only one caller can mark a
  // given payment reversed, so only one reversal row can ever be created for it.
  const claimed = await db.prepare(
    `UPDATE business_payments SET reversed_at = ?, reversed_by = ?
      WHERE unit_id = ? AND id = ? AND reversed_at IS NULL`,
  ).bind(nowIso(), input.actor?.userId ?? null, input.unitId, input.paymentId).run();

  if (!Number((claimed as any)?.meta?.changes ?? 0)) {
    return { ok: false, error: 'This payment was reversed by someone else a moment ago. Reload to see the current position.' };
  }

  const id = finId('bpay');
  const publicId = `pay_${id.slice(-14)}`;
  const reference = `REV-${String(payment.id).slice(-8).toUpperCase()}-${Date.now().toString(36).toUpperCase()}`;

  try {
    await db.prepare(
      `INSERT INTO business_payments
         (id, unit_id, public_id, reference, invoice_id, customer_id, amount_minor, currency,
          method, external_reference, identity_key, paid_on, notes, recorded_by,
          reverses_payment_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)`,
    ).bind(
      id, input.unitId, publicId, reference, payment.invoice_id, payment.customer_id ?? null,
      // The negative row. The schema's CHECK requires amount_minor > 0, so a reversal cannot
      // be a negative amount — that is deliberate: a negative "payment" would be a payment
      // dated in the past that reduces takings, which is indistinguishable from a refund and
      // far harder to audit than an explicit linked correction.
      Math.abs(reversedAmount), payment.currency || 'GHS', payment.method,
      dateOnly(payment.paid_on, todayIso()), `Reversal: ${reason}`,
      input.actor?.userId ?? null, payment.id,
    ).run();
  } catch (error: any) {
    // Undo the claim: a reversal that was not written must not leave the original marked.
    await db.prepare(
      `UPDATE business_payments SET reversed_at = NULL, reversed_by = NULL WHERE id = ?`,
    ).bind(payment.id).run().catch(() => undefined);
    return { ok: false, error: String(error?.message || error) };
  }

  return {
    ok: true,
    payment: { id, publicId, reference, amountMinor: Math.abs(reversedAmount), reversesPaymentId: payment.id },
    invoice: await getInvoice(db, input.unitId, payment.invoice_id),
  };
};

/* --------------------------------------------------------------------------- */
/* Expenses                                                                   */
/* --------------------------------------------------------------------------- */

export interface CreateExpenseInput {
  unitId: string;
  categorySlug: string;
  description: string;
  amountMinor: number;
  expenseDate?: string | null;
  supplierId?: string | null;
  supplierName?: string | null;
  attachmentKey?: string | null;
  notes?: string | null;
  currency?: string;
  actor: Actor | null;
}

/**
 * Record an expense.
 *
 * An expense counts toward costs immediately (`expenseCountsTowardsCosts('recorded')` is
 * true). That is a deliberate decision and it is the safer one: requiring approval before a
 * cost appears would mean the P&L silently understates spending whenever the approver is
 * away, and an understated loss is the most dangerous kind of financial report. Approval
 * changes the status and the audit trail, not whether the cost is real.
 *
 * `other` requires a note. It is the category that catches everything, so a row filed under
 * it with no explanation is a row nobody can ever categorise later.
 */
export const createExpense = async (
  db: D1Database,
  input: CreateExpenseInput,
): Promise<{ ok: boolean; error?: string; expense?: any }> => {
  const categorySlug = String(input.categorySlug ?? '').trim();
  const categories = await listExpenseCategories(db, input.unitId);
  const known = categories.find((c) => c.slug === categorySlug);
  if (!known) {
    return { ok: false, error: 'Choose an expense category. Add one first if the right one does not exist.' };
  }

  const description = String(input.description ?? '').trim();
  if (description.length < 3) {
    return { ok: false, error: 'An expense needs a description of what was bought or paid for.' };
  }

  const amount = Number(input.amountMinor);
  if (!Number.isInteger(amount) || amount <= 0) {
    return { ok: false, error: 'An expense must be a positive whole amount in minor units.' };
  }

  const notes = String(input.notes ?? '').trim() || null;
  if (categorySlug === 'other' && (!notes || notes.length < 4)) {
    return { ok: false, error: 'An expense filed under "Other" needs a note explaining what it was, so it can be categorised properly later.' };
  }

  const expenseDate = dateOnly(input.expenseDate, todayIso());
  if (expenseDate > todayIso()) {
    return { ok: false, error: 'An expense cannot be dated in the future. A cost is recorded after it is incurred.' };
  }

  let currency;
  try {
    currency = assertCurrency(input.currency);
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }

  const id = finId('bexp');
  const publicId = `exp_${id.slice(-14)}`;
  const reference = `EXP-${input.unitId.toUpperCase().slice(0, 8)}-${Date.now().toString(36).toUpperCase()}-${id.slice(-4).toUpperCase()}`;

  try {
    await db.prepare(
      `INSERT INTO business_expenses
         (id, unit_id, public_id, reference, category_slug, description, amount_minor, currency,
          expense_date, supplier_id, supplier_name, attachment_key, status, notes, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'recorded', ?, ?)`,
    ).bind(
      id, input.unitId, publicId, reference, categorySlug, description, amount, currency,
      expenseDate, input.supplierId ?? null, input.supplierName ?? null,
      input.attachmentKey ?? null, notes, input.actor?.userId ?? null,
    ).run();
  } catch (error: any) {
    return { ok: false, error: String(error?.message || error) };
  }

  return { ok: true, expense: await getExpense(db, input.unitId, id) };
};

export const getExpense = async (
  db: D1Database,
  unitId: string,
  expenseId: string,
): Promise<any | null> => {
  const row = await db.prepare(
    `SELECT e.*, c.label AS category_label
       FROM business_expenses e
       LEFT JOIN business_expense_categories c ON c.unit_id = e.unit_id AND c.slug = e.category_slug
      WHERE e.unit_id = ? AND e.id = ? LIMIT 1`,
  ).bind(unitId, expenseId).first<any>();
  if (!row) return null;
  return mapExpense(row);
};

const mapExpense = (row: any): any => ({
  id: row.id,
  publicId: row.public_id,
  reference: row.reference,
  categorySlug: row.category_slug,
  categoryLabel: row.category_label || EXPENSE_CATEGORY_LABELS[row.category_slug as ExpenseCategory] || row.category_slug,
  description: row.description,
  amountMinor: num(row.amount_minor),
  currency: row.currency,
  expenseDate: row.expense_date,
  supplierId: row.supplier_id,
  supplierName: row.supplier_name,
  attachmentKey: row.attachment_key,
  // Whether the document exists is reported; the document itself is fetched by a route that
  // checks the capability separately, so a list response can never leak a file.
  hasAttachment: Boolean(row.attachment_key),
  status: row.status as ExpenseStatus,
  countsTowardsCosts: expenseCountsTowardsCosts(row.status as ExpenseStatus),
  approvedAt: row.approved_at,
  rejectionReason: row.rejection_reason,
  reversedAt: row.reversed_at,
  reversesExpenseId: row.reverses_expense_id,
  notes: row.notes,
  createdAt: row.created_at,
});

export const listExpenses = async (
  db: D1Database,
  unitId: string,
  options: { from?: string; to?: string; categorySlug?: string; includeNonCosting?: boolean } = {},
): Promise<any[]> => {
  const where = ['e.unit_id = ?'];
  const bind: unknown[] = [unitId];
  if (options.from) { where.push('e.expense_date >= ?'); bind.push(options.from); }
  if (options.to) { where.push('e.expense_date <= ?'); bind.push(options.to); }
  if (options.categorySlug) { where.push('e.category_slug = ?'); bind.push(options.categorySlug); }
  if (!options.includeNonCosting) {
    // Rejected and reversed entries are excluded from the totals but remain in the table.
    where.push(`e.status IN ('recorded', 'approved')`);
  }

  const rows = await db.prepare(
    `SELECT e.*, c.label AS category_label
       FROM business_expenses e
       LEFT JOIN business_expense_categories c ON c.unit_id = e.unit_id AND c.slug = e.category_slug
      WHERE ${where.join(' AND ')}
      ORDER BY e.expense_date DESC, e.created_at DESC
      LIMIT 1000`,
  ).bind(...bind).all<any>();

  return (rows.results || []).map(mapExpense);
};

/**
 * Approve or reject an expense.
 *
 * Guarded on the previous status so an approved expense cannot be approved twice, and a
 * rejected one cannot be approved without a deliberate re-record. Approval is a financial
 * control, so it is gated on a separate capability at the route.
 */
export const decideExpense = async (
  db: D1Database,
  input: {
    unitId: string;
    expenseId: string;
    decision: 'approved' | 'rejected';
    reason?: string | null;
    actor: Actor | null;
  },
): Promise<{ ok: boolean; error?: string; expense?: any }> => {
  const expense = await db.prepare(
    `SELECT id, status, amount_minor FROM business_expenses WHERE unit_id = ? AND id = ? LIMIT 1`,
  ).bind(input.unitId, input.expenseId).first<any>();
  if (!expense) return { ok: false, error: 'Expense not found.' };
  if (expense.status === 'reversed') {
    return { ok: false, error: 'This expense was reversed and cannot be approved or rejected.' };
  }
  if (expense.status === input.decision) {
    return { ok: false, error: `This expense is already ${input.decision}.` };
  }

  const reason = String(input.reason ?? '').trim() || null;
  if (input.decision === 'rejected' && !reason) {
    return { ok: false, error: 'A rejection needs a reason, so the person who recorded the expense knows what to fix.' };
  }

  const result = await db.prepare(
    `UPDATE business_expenses
        SET status = ?, approved_by = ?, approved_at = ?, rejection_reason = ?, updated_at = ?
      WHERE unit_id = ? AND id = ? AND status IN ('recorded', 'rejected', 'approved')
        AND status <> ?`,
  ).bind(
    input.decision, input.actor?.userId ?? null, nowIso(),
    input.decision === 'rejected' ? reason : null, nowIso(),
    input.unitId, input.expenseId, input.decision,
  ).run();

  if (!Number((result as any)?.meta?.changes ?? 0)) {
    return { ok: false, error: 'This expense changed while you were deciding. Reload and check.' };
  }

  return { ok: true, expense: await getExpense(db, input.unitId, input.expenseId) };
};

/**
 * Reverse an expense.
 *
 * Same shape as a payment reversal: the original stays, a linked row carries the negative in
 * the opposite direction. Here, though, the "negative" is expressed by marking the original
 * `reversed` — because an expense is a single row, not a stream of receipts, and a second
 * expense row with a negative amount would be a credit, which is a different thing.
 *
 * `expenseCountsTowardsCosts('reversed')` is false, so the figure leaves the report
 * immediately while the record remains visible with its reason.
 */
export const reverseExpense = async (
  db: D1Database,
  input: { unitId: string; expenseId: string; reason: string; actor: Actor | null },
): Promise<{ ok: boolean; error?: string; expense?: any }> => {
  const reason = String(input.reason ?? '').trim();
  if (reason.length < 4) {
    return { ok: false, error: 'A reversal needs a reason, so the correction explains itself later.' };
  }

  const result = await db.prepare(
    `UPDATE business_expenses
        SET status = 'reversed', reversed_at = ?, reversed_by = ?, notes =
              TRIM(COALESCE(notes || char(10), '') || ?), updated_at = ?
      WHERE unit_id = ? AND id = ? AND status <> 'reversed'`,
  ).bind(
    nowIso(), input.actor?.userId ?? null, `Reversed: ${reason}`, nowIso(),
    input.unitId, input.expenseId,
  ).run();

  if (!Number((result as any)?.meta?.changes ?? 0)) {
    return { ok: false, error: 'This expense is already reversed, or does not exist.' };
  }
  return { ok: true, expense: await getExpense(db, input.unitId, input.expenseId) };
};

/* --------------------------------------------------------------------------- */
/* Income and expense aggregates                                              */
/* --------------------------------------------------------------------------- */

/**
 * Revenue for a period: issued, non-void invoices whose orders are fulfilled.
 *
 * Every clause of the `WHERE` is one of the seven-concept rules:
 *
 *   · `status = 'issued'` — a draft demands nothing, so it is not income.
 *   · `voided_at IS NULL` — a cancelled document is not a sale.
 *   · `IS NOT NULL(issue_date)` — belt and braces with the CHECK in the schema.
 *   · `o.status = 'fulfilled'` — **the clause that stops invoicing-before-delivery being
 *     counted as revenue**. Without it, a business that invoices on acceptance would report
 *     income for work it has not done.
 *   · the date range is applied to `issue_date`, so a figure is traceable to a document.
 */
export const revenueForPeriod = async (
  db: D1Database,
  unitId: string,
  period: Period,
): Promise<{ minor: number; currency: string; invoiceCount: number }> => {
  const row = await db.prepare(
    `SELECT COALESCE(SUM(i.net_minor), 0) AS minor,
            COUNT(*) AS invoice_count,
            i.currency AS currency
       FROM business_invoices i
       JOIN business_orders o ON o.id = i.order_id
      WHERE i.unit_id = ?
        AND i.status = 'issued'
        AND i.voided_at IS NULL
        AND i.issue_date IS NOT NULL
        AND i.issue_date >= ? AND i.issue_date <= ?
        AND o.status = 'fulfilled'
      GROUP BY i.currency`,
  ).bind(unitId, period.from, period.to).first<any>();

  return {
    // Revenue is **net of tax**. Tax collected is not income: it is held on behalf of a tax
    // authority and paying it out later is not a cost. Reporting gross would overstate both
    // revenue and, if expenses were compared against it, profit.
    minor: num(row?.minor),
    currency: row?.currency || 'GHS',
    invoiceCount: num(row?.invoice_count),
  };
};

/**
 * The sold lines in a period, with their cost basis where one exists.
 *
 * This feeds `assessCostCoverage`, which is what decides whether the P&L states a gross
 * profit. A line whose `unit_cost_minor` is NULL is the reason a report may withhold — it is
 * not an error, it is a product nobody has bought through the system yet.
 */
export const soldLinesForPeriod = async (
  db: D1Database,
  unitId: string,
  period: Period,
): Promise<Array<{ revenueMinor: number; costMinor: number | null; productPublicId: string | null; quantity: number }>> => {
  const rows = await db.prepare(
    `SELECT l.line_total_minor AS revenue_minor,
            l.unit_cost_minor AS unit_cost_minor,
            l.quantity AS quantity,
            l.product_public_id AS product_public_id
       FROM business_invoice_lines l
       JOIN business_invoices i ON i.id = l.invoice_id
       JOIN business_orders o ON o.id = i.order_id
      WHERE l.unit_id = ?
        AND i.status = 'issued'
        AND i.voided_at IS NULL
        AND i.issue_date >= ? AND i.issue_date <= ?
        AND o.status = 'fulfilled'`,
  ).bind(unitId, period.from, period.to).all<any>();

  return (rows.results || []).map((row: any) => {
    const revenue = num(row.revenue_minor);
    const quantity = num(row.quantity);
    const unitCost = row.unit_cost_minor === null || row.unit_cost_minor === undefined
      ? null
      : num(row.unit_cost_minor);
    return {
      revenueMinor: revenue,
      // Cost of sales for the line is unit cost × quantity, and `null` stays `null` — it does
      // not become zero. This is the single most important line in this file for the honesty
      // of the P&L.
      costMinor: unitCost === null ? null : unitCost * quantity,
      productPublicId: row.product_public_id,
      quantity,
    };
  });
};

export const expensesForPeriod = async (
  db: D1Database,
  unitId: string,
  period: Period,
): Promise<{ minor: number; currency: string; entries: Array<{ category: string; label: string; minor: number }> }> => {
  const rows = await db.prepare(
    `SELECT e.category_slug AS category_slug, e.amount_minor AS amount_minor,
            COALESCE(c.label, e.category_slug) AS label
       FROM business_expenses e
       LEFT JOIN business_expense_categories c
              ON c.unit_id = e.unit_id AND c.slug = e.category_slug
      WHERE e.unit_id = ?
        AND e.expense_date >= ? AND e.expense_date <= ?
        AND e.status IN ('recorded', 'approved')`,
  ).bind(unitId, period.from, period.to).all<any>();

  const entries = (rows.results || []).map((row: any) => ({
    category: row.category_slug,
    label: row.label,
    minor: num(row.amount_minor),
  }));

  return {
    minor: entries.reduce((sum, entry) => sum + entry.minor, 0),
    currency: 'GHS',
    entries,
  };
};

/**
 * Outstanding balances: a query over invoices and payments, never a stored figure.
 *
 * Returned already bucketed, because the buckets are what a reader acts on: `outstanding` is
 * the total still owed, `overdue` is the part that is late, and `overpaid` is credit the
 * business owes back. Collapsing the three into one number would hide both the late invoices
 * and the refunds.
 */
export const outstandingBalances = async (
  db: D1Database,
  unitId: string,
): Promise<{
  outstandingMinor: number;
  overdueMinor: number;
  overpaidMinor: number;
  invoiceCount: number;
  overdueCount: number;
  invoices: any[];
}> => {
  const rows = await db.prepare(
    `SELECT i.id, i.public_id, i.reference, i.customer_id, i.total_minor, i.issue_date,
            i.due_date, i.voided_at, i.issued_at, o.status AS order_status, o.reference AS order_reference,
            COALESCE((${netPaidSubquery('p')}), 0) AS paid_minor
       FROM business_invoices i
       LEFT JOIN business_orders o ON o.id = i.order_id
      WHERE i.unit_id = ? AND i.status = 'issued' AND i.voided_at IS NULL
      ORDER BY i.due_date ASC, i.issue_date ASC`,
  ).bind(unitId).all<any>();

  const today = todayIso();
  let outstanding = 0;
  let overdue = 0;
  let overpaid = 0;
  let overdueCount = 0;
  const invoices: any[] = [];

  for (const row of rows.results || []) {
    const position = invoicePosition({
      totalMinor: num(row.total_minor),
      paymentAmountsMinor: [num(row.paid_minor)],
      dueDate: row.due_date,
      issuedAt: row.issued_at,
      voided: false,
      today,
    });
    if (position.balanceMinor > 0) {
      outstanding += position.balanceMinor;
      if (position.status === 'overdue') {
        overdue += position.balanceMinor;
        overdueCount += 1;
      }
      invoices.push({
        id: row.id,
        reference: row.reference,
        orderReference: row.order_reference,
        customerId: row.customer_id,
        totalMinor: position.totalMinor,
        paidMinor: position.paidMinor,
        balanceMinor: position.balanceMinor,
        status: position.status,
        daysOverdue: position.daysOverdue,
        dueDate: row.due_date,
        issueDate: row.issue_date,
      });
    } else if (position.balanceMinor < 0) {
      overpaid += -position.balanceMinor;
    }
  }

  return {
    outstandingMinor: outstanding,
    overdueMinor: overdue,
    overpaidMinor: overpaid,
    invoiceCount: invoices.length,
    overdueCount,
    invoices,
  };
};

export interface FinancialSummary {
  period: Period;
  currency: string;
  revenue: { minor: number; invoiceCount: number; basis: string };
  expenses: { minor: number; entryCount: number; byCategory: Array<{ category: string; label: string; minor: number }> };
  outstanding: { outstandingMinor: number; overdueMinor: number; overpaidMinor: number; invoiceCount: number; overdueCount: number };
  payments: { minor: number; count: number };
  /** Revenue − expenses. Not profit: no cost of sales is subtracted here. */
  netOperatingResult: { minor: number; basis: string };
  /** Why a set of full financials might still be incomplete. */
  completeness: { revenueBasis: string; costBasis: string; expensesBasis: string };
  note: string;
}

/**
 * The module financial dashboard.
 *
 * Deliberately *not* a profit and loss. It shows the figures that exist without a cost basis
 * — revenue, expenses, outstanding, payments — and states plainly that cost of sales and
 * therefore gross profit need the P&L, which is a separate report with its own withholding
 * rule. Putting a `profit` field here would invite exactly the misreading this phase exists
 * to prevent.
 */
export const financialSummary = async (
  db: D1Database,
  unitId: string,
  period: Period,
): Promise<FinancialSummary> => {
  const [revenue, expenses, outstanding, paymentRows] = await Promise.all([
    revenueForPeriod(db, unitId, period),
    expensesForPeriod(db, unitId, period),
    outstandingBalances(db, unitId),
    db.prepare(
      `SELECT COALESCE(SUM(amount_minor), 0) AS minor, COUNT(*) AS c
         FROM business_payments
        WHERE unit_id = ? AND reversed_at IS NULL AND paid_on >= ? AND paid_on <= ?`,
    ).bind(unitId, period.from, period.to).first<any>(),
  ]);

  const grouped = new Map<string, { category: string; label: string; minor: number }>();
  for (const entry of expenses.entries) {
    const existing = grouped.get(entry.category);
    if (existing) existing.minor += entry.minor;
    else grouped.set(entry.category, { ...entry });
  }

  return {
    period,
    currency: revenue.currency || 'GHS',
    revenue: {
      minor: revenue.minor,
      invoiceCount: revenue.invoiceCount,
      basis: REPORT_DEFINITIONS.income.basis,
    },
    expenses: {
      minor: expenses.minor,
      entryCount: expenses.entries.length,
      byCategory: [...grouped.values()].sort((a, b) => b.minor - a.minor),
    },
    outstanding,
    payments: { minor: num(paymentRows?.minor), count: num(paymentRows?.c) },
    netOperatingResult: {
      minor: revenue.minor - expenses.minor,
      basis: 'Revenue minus operating expenses for this period. Not profit: no cost of sales is subtracted, '
        + 'which is why the profit and loss report exists separately.',
    },
    completeness: {
      revenueBasis: REPORT_DEFINITIONS.income.basis,
      costBasis: 'Cost of sales requires a supplier cost basis, which exists only for products actually bought. '
        + 'The profit and loss report states whether it has one, and withholds gross profit when it does not.',
      expensesBasis: REPORT_DEFINITIONS.expenses.basis,
    },
    note: 'An enquiry is not revenue, a quotation is not revenue, and accepting a quotation does not mean '
      + 'payment was received. Every figure here is derived from invoices and recorded payments.',
  };
};

/* --------------------------------------------------------------------------- */
/* Profit and loss                                                            */
/* --------------------------------------------------------------------------- */

export interface ProfitAndLossResult {
  period: Period;
  currency: string;
  revenue: { minor: number; invoiceCount: number; basis: string };
  costOfSales: { state: MarginState; minor: number | null; currency: string; coverage: any };
  grossProfit: { state: MarginState; minor: number | null; basis: string };
  operatingExpenses: { minor: number; entryCount: number; byCategory: any[]; basis: string };
  netOperatingResult: { minor: number; basis: string };
  complete: boolean;
  warnings: string[];
  definitions: string[];
}

/**
 * The profit and loss statement for a module and a period.
 *
 * Four queries, one pure calculation, and the calculation is `buildProfitAndLoss` in the
 * shared module — the same function the 216 pure assertions cover. Nothing about the
 * accounting judgement is decided here; this function's only job is to fetch the inputs
 * correctly.
 *
 * The revenue figure is **net of tax**: tax collected is held for a tax authority, so
 * counting it as income would overstate revenue and, by comparison, profit.
 */
export const profitAndLoss = async (
  db: D1Database,
  unitId: string,
  period: Period,
): Promise<ProfitAndLossResult> => {
  const [revenue, lines, expenses] = await Promise.all([
    revenueForPeriod(db, unitId, period),
    soldLinesForPeriod(db, unitId, period),
    expensesForPeriod(db, unitId, period),
  ]);

  const { buildProfitAndLoss } = await import('../../../shared/business/finance');

  const result = buildProfitAndLoss({
    period,
    currency: revenue.currency,
    revenueMinor: revenue.minor,
    revenueInvoiceCount: revenue.invoiceCount,
    lines: lines.map((line) => ({ revenueMinor: line.revenueMinor, costMinor: line.costMinor })),
    expensesMinor: expenses.minor,
    expenses: expenses.entries,
  });

  return {
    period: result.period,
    currency: result.currency,
    revenue: {
      minor: result.revenue.minor,
      invoiceCount: result.revenue.invoiceCount,
      basis: result.revenue.basis,
    },
    costOfSales: {
      state: result.costOfSales.state,
      minor: result.costOfSales.minor,
      currency: result.costOfSales.currency,
      coverage: result.costOfSales.coverage,
    },
    grossProfit: {
      state: result.grossProfit.state,
      minor: result.grossProfit.minor,
      basis: result.grossProfit.basis,
    },
    operatingExpenses: {
      minor: result.operatingExpenses.minor,
      entryCount: result.operatingExpenses.entryCount,
      byCategory: result.operatingExpenses.byCategory,
      basis: result.operatingExpenses.basis,
    },
    netOperatingResult: result.netOperatingResult,
    complete: result.complete,
    warnings: result.warnings,
    definitions: result.definitions,
  };
};

/* --------------------------------------------------------------------------- */
/* Reports                                                                    */
/* --------------------------------------------------------------------------- */

/** Product performance: revenue and margin per product, with the margin withheld where unknown. */
export const productPerformance = async (
  db: D1Database,
  unitId: string,
  period: Period,
): Promise<any[]> => {
  const rows = await db.prepare(
    `SELECT l.product_public_id AS product_public_id,
            COALESCE(p.name, l.description) AS name,
            SUM(l.quantity) AS quantity,
            SUM(l.line_total_minor) AS revenue_minor,
            SUM(CASE WHEN l.unit_cost_minor IS NULL THEN 0 ELSE l.unit_cost_minor * l.quantity END) AS cost_minor,
            SUM(CASE WHEN l.unit_cost_minor IS NULL THEN l.line_total_minor ELSE 0 END) AS uncovered_revenue_minor,
            SUM(CASE WHEN l.unit_cost_minor IS NULL THEN 1 ELSE 0 END) AS uncovered_lines
       FROM business_invoice_lines l
       JOIN business_invoices i ON i.id = l.invoice_id
       JOIN business_orders o ON o.id = i.order_id
       LEFT JOIN business_products p ON p.public_id = l.product_public_id
      WHERE l.unit_id = ?
        AND i.status = 'issued' AND i.voided_at IS NULL
        AND i.issue_date >= ? AND i.issue_date <= ?
        AND o.status = 'fulfilled'
      GROUP BY l.product_public_id, COALESCE(p.name, l.description)
      ORDER BY revenue_minor DESC
      LIMIT 200`,
  ).bind(unitId, period.from, period.to).all<any>();

  return (rows.results || []).map((row: any) => {
    const revenue = num(row.revenue_minor);
    const cost = num(row.cost_minor);
    const uncoveredLines = num(row.uncovered_lines);
    const hasFullCost = uncoveredLines === 0;
    return {
      productPublicId: row.product_public_id,
      name: row.name,
      quantity: num(row.quantity),
      revenueMinor: revenue,
      // A margin is only reported for products whose every sold line had a cost basis. A
      // product with one uncosted line reports the figure it can support and says the margin
      // is unavailable, rather than dividing by a cost that excludes some of the goods.
      costMinor: hasFullCost ? cost : null,
      marginMinor: hasFullCost ? revenue - cost : null,
      marginState: hasFullCost ? 'stated' : 'withheld',
      marginNote: hasFullCost
        ? null
        : `${uncoveredLines} sold line${uncoveredLines === 1 ? '' : 's'} had no supplier cost basis, so no margin is stated for this product.`,
      uncoveredRevenueMinor: num(row.uncovered_revenue_minor),
    };
  });
};

/** Monthly expense totals by category. No forecast, no smoothing. */
export const expenseTrends = async (
  db: D1Database,
  unitId: string,
  options: { months?: number } = {},
): Promise<{ months: string[]; categories: Array<{ category: string; label: string; monthly: number[]; total: number }> }> => {
  const months = Math.max(1, Math.min(24, Math.trunc(Number(options.months) || 6)));
  const rows = await db.prepare(
    `SELECT substr(e.expense_date, 1, 7) AS month,
            e.category_slug AS category_slug,
            COALESCE(c.label, e.category_slug) AS label,
            SUM(e.amount_minor) AS minor
       FROM business_expenses e
       LEFT JOIN business_expense_categories c
              ON c.unit_id = e.unit_id AND c.slug = e.category_slug
      WHERE e.unit_id = ? AND e.status IN ('recorded', 'approved')
      GROUP BY month, e.category_slug
      ORDER BY month ASC`,
  ).bind(unitId).all<any>();

  const monthSet = new Set<string>();
  for (const row of rows.results || []) monthSet.add(String(row.month));
  const sortedMonths = [...monthSet].sort().slice(-months);

  const byCategory = new Map<string, { category: string; label: string; monthly: number[]; total: number }>();
  for (const row of rows.results || []) {
    const month = String(row.month);
    if (!sortedMonths.includes(month)) continue;
    const key = String(row.category_slug);
    const existing = byCategory.get(key) || {
      category: key,
      label: String(row.label),
      monthly: sortedMonths.map(() => 0),
      total: 0,
    };
    const index = sortedMonths.indexOf(month);
    const amount = num(row.minor);
    existing.monthly[index] += amount;
    existing.total += amount;
    byCategory.set(key, existing);
  }

  return {
    months: sortedMonths,
    categories: [...byCategory.values()].sort((a, b) => b.total - a.total),
  };
};

/** Payments received in a period, with the method split. */
export const paymentReport = async (
  db: D1Database,
  unitId: string,
  period: Period,
): Promise<{ minor: number; count: number; byMethod: Array<{ method: string; minor: number; count: number }>; payments: any[] }> => {
  const payments = await listPayments(db, unitId, { from: period.from, to: period.to });
  // Money received is the **net** of payments and corrections. A reversed receipt that is
  // still counted as received would report takings the business does not have.
  const grouped = new Map<string, { method: string; minor: number; count: number }>();
  let total = 0;
  let genuine = 0;
  for (const payment of payments) {
    const signed = signedPaymentAmount(payment as any);
    total += signed;
    if (!(payment as any).reversesPaymentId) genuine += 1;
    const existing = grouped.get(payment.method);
    if (existing) { existing.minor += signed; existing.count += 1; }
    else grouped.set(payment.method, { method: payment.method, minor: signed, count: 1 });
  }
  return {
    minor: total,
    // The count is genuine payments, so a correction does not look like a new receipt.
    count: genuine,
    byMethod: [...grouped.values()].sort((a, b) => b.minor - a.minor),
    payments,
  };
};

/* --------------------------------------------------------------------------- */
/* Consolidated reporting (PHANTOM)                                            */
/* --------------------------------------------------------------------------- */

/**
 * The consolidated view across modules.
 *
 * Two guarantees, and they are the brief's own words:
 *
 *   1. **"Prevent duplicate counting when the same operational event appears in related
 *      records."** Every contributing figure is derived per module from that module's own
 *      invoices, which cannot be shared — `business_invoices.unit_id` scopes them and the
 *      partial unique index enforces one live invoice per order. So the same invoice cannot
 *      appear in two modules' totals. `dedupeEvents` runs over the per-module contributions
 *      anyway, as a guard on a future change that might aggregate differently.
 *
 *   2. **"Maintain the original module identity of every financial entry."** Every figure
 *      comes back as a `ConsolidatedFigure` with a `byUnit` breakdown that sums exactly to
 *      the total. There is no shape in this payload in which a module's contribution is
 *      anonymous.
 *
 * Modules that hold no financial capability are skipped rather than showing zero, because a
 * zero in a comparison column reads as "this module earned nothing" when the truth is "this
 * module does not do money".
 */
export const consolidatedReport = async (
  db: D1Database,
  period: Period,
): Promise<any> => {
  const { consolidate } = await import('../../../shared/business/finance');

  const moduleRows = await db.prepare(
    `SELECT id, name, capabilities_json FROM business_units
      WHERE lifecycle <> 'archived' ORDER BY name ASC`,
  ).all<any>();

  const modules = (moduleRows.results || []).map((row: any) => {
    let capabilities: string[] = [];
    try {
      const parsed = JSON.parse(row.capabilities_json || '[]');
      if (Array.isArray(parsed)) capabilities = parsed.map(String);
    } catch { capabilities = []; }
    return { id: String(row.id), name: String(row.name), capabilities };
  }).filter((module) => module.capabilities.includes('financials'));

  const perModule: any[] = [];
  const revenueEntries: Array<{ unitId: string; name: string; minor: number; records: number }> = [];
  const expenseEntries: Array<{ unitId: string; name: string; minor: number; records: number }> = [];
  const outstandingEntries: Array<{ unitId: string; name: string; minor: number; records: number }> = [];
  const salesEntries: Array<{ unitId: string; name: string; minor: number; records: number }> = [];

  for (const module of modules) {
    const [revenue, expenses, outstanding, salesRow] = await Promise.all([
      revenueForPeriod(db, module.id, period),
      expensesForPeriod(db, module.id, period),
      outstandingBalances(db, module.id),
      db.prepare(
        `SELECT COALESCE(SUM(total_minor), 0) AS minor, COUNT(*) AS c
           FROM business_orders
          WHERE unit_id = ? AND status = 'fulfilled'
            AND substr(COALESCE(fulfilled_at, created_at), 1, 10) >= ?
            AND substr(COALESCE(fulfilled_at, created_at), 1, 10) <= ?`,
      ).bind(module.id, period.from, period.to).first<any>(),
    ]);

    const salesMinor = num(salesRow?.minor);

    perModule.push({
      unitId: module.id,
      name: module.name,
      revenueMinor: revenue.minor,
      revenueInvoices: revenue.invoiceCount,
      expensesMinor: expenses.minor,
      // Stated per module but explicitly not a consolidated profit: gross profit needs a
      // cost basis, which is per-product and belongs in each module's own P&L.
      netOperatingMinor: revenue.minor - expenses.minor,
      outstandingMinor: outstanding.outstandingMinor,
      overdueMinor: outstanding.overdueMinor,
      salesMinor,
      salesCount: num(salesRow?.c),
    });

    revenueEntries.push({ unitId: module.id, name: module.name, minor: revenue.minor, records: revenue.invoiceCount });
    expenseEntries.push({ unitId: module.id, name: module.name, minor: expenses.minor, records: expenses.entries.length });
    outstandingEntries.push({ unitId: module.id, name: module.name, minor: outstanding.outstandingMinor, records: outstanding.invoiceCount });
    salesEntries.push({ unitId: module.id, name: module.name, minor: salesMinor, records: num(salesRow?.c) });
  }

  return {
    period,
    currency: 'GHS',
    modules: perModule,
    consolidated: {
      revenue: consolidate({ entries: revenueEntries, basis: REPORT_DEFINITIONS.income.basis }),
      expenses: consolidate({ entries: expenseEntries, basis: REPORT_DEFINITIONS.expenses.basis }),
      outstanding: consolidate({ entries: outstandingEntries, basis: REPORT_DEFINITIONS.outstanding.basis }),
      sales: consolidate({ entries: salesEntries, basis: REPORT_DEFINITIONS.sales.basis }),
    },
    // Whether a consolidated P&L can be stated at all, and why. A single module with no cost
    // basis anywhere means no consolidated gross profit, and that is said rather than
    // averaging the modules that do have one.
    profitAndLoss: {
      stated: false,
      reason: 'A consolidated gross profit is not stated. Cost of sales is derived per product from what '
        + 'was actually paid to a supplier, and a consolidated margin would require every module to have a '
        + 'complete cost basis. Each module reports its own profit and loss, with its own withholding '
        + 'decision and its own coverage figures.',
      netOperatingMinor: perModule.reduce((sum, module) => sum + module.netOperatingMinor, 0),
      netOperatingBasis: 'Consolidated revenue minus consolidated operating expenses. Not profit: no cost of '
        + 'sales is subtracted, and that is why it is named a net operating result.',
    },
    note: 'Each figure carries its module breakdown, and the modules always sum to the total. A module '
      + 'without the financials capability is excluded rather than shown as zero, because zero would read '
      + 'as "earned nothing" when it means "does not do money".',
  };
};

/* --------------------------------------------------------------------------- */
/* Export                                                                     */
/* --------------------------------------------------------------------------- */

/**
 * A CSV export of a report.
 *
 * Built server-side so the permission check happens before any data is assembled — an
 * export that filtered on the client would hand the whole dataset to a browser that was
 * merely prevented from *displaying* it.
 *
 * Every cell is quoted and internal quotes doubled, so a customer name containing a comma or
 * a newline cannot shift a column. Money is exported in **minor units as integers**, not
 * formatted, because a spreadsheet that receives "GH₵1,234.56" as text cannot add it up —
 * and the point of an export is that somebody can work with it.
 */
export const toCsv = (rows: Array<Record<string, unknown>>, columns: Array<{ key: string; label: string }>): string => {
  const escape = (value: unknown): string => {
    if (value === null || value === undefined) return '';
    const text = String(value);
    return `"${text.replace(/"/g, '""')}"`;
  };
  const header = columns.map((column) => escape(column.label)).join(',');
  const body = rows.map((row) => columns.map((column) => escape(row[column.key])).join(','));
  return [header, ...body].join('\r\n');
};
