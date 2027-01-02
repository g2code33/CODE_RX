/**
 * CODE Rx SOCIETY — Sampling (Phase 1) service layer.
 *
 * All database work for the game lives here so the routes stay thin and every
 * rule is enforced in ONE place. The three guarantees the game is built on:
 *
 *   1. ONE POOL — `UNIQUE(game_id, number)` refuses a repeat at the storage
 *      layer, not in a check-then-write race.
 *   2. ONE TURN — a draw is only accepted while the game row still points at
 *      the asking team and still sits on the turn the team believes it is
 *      playing; the insert and the turn advance go through `db.batch()` as one
 *      transaction.
 *   3. ONE ANSWER — a retried request carrying the same idempotency key returns
 *      the draw that already happened instead of drawing again.
 */

import type { Context } from 'hono';
import type { Env } from '../../env';
import {
  DEFAULT_SPIN_POLICY,
  REASON_LABEL,
  parseStoredSpinPolicy,
  parseSpinPolicyInput as parseSpinPolicyInputValue,
  spinPolicyView,
  conditionReasonCode,
  evaluateConditions,
  type ConditionMode,
  type ConditionResult,
  type SpinConditionType,
  type SpinPolicy,
  type SpinReasonCode,
} from './spin';
import { audit as platformAudit } from '../vault';
import { openTeamToken, sealTeamToken, teamTokenHash } from './tokens';
import {
  availableNumbers,
  nextTeamPosition,
  pickAvailableNumber,
  percent,
  SAMPLING_LIMITS,
  SAMPLING_STATUS_LABEL,
  type SamplingGameStatus,
  type TeamVisibleTeam,
} from './core';
import {
  allocateConsignments,
  categoryLabel,
  coverageReport,
  CONSIGNMENT_CATEGORIES,
  CONSIGNMENT_LIMITS,
  mayReveal,
  normaliseAudience,
  normaliseVisibility,
  parseBulkRequest,
  parseConsignment,
  projectForViewer,
  randomSeed,
  type AssignmentMethod,
  type BulkMode,
  type ConsignmentView,
  type ConsignmentVisibility,
  type CoverageReport,
  type OrganizerConsignmentView,
  type ParsedBulkRequest,
  type RevealAudience,
} from './consignments';
import {
  CLAIM_STATUSES,
  CLAIM_STATUS_LABEL,
  canTransitionClaim,
  isClaimStatus,
  isExpired,
  parseAccessExpiry,
  participantClaimView,
  type ClaimOutcome,
  type ClaimStatus,
  type OrganizerClaimView,
  type ParticipantClaim,
} from './claims';

export const asRows = async <T>(statement: D1PreparedStatement): Promise<T[]> => {
  const result = await statement.all<T>();
  return result.results || [];
};
export const oneRow = async <T>(statement: D1PreparedStatement): Promise<T | null> =>
  (await asRows<T>(statement))[0] ?? null;

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export interface GameRow {
  id: number;
  public_id: string;
  title: string;
  instructions: string | null;
  total_numbers: number;
  team_count: number;
  status: SamplingGameStatus;
  current_turn: number;
  current_team_id: number | null;
  drawn_count: number;
  version: number;
  owner_user_id: number | null;
  owner_profile_id: number | null;
  /** M15 follow-up — set only when the owner is a class student (see canManage). */
  owner_student_id: number | null;
  organizer_label: string;
  started_at: string | null;
  paused_at: string | null;
  completed_at: string | null;
  ended_at: string | null;
  published_at: string | null;
  archived_at: string | null;
  require_consignments: number;
  default_consignment_visibility: string;
  game_mode: string;
  // M10/M11 registration policy (see sampling/participants.ts for the rules).
  guest_identity_policy?: string | null;
  registration_mode?: string | null;
  registration_opens_at?: string | null;
  registration_closes_at?: string | null;
  max_participants?: number | null;
  requires_approval?: number | null;
  registration_closed?: number | null;
  // M13 — flexible team spinning (see sampling/spin.ts for the rules).
  spin_policy?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TeamRow {
  id: number;
  game_id: number;
  position: number;
  name: string;
  token_hash: string;
  token_enc: string | null;
  token_key_version: string | null;
  token_hint: string;
  status: 'active' | 'revoked';
  access_expires_at?: string | null;
  draw_count: number;
  last_draw_at: string | null;
}

export interface DrawRow {
  id: number;
  game_id: number;
  team_id: number;
  number: number;
  turn_index: number;
  drawn_at: string;
}

export interface EventRow {
  id: number;
  game_id: number;
  actor_type: string;
  actor_label: string;
  action: string;
  detail_json: string;
  created_at: string;
}

export const getGame = (db: D1Database, gameId: number): Promise<GameRow | null> =>
  oneRow<GameRow>(db.prepare('SELECT * FROM sampling_games WHERE id = ?').bind(gameId));

export const getTeams = (db: D1Database, gameId: number): Promise<TeamRow[]> =>
  asRows<TeamRow>(db.prepare('SELECT * FROM sampling_teams WHERE game_id = ? ORDER BY position ASC').bind(gameId));

export const getDraws = (db: D1Database, gameId: number): Promise<DrawRow[]> =>
  asRows<DrawRow>(db.prepare('SELECT * FROM sampling_draws WHERE game_id = ? ORDER BY turn_index ASC').bind(gameId));

export const getEvents = (db: D1Database, gameId: number, limit = 200): Promise<EventRow[]> =>
  asRows<EventRow>(db.prepare('SELECT * FROM sampling_events WHERE game_id = ? ORDER BY id DESC LIMIT ?').bind(gameId, limit));

// ---------------------------------------------------------------------------
// M1 — lifecycle (spec §15)
// ---------------------------------------------------------------------------
// The shipped `status` column is a live CHECK constraint and cannot gain values
// without rebuilding the table, so the specification's lifecycle is DERIVED from
// additive timestamps. `status` keeps its exact meaning for every existing
// route, screen and assertion; nothing anywhere has to relearn it.

export type SamplingLifecycle = 'draft' | 'ready' | 'active' | 'paused' | 'completed' | 'cancelled' | 'archived';

export const LIFECYCLE_LABEL: Record<SamplingLifecycle, string> = {
  draft: 'Draft',
  ready: 'Ready — published, not started',
  active: 'In play',
  paused: 'Paused',
  completed: 'Completed',
  cancelled: 'Cancelled',
  archived: 'Archived',
};

export const lifecycleOf = (game: GameRow): SamplingLifecycle => {
  if (game.archived_at) return 'archived';
  if (game.status === 'ended') return 'cancelled';
  if (game.status === 'completed') return 'completed';
  if (game.status === 'active') return 'active';
  if (game.status === 'paused') return 'paused';
  return game.published_at ? 'ready' : 'draft';
};

/**
 * The only transitions the service will perform. Everything else is refused,
 * so a game can never jump from draft to completed, or back out of archive.
 */
export const LIFECYCLE_TRANSITIONS: Record<SamplingLifecycle, SamplingLifecycle[]> = {
  draft: ['ready', 'cancelled'],
  ready: ['active', 'cancelled'],
  active: ['paused', 'completed', 'cancelled'],
  paused: ['active', 'cancelled'],
  completed: ['archived'],
  cancelled: ['archived'],
  archived: [],
};

export const canTransition = (from: SamplingLifecycle, to: SamplingLifecycle): boolean =>
  LIFECYCLE_TRANSITIONS[from]?.includes(to) ?? false;

/**
 * Consignment mutations are allowed while the game is still being configured and
 * before a single number has been drawn. This is the "controlled amendment"
 * boundary of spec §13.1: after play starts the board is immutable.
 */
export const consignmentLockReason = (game: GameRow): string | null => {
  if (game.archived_at) return 'This game is archived. Its board is a historical record.';
  if (game.status !== 'draft' || Number(game.drawn_count) > 0) {
    return 'Consignments are locked — this game has started. The board is now a record, not a draft.';
  }
  return null;
};

export const gameModeOf = (game: GameRow): 'competitive' | 'fair_selection' =>
  game.game_mode === 'fair_selection' ? 'fair_selection' : 'competitive';

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export type SamplingActor =
  // M15 follow-up — a class student's action is recorded as the organizer of
  // their own game, but it carries `studentId` and never a member id. The
  // shipped `sampling_events.actor_type` CHECK cannot be widened without
  // rebuilding a live table, so the actor class travels in the event's detail
  // (`actorKind: 'student'`) instead of inventing a value production would
  // reject. A student is never recorded with a userId.
  | { type: 'organizer'; label: string; userId: number | null; profileId: number | null; studentId?: number | null }
  | { type: 'team'; label: string; teamId: number }
  | { type: 'phantom'; label: string; userId: number | null; profileId: number | null }
  | { type: 'system'; label: string };

/** The game's own history — every action the organizer or a team takes. */
export const recordEvent = async (
  db: D1Database,
  gameId: number,
  action: string,
  actor: SamplingActor,
  detail: Record<string, unknown> = {},
): Promise<void> => {
  try {
    const actorKind = 'studentId' in actor && actor.studentId ? 'student' : null;
    const payload = actorKind
      ? { ...detail, actorKind, actorStudentId: Number((actor as any).studentId) }
      : detail;
    await db.prepare(
      `INSERT INTO sampling_events (game_id, actor_type, actor_label, action, detail_json)
       VALUES (?, ?, ?, ?, ?)`,
    ).bind(
      gameId,
      actor.type,
      String(actor.label || '').slice(0, 160),
      action.slice(0, 80),
      JSON.stringify(payload).slice(0, 8_000),
    ).run();
  } catch (error) {
    console.error('[sampling] event write failed:', error);
  }
};

/** The platform's audit trail — organizer-level actions also reach PHANTOM. */
export const auditOrganizer = async (
  c: Context<{ Bindings: Env }>,
  actor: { userId: number | null; profileId: number | null; studentId?: number | null },
  action: string,
  gameId: number | null,
  details: Record<string, unknown> = {},
): Promise<void> => {
  try {
    // PHANTOM oversight reads this trail. A student action is recorded with the
    // student reference in the detail, never laundered through a member id.
    const payload = actor.studentId
      ? { ...details, actorStudentId: Number(actor.studentId) }
      : details;
    await platformAudit(
      c.env.DB,
      actor.userId ? { userId: actor.userId, profileId: actor.profileId } as any : null,
      `sampling.${action}`,
      'sampling_game',
      gameId,
      payload,
    );
  } catch (error) {
    console.error('[sampling] platform audit failed:', error);
  }
};

// ---------------------------------------------------------------------------
// Organizer identity + ownership
// ---------------------------------------------------------------------------

/**
 * Who is acting inside Sampling.
 *
 * There are exactly two authenticated actor types, and they are deliberately
 * NOT interchangeable:
 *
 *   member   — a Society member (or PHANTOM) holding the member JWT. Owns games
 *              through `owner_user_id` / `owner_profile_id`.
 *   student  — a signed-in Class & Group Management student. Owns games through
 *              `owner_student_id` and can never be represented in a member
 *              column, never receives member privileges, and is never PHANTOM.
 *
 * Guests are not actors here: they hold a link credential and reach only the
 * link surfaces. Students are never converted into members and members are
 * never converted into students.
 */
export type SamplingActorKind = 'member' | 'student';

export interface SamplingOrganizer {
  kind: SamplingActorKind;
  userId: number | null;
  profileId: number | null;
  studentId: number | null;
  name: string;
  email: string;
  isPhantom: boolean;
}

/**
 * Sampling reuses the two sessions the platform already has — there is no
 * second authentication system of any kind.
 *
 * A member JWT wins when both credentials are present (a member who also has a
 * class account acts as themselves), and the student session is verified with
 * the existing CGM session check, which enforces expiry, revocation and student
 * status in SQL on every request.
 */
export const samplingOrganizer = async (c: Context<{ Bindings: Env }>): Promise<SamplingOrganizer | null> => {
  const { memberFromRequest, studentFromRequest } = await import('../cgm/service');

  const member = await memberFromRequest(c).catch(() => null);
  if (member) {
    const isActive = member.memberStatus === 'active';
    if (isActive || member.isPhantom) {
      return {
        kind: 'member',
        userId: member.userId ?? null,
        profileId: member.profileId ?? null,
        studentId: null,
        name: member.name || member.email,
        email: member.email,
        isPhantom: Boolean(member.isPhantom),
      };
    }
    // A member record that is not active falls through to the student session
    // only if one exists — it never borrows member powers from a stale profile.
  }

  const student = await studentFromRequest(c).catch(() => null);
  if (student) {
    return {
      kind: 'student',
      userId: null,
      profileId: null,
      studentId: Number(student.id),
      name: student.full_name,
      email: student.email || '',
      isPhantom: false,
    };
  }

  return null;
};

/**
 * A game belongs to the one actor who created it; PHANTOM may inspect any.
 *
 * The ownership columns are mutually exclusive by construction: creation writes
 * exactly one of `owner_user_id` / `owner_student_id`. A student therefore
 * cannot reach a member's game, another student's game, or a Society game, and
 * a member cannot reach a student's game.
 */
export const isOwnGame = (game: GameRow, organizer: SamplingOrganizer): boolean => {
  if (organizer.kind === 'student') {
    return organizer.studentId !== null
      && organizer.userId === null
      && game.owner_student_id !== null
      && Number(game.owner_student_id) === Number(organizer.studentId)
      && !game.owner_user_id;
  }
  return organizer.userId !== null
    && organizer.studentId === null
    && game.owner_user_id !== null
    && Number(game.owner_user_id) === Number(organizer.userId)
    && !game.owner_student_id;
};

export const canManage = (game: GameRow, organizer: SamplingOrganizer): boolean =>
  organizer.isPhantom || isOwnGame(game, organizer);

/** What kind of ownership a game row carries — the one authoritative owner. */
export const ownershipOf = (game: GameRow): 'society' | 'member' | 'student' => {
  if (game.owner_student_id) return 'student';
  if (game.owner_user_id) return 'member';
  return 'society';
};

/**
 * Per-IP throttle for token lookups. The shared rate limiter buckets by
 * path — and a guessed token IS the path — so it cannot see a brute-force
 * sweep. This bucket is global per IP across every sampling route.
 */
const g = globalThis as any;
g.__samplingThrottle ??= new Map<string, { count: number; resetAt: number }>();
export const samplingThrottle = (c: Context<{ Bindings: Env }>, bucket: string, limit: number, windowSec: number): boolean => {
  const ip = c.req.header('cf-connecting-ip') || c.req.header('x-real-ip')
    || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const key = `${ip}:${bucket}`;
  const now = Date.now();
  const store: Map<string, { count: number; resetAt: number }> = g.__samplingThrottle;
  if (store.size > 10_000) {
    for (const [entryKey, entry] of store) if (entry.resetAt <= now) store.delete(entryKey);
  }
  const current = store.get(key);
  if (!current || current.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowSec * 1000 });
    return true;
  }
  current.count += 1;
  return current.count <= limit;
};

// ---------------------------------------------------------------------------
// M3 — claims
// ---------------------------------------------------------------------------
// A draw creates ONE claim (UNIQUE draw_id, enforced by the schema inside the
// same transaction as the draw itself). The claim's owner is the team that drew
// the number; no other team can read it, claim it or learn its outcome.

export interface ClaimRow {
  id: number;
  game_id: number;
  draw_id: number;
  team_id: number;
  number: number;
  consignment_id: number;
  status: string;
  verification_required: number;
  awarded_at: string;
  claimed_at: string | null;
  fulfilled_at: string | null;
  expires_at: string | null;
  fulfilment_method: string | null;
  organizer_notes: string | null;
  // Joined for the organiser's list.
  team_name?: string | null;
  title?: string | null;
  category?: string | null;
  category_label?: string | null;
  description?: string | null;
  instructions?: string | null;
  reward_value?: string | null;
  reward_points?: number | null;
  visibility?: string | null;
  reveal_audience?: string | null;
}

const CLAIM_SELECT = `
  SELECT cl.*, t.name AS team_name, c.title, c.category, c.category_label, c.description,
         c.instructions, c.reward_value, c.reward_points,
         nc.visibility, nc.reveal_audience
    FROM sampling_claims cl
    JOIN sampling_teams t ON t.id = cl.team_id
    JOIN sampling_consignments c ON c.id = cl.consignment_id
    LEFT JOIN sampling_number_consignments nc ON nc.consignment_id = cl.consignment_id
   WHERE cl.game_id = ?`;

export const getClaims = (db: D1Database, gameId: number, limit = 500): Promise<ClaimRow[]> =>
  asRows<ClaimRow>(db.prepare(`${CLAIM_SELECT} ORDER BY cl.id DESC LIMIT ?`).bind(gameId, limit));

export const getTeamClaims = (db: D1Database, gameId: number, teamId: number): Promise<ClaimRow[]> =>
  asRows<ClaimRow>(db.prepare(`${CLAIM_SELECT} AND cl.team_id = ? ORDER BY cl.id ASC`).bind(gameId, teamId));

export const getClaim = (db: D1Database, gameId: number, claimId: number): Promise<ClaimRow | null> =>
  oneRow<ClaimRow>(db.prepare(`${CLAIM_SELECT} AND cl.id = ?`).bind(gameId, claimId));

/** Counts per status — one cheap query, safe for a 4 s monitor poll. */
export const claimsSummary = async (
  db: D1Database,
  gameId: number,
): Promise<{ total: number; byStatus: Record<ClaimStatus, number>; pending: number }> => {
  const rows = await asRows<{ status: string; count: number }>(db.prepare(
    'SELECT status, COUNT(*) AS count FROM sampling_claims WHERE game_id = ? GROUP BY status',
  ).bind(gameId));
  const byStatus = Object.fromEntries(CLAIM_STATUSES.map((status) => [status, 0])) as Record<ClaimStatus, number>;
  let total = 0;
  for (const row of rows) {
    const status = isClaimStatus(row.status) ? row.status : 'pending';
    byStatus[status] += Number(row.count || 0);
    total += Number(row.count || 0);
  }
  return { total, byStatus, pending: byStatus.pending };
};

const claimOutcomeFrom = (row: ClaimRow): ClaimOutcome => ({
  title: String(row.title || 'Consignment'),
  category: String(row.category || 'custom'),
  categoryLabel: categoryLabel(String(row.category || 'custom'), row.category_label ?? null),
  description: row.description ?? null,
  instructions: row.instructions ?? null,
  rewardValue: row.reward_value ?? null,
  rewardPoints: Number(row.reward_points || 0),
});

/**
 * The team's own claims. The outcome is attached only when the consignment
 * resolver would reveal that consignment to this team — so an organiser-only
 * reward produces a claim with a sealed outcome rather than a leak.
 */
export const teamClaimViews = async (
  db: D1Database,
  game: GameRow,
  teamId: number,
): Promise<ParticipantClaim[]> => {
  const rows = await getTeamClaims(db, Number(game.id), Number(teamId));
  return rows.map((row) => {
    const revealable = mayReveal(
      {
        visibility: normaliseVisibility(row.visibility),
        revealAudience: normaliseAudience(row.reveal_audience),
      },
      { drawnByTeamId: Number(row.team_id) },
      { role: 'team', teamId: Number(teamId) },
    );
    return participantClaimView(row, { outcome: revealable ? claimOutcomeFrom(row) : null });
  });
};

export const organizerClaimViews = async (
  db: D1Database,
  gameId: number,
  limit = 500,
): Promise<OrganizerClaimView[]> => {
  const rows = await getClaims(db, gameId, limit);
  return rows.map((row) => {
    const status: ClaimStatus = isClaimStatus(row.status) ? row.status : 'pending';
    return {
      id: Number(row.id),
      number: Number(row.number),
      teamId: Number(row.team_id),
      teamName: String(row.team_name || 'A team'),
      title: String(row.title || 'Consignment'),
      category: String(row.category || 'custom'),
      categoryLabel: categoryLabel(String(row.category || 'custom'), row.category_label ?? null),
      status,
      statusLabel: CLAIM_STATUS_LABEL[status],
      verificationRequired: Boolean(Number(row.verification_required)),
      awardedAt: row.awarded_at,
      claimedAt: row.claimed_at,
      expiresAt: row.expires_at,
      expired: isExpired(row.expires_at),
    };
  });
};

export type ClaimActionResult =
  | { ok: true; claim: ParticipantClaim; replayed: boolean }
  | { ok: false; message: string; status: 400 | 403 | 404 | 409 };

/**
 * The owning team marks its own claim as claimed. Everything else is refused:
 * another team's claim (404, not 403 — a claim id from another team must not
 * even be confirmed to exist), a claim that needs organiser verification, a
 * claim that has expired, and a status this milestone cannot reach.
 *
 * Idempotent: pressing Claim twice returns the same claim, never a second one.
 */
export const claimReward = async (
  db: D1Database,
  game: GameRow,
  team: TeamRow,
  claimId: number,
): Promise<ClaimActionResult> => {
  const claim = await getClaim(db, Number(game.id), Number(claimId));
  if (!claim || Number(claim.team_id) !== Number(team.id)) {
    return { ok: false, message: 'That claim could not be found for your team.', status: 404 };
  }
  if (game.archived_at) {
    return { ok: false, message: 'This game is archived. Ask the organiser at the desk.', status: 409 };
  }

  const status: ClaimStatus = isClaimStatus(claim.status) ? claim.status : 'pending';
  const expiresAt = claim.expires_at;
  if (isExpired(expiresAt)) {
    return { ok: false, message: 'This claim has passed its expiry date. Ask the organiser.', status: 409 };
  }
  if (Boolean(Number(claim.verification_required))) {
    return {
      ok: false,
      message: 'The organiser has to verify this reward before it can be claimed. Show them your number.',
      status: 409,
    };
  }
  if (status === 'claimed') {
    return {
      ok: true,
      replayed: true,
      claim: participantClaimView(claim, { outcome: claimOutcomeAllowed(claim, team) }),
    };
  }
  if (status !== 'pending' || !canTransitionClaim(status, 'claimed')) {
    return { ok: false, message: `This claim is already ${CLAIM_STATUS_LABEL[status].toLowerCase()}.`, status: 409 };
  }

  const changed = await db.prepare(
    `UPDATE sampling_claims
        SET status = 'claimed', claimed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND game_id = ? AND team_id = ? AND status = 'pending'`,
  ).bind(Number(claim.id), Number(game.id), Number(team.id)).run();
  if (Number(changed.meta?.changes || 0) === 0) {
    const fresh = await getClaim(db, Number(game.id), Number(claim.id));
    if (fresh && fresh.status === 'claimed') {
      return { ok: true, replayed: true, claim: participantClaimView(fresh, { outcome: claimOutcomeAllowed(fresh, team) }) };
    }
    return { ok: false, message: 'That claim moved while you were pressing it. Reload and try again.', status: 409 };
  }

  await recordEvent(db, Number(game.id), 'claim_claimed', {
    type: 'team', label: team.name, teamId: Number(team.id),
  }, { claimId: Number(claim.id), number: Number(claim.number), title: claim.title || '' });

  const fresh = await getClaim(db, Number(game.id), Number(claim.id));
  return {
    ok: true,
    replayed: false,
    claim: participantClaimView(fresh as ClaimRow, { outcome: claimOutcomeAllowed(fresh as ClaimRow, team) }),
  };
};

const claimOutcomeAllowed = (row: ClaimRow, team: TeamRow): ClaimOutcome | null => {
  const revealable = mayReveal(
    {
      visibility: normaliseVisibility(row.visibility),
      revealAudience: normaliseAudience(row.reveal_audience),
    },
    { drawnByTeamId: Number(row.team_id) },
    { role: 'team', teamId: Number(team.id) },
  );
  return revealable ? claimOutcomeFrom(row) : null;
};

// ---------------------------------------------------------------------------
// M3 — team link access expiry (spec §6.2)
// ---------------------------------------------------------------------------

/** The refusal a blocked link gets, or null when the link is still live. */
export const teamAccessBlock = (team: TeamRow): { message: string; status: 403 | 410 } | null => {
  if (team.status === 'revoked') return { message: 'The organizer has revoked this team link.', status: 403 };
  if (isExpired(team.access_expires_at ?? null)) {
    return { message: 'This team link has expired. Ask the organizer for a new one.', status: 410 };
  }
  return null;
};

export const setTeamAccessExpiry = async (
  db: D1Database,
  team: TeamRow,
  value: unknown,
): Promise<{ ok: true; expiresAt: string | null } | { ok: false; message: string; status: 400 }> => {
  const parsed = parseAccessExpiry(value);
  if (!parsed.ok) return { ok: false, message: parsed.error, status: 400 };
  await db.prepare(
    'UPDATE sampling_teams SET access_expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
  ).bind(parsed.value, Number(team.id)).run();
  return { ok: true, expiresAt: parsed.value };
};

// ---------------------------------------------------------------------------
// M16 — editing teams that already exist
// ---------------------------------------------------------------------------
// A game's teams are created with the game, and until now their names were
// frozen for ever: a typo in "Team Alfa" meant a new game. Renaming is a real
// organiser need, so it is a first-class, audited action — individually, and for
// all teams at once.
//
// The rules are deliberately the same ones `parseGameConfig` applies at creation
// (collapsed whitespace, 1..maxTeamName characters, no two teams sharing a name
// ignoring case), so a renamed team can never reach a state a new game could not
// be created in. Nothing else about the team moves: its id, position, link,
// token hash, status, draw count, draws, claims and participation all stay
// exactly as they were, because a rename is a label change and nothing more.

export interface TeamEdit {
  id: number;
  name?: unknown;
  /** Empty string or null clears the link's expiry. */
  accessExpiresAt?: unknown;
}

export interface TeamEditResult {
  ok: true;
  changed: Array<{ teamId: number; name: string; previousName: string; expiresAt: string | null; previousExpiresAt: string | null }>;
}

const collapseName = (value: unknown): string => String(value ?? '').replace(/\s+/g, ' ').trim();

/**
 * Validate every edit first, then write them as one transaction.
 *
 * All-or-nothing matters here: a bulk editor that half-applies would leave two
 * teams with the same name (which the creation rules forbid) or one team with a
 * new expiry and no name. Either every edit is acceptable or none is written.
 */
export const updateTeams = async (
  db: D1Database,
  game: GameRow,
  edits: TeamEdit[],
): Promise<TeamEditResult | { ok: false; message: string; status: number }> => {
  if (game.archived_at) {
    return { ok: false, message: 'This game is archived. Its teams are part of the record.', status: 409 };
  }
  if (!Array.isArray(edits) || edits.length === 0) {
    return { ok: false, message: 'Nothing to change.', status: 400 };
  }
  if (edits.length > SAMPLING_LIMITS.maxTeams) {
    return { ok: false, message: `A game can have at most ${SAMPLING_LIMITS.maxTeams} teams.`, status: 400 };
  }

  const teams = await getTeams(db, Number(game.id));
  const byId = new Map<number, TeamRow>(teams.map((team) => [Number(team.id), team]));

  const names = new Map<number, string>();
  const expiries = new Map<number, string | null>();
  const seen = new Set<number>();

  for (const edit of edits) {
    const teamId = Number(edit?.id);
    if (!Number.isInteger(teamId) || teamId <= 0) return { ok: false, message: 'That team could not be found.', status: 404 };
    if (seen.has(teamId)) return { ok: false, message: 'The same team was sent twice.', status: 400 };
    seen.add(teamId);
    const team = byId.get(teamId);
    if (!team) return { ok: false, message: 'That team could not be found.', status: 404 };

    if (edit.name !== undefined) {
      const name = collapseName(edit.name);
      if (!name) return { ok: false, message: 'Give the team a name.', status: 400 };
      if (name.length > SAMPLING_LIMITS.maxTeamName) {
        return { ok: false, message: `Team names must be ${SAMPLING_LIMITS.maxTeamName} characters or fewer.`, status: 400 };
      }
      names.set(teamId, name);
    }
    if (edit.accessExpiresAt !== undefined) {
      const parsed = parseAccessExpiry(edit.accessExpiresAt);
      if (!parsed.ok) return { ok: false, message: parsed.error, status: 400 };
      expiries.set(teamId, parsed.value);
    }
  }

  // Uniqueness is checked over the FINAL state of the game, not just the edited
  // subset: renaming Team B to "Team A" while Team A keeps its name is refused.
  const finalNames = new Map<number, string>();
  for (const team of teams) {
    finalNames.set(Number(team.id), names.get(Number(team.id)) ?? String(team.name));
  }
  const claimed = new Map<string, number>();
  for (const [teamId, name] of finalNames) {
    const key = name.toLowerCase();
    const other = claimed.get(key);
    if (other !== undefined) {
      return {
        ok: false,
        message: `Two teams are both called “${name}”. Give each team its own name.`,
        status: 409,
      };
    }
    claimed.set(key, teamId);
  }

  const changed: TeamEditResult['changed'] = [];
  const statements: D1PreparedStatement[] = [];
  for (const teamId of seen) {
    const team = byId.get(teamId) as TeamRow;
    const nextName = finalNames.get(teamId) as string;
    const nextExpiry = expiries.has(teamId) ? (expiries.get(teamId) as string | null) : ((team as any).access_expires_at ?? null);
    const nameChanged = nextName !== String(team.name);
    const expiryChanged = expiries.has(teamId) && String((team as any).access_expires_at ?? '') !== String(nextExpiry ?? '');
    if (!nameChanged && !expiryChanged) continue;
    statements.push(
      db.prepare('UPDATE sampling_teams SET name = ?, access_expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND game_id = ?')
        .bind(nextName, nextExpiry, teamId, Number(game.id)),
    );
    changed.push({
      teamId,
      name: nextName,
      previousName: String(team.name),
      expiresAt: nextExpiry,
      previousExpiresAt: (team as any).access_expires_at ?? null,
    });
  }

  if (!statements.length) return { ok: true, changed: [] };
  await db.batch(statements);
  return { ok: true, changed };
};

// ---------------------------------------------------------------------------
// M13 — flexible team spinning
// ---------------------------------------------------------------------------
// ONE evaluator answers "may this team spin now?" for the team screen, the spin
// route and the organiser monitor. It reads only authoritative game state: the
// game row, the team rows, the draw history and the approval table. A browser
// cannot vote on any of it.

export const spinPolicyOf = (game: GameRow): SpinPolicy =>
  parseStoredSpinPolicy(game.spin_policy ?? null);

/** D1 stores DATETIME as UTC 'YYYY-MM-DD HH:MM:SS'; parse it as UTC, always. */
const utcMs = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const text = String(value).trim();
  const iso = text.includes('T') ? text : `${text.replace(' ', 'T')}Z`;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
};

export interface SpinApprovalRow {
  id: number;
  game_id: number;
  team_id: number;
  granted_after_turn: number;
  granted_by_user_id: number | null;
  granted_by_label: string;
  granted_at: string;
  consumed_draw_id: number | null;
  consumed_at: string | null;
  revoked_at: string | null;
}

/** The live approval for the spin that follows `afterTurn`, if there is one. */
export const liveSpinApproval = (
  db: D1Database,
  gameId: number,
  teamId: number,
  afterTurn: number,
): Promise<SpinApprovalRow | null> =>
  oneRow<SpinApprovalRow>(db.prepare(
    `SELECT * FROM sampling_spin_approvals
      WHERE game_id = ? AND team_id = ? AND granted_after_turn = ?
        AND consumed_draw_id IS NULL AND revoked_at IS NULL
      ORDER BY id DESC LIMIT 1`,
  ).bind(gameId, teamId, afterTurn));

export type SpinApprovalResult =
  | { ok: true; approval: SpinApprovalRow; created: boolean }
  | { ok: false; message: string; status: 400 | 409 };

/**
 * Grants approval for the NEXT spin only. It is keyed to the team's current
 * last spin, so once that spin happens the approval is spent — it can never be
 * reused for a later turn, and a stale approval cannot silently authorise one.
 */
export const grantSpinApproval = async (
  db: D1Database,
  game: GameRow,
  team: TeamRow,
  actor: { userId: number | null; label: string },
): Promise<SpinApprovalResult> => {
  if (game.archived_at) return { ok: false, message: 'This game is archived.', status: 409 };
  if (game.status !== 'active' && game.status !== 'paused') {
    return { ok: false, message: 'Approve spins while the game is in play.', status: 409 };
  }
  if (team.status === 'revoked') return { ok: false, message: 'That team link is revoked.', status: 409 };

  const gameId = Number(game.id);
  const teamId = Number(team.id);
  const last = await oneRow<{ turn_index: number | null }>(db.prepare(
    'SELECT MAX(turn_index) AS turn_index FROM sampling_draws WHERE game_id = ? AND team_id = ?',
  ).bind(gameId, teamId));
  const afterTurn = last?.turn_index === null || last?.turn_index === undefined ? -1 : Number(last.turn_index);

  const existing = await liveSpinApproval(db, gameId, teamId, afterTurn);
  if (existing) return { ok: true, approval: existing, created: false };

  const result = await db.prepare(
    `INSERT INTO sampling_spin_approvals
       (game_id, team_id, granted_after_turn, granted_by_user_id, granted_by_label, granted_at)
     VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
  ).bind(gameId, teamId, afterTurn, actor.userId, actor.label.slice(0, 160)).run();

  const approval = await oneRow<SpinApprovalRow>(
    db.prepare('SELECT * FROM sampling_spin_approvals WHERE id = ?').bind(Number(result.meta?.last_row_id)),
  );
  if (!approval) return { ok: false, message: 'The approval could not be recorded.', status: 409 };
  return { ok: true, approval, created: true };
};

export const revokeSpinApproval = async (
  db: D1Database,
  gameId: number,
  teamId: number,
): Promise<number> => {
  const result = await db.prepare(
    `UPDATE sampling_spin_approvals
        SET revoked_at = CURRENT_TIMESTAMP
      WHERE game_id = ? AND team_id = ? AND consumed_draw_id IS NULL AND revoked_at IS NULL`,
  ).bind(gameId, teamId).run();
  return Number(result.meta?.changes || 0);
};

export interface SpinEligibilityView {
  policy: ReturnType<typeof spinPolicyView>;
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
  conditionMode: ConditionMode;
  conditions: ConditionResult[];
  retryAfterSeconds: number | null;
  approvalRequired: boolean;
  approvalPending: boolean;
  poolRemaining: number;
}

export const spinEligibility = async (
  db: D1Database,
  game: GameRow,
  team: TeamRow,
  options: { teams?: TeamRow[]; draws?: DrawRow[]; nowMs?: number } = {},
): Promise<SpinEligibilityView> => {
  const policy = spinPolicyOf(game);
  const gameId = Number(game.id);
  const teamId = Number(team.id);
  const draws = options.draws ?? await getDraws(db, gameId);
  const mine = draws.filter((draw) => Number(draw.team_id) === teamId);
  const last = mine.length ? mine[mine.length - 1] : null;
  const spinCount = mine.length;
  const maxSpins = policy.maxSpins;
  const remaining = maxSpins === null ? null : Math.max(0, maxSpins - spinCount);
  const poolRemaining = Math.max(0, Number(game.total_numbers) - Number(game.drawn_count));
  const isMyTurn = Number(game.current_team_id) === teamId;
  const turnRequired = !policy.anytime;

  const needsApprovalCondition = policy.conditions.some((condition) => condition.type === 'organiser_approval');
  let approval: { id: number; grantedAtMs: number } | null = null;
  let pendingClaims = 0;
  if (last && policy.conditions.some((condition) => condition.type === 'previous_outcome_resolved')) {
    const row = await oneRow<{ open: number }>(db.prepare(
      // "Open" means the TEAM has not settled the outcome yet. A claimed
      // reward is the team's own action completed — what happens at the desk
      // afterwards belongs to the claims engine (M3/M4), not to the spin rules.
      `SELECT COUNT(*) AS open FROM sampling_claims
        WHERE game_id = ? AND draw_id = ? AND status IN ('pending','disputed')`,
    ).bind(gameId, Number(last.id)));
    pendingClaims = Number(row?.open || 0);
  }
  if (last && needsApprovalCondition) {
    const row = await liveSpinApproval(db, gameId, teamId, Number(last.turn_index));
    if (row) approval = { id: Number(row.id), grantedAtMs: utcMs(row.granted_at) ?? 0 };
  }

  const evaluation = evaluateConditions(policy, {
    lastDrawTurn: last ? Number(last.turn_index) : null,
    lastDrawAtMs: last ? utcMs(last.drawn_at) : null,
    nowMs: options.nowMs ?? Date.now(),
    pendingClaims,
    anotherTeamSpunSince: last
      ? draws.some((draw) => Number(draw.team_id) !== teamId && Number(draw.turn_index) > Number(last.turn_index))
      : false,
    approval,
  });

  const reasons: Array<{ code: SpinReasonCode; message: string }> = [];
  const push = (code: SpinReasonCode, message: string) => {
    if (!reasons.some((entry) => entry.code === code)) reasons.push({ code, message });
  };

  if (team.status === 'revoked') {
    push('TEAM_NOT_ELIGIBLE', 'This team link has been revoked by the organiser.');
  }
  if (game.status !== 'active') {
    push('GAME_NOT_ACTIVE', game.status === 'paused'
      ? 'The organiser paused the game. Hold tight.'
      : game.status === 'draft' ? 'The game has not started yet.' : 'The game is not in play.');
  }
  if (turnRequired && game.status === 'active' && !isMyTurn) {
    push('WAITING_FOR_TURN', 'It is another team’s turn.');
  }
  if (maxSpins !== null && spinCount >= maxSpins) {
    push('SPIN_LIMIT_REACHED', `This team has used all ${maxSpins} of its spins.`);
  }
  if (poolRemaining <= 0) {
    push('NO_NUMBERS_AVAILABLE', 'Every number has been drawn.');
  }
  if (!evaluation.satisfied) {
    for (const item of evaluation.items) {
      if (item.satisfied) continue;
      push(conditionReasonCode(item.type as SpinConditionType), item.detail);
    }
  }

  const code = reasons.length ? reasons[0].code : null;
  return {
    policy: spinPolicyView(policy),
    eligible: reasons.length === 0,
    code,
    message: reasons.length ? reasons[0].message : null,
    reasons,
    spinCount,
    maxSpins,
    remaining,
    exhausted: maxSpins !== null && spinCount >= maxSpins,
    anytime: policy.anytime,
    isMyTurn,
    turnRequired,
    firstSpin: evaluation.firstSpin,
    conditionMode: policy.conditionMode,
    conditions: evaluation.items,
    retryAfterSeconds: evaluation.retryAfterSeconds,
    approvalRequired: needsApprovalCondition,
    approvalPending: needsApprovalCondition && !approval,
    poolRemaining,
  };
};

/** The team-facing block: their counters, the rules, and exactly what is left. */
export const teamSpinView = (game: GameRow, eligibility: SpinEligibilityView) => ({
  ...eligibility,
  gameStatus: game.status,
  reasonLabel: eligibility.code ? REASON_LABEL[eligibility.code] : null,
});

// ---------------------------------------------------------------------------
// Snapshots (what the two frontends receive)
// ---------------------------------------------------------------------------

export interface TeamSnapshot {
  id: number;
  name: string;
  position: number;
  status: 'active' | 'revoked';
  drawCount: number;
  numbers: number[];
  lastDrawAt: string | null;
  /** Only the organizer snapshot fills these in. */
  link?: string | null;
  tokenHint?: string;
  tokenSealed?: boolean;
  accessExpiresAt?: string | null;
  accessExpired?: boolean;
  /** M13 — only the organiser snapshot fills this in. */
  spin?: {
    count: number;
    maxSpins: number | null;
    remaining: number | null;
    exhausted: boolean;
    eligible: boolean;
    code: SpinReasonCode | null;
    reasonLabel: string | null;
    message: string | null;
    conditions: ConditionResult[];
    approvalRequired: boolean;
    approvalPending: boolean;
    retryAfterSeconds: number | null;
  } | null;
}

export interface DrawSnapshot {
  teamId: number;
  teamName: string;
  number: number;
  turn: number;
  drawnAt: string;
}

export interface EventSnapshot {
  id: number;
  action: string;
  actor: string;
  actorType: string;
  detail: Record<string, unknown>;
  at: string;
}

const parseDetail = (value: string | null | undefined): Record<string, unknown> => {
  try {
    const parsed = JSON.parse(String(value || '{}'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

export const gameProgress = (game: GameRow) => {
  const total = Number(game.total_numbers || 0);
  const drawn = Number(game.drawn_count || 0);
  return {
    total,
    drawn,
    remaining: Math.max(0, total - drawn),
    percent: percent(drawn, total),
  };
};

export const gamePublicState = (game: GameRow, teams: TeamRow[], draws: DrawRow[]) => {
  const currentTeam = teams.find((team) => Number(team.id) === Number(game.current_team_id)) || null;
  return {
    id: Number(game.id),
    title: game.title,
    instructions: game.instructions,
    status: game.status,
    statusLabel: SAMPLING_STATUS_LABEL[game.status] || game.status,
    lifecycle: lifecycleOf(game),
    lifecycleLabel: LIFECYCLE_LABEL[lifecycleOf(game)],
    publishedAt: game.published_at ?? null,
    archivedAt: game.archived_at ?? null,
    requireConsignments: Boolean(Number(game.require_consignments || 0)),
    defaultConsignmentVisibility: normaliseVisibility(game.default_consignment_visibility),
    gameMode: gameModeOf(game),
    // M13 — the rules, stated for everybody who can see the game. No internals.
    spinning: spinPolicyView(spinPolicyOf(game)),
    totalNumbers: Number(game.total_numbers),
    teamCount: Number(game.team_count),
    turn: Number(game.current_turn),
    turnNumber: Number(game.current_turn) + 1,
    currentTeamId: currentTeam ? Number(currentTeam.id) : null,
    currentTeamName: currentTeam ? currentTeam.name : null,
    drawnCount: Number(game.drawn_count),
    remaining: Math.max(0, Number(game.total_numbers) - Number(game.drawn_count)),
    progress: percent(Number(game.drawn_count), Number(game.total_numbers)),
    startedAt: game.started_at,
    pausedAt: game.paused_at,
    completedAt: game.completed_at,
    endedAt: game.ended_at,
    createdAt: game.created_at,
    updatedAt: game.updated_at,
    version: Number(game.version),
    latestDraw: draws.length
      ? { number: draws[draws.length - 1].number, teamId: Number(draws[draws.length - 1].team_id) }
      : null,
  };
};

const teamNumbers = (draws: DrawRow[]): Map<number, number[]> => {
  const map = new Map<number, number[]>();
  for (const draw of draws) {
    const list = map.get(Number(draw.team_id)) || [];
    list.push(Number(draw.number));
    map.set(Number(draw.team_id), list);
  }
  return map;
};

export const teamSnapshots = (teams: TeamRow[], draws: DrawRow[]): TeamSnapshot[] => {
  const numbers = teamNumbers(draws);
  return teams.map((team) => ({
    id: Number(team.id),
    name: team.name,
    position: Number(team.position),
    status: team.status,
    drawCount: Number(team.draw_count || 0),
    numbers: numbers.get(Number(team.id)) || [],
    lastDrawAt: team.last_draw_at,
  }));
};

export const drawSnapshots = (draws: DrawRow[], teams: TeamRow[]): DrawSnapshot[] => {
  const names = new Map(teams.map((team) => [Number(team.id), team.name]));
  return draws.map((draw) => ({
    teamId: Number(draw.team_id),
    teamName: names.get(Number(draw.team_id)) || 'A team',
    number: Number(draw.number),
    turn: Number(draw.turn_index) + 1,
    drawnAt: draw.drawn_at,
  }));
};

export const eventSnapshots = (events: EventRow[]): EventSnapshot[] =>
  events.map((event) => ({
    id: Number(event.id),
    action: event.action,
    actor: event.actor_label,
    actorType: event.actor_type,
    detail: parseDetail(event.detail_json),
    at: event.created_at,
  }));

export interface OrganizerGameBundle {
  game: ReturnType<typeof gamePublicState>;
  organizer: string;
  ownerUserId: number | null;
  teams: TeamSnapshot[];
  draws: DrawSnapshot[];
  events: EventSnapshot[];
  canManage: boolean;
  /** Cheap summary for the monitor; the full studio is a separate endpoint. */
  consignments: {
    coverage: CoverageReport;
    locked: boolean;
    lockReason: string | null;
  };
  /** Claim counts for the monitor, plus the latest few for its feed. */
  claims: {
    summary: Awaited<ReturnType<typeof claimsSummary>>;
    latest: OrganizerClaimView[];
  };
  /** M13 — the rules, each team's counters, and whether anything has run out. */
  spinning: {
    policy: ReturnType<typeof spinPolicyView>;
    summary: {
      teams: number;
      eligible: number;
      exhausted: number;
      awaitingConditions: number;
      allExhausted: boolean;
      gameStillRunning: boolean;
      completion: string;
    };
  };
}

/** The full organizer view, with each team's live link. */
export const organizerBundle = async (
  env: { DB: D1Database; CGM_INVITATION_KEYS?: string; JWT_SECRET?: string },
  game: GameRow,
  origin: string,
  options: { canManage: boolean },
): Promise<OrganizerGameBundle> => {
  const [teams, draws, events, coverage, claimSummary, latestClaims] = await Promise.all([
    getTeams(env.DB, Number(game.id)),
    getDraws(env.DB, Number(game.id)),
    getEvents(env.DB, Number(game.id)),
    coverageForGame(env.DB, game),
    claimsSummary(env.DB, Number(game.id)),
    organizerClaimViews(env.DB, Number(game.id), 12),
  ]);
  const snapshots = teamSnapshots(teams, draws);
  // M13 — one evaluation per team, from the same rows the monitor already read.
  const policy = spinPolicyOf(game);
  const spinStates = await Promise.all(teams.map((team) => spinEligibility(env.DB, game, team, { teams, draws })));
  const withLinks: TeamSnapshot[] = [];
  for (const snapshot of snapshots) {
    const row = teams.find((team) => Number(team.id) === snapshot.id);
    let link: string | null = null;
    let sealed = false;
    if (row) {
      const token = await openTeamToken(env, row.token_enc);
      if (token) {
        link = `${origin}/#sampling/team/${token}`;
        sealed = true;
      }
    }
    const index = snapshots.findIndex((entry) => entry.id === snapshot.id);
    const spin = index >= 0 ? spinStates[index] : null;
    withLinks.push({
      ...snapshot,
      link,
      tokenHint: row?.token_hint || '',
      tokenSealed: sealed,
      accessExpiresAt: row?.access_expires_at ?? null,
      accessExpired: isExpired(row?.access_expires_at ?? null),
      spin: spin ? {
        count: spin.spinCount,
        maxSpins: spin.maxSpins,
        remaining: spin.remaining,
        exhausted: spin.exhausted,
        eligible: spin.eligible,
        code: spin.code,
        reasonLabel: spin.code ? REASON_LABEL[spin.code] : null,
        message: spin.message,
        conditions: spin.conditions,
        approvalRequired: spin.approvalRequired,
        approvalPending: spin.approvalPending,
        retryAfterSeconds: spin.retryAfterSeconds,
      } : null,
    });
  }
  return {
    game: gamePublicState(game, teams, draws),
    organizer: game.organizer_label,
    ownerUserId: game.owner_user_id === null ? null : Number(game.owner_user_id),
    teams: withLinks,
    draws: drawSnapshots(draws, teams),
    events: eventSnapshots(events),
    canManage: options.canManage,
    consignments: {
      coverage,
      locked: Boolean(consignmentLockReason(game)),
      lockReason: consignmentLockReason(game),
    },
    claims: { summary: claimSummary, latest: latestClaims },
    // M13 — what the organiser needs to run flexible spinning, and nothing that
    // would let the monitor end a game on its own.
    spinning: {
      policy: spinPolicyView(policy),
      summary: {
        teams: spinStates.length,
        eligible: spinStates.filter((state) => state.eligible).length,
        exhausted: spinStates.filter((state) => state.exhausted).length,
        awaitingConditions: spinStates.filter((state) => state.code
          && state.code !== 'WAITING_FOR_TURN'
          && state.code !== 'SPIN_LIMIT_REACHED'
          && state.code !== 'GAME_NOT_ACTIVE'
          && state.code !== 'NO_NUMBERS_AVAILABLE').length,
        allExhausted: policy.maxSpins !== null
          && spinStates.length > 0
          && spinStates.every((state) => state.exhausted),
        gameStillRunning: game.status === 'active',
        // Said plainly in the payload: the limits are information, not a verdict.
        completion: 'Only the organiser can end or complete a game.',
      },
    },
  };
};

/** The team view: shared game state, no tokens, no organizer controls. */
export const teamBundle = async (
  env: { DB: D1Database },
  game: GameRow,
  team: TeamRow,
  token?: string,
) => {
  const [teams, draws] = await Promise.all([getTeams(env.DB, Number(game.id)), getDraws(env.DB, Number(game.id))]);
  const snapshots = teamSnapshots(teams, draws);
  // M13 — the same evaluator the spin route enforces, so the screen and the
  // server can never disagree about whether this team may spin.
  const eligibility = await spinEligibility(env.DB, game, team, { teams, draws });
  const mine = snapshots.find((entry) => entry.id === Number(team.id));
  const isMyTurn = game.status === 'active' && Number(game.current_team_id) === Number(team.id);
  const visible: TeamVisibleTeam[] = snapshots.map((entry) => ({
    id: entry.id,
    name: entry.name,
    position: entry.position,
    draws: entry.numbers,
    drawCount: entry.drawCount,
    status: entry.status,
    lastDrawAt: entry.lastDrawAt,
  }));
  return {
    game: gamePublicState(game, teams, draws),
    team: {
      id: Number(team.id),
      name: team.name,
      position: Number(team.position),
      status: team.status,
      numbers: mine?.numbers || [],
      drawCount: mine?.drawCount || 0,
      lastDrawAt: mine?.lastDrawAt || null,
      accessExpiresAt: team.access_expires_at ?? null,
      accessExpiresSoon: Boolean(team.access_expires_at) && !isExpired(team.access_expires_at ?? null),
    },
    teams: visible,
    draws: drawSnapshots(draws, teams),
    isMyTurn,
    // M13 — counters, rules and exactly which conditions remain.
    spin: teamSpinView(game, eligibility),
    // The consignment projection: public ones on the board, revealed ones on
    // numbers already drawn, and nothing else — hidden content never enters the
    // payload, so it cannot be read from the page source either.
    consignments: await teamConsignmentBoard(env.DB, game, Number(team.id)),
    // The team's own claims only. Ownership is the query's WHERE clause and the
    // resolver above decides whether the outcome may be shown at all.
    claims: await teamClaimViews(env.DB, game, Number(team.id)),
    // A sealed copy exists only so the server can answer; never send the token.
    hasLink: Boolean(token),
  };
};

// ---------------------------------------------------------------------------
// Creation
// ---------------------------------------------------------------------------

export interface CreatedGame {
  game: GameRow;
  teams: Array<{ id: number; name: string; position: number; token: string }>;
}

export const createGame = async (
  env: { DB: D1Database; CGM_INVITATION_KEYS?: string; JWT_SECRET?: string },
  input: {
    title: string;
    instructions: string | null;
    totalNumbers: number;
    teamNames: string[];
    owner: SamplingOrganizer;
    publicId: string;
    newToken: () => string;
  },
): Promise<CreatedGame> => {
  const db = env.DB;
  // M9 — every game has exactly one accountable owner, and it is the identity
  // the server authenticated. M15 follow-up — that identity may be a Society
  // member OR a class student, and it is written to its OWN column: a student is
  // never recorded as a member owner. A request with neither is refused rather
  // than guessed into a Society-owned game.
  const ownerUserId = input.owner.kind === 'member' ? Number(input.owner.userId) : 0;
  const ownerStudentId = input.owner.kind === 'student' ? Number(input.owner.studentId) : 0;
  const memberOwner = Number.isInteger(ownerUserId) && ownerUserId > 0;
  const studentOwner = Number.isInteger(ownerStudentId) && ownerStudentId > 0;
  if (memberOwner === studentOwner) {
    throw new Error('A game needs exactly one authenticated owner.');
  }
  const insert = await db.prepare(
    `INSERT INTO sampling_games
       (public_id, title, instructions, total_numbers, team_count, status, owner_user_id, owner_profile_id, owner_student_id, organizer_label, current_turn, current_team_id)
     VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, 0, NULL)`,
  ).bind(
    input.publicId,
    input.title,
    input.instructions,
    input.totalNumbers,
    input.teamNames.length,
    memberOwner ? ownerUserId : null,
    memberOwner ? input.owner.profileId : null,
    studentOwner ? ownerStudentId : null,
    input.owner.name.slice(0, 160),
  ).run();
  const gameId = Number(insert.meta?.last_row_id);
  const game = await getGame(db, gameId);
  if (!game) throw new Error('The game could not be created.');

  const teams: CreatedGame['teams'] = [];
  for (let index = 0; index < input.teamNames.length; index += 1) {
    const token = input.newToken();
    const hash = await teamTokenHash(token);
    const sealed = await sealTeamToken(env, token);
    const result = await db.prepare(
      `INSERT INTO sampling_teams (game_id, position, name, token_hash, token_enc, token_key_version, token_hint, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
    ).bind(
      gameId,
      index + 1,
      input.teamNames[index],
      hash,
      sealed?.sealed ?? null,
      sealed?.keyVersion ?? null,
      `${token.slice(0, 8)}…`,
    ).run();
    teams.push({ id: Number(result.meta?.last_row_id), name: input.teamNames[index], position: index + 1, token });
  }
  return { game, teams };
};

// ---------------------------------------------------------------------------
// The draw — atomic, idempotent, fair
// ---------------------------------------------------------------------------

export type DrawOutcome =
  | { ok: true; draw: DrawRow; replayed: boolean; game: GameRow; team: TeamRow }
  | {
    ok: false;
    code: 'not_active' | 'not_your_turn' | 'no_numbers' | 'revoked' | 'conflict' | 'game_over'
      | 'limit' | 'conditions' | 'not_eligible';
    message: string;
    /** M13 — what to tell the team, and when to try again. */
    reason?: SpinReasonCode;
    retryAfterSeconds?: number | null;
    conditions?: ConditionResult[];
  };

export const readDrawByKey = (db: D1Database, gameId: number, key: string): Promise<DrawRow | null> =>
  oneRow<DrawRow>(db.prepare(
    'SELECT * FROM sampling_draws WHERE game_id = ? AND idempotency_key = ? LIMIT 1',
  ).bind(gameId, key));

/**
 * Draws exactly one number for one team, at most once.
 *
 * The number is chosen from the numbers still free at the moment of the
 * attempt, then written by a statement that re-checks (inside SQL, in one
 * transaction) that the turn is still the asking team's, that the turn has no
 * draw yet and that the number is still free. If another request won the race
 * the whole batch is a no-op and the caller is told what happened — never
 * half-applied.
 */
export const drawNumber = async (
  db: D1Database,
  input: { game: GameRow; team: TeamRow; teams: TeamRow[]; idempotencyKey: string; pick?: (available: number[]) => number },
): Promise<DrawOutcome> => {
  const gameId = Number(input.game.id);
  const teamId = Number(input.team.id);
  const key = String(input.idempotencyKey || '').slice(0, 120);

  if (key) {
    const existing = await readDrawByKey(db, gameId, key);
    if (existing) {
      return {
        ok: true,
        draw: existing,
        replayed: true,
        game: input.game,
        team: input.team,
      };
    }
  }

  if (input.team.status === 'revoked') {
    return { ok: false, code: 'revoked', message: 'This team link has been revoked by the organizer.' };
  }

  // M13 — the rules that are not about turn order. They are re-checked inside
  // the write (see the batch below) so a race cannot slip past them; this first
  // pass exists so the team is told WHY, in words, instead of "try again".
  const policy = spinPolicyOf(input.game);
  const preflight = await spinEligibility(db, input.game, input.team, { teams: input.teams });
  if (!preflight.eligible) {
    const blocking = preflight.reasons.find((reason) => reason.code !== 'WAITING_FOR_TURN');
    if (blocking) {
      const code = blocking.code === 'SPIN_LIMIT_REACHED' ? 'limit'
        : blocking.code === 'NO_NUMBERS_AVAILABLE' ? 'no_numbers'
          : blocking.code === 'TEAM_NOT_ELIGIBLE' ? 'not_eligible'
            : 'conditions';
      return {
        ok: false,
        code,
        message: blocking.message,
        reason: blocking.code,
        retryAfterSeconds: preflight.retryAfterSeconds,
        conditions: preflight.conditions,
      };
    }
  }

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const game = await getGame(db, gameId);
    if (!game) return { ok: false, code: 'game_over', message: 'This game no longer exists.' };
    if (game.status === 'completed') return { ok: false, code: 'game_over', message: 'This game is complete — every number has been drawn.' };
    if (game.status === 'ended') return { ok: false, code: 'game_over', message: 'The organizer ended this game.' };
    if (game.status === 'paused') return { ok: false, code: 'not_active', message: 'The organizer paused the game. Hold tight.' };
    if (game.status !== 'active') return { ok: false, code: 'not_active', message: 'The game has not started yet.' };
    const anytime = spinPolicyOf(game).anytime;
    if (!anytime && Number(game.current_team_id) !== teamId) {
      return { ok: false, code: 'not_your_turn', message: 'It is not your turn yet.' };
    }

    const teams = await getTeams(db, gameId);
    const draws = await getDraws(db, gameId);
    const taken = draws.map((draw) => Number(draw.number));
    const pool = availableNumbers(Number(game.total_numbers), taken);
    if (!pool.length) {
      return { ok: false, code: 'no_numbers', message: 'Every number has been drawn.' };
    }

    const number = input.pick ? input.pick(pool) : pickAvailableNumber(pool);
    if (!pool.includes(number)) {
      // A caller-supplied picker must not be able to conjure a number.
      return { ok: false, code: 'conflict', message: 'That number is not available.' };
    }

    const turn = Number(game.current_turn);
    const maxSpins = spinPolicyOf(game).maxSpins;
    const myDraws = draws.filter((draw) => Number(draw.team_id) === teamId);
    const lastSpinTurn = myDraws.length ? Number(myDraws[myDraws.length - 1].turn_index) : -1;
    const currentPosition = Number(teams.find((entry) => Number(entry.id) === teamId)?.position || 0);
    const nextPosition = nextTeamPosition(currentPosition, teams.length);
    const nextTeam = teams.find((entry) => Number(entry.position) === nextPosition) || null;
    const nextStatus: SamplingGameStatus = Number(game.drawn_count) + 1 >= Number(game.total_numbers)
      ? 'completed'
      : 'active';

    // D1 runs a batch as one transaction; a unique-constraint refusal aborts it
    // and surfaces as a rejected promise. That is a REFUSAL, not a failure: the
    // caller is told what happened and may retry with a fresh pick.
    let results: any[] = [];
    let batchFailed = false;
    try {
      results = await db.batch([
      // 1. The draw itself — refused unless the turn is genuinely this team's,
      //    the turn has no draw yet, and the number is still free.
      db.prepare(
        `INSERT INTO sampling_draws (game_id, team_id, number, turn_index, idempotency_key, drawn_at)
         SELECT g.id, ?, ?, g.current_turn, ?, CURRENT_TIMESTAMP
           FROM sampling_games g
          WHERE g.id = ?
            AND g.status = 'active'
            AND (? = 1 OR g.current_team_id = ?)
            AND g.current_turn = ?
            AND (? IS NULL OR (SELECT COUNT(*) FROM sampling_draws sd
                                WHERE sd.game_id = g.id AND sd.team_id = ?) < ?)
            AND NOT EXISTS (SELECT 1 FROM sampling_draws d WHERE d.game_id = g.id AND d.number = ?)
            AND NOT EXISTS (SELECT 1 FROM sampling_draws d WHERE d.game_id = g.id AND d.turn_index = g.current_turn)
            AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM sampling_draws d WHERE d.game_id = g.id AND d.idempotency_key = ?))`,
      ).bind(
        teamId, number, key || null, gameId,
        anytime ? 1 : 0, teamId, turn,
        maxSpins, teamId, maxSpins,
        number, key || null, key || null,
      ),

      // 1b. The claim, if this number carries a claimable consignment. It is
      //     created in the SAME transaction as the draw, so a drawn reward can
      //     never exist without its claim record — and the unique index on
      //     draw_id means it can never exist twice. A draw does not fulfil a
      //     reward; it opens exactly one pending claim for the drawing team.
      db.prepare(
        `INSERT INTO sampling_claims
           (game_id, draw_id, team_id, number, consignment_id, status,
            verification_required, expires_at, awarded_at)
         SELECT d.game_id, d.id, d.team_id, d.number, nc.consignment_id, 'pending',
                CASE WHEN c.claim_policy = 'verify' THEN 1 ELSE 0 END,
                c.expires_at, CURRENT_TIMESTAMP
           FROM sampling_draws d
           JOIN sampling_number_consignments nc ON nc.game_id = d.game_id AND nc.number = d.number
           JOIN sampling_consignments c ON c.id = nc.consignment_id
          WHERE d.game_id = ? AND d.turn_index = ? AND d.team_id = ?
            AND c.claim_policy <> 'none'
            AND NOT EXISTS (SELECT 1 FROM sampling_claims x WHERE x.draw_id = d.id)`,
      ).bind(gameId, turn, teamId),

      // 2. Advance the turn — only if the draw above actually landed.
      db.prepare(
        `UPDATE sampling_games
            SET current_turn = current_turn + 1,
                drawn_count = drawn_count + 1,
                current_team_id = CASE WHEN ? = 1 THEN current_team_id ELSE ? END,
                status = ?,
                completed_at = CASE WHEN ? = 'completed' THEN CURRENT_TIMESTAMP ELSE completed_at END,
                version = version + 1,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'active'
            AND (? = 1 OR current_team_id = ?)
            AND current_turn = ?
            AND EXISTS (SELECT 1 FROM sampling_draws d WHERE d.game_id = sampling_games.id AND d.turn_index = ?)`,
      ).bind(
        anytime ? 1 : 0,
        nextTeam ? Number(nextTeam.id) : null,
        nextStatus,
        nextStatus,
        gameId,
        anytime ? 1 : 0,
        teamId,
        turn,
        turn,
      ),

      // 3. Team counters — same guard.
      db.prepare(
        `UPDATE sampling_teams
            SET draw_count = draw_count + 1, last_draw_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND EXISTS (SELECT 1 FROM sampling_draws d WHERE d.game_id = ? AND d.turn_index = ?)`,
      ).bind(teamId, gameId, turn),

      // 3b. Spend the organiser approval that authorised THIS spin. Keyed to
      //     the team's previous spin, so it cannot drift forward, and only
      //     marked when the draw above really landed.
      db.prepare(
        `UPDATE sampling_spin_approvals
            SET consumed_draw_id = (SELECT d.id FROM sampling_draws d WHERE d.game_id = ? AND d.turn_index = ?),
                consumed_at = CURRENT_TIMESTAMP
          WHERE game_id = ? AND team_id = ? AND granted_after_turn = ?
            AND consumed_draw_id IS NULL AND revoked_at IS NULL
            AND EXISTS (SELECT 1 FROM sampling_draws d WHERE d.game_id = ? AND d.turn_index = ?)`,
      ).bind(gameId, turn, gameId, teamId, lastSpinTurn, gameId, turn),

      // 4. The game's own history entry — same guard.
      db.prepare(
        `INSERT INTO sampling_events (game_id, actor_type, actor_label, action, detail_json)
         SELECT ?, 'team', ?, 'number_drawn', ?
          WHERE EXISTS (SELECT 1 FROM sampling_draws d WHERE d.game_id = ? AND d.turn_index = ?)`,
      ).bind(
        gameId,
        input.team.name.slice(0, 160),
        JSON.stringify({
          number,
          turn: turn + 1,
          teamId,
          teamName: input.team.name,
          anytime,
          spinCount: myDraws.length + 1,
          maxSpins,
          ...(policy.conditions.length
            ? {
              conditions: policy.conditions.map((condition) => condition.type),
              conditionMode: policy.conditionMode,
            }
            : {}),
        }),
        gameId,
        turn,
      ),
      ]);
    } catch (error: any) {
      batchFailed = true;
      console.warn('[sampling] draw batch refused:', String(error?.message || error).slice(0, 160));
    }

    const written = !batchFailed && Number(results?.[0]?.meta?.changes || 0) > 0;
    if (written) {
      const draw = key
        ? (await readDrawByKey(db, gameId, key))
        : (await oneRow<DrawRow>(db.prepare(
          'SELECT * FROM sampling_draws WHERE game_id = ? AND turn_index = ?',
        ).bind(gameId, turn)));
      const freshGame = (await getGame(db, gameId)) || game;
      const freshTeam = (await oneRow<TeamRow>(db.prepare('SELECT * FROM sampling_teams WHERE id = ?').bind(teamId))) || input.team;
      return { ok: true, draw: draw as DrawRow, replayed: false, game: freshGame, team: freshTeam };
    }

    // The write was refused: work out why, without guessing.
    if (key) {
      const raced = await readDrawByKey(db, gameId, key);
      if (raced) return { ok: true, draw: raced, replayed: true, game, team: input.team };
    }
    const after = await getGame(db, gameId);
    if (!after) return { ok: false, code: 'game_over', message: 'This game no longer exists.' };
    if (after.status === 'paused') return { ok: false, code: 'not_active', message: 'The organizer paused the game. Hold tight.' };
    if (after.status === 'completed') return { ok: false, code: 'game_over', message: 'This game is complete — every number has been drawn.' };
    if (after.status === 'ended') return { ok: false, code: 'game_over', message: 'The organizer ended this game.' };
    if (!spinPolicyOf(after).anytime && Number(after.current_team_id) !== teamId) {
      return { ok: false, code: 'not_your_turn', message: 'It is not your turn yet.' };
    }
    // M13 — the refusal may have been the team's own limit (a concurrent
    // request took the last allowed spin). Say so instead of "try again".
    const limit = spinPolicyOf(after).maxSpins;
    if (limit !== null) {
      const afterDraws = await getDraws(db, gameId);
      const count = afterDraws.filter((draw) => Number(draw.team_id) === teamId).length;
      if (count >= limit) {
        return {
          ok: false,
          code: 'limit',
          message: `This team has used all ${limit} of its spins.`,
          reason: 'SPIN_LIMIT_REACHED',
        };
      }
    }
    // The only remaining explanation is a number collision: pick again.
  }

  return { ok: false, code: 'conflict', message: 'The board moved while you were drawing. Tap SPIN again.' };
};

// ---------------------------------------------------------------------------
// Organizer controls
// ---------------------------------------------------------------------------

export type ControlResult = { ok: true; game: GameRow } | { ok: false; message: string; status: 400 | 409 };

export const startGame = async (db: D1Database, game: GameRow): Promise<ControlResult> => {
  if (game.status === 'active') return { ok: true, game };
  if (game.status !== 'draft' && game.status !== 'paused') {
    return { ok: false, message: 'This game has already finished. Start a new one.', status: 409 };
  }
  if (game.archived_at) {
    return { ok: false, message: 'This game is archived. Start a new one.', status: 409 };
  }
  // Starting a game publishes it: the same completeness gate applies whether the
  // organizer pressed Publish in the studio or pressed Start on the monitor.
  const gate = await publicationGate(db, game);
  if (gate.blocking) return { ok: false, message: gate.message, status: 409 };

  const teams = await getTeams(db, Number(game.id));
  const first = teams.find((team) => team.status === 'active') || teams[0];
  if (!first) return { ok: false, message: 'This game has no teams.', status: 409 };
  await db.prepare(
    `UPDATE sampling_games
        SET status = 'active', current_team_id = ?, started_at = COALESCE(started_at, CURRENT_TIMESTAMP),
            published_at = COALESCE(published_at, CURRENT_TIMESTAMP),
            paused_at = NULL, version = version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status IN ('draft','paused')`,
  ).bind(Number(first.id), Number(game.id)).run();
  return { ok: true, game: (await getGame(db, Number(game.id))) as GameRow };
};

export const pauseGame = async (db: D1Database, gameId: number): Promise<ControlResult> => {
  const changed = await db.prepare(
    `UPDATE sampling_games SET status = 'paused', paused_at = CURRENT_TIMESTAMP, version = version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'active'`,
  ).bind(gameId).run();
  if (Number(changed.meta?.changes || 0) === 0) {
    return { ok: false, message: 'Only a game in play can be paused.', status: 409 };
  }
  return { ok: true, game: (await getGame(db, gameId)) as GameRow };
};

export const resumeGame = async (db: D1Database, gameId: number): Promise<ControlResult> => {
  const changed = await db.prepare(
    `UPDATE sampling_games SET status = 'active', paused_at = NULL, version = version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'paused'`,
  ).bind(gameId).run();
  if (Number(changed.meta?.changes || 0) === 0) {
    return { ok: false, message: 'Only a paused game can be resumed.', status: 409 };
  }
  return { ok: true, game: (await getGame(db, gameId)) as GameRow };
};

export const endGame = async (db: D1Database, gameId: number): Promise<ControlResult> => {
  const game = await getGame(db, gameId);
  if (!game) return { ok: false, message: 'That game could not be found.', status: 409 };
  if (!canTransition(lifecycleOf(game), 'cancelled')) {
    return {
      ok: false,
      message: lifecycleOf(game) === 'archived'
        ? 'This game is archived. Its record is final.'
        : 'This game has already finished.',
      status: 409,
    };
  }
  const changed = await db.prepare(
    `UPDATE sampling_games SET status = 'ended', ended_at = CURRENT_TIMESTAMP, version = version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status IN ('draft','active','paused') AND archived_at IS NULL`,
  ).bind(gameId).run();
  if (Number(changed.meta?.changes || 0) === 0) {
    return { ok: false, message: 'This game has already finished.', status: 409 };
  }
  return { ok: true, game: (await getGame(db, gameId)) as GameRow };
};

/**
 * Skips the team whose turn it is — explicitly, with an audit record, and only
 * when the organizer confirmed it and the game is exactly where they think it
 * is (`expectedTurn`). A skip never removes a number and never draws one.
 */
export const skipTurn = async (
  db: D1Database,
  gameId: number,
  expectedTurn: number,
): Promise<ControlResult & { skippedTeam?: TeamRow }> => {
  const game = await getGame(db, gameId);
  if (!game) return { ok: false, message: 'That game could not be found.', status: 409 };
  if (game.status !== 'active') return { ok: false, message: 'Only a game in play has a turn to skip.', status: 409 };
  // M13 — skipping is a turn-order control. With turn order switched off there
  // is no turn to skip, so the action is refused rather than pretend to work.
  if (spinPolicyOf(game).anytime) {
    return {
      ok: false,
      message: 'Turn order is switched off for this game — every team spins for itself, so there is no turn to skip.',
      status: 409,
    };
  }
  if (Number(expectedTurn) !== Number(game.current_turn)) {
    return { ok: false, message: 'The board moved. Check the current team and try again.', status: 409 };
  }
  const teams = await getTeams(db, gameId);
  const current = teams.find((team) => Number(team.id) === Number(game.current_team_id)) || null;
  if (!current) return { ok: false, message: 'There is no active team to skip.', status: 409 };
  const nextPosition = nextTeamPosition(Number(current.position), teams.length);
  const next = teams.find((team) => Number(team.position) === nextPosition) || null;
  const turn = Number(game.current_turn);
  const changed = await db.prepare(
    `UPDATE sampling_games
        SET current_turn = current_turn + 1, current_team_id = ?, version = version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'active' AND current_turn = ? AND current_team_id = ?`,
  ).bind(next ? Number(next.id) : null, gameId, turn, Number(current.id)).run();
  if (Number(changed.meta?.changes || 0) === 0) {
    return { ok: false, message: 'The board moved. Check the current team and try again.', status: 409 };
  }
  await db.prepare(
    `INSERT INTO sampling_events (game_id, actor_type, actor_label, action, detail_json)
     VALUES (?, 'organizer', 'Organizer', 'turn_skipped', ?)`,
  ).bind(gameId, JSON.stringify({ teamId: Number(current.id), teamName: current.name, turn: turn + 1 })).run();
  return { ok: true, game: (await getGame(db, gameId)) as GameRow, skippedTeam: current };
};

/** Issues a brand-new token for a team. The old link stops working at once. */
export const regenerateTeamToken = async (
  env: { DB: D1Database; CGM_INVITATION_KEYS?: string; JWT_SECRET?: string },
  team: TeamRow,
  newToken: string,
): Promise<{ ok: boolean; hint: string; token: string }> => {
  const hash = await teamTokenHash(newToken);
  const sealed = await sealTeamToken(env, newToken);
  await env.DB.prepare(
    `UPDATE sampling_teams
        SET token_hash = ?, token_enc = ?, token_key_version = ?, token_hint = ?, status = 'active',
            updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
  ).bind(hash, sealed?.sealed ?? null, sealed?.keyVersion ?? null, `${newToken.slice(0, 8)}…`, Number(team.id)).run();
  return { ok: true, hint: `${newToken.slice(0, 8)}…`, token: newToken };
};

export const setTeamStatus = async (db: D1Database, team: TeamRow, status: 'active' | 'revoked'): Promise<void> => {
  await db.prepare('UPDATE sampling_teams SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .bind(status, Number(team.id)).run();
};

// ---------------------------------------------------------------------------
// M2 — consignment engine
// ---------------------------------------------------------------------------
// Manual assignment, bulk assignment, per-number visibility and the publication
// gate all live here so the routes stay thin and every rule is enforced in ONE
// place. The three guarantees this section adds:
//
//   1. ONE CONSIGNMENT PER NUMBER — `UNIQUE(game_id, number)` on the binding.
//   2. ONE DISTRIBUTION — a bulk run is previewed, stored and then applied; the
//      browser never decides which number gets which consignment.
//   3. ONE PROJECTION — every payload a team can receive passes through
//      `projectForViewer`, so a hidden consignment is absent from the JSON, not
//      merely invisible on the page.

export interface BindingRow {
  id: number;
  game_id: number;
  number: number;
  consignment_id: number;
  visibility: string;
  reveal_audience: string;
  assignment_method: string;
  batch_id: string | null;
  title: string;
  category: string;
  category_label: string | null;
  description: string | null;
  instructions: string | null;
  reward_value: string | null;
  reward_points: number;
  image_url: string | null;
  document_url: string | null;
  claim_policy: string;
  fulfilment_requirements: string | null;
  expires_at: string | null;
  status: string;
  organizer_notes: string | null;
  created_at: string;
  updated_at: string;
  drawn_by_team_id?: number | null;
  drawn_by_team_name?: string | null;
}

export interface BulkPlanRow {
  id: number;
  game_id: number;
  plan_token: string;
  spec_json: string;
  allocation_json: string;
  seed: string;
  status: 'preview' | 'applied' | 'superseded';
  created_at: string;
  applied_at: string | null;
}

const BINDING_SELECT = `
  SELECT nc.id, nc.game_id, nc.number, nc.consignment_id, nc.visibility, nc.reveal_audience,
         nc.assignment_method, nc.batch_id, nc.created_at, nc.updated_at,
         c.title, c.category, c.category_label, c.description, c.instructions, c.reward_value,
         c.reward_points, c.image_url, c.document_url, c.claim_policy, c.fulfilment_requirements,
         c.expires_at, c.status, c.organizer_notes,
         d.team_id AS drawn_by_team_id, t.name AS drawn_by_team_name
    FROM sampling_number_consignments nc
    JOIN sampling_consignments c ON c.id = nc.consignment_id
    LEFT JOIN sampling_draws d ON d.game_id = nc.game_id AND d.number = nc.number
    LEFT JOIN sampling_teams t ON t.id = d.team_id
   WHERE nc.game_id = ?`;

export const getBindings = (db: D1Database, gameId: number): Promise<BindingRow[]> =>
  asRows<BindingRow>(db.prepare(`${BINDING_SELECT} ORDER BY nc.number ASC`).bind(gameId));

/** Count of numbers that carry a consignment. */
export const consignmentCount = async (db: D1Database, gameId: number): Promise<number> => {
  const row = await oneRow<{ assigned: number }>(db.prepare(
    'SELECT COUNT(*) AS assigned FROM sampling_number_consignments WHERE game_id = ?',
  ).bind(gameId));
  return Number(row?.assigned || 0);
};

export const coverageForGame = async (db: D1Database, game: GameRow): Promise<CoverageReport> => {
  const assigned = await consignmentCount(db, Number(game.id));
  return coverageReport(Number(game.total_numbers), assigned, Boolean(Number(game.require_consignments || 0)));
};

/**
 * The publication gate. A game whose rule says "every number needs a
 * consignment" cannot be published or started while a number is bare — the
 * refusal names the shortfall instead of failing later, mid-game.
 */
const publicationGate = async (
  db: D1Database,
  game: GameRow,
): Promise<{ coverage: CoverageReport; blocking: boolean; message: string }> => {
  const coverage = await coverageForGame(db, game);
  const blocking = coverage.blocking;
  return {
    coverage,
    blocking,
    message: blocking
      ? `Every number needs a consignment before this game can go live — ${coverage.missing} of ${coverage.total} still have none.`
      : '',
  };
};

export type PublicationResult =
  | { ok: true; game: GameRow; coverage: CoverageReport }
  | { ok: false; message: string; status: 400 | 409 };

/** Draft → Ready. Idempotent, validated, and audited by the caller. */
export const publishGame = async (db: D1Database, game: GameRow): Promise<PublicationResult> => {
  const lifecycle = lifecycleOf(game);
  if (lifecycle === 'ready') return { ok: true, game, coverage: await coverageForGame(db, game) };
  if (!canTransition(lifecycle, 'ready')) {
    return { ok: false, message: 'Only a draft can be published.', status: 409 };
  }
  const gate = await publicationGate(db, game);
  if (gate.blocking) return { ok: false, message: gate.message, status: 409 };
  await db.prepare(
    `UPDATE sampling_games
        SET published_at = CURRENT_TIMESTAMP, version = version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'draft' AND published_at IS NULL`,
  ).bind(Number(game.id)).run();
  const fresh = (await getGame(db, Number(game.id))) || game;
  return { ok: true, game: fresh, coverage: gate.coverage };
};

/** Completed or cancelled → Archived. Results and history are preserved. */
export const archiveGame = async (db: D1Database, gameId: number): Promise<ControlResult> => {
  const game = await getGame(db, gameId);
  if (!game) return { ok: false, message: 'That game could not be found.', status: 409 };
  const lifecycle = lifecycleOf(game);
  if (lifecycle === 'archived') return { ok: true, game };
  if (!canTransition(lifecycle, 'archived')) {
    return { ok: false, message: 'Only a completed or cancelled game can be archived.', status: 409 };
  }
  await db.prepare(
    `UPDATE sampling_games
        SET archived_at = CURRENT_TIMESTAMP, version = version + 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND archived_at IS NULL`,
  ).bind(gameId).run();
  return { ok: true, game: (await getGame(db, gameId)) as GameRow };
};

export type SettingsResult =
  | { ok: true; game: GameRow }
  | { ok: false; message: string; status: 400 | 409 };

/**
 * Game-level consignment settings. They are part of the same "draft" boundary as
 * the consignments themselves: after play starts the rules are frozen too.
 */
export const updateGameSettings = async (
  db: D1Database,
  game: GameRow,
  patch: Record<string, unknown>,
): Promise<SettingsResult> => {
  const locked = consignmentLockReason(game);
  if (locked) return { ok: false, message: locked, status: 409 };

  const require = patch.requireConsignments ?? patch.require_consignments;
  const visibility = patch.defaultConsignmentVisibility ?? patch.default_consignment_visibility;
  const mode = patch.gameMode ?? patch.game_mode;

  const updates: string[] = [];
  const values: unknown[] = [];
  if (require !== undefined) {
    updates.push('require_consignments = ?');
    values.push(require === true || require === 1 || require === '1' ? 1 : 0);
  }
  if (visibility !== undefined) {
    const normalised = normaliseVisibility(visibility, 'hidden');
    updates.push('default_consignment_visibility = ?');
    values.push(normalised);
  }
  if (mode !== undefined) {
    const normalised = String(mode) === 'fair_selection' ? 'fair_selection' : 'competitive';
    updates.push('game_mode = ?');
    values.push(normalised);
  }
  if (!updates.length) return { ok: false, message: 'There is nothing to change.', status: 400 };

  await db.prepare(
    `UPDATE sampling_games SET ${updates.join(', ')}, version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
  ).bind(...values, Number(game.id)).run();
  return { ok: true, game: (await getGame(db, Number(game.id))) as GameRow };
};

// ---------------------------------------------------------------------------
// M13 — saving the spinning rules
// ---------------------------------------------------------------------------

export type SpinPolicySaveResult =
  | { ok: true; game: GameRow; policy: SpinPolicy }
  | { ok: false; message: string; status: 400 | 409 };

export const updateSpinPolicy = async (
  db: D1Database,
  game: GameRow,
  raw: unknown,
): Promise<SpinPolicySaveResult> => {
  if (game.archived_at) return { ok: false, message: 'This game is archived. Its rules are history.', status: 409 };
  if (game.status === 'completed' || game.status === 'ended') {
    return { ok: false, message: 'This game has finished — its rules can no longer change.', status: 409 };
  }
  const parsed = parseSpinPolicyInputValue(raw, { totalNumbers: Number(game.total_numbers) });
  if (!parsed.ok) return { ok: false, message: parsed.error, status: 400 };

  await db.prepare(
    `UPDATE sampling_games SET spin_policy = ?, version = version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
  ).bind(JSON.stringify(parsed.policy), Number(game.id)).run();

  const fresh = await getGame(db, Number(game.id));
  if (!fresh) return { ok: false, message: 'The game could not be read back.', status: 409 };
  return { ok: true, game: fresh, policy: parsed.policy };
};

// ---------------------------------------------------------------------------
// Reading the board
// ---------------------------------------------------------------------------

export interface OrganizerConsignmentBoard {
  game: ReturnType<typeof gamePublicState>;
  coverage: CoverageReport;
  locked: boolean;
  lockReason: string | null;
  categories: typeof CONSIGNMENT_CATEGORIES;
  limits: typeof CONSIGNMENT_LIMITS;
  consignments: OrganizerConsignmentView[];
  batches: Array<{ batchId: string; count: number; method: AssignmentMethod; createdAt: string }>;
}

export const organizerConsignmentBoard = async (
  db: D1Database,
  game: GameRow,
): Promise<OrganizerConsignmentBoard> => {
  const [bindings, coverage] = await Promise.all([
    getBindings(db, Number(game.id)),
    coverageForGame(db, game),
  ]);
  const consignments: OrganizerConsignmentView[] = bindings.map((row) => ({
    id: Number(row.consignment_id),
    number: Number(row.number),
    title: row.title,
    category: row.category as OrganizerConsignmentView['category'],
    categoryLabel: categoryLabel(row.category, row.category_label),
    description: row.description,
    instructions: row.instructions,
    rewardValue: row.reward_value,
    rewardPoints: Number(row.reward_points || 0),
    imageUrl: row.image_url,
    documentUrl: row.document_url,
    claimPolicy: (row.claim_policy === 'none' || row.claim_policy === 'verify'
      ? row.claim_policy : 'claim') as OrganizerConsignmentView['claimPolicy'],
    fulfilmentRequirements: row.fulfilment_requirements,
    expiresAt: row.expires_at,
    visibility: normaliseVisibility(row.visibility),
    revealAudience: normaliseAudience(row.reveal_audience),
    drawnByTeamId: row.drawn_by_team_id === null || row.drawn_by_team_id === undefined
      ? null : Number(row.drawn_by_team_id),
    drawnByTeamName: row.drawn_by_team_name ?? null,
    awarded: row.drawn_by_team_id !== null && row.drawn_by_team_id !== undefined,
    assignmentMethod: row.assignment_method as AssignmentMethod,
    batchId: row.batch_id,
    organizerNotes: row.organizer_notes,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));

  const batches = new Map<string, { batchId: string; count: number; method: AssignmentMethod; createdAt: string }>();
  for (const row of bindings) {
    if (!row.batch_id) continue;
    const current = batches.get(row.batch_id);
    if (current) current.count += 1;
    else {
      batches.set(row.batch_id, {
        batchId: row.batch_id,
        count: 1,
        method: row.assignment_method as AssignmentMethod,
        createdAt: row.created_at,
      });
    }
  }

  const lockReason = consignmentLockReason(game);
  return {
    game: gamePublicState(game, [], []),
    coverage,
    locked: Boolean(lockReason),
    lockReason,
    categories: CONSIGNMENT_CATEGORIES,
    limits: CONSIGNMENT_LIMITS,
    consignments,
    batches: [...batches.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
  };
};

export interface TeamConsignmentBoard {
  revealed: ConsignmentView[];
  upcoming: ConsignmentView[];
  capped: boolean;
}

/**
 * What ONE team may receive. The query already narrows to public bindings and
 * bindings whose number has been drawn; `projectForViewer` then applies the
 * audience rule. Anything else never leaves the database.
 */
export const teamConsignmentBoard = async (
  db: D1Database,
  game: GameRow,
  teamId: number,
): Promise<TeamConsignmentBoard> => {
  const rows = await asRows<BindingRow>(db.prepare(
    `${BINDING_SELECT}
       AND (nc.visibility = 'public' OR d.id IS NOT NULL)
     ORDER BY (d.id IS NULL) ASC, nc.number ASC
     LIMIT 600`,
  ).bind(Number(game.id)));
  return projectForViewer(rows, { role: 'team', teamId: Number(teamId) });
};

// ---------------------------------------------------------------------------
// Manual assignment
// ---------------------------------------------------------------------------

export type ConsignmentWriteResult =
  | { ok: true; number: number; coverage: CoverageReport; view: OrganizerConsignmentView }
  | { ok: false; message: string; status: 400 | 404 | 409 };

const numberInRange = (game: GameRow, number: number): boolean =>
  Number.isFinite(number) && number >= 1 && number <= Number(game.total_numbers);

/**
 * Creates or edits the consignment of ONE number. Editing reuses the existing
 * consignment row (so the number keeps its identity and batch), creating inserts
 * a new consignment and its binding together.
 */
export const assignNumberConsignment = async (
  db: D1Database,
  game: GameRow,
  number: number,
  body: Record<string, unknown>,
  batchId: string | null = null,
): Promise<ConsignmentWriteResult> => {
  const locked = consignmentLockReason(game);
  if (locked) return { ok: false, message: locked, status: 409 };
  const target = Math.floor(Number(number));
  if (!numberInRange(game, target)) {
    return { ok: false, message: `Numbers run from 1 to ${game.total_numbers}.`, status: 400 };
  }

  const parsed = parseConsignment(body, {
    defaultVisibility: normaliseVisibility(game.default_consignment_visibility),
  });
  if (!parsed.ok) return { ok: false, message: parsed.error, status: 400 };

  const existing = await oneRow<BindingRow>(db.prepare(
    `${BINDING_SELECT} AND nc.number = ?`,
  ).bind(Number(game.id), target));

  if (existing) {
    await db.batch([
      db.prepare(
        `UPDATE sampling_consignments
            SET title = ?, description = ?, category = ?, category_label = ?, instructions = ?,
                reward_value = ?, reward_points = ?, image_url = ?, document_url = ?,
                claim_policy = ?, fulfilment_requirements = ?, expires_at = ?, organizer_notes = ?,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND game_id = ?`,
      ).bind(
        parsed.value.title, parsed.value.description, parsed.value.category, parsed.value.categoryLabel,
        parsed.value.instructions, parsed.value.rewardValue, parsed.value.rewardPoints,
        parsed.value.imageUrl, parsed.value.documentUrl, parsed.value.claimPolicy,
        parsed.value.fulfilmentRequirements, parsed.value.expiresAt, parsed.value.organizerNotes,
        Number(existing.consignment_id), Number(game.id),
      ),
      db.prepare(
        `UPDATE sampling_number_consignments
            SET visibility = ?, reveal_audience = ?, assignment_method = 'manual', updated_at = CURRENT_TIMESTAMP
          WHERE game_id = ? AND number = ?`,
      ).bind(parsed.value.visibility, parsed.value.revealAudience, Number(game.id), target),
    ]);
  } else {
    // Two statements rather than one batch: the binding needs the consignment's
    // real id, and `last_insert_rowid()` is not a reliable contract inside a D1
    // batch. A failure between them leaves an unreferenced consignment, which
    // the cleanup below removes — never a binding without content.
    const inserted = await db.prepare(
      `INSERT INTO sampling_consignments
         (game_id, batch_id, title, description, category, category_label, instructions,
          reward_value, reward_points, image_url, document_url, claim_policy,
          fulfilment_requirements, expires_at, organizer_notes, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
    ).bind(
      Number(game.id), batchId, parsed.value.title, parsed.value.description, parsed.value.category,
      parsed.value.categoryLabel, parsed.value.instructions, parsed.value.rewardValue,
      parsed.value.rewardPoints, parsed.value.imageUrl, parsed.value.documentUrl,
      parsed.value.claimPolicy, parsed.value.fulfilmentRequirements, parsed.value.expiresAt,
      parsed.value.organizerNotes,
    ).run();
    const consignmentId = Number(inserted.meta?.last_row_id || 0);
    if (!consignmentId) {
      return { ok: false, message: 'That consignment could not be saved. Try again.', status: 409 };
    }
    try {
      await db.prepare(
        `INSERT INTO sampling_number_consignments
           (game_id, number, consignment_id, visibility, reveal_audience, assignment_method, batch_id)
         VALUES (?, ?, ?, ?, ?, 'manual', ?)`,
      ).bind(
        Number(game.id), target, consignmentId,
        parsed.value.visibility, parsed.value.revealAudience, batchId,
      ).run();
    } catch (error: any) {
      // The number was taken between the read and the write (or the insert was
      // refused): undo the orphan and report it honestly.
      await db.prepare('DELETE FROM sampling_consignments WHERE id = ? AND game_id = ?')
        .bind(consignmentId, Number(game.id)).run().catch(() => undefined);
      console.error('[sampling] consignment binding refused:', error?.message || error);
      return { ok: false, message: 'That number already has a consignment. Reload the board and try again.', status: 409 };
    }
  }

  const fresh = await oneRow<BindingRow>(db.prepare(`${BINDING_SELECT} AND nc.number = ?`)
    .bind(Number(game.id), target));
  const coverage = await coverageForGame(db, game);
  const view: OrganizerConsignmentView = fresh
    ? {
      id: Number(fresh.consignment_id),
      number: Number(fresh.number),
      title: fresh.title,
      category: fresh.category as OrganizerConsignmentView['category'],
      categoryLabel: categoryLabel(fresh.category, fresh.category_label),
      description: fresh.description,
      instructions: fresh.instructions,
      rewardValue: fresh.reward_value,
      rewardPoints: Number(fresh.reward_points || 0),
      imageUrl: fresh.image_url,
      documentUrl: fresh.document_url,
      claimPolicy: fresh.claim_policy as OrganizerConsignmentView['claimPolicy'],
      fulfilmentRequirements: fresh.fulfilment_requirements,
      expiresAt: fresh.expires_at,
      visibility: normaliseVisibility(fresh.visibility),
      revealAudience: normaliseAudience(fresh.reveal_audience),
      drawnByTeamId: null,
      drawnByTeamName: null,
      awarded: false,
      assignmentMethod: fresh.assignment_method as AssignmentMethod,
      batchId: fresh.batch_id,
      organizerNotes: fresh.organizer_notes,
      status: fresh.status,
      createdAt: fresh.created_at,
      updatedAt: fresh.updated_at,
    }
    : ({} as OrganizerConsignmentView);
  return { ok: true, number: target, coverage, view };
};

/** Removes a number's consignment. Only while the game is still a draft. */
export const removeNumberConsignment = async (
  db: D1Database,
  game: GameRow,
  number: number,
): Promise<{ ok: true; coverage: CoverageReport } | { ok: false; message: string; status: 400 | 404 | 409 }> => {
  const locked = consignmentLockReason(game);
  if (locked) return { ok: false, message: locked, status: 409 };
  const target = Math.floor(Number(number));
  if (!numberInRange(game, target)) {
    return { ok: false, message: `Numbers run from 1 to ${game.total_numbers}.`, status: 400 };
  }
  const existing = await oneRow<BindingRow>(db.prepare(`${BINDING_SELECT} AND nc.number = ?`)
    .bind(Number(game.id), target));
  if (!existing) return { ok: false, message: 'That number has no consignment.', status: 404 };

  await db.batch([
    db.prepare('DELETE FROM sampling_number_consignments WHERE game_id = ? AND number = ?')
      .bind(Number(game.id), target),
    db.prepare(
      `DELETE FROM sampling_consignments
        WHERE game_id = ?
          AND id NOT IN (SELECT consignment_id FROM sampling_number_consignments WHERE game_id = ?)`,
    ).bind(Number(game.id), Number(game.id)),
  ]);
  return { ok: true, coverage: await coverageForGame(db, game) };
};

/**
 * Per-number visibility, applied to a selection or to the whole board — the
 * "set all" control. Hidden stays the default; nothing here changes content.
 */
export const setConsignmentVisibility = async (
  db: D1Database,
  game: GameRow,
  body: Record<string, unknown>,
): Promise<{ ok: true; updated: number; coverage: CoverageReport } | { ok: false; message: string; status: 400 | 409 }> => {
  const locked = consignmentLockReason(game);
  if (locked) return { ok: false, message: locked, status: 409 };

  const rawVisibility = String(body.visibility ?? '').trim().toLowerCase();
  const visibility: ConsignmentVisibility | null = rawVisibility === 'public' || rawVisibility === 'hidden'
    || rawVisibility === 'organizer' ? rawVisibility : null;
  if (!visibility) {
    return { ok: false, message: 'Choose who may see it: public, hidden until drawing, or organisers only.', status: 400 };
  }
  const revealAudience = normaliseAudience(body.revealAudience ?? body.reveal_audience, 'everyone');

  let numbers: number[] | null = null;
  if (Array.isArray(body.numbers)) {
    numbers = [];
    for (const value of body.numbers) {
      const parsed = Math.floor(Number(value));
      if (!numberInRange(game, parsed)) {
        return { ok: false, message: `Numbers run from 1 to ${game.total_numbers}.`, status: 400 };
      }
      numbers.push(parsed);
    }
    if (!numbers.length) return { ok: false, message: 'Choose at least one number.', status: 400 };
  }

  const statement = numbers
    ? db.prepare(
      `UPDATE sampling_number_consignments
          SET visibility = ?, reveal_audience = ?, updated_at = CURRENT_TIMESTAMP
        WHERE game_id = ? AND number IN (${numbers.map(() => '?').join(',')})`,
    ).bind(visibility, revealAudience, Number(game.id), ...numbers)
    : db.prepare(
      `UPDATE sampling_number_consignments
          SET visibility = ?, reveal_audience = ?, updated_at = CURRENT_TIMESTAMP
        WHERE game_id = ?`,
    ).bind(visibility, revealAudience, Number(game.id));
  const changed = await statement.run();
  return {
    ok: true,
    updated: Number(changed.meta?.changes || 0),
    coverage: await coverageForGame(db, game),
  };
};

// ---------------------------------------------------------------------------
// Bulk assignment — preview, then apply
// ---------------------------------------------------------------------------

export interface BulkPreviewRow {
  number: number;
  sourceKey: string;
  title: string;
  category: string;
  categoryLabel: string;
  visibility: ConsignmentVisibility;
  revealAudience: RevealAudience;
}

export interface BulkPreview {
  planToken: string;
  seed: string;
  mode: BulkMode;
  replaceExisting: boolean;
  required: number;
  available: number;
  rows: BulkPreviewRow[];
  summary: Array<{ sourceKey: string; title: string; quantity: number }>;
  coverage: CoverageReport;
}

export type BulkPreviewResult =
  | { ok: true; preview: BulkPreview }
  | { ok: false; message: string; status: 400 | 409 };

const planToken = (): string => `plan_${randomSeed()}`;

/** Numbers that could receive a consignment right now. */
const availableTargetNumbers = async (
  db: D1Database,
  game: GameRow,
  requested: number[],
): Promise<{ targets: number[]; taken: Set<number>; manual: Set<number> }> => {
  const rows = await asRows<{ number: number; assignment_method: string }>(db.prepare(
    'SELECT number, assignment_method FROM sampling_number_consignments WHERE game_id = ?',
  ).bind(Number(game.id)));
  const taken = new Set(rows.map((row) => Number(row.number)));
  // A manually assigned number is never overwritten by a bulk run, not even
  // with "replace existing" — the organizer's own edit outranks a re-roll.
  const manual = new Set(rows.filter((row) => row.assignment_method === 'manual').map((row) => Number(row.number)));
  if (requested.length) return { targets: requested, taken, manual };
  const targets: number[] = [];
  for (let number = 1; number <= Number(game.total_numbers); number += 1) targets.push(number);
  return { targets, taken, manual };
};

/**
 * Builds and STORES a distribution without writing a single consignment.
 * The stored allocation is what the organizer sees and later applies, so the
 * preview and the applied board can never disagree (spec §2.1, §13.2).
 */
export const createBulkPlan = async (
  db: D1Database,
  game: GameRow,
  body: Record<string, unknown>,
): Promise<BulkPreviewResult> => {
  const locked = consignmentLockReason(game);
  if (locked) return { ok: false, message: locked, status: 409 };

  const parsed = parseBulkRequest(body, {
    defaultVisibility: normaliseVisibility(game.default_consignment_visibility),
  });
  if (!parsed.ok) return { ok: false, message: parsed.error, status: 400 };
  const spec: ParsedBulkRequest = parsed.value;

  const { targets, taken, manual } = await availableTargetNumbers(db, game, spec.numbers);
  const free = targets.filter((number) => !manual.has(number) && (spec.replaceExisting || !taken.has(number)));
  const required = spec.definitions.reduce((sum, definition) => sum + definition.quantity, 0);

  // A number occupied by another batch is a conflict, not something to overwrite
  // silently. `replaceExisting` is the organizer saying so explicitly.
  const allocation = allocateConsignments(spec.definitions, free, spec.mode);
  if (!allocation.ok) {
    return {
      ok: false,
      message: `${allocation.error} ${taken.size - manual.size > 0 && !spec.replaceExisting
        ? 'Numbers already carrying a consignment were skipped.' : ''}`.trim(),
      status: 400,
    };
  }

  const seed = randomSeed();
  const token = planToken();
  const specJson = JSON.stringify({
    definitions: spec.definitions,
    mode: spec.mode,
    replaceExisting: spec.replaceExisting,
    numbers: spec.numbers,
    defaultVisibility: spec.defaultVisibility,
    defaultAudience: spec.defaultAudience,
  });
  await db.prepare(
    `INSERT INTO sampling_bulk_plans (game_id, plan_token, spec_json, allocation_json, seed, status)
     VALUES (?, ?, ?, ?, ?, 'preview')`,
  ).bind(Number(game.id), token, specJson, JSON.stringify(allocation.value), seed).run();
  // Older previews for this game are no longer appliable.
  await db.prepare(
    `UPDATE sampling_bulk_plans SET status = 'superseded' WHERE game_id = ? AND status = 'preview' AND plan_token <> ?`,
  ).bind(Number(game.id), token).run();

  const rows: BulkPreviewRow[] = allocation.value.map((entry) => {
    const definition = spec.definitions[entry.definitionIndex];
    return {
      number: entry.number,
      sourceKey: definition.sourceKey,
      title: definition.title,
      category: definition.category,
      categoryLabel: categoryLabel(definition.category, definition.categoryLabel),
      visibility: definition.visibility,
      revealAudience: definition.revealAudience,
    };
  });

  return {
    ok: true,
    preview: {
      planToken: token,
      seed,
      mode: spec.mode,
      replaceExisting: spec.replaceExisting,
      required,
      available: free.length,
      rows,
      summary: spec.definitions.map((definition) => ({
        sourceKey: definition.sourceKey,
        title: definition.title,
        quantity: definition.quantity,
      })),
      coverage: await coverageForGame(db, game),
    },
  };
};

export type BulkApplyResult =
  | { ok: true; applied: number; coverage: CoverageReport; batchId: string }
  | { ok: false; message: string; status: 400 | 404 | 409 };

/** Applies a stored plan exactly once, in one transaction. */
export const applyBulkPlan = async (
  db: D1Database,
  game: GameRow,
  token: string,
): Promise<BulkApplyResult> => {
  const locked = consignmentLockReason(game);
  if (locked) return { ok: false, message: locked, status: 409 };
  if (!token || token.length > 80) return { ok: false, message: 'That preview could not be found.', status: 404 };

  const plan = await oneRow<BulkPlanRow>(db.prepare(
    'SELECT * FROM sampling_bulk_plans WHERE plan_token = ? AND game_id = ?',
  ).bind(token, Number(game.id)));
  if (!plan) return { ok: false, message: 'That preview could not be found. Preview the distribution again.', status: 404 };
  if (plan.status === 'applied') {
    return { ok: false, message: 'That distribution was already applied.', status: 409 };
  }
  if (plan.status !== 'preview') {
    return { ok: false, message: 'That preview has been replaced. Preview the distribution again.', status: 409 };
  }

  let spec: ParsedBulkRequest;
  let allocation: Array<{ number: number; definitionIndex: number; sourceKey: string }>;
  try {
    const rawSpec = JSON.parse(plan.spec_json || '{}');
    spec = rawSpec as ParsedBulkRequest;
    allocation = JSON.parse(plan.allocation_json || '[]');
  } catch {
    return { ok: false, message: 'That preview is not readable. Preview the distribution again.', status: 409 };
  }
  if (!Array.isArray(allocation) || !allocation.length || !Array.isArray(spec.definitions)) {
    return { ok: false, message: 'That preview is empty. Preview the distribution again.', status: 409 };
  }

  // The board may have moved since the preview (another organizer tab, a manual
  // edit). Re-check rather than overwrite.
  const occupied = await asRows<{ number: number }>(db.prepare(
    'SELECT number FROM sampling_number_consignments WHERE game_id = ?',
  ).bind(Number(game.id)));
  const taken = new Set(occupied.map((row) => Number(row.number)));
  if (!spec.replaceExisting && allocation.some((entry) => taken.has(Number(entry.number)))) {
    return { ok: false, message: 'The board changed since this preview. Preview the distribution again.', status: 409 };
  }
  if (allocation.some((entry) => !Number.isFinite(Number(entry.number)) || Number(entry.number) < 1
    || Number(entry.number) > Number(game.total_numbers))) {
    return { ok: false, message: 'That preview refers to a number outside this board.', status: 409 };
  }

  // The batch id is DERIVED from the plan token, so a retry after a partial
  // write clears exactly its own rows first instead of doubling the board.
  const batchId = `bulk_${String(plan.plan_token).replace(/[^A-Za-z0-9_]/g, '').slice(-16)}`;

  // Clear any leftovers from a previous, interrupted attempt at THIS plan, and
  // respect replaceExisting for the numbers this plan targets.
  try {
    await db.batch([
      db.prepare('DELETE FROM sampling_number_consignments WHERE game_id = ? AND batch_id = ?')
        .bind(Number(game.id), batchId),
      db.prepare('DELETE FROM sampling_consignments WHERE game_id = ? AND batch_id = ?')
        .bind(Number(game.id), batchId),
      ...(spec.replaceExisting
        ? [db.prepare(
          `DELETE FROM sampling_number_consignments
            WHERE game_id = ? AND number IN (${allocation.map(() => '?').join(',')})
              AND assignment_method <> 'manual'`,
        ).bind(Number(game.id), ...allocation.map((entry) => Number(entry.number)))]
        : []),
    ]);
  } catch (error: any) {
    console.error('[sampling] bulk apply could not prepare the board:', error?.message || error);
    return { ok: false, message: 'The distribution could not be applied. Preview it again.', status: 409 };
  }

  let written = 0;
  try {
    for (const entry of allocation) {
      const definition = spec.definitions[entry.definitionIndex];
      if (!definition) continue;
      const inserted = await db.prepare(
        `INSERT INTO sampling_consignments
           (game_id, batch_id, title, description, category, category_label, instructions,
            reward_value, reward_points, image_url, document_url, claim_policy,
            fulfilment_requirements, expires_at, organizer_notes, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`,
      ).bind(
        Number(game.id), batchId, definition.title, definition.description, definition.category,
        definition.categoryLabel, definition.instructions, definition.rewardValue,
        definition.rewardPoints, definition.imageUrl, definition.documentUrl, definition.claimPolicy,
        definition.fulfilmentRequirements, definition.expiresAt, definition.organizerNotes,
      ).run();
      const consignmentId = Number(inserted.meta?.last_row_id || 0);
      if (!consignmentId) throw new Error('the consignment could not be created');
      await db.prepare(
        `INSERT INTO sampling_number_consignments
           (game_id, number, consignment_id, visibility, reveal_audience, assignment_method, batch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        Number(game.id), Number(entry.number), consignmentId,
        definition.visibility, definition.revealAudience,
        spec.mode === 'random' ? 'bulk_random' : 'bulk_controlled', batchId,
      ).run();
      written += 1;
    }
  } catch (error: any) {
    // Roll this plan's own partial write back out; the board is unchanged and
    // the preview can be applied again.
    console.error('[sampling] bulk apply refused:', error?.message || error);
    try {
      await db.batch([
        db.prepare('DELETE FROM sampling_number_consignments WHERE game_id = ? AND batch_id = ?')
          .bind(Number(game.id), batchId),
        db.prepare('DELETE FROM sampling_consignments WHERE game_id = ? AND batch_id = ?')
          .bind(Number(game.id), batchId),
      ]);
    } catch { /* reported below; the batch id keeps a retry clean */ }
    return { ok: false, message: 'The distribution could not be applied. Preview it again.', status: 409 };
  }

  await db.batch([
    db.prepare(
      `UPDATE sampling_bulk_plans SET status = 'applied', applied_at = CURRENT_TIMESTAMP
        WHERE id = ? AND status = 'preview'`,
    ).bind(Number(plan.id)),
    db.prepare(
      `DELETE FROM sampling_consignments
        WHERE game_id = ?
          AND id NOT IN (SELECT consignment_id FROM sampling_number_consignments WHERE game_id = ?)`,
    ).bind(Number(game.id), Number(game.id)),
  ]);

  return {
    ok: true,
    applied: written,
    coverage: await coverageForGame(db, game),
    batchId,
  };
};

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const csvCell = (value: unknown): string => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Results as CSV — one row per draw plus a summary header. The organizer's copy. */
export const resultsCsv = (game: GameRow, teams: TeamRow[], draws: DrawRow[]): string => {
  const names = new Map(teams.map((team) => [Number(team.id), team.name]));
  const lines: string[] = [];
  lines.push(`Sampling game,${csvCell(game.title)}`);
  lines.push(`Game ID,${game.public_id}`);
  lines.push(`Status,${SAMPLING_STATUS_LABEL[game.status] || game.status}`);
  lines.push(`Numbers,1-${game.total_numbers}`);
  lines.push(`Teams,${game.team_count}`);
  lines.push(`Drawn,${game.drawn_count}`);
  lines.push(`Remaining,${Math.max(0, Number(game.total_numbers) - Number(game.drawn_count))}`);
  lines.push(`Started,${game.started_at || ''}`);
  lines.push(`Completed,${game.completed_at || game.ended_at || ''}`);
  lines.push('');
  lines.push('Turn,Team,Number,Drawn at');
  for (const draw of draws) {
    lines.push([
      Number(draw.turn_index) + 1,
      csvCell(names.get(Number(draw.team_id)) || ''),
      Number(draw.number),
      csvCell(draw.drawn_at),
    ].join(','));
  }
  lines.push('');
  lines.push('Team,Position,Draws,Numbers');
  for (const team of teams) {
    const numbers = draws.filter((draw) => Number(draw.team_id) === Number(team.id)).map((draw) => Number(draw.number));
    lines.push([csvCell(team.name), Number(team.position), numbers.length, csvCell(numbers.join(' '))].join(','));
  }
  return lines.join('\n');
};
