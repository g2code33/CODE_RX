/**
 * CODE Rx — Sampling (Phase 1) frontend client.
 *
 * Sampling is a standalone workspace, not a Class & Group tab: it has its own
 * routes, its own screens and its own two credentials.
 *
 *   #sampling                     organizer workspace (Society member session)
 *   #sampling/game/<id>           one game's monitoring + link desk
 *   #sampling/team/<token>        a team's play screen (the link IS the key)
 *
 * Organizer calls ride the existing member bearer token; team calls carry only
 * the team token in the URL and are sent without any member credential.
 */

import { API_BASE } from './cloudflare';
import { STUDENT_SESSION_HEADER, studentSession } from './cgm';

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// M14: the Splash Studio is a third view of one game, reachable by its own
// address so an organiser can keep it open beside the board.
export type SamplingGameView = 'monitor' | 'consignments' | 'splash';

export type SamplingRoute =
  | { page: 'home' }
  | { page: 'game'; id: number; view?: SamplingGameView }
  | { page: 'team'; token: string }
  // M10/M11: a share link asks to join; a participant link is one person's own
  // record. They are different credentials and therefore different routes.
  | { page: 'join'; token: string }
  | { page: 'me'; token: string };

export const parseSamplingHash = (hash: string): SamplingRoute | null => {
  const raw = String(hash || '');
  if (!/^#sampling(?:\/|$)/.test(raw)) return null;
  const rest = raw.slice('#sampling'.length).replace(/^\//, '');
  if (!rest) return { page: 'home' };
  const [kind, ...tail] = rest.split('/');
  if (kind === 'game') {
    const id = Number(decodeURIComponent(tail[0] || '').trim());
    if (!Number.isFinite(id) || id <= 0) return { page: 'home' };
    // The consignment studio and the Splash Studio are sub-views of one game,
    // not extra pages.
    const sub = String(tail[1] || '').trim();
    const view: SamplingGameView = sub === 'consignments' ? 'consignments' : sub === 'splash' ? 'splash' : 'monitor';
    return { page: 'game', id: Math.floor(id), view };
  }
  const value = decodeURIComponent(tail.join('/') || '').trim();
  if (kind === 'team' && value) return { page: 'team', token: value };
  if (kind === 'join' && value) return { page: 'join', token: value };
  if (kind === 'me' && value) return { page: 'me', token: value };
  return { page: 'home' };
};

export const samplingHash = (route: SamplingRoute): string => {
  if (route.page === 'game') {
    if (route.view === 'consignments') return `#sampling/game/${route.id}/consignments`;
    if (route.view === 'splash') return `#sampling/game/${route.id}/splash`;
    return `#sampling/game/${route.id}`;
  }
  if (route.page === 'team') return `#sampling/team/${route.token}`;
  if (route.page === 'join') return `#sampling/join/${route.token}`;
  if (route.page === 'me') return `#sampling/me/${route.token}`;
  return '#sampling';
};

/** Navigates without leaving the app: the workspace listens to hashchange. */
export const goToSampling = (route: SamplingRoute): void => {
  if (typeof window === 'undefined') return;
  const next = samplingHash(route);
  if (window.location.hash === next) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else window.location.hash = next;
};

// ---------------------------------------------------------------------------
// Types (mirroring the Worker snapshots)
// ---------------------------------------------------------------------------

export type SamplingGameStatus = 'draft' | 'active' | 'paused' | 'completed' | 'ended';

/** M16 — what an edit to a team actually changed (server-reported). */
export interface TeamEditChange {
  teamId: number;
  name: string;
  previousName: string;
  expiresAt: string | null;
}

export type SamplingLifecycle = 'draft' | 'ready' | 'active' | 'paused' | 'completed' | 'cancelled' | 'archived';

export interface SamplingGameSummary {
  id: number;
  title: string;
  instructions: string | null;
  status: SamplingGameStatus;
  statusLabel: string;
  lifecycle?: SamplingLifecycle;
  lifecycleLabel?: string;
  publishedAt?: string | null;
  archivedAt?: string | null;
  requireConsignments?: boolean;
  defaultConsignmentVisibility?: ConsignmentVisibility;
  gameMode?: 'competitive' | 'fair_selection';
  totalNumbers: number;
  teamCount: number;
  turn: number;
  turnNumber: number;
  currentTeamId: number | null;
  currentTeamName: string | null;
  drawnCount: number;
  remaining: number;
  progress: number;
  startedAt: string | null;
  pausedAt: string | null;
  completedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  latestDraw: { number: number; teamId: number } | null;
  organizer?: string;
  /** M13 — the spinning rules in force, as the server states them. */
  spinning?: SpinningRulesView;
}

// ---------------------------------------------------------------------------
// M13 — flexible team spinning
// ---------------------------------------------------------------------------

export type SpinConditionType =
  | 'previous_outcome_resolved'
  | 'organiser_approval'
  | 'another_team_spun'
  | 'min_wait_seconds';

export type SpinConditionMode = 'all' | 'any';

export type SpinCondition =
  | { type: 'previous_outcome_resolved' }
  | { type: 'organiser_approval' }
  | { type: 'another_team_spun' }
  | { type: 'min_wait_seconds'; seconds: number };

/** What an organiser saves. The server validates every field again. */
export interface SpinPolicy {
  anytime: boolean;
  maxSpins: number | null;
  conditionMode: SpinConditionMode;
  conditions: SpinCondition[];
}

export type SpinReasonCode =
  | 'GAME_NOT_ACTIVE'
  | 'TEAM_NOT_ELIGIBLE'
  | 'WAITING_FOR_TURN'
  | 'SPIN_LIMIT_REACHED'
  | 'NO_NUMBERS_AVAILABLE'
  | 'PREVIOUS_OUTCOME_PENDING'
  | 'ORGANISER_APPROVAL_REQUIRED'
  | 'ANOTHER_TEAM_SPIN_REQUIRED'
  | 'WAITING_PERIOD_NOT_ELAPSED';

export interface SpinConditionResult {
  type: SpinConditionType;
  label: string;
  satisfied: boolean;
  detail: string;
  waitSeconds?: number;
}

/** The rules as the server states them, for anybody who can see the game. */
export interface SpinningRulesView {
  anytime: boolean;
  maxSpins: number | null;
  conditionMode: SpinConditionMode;
  conditions: Array<{ type: SpinConditionType; label: string; seconds?: number }>;
  summary: string;
}

/** The eligibility block on the team screen. */
export interface SpinEligibilityView {
  policy: SpinningRulesView;
  eligible: boolean;
  code: SpinReasonCode | null;
  message: string | null;
  reasons: Array<{ code: SpinReasonCode; message: string }>;
  spinCount: number;
  maxSpins: number | null;
  remaining: number | null;
  exhausted: boolean;
  anytime: boolean;
  isMyTurn: boolean;
  turnRequired: boolean;
  firstSpin: boolean;
  conditionMode: SpinConditionMode;
  conditions: SpinConditionResult[];
  retryAfterSeconds: number | null;
  approvalRequired: boolean;
  approvalPending: boolean;
  poolRemaining: number;
  gameStatus: SamplingGameStatus;
  reasonLabel: string | null;
}

/** The organiser's per-team spin state. */
export interface TeamSpinState {
  count: number;
  maxSpins: number | null;
  remaining: number | null;
  exhausted: boolean;
  eligible: boolean;
  code: SpinReasonCode | null;
  reasonLabel: string | null;
  message: string | null;
  conditions: SpinConditionResult[];
  approvalRequired: boolean;
  approvalPending: boolean;
  retryAfterSeconds: number | null;
}

export interface SpinningSummary {
  teams: number;
  eligible: number;
  exhausted: number;
  awaitingConditions: number;
  allExhausted: boolean;
  gameStillRunning: boolean;
  completion: string;
}

export interface SamplingTeamSummary {
  id: number;
  name: string;
  position: number;
  status: 'active' | 'revoked';
  drawCount: number;
  numbers: number[];
  lastDrawAt: string | null;
  link?: string | null;
  tokenHint?: string;
  tokenSealed?: boolean;
  accessExpiresAt?: string | null;
  accessExpired?: boolean;
  /** M13 — only the organiser's snapshot carries this. */
  spin?: TeamSpinState | null;
}

export interface SamplingDraw {
  teamId: number;
  teamName: string;
  number: number;
  turn: number;
  drawnAt: string;
}

export interface SamplingEvent {
  id: number;
  action: string;
  actor: string;
  actorType: string;
  detail: Record<string, unknown>;
  at: string;
}

// ---------------------------------------------------------------------------
// M3 — claims
// ---------------------------------------------------------------------------

export type ClaimStatus = 'pending' | 'claimed' | 'fulfilled' | 'expired' | 'disputed' | 'cancelled';

export interface ClaimOutcome {
  title: string;
  category: string;
  categoryLabel: string;
  description: string | null;
  instructions: string | null;
  rewardValue: string | null;
  rewardPoints: number;
}

export interface ParticipantClaim {
  id: number;
  number: number;
  status: ClaimStatus;
  statusLabel: string;
  statusShort: string;
  tone: string;
  awardedAt: string;
  claimedAt: string | null;
  expiresAt: string | null;
  expired: boolean;
  verificationRequired: boolean;
  canClaim: boolean;
  outcome: ClaimOutcome | null;
  sealed: boolean;
}

export interface OrganizerClaimView {
  id: number;
  number: number;
  teamId: number;
  teamName: string;
  title: string;
  category: string;
  categoryLabel: string;
  status: ClaimStatus;
  statusLabel: string;
  verificationRequired: boolean;
  awardedAt: string;
  claimedAt: string | null;
  expiresAt: string | null;
  expired: boolean;
}

export interface ClaimsSummary {
  total: number;
  byStatus: Record<ClaimStatus, number>;
  pending: number;
}

export interface OrganizerGameBundle {
  game: SamplingGameSummary;
  organizer: string;
  organizerName?: string;
  ownerUserId: number | null;
  teams: SamplingTeamSummary[];
  draws: SamplingDraw[];
  events: SamplingEvent[];
  canManage: boolean;
  consignments?: {
    coverage: CoverageReport;
    locked: boolean;
    lockReason: string | null;
  };
  claims?: {
    summary: ClaimsSummary;
    latest: OrganizerClaimView[];
  };
  /** M13 — rules plus each team's counters and the honest exhaustion summary. */
  spinning?: {
    policy: SpinningRulesView;
    summary: SpinningSummary;
  };
}

export type GameOwnership = 'society' | 'member';

export interface OwnedGameSummary extends SamplingGameSummary {
  ownership: GameOwnership;
  isMine: boolean;
  /** M15 — the organiser's own shareable code (`public_id`), owner-only. */
  code?: string;
  /** M15 — live participant count as the server counted it. */
  participants?: number;
}

// ---------------------------------------------------------------------------
// M10–M12 — participants, identity policy, invitations and discovery
// ---------------------------------------------------------------------------

export type IdentityField = 'hidden' | 'optional' | 'required';

export interface IdentityPolicy {
  version: 1;
  displayName: 'required';
  phone: IdentityField;
  email: IdentityField;
}

export type RegistrationMode = 'closed' | 'invitation' | 'open' | 'discovery';

export interface RegistrationSettings {
  mode: RegistrationMode;
  opensAt: string | null;
  closesAt: string | null;
  maxParticipants: number | null;
  requiresApproval: boolean;
  closed: boolean;
  identityPolicy: IdentityPolicy;
}

export interface RegistrationWindow {
  open: boolean;
  reason: string;
}

export type ParticipantStatus = 'pending' | 'active' | 'rejected' | 'removed';

export interface OrganizerParticipant {
  id: number;
  kind: 'member' | 'guest';
  displayName: string;
  teamId: number | null;
  teamName: string | null;
  status: ParticipantStatus;
  statusLabel: string;
  email: string | null;
  phone: string | null;
  invited: number | null;
  erased: boolean;
  joinedAt: string | null;
  approvedAt: string | null;
}

export interface InvitationView {
  id: number;
  kind: 'private' | 'restricted' | 'open';
  label: string | null;
  audience: 'anyone' | 'members' | 'guests';
  maxUses: number | null;
  uses: number;
  requiresApproval: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  hint: string;
  state: 'active' | 'revoked' | 'expired' | 'exhausted';
  link: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface RegistrationPanel {
  settings: RegistrationSettings;
  window: RegistrationWindow;
  participants: OrganizerParticipant[];
  invitations: InvitationView[];
}

export interface ShareDescriptor {
  game: {
    id: number;
    title: string;
    instructions: string | null;
    status: string;
    teamCount: number;
    totalNumbers: number;
    drawnCount: number;
  };
  organizerLabel: string;
  identityPolicy: IdentityPolicy;
  registration: {
    mode: RegistrationMode;
    open: boolean;
    reason: string;
    requiresApproval: boolean;
    closesAt: string | null;
    seatsLeft: number | null;
  };
  invitation: {
    id: number;
    kind: string;
    label: string | null;
    audience: string;
    requiresApproval: boolean;
    expiresAt: string | null;
  } | null;
  viewer: { kind: 'member' | 'guest'; name: string | null };
  alreadyJoined: boolean;
}

export interface ParticipantSelf {
  id: number;
  kind: 'member' | 'guest';
  displayName: string;
  teamId: number | null;
  teamName: string | null;
  status: ParticipantStatus;
  statusLabel: string;
  email: string | null;
  phone: string | null;
  erased: boolean;
  joinedAt: string | null;
}

export interface ParticipantClaim {
  id: number;
  number: number;
  title: string;
  categoryLabel: string;
  status: ClaimStatus;
  statusLabel: string;
  awardedAt: string;
  expiresAt: string | null;
  verificationRequired: boolean;
}

export interface ParticipantBundle {
  game: {
    id: number;
    title: string;
    instructions: string | null;
    status: string;
    totalNumbers: number;
    drawnCount: number;
    teamCount: number;
    organizerLabel: string;
  };
  participant: ParticipantSelf;
  team: { id: number; name: string; position: number; status: string } | null;
  draws: Array<{ number: number; turn: number; drawnAt: string }>;
  claims: ParticipantClaim[];
  claimSummary: ClaimsSummary;
  canParticipate: boolean;
}

export interface JoinOutcome {
  participant?: number;
  status: ParticipantStatus;
  replayed: boolean;
  approvalRequired: boolean;
  team: { id: number; name: string } | null;
  token?: string;
  participantLink: string;
  bundle: ParticipantBundle;
}

export interface DiscoveredGame {
  id: number;
  title: string;
  instructions: string | null;
  status: string;
  /** M15 — the mode the server actually stores (`competitive` | `fair_selection`). */
  gameMode?: 'competitive' | 'fair_selection';
  organizerLabel: string;
  teamCount: number;
  totalNumbers: number;
  drawnCount: number;
  registrationClosesAt: string | null;
  requiresApproval: boolean;
  seatsLeft: number | null;
  joinedStatus: ParticipantStatus | null;
  /** M15 — how many seats are already taken (never a client-side guess). */
  participantCount?: number;
  serverNow?: string;
}

/** M15 — what a game code resolves to, as the server decided it. */
export interface GameCodeLookup {
  game: DiscoveredGame;
  alreadyJoined: boolean;
}

export interface MyParticipation {
  game: {
    id: number;
    title: string;
    status: string;
    totalNumbers: number;
    drawnCount: number;
    organizerLabel: string;
  };
  participant: ParticipantSelf;
}

export interface SamplingWorkspace {
  games: OwnedGameSummary[];
  myGames: OwnedGameSummary[];
  active: OwnedGameSummary[];
  previous: OwnedGameSummary[];
  joined: MyParticipation[];
  organizer: string;
  isPhantom: boolean;
  canCreate: boolean;
}

export interface CoverageReport {
  total: number;
  assigned: number;
  missing: number;
  complete: boolean;
  required: boolean;
  blocking: boolean;
}

export type ConsignmentVisibility = 'public' | 'hidden' | 'organizer';
export type RevealAudience = 'everyone' | 'team' | 'organizer';
export type AssignmentMethod = 'manual' | 'bulk_random' | 'bulk_controlled';
export type ClaimPolicy = 'none' | 'claim' | 'verify';
export type BulkMode = 'random' | 'controlled';

export interface ConsignmentView {
  number: number;
  title: string;
  category: string;
  categoryLabel: string;
  description: string | null;
  instructions: string | null;
  rewardValue: string | null;
  rewardPoints: number;
  imageUrl: string | null;
  documentUrl: string | null;
  claimPolicy: ClaimPolicy;
  fulfilmentRequirements: string | null;
  expiresAt: string | null;
  visibility: ConsignmentVisibility;
  revealAudience: RevealAudience;
  drawnByTeamId: number | null;
  drawnByTeamName: string | null;
  awarded: boolean;
}

export interface OrganizerConsignmentView extends ConsignmentView {
  id: number;
  assignmentMethod: AssignmentMethod;
  batchId: string | null;
  organizerNotes: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConsignmentDraft {
  title: string;
  category: string;
  categoryLabel?: string | null;
  description?: string;
  instructions?: string;
  rewardValue?: string;
  rewardPoints?: number;
  imageUrl?: string;
  documentUrl?: string;
  claimPolicy?: ClaimPolicy;
  fulfilmentRequirements?: string;
  expiresAt?: string;
  organizerNotes?: string;
  visibility?: ConsignmentVisibility;
  revealAudience?: RevealAudience;
}

export interface ConsignmentBoard {
  game: SamplingGameSummary;
  coverage: CoverageReport;
  locked: boolean;
  lockReason: string | null;
  categories: Array<{ id: string; label: string; tone: string }>;
  limits: {
    maxTitle: number; maxDescription: number; maxInstructions: number; maxRewardValue: number;
    maxNotes: number; maxCustomLabel: number; maxUrl: number; maxDefinitions: number;
    maxQuantity: number; maxNumber: number; maxPublicPreview: number;
  };
  consignments: OrganizerConsignmentView[];
  batches: Array<{ batchId: string; count: number; method: AssignmentMethod; createdAt: string }>;
}

export interface BulkPreview {
  planToken: string;
  seed: string;
  mode: BulkMode;
  replaceExisting: boolean;
  required: number;
  available: number;
  rows: Array<{
    number: number; sourceKey: string; title: string; category: string;
    categoryLabel: string; visibility: ConsignmentVisibility; revealAudience: RevealAudience;
  }>;
  summary: Array<{ sourceKey: string; title: string; quantity: number }>;
  coverage: CoverageReport;
}

export interface TeamConsignmentProjection {
  revealed: ConsignmentView[];
  upcoming: ConsignmentView[];
  capped: boolean;
}

export interface TeamGameBundle {
  game: SamplingGameSummary;
  team: {
    id: number;
    name: string;
    position: number;
    status: 'active' | 'revoked';
    numbers: number[];
    drawCount: number;
    lastDrawAt: string | null;
    accessExpiresAt?: string | null;
    accessExpiresSoon?: boolean;
  };
  teams: Array<{
    id: number; name: string; position: number; draws: number[]; drawCount: number;
    status: 'active' | 'revoked'; lastDrawAt: string | null;
  }>;
  draws: SamplingDraw[];
  isMyTurn: boolean;
  /** M13 — counters, rules and exactly which conditions remain. */
  spin?: SpinEligibilityView;
  consignments?: TeamConsignmentProjection;
  /** This team's own claims — never another team's. */
  claims?: ParticipantClaim[];
  hasLink: boolean;
}

export interface SpinResult extends TeamGameBundle {
  draw: { number: number; turn: number; drawnAt: string; teamId: number; teamName: string };
  replayed: boolean;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class SamplingError extends Error {
  status: number;
  code: string | null;
  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = 'SamplingError';
    this.status = status;
    this.code = code;
  }
}

const TIMEOUT_MS = 15_000;
const SPIN_TIMEOUT_MS = 25_000;

const request = async <T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null; timeout?: number; raw?: boolean } = {},
): Promise<T> => {
  const method = options.method || 'GET';
  const headers = new Headers({ Accept: options.raw ? 'text/csv, application/json' : 'application/json' });
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  else {
    // M15 follow-up — a signed-in class student already holds a CGM session, so
    // that session is the only thing sent: no member bearer token is minted, no
    // second SAMPLING credential is stored, and nothing is inferred from the
    // browser beyond the token the server itself issued.
    const student = studentSession.read();
    if (student?.token) headers.set(STUDENT_SESSION_HEADER, student.token);
  }
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeout ?? TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (failure: any) {
    if (failure?.name === 'AbortError') {
      throw new SamplingError('The server took too long to answer. Check your connection and try again.', 0, 'timeout');
    }
    throw new SamplingError('We could not reach the server. Check your connection and try again.', 0, 'offline');
  } finally {
    clearTimeout(timer);
  }

  if (options.raw) {
    const text = await response.text();
    if (!response.ok) throw new SamplingError('The results could not be exported.', response.status);
    return text as unknown as T;
  }

  let json: any = null;
  try { json = await response.json(); } catch { /* non-JSON */ }
  if (!response.ok) {
    throw new SamplingError(
      json?.error || 'The request could not be completed.',
      response.status,
      json?.code || null,
    );
  }
  return (json?.data !== undefined ? json.data : json) as T;
};

const memberToken = async (): Promise<string | null> => {
  const { getToken } = await import('./cloudflare');
  return getToken();
};

const memberRequest = async <T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> => {
  const token = await memberToken();
  return request<T>(path, { ...options, token });
};

// ---------------------------------------------------------------------------
// Organizer surface
// ---------------------------------------------------------------------------

export const sampling = {
  workspace: () => memberRequest<SamplingWorkspace>('/api/sampling/games'),
  create: (body: {
    title?: string;
    totalNumbers: number;
    teamNames: string[];
    instructions?: string;
    spinPolicy?: SpinPolicy;
  }) => memberRequest<OrganizerGameBundle>('/api/sampling/games', { method: 'POST', body }),
  game: (id: number) => memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}`),
  history: (id: number) => memberRequest<{ events: SamplingEvent[] }>(`/api/sampling/games/${id}/history`),
  start: (id: number) => memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/start`, { method: 'POST', body: {} }),
  pause: (id: number) => memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/pause`, { method: 'POST', body: {} }),
  resume: (id: number) => memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/resume`, { method: 'POST', body: {} }),
  end: (id: number, reason?: string) =>
    memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/end`, { method: 'POST', body: { confirm: true, reason } }),
  skip: (id: number, expectedTurn: number, reason?: string) =>
    memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/skip`, {
      method: 'POST',
      body: { confirm: true, expectedTurn, reason },
    }),
  regenerate: (id: number, teamId: number) =>
    memberRequest<{ teamId: number; teamName: string; link: string; hint: string; bundle: OrganizerGameBundle }>(
      `/api/sampling/games/${id}/teams/${teamId}/regenerate`, { method: 'POST', body: { confirm: true } },
    ),
  revoke: (id: number, teamId: number) =>
    memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/teams/${teamId}/revoke`, { method: 'POST', body: { confirm: true } }),
  restore: (id: number, teamId: number) =>
    memberRequest<{ teamId: number; teamName: string; link: string; bundle: OrganizerGameBundle }>(
      `/api/sampling/games/${id}/teams/${teamId}/restore`, { method: 'POST', body: {} },
    ),
  publish: (id: number) => memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/publish`, { method: 'POST', body: {} }),
  archive: (id: number) =>
    memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/archive`, { method: 'POST', body: { confirm: true } }),
  settings: (id: number, patch: {
    requireConsignments?: boolean;
    defaultConsignmentVisibility?: ConsignmentVisibility;
    gameMode?: 'competitive' | 'fair_selection';
  }) => memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/settings`, { method: 'PATCH', body: patch }),

  /** M13 — save the spinning rules; the server validates and audits them. */
  setSpinPolicy: (id: number, policy: SpinPolicy) =>
    memberRequest<OrganizerGameBundle>(`/api/sampling/games/${id}/spin-policy`, { method: 'PATCH', body: policy }),
  approveSpin: (id: number, teamId: number) =>
    memberRequest<{
      approval: {
        id: number; teamId: number; teamName: string; afterTurn: number;
        grantedAt: string; grantedBy: string; created: boolean;
      };
      bundle: OrganizerGameBundle;
    }>(`/api/sampling/games/${id}/teams/${teamId}/spin-approval`, { method: 'POST', body: {} }),
  revokeSpinApproval: (id: number, teamId: number) =>
    memberRequest<{ revoked: number; bundle: OrganizerGameBundle }>(
      `/api/sampling/games/${id}/teams/${teamId}/spin-approval/revoke`, { method: 'POST', body: {} },
    ),

  // --- consignment studio -------------------------------------------------
  consignmentBoard: (id: number) => memberRequest<ConsignmentBoard>(`/api/sampling/games/${id}/consignments`),
  saveConsignment: (id: number, number: number, draft: ConsignmentDraft) =>
    memberRequest<{ consignment: OrganizerConsignmentView; coverage: CoverageReport; board: ConsignmentBoard }>(
      `/api/sampling/games/${id}/numbers/${number}/consignment`, { method: 'PUT', body: draft },
    ),
  removeConsignment: (id: number, number: number) =>
    memberRequest<{ coverage: CoverageReport; board: ConsignmentBoard }>(
      `/api/sampling/games/${id}/numbers/${number}/consignment`, { method: 'DELETE' },
    ),
  setVisibility: (id: number, body: {
    visibility: ConsignmentVisibility;
    revealAudience?: RevealAudience;
    numbers?: number[];
  }) => memberRequest<{ updated: number; coverage: CoverageReport; board: ConsignmentBoard }>(
    `/api/sampling/games/${id}/consignments/visibility`, { method: 'POST', body },
  ),
  bulkPreview: (id: number, body: {
    definitions: Array<ConsignmentDraft & { quantity: number; sourceKey?: string }>;
    mode: BulkMode;
    replaceExisting?: boolean;
    numbers?: number[];
  }) => memberRequest<BulkPreview>(`/api/sampling/games/${id}/consignments/bulk/preview`, { method: 'POST', body }),
  claims: (id: number, status?: ClaimStatus) =>
    memberRequest<{ claims: OrganizerClaimView[]; summary: ClaimsSummary; note: string }>(
      `/api/sampling/games/${id}/claims${status ? `?status=${status}` : ''}`,
    ),
  setTeamAccessExpiry: (id: number, teamId: number, expiresAt: string) =>
    memberRequest<{ teamId: number; teamName: string; expiresAt: string | null; bundle: OrganizerGameBundle }>(
      `/api/sampling/games/${id}/teams/${teamId}/access`, { method: 'PATCH', body: { expiresAt } },
    ),
  /**
   * M16 — edit a team that already exists: its name, and the link's expiry.
   *
   * The server validates the name by the same rules a new game follows, keeps
   * the team's id, link and history, and writes the change to the game's own
   * history and PHANTOM's audit trail.
   */
  updateTeam: (id: number, teamId: number, edit: { name?: string; accessExpiresAt?: string }) =>
    memberRequest<{ changed: TeamEditChange[]; bundle: OrganizerGameBundle }>(
      `/api/sampling/games/${id}/teams/${teamId}`, { method: 'PATCH', body: edit },
    ),
  /** M16 — the same edit for every team at once, all-or-nothing. */
  updateTeams: (id: number, teams: Array<{ id: number; name?: string; accessExpiresAt?: string }>) =>
    memberRequest<{ changed: TeamEditChange[]; bundle: OrganizerGameBundle }>(
      `/api/sampling/games/${id}/teams`, { method: 'PATCH', body: { teams } },
    ),
  bulkApply: (id: number, planToken: string) =>
    memberRequest<{ applied: number; batchId: string; coverage: CoverageReport; board: ConsignmentBoard }>(
      `/api/sampling/games/${id}/consignments/bulk/apply`, { method: 'POST', body: { planToken } },
    ),
  participantPreview: (id: number, teamId?: number) =>
    memberRequest<{ team: { id: number; name: string; position: number }; projection: TeamConsignmentProjection; coverage: CoverageReport }>(
      `/api/sampling/games/${id}/consignments/preview${teamId ? `?teamId=${teamId}` : ''}`,
    ),

  // --- M10/M11 registration, participants, invitations ----------------
  registration: (id: number) => memberRequest<RegistrationPanel>(`/api/sampling/games/${id}/registration`),
  setRegistration: (id: number, body: Partial<RegistrationSettings> & { mode?: RegistrationMode }) =>
    memberRequest<{ settings: RegistrationSettings; window: RegistrationWindow }>(
      `/api/sampling/games/${id}/registration`, { method: 'PATCH', body },
    ),
  participants: (id: number) =>
    memberRequest<{ participants: OrganizerParticipant[]; settings: RegistrationSettings }>(
      `/api/sampling/games/${id}/participants`,
    ),
  setParticipantStatus: (id: number, participantId: number, status: ParticipantStatus) =>
    memberRequest<{ participants: OrganizerParticipant[] }>(
      `/api/sampling/games/${id}/participants/${participantId}`, { method: 'PATCH', body: { status } },
    ),
  eraseParticipant: (id: number, participantId: number) =>
    memberRequest<{ participants: OrganizerParticipant[] }>(
      `/api/sampling/games/${id}/participants/${participantId}/erase`, { method: 'POST', body: {} },
    ),
  rotateParticipantCredential: (id: number, participantId: number) =>
    memberRequest<{ token: string; link: string }>(
      `/api/sampling/games/${id}/participants/${participantId}/credential`, { method: 'POST', body: {} },
    ),
  invitations: (id: number) =>
    memberRequest<{ invitations: InvitationView[]; settings: RegistrationSettings }>(
      `/api/sampling/games/${id}/invitations`,
    ),
  createInvitation: (id: number, body: {
    kind: 'private' | 'restricted' | 'open';
    label?: string;
    audience?: 'anyone' | 'members' | 'guests';
    maxUses?: number | null;
    expiresAt?: string | null;
    requiresApproval?: boolean;
  }) => memberRequest<{ invitation: InvitationView; invitations: InvitationView[] }>(
    `/api/sampling/games/${id}/invitations`, { method: 'POST', body },
  ),
  revokeInvitation: (id: number, invitationId: number) =>
    memberRequest<{ invitations: InvitationView[] }>(
      `/api/sampling/games/${id}/invitations/${invitationId}/revoke`, { method: 'POST', body: {} },
    ),
  discover: () => memberRequest<{ games: DiscoveredGame[]; participations: MyParticipation[] }>('/api/sampling/discover'),
  joinGame: (id: number, body: { displayName?: string; email?: string; phone?: string } = {}) =>
    memberRequest<JoinOutcome>(`/api/sampling/games/${id}/join`, { method: 'POST', body }),
  me: () => memberRequest<{ participations: MyParticipation[]; canCreate: boolean }>('/api/sampling/me'),
  /** M15 — resolve a game code (or id) the server agrees this member may join. */
  resolveCode: (code: string) =>
    memberRequest<GameCodeLookup>(`/api/sampling/codes/${encodeURIComponent(code)}`),

  exportCsv: async (id: number): Promise<string> => {
    const token = await memberToken();
    return request<string>(`/api/sampling/games/${id}/export?format=csv`, { token, raw: true, timeout: 30_000 });
  },
};

// ---------------------------------------------------------------------------
// Share + participant surfaces — credential in the URL, no member token
// ---------------------------------------------------------------------------

export const samplingShare = {
  view: (token: string) => request<ShareDescriptor>(`/api/sampling/share/${encodeURIComponent(token)}`),
  join: (token: string, body: { displayName: string; email?: string; phone?: string }) =>
    request<JoinOutcome>(`/api/sampling/share/${encodeURIComponent(token)}/join`, { method: 'POST', body }),
};

export const samplingParticipant = {
  view: (token: string) => request<ParticipantBundle>(`/api/sampling/participant/${encodeURIComponent(token)}`),
};

// ---------------------------------------------------------------------------
// Team surface — no member credential, ever
// ---------------------------------------------------------------------------

export const samplingTeam = {
  view: (token: string, timeout = TIMEOUT_MS) =>
    request<TeamGameBundle>(`/api/sampling/team/${encodeURIComponent(token)}`, { timeout }),
  spin: (token: string, requestId: string) =>
    request<SpinResult>(`/api/sampling/team/${encodeURIComponent(token)}/spin`, {
      method: 'POST',
      body: { requestId },
      timeout: SPIN_TIMEOUT_MS,
    }),
  /** The owning team claims its own reward. The id is checked server-side. */
  claim: (token: string, claimId: number) =>
    request<{ claim: ParticipantClaim; replayed: boolean; bundle: TeamGameBundle }>(
      `/api/sampling/team/${encodeURIComponent(token)}/claims/${claimId}/claim`,
      { method: 'POST', body: {}, timeout: SPIN_TIMEOUT_MS },
    ),
};

// ---------------------------------------------------------------------------
// Small browser helpers shared by both surfaces
// ---------------------------------------------------------------------------

export const copyText = async (value: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  try {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', 'true');
    area.style.cssText = 'position:fixed;top:-1000px;left:-1000px;';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  } catch {
    return false;
  }
};

/** Native share where the browser supports it; otherwise false to fall back. */
export const shareLink = async (title: string, text: string, url: string): Promise<'shared' | 'unsupported' | 'cancelled'> => {
  try {
    if (navigator.share) {
      await navigator.share({ title, text, url });
      return 'shared';
    }
  } catch (error: any) {
    if (error?.name === 'AbortError') return 'cancelled';
  }
  return 'unsupported';
};

export const downloadText = (filename: string, text: string, type = 'text/csv;charset=utf-8'): void => {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
};

/** A retry-stable id for one spin attempt (kept across network failures). */
const spinKey = (token: string): string => `codeRx_samplingSpin_${token.slice(-12)}`;
export const readSpinKey = (token: string): string | null => {
  try { return sessionStorage.getItem(spinKey(token)); } catch { return null; }
};
export const writeSpinKey = (token: string, value: string | null): void => {
  try {
    if (value) sessionStorage.setItem(spinKey(token), value);
    else sessionStorage.removeItem(spinKey(token));
  } catch { /* private mode */ }
};
export const newRequestId = (): string => {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  } catch { /* older browser */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};
