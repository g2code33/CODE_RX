/**
 * The setup bench's data model.
 *
 * A "setup" is not a new kind of object. It is a *view* of the one selection the
 * site already owns: same public ids, same lines, same merge rules, same storage.
 * This module therefore does two things and nothing else:
 *
 *   · decide which catalogue records are equipment that belongs on a bench, and
 *   · ask the server which of the bench's pairings are actually verified.
 *
 * It deliberately does not hold state. The bench reads `SelectionState` in and
 * emits changes back through the same `addLine` / `setQuantity` / `removeLine`
 * functions the catalogue and the Studio use, so there is no second cart to drift.
 */
/**
 * The catalogue's base path.
 *
 * Relative, not absolute: the showroom is always served same-origin as the site in
 * production, and the dev server proxies `/api` to the Worker, so a hard-coded
 * origin would break both. This mirrors `inspection-data.ts`, which is the other
 * module that talks to the catalogue.
 */
const API = '/api/business';

/** What the bench needs to know about one catalogue record. */
export interface BenchProduct {
  publicId: string;
  name: string;
  categoryId: string;
  /** Present only when the server confirmed a public price. Never synthesised. */
  price?: { minor: number; currency: string; formatted?: string } | null;
  summary?: string;
}

export type CompatibilityState = 'confirmed' | 'recommended' | 'needs_verification';

/**
 * One pairing the customer assembled.
 *
 * `needs_verification` is kept rather than filtered out. The inspection panel hides
 * it because that panel says "verified to work with" and the word has to be true;
 * the bench is where a customer is *building* something, and there the absence of a
 * rule is information they need. It is shown as unknown, never as broken.
 */
export interface PairingNote {
  a: string;
  b: string;
  state: CompatibilityState;
  label: string;
  detail: string;
}

interface CheckResponse {
  results?: Array<{
    state?: CompatibilityState;
    label?: string;
    explanation?: string;
    caveat?: string;
    reason?: string;
  }>;
}

/**
 * Which records may stand on a bench.
 *
 * Only things a customer receives and plugs in. Software is a licence, a package is
 * a bundle of other lines, and a service is work — putting any of them on a bench
 * would be the interface claiming a physical object exists. They are still
 * addable to the selection; they are simply not bench equipment.
 */
export const BENCHABLE_CATEGORIES = new Set(['pos', 'printers', 'computers', 'networking']);

export const isBenchable = (product: BenchProduct): boolean =>
  BENCHABLE_CATEGORIES.has(product.categoryId);

/**
 * How a line's category is named on the bench, in the customer's words.
 *
 * Short labels, because they sit in a chip beside a product name. The point is to
 * let a customer see the *shape* of their setup — two printers, one till — at a
 * glance, which is what "review the assembled setup" has to mean.
 */
export const BENCH_GROUPS: Array<{ id: string; label: string }> = [
  { id: 'pos', label: 'Point of sale' },
  { id: 'printers', label: 'Printing' },
  { id: 'computers', label: 'Computers' },
  { id: 'networking', label: 'Network' },
];

/**
 * Ask the server for the state of every pairing on the bench.
 *
 * One request for N items rather than N² requests: the endpoint takes an array of
 * pairs and the bench asks once per change. Empty and single-line benches make no
 * request at all — there is no pairing to evaluate, and a request that cannot have
 * an answer is a request that wastes the customer's connection.
 *
 * A failed request returns `null`, not an empty array. "We did not manage to ask"
 * and "we asked and nothing is verified" are different facts, and the bench says
 * so in different words.
 */
export const checkPairings = async (publicIds: string[]): Promise<PairingNote[] | null> => {
  const ids = [...new Set(publicIds)].filter(Boolean);
  if (ids.length < 2) return [];

  const pairs: Array<{ a: string; b: string }> = [];
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) pairs.push({ a: ids[i], b: ids[j] });
  }

  try {
    const response = await fetch(`${API}/compatibility/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        pairs: pairs.map((pair) => ({
          a: { type: 'product', id: pair.a },
          b: { type: 'product', id: pair.b },
        })),
      }),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { data?: CheckResponse } | CheckResponse;
    const results = ((body as { data?: CheckResponse }).data ?? (body as CheckResponse)).results;
    if (!Array.isArray(results)) return null;

    return pairs.map((pair, index) => {
      const result = results[index] ?? {};
      const state: CompatibilityState = result.state === 'confirmed' || result.state === 'recommended'
        ? result.state
        : 'needs_verification';
      return {
        a: pair.a,
        b: pair.b,
        state,
        label: result.label ?? (state === 'confirmed' ? 'Confirmed compatible' : state === 'recommended' ? 'Recommended' : 'Not yet confirmed'),
        // The server's own words, including its caveat. Never paraphrased: a
        // caveat that has been rewritten is a claim that has been changed.
        detail: result.caveat || result.explanation || '',
      };
    });
  } catch {
    return null;
  }
};

/**
 * The pairings a customer should be warned about.
 *
 * Only `needs_verification` counts. `confirmed` and `recommended` are positive
 * answers; `needs_verification` is not a negative one — the pair may well work, the
 * supplier simply has not told us. That is precisely how it is phrased.
 */
export const unknownPairings = (notes: PairingNote[]): PairingNote[] =>
  notes.filter((note) => note.state === 'needs_verification');

export const verifiedPairings = (notes: PairingNote[]): PairingNote[] =>
  notes.filter((note) => note.state !== 'needs_verification');
