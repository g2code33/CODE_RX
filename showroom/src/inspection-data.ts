/**
 * What the showroom is allowed to say about a product, and where it comes from.
 *
 * The inspection panel is the first part of the showroom that makes *claims* -- a
 * price, a warranty, a compatibility answer. Those claims come from the catalogue
 * API, never from the 3D scene, and never from this file. So this module does one
 * job: fetch the authoritative records and expose them in the shape the panel
 * needs, with absence made explicit.
 *
 * The live catalogue today (44 published records, checked against
 * `/api/business/catalogue/status` and each record) reports:
 *
 *     pricedProducts: 0        specifiedProducts: 0
 *     sku: null for all 44     warranty: null for all 44
 *     leadTime: null for all 44  specs: {} for all 44
 *
 * That is not a gap to be filled. It means the honest panel for this catalogue
 * says "Price on request" and shows no specification table -- and the panel is
 * therefore *designed* for that state rather than treating it as the empty case of
 * a full one. When the business confirms a price the same panel shows it, because
 * `price` arrives as a key that was absent before.
 *
 * What this module will never do: invent a price, a spec, a warranty, a lead time
 * or a variant. Anything absent from the record stays absent from the interface.
 */

export interface CataloguePrice {
  minor: number;
  currency: string;
  /** The server's own formatted string. Never re-derived here. */
  formatted: string;
}

/** The public shape of a product, mirrored from `src/lib/business/api.ts`. */
export interface ProductRecord {
  publicId: string;
  categoryId: string;
  slug: string;
  sku: string | null;
  name: string;
  tagline: string | null;
  summary: string | null;
  description: string | null;
  outcomes: string[];
  audience: string[];
  mediaKind: string;
  primaryMediaId: string | null;
  specs: Record<string, string>;
  features: string[];
  /** Absent unless the server cleared a price for public display. */
  price?: CataloguePrice;
  warranty: string | null;
  leadTime: string | null;
  sourceReference: string | null;
  status: string;
  updatedAt: string | null;
}

export interface CategoryRecord {
  id: string;
  slug: string;
  name: string;
  intro: string | null;
}

export type CompatibilityState = 'confirmed' | 'recommended' | 'needs_verification';

export interface CompatibilityAnswer {
  state: CompatibilityState;
  label: string;
  explanation: string;
  caveat?: string;
  basisLabel?: string;
}

/** One verified pairing, as the panel shows it. */
export interface CompatibilityNote {
  withName: string;
  label: string;
  explanation: string;
  caveat?: string;
  basisLabel?: string;
  state: CompatibilityState;
}

/** Everything the panel renders for one product. */
export interface InspectionData {
  product: ProductRecord;
  category: CategoryRecord | undefined;
  price: CataloguePrice | null;
  specs: Array<{ key: string; label: string; value: string }>;
  warranty: string | null;
  leadTime: string | null;
  features: string[];
  outcomes: string[];
  compatibility: CompatibilityNote[];
}

const API = '/api/business';

const getJson = async <T>(path: string): Promise<T | null> => {
  try {
    const response = await fetch(`${API}${path}`, { headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    const body = (await response.json()) as { success?: boolean; data?: T };
    if (!body || body.success === false || body.data === undefined) return null;
    return body.data;
  } catch {
    // A failed fetch is not an empty catalogue, and the panel must be able to tell
    // the difference: it reports "details unavailable" rather than "no details".
    return null;
  }
};

/** `camelCase key` -> `Camel Case Key`. Presentation only; never rewrites a value. */
const humanise = (key: string): string =>
  key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/^\w/, (c) => c.toUpperCase())
    .trim();

export class InspectionSource {
  private readonly byId = new Map<string, ProductRecord>();

  private readonly categoryById = new Map<string, CategoryRecord>();

  /** True once a fetch has been attempted, successfully or not. */
  attempted = false;

  /** True when the catalogue could not be reached. Distinct from "no details". */
  offline = false;

  private inflight: Promise<void> | null = null;

  /**
   * Is a catalogue reachable from this page?
   *
   * Defaults to true, and is set false by the host when the showroom is running as
   * the bare prototype page. That page is served by the browser suites from a plain
   * static server with no API behind it, so probing anyway put a 404 in the console
   * on every visit — the suites rightly treat a console error as a defect, and a page
   * that asks for an endpoint it cannot have is asking for that.
   *
   * When it is false the panel still works: it shows the product the room can name
   * and says, in its own words, that pricing and details are confirmed by the team.
   * That is the honest state, not a degraded one.
   */
  catalogueAvailable = true;

  /**
   * Load the catalogue once per session.
   *
   * One request for all 44 records plus one for the seven categories -- the same
   * two the catalogue page already makes, so the showroom adds no new load to a
   * customer who visits both.
   */
  load(): Promise<void> {
    if (this.inflight) return this.inflight;
    this.inflight = (async () => {
      if (!this.catalogueAvailable) {
        this.attempted = true;
        this.offline = false;
        return;
      }
      const [products, categories] = await Promise.all([
        getJson<ProductRecord[]>('/products'),
        getJson<CategoryRecord[]>('/categories'),
      ]);
      this.attempted = true;
      this.offline = products === null;
      (products ?? []).forEach((product) => this.byId.set(product.publicId, product));
      (categories ?? []).forEach((category) => this.categoryById.set(category.id, category));
    })();
    return this.inflight;
  }

  get loaded(): boolean {
    return this.attempted;
  }

  /**
   * Every record the catalogue returned, in catalogue order.
   *
   * The setup bench needs the whole list to offer equipment; the panel only ever
   * needs one record. Both read the same fetched array, so this exposes a copy
   * rather than triggering a second request.
   */
  allProducts(): ProductRecord[] {
    return [...this.byId.values()];
  }

  /** The record for a public id, or undefined when the catalogue has no such row. */
  product(publicId: string): ProductRecord | undefined {
    return this.byId.get(publicId);
  }

  category(id: string): CategoryRecord | undefined {
    return this.categoryById.get(id);
  }

  /**
   * Verified compatibility with other products in the catalogue.
   *
   * Only pairings the server answers are returned. A `needs_verification` answer
   * carries no claim, so it is filtered out rather than presented as a match --
   * the panel's heading says "verified", and that word has to be true.
   */
  async compatibility(publicId: string, candidates: string[]): Promise<CompatibilityNote[]> {
    if (!this.byId.has(publicId) || candidates.length === 0) return [];
    try {
      const response = await fetch(`${API}/compatibility/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          pairs: candidates.map((id) => ({
            a: { type: 'product', id: publicId },
            b: { type: 'product', id },
          })),
        }),
      });
      if (!response.ok) return [];
      const body = (await response.json()) as {
        success?: boolean;
        data?: { results?: CompatibilityAnswer[] };
      };
      const results = body?.data?.results ?? [];
      return results
        .map((answer, index) => ({
          withName: this.byId.get(candidates[index])?.name ?? candidates[index],
          label: answer.label,
          explanation: answer.explanation,
          caveat: answer.caveat,
          basisLabel: answer.basisLabel,
          state: answer.state,
        }))
        .filter((note) => note.state === 'confirmed' || note.state === 'recommended');
    } catch {
      return [];
    }
  }

  /**
   * Assemble the panel's data for one product.
   *
   * Pure and synchronous once the catalogue is loaded, so the panel can render on
   * selection rather than flashing a skeleton for data it already has.
   */
  inspectionFor(publicId: string): InspectionData | null {
    const product = this.byId.get(publicId);
    if (!product) return null;

    // The server adds `price` only when it cleared one. Re-checking the shape here
    // guards against a formatted string appearing without its minor units.
    const price = product.price && Number.isFinite(product.price.minor) ? product.price : null;

    const specs = Object.entries(product.specs ?? {})
      .filter(([, value]) => typeof value === 'string' && value.trim().length > 0)
      .map(([key, value]) => ({ key, label: humanise(key), value }));

    return {
      product,
      category: this.categoryById.get(product.categoryId),
      price,
      specs,
      // Each of these is either the record's own value or null. No defaults.
      warranty: product.warranty?.trim() || null,
      leadTime: product.leadTime?.trim() || null,
      features: (product.features ?? []).filter((f) => typeof f === 'string' && f.trim()),
      outcomes: (product.outcomes ?? []).filter((o) => typeof o === 'string' && o.trim()),
      compatibility: [],
    };
  }
}
