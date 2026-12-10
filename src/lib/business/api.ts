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
