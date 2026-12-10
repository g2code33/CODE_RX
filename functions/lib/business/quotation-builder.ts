/**
 * CodeRx Business Solutions — building and versioning a formal quotation.
 *
 * Brief §6 and §7 in one module, because they are one concern: a quotation is a
 * document that is authoritative the moment it is issued, so it is built once,
 * stored immutably, and revised by adding a version rather than by editing.
 *
 * The three rules that make this safe
 * -----------------------------------
 *
 * **1. Totals are computed here, from the lines, always.**
 * `computeQuotation` in `shared/business/money.ts` is called on every save. A
 * client-supplied total is rejected before it reaches this file
 * (`assertNoClientTotals`). There is no path where a number from a browser becomes
 * an authoritative figure.
 *
 * **2. An issued quotation is immutable.**
 * Once `status` is `issued` (or anything past it), the row's figures and its line
 * records are frozen. A revision creates a **new row** with `version = previous + 1`,
 * copies the payload into `business_quotation_versions` so the old document is
 * reproducible exactly, marks the old row `superseded_by_id`, and records why.
 * Nothing is overwritten. This is why the same request can legitimately have five
 * quotations numbered v1…v5.
 *
 * **3. A draft is editable; that is the whole point of a draft.**
 * Staff need to fix a typo before sending. So `draft` rows *are* editable — but the
 * moment one is issued it stops being mutable, and the transition is one-way. The
 * test suite asserts the refusal, not the intention.
 */
import type {
  QuotationAdjustments,
  QuotationLineInput,
} from '../../../shared/business/money';
import { computeQuotation, MoneyError } from '../../../shared/business/money';

export interface QuotationLineDraft {
  /** Catalogue public id when the line came from the catalogue; null for a free line. */
  productPublicId?: string | null;
  kind?: 'product' | 'service' | 'package' | 'charge';
  description: string;
  /** The configuration shown on the request, copied verbatim onto the document. */
  configuration?: string | null;
  qty: number;
  unitPriceMinor: number;
  compatibilityState?: string | null;
  notes?: string | null;
}

export interface QuotationDraftInput {
  currency?: string;
  lines: QuotationLineDraft[];
  discountBasisPoints?: number;
  discountMinor?: number;
  deliveryMinor?: number;
  installationMinor?: number;
  tax?: { label: string; rateBasisPoints: number; mode: 'exclusive' | 'inclusive' } | null;
  terms?: string | null;
  notes?: string | null;
  validUntil?: string | null;
  preparedBy?: string | null;
}

export interface BuiltQuotation {
  currency: string;
  lines: Array<QuotationLineDraft & { lineTotalMinor: number; sortOrder: number }>;
  subtotalMinor: number;
  discountMinor: number;
  netMinor: number;
  deliveryMinor: number;
  installationMinor: number;
  taxMinor: number;
  taxLabel: string | null;
  taxRateBasisPoints: number | null;
  taxMode: 'exclusive' | 'inclusive' | null;
  totalMinor: number;
  terms: string | null;
  notes: string | null;
  /** Always a date: an unstated validity defaults to 30 days, never to "none". */
  validUntil: string;
  preparedBy: string | null;
  adjustments: Omit<QuotationAdjustments, 'tax'> & {
    tax: QuotationAdjustments['tax'] | null;
  };
}

export class QuotationError extends Error {
  /** Field-keyed, so the builder can put the message beside the failing input. */
  fields: Record<string, string>;
  constructor(message: string, fields: Record<string, string> = {}) {
    super(message);
    this.fields = fields;
  }
}

/** A validity period, resolved to an ISO date. Defaults to 30 days when unstated. */
export const resolveValidUntil = (input: string | null | undefined, now = new Date()): string => {
  if (input) {
    const parsed = new Date(input);
    if (!Number.isNaN(parsed.getTime())) {
      // A validity date in the past makes the document dead on arrival, which is
      // worse than refusing to save it.
      if (parsed.getTime() <= now.getTime()) {
        throw new QuotationError('The validity date must be in the future.', { validUntil: 'Choose a date after today.' });
      }
      return parsed.toISOString();
    }
    throw new QuotationError('That validity date could not be read.', { validUntil: 'Enter a real date.' });
  }
  const fallback = new Date(now.getTime());
  fallback.setUTCDate(fallback.getUTCDate() + 30);
  return fallback.toISOString();
};

/**
 * Validate and price a quotation draft.
 *
 * Refusals are specific and field-keyed, because a builder that says "invalid" leaves
 * a staff member re-reading forty inputs. A line with no description, a negative
 * price, a fractional quantity — each names itself.
 */
export const buildQuotation = (input: QuotationDraftInput, now = new Date()): BuiltQuotation => {
  const currency = (input.currency || 'GHS').toUpperCase().slice(0, 3);
  const fields: Record<string, string> = {};

  const rawLines = Array.isArray(input.lines) ? input.lines : [];
  if (rawLines.length === 0) {
    throw new QuotationError('A quotation needs at least one line.', { lines: 'Add at least one line.' });
  }
  if (rawLines.length > 200) {
    throw new QuotationError('That is more lines than one quotation can carry.', { lines: 'Split this into two quotations.' });
  }

  const lines: BuiltQuotation['lines'] = rawLines.map((line, index) => {
    const description = String(line.description || '').trim();
    if (!description) {
      fields[`lines[${index}].description`] = 'Every line needs a description.';
    }
    if (description.length > 500) {
      fields[`lines[${index}].description`] = 'That description is too long.';
    }
    const qty = Number(line.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > 100_000) {
      fields[`lines[${index}].qty`] = 'Quantity must be a whole number of at least 1.';
    }
    const unitPriceMinor = Number(line.unitPriceMinor);
    if (!Number.isInteger(unitPriceMinor) || unitPriceMinor < 0) {
      fields[`lines[${index}].unitPriceMinor`] = 'Unit price must be a whole number of pesewas, and cannot be negative.';
    }
    return {
      productPublicId: line.productPublicId || null,
      kind: line.kind || 'product',
      description: description.slice(0, 500),
      configuration: line.configuration ? String(line.configuration).slice(0, 1000) : null,
      qty,
      unitPriceMinor,
      compatibilityState: line.compatibilityState || null,
      notes: line.notes ? String(line.notes).slice(0, 1000) : null,
      // Filled below once the arithmetic is known to be valid.
      lineTotalMinor: 0,
      sortOrder: index,
    };
  });

  if (Object.keys(fields).length > 0) {
    throw new QuotationError('Some lines need attention.', fields);
  }

  // ---- the one authoritative calculation ---------------------------------
  let computed;
  try {
    computed = computeQuotation({
      lines: lines.map<QuotationLineInput>((line) => ({
        description: line.description,
        quantity: line.qty,
        unitPriceMinor: line.unitPriceMinor,
      })),
      adjustments: {
        discountBasisPoints: input.discountBasisPoints,
        discountMinor: input.discountMinor,
        deliveryMinor: input.deliveryMinor,
        installationMinor: input.installationMinor,
        tax: input.tax && input.tax.label ? input.tax : undefined,
      },
      currency,
    });
  } catch (error) {
    if (error instanceof MoneyError) {
      // A money refusal is a field refusal: the message is already specific.
      throw new QuotationError(error.message, { adjustments: error.message });
    }
    throw error;
  }

  computed.lineTotals.forEach((total, index) => {
    lines[index].lineTotalMinor = total;
  });

  return {
    currency,
    lines,
    subtotalMinor: computed.subtotalMinor,
    discountMinor: computed.discountMinor,
    netMinor: computed.netMinor,
    deliveryMinor: computed.deliveryMinor,
    installationMinor: computed.installationMinor,
    taxMinor: computed.taxMinor,
    taxLabel: computed.taxLabel,
    taxRateBasisPoints: computed.taxRateBasisPoints,
    taxMode: computed.taxMode,
    totalMinor: computed.totalMinor,
    terms: input.terms ? String(input.terms).trim().slice(0, 4000) : null,
    notes: input.notes ? String(input.notes).trim().slice(0, 2000) : null,
    validUntil: resolveValidUntil(input.validUntil, now),
    preparedBy: input.preparedBy ? String(input.preparedBy).trim().slice(0, 160) : null,
    adjustments: {
      discountBasisPoints: input.discountBasisPoints,
      discountMinor: input.discountMinor,
      deliveryMinor: input.deliveryMinor,
      installationMinor: input.installationMinor,
      tax: input.tax || null,
    },
  };
};

/* ------------------------------------------------------------------------- */
/* Immutability and versioning                                                */
/* ------------------------------------------------------------------------- */

/**
 * Statuses at which a quotation's own figures are frozen.
 *
 * 'issued' used to be here, which is what made `canRevise` reject the ordinary
 * business case of "the customer was sent a quote and asked for a change". Freezing a
 * document and forbidding revision are different things: the document is frozen, and a
 * revision produces a *new* one. What must never happen is rewriting the issued row,
 * and that is now prevented structurally — `revise` inserts a new row and marks the old
 * one 'superseded'.
 */
export const LOCKED_QUOTATION_STATUSES = ['accepted', 'declined', 'expired', 'void', 'superseded'] as const;

export const isQuotationLocked = (status: unknown): boolean =>
  typeof status === 'string' && (LOCKED_QUOTATION_STATUSES as readonly string[]).includes(status);

export interface RevisionCheck {
  ok: boolean;
  error?: string;
}

/**
 * Whether a quotation may be revised.
 *
 * An **accepted** quotation cannot be revised in place: the customer agreed to a
 * specific document, and rewriting it afterwards is not a revision, it is a different
 * offer wearing the same reference. A new quotation must be raised instead. Declined
 * and expired ones *may* be revised, because re-offering after a decline is normal
 * business — and that revision is still a new version, never an overwrite.
 */
export const canRevise = (status: unknown): RevisionCheck => {
  if (status === 'accepted') {
    return {
      ok: false,
      error: 'This quotation has been accepted. Raise a new quotation rather than revising the one the customer agreed to.',
    };
  }
  if (status === 'void') {
    return { ok: false, error: 'A voided quotation cannot be revised.' };
  }
  if (status === 'draft') {
    return { ok: false, error: 'A draft is edited directly; it does not need a new version.' };
  }
  if (status === 'superseded') {
    return { ok: false, error: 'This version has already been replaced. Revise the current version instead.' };
  }
  return { ok: true };
};

/**
 * The payload frozen into `business_quotation_versions`.
 *
 * Deliberately a snapshot of everything needed to *reproduce the document*: the
 * business identity as it was, the customer identity as it was, every line, every
 * figure, the terms, the validity. If the customer's name changes next year, or our
 * phone number changes, the version they were sent still renders as sent.
 */
export interface QuotationVersionPayload {
  version: number;
  reference: string;
  issuedAt: string | null;
  currency: string;
  businessIdentity: { name: string; division: string; phone: string; email: string };
  customer: {
    businessName: string;
    contactPerson: string;
    whatsapp: string;
    telephone: string;
    email: string | null;
  };
  lines: Array<{
    description: string;
    configuration: string | null;
    qty: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
    compatibilityState: string | null;
    notes: string | null;
  }>;
  figures: {
    subtotalMinor: number;
    discountMinor: number;
    deliveryMinor: number;
    installationMinor: number;
    taxMinor: number;
    taxLabel: string | null;
    taxRateBasisPoints: number | null;
    taxMode: 'exclusive' | 'inclusive' | null;
    totalMinor: number;
  };
  terms: string | null;
  notes: string | null;
  validUntil: string;
  preparedBy: string | null;
  /** Why this version exists. Null on a first issue, always set on a revision. */
  reason: string | null;
}

/**
 * The verified business identity, used on every document.
 *
 * **Only values that already exist in this repository**, taken from the published
 * site's own defaults (`src/data/editorSchema.ts`: `footer.email`,
 * `footer.phoneOne`). Brief §12 requires verified identity and forbids invention, so
 * this constant contains no address, no registration number, no tax identification
 * and no claim beyond the two contact details the site already publishes.
 */
export const BUSINESS_IDENTITY = {
  name: 'Code Rx Society',
  division: 'Business Solutions',
  phone: '053 734 5524',
  email: 'coderxsociety@gmail.com',
} as const;

/** The document's terms. Stated once here so every version carries the same wording. */
export const DEFAULT_TERMS = [
  'This quotation is an offer to supply, not an invoice.',
  'No payment is taken on this website. Payment terms are agreed in writing before any work begins.',
  'Prices are quoted in Ghana cedis and are held for the validity period shown above.',
  'Items shown as "price on request" are not yet priced and will be confirmed in a revised quotation.',
  'Delivery and installation, where shown, are quoted separately from the goods.',
  'Compatibility statements reflect what was verified at the date of issue, and say nothing beyond the pairs listed.',
  'Accepting this quotation confirms the scope and price. It does not create a payment, an invoice or a debt.',
].join('\n');
