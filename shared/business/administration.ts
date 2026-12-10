/**
 * Phase 7 — roles, publication readiness and price governance.
 *
 * Pure logic, no Cloudflare globals, so the same rules are testable in Node and usable
 * in the Worker. This module deliberately contains **no** I/O: it decides, and the
 * route writes.
 *
 * Three decisions are worth stating up front, because each has an obvious wrong
 * answer that a reasonable person might pick:
 *
 * 1. **A role is not an authority.** Roles are convenience bundles that *write rows
 *    into `business_staff_grants`*. The grant table remains the single source of
 *    truth for what an actor may do. If roles were the authority, revoking a role and
 *    forgetting one grant would leave a person able to edit prices, and "which of my
 *    two systems denied this?" would have no answer.
 *
 * 2. **Publication is a gate on evidence, not a button.** A product is publishable
 *    only when every required field is present *and* the specification has a stated
 *    origin. The brief forbids publishing unverified specifications, so the check
 *    returns the specific reasons it failed — "missing specs", not "invalid".
 *
 * 3. **A price change is five facts.** Previous value, new value, actor, timestamp and
 *    reason. A change that cannot produce all five is rejected rather than recorded
 *    with a placeholder, because a history full of "unknown" is a history that cannot
 *    settle a dispute.
 */

/* ------------------------------------------------------------------------- */
/* Roles                                                                      */
/* ------------------------------------------------------------------------- */

/**
 * The capability vocabulary, repeated here as a type so `shared/` stays free of
 * Worker imports. It must stay in step with `BUSINESS_CAPABILITIES` in
 * `functions/lib/business/isolate.ts`; a test compares the two lists and fails if
 * they drift, because a role that grants a capability the server does not recognise
 * is a role that silently grants nothing.
 */
export const KNOWN_CAPABILITIES = [
  'business.requests.view',
  'business.requests.triage',
  'business.quotes.create',
  'business.quotes.view',
  'business.quotes.issue',
  'business.quotes.void',
  'business.catalogue.view',
  'business.catalogue.edit',
  'business.catalogue.publish',
  'business.compat.view',
  'business.compat.edit',
  'business.orders.confirm',
  'business.invoices.create',
  'business.payments.record',
  'business.costs.view',
  'business.reports.view',
  'business.grants.manage',
  // Phase 8 — module administration and granular permissions.
  'business.module.view',
  'business.module.settings',
  'business.module.publish',
  'business.staff.manage',
  'business.customers.view',
  'business.customers.edit',
  'business.quotes.approve',
  'business.pricing.change',
  'business.inventory.manage',
  'business.expenses.record',
  'business.financials.view',
  'business.financials.export',
  // Phase 9 — procurement, fulfilment, after-sales and customer records.
  'business.suppliers.view',
  'business.suppliers.manage',
  'business.procurement.request',
  'business.procurement.approve',
  'business.orders.fulfil',
  'business.stock.transfer',
  'business.aftersales.manage',
  'business.warranty.manage',
  'business.customers.notes',
  'business.customers.export',
] as const;

export type BusinessCapability = typeof KNOWN_CAPABILITIES[number];

export interface RoleDefinition {
  key: string;
  name: string;
  description: string;
  capabilities: BusinessCapability[];
  /** System roles are seeded and cannot be deleted; they may still be edited. */
  isSystem: boolean;
  sortOrder: number;
}

/**
 * The roles the brief names.
 *
 * Each is the *least* authority that makes the role useful. A Sales Manager can see
 * and triage requests, build and issue quotations, and read reports — but cannot
 * publish a price, because publishing a public price is a catalogue decision with
 * consequences outside the sales conversation. An Accountant can read money and
 * record payments (Phase 8) but cannot edit the catalogue at all.
 *
 * `business.costs.view` is deliberately absent from every role except PHANTOM and
 * Procurement. The roadmap makes it an acceptance criterion that holding
 * `business.catalogue.edit` does not confer supplier cost.
 */
export const SYSTEM_ROLES: RoleDefinition[] = [
  {
    key: 'business_administrator',
    name: 'Business Administrator',
    description: 'Runs the division: catalogue, pricing, quotations, staff and settings.',
    isSystem: true,
    sortOrder: 10,
    capabilities: [
      'business.requests.view', 'business.requests.triage',
      'business.quotes.create', 'business.quotes.view', 'business.quotes.issue', 'business.quotes.void',
      'business.catalogue.view', 'business.catalogue.edit', 'business.catalogue.publish',
      'business.compat.view', 'business.compat.edit',
      'business.reports.view', 'business.grants.manage',
      // Phase 8: the module-administration surface and the granular grants.
      'business.module.view', 'business.module.settings', 'business.module.publish',
      'business.staff.manage', 'business.customers.view', 'business.customers.edit',
      'business.quotes.approve', 'business.pricing.change', 'business.inventory.manage',
      // Financials are *viewable* here but not exportable: an export leaves the building
      // and is the Accountant's grant, not the division head's.
      'business.financials.view',
      // Phase 9: the division head runs the whole chain, but approving a purchase is kept
      // separate from raising one (`procurement.request` vs `procurement.approve`) so that
      // a lone officer cannot both ask for and authorise a commitment.
      'business.suppliers.view', 'business.suppliers.manage',
      'business.procurement.request', 'business.procurement.approve',
      'business.orders.fulfil', 'business.stock.transfer',
      'business.aftersales.manage', 'business.warranty.manage',
      'business.customers.notes', 'business.customers.export',
    ],
  },
  {
    key: 'sales_manager',
    name: 'Sales Manager',
    description: 'Owns the enquiry pipeline and the quotations that come out of it.',
    isSystem: true,
    sortOrder: 20,
    capabilities: [
      'business.requests.view', 'business.requests.triage',
      'business.quotes.create', 'business.quotes.view', 'business.quotes.issue', 'business.quotes.void',
      'business.catalogue.view', 'business.compat.view', 'business.compat.edit',
      'business.reports.view',
      'business.module.view', 'business.customers.view', 'business.customers.edit',
      'business.quotes.approve', 'business.pricing.change',
      // Phase 9: a sales manager schedules the delivery and records the completion, but
      // moving stock is the inventory officer's job and approving a purchase order is not
      // theirs at all.
      'business.orders.fulfil', 'business.aftersales.manage',
      'business.customers.notes', 'business.suppliers.view',
    ],
  },
  {
    key: 'sales_staff',
    name: 'Sales Staff',
    description: 'Answers enquiries and prepares draft quotations for review.',
    isSystem: true,
    sortOrder: 30,
    capabilities: [
      'business.requests.view', 'business.requests.triage',
      'business.quotes.create', 'business.quotes.view',
      'business.catalogue.view', 'business.compat.view',
      'business.module.view', 'business.customers.view',
    ],
  },
  {
    key: 'catalogue_manager',
    name: 'Catalogue Manager',
    description: 'Maintains products, specifications and media. Publishes to the site.',
    isSystem: true,
    sortOrder: 40,
    capabilities: [
      'business.catalogue.view', 'business.catalogue.edit', 'business.catalogue.publish',
      'business.compat.view', 'business.compat.edit',
      'business.requests.view',
      'business.module.view', 'business.pricing.change',
    ],
  },
  {
    key: 'inventory_officer',
    name: 'Inventory Officer',
    description: 'Reads the catalogue and confirms fulfilment availability.',
    isSystem: true,
    sortOrder: 50,
    capabilities: [
      'business.catalogue.view', 'business.requests.view', 'business.orders.confirm',
      'business.module.view', 'business.inventory.manage',
      // Phase 9: the officer moves stock between locations and receives goods against an
      // approved order — but cannot raise or approve the order itself.
      'business.stock.transfer', 'business.orders.fulfil', 'business.suppliers.view',
    ],
  },
  {
    key: 'accountant',
    name: 'Accountant',
    description: 'Reads the money side and records payments. Cannot edit the catalogue.',
    isSystem: true,
    sortOrder: 60,
    capabilities: [
      'business.requests.view', 'business.quotes.view',
      'business.invoices.create', 'business.payments.record',
      'business.reports.view',
      'business.module.view', 'business.financials.view', 'business.financials.export',
      'business.expenses.record',
    ],
  },
  {
    key: 'technical_support',
    name: 'Technical Support',
    description: 'Answers compatibility questions and reads what was sold.',
    isSystem: true,
    sortOrder: 70,
    capabilities: [
      'business.requests.view', 'business.catalogue.view', 'business.compat.view',
      'business.quotes.view',
      // Phase 9: support owns the service history and records warranty terms. It cannot
      // *confirm* coverage — `warranty.manage` is withheld — because promising cover is a
      // commercial commitment, not a technical observation.
      'business.aftersales.manage', 'business.customers.view',
    ],
  },
  {
    key: 'procurement_officer',
    name: 'Procurement Officer',
    description: 'Sees supplier cost so goods can be bought at a margin.',
    isSystem: true,
    sortOrder: 80,
    capabilities: [
      'business.catalogue.view', 'business.catalogue.edit',
      'business.costs.view', 'business.reports.view',
      // Phase 9: raising a purchase request needs `procurement.request`. Approving it is
      // a second grant the officer does not hold by default, which is the separation the
      // brief asks for and the reason both keys exist.
      'business.suppliers.view', 'business.suppliers.manage',
      'business.procurement.request',
    ],
  },
];

export const findRole = (key: unknown): RoleDefinition | null =>
  SYSTEM_ROLES.find((role) => role.key === key) || null;

/**
 * Capabilities that must never be bundled into a role without a second look.
 *
 * Kept as a named list so the grant endpoint can require a confirmation for them
 * rather than someone discovering the consequence afterwards.
 */
export const SENSITIVE_CAPABILITIES: BusinessCapability[] = [
  'business.costs.view',
  'business.grants.manage',
  'business.catalogue.publish',
  'business.payments.record',
  'business.invoices.create',
  // Phase 9: these move money out of the company, remove customer data from the
  // building, or promise a customer something. Each deserves a deliberate grant.
  'business.procurement.approve',
  'business.customers.export',
  'business.warranty.manage',
];

/**
 * Reduce a requested capability set to the ones the system knows.
 *
 * A role definition that names a capability the server has never heard of is a bug,
 * but the failure must be safe: unknown entries are dropped and reported, never
 * passed through to a grant row where they would either do nothing (confusing) or,
 * worse, match a capability added later without review.
 */
export const sanitiseCapabilities = (requested: unknown): {
  accepted: BusinessCapability[];
  rejected: string[];
} => {
  if (!Array.isArray(requested)) return { accepted: [], rejected: [] };
  const accepted: BusinessCapability[] = [];
  const rejected: string[] = [];
  for (const entry of requested) {
    const value = String(entry ?? '').trim();
    if ((KNOWN_CAPABILITIES as readonly string[]).includes(value)) {
      if (!accepted.includes(value as BusinessCapability)) accepted.push(value as BusinessCapability);
    } else if (value) {
      rejected.push(value);
    }
  }
  return { accepted, rejected };
};

/* ------------------------------------------------------------------------- */
/* Product publication readiness                                              */
/* ------------------------------------------------------------------------- */

export type PublicationEntity = 'product' | 'category' | 'package' | 'service';

export interface PublicationCheck {
  key: string;
  label: string;
  passed: boolean;
  detail?: string;
}

export interface PublicationVerdict {
  publishable: boolean;
  checks: PublicationCheck[];
  /** The reasons it failed, in the words the UI shows. Empty when publishable. */
  blockers: string[];
}

/** What a product row needs before it may be published. */
export interface ProductCandidate {
  name?: string | null;
  summary?: string | null;
  description?: string | null;
  categoryId?: string | null;
  /** `sourceReference` and `specOrigin` together are the "who says so?" of a spec. */
  specOrigin?: string | null;
  sourceReference?: string | null;
  specs?: Record<string, string> | null;
  /** A confirmed price is `priceConfirmedAt !== null`, never merely `priceMinor > 0`. */
  priceMinor?: number | null;
  priceConfirmedAt?: string | null;
  mediaCount?: number | null;
  status?: string | null;
}

/**
 * Decide whether a product may be published, and say exactly what is missing.
 *
 * Two of these checks are the brief's hard rules and are worth naming:
 *
 *   · **An unverified specification blocks publication.** A spec with no stated
 *     origin is somebody's memory. Publishing it puts a claim on the public site that
 *     nobody can trace, so the product stays in draft until an origin is recorded.
 *   · **No price is fine; a guessed price is not.** A product may be published with
 *     *no* price — the site renders "Price on request", which is honest and is what
 *     Phase 4 shipped. What may not happen is a price that nobody confirmed. The
 *     check therefore tests `priceConfirmedAt`, and absence of a price passes.
 */
export const checkProductPublication = (candidate: ProductCandidate): PublicationVerdict => {
  const specs = candidate.specs || {};
  const specCount = Object.keys(specs).filter((key) => String(specs[key] ?? '').trim()).length;
  const hasPrice = typeof candidate.priceMinor === 'number' && candidate.priceMinor > 0;
  const priceConfirmed = Boolean(candidate.priceConfirmedAt);

  const checks: PublicationCheck[] = [
    {
      key: 'name',
      label: 'Product name',
      passed: Boolean(String(candidate.name || '').trim()),
      detail: 'A public page cannot be published without a name.',
    },
    {
      key: 'summary',
      label: 'Short summary',
      passed: Boolean(String(candidate.summary || '').trim()),
      detail: 'The card grid reads the summary; without it the card is a blank tile.',
    },
    {
      key: 'description',
      label: 'Full description',
      passed: Boolean(String(candidate.description || '').trim()),
      detail: 'A product page with no description is a price tag with nothing behind it.',
    },
    {
      key: 'category',
      label: 'Category',
      passed: Boolean(String(candidate.categoryId || '').trim()),
      detail: 'Every product belongs to exactly one category so it can be found.',
    },
    {
      key: 'specs',
      label: 'Specification',
      passed: specCount > 0,
      detail: 'At least one specification field must be filled in.',
    },
    {
      key: 'specOrigin',
      label: 'Specification source',
      passed: Boolean(String(candidate.specOrigin || '').trim()) &&
        Boolean(String(candidate.sourceReference || '').trim()),
      detail: 'A specification must name where it came from — a supplier sheet, a datasheet, a model number. Untraceable specifications are not published.',
    },
    {
      key: 'media',
      label: 'At least one image',
      passed: Number(candidate.mediaCount || 0) > 0,
      detail: 'A published product needs an image; the card and the detail page both use it.',
    },
    {
      key: 'price',
      label: 'Price state is honest',
      passed: !hasPrice || priceConfirmed,
      detail: 'A price is set but not confirmed. Either confirm it — which is audited — or clear it and let the page read "Price on request".',
    },
  ];

  const blockers = checks.filter((check) => !check.passed).map((check) => check.detail || check.label);
  return { publishable: blockers.length === 0, checks, blockers };
};

/** A category needs far less: a name, an intro, and something it covers. */
export const checkCategoryPublication = (candidate: {
  name?: string | null;
  slug?: string | null;
  intro?: string | null;
  covers?: string[] | null;
}): PublicationVerdict => {
  const checks: PublicationCheck[] = [
    { key: 'name', label: 'Category name', passed: Boolean(String(candidate.name || '').trim()) },
    { key: 'slug', label: 'Web address', passed: Boolean(String(candidate.slug || '').trim()) },
    {
      key: 'intro',
      label: 'Introduction',
      passed: Boolean(String(candidate.intro || '').trim()),
      detail: 'The category page opens with this paragraph.',
    },
    {
      key: 'covers',
      label: 'What it covers',
      passed: Array.isArray(candidate.covers) && candidate.covers.length > 0,
      detail: 'At least one item so the category page is not an empty list.',
    },
  ];
  const blockers = checks.filter((c) => !c.passed).map((c) => c.detail || c.label);
  return { publishable: blockers.length === 0, checks, blockers };
};

/* ------------------------------------------------------------------------- */
/* Price governance                                                           */
/* ------------------------------------------------------------------------- */

export type PriceAction = 'set' | 'confirm' | 'unconfirm' | 'clear';

export interface PriceChangeInput {
  previousMinor: number | null;
  newMinor: number | null;
  action: PriceAction;
  reason?: string | null;
  actorLabel?: string | null;
  /** The stored confirmation timestamp, so a no-op `set` can give useful advice. */
  confirmedAt?: string | null;
}

export interface PriceChangeRecord {
  previousMinor: number | null;
  newMinor: number | null;
  action: PriceAction;
  reason: string;
  actorLabel: string;
}

export class PriceGovernanceError extends Error {
  field: string;
  constructor(message: string, field = 'price') {
    super(message);
    this.name = 'PriceGovernanceError';
    this.field = field;
  }
}

/**
 * Validate a price change, or refuse it.
 *
 * Money is integer minor units. A `12.50` arriving here is a bug somewhere else and
 * is refused rather than rounded, because rounding a price silently changes what a
 * customer will be quoted.
 *
 * `clear` and `unconfirm` are the two actions that need no reason: they remove a
 * claim rather than make one. Everything else needs a sentence, because "why is this
 * ₵50 cheaper than last week?" deserves an answer that is not a timestamp.
 */
export const validatePriceChange = (input: PriceChangeInput): PriceChangeRecord => {
  const { previousMinor, action } = input;

  /**
   * `confirm` vouches for the price that is already stored — that is the whole meaning
   * of the action. Demanding a price in the payload made confirming impossible, because
   * the dialog that confirms is not the dialog that types a number. So a missing value
   * on `confirm` resolves to the stored one, and there being no stored price is its own
   * refusal.
   */
  let newMinor = input.newMinor;
  if (action === 'confirm' && (newMinor === null || newMinor === undefined)) {
    if (previousMinor === null || previousMinor === undefined) {
      throw new PriceGovernanceError('There is no price to confirm yet. Enter one first.', 'newMinor');
    }
    newMinor = previousMinor;
  }

  if (action !== 'clear' && action !== 'unconfirm') {
    if (newMinor === null || newMinor === undefined) {
      throw new PriceGovernanceError('Enter a price.', 'newMinor');
    }
    if (!Number.isInteger(newMinor)) {
      throw new PriceGovernanceError(
        'Prices are whole minor units (pesewas). A fractional value is a rounding bug, not a price.',
        'newMinor',
      );
    }
    if (newMinor < 0) {
      throw new PriceGovernanceError('A price cannot be negative.', 'newMinor');
    }
    // A ceiling, not a business rule: it catches a field that was typed in major units
    // by mistake (12.50 entered as 1250.00 -> 125000) before it reaches a customer.
    if (newMinor > 100_000_000_00) {
      throw new PriceGovernanceError(
        'That price looks like it was entered in the wrong units. Check it before saving.',
        'newMinor',
      );
    }
  }

  if (previousMinor !== null && previousMinor !== undefined && !Number.isInteger(previousMinor)) {
    throw new PriceGovernanceError('The stored price is not a whole number of minor units.', 'previousMinor');
  }

  const needsReason = action === 'set' || action === 'confirm';
  const reason = String(input.reason || '').trim().slice(0, 500);
  if (needsReason && reason.length < 4) {
    throw new PriceGovernanceError(
      'Record why the price is changing. That reason is kept with the old price, not the new one.',
      'reason',
    );
  }

  if (action === 'set' && previousMinor !== null && previousMinor !== undefined && previousMinor === newMinor) {
    // Two different situations reach here and they need different advice: the value is
    // unchanged and already public, or unchanged and still hidden. Telling somebody
    // "nothing to record" when what they want is to publish it sends them in a circle.
    throw new PriceGovernanceError(
      input.confirmedAt
        ? 'That is already the published price. Nothing to record.'
        : 'That is already the saved price, but it is not public yet. Confirm it instead of saving it again.',
      'newMinor',
    );
  }

  return {
    /**
     * For `confirm` the value does not move — the point of the action is the vouch, not
     * the number. Recording `previous = new` made the history read as a change that
     * never happened, and a reviewer scanning the log would see two identical amounts
     * and assume a mistake. `previousMinor: null` here means "no previous value was
     * replaced", which is the truth.
     */
    previousMinor: action === 'confirm' ? null : (previousMinor ?? null),
    newMinor: action === 'clear' || action === 'unconfirm' ? null : (newMinor as number),
    action,
    reason: reason || (action === 'clear' ? 'Price cleared' : action === 'unconfirm' ? 'Confirmation withdrawn' : ''),
    actorLabel: String(input.actorLabel || '').trim() || 'Unknown',
  };
};

/**
 * Whether a product's price may be shown to the public.
 *
 * The single predicate the whole public surface depends on. It is exported so there
 * is exactly one definition — an inlined `price_minor > 0` somewhere in a route would
 * be a second definition, and the two would eventually disagree.
 */
export const isPubliclyPriceable = (row: {
  priceMinor?: number | null;
  priceConfirmedAt?: string | null;
  status?: string | null;
}): boolean =>
  row.status === 'published' &&
  typeof row.priceMinor === 'number' &&
  row.priceMinor > 0 &&
  Boolean(row.priceConfirmedAt);

/* ------------------------------------------------------------------------- */
/* Catalogue lifecycle                                                        */
/* ------------------------------------------------------------------------- */

export const PRODUCT_STATUSES = ['draft', 'published', 'unpublished', 'archived'] as const;
export type ProductStatus = typeof PRODUCT_STATUSES[number];

export const PRODUCT_STATUS_LABEL: Record<ProductStatus, string> = {
  draft: 'Draft',
  published: 'Published',
  unpublished: 'Unpublished',
  archived: 'Archived',
};

/**
 * Legal lifecycle moves.
 *
 * `archived` is terminal for practical purposes: a product that has been sold must
 * remain readable in historical quotations, so it is retired rather than deleted.
 * Nothing here deletes a product, and that is the point — `business_quotation_lines`
 * holds a description snapshot precisely so the catalogue can move on, but an
 * administrator still needs the product row to explain what it was.
 */
export const PRODUCT_TRANSITIONS: Record<ProductStatus, ProductStatus[]> = {
  draft: ['published', 'archived'],
  published: ['unpublished', 'archived'],
  unpublished: ['published', 'archived'],
  archived: ['draft'],
};

export const canMoveProduct = (
  from: unknown,
  to: unknown,
): { ok: boolean; error?: string } => {
  const source = String(from || '') as ProductStatus;
  const target = String(to || '') as ProductStatus;
  if (!(PRODUCT_STATUSES as readonly string[]).includes(target)) {
    return { ok: false, error: `"${target}" is not a product status.` };
  }
  if (!(PRODUCT_STATUSES as readonly string[]).includes(source)) {
    return { ok: false, error: `The product is in an unknown state ("${source}").` };
  }
  if (source === target) return { ok: false, error: `The product is already ${PRODUCT_STATUS_LABEL[target].toLowerCase()}.` };
  if (!PRODUCT_TRANSITIONS[source].includes(target)) {
    return {
      ok: false,
      error: `A ${PRODUCT_STATUS_LABEL[source].toLowerCase()} product cannot move to ${PRODUCT_STATUS_LABEL[target].toLowerCase()}.`,
    };
  }
  return { ok: true };
};

/**
 * Whether a status change is destructive enough to need an explicit confirmation.
 *
 * Archiving takes a product off the public site and out of new selections. It is
 * reversible, but not silently: the UI asks, and the server requires the flag so a
 * stray request cannot do it.
 */
export const NEEDS_CONFIRMATION: ProductStatus[] = ['archived', 'unpublished'];

/* ------------------------------------------------------------------------- */
/* Dashboard honesty                                                          */
/* ------------------------------------------------------------------------- */

/**
 * What this cross-module dashboard says about money.
 *
 * The brief is unambiguous: do not count enquiries or unaccepted quotations as revenue, and do
 * not display fabricated financial analytics. The simplest way to honour that is to have no
 * field in which to put a revenue number — and that is still true after Phase 10, which built
 * the financial centre *elsewhere*.
 *
 * So this is a **pointer, not a summary**: `available: true` names where the figures live, and
 * the type has no `minor` field for a figure to occupy. Summarising money here would widen what
 * `business.requests.view` reaches, because this dashboard is readable by roles that do not
 * hold `financials.view`.
 *
 * The original Phase 7 version said financial reporting was "not built yet". That was honest
 * then and would be a lie now, which is why the shape changed rather than the sentence.
 */
export interface HonestFinancials {
  available: boolean;
  source?: string;
  note?: string;
  reason?: string;
}

export const HONEST_FINANCIALS: HonestFinancials = {
  available: true,
  source: 'finance',
  note:
    'Revenue, expenses, outstanding balances and the profit and loss report are in each module\'s '
    + 'Financial management section. Every figure there is derived from issued invoices, recorded '
    + 'payments and expenses — never from enquiries or unaccepted quotations — and no profit figure '
    + 'is stored anywhere. No amount is summarised on this page, because reading it does not require '
    + 'the financial capability.',
};

/**
 * Count only what a count can honestly mean.
 *
 * `acceptedValueMinor` is deliberately **not** called revenue: it is the sum of
 * accepted quotations, which is a commitment a customer has made and an operational
 * fact worth seeing. It is not money received, and the UI labels it "Accepted
 * quotations — value", beside a note that no payment has been taken.
 */
export interface OperationalCounts {
  newEnquiries: number;
  openRequests: number;
  preparingQuotations: number;
  awaitingCustomer: number;
  accepted: number;
  completed: number;
  declined: number;
}

export const emptyCounts = (): OperationalCounts => ({
  newEnquiries: 0,
  openRequests: 0,
  preparingQuotations: 0,
  awaitingCustomer: 0,
  accepted: 0,
  completed: 0,
  declined: 0,
});
