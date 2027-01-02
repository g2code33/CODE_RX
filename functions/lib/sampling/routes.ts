/**
 * CODE Rx SOCIETY — Sampling (Phase 1) routes.
 *
 * Two surfaces, registered additively from `functions/class-group-routes.ts`:
 *
 *   Organizer   /api/sampling/*                 Society member bearer token
 *   Team        /api/sampling/team/<token>*     the team's own link token
 *
 * The organizer surface manages the game; the team surface plays it. A team
 * token can never reach an organizer endpoint, and the organizer endpoints never
 * hand another team's token to a team.
 */

import type { Hono } from 'hono';
import { randomToken } from '../vault';
import { linkOrigin } from '../link-address';
import { checkRateLimit } from '../rate-limit';
import { newTeamToken, teamTokenHash } from './tokens';
import {
  applyBulkPlan,
  archiveGame,
  asRows,
  assignNumberConsignment,
  claimReward,
  claimsSummary,
  coverageForGame,
  createBulkPlan,
  getEvents,
  getGame,
  getTeams,
  getDraws,
  canManage,
  createGame,
  isOwnGame,
  ownershipOf,
  drawNumber,
  endGame,
  gamePublicState,
  lifecycleOf,
  organizerBundle,
  organizerConsignmentBoard,
  oneRow,
  auditOrganizer,
  pauseGame,
  organizerClaimViews,
  publishGame,
  recordEvent,
  regenerateTeamToken,
  removeNumberConsignment,
  resumeGame,
  resultsCsv,
  samplingOrganizer,
  samplingThrottle,
  setConsignmentVisibility,
  setTeamAccessExpiry,
  setTeamStatus,
  teamAccessBlock,
  skipTurn,
  startGame,
  teamBundle,
  teamConsignmentBoard,
  grantSpinApproval,
  revokeSpinApproval,
  spinEligibility,
  teamSpinView,
  readDrawByKey,
  updateGameSettings,
  updateSpinPolicy,
  updateTeams,
  type GameRow,
  type SamplingActor,
  type SamplingOrganizer,
  type TeamRow,
} from './service';
import {
  describeSpinPolicy,
  parseSpinPolicyInput,
  spinPolicyView,
  type SpinPolicy,
} from './spin';
import { parseGameConfig } from './core';
import { registerSplashRoutes } from './splash-routes';
import {
  parseInvitationInput,
  parseRegistrationInput,
  registrationWindowState,
  validateIdentityInput,
} from './participants';
import {
  createInvitation,
  discoverableGames,
  eraseParticipantIdentity,
  getInvitation,
  getInvitations,
  getParticipant,
  invitationView,
  joinGame,
  actorParticipations,
  participantBundle,
  participantForCredential,
  participantCounts,
  participantList,
  registrationSettingsOf,
  resolveShareToken,
  revokeInvitation,
  rotateParticipantCredential,
  saveRegistrationSettings,
  setParticipantStatus,
  shareDescriptor,
} from './join';

// Typed as `Response` on purpose: with `any` here, TypeScript could not narrow
// `withManagedGame`'s union by `managed.error`, so every managed route read
// `managed.game` as possibly undefined.
const fail = (c: any, message: string, status = 400): Response =>
  c.json({ success: false, error: message }, status);
const ok = (c: any, data: unknown): Response => c.json({ success: true, data });

const readJson = async (c: any): Promise<Record<string, unknown>> => {
  try { return await c.req.json() as Record<string, unknown>; } catch { return {}; }
};

const gameIdFrom = (c: any): number => {
  const id = Number(c.req.param('id'));
  return Number.isFinite(id) && id > 0 ? Math.floor(id) : 0;
};

export const registerSamplingRoutes = (app: Hono<any>) => {
  // -------------------------------------------------------------------------
  // Organizer surface
  // -------------------------------------------------------------------------

  /** The workspace home: active games and previous games, nothing else. */
  app.get('/api/sampling/games', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in to open Sampling.', 401);
    if (!checkRateLimit(c, 240, 60)) return fail(c, 'Too many requests. Give it a second.', 429);

    // PHANTOM oversight may inspect every game; an organizer sees their own.
    // PHANTOM oversight sees every game; everyone else sees the games they own.
    // A class student owns games through `owner_student_id` only — the member
    // column is never consulted for them, so a student can never list a member's
    // games and a member can never list a student's.
    const statement: D1PreparedStatement = organizer.isPhantom
      ? c.env.DB.prepare('SELECT * FROM sampling_games ORDER BY id DESC LIMIT 100')
      : organizer.kind === 'student'
        ? c.env.DB.prepare('SELECT * FROM sampling_games WHERE owner_student_id = ? ORDER BY id DESC LIMIT 100').bind(organizer.studentId)
        : c.env.DB.prepare('SELECT * FROM sampling_games WHERE owner_user_id = ? ORDER BY id DESC LIMIT 100').bind(organizer.userId);
    const rows = (await statement.all<GameRow>()).results || [];

    // M15 — how many people are actually in each game. One grouped query for
    // the whole page rather than a per-game count: the portal shows a
    // participant figure on every card and must not pay for a round trip each.
    const seatedByGame = new Map<number, number>();
    for (const row of await asRows<{ game_id: number; c: number }>(
      c.env.DB.prepare(
        `SELECT game_id, COUNT(*) AS c FROM sampling_participants
          WHERE status IN ('pending','active') GROUP BY game_id`,
      ),
    )) {
      seatedByGame.set(Number(row.game_id), Number(row.c));
    }

    const games = [] as Array<ReturnType<typeof gamePublicState> & {
      organizer: string;
      // M9: every game says which class of ownership it carries, and whether it
      // is this viewer's own. The owner's *identity* is never serialised here —
      // only the label the game itself already published.
      ownership: 'society' | 'member' | 'student';
      isMine: boolean;
      // M15 — the organiser's own share code and live participant count. These
      // are only ever attached to games this viewer owns (or PHANTOM oversight
      // already sees wholesale), so no private game leaks through them.
      code: string;
      participants: number;
    }>;
    for (const row of rows) {
      const [teams, draws] = await Promise.all([getTeams(c.env.DB, Number(row.id)), getDraws(c.env.DB, Number(row.id))]);
      games.push({
        ...gamePublicState(row, teams, draws),
        organizer: row.organizer_label,
        ownership: ownershipOf(row),
        isMine: isOwnGame(row, organizer),
        code: String(row.public_id),
        participants: seatedByGame.get(Number(row.id)) || 0,
      });
    }
    const myGames = games.filter((game) => game.isMine);
    const joined = await actorParticipations(c.env, organizer);
    return ok(c, {
      games,
      myGames,
      active: myGames.filter((game) => ['draft', 'active', 'paused'].includes(String(game.status))),
      previous: myGames.filter((game) => ['completed', 'ended'].includes(String(game.status))),
      joined,
      organizer: organizer.name,
      actorKind: organizer.kind,
      isPhantom: organizer.isPhantom,
      canCreate: true,
    });
  });

  /** Create a game: validated configuration, one secure link per team. */
  app.post('/api/sampling/games', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in to open Sampling.', 401);
    if (!checkRateLimit(c, 30, 3600)) return fail(c, 'That is a lot of games. Try again in a little while.', 429);

    const body = await readJson(c);
    const parsed = parseGameConfig(body);
    if (!parsed.ok) return fail(c, parsed.error, 400);

    // M13 — the spinning rules are validated before anything is written, so a
    // bad maximum can never leave a half-configured game behind.
    let requestedPolicy: SpinPolicy | null = null;
    if (body.spinPolicy !== undefined || body.spinning !== undefined) {
      const policyParsed = parseSpinPolicyInput(body.spinPolicy ?? body.spinning, {
        totalNumbers: parsed.totalNumbers,
      });
      if (!policyParsed.ok) return fail(c, policyParsed.error, 400);
      requestedPolicy = policyParsed.policy;
    }

    const origin = linkOrigin(c.req.raw, c.env);
    let created;
    try {
      created = await createGame(c.env, {
        title: parsed.title,
        instructions: parsed.instructions,
        totalNumbers: parsed.totalNumbers,
        teamNames: parsed.teamNames,
        owner: organizer,
        publicId: randomToken().slice(0, 16),
        newToken: newTeamToken,
      });
    } catch (error: any) {
      console.error('[sampling] create failed:', error);
      return fail(c, 'The game could not be created. Please try again.', 500);
    }

    await recordEvent(c.env.DB, Number(created.game.id), 'game_created', actorEventFor(organizer), {
      totalNumbers: parsed.totalNumbers,
      teamCount: parsed.teamNames.length,
      title: parsed.title,
    });

    const teams = await getTeams(c.env.DB, Number(created.game.id));
    await Promise.all(teams.map((team) => setTeamStatus(c.env.DB, team, 'active')));

    let game = created.game;
    if (requestedPolicy) {
      const saved = await updateSpinPolicy(c.env.DB, game, requestedPolicy);
      if (!saved.ok) return fail(c, saved.message, saved.status);
      game = saved.game;
      await recordEvent(c.env.DB, Number(game.id), 'spin_policy_updated', actorEventFor(organizer), {
        policy: JSON.parse(JSON.stringify(requestedPolicy)),
        atCreation: true,
      });
    }
    const bundle = await organizerBundle(c.env, game, origin, { canManage: true });
    // Newly generated links are shown once here as well as in the link desk.
    bundle.teams = bundle.teams.map((team) => {
      const fresh = created.teams.find((entry) => entry.id === team.id);
      return fresh ? { ...team, link: `${origin}/#sampling/team/${fresh.token}` } : team;
    });
    return ok(c, bundle);
  });

  /** The organizer's live view of one game. */
  app.get('/api/sampling/games/:id', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in to open Sampling.', 401);
    if (!checkRateLimit(c, 240, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);
    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, {
      ...(await organizerBundle(c.env, game, origin, { canManage: true })),
      // The owner's *identity* stays server-side: the portal only needs to know
      // which class of owner it is, and whether this viewer is that owner.
      ownership: ownershipOf(game),
      isMine: isOwnGame(game, organizer),
      actorKind: organizer.kind,
      organizerName: organizer.name,
    });
  });

  const withManagedGame = async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return { error: fail(c, 'Sign in to open Sampling.', 401) };
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return { error: fail(c, 'That game could not be found.', 404) };
    if (!canManage(game, organizer)) return { error: fail(c, 'This game belongs to another organizer.', 403) };
    return { organizer, game };
  };

  /**
   * The actor a game's own history records.
   *
   * A student's action carries their student reference in the event detail and
   * no member id at all; PHANTOM remains the only oversight identity.
   */
  const actorEventFor = (actor: SamplingOrganizer): SamplingActor =>
    actor.isPhantom
      ? { type: 'phantom', label: actor.name, userId: actor.userId, profileId: actor.profileId }
      : { type: 'organizer', label: actor.name, userId: actor.userId, profileId: actor.profileId, studentId: actor.studentId };

  const finish = async (c: any, game: GameRow, action: string, organizer: any, detail: Record<string, unknown> = {}) => {
    // PHANTOM's audit trail sees every organizer move, alongside the game's own
    // history — a skip is never a private action.
    await auditOrganizer(c, organizer, action, Number(game.id), detail);
    await recordEvent(c.env.DB, Number(game.id), action, actorEventFor(organizer), detail);
    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, await organizerBundle(c.env, game, origin, { canManage: true }));
  };

  app.post('/api/sampling/games/:id/start', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 120, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const result = await startGame(c.env.DB, managed.game);
    if (!result.ok) return fail(c, result.message, result.status);
    return finish(c, result.game, 'game_started', managed.organizer, {});
  });

  app.post('/api/sampling/games/:id/pause', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const result = await pauseGame(c.env.DB, Number(managed.game.id));
    if (!result.ok) return fail(c, result.message, result.status);
    return finish(c, result.game, 'game_paused', managed.organizer, {});
  });

  app.post('/api/sampling/games/:id/resume', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const result = await resumeGame(c.env.DB, Number(managed.game.id));
    if (!result.ok) return fail(c, result.message, result.status);
    return finish(c, result.game, 'game_resumed', managed.organizer, {});
  });

  app.post('/api/sampling/games/:id/end', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const body = await readJson(c);
    if (body.confirm !== true) {
      return fail(c, 'Confirm that you want to end this game — it cannot be un-ended.', 400);
    }
    const result = await endGame(c.env.DB, Number(managed.game.id));
    if (!result.ok) return fail(c, result.message, result.status);
    return finish(c, result.game, 'game_ended', managed.organizer, { reason: String(body.reason || '').slice(0, 300) });
  });

  /** Skip the team whose turn it is. Explicit, confirmed, audited. */
  app.post('/api/sampling/games/:id/skip', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 60, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const body = await readJson(c);
    if (body.confirm !== true) return fail(c, 'Confirm the skip — a skipped turn is recorded in the game history.', 400);
    const expectedTurn = Number(body.expectedTurn);
    if (!Number.isFinite(expectedTurn)) return fail(c, 'Refresh the game, then try the skip again.', 400);
    const result = await skipTurn(c.env.DB, Number(managed.game.id), expectedTurn);
    if (!result.ok) return fail(c, result.message, result.status);
    return finish(c, result.game, 'turn_skipped_confirmed', managed.organizer, {
      teamId: result.skippedTeam ? Number(result.skippedTeam.id) : null,
      teamName: result.skippedTeam?.name || '',
      reason: String(body.reason || '').slice(0, 300),
      turn: expectedTurn + 1,
    });
  });

  const teamOf = async (c: any, gameId: number) => {
    const teamId = Number(c.req.param('teamId'));
    if (!Number.isFinite(teamId) || teamId <= 0) return null;
    return oneRow<TeamRow>(c.env.DB.prepare('SELECT * FROM sampling_teams WHERE id = ? AND game_id = ?')
      .bind(Math.floor(teamId), gameId));
  };

  app.post('/api/sampling/games/:id/teams/:teamId/regenerate', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const team = await teamOf(c, Number(managed.game.id));
    if (!team) return fail(c, 'That team could not be found.', 404);
    const body = await readJson(c);
    if (body.confirm !== true) return fail(c, 'Confirm a new link — the current link stops working immediately.', 400);
    const token = newTeamToken();
    const result = await regenerateTeamToken(c.env, team, token);
    const origin = linkOrigin(c.req.raw, c.env);
    await recordEvent(c.env.DB, Number(managed.game.id), 'team_link_regenerated', actorEventFor(managed.organizer), { teamId: Number(team.id), teamName: team.name });
    return ok(c, {
      teamId: Number(team.id),
      teamName: team.name,
      hint: result.hint,
      link: `${origin}/#sampling/team/${token}`,
      bundle: await organizerBundle(c.env, managed.game, origin, { canManage: true }),
    });
  });

  app.post('/api/sampling/games/:id/teams/:teamId/revoke', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const team = await teamOf(c, Number(managed.game.id));
    if (!team) return fail(c, 'That team could not be found.', 404);
    const body = await readJson(c);
    if (body.confirm !== true) return fail(c, 'Confirm the revoke — that team can no longer open its link.', 400);
    await setTeamStatus(c.env.DB, team, 'revoked');
    await recordEvent(c.env.DB, Number(managed.game.id), 'team_link_revoked', actorEventFor(managed.organizer), { teamId: Number(team.id), teamName: team.name });
    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, await organizerBundle(c.env, managed.game, origin, { canManage: true }));
  });

  /** Restoring a team always issues a new link — a revoked one never comes back. */
  app.post('/api/sampling/games/:id/teams/:teamId/restore', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const team = await teamOf(c, Number(managed.game.id));
    if (!team) return fail(c, 'That team could not be found.', 404);
    const token = newTeamToken();
    await regenerateTeamToken(c.env, team, token);
    const origin = linkOrigin(c.req.raw, c.env);
    await recordEvent(c.env.DB, Number(managed.game.id), 'team_link_restored', actorEventFor(managed.organizer), { teamId: Number(team.id), teamName: team.name });
    const fresh = await getGame(c.env.DB, Number(managed.game.id));
    return ok(c, {
      teamId: Number(team.id),
      teamName: team.name,
      link: `${origin}/#sampling/team/${token}`,
      bundle: await organizerBundle(c.env, fresh as GameRow, origin, { canManage: true }),
    });
  });

  /** Results export — the organizer's own copy of the finished game. */
  app.get('/api/sampling/games/:id/export', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const [teams, draws] = await Promise.all([
      getTeams(c.env.DB, Number(managed.game.id)),
      getDraws(c.env.DB, Number(managed.game.id)),
    ]);
    const format = String(c.req.query('format') || 'csv').toLowerCase();
    if (format === 'json') {
      return c.json({
        success: true,
        data: {
          game: gamePublicState(managed.game, teams, draws),
          teams: teams.map((team) => ({
            id: Number(team.id),
            name: team.name,
            position: Number(team.position),
            draws: draws.filter((draw) => Number(draw.team_id) === Number(team.id)).map((draw) => Number(draw.number)),
          })),
          draws: draws.map((draw) => ({
            turn: Number(draw.turn_index) + 1,
            team: teams.find((team) => Number(team.id) === Number(draw.team_id))?.name || '',
            number: Number(draw.number),
            at: draw.drawn_at,
          })),
        },
      });
    }
    const csv = resultsCsv(managed.game, teams, draws);
    const safeTitle = (managed.game.title || 'sampling-game').replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'sampling-game';
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${safeTitle}-results.csv"`);
    return c.body(csv);
  });

  // -------------------------------------------------------------------------
  // M1 — publication lifecycle
  // -------------------------------------------------------------------------

  /** Draft → Ready. Validates consignment coverage when the game demands it. */
  app.post('/api/sampling/games/:id/publish', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 60, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const result = await publishGame(c.env.DB, managed.game);
    if (!result.ok) return fail(c, result.message, result.status);
    return finish(c, result.game, 'game_published', managed.organizer, {
      lifecycle: lifecycleOf(result.game),
      coverage: result.coverage,
    });
  });

  /** Completed or cancelled → Archived. Results and history are kept. */
  app.post('/api/sampling/games/:id/archive', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const body = await readJson(c);
    if (body.confirm !== true) {
      return fail(c, 'Confirm the archive — an archived game is a historical record.', 400);
    }
    const result = await archiveGame(c.env.DB, Number(managed.game.id));
    if (!result.ok) return fail(c, result.message, result.status);
    return finish(c, result.game, 'game_archived', managed.organizer, {});
  });

  /** Game-level consignment rules: required coverage, default visibility, mode. */
  app.patch('/api/sampling/games/:id/settings', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const body = await readJson(c);
    const result = await updateGameSettings(c.env.DB, managed.game, body);
    if (!result.ok) return fail(c, result.message, result.status);
    return finish(c, result.game, 'game_settings_updated', managed.organizer, {
      requireConsignments: Boolean(Number(result.game.require_consignments || 0)),
      defaultConsignmentVisibility: result.game.default_consignment_visibility,
      gameMode: result.game.game_mode,
    });
  });

  // -------------------------------------------------------------------------
  // M13 — flexible team spinning (organizer)
  // -------------------------------------------------------------------------

  /** Save the spinning rules. Validated, audited, and never a completion route. */
  app.patch('/api/sampling/games/:id/spin-policy', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 120, 60)) return fail(c, 'Too many changes. Give it a second.', 429);

    const body = await readJson(c);
    const raw = body.spinPolicy ?? body.spinning ?? body;
    const result = await updateSpinPolicy(c.env.DB, managed.game, raw);
    if (!result.ok) return fail(c, result.message, result.status);

    await recordEvent(c.env.DB, Number(result.game.id), 'spin_policy_updated', actorEventFor(managed.organizer), {
      policy: JSON.parse(JSON.stringify(result.policy)),
      summary: describeSpinPolicy(result.policy),
    });
    await auditOrganizer(c, managed.organizer, 'spin_policy_updated', Number(result.game.id), {
      anytime: result.policy.anytime,
      maxSpins: result.policy.maxSpins,
      conditionMode: result.policy.conditionMode,
      conditions: result.policy.conditions.map((condition) => condition.type),
    });

    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, await organizerBundle(c.env, result.game, origin, { canManage: true }));
  });

  /**
   * Approve one team's NEXT spin. The approval is stored against that team's
   * current last spin, so it can only ever authorise the spin it was given for.
   */
  app.post('/api/sampling/games/:id/teams/:teamId/spin-approval', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 120, 60)) return fail(c, 'Too many approvals. Give it a second.', 429);
    const team = await teamOf(c, Number(managed.game.id));
    if (!team) return fail(c, 'That team could not be found.', 404);

    const result = await grantSpinApproval(c.env.DB, managed.game, team, {
      userId: managed.organizer.userId,
      label: managed.organizer.name,
    });
    if (!result.ok) return fail(c, result.message, result.status);

    if (result.created) {
      await recordEvent(c.env.DB, Number(managed.game.id), 'spin_approval_granted', actorEventFor(managed.organizer), {
        teamId: Number(team.id),
        teamName: team.name,
        approvalId: Number(result.approval.id),
        afterTurn: Number(result.approval.granted_after_turn),
      });
    }

    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, {
      approval: {
        id: Number(result.approval.id),
        teamId: Number(team.id),
        teamName: team.name,
        afterTurn: Number(result.approval.granted_after_turn),
        grantedAt: result.approval.granted_at,
        grantedBy: result.approval.granted_by_label,
        created: result.created,
      },
      bundle: await organizerBundle(c.env, managed.game, origin, { canManage: true }),
    });
  });

  app.post('/api/sampling/games/:id/teams/:teamId/spin-approval/revoke', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const team = await teamOf(c, Number(managed.game.id));
    if (!team) return fail(c, 'That team could not be found.', 404);
    const changed = await revokeSpinApproval(c.env.DB, Number(managed.game.id), Number(team.id));
    await recordEvent(c.env.DB, Number(managed.game.id), 'spin_approval_revoked', actorEventFor(managed.organizer), { teamId: Number(team.id), teamName: team.name, approvals: changed });
    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, {
      revoked: changed,
      bundle: await organizerBundle(c.env, managed.game, origin, { canManage: true }),
    });
  });

  // -------------------------------------------------------------------------
  // M2 — consignment studio (organizer)
  // -------------------------------------------------------------------------

  /** The whole board plus its rules: every number's consignment and visibility. */
  app.get('/api/sampling/games/:id/consignments', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 240, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    return ok(c, await organizerConsignmentBoard(c.env.DB, managed.game));
  });

  const numberFrom = (c: any): number => {
    const parsed = Number(c.req.param('number'));
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  };

  /** Manual assignment: create or edit the consignment of ONE number. */
  app.put('/api/sampling/games/:id/numbers/:number/consignment', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 120, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const body = await readJson(c);
    const result = await assignNumberConsignment(c.env.DB, managed.game, numberFrom(c), body);
    if (!result.ok) return fail(c, result.message, result.status);
    await finish(c, managed.game, 'consignment_assigned', managed.organizer, {
      number: result.number,
      title: result.view.title,
      category: result.view.category,
      visibility: result.view.visibility,
      revealAudience: result.view.revealAudience,
      assignmentMethod: result.view.assignmentMethod,
    });
    return ok(c, {
      consignment: result.view,
      coverage: result.coverage,
      board: await organizerConsignmentBoard(c.env.DB, (await getGame(c.env.DB, Number(managed.game.id))) as GameRow),
    });
  });

  app.delete('/api/sampling/games/:id/numbers/:number/consignment', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const result = await removeNumberConsignment(c.env.DB, managed.game, numberFrom(c));
    if (!result.ok) return fail(c, result.message, result.status);
    await finish(c, managed.game, 'consignment_removed', managed.organizer, { number: numberFrom(c) });
    return ok(c, {
      coverage: result.coverage,
      board: await organizerConsignmentBoard(c.env.DB, (await getGame(c.env.DB, Number(managed.game.id))) as GameRow),
    });
  });

  /** Per-number visibility for a selection, or for the whole board ("set all"). */
  app.post('/api/sampling/games/:id/consignments/visibility', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const body = await readJson(c);
    const result = await setConsignmentVisibility(c.env.DB, managed.game, body);
    if (!result.ok) return fail(c, result.message, result.status);
    await finish(c, managed.game, 'consignment_visibility_set', managed.organizer, {
      visibility: String(body.visibility || ''),
      revealAudience: String(body.revealAudience ?? body.reveal_audience ?? 'everyone'),
      numbers: Array.isArray(body.numbers) ? body.numbers.length : 'all',
      updated: result.updated,
    });
    return ok(c, {
      updated: result.updated,
      coverage: result.coverage,
      board: await organizerConsignmentBoard(c.env.DB, (await getGame(c.env.DB, Number(managed.game.id))) as GameRow),
    });
  });

  /** Preview a bulk distribution. Nothing is written. */
  app.post('/api/sampling/games/:id/consignments/bulk/preview', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 60, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const body = await readJson(c);
    const result = await createBulkPlan(c.env.DB, managed.game, body);
    if (!result.ok) return fail(c, result.message, result.status);
    await finish(c, managed.game, 'consignment_bulk_previewed', managed.organizer, {
      mode: result.preview.mode,
      required: result.preview.required,
      available: result.preview.available,
      planToken: result.preview.planToken.slice(0, 24),
    });
    return ok(c, result.preview);
  });

  /** Apply the previewed distribution exactly once. */
  app.post('/api/sampling/games/:id/consignments/bulk/apply', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 60, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const body = await readJson(c);
    const token = String(body.planToken || body.plan_token || '').trim();
    const result = await applyBulkPlan(c.env.DB, managed.game, token);
    if (!result.ok) return fail(c, result.message, result.status);
    await finish(c, managed.game, 'consignment_bulk_applied', managed.organizer, {
      applied: result.applied,
      batchId: result.batchId,
    });
    return ok(c, {
      applied: result.applied,
      batchId: result.batchId,
      coverage: result.coverage,
      board: await organizerConsignmentBoard(c.env.DB, (await getGame(c.env.DB, Number(managed.game.id))) as GameRow),
    });
  });

  /**
   * "Preview as a participant": exactly the projection a team would receive for
   * the chosen game, built by the same resolver as the team API. Used by the
   * creation wizard and by the studio, so the organizer can see what a team will
   * and will not learn.
   */
  app.get('/api/sampling/games/:id/consignments/preview', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const teams = await getTeams(c.env.DB, Number(managed.game.id));
    const requested = Number(c.req.query('teamId'));
    const team = Number.isFinite(requested) && requested > 0
      ? teams.find((entry) => Number(entry.id) === requested) || null
      : teams[0] || null;
    if (!team) return fail(c, 'Add a team first — the participant preview needs one.', 400);
    return ok(c, {
      team: { id: Number(team.id), name: team.name, position: Number(team.position) },
      projection: await teamConsignmentBoard(c.env.DB, managed.game, Number(team.id)),
      coverage: await coverageForGame(c.env.DB, managed.game),
    });
  });

  // -------------------------------------------------------------------------
  // M3 — claims (read side; the fulfillment workspace is M4)
  // -------------------------------------------------------------------------

  /** Every claim in the game, with counts per status. Organiser-only. */
  app.get('/api/sampling/games/:id/claims', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 120, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const wanted = String(c.req.query('status') || '').trim();
    const claims = await organizerClaimViews(c.env.DB, Number(managed.game.id), 1000);
    const summary = await claimsSummary(c.env.DB, Number(managed.game.id));
    return ok(c, {
      claims: claims.filter((claim) => !wanted || claim.status === wanted),
      summary,
      note: 'Claim records are created when a number is drawn. Marking a claim fulfilled, disputed or expired arrives with the claims workspace.',
    });
  });

  /**
   * M16 — edit a team that already exists.
   *
   * Renaming is a label change: the team's id, position, link, token hash,
   * status, draws, claims and participations are untouched, so a game in play
   * keeps its cursor and its history while the organiser fixes a name. The same
   * route also carries the link's access expiry, so one edit form can save
   * "the name and the rest" together.
   */
  app.patch('/api/sampling/games/:id/teams/:teamId', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 120, 60)) return fail(c, 'Too many changes at once. Give it a second.', 429);
    const team = await teamOf(c, Number(managed.game.id));
    if (!team) return fail(c, 'That team could not be found.', 404);

    const body = await readJson(c);
    const edit: { id: number; name?: unknown; accessExpiresAt?: unknown } = { id: Number(team.id) };
    if (body.name !== undefined) edit.name = body.name;
    if (body.accessExpiresAt !== undefined || body.expiresAt !== undefined) {
      edit.accessExpiresAt = body.accessExpiresAt !== undefined ? body.accessExpiresAt : body.expiresAt;
    }
    if (edit.name === undefined && edit.accessExpiresAt === undefined) {
      return fail(c, 'Nothing to change.', 400);
    }

    const result = await updateTeams(c.env.DB, managed.game, [edit]);
    if (!result.ok) return fail(c, result.message, result.status);

    const origin = linkOrigin(c.req.raw, c.env);
    // Every change reaches both trails: PHANTOM's audit and the game's own
    // history. The bundle is built once, after the writes.
    for (const change of result.changed) {
      if (change.previousName !== change.name) {
        const action = 'team_renamed';
        await auditOrganizer(c, managed.organizer, action, Number(managed.game.id), {
          teamId: change.teamId,
          teamName: change.name,
          previousName: change.previousName,
        });
        await recordEvent(c.env.DB, Number(managed.game.id), action, actorEventFor(managed.organizer), {
          teamId: change.teamId,
          teamName: change.name,
          previousName: change.previousName,
        });
      }
      if (String(change.previousExpiresAt ?? '') !== String(change.expiresAt ?? '')) {
        const action = change.expiresAt ? 'team_access_expiry_set' : 'team_access_expiry_cleared';
        await auditOrganizer(c, managed.organizer, action, Number(managed.game.id), {
          teamId: change.teamId,
          teamName: change.name,
          expiresAt: change.expiresAt,
        });
        await recordEvent(c.env.DB, Number(managed.game.id), action, actorEventFor(managed.organizer), {
          teamId: change.teamId,
          teamName: change.name,
          expiresAt: change.expiresAt,
        });
      }
    }

    return ok(c, {
      changed: result.changed.map((change) => ({
        teamId: change.teamId,
        name: change.name,
        previousName: change.previousName,
        expiresAt: change.expiresAt,
      })),
      bundle: await organizerBundle(c.env, (await getGame(c.env.DB, Number(managed.game.id))) as GameRow, origin, { canManage: true }),
    });
  });

  /**
   * M16 — edit every team at once ("the whole team list").
   *
   * All-or-nothing: the names are validated together against the game's final
   * state, so a bulk save can never leave two teams sharing a name or apply half
   * a change. Each changed team still gets its own history entry.
   */
  app.patch('/api/sampling/games/:id/teams', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 60, 60)) return fail(c, 'Too many changes at once. Give it a second.', 429);

    const body = await readJson(c);
    const list = Array.isArray(body.teams) ? body.teams : Array.isArray(body) ? body : null;
    if (!list) return fail(c, 'Send the teams you want to change.', 400);

    const edits = list
      .filter((entry: any) => entry && typeof entry === 'object')
      .map((entry: any) => ({
        id: Number(entry.id),
        ...(entry.name !== undefined ? { name: entry.name } : {}),
        ...(entry.accessExpiresAt !== undefined ? { accessExpiresAt: entry.accessExpiresAt } : {}),
      }));

    const result = await updateTeams(c.env.DB, managed.game, edits);
    if (!result.ok) return fail(c, result.message, result.status);

    const origin = linkOrigin(c.req.raw, c.env);
    const renamed = result.changed.filter((change) => change.previousName !== change.name);
    const reExpired = result.changed.filter((change) => String(change.previousExpiresAt ?? '') !== String(change.expiresAt ?? ''));
    if (renamed.length) {
      const detail = {
        bulk: true,
        teams: renamed.map((change) => ({ teamId: change.teamId, previousName: change.previousName, teamName: change.name })),
      };
      await auditOrganizer(c, managed.organizer, 'team_renamed', Number(managed.game.id), detail);
      await recordEvent(c.env.DB, Number(managed.game.id), 'team_renamed', actorEventFor(managed.organizer), detail);
    }
    if (reExpired.length) {
      const detail = {
        bulk: true,
        teams: reExpired.map((change) => ({ teamId: change.teamId, expiresAt: change.expiresAt })),
      };
      await auditOrganizer(c, managed.organizer, 'team_access_expiry_updated', Number(managed.game.id), detail);
      await recordEvent(c.env.DB, Number(managed.game.id), 'team_access_expiry_updated', actorEventFor(managed.organizer), detail);
    }

    return ok(c, {
      changed: result.changed.map((change) => ({
        teamId: change.teamId,
        name: change.name,
        previousName: change.previousName,
        expiresAt: change.expiresAt,
      })),
      bundle: await organizerBundle(c.env, (await getGame(c.env.DB, Number(managed.game.id))) as GameRow, origin, { canManage: true }),
    });
  });

  /** Optional per-link access expiry (spec §6.2). Empty value clears it. */
  app.patch('/api/sampling/games/:id/teams/:teamId/access', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const team = await teamOf(c, Number(managed.game.id));
    if (!team) return fail(c, 'That team could not be found.', 404);
    const body = await readJson(c);
    const result = await setTeamAccessExpiry(c.env.DB, team, body.expiresAt ?? body.expires_at ?? '');
    if (!result.ok) return fail(c, result.message, result.status);
    const origin = linkOrigin(c.req.raw, c.env);
    await finish(c, managed.game, result.expiresAt ? 'team_access_expiry_set' : 'team_access_expiry_cleared', managed.organizer, {
      teamId: Number(team.id),
      teamName: team.name,
      expiresAt: result.expiresAt,
    });
    return ok(c, {
      teamId: Number(team.id),
      teamName: team.name,
      expiresAt: result.expiresAt,
      bundle: await organizerBundle(c.env, (await getGame(c.env.DB, Number(managed.game.id))) as GameRow, origin, { canManage: true }),
    });
  });

  // -------------------------------------------------------------------------
  // Team surface — the link is the credential
  // -------------------------------------------------------------------------

  const teamFromToken = async (c: any) => {
    const raw = String(c.req.param('token') || '').trim();
    if (!raw || raw.length < 20 || raw.length > 200) return null;
    const hash = await teamTokenHash(raw);
    const team = await oneRow<TeamRow>(c.env.DB.prepare('SELECT * FROM sampling_teams WHERE token_hash = ?').bind(hash));
    if (!team) return null;
    const game = await getGame(c.env.DB, Number(team.game_id));
    if (!game) return null;
    return { team, game, token: raw };
  };

  app.get('/api/sampling/team/:token', async (c: any) => {
    if (!samplingThrottle(c, 'team-read', 240, 60)) return fail(c, 'Too many refreshes. Give it a moment.', 429);
    const found = await teamFromToken(c);
    if (!found) return fail(c, 'This team link is not valid. Ask the organizer for a new one.', 404);
    const blocked = teamAccessBlock(found.team);
    if (blocked) return fail(c, blocked.message, blocked.status);
    return ok(c, await teamBundle(c.env, found.game, found.team, found.token));
  });

  app.post('/api/sampling/team/:token/spin', async (c: any) => {
    if (!samplingThrottle(c, 'team-spin', 30, 60)) return fail(c, 'Steady — one spin at a time. Try again in a moment.', 429);
    if (!checkRateLimit(c, 30, 60)) return fail(c, 'Steady — one spin at a time. Try again in a moment.', 429);
    const found = await teamFromToken(c);
    if (!found) return fail(c, 'This team link is not valid. Ask the organizer for a new one.', 404);
    const blocked = teamAccessBlock(found.team);
    if (blocked) return fail(c, blocked.message, blocked.status);

    const body = await readJson(c);
    // The idempotency key makes a retry after a dropped connection return the
    // original draw instead of consuming a second one.
    const requestId = String(body.requestId || c.req.header('x-idempotency-key') || '').trim().slice(0, 120);

    const teams = await getTeams(c.env.DB, Number(found.game.id));
    // A retry after a dropped connection is answered from the draw it already
    // made — BEFORE any eligibility check, or a spin that succeeded would be
    // reported as refused just because the turn (or the limit) has moved on.
    const replay = requestId ? await readDrawByKey(c.env.DB, Number(found.game.id), requestId) : null;

    // M13 — one evaluator decides, and the answer carries the reason and the
    // conditions, so the team screen never has to guess.
    const eligibility = replay ? null : await spinEligibility(c.env.DB, found.game, found.team, { teams });
    if (eligibility && !eligibility.eligible) {
      const code = eligibility!.code;
      const terminal = found.game.status === 'completed' || found.game.status === 'ended';
      const status = terminal ? 410
        : code === 'GAME_NOT_ACTIVE' ? 423
        : code === 'TEAM_NOT_ELIGIBLE' ? 403
          : code === 'NO_NUMBERS_AVAILABLE' ? 410
            : 409;
      // `code` keeps its shipped snake_case meaning so existing clients keep
      // working; `reason` carries the precise M13 reason code.
      const legacyCode = code === 'GAME_NOT_ACTIVE' ? 'not_active'
        : code === 'TEAM_NOT_ELIGIBLE' ? 'not_eligible'
          : code === 'WAITING_FOR_TURN' ? 'not_your_turn'
            : code === 'SPIN_LIMIT_REACHED' ? 'limit'
              : code === 'NO_NUMBERS_AVAILABLE' ? 'no_numbers'
                : 'conditions';
      return c.json({
        success: false,
        code: terminal ? 'game_over' : legacyCode,
        reason: code,
        error: eligibility!.message || 'This team cannot spin right now.',
        retryAfterSeconds: eligibility!.retryAfterSeconds,
        eligibility: teamSpinView(found.game, eligibility!),
      }, status);
    }

    const outcome = replay
      ? { ok: true as const, draw: replay, replayed: true, game: found.game, team: found.team }
      : await drawNumber(c.env.DB, {
        game: found.game,
        team: found.team,
        teams,
        idempotencyKey: requestId,
      });
    if (!outcome.ok) {
      const status = outcome.code === 'not_your_turn' || outcome.code === 'limit' || outcome.code === 'conditions' ? 409
        : outcome.code === 'not_active' ? 423
          : outcome.code === 'not_eligible' ? 403
            : outcome.code === 'revoked' ? 403
              : outcome.code === 'game_over' ? 410
                : outcome.code === 'no_numbers' ? 410
                  : 409;
      const fresh = await spinEligibility(c.env.DB, found.game, found.team, { teams });
      return c.json({
        success: false,
        code: outcome.reason || outcome.code,
        error: outcome.message,
        retryAfterSeconds: outcome.retryAfterSeconds ?? fresh.retryAfterSeconds,
        eligibility: teamSpinView(found.game, fresh),
      }, status);
    }

    const bundle = await teamBundle(c.env, outcome.game, outcome.team, found.token);
    return ok(c, {
      ...bundle,
      draw: {
        number: Number(outcome.draw.number),
        turn: Number(outcome.draw.turn_index) + 1,
        drawnAt: outcome.draw.drawn_at,
        teamId: Number(outcome.draw.team_id),
        teamName: outcome.team.name,
      },
      replayed: outcome.replayed,
    });
  });

  /**
   * The owning team claims its own reward. A claim id belonging to another team
   * is refused with 404 — the existence of another team's claim is not
   * confirmed to anyone.
   */
  app.post('/api/sampling/team/:token/claims/:claimId/claim', async (c: any) => {
    if (!samplingThrottle(c, 'team-claim', 60, 60)) return fail(c, 'Steady — try again in a moment.', 429);
    const found = await teamFromToken(c);
    if (!found) return fail(c, 'This team link is not valid. Ask the organizer for a new one.', 404);
    const blocked = teamAccessBlock(found.team);
    if (blocked) return fail(c, blocked.message, blocked.status);

    const claimId = Number(c.req.param('claimId'));
    if (!Number.isFinite(claimId) || claimId <= 0) return fail(c, 'That claim could not be found.', 404);

    const result = await claimReward(c.env.DB, found.game, found.team, Math.floor(claimId));
    if (!result.ok) return fail(c, result.message, result.status);
    return ok(c, {
      claim: result.claim,
      replayed: result.replayed,
      bundle: await teamBundle(c.env, found.game, found.team, found.token),
    });
  });

  // -------------------------------------------------------------------------
  // Organizer activity feed (PHANTOM oversight reads the same rows)
  // -------------------------------------------------------------------------
  app.get('/api/sampling/games/:id/history', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const events = await getEvents(c.env.DB, Number(managed.game.id), 500);
    return ok(c, {
      events: events.map((event) => ({
        id: Number(event.id),
        action: event.action,
        actor: event.actor_label,
        actorType: event.actor_type,
        detail: (() => { try { return JSON.parse(event.detail_json || '{}'); } catch { return {}; } })(),
        at: event.created_at,
      })),
    });
  });

  // =========================================================================
  // M10/M11 — registration policy, participants and invitations
  //
  // Every route below is either organiser-managed (`withManagedGame`, which is
  // where ownership is enforced) or credential-scoped: a share token can only
  // join, and a participant token can only read that one participant's own
  // record. Neither credential can reach the other's endpoints.
  // =========================================================================

  /** The organiser's registration policy: mode, window, capacity, identity. */
  app.get('/api/sampling/games/:id/registration', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const settings = registrationSettingsOf(managed.game);
    return ok(c, {
      settings,
      window: registrationWindowState(settings),
      participants: await participantList(c.env.DB, Number(managed.game.id)),
      invitations: (await getInvitations(c.env.DB, Number(managed.game.id)))
        .map((invitation) => invitationView(invitation, linkOrigin(c.req.raw, c.env))),
    });
  });

  app.patch('/api/sampling/games/:id/registration', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 120, 60)) return fail(c, 'Too many changes. Give it a second.', 429);
    const body = await readJson(c);
    const parsed = parseRegistrationInput(body, registrationSettingsOf(managed.game));
    if (!parsed.ok) return fail(c, parsed.error, 400);
    await saveRegistrationSettings(c.env.DB, managed.game, parsed.settings);
    await recordEvent(c.env.DB, Number(managed.game.id), 'registration_policy_updated', actorEventFor(managed.organizer), {
      mode: parsed.settings.mode,
      maxParticipants: parsed.settings.maxParticipants,
      requiresApproval: parsed.settings.requiresApproval,
      closed: parsed.settings.closed,
      identityPolicy: parsed.settings.identityPolicy,
    });
    const fresh = await getGame(c.env.DB, Number(managed.game.id));
    const settings = registrationSettingsOf(fresh as GameRow || managed.game);
    return ok(c, { settings, window: registrationWindowState(settings) });
  });

  /** Participants: who joined, as whom, and in what state. */
  app.get('/api/sampling/games/:id/participants', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    return ok(c, {
      participants: await participantList(c.env.DB, Number(managed.game.id)),
      settings: registrationSettingsOf(managed.game),
    });
  });

  app.patch('/api/sampling/games/:id/participants/:participantId', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const participantId = Number(c.req.param('participantId'));
    const participant = Number.isFinite(participantId) && participantId > 0
      ? await getParticipant(c.env.DB, Math.floor(participantId))
      : null;
    // Cross-game ids are a 404, so an organiser cannot probe another game's roster.
    if (!participant || Number(participant.game_id) !== Number(managed.game.id)) {
      return fail(c, 'That participant could not be found.', 404);
    }
    const body = await readJson(c);
    const status = String(body.status || '').trim().toLowerCase();
    if (!['pending', 'active', 'rejected', 'removed'].includes(status)) {
      return fail(c, 'Choose a participant status.', 400);
    }
    await setParticipantStatus(c.env.DB, managed.game, participant, status as any);
    return ok(c, { participants: await participantList(c.env.DB, Number(managed.game.id)) });
  });

  /**
   * Identity removal: pseudonymise the person, preserve the game. Their team,
   * draws and claims stay exactly where they were.
   */
  app.post('/api/sampling/games/:id/participants/:participantId/erase', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const participantId = Number(c.req.param('participantId'));
    const participant = Number.isFinite(participantId) && participantId > 0
      ? await getParticipant(c.env.DB, Math.floor(participantId))
      : null;
    if (!participant || Number(participant.game_id) !== Number(managed.game.id)) {
      return fail(c, 'That participant could not be found.', 404);
    }
    await eraseParticipantIdentity(c.env.DB, managed.game, participant);
    return ok(c, { participants: await participantList(c.env.DB, Number(managed.game.id)) });
  });

  /** Issue a fresh return credential (the old one stops working immediately). */
  app.post('/api/sampling/games/:id/participants/:participantId/credential', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const participantId = Number(c.req.param('participantId'));
    const participant = Number.isFinite(participantId) && participantId > 0
      ? await getParticipant(c.env.DB, Math.floor(participantId))
      : null;
    if (!participant || Number(participant.game_id) !== Number(managed.game.id)) {
      return fail(c, 'That participant could not be found.', 404);
    }
    const token = await rotateParticipantCredential(c.env.DB, managed.game, participant);
    return ok(c, { token, link: `${linkOrigin(c.req.raw, c.env)}/#sampling/me/${token}` });
  });

  /** Invitations: create, list, revoke. The raw token is shown once. */
  app.get('/api/sampling/games/:id/invitations', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, {
      invitations: (await getInvitations(c.env.DB, Number(managed.game.id)))
        .map((invitation) => invitationView(invitation, origin)),
      settings: registrationSettingsOf(managed.game),
    });
  });

  app.post('/api/sampling/games/:id/invitations', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    if (!checkRateLimit(c, 60, 60)) return fail(c, 'Too many invitations at once. Give it a second.', 429);
    const body = await readJson(c);
    const parsed = parseInvitationInput(body);
    if (!parsed.ok) return fail(c, parsed.error, 400);
    const { invitation, token } = await createInvitation(c.env.DB, managed.game, parsed.invitation, managed.organizer);
    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, {
      invitation: invitationView(invitation, origin, token),
      invitations: (await getInvitations(c.env.DB, Number(managed.game.id)))
        .map((row) => invitationView(row, origin)),
    });
  });

  app.post('/api/sampling/games/:id/invitations/:invitationId/revoke', async (c: any) => {
    const managed = await withManagedGame(c);
    if (managed.error) return managed.error;
    const invitationId = Number(c.req.param('invitationId'));
    const invitation = Number.isFinite(invitationId) && invitationId > 0
      ? await getInvitation(c.env.DB, Number(managed.game.id), Math.floor(invitationId))
      : null;
    if (!invitation || Number(invitation.game_id) !== Number(managed.game.id)) {
      return fail(c, 'That invitation could not be found.', 404);
    }
    await revokeInvitation(c.env.DB, managed.game, invitation, managed.organizer);
    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, {
      invitations: (await getInvitations(c.env.DB, Number(managed.game.id)))
        .map((row) => invitationView(row, origin)),
    });
  });

  // -------------------------------------------------------------------------
  // The share page and the join itself (public, credential-scoped)
  // -------------------------------------------------------------------------

  app.get('/api/sampling/share/:token', async (c: any) => {
    if (!samplingThrottle(c, 'share-read', 40, 60)) return fail(c, 'Steady — try again in a moment.', 429);
    const resolved = await resolveShareToken(c.env, c.req.param('token'));
    if (!resolved.ok) return fail(c, resolved.error, resolved.status);
    const organizer = await samplingOrganizer(c).catch(() => null);
    return ok(c, {
      ...(await shareDescriptor(c.env, resolved.game, resolved.invitation)),
      viewer: organizer
        ? { kind: organizer.kind, name: organizer.name }
        : { kind: 'guest' as const, name: null },
      // "Already joined" is asked of the verified actor only, in the column that
      // actor really occupies.
      alreadyJoined: organizer && (organizer.userId || organizer.studentId)
        ? Boolean(await c.env.DB.prepare(
          organizer.kind === 'student'
            ? 'SELECT 1 FROM sampling_participants WHERE game_id = ? AND student_id = ?'
            : 'SELECT 1 FROM sampling_participants WHERE game_id = ? AND user_id = ?',
        ).bind(
          Number(resolved.game.id),
          organizer.kind === 'student' ? Number(organizer.studentId) : Number(organizer.userId),
        ).first())
        : false,
    });
  });

  app.post('/api/sampling/share/:token/join', async (c: any) => {
    if (!samplingThrottle(c, 'share-join', 20, 60)) return fail(c, 'Steady — try again in a moment.', 429);
    const resolved = await resolveShareToken(c.env, c.req.param('token'));
    if (!resolved.ok) return fail(c, resolved.error, resolved.status);

    const organizer = await samplingOrganizer(c).catch(() => null);
    const body = await readJson(c);
    const settings = registrationSettingsOf(resolved.game);
    const identity = validateIdentityInput(settings.identityPolicy, body, organizer?.name || '');
    if (!identity.ok) return fail(c, identity.error, 400);

    const result = await joinGame(c.env, {
      game: resolved.game,
      invitation: resolved.invitation,
      identity: identity.identity,
      // Only a verified session makes somebody a member or a student here; a
      // student is never written as a member and never loses their student row.
      kind: organizer?.kind === 'member' ? 'member' : 'guest',
      member: organizer?.kind === 'member' ? { userId: organizer.userId, profileId: organizer.profileId } : null,
      student: organizer?.kind === 'student' ? { studentId: Number(organizer.studentId) } : null,
    });
    if (!result.ok) return fail(c, result.error, result.status);

    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, {
      participant: result.participant.id,
      status: result.status,
      replayed: result.replayed,
      approvalRequired: result.status === 'pending',
      team: result.team ? { id: Number(result.team.id), name: result.team.name } : null,
      token: result.token,
      participantLink: `${origin}/#sampling/me/${result.token}`,
      bundle: await participantBundle(c.env, resolved.game, result.participant),
    });
  });

  /** A participant's own record — the only thing a participant credential opens. */
  app.get('/api/sampling/participant/:token', async (c: any) => {
    if (!samplingThrottle(c, 'participant-read', 60, 60)) return fail(c, 'Steady — try again in a moment.', 429);
    const found = await participantForCredential(c.env, c.req.param('token'));
    if (!found) return fail(c, 'That participant link is not valid. Ask the organiser for a new one.', 404);
    return ok(c, await participantBundle(c.env, found.game, found.participant));
  });

  // -------------------------------------------------------------------------
  // Member-facing: discovery, joining by game id, my participation (M12)
  // -------------------------------------------------------------------------

  app.get('/api/sampling/discover', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in to find games.', 401);
    if (!checkRateLimit(c, 120, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    return ok(c, {
      games: await discoverableGames(c.env, organizer),
      participations: await actorParticipations(c.env, organizer),
    });
  });

  /** A signed-in member joins an open or discoverable game, server-side identity. */
  app.post('/api/sampling/games/:id/join', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in to join a game.', 401);
    if (!checkRateLimit(c, 60, 60)) return fail(c, 'Steady — try again in a moment.', 429);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!['open', 'discovery'].includes(registrationSettingsOf(game).mode)) {
      return fail(c, 'This game joins by invitation only.', 403);
    }
    const body = await readJson(c);
    const settings = registrationSettingsOf(game);
    const identity = validateIdentityInput(settings.identityPolicy, body, organizer.name);
    if (!identity.ok) return fail(c, identity.error, 400);
    const result = await joinGame(c.env, {
      game,
      identity: identity.identity,
      kind: organizer.kind === 'member' ? 'member' : 'guest',
      member: organizer.kind === 'member' ? { userId: organizer.userId, profileId: organizer.profileId } : null,
      student: organizer.kind === 'student' ? { studentId: Number(organizer.studentId) } : null,
    });
    if (!result.ok) return fail(c, result.error, result.status);
    const origin = linkOrigin(c.req.raw, c.env);
    return ok(c, {
      status: result.status,
      replayed: result.replayed,
      approvalRequired: result.status === 'pending',
      participantLink: `${origin}/#sampling/me/${result.token}`,
      bundle: await participantBundle(c.env, game, result.participant),
    });
  });

  /**
   * M15 — the single place where a member turns a **game code** into a game.
   *
   * The code is the game's existing `public_id` (the value its share links
   * already carry) or its numeric id. Knowing a code never widens access: the
   * answer is refused for anything that is not open to discovery, and the join
   * itself still goes through `POST /api/sampling/games/:id/join`, which
   * re-checks the window, capacity, approval and identity policy server-side.
   * Each refusal carries the sentence the portal shows, so the member learns
   * whether the code is wrong, the game is invitation-only, full or closed.
   */
  app.get('/api/sampling/codes/:code', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in to use a game code.', 401);
    if (!checkRateLimit(c, 60, 60)) return fail(c, 'Steady — try again in a moment.', 429);

    const raw = String(c.req.param('code') || '').trim();
    // Accept what a person actually pastes: the bare code, a `#sampling/join/…`
    // fragment, or a full link ending in the code.
    const code = raw
      .replace(/^#?\/?/, '')
      .replace(/^sampling\/join\//i, '')
      .replace(/^.*\//, '')
      .trim();
    if (!code) return fail(c, 'Enter the game code the organiser gave you.', 400);
    if (code.length > 64) return fail(c, 'That does not look like a game code.', 400);

    const game = /^\d{1,9}$/.test(code)
      ? await getGame(c.env.DB, Number(code))
      : await oneRow<GameRow>(
        c.env.DB.prepare('SELECT * FROM sampling_games WHERE public_id = ?').bind(code),
      );
    if (!game || game.archived_at) {
      return fail(c, 'No game matches that code. Check it with the organiser.', 404);
    }

    const settings = registrationSettingsOf(game);
    const counts = await participantCounts(c.env.DB, Number(game.id));
    const mine = await oneRow<{ status: string }>(
      organizer.kind === 'student'
        ? c.env.DB.prepare('SELECT status FROM sampling_participants WHERE game_id = ? AND student_id = ? LIMIT 1')
          .bind(Number(game.id), Number(organizer.studentId))
        : c.env.DB.prepare('SELECT status FROM sampling_participants WHERE game_id = ? AND user_id = ? LIMIT 1')
          .bind(Number(game.id), Number(organizer.userId || 0)),
    );

    const descriptor = {
      id: Number(game.id),
      title: game.title,
      instructions: game.instructions ?? null,
      status: game.status,
      gameMode: game.game_mode,
      organizerLabel: game.organizer_label,
      teamCount: Number(game.team_count),
      totalNumbers: Number(game.total_numbers),
      drawnCount: Number(game.drawn_count),
      registrationClosesAt: game.registration_closes_at ?? null,
      requiresApproval: Boolean(Number(game.requires_approval || 0)),
      seatsLeft: game.max_participants === null
        ? null
        : Math.max(0, Number(game.max_participants) - counts.seated),
      joinedStatus: mine ? String(mine.status) : null,
      participantCount: counts.seated,
      serverNow: new Date().toISOString(),
    };

    // Already in it — say so, with their own status, instead of "you cannot join".
    if (mine) return ok(c, { game: descriptor, alreadyJoined: true });

    if (!['draft', 'active', 'paused'].includes(String(game.status))) {
      return fail(c, 'This game is no longer accepting participants.', 409);
    }
    if (settings.mode !== 'discovery') {
      return fail(c, 'That game opens by invitation only. Use the invitation link the organiser sent you.', 403);
    }
    const window = registrationWindowState(settings);
    if (!window.open) return fail(c, window.reason, 409);
    if (game.max_participants !== null && counts.seated >= Number(game.max_participants)) {
      return fail(c, 'This game is full.', 409);
    }
    return ok(c, { game: descriptor, alreadyJoined: false });
  });

  /** Everything this member takes part in, for the portal overview. */
  app.get('/api/sampling/me', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in to open Sampling.', 401);
    return ok(c, {
      participations: await actorParticipations(c.env, organizer),
      actorKind: organizer.kind,
      canCreate: true,
    });
  });

  // M14 — the Splash Studio. Registered from the module that owns the game, so
  // its ownership rules, throttles and routes all live with it. Splash is a
  // presentation layer: none of these routes can start, end, pause, draw, claim
  // or change a team.
  registerSplashRoutes(app);
};
