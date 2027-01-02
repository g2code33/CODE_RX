/**
 * CODE Rx SOCIETY — Sampling join, participant and invitation service (M10/M11).
 *
 * ONE join path. A CodeRx member arriving from the portal, a guest arriving from
 * an invitation link, and a member redeeming an invitation all run through
 * `joinGame`. Registration window, invitation validity, audience, approval,
 * participant capacity, duplicate prevention and the identity policy are decided
 * here — never in the browser, and never twice.
 *
 * The database is the authority for the two things that race:
 *   - capacity: the INSERT carries its own `SELECT COUNT(*)` guard, so two
 *     simultaneous joins for the last slot cannot both succeed;
 *   - duplicates: a partial UNIQUE(game_id, user_id) index refuses a second
 *     membership participant for the same member in the same game.
 */

import { sha256Hex } from '../vault';
import {
  claimsSummary,
  getDraws,
  getGame,
  getTeams,
  organizerClaimViews,
  recordEvent,
  type GameRow,
  type SamplingOrganizer,
  type TeamRow,
} from './service';
import {
  DEFAULT_IDENTITY_POLICY,
  MAX_PARTICIPANTS_CEILING,
  invitationState,
  normaliseRegistrationMode,
  organizerParticipantView,
  parseStoredIdentityPolicy,
  participantSelfView,
  pseudonymDisplayName,
  registrationWindowState,
  validateIdentity,
  type CleanIdentity,
  type IdentityPolicy,
  type InvitationInput,
  type InvitationState,
  type ParticipantRowLike,
  type ParticipantStatus,
  type RegistrationMode,
  type RegistrationSettings,
} from './participants';

type Env = { DB: D1Database };

const PARTICIPANT_PREFIX = 'spp_';
const INVITATION_PREFIX = 'spi_';

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** A participant credential: game-scoped, unguessable, 32 random bytes. */
export const newParticipantToken = (): string => `${PARTICIPANT_PREFIX}${toBase64Url(crypto.getRandomValues(new Uint8Array(32)))}`;
export const newInvitationToken = (): string => `${INVITATION_PREFIX}${toBase64Url(crypto.getRandomValues(new Uint8Array(32)))}`;

/** Domain-separated hashes, so a participant token can never validate as one of
 *  the other two credential types even if a value were ever reused. */
export const participantTokenHash = (token: string): Promise<string> =>
  sha256Hex(`code-rx:sampling-participant:v1:${String(token || '')}`);
export const invitationTokenHash = (token: string): Promise<string> =>
  sha256Hex(`code-rx:sampling-invitation:v1:${String(token || '')}`);

export const hintOf = (token: string): string => (token ? `${String(token).slice(0, 8)}…` : '');

// ---------------------------------------------------------------------------
// Reading a participant / invitation row
// ---------------------------------------------------------------------------

export interface ParticipantRow extends ParticipantRowLike {
  policy_snapshot: string;
  credential_hash: string | null;
  credential_hint: string | null;
  invitation_id: number | null;
  game_id: number;
}

export interface InvitationRow {
  id: number;
  game_id: number;
  token_hash: string;
  token_hint: string;
  kind: 'private' | 'restricted' | 'open';
  label: string | null;
  audience: 'anyone' | 'members' | 'guests';
  max_uses: number | null;
  uses: number;
  requires_approval: number;
  expires_at: string | null;
  revoked_at: string | null;
  created_by_user_id: number | null;
  created_at: string;
  last_used_at: string | null;
}

const oneRow = async <T>(statement: D1PreparedStatement): Promise<T | null> => {
  const result = await statement.all<T>();
  return (result.results || [])[0] ?? null;
};
const asRows = async <T>(statement: D1PreparedStatement): Promise<T[]> =>
  ((await statement.all<T>()).results || []) as T[];

export const getParticipant = (db: D1Database, participantId: number): Promise<ParticipantRow | null> =>
  oneRow<ParticipantRow>(db.prepare('SELECT * FROM sampling_participants WHERE id = ?').bind(participantId));

export const getParticipants = (db: D1Database, gameId: number): Promise<ParticipantRow[]> =>
  asRows<ParticipantRow>(
    db.prepare('SELECT * FROM sampling_participants WHERE game_id = ? ORDER BY id ASC').bind(gameId),
  );

export const getInvitations = (db: D1Database, gameId: number): Promise<InvitationRow[]> =>
  asRows<InvitationRow>(
    db.prepare('SELECT * FROM sampling_invitations WHERE game_id = ? ORDER BY id DESC').bind(gameId),
  );

export const getInvitation = (db: D1Database, gameId: number, invitationId: number): Promise<InvitationRow | null> =>
  oneRow<InvitationRow>(
    db.prepare('SELECT * FROM sampling_invitations WHERE game_id = ? AND id = ?').bind(gameId, invitationId),
  );

// ---------------------------------------------------------------------------
// Registration settings
// ---------------------------------------------------------------------------

export const registrationSettingsOf = (game: GameRow): RegistrationSettings => {
  const row = game as GameRow & {
    guest_identity_policy?: string | null;
    registration_mode?: string | null;
    registration_opens_at?: string | null;
    registration_closes_at?: string | null;
    max_participants?: number | null;
    requires_approval?: number | null;
    registration_closed?: number | null;
  };
  return {
    mode: normaliseRegistrationMode(row.registration_mode) as RegistrationMode,
    opensAt: row.registration_opens_at ?? null,
    closesAt: row.registration_closes_at ?? null,
    maxParticipants: row.max_participants === null || row.max_participants === undefined ? null : Number(row.max_participants),
    requiresApproval: Boolean(Number(row.requires_approval || 0)),
    closed: Boolean(Number(row.registration_closed || 0)),
    identityPolicy: parseStoredIdentityPolicy(row.guest_identity_policy),
  };
};

export const saveRegistrationSettings = async (
  db: D1Database,
  game: GameRow,
  settings: RegistrationSettings,
): Promise<void> => {
  await db.prepare(
    `UPDATE sampling_games SET guest_identity_policy = ?, registration_mode = ?, registration_opens_at = ?,
       registration_closes_at = ?, max_participants = ?, requires_approval = ?, registration_closed = ?,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  ).bind(
    JSON.stringify(settings.identityPolicy),
    settings.mode,
    settings.opensAt,
    settings.closesAt,
    settings.maxParticipants,
    settings.requiresApproval ? 1 : 0,
    settings.closed ? 1 : 0,
    Number(game.id),
  ).run();
};

export const participantCounts = async (db: D1Database, gameId: number) => {
  const rows = await asRows<{ status: string; c: number }>(
    db.prepare('SELECT status, COUNT(*) AS c FROM sampling_participants WHERE game_id = ? GROUP BY status').bind(gameId),
  );
  const byStatus = { pending: 0, active: 0, rejected: 0, removed: 0 } as Record<ParticipantStatus, number>;
  for (const row of rows) {
    const key = String(row.status) as ParticipantStatus;
    if (key in byStatus) byStatus[key] = Number(row.c);
  }
  const invitations = await asRows<{ kind: string; c: number }>(
    db.prepare('SELECT kind, COUNT(*) AS c FROM sampling_invitations WHERE game_id = ? AND revoked_at IS NULL GROUP BY kind')
      .bind(gameId),
  );
  return {
    byStatus,
    total: byStatus.pending + byStatus.active + byStatus.rejected + byStatus.removed,
    seated: byStatus.pending + byStatus.active,
    invitations: invitations.reduce((sum, row) => sum + Number(row.c), 0),
  };
};

// ---------------------------------------------------------------------------
// Share links: the public face of a game
// ---------------------------------------------------------------------------

export interface ShareResolution {
  ok: true;
  game: GameRow;
  invitation: InvitationRow | null;
  state: InvitationState | 'open';
}
export interface ShareFailure {
  ok: false;
  status: number;
  error: string;
}

/** Resolve an invitation token to a game without revealing anything else. */
export const resolveShareToken = async (env: Env, token: string): Promise<ShareResolution | ShareFailure> => {
  const value = String(token || '').trim();
  if (!value) return { ok: false, status: 404, error: 'That invitation link is not valid.' };
  const hash = await invitationTokenHash(value);
  const invitation = await oneRow<InvitationRow>(
    env.DB.prepare('SELECT * FROM sampling_invitations WHERE token_hash = ?').bind(hash),
  );
  if (!invitation) return { ok: false, status: 404, error: 'That invitation link is not valid.' };
  const game = await getGame(env.DB, Number(invitation.game_id));
  if (!game) return { ok: false, status: 404, error: 'That invitation link is not valid.' };
  const state = invitationState(invitation);
  if (state === 'revoked') return { ok: false, status: 410, error: 'This invitation has been withdrawn.' };
  if (state === 'expired') return { ok: false, status: 410, error: 'This invitation has expired.' };
  if (state === 'exhausted') return { ok: false, status: 410, error: 'This invitation has been used up.' };
  return { ok: true, game, invitation, state };
};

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
}

/** Everything a share page needs, and nothing a share page must not have. */
export const shareDescriptor = async (
  env: Env,
  game: GameRow,
  invitation: InvitationRow | null,
  now: Date = new Date(),
): Promise<ShareDescriptor> => {
  const settings = registrationSettingsOf(game);
  const window = registrationWindowState(settings, now);
  const counts = await participantCounts(env.DB, Number(game.id));
  return {
    game: {
      id: Number(game.id),
      title: game.title,
      instructions: game.instructions ?? null,
      status: game.status,
      teamCount: Number(game.team_count),
      totalNumbers: Number(game.total_numbers),
      drawnCount: Number(game.drawn_count),
    },
    organizerLabel: game.organizer_label || 'A CodeRx member',
    identityPolicy: settings.identityPolicy,
    registration: {
      mode: settings.mode,
      open: window.open && (invitation ? true : settings.mode === 'open' || settings.mode === 'discovery'),
      reason: window.reason,
      requiresApproval: settings.requiresApproval || Boolean(Number(invitation?.requires_approval || 0)),
      closesAt: settings.closesAt,
      seatsLeft: settings.maxParticipants === null ? null : Math.max(0, settings.maxParticipants - counts.seated),
    },
    invitation: invitation
      ? {
        id: Number(invitation.id),
        kind: invitation.kind,
        label: invitation.label,
        audience: invitation.audience,
        requiresApproval: Boolean(Number(invitation.requires_approval || 0)),
        expiresAt: invitation.expires_at,
      }
      : null,
  };
};

// ---------------------------------------------------------------------------
// Joining
// ---------------------------------------------------------------------------

export interface JoinRequest {
  game: GameRow;
  invitation?: InvitationRow | null;
  identity: CleanIdentity;
  member?: { userId: number | null; profileId: number | null } | null;
  /**
   * M15 follow-up — set only from a verified CGM student session. It is never
   * read from the request body, and it is stored in its own column so the
   * participant is never recorded as a member.
   */
  student?: { studentId: number } | null;
  /** The STORAGE kind (the shipped CHECK stays ('member','guest')). */
  kind: 'member' | 'guest';
  now?: Date;
}

/** The actor kind a join is really being made as — derived, never supplied. */
const joinActorKind = (request: JoinRequest): 'member' | 'student' | 'guest' =>
  request.student && Number(request.student.studentId) > 0 ? 'student' : request.kind;

export interface JoinSuccess {
  ok: true;
  participant: ParticipantRow;
  team: TeamRow | null;
  /** Shown once: the participant's own return credential. Never logged. */
  token: string;
  status: ParticipantStatus;
  replayed: boolean;
}

export type JoinResult = JoinSuccess | { ok: false; status: number; error: string };

const teamWithFewestParticipants = async (db: D1Database, gameId: number): Promise<TeamRow | null> => {
  const teams = await getTeams(db, gameId);
  if (!teams.length) return null;
  const rows = await asRows<{ team_id: number; c: number }>(
    db.prepare(
      `SELECT team_id, COUNT(*) AS c FROM sampling_participants
        WHERE game_id = ? AND team_id IS NOT NULL AND status IN ('pending','active')
        GROUP BY team_id`,
    ).bind(gameId),
  );
  const load = new Map<number, number>(rows.map((row) => [Number(row.team_id), Number(row.c)]));
  return teams
    .filter((team) => team.status !== 'revoked')
    .sort((a, b) => (load.get(Number(a.id)) || 0) - (load.get(Number(b.id)) || 0) || Number(a.position) - Number(b.position))[0]
    || null;
};

/**
 * The single join service. Everything that can refuse a join is checked here,
 * in this order, before a row is written.
 */
export const joinGame = async (env: Env, request: JoinRequest): Promise<JoinResult> => {
  const now = request.now ?? new Date();
  const db = env.DB;
  const game = request.game;
  const settings = registrationSettingsOf(game);
  const invitation = request.invitation ?? null;

  if (!['draft', 'active', 'paused'].includes(String(game.status))) {
    return { ok: false, status: 409, error: 'This game is no longer accepting participants.' };
  }

  const window = registrationWindowState(settings, now);
  if (!window.open) return { ok: false, status: 409, error: window.reason };

  if (!invitation && settings.mode !== 'open' && settings.mode !== 'discovery') {
    return { ok: false, status: 403, error: 'This game joins by invitation only.' };
  }

  if (invitation) {
    const state = invitationState(invitation, now);
    if (state !== 'active') {
      return {
        ok: false,
        status: 410,
        error: state === 'revoked' ? 'This invitation has been withdrawn.'
          : state === 'expired' ? 'This invitation has expired.'
            : 'This invitation has been used up.',
      };
    }
    if (Number(invitation.game_id) !== Number(game.id)) {
      return { ok: false, status: 404, error: 'That invitation is not for this game.' };
    }
    const actorKind = joinActorKind(request);
    if (invitation.audience === 'members' && actorKind !== 'member') {
      // A signed-in class student is not a CodeRx member: no silent promotion.
      return {
        ok: false,
        status: 403,
        error: actorKind === 'student'
          ? 'This invitation is for CodeRx members. Ask the organiser for an open invitation.'
          : 'This invitation is for CodeRx members. Sign in to continue.',
      };
    }
    if (invitation.audience === 'guests' && actorKind !== 'guest') {
      return {
        ok: false,
        status: 403,
        error: actorKind === 'student'
          ? 'This invitation is for guests without a CodeRx account. Ask the organiser for an open invitation.'
          : 'This invitation is for guests without a CodeRx account.',
      };
    }
  } else if (settings.mode === 'invitation') {
    return { ok: false, status: 403, error: 'This game joins by invitation only.' };
  }

  // A signed-in student joins as themselves, once — exactly like a member, but
  // keyed on the student column. The partial unique index is the final authority;
  // this lookup gives a returning student their seat back.
  if (joinActorKind(request) === 'student') {
    const studentId = Number(request.student?.studentId || 0);
    if (!studentId) return { ok: false, status: 401, error: 'Sign in as a class student to join.' };
    const existing = await oneRow<ParticipantRow>(
      db.prepare('SELECT * FROM sampling_participants WHERE game_id = ? AND student_id = ?').bind(Number(game.id), studentId),
    );
    if (existing) {
      if (existing.status === 'removed') {
        return { ok: false, status: 403, error: 'The organiser removed you from this game.' };
      }
      const raw = newParticipantToken();
      await db.prepare(
        'UPDATE sampling_participants SET credential_hash = ?, credential_hint = ?, last_seen_at = CURRENT_TIMESTAMP WHERE id = ?',
      ).bind(await participantTokenHash(raw), hintOf(raw), Number(existing.id)).run();
      const teams = await getTeams(db, Number(game.id));
      return {
        ok: true,
        participant: existing,
        team: teams.find((team) => Number(team.id) === Number(existing.team_id)) || null,
        token: raw,
        status: existing.status,
        replayed: true,
      };
    }
  }

  // A member joins as themselves, once. The partial unique index is the final
  // authority; this lookup exists so a returning member gets their record back
  // instead of an error they cannot act on.
  if (request.kind === 'member') {
    const userId = Number(request.member?.userId || 0);
    if (!userId) return { ok: false, status: 401, error: 'Sign in to join as a member.' };
    const existing = await oneRow<ParticipantRow>(
      db.prepare('SELECT * FROM sampling_participants WHERE game_id = ? AND user_id = ?').bind(Number(game.id), userId),
    );
    if (existing) {
      if (existing.status === 'removed') {
        return { ok: false, status: 403, error: 'The organiser removed you from this game.' };
      }
      const raw = newParticipantToken();
      await db.prepare(
        'UPDATE sampling_participants SET credential_hash = ?, credential_hint = ?, last_seen_at = CURRENT_TIMESTAMP WHERE id = ?',
      ).bind(await participantTokenHash(raw), hintOf(raw), Number(existing.id)).run();
      const teams = await getTeams(db, Number(game.id));
      return {
        ok: true,
        participant: existing,
        team: teams.find((team) => Number(team.id) === Number(existing.team_id)) || null,
        token: raw,
        status: existing.status,
        replayed: true,
      };
    }
  }

  const approvalRequired = settings.requiresApproval || Boolean(Number(invitation?.requires_approval || 0));
  const status: ParticipantStatus = approvalRequired ? 'pending' : 'active';
  const team = await teamWithFewestParticipants(db, Number(game.id));
  const token = newParticipantToken();
  const hash = await participantTokenHash(token);
  const ceiling = settings.maxParticipants === null ? MAX_PARTICIPANTS_CEILING : settings.maxParticipants;

  // Capacity is enforced inside the INSERT: the count and the write are one
  // statement, so two people racing for the last seat cannot both win.
  const actorKind = joinActorKind(request);
  const memberUserId = actorKind === 'member' ? Number(request.member?.userId || 0) || null : null;
  const studentId = actorKind === 'student' ? Number(request.student?.studentId || 0) || null : null;
  // A student's row keeps the shipped CHECK value ('guest') and is identified by
  // its own column; read projections report it as a student.
  const storedKind: 'member' | 'guest' = actorKind === 'member' ? 'member' : 'guest';
  const insert = await db.prepare(
    `INSERT INTO sampling_participants
       (game_id, team_id, kind, user_id, profile_id, student_id, display_name, contact_email, contact_phone,
        status, policy_snapshot, credential_hash, credential_hint, invitation_id, approved_at, joined_at, last_seen_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
      WHERE (SELECT COUNT(*) FROM sampling_participants
              WHERE game_id = ? AND status IN ('pending','active')) < ?
        AND NOT EXISTS (
          SELECT 1 FROM sampling_participants WHERE game_id = ? AND user_id IS NOT NULL AND user_id = ?
        )
        AND NOT EXISTS (
          SELECT 1 FROM sampling_participants WHERE game_id = ? AND student_id IS NOT NULL AND student_id = ?
        )`,
  ).bind(
    Number(game.id),
    team ? Number(team.id) : null,
    storedKind,
    memberUserId,
    actorKind === 'member' ? request.member?.profileId ?? null : null,
    studentId,
    request.identity.displayName,
    request.identity.email,
    request.identity.phone,
    status,
    JSON.stringify(settings.identityPolicy),
    hash,
    hintOf(token),
    invitation ? Number(invitation.id) : null,
    status === 'active' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null,
    Number(game.id),
    ceiling,
    Number(game.id),
    memberUserId,
    Number(game.id),
    studentId,
  ).run();

  if (Number(insert.meta?.changes || 0) !== 1) {
    // Either the last seat went to somebody else, or this member is already in.
    const existing = actorKind === 'student'
      ? await oneRow<ParticipantRow>(
        db.prepare('SELECT * FROM sampling_participants WHERE game_id = ? AND student_id = ?')
          .bind(Number(game.id), Number(request.student?.studentId || 0)),
      )
      : actorKind === 'member'
        ? await oneRow<ParticipantRow>(
          db.prepare('SELECT * FROM sampling_participants WHERE game_id = ? AND user_id = ?')
            .bind(Number(game.id), Number(request.member?.userId || 0)),
        )
        : null;
    if (existing) {
      return { ok: false, status: 409, error: 'You have already joined this game.' };
    }
    return { ok: false, status: 409, error: 'This game is full.' };
  }

  const participant = await getParticipant(db, Number(insert.meta?.last_row_id));

  if (invitation) {
    // The invitation's own use counter is a soft quota; it is incremented only
    // after a seat was really taken, so a full game never burns an invitation.
    await db.prepare(
      `UPDATE sampling_invitations SET uses = uses + 1, last_used_at = CURRENT_TIMESTAMP
        WHERE id = ? AND revoked_at IS NULL`,
    ).bind(Number(invitation.id)).run();
  }

  await recordEvent(db, Number(game.id), 'participant_joined', {
    type: 'system',
    label: request.identity.displayName,
  }, {
    participantId: participant ? Number(participant.id) : null,
    kind: actorKind,
    status,
    invitationId: invitation ? Number(invitation.id) : null,
    teamId: team ? Number(team.id) : null,
    approvalRequired,
  });

  if (!participant) return { ok: false, status: 500, error: 'The join could not be completed.' };
  return { ok: true, participant, team, token, status, replayed: false };
};

// ---------------------------------------------------------------------------
// Participant return access and their own history
// ---------------------------------------------------------------------------

export const participantForCredential = async (
  env: Env,
  token: string,
): Promise<{ participant: ParticipantRow; game: GameRow } | null> => {
  const value = String(token || '').trim();
  if (!value) return null;
  const hash = await participantTokenHash(value);
  const participant = await oneRow<ParticipantRow>(
    env.DB.prepare('SELECT * FROM sampling_participants WHERE credential_hash = ?').bind(hash),
  );
  if (!participant) return null;
  const game = await getGame(env.DB, Number(participant.game_id));
  if (!game) return null;
  await env.DB.prepare('UPDATE sampling_participants SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?')
    .bind(Number(participant.id)).run();
  return { participant, game };
};

export const participantBundle = async (env: Env, game: GameRow, participant: ParticipantRow) => {
  const db = env.DB;
  const [teams, draws] = await Promise.all([getTeams(db, Number(game.id)), getDraws(db, Number(game.id))]);
  const team = teams.find((team) => Number(team.id) === Number(participant.team_id)) || null;
  const mine = draws.filter((draw) => Number(draw.team_id) === Number(participant.team_id));
  const claims = await organizerClaimViews(db, Number(game.id));
  const ownTeamClaims = claims.filter((claim) => Number(claim.teamId) === Number(participant.team_id));
  const summary = await claimsSummary(db, Number(game.id));
  return {
    game: {
      id: Number(game.id),
      title: game.title,
      instructions: game.instructions ?? null,
      status: game.status,
      totalNumbers: Number(game.total_numbers),
      drawnCount: Number(game.drawn_count),
      teamCount: Number(game.team_count),
      organizerLabel: game.organizer_label,
    },
    participant: participantSelfView(participant, team ? team.name : null),
    team: team
      ? {
        id: Number(team.id),
        name: team.name,
        position: Number(team.position),
        status: team.status,
      }
      : null,
    draws: mine.map((draw) => ({
      number: Number(draw.number),
      turn: Number(draw.turn_index) + 1,
      drawnAt: draw.drawn_at,
    })),
    claims: ownTeamClaims.map((claim) => ({
      id: claim.id,
      number: claim.number,
      title: claim.title,
      categoryLabel: claim.categoryLabel,
      status: claim.status,
      statusLabel: claim.statusLabel,
      awardedAt: claim.awardedAt,
      expiresAt: claim.expiresAt,
      verificationRequired: claim.verificationRequired,
    })),
    claimSummary: summary,
    canParticipate: participant.status === 'active' && !participant.erased_at,
  };
};

// ---------------------------------------------------------------------------
// Organiser participant administration
// ---------------------------------------------------------------------------

export const participantList = async (db: D1Database, gameId: number) => {
  const [participants, teams] = await Promise.all([getParticipants(db, gameId), getTeams(db, gameId)]);
  const names = new Map(teams.map((team) => [Number(team.id), team.name]));
  return participants.map((participant) => organizerParticipantView(
    participant,
    participant.team_id === null ? null : names.get(Number(participant.team_id)) || null,
  ));
};

export const setParticipantStatus = async (
  db: D1Database,
  game: GameRow,
  participant: ParticipantRow,
  status: ParticipantStatus,
): Promise<void> => {
  const stamp = status === 'active' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;
  await db.prepare(
    `UPDATE sampling_participants
        SET status = ?, approved_at = COALESCE(?, approved_at),
            removed_at = CASE WHEN ? = 'removed' THEN CURRENT_TIMESTAMP ELSE removed_at END
      WHERE id = ? AND game_id = ?`,
  ).bind(status, stamp, status, Number(participant.id), Number(game.id)).run();
  await recordEvent(db, Number(game.id), `participant_${status}`, { type: 'system', label: game.organizer_label }, {
    participantId: Number(participant.id),
    status,
  });
};

/**
 * Identity removal without destroying the game: the person is pseudonymised,
 * their team, draws and claims stay exactly where they were.
 */
export const eraseParticipantIdentity = async (
  db: D1Database,
  game: GameRow,
  participant: ParticipantRow,
): Promise<void> => {
  await db.prepare(
    `UPDATE sampling_participants
        SET display_name = ?, contact_email = NULL, contact_phone = NULL,
            credential_hash = NULL, credential_hint = NULL,
            erased_at = CURRENT_TIMESTAMP
      WHERE id = ? AND game_id = ?`,
  ).bind(pseudonymDisplayName(Number(participant.id)), Number(participant.id), Number(game.id)).run();
  await recordEvent(db, Number(game.id), 'participant_identity_erased', { type: 'system', label: game.organizer_label }, {
    participantId: Number(participant.id),
    teamId: participant.team_id === null ? null : Number(participant.team_id),
  });
};

export const rotateParticipantCredential = async (
  db: D1Database,
  game: GameRow,
  participant: ParticipantRow,
): Promise<string> => {
  const token = newParticipantToken();
  await db.prepare('UPDATE sampling_participants SET credential_hash = ?, credential_hint = ? WHERE id = ? AND game_id = ?')
    .bind(await participantTokenHash(token), hintOf(token), Number(participant.id), Number(game.id)).run();
  await recordEvent(db, Number(game.id), 'participant_credential_rotated', { type: 'system', label: game.organizer_label }, {
    participantId: Number(participant.id),
  });
  return token;
};

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

export const createInvitation = async (
  db: D1Database,
  game: GameRow,
  input: InvitationInput,
  organizer: SamplingOrganizer,
): Promise<{ invitation: InvitationRow; token: string }> => {
  const token = newInvitationToken();
  const hash = await invitationTokenHash(token);
  const insert = await db.prepare(
    `INSERT INTO sampling_invitations
       (game_id, token_hash, token_hint, kind, label, audience, max_uses, uses, requires_approval, expires_at, created_by_user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
  ).bind(
    Number(game.id),
    hash,
    hintOf(token),
    input.kind,
    input.label,
    input.audience,
    input.maxUses,
    input.requiresApproval ? 1 : 0,
    input.expiresAt,
    organizer.userId,
  ).run();
  const invitation = await getInvitation(db, Number(game.id), Number(insert.meta?.last_row_id));
  if (!invitation) throw new Error('The invitation could not be created.');
  await recordEvent(db, Number(game.id), 'invitation_created', {
    type: organizer.isPhantom ? 'phantom' : 'organizer',
    label: organizer.name,
    userId: organizer.userId,
    profileId: organizer.profileId,
    studentId: organizer.studentId,
  }, {
    invitationId: Number(invitation.id),
    kind: invitation.kind,
    maxUses: invitation.max_uses,
    expiresAt: invitation.expires_at,
  });
  return { invitation, token };
};

export const revokeInvitation = async (
  db: D1Database,
  game: GameRow,
  invitation: InvitationRow,
  organizer: SamplingOrganizer,
): Promise<void> => {
  await db.prepare(
    'UPDATE sampling_invitations SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND game_id = ? AND revoked_at IS NULL',
  ).bind(Number(invitation.id), Number(game.id)).run();
  await recordEvent(db, Number(game.id), 'invitation_revoked', {
    type: organizer.isPhantom ? 'phantom' : 'organizer',
    label: organizer.name,
    userId: organizer.userId,
    profileId: organizer.profileId,
  }, { invitationId: Number(invitation.id), kind: invitation.kind });
};

export const invitationView = (invitation: InvitationRow, origin: string, token?: string | null) => ({
  id: Number(invitation.id),
  kind: invitation.kind,
  label: invitation.label,
  audience: invitation.audience,
  maxUses: invitation.max_uses,
  uses: Number(invitation.uses),
  requiresApproval: Boolean(Number(invitation.requires_approval || 0)),
  expiresAt: invitation.expires_at,
  revokedAt: invitation.revoked_at,
  hint: invitation.token_hint,
  state: invitationState(invitation),
  link: token ? `${origin}/#sampling/join/${token}` : null,
  createdAt: invitation.created_at,
  lastUsedAt: invitation.last_used_at,
});

// ---------------------------------------------------------------------------
// Discovery (M12 §9.3) and a member's own participation
// ---------------------------------------------------------------------------

/**
 * Games a signed-in actor may find and join.
 *
 * `actor` decides only how "already joined" is looked up — the discovery rules
 * themselves are the same for every actor type, so a student sees exactly the
 * games a member would.
 */
export const discoverableGames = async (
  env: Env,
  actor: { userId?: number | null; studentId?: number | null },
  now: Date = new Date(),
) => {
  const rows = await asRows<GameRow>(
    env.DB.prepare(
      `SELECT * FROM sampling_games
        WHERE registration_mode = 'discovery'
          AND registration_closed = 0
          AND archived_at IS NULL
          AND status IN ('draft','active','paused')
          AND (registration_opens_at IS NULL OR registration_opens_at <= CURRENT_TIMESTAMP)
          AND (registration_closes_at IS NULL OR registration_closes_at >= CURRENT_TIMESTAMP)
        ORDER BY id DESC LIMIT 50`,
    ),
  );
  const mine = actor.studentId
    ? await asRows<{ game_id: number; status: string }>(
      env.DB.prepare('SELECT game_id, status FROM sampling_participants WHERE student_id = ?').bind(Number(actor.studentId)),
    )
    : await asRows<{ game_id: number; status: string }>(
      env.DB.prepare('SELECT game_id, status FROM sampling_participants WHERE user_id = ?').bind(Number(actor.userId || 0)),
    );
  const joined = new Map(mine.map((row) => [Number(row.game_id), String(row.status)]));
  const out = [];
  for (const row of rows) {
    const seats = await participantCounts(env.DB, Number(row.id));
    if (row.max_participants !== null && seats.seated >= Number(row.max_participants)) continue;
    out.push({
      id: Number(row.id),
      title: row.title,
      instructions: row.instructions ?? null,
      status: row.status,
      organizerLabel: row.organizer_label,
      teamCount: Number(row.team_count),
      totalNumbers: Number(row.total_numbers),
      drawnCount: Number(row.drawn_count),
      registrationClosesAt: row.registration_closes_at ?? null,
      requiresApproval: Boolean(Number(row.requires_approval || 0)),
      seatsLeft: row.max_participants === null ? null : Math.max(0, Number(row.max_participants) - seats.seated),
      joinedStatus: joined.get(Number(row.id)) || null,
      serverNow: now.toISOString(),
    });
  }
  return out;
};

/**
 * Every game this actor participates in, with their own participant record.
 *
 * One query shape, two identity columns: members key on `user_id`, class
 * students on `student_id`. Nothing else about participation differs.
 */
const participationsWhere = async (
  env: Env,
  actor: { userId?: number | null; studentId?: number | null },
) => {
  const rows = await asRows<ParticipantRow>(
    actor.studentId
      ? env.DB.prepare(
        `SELECT p.* FROM sampling_participants p
          JOIN sampling_games g ON g.id = p.game_id
         WHERE p.student_id = ?
         ORDER BY p.id DESC LIMIT 50`,
      ).bind(Number(actor.studentId))
      : env.DB.prepare(
        `SELECT p.* FROM sampling_participants p
          JOIN sampling_games g ON g.id = p.game_id
         WHERE p.user_id = ?
         ORDER BY p.id DESC LIMIT 50`,
      ).bind(Number(actor.userId || 0)),
  );
  const out = [];
  for (const participant of rows) {
    const game = await getGame(env.DB, Number(participant.game_id));
    if (!game) continue;
    const teams = await getTeams(env.DB, Number(game.id));
    const team = teams.find((team) => Number(team.id) === Number(participant.team_id)) || null;
    out.push({
      game: {
        id: Number(game.id),
        title: game.title,
        status: game.status,
        totalNumbers: Number(game.total_numbers),
        drawnCount: Number(game.drawn_count),
        organizerLabel: game.organizer_label,
      },
      participant: participantSelfView(participant, team ? team.name : null),
    });
  }
  return out;
};

/** Every game this member participates in, with their own participant record. */
export const memberParticipations = (env: Env, userId: number) =>
  participationsWhere(env, { userId });

/** The same list for a signed-in class student. */
export const studentParticipations = (env: Env, studentId: number) =>
  participationsWhere(env, { studentId });

/** The same list for whichever actor the server authenticated. */
export const actorParticipations = (env: Env, actor: { userId?: number | null; studentId?: number | null }) =>
  actor.studentId ? participationsWhere(env, { studentId: actor.studentId }) : participationsWhere(env, { userId: actor.userId });

export { DEFAULT_IDENTITY_POLICY };
