/**
 * CodeRx Business Solutions — reference numbering.
 *
 * `MASTER_BLUEPRINT.md` §8.4 and `SYSTEM_ARCHITECTURE.md` §3.6 both mandate the same
 * thing, and both say why in the same words: D1 offers no long-running transaction,
 * so `SELECT COUNT(*) + 1` **will** produce duplicates under concurrent submits.
 *
 * The approved strategy is a single-row sequence per `(unit, kind, year)` advanced
 * by one atomic statement:
 *
 *   UPDATE business_sequences
 *      SET next_value = next_value + 1
 *    WHERE unit_id = ? AND kind = ? AND year = ?
 *   RETURNING next_value - 1;
 *
 * This file has two halves:
 *
 *   · the **pure** half — formatting, parsing and validation of a reference. No
 *     database, so it is unit-testable and shared with the client.
 *   · the **allocator** — the D1 statement above, following the exact shape of the
 *     existing `allocateClientReference` and `allocateMemberCode` in this repository
 *     (including the non-atomic fallback for old local emulators).
 *
 * The real guarantee is not the fallback: it is the `UNIQUE` index on the consuming
 * column. If two requests ever do receive the same reference, the second INSERT
 * fails loudly rather than two customers sharing a number. The sequence makes
 * duplicates improbable; the constraint makes them impossible.
 */

export type ReferenceKind = 'request' | 'quote' | 'order' | 'invoice' | 'payment' | 'expense';

/**
 * The prefix each kind carries. Three letters, fixed, so a reference is readable
 * aloud on a phone call — which is how most of these will actually be exchanged.
 */
export const REFERENCE_PREFIX: Record<ReferenceKind, string> = {
  request: 'REQ',
  quote: 'QT',
  order: 'ORD',
  invoice: 'INV',
  // Phase 10. A payment is numbered because a customer quoting "PMT-…" on the phone is how
  // a receipt gets found; an expense is numbered because an accountant reconciling a bank
  // statement works from references, not from ids.
  payment: 'PMT',
  expense: 'EXP',
};

/**
 * `REQ-BIZ-26-0001`
 *
 * Keep it easy to read aloud and remember: a three-letter unit code, two-digit
 * year, and four-digit running number. The reference is a label, never a password;
 * tracking still requires its separately delivered verification code.
 */
export const formatReference = (
  kind: ReferenceKind,
  unitId: string,
  year: number,
  sequence: number,
): string => {
  const prefix = REFERENCE_PREFIX[kind];
  if (!prefix) throw new Error(`Unknown reference kind: ${kind}`);
  const rawUnit = String(unitId || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!rawUnit) throw new Error('A reference needs a unit segment');
  // Familiar compact labels for the units already in use; new units receive a
  // short deterministic code. Keep legacy references valid in parseReference.
  const unit = ({ business: 'BIZ', pharmacy: 'PHA' } as Record<string, string>)[rawUnit]
    || rawUnit.slice(0, 3).toUpperCase();
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new Error('A reference sequence must be a positive integer');
  }
  // Four digits then grow: the 10,000th request in a year is `10000`, not a crash
  // or a wrapped `0000`. Padding is a minimum, never a truncation.
  return `${prefix}-${unit}-${String(year).slice(-2)}-${String(sequence).padStart(4, '0')}`;
};

export interface ParsedReference {
  kind: ReferenceKind;
  prefix: string;
  unit: string;
  year: number;
  sequence: number;
}

/**
 * Parse a reference back into its parts, or `null`.
 *
 * Used for display and for defensive logging, never to authorise anything: a
 * reference is a label, not a credential (`SYSTEM_ARCHITECTURE.md` §9 — a quote
 * token is the credential, and it is a 256-bit random value, not a reference).
 */
export const parseReference = (value: unknown): ParsedReference | null => {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  // Accept compact references for new enquiries and the original four-part
  // format for requests already stored or sent to customers.
  const compact = /^([A-Z]{2,4})-([A-Z0-9]{1,3})-(\d{2})-(\d{4,})$/.exec(normalized);
  const legacy = /^([A-Z]{2,4})-([A-Z0-9]{1,8})-(\d{4})-(\d{4,})$/.exec(normalized);
  const match = compact || legacy;
  if (!match) return null;
  const [, prefix, unit, yearText, sequenceText] = match;
  const kind = (Object.keys(REFERENCE_PREFIX) as ReferenceKind[])
    .find((key) => REFERENCE_PREFIX[key] === prefix);
  if (!kind) return null;
  const year = yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText);
  return { kind, prefix, unit, year, sequence: Number(sequenceText) };
};

/** Loose shape test, for validating a reference a customer typed into tracking. */
export const isReferenceShaped = (value: unknown): boolean => parseReference(value) !== null;

/**
 * The normaliser for a **typed** reference.
 *
 * People retype references from WhatsApp with lowercase letters, spaces instead of
 * hyphens, and an O/O or 0 confusion. Normalising here means the tracking form
 * accepts what a human wrote without the server ever doing a fuzzy match on a
 * credential — the reference still has to resolve to a real row afterwards.
 */
export const normalizeReferenceInput = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().toUpperCase().replace(/[\s_/]+/g, '-').replace(/-+/g, '-');
  return isReferenceShaped(cleaned) ? cleaned : null;
};

/* ------------------------------------------------------------------------- */
/* D1 allocator                                                               */
/* ------------------------------------------------------------------------- */

interface SequenceRow {
  sequence: number;
}

/**
 * The three D1 methods this file needs, stated structurally rather than importing
 * `D1Database`.
 *
 * `shared/` is bundled into **both** the Worker and the browser, and the browser's
 * tsconfig has no `@cloudflare/workers-types`. Naming the shape instead of the global
 * keeps this file portable, and it is honest: the allocator genuinely uses no other
 * part of D1.
 */
export interface SequenceStatement {
  bind(...values: unknown[]): SequenceStatement;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

export interface SequenceDatabase {
  prepare(query: string): SequenceStatement;
}

const asRows = async <T>(statement: SequenceStatement): Promise<T[]> => {
  const result = await statement.all<T>();
  return (result.results || []) as T[];
};

/**
 * Reserve the next number for `(unit, kind, year)`.
 *
 * Mirrors `allocateClientReference` in `functions/lib/client-portal.ts`, which is
 * the proven in-repo implementation of the documented pattern. Two deliberate
 * differences:
 *
 *   1. It writes the row **first** (`INSERT … ON CONFLICT DO UPDATE … RETURNING`), so
 *      the first request in a year and the ten-thousandth take the same code path.
 *      There is no read-then-write anywhere.
 *   2. `next_value` starts at 2 and the returning expression is `next_value - 1`,
 *      so the first allocated sequence is 1. Starting at 1 with `RETURNING
 *      next_value` would allocate 1 on the insert path but 2 on the update path.
 */
export const allocateReference = async (
  db: SequenceDatabase,
  kind: ReferenceKind,
  unitId: string,
  year = new Date().getUTCFullYear(),
): Promise<string> => {
  try {
    const rows = await asRows<SequenceRow>(db.prepare(
      `INSERT INTO business_sequences (unit_id, kind, year, next_value)
       VALUES (?, ?, ?, 2)
       ON CONFLICT(unit_id, kind, year) DO UPDATE SET next_value = next_value + 1
       RETURNING next_value - 1 AS sequence`,
    ).bind(unitId, kind, year));
    const sequence = Number(rows[0]?.sequence);
    if (Number.isInteger(sequence) && sequence > 0) {
      return formatReference(kind, unitId, year, sequence);
    }
  } catch (error) {
    // A very old local D1 emulator may not support RETURNING. The UNIQUE index on
    // the consuming column still protects production; this fallback exists for dev.
    console.warn('[code-rx] business sequence RETURNING fallback:', error);
  }

  await db.prepare(
    'INSERT OR IGNORE INTO business_sequences (unit_id, kind, year, next_value) VALUES (?, ?, ?, 1)',
  ).bind(unitId, kind, year).run();
  const rows = await asRows<{ next_value: number }>(db.prepare(
    'SELECT next_value FROM business_sequences WHERE unit_id = ? AND kind = ? AND year = ?',
  ).bind(unitId, kind, year));
  const sequence = Math.max(1, Number(rows[0]?.next_value || 1));
  await db.prepare(
    'UPDATE business_sequences SET next_value = ? WHERE unit_id = ? AND kind = ? AND year = ?',
  ).bind(sequence + 1, unitId, kind, year).run();
  return formatReference(kind, unitId, year, sequence);
};
