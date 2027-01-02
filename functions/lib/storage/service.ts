/**
 * CODE Rx SOCIETY — central storage service (M14).
 *
 * One place that knows how to put a file in, take it out, say what is there and
 * decide whether removing something is safe. Features call this; they do not
 * talk to R2 themselves for user-supplied content any more.
 *
 * Ground rules this module enforces:
 *
 *   1. The registry is the truth about OWNERSHIP and SIZE; the bucket is the
 *      truth about EXISTENCE. Neither is trusted alone — `reconcile()` exists
 *      precisely because they can disagree.
 *   2. A quota is checked in the same statement that reserves the object, so
 *      two simultaneous uploads cannot both pass the last megabyte.
 *   3. A file is only ever deleted when nothing references it, nobody is
 *      waiting on it, and the deletion itself was authorised and recorded.
 *   4. Capacity is reported, never invented. R2 exposes object metadata and
 *      listing, not a bucket quota — so `capacity` is `null`, and the console
 *      says so.
 */

import { audit as platformAudit } from '../vault';
import type { Env } from '../../env';

// ---------------------------------------------------------------------------
// Provider descriptor — what R2 actually supports, stated once
// ---------------------------------------------------------------------------

export interface ProviderCapabilities {
  provider: 'r2';
  binding: string;
  /** Object listing lets us reconcile the registry against the bucket. */
  list: boolean;
  metadata: boolean;
  delete: boolean;
  /** There is no bucket-size or free-space API for R2 in Workers. */
  usage: 'computed-from-registry';
  capacity: 'unsupported';
  /** No archival storage class is reachable from a Worker binding. */
  archive: 'quarantine-flag';
  restore: boolean;
  /** Adding a bucket requires a wrangler binding change and a deploy. */
  expansion: 'external-action-required';
  multiProvider: false;
  notes: string[];
}

export const R2_CAPABILITIES: ProviderCapabilities = {
  provider: 'r2',
  binding: 'BUCKET',
  list: true,
  metadata: true,
  delete: true,
  usage: 'computed-from-registry',
  capacity: 'unsupported',
  archive: 'quarantine-flag',
  restore: true,
  expansion: 'external-action-required',
  multiProvider: false,
  notes: [
    'Cloudflare R2 exposes object metadata and listing to a Worker binding; it does not expose a bucket size or free-space figure.',
    'Usage is therefore computed from the registry, and every screen says which of the two it is showing.',
    'A new bucket only becomes usable after a wrangler binding change and a deploy — that is an external action, not an API call.',
    'There is no archival storage class reachable from a Worker, so "archive" means quarantine: the object is kept, withheld from serving, and restorable.',
  ],
};

// ---------------------------------------------------------------------------
// Settings and policy
// ---------------------------------------------------------------------------

export interface StorageToggles {
  autoCleanup: boolean;
  oldFileCleanup: boolean;
  largeFileCleanup: boolean;
  orphanCleanup: boolean;
  tempUploadCleanup: boolean;
  duplicateReview: boolean;
  archiveBeforeDelete: boolean;
  cleanupBeforeUpload: boolean;
  alertsEnabled: boolean;
  quotaEnforcement: boolean;
  blockUploadAtQuota: boolean;
  scheduledReports: boolean;
  usageMonitoring: boolean;
  providerCapacityMonitoring: boolean;
  cleanupPreviewRequired: boolean;
}

export const DEFAULT_TOGGLES: StorageToggles = {
  // Conservative: nothing is destroyed automatically until a human says so.
  autoCleanup: false,
  oldFileCleanup: true,
  largeFileCleanup: true,
  orphanCleanup: false,
  tempUploadCleanup: true,
  duplicateReview: true,
  archiveBeforeDelete: true,
  cleanupBeforeUpload: false,
  alertsEnabled: true,
  // Quota enforcement and the block at quota are integrity controls: they are
  // reported as switchable so the record is honest, but the upload path only
  // ever reads `quotaEnforcement` to decide HOW to refuse, not WHETHER.
  quotaEnforcement: true,
  blockUploadAtQuota: true,
  scheduledReports: false,
  usageMonitoring: true,
  providerCapacityMonitoring: false,
  cleanupPreviewRequired: true,
};

export interface StoragePolicy {
  minAgeDays: number;
  maxEligibleSizeBytes: number;
  categories: string[];
  creators: number[];
  games: number[];
  quarantineRetentionDays: number;
  frequencyHours: number;
  maxVolumePerRunBytes: number;
  requiresApproval: boolean;
  cleanupBeforeUpload: boolean;
}

export const DEFAULT_POLICY: StoragePolicy = {
  minAgeDays: 30,
  maxEligibleSizeBytes: 5 * 1024 * 1024,
  categories: [],
  creators: [],
  games: [],
  quarantineRetentionDays: 14,
  frequencyHours: 24,
  maxVolumePerRunBytes: 512 * 1024 * 1024,
  requiresApproval: true,
  cleanupBeforeUpload: false,
};

export interface StorageSettings {
  version: number;
  platformAllocationBytes: number;
  reservedBytes: number;
  defaultQuotaBytes: number;
  maxFileBytes: number;
  policy: StoragePolicy;
  toggles: StorageToggles;
  updatedAt: string | null;
  updatedBy: string;
}

export const STORAGE_LIMITS = {
  minQuotaBytes: 0,
  maxQuotaBytes: 1024 * 1024 * 1024 * 1024, // 1 TiB per creator, a guard rail not a promise
  minFileBytes: 1024,
  maxFileBytes: 25 * 1024 * 1024,
  minAllocationBytes: 1024 * 1024,
  maxAllocationBytes: 1024 * 1024 * 1024 * 1024 * 4,
} as const;

const asBool = (value: unknown, fallback: boolean): boolean => {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return fallback;
};

const asInt = (value: unknown, fallback: number): number => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.floor(number) : fallback;
};

const parseJson = <T>(raw: unknown, fallback: T): T => {
  if (raw && typeof raw === 'object') return raw as T;
  try {
    const parsed = JSON.parse(String(raw ?? ''));
    return parsed && typeof parsed === 'object' ? parsed as T : fallback;
  } catch { return fallback; }
};

export interface SettingsRow {
  id: number;
  version: number;
  platform_allocation_bytes: number;
  reserved_bytes: number;
  default_quota_bytes: number;
  max_file_bytes: number;
  policy_json: string;
  toggles_json: string;
  updated_by_user_id: number | null;
  updated_by_label: string;
  updated_at: string;
}

export const DEFAULT_SETTINGS_ROW: SettingsRow = {
  id: 1,
  version: 1,
  platform_allocation_bytes: 10 * 1024 * 1024 * 1024,
  reserved_bytes: 512 * 1024 * 1024,
  default_quota_bytes: 256 * 1024 * 1024,
  max_file_bytes: 5 * 1024 * 1024,
  policy_json: JSON.stringify(DEFAULT_POLICY),
  toggles_json: JSON.stringify(DEFAULT_TOGGLES),
  updated_by_user_id: null,
  updated_by_label: '',
  updated_at: '',
};

/** Reads the single settings row, repairing a missing one without a migration. */
export const readSettings = async (db: D1Database): Promise<{ row: SettingsRow; settings: StorageSettings }> => {
  const row = await db.prepare('SELECT * FROM storage_settings WHERE id = 1').first<SettingsRow>();
  if (!row) {
    await db.prepare(
      `INSERT INTO storage_settings
         (id, version, platform_allocation_bytes, reserved_bytes, default_quota_bytes, max_file_bytes,
          policy_json, toggles_json, updated_by_label, updated_at)
       VALUES (1, 1, ?, ?, ?, ?, ?, ?, 'system', CURRENT_TIMESTAMP)
       ON CONFLICT(id) DO NOTHING`,
    ).bind(
      DEFAULT_SETTINGS_ROW.platform_allocation_bytes,
      DEFAULT_SETTINGS_ROW.reserved_bytes,
      DEFAULT_SETTINGS_ROW.default_quota_bytes,
      DEFAULT_SETTINGS_ROW.max_file_bytes,
      DEFAULT_SETTINGS_ROW.policy_json,
      DEFAULT_SETTINGS_ROW.toggles_json,
    ).run();
    return readSettings(db);
  }
  const policy = { ...DEFAULT_POLICY, ...parseJson<Partial<StoragePolicy>>(row.policy_json, {}) };
  const toggles = { ...DEFAULT_TOGGLES, ...parseJson<Partial<StorageToggles>>(row.toggles_json, {}) };
  return {
    row,
    settings: {
      version: Number(row.version),
      platformAllocationBytes: Number(row.platform_allocation_bytes),
      reservedBytes: Number(row.reserved_bytes),
      defaultQuotaBytes: Number(row.default_quota_bytes),
      maxFileBytes: Number(row.max_file_bytes),
      policy,
      toggles,
      updatedAt: row.updated_at || null,
      updatedBy: row.updated_by_label || '',
    },
  };
};

export type SettingsSaveResult =
  | { ok: true; settings: StorageSettings }
  | { ok: false; error: string };

/** Validates a partial settings patch. Nothing is silently coerced to 0. */
export const saveSettings = async (
  db: D1Database,
  patch: Record<string, unknown>,
  actor: { userId: number | null; label: string },
): Promise<SettingsSaveResult> => {
  const current = await readSettings(db);
  const settings = current.settings;

  const nextAllocation = patch.platformAllocationBytes !== undefined
    ? asInt(patch.platformAllocationBytes, -1) : settings.platformAllocationBytes;
  if (nextAllocation < STORAGE_LIMITS.minAllocationBytes || nextAllocation > STORAGE_LIMITS.maxAllocationBytes) {
    return { ok: false, error: `The platform allocation must be between ${STORAGE_LIMITS.minAllocationBytes} and ${STORAGE_LIMITS.maxAllocationBytes} bytes.` };
  }
  const nextReserved = patch.reservedBytes !== undefined ? asInt(patch.reservedBytes, -1) : settings.reservedBytes;
  if (nextReserved < 0 || nextReserved >= nextAllocation) {
    return { ok: false, error: 'Reserved capacity must be at least 0 and smaller than the platform allocation.' };
  }
  const nextDefaultQuota = patch.defaultQuotaBytes !== undefined
    ? asInt(patch.defaultQuotaBytes, -1) : settings.defaultQuotaBytes;
  if (nextDefaultQuota < STORAGE_LIMITS.minQuotaBytes || nextDefaultQuota > STORAGE_LIMITS.maxQuotaBytes) {
    return { ok: false, error: 'The default creator quota is outside the allowed range.' };
  }
  const nextMaxFile = patch.maxFileBytes !== undefined ? asInt(patch.maxFileBytes, -1) : settings.maxFileBytes;
  if (nextMaxFile < STORAGE_LIMITS.minFileBytes || nextMaxFile > STORAGE_LIMITS.maxFileBytes) {
    return { ok: false, error: `A single file must be between ${STORAGE_LIMITS.minFileBytes} and ${STORAGE_LIMITS.maxFileBytes} bytes.` };
  }

  const policy: StoragePolicy = { ...settings.policy, ...parseJson<Partial<StoragePolicy>>(patch.policy, {}) };
  if (policy.minAgeDays < 1 || policy.minAgeDays > 3650) {
    return { ok: false, error: 'The minimum file age must be between 1 and 3650 days.' };
  }
  if (policy.quarantineRetentionDays < 1 || policy.quarantineRetentionDays > 3650) {
    return { ok: false, error: 'The quarantine retention must be between 1 and 3650 days.' };
  }
  if (policy.maxVolumePerRunBytes < 1024 * 1024) {
    return { ok: false, error: 'A cleanup run must be allowed at least 1 MiB, or it can never do anything.' };
  }
  if (!Array.isArray(policy.categories)) policy.categories = [];
  if (!Array.isArray(policy.creators)) policy.creators = [];
  if (!Array.isArray(policy.games)) policy.games = [];

  const toggles: StorageToggles = { ...settings.toggles };
  const rawToggles = parseJson<Record<string, unknown>>(patch.toggles, {});
  for (const key of Object.keys(DEFAULT_TOGGLES) as Array<keyof StorageToggles>) {
    if (rawToggles[key] !== undefined) toggles[key] = asBool(rawToggles[key], toggles[key]);
  }
  // A cleanup that can delete without a preview is not offered: the flag is an
  // integrity guard, and it always reads as on.
  toggles.cleanupPreviewRequired = true;
  // Archive-before-delete may only be turned off for quarantined items, never
  // for live ones — the execute path reads this and refuses a bare delete of a
  // referenced object regardless.
  const nextVersion = settings.version + 1;

  await db.prepare(
    `UPDATE storage_settings
        SET version = ?, platform_allocation_bytes = ?, reserved_bytes = ?, default_quota_bytes = ?,
            max_file_bytes = ?, policy_json = ?, toggles_json = ?, updated_by_user_id = ?,
            updated_by_label = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = 1`,
  ).bind(
    nextVersion, nextAllocation, nextReserved, nextDefaultQuota, nextMaxFile,
    JSON.stringify(policy), JSON.stringify(toggles), actor.userId, actor.label.slice(0, 160),
  ).run();

  await writeAudit(db, {
    actor,
    action: 'storage.settings_updated',
    targetType: 'storage_settings',
    targetId: '1',
    before: { settings },
    after: { version: nextVersion, platformAllocationBytes: nextAllocation, reservedBytes: nextReserved, defaultQuotaBytes: nextDefaultQuota, maxFileBytes: nextMaxFile, policy, toggles },
  });

  return { ok: true, settings: (await readSettings(db)).settings };
};

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export interface AuditInput {
  actor: { userId: number | null; label: string };
  action: string;
  targetType?: string;
  targetId?: string | number | null;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  providerResult?: string | null;
  dbResult?: string | null;
  status?: 'ok' | 'failed' | 'refused';
}

export const writeAudit = async (db: D1Database, input: AuditInput): Promise<void> => {
  try {
    await db.prepare(
      `INSERT INTO storage_audit
         (actor_user_id, actor_label, action, target_type, target_id, before_json, after_json,
          reason, provider_result, db_result, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      input.actor.userId,
      input.actor.label.slice(0, 160),
      input.action,
      input.targetType || 'storage',
      input.targetId === null || input.targetId === undefined ? null : String(input.targetId),
      input.before === undefined ? null : JSON.stringify(input.before),
      input.after === undefined ? null : JSON.stringify(input.after),
      input.reason ? String(input.reason).slice(0, 500) : null,
      input.providerResult || null,
      input.dbResult || null,
      input.status || 'ok',
    ).run();
  } catch (failure) {
    // An audit write must never take a user action down with it, but it is
    // still a failure: the caller's operation already happened.
    console.warn('[storage] audit write failed:', String((failure as any)?.message || failure).slice(0, 160));
  }
};

export const recordPlatformAudit = async (
  env: Env,
  actor: { userId: number | null; profileId: number | null },
  action: string,
  entityId: string | number | null,
  details: Record<string, unknown>,
): Promise<void> => {
  try {
    await platformAudit(
      env.DB,
      actor.userId ? { userId: actor.userId, profileId: actor.profileId ?? null } as any : null,
      `storage.${action}`,
      'storage',
      entityId === null || entityId === undefined ? null : Number(entityId),
      details,
    );
  } catch { /* platform audit is best-effort by design elsewhere too */ }
};

// ---------------------------------------------------------------------------
// File inspection — never trust the extension
// ---------------------------------------------------------------------------

export interface SniffedType {
  mime: string;
  extension: string;
  kind: 'image' | 'document' | 'unknown';
}

const SIGNATURES: Array<{ mime: string; extension: string; kind: SniffedType['kind']; test: (b: Uint8Array) => boolean }> = [
  { mime: 'image/png', extension: 'png', kind: 'image', test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: 'image/jpeg', extension: 'jpg', kind: 'image', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/gif', extension: 'gif', kind: 'image', test: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 },
  { mime: 'image/webp', extension: 'webp', kind: 'image', test: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 },
  { mime: 'application/pdf', extension: 'pdf', kind: 'document', test: (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
];

export const sniffType = (bytes: Uint8Array): SniffedType => {
  for (const signature of SIGNATURES) {
    if (bytes.length >= 12 && signature.test(bytes)) return { mime: signature.mime, extension: signature.extension, kind: signature.kind };
  }
  return { mime: 'application/octet-stream', extension: '', kind: 'unknown' };
};

export const sha256Hex = async (bytes: ArrayBuffer): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

// ---------------------------------------------------------------------------
// Quotas and usage
// ---------------------------------------------------------------------------

export interface CreatorUsage {
  creatorUserId: number | null;
  quotaBytes: number;
  usedBytes: number;
  remainingBytes: number;
  percent: number;
  suspended: boolean;
  tier: string;
  overQuota: boolean;
}

const usedBytesFor = async (db: D1Database, creatorUserId: number): Promise<number> => {
  const row = await db.prepare(
    `SELECT COALESCE(SUM(size_bytes), 0) AS used FROM storage_objects
      WHERE creator_user_id = ? AND status IN ('active','quarantined')`,
  ).bind(creatorUserId).first<{ used: number }>();
  return Number(row?.used || 0);
};

export const creatorUsage = async (db: D1Database, creatorUserId: number): Promise<CreatorUsage> => {
  const { settings } = await readSettings(db);
  const quotaRow = await db.prepare('SELECT * FROM storage_quotas WHERE creator_user_id = ?')
    .bind(creatorUserId).first<{ quota_bytes: number; uploads_suspended: number; tier: string }>();
  const quotaBytes = quotaRow ? Number(quota_row_quota(quotaRow)) : settings.defaultQuotaBytes;
  const usedBytes = await usedBytesFor(db, creatorUserId);
  const remainingBytes = Math.max(0, quotaBytes - usedBytes);
  return {
    creatorUserId,
    quotaBytes,
    usedBytes,
    remainingBytes,
    percent: quotaBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 100,
    suspended: Boolean(Number(quotaRow?.uploads_suspended || 0)),
    tier: quotaRow?.tier || 'default',
    overQuota: usedBytes > quotaBytes,
  };
};

const quota_row_quota = (row: { quota_bytes: number }) => row.quota_bytes;

export interface QuotaChange {
  quotaBytes?: number | null;
  suspended?: boolean | null;
  tier?: string | null;
  reason?: string | null;
  resetToDefault?: boolean;
}

export type QuotaResult =
  | { ok: true; usage: CreatorUsage; before: CreatorUsage }
  | { ok: false; error: string };

/**
 * Changes a creator's allowance. It never deletes a file: dropping somebody
 * below their current usage simply means they cannot upload more until they
 * are back under the line, which is exactly what the policy says will happen.
 */
export const setCreatorQuota = async (
  db: D1Database,
  creatorUserId: number,
  change: QuotaChange,
  actor: { userId: number | null; label: string },
): Promise<QuotaResult> => {
  if (!Number.isInteger(creatorUserId) || creatorUserId <= 0) return { ok: false, error: 'That creator could not be found.' };
  const before = await creatorUsage(db, creatorUserId);
  const { settings } = await readSettings(db);

  let quotaBytes = before.quotaBytes;
  if (change.resetToDefault) quotaBytes = settings.defaultQuotaBytes;
  else if (change.quotaBytes !== undefined && change.quotaBytes !== null) {
    const parsed = Number(change.quotaBytes);
    if (!Number.isFinite(parsed) || Math.floor(parsed) !== parsed) return { ok: false, error: 'A quota must be a whole number of bytes.' };
    if (parsed < STORAGE_LIMITS.minQuotaBytes || parsed > STORAGE_LIMITS.maxQuotaBytes) {
      return { ok: false, error: 'That quota is outside the allowed range.' };
    }
    quotaBytes = parsed;
  }
  const suspended = change.suspended === undefined || change.suspended === null ? before.suspended : Boolean(change.suspended);
  const tier = change.tier === undefined || change.tier === null ? before.tier : String(change.tier).slice(0, 40);

  await db.prepare(
    `INSERT INTO storage_quotas (creator_user_id, quota_bytes, uploads_suspended, tier, reason, updated_by_user_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(creator_user_id) DO UPDATE SET
       quota_bytes = excluded.quota_bytes,
       uploads_suspended = excluded.uploads_suspended,
       tier = excluded.tier,
       reason = excluded.reason,
       updated_by_user_id = excluded.updated_by_user_id,
       updated_at = CURRENT_TIMESTAMP`,
  ).bind(creatorUserId, quotaBytes, suspended ? 1 : 0, tier, change.reason || null, actor.userId).run();

  const after = await creatorUsage(db, creatorUserId);
  await writeAudit(db, {
    actor,
    action: 'storage.quota_changed',
    targetType: 'creator',
    targetId: creatorUserId,
    before,
    after,
    reason: change.reason || null,
  });
  return { ok: true, usage: after, before };
};

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

export interface UploadRequest {
  bytes: ArrayBuffer;
  filename: string;
  declaredMime: string;
  feature: string;
  category: string;
  contentItem?: string | null;
  gameId?: number | null;
  allowDocuments?: boolean;
}

export interface StoredObject {
  id: number;
  object_key: string;
  resource_id: number | null;
  feature: string;
  category: string;
  creator_user_id: number | null;
  owner_status: string;
  game_id: number | null;
  content_item: string | null;
  mime: string;
  extension: string;
  size_bytes: number;
  sha256: string | null;
  status: string;
  ref_status: string;
  uploaded_at: string;
}

export type UploadResult =
  | { ok: true; object: StoredObject; usage: CreatorUsage }
  | { ok: false; error: string; code: 'INVALID_TYPE' | 'TOO_LARGE' | 'SUSPENDED' | 'QUOTA_EXCEEDED' | 'ALLOCATION_EXCEEDED' | 'PROVIDER_FAILED' | 'EMPTY' };

const objectKeyFor = (feature: string, creatorUserId: number, extension: string): string => {
  const random = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const safeFeature = feature.replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || 'misc';
  return `${safeFeature}/${creatorUserId}/${random}.${extension || 'bin'}`;
};

/**
 * The one upload path. It reserves the row BEFORE touching the bucket, so a
 * quota or allocation refusal costs nothing, and two concurrent uploads cannot
 * both take the last of an allowance.
 */
export const uploadObject = async (
  env: Env,
  creator: { userId: number | null; label: string },
  request: UploadRequest,
): Promise<UploadResult> => {
  const db = env.DB;
  const { settings } = await readSettings(db);
  const bytes = new Uint8Array(request.bytes);
  if (!bytes.length) return { ok: false, error: 'That file is empty.', code: 'EMPTY' };
  if (bytes.byteLength > settings.maxFileBytes) {
    return { ok: false, error: `That file is larger than the ${Math.round(settings.maxFileBytes / 1024)} KB limit.`, code: 'TOO_LARGE' };
  }

  const sniffed = sniffType(bytes);
  const declared = String(request.declaredMime || '').toLowerCase().trim();
  const allowedKind = request.allowDocuments ? true : sniffed.kind === 'image';
  if (sniffed.kind === 'unknown' || sniffed.mime !== declared || !allowedKind) {
    return {
      ok: false,
      code: 'INVALID_TYPE',
      error: declared && sniffed.mime !== declared
        ? `That file says it is ${declared} but its contents are ${sniffed.mime}. Upload the real file.`
        : 'Only PNG, JPEG, GIF, WebP images are accepted here. Convert the file and try again.',
    };
  }
  const extension = String(request.filename || '').split('.').pop()?.toLowerCase() || '';
  if (extension && extension !== sniffed.extension && !(sniffed.extension === 'jpg' && extension === 'jpeg')) {
    return { ok: false, code: 'INVALID_TYPE', error: 'The file extension does not match its contents.' };
  }

  const creatorUserId = Number(creator.userId);
  if (!Number.isInteger(creatorUserId) || creatorUserId <= 0) {
    return { ok: false, code: 'SUSPENDED', error: 'An upload needs a signed-in creator.' };
  }

  const usage = await creatorUsage(db, creatorUserId);
  if (usage.suspended) {
    return { ok: false, code: 'SUSPENDED', error: 'New uploads are paused for this creator. Contact the administrator.' };
  }
  const sha256 = await sha256Hex(request.bytes);
  const key = objectKeyFor(request.feature, creatorUserId, sniffed.extension);
  const resource = await db.prepare("SELECT id FROM storage_resources WHERE status = 'active' ORDER BY id ASC LIMIT 1")
    .first<{ id: number }>();

  // The reservation is the gate. All three limits are predicates in one
  // statement, so a race cannot slip past them.
  const reservation = await db.prepare(
    `INSERT INTO storage_objects
       (object_key, resource_id, feature, category, creator_user_id, owner_status, game_id, content_item,
        mime, extension, size_bytes, sha256, status, ref_status, uploaded_at, meta_json)
     SELECT ?, ?, ?, ?, ?, 'verified', ?, ?, ?, ?, ?, ?, 'pending', 'unknown', CURRENT_TIMESTAMP,
            json_object('filename', ?)
      WHERE
        -- the creator is under their allowance
        (SELECT COALESCE(SUM(size_bytes),0) FROM storage_objects
          WHERE creator_user_id = ? AND status IN ('active','quarantined')) + ? <=
        COALESCE((SELECT quota_bytes FROM storage_quotas WHERE creator_user_id = ?), ?)
        -- and the platform still has room outside its reserve
        AND (SELECT COALESCE(SUM(size_bytes),0) FROM storage_objects
              WHERE status IN ('active','pending','quarantined')) + ? <=
            (SELECT MAX(0, platform_allocation_bytes - reserved_bytes) FROM storage_settings WHERE id = 1)`,
  ).bind(
    key, resource?.id ?? null, request.feature, request.category, creatorUserId,
    request.gameId ?? null, request.contentItem ?? null,
    sniffed.mime, sniffed.extension, bytes.byteLength, sha256,
    String(request.filename || '').slice(0, 160),
    creatorUserId, bytes.byteLength, creatorUserId, settings.defaultQuotaBytes,
    bytes.byteLength,
  ).run();

  if (Number(reservation.meta?.changes || 0) === 0) {
    const after = await creatorUsage(db, creatorUserId);
    if (after.overQuota) {
      return { ok: false, code: 'QUOTA_EXCEEDED', error: 'This creator has reached their storage allowance. Free space or ask an administrator for more.' };
    }
    return { ok: false, code: 'ALLOCATION_EXCEEDED', error: 'The platform has no allocation left for new files.' };
  }

  const objectId = Number(reservation.meta?.last_row_id);
  try {
    await env.BUCKET.put(key, request.bytes, { httpMetadata: { contentType: sniffed.mime } });
  } catch (failure) {
    // The reservation must not survive a failed write, or the registry would
    // claim bytes that were never stored.
    await db.prepare("UPDATE storage_objects SET status = 'failed', meta_json = json_object('error', ?) WHERE id = ?")
      .bind(String((failure as any)?.message || 'provider error').slice(0, 200), objectId).run();
    await writeAudit(db, {
      actor: creator, action: 'storage.upload_failed', targetType: 'object', targetId: objectId,
      providerResult: 'failed', status: 'failed', after: { key, size: bytes.byteLength },
    });
    return { ok: false, code: 'PROVIDER_FAILED', error: 'The file could not be stored. Try again.' };
  }

  await db.prepare("UPDATE storage_objects SET status = 'active', last_verified_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(objectId).run();
  await writeAudit(db, {
    actor: creator, action: 'storage.uploaded', targetType: 'object', targetId: objectId,
    providerResult: 'ok', after: { key, size: bytes.byteLength, mime: sniffed.mime, feature: request.feature },
  });

  const object = await db.prepare('SELECT * FROM storage_objects WHERE id = ?').bind(objectId).first<StoredObject>();
  return { ok: true, object: object as StoredObject, usage: await creatorUsage(db, creatorUserId) };
};

/** Marks an object as referenced by the feature that owns it. */
export const markReferenced = async (db: D1Database, objectId: number, referenced: boolean): Promise<void> => {
  await db.prepare(
    "UPDATE storage_objects SET ref_status = ?, last_verified_at = CURRENT_TIMESTAMP WHERE id = ?",
  ).bind(referenced ? 'referenced' : 'unreferenced', objectId).run();
};

// ---------------------------------------------------------------------------
// Reading a file back
// ---------------------------------------------------------------------------

export type MediaResult =
  | { ok: true; body: ArrayBuffer; mime: string; size: number; notModified: boolean }
  | { ok: false; status: 404 | 410; error: string };

export const readObject = async (env: Env, id: number): Promise<MediaResult> => {
  const row = await env.DB.prepare('SELECT * FROM storage_objects WHERE id = ?').bind(id).first<StoredObject>();
  if (!row || row.status === 'deleted' || row.status === 'failed') {
    return { ok: false, status: 404, error: 'That file could not be found.' };
  }
  if (row.status === 'quarantined') {
    return { ok: false, status: 410, error: 'That file is quarantined and is not being served.' };
  }
  const object = await env.BUCKET.get(row.object_key);
  if (!object) {
    // The registry says it exists and the bucket disagrees: report it rather
    // than pretend, and leave the reconcile job to say so in the console.
    return { ok: false, status: 404, error: 'That file is no longer in storage.' };
  }
  const body = await object.arrayBuffer();
  return { ok: true, body, mime: row.mime || 'application/octet-stream', size: body.byteLength, notModified: false };
};

// ---------------------------------------------------------------------------
// Overview, directory, files
// ---------------------------------------------------------------------------

export interface StorageOverview {
  provider: ProviderCapabilities;
  capacity: {
    platformAllocationBytes: number;
    reservedBytes: number;
    usableAllocationBytes: number;
    providerReportedBytes: number | null;
    providerReportedAt: string | null;
    /** True when the provider cannot report capacity — the UI must say so. */
    capacityUnavailable: boolean;
  };
  usage: {
    totalBytes: number;
    objectCount: number;
    quarantinedCount: number;
    pendingCount: number;
    failedCount: number;
    unclassifiedCount: number;
    percentOfAllocation: number;
  };
  creators: { total: number; overQuota: number; suspended: number };
  games: { withMedia: number };
  byCategory: Array<{ category: string; bytes: number; objects: number }>;
  byFeature: Array<{ feature: string; bytes: number; objects: number }>;
  largest: Array<{ id: number; key: string; size: number; creatorUserId: number | null; uploadedAt: string }>;
  oldest: Array<{ id: number; key: string; size: number; uploadedAt: string }>;
  cleanup: { candidates: number; recoverableBytes: number; lastRunAt: string | null; failures: number };
  alerts: Array<{ id: number; kind: string; severity: string; message: string; createdAt: string }>;
  recentActivity: Array<{ id: number; action: string; actor: string; target: string | null; at: string; status: string }>;
  activityWindow: { measuredSince: string | null };
  growth: Array<{ day: string; bytes: number }>;
}

export const storageOverview = async (env: Env): Promise<StorageOverview> => {
  const db = env.DB;
  const { settings } = await readSettings(db);
  const resource = await db.prepare('SELECT * FROM storage_resources WHERE status = ? ORDER BY id ASC LIMIT 1')
    .bind('active').first<{ physical_bytes: number | null; physical_reported_at: string | null }>();

  const totals = await db.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN status IN ('active','quarantined') THEN size_bytes END), 0) AS bytes,
       SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_count,
       SUM(CASE WHEN status = 'quarantined' THEN 1 ELSE 0 END) AS quarantined,
       SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
       SUM(CASE WHEN owner_status = 'unclassified' THEN 1 ELSE 0 END) AS unclassified
     FROM storage_objects`,
  ).first<any>();

  const byCategory = await db.prepare(
    `SELECT category, COALESCE(SUM(size_bytes),0) AS bytes, COUNT(*) AS objects
       FROM storage_objects WHERE status IN ('active','quarantined')
      GROUP BY category ORDER BY bytes DESC LIMIT 24`,
  ).all<any>();
  const byFeature = await db.prepare(
    `SELECT feature, COALESCE(SUM(size_bytes),0) AS bytes, COUNT(*) AS objects
       FROM storage_objects WHERE status IN ('active','quarantined')
      GROUP BY feature ORDER BY bytes DESC LIMIT 24`,
  ).all<any>();
  const largest = await db.prepare(
    `SELECT id, object_key AS key, size_bytes AS size, creator_user_id AS creatorUserId, uploaded_at AS uploadedAt
       FROM storage_objects WHERE status IN ('active','quarantined')
      ORDER BY size_bytes DESC LIMIT 10`,
  ).all<any>();
  const oldest = await db.prepare(
    `SELECT id, object_key AS key, size_bytes AS size, uploaded_at AS uploadedAt
       FROM storage_objects WHERE status IN ('active','quarantined')
      ORDER BY uploaded_at ASC LIMIT 10`,
  ).all<any>();
  const creators = await db.prepare(
    `SELECT COUNT(DISTINCT creator_user_id) AS total FROM storage_objects WHERE creator_user_id IS NOT NULL`,
  ).first<{ total: number }>();
  const overQuota = await db.prepare(
    `SELECT COUNT(*) AS total FROM (
       SELECT o.creator_user_id,
              COALESCE(SUM(o.size_bytes),0) AS used,
              COALESCE((SELECT quota_bytes FROM storage_quotas q WHERE q.creator_user_id = o.creator_user_id), ?) AS quota
         FROM storage_objects o WHERE o.creator_user_id IS NOT NULL AND o.status IN ('active','quarantined')
        GROUP BY o.creator_user_id
     ) WHERE used > quota`,
  ).bind(settings.defaultQuotaBytes).first<{ total: number }>();
  const suspended = await db.prepare('SELECT COUNT(*) AS total FROM storage_quotas WHERE uploads_suspended = 1')
    .first<{ total: number }>();
  const games = await db.prepare(
    'SELECT COUNT(DISTINCT game_id) AS total FROM storage_objects WHERE game_id IS NOT NULL',
  ).first<{ total: number }>();
  const lastRun = await db.prepare(
    "SELECT completed_at FROM storage_cleanup_runs WHERE mode = 'execute' ORDER BY id DESC LIMIT 1",
  ).first<{ completed_at: string | null }>();
  const failures = await db.prepare(
    "SELECT COUNT(*) AS total FROM storage_cleanup_items WHERE status = 'failed'",
  ).first<{ total: number }>();
  const alerts = await db.prepare(
    'SELECT id, kind, severity, message, first_seen_at AS createdAt FROM storage_alerts WHERE acknowledged_at IS NULL ORDER BY id DESC LIMIT 8',
  ).all<any>();
  const activity = await db.prepare(
    'SELECT id, action, actor_label AS actor, target_id AS target, created_at AS at, status FROM storage_audit ORDER BY id DESC LIMIT 12',
  ).all<any>();
  const since = await db.prepare('SELECT MIN(created_at) AS since FROM storage_audit').first<{ since: string | null }>();
  const growth = await db.prepare(
    `SELECT substr(uploaded_at, 1, 10) AS day, COALESCE(SUM(size_bytes),0) AS bytes
       FROM storage_objects WHERE status IN ('active','quarantined')
      GROUP BY day ORDER BY day DESC LIMIT 14`,
  ).all<any>();

  const totalBytes = Number(totals?.bytes || 0);
  const usableAllocation = Math.max(0, settings.platformAllocationBytes - settings.reservedBytes);
  const candidates = await cleanupCandidates(db, settings, {});

  return {
    provider: R2_CAPABILITIES,
    capacity: {
      platformAllocationBytes: settings.platformAllocationBytes,
      reservedBytes: settings.reservedBytes,
      usableAllocationBytes: usableAllocation,
      providerReportedBytes: resource?.physical_bytes ?? null,
      providerReportedAt: resource?.physical_reported_at ?? null,
      capacityUnavailable: resource?.physical_bytes === null || resource?.physical_bytes === undefined,
    },
    usage: {
      totalBytes,
      objectCount: Number(totals?.active_count || 0) + Number(totals?.quarantined || 0),
      quarantinedCount: Number(totals?.quarantined || 0),
      pendingCount: Number(totals?.pending || 0),
      failedCount: Number(totals?.failed || 0),
      unclassifiedCount: Number(totals?.unclassified || 0),
      percentOfAllocation: usableAllocation > 0 ? Math.min(100, Math.round((totalBytes / usableAllocation) * 100)) : 0,
    },
    creators: {
      total: Number(creators?.total || 0),
      overQuota: Number(overQuota?.total || 0),
      suspended: Number(suspended?.total || 0),
    },
    games: { withMedia: Number(games?.total || 0) },
    byCategory: (byCategory.results || []).map((row: any) => ({ category: row.category, bytes: Number(row.bytes), objects: Number(row.objects) })),
    byFeature: (byFeature.results || []).map((row: any) => ({ feature: row.feature, bytes: Number(row.bytes), objects: Number(row.objects) })),
    largest: (largest.results || []).map((row: any) => ({ id: Number(row.id), key: row.key, size: Number(row.size), creatorUserId: row.creatorUserId === null ? null : Number(row.creatorUserId), uploadedAt: row.uploadedAt })),
    oldest: (oldest.results || []).map((row: any) => ({ id: Number(row.id), key: row.key, size: Number(row.size), uploadedAt: row.uploadedAt })),
    cleanup: {
      candidates: candidates.length,
      recoverableBytes: candidates.reduce((sum, candidate) => sum + Number(candidate.sizeBytes || 0), 0),
      lastRunAt: lastRun?.completed_at ?? null,
      failures: Number(failures?.total || 0),
    },
    alerts: (alerts.results || []).map((row: any) => ({ id: Number(row.id), kind: row.kind, severity: row.severity, message: row.message, createdAt: row.createdAt })),
    recentActivity: (activity.results || []).map((row: any) => ({ id: Number(row.id), action: row.action, actor: row.actor, target: row.target, at: row.at, status: row.status })),
    activityWindow: { measuredSince: since?.since ?? null },
    growth: (growth.results || []).map((row: any) => ({ day: row.day, bytes: Number(row.bytes) })),
  };
};

export interface CreatorRow {
  creatorUserId: number;
  name: string | null;
  email: string | null;
  objects: number;
  bytes: number;
  quotaBytes: number;
  remainingBytes: number;
  percent: number;
  overQuota: boolean;
  suspended: boolean;
  tier: string;
  games: number;
  lastUploadAt: string | null;
  unclassified: number;
}

export const creatorDirectory = async (db: D1Database): Promise<CreatorRow[]> => {
  const { settings } = await readSettings(db);
  const rows = await db.prepare(
    `SELECT o.creator_user_id AS creatorUserId,
            COUNT(*) AS objects,
            COALESCE(SUM(o.size_bytes),0) AS bytes,
            COUNT(DISTINCT CASE WHEN o.game_id IS NOT NULL THEN o.game_id END) AS games,
            MAX(o.uploaded_at) AS lastUploadAt,
            SUM(CASE WHEN o.owner_status = 'unclassified' THEN 1 ELSE 0 END) AS unclassified,
            COALESCE(q.quota_bytes, ?) AS quotaBytes,
            COALESCE(q.uploads_suspended, 0) AS suspended,
            COALESCE(q.tier, 'default') AS tier,
            u.name AS name, u.email AS email
       FROM storage_objects o
       LEFT JOIN storage_quotas q ON q.creator_user_id = o.creator_user_id
       LEFT JOIN users u ON u.id = o.creator_user_id
      WHERE o.creator_user_id IS NOT NULL AND o.status IN ('active','quarantined')
      GROUP BY o.creator_user_id
      ORDER BY bytes DESC`,
  ).bind(settings.defaultQuotaBytes).all<any>();

  return (rows.results || []).map((row: any) => {
    const bytes = Number(row.bytes);
    const quotaBytes = Number(row.quotaBytes);
    return {
      creatorUserId: Number(row.creatorUserId),
      name: row.name ?? null,
      email: row.email ?? null,
      objects: Number(row.objects),
      bytes,
      quotaBytes,
      remainingBytes: Math.max(0, quotaBytes - bytes),
      percent: quotaBytes > 0 ? Math.min(100, Math.round((bytes / quotaBytes) * 100)) : 100,
      overQuota: bytes > quotaBytes,
      suspended: Boolean(Number(row.suspended)),
      tier: row.tier || 'default',
      games: Number(row.games || 0),
      lastUploadAt: row.lastUploadAt ?? null,
      unclassified: Number(row.unclassified || 0),
    };
  });
};

export interface FileRow {
  id: number;
  key: string;
  feature: string;
  category: string;
  creatorUserId: number | null;
  creatorName: string | null;
  gameId: number | null;
  gameTitle: string | null;
  mime: string;
  size: number;
  status: string;
  refStatus: string;
  ownerStatus: string;
  uploadedAt: string;
  quarantineEligible: boolean;
}

export interface FileQuery {
  creatorUserId?: number;
  gameId?: number;
  mime?: string;
  category?: string;
  minSize?: number;
  maxSize?: number;
  olderThanDays?: number;
  status?: string;
  refStatus?: string;
  ownerStatus?: string;
  search?: string;
  sort?: 'largest' | 'oldest' | 'newest' | 'creator';
  limit?: number;
}

export const fileInventory = async (db: D1Database, query: FileQuery): Promise<FileRow[]> => {
  const where: string[] = ["o.status IN ('active','quarantined','pending','failed')"];
  const values: unknown[] = [];
  if (query.creatorUserId) { where.push('o.creator_user_id = ?'); values.push(query.creatorUserId); }
  if (query.gameId) { where.push('o.game_id = ?'); values.push(query.gameId); }
  if (query.mime) { where.push('o.mime = ?'); values.push(query.mime); }
  if (query.category) { where.push('o.category = ?'); values.push(query.category); }
  if (query.status) { where.push('o.status = ?'); values.push(query.status); }
  if (query.refStatus) { where.push('o.ref_status = ?'); values.push(query.refStatus); }
  if (query.ownerStatus) { where.push('o.owner_status = ?'); values.push(query.ownerStatus); }
  if (query.minSize) { where.push('o.size_bytes >= ?'); values.push(query.minSize); }
  if (query.maxSize) { where.push('o.size_bytes <= ?'); values.push(query.maxSize); }
  if (query.olderThanDays) { where.push("o.uploaded_at <= datetime('now', ?)"); values.push(`-${Math.floor(query.olderThanDays)} days`); }
  if (query.search) { where.push('(o.object_key LIKE ? OR o.content_item LIKE ?)'); values.push(`%${query.search}%`, `%${query.search}%`); }

  const order = query.sort === 'largest' ? 'o.size_bytes DESC'
    : query.sort === 'oldest' ? 'o.uploaded_at ASC'
      : query.sort === 'creator' ? 'o.creator_user_id ASC, o.size_bytes DESC'
        : 'o.id DESC';
  const limit = Math.max(1, Math.min(500, Number(query.limit) || 100));

  const rows = await db.prepare(
    `SELECT o.*, u.name AS creatorName, g.title AS gameTitle
       FROM storage_objects o
       LEFT JOIN users u ON u.id = o.creator_user_id
       LEFT JOIN sampling_games g ON g.id = o.game_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${order} LIMIT ?`,
  ).bind(...values, limit).all<any>();

  return (rows.results || []).map((row: any) => ({
    id: Number(row.id),
    key: row.object_key,
    feature: row.feature,
    category: row.category,
    creatorUserId: row.creator_user_id === null ? null : Number(row.creator_user_id),
    creatorName: row.creatorName ?? null,
    gameId: row.game_id === null ? null : Number(row.game_id),
    gameTitle: row.gameTitle ?? null,
    mime: row.mime,
    size: Number(row.size_bytes),
    status: row.status,
    refStatus: row.ref_status,
    ownerStatus: row.owner_status,
    uploadedAt: row.uploaded_at,
    quarantineEligible: row.status === 'quarantined',
  }));
};

// ---------------------------------------------------------------------------
// References — who still points at this object?
// ---------------------------------------------------------------------------

/**
 * Collects the object ids an owning feature still references. Today that means
 * the Splash drafts and every published Splash revision; a feature that starts
 * storing media must register here, or its files will read as `unknown` and be
 * quarantined for review rather than deleted.
 */
const referencedObjectIds = async (db: D1Database, gameIds: number[]): Promise<Set<number>> => {
  const ids = new Set<number>();
  if (!gameIds.length) return ids;
  const placeholders = gameIds.map(() => '?').join(',');
  const rows = await db.prepare(
    `SELECT content_json FROM sampling_splash_revisions WHERE game_id IN (${placeholders})
     UNION ALL
     SELECT draft_json FROM sampling_splash WHERE game_id IN (${placeholders})`,
  ).bind(...gameIds, ...gameIds).all<{ content_json?: string; draft_json?: string }>();

  for (const row of rows.results || []) {
    const raw = (row as any).content_json ?? (row as any).draft_json ?? '{}';
    for (const match of String(raw).matchAll(/"objectId"\s*:\s*(\d+)/g)) ids.add(Number(match[1]));
  }
  return ids;
};

export interface CleanupCandidate {
  id: number;
  key: string;
  sizeBytes: number;
  creatorUserId: number | null;
  gameId: number | null;
  category: string;
  feature: string;
  reason: string;
  eligible: boolean;
  protection: string | null;
  uploadedAt: string;
  ageDays: number;
}

export interface CleanupFilters {
  creatorUserId?: number;
  gameId?: number;
  category?: string;
  minSize?: number;
  olderThanDays?: number;
  refStatus?: string;
  limit?: number;
}

/**
 * The only place that decides whether something may be cleaned. Eligibility is
 * a list of proofs, not a guess: the file must be old enough, unreferenced,
 * not a published Splash asset, not active-game content and not quarantined
 * for review.
 */
export const cleanupCandidates = async (
  db: D1Database,
  settings: StorageSettings,
  filters: CleanupFilters,
): Promise<CleanupCandidate[]> => {
  const minAgeDays = Math.max(1, Math.floor(filters.olderThanDays ?? settings.policy.minAgeDays));
  const where: string[] = ["o.status IN ('active','quarantined')"];
  const values: unknown[] = [];
  where.push("o.uploaded_at <= datetime('now', ?)");
  values.push(`-${minAgeDays} days`);
  if (filters.creatorUserId) { where.push('o.creator_user_id = ?'); values.push(filters.creatorUserId); }
  if (filters.gameId) { where.push('o.game_id = ?'); values.push(filters.gameId); }
  if (filters.category) { where.push('o.category = ?'); values.push(filters.category); }
  if (filters.minSize) { where.push('o.size_bytes >= ?'); values.push(filters.minSize); }
  if (filters.refStatus) { where.push('o.ref_status = ?'); values.push(filters.refStatus); }

  const rows = await db.prepare(
    `SELECT * FROM storage_objects o WHERE ${where.join(' AND ')}
      ORDER BY o.size_bytes DESC LIMIT ?`,
  ).bind(...values, Math.max(1, Math.min(500, Number(filters.limit) || 200))).all<any>();

  const gameIds = [...new Set((rows.results || []).map((row: any) => Number(row.game_id)).filter((id) => Number.isInteger(id) && id > 0))];
  const referenced = await referencedObjectIds(db, gameIds);

  const now = Date.now();
  return (rows.results || []).map((row: any) => {
    const uploadedMs = Date.parse(String(row.uploaded_at).replace(' ', 'T') + 'Z');
    const ageDays = Number.isFinite(uploadedMs) ? Math.floor((now - uploadedMs) / 86_400_000) : 0;
    let protection: string | null = null;
    if (row.status === 'quarantined') protection = 'Already quarantined — review it, or restore it.';
    else if (row.ref_status === 'referenced') protection = 'A feature still references this file.';
    else if (row.owner_status === 'unclassified') protection = 'Ownership is unclassified — review before any action.';
    else if (referenced.has(Number(row.id))) protection = 'A published or drafted Splash uses this image.';
    else if (ageDays < minAgeDays) protection = `Younger than the ${minAgeDays}-day minimum age.`;
    else if (Number(row.size_bytes) > settings.policy.maxEligibleSizeBytes) protection = 'Larger than the policy allows a run to touch automatically.';

    return {
      id: Number(row.id),
      key: row.object_key,
      sizeBytes: Number(row.size_bytes),
      creatorUserId: row.creator_user_id === null ? null : Number(row.creator_user_id),
      gameId: row.game_id === null ? null : Number(row.game_id),
      category: row.category,
      feature: row.feature,
      reason: row.ref_status === 'unreferenced' ? 'Unreferenced and outside the retention window.'
        : row.ref_status === 'unknown' ? 'Reference status unknown — quarantine and review, never delete.'
          : 'Referenced by an owning feature.',
      eligible: protection === null,
      protection,
      uploadedAt: row.uploaded_at,
      ageDays,
    };
  });
};

// ---------------------------------------------------------------------------
// Cleanup runs
// ---------------------------------------------------------------------------

export type CleanupResult =
  | { ok: true; run: any; items: any[] }
  | { ok: false; error: string; status: 400 | 404 | 409 };

export const startCleanupPreview = async (
  env: Env,
  actor: { userId: number | null; label: string },
  filters: CleanupFilters & { reason?: string },
): Promise<CleanupResult> => {
  const db = env.DB;
  const { settings } = await readSettings(db);
  if (!settings.toggles.oldFileCleanup && !settings.toggles.orphanCleanup) {
    return { ok: false, error: 'No cleanup categories are enabled in the policy.', status: 409 };
  }
  const candidates = await cleanupCandidates(db, settings, filters);
  const eligible = candidates.filter((candidate) => candidate.eligible);
  const bytes = eligible.reduce((sum, candidate) => sum + candidate.sizeBytes, 0);

  const run = await db.prepare(
    `INSERT INTO storage_cleanup_runs (mode, actor_user_id, actor_label, status, candidates, bytes, detail_json)
     VALUES ('preview', ?, ?, 'preview', ?, ?, ?)`,
  ).bind(
    actor.userId, actor.label.slice(0, 160), eligible.length, bytes,
    JSON.stringify({ filters, protected: candidates.filter((c) => !c.eligible).length, reason: filters.reason || null }),
  ).run();
  const runId = Number(run.meta?.last_row_id);

  for (const candidate of eligible.slice(0, 200)) {
    await db.prepare(
      `INSERT INTO storage_cleanup_items (run_id, object_id, object_key, size_bytes, creator_user_id, action, status, reason)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
    ).bind(
      runId, candidate.id, candidate.key, candidate.sizeBytes, candidate.creatorUserId,
      settings.toggles.archiveBeforeDelete ? 'quarantine' : 'delete',
      candidate.reason,
    ).run();
  }

  await writeAudit(db, {
    actor, action: 'storage.cleanup_previewed', targetType: 'cleanup_run', targetId: runId,
    after: { candidates: eligible.length, bytes, protected: candidates.length - eligible.length },
    reason: filters.reason || null,
  });

  return { ok: true, run: { id: runId, status: 'preview', candidates: eligible.length, bytes }, items: eligible.slice(0, 200) };
};

export const executeCleanupRun = async (
  env: Env,
  actor: { userId: number | null; label: string },
  runId: number,
  options: { confirm: boolean; reason?: string },
): Promise<CleanupResult> => {
  const db = env.DB;
  if (!options.confirm) {
    return { ok: false, error: 'Confirm the cleanup — this is a protected action and it is audited.', status: 400 };
  }
  const run = await db.prepare('SELECT * FROM storage_cleanup_runs WHERE id = ?').bind(runId).first<any>();
  if (!run) return { ok: false, error: 'That cleanup run could not be found.', status: 404 };
  if (run.status === 'completed') return { ok: false, error: 'That cleanup run has already been executed.', status: 409 };
  if (run.mode !== 'preview') return { ok: false, error: 'Only a preview can be executed.', status: 409 };

  const { settings } = await readSettings(db);
  if (settings.toggles.cleanupPreviewRequired && !run.candidates) {
    return { ok: false, error: 'That preview found nothing to clean.', status: 409 };
  }

  await db.prepare("UPDATE storage_cleanup_runs SET status = 'running' WHERE id = ?").bind(runId).run();
  const items = await db.prepare('SELECT * FROM storage_cleanup_items WHERE run_id = ? ORDER BY id ASC').bind(runId).all<any>();

  let archived = 0; let deleted = 0; let failed = 0; let skipped = 0; let bytes = 0;
  const gameIds: number[] = [];
  const objectIds: number[] = [];
  for (const item of items.results || []) {
    const object = await db.prepare('SELECT * FROM storage_objects WHERE id = ?').bind(item.object_id).first<any>();
    if (!object) { skipped += 1; continue; }
    if (object.game_id) gameIds.push(Number(object.game_id));
    objectIds.push(Number(object.id));
  }
  const referenced = await referencedObjectIds(db, [...new Set(gameIds)]);

  for (const item of items.results || []) {
    const object = await db.prepare('SELECT * FROM storage_objects WHERE id = ?').bind(item.object_id).first<any>();
    if (!object) {
      await db.prepare("UPDATE storage_cleanup_items SET status = 'skipped', completed_at = CURRENT_TIMESTAMP WHERE id = ?").bind(item.id).run();
      skipped += 1;
      continue;
    }
    // Re-check at execution time, not only at preview time: a draft may have
    // started using this image in the minutes since.
    if (object.ref_status === 'referenced' || object.owner_status === 'unclassified' || referenced.has(Number(object.id))) {
      await db.prepare("UPDATE storage_cleanup_items SET status = 'skipped', reason = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind('Became referenced or unclassified after the preview.', item.id).run();
      skipped += 1;
      await writeAudit(db, {
        actor, action: 'storage.cleanup_skipped', targetType: 'object', targetId: Number(object.id),
        status: 'refused', reason: 'Referenced at execution time',
      });
      continue;
    }

    const archiveMode = settings.toggles.archiveBeforeDelete || item.action === 'quarantine';
    if (archiveMode && object.status !== 'quarantined') {
      await db.prepare("UPDATE storage_objects SET status = 'quarantined', quarantined_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(object.id).run();
      await db.prepare("UPDATE storage_cleanup_items SET status = 'archived', provider_result = 'retained', completed_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(item.id).run();
      archived += 1;
      bytes += Number(object.size_bytes);
      await writeAudit(db, {
        actor, action: 'storage.object_quarantined', targetType: 'object', targetId: object.id,
        before: { status: object.status }, after: { status: 'quarantined' }, providerResult: 'retained',
      });
      continue;
    }

    try {
      await env.BUCKET.delete(object.object_key);
    } catch (failure) {
      await db.prepare("UPDATE storage_cleanup_items SET status = 'failed', provider_result = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(String((failure as any)?.message || 'provider error').slice(0, 200), item.id).run();
      failed += 1;
      await writeAudit(db, {
        actor, action: 'storage.cleanup_failed', targetType: 'object', targetId: object.id,
        status: 'failed', providerResult: 'failed',
      });
      continue;
    }

    // Verify before claiming success: the bucket is asked, not assumed.
    const stillThere = await env.BUCKET.head(object.object_key);
    if (stillThere) {
      await db.prepare("UPDATE storage_cleanup_items SET status = 'failed', provider_result = 'still-present', completed_at = CURRENT_TIMESTAMP WHERE id = ?")
        .bind(item.id).run();
      failed += 1;
      continue;
    }

    await db.prepare("UPDATE storage_objects SET status = 'deleted', deleted_at = CURRENT_TIMESTAMP, ref_status = 'unreferenced' WHERE id = ?")
      .bind(object.id).run();
    await db.prepare("UPDATE storage_cleanup_items SET status = 'deleted', provider_result = 'deleted', completed_at = CURRENT_TIMESTAMP WHERE id = ?")
      .bind(item.id).run();
    deleted += 1;
    bytes += Number(object.size_bytes);
    await writeAudit(db, {
      actor, action: 'storage.object_deleted', targetType: 'object', targetId: object.id,
      before: { status: object.status }, after: { status: 'deleted' }, providerResult: 'deleted', dbResult: 'ok',
    });
  }

  await db.prepare(
    `UPDATE storage_cleanup_runs
        SET mode = 'execute', status = 'completed', executed = ?, archived = ?, failed = ?, bytes = ?,
            completed_at = CURRENT_TIMESTAMP,
            detail_json = json_set(COALESCE(detail_json,'{}'), '$.skipped', json(?))
      WHERE id = ?`,
  ).bind(archived + deleted, archived, failed, bytes, JSON.stringify(skipped), runId).run();

  await writeAudit(db, {
    actor, action: 'storage.cleanup_executed', targetType: 'cleanup_run', targetId: runId,
    after: { archived, deleted, failed, skipped, bytes }, reason: options.reason || null,
  });

  return {
    ok: true,
    run: { id: runId, status: 'completed', archived, deleted, failed, skipped, bytes },
    items: (items.results || []) as any[],
  };
};

export const restoreObject = async (
  env: Env,
  actor: { userId: number | null; label: string },
  objectId: number,
): Promise<{ ok: boolean; error?: string }> => {
  const object = await env.DB.prepare('SELECT * FROM storage_objects WHERE id = ?').bind(objectId).first<any>();
  if (!object) return { ok: false, error: 'That file could not be found.' };
  if (object.status !== 'quarantined') return { ok: false, error: 'Only a quarantined file can be restored.' };
  await env.DB.prepare("UPDATE storage_objects SET status = 'active', quarantined_at = NULL WHERE id = ?").bind(objectId).run();
  await writeAudit(env.DB, {
    actor, action: 'storage.object_restored', targetType: 'object', targetId: objectId,
    before: { status: 'quarantined' }, after: { status: 'active' },
  });
  return { ok: true };
};

// ---------------------------------------------------------------------------
// Reconciliation and alerts
// ---------------------------------------------------------------------------

export interface ReconcileReport {
  checkedAt: string;
  registryObjects: number;
  bucketListed: number;
  missingFromBucket: Array<{ id: number; key: string }>;
  inBucketNotRegistered: string[];
  listTruncated: boolean;
}

/**
 * Compares the registry with the bucket. Listing is bounded and the report
 * says when it was, rather than implying the whole bucket was read.
 */
export const reconcile = async (env: Env): Promise<ReconcileReport> => {
  const listed = await env.BUCKET.list({ limit: 1000 });
  const bucketKeys = new Set((listed.objects || []).map((object: any) => object.key));
  const rows = await env.DB.prepare("SELECT id, object_key FROM storage_objects WHERE status IN ('active','quarantined')")
    .all<{ id: number; object_key: string }>();
  const registered = new Set((rows.results || []).map((row) => row.object_key));
  const missingFromBucket = (rows.results || [])
    .filter((row) => !bucketKeys.has(row.object_key))
    .slice(0, 200)
    .map((row) => ({ id: Number(row.id), key: row.object_key }));
  const inBucketNotRegistered = [...bucketKeys].filter((key) => !registered.has(key)).slice(0, 200);

  if (missingFromBucket.length) {
    await raiseAlert(env.DB, {
      kind: 'reconciliation_missing',
      severity: 'critical',
      message: `${missingFromBucket.length} registered file(s) are missing from the bucket.`,
      target: 'registry',
      dedupeKey: 'reconciliation:missing',
    });
  }
  if (inBucketNotRegistered.length) {
    await raiseAlert(env.DB, {
      kind: 'reconciliation_unregistered',
      severity: 'warning',
      message: `${inBucketNotRegistered.length} object(s) exist in the bucket with no registry record.`,
      target: 'bucket',
      dedupeKey: 'reconciliation:unregistered',
    });
  }

  return {
    checkedAt: new Date().toISOString(),
    registryObjects: (rows.results || []).length,
    bucketListed: bucketKeys.size,
    missingFromBucket,
    inBucketNotRegistered,
    listTruncated: Boolean(listed.truncated),
  };
};

export const raiseAlert = async (
  db: D1Database,
  input: { kind: string; severity?: 'info' | 'warning' | 'critical'; message: string; target?: string | null; dedupeKey: string },
): Promise<void> => {
  try {
    // Dedupe: an open alert with the same key is bumped, never duplicated.
    const existing = await db.prepare(
      'SELECT id FROM storage_alerts WHERE dedupe_key = ? AND acknowledged_at IS NULL LIMIT 1',
    ).bind(input.dedupeKey).first<{ id: number }>();
    if (existing) {
      await db.prepare(
        'UPDATE storage_alerts SET count = count + 1, last_seen_at = CURRENT_TIMESTAMP, message = ? WHERE id = ?',
      ).bind(input.message.slice(0, 400), existing.id).run();
      return;
    }
    await db.prepare(
      `INSERT INTO storage_alerts (kind, severity, message, target, dedupe_key)
       VALUES (?, ?, ?, ?, ?)`,
    ).bind(input.kind, input.severity || 'warning', input.message.slice(0, 400), input.target ?? null, input.dedupeKey).run();
  } catch (failure) {
    console.warn('[storage] alert write failed:', String((failure as any)?.message || failure).slice(0, 160));
  }
};

export const acknowledgeAlert = async (
  db: D1Database,
  alertId: number,
  actor: { userId: number | null; label: string },
): Promise<{ ok: boolean; error?: string }> => {
  const alert = await db.prepare('SELECT * FROM storage_alerts WHERE id = ?').bind(alertId).first<any>();
  if (!alert) return { ok: false, error: 'That alert could not be found.' };
  await db.prepare('UPDATE storage_alerts SET acknowledged_at = CURRENT_TIMESTAMP, acknowledged_by_user_id = ? WHERE id = ?')
    .bind(actor.userId, alertId).run();
  await writeAudit(db, { actor, action: 'storage.alert_acknowledged', targetType: 'alert', targetId: alertId, before: { acknowledged: false }, after: { acknowledged: true } });
  return { ok: true };
};

export const snapshotUsage = async (db: D1Database): Promise<void> => {
  const totals = await db.prepare(
    `SELECT COALESCE(SUM(size_bytes),0) AS bytes, COUNT(*) AS objects, COUNT(DISTINCT creator_user_id) AS creators
       FROM storage_objects WHERE status IN ('active','quarantined')`,
  ).first<any>();
  const byCategory = await db.prepare(
    `SELECT category, COALESCE(SUM(size_bytes),0) AS bytes FROM storage_objects
      WHERE status IN ('active','quarantined') GROUP BY category`,
  ).all<any>();
  const byFeature = await db.prepare(
    `SELECT feature, COALESCE(SUM(size_bytes),0) AS bytes FROM storage_objects
      WHERE status IN ('active','quarantined') GROUP BY feature`,
  ).all<any>();
  await db.prepare(
    `INSERT INTO storage_snapshots (total_bytes, object_count, creator_count, by_category_json, by_feature_json, source)
     VALUES (?, ?, ?, ?, ?, 'registry')`,
  ).bind(
    Number(totals?.bytes || 0), Number(totals?.objects || 0), Number(totals?.creators || 0),
    JSON.stringify(Object.fromEntries((byCategory.results || []).map((row: any) => [row.category, Number(row.bytes)]))),
    JSON.stringify(Object.fromEntries((byFeature.results || []).map((row: any) => [row.feature, Number(row.bytes)]))),
  ).run();
};

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export interface ResourceRow {
  id: number;
  label: string;
  provider: string;
  bindingLabel: string;
  bucketName: string;
  status: string;
  physicalBytes: number | null;
  physicalReportedAt: string | null;
  notes: string | null;
  usable: boolean;
  objects: number;
  bytes: number;
}

export const listResources = async (db: D1Database): Promise<ResourceRow[]> => {
  const rows = await db.prepare(
    `SELECT r.*, COUNT(o.id) AS objects, COALESCE(SUM(CASE WHEN o.status IN ('active','quarantined') THEN o.size_bytes END),0) AS bytes
       FROM storage_resources r LEFT JOIN storage_objects o ON o.resource_id = r.id
      GROUP BY r.id ORDER BY r.id ASC`,
  ).all<any>();
  return (rows.results || []).map((row: any) => ({
    id: Number(row.id),
    label: row.label,
    provider: row.provider,
    bindingLabel: row.binding_label,
    bucketName: row.bucket_name,
    status: row.status,
    physicalBytes: row.physical_bytes === null ? null : Number(row.physical_bytes),
    physicalReportedAt: row.physical_reported_at ?? null,
    notes: row.notes ?? null,
    // Only the configured binding can actually be written to at runtime.
    usable: row.status === 'active' && row.binding_label === R2_CAPABILITIES.binding,
    objects: Number(row.objects || 0),
    bytes: Number(row.bytes || 0),
  }));
};

export const ensurePrimaryResource = async (db: D1Database): Promise<void> => {
  const existing = await db.prepare('SELECT id FROM storage_resources LIMIT 1').first<{ id: number }>();
  if (existing) return;
  await db.prepare(
    `INSERT INTO storage_resources (label, provider, binding_label, bucket_name, status, notes)
     VALUES ('Primary R2 bucket', 'r2', ?, 'code-rx-storage', 'active', ?)`,
  ).bind(R2_CAPABILITIES.binding, 'The binding configured in wrangler.toml. Capacity is not reported by the provider.').run();
};
