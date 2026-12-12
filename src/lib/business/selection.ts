/**
 * CodeRx Business Solutions — the shared selection model.
 *
 * ONE model, used by both experiences the brief names:
 *
 *   · the Quick Selection panel (add, change quantity, remove, review)
 *   · the Setup Studio (choose a business type, assemble a whole setup)
 *
 * They are not two carts. The Studio is the cart with a business type and a
 * configuration attached, so a line added in either place is the same line, and
 * a customer can start in the Studio and finish in the panel without anything
 * being moved between systems.
 *
 * What a selection is NOT
 * -----------------------
 * A selection is a plan. It is **not** an order, an invoice, a payment or a
 * quotation. There is no checkout, no payment field, and no server object is
 * created because something was selected. The only thing that ever leaves this
 * model is an enquiry, and only when a customer explicitly asks for one.
 *
 * Everything here is pure: no React, no `localStorage`, no `fetch`. That is
 * deliberate — the merge rules in particular are the kind of logic where a bug
 * silently loses a customer's work, so they are testable directly against a
 * table of cases rather than inferred from a rendered screen.
 */

/** Bump when the stored shape changes incompatibly. A mismatch discards, cleanly. */
export const DRAFT_VERSION = 1;

/** The storage key, prefixed per the platform convention (`crx.business.*`). */
export const DRAFT_STORAGE_KEY = 'crx.business.draft.v1';

export type SelectionKind = 'product' | 'service' | 'package';

/**
 * One line in the selection.
 *
 * `quantity` is an integer ≥ 1. There is no zero-quantity line: removing an item
 * is `removeLine`, so "0" can never linger as a ghost in a quotation.
 */
export interface SelectionLine {
  /** Stable identity: the catalogue's opaque public id. Never a sequential id. */
  publicId: string;
  kind: SelectionKind;
  /** Snapshot of the name at the time of selection, for offline display. */
  name: string;
  quantity: number;
  /** Chosen options, keyed by configuration step key. Free-form but versioned. */
  choices: Record<string, string | string[]>;
  /** Customer's own note about this line. */
  note: string;
  /** Which business type this line was added under, when one was chosen. */
  businessType?: string;
  /** ISO timestamp, for "most recently added" ordering and for merge reports. */
  addedAt: string;
}

/** A step answer in the Studio. */
export interface StudioAnswers {
  businessType: string | null;
  /** Free-text requirements the customer gave, keyed by question id. */
  requirements: Record<string, string>;
}

export interface SelectionState {
  version: number;
  lines: SelectionLine[];
  /** Setup-level note, separate from per-line notes. */
  note: string;
  studio: StudioAnswers;
  /** Bumped on every change, so sync can tell "local is newer". */
  updatedAt: string;
}

/** A brand-new, empty selection. */
export const emptySelection = (now: Date = new Date()): SelectionState => ({
  version: DRAFT_VERSION,
  lines: [],
  note: '',
  studio: { businessType: null, requirements: {} },
  updatedAt: now.toISOString(),
});

// ---------------------------------------------------------------------------
// Validation of an untrusted stored shape
// ---------------------------------------------------------------------------

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

/**
 * Read a stored selection defensively.
 *
 * Returns `null` when the value is not a selection this build understands — a
 * different version, a corrupted string, a shape from an older release. The
 * caller then starts fresh **without throwing**, which is what "a version
 * mismatch discards cleanly" has to mean in practice: a customer opening the site
 * after a deploy must never see a crash where their list was.
 */
export const parseSelection = (raw: unknown): SelectionState | null => {
  if (!raw) return null;
  let value: any = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { return null; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.version !== DRAFT_VERSION) return null;
  if (!Array.isArray(value.lines)) return null;

  const lines: SelectionLine[] = [];
  for (const entry of value.lines) {
    if (!entry || typeof entry !== 'object') continue;
    const publicId = typeof entry.publicId === 'string' ? entry.publicId.trim() : '';
    if (!publicId) continue;
    const kind: SelectionKind = ['product', 'service', 'package'].includes(entry.kind) ? entry.kind : 'product';
    const quantity = Number(entry.quantity);
    if (!Number.isFinite(quantity) || quantity < 1) continue;
    // Clamped, not silently discarded: a stored 2.7 becomes 3, and the customer
    // keeps their line. Only a genuinely meaningless quantity is dropped.
    const safeQuantity = Math.min(Math.max(Math.round(quantity), 1), 999);

    const choices: Record<string, string | string[]> = {};
    if (entry.choices && typeof entry.choices === 'object' && !Array.isArray(entry.choices)) {
      for (const [key, value2] of Object.entries(entry.choices)) {
        if (typeof value2 === 'string' || isStringArray(value2)) choices[key] = value2 as string | string[];
      }
    }

    lines.push({
      publicId,
      kind,
      name: typeof entry.name === 'string' ? entry.name.slice(0, 300) : publicId,
      quantity: safeQuantity,
      choices,
      note: typeof entry.note === 'string' ? entry.note.slice(0, 2000) : '',
      businessType: typeof entry.businessType === 'string' ? entry.businessType : undefined,
      addedAt: typeof entry.addedAt === 'string' && entry.addedAt ? entry.addedAt : new Date(0).toISOString(),
    });
  }

  const studio = value.studio && typeof value.studio === 'object' ? value.studio : {};
  const requirements: Record<string, string> = {};
  if (studio.requirements && typeof studio.requirements === 'object' && !Array.isArray(studio.requirements)) {
    for (const [key, answer] of Object.entries(studio.requirements)) {
      if (typeof answer === 'string') requirements[key] = answer.slice(0, 2000);
    }
  }

  return {
    version: DRAFT_VERSION,
    lines,
    note: typeof value.note === 'string' ? value.note.slice(0, 4000) : '',
    studio: {
      businessType: typeof studio.businessType === 'string' ? studio.businessType : null,
      requirements,
    },
    updatedAt: typeof value.updatedAt === 'string' && value.updatedAt ? value.updatedAt : new Date(0).toISOString(),
  };
};

// ---------------------------------------------------------------------------
// Line operations — every one returns a NEW state, so React sees a new reference
// ---------------------------------------------------------------------------

const touch = (state: SelectionState, lines: SelectionLine[], note = state.note, studio = state.studio, now = new Date()): SelectionState => ({
  ...state,
  lines,
  note,
  studio,
  updatedAt: now.toISOString(),
});

/** Add an item, or raise the quantity of the line already holding it. */
export const addLine = (
  state: SelectionState,
  input: { publicId: string; kind: SelectionKind; name: string; quantity?: number; choices?: SelectionLine['choices']; businessType?: string },
  now: Date = new Date(),
): SelectionState => {
  const quantity = Math.min(Math.max(Math.round(Number(input.quantity) || 1), 1), 999);
  const existing = state.lines.findIndex((line) => line.publicId === input.publicId);

  if (existing >= 0) {
    // Adding the same product twice raises the quantity. It does not create a
    // second line — that is the duplicate this model prevents by construction.
    const lines = state.lines.map((line, index) =>
      index === existing
        ? {
          ...line,
          quantity: Math.min(line.quantity + quantity, 999),
          // Existing choices win: re-adding a product must not wipe a
          // configuration the customer already made.
          choices: { ...input.choices, ...line.choices },
        }
        : line,
    );
    return touch(state, lines, state.note, state.studio, now);
  }

  const line: SelectionLine = {
    publicId: input.publicId,
    kind: input.kind,
    name: input.name,
    quantity,
    choices: input.choices ? { ...input.choices } : {},
    note: '',
    businessType: input.businessType,
    addedAt: now.toISOString(),
  };
  return touch(state, [...state.lines, line], state.note, state.studio, now);
};

/** Set an exact quantity. Below 1 removes the line — there is no zero line. */
export const setQuantity = (
  state: SelectionState,
  publicId: string,
  quantity: number,
  now: Date = new Date(),
): SelectionState => {
  const safe = Math.round(Number(quantity));
  if (!Number.isFinite(safe)) return state;
  if (safe < 1) return removeLine(state, publicId, now);
  const capped = Math.min(safe, 999);
  return touch(
    state,
    state.lines.map((line) => (line.publicId === publicId ? { ...line, quantity: capped } : line)),
    state.note,
    state.studio,
    now,
  );
};

export const removeLine = (state: SelectionState, publicId: string, now: Date = new Date()): SelectionState =>
  touch(state, state.lines.filter((line) => line.publicId !== publicId), state.note, state.studio, now);

export const setLineNote = (state: SelectionState, publicId: string, note: string, now: Date = new Date()): SelectionState =>
  touch(
    state,
    state.lines.map((line) => (line.publicId === publicId ? { ...line, note: note.slice(0, 2000) } : line)),
    state.note,
    state.studio,
    now,
  );

export const setLineChoice = (
  state: SelectionState,
  publicId: string,
  key: string,
  value: string | string[],
  now: Date = new Date(),
): SelectionState =>
  touch(
    state,
    state.lines.map((line) =>
      line.publicId === publicId ? { ...line, choices: { ...line.choices, [key]: value } } : line),
    state.note,
    state.studio,
    now,
  );

export const setNote = (state: SelectionState, note: string, now: Date = new Date()): SelectionState =>
  touch(state, state.lines, note.slice(0, 4000), state.studio, now);

export const setStudioBusinessType = (
  state: SelectionState,
  businessType: string | null,
  now: Date = new Date(),
): SelectionState =>
  touch(state, state.lines, state.note, { ...state.studio, businessType }, now);

export const setStudioRequirement = (
  state: SelectionState,
  key: string,
  answer: string,
  now: Date = new Date(),
): SelectionState =>
  touch(state, state.lines, state.note, {
    ...state.studio,
    requirements: { ...state.studio.requirements, [key]: answer.slice(0, 2000) },
  }, now);

export const clearSelection = (now: Date = new Date()): SelectionState => emptySelection(now);

/** Total units, which is what a summary counts ("7 items, 9 units"). */
/**
 * The line kind for a catalogue category.
 *
 * One answer, in the model, so every place that adds a product files it the same
 * way. It existed three times as an inline ternary and two of the three quietly
 * dropped packages — a package added from the Setup Studio was stored as a
 * `product`, which changes how the selection is described and quoted.
 */
export const kindForCategory = (categoryId: string | null | undefined): SelectionKind =>
  categoryId === 'services' ? 'service'
    : categoryId === 'packages' ? 'package'
      : 'product';

export const totalUnits = (state: SelectionState): number =>
  state.lines.reduce((sum, line) => sum + line.quantity, 0);

export const isEmpty = (state: SelectionState): boolean => state.lines.length === 0;

// ---------------------------------------------------------------------------
// Merge — guest selection + registered selection
// ---------------------------------------------------------------------------

export interface MergeConflict {
  publicId: string;
  name: string;
  /** What each side held. Shown to the customer to resolve, never auto-picked. */
  guestQuantity: number;
  accountQuantity: number;
  /** The equipment choice that differed, when the clash is about configuration. */
  choiceKey?: string;
  guestChoice?: string | string[];
  accountChoice?: string | string[];
  /** Both notes, when both sides wrote one and they differ. */
  guestNote?: string;
  accountNote?: string;
}

export interface MergeResult {
  state: SelectionState;
  /** Lines only one side had. Nothing is lost by merging; these are simply added. */
  onlyGuest: string[];
  onlyAccount: string[];
  /** Differences a human has to settle. */
  conflicts: MergeConflict[];
  /** True when there was nothing to reconcile — the safe, common case. */
  clean: boolean;
}

/**
 * Merge a guest selection into an account selection.
 *
 * The rules, and the reasoning for each:
 *
 *   · **Quantities combine by `max`, never by sum.** A customer who added three
 *     tills on their phone and three on their laptop almost always meant three.
 *     Summing produces six and looks like a system that does not trust them.
 *     `SYSTEM_ARCHITECTURE.md` and the roadmap both specify `max`.
 *   · **No duplicates.** Identity is `publicId`; the merged state has one line
 *     per product, so a quotation can never list the same item twice.
 *   · **Notes concatenate, they never overwrite.** Both notes survive, joined,
 *     because a note is the customer's own words and dropping one is silent data
 *     loss.
 *   · **Configuration choices are preserved where they agree.** Where they
 *     *disagree*, the merge does not pick a winner: it records a conflict and
 *     keeps the guest's choice provisionally, because the guest is the one
 *     holding the device right now.
 *   · **No last-write-wins anywhere.** The whole state is never taken from one
 *     side wholesale.
 *
 * `now` is injected so the result is deterministic in tests.
 */
export const mergeSelections = (
  guest: SelectionState,
  account: SelectionState,
  now: Date = new Date(),
): MergeResult => {
  const byId = new Map<string, SelectionLine>();
  for (const line of account.lines) byId.set(line.publicId, line);

  const onlyGuest: string[] = [];
  const onlyAccount: string[] = [];
  const conflicts: MergeConflict[] = [];

  for (const line of account.lines) {
    if (!guest.lines.some((entry) => entry.publicId === line.publicId)) onlyAccount.push(line.publicId);
  }

  const merged: SelectionLine[] = [];

  for (const guestLine of guest.lines) {
    const accountLine = byId.get(guestLine.publicId);
    if (!accountLine) {
      // Only the guest had it: keep it exactly as it was.
      onlyGuest.push(guestLine.publicId);
      merged.push(guestLine);
      continue;
    }

    const quantity = Math.max(guestLine.quantity, accountLine.quantity);

    // Choices: union where they agree, conflict where they do not.
    const choiceKeys = new Set([...Object.keys(accountLine.choices), ...Object.keys(guestLine.choices)]);
    const choices: Record<string, string | string[]> = {};
    let conflicted = false;
    for (const key of choiceKeys) {
      const guestChoice = guestLine.choices[key];
      const accountChoice = accountLine.choices[key];
      if (guestChoice === undefined) { choices[key] = accountChoice; continue; }
      if (accountChoice === undefined) { choices[key] = guestChoice; continue; }
      const same = Array.isArray(guestChoice) && Array.isArray(accountChoice)
        ? guestChoice.length === accountChoice.length && guestChoice.every((value) => accountChoice.includes(value))
        : guestChoice === accountChoice;
      if (same) { choices[key] = guestChoice; continue; }
      conflicted = true;
      conflicts.push({
        publicId: guestLine.publicId,
        name: guestLine.name,
        guestQuantity: guestLine.quantity,
        accountQuantity: accountLine.quantity,
        choiceKey: key,
        guestChoice,
        accountChoice,
      });
      // Held provisionally, surfaced for resolution. Not silently chosen.
      choices[key] = guestChoice;
    }

    // Notes: concatenated, both preserved.
    const notes = [accountLine.note, guestLine.note].map((value) => value.trim()).filter(Boolean);
    const uniqueNotes = [...new Set(notes)];
    const note = uniqueNotes.join(' · ');
    if (uniqueNotes.length > 1) {
      conflicts.push({
        publicId: guestLine.publicId,
        name: guestLine.name,
        guestQuantity: guestLine.quantity,
        accountQuantity: accountLine.quantity,
        guestNote: guestLine.note.trim() || undefined,
        accountNote: accountLine.note.trim() || undefined,
      });
    }

    if (!conflicted && guestLine.quantity !== accountLine.quantity) {
      // A quantity difference is itself worth telling the customer about, since
      // `max` quietly took the larger. They can lower it; they cannot unknow it.
      conflicts.push({
        publicId: guestLine.publicId,
        name: guestLine.name,
        guestQuantity: guestLine.quantity,
        accountQuantity: accountLine.quantity,
      });
    }

    merged.push({
      ...accountLine,
      quantity,
      choices,
      note,
      // The earlier of the two, so "added" ordering stays stable across a merge.
      addedAt: accountLine.addedAt < guestLine.addedAt ? accountLine.addedAt : guestLine.addedAt,
    });
    byId.delete(guestLine.publicId);
  }

  // Anything the account had that the guest did not.
  for (const leftover of byId.values()) merged.push(leftover);

  // Setup-level note: both, in order, as they were written.
  const notes = [account.note.trim(), guest.note.trim()].filter(Boolean);
  const note = [...new Set(notes)].join('\n\n');

  // Business type: the account's if it has one, otherwise the guest's. Never
  // invented, and never a business type the customer did not choose.
  const businessType = account.studio.businessType || guest.studio.businessType;

  // Requirements: account wins per key (it is the durable side), guest fills gaps.
  const requirements = { ...guest.studio.requirements, ...account.studio.requirements };

  return {
    state: {
      version: DRAFT_VERSION,
      lines: merged,
      note,
      studio: { businessType, requirements },
      updatedAt: now.toISOString(),
    },
    onlyGuest,
    onlyAccount,
    conflicts,
    // "Clean" means *nothing needs a human's decision*. A line only one side had
    // is not a decision — it is simply added, and it is reported separately as
    // information. Only a genuine conflict makes a merge unclean.
    clean: conflicts.length === 0,
  };
};

/**
 * Strip everything that must never be persisted.
 *
 * The roadmap's acceptance criterion is explicit: a restored draft carries **no
 * prices**. A price is a server fact with a confirmation timestamp attached; a
 * stale copy in `localStorage` would let a customer believe an expired price.
 * This function exists so that guarantee is enforced at the boundary rather than
 * remembered by every caller.
 */
export const toStorableSelection = (state: SelectionState): SelectionState => ({
  version: DRAFT_VERSION,
  lines: state.lines.map((line) => ({
    publicId: line.publicId,
    kind: line.kind,
    name: line.name,
    quantity: line.quantity,
    choices: { ...line.choices },
    note: line.note,
    businessType: line.businessType,
    addedAt: line.addedAt,
  })),
  note: state.note,
  studio: {
    businessType: state.studio.businessType,
    requirements: { ...state.studio.requirements },
  },
  updatedAt: state.updatedAt,
});
