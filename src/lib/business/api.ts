/**
 * CodeRx Business Solutions — the typed client for the catalogue API.
 *
 * A thin wrapper over `API_BASE` from `src/lib/cloudflare.ts`. It does **not**
 * reimplement the request helper, the token store or `ApiError`; it adds the
 * division's shapes on top of what already exists, which is the architecture
 * `SYSTEM_ARCHITECTURE.md` §8.3 describes.
 *
 * Two things this module refuses to do:
 *
 *   1. **It never invents a price.** `PublicProduct.price` is optional, and the
 *      absence of the key is meaningful: it means the server did not clear a
 *      price for public display. There is no fallback, no zero, no "—".
 *   2. **It never assumes a request will succeed.** Every call returns a
 *      discriminated result (`{ ok: true, data }` / `{ ok: false, error }`), so a
 *      page can render an honest empty state rather than a crash or a spinner
 *      that never resolves.
 */
import { API_BASE, getToken } from '../cloudflare';

export interface PublicPhoto {
  id: string;
  url: string;
  width: number | null;
  height: number | null;
  altText: string;
  caption: string;
  isPrimary: boolean;
}

export interface PublicGalleryEntry {
  publicId: string;
  photos: PublicPhoto[];
  primary: PublicPhoto;
}

export interface PublicModelAvailability {
  publicId: string;
  url: string;
  byteSize: number;
  triangles: number | null;
  updatedAt: string | null;
}

export interface PublicProduct {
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
  /** Absent unless a confirmed price exists. The absence is the signal. */
  price?: { minor: number; currency: string; formatted: string };
  warranty: string | null;
  leadTime: string | null;
  sourceReference: string | null;
  status: 'published';
  updatedAt: string | null;
  /** Published image assets, hydrated from the public gallery endpoint. */
  photos?: PublicPhoto[];
  /** Published GLB URL, hydrated from the public model listing. */
  modelUrl?: string | null;
}

export interface ProductDetail extends PublicProduct {
  specFields: Array<{ key: string; label: string; value: string }>;
}

export interface PublicCategory {
  id: string;
  slug: string;
  name: string;
  intro: string | null;
  covers: string[];
  audience: string[];
  considerations: string[];
  sortOrder: number;
}

export interface PublicCatalogue {
  products: PublicProduct[];
  categories: PublicCategory[];
  categoriesAvailable: boolean;
  /** Distinguishes a product with no published media from a failed media index. */
  media: { galleryAvailable: boolean; modelsAvailable: boolean };
}

export interface CatalogueStatus {
  available: boolean;
  categories: number;
  products: number;
  pricedProducts: number;
  specifiedProducts: number;
}

export type CompatibilityState = 'confirmed' | 'recommended' | 'needs_verification';

export interface CompatibilityAnswer {
  state: CompatibilityState;
  reason: 'exact_rule' | 'descended_rule' | 'expired_rule' | 'no_rule';
  caveat?: string;
  basis?: string;
  basisLabel?: string;
  label: string;
  explanation: string;
  lapsed?: boolean;
}

/** What the server stores for a signed-in customer. Deliberately price-free. */
export interface SavedSelection {
  lines: Array<{
    publicId: string;
    kind: 'product' | 'service' | 'package';
    name: string;
    quantity: number;
    choices: Record<string, string | string[]>;
    note?: string;
    businessType?: string;
    addedAt?: string;
  }>;
  note: string;
  studio: { businessType: string | null; requirements: Record<string, string> };
  mergedFromGuest: boolean;
  updatedAt: string | null;
}

/* ------------------------------------------------------------------------- */
/* The quotation journey                                                      */
/*                                                                            */
/* These are the shapes of the routes that already existed (`/api/business/   */
/* requests`, `/lookup`, `/verify`, `/track`, `/respond`). Nothing here adds  */
/* a second quotation system: the customer's form posts to the same endpoint  */
/* the division has always used, and tracking reads the same verified-session */
/* route.                                                                     */
/* ------------------------------------------------------------------------- */

/** A line as the request endpoint accepts it. Prices are never sent. */
export interface QuotationLineInput {
  publicId: string;
  quantity: number;
  choices?: Record<string, string | string[]>;
  note?: string;
}

export interface QuotationSubmission {
  businessName: string;
  contactPerson: string;
  whatsapp: string;
  telephone: string;
  email?: string;
  businessType?: string | null;
  /** The configuration the customer entered, carried through as context. */
  note?: string;
  lines: QuotationLineInput[];
  studioRequirements?: Record<string, string>;
  consent: boolean;
  /** The honeypot. A person leaves it empty; the server answers a bot neutrally. */
  website?: string;
  /** Stable per attempt, so a retry after a timeout cannot create two enquiries. */
  idempotencyKey: string;
}

export interface QuotationReceipt {
  reference: string;
  publicId: string;
  status: string;
  statusLabel: string;
  submittedAt: string;
  duplicate?: boolean;
  tracking: { hint: string; channels: string[] };
}

/** A field-keyed refusal, so the form can put each message beside its input. */
export interface QuotationRefusal {
  error: string;
  fields?: Record<string, string>;
  retryAfterSeconds?: number;
}

export interface LookupResult {
  message: string;
  channel: string | null;
  hint: string | null;
  delivered?: boolean;
  deliveryNote?: string | null;
  support?: string | null;
  expiresInSeconds?: number;
}

export interface TrackedRequest {
  reference: string;
  status: string;
  statusLabel: string;
  statusDescription: string;
  submittedAt: string;
  updatedAt: string;
  businessType: string | null;
  itemSummary: string;
  contact: { whatsapp: string; email: string | null };
  lines: Array<{ name: string; quantity: number; priceStatus: string; note: string | null }>;
  quotation: {
    reference: string; version: number; status: string; currency: string;
    totalMinor: number; subtotalMinor: number; validUntil: string | null;
    issuedAt: string | null; answerable: boolean;
  } | null;
  history: Array<{ status: string; label: string; at: string }>;
  sessionExpiresAt: string;
}

export type Result<T> =
  | { ok: true; data: T; meta?: Record<string, unknown> }
  | { ok: false; error: string; status?: number };

const request = async <T>(path: string, init?: RequestInit): Promise<Result<T>> => {
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
      ...init,
    });
    const text = await response.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }

    if (!response.ok || !json?.success) {
      // The server's own words when it has any; otherwise the status. Never a
      // generic "something went wrong" that hides a 404 from a 500.
      const message = typeof json?.error === 'string' && json.error
        ? json.error
        : `That request could not be completed (${response.status}).`;
      return { ok: false, error: message, status: response.status };
    }
    return { ok: true, data: json.data as T, meta: json.meta && typeof json.meta === 'object' ? json.meta as Record<string, unknown> : undefined };
  } catch {
    // A network failure is not an empty catalogue. Saying so is the difference
    // between "we have no products" (a lie) and "we could not load them".
    return { ok: false, error: 'We could not reach the catalogue. Check your connection and try again.' };
  }
};

/** Short-lived session cache: fresh publishes appear on the next visit without redeploy. */
const PUBLIC_CONTENT_TTL_MS = 15_000;
const cache = new Map<string, { data: unknown; expiresAt: number; meta?: Record<string, unknown> }>();
const pending = new Map<string, Promise<Result<unknown>>>();

const cached = async <T>(key: string, load: () => Promise<Result<T>>): Promise<Result<T>> => {
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return { ok: true, data: hit.data as T, meta: hit.meta };
  const active = pending.get(key);
  if (active) return active as Promise<Result<T>>;

  const requestPromise = load().then((result) => {
    if (result.ok) cache.set(key, { data: result.data, expiresAt: Date.now() + PUBLIC_CONTENT_TTL_MS, meta: result.meta });
    return result;
  }).finally(() => pending.delete(key));
  pending.set(key, requestPromise as Promise<Result<unknown>>);
  return requestPromise;
};

const hydrateProducts = (
  products: PublicProduct[],
  gallery: PublicGalleryEntry[],
  models: PublicModelAvailability[],
): PublicProduct[] => {
  const photosByProduct = new Map(gallery.map((entry) => [entry.publicId, entry.photos]));
  const modelsByProduct = new Map(models.map((entry) => [entry.publicId, entry.url]));
  return products.map((product) => {
    const photos = photosByProduct.get(product.publicId) || [];
    const primary = photos.find((photo) => photo.isPrimary) || photos[0];
    return {
      ...product,
      photos,
      // Trust only a currently published image from the gallery endpoint.
      primaryMediaId: primary?.id || null,
      modelUrl: modelsByProduct.get(product.publicId) || null,
    };
  });
};

export const businessApi = {
  status: () => cached<CatalogueStatus>('status', () => request('/api/business/catalogue/status')),

  categories: () => cached<PublicCategory[]>('categories', () => request('/api/business/categories')),

  products: (categoryId?: string) => {
    const key = `products:${categoryId || 'all'}`;
    const query = categoryId ? `?category=${encodeURIComponent(categoryId)}` : '';
    return cached<PublicProduct[]>(key, async () => {
      const result = await request<{ data?: PublicProduct[] } & PublicProduct[]>(`/api/business/products${query}`);
      // The endpoint returns `{ success, data, meta }`; `request` already
      // unwrapped `data`, which is the array.
      return result;
    });
  },

  product: (publicId: string) => cached<ProductDetail>(`product:${publicId}`, () => request(`/api/business/products/${encodeURIComponent(publicId)}?for=public`)),

  gallery: () => cached<PublicGalleryEntry[]>('gallery', () => request('/api/business/products/gallery')),

  models: () => cached<PublicModelAvailability[]>('models', () => request('/api/business/products/models')),

  /**
   * One shared read set for public product surfaces; parallel and deduplicated.
   * The progress callback emits the base product list immediately, then patches
   * in categories, photographs, and models as each index finishes. A slow model
   * or gallery read must never hold the product list behind it.
   */
  publicCatalogue: async (onProgress?: (catalogue: PublicCatalogue) => void): Promise<Result<PublicCatalogue>> => {
    let baseProducts: PublicProduct[] | null = null;
    let categoryRows: PublicCategory[] = [];
    let galleryRows: PublicGalleryEntry[] = [];
    let modelRows: PublicModelAvailability[] = [];
    // Until a request settles it is not a failure. Start optimistically and
    // replace these with actual availability as each endpoint completes.
    let categoriesAvailable = true;
    let galleryAvailable = true;
    let modelsAvailable = true;
    const emitProgress = () => {
      if (!baseProducts || !onProgress) return;
      try {
        onProgress({
          products: hydrateProducts(baseProducts, galleryRows, modelRows),
          categories: categoryRows,
          categoriesAvailable,
          media: { galleryAvailable, modelsAvailable },
        });
      } catch { /* A view callback must never fail the shared data request. */ }
    };

    const loadAllProducts = async (): Promise<Result<PublicProduct[]>> => {
      const pageSize = 200;
      const all: PublicProduct[] = [];
      // The API is paged to keep each response bounded. Keep reading until the
      // final short page so future PHANTOM uploads do not disappear at a fixed
      // client-side count. The high guard is a failure, never a silently partial
      // catalogue, if an unexpectedly enormous catalogue is published.
      for (let offset = 0; offset < 20_000; offset += pageSize) {
        const page = await request<PublicProduct[]>(
          `/api/business/products?for=public&limit=${pageSize}&offset=${offset}`,
        );
        if (!page.ok) return page;
        all.push(...page.data);
        // A large catalogue can span several pages. Publish every complete page
        // to the UI while the next page is fetched instead of holding the whole
        // list until the pagination loop ends.
        if (page.data.length) {
          baseProducts = [...all];
          emitProgress();
        }
        if (page.data.length < pageSize) return { ok: true, data: all };
      }
      return { ok: false, error: 'The published catalogue is too large to load safely. Please try again later.' };
    };

    const productsPromise = cached<PublicProduct[]>('public:products', loadAllProducts);
    const categoriesPromise = cached<PublicCategory[]>('public:categories', () => request('/api/business/categories?for=public'));
    const galleryPromise = cached<PublicGalleryEntry[]>('public:gallery', () => request('/api/business/products/gallery?for=public'));
    const modelsPromise = cached<PublicModelAvailability[]>('public:models', () => request('/api/business/products/models?for=public'));

    const productsWithProgress = productsPromise.then((result) => {
      if (result.ok) {
        baseProducts = result.data;
        emitProgress();
      }
      return result;
    });
    const categoriesWithProgress = categoriesPromise.then((result) => {
      categoryRows = result.ok ? result.data : [];
      categoriesAvailable = result.ok;
      emitProgress();
      return result;
    });
    const galleryWithProgress = galleryPromise.then((result) => {
      galleryRows = result.ok ? result.data : [];
      galleryAvailable = result.ok;
      emitProgress();
      return result;
    });
    const modelsWithProgress = modelsPromise.then((result) => {
      modelRows = result.ok ? result.data : [];
      modelsAvailable = result.ok && result.meta?.available !== false;
      emitProgress();
      return result;
    });

    const [products, categories, gallery, models] = await Promise.all([
      productsWithProgress,
      categoriesWithProgress,
      galleryWithProgress,
      modelsWithProgress,
    ]);
    if (!products.ok) return products;
    return {
      ok: true as const,
      data: {
        products: hydrateProducts(
          products.data,
          gallery.ok ? gallery.data : [],
          models.ok ? models.data : [],
        ),
        // Category metadata is optional for a useful product listing. Falling
        // back to an empty list avoids inventing category content on failure.
        categories: categories.ok ? categories.data : [],
        categoriesAvailable: categories.ok,
        media: {
          galleryAvailable: gallery.ok,
          modelsAvailable: models.ok && models.meta?.available !== false,
        },
      },
    };
  },

  checkCompatibility: async (
    pairs: Array<{ a: { type: string; id: string }; b: { type: string; id: string } }>,
  ): Promise<Result<{ results: CompatibilityAnswer[]; evaluatedAt: string; ruleCount: number }>> => {
    // Deliberately not cached: a compatibility answer carries an evaluation
    // timestamp and a rule that could have lapsed, so a stale cached answer
    // would be a stale claim.
    return request('/api/business/compatibility/check', {
      method: 'POST',
      body: JSON.stringify({ pairs }),
    });
  },

  // --- optional account sync (signed-in customers only) -----------------
  //
  // These carry the *existing* CodeRx session token. They do not create a second
  // identity system: if there is no token, they are not called at all, and the
  // UI hides the affordance rather than prompting for an account.

  loadMySelection: () => request<SavedSelection | null>('/api/business/me/selection', {
    headers: { Authorization: `Bearer ${getToken() || ''}` },
  }),

  saveMySelection: (state: {
    lines: unknown[];
    note: string;
    studio: { businessType: string | null; requirements: Record<string, string> };
    mergedFromGuest?: boolean;
  }) => request<{ saved: boolean; updatedAt: string | null }>('/api/business/me/selection', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${getToken() || ''}` },
    body: JSON.stringify({
      // Never send prices: the server rejects a document containing them, because
      // a saved selection must not become a stale price list.
      lines: state.lines,
      note: state.note,
      studio: state.studio,
      mergedFromGuest: state.mergedFromGuest === true,
    }),
  }),

  deleteMySelection: () => request<{ cleared: boolean }>('/api/business/me/selection', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${getToken() || ''}` },
  }),

  // --- the quotation journey (guest-capable throughout) ------------------
  //
  // Kept apart from the `cached()` calls above on purpose: none of these may be
  // cached. A submission must reach the server every time (a cached "success"
  // would be a receipt for a request that does not exist), and a tracking view
  // is the customer's live status.

  /**
   * Submit the selection as a quotation request.
   *
   * Unlike the other calls here this one needs the *server's* field-keyed
   * refusals, not a single sentence: a customer who mistyped a phone number
   * should see the message beside the phone field. So it resolves the raw body
   * and returns the refusal shape instead of flattening it.
   */
  submitQuotation: async (submission: QuotationSubmission): Promise<
    { ok: true; data: QuotationReceipt } | ({ ok: false } & QuotationRefusal)
  > => {
    try {
      const response = await fetch(`${API_BASE}/api/business/requests`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(submission),
      });
      const text = await response.text();
      let json: any = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }

      if (response.ok && json?.success) return { ok: true, data: json.data as QuotationReceipt };

      return {
        ok: false,
        error: typeof json?.error === 'string' && json.error
          ? json.error
          : `We could not send that request (${response.status}). Please try again, or call us on 053 734 5524.`,
        fields: json?.fields && typeof json.fields === 'object' ? json.fields : undefined,
        retryAfterSeconds: typeof json?.retryAfterSeconds === 'number' ? json.retryAfterSeconds : undefined,
      };
    } catch {
      return {
        ok: false,
        error: 'We could not reach CodeRx. Check your connection and try again — your selection is still saved in this browser.',
      };
    }
  },

  /** Ask for a one-time code. The answer is the same whether or not the reference exists. */
  lookupRequest: (reference: string) =>
    request<LookupResult>('/api/business/requests/lookup', {
      method: 'POST',
      body: JSON.stringify({ reference }),
    }),

  /** Exchange the code for a short-lived tracking token. */
  verifyRequest: (reference: string, code: string) =>
    request<{ token: string; expiresAt: string }>('/api/business/requests/verify', {
      method: 'POST',
      body: JSON.stringify({ reference, code }),
    }),

  /**
   * The verified view. The token, not the reference, is the credential — it is
   * passed as a header so it never lands in a URL, a history entry or a log.
   */
  trackRequest: (token: string) =>
    request<TrackedRequest>('/api/business/requests/track', {
      headers: { Accept: 'application/json', 'x-tracking-token': token },
    }),

  /** Accept or decline a quotation. Creates no order, no payment and no revenue. */
  respondToQuotation: (token: string, decision: 'accept' | 'decline', reason?: string) =>
    request<{ status: string; statusLabel?: string; message?: string }>('/api/business/requests/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-tracking-token': token },
      body: JSON.stringify({ decision, reason }),
    }),

  /** Drop everything cached. Used when a page needs a fresh view. */
  clearCache: () => { cache.clear(); pending.clear(); },
};

/**
 * The customer-facing wording for one state.
 *
 * Kept with the API types so a component cannot render a state without a label,
 * and so the copy is reviewed once rather than re-invented per screen. These
 * strings mirror the server's (`functions/lib/business/compatibility.ts`) so the
 * same state never reads two ways — the server is authoritative and its labels
 * win when both are present.
 */
export const COMPATIBILITY_COPY: Record<CompatibilityState, { label: string; short: string }> = {
  confirmed: {
    label: 'Confirmed compatible',
    short: 'We have confirmed these work together.',
  },
  recommended: {
    label: 'Recommended',
    short: 'A combination we recommend, rather than a tested confirmation.',
  },
  needs_verification: {
    label: 'Requires verification',
    short: 'We have not confirmed this pairing. Ask us and we will check before quoting.',
  },
};
