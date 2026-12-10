/**
 * CodeRx Business Solutions — module lifecycle and configuration.
 *
 * A **business module** is an operational business unit inside Business Solutions — a
 * division that can be sold, staffed and reported on independently. It is not a product
 * category. "POS System" is a module; "Point of Sale Terminals" is a category *inside*
 * that module.
 *
 * Everything in this file is pure: no database, no Hono, no clock. That is deliberate.
 * Lifecycle rules and configuration validation are the parts most likely to be got wrong,
 * and a pure function can be tested exhaustively without a Worker, a D1 binding or a
 * network call. `scripts/business-module-tests.mjs` does exactly that.
 *
 * The design principle throughout: **the platform does not know what POS is.** A module
 * declares which capabilities it uses (`inventory`, `quotations`, `sales`,
 * `financials`, …) and the management centre renders the ones that are switched on. A
 * future module that sells training courses switches inventory off and the platform
 * needs no new branch. Nothing here contains a `if (slug === 'pos')`.
 */

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

/**
 * Module lifecycle states.
 *
 * `draft`     — being configured. Not visible to customers. Staff can prepare content.
 * `active`    — live. The only state in which the public site serves the module.
 * `paused`    — temporarily not selling. Public site hides it; staff keep full access;
 *               nothing is deleted.
 * `archived`  — retired. Public site hides it; record read-only; nothing is deleted.
 *
 * There is deliberately no `deleted`. A module that customers have bought through holds
 * quotations, and possibly invoices and payments later. Deleting the module would orphan
 * those, and the brief requires that historical financial, customer and operational data
 * survive pausing or archiving. Archive is the terminal state and it is reversible.
 */
export const MODULE_STATUSES = ['draft', 'active', 'paused', 'archived'] as const;
export type ModuleStatus = typeof MODULE_STATUSES[number];

export const MODULE_STATUS_LABELS: Record<ModuleStatus, string> = {
  draft: 'Draft',
  active: 'Active',
  paused: 'Paused',
  archived: 'Archived',
};

/**
 * The moves the lifecycle permits.
 *
 * Kept as a table rather than a chain of `if`s so that the whole state machine is
 * reviewable in one glance, and so a test can assert it exhaustively (all 16 pairs).
 *
 * `paused → draft` is allowed because a module can be taken back for rework; `archived`
 * only ever returns to `paused`, so restoring an archived module does not silently put a
 * stale catalogue back on the public site the moment somebody clicks restore.
 */
export const MODULE_TRANSITIONS: Record<ModuleStatus, ModuleStatus[]> = {
  draft: ['active', 'archived'],
  active: ['paused', 'archived'],
  paused: ['active', 'archived', 'draft'],
  archived: ['paused'],
};

/** Human-readable consequence of each move, shown in the confirmation dialog. */
export const MODULE_TRANSITION_NOTES: Record<string, string> = {
  'draft→active': 'The module becomes purchasable. Its published products and categories appear on the public site.',
  'draft→archived': 'The module is retired before it ever went live. Nothing is deleted.',
  'active→paused': 'The module stops selling. It disappears from the public site; staff keep full access and every record is kept.',
  'active→archived': 'The module is retired. It disappears from the public site and its records become read-only. Nothing is deleted.',
  'paused→active': 'The module starts selling again, with the catalogue it had when it was paused.',
  'paused→archived': 'The module is retired. Its records become read-only. Nothing is deleted.',
  'paused→draft': 'The module goes back to being configured. It is not on the public site either way.',
  'archived→paused': 'The module is restored, but stays paused so that nothing reappears on the public site unreviewed.',
};

export const canMoveModule = (
  from: ModuleStatus,
  to: ModuleStatus,
): { ok: boolean; error?: string } => {
  if (from === to) return { ok: false, error: `That module is already ${MODULE_STATUS_LABELS[from].toLowerCase()}.` };
  const allowed = MODULE_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      error: `A ${MODULE_STATUS_LABELS[from].toLowerCase()} module cannot move to ${MODULE_STATUS_LABELS[to].toLowerCase()}.`,
    };
  }
  return { ok: true };
};

/**
 * What a module's state permits.
 *
 * This is the answer to the brief's "define which operations are allowed in each state",
 * expressed once and consulted everywhere rather than re-derived per handler.
 */
export interface ModulePermissions {
  /** May the public site serve this module's catalogue? */
  publicVisible: boolean;
  /** May staff edit catalogue content, prices and settings? */
  editable: boolean;
  /** May staff create or issue new quotations in this module? */
  transactable: boolean;
  /** May staff take new enquiries against it? */
  acceptsEnquiries: boolean;
  /** Is it read-only for reporting only? */
  readOnly: boolean;
}

export const modulePermissions = (status: ModuleStatus): ModulePermissions => {
  switch (status) {
    case 'active':
      return { publicVisible: true, editable: true, transactable: true, acceptsEnquiries: true, readOnly: false };
    case 'draft':
      // Preparatory: staff build the catalogue, customers never see it.
      return { publicVisible: false, editable: true, transactable: false, acceptsEnquiries: false, readOnly: false };
    case 'paused':
      // Not selling, but not frozen: staff can fix the catalogue while it is down.
      return { publicVisible: false, editable: true, transactable: false, acceptsEnquiries: false, readOnly: false };
    case 'archived':
      // Retired. Readable forever, changeable never.
      return { publicVisible: false, editable: false, transactable: false, acceptsEnquiries: false, readOnly: true };
  }
};

/**
 * The reason a write was refused, phrased for a person.
 *
 * Returning this rather than a bare `false` means the UI can explain a refusal instead of
 * greying out a control with no explanation.
 */
export const writeRefusal = (status: ModuleStatus, what: string): string | null => {
  const perms = modulePermissions(status);
  if (perms.editable) return null;
  return `This module is ${MODULE_STATUS_LABELS[status].toLowerCase()}, so ${what} cannot be changed. Restore it to paused to make edits.`;
};

export const transactionRefusal = (status: ModuleStatus): string | null => {
  const perms = modulePermissions(status);
  if (perms.transactable) return null;
  return `This module is ${MODULE_STATUS_LABELS[status].toLowerCase()}. It can be prepared, but nothing can be quoted or sold until it is active.`;
};

// ---------------------------------------------------------------------------
// Operational capabilities
// ---------------------------------------------------------------------------

/**
 * The operational capability switches.
 *
 * These are what make the platform extensible without a rewrite: a module declares which
 * *kinds of work* happen inside it, and the management centre renders the sections for
 * the ones it declares. A module that does not declare `inventory` never shows an
 * inventory panel — the brief's "do not force every module to use inventory".
 *
 * The keys are deliberately business-shaped, not POS-shaped. Adding a module type that
 * sells training, subscriptions or installations reuses these same switches; only a
 * genuinely new *kind* of operation would add a key here, and that is a one-line change
 * plus a section, not a platform rewrite.
 */
export const OPERATIONAL_CAPABILITIES = [
  'catalogue',
  'inventory',
  'quotations',
  'sales',
  'customers',
  'financials',
  'reports',
  'compatibility',
] as const;
export type OperationalCapability = typeof OPERATIONAL_CAPABILITIES[number];

export const OPERATIONAL_CAPABILITY_LABELS: Record<OperationalCapability, string> = {
  catalogue: 'Catalogue',
  inventory: 'Inventory',
  quotations: 'Quotations',
  sales: 'Sales records',
  customers: 'Customer history',
  financials: 'Financial management',
  reports: 'Reports',
  compatibility: 'Compatibility',
};

export const OPERATIONAL_CAPABILITY_NOTES: Record<OperationalCapability, string> = {
  catalogue: 'Products and services this module sells. Almost every module needs this.',
  inventory: 'Stock levels and movements. Switch off for anything that is not held as stock.',
  quotations: 'Formal quotations prepared from enquiries.',
  sales: 'Orders and sales records. Off for a module that only produces quotations.',
  customers: 'The customer history attached to records in this module.',
  financials: 'Expenses, costs and financial reporting for this module.',
  reports: 'Derived operational reporting. Requires at least one source of records.',
  compatibility: 'Rules about which products work together.',
};

/**
 * The switches that cannot be switched off.
 *
 * `catalogue` is load-bearing: a module with no catalogue sells nothing, and every other
 * capability reads from it. Refusing to disable it is friendlier than allowing a
 * configuration that produces an empty, useless module.
 */
export const REQUIRED_CAPABILITIES: OperationalCapability[] = ['catalogue'];

/**
 * Which switches depend on which.
 *
 * `sales` without `quotations` is legitimate (a shop counter). `financials` without
 * `sales` or `quotations` is not: there would be nothing to account for, and the brief
 * forbids fabricated analytics — a financials panel with no source records could only
 * invent numbers. This is the guard that keeps that configuration from being saved.
 */
export const CAPABILITY_REQUIRES: Partial<Record<OperationalCapability, OperationalCapability[]>> = {
  sales: ['catalogue'],
  quotations: ['catalogue'],
  inventory: ['catalogue'],
  financials: ['sales'],
  reports: ['catalogue'],
  customers: ['catalogue'],
};

/** Normalise a client-supplied capability list: known keys only, deduplicated, ordered. */
export const normaliseCapabilities = (input: unknown): OperationalCapability[] => {
  const raw = Array.isArray(input) ? input : [];
  const seen = new Set<OperationalCapability>();
  for (const item of raw) {
    const key = String(item || '').trim() as OperationalCapability;
    if ((OPERATIONAL_CAPABILITIES as readonly string[]).includes(key)) seen.add(key);
  }
  for (const required of REQUIRED_CAPABILITIES) seen.add(required);
  return OPERATIONAL_CAPABILITIES.filter((key) => seen.has(key));
};

/**
 * Validate a capability selection.
 *
 * Returns every problem at once rather than the first: an administrator fixing a
 * configuration wants the whole list, not one item per save.
 */
export const validateCapabilities = (
  input: unknown,
): { ok: boolean; capabilities: OperationalCapability[]; errors: string[] } => {
  const capabilities = normaliseCapabilities(input);
  const errors: string[] = [];
  const set = new Set(capabilities);

  for (const [capability, requires] of Object.entries(CAPABILITY_REQUIRES) as Array<[OperationalCapability, OperationalCapability[]]>) {
    if (!set.has(capability)) continue;
    const missing = requires.filter((need) => !set.has(need));
    if (missing.length) {
      errors.push(
        `${OPERATIONAL_CAPABILITY_LABELS[capability]} needs ${missing.map((m) => OPERATIONAL_CAPABILITY_LABELS[m]).join(' and ')} to be enabled.`,
      );
    }
  }

  return { ok: errors.length === 0, capabilities, errors };
};

/** The management-centre sections a module's switches imply. */
export const sectionsFor = (capabilities: OperationalCapability[]): string[] => {
  const set = new Set(capabilities);
  const sections = ['dashboard', 'staff', 'settings'];
  if (set.has('catalogue')) sections.push('catalogue');
  if (set.has('inventory')) sections.push('inventory');
  if (set.has('quotations')) sections.push('quotations');
  if (set.has('sales')) sections.push('sales');
  if (set.has('customers')) sections.push('customers');
  if (set.has('financials')) sections.push('financials');
  if (set.has('reports')) sections.push('reports');
  return sections;
};

// ---------------------------------------------------------------------------
// Identity: id, slug, branding
// ---------------------------------------------------------------------------

const ID_PATTERN = /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/;
const SLUG_PATTERN = /^[a-z][a-z0-9-]{1,38}[a-z0-9]$/;

/**
 * Reserved identifiers.
 *
 * These collide with path segments, existing platform routes, or words that would make
 * the public URL space ambiguous. Preventing them at creation is much cheaper than
 * discovering the collision in production.
 */
export const RESERVED_IDS = [
  'admin', 'api', 'app', 'business', 'catalogue', 'checkout', 'dashboard', 'docs',
  'founders', 'login', 'logout', 'member', 'members', 'new', 'phantom', 'public',
  'register', 'sampling', 'settings', 'signup', 'static', 'support', 'system', 'unit',
] as const;

export const validateModuleId = (input: unknown): { ok: boolean; id: string; error?: string } => {
  const id = String(input || '').trim().toLowerCase();
  if (!id) return { ok: false, id, error: 'An identifier is required.' };
  if (!ID_PATTERN.test(id)) {
    return {
      ok: false, id,
      error: 'Use 3–32 characters: lowercase letters, digits and hyphens, starting with a letter and not ending in a hyphen.',
    };
  }
  if ((RESERVED_IDS as readonly string[]).includes(id)) {
    return { ok: false, id, error: `"${id}" is reserved by the platform and cannot be used as a module identifier.` };
  }
  return { ok: true, id };
};

export const validateModuleSlug = (input: unknown): { ok: boolean; slug: string; error?: string } => {
  const slug = String(input || '').trim().toLowerCase();
  if (!slug) return { ok: false, slug, error: 'A slug is required.' };
  if (!SLUG_PATTERN.test(slug)) {
    return {
      ok: false, slug,
      error: 'Use 3–40 characters: lowercase letters, digits and hyphens, starting with a letter and not ending in a hyphen.',
    };
  }
  return { ok: true, slug };
};

export interface Branding {
  /** Display name shown in the module's own management centre. */
  displayName: string;
  /** One-line promise, shown at the top of the module's public landing. */
  tagline: string;
  /** Accent colour, `#rrggbb`. Used for the module's own UI accent, not the whole site. */
  accent: string;
  /** Optional icon key from the platform's fixed set — never a URL from the client. */
  icon: string;
}

/**
 * A fixed icon set.
 *
 * The client sends a *key*, never a path or a URL. Accepting a URL here would let an
 * administrator point the module's icon at any origin, which is a tracking pixel at best
 * and an exfiltration route at worst. Unknown keys fall back rather than erroring, so a
 * future icon list does not break saved modules.
 */
export const MODULE_ICONS = [
  'store', 'terminal', 'network', 'printer', 'shield', 'wrench',
  'chart', 'package', 'support', 'education',
] as const;

export const DEFAULT_BRANDING: Branding = {
  displayName: '',
  tagline: '',
  accent: '#15803d',
  icon: 'store',
};

/** `#rrggbb` only. Named colours and `rgb()` are refused, because they are not themeable. */
const ACCENT_PATTERN = /^#[0-9a-f]{6}$/i;

export const validateBranding = (
  input: unknown,
  fallbackName: string,
): { ok: boolean; branding: Branding; errors: string[] } => {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const errors: string[] = [];

  const displayName = String(raw.displayName ?? '').trim() || fallbackName;
  if (displayName.length > 60) errors.push('The display name must be 60 characters or fewer.');

  const tagline = String(raw.tagline ?? '').trim();
  if (tagline.length > 140) errors.push('The tagline must be 140 characters or fewer.');

  let accent = String(raw.accent ?? DEFAULT_BRANDING.accent).trim();
  if (!ACCENT_PATTERN.test(accent)) {
    errors.push('The accent colour must be a six-digit hex value such as #15803d.');
    accent = DEFAULT_BRANDING.accent;
  }

  const requestedIcon = String(raw.icon ?? DEFAULT_BRANDING.icon).trim();
  const icon = (MODULE_ICONS as readonly string[]).includes(requestedIcon)
    ? requestedIcon
    : DEFAULT_BRANDING.icon;

  return {
    ok: errors.length === 0,
    branding: { displayName, tagline, accent: accent.toLowerCase(), icon },
    errors,
  };
};

// ---------------------------------------------------------------------------
// Whole-module validation
// ---------------------------------------------------------------------------

export interface ModuleDraft {
  id?: unknown;
  slug?: unknown;
  name?: unknown;
  description?: unknown;
  branding?: unknown;
  capabilities?: unknown;
}

export interface ValidatedModule {
  id: string;
  slug: string;
  name: string;
  description: string;
  branding: Branding;
  capabilities: OperationalCapability[];
}

/**
 * Validate a module creation request.
 *
 * Collects every problem so an administrator can fix them in one pass. `id` and `slug`
 * default to a slug derived from the name when omitted, which is the common case and
 * removes a field nobody wants to fill in twice.
 */
export const validateModuleDraft = (
  draft: ModuleDraft,
): { ok: boolean; module: ValidatedModule; errors: string[] } => {
  const errors: string[] = [];

  const name = String(draft.name ?? '').trim();
  if (name.length < 2) errors.push('A module name of at least 2 characters is required.');
  if (name.length > 70) errors.push('The module name must be 70 characters or fewer.');

  const description = String(draft.description ?? '').trim();
  if (description.length > 600) errors.push('The description must be 600 characters or fewer.');

  // Derive the id from the name when it is not supplied: "POS System" -> "pos-system".
  const derived = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
  const idResult = validateModuleId(draft.id ?? derived);
  if (!idResult.ok) errors.push(idResult.error!);

  const slugResult = validateModuleSlug(draft.slug ?? draft.id ?? derived);
  if (!slugResult.ok) errors.push(slugResult.error!);

  const brandingResult = validateBranding(draft.branding, name);
  errors.push(...brandingResult.errors);

  const capabilityResult = validateCapabilities(draft.capabilities);
  errors.push(...capabilityResult.errors);

  return {
    ok: errors.length === 0,
    module: {
      id: idResult.id,
      slug: slugResult.slug,
      name,
      description,
      branding: brandingResult.branding,
      capabilities: capabilityResult.capabilities,
    },
    errors,
  };
};

/**
 * Serialise capabilities for storage.
 *
 * Stored as a JSON array of known keys, never as an object of booleans: an array makes
 * "enabled" explicit and keeps the row small, and `normaliseCapabilities` on read means a
 * future capability added to the vocabulary is simply absent rather than `undefined`.
 */
export const serialiseCapabilities = (capabilities: OperationalCapability[]): string =>
  JSON.stringify(normaliseCapabilities(capabilities));

export const parseCapabilities = (stored: unknown): OperationalCapability[] => {
  if (!stored) return ['catalogue'];
  try {
    return normaliseCapabilities(JSON.parse(String(stored)));
  } catch {
    return ['catalogue'];
  }
};
