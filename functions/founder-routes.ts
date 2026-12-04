import type { Hono } from 'hono';
import { requireAuth, verifyToken } from './lib/auth';
import { actorFromContext } from './lib/vault';
import { auditCgm } from './lib/cgm/service';
import {
  applyFounderSelfEdit, applyPhantomFounderEdit, ensureFounderRows,
  getFounderRow, listPublicFounders, parseJsonLinks, parseJsonList, toPublicFounder,
  FOUNDER_SEAT_CODES, FOUNDER_SEATS,
} from './lib/founders';
import type { Env } from './env';

/**
 * The six founding leaders' public pages, and their own controls.
 *
 * Three audiences, three shapes:
 *
 *   • a visitor             → GET /api/founders            (published seats only)
 *                             GET /api/founders/:seat      (404 if unpublished)
 *   • a signed-in founder   → PUT /api/founders/:seat/me   (their own public fields)
 *   • PHANTOM               → PUT /api/founders/:seat      (everything, incl. privacy)
 *
 * The public routes never carry a private field: `toPublicFounder` is the only
 * serialiser, and it applies every visibility flag itself rather than trusting
 * the caller to filter.
 */
export const registerFounderRoutes = (app: Hono<{ Bindings: Env }>) => {
  // The seats are created on first read, so a fresh database is never empty and
  // never shows a founder page with fabricated content.
  const ensure = async (db: D1Database) => {
    try { await ensureFounderRows(db); } catch (error) {
      console.error('[code-rx] founder seed skipped (non-fatal):', error);
    }
  };

  // --- public: the leadership roster ---------------------------------------
  app.get('/api/founders', async (c: any) => {
    await ensure(c.env.DB);
    const rows = await listPublicFounders(c.env.DB);
    return c.json({
      success: true,
      data: rows.map((row) => toPublicFounder(row, { isPhantom: false, profileId: null })),
    });
  });

  // --- a signed-in founder: which seat is mine? ----------------------------
  /**
   * The member portal has to know whether the person signed in holds a founding
   * seat, and which one, or it cannot offer them their own page to edit.
   *
   * This is deliberately not part of the public roster: it answers only for the
   * caller's own session, and only with the seat code, whether the page is
   * published, and whether the caller can edit it. PHANTOM holds a seat like
   * anyone else, so PHANTOM gets the same answer here.
   */
  app.get('/api/founders/me', requireAuth, async (c: any) => {
    await ensure(c.env.DB);
    const actor = await actorFromContext(c);
    if (!actor) return c.json({ success: false, error: 'Account not found' }, 404);

    // PHANTOM is a founding seat holder in their own right (the PHANTOM seat),
    // so resolve the same way an ordinary founder does, then fall back.
    const rows = await c.env.DB.prepare(
      `SELECT seat, published, member_profile_id FROM founder_profiles`
    ).all<any>();
    const mine = (rows.results || []).find((row: any) =>
      row.member_profile_id !== null && Number(row.member_profile_id) === Number(actor.profileId));
    const seat = mine?.seat || (actor.isPhantom ? 'phantom' : null);
    if (!seat) return c.json({ success: true, data: { seat: null, published: false, canEdit: false } });

    const row = await getFounderRow(c.env.DB, seat);
    return c.json({
      success: true,
      data: {
        seat,
        published: Number(row?.published) === 1,
        canEdit: true,
        isPhantom: Boolean(actor.isPhantom),
      },
    });
  });

  // --- public: one founder's page ------------------------------------------
  app.get('/api/founders/:seat', async (c: any) => {
    await ensure(c.env.DB);
    const seat = String(c.req.param('seat') || '').toLowerCase();
    if (!FOUNDER_SEAT_CODES.includes(seat)) {
      return c.json({ success: false, error: 'No such founder.' }, 404);
    }
    const row = await getFounderRow(c.env.DB, seat);
    if (!row) return c.json({ success: false, error: 'No such founder.' }, 404);

    // A signed-in caller may see their own unpublished page (so they can work
    // on it before publishing); everyone else gets a clean 404. There is no
    // optional-auth middleware in this app, so an anonymous read resolves the
    // viewer from a token when one happens to be present, and silently stays
    // anonymous when it is absent or invalid.
    let viewer = { isPhantom: false, profileId: null as number | null };
    const bearer = c.req.header('Authorization');
    if (bearer) {
      try {
        const payload = await verifyToken(bearer.replace(/^Bearer\s+/i, ''), c.env.JWT_SECRET);
        if (payload) {
          c.set('user', payload);
          const actor = await actorFromContext(c);
          if (actor) viewer = { isPhantom: actor.isPhantom, profileId: actor.profileId };
        }
      } catch { /* treated as anonymous */ }
    }
    const isOwner = row.member_profile_id !== null && Number(row.member_profile_id) === Number(viewer.profileId);
    if (Number(row.published) !== 1 && !viewer.isPhantom && !isOwner) {
      return c.json({ success: false, error: 'No such founder.' }, 404);
    }
    const seatMeta = FOUNDER_SEATS.find((entry) => entry.code === seat);
    const canEdit = viewer.isPhantom || isOwner;
    return c.json({
      success: true,
      data: {
        ...toPublicFounder(row, viewer),
        published: Number(row.published) === 1,
        canEdit,
        canManagePrivacy: viewer.isPhantom,
        seatRemit: seatMeta?.remit || '',
        // The owner's own raw values, including contact details they have not
        // published. Without these an editor could only ever show the public
        // view and a private number would be silently erased on the next save.
        // PHANTOM sees the same block; nobody else ever receives it.
        draft: canEdit ? {
          headline: row.headline || '',
          bio: row.bio || '',
          focusAreas: parseJsonList(row.focus_json),
          achievements: parseJsonList(row.achievements_json),
          photoUrl: row.photo_url || '',
          email: row.email || '',
          phone: row.phone || '',
          whatsapp: row.whatsapp || '',
          emailPublic: Number(row.email_public) === 1,
          phonePublic: Number(row.phone_public) === 1,
          whatsappPublic: Number(row.whatsapp_public) === 1,
          links: parseJsonLinks(row.links_json),
          // The private note and the controls are PHANTOM's alone.
          privateNote: viewer.isPhantom ? (row.private_note || '') : undefined,
          memberProfileId: viewer.isPhantom ? row.member_profile_id : undefined,
          displayOrder: viewer.isPhantom ? Number(row.display_order) || 0 : undefined,
        } : undefined,
      },
    });
  });

  // --- a founder edits their own public profile ----------------------------
  app.put('/api/founders/:seat/me', requireAuth, async (c: any) => {
    await ensure(c.env.DB);
    const seat = String(c.req.param('seat') || '').toLowerCase();
    if (!FOUNDER_SEAT_CODES.includes(seat)) return c.json({ success: false, error: 'No such founder.' }, 404);
    const actor = await actorFromContext(c);
    if (!actor) return c.json({ success: false, error: 'Account not found' }, 404);
    // PHANTOM may edit any seat through this route; everyone else only their own.
    const row = await getFounderRow(c.env.DB, seat);
    if (!row) return c.json({ success: false, error: 'No such founder.' }, 404);
    const isOwner = row.member_profile_id !== null && Number(row.member_profile_id) === Number(actor.profileId);
    if (!actor.isPhantom && !isOwner) {
      return c.json({ success: false, error: 'That profile belongs to another founder.' }, 403);
    }
    const body = await c.req.json().catch(() => ({}));
    const result = await applyFounderSelfEdit(c.env.DB, seat, body, actor.isPhantom ? 'PHANTOM' : (actor.name || actor.email));
    if (!result.ok) return c.json({ success: false, error: result.error }, 400);
    await auditCgm(c.env.DB, {
      actorType: actor.isPhantom ? 'phantom' : 'organizer', actorLabel: actor.name || actor.email,
      actorProfileId: actor.profileId, action: 'founder.profile_self_updated',
      entityType: 'founder', entityId: seat, context: { fields: Object.keys(body || {}) },
    });
    const updated = await getFounderRow(c.env.DB, seat);
    return c.json({ success: true, data: updated ? toPublicFounder(updated, { isPhantom: actor.isPhantom, profileId: actor.profileId }) : null });
  });

  // --- PHANTOM manages a seat: privacy, order, publication, ownership ------
  app.put('/api/founders/:seat', requireAuth, async (c: any) => {
    await ensure(c.env.DB);
    const seat = String(c.req.param('seat') || '').toLowerCase();
    if (!FOUNDER_SEAT_CODES.includes(seat)) return c.json({ success: false, error: 'No such founder.' }, 404);
    const actor = await actorFromContext(c);
    if (!actor) return c.json({ success: false, error: 'Account not found' }, 404);
    if (!actor.isPhantom) return c.json({ success: false, error: 'PHANTOM authorization required' }, 403);
    const body = await c.req.json().catch(() => ({}));
    const result = await applyPhantomFounderEdit(c.env.DB, seat, body, 'PHANTOM');
    if (!result.ok) return c.json({ success: false, error: result.error }, 400);
    await auditCgm(c.env.DB, {
      actorType: 'phantom', actorLabel: 'PHANTOM', actorProfileId: actor.profileId,
      action: 'founder.profile_managed', entityType: 'founder', entityId: seat,
      context: { fields: Object.keys(body || {}) },
    });
    const updated = await getFounderRow(c.env.DB, seat);
    return c.json({ success: true, data: updated ? toPublicFounder(updated, { isPhantom: true, profileId: actor.profileId }) : null });
  });

  // --- PHANTOM: every seat, published or not, with the private notes -------
  app.get('/api/founders/manage/all', requireAuth, async (c: any) => {
    await ensure(c.env.DB);
    const actor = await actorFromContext(c);
    if (!actor?.isPhantom) return c.json({ success: false, error: 'PHANTOM authorization required' }, 403);
    const rows = await c.env.DB.prepare(
      `SELECT f.*, m.name AS codename FROM founder_profiles f
       LEFT JOIN member_profiles mp ON mp.id = f.member_profile_id
       LEFT JOIN members m ON m.id = mp.member_record_id
       ORDER BY f.display_order ASC, f.seat ASC`
    ).all<any>();
    return c.json({
      success: true,
      data: (rows.results || []).map((row: any) => ({
        ...toPublicFounder(row, { isPhantom: true, profileId: actor.profileId }),
        published: Number(row.published) === 1,
        privateNote: row.private_note || '',
        memberProfileId: row.member_profile_id,
        displayOrder: Number(row.display_order) || 0,
        email: row.email, phone: row.phone, whatsapp: row.whatsapp,
        emailPublic: Number(row.email_public) === 1,
        phonePublic: Number(row.phone_public) === 1,
        whatsappPublic: Number(row.whatsapp_public) === 1,
      })),
    });
  });

  /**
   * A founder's portrait. This is its own endpoint rather than the general
   * media uploader for one reason: that one is gated on the website
   * administration permission, and a founder who is not a website admin must
   * still be able to set their own face. Everyone else stays where they were.
   */
  app.post('/api/founders/:seat/photo', requireAuth, async (c: any) => {
    await ensure(c.env.DB);
    const seat = String(c.req.param('seat') || '').toLowerCase();
    if (!FOUNDER_SEAT_CODES.includes(seat)) return c.json({ success: false, error: 'No such founder.' }, 404);
    const actor = await actorFromContext(c);
    if (!actor) return c.json({ success: false, error: 'Account not found' }, 404);
    const row = await getFounderRow(c.env.DB, seat);
    if (!row) return c.json({ success: false, error: 'No such founder.' }, 404);
    const isOwner = row.member_profile_id !== null && Number(row.member_profile_id) === Number(actor.profileId);
    if (!actor.isPhantom && !isOwner) {
      return c.json({ success: false, error: 'That profile belongs to another founder.' }, 403);
    }

    const form = await c.req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return c.json({ success: false, error: 'No image provided' }, 400);
    if (file.size > 4 * 1024 * 1024) return c.json({ success: false, error: 'The photo must be 4 MB or smaller.' }, 413);
    const mime = (file.type || '').toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(mime)) {
      return c.json({ success: false, error: 'Use a JPEG, PNG, WebP or AVIF image.' }, 415);
    }
    const ext = mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1];
    const key = `founders/${seat}-${Date.now()}.${ext}`;
    await c.env.BUCKET.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: mime } });
    // Keep the folder slashes readable in the URL, exactly like the public
    // media uploader does, so the same key can be fetched back by path.
    const url = `/api/files/${encodeURIComponent(key).replace(/%2F/g, '/')}`;
    return c.json({ success: true, data: { url, photoUrl: url } });
  });
};
