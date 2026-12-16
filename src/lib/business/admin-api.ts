/**
 * CodeRx Business Solutions — the administrative client.
 *
 * A sibling of `./api.ts`, not a replacement: that one is the public catalogue and
 * carries no credentials. This one talks only to `/api/business/admin/*`, always sends
 * the session bearer token, and returns the same discriminated `Result` shape so a
 * panel can render an honest error instead of a spinner that never resolves.
 *
 * Two things it does not do:
 *
 *   · **It does not decide permissions.** The server answers 404 for a capability the
 *     actor lacks; this module surfaces that as an error and the panel hides nothing
 *     based on a local guess. Hiding a button is a courtesy, not a control.
 *   · **It does not invent a financial figure.** The dashboard response has no revenue
 *     field, and there is no type here that could hold one.
 */
import { API_BASE, getToken } from '../cloudflare';

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; status?: number; blockers?: string[]; fields?: Record<string, string> };

const photoUrls = new Map<string, string>();
const photoUrlRequests = new Map<string, Promise<string | null>>();

const request = async <T>(path: string, init?: RequestInit): Promise<Result<T>> => {
  try {
    const token = getToken();
    const response = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers || {}),
      },
    });

    const text = await response.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }

    if (!response.ok || !json?.success) {
      return {
        ok: false,
        error: typeof json?.error === 'string' && json.error
          ? json.error
          : `That request could not be completed (${response.status}).`,
        status: response.status,
        blockers: Array.isArray(json?.blockers) ? json.blockers : undefined,
        fields: json?.fields,
      };
    }
    return { ok: true, data: json.data as T };
  } catch {
    return { ok: false, error: 'We could not reach the server. Check your connection and try again.' };
  }
};

/* ------------------------------------------------------------------------- */
/* Shapes                                                                     */
/* ------------------------------------------------------------------------- */

export interface DashboardCounts {
  newEnquiries: number;
  openRequests: number;
  preparingQuotations: number;
  awaitingCustomer: number;
  accepted: number;
  completed: number;
  declined: number;
}

export interface Dashboard {
  counts: DashboardCounts;
  acceptedValue: {
    /**
     * True when the server withheld the figure because this actor lacks
     * `business.quotes.view`. The counts above stay visible; the money does not, and the
     * UI must say "withheld" rather than render a zero that reads as "nothing accepted".
     */
    withheld: boolean;
    minor: number | null;
    currency: string | null;
    quotationCount: number | null;
    isRevenue: false;
    note: string;
  };
  catalogue: {
    published: number;
    draft: number;
    unpublished: number;
    archived: number;
    confirmedPrices: number;
    priceOnRequest: number;
  };
  alerts: Array<{ key: string; label: string; detail: string; severity: 'info' | 'warning' }>;
  financials: { available: boolean; reason?: string; source?: string; note?: string };
}

export interface AdminProduct {
  publicId: string;
  categoryId: string;
  slug: string;
  sku: string | null;
  name: string;
  tagline: string | null;
  summary: string | null;
  status: 'draft' | 'published' | 'unpublished' | 'archived';
  statusLabel: string;
  sortOrder: number;
  priceMinor: number | null;
  currency: string;
  priceConfirmed: boolean;
  priceIsPublic: boolean;
  specCount: number;
  specOrigin: string | null;
  sourceReference: string | null;
  mediaCount: number;
  /** How many of `mediaCount` the public can see — the showroom shows only these. */
  mediaLive?: number;
  updatedAt: string | null;
}

export interface PublicationCheck {
  key: string;
  label: string;
  passed: boolean;
  detail?: string;
}

export interface AdminProductDetail extends Omit<AdminProduct, 'statusLabel' | 'specCount' | 'mediaCount'> {
  description: string | null;
  outcomes: string[];
  audience: string[];
  features: string[];
  specs: Record<string, string>;
  warranty: string | null;
  leadTime: string | null;
  priceConfirmedAt: string | null;
  priceConfirmedBy: string | null;
  media: Array<{
    id: string; r2Key: string; mime: string; byteSize: number;
    width: number | null; height: number | null; altText: string | null;
    caption: string | null; sortOrder: number; isPrimary: boolean;
    isPublic: boolean; status: string;
  }>;
  publication: { publishable: boolean; checks: PublicationCheck[]; blockers: string[] };
  updatedAt: string | null;
  createdAt: string | null;
}

/**
 * One uploaded product model, as the editor sees it.
 *
 * Everything here is measured by the server from the bytes it validated — triangles,
 * meshes, materials, textures, extent — so the operator's "is this model usable"
 * question has an answer that is not a guess, and nothing here is echoed back from
 * the browser.
 */
export interface AdminProductModel {
  id: string;
  productPublicId: string;
  filename: string;
  byteSize: number;
  checksum: string;
  gltfVersion: number;
  triangles: number | null;
  nodes: number | null;
  meshes: number | null;
  materials: number | null;
  textures: number | null;
  extent: { x: number; y: number; z: number } | null;
  status: 'draft' | 'published' | 'archived';
  isPublic: boolean;
  replacesId: string | null;
  uploadedBy: number | null;
  createdAt: string | null;
  updatedAt: string | null;
  /** Staff-authenticated: a draft preview needs the session token. */
  previewUrl: string;
  /** Public and cacheable, or null when this model is not the published one. */
  publicUrl: string | null;
}

export interface AdminProductModels {
  productPublicId: string;
  models: AdminProductModel[];
  limitBytes: number;
  published: string | null;
}

export interface AdminCategory {
  id: string;
  slug: string;
  name: string;
  intro: string | null;
  status: string;
  sortOrder: number;
  covers: string[];
  productCount: number;
}

export interface PriceHistoryEntry {
  previousMinor: number | null;
  newMinor: number | null;
  currency: string;
  reason: string;
  actorLabel: string | null;
  action: string;
  createdAt: string;
}

export interface RoleSummary {
  key: string;
  name: string;
  description: string;
  capabilities: string[];
  isSystem: boolean;
  custom: boolean;
}

export interface PermissionsPayload {
  capabilities: string[];
  sensitive: string[];
  roles: RoleSummary[];
  systemRoleCount: number;
  grants: Array<{ userId: number; capability: string; grantedAt: string; revokedAt: string | null }>;
  assignments: Array<{ userId: number; roleKey: string; assignedAt: string; revokedAt: string | null }>;
}

export interface AuditPayload {
  ledger: Array<{
    action: string; subjectType: string; subjectId: string | number | null;
    actorUserId: number | null; details: Record<string, unknown>; createdAt: string;
  }>;
  changes: Array<{
    entityType: string; entityId: string; entityLabel: string | null; action: string;
    before: Record<string, unknown> | null; after: Record<string, unknown> | null;
    actorLabel: string | null; capability: string | null; createdAt: string;
  }>;
  note: string;
}

export interface AdminRequestSummary {
  publicId: string;
  reference: string;
  status: string;
  statusLabel: string;
  businessName: string;
  contactPerson: string;
  whatsapp: string;
  businessType: string | null;
  summary: string;
  lineCount: number;
  unpricedLines: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminRequestDetail extends AdminRequestSummary {
  telephone: string;
  email: string | null;
  specialRequests: string | null;
  notes: string | null;
  source: string | null;
  snapshot: unknown;
  quotations: Array<{
    publicId: string; reference: string; version: number; status: string;
    totalMinor: number; currency: string; validUntil: string | null;
    issuedAt: string | null; acceptedAt: string | null; declinedAt: string | null;
  }>;
  history: Array<{
    from_status: string; to_status: string; actor: string;
    actor_label: string | null; reason: string | null; created_at: string;
  }>;
}

/* ------------------------------------------------------------------------- */
/* Client                                                                     */
/* ------------------------------------------------------------------------- */

const query = (params: Record<string, string | number | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

export const businessAdminApi = {
  dashboard: () => request<Dashboard>('/api/business/admin/dashboard'),

  products: (params: { status?: string; category?: string; search?: string; limit?: number } = {}) =>
    request<AdminProduct[]>(`/api/business/admin/catalogue/products${query(params)}`),

  product: (publicId: string) =>
    request<AdminProductDetail>(`/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}`),

  saveProduct: (publicId: string, patch: Record<string, unknown>) =>
    request<{ publicId: string; changed: string[] }>(
      `/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}`,
      { method: 'PUT', body: JSON.stringify(patch) },
    ),

  setPrice: (publicId: string, body: { action: 'set' | 'confirm' | 'unconfirm' | 'clear'; minor?: number; reason?: string }) =>
    request<{ publicId: string; priceMinor: number | null; priceConfirmedAt: string | null; priceIsPublic: boolean }>(
      `/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}/price`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  priceHistory: (publicId: string) =>
    request<PriceHistoryEntry[]>(
      `/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}/price-history`,
    ),

  setProductStatus: (publicId: string, status: string, confirm = false) =>
    request<{ publicId: string; status: string }>(
      `/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}/status`,
      { method: 'POST', body: JSON.stringify({ status, confirm }) },
    ),

  categories: () => request<AdminCategory[]>('/api/business/admin/catalogue/categories'),

  saveCategory: (id: string, patch: Record<string, unknown>) =>
    request<{ id: string }>(`/api/business/admin/catalogue/categories/${encodeURIComponent(id)}`, {
      method: 'PUT', body: JSON.stringify(patch),
    }),

  uploadMedia: (form: FormData, onProgress?: (percent: number) => void) =>
    new Promise<Result<{
      id: string; mime: string; byteSize: number; width: number | null; height: number | null;
      isPrimary: boolean; isPublic: boolean; previewUrl: string;
    }>>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/api/business/admin/catalogue/media`);
      xhr.setRequestHeader('Accept', 'application/json');
      const token = getToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
      };
      xhr.onerror = () => resolve({ ok: false, error: 'We could not reach the server. Check your connection and try again.' });
      xhr.onload = () => {
        let json: any = null;
        try { json = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { /* non-JSON */ }
        if (xhr.status < 200 || xhr.status >= 300 || !json?.success) {
          resolve({
            ok: false,
            error: typeof json?.error === 'string' && json.error
              ? json.error
              : `That request could not be completed (${xhr.status}).`,
            status: xhr.status,
          });
          return;
        }
        resolve({ ok: true, data: json.data });
      };
      xhr.send(form);
    }),

  /* ----------------------------------------------------------------------- */
  /* 3D models                                                               */
  /* ----------------------------------------------------------------------- */

  productModels: (publicId: string) =>
    request<AdminProductModels>(
      `/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}/models`,
    ),

  /**
   * Upload a GLB.
   *
   * `XMLHttpRequest` rather than `fetch`, for one reason: `fetch` cannot report
   * upload progress, and a 20 MB model on a slow connection with no bar is
   * indistinguishable from a hung page. The request shape, headers and error
   * handling mirror `request()` above so a refusal reads the same as everywhere
   * else in the editor.
   */
  uploadProductModel: (
    publicId: string,
    file: File,
    onProgress?: (fraction: number) => void,
  ): Promise<Result<AdminProductModel>> => new Promise((resolve) => {
    const form = new FormData();
    form.set('file', file);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}/models`);
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress(event.loaded / event.total);
    };
    xhr.onerror = () => resolve({ ok: false, error: 'We could not reach the server. Check your connection and try again.' });
    xhr.onabort = () => resolve({ ok: false, error: 'That upload was cancelled.' });
    xhr.onload = () => {
      let json: any = null;
      try { json = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { /* non-JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && json?.success) {
        resolve({ ok: true, data: json.data as AdminProductModel });
        return;
      }
      resolve({
        ok: false,
        // The server's own sentence, which names what the file actually was.
        error: typeof json?.error === 'string' && json.error
          ? json.error
          : `That model could not be uploaded (${xhr.status}).`,
        status: xhr.status,
      });
    };
    xhr.send(form);
  }),

  publishProductModel: (publicId: string, id: string) =>
    request<AdminProductModel>(
      `/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}/models/${encodeURIComponent(id)}/publish`,
      { method: 'POST', body: JSON.stringify({}) },
    ),

  setProductModelStatus: (publicId: string, id: string, status: 'draft' | 'archived') =>
    request<AdminProductModel>(
      `/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}/models/${encodeURIComponent(id)}/status`,
      { method: 'POST', body: JSON.stringify({ status }) },
    ),

  /**
   * A model's bytes, as an object URL the editor's own viewer can load.
   *
   * A draft model is private, so its bytes need the session token — which a
   * `GLTFLoader` pointed at a URL cannot supply. Fetching with the token and
   * handing the blob over keeps the preview honest: the operator previews exactly
   * the bytes that are stored, before publication.
   */
  /**
   * Where the preview viewer should read a stored model from.
   *
   * Deliberately a *URL*, not bytes. The obvious implementation — fetch, wrap in a
   * `Blob`, hand back `URL.createObjectURL` — is blocked in production by the app's own
   * `connect-src 'self'` policy, so the viewer would show "Failed to fetch" forever
   * while every test that only checked for a canvas passed. The route now answers
   * cross-origin GETs with the caller's origin echoed, and the viewer fetches it
   * directly with the token. Nothing is loosened and nothing is buffered twice.
   */
  productModelFileUrl: (publicId: string, id: string): string =>
    `${API_BASE}/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}/models/${encodeURIComponent(id)}/file`,

  photoObjectUrl: async (id: string): Promise<string | null> => {
    const cached = photoUrls.get(id);
    if (cached) return cached;
    const pending = photoUrlRequests.get(id);
    if (pending) return pending;
    const request = (async () => {
      try {
        const token = getToken();
        const response = await fetch(`/api/business/admin/catalogue/media/${encodeURIComponent(id)}/file`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!response.ok) return null;
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        photoUrls.set(id, url);
        return url;
      } catch {
        return null;
      } finally {
        photoUrlRequests.delete(id);
      }
    })();
    photoUrlRequests.set(id, request);
    return request;
  },

  releasePhoto: (id: string) => {
    const url = photoUrls.get(id);
    if (!url) return;
    URL.revokeObjectURL(url);
    photoUrls.delete(id);
  },

  /** Choose which photograph of a product is the one that shows on the stand. */
  setPrimaryPhoto: (publicId: string, mediaId: string) =>
    request<{ publicId: string; mediaId: string }>(
      `/api/business/admin/catalogue/products/${encodeURIComponent(publicId)}/primary-photo`,
      { method: 'POST', body: JSON.stringify({ mediaId }) },
    ),

  updateMedia: (id: string, patch: Record<string, unknown>) =>
    request<{ id: string }>(`/api/business/admin/catalogue/media/${encodeURIComponent(id)}`, {
      method: 'PUT', body: JSON.stringify(patch),
    }),

  requests: (params: { status?: string; limit?: number } = {}) =>
    request<AdminRequestSummary[]>(`/api/business/admin/requests${query(params)}`),

  request: (publicId: string) =>
    request<AdminRequestDetail>(`/api/business/admin/requests/${encodeURIComponent(publicId)}`),

  setRequestStatus: (publicId: string, status: string, reason?: string) =>
    request<{ status: string; statusLabel: string }>(
      `/api/business/admin/requests/${encodeURIComponent(publicId)}/status`,
      { method: 'POST', body: JSON.stringify({ status, reason }) },
    ),

  notes: (publicId: string) =>
    request<Array<{ id: string; body: string; authorLabel: string | null; createdAt: string }>>(
      `/api/business/admin/requests/${encodeURIComponent(publicId)}/notes`,
    ),

  addNote: (publicId: string, body: string) =>
    request<{ id: string; body: string; authorLabel: string | null; createdAt: string }>(
      `/api/business/admin/requests/${encodeURIComponent(publicId)}/notes`,
      { method: 'POST', body: JSON.stringify({ body }) },
    ),

  assign: (publicId: string, userId: number | null) =>
    request<{ publicId: string; userId: number | null }>(
      `/api/business/admin/requests/${encodeURIComponent(publicId)}/assign`,
      { method: 'POST', body: JSON.stringify({ userId }) },
    ),

  permissions: () => request<PermissionsPayload>('/api/business/admin/permissions'),

  grant: (userId: number, capability: string) =>
    request<{ userId: number; capability: string; granted: boolean }>(
      '/api/business/admin/permissions/grant',
      { method: 'POST', body: JSON.stringify({ userId, capability }) },
    ),

  revoke: (userId: number, capability: string, reason?: string) =>
    request<{ userId: number; capability: string; revoked: boolean }>(
      '/api/business/admin/permissions/revoke',
      { method: 'POST', body: JSON.stringify({ userId, capability, reason }) },
    ),

  setRole: (userId: number, roleKey: string, remove = false) =>
    request<{ userId: number; roleKey: string; roleName?: string; applied?: string[]; revoked?: string[] }>(
      '/api/business/admin/permissions/role',
      { method: 'POST', body: JSON.stringify({ userId, roleKey, remove }) },
    ),

  audit: (limit = 80) => request<AuditPayload>(`/api/business/admin/audit?limit=${limit}`),
};

/** Money formatting for the admin surface — integer minor units, one place. */
export const formatMinor = (minor: number | null | undefined, currency = 'GHS'): string => {
  if (minor === null || minor === undefined) return '—';
  const symbol = currency === 'GHS' ? '₵' : `${currency} `;
  const whole = Math.trunc(Math.abs(minor) / 100);
  const cents = String(Math.abs(minor) % 100).padStart(2, '0');
  return `${minor < 0 ? '-' : ''}${symbol}${whole.toLocaleString('en-GB')}.${cents}`;
};

/* ------------------------------------------------------------------------- */
/* Phase 8 — modules                                                          */
/* ------------------------------------------------------------------------- */

export type ModuleLifecycle = 'draft' | 'active' | 'paused' | 'archived';

export interface BusinessModule {
  id: string;
  slug: string;
  name: string;
  description: string;
  lifecycle: ModuleLifecycle;
  lifecycleLabel: string;
  capabilities: string[];
  branding: { displayName: string; tagline: string; accent: string; icon: string };
  publicVisible: boolean;
  editable: boolean;
  transactable: boolean;
  readOnly: boolean;
  createdBy: number | null;
  lifecycleNote: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ModuleDetail extends BusinessModule {
  sections: string[];
  capabilityLabels: Array<{ key: string; label: string; note: string; required: boolean }>;
  permissions: { publicVisible: boolean; editable: boolean; transactable: boolean; acceptsEnquiries: boolean; readOnly: boolean };
}

export interface ModuleDashboard {
  module: { id: string; name: string; lifecycle: ModuleLifecycle; lifecycleLabel: string };
  permissions: ModuleDetail['permissions'];
  counts: {
    newEnquiries: number; openRequests: number; quotations: number;
    staff: number; publishedProducts: number; draftProducts: number;
  };
  inventory: { tracked: number; belowReorder: number } | null;
  financials: { available: boolean; reason?: string; source?: string; note?: string };
  capabilities: string[];
  sections: string[];
}

export interface ModuleStaff {
  userId: number;
  name: string | null;
  email: string | null;
  capabilities: string[];
  roles: string[];
  suspended: boolean;
  suspendedReason: string | null;
  firstGrantedAt: string | null;
  lastGrantedAt: string | null;
}

export interface CapabilityOption {
  key: string;
  label: string;
  note: string;
  required: boolean;
}

/**
 * Module administration client.
 *
 * Kept separate from `businessAdminApi` because these routes are about the *platform*
 * rather than one module's catalogue, and because the module id belongs in the path of
 * every call — which is the whole point of Phase 8's scoping. Making the id a required
 * first argument means a call that forgets it will not compile.
 */
export const moduleApi = {
  list: () => request<BusinessModule[]>('/api/business/modules'),

  create: (input: {
    name: string; description?: string; id?: string; slug?: string;
    capabilities?: string[];
    branding?: { displayName?: string; tagline?: string; accent?: string; icon?: string };
  }) => request<BusinessModule>('/api/business/modules', {
    method: 'POST', body: JSON.stringify(input),
  }),

  detail: (moduleId: string) =>
    request<ModuleDetail>(`/api/business/admin/modules/${encodeURIComponent(moduleId)}`),

  update: (moduleId: string, patch: {
    name?: string; description?: string; capabilities?: string[];
    branding?: { displayName?: string; tagline?: string; accent?: string; icon?: string };
  }) => request<BusinessModule>(`/api/business/admin/modules/${encodeURIComponent(moduleId)}`, {
    method: 'PUT', body: JSON.stringify(patch),
  }),

  lifecycle: (moduleId: string, status: ModuleLifecycle, options: { confirm?: boolean; note?: string } = {}) =>
    request<BusinessModule>(`/api/business/admin/modules/${encodeURIComponent(moduleId)}/lifecycle`, {
      method: 'POST', body: JSON.stringify({ status, ...options }),
    }),

  dashboard: (moduleId: string) =>
    request<ModuleDashboard>(`/api/business/admin/modules/${encodeURIComponent(moduleId)}/dashboard`),

  staff: (moduleId: string) =>
    request<ModuleStaff[]>(`/api/business/admin/modules/${encodeURIComponent(moduleId)}/staff`),

  addStaff: (moduleId: string, input: { userId: number; roleKey?: string; capabilities?: string[] }) =>
    request<{ userId: number; module: string; roleKey: string | null; applied: string[] }>(
      `/api/business/admin/modules/${encodeURIComponent(moduleId)}/staff`,
      { method: 'POST', body: JSON.stringify(input) },
    ),

  removeStaff: (moduleId: string, userId: number) =>
    request<{ userId: number; module: string }>(
      `/api/business/admin/modules/${encodeURIComponent(moduleId)}/staff/${userId}`,
      { method: 'DELETE' },
    ),

  setSuspension: (moduleId: string, userId: number, suspended: boolean, reason?: string) =>
    request<{ userId: number; module: string; suspended: boolean }>(
      `/api/business/admin/modules/${encodeURIComponent(moduleId)}/staff/${userId}/suspension`,
      { method: 'POST', body: JSON.stringify({ suspended, reason }) },
    ),

  capabilityOptions: () =>
    request<CapabilityOption[]>('/api/business/admin/module-capabilities'),
};
