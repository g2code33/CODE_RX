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
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number };

const request = async <T>(path: string, init?: RequestInit): Promise<Result<T>> => {
  try {
    const response = await fetch(`${API_BASE}${path}`, {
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
    return { ok: true, data: json.data as T };
  } catch {
    // A network failure is not an empty catalogue. Saying so is the difference
    // between "we have no products" (a lie) and "we could not load them".
    return { ok: false, error: 'We could not reach the catalogue. Check your connection and try again.' };
  }
};

/** Session-scoped memory cache. `SYSTEM_ARCHITECTURE.md` §8.4: no global store. */
const cache = new Map<string, unknown>();

const cached = async <T>(key: string, load: () => Promise<Result<T>>): Promise<Result<T>> => {
  if (cache.has(key)) return { ok: true, data: cache.get(key) as T };
  const result = await load();
  if (result.ok) cache.set(key, result.data);
  return result;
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

  product: (publicId: string) => cached<ProductDetail>(`product:${publicId}`, () => request(`/api/business/products/${encodeURIComponent(publicId)}`)),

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
  clearCache: () => { cache.clear(); },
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
