/**
 * CODE Rx SOCIETY — Sampling consignment engine (M2) core rules.
 *
 * Pure functions only: no database, no network, no clock. This module owns the
 * parts of the consignment engine that must be identical on both sides of the
 * wire:
 *
 *   - the configurable category list (spec §4.2) and its validation;
 *   - validation of a single consignment (manual assignment) and of a bulk
 *     request (definitions + quantities + distribution mode);
 *   - the CSPRNG-driven distribution over the numbers still available, which is
 *     the ONLY place a bulk allocation is decided;
 *   - coverage arithmetic — the publication gate of spec §13.1;
 *   - the visibility projection of spec §2.2, expressed as one resolver so that
 *     "hidden" means "not in the payload", never "not in the CSS".
 *
 * Nothing here reads a clock or a browser global, so every rule is directly
 * unit-testable through the bundled worker (see scripts/sampling-tests.mjs).
 */

import { uniformIndex } from './core';

// ---------------------------------------------------------------------------
// Categories (spec §4.2 — configurable defaults, extensible)
// ---------------------------------------------------------------------------

export const CONSIGNMENT_CATEGORIES = [
  { id: 'cash_reward', label: 'Cash reward', tone: 'gold' },
  { id: 'physical_gift', label: 'Physical gift', tone: 'gold' },
  { id: 'airtime_data', label: 'Airtime or data', tone: 'gold' },
  { id: 'points', label: 'Points', tone: 'emerald' },
  { id: 'bonus_points', label: 'Bonus points', tone: 'emerald' },
  { id: 'question', label: 'Question', tone: 'sky' },
  { id: 'challenge', label: 'Challenge', tone: 'amber' },
  { id: 'task', label: 'Task', tone: 'amber' },
  { id: 'penalty', label: 'Penalty', tone: 'rose' },
  { id: 'privilege', label: 'Privilege', tone: 'emerald' },
  { id: 'mystery_reward', label: 'Mystery reward', tone: 'gold' },
  { id: 'group_assignment', label: 'Group assignment', tone: 'sky' },
  { id: 'custom', label: 'Custom', tone: 'slate' },
] as const;

export type ConsignmentCategory = (typeof CONSIGNMENT_CATEGORIES)[number]['id'];

const CATEGORY_IDS = new Set<string>(CONSIGNMENT_CATEGORIES.map((entry) => entry.id));

export const isConsignmentCategory = (value: unknown): value is ConsignmentCategory =>
  CATEGORY_IDS.has(String(value ?? ''));

export const categoryLabel = (id: string, customLabel?: string | null): string => {
  if (id === 'custom' && customLabel) return String(customLabel).slice(0, 40);
  return CONSIGNMENT_CATEGORIES.find((entry) => entry.id === id)?.label || 'Consignment';
};

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

export const CONSIGNMENT_LIMITS = {
  maxTitle: 120,
  maxDescription: 800,
  maxInstructions: 800,
  maxRewardValue: 80,
  maxNotes: 1000,
  maxCustomLabel: 40,
  maxUrl: 400,
  maxDefinitions: 200,
  maxQuantity: 2000,
  maxNumber: 2000,
  /** The pre-draw public list is capped so a huge board cannot bloat a poll. */
  maxPublicPreview: 200,
} as const;

export type ConsignmentVisibility = 'public' | 'hidden' | 'organizer';
export type RevealAudience = 'everyone' | 'team' | 'organizer';
export type AssignmentMethod = 'manual' | 'bulk_random' | 'bulk_controlled';
export type ClaimPolicy = 'none' | 'claim' | 'verify';
export type BulkMode = 'random' | 'controlled';

export const VISIBILITY_VALUES: ConsignmentVisibility[] = ['public', 'hidden', 'organizer'];
export const REVEAL_AUDIENCE_VALUES: RevealAudience[] = ['everyone', 'team', 'organizer'];

export const VISIBILITY_LABEL: Record<ConsignmentVisibility, string> = {
  public: 'Public before drawing',
  hidden: 'Hidden until drawing',
  organizer: 'Organisers only',
};

export const REVEAL_AUDIENCE_LABEL: Record<RevealAudience, string> = {
  everyone: 'Everyone',
  team: 'Only the team that drew it',
  organizer: 'Organisers only',
};

const collapse = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();
const multiline = (value: unknown): string =>
  String(value ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();

const asInt = (value: unknown): number | null => {
  const number = Number(value);
  return Number.isFinite(number) && Math.floor(number) === number ? Math.floor(number) : null;
};

const urlOrNull = (value: unknown): { ok: true; value: string | null } | { ok: false; error: string } => {
  const raw = collapse(value);
  if (!raw) return { ok: true, value: null };
  if (raw.length > CONSIGNMENT_LIMITS.maxUrl) {
    return { ok: false, error: `Links must be ${CONSIGNMENT_LIMITS.maxUrl} characters or fewer.` };
  }
  if (!/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(raw)) {
    return { ok: false, error: 'Links must be a full http(s) address, for example https://example.com/file.pdf' };
  }
  return { ok: true, value: raw };
};

// ---------------------------------------------------------------------------
// One consignment
// ---------------------------------------------------------------------------

export interface ParsedConsignment {
  title: string;
  description: string | null;
  category: ConsignmentCategory;
  categoryLabel: string | null;
  instructions: string | null;
  rewardValue: string | null;
  rewardPoints: number;
  imageUrl: string | null;
  documentUrl: string | null;
  claimPolicy: ClaimPolicy;
  fulfilmentRequirements: string | null;
  expiresAt: string | null;
  visibility: ConsignmentVisibility;
  revealAudience: RevealAudience;
  organizerNotes: string | null;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

const DEFAULT_VISIBILITY: ConsignmentVisibility = 'hidden';
const DEFAULT_AUDIENCE: RevealAudience = 'everyone';

export const normaliseVisibility = (
  value: unknown,
  fallback: ConsignmentVisibility = DEFAULT_VISIBILITY,
): ConsignmentVisibility => (VISIBILITY_VALUES.includes(String(value) as ConsignmentVisibility)
  ? String(value) as ConsignmentVisibility
  : fallback);

export const normaliseAudience = (value: unknown, fallback: RevealAudience = DEFAULT_AUDIENCE): RevealAudience =>
  (REVEAL_AUDIENCE_VALUES.includes(String(value) as RevealAudience)
    ? String(value) as RevealAudience
    : fallback);

/**
 * Validates one consignment. Every refusal names the field the organizer must
 * fix — a consignment is never stored half-configured.
 *
 * `defaultVisibility` is the game's own default ("hidden until drawing" unless
 * the organizer overrode it) and is only used when the payload omits visibility.
 */
export const parseConsignment = (
  body: Record<string, unknown>,
  options: { defaultVisibility?: ConsignmentVisibility; defaultAudience?: RevealAudience } = {},
): ParseResult<ParsedConsignment> => {
  const title = collapse(body.title ?? body.name).slice(0, CONSIGNMENT_LIMITS.maxTitle);
  if (!title) return { ok: false, error: 'Give the consignment a title — for example “Cash reward”.' };

  const rawCategory = String(body.category ?? 'custom').trim().toLowerCase();
  const category = isConsignmentCategory(rawCategory) ? rawCategory : 'custom';
  const customLabel = collapse(body.categoryLabel ?? body.category_label);
  if (category === 'custom' && customLabel.length > CONSIGNMENT_LIMITS.maxCustomLabel) {
    return { ok: false, error: `A custom category name must be ${CONSIGNMENT_LIMITS.maxCustomLabel} characters or fewer.` };
  }

  const description = multiline(body.description).slice(0, CONSIGNMENT_LIMITS.maxDescription) || null;
  const instructions = multiline(body.instructions).slice(0, CONSIGNMENT_LIMITS.maxInstructions) || null;
  const rewardValue = collapse(body.rewardValue ?? body.reward_value).slice(0, CONSIGNMENT_LIMITS.maxRewardValue) || null;
  const rawPoints = body.rewardPoints ?? body.reward_points;
  const rewardPoints = rawPoints === undefined || rawPoints === null || rawPoints === ''
    ? 0
    : asInt(rawPoints);
  if (rewardPoints === null || rewardPoints < -100000 || rewardPoints > 100000) {
    return { ok: false, error: 'Points must be a whole number between -100000 and 100000.' };
  }

  const image = urlOrNull(body.imageUrl ?? body.image_url);
  if (!image.ok) return { ok: false, error: `Image: ${image.error}` };
  const document = urlOrNull(body.documentUrl ?? body.document_url);
  if (!document.ok) return { ok: false, error: `Document: ${document.error}` };

  const notes = multiline(body.organizerNotes ?? body.organizer_notes).slice(0, CONSIGNMENT_LIMITS.maxNotes) || null;
  const requirements = multiline(body.fulfilmentRequirements ?? body.fulfilment_requirements)
    .slice(0, CONSIGNMENT_LIMITS.maxInstructions) || null;

  const rawPolicy = String(body.claimPolicy ?? body.claim_policy ?? 'claim').trim().toLowerCase();
  const claimPolicy: ClaimPolicy = rawPolicy === 'none' || rawPolicy === 'verify' ? rawPolicy : 'claim';

  const rawExpiry = collapse(body.expiresAt ?? body.expires_at);
  const expiresAt = rawExpiry && /^\d{4}-\d{2}-\d{2}/.test(rawExpiry) ? rawExpiry.slice(0, 32) : null;

  return {
    ok: true,
    value: {
      title,
      description,
      category,
      categoryLabel: category === 'custom' && customLabel ? customLabel : null,
      instructions,
      rewardValue,
      rewardPoints,
      imageUrl: image.value,
      documentUrl: document.value,
      claimPolicy,
      fulfilmentRequirements: requirements,
      expiresAt,
      visibility: normaliseVisibility(body.visibility, options.defaultVisibility ?? DEFAULT_VISIBILITY),
      revealAudience: normaliseAudience(body.revealAudience ?? body.reveal_audience,
        options.defaultAudience ?? DEFAULT_AUDIENCE),
      organizerNotes: notes,
    },
  };
};

// ---------------------------------------------------------------------------
// Bulk request
// ---------------------------------------------------------------------------

export interface BulkDefinition extends ParsedConsignment {
  quantity: number;
  /** Stable, human-readable key used in the preview table and the audit trail. */
  sourceKey: string;
}

export interface ParsedBulkRequest {
  definitions: BulkDefinition[];
  mode: BulkMode;
  replaceExisting: boolean;
  /** Explicit target numbers, or empty to mean "every free number". */
  numbers: number[];
  defaultVisibility: ConsignmentVisibility;
  defaultAudience: RevealAudience;
}

export const parseBulkRequest = (
  body: Record<string, unknown>,
  options: { defaultVisibility?: ConsignmentVisibility; defaultAudience?: RevealAudience } = {},
): ParseResult<ParsedBulkRequest> => {
  const raw = Array.isArray(body.definitions) ? body.definitions : [];
  if (!raw.length) return { ok: false, error: 'Add at least one consignment to distribute.' };
  if (raw.length > CONSIGNMENT_LIMITS.maxDefinitions) {
    return { ok: false, error: `A bulk run can hold at most ${CONSIGNMENT_LIMITS.maxDefinitions} consignments.` };
  }

  const definitions: BulkDefinition[] = [];
  let total = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const entry = raw[index];
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: `Consignment ${index + 1} is not readable.` };
    }
    const record = entry as Record<string, unknown>;
    const parsed = parseConsignment(record, options);
    if (!parsed.ok) {
      return { ok: false, error: `Consignment ${index + 1}: ${parsed.error}` };
    }
    const quantity = asInt(record.quantity ?? 1);
    if (quantity === null || quantity < 1 || quantity > CONSIGNMENT_LIMITS.maxQuantity) {
      return { ok: false, error: `Consignment ${index + 1} needs a whole quantity of at least 1.` };
    }
    total += quantity;
    if (total > CONSIGNMENT_LIMITS.maxNumber) {
      return { ok: false, error: `The quantities add up to more than ${CONSIGNMENT_LIMITS.maxNumber} numbers.` };
    }
    definitions.push({
      ...parsed.value,
      quantity,
      sourceKey: collapse(record.sourceKey ?? record.source_key).slice(0, 60) || `c${index + 1}`,
    });
  }

  const mode: BulkMode = String(body.mode ?? 'random').toLowerCase() === 'controlled' ? 'controlled' : 'random';
  const replaceExisting = body.replaceExisting === true || body.replace_existing === true;

  const numbers: number[] = [];
  if (Array.isArray(body.numbers)) {
    const seen = new Set<number>();
    for (const value of body.numbers) {
      const number = asInt(value);
      if (number === null || number < 1 || number > CONSIGNMENT_LIMITS.maxNumber) {
        return { ok: false, error: 'Target numbers must be whole numbers between 1 and 2000.' };
      }
      if (seen.has(number)) return { ok: false, error: `Number ${number} is listed twice.` };
      seen.add(number);
      numbers.push(number);
    }
  }

  return {
    ok: true,
    value: {
      definitions,
      mode,
      replaceExisting,
      numbers,
      defaultVisibility: options.defaultVisibility ?? DEFAULT_VISIBILITY,
      defaultAudience: options.defaultAudience ?? DEFAULT_AUDIENCE,
    },
  };
};

// ---------------------------------------------------------------------------
// Distribution (CSPRNG only)
// ---------------------------------------------------------------------------

export interface AllocationEntry {
  number: number;
  definitionIndex: number;
  sourceKey: string;
}

/**
 * Fisher–Yates over the target numbers, driven by the platform CSPRNG. The
 * shuffle is the only randomness in a bulk run: quantities and the assignment
 * order are fixed, so a plan is fully described by (definitions, numbers, seed).
 */
export const shuffleWithCsp = <T>(items: T[], source?: (target: Uint32Array) => void): T[] => {
  const out = [...items];
  for (let index = out.length - 1; index > 0; index -= 1) {
    const swap = uniformIndex(index + 1, source);
    const held = out[index];
    out[index] = out[swap];
    out[swap] = held;
  }
  return out;
};

/**
 * Distributes definitions across numbers.
 *
 * - `random`      — the target numbers are shuffled, then filled in definition order.
 * - `controlled`  — the numbers keep their order and are filled in definition order,
 *                   so the organizer decides "these first, then those".
 *
 * Returns an allocation that uses exactly `sum(quantity)` numbers, or a refusal
 * when there are not enough targets. It never invents a number.
 */
export const allocateConsignments = (
  definitions: Array<Pick<BulkDefinition, 'quantity' | 'sourceKey'>>,
  numbers: number[],
  mode: BulkMode,
  source?: (target: Uint32Array) => void,
): ParseResult<AllocationEntry[]> => {
  const required = definitions.reduce((sum, entry) => sum + entry.quantity, 0);
  const unique = [...new Set(numbers.map((value) => Math.floor(Number(value))))]
    .filter((value) => Number.isFinite(value) && value >= 1);
  if (!required) return { ok: false, error: 'Nothing to distribute — every quantity is zero.' };
  if (unique.length < required) {
    return {
      ok: false,
      error: `These quantities need ${required} numbers but only ${unique.length} are free. Lower a quantity or add numbers.`,
    };
  }

  const ordered = mode === 'random' ? shuffleWithCsp(unique, source) : [...unique].sort((a, b) => a - b);
  const allocation: AllocationEntry[] = [];
  let cursor = 0;
  definitions.forEach((definition, definitionIndex) => {
    for (let count = 0; count < definition.quantity; count += 1) {
      allocation.push({
        number: ordered[cursor],
        definitionIndex,
        sourceKey: definition.sourceKey,
      });
      cursor += 1;
    }
  });
  return { ok: true, value: allocation.sort((a, b) => a.number - b.number) };
};

/** A hex seed kept for the audit trail. Never used to choose a drawn number. */
export const randomSeed = (): string => {
  const buffer = new Uint8Array(16);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

// ---------------------------------------------------------------------------
// Coverage (the publication gate, spec §13.1 + §9.1 step 7)
// ---------------------------------------------------------------------------

export interface CoverageReport {
  total: number;
  assigned: number;
  missing: number;
  complete: boolean;
  /** True when the game's own rule makes a complete board mandatory. */
  required: boolean;
  /** True when publishing/starting must be refused right now. */
  blocking: boolean;
}

export const coverageReport = (total: number, assigned: number, required: boolean): CoverageReport => {
  const whole = Math.max(0, Math.floor(Number(total) || 0));
  const covered = Math.max(0, Math.min(whole, Math.floor(Number(assigned) || 0)));
  const complete = whole > 0 && covered >= whole;
  return {
    total: whole,
    assigned: covered,
    missing: Math.max(0, whole - covered),
    complete,
    required: Boolean(required),
    blocking: Boolean(required) && !complete,
  };
};

// ---------------------------------------------------------------------------
// Visibility projection (spec §2.2)
// ---------------------------------------------------------------------------

export type Viewer = { role: 'organizer' } | { role: 'team'; teamId: number };

export interface VisibilityRule {
  visibility: ConsignmentVisibility;
  revealAudience: RevealAudience;
}

/**
 * Decides whether a consignment may be serialised at all for this viewer.
 *
 * `drawnByTeamId` is the team that validly drew the number (null when the
 * number is still in the pool). This is the single authority for mixed
 * visibility: every payload — organizer preview, team poll, spin response —
 * goes through this function or through `projectForViewer` below.
 */
export const mayReveal = (
  rule: VisibilityRule,
  context: { drawnByTeamId: number | null },
  viewer: Viewer,
): boolean => {
  if (viewer.role === 'organizer') return true;
  if (rule.visibility === 'public') return true;
  if (rule.visibility === 'organizer') return false;
  // hidden until drawing
  if (context.drawnByTeamId === null) return false;
  if (rule.revealAudience === 'organizer') return false;
  if (rule.revealAudience === 'everyone') return true;
  return Number(context.drawnByTeamId) === Number(viewer.teamId);
};

/** The consignment shape a viewer is allowed to receive. */
export interface ConsignmentView {
  number: number;
  title: string;
  category: ConsignmentCategory;
  categoryLabel: string;
  description: string | null;
  instructions: string | null;
  rewardValue: string | null;
  rewardPoints: number;
  imageUrl: string | null;
  documentUrl: string | null;
  claimPolicy: ClaimPolicy;
  fulfilmentRequirements: string | null;
  expiresAt: string | null;
  visibility: ConsignmentVisibility;
  revealAudience: RevealAudience;
  drawnByTeamId: number | null;
  drawnByTeamName: string | null;
  /** True when the number has already been drawn (an awarded outcome). */
  awarded: boolean;
}

/** What an organizer sees, including what teams never see. */
export interface OrganizerConsignmentView extends ConsignmentView {
  id: number;
  assignmentMethod: AssignmentMethod;
  batchId: string | null;
  organizerNotes: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export const toConsignmentView = (
  row: {
    number: number;
    title: string;
    category: string;
    category_label: string | null;
    description: string | null;
    instructions: string | null;
    reward_value: string | null;
    reward_points: number;
    image_url: string | null;
    document_url: string | null;
    claim_policy: string;
    fulfilment_requirements: string | null;
    expires_at: string | null;
    visibility: string;
    reveal_audience: string;
  },
  context: { drawnByTeamId: number | null; drawnByTeamName: string | null },
): ConsignmentView => ({
  number: Number(row.number),
  title: row.title,
  category: row.category as ConsignmentCategory,
  categoryLabel: categoryLabel(row.category, row.category_label),
  description: row.description,
  instructions: row.instructions,
  rewardValue: row.reward_value,
  rewardPoints: Number(row.reward_points || 0),
  imageUrl: row.image_url,
  documentUrl: row.document_url,
  claimPolicy: (row.claim_policy === 'none' || row.claim_policy === 'verify'
    ? row.claim_policy : 'claim') as ClaimPolicy,
  fulfilmentRequirements: row.fulfilment_requirements,
  expiresAt: row.expires_at,
  visibility: normaliseVisibility(row.visibility),
  revealAudience: normaliseAudience(row.reveal_audience),
  drawnByTeamId: context.drawnByTeamId,
  drawnByTeamName: context.drawnByTeamName,
  awarded: context.drawnByTeamId !== null,
});

/**
 * The team/preview projection: filter, split and cap.
 *
 * `upcoming` holds public consignments on numbers not yet drawn (visible before
 * drawing by definition). `revealed` holds what this viewer is allowed to see
 * on numbers already drawn. Anything else is simply absent from the payload —
 * there is no "hidden but present" field to inspect in the page source.
 */
export const projectForViewer = (
  rows: Array<Parameters<typeof toConsignmentView>[0] & {
    drawn_by_team_id?: number | null;
    drawn_by_team_name?: string | null;
  }>,
  viewer: Viewer,
): { revealed: ConsignmentView[]; upcoming: ConsignmentView[]; capped: boolean } => {
  const revealed: ConsignmentView[] = [];
  const upcoming: ConsignmentView[] = [];
  for (const row of rows) {
    const drawnByTeamId = row.drawn_by_team_id === undefined || row.drawn_by_team_id === null
      ? null : Number(row.drawn_by_team_id);
    const context = { drawnByTeamId, drawnByTeamName: row.drawn_by_team_name ?? null };
    if (!mayReveal({ visibility: normaliseVisibility(row.visibility), revealAudience: normaliseAudience(row.reveal_audience) },
      context, viewer)) {
      continue;
    }
    const view = toConsignmentView(row, context);
    if (drawnByTeamId === null) upcoming.push(view);
    else revealed.push(view);
  }
  revealed.sort((a, b) => a.number - b.number);
  upcoming.sort((a, b) => a.number - b.number);
  const capped = upcoming.length > CONSIGNMENT_LIMITS.maxPublicPreview;
  return {
    revealed,
    upcoming: capped ? upcoming.slice(0, CONSIGNMENT_LIMITS.maxPublicPreview) : upcoming,
    capped,
  };
};
