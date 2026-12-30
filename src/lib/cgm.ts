// Class & Group Management — frontend API client.
//
// Two credential namespaces, exactly like the rest of the platform:
//   - organizers and PHANTOM act as Society members through the existing
//     bearer-token client;
//   - students carry a D1-backed session in their own header, stored in
//     sessionStorage, never mixed with the member token.

import { API_BASE } from './cloudflare';

export const STUDENT_SESSION_HEADER = 'X-Code-Rx-Student-Session';
const STUDENT_SESSION_KEY = 'codeRx_cgmStudentSession';
// "Remember me" is always on for students too: the toggle starts ON and the
// session lives in localStorage until the student presses Sign out. Turning it
// off keeps the session only for the tab that created it.
const STUDENT_REMEMBER_KEY = 'codeRx_cgmRememberMe';

/** Remember me is ON unless the student deliberately switched it off. */
export const isStudentRemembered = (): boolean => {
  try { return localStorage.getItem(STUDENT_REMEMBER_KEY) !== 'off'; } catch { return true; }
};

export const setStudentRemembered = (remember: boolean) => {
  try {
    if (remember) localStorage.removeItem(STUDENT_REMEMBER_KEY);
    else localStorage.setItem(STUDENT_REMEMBER_KEY, 'off');
  } catch { /* private mode */ }
};

export interface CgmStudentSession {
  token: string;
  expiresAt: string;
}

export const studentSession = {
  /** The student stays signed in across visits: the session lives in
   * localStorage (its own expiry is still honoured) and any older
   * sessionStorage copy is migrated so nobody is logged out by the upgrade. */
  read(): CgmStudentSession | null {
    const parse = (raw: string | null): CgmStudentSession | null => {
      try {
        if (!raw) return null;
        const parsed = JSON.parse(raw) as CgmStudentSession;
        if (!parsed?.token) return null;
        if (parsed.expiresAt && new Date(parsed.expiresAt.replace(' UTC', 'Z')).getTime() <= Date.now()) return null;
        return parsed;
      } catch { return null; }
    };
    try {
      const stored = parse(localStorage.getItem(STUDENT_SESSION_KEY))
        || parse(sessionStorage.getItem(STUDENT_SESSION_KEY));
      // Migrate an old sessionStorage session so a module upgrade never
      // signs the student out mid-term.
      if (stored) {
        try { localStorage.setItem(STUDENT_SESSION_KEY, JSON.stringify(stored)); } catch { /* private mode */ }
        try { sessionStorage.removeItem(STUDENT_SESSION_KEY); } catch { /* nothing to clear */ }
      }
      return stored;
    } catch { return null; }
  },
  write(session: CgmStudentSession) {
    const remember = isStudentRemembered();
    try {
      (remember ? localStorage : sessionStorage).setItem(STUDENT_SESSION_KEY, JSON.stringify(session));
      (remember ? sessionStorage : localStorage).removeItem(STUDENT_SESSION_KEY);
    } catch {
      /* private mode: the session still works until reload */
    }
  },
  clear() {
    try {
      localStorage.removeItem(STUDENT_SESSION_KEY);
    } catch {
      /* nothing to clear */
    }
    try {
      sessionStorage.removeItem(STUDENT_SESSION_KEY);
    } catch {
      /* nothing to clear */
    }
  },
};

export class CgmError extends Error {
  status: number;
  code: string | null;
  data: any;
  constructor(message: string, status: number, code: string | null = null, data: any = null) {
    super(message);
    this.name = 'CgmError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

// §38 duplicate-submission guard: while one mutating request to an endpoint is
// in flight, a second identical call is refused instead of silently firing twice.
const inFlight = new Set<string>();

// A request that never answers must never wedge the UI: every call carries
// an abort deadline so a dead socket (or a wedged browser tab) surfaces as a
// readable error and releases the duplicate guard instead of spinning.
const CGM_TIMEOUT_MS = 20_000;
const CGM_DOWNLOAD_TIMEOUT_MS = 60_000;

async function cgmFetch(url: string, init: RequestInit, timeoutMs: number = CGM_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (failure: any) {
    if (failure?.name === 'AbortError') {
      throw new CgmError('The server took too long to answer. Check your connection and try again.', 0, 'timeout');
    }
    throw failure;
  } finally {
    clearTimeout(timer);
  }
}

function guardDuplicate(method: string, endpoint: string): () => void {
  if (method === 'GET') return () => undefined;
  const key = `${method} ${endpoint}`;
  if (inFlight.has(key)) throw new CgmError('One moment — that action is already being sent.', 409, 'duplicate');
  inFlight.add(key);
  return () => inFlight.delete(key);
}

async function memberCall<T = any>(endpoint: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = options.method || 'GET';
  const release = guardDuplicate(method, endpoint);
  try {
    const { getToken } = await import('./cloudflare');
    const headers = new Headers({ Accept: 'application/json' });
    const token = getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (options.body !== undefined) headers.set('Content-Type', 'application/json');
    let response: Response;
    try {
      response = await cgmFetch(`${API_BASE}${endpoint}`, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        credentials: 'omit',
        cache: 'no-store',
      });
    } catch (failure: any) {
      if (failure instanceof CgmError) throw failure;
      throw new CgmError('We could not reach Code Rx Society. Check your connection and try again.', 0, 'offline');
    }
    let json: any = null;
    try { json = await response.json(); } catch { /* non-JSON (CSV) */ }
    if (!response.ok) {
      throw new CgmError(json?.error || 'The request could not be completed.', response.status, json?.code || null, json?.data || null);
    }
    return (json?.data !== undefined ? json.data : json) as T;
  } finally {
    release();
  }
}

async function studentCall<T = any>(endpoint: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const release = guardDuplicate(options.method || 'GET', endpoint);
  try {
  const headers = new Headers({ Accept: 'application/json' });
  const session = studentSession.read();
  if (session?.token) headers.set(STUDENT_SESSION_HEADER, session.token);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await cgmFetch(`${API_BASE}${endpoint}`, {
      method: options.method || 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: 'omit',
      cache: 'no-store',
    });
  } catch (failure: any) {
    if (failure instanceof CgmError) throw failure;
    throw new CgmError('We could not reach Code Rx Society. Check your connection and try again.', 0, 'offline');
  }
  let json: any = null;
  try { json = await response.json(); } catch { /* ignore */ }
  if (!response.ok) {
    if (response.status === 401) studentSession.clear();
    throw new CgmError(json?.error || 'The request could not be completed.', response.status, json?.code || null, json?.data || null);
  }
  return (json?.data !== undefined ? json.data : json) as T;
  } finally {
    release();
  }
}

/**
 * A student write that is safe to repeat, so an offline tap is never lost.
 *
 * The action is handed to the outbox FIRST (so a dead tab keeps it), then
 * attempted immediately when a connection exists. If the request cannot reach
 * the server the action stays queued and the student is told plainly that it
 * will send itself — instead of watching a spinner fail.
 */
type OfflineSafeWrite = {
  endpoint: string;
  method: string;
  body: unknown;
  /** What the student did, in their own words. */
  label: string;
};

async function studentWrite(
  write: OfflineSafeWrite,
  options: { alwaysAttempt?: boolean } = {},
): Promise<any> {
  const { queueAction, dropQueuedAction } = await import('./cgmOutbox');
  const queued = queueAction(write);
  const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (offlineNow && !options.alwaysAttempt) {
    return { queued: true, id: queued.id, message: 'Saved on this device — it will send itself when you are back online.' };
  }
  try {
    const data = await studentCall(write.endpoint, { method: write.method, body: write.body });
    dropQueuedAction(queued.id);
    // Anything else waiting behind this one goes out now that we know the
    // connection is alive.
    if (queuedCountSafe()) void flushOutboxNow();
    return data;
  } catch (failure: any) {
    const offline = Number(failure?.status || 0) === 0 || failure?.code === 'offline' || failure?.code === 'timeout';
    if (!offline) { dropQueuedAction(queued.id); throw failure; }
    return { queued: true, id: queued.id, message: 'Saved on this device — it will send itself when you are back online.' };
  }
}

const queuedCountSafe = (): boolean => {
  try { return Number(localStorage.getItem('codeRx_cgmOutbox') ? JSON.parse(localStorage.getItem('codeRx_cgmOutbox') || '[]').length : 0) > 0; } catch { return false; }
};

/** Replay everything waiting, reporting what happened. */
export const flushOfflineActions = async (): Promise<{ sent: number; refused: Array<{ label: string; reason: string }>; remaining: number }> => {
  const { flushOutbox } = await import('./cgmOutbox');
  return flushOutbox(async (action) => {
    await studentCall(action.endpoint, { method: action.method, body: action.body });
  });
};

const flushOutboxNow = async () => { try { await flushOfflineActions(); } catch { /* reported next time */ } };

/** Multipart member call (attachments). */
async function memberFormCall<T = any>(endpoint: string, form: FormData): Promise<T> {
  const release = guardDuplicate('POST', endpoint);
  try {
    const { getToken } = await import('./cloudflare');
    const headers = new Headers({ Accept: 'application/json' });
    const token = getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    let response: Response;
    try {
      response = await cgmFetch(`${API_BASE}${endpoint}`, { method: 'POST', headers, body: form, credentials: 'omit', cache: 'no-store' }, CGM_DOWNLOAD_TIMEOUT_MS);
    } catch (failure: any) {
      if (failure instanceof CgmError) throw failure;
      throw new CgmError('We could not reach Code Rx Society. Check your connection and try again.', 0, 'offline');
    }
    let json: any = null;
    try { json = await response.json(); } catch { /* non-JSON */ }
    if (!response.ok) throw new CgmError(json?.error || 'The request could not be completed.', response.status, json?.code || null, json?.data || null);
    return (json?.data !== undefined ? json.data : json) as T;
  } finally {
    release();
  }
}

/** Report download (CSV, Excel or PDF) for organizers (Bearer-authenticated). */
export async function downloadReport(classId: number, kind: string, format: 'csv' | 'xlsx' | 'pdf' = 'csv') {
  const { getToken } = await import('./cloudflare');
  const headers = new Headers({ Accept: 'text/csv' });
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await cgmFetch(`${API_BASE}/api/cgm/classes/${classId}/reports/${kind}?format=${format}`, { headers, credentials: 'omit' }, CGM_DOWNLOAD_TIMEOUT_MS)
    .catch((failure: any) => { throw failure instanceof CgmError ? failure : new CgmError('The report could not be generated.', 0); });
  if (!response.ok) throw new CgmError('The report could not be generated.', response.status);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `code-rx-${kind}-${classId}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** Roster file upload with mapping/policy (multipart). */
/** Read-only inspection of a roster file: columns, first 4 rows, suggestions. */
export async function previewRosterFile(classId: number, file: File) {
  const { getToken } = await import('./cloudflare');
  const form = new FormData();
  form.append('file', file);
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await cgmFetch(`${API_BASE}/api/cgm/classes/${classId}/roster/preview`, {
    method: 'POST', headers, body: form, credentials: 'omit',
  }, CGM_DOWNLOAD_TIMEOUT_MS);
  const json = await response.json().catch(() => null);
  if (!response.ok) throw new CgmError(json?.error || 'The file could not be read.', response.status);
  return json?.data ?? json;
}

export async function importRosterFile(
  classId: number,
  file: File,
  mapping: Record<string, string>,
  policy: string,
  preview: boolean,
) {
  const { getToken } = await import('./cloudflare');
  const form = new FormData();
  form.append('file', file);
  form.append('mapping', JSON.stringify(mapping));
  form.append('policy', policy);
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await cgmFetch(
    `${API_BASE}/api/cgm/classes/${classId}/roster/import${preview ? '?preview=1' : ''}`,
    { method: 'POST', headers, body: form, credentials: 'omit' },
    CGM_DOWNLOAD_TIMEOUT_MS,
  );
  const json = await response.json().catch(() => null);
  if (!response.ok) {
    throw new CgmError(json?.error || 'The import could not be processed.', response.status, null, json?.data || null);
  }
  return json?.data ?? json;
}

// ---------------------------------------------------------------------------
// Organizer / PHANTOM surface
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// FORCE GET — organizer proposes a destination, PHANTOM approves it, and the
// student still samples normally (the sample lands on the approved group).
// ---------------------------------------------------------------------------
export interface ForceGetGroup {
  id: number; name: string; position: number; capacity: number | null;
  size: number; reserved: number; forced: number;
  /** Live gender composition (members + seats already reserved by approvals). */
  genderCounts?: { male: number; female: number; unknown: number };
  genderPools?: string[];
}
export interface ForceGetDesignation {
  id: number; groupId: number | null; groupName: string | null;
  approvedBy: string | null; approvedAt: string | null;
}
export interface ForceGetStudent {
  id: number; fullName: string; indexNumber: string;
  /** 'male' | 'female' | 'unknown' — the separated rule treats unknown as its own pool. */
  gender?: string;
  eligible: boolean;
  groupId: number | null; groupName: string | null;
  assignmentId: number | null; assignedVia: string | null;
  everAssigned: boolean; rechooseStatus: string | null;
  designation: ForceGetDesignation | null;
}
/** A person on the class roster who has not registered yet — no student identity. */
export interface ForceGetUnregisteredRow {
  id: number; fullName: string; indexNumber: string; gender?: string;
  /** False when the activity only includes selected students (they were never selected). */
  eligible: boolean;
  /** Why they cannot be forced, when `eligible` is false. */
  reason: string | null;
  reservation: { id: number; groupId: number; groupName: string | null; approvedBy: string | null; approvedAt: string | null } | null;
}
export interface ForceGetPendingRequest {
  id: number; version: number; status: string; requesterLabel: string | null;
  submittedAt: string | null; explanation: string | null; studentCount: number;
}
export interface ForceGetRoster {
  activity: {
    id: number; name: string; status: string; className: string | null;
    classCode: string | null; method: string; eligibility: string; genderRule: string;
  };
  canSubmit: boolean;
  groups: ForceGetGroup[];
  students: ForceGetStudent[];
  /** Roster rows that have not registered yet (forced by roster entry id). */
  unregistered?: ForceGetUnregisteredRow[];
  unregisteredCount?: number;
  canForceUnregistered?: boolean;
  pendingRequest: ForceGetPendingRequest | null;
  history: Array<{
    id: number; version: number; status: string; explanation: string | null;
    studentCount: number; requesterLabel: string | null; submittedAt: string | null;
    reviewedAt: string | null; reviewerLabel: string | null; reviewReason: string | null;
  }>;
}
export interface ForceGetItemInput { studentId: number; groupId: number }
/** Destination for a roster row that has no student identity yet. */
export interface ForceGetEntryInput { rosterEntryId: number; groupId: number }
export interface ForceGetSubmitResult {
  requestId: number; version: number; status: string; warnings: string[]; message: string;
}
export interface ForceGetBucket {
  groupId: number; groupName: string; capacity: number | null; size: number;
  reserved: number; projected: number; projectedTotal: number; conflict: boolean;
  /** Set when the projected composition would mix gender pools. */
  genderConflict?: boolean;
  genderCounts?: { male: number; female: number; unknown: number };
  genderPools?: string[];
  students: Array<{
    studentId: number; fullName: string; indexNumber: string;
    currentGroupId: number | null; currentGroupName: string | null;
    sampled: boolean; rechooseState: string | null; destinationGroupId: number;
    gender?: string;
  }>;
}
/**
 * One blocking conflict on a Force Get request. `kind` says whether it is the
 * gender-separated policy or a capacity overflow; the detail names the group,
 * the students involved and where each of them comes from (existing member,
 * reserved approved seat, or this proposal) so PHANTOM can explain it.
 */
export interface ForceGetConflict {
  kind: 'gender' | 'capacity';
  groupId: number;
  groupName: string;
  message: string;
  blocking: boolean;
  pools: string[];
  students: Array<{ studentId: number; fullName?: string; gender: string; role: string }>;
  capacity: number | null;
  projected: number;
  overflow: number;
}
export interface ForceGetRequestDetail {
  request: {
    id: number; version: number; status: string; activityId: number; activityName: string;
    classId: number; className: string | null; classCode: string | null;
    explanation: string | null; studentCount: number; requesterLabel: string | null;
    requestedByProfileId: number | null; submittedAt: string | null;
    reviewerLabel: string | null; reviewedAt: string | null; reviewReason: string | null;
  };
  groups: ForceGetBucket[];
  conflicts: ForceGetConflict[];
  capacityConflicts: Array<{ groupId: number; groupName: string; message: string }>;
  genderRule: string;
  /** False when ANY conflict (gender, capacity, invalid row) blocks approval. */
  canApprove: boolean;
  invalidItems: number;
}
export interface ForceGetQueueRow {
  id: number; version: number; status: string; activityId: number; activityName: string;
  className: string | null; classCode: string | null; requesterLabel: string | null;
  submittedAt: string | null; studentCount: number; explanation: string | null;
  reviewerLabel: string | null; reviewedAt: string | null; reviewReason: string | null;
}

export const cgm = {
  // organizer applications
  applyOrganizer: (body: { institution: string; motivation?: string }) =>
    memberCall('/api/cgm/organizer/apply', { method: 'POST', body }),
  resendOrganizerVerification: () =>
    memberCall('/api/cgm/organizer/resend-verification', { method: 'POST', body: {} }),
  // Shape note: data.application plus delegatedClassIds (PHANTOM registration-
  // approval delegations that unlock the Approvals area for this member).
  organizerStatus: () =>
    memberCall('/api/cgm/organizer/status') as Promise<{ data?: { delegatedClassIds?: number[]; [key: string]: unknown } }>,

  // classes
  createClass: (body: Record<string, unknown>) => memberCall('/api/cgm/classes', { method: 'POST', body }),
  myClasses: () => memberCall('/api/cgm/organizer/classes'),
  classDetail: (classId: number) => memberCall(`/api/cgm/classes/${classId}`),
  // Shared Collections stay inside the organizer workspace and are authorized
  // per-source by the server, not inferred from the currently selected class.
  collections: (includeArchived = false) => memberCall(`/api/cgm/collections${includeArchived ? '?includeArchived=1' : ''}`),
  collectionSources: (kind: 'classes' | 'groups') =>
    memberCall(`/api/cgm/collections/sources?kind=${encodeURIComponent(kind)}`),
  previewCollectionSources: (kind: 'classes' | 'groups', sourceIds: number[]) =>
    memberCall('/api/cgm/collections/preview', { method: 'POST', body: { kind, sourceIds } }),
  collection: (id: number) => memberCall(`/api/cgm/collections/${id}`),
  createCollection: (body: { kind: 'classes' | 'groups'; name: string; description?: string; sourceIds: number[] }) =>
    memberCall('/api/cgm/collections', { method: 'POST', body }),
  updateCollection: (id: number, body: { name?: string; description?: string }) =>
    memberCall(`/api/cgm/collections/${id}`, { method: 'PATCH', body }),
  addCollectionSource: (id: number, kind: 'class' | 'group', sourceId: number) =>
    memberCall(`/api/cgm/collections/${id}/sources`, { method: 'POST', body: { kind, sourceId } }),
  removeCollectionSource: (id: number, kind: 'class' | 'group', sourceId: number) =>
    memberCall(`/api/cgm/collections/${id}/sources/${kind}/${sourceId}`, { method: 'DELETE' }),
  submitCollection: (id: number) => memberCall(`/api/cgm/collections/${id}/submit`, { method: 'POST', body: {} }),
  archiveCollection: (id: number) => memberCall(`/api/cgm/collections/${id}/archive`, { method: 'POST', body: {} }),
  restoreCollection: (id: number) => memberCall(`/api/cgm/collections/${id}/restore`, { method: 'POST', body: {} }),
  collectionActivities: (id: number) => memberCall(`/api/cgm/collections/${id}/activities`),
  previewCollectionActivityParticipants: (id: number) => memberCall(`/api/cgm/collections/${id}/participants/preview`, { method: 'POST', body: {} }),
  createCollectionActivity: (id: number, body: Record<string, unknown>) => memberCall(`/api/cgm/collections/${id}/activities`, { method: 'POST', body }),
  collectionAnnouncements: (id: number) => memberCall(`/api/cgm/collections/${id}/announcements`),
  createCollectionAnnouncement: (id: number, body: Record<string, unknown>) => memberCall(`/api/cgm/collections/${id}/announcements`, { method: 'POST', body }),
  collectionReport: (id: number, activityId?: number) => memberCall(`/api/cgm/collections/${id}/reports${activityId ? `?activityId=${activityId}` : ''}`),
  createCollectionAttendanceSession: (activityId: number, body: { title: string; sessionDate: string }) => memberCall(`/api/cgm/activities/${activityId}/collection-attendance-sessions`, { method: 'POST', body }),
  collectionAttendanceSession: (sessionId: number) => memberCall(`/api/cgm/attendance-sessions/${sessionId}/collection`),
  recordCollectionAttendance: (sessionId: number, records: Array<Record<string, unknown>>) => memberCall(`/api/cgm/attendance-sessions/${sessionId}/collection-records`, { method: 'POST', body: { records } }),
  correctCollectionAttendance: (recordId: number, status: string, reason: string) => memberCall(`/api/cgm/attendance/records/${recordId}/collection-correct`, { method: 'POST', body: { status, reason } }),
  closeCollectionAttendance: (sessionId: number) => memberCall(`/api/cgm/attendance-sessions/${sessionId}/collection-close`, { method: 'POST', body: {} }),
  updateClass: (classId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/classes/${classId}`, { method: 'PATCH', body }),
  submitClass: (classId: number) => memberCall(`/api/cgm/classes/${classId}/submit`, { method: 'POST', body: {} }),
  passkeyRequests: (classId: number) =>
    memberCall(`/api/cgm/classes/${classId}/passkey-requests`),
  // The passkey desk: every member's passkey state, their tries, their links,
  // and the passkey history of this class.
  passkeyDesk: (classId: number) => memberCall(`/api/cgm/classes/${classId}/passkeys`),
  unlockPasskey: (classId: number, studentId: number) =>
    memberCall(`/api/cgm/classes/${classId}/passkeys/${studentId}/unlock`, { method: 'POST', body: {} }),
  rotatePasskey: (classId: number, studentId: number, reason?: string) =>
    memberCall(`/api/cgm/classes/${classId}/passkeys/${studentId}/rotate`, { method: 'POST', body: { reason } }),
  createPasskeyLinks: (classId: number, body: { studentId?: number; studentIds?: number[]; expiresInHours?: number; note?: string }) =>
    memberCall(`/api/cgm/classes/${classId}/passkeys/links`, { method: 'POST', body }),
  passkeyLinks: (classId: number) => memberCall(`/api/cgm/classes/${classId}/passkeys/links`),
  revokePasskeyLink: (classId: number, linkId: number, reason?: string) =>
    memberCall(`/api/cgm/classes/${classId}/passkeys/links/${linkId}/revoke`, { method: 'POST', body: { reason } }),
  decidePasskeyRequest: (classId: number, requestId: number, decision: 'approve' | 'decline') =>
    memberCall(`/api/cgm/classes/${classId}/passkey-requests/${requestId}/${decision}`, { method: 'POST', body: {} }),
  setPasskeyPrefix: (classId: number, prefix: string) =>
    memberCall(`/api/cgm/classes/${classId}/passkey-prefix`, { method: 'POST', body: { prefix } }),
  rotateEntryPassword: (classId: number, entryPassword: string) =>
    memberCall(`/api/cgm/classes/${classId}/entry-password`, { method: 'POST', body: { entryPassword } }),
  updateSettings: (classId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/classes/${classId}/settings`, { method: 'POST', body }),

  // team + ownership
  addTeamMember: (classId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/classes/${classId}/team`, { method: 'POST', body }),
  updateTeamMember: (classId: number, organizerId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/classes/${classId}/team/${organizerId}`, { method: 'PATCH', body }),
  proposeTransfer: (classId: number, toProfileId: number) =>
    memberCall(`/api/cgm/classes/${classId}/transfer`, { method: 'POST', body: { toProfileId } }),
  acceptTransfer: (classId: number) =>
    memberCall(`/api/cgm/classes/${classId}/transfer/accept`, { method: 'POST', body: {} }),

  // login format workflow
  proposeLoginFormat: (classId: number, format: Record<string, unknown>) =>
    memberCall(`/api/cgm/classes/${classId}/login-format/propose`, { method: 'POST', body: { format } }),
  activateLoginFormat: (classId: number) =>
    memberCall(`/api/cgm/classes/${classId}/login-format/activate`, { method: 'POST', body: {} }),
  cancelLoginFormat: (classId: number) =>
    memberCall(`/api/cgm/classes/${classId}/login-format/cancel`, { method: 'POST', body: {} }),

  // roster
  roster: (classId: number, search = '') =>
    memberCall(`/api/cgm/classes/${classId}/roster${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  rosterImports: (classId: number) => memberCall(`/api/cgm/classes/${classId}/roster/imports`),
  addRosterEntry: (classId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/classes/${classId}/roster/entries`, { method: 'POST', body }),
  updateRosterEntry: (classId: number, entryId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/classes/${classId}/roster/entries/${entryId}`, { method: 'PATCH', body }),
  deleteRosterEntry: (classId: number, entryId: number) =>
    memberCall(`/api/cgm/classes/${classId}/roster/entries/${entryId}`, { method: 'DELETE' }),
  bulkDeleteRosterEntries: (classId: number, ids: number[]) =>
    memberCall(`/api/cgm/classes/${classId}/roster/entries/bulk-delete`, { method: 'POST', body: { ids } }),

  // approvals
  registrations: (classId: number, status = 'pending') =>
    memberCall(`/api/cgm/classes/${classId}/registrations?status=${status}`),
  approveRegistration: (classId: number, requestId: number, reason?: string) =>
    memberCall(`/api/cgm/classes/${classId}/registrations/${requestId}/approve`, { method: 'POST', body: { reason } }),
  rejectRegistration: (classId: number, requestId: number, reason?: string) =>
    memberCall(`/api/cgm/classes/${classId}/registrations/${requestId}/reject`, { method: 'POST', body: { reason } }),
  members: (classId: number, status = 'active') =>
    memberCall(`/api/cgm/classes/${classId}/members?status=${status}`),
  addMember: (classId: number, rosterEntryId: number) =>
    memberCall(`/api/cgm/classes/${classId}/members/add`, { method: 'POST', body: { rosterEntryId } }),
  memberAction: (classId: number, memberId: number, action: 'remove' | 'suspend' | 'restore', reason?: string) =>
    memberCall(`/api/cgm/classes/${classId}/members/${memberId}/${action}`, { method: 'POST', body: { reason } }),
  bulkMemberAction: (classId: number, action: 'suspend' | 'remove', ids: number[], reason?: string) =>
    memberCall(`/api/cgm/classes/${classId}/members/bulk`, { method: 'POST', body: { action, ids, reason } }),
  membershipRequests: (classId: number) => memberCall(`/api/cgm/classes/${classId}/membership-requests`),
  reviewMembership: (classId: number, requestId: number, approve: boolean, reason?: string) =>
    memberCall(`/api/cgm/classes/${classId}/membership-requests/${requestId}/${approve ? 'approve' : 'reject'}`, { method: 'POST', body: { reason } }),
  profileChanges: (classId: number) => memberCall(`/api/cgm/classes/${classId}/profile-changes`),
  reviewProfileChange: (classId: number, requestId: number, approve: boolean, reviewReason?: string) =>
    memberCall(`/api/cgm/classes/${classId}/profile-changes/${requestId}/${approve ? 'approve' : 'reject'}`, { method: 'POST', body: { reviewReason } }),

  // invitations
  invitations: (classId: number) => memberCall(`/api/cgm/classes/${classId}/invitations`),
  createInvitation: (classId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/classes/${classId}/invitations`, { method: 'POST', body }),
  invitationAction: (invitationId: number, action: 'revoke' | 'disable' | 'enable' | 'regenerate') =>
    memberCall(`/api/cgm/invitations/${invitationId}/${action}`, { method: 'POST', body: {} }),

  // activities
  activities: (classId: number) => memberCall(`/api/cgm/classes/${classId}/activities`),
  createActivity: (classId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/classes/${classId}/activities`, { method: 'POST', body }),
  activityDetail: (activityId: number) => memberCall(`/api/cgm/activities/${activityId}`),
  // Every election in the activity in ONE call — the Elections board used to
  // walk each group and then each election, which made one screen dozens of
  // queries on a slow connection.
  activityElections: (activityId: number) => memberCall(`/api/cgm/activities/${activityId}/elections`),
  updateActivity: (activityId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/activities/${activityId}`, { method: 'PATCH', body }),
  activityLifecycle: (activityId: number, action: string, reason?: string) =>
    memberCall(`/api/cgm/activities/${activityId}/lifecycle`, { method: 'POST', body: { action, reason } }),
  duplicateActivity: (activityId: number) =>
    memberCall(`/api/cgm/activities/${activityId}/duplicate`, { method: 'POST', body: {} }),
  saveTemplate: (activityId: number, name: string) =>
    memberCall(`/api/cgm/activities/${activityId}/save-template`, { method: 'POST', body: { name } }),
  templates: (classId: number) => memberCall(`/api/cgm/classes/${classId}/templates`),
  deleteTemplate: (templateId: number) => memberCall(`/api/cgm/templates/${templateId}`, { method: 'DELETE' }),

  // groups
  addGroups: (activityId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/activities/${activityId}/groups`, { method: 'POST', body }),
  generateGroups: (activityId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/activities/${activityId}/generate`, { method: 'POST', body }),
  assignActivityStudent: (activityId: number, studentId: number, groupId: number) =>
    memberCall(`/api/cgm/activities/${activityId}/assign-student`, { method: 'POST', body: { studentId, groupId } }),
  assignRemaining: (activityId: number) =>
    memberCall(`/api/cgm/activities/${activityId}/assign-remaining`, { method: 'POST', body: {} }),
  // FORCE GET (organizer side). Submitting never moves anybody: the request
  // waits for PHANTOM, and the destination only becomes a live designation
  // when PHANTOM approves that exact version.
  forceGetRoster: (activityId: number) =>
    memberCall<ForceGetRoster>(`/api/cgm/activities/${activityId}/force-get`),
  submitForceGet: (activityId: number, items: ForceGetItemInput[], explanation?: string, entries: ForceGetEntryInput[] = []) =>
    memberCall<ForceGetSubmitResult>(`/api/cgm/activities/${activityId}/force-get/requests`, {
      method: 'POST', body: { items, entries, explanation },
    }),
  reviseForceGet: (requestId: number, items: ForceGetItemInput[], explanation?: string, entries: ForceGetEntryInput[] = []) =>
    memberCall<ForceGetSubmitResult>(`/api/cgm/force-get/requests/${requestId}/revise`, {
      method: 'POST', body: { items, entries, explanation },
    }),
  cancelForceGet: (requestId: number) =>
    memberCall<{ status: string }>(`/api/cgm/force-get/requests/${requestId}/cancel`, { method: 'POST', body: {} }),
  forceGetRequest: (requestId: number) =>
    memberCall<ForceGetRequestDetail>(`/api/cgm/force-get/requests/${requestId}`),
  assignStudent: (activityId: number, studentId: number, groupId: number) =>
    memberCall(`/api/cgm/activities/${activityId}/assign-student`, { method: 'POST', body: { studentId, groupId } }),
  swapStudents: (activityId: number, studentIdA: number, studentIdB: number) =>
    memberCall(`/api/cgm/activities/${activityId}/swap-students`, { method: 'POST', body: { studentIdA, studentIdB } }),
  removeAssignment: (assignmentId: number, reason?: string) =>
    memberCall(`/api/cgm/assignments/${assignmentId}/remove`, { method: 'POST', body: { reason } }),
  reviewChangeRequest: (activityId: number, requestId: number, decision: 'approve' | 'reject', reviewReason?: string) =>
    memberCall(`/api/cgm/activities/${activityId}/change-requests/${requestId}/${decision}`, { method: 'POST', body: { reviewReason } }),
  // Re-choose: an organizer REQUESTS that a member picks a group again; only
  // PHANTOM's approval releases the seat and re-opens the choice.
  requestRechoose: (assignmentId: number, reason?: string) =>
    memberCall(`/api/cgm/assignments/${assignmentId}/rechoose`, { method: 'POST', body: { reason } }),
  rechooseRequests: (activityId: number) => memberCall(`/api/cgm/activities/${activityId}/rechoose-requests`),

  // leadership
  leadership: (activityId: number) => memberCall(`/api/cgm/activities/${activityId}/leadership`),
  appointLeader: (groupId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/groups/${groupId}/leaders`, { method: 'POST', body }),
  endLeadership: (appointmentId: number, reason?: string) =>
    memberCall(`/api/cgm/leadership/${appointmentId}/end`, { method: 'POST', body: { reason } }),
  updateLeaderPermissions: (appointmentId: number, permissions: string[]) =>
    memberCall(`/api/cgm/leadership/${appointmentId}/permissions`, { method: 'POST', body: { permissions } }),
  /** Every capability a leader may be granted, with its label and hint. */
  leaderPermissionCatalogue: () => memberCall('/api/cgm/leadership/permissions'),
  /** Change one seat's capabilities — an explicit list, grant and revoke at once. */
  setLeaderPermissions: (appointmentId: number, permissions: string[]) =>
    memberCall(`/api/cgm/leadership/${appointmentId}/permissions`, { method: 'PATCH', body: { permissions } }),
  decideLeaderRequest: (requestId: number, decision: 'approve' | 'reject', reason?: string) =>
    memberCall(`/api/cgm/leader-requests/${requestId}/${decision}`, { method: 'POST', body: { reason } }),
  succession: (groupId: number) => memberCall(`/api/cgm/groups/${groupId}/succession`, { method: 'POST', body: {} }),

  // elections
  createElection: (groupId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/groups/${groupId}/elections`, { method: 'POST', body }),
  electionDetail: (electionId: number) => memberCall(`/api/cgm/elections/${electionId}`),
  electionAction: (electionId: number, action: 'open-voting' | 'close' | 'cancel' | 'restart', reason?: string, extra?: Record<string, unknown>) =>
    memberCall(`/api/cgm/elections/${electionId}/${action}`, { method: 'POST', body: { reason, ...(extra || {}) } }),
  resolveTie: (electionId: number, winnerCandidateId: number, reason?: string) =>
    memberCall(`/api/cgm/elections/${electionId}/tiebreak`, { method: 'POST', body: { winnerCandidateId, reason } }),
  announceWinner: (electionId: number) =>
    memberCall(`/api/cgm/elections/${electionId}/announce`, { method: 'POST', body: {} }),
  /** Delete is a move, not a loss: the whole record goes to the Recycle Bin. */
  deleteElection: (electionId: number, reason: string) =>
    memberCall(`/api/cgm/elections/${electionId}`, { method: 'DELETE', body: { reason } }),

  // recycle bin — every destructive organizer action, reversible
  recycleBin: (classId: number) => memberCall(`/api/cgm/recycle-bin?classId=${classId}`),
  restoreRecycle: (id: number) => memberCall(`/api/cgm/recycle-bin/${id}/restore`, { method: 'POST', body: {} }),

  // announcements
  announcements: (classId: number) => memberCall(`/api/cgm/classes/${classId}/announcements`),
  createAnnouncement: async (classId: number, body: Record<string, unknown>, attachment?: File | null) => {
    if (!attachment) return memberCall(`/api/cgm/classes/${classId}/announcements`, { method: 'POST', body });
    const form = new FormData();
    form.append('title', String(body.title ?? ''));
    form.append('body', String(body.body ?? ''));
    if (body.pinned !== undefined) form.append('pinned', body.pinned ? 'true' : 'false');
    form.append('attachment', attachment);
    return memberFormCall(`/api/cgm/classes/${classId}/announcements`, form);
  },
  announcementReads: (announcementId: number) => memberCall(`/api/cgm/announcements/${announcementId}/reads`),
  remindActivity: (activityId: number) =>
    memberCall(`/api/cgm/activities/${activityId}/reminders`, { method: 'POST', body: {} }),
  planSuccession: (groupId: number, body: { method: 'automatic' | 'appointment' | 'election'; studentId?: number; tieBreak?: string }) =>
    memberCall(`/api/cgm/groups/${groupId}/succession`, { method: 'POST', body }),
  updateAnnouncement: (announcementId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/announcements/${announcementId}`, { method: 'PATCH', body }),
  pinAnnouncement: (announcementId: number) =>
    memberCall(`/api/cgm/announcements/${announcementId}/pin`, { method: 'POST', body: {} }),
  deleteAnnouncement: (announcementId: number) =>
    memberCall(`/api/cgm/announcements/${announcementId}`, { method: 'DELETE' }),
  moderateAnnouncement: (announcementId: number, decision: 'approve' | 'reject' | 'resolve-report', note?: string) =>
    memberCall(`/api/cgm/announcements/${announcementId}/moderate`, { method: 'POST', body: { decision, note } }),

  // whatsapp
  setWhatsApp: (groupId: number, url: string) =>
    memberCall(`/api/cgm/groups/${groupId}/whatsapp`, { method: 'POST', body: { url } }),
  groupDetail: (groupId: number) =>
    memberCall(`/api/cgm/groups/${groupId}`),
  updateGroup: (groupId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/groups/${groupId}`, { method: 'PATCH', body }),
  notifyGroup: (groupId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/groups/${groupId}/notify`, { method: 'POST', body }),
  whatsappAction: (groupId: number, action: 'disable' | 'enable' | 'revoke') =>
    memberCall(`/api/cgm/groups/${groupId}/whatsapp/${action}`, { method: 'POST', body: {} }),

  // attendance
  createAttendanceSession: (activityId: number, body: Record<string, unknown>) =>
    memberCall(`/api/cgm/activities/${activityId}/attendance-sessions`, { method: 'POST', body }),
  attendanceSession: (sessionId: number) => memberCall(`/api/cgm/attendance-sessions/${sessionId}`),
  saveAttendance: (sessionId: number, records: Array<{ studentId: number; status: string; note?: string }>) =>
    memberCall(`/api/cgm/attendance-sessions/${sessionId}/records`, { method: 'POST', body: { records } }),
  closeAttendanceSession: (sessionId: number) =>
    memberCall(`/api/cgm/attendance-sessions/${sessionId}/close`, { method: 'POST', body: {} }),
  correctAttendance: (recordId: number, status: string, reason: string) =>
    memberCall(`/api/cgm/attendance/records/${recordId}/correct`, { method: 'POST', body: { status, reason } }),
  attendanceSummary: (activityId: number) => memberCall(`/api/cgm/activities/${activityId}/attendance-summary`),

  // archives
  archives: (classId: number) => memberCall(`/api/cgm/classes/${classId}/archives`),

  // PHANTOM
  phantomOverview: () => memberCall('/api/cgm/phantom/overview'),
  phantomAttention: () => memberCall('/api/cgm/phantom/attention'),
  phantomAttentionSeen: (tab: string) =>
    memberCall(`/api/cgm/phantom/attention/${encodeURIComponent(tab)}/seen`, { method: 'POST' }),
  phantomOrganizerApplications: (status = '') =>
    memberCall(`/api/cgm/phantom/organizer-applications${status ? `?status=${status}` : ''}`),
  phantomOrganizerAction: (id: number, action: 'approve' | 'reject' | 'correction' | 'suspend' | 'reinstate' | 'revoke', reason?: string) =>
    memberCall(`/api/cgm/phantom/organizer-applications/${id}/${action}`, { method: 'POST', body: { reason } }),
  phantomClasses: (status = '') => memberCall(`/api/cgm/phantom/classes${status ? `?status=${status}` : ''}`),
  phantomClassDetail: (classId: number) => memberCall(`/api/cgm/phantom/classes/${classId}`),
  phantomClassAction: (classId: number, action: 'approve' | 'reject' | 'correction' | 'suspend' | 'reinstate' | 'archive', reason?: string) =>
    memberCall(`/api/cgm/phantom/classes/${classId}/${action}`, { method: 'POST', body: { reason } }),
  phantomCollections: (status = 'pending') => memberCall(`/api/cgm/phantom/collections?status=${encodeURIComponent(status)}`),
  phantomCollectionAction: (collectionId: number, decision: 'approve' | 'reject' | 'suspend' | 'reinstate', reason?: string) =>
    memberCall(`/api/cgm/phantom/collections/${collectionId}/review`, { method: 'POST', body: { decision, reason } }),
  /** The class-wide organizer audit view (filterable, grouped, paged). */
  classAudit: (classId: number, options: { area?: string; q?: string; before?: number; limit?: number } = {}) => {
    const params = new URLSearchParams();
    if (options.area) params.set('area', options.area);
    if (options.q) params.set('q', options.q);
    if (options.before) params.set('before', String(options.before));
    if (options.limit) params.set('limit', String(options.limit));
    const query = params.toString();
    return memberCall(`/api/cgm/classes/${classId}/audit${query ? `?${query}` : ''}`);
  },
  phantomAudit: (classId?: number, action?: string) => {
    const params = new URLSearchParams();
    if (classId) params.set('classId', String(classId));
    if (action) params.set('action', action);
    const query = params.toString();
    return memberCall(`/api/cgm/phantom/audit${query ? `?${query}` : ''}`);
  },
  phantomPolicies: () => memberCall('/api/cgm/phantom/policies'),
  phantomSavePolicies: (policies: Array<{ key: string; value: string }>) =>
    memberCall('/api/cgm/phantom/policies', { method: 'PUT', body: { policies } }),
  phantomModule: (enabled: boolean) => memberCall('/api/cgm/phantom/module', { method: 'POST', body: { enabled } }),
  phantomTransfer: (classId: number, toProfileId: number) =>
    memberCall(`/api/cgm/phantom/classes/${classId}/transfer`, { method: 'POST', body: { toProfileId } }),
  // 'all' by default: a decided request stays in the list, marked approved, so
  // an approval never disappears the moment it is granted.
  phantomSensitiveChanges: (status = 'all') =>
    memberCall(`/api/cgm/phantom/sensitive-changes${status ? `?status=${status}` : ''}`),
  phantomDecideSensitiveChange: (id: number, decision: 'approve' | 'reject', reason?: string) =>
    memberCall(`/api/cgm/phantom/sensitive-changes/${id}/${decision}`, { method: 'POST', body: { reason } }),
  phantomRechooseRequests: (status = 'all') =>
    memberCall(`/api/cgm/phantom/rechoose-requests${status ? `?status=${status}` : ''}`),
  phantomDecideRechoose: (id: number, decision: 'approve' | 'reject', reason?: string) =>
    memberCall(`/api/cgm/phantom/rechoose-requests/${id}/${decision}`, { method: 'POST', body: { reason } }),
  phantomForceGetRequests: (status = 'all') =>
    memberCall<ForceGetQueueRow[]>(`/api/cgm/phantom/force-get/requests${status ? `?status=${status}` : ''}`),
  phantomMoveRequests: (status = 'all') =>
    memberCall(`/api/cgm/phantom/move-requests?status=${status}`),
  phantomDecideMove: (id: number, decision: 'approve' | 'reject', reason?: string) =>
    memberCall(`/api/cgm/phantom/move-requests/${id}/${decision}`, { method: 'POST', body: { reason } }),
  phantomForceGetRequest: (id: number) =>
    memberCall<ForceGetRequestDetail>(`/api/cgm/phantom/force-get/requests/${id}`),
  phantomDecideForceGet: (id: number, decision: 'approve' | 'reject', reason?: string, version?: number) =>
    memberCall<{ status: string; designated?: number; appliedImmediately?: number }>(
      `/api/cgm/phantom/force-get/requests/${id}/${decision}`,
      { method: 'POST', body: { reason, version } },
    ),
  phantomDelegations: () => memberCall('/api/cgm/phantom/delegations'),
  phantomGrantDelegation: (body: { memberId: number; classId: number; maxBatch?: number }) =>
    memberCall('/api/cgm/phantom/delegations', { method: 'POST', body }),
  phantomRevokeDelegation: (id: number) =>
    memberCall(`/api/cgm/phantom/delegations/${id}/revoke`, { method: 'POST', body: {} }),
  phantomOrganizerActivity: () => memberCall('/api/cgm/phantom/organizer-activity'),
  phantomDisputes: () => memberCall('/api/cgm/phantom/disputes'),
  phantomResolveDispute: (id: number, action: 'dismiss' | 'remove', reason?: string) =>
    memberCall(`/api/cgm/phantom/disputes/${id}/resolve`, { method: 'POST', body: { action, reason } }),
};

// ---------------------------------------------------------------------------
// Student surface
// ---------------------------------------------------------------------------

export const cgmStudent = {
  register: async (body: { classCode: string; indexNumber: string; entryPassword: string }) => {
    const data = await studentCall<{ session?: CgmStudentSession }>('/api/cgm/student/register', { method: 'POST', body });
    // Automatic approval returns a live session — persist it exactly like the
    // login session so the dashboard and page reloads stay authenticated.
    if (data?.session) studentSession.write(data.session);
    return data;
  },
  login: async (body: { identifierType: string; identifier: string; passkey: string }) => {
    const data = await studentCall<{ session: CgmStudentSession; student: any }>('/api/cgm/student/login', { method: 'POST', body });
    studentSession.write(data.session);
    return data;
  },
  // ---------- system notifications on the phone (Web Push) ----------
  pushPublicKey: () => studentCall<{ publicKey: string | null; enabled: boolean }>('/api/cgm/student/push/public-key'),
  pushSubscribe: (subscription: any) =>
    studentCall<{ subscribed: boolean }>('/api/cgm/student/push/subscribe', { method: 'POST', body: { subscription } }),
  pushUnsubscribe: (endpoint?: string) =>
    studentCall<{ subscribed: boolean }>('/api/cgm/student/push/unsubscribe', { method: 'POST', body: { endpoint } }),
  logout: async () => {
    try { await studentCall('/api/cgm/student/logout', { method: 'POST', body: {} }); } finally { studentSession.clear(); }
  },
  me: () => studentCall('/api/cgm/student/me'),
  myClasses: () => studentCall('/api/cgm/student/classes'),
  collections: () => studentCall<any[]>('/api/cgm/student/collections'),
  collection: (collectionId: number) => studentCall<any>(`/api/cgm/student/collections/${collectionId}`),
  collectionAnnouncements: (collectionId: number) => studentCall<any[]>(`/api/cgm/student/collections/${collectionId}/announcements`),
  downloadAnnouncementAttachment: (announcementId: number, fileName?: string | null) =>
    downloadStudentAnnouncementAttachment(announcementId, fileName),
  classDashboard: (classId: number) => studentCall(`/api/cgm/student/classes/${classId}`),
  activity: (activityId: number) => studentCall(`/api/cgm/student/activities/${activityId}`),
  selfAssign: (activityId: number, groupId?: number) =>
    studentCall(`/api/cgm/student/activities/${activityId}/assign`, { method: 'POST', body: groupId ? { groupId } : {} }),
  randomDraw: (activityId: number) =>
    studentCall(`/api/cgm/student/activities/${activityId}/random-draw`, { method: 'POST', body: {} }),
  contest: (activityId: number, statement?: string) =>
    studentCall(`/api/cgm/student/activities/${activityId}/contest`, { method: 'POST', body: { statement } }),
  withdrawCandidate: (candidateId: number) =>
    studentCall(`/api/cgm/student/candidates/${candidateId}/withdraw`, { method: 'POST', body: {} }),
  setGender: (gender: string) =>
    studentCall('/api/cgm/student/profile/gender', { method: 'POST', body: { gender } }),
  electionsList: () => studentCall('/api/cgm/student/elections'),
  election: (electionId: number) => studentCall(`/api/cgm/student/elections/${electionId}`),
  vote: (electionId: number, candidateId: number) =>
    studentCall(`/api/cgm/student/elections/${electionId}/vote`, { method: 'POST', body: { candidateId } }),
  requestMove: (groupId: number, toGroupId: number, reason?: string) =>
    studentCall(`/api/cgm/student/groups/${groupId}/request-move`, { method: 'POST', body: { toGroupId, reason } }),
  attendance: () => studentCall('/api/cgm/student/attendance'),
  calendar: () => studentCall('/api/cgm/student/calendar'),
  notifications: () => studentCall('/api/cgm/student/notifications'),
  markRead: (body: { ids?: number[]; all?: boolean }) =>
    studentCall('/api/cgm/student/notifications/read', { method: 'POST', body }),
  requestProfileChange: (body: { field: string; newValue: string; reason?: string }) =>
    studentCall('/api/cgm/student/profile/change', { method: 'POST', body }),
  // Passkeys are system-generated: request with the CURRENT passkey, the
  // organizer approves, then Generate allocates the next unique passkey.
  myPasskeyRequest: () => studentCall('/api/cgm/student/passkey/request'),
  requestPasskeyChange: (classId: number | null, currentPasskey: string) =>
    studentCall('/api/cgm/student/passkey/request', { method: 'POST', body: { classId: classId ?? undefined, currentPasskey } }),
  generatePasskey: () =>
    studentCall('/api/cgm/student/passkey/generate', { method: 'POST', body: {} }),
  // FORGOT-PASSKEY (sign-in page, no session): ask from the login page, the
  // organizer approves, then the same browser collects the new passkey with the
  // one-time claim code it was given. Responses are deliberately identical for
  // unknown identifiers, so this cannot be used to enumerate the roster.
  resetPasskeyRequest: (body: { identifier: string; identifierType?: string; classCode?: string; note?: string }) =>
    studentCall('/api/cgm/student/passkey/reset/request', { method: 'POST', body }),
  resetPasskeyGenerate: (claimCode: string) =>
    studentCall('/api/cgm/student/passkey/reset/generate', { method: 'POST', body: { claimCode } }),
  // One-time passkey links: no session, no approval — the organizer already
  // decided. Inspect first (so the student sees it is really their link), then
  // redeem exactly once.
  passkeyLinkInfo: (code: string) => studentCall(`/api/cgm/passkey-links/${encodeURIComponent(code)}`),
  redeemPasskeyLink: (code: string) =>
    studentCall(`/api/cgm/passkey-links/${encodeURIComponent(code)}/redeem`, { method: 'POST', body: {} }),
  invitationInfo: (code: string) => studentCall(`/api/cgm/invitations/${encodeURIComponent(code)}`),
  joinClass: (code: string) => studentCall('/api/cgm/student/join', { method: 'POST', body: { code } }),
  claimInvitation: (code: string) => studentCall(`/api/cgm/student/invitations/${encodeURIComponent(code)}/claim`, { method: 'POST', body: {} }),
  whatsappClick: (linkId: number) =>
    studentCall(`/api/cgm/whatsapp/${linkId}/click`, { method: 'POST', body: {} }),
  // §31 — per-category notification preferences (security categories pinned server-side)
  notificationPrefs: () => studentCall('/api/cgm/student/notification-prefs'),
  saveNotificationPrefs: (prefs: Array<{ category: string; muted: boolean }>) =>
    studentCall('/api/cgm/student/notification-prefs', { method: 'PUT', body: { prefs } }),

  // LEADER CONSOLE — a leader's tools for THEIR group. Every call is scoped by
  // the seat the server resolves from this session; the permission list on the
  // seat decides which of them answer 403.
  myLeadership: () => studentCall('/api/cgm/student/leadership'),
  leaderGroup: (groupId: number) => studentCall(`/api/cgm/student/leader/groups/${groupId}`),
  // Offline-safe: a topic/agenda edit is repeatable, so a dropped connection
  // queues it instead of losing the leader's typing.
  leaderSaveTopic: (groupId: number, body: { topic?: string; agenda?: string }) =>
    studentWrite({
      endpoint: `/api/cgm/student/leader/groups/${groupId}`, method: 'PATCH', body,
      label: 'Update your group topic & agenda',
    }),
  leaderAnnounce: (groupId: number, body: { title: string; body: string }) =>
    studentCall(`/api/cgm/student/leader/groups/${groupId}/announcements`, { method: 'POST', body }),
  // Offline-safe: a message to the group is queued and sent on reconnect.
  // Offline-safe: a message to the group is queued and sent on reconnect.
  // (It is a plain announcement, so replaying it twice is harmless — and the
  // outbox refuses to queue the same message twice anyway.)
  leaderNotify: (groupId: number, body: { title?: string; message: string }) =>
    studentWrite({
      endpoint: `/api/cgm/student/leader/groups/${groupId}/notify`, method: 'POST', body,
      label: `Message your group${body?.message ? `: “${String(body.message).slice(0, 60)}”` : ''}`,
    }),
  leaderScheduleMeeting: (groupId: number, body: { title: string; startsAt: string; agenda?: string; location?: string; durationMinutes?: number }) =>
    studentCall(`/api/cgm/student/leader/groups/${groupId}/meetings`, { method: 'POST', body }),
  leaderCancelMeeting: (meetingId: number, reason?: string) =>
    studentCall(`/api/cgm/student/leader/meetings/${meetingId}/cancel`, { method: 'POST', body: { reason } }),
  leaderAttendance: (groupId: number) => studentCall(`/api/cgm/student/leader/groups/${groupId}/attendance`),
  leaderMarkAttendance: (groupId: number, body: { sessionId?: number; title?: string; sessionDate?: string; records: Array<{ studentId: number; status: string; note?: string }> }) =>
    studentCall(`/api/cgm/student/leader/groups/${groupId}/attendance`, { method: 'POST', body }),
  leaderAddMember: (groupId: number, studentId: number, reason?: string) =>
    studentCall(`/api/cgm/student/leader/groups/${groupId}/members`, { method: 'POST', body: { studentId, reason } }),
  leaderRemoveMember: (groupId: number, studentId: number, reason?: string) =>
    studentCall(`/api/cgm/student/leader/groups/${groupId}/members/${studentId}/remove`, { method: 'POST', body: { reason } }),
  // 'access' = ask the organizer to OPEN a capability the seat does not hold.
  // The organizer approves it and the tool is live on the leader's next request.
  leaderRequest: (groupId: number, body: { kind: 'add_member' | 'remove_member' | 'issue' | 'access'; permission?: string; studentId?: number; title?: string; reason?: string }) =>
    studentCall(`/api/cgm/student/leader/groups/${groupId}/requests`, { method: 'POST', body }),
};

/** §16 — a student downloads their own attendance, group and leadership records (CSV). */
export async function downloadMyRecords() {
  const headers = new Headers({ Accept: 'text/csv' });
  const session = studentSession.read();
  if (session?.token) headers.set(STUDENT_SESSION_HEADER, session.token);
  const response = await cgmFetch(`${API_BASE}/api/cgm/student/records/export`, { headers, credentials: 'omit' }, CGM_DOWNLOAD_TIMEOUT_MS);
  if (!response.ok) throw new CgmError('Your records could not be exported.', response.status);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'code-rx-my-records.csv';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** Download through the existing student session header so the source-class
 * authorization on the announcement attachment endpoint remains effective. */
export async function downloadStudentAnnouncementAttachment(announcementId: number, fileName?: string | null) {
  const headers = new Headers({ Accept: '*/*' });
  const session = studentSession.read();
  if (session?.token) headers.set(STUDENT_SESSION_HEADER, session.token);
  const response = await cgmFetch(`${API_BASE}/api/cgm/announcements/${announcementId}/attachment`, { headers, credentials: 'omit' }, CGM_DOWNLOAD_TIMEOUT_MS);
  if (!response.ok) {
    let message = 'This attachment is not available through your active source membership.';
    try { message = String((await response.json())?.error || message); } catch { /* non-JSON response */ }
    throw new CgmError(message, response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = String(fileName || `code-rx-announcement-${announcementId}`).replace(/[^\w.-]+/g, '_');
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** §7 — organizer downloads a sample roster template (csv / xlsx / json). */
export async function downloadRosterTemplate(format: 'csv' | 'xlsx' | 'json' = 'csv') {
  const { getToken } = await import('./cloudflare');
  const headers = new Headers({ Accept: '*/*' });
  const token = getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await cgmFetch(`${API_BASE}/api/cgm/roster/template?format=${format}`, { headers, credentials: 'omit' }, CGM_DOWNLOAD_TIMEOUT_MS);
  if (!response.ok) throw new CgmError('The sample template could not be generated.', response.status);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `code-rx-roster-template.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
