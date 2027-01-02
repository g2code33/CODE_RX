/**
 * CODE Rx SOCIETY — SAMPLING Splash Studio routes (M14).
 *
 *   Organizer   /api/sampling/games/:id/splash*        member token + canManage
 *   Team        /api/sampling/team/:token/splash       the team's own link
 *   Public      /api/sampling/public/:publicId/splash  published games only
 *               /api/sampling/share/:token/splash      share/invitation links
 *
 * The organizer surface may read a DRAFT, because an organizer has to see what
 * they are writing. Every other surface reads the published projection only,
 * with the SERVER's clock deciding which scheduled announcements are visible.
 *
 * Ownership is never taken from the request: it is the organizer resolved from
 * the session. A game id in the URL is only ever a lookup key.
 */

import type { Hono } from 'hono';
import { checkRateLimit } from '../rate-limit';
import { uploadObject, markReferenced, readSettings } from '../storage/service';
import {
  canManage,
  getGame,
  recordEvent,
  samplingOrganizer,
  samplingThrottle,
  auditOrganizer,
  type GameRow,
  type SamplingOrganizer,
} from './service';
import { resolveShareToken, participantForCredential } from './join';
import { teamTokenHash } from './tokens';
import {
  MODE_DESCRIPTION,
  MODE_LABEL,
  SPLASH_MODES,
  SPLASH_TEMPLATES,
  ANNOUNCEMENT_STATUSES,
  contentIsEmpty,
  emptyContent,
  parseAnnouncementInput,
  parseSplashContent,
  parseSplashMode,
  publishedView,
  statusForIntent,
  templateById,
  type AnnouncementRow,
  type SplashContent,
  type SplashMode,
} from './splash';

const fail = (c: any, message: string, status = 400): Response =>
  c.json({ success: false, error: message }, status);
const ok = (c: any, data: unknown): Response => c.json({ success: true, data });

// `c` is `any` on the shared Hono app, which would otherwise make every
// `prepare(...)` untyped and forbid the generic row casts the rest of the code
// base relies on. One accessor restores the type without changing behaviour.
const dbOf = (c: any): D1Database => c.env.DB as D1Database;

const readJson = async (c: any): Promise<Record<string, unknown>> => {
  try { return await c.req.json() as Record<string, unknown>; } catch { return {}; }
};

const gameIdFrom = (c: any): number => {
  const id = Number(c.req.param('id'));
  return Number.isFinite(id) && id > 0 ? Math.floor(id) : 0;
};

const actorOf = (organizer: SamplingOrganizer) => ({
  type: organizer.isPhantom ? 'phantom' as const : 'organizer' as const,
  label: organizer.name,
  userId: organizer.userId,
  profileId: organizer.profileId,
});

interface SplashRow {
  id: number;
  game_id: number;
  mode: string;
  draft_json: string;
  draft_updated_at: string | null;
  draft_updated_by_label: string;
  published_revision_id: number | null;
}

interface RevisionRow {
  id: number;
  game_id: number;
  revision_no: number;
  mode: string;
  content_json: string;
  published_by_label: string;
  published_at: string;
  note: string | null;
}

const loadSplashRow = async (db: D1Database, gameId: number): Promise<SplashRow | null> =>
  db.prepare('SELECT * FROM sampling_splash WHERE game_id = ?').bind(gameId).first<SplashRow>();

const ensureSplashRow = async (db: D1Database, gameId: number): Promise<SplashRow> => {
  const existing = await loadSplashRow(db, gameId);
  if (existing) return existing;
  await db.prepare(
    `INSERT INTO sampling_splash (game_id, mode, draft_json) VALUES (?, 'intro_only', ?)
     ON CONFLICT(game_id) DO NOTHING`,
  ).bind(gameId, JSON.stringify(emptyContent())).run();
  const created = await loadSplashRow(db, gameId);
  if (!created) throw new Error('splash row could not be created');
  return created;
};

const loadAnnouncements = async (db: D1Database, gameId: number): Promise<AnnouncementRow[]> => {
  const rows = await db.prepare(
    'SELECT * FROM sampling_splash_announcements WHERE game_id = ? ORDER BY pinned DESC, id DESC',
  ).bind(gameId).all<AnnouncementRow>();
  return rows.results || [];
};

/**
 * Recomputes which of this game's images are still in use. Called after every
 * draft save, publish and announcement change, so the cleanup centre never has
 * to guess.
 */
const syncSplashReferences = async (db: D1Database, gameId: number): Promise<number> => {
  const rows = await db.prepare(
    `SELECT content_json FROM sampling_splash_revisions WHERE game_id = ?
     UNION ALL SELECT draft_json FROM sampling_splash WHERE game_id = ?`,
  ).bind(gameId, gameId).all<{ content_json?: string; draft_json?: string }>();
  const referenced = new Set<number>();
  for (const row of rows.results || []) {
    const raw = (row as any).content_json ?? (row as any).draft_json ?? '{}';
    for (const match of String(raw).matchAll(/"objectId"\s*:\s*(\d+)/g)) referenced.add(Number(match[1]));
  }
  const owned = await db.prepare(
    "SELECT id FROM storage_objects WHERE game_id = ? AND feature = 'splash' AND status IN ('active','quarantined')",
  ).bind(gameId).all<{ id: number }>();
  let changed = 0;
  for (const object of owned.results || []) {
    const inUse = referenced.has(Number(object.id));
    await markReferenced(db, Number(object.id), inUse);
    changed += 1;
  }
  return changed;
};

const publishedProjection = async (env: { DB: D1Database }, game: GameRow) => {
  const splash = await loadSplashRow(env.DB, Number(game.id));
  if (!splash?.published_revision_id) return null;
  const revision = await env.DB.prepare('SELECT * FROM sampling_splash_revisions WHERE id = ?')
    .bind(splash.published_revision_id).first<RevisionRow>();
  if (!revision) return null;
  const mode = parseSplashMode(revision.mode) ?? 'intro_only';
  const parsed = parseSplashContent(safeParse(revision.content_json));
  const content = parsed.ok ? parsed.content : emptyContent();
  const announcements = await loadAnnouncements(env.DB, Number(game.id));
  return publishedView(
    mode,
    content,
    announcements,
    { revisionNo: Number(revision.revision_no), publishedAt: revision.published_at, publishedBy: revision.published_by_label },
    Date.now(),
  );
};

const safeParse = (raw: string): unknown => {
  try { return JSON.parse(raw); } catch { return {}; }
};

const revisionSummary = (row: RevisionRow) => {
  const parsed = parseSplashContent(safeParse(row.content_json));
  const content = parsed.ok ? parsed.content : emptyContent();
  return {
    id: Number(row.id),
    revisionNo: Number(row.revision_no),
    mode: row.mode,
    modeLabel: MODE_LABEL[parseSplashMode(row.mode) ?? 'intro_only'],
    publishedAt: row.published_at,
    publishedBy: row.published_by_label,
    note: row.note,
    title: content.intro.title,
    blocks: content.intro.blocks.length,
    empty: contentIsEmpty(content),
  };
};

export const registerSplashRoutes = (app: Hono<any>) => {
  /** The whole Splash workspace for one game: draft, published, history. */
  app.get('/api/sampling/games/:id/splash', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    if (!checkRateLimit(c, 300, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);

    const splash = await ensureSplashRow(c.env.DB, Number(game.id));
    const published = await publishedProjection(c.env, game);
    const revisions = await dbOf(c).prepare(
      'SELECT * FROM sampling_splash_revisions WHERE game_id = ? ORDER BY revision_no DESC LIMIT 50',
    ).bind(Number(game.id)).all<RevisionRow>();

    return ok(c, {
      game: { id: Number(game.id), title: game.title, status: game.status, publicId: game.public_id },
      mode: splash.mode,
      modeLabel: MODE_LABEL[parseSplashMode(splash.mode) ?? 'intro_only'],
      modes: SPLASH_MODES.map((mode) => ({ id: mode, label: MODE_LABEL[mode], description: MODE_DESCRIPTION[mode] })),
      draft: parseSplashContent(safeParse(splash.draft_json)),
      draftUpdatedAt: splash.draft_updated_at,
      draftUpdatedBy: splash.draft_updated_by_label,
      published,
      publishedRevisionId: splash.published_revision_id,
      revisions: (revisions.results || []).map(revisionSummary),
      templates: SPLASH_TEMPLATES.map((template) => ({ id: template.id, name: template.name, tagline: template.tagline, mode: template.mode })),
      announcements: (await loadAnnouncements(c.env.DB, Number(game.id))).map((row) => ({
        ...row,
        statusLabel: row.status.charAt(0).toUpperCase() + row.status.slice(1),
      })),
      canManage: true,
      // The editor is told what the server accepted, not what the browser did.
      maxImageBytes: (await readSettings(c.env.DB)).settings.maxFileBytes,
      blockTypes: true,
    });
  });

  /** Saves the DRAFT. Never touches what is published. */
  app.put('/api/sampling/games/:id/splash/draft', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    if (!checkRateLimit(c, 120, 60)) return fail(c, 'That is a lot of saves. Give it a second.', 429);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);

    const body = await readJson(c);
    const splash = await ensureSplashRow(c.env.DB, Number(game.id));
    const parsed = parseSplashContent(body.content ?? safeParse(splash.draft_json));
    if (!parsed.ok) return fail(c, parsed.error, 400);

    // The mode is part of the draft. Changing it never deletes content: the
    // introduction and the announcements are stored apart, so switching to
    // announcements-only and back leaves the introduction exactly as it was.
    const requestedMode = body.mode === undefined ? parseSplashMode(splash.mode) : parseSplashMode(body.mode);
    if (!requestedMode) return fail(c, 'Choose one of the four Splash modes.', 400);

    await dbOf(c).prepare(
      `UPDATE sampling_splash
          SET mode = ?, draft_json = ?, draft_updated_at = CURRENT_TIMESTAMP,
              draft_updated_by_user_id = ?, draft_updated_by_label = ?, updated_at = CURRENT_TIMESTAMP
        WHERE game_id = ?`,
    ).bind(requestedMode, JSON.stringify(parsed.content), organizer.userId, organizer.name.slice(0, 120), Number(game.id)).run();

    await syncSplashReferences(c.env.DB, Number(game.id));
    await recordEvent(c.env.DB, Number(game.id), 'splash_draft_saved', actorOf(organizer), {
      mode: requestedMode,
      blocks: parsed.content.intro.blocks.length,
      title: parsed.content.intro.title,
    });

    return ok(c, {
      saved: true,
      mode: requestedMode,
      draftUpdatedAt: new Date().toISOString(),
      publishedUntouched: true,
    });
  });

  /** Publishes the current draft as a new immutable revision. */
  app.post('/api/sampling/games/:id/splash/publish', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    if (!checkRateLimit(c, 40, 300)) return fail(c, 'That is a lot of publishing. Try again shortly.', 429);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);

    const body = await readJson(c);
    const splash = await ensureSplashRow(c.env.DB, Number(game.id));
    const mode = (body.mode === undefined ? parseSplashMode(splash.mode) : parseSplashMode(body.mode));
    if (!mode) return fail(c, 'Choose one of the four Splash modes.', 400);
    const parsed = parseSplashContent(body.content ?? safeParse(splash.draft_json));
    if (!parsed.ok) return fail(c, parsed.error, 400);

    // Refuse to publish something that would leave a participant looking at an
    // empty page. The rule follows the mode, not the file.
    const showsIntro = mode !== 'announcements_only';
    const showsAnnouncements = mode !== 'intro_only';
    if (showsIntro && contentIsEmpty(parsed.content)) {
      return fail(c, 'Add a title, a welcome or a block before publishing the introduction.', 400);
    }
    if (showsAnnouncements) {
      const announcements = await loadAnnouncements(c.env.DB, Number(game.id));
      const usable = announcements.filter((row) => row.status === 'published' || row.status === 'scheduled');
      if (!usable.length) {
        return fail(c, 'This mode shows announcements, but the game has none published or scheduled yet.', 400);
      }
    }

    const inserted = await dbOf(c).prepare(
      `INSERT INTO sampling_splash_revisions (game_id, revision_no, mode, content_json, published_by_user_id, published_by_label, note)
       SELECT ?, COALESCE(MAX(revision_no), 0) + 1, ?, ?, ?, ?, ?
         FROM sampling_splash_revisions WHERE game_id = ?`,
    ).bind(
      Number(game.id), mode, JSON.stringify(parsed.content), organizer.userId,
      organizer.name.slice(0, 120), String(body.note || '').slice(0, 300) || null, Number(game.id),
    ).run();

    const revision = await dbOf(c).prepare(
      'SELECT * FROM sampling_splash_revisions WHERE id = ?',
    ).bind(Number(inserted.meta?.last_row_id)).first<RevisionRow>();

    await dbOf(c).prepare(
      `UPDATE sampling_splash
          SET mode = ?, published_revision_id = ?, updated_at = CURRENT_TIMESTAMP
        WHERE game_id = ?`,
    ).bind(mode, revision ? Number(revision.id) : null, Number(game.id)).run();

    await syncSplashReferences(c.env.DB, Number(game.id));
    await recordEvent(c.env.DB, Number(game.id), 'splash_published', actorOf(organizer), {
      revisionNo: revision ? Number(revision.revision_no) : null,
      mode,
    });
    await auditOrganizer(c, organizer, 'splash_published', Number(game.id), {
      revisionNo: revision ? Number(revision.revision_no) : null,
      mode,
    });

    return ok(c, {
      published: await publishedProjection(c.env, game),
      revision: revision ? revisionSummary(revision) : null,
    });
  });

  /** Immutable history. Read-only by design — there is no delete. */
  app.get('/api/sampling/games/:id/splash/revisions', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);
    const rows = await dbOf(c).prepare(
      'SELECT * FROM sampling_splash_revisions WHERE game_id = ? ORDER BY revision_no DESC LIMIT 100',
    ).bind(Number(game.id)).all<RevisionRow>();
    return ok(c, { revisions: (rows.results || []).map(revisionSummary) });
  });

  app.get('/api/sampling/games/:id/splash/revisions/:revisionId', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);
    const revisionId = Number(c.req.param('revisionId'));
    const row = await dbOf(c).prepare(
      'SELECT * FROM sampling_splash_revisions WHERE id = ? AND game_id = ?',
    ).bind(revisionId, Number(game.id)).first<RevisionRow>();
    if (!row) return fail(c, 'That revision could not be found.', 404);
    return ok(c, {
      revision: revisionSummary(row),
      content: parseSplashContent(safeParse(row.content_json)),
      mode: row.mode,
    });
  });

  /**
   * Copies a published revision back into the draft. It is a restore INTO the
   * editor — publishing again is a separate, deliberate act, so this can never
   * change what participants see.
   */
  app.post('/api/sampling/games/:id/splash/revisions/:revisionId/restore', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);
    const revisionId = Number(c.req.param('revisionId'));
    const row = await dbOf(c).prepare(
      'SELECT * FROM sampling_splash_revisions WHERE id = ? AND game_id = ?',
    ).bind(revisionId, Number(game.id)).first<RevisionRow>();
    if (!row) return fail(c, 'That revision could not be found.', 404);

    await ensureSplashRow(c.env.DB, Number(game.id));
    await dbOf(c).prepare(
      `UPDATE sampling_splash
          SET mode = ?, draft_json = ?, draft_updated_at = CURRENT_TIMESTAMP,
              draft_updated_by_user_id = ?, draft_updated_by_label = ?, updated_at = CURRENT_TIMESTAMP
        WHERE game_id = ?`,
    ).bind(row.mode, row.content_json, organizer.userId, organizer.name.slice(0, 120), Number(game.id)).run();
    await syncSplashReferences(c.env.DB, Number(game.id));
    await recordEvent(c.env.DB, Number(game.id), 'splash_revision_restored', actorOf(organizer), {
      revisionNo: Number(row.revision_no),
      intoDraft: true,
    });
    return ok(c, {
      restoredIntoDraft: true,
      revisionNo: Number(row.revision_no),
      draft: parseSplashContent(safeParse(row.content_json)),
      publishedUntouched: true,
    });
  });

  /** Applies one of the six templates to the draft. */
  app.post('/api/sampling/games/:id/splash/template', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);

    const body = await readJson(c);
    const template = templateById(String(body.templateId || ''));
    if (!template) return fail(c, 'That template could not be found.', 404);

    const splash = await ensureSplashRow(c.env.DB, Number(game.id));
    const current = parseSplashContent(safeParse(splash.draft_json));
    // A template replaces the introduction, which is what "start from a
    // template" means. The announcements are a different document and are left
    // alone; so is anything published.
    const mode = template.mode;
    await dbOf(c).prepare(
      `UPDATE sampling_splash
          SET mode = ?, draft_json = ?, draft_updated_at = CURRENT_TIMESTAMP,
              draft_updated_by_user_id = ?, draft_updated_by_label = ?, updated_at = CURRENT_TIMESTAMP
        WHERE game_id = ?`,
    ).bind(
      mode, JSON.stringify(template.content), organizer.userId, organizer.name.slice(0, 120), Number(game.id),
    ).run();
    await syncSplashReferences(c.env.DB, Number(game.id));
    await recordEvent(c.env.DB, Number(game.id), 'splash_template_applied', actorOf(organizer), {
      templateId: template.id, previousTitle: current.ok ? current.content.intro.title : null,
    });
    return ok(c, {
      applied: true,
      template: { id: template.id, name: template.name },
      mode,
      draft: template.content,
      announcementsUntouched: true,
    });
  });

  /** Image upload → the central storage service. No credentials in the browser. */
  app.post('/api/sampling/games/:id/splash/images', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    if (!checkRateLimit(c, 60, 300)) return fail(c, 'That is a lot of uploads. Try again shortly.', 429);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);

    const body = await readJson(c);
    const base64 = String(body.data || '');
    if (!base64) return fail(c, 'Send the image file to upload it.', 400);
    if (base64.length > 12 * 1024 * 1024) return fail(c, 'That image is too large to upload.', 413);
    let bytes: ArrayBuffer;
    try {
      const binary = atob(base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64);
      const buffer = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) buffer[index] = binary.charCodeAt(index);
      bytes = buffer.buffer;
    } catch {
      return fail(c, 'That image could not be decoded.', 400);
    }

    const result = await uploadObject(
      c.env,
      { userId: organizer.userId, label: organizer.name },
      {
        bytes,
        filename: String(body.filename || 'splash-image'),
        declaredMime: String(body.mimeType || ''),
        feature: 'splash',
        category: 'splash_image',
        contentItem: 'intro',
        gameId: Number(game.id),
      },
    );
    if (!result.ok) return fail(c, result.error, result.code === 'TOO_LARGE' ? 413 : result.code === 'PROVIDER_FAILED' ? 502 : 400);

    await recordEvent(c.env.DB, Number(game.id), 'splash_image_uploaded', actorOf(organizer), {
      objectId: result.object.id, size: result.object.size_bytes, mime: result.object.mime,
    });
    return ok(c, {
      object: {
        id: result.object.id,
        mime: result.object.mime,
        size: result.object.size_bytes,
        url: `/api/storage/media/${result.object.id}`,
      },
      usage: {
        quotaBytes: result.usage.quotaBytes,
        usedBytes: result.usage.usedBytes,
        remainingBytes: result.usage.remainingBytes,
        percent: result.usage.percent,
      },
    });
  });

  // -------------------------------------------------------------------------
  // Announcements — their own lifecycle, their own revisions
  // -------------------------------------------------------------------------

  app.get('/api/sampling/games/:id/announcements', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);
    return ok(c, {
      announcements: await loadAnnouncements(c.env.DB, Number(game.id)),
      statuses: ANNOUNCEMENT_STATUSES,
      serverTime: new Date().toISOString(),
    });
  });

  app.post('/api/sampling/games/:id/announcements', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    if (!checkRateLimit(c, 120, 300)) return fail(c, 'That is a lot of announcements. Give it a moment.', 429);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);

    const body = await readJson(c);
    const parsed = parseAnnouncementInput(body);
    if (!parsed.ok) return fail(c, parsed.error, 400);
    const intent = String(body.intent || 'draft');
    if (!['draft', 'schedule', 'publish'].includes(intent)) return fail(c, 'Choose draft, schedule or publish.', 400);
    const decision = statusForIntent(intent as 'draft' | 'schedule' | 'publish', parsed.value.publishAt, Date.now());
    if (decision.error) return fail(c, decision.error, 400);

    const existing = await dbOf(c).prepare(
      'SELECT COUNT(*) AS total FROM sampling_splash_announcements WHERE game_id = ?',
    ).bind(Number(game.id)).first<{ total: number }>();
    if (Number(existing?.total || 0) >= 200) return fail(c, 'This game already has the maximum number of announcements.', 400);

    const inserted = await dbOf(c).prepare(
      `INSERT INTO sampling_splash_announcements
         (game_id, title, body, category, pinned, status, publish_at, published_at,
          created_by_user_id, created_by_label, revision_no)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    ).bind(
      Number(game.id), parsed.value.title, parsed.value.body, parsed.value.category,
      parsed.value.pinned ? 1 : 0, decision.status, parsed.value.publishAt,
      decision.status === 'published' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null,
      organizer.userId, organizer.name.slice(0, 120),
    ).run();
    const id = Number(inserted.meta?.last_row_id);
    await dbOf(c).prepare(
      `INSERT INTO sampling_splash_announcement_revisions
         (announcement_id, game_id, revision_no, title, body, category, status, publish_at, saved_by_user_id, saved_by_label)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, Number(game.id), parsed.value.title, parsed.value.body, parsed.value.category, decision.status, parsed.value.publishAt, organizer.userId, organizer.name.slice(0, 120)).run();

    await recordEvent(c.env.DB, Number(game.id), 'announcement_created', actorOf(organizer), {
      announcementId: id, status: decision.status, pinned: parsed.value.pinned,
    });
    const row = await dbOf(c).prepare('SELECT * FROM sampling_splash_announcements WHERE id = ?').bind(id).first<AnnouncementRow>();
    return ok(c, { announcement: row, serverTime: new Date().toISOString() });
  });

  app.patch('/api/sampling/games/:id/announcements/:announcementId', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);

    const announcementId = Number(c.req.param('announcementId'));
    const existing = await dbOf(c).prepare(
      'SELECT * FROM sampling_splash_announcements WHERE id = ? AND game_id = ?',
    ).bind(announcementId, Number(game.id)).first<AnnouncementRow>();
    if (!existing) return fail(c, 'That announcement could not be found.', 404);

    const body = await readJson(c);
    const intent = String(body.intent || '').trim();
    const isArchive = intent === 'archive';
    const isRestore = intent === 'restore';
    const lifecycleOnly = isArchive || isRestore;

    let nextTitle = existing.title;
    let nextBody = existing.body;
    let nextCategory = existing.category;
    let nextPinned = Number(existing.pinned) ? 1 : 0;
    let nextPublishAt = existing.publish_at;
    let nextStatus: string = existing.status;
    let nextPublishedAt = existing.published_at;

    if (!lifecycleOnly) {
      const parsed = parseAnnouncementInput(body);
      if (!parsed.ok) return fail(c, parsed.error, 400);
      nextTitle = parsed.value.title;
      nextBody = parsed.value.body;
      nextCategory = parsed.value.category;
      nextPinned = parsed.value.pinned ? 1 : 0;
      nextPublishAt = parsed.value.publishAt;
      const decision = statusForIntent(
        (intent || 'draft') as 'draft' | 'schedule' | 'publish',
        parsed.value.publishAt,
        Date.now(),
      );
      if (decision.error) return fail(c, decision.error, 400);
      nextStatus = decision.status;
      if (decision.status === 'published' && !nextPublishedAt) {
        nextPublishedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
      }
    } else if (isArchive) {
      nextStatus = 'archived';
    } else {
      // Restoring returns to draft — it never silently re-publishes an old
      // announcement into a live game.
      nextStatus = 'draft';
      nextPublishedAt = null;
    }

    const nextRevision = Number(existing.revision_no || 1) + 1;
    await dbOf(c).prepare(
      `UPDATE sampling_splash_announcements
          SET title = ?, body = ?, category = ?, pinned = ?, status = ?, publish_at = ?, published_at = ?,
              archived_at = CASE WHEN ? = 'archived' THEN CURRENT_TIMESTAMP ELSE archived_at END,
              revision_no = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND game_id = ?`,
    ).bind(
      nextTitle, nextBody, nextCategory, nextPinned, nextStatus, nextPublishAt, nextPublishedAt,
      nextStatus, nextRevision, announcementId, Number(game.id),
    ).run();

    // The revision history keeps what the previous version said, so an edit to
    // a published announcement is auditable rather than invisible.
    await dbOf(c).prepare(
      `INSERT INTO sampling_splash_announcement_revisions
         (announcement_id, game_id, revision_no, title, body, category, status, publish_at, saved_by_user_id, saved_by_label)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(announcementId, Number(game.id), nextRevision, nextTitle, nextBody, nextCategory, nextStatus, nextPublishAt, organizer.userId, organizer.name.slice(0, 120)).run();

    await recordEvent(c.env.DB, Number(game.id), 'announcement_updated', actorOf(organizer), {
      announcementId, from: existing.status, to: nextStatus, revision: nextRevision,
    });
    const row = await dbOf(c).prepare('SELECT * FROM sampling_splash_announcements WHERE id = ?')
      .bind(announcementId).first<AnnouncementRow>();
    return ok(c, { announcement: row, serverTime: new Date().toISOString() });
  });

  app.get('/api/sampling/games/:id/announcements/:announcementId/revisions', async (c: any) => {
    const organizer = await samplingOrganizer(c);
    if (!organizer) return fail(c, 'Sign in as a Society member to open Sampling.', 401);
    const game = await getGame(c.env.DB, gameIdFrom(c));
    if (!game) return fail(c, 'That game could not be found.', 404);
    if (!canManage(game, organizer)) return fail(c, 'This game belongs to another organizer.', 403);
    const rows = await dbOf(c).prepare(
      'SELECT * FROM sampling_splash_announcement_revisions WHERE announcement_id = ? AND game_id = ? ORDER BY revision_no DESC LIMIT 50',
    ).bind(Number(c.req.param('announcementId')), Number(game.id)).all<any>();
    return ok(c, { revisions: rows.results || [] });
  });

  // -------------------------------------------------------------------------
  // Read-only surfaces: team link, public game, share link
  // -------------------------------------------------------------------------

  /**
   * The team screen's copy. It reads the PUBLISHED projection, so a draft an
   * organizer is still writing is invisible here.
   */
  app.get('/api/sampling/team/:token/splash', async (c: any) => {
    if (!samplingThrottle(c, 'team-splash', 120, 60)) return fail(c, 'Too many refreshes. Give it a moment.', 429);
    const token = String(c.req.param('token') || '');
    const team = await dbOf(c).prepare('SELECT * FROM sampling_teams WHERE token_hash = ?')
      .bind(await teamTokenHash(token)).first<any>();
    if (!team) return fail(c, 'This team link is not valid. Ask the organizer for a new one.', 404);
    const game = await getGame(c.env.DB, Number(team.game_id));
    if (!game) return fail(c, 'That game could not be found.', 404);
    return ok(c, { splash: await publishedProjection(c.env, game), game: { id: Number(game.id), title: game.title, status: game.status } });
  });

  app.get('/api/sampling/public/:publicId/splash', async (c: any) => {
    if (!samplingThrottle(c, 'public-splash', 120, 60)) return fail(c, 'Steady — try again in a moment.', 429);
    const publicId = String(c.req.param('publicId') || '');
    const game = await dbOf(c).prepare('SELECT * FROM sampling_games WHERE public_id = ?')
      .bind(publicId).first<GameRow>();
    if (!game) return fail(c, 'That game could not be found.', 404);
    // A draft game has no audience yet: its Splash is the organizer's business.
    const visible = Boolean(game.published_at) || ['active', 'paused', 'completed', 'ended'].includes(String(game.status));
    if (!visible) return fail(c, 'This game has not been published yet.', 404);
    return ok(c, {
      splash: await publishedProjection(c.env, game),
      game: { id: Number(game.id), title: game.title, status: game.status, publicId: game.public_id },
    });
  });

  app.get('/api/sampling/share/:token/splash', async (c: any) => {
    if (!samplingThrottle(c, 'share-splash', 60, 60)) return fail(c, 'Steady — try again in a moment.', 429);
    const resolved = await resolveShareToken(c.env, c.req.param('token'));
    if (!resolved.ok) return fail(c, resolved.error, resolved.status);
    return ok(c, {
      splash: await publishedProjection(c.env, resolved.game),
      game: { id: Number(resolved.game.id), title: resolved.game.title, status: resolved.game.status },
    });
  });

  /** A participant reading their own game sees the same published Splash. */
  app.get('/api/sampling/participant/:token/splash', async (c: any) => {
    if (!samplingThrottle(c, 'participant-splash', 60, 60)) return fail(c, 'Steady — try again in a moment.', 429);
    const found = await participantForCredential(c.env, c.req.param('token'));
    if (!found) return fail(c, 'That participant link is not valid. Ask the organiser for a new one.', 404);
    return ok(c, { splash: await publishedProjection(c.env, found.game) });
  });
};
