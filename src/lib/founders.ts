// Founding leaders — frontend client.
//
// The same shapes the API returns (functions/lib/founders.ts). Nothing here can
// reveal a private field: the server only ever sends public ones, and `contact`
// is already filtered by the visibility flags the founder set themselves.

import { API_BASE, getToken } from './cloudflare';

export type FounderContactKind = 'email' | 'phone' | 'whatsapp' | 'x' | 'linkedin' | 'github' | 'website';

export interface FounderContact {
  kind: FounderContactKind;
  label: string;
  value: string;
  href: string;
}

export interface Founder {
  seat: string;
  codename: string;
  roleLabel: string;
  remit: string;
  headline: string;
  bio: string;
  focusAreas: string[];
  achievements: string[];
  photoUrl: string | null;
  contact: FounderContact[];
  editable: boolean;
  updatedAt: string | null;
}

/** The owner's (or PHANTOM's) editable draft — includes unpublished values. */
export interface FounderDraft {
  headline: string;
  bio: string;
  focusAreas: string[];
  achievements: string[];
  photoUrl: string;
  email: string;
  phone: string;
  whatsapp: string;
  emailPublic: boolean;
  phonePublic: boolean;
  whatsappPublic: boolean;
  links: Array<{ kind: string; label: string; handle: string; url: string }>;
  /** Present only when PHANTOM is looking. */
  privateNote?: string;
  memberProfileId?: number | null;
  displayOrder?: number;
}

/** A founder page as its owner sees it: adds the owner-only controls. */
export interface FounderDetail extends Founder {
  published: boolean;
  canEdit: boolean;
  canManagePrivacy: boolean;
  seatRemit: string;
  draft?: FounderDraft;
}

/** PHANTOM's view of a seat while managing it. */
export interface FounderManaged extends Founder {
  published: boolean;
  privateNote: string;
  memberProfileId: number | null;
  displayOrder: number;
  email: string;
  phone: string;
  whatsapp: string;
  emailPublic: boolean;
  phonePublic: boolean;
  whatsappPublic: boolean;
}

export class FounderError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'FounderError';
    this.status = status;
  }
}

const call = async <T,>(endpoint: string, init: RequestInit = {}): Promise<T> => {
  const headers = new Headers(init.headers || {});
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${endpoint}`, { ...init, headers, signal: controller.signal });
  } catch (failure: any) {
    if (failure?.name === 'AbortError') throw new FounderError('The server took too long to answer. Try again.', 0);
    throw new FounderError('Cannot reach the server. Check your connection.', 0);
  } finally {
    clearTimeout(timer);
  }
  let body: any = null;
  try { body = await response.json(); } catch { /* non-JSON */ }
  if (!response.ok || body?.success === false) {
    throw new FounderError(body?.error || `Request failed (${response.status})`, response.status);
  }
  return (body?.data ?? body) as T;
};

export const foundersApi = {
  /** Which founding seat, if any, the signed-in person holds. */
  mine: () => call<{ seat: string | null; published: boolean; canEdit: boolean; isPhantom?: boolean }>('/api/founders/me'),

  /** The published roster. No credentials needed. */
  list: () => call<Founder[]>('/api/founders'),

  /** One founder's page. An unpublished page 404s unless you own it. */
  get: (seat: string) => call<FounderDetail>(`/api/founders/${encodeURIComponent(seat)}`),

  /** A founder saves their own public profile. */
  saveOwn: (seat: string, patch: Record<string, unknown>) =>
    call<Founder>(`/api/founders/${encodeURIComponent(seat)}/me`, { method: 'PUT', body: JSON.stringify(patch) }),

  /** PHANTOM manages any seat, including privacy and publication. */
  manage: (seat: string, patch: Record<string, unknown>) =>
    call<Founder>(`/api/founders/${encodeURIComponent(seat)}`, { method: 'PUT', body: JSON.stringify(patch) }),

  /** PHANTOM's full roster, published or not. */
  manageAll: () => call<FounderManaged[]>('/api/founders/manage/all'),

  /** A founder uploads their own portrait. Returns the public URL to save. */
  uploadPhoto: async (seat: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return call<{ url: string }>(`/api/founders/${encodeURIComponent(seat)}/photo`, { method: 'POST', body: form });
  },
};
