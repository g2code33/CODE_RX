/**
 * CODE Rx — Splash Studio frontend client (M14).
 *
 * The browser only ever sends CONTENT. It never sends an owner, a publisher or
 * a timestamp that matters: the server derives the organizer from the session,
 * stamps the revision and decides which scheduled announcements are visible.
 */

import { API_BASE } from './cloudflare';

// ---------------------------------------------------------------------------
// Shapes (mirroring the Worker projection)
// ---------------------------------------------------------------------------

export type SplashMode = 'intro_only' | 'announcements_only' | 'both_separate' | 'merged';
export type BlockType = 'heading' | 'paragraph' | 'image' | 'divider' | 'rules' | 'highlight' | 'countdown';
export type AnnouncementStatus = 'draft' | 'scheduled' | 'published' | 'archived';

export type SplashBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'image'; objectId: number; caption: string; alt: string }
  | { type: 'divider' }
  | { type: 'rules'; items: string[] }
  | { type: 'highlight'; title: string; detail: string }
  | { type: 'countdown'; label: string; until: string };

export interface Highlight {
  title: string;
  detail: string;
}

export interface SplashIntro {
  title: string;
  subtitle: string;
  welcome: string;
  description: string;
  organiserName: string;
  organiserContact: string;
  rules: string[];
  instructions: string;
  highlights: Highlight[];
  blocks: SplashBlock[];
}

export interface SplashContent {
  version: 1;
  intro: SplashIntro;
  announcementHeading: string;
  announcementIntro: string;
}

export interface PublishedAnnouncement {
  id: number;
  title: string;
  body: string;
  category: string;
  pinned: boolean;
  publishedAt: string | null;
}

export interface SplashView {
  mode: SplashMode;
  modeLabel: string;
  revisionNo: number;
  publishedAt: string;
  publishedBy: string;
  intro: SplashIntro | null;
  announcementHeading: string;
  announcementIntro: string;
  announcements: PublishedAnnouncement[];
}

export interface Announcement extends PublishedAnnouncement {
  game_id: number;
  status: AnnouncementStatus;
  statusLabel?: string;
  publish_at: string | null;
  archived_at: string | null;
  created_by_label: string;
  created_at: string;
  updated_at: string;
  revision_no: number;
}

export interface RevisionSummary {
  id: number;
  revisionNo: number;
  mode: SplashMode;
  modeLabel: string;
  publishedAt: string;
  publishedBy: string;
  note: string | null;
  title: string;
  blocks: number;
  empty: boolean;
}

export interface SplashWorkspace {
  game: { id: number; title: string; status: string; publicId: string };
  mode: SplashMode;
  modeLabel: string;
  modes: Array<{ id: SplashMode; label: string; description: string }>;
  draft: { ok: true; content: SplashContent } | { ok: false; error: string };
  draftUpdatedAt: string | null;
  draftUpdatedBy: string;
  published: SplashView | null;
  publishedRevisionId: number | null;
  revisions: RevisionSummary[];
  templates: Array<{ id: string; name: string; tagline: string; mode: SplashMode }>;
  announcements: Announcement[];
  canManage: boolean;
  maxImageBytes: number;
}

// ---------------------------------------------------------------------------
// Errors and transport
// ---------------------------------------------------------------------------

export class SplashError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'SplashError';
    this.status = status;
  }
}

const TIMEOUT_MS = 20_000;

const request = async <T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> => {
  const headers = new Headers({ Accept: 'application/json' });
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (failure: any) {
    if (failure?.name === 'AbortError') throw new SplashError('The server took too long to answer. Try again.', 0);
    throw new SplashError('We could not reach the server. Check your connection and try again.', 0);
  } finally {
    clearTimeout(timer);
  }
  let json: any = null;
  try { json = await response.json(); } catch { /* non-JSON */ }
  if (!response.ok) throw new SplashError(json?.error || 'The request could not be completed.', response.status);
  return (json?.data !== undefined ? json.data : json) as T;
};

const memberToken = async (): Promise<string | null> => {
  const { getToken } = await import('./cloudflare');
  return getToken();
};

const memberRequest = async <T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> =>
  request<T>(path, { ...options, token: await memberToken() });

// ---------------------------------------------------------------------------
// Organizer surface
// ---------------------------------------------------------------------------

export const splash = {
  workspace: (gameId: number) => memberRequest<SplashWorkspace>(`/api/sampling/games/${gameId}/splash`),

  saveDraft: (gameId: number, body: { content: SplashContent; mode: SplashMode }) =>
    memberRequest<{ saved: boolean; mode: SplashMode; publishedUntouched: boolean }>(
      `/api/sampling/games/${gameId}/splash/draft`,
      { method: 'PUT', body },
    ),

  publish: (gameId: number, body: { content?: SplashContent; mode?: SplashMode; note?: string }) =>
    memberRequest<{ published: SplashView | null; revision: RevisionSummary | null }>(
      `/api/sampling/games/${gameId}/splash/publish`,
      { method: 'POST', body },
    ),

  applyTemplate: (gameId: number, templateId: string) =>
    memberRequest<{ applied: boolean; template: { id: string; name: string }; mode: SplashMode; draft: SplashContent; announcementsUntouched: boolean }>(
      `/api/sampling/games/${gameId}/splash/template`,
      { method: 'POST', body: { templateId } },
    ),

  revision: (gameId: number, revisionId: number) =>
    memberRequest<{ revision: RevisionSummary; content: { ok: true; content: SplashContent } | { ok: false; error: string }; mode: SplashMode }>(
      `/api/sampling/games/${gameId}/splash/revisions/${revisionId}`,
    ),

  restoreRevision: (gameId: number, revisionId: number) =>
    memberRequest<{ restoredIntoDraft: boolean; revisionNo: number; draft: { ok: boolean; content?: SplashContent }; publishedUntouched: boolean }>(
      `/api/sampling/games/${gameId}/splash/revisions/${revisionId}/restore`,
      { method: 'POST', body: {} },
    ),

  uploadImage: (gameId: number, body: { filename: string; mimeType: string; data: string }) =>
    memberRequest<{ object: { id: number; mime: string; size: number; url: string }; usage: { quotaBytes: number; usedBytes: number; remainingBytes: number; percent: number } }>(
      `/api/sampling/games/${gameId}/splash/images`,
      { method: 'POST', body },
    ),

  announcements: (gameId: number) =>
    memberRequest<{ announcements: Announcement[]; serverTime: string }>(`/api/sampling/games/${gameId}/announcements`),

  createAnnouncement: (gameId: number, body: AnnouncementPayload) =>
    memberRequest<{ announcement: Announcement; serverTime: string }>(
      `/api/sampling/games/${gameId}/announcements`,
      { method: 'POST', body },
    ),

  updateAnnouncement: (gameId: number, announcementId: number, body: AnnouncementPayload | { intent: 'archive' | 'restore' }) =>
    memberRequest<{ announcement: Announcement; serverTime: string }>(
      `/api/sampling/games/${gameId}/announcements/${announcementId}`,
      { method: 'PATCH', body },
    ),
};

export interface AnnouncementPayload {
  title: string;
  body: string;
  category: string;
  pinned: boolean;
  publishAt: string | null;
  intent: 'draft' | 'schedule' | 'publish' | 'archive';
}

// ---------------------------------------------------------------------------
// Read-only surfaces shared by every entry point
// ---------------------------------------------------------------------------

export type SplashSurface =
  | { kind: 'public'; publicId: string }
  | { kind: 'team'; token: string }
  | { kind: 'share'; token: string }
  | { kind: 'participant'; token: string };

export const splashView = async (surface: SplashSurface): Promise<{ splash: SplashView | null; game?: any }> => {
  switch (surface.kind) {
    case 'public':
      return request(`/api/sampling/public/${encodeURIComponent(surface.publicId)}/splash`);
    case 'team':
      return request(`/api/sampling/team/${encodeURIComponent(surface.token)}/splash`);
    case 'share':
      return request(`/api/sampling/share/${encodeURIComponent(surface.token)}/splash`);
    case 'participant':
      return request(`/api/sampling/participant/${encodeURIComponent(surface.token)}/splash`);
    default:
      throw new SplashError('That link cannot show a Splash.', 400);
  }
};

/** A fresh, empty document — the editor's starting point, never a template. */
export const emptyContent = (): SplashContent => ({
  version: 1,
  intro: {
    title: '', subtitle: '', welcome: '', description: '', organiserName: '', organiserContact: '',
    rules: [], instructions: '', highlights: [], blocks: [],
  },
  announcementHeading: 'Announcements',
  announcementIntro: '',
});

export const BLOCK_LABELS: Record<BlockType, string> = {
  heading: 'Heading',
  paragraph: 'Paragraph',
  image: 'Image',
  divider: 'Divider',
  rules: 'Rules list',
  highlight: 'Highlight',
  countdown: 'Countdown',
};
