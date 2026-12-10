/**
 * CodeRx Business Solutions — the frozen submission snapshot.
 *
 * Brief §4: "If catalogue information later changes, the original request must
 * remain interpretable." That sentence is the whole file.
 *
 * The rule
 * --------
 * A request stores what the customer actually saw and chose, as text and integers,
 * at the moment they submitted it. It does not store a *reference* to a product and
 * re-resolve it later, because re-resolution is exactly how history gets rewritten:
 * rename a product, reprice it, retire it, and last year's request silently becomes
 * a request for something that no longer exists at a price nobody quoted.
 *
 * So each line carries:
 *
 *   · `publicId`      — a durable link back to the catalogue, for staff
 *   · `name`          — the name **as submitted**, so the document still reads right
 *   · `categoryId`    — what kind of thing it was, for grouping and reporting
 *   · `quantity`      — integer
 *   · `choices`       — the configuration the customer chose, frozen
 *   · `note`          — the customer's own words about this line
 *   · `unitPriceMinor`/`priceMinor` — **only where a price was confirmed at
 *     submission**, with the currency, and `priceStatus: 'confirmed'`
 *   · `priceStatus: 'on_request'` where no confirmed price existed, with no price
 *     field at all
 *
 * The absence of a price is a first-class value (`'on_request'`), not a missing key,
 * because "we could not price this" is a real state of the request that the
 * quotation has to answer. An unpriced line is not an error and not a zero.
 *
 * What is deliberately NOT stored
 * -------------------------------
 *   · cost. Never. (Blueprint §8.3: cost lives only in purchase orders.)
 *   · any total. A request has no total, because a request is an enquiry and an
 *     enquiry is not money. The quotation invents the money, later, by a human.
 *   · anything the server did not send. A client cannot invent a line's price by
 *     posting one — see `buildSnapshot`, which takes the price from the *server's*
 *     catalogue row, never from the request body.
 */

export const SNAPSHOT_VERSION = 1;

export type PriceStatus = 'confirmed' | 'on_request';

export interface SnapshotChoiceValue {
  key: string;
  value: string | string[];
}

export interface SnapshotLine {
  publicId: string;
  name: string;
  categoryId: string;
  kind: 'product' | 'service' | 'package';
  quantity: number;
  choices: SnapshotChoiceValue[];
  note: string;
  /** `'confirmed'` only when the server held a confirmed price at submission. */
  priceStatus: PriceStatus;
  /** Present only when `priceStatus === 'confirmed'`. Integer minor units. */
  unitPriceMinor?: number;
  currency?: string;
}

export interface RequestSnapshot {
  version: number;
  currency: string;
  /** The business type the customer chose in the Studio, if any. */
  businessType: string | null;
  /** Free-text requirements answers, exactly as given. */
  requirements: Record<string, string>;
  lines: SnapshotLine[];
  /** Overall note under the customer's own heading, if any. */
  note: string;
  capturedAt: string;
  /**
   * Where the selection came from. `studio` means it was built step by step;
   * `selection` means it was gathered from the catalogue; `mixed` means both.
   * The brief asks for "the source selection or setup" to be recorded.
   */
  source: 'selection' | 'studio' | 'mixed';
}

/** What the catalogue knows about a product at the moment of submission. */
export interface CatalogueFacts {
  publicId: string;
  name: string;
  categoryId: string;
  /** Present **only** when the price was confirmed. Absent otherwise. */
  price?: { minor: number; currency: string } | null;
}

export class SnapshotError extends Error {}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Build a snapshot from what the customer submitted, resolving names and prices
 * against the server's own catalogue facts.
 *
 * This is the one place a customer-submitted line becomes a stored line, and it is
 * deliberately fussy:
 *
 *   · an unknown `publicId` is **refused**, not stored. Storing it would freeze a
 *     line referencing something that never existed, and the quotation builder
 *     could not price or describe it. A retired product is different from a
 *     non-existent one — retired products still resolve, and are stored with their
 *     name, which is exactly what snapshotting is for.
 *   · `quantity` must be a positive integer. Zero is not a line; it is the absence
 *     of one.
 *   · the **price comes from `CatalogueFacts`, never from the submitted body.** A
 *     client posting `unitPriceMinor: 1` gets the server's price or
 *     `'on_request'`; there is no third branch.
 */
export const buildSnapshot = (input: {
  lines: Array<{
    publicId: string;
    quantity: number;
    choices?: Record<string, string | string[]>;
    note?: string;
  }>;
  facts: Map<string, CatalogueFacts>;
  businessType?: string | null;
  requirements?: Record<string, string>;
  note?: string;
  currency?: string;
  /**
   * What the client says the source was. Not trusted for anything but labelling,
   * and even then only to choose between three words.
   */
  sourceHint?: 'selection' | 'studio';
  now?: Date;
}): RequestSnapshot => {
  const currency = input.currency || 'GHS';
  const lines: SnapshotLine[] = [];
  const seen = new Set<string>();

  for (const [index, submitted] of (input.lines || []).entries()) {
    if (!isPlainObject(submitted)) throw new SnapshotError(`Line ${index + 1} is not an item.`);
    const publicId = String(submitted.publicId || '').trim();
    if (!publicId) throw new SnapshotError(`Line ${index + 1} has no product.`);

    const fact = input.facts.get(publicId);
    if (!fact) {
      // Refused rather than dropped: silently dropping is how a customer ends up
      // with a quotation for less than they selected.
      throw new SnapshotError(`One of the selected items is no longer available. Please review your selection.`);
    }

    const quantity = Number(submitted.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      throw new SnapshotError(`Line ${index + 1} has an invalid quantity.`);
    }
    if (seen.has(publicId)) {
      // The selection model already merges duplicates, so a duplicate here means a
      // hand-built payload. Refuse it rather than guessing which quantity is meant.
      throw new SnapshotError(`The same item appears twice. Please review your selection.`);
    }
    seen.add(publicId);

    const choices: SnapshotChoiceValue[] = [];
    if (isPlainObject(submitted.choices)) {
      for (const [key, value] of Object.entries(submitted.choices)) {
        if (typeof value === 'string') {
          if (value.trim()) choices.push({ key, value: value.trim().slice(0, 200) });
        } else if (Array.isArray(value)) {
          const kept = value.filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))
            .map((entry) => entry.trim().slice(0, 200)).slice(0, 20);
          if (kept.length) choices.push({ key, value: kept });
        }
      }
    }
    choices.sort((a, b) => a.key.localeCompare(b.key));

    const kind: SnapshotLine['kind'] =
      fact.categoryId === 'services' ? 'service'
      : fact.categoryId === 'packages' ? 'package'
      : 'product';

    const line: SnapshotLine = {
      publicId,
      // The name as it is **now**, which is the name the customer saw.
      name: fact.name,
      categoryId: fact.categoryId,
      kind,
      quantity,
      choices,
      note: String(submitted.note || '').trim().slice(0, 500),
      priceStatus: fact.price ? 'confirmed' : 'on_request',
    };

    // The price branch. A confirmed price is copied; anything else leaves both
    // price keys absent. There is no `unitPriceMinor: 0` fallback anywhere.
    if (fact.price) {
      line.unitPriceMinor = fact.price.minor;
      line.currency = fact.price.currency || currency;
    }

    lines.push(line);
  }

  if (lines.length === 0) {
    throw new SnapshotError('A quotation request needs at least one item.');
  }

  // Requirements: strings only. A nested object in a requirements answer is a
  // client bug, and coercing it to "[object Object]" would store nonsense.
  const requirements: Record<string, string> = {};
  if (isPlainObject(input.requirements)) {
    for (const [key, value] of Object.entries(input.requirements)) {
      if (typeof value === 'string' && value.trim()) {
        requirements[key] = value.trim().slice(0, 200);
      }
    }
  }

  const usedStudio = Boolean(input.businessType) || Object.keys(requirements).length > 0
    || lines.some((line) => line.kind === 'package');
  const source: RequestSnapshot['source'] = usedStudio
    ? (lines.length > 1 || usedStudio ? (input.sourceHint === 'studio' ? 'studio' : 'mixed') : 'studio')
    : 'selection';

  return {
    version: SNAPSHOT_VERSION,
    currency,
    businessType: input.businessType ? String(input.businessType).slice(0, 60) : null,
    requirements,
    lines,
    note: String(input.note || '').trim().slice(0, 2000),
    capturedAt: (input.now || new Date()).toISOString(),
    // `selection` and `studio` are only ever labels for the customer's own record.
    source: input.sourceHint ? input.sourceHint : source,
  };
};

/**
 * Read back a stored snapshot, tolerantly but without inventing anything.
 *
 * A snapshot written by this version parses exactly. A snapshot written by a *later*
 * version is refused rather than half-understood — the same rule the client draft
 * layer follows, and for the same reason: a misread historical document is worse
 * than an honest "cannot read this".
 */
export const parseSnapshot = (raw: unknown): RequestSnapshot | null => {
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { return null; }
  }
  if (!isPlainObject(value)) return null;
  const version = Number(value.version);
  if (!Number.isInteger(version) || version < 1) return null;
  if (version > SNAPSHOT_VERSION) return null;
  if (!Array.isArray(value.lines)) return null;

  const lines: SnapshotLine[] = [];
  for (const entry of value.lines) {
    if (!isPlainObject(entry)) continue;
    const publicId = typeof entry.publicId === 'string' ? entry.publicId : '';
    const name = typeof entry.name === 'string' ? entry.name : '';
    const quantity = Number(entry.quantity);
    if (!publicId || !name || !Number.isInteger(quantity) || quantity < 1) continue;
    const priceStatus: PriceStatus = entry.priceStatus === 'confirmed' ? 'confirmed' : 'on_request';
    const line: SnapshotLine = {
      publicId,
      name,
      categoryId: typeof entry.categoryId === 'string' ? entry.categoryId : '',
      kind: entry.kind === 'service' ? 'service' : entry.kind === 'package' ? 'package' : 'product',
      quantity,
      choices: Array.isArray(entry.choices)
        ? entry.choices.filter((choice): choice is SnapshotChoiceValue =>
            isPlainObject(choice) && typeof choice.key === 'string')
          .map((choice) => ({ key: choice.key, value: choice.value as string | string[] }))
        : [],
      note: typeof entry.note === 'string' ? entry.note : '',
      priceStatus,
    };
    // A price is only ever trusted when the snapshot says it was confirmed AND it is
    // a whole number of minor units. Anything else is dropped, and the line becomes
    // `on_request` rather than carrying a malformed amount into a quotation.
    if (priceStatus === 'confirmed'
      && Number.isInteger(entry.unitPriceMinor)
      && typeof entry.currency === 'string') {
      line.unitPriceMinor = Number(entry.unitPriceMinor);
      line.currency = entry.currency;
    } else {
      line.priceStatus = 'on_request';
      delete line.unitPriceMinor;
      delete (line as { currency?: string }).currency;
    }
    lines.push(line);
  }

  const requirements: Record<string, string> = {};
  if (isPlainObject(value.requirements)) {
    for (const [key, entry] of Object.entries(value.requirements)) {
      if (typeof entry === 'string') requirements[key] = entry;
    }
  }

  return {
    version,
    currency: typeof value.currency === 'string' ? value.currency : 'GHS',
    businessType: typeof value.businessType === 'string' ? value.businessType : null,
    requirements,
    lines,
    note: typeof value.note === 'string' ? value.note : '',
    capturedAt: typeof value.capturedAt === 'string' ? value.capturedAt : '',
    source: value.source === 'studio' ? 'studio' : value.source === 'mixed' ? 'mixed' : 'selection',
  };
};

/** How many lines the request cannot price. The quotation has to answer each one. */
export const unpricedLineCount = (snapshot: RequestSnapshot): number =>
  snapshot.lines.filter((line) => line.priceStatus !== 'confirmed').length;

/**
 * A one-line summary for the staff list: "2 software, 1 POS device, 1 service".
 * Counts lines, not units, because a staff member triaging wants to know what
 * *kinds* of thing are involved before how many.
 */
export const summariseSnapshot = (snapshot: RequestSnapshot): string => {
  const counts = new Map<string, number>();
  for (const line of snapshot.lines) {
    const key = line.categoryId || line.kind;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([key, count]) => `${count} ${key}`)
    .join(', ');
};
