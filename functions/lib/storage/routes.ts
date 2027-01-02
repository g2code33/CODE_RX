/**
 * CODE Rx SOCIETY — PHANTOM Storage Management Centre routes (M14).
 *
 * Every administrative endpoint here is behind `requireAuth` + `requirePhantom`
 * exactly like the rest of the PHANTOM surface. Nothing in this file accepts an
 * owner, a creator or an actor from the request body: the actor is the
 * authenticated PHANTOM account and the creator is the subject of the URL.
 *
 * The only unauthenticated route is media delivery, and it can only serve an
 * object the registry says is live — never a quarantined, deleted or pending
 * one, and never a listing.
 */

import type { Hono } from 'hono';
import { requireAuth } from '../auth';
import { requirePhantom, actorFromContext } from '../vault';
import { checkRateLimit } from '../rate-limit';
import {
  R2_CAPABILITIES,
  acknowledgeAlert,
  cleanupCandidates,
  creatorDirectory,
  creatorUsage,
  ensurePrimaryResource,
  executeCleanupRun,
  fileInventory,
  listResources,
  raiseAlert,
  readObject,
  readSettings,
  reconcile,
  restoreObject,
  saveSettings,
  setCreatorQuota,
  snapshotUsage,
  startCleanupPreview,
  storageOverview,
  writeAudit,
} from './service';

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

const intFrom = (raw: unknown, fallback = 0): number => {
  const value = Number(raw);
  return Number.isFinite(value) ? Math.floor(value) : fallback;
};

/** The acting PHANTOM, resolved from the session — never from the request. */
const phantomActor = async (c: any): Promise<{ userId: number | null; label: string; profileId: number | null }> => {
  const actor = await actorFromContext(c);
  return {
    userId: actor ? Number(actor.userId) : null,
    label: actor ? (actor.codename || actor.name || actor.email || 'PHANTOM') : 'PHANTOM',
    profileId: actor?.profileId ?? null,
  };
};

export const registerStorageRoutes = (app: Hono<any>) => {
  // -------------------------------------------------------------------------
  // Media delivery — the one public route
  // -------------------------------------------------------------------------

  app.get('/api/storage/media/:id', async (c: any) => {
    if (!checkRateLimit(c, 600, 60)) return fail(c, 'Too many requests. Give it a second.', 429);
    const id = intFrom(c.req.param('id'));
    if (id <= 0) return fail(c, 'That file could not be found.', 404);
    const result = await readObject(c.env, id);
    if (!result.ok) return fail(c, result.error, result.status);
    return new Response(result.body, {
      status: 200,
      headers: {
        'Content-Type': result.mime,
        'Content-Length': String(result.size),
        // Media is immutable by construction: an id always means one object.
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  });

  // -------------------------------------------------------------------------
  // Overview, capabilities, resources, settings
  // -------------------------------------------------------------------------

  app.get('/api/phantom/storage/overview', requireAuth, requirePhantom, async (c: any) => {
    await ensurePrimaryResource(c.env.DB);
    const overview = await storageOverview(c.env);
    return ok(c, overview);
  });

  app.get('/api/phantom/storage/capabilities', requireAuth, requirePhantom, async (c: any) => {
    const resources = await listResources(c.env.DB);
    return ok(c, { provider: R2_CAPABILITIES, resources });
  });

  app.get('/api/phantom/storage/resources', requireAuth, requirePhantom, async (c: any) => {
    await ensurePrimaryResource(c.env.DB);
    return ok(c, {
      provider: R2_CAPABILITIES,
      resources: await listResources(c.env.DB),
      // Stated as data, not prose, so the console can render "unavailable"
      // without a hardcoded sentence of its own.
      unsupported: [
        'provider capacity reporting',
        'provider-side quota enforcement',
        'archival storage class',
        'automatic provider expansion',
      ],
      expansionRequires: 'A wrangler binding change and a deploy, performed outside this application.',
    });
  });

  app.get('/api/phantom/storage/settings', requireAuth, requirePhantom, async (c: any) => {
    const { settings, row } = await readSettings(c.env.DB);
    return ok(c, { settings, version: row.version, updatedAt: settings.updatedAt, updatedBy: settings.updatedBy });
  });

  app.patch('/api/phantom/storage/settings', requireAuth, requirePhantom, async (c: any) => {
    const actor = await phantomActor(c);
    const body = await readJson(c);
    const result = await saveSettings(c.env.DB, body, actor);
    if (!result.ok) return fail(c, result.error, 400);
    return ok(c, { settings: result.settings });
  });

  // -------------------------------------------------------------------------
  // Creators and quotas
  // -------------------------------------------------------------------------

  app.get('/api/phantom/storage/creators', requireAuth, requirePhantom, async (c: any) => {
    const { settings } = await readSettings(c.env.DB);
    return ok(c, {
      creators: await creatorDirectory(c.env.DB),
      defaultQuotaBytes: settings.defaultQuotaBytes,
      // Never silently attributed: unclaimed files are their own category.
      unclassifiedNote: 'Files whose owner could not be established are reported as unclassified and are never auto-assigned to a person.',
    });
  });

  app.get('/api/phantom/storage/creators/:userId', requireAuth, requirePhantom, async (c: any) => {
    const userId = intFrom(c.req.param('userId'));
    if (userId <= 0) return fail(c, 'That creator could not be found.', 404);
    const directory = await creatorDirectory(c.env.DB);
    const profile = directory.find((entry) => entry.creatorUserId === userId) || null;
    const usage = await creatorUsage(c.env.DB, userId);
    const files = await fileInventory(c.env.DB, { creatorUserId: userId, limit: 100, sort: 'largest' });
    const history = await dbOf(c).prepare(
      "SELECT * FROM storage_audit WHERE target_type = 'creator' AND target_id = ? ORDER BY id DESC LIMIT 30",
    ).bind(String(userId)).all<any>();
    return ok(c, { profile, usage, files, history: history.results || [] });
  });

  app.patch('/api/phantom/storage/quotas/:userId', requireAuth, requirePhantom, async (c: any) => {
    const actor = await phantomActor(c);
    const userId = intFrom(c.req.param('userId'));
    const body = await readJson(c);
    const result = await setCreatorQuota(c.env.DB, userId, {
      quotaBytes: body.quotaBytes === undefined ? undefined : intFrom(body.quotaBytes, -1),
      suspended: body.suspended === undefined ? undefined : Boolean(body.suspended),
      tier: body.tier === undefined ? undefined : String(body.tier),
      reason: body.reason === undefined ? undefined : String(body.reason),
      resetToDefault: body.resetToDefault === true,
    }, actor);
    if (!result.ok) return fail(c, result.error, 400);
    // Reducing a quota must never delete anything. This is asserted by the
    // response as well as by the implementation, so the console can say it.
    return ok(c, {
      usage: result.usage,
      before: result.before,
      deletedFiles: 0,
      note: 'A quota is a ceiling on new uploads. Reducing it left every existing file in place.',
    });
  });

  // -------------------------------------------------------------------------
  // Files and assets
  // -------------------------------------------------------------------------

  app.get('/api/phantom/storage/files', requireAuth, requirePhantom, async (c: any) => {
    const query = c.req.query();
    const rows = await fileInventory(c.env.DB, {
      creatorUserId: intFrom(query.creatorUserId) || undefined,
      gameId: intFrom(query.gameId) || undefined,
      mime: query.mime || undefined,
      category: query.category || undefined,
      minSize: intFrom(query.minSize) || undefined,
      maxSize: intFrom(query.maxSize) || undefined,
      olderThanDays: intFrom(query.olderThanDays) || undefined,
      status: query.status || undefined,
      refStatus: query.refStatus || undefined,
      ownerStatus: query.ownerStatus || undefined,
      search: query.search || undefined,
      sort: (query.sort as any) || 'newest',
      limit: intFrom(query.limit, 100),
    });
    return ok(c, { files: rows, count: rows.length });
  });

  app.post('/api/phantom/storage/files/:id/quarantine', requireAuth, requirePhantom, async (c: any) => {
    const actor = await phantomActor(c);
    const id = intFrom(c.req.param('id'));
    const body = await readJson(c);
    const object = await dbOf(c).prepare('SELECT * FROM storage_objects WHERE id = ?').bind(id).first<any>();
    if (!object) return fail(c, 'That file could not be found.', 404);
    if (object.status === 'quarantined') return fail(c, 'That file is already quarantined.', 409);
    await dbOf(c).prepare("UPDATE storage_objects SET status = 'quarantined', quarantined_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(id).run();
    await writeAudit(c.env.DB, {
      actor, action: 'storage.object_quarantined_manually', targetType: 'object', targetId: id,
      before: { status: object.status }, after: { status: 'quarantined' },
      reason: body.reason ? String(body.reason).slice(0, 300) : null,
    });
    return ok(c, { quarantined: true, id });
  });

  app.post('/api/phantom/storage/files/:id/restore', requireAuth, requirePhantom, async (c: any) => {
    const actor = await phantomActor(c);
    const result = await restoreObject(c.env, actor, intFrom(c.req.param('id')));
    if (!result.ok) return fail(c, result.error || 'That file could not be restored.', 400);
    return ok(c, { restored: true });
  });

  // -------------------------------------------------------------------------
  // Cleanup Centre
  // -------------------------------------------------------------------------

  app.post('/api/phantom/storage/cleanup/candidates', requireAuth, requirePhantom, async (c: any) => {
    const body = await readJson(c);
    const { settings } = await readSettings(c.env.DB);
    const candidates = await cleanupCandidates(c.env.DB, settings, {
      creatorUserId: intFrom(body.creatorUserId) || undefined,
      gameId: intFrom(body.gameId) || undefined,
      category: body.category ? String(body.category) : undefined,
      minSize: intFrom(body.minSize) || undefined,
      olderThanDays: intFrom(body.olderThanDays) || undefined,
      refStatus: body.refStatus ? String(body.refStatus) : undefined,
      limit: intFrom(body.limit, 200),
    });
    return ok(c, {
      candidates,
      eligible: candidates.filter((candidate) => candidate.eligible).length,
      protected: candidates.filter((candidate) => !candidate.eligible).length,
      recoverableBytes: candidates.filter((candidate) => candidate.eligible).reduce((sum, candidate) => sum + candidate.sizeBytes, 0),
      policy: settings.policy,
    });
  });

  app.post('/api/phantom/storage/cleanup/preview', requireAuth, requirePhantom, async (c: any) => {
    const actor = await phantomActor(c);
    const body = await readJson(c);
    // The preview must honour every filter the candidate list does, or an
    // operator could preview one population and approve another.
    const result = await startCleanupPreview(c.env, actor, {
      creatorUserId: intFrom(body.creatorUserId) || undefined,
      gameId: intFrom(body.gameId) || undefined,
      category: body.category ? String(body.category) : undefined,
      minSize: intFrom(body.minSize) || undefined,
      olderThanDays: intFrom(body.olderThanDays) || undefined,
      refStatus: body.refStatus ? String(body.refStatus) : undefined,
      limit: intFrom(body.limit, 200),
      reason: body.reason ? String(body.reason) : undefined,
    });
    if (!result.ok) return fail(c, result.error, result.status);
    return ok(c, { run: result.run, items: result.items, requiresApproval: true });
  });

  app.get('/api/phantom/storage/cleanup/runs', requireAuth, requirePhantom, async (c: any) => {
    const runs = await dbOf(c).prepare(
      'SELECT * FROM storage_cleanup_runs ORDER BY id DESC LIMIT 50',
    ).all<any>();
    return ok(c, { runs: runs.results || [] });
  });

  app.get('/api/phantom/storage/cleanup/runs/:id', requireAuth, requirePhantom, async (c: any) => {
    const id = intFrom(c.req.param('id'));
    const run = await dbOf(c).prepare('SELECT * FROM storage_cleanup_runs WHERE id = ?').bind(id).first<any>();
    if (!run) return fail(c, 'That cleanup run could not be found.', 404);
    const items = await dbOf(c).prepare('SELECT * FROM storage_cleanup_items WHERE run_id = ? ORDER BY id ASC').bind(id).all<any>();
    return ok(c, { run, items: items.results || [] });
  });

  app.post('/api/phantom/storage/cleanup/runs/:id/execute', requireAuth, requirePhantom, async (c: any) => {
    const actor = await phantomActor(c);
    const id = intFrom(c.req.param('id'));
    const body = await readJson(c);
    // A protected confirmation: the caller must repeat the run id, so a stray
    // click or a replayed request cannot destroy anything.
    if (intFrom(body.confirmRunId) !== id) {
      return fail(c, 'Confirm the cleanup by repeating the run number — this action is protected and audited.', 400);
    }
    const result = await executeCleanupRun(c.env, actor, id, {
      confirm: true,
      reason: body.reason ? String(body.reason).slice(0, 300) : undefined,
    });
    if (!result.ok) return fail(c, result.error, result.status);
    await snapshotUsage(c.env.DB);
    return ok(c, { run: result.run, protectedAction: 'cleanup.execute' });
  });

  // -------------------------------------------------------------------------
  // Alerts
  // -------------------------------------------------------------------------

  app.get('/api/phantom/storage/alerts', requireAuth, requirePhantom, async (c: any) => {
    const rows = await dbOf(c).prepare(
      'SELECT * FROM storage_alerts ORDER BY acknowledged_at IS NULL DESC, id DESC LIMIT 100',
    ).all<any>();
    return ok(c, { alerts: rows.results || [] });
  });

  app.post('/api/phantom/storage/alerts/:id/acknowledge', requireAuth, requirePhantom, async (c: any) => {
    const actor = await phantomActor(c);
    const result = await acknowledgeAlert(c.env.DB, intFrom(c.req.param('id')), actor);
    if (!result.ok) return fail(c, result.error || 'That alert could not be acknowledged.', 400);
    return ok(c, { acknowledged: true });
  });

  /** Re-evaluates the configurable thresholds against live numbers. */
  app.post('/api/phantom/storage/alerts/evaluate', requireAuth, requirePhantom, async (c: any) => {
    const { settings } = await readSettings(c.env.DB);
    const overview = await storageOverview(c.env);
    const raised: string[] = [];
    if (!settings.toggles.alertsEnabled) return ok(c, { raised, alertsEnabled: false });

    const usable = Math.max(1, overview.capacity.usableAllocationBytes);
    const usedPercent = Math.round((overview.usage.totalBytes / usable) * 100);
    if (usedPercent >= 90) {
      await raiseAlert(c.env.DB, {
        kind: 'allocation_critical', severity: 'critical',
        message: `Platform allocation is ${usedPercent}% used.`,
        dedupeKey: 'allocation:critical',
      });
      raised.push('allocation_critical');
    } else if (usedPercent >= 75) {
      await raiseAlert(c.env.DB, {
        kind: 'allocation_warning', severity: 'warning',
        message: `Platform allocation is ${usedPercent}% used.`,
        dedupeKey: 'allocation:warning',
      });
      raised.push('allocation_warning');
    }
    if (overview.creators.overQuota > 0) {
      await raiseAlert(c.env.DB, {
        kind: 'creators_over_quota', severity: 'warning',
        message: `${overview.creators.overQuota} creator(s) are over quota and cannot upload until they free space.`,
        dedupeKey: 'creators:over-quota',
      });
      raised.push('creators_over_quota');
    }
    if (overview.usage.failedCount > 0) {
      await raiseAlert(c.env.DB, {
        kind: 'failed_uploads', severity: 'warning',
        message: `${overview.usage.failedCount} upload(s) failed and are holding a reservation.`,
        dedupeKey: 'uploads:failed',
      });
      raised.push('failed_uploads');
    }
    return ok(c, { raised, alertsEnabled: true });
  });

  // -------------------------------------------------------------------------
  // Analytics and audit
  // -------------------------------------------------------------------------

  app.get('/api/phantom/storage/analytics', requireAuth, requirePhantom, async (c: any) => {
    const snapshots = await dbOf(c).prepare(
      'SELECT * FROM storage_snapshots ORDER BY id DESC LIMIT 90',
    ).all<any>();
    const first = await dbOf(c).prepare('SELECT MIN(captured_at) AS since FROM storage_snapshots').first<{ since: string | null }>();
    const firstObject = await dbOf(c).prepare('SELECT MIN(uploaded_at) AS since FROM storage_objects').first<{ since: string | null }>();
    const overview = await storageOverview(c.env);
    return ok(c, {
      snapshots: snapshots.results || [],
      // History is only claimed for the window that actually exists.
      trustworthyFrom: first?.since ?? firstObject?.since ?? null,
      historyNote: first?.since
        ? 'Trends cover the period since the first recorded snapshot. Nothing before it is estimated.'
        : 'No snapshots have been captured yet, so there is no trend to show. Capture one to start the series.',
      current: {
        totalBytes: overview.usage.totalBytes,
        objectCount: overview.usage.objectCount,
        byCategory: overview.byCategory,
        byFeature: overview.byFeature,
      },
      unsupported: ['historical provider-side usage', 'per-request bandwidth', 'object retrieval counts'],
    });
  });

  app.post('/api/phantom/storage/analytics/snapshot', requireAuth, requirePhantom, async (c: any) => {
    const actor = await phantomActor(c);
    await snapshotUsage(c.env.DB);
    await writeAudit(c.env.DB, { actor, action: 'storage.snapshot_captured', targetType: 'snapshot' });
    return ok(c, { captured: true, at: new Date().toISOString() });
  });

  app.get('/api/phantom/storage/audit', requireAuth, requirePhantom, async (c: any) => {
    const query = c.req.query();
    const where: string[] = [];
    const values: unknown[] = [];
    if (query.action) { where.push('action LIKE ?'); values.push(`%${query.action}%`); }
    if (query.status) { where.push('status = ?'); values.push(query.status); }
    const rows = await dbOf(c).prepare(
      `SELECT * FROM storage_audit ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`,
    ).bind(...values, Math.max(1, Math.min(200, intFrom(query.limit, 100)))).all<any>();
    return ok(c, {
      audit: rows.results || [],
      // The record is append-only: there is no endpoint that edits or deletes it.
      immutable: true,
    });
  });

  // -------------------------------------------------------------------------
  // Reconciliation
  // -------------------------------------------------------------------------

  app.post('/api/phantom/storage/reconcile', requireAuth, requirePhantom, async (c: any) => {
    const actor = await phantomActor(c);
    const report = await reconcile(c.env);
    await writeAudit(c.env.DB, {
      actor, action: 'storage.reconciled', targetType: 'storage',
      after: {
        registryObjects: report.registryObjects,
        bucketListed: report.bucketListed,
        missing: report.missingFromBucket.length,
        unregistered: report.inBucketNotRegistered.length,
        truncated: report.listTruncated,
      },
    });
    return ok(c, report);
  });
};
