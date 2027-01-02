/**
 * CODE Rx SOCIETY — central storage schema (M14).
 *
 * The platform already has one storage provider (Cloudflare R2, binding
 * `BUCKET`) and many features that write to it: Business documents, Client
 * delivery, Founder media, community images, and now SAMPLING Splash. What it
 * never had was a **registry**: nothing could answer "what is in the bucket,
 * who does it belong to, and is anything still using it?".
 *
 * These tables are that registry and the controls that sit on it. Everything is
 * additive, idempotent and prefixed `storage_` so it can never collide with a
 * feature table.
 *
 * The distinction the product depends on, kept strictly apart here:
 *
 *   storage_resources.physical_bytes   provider-reported capacity (NULL = the
 *                                      provider does not expose it)
 *   storage_settings.platform_allocation_bytes  what PHANTOM has decided the
 *                                      platform may use (a decision, not a disk)
 *   storage_quotas.quota_bytes         a creator's allowance
 *   SUM(storage_objects.size_bytes)    what is actually consumed
 */

export const STORAGE_SCHEMA = `
-- One row per physical container the platform may write to. Only resources
-- with a configured binding can actually be used by the Worker; the rest are
-- recorded so PHANTOM can see intent, health and history honestly.
CREATE TABLE IF NOT EXISTS storage_resources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'r2' CHECK (provider IN ('r2')),
  binding_label TEXT NOT NULL DEFAULT 'BUCKET',
  bucket_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  -- Provider-reported capacity in bytes. NULL means the provider does not
  -- expose one; it is never guessed and never inferred from usage.
  physical_bytes INTEGER,
  physical_reported_at DATETIME,
  notes TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- THE REGISTRY. Every object the platform owns through the central service has
-- exactly one row here, keyed by its object key.
CREATE TABLE IF NOT EXISTS storage_objects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  object_key TEXT NOT NULL UNIQUE,
  resource_id INTEGER,
  feature TEXT NOT NULL DEFAULT 'unknown',
  category TEXT NOT NULL DEFAULT 'unclassified',
  creator_user_id INTEGER,
  owner_status TEXT NOT NULL DEFAULT 'unclassified'
    CHECK (owner_status IN ('verified','unclassified')),
  game_id INTEGER,
  content_item TEXT,
  mime TEXT NOT NULL DEFAULT '',
  extension TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('pending','active','quarantined','deleted','failed')),
  -- Whether an owning feature still points at this object. 'unknown' is a
  -- first-class state: ambiguous means quarantine and review, never deletion.
  ref_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (ref_status IN ('referenced','unreferenced','unknown')),
  uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_verified_at DATETIME,
  quarantined_at DATETIME,
  deleted_at DATETIME,
  meta_json TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY(resource_id) REFERENCES storage_resources(id)
);

CREATE TABLE IF NOT EXISTS storage_quotas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  creator_user_id INTEGER NOT NULL UNIQUE,
  quota_bytes INTEGER NOT NULL DEFAULT 0,
  -- When 1 the creator may still see their files but cannot add new ones.
  uploads_suspended INTEGER NOT NULL DEFAULT 0,
  tier TEXT NOT NULL DEFAULT 'default',
  reason TEXT,
  updated_by_user_id INTEGER,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Exactly one row (id = 1). A policy document plus the operational toggles, so
-- PHANTOM can change behaviour without a deploy — and every change is audited.
CREATE TABLE IF NOT EXISTS storage_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL DEFAULT 1,
  platform_allocation_bytes INTEGER NOT NULL DEFAULT 10737418240,
  reserved_bytes INTEGER NOT NULL DEFAULT 536870912,
  default_quota_bytes INTEGER NOT NULL DEFAULT 268435456,
  max_file_bytes INTEGER NOT NULL DEFAULT 5242880,
  policy_json TEXT NOT NULL DEFAULT '{}',
  toggles_json TEXT NOT NULL DEFAULT '{}',
  updated_by_user_id INTEGER,
  updated_by_label TEXT NOT NULL DEFAULT '',
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS storage_cleanup_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mode TEXT NOT NULL CHECK (mode IN ('preview','execute')),
  actor_user_id INTEGER,
  actor_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'preview'
    CHECK (status IN ('preview','approved','running','completed','failed','cancelled')),
  candidates INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  executed INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME
);

CREATE TABLE IF NOT EXISTS storage_cleanup_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id INTEGER NOT NULL,
  object_id INTEGER,
  object_key TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  creator_user_id INTEGER,
  action TEXT NOT NULL DEFAULT 'archive' CHECK (action IN ('archive','delete','quarantine')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','archived','deleted','skipped','failed','restored')),
  reason TEXT NOT NULL DEFAULT '',
  provider_result TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME,
  FOREIGN KEY(run_id) REFERENCES storage_cleanup_runs(id)
);

CREATE TABLE IF NOT EXISTS storage_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('info','warning','critical')),
  message TEXT NOT NULL,
  target TEXT,
  dedupe_key TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  first_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  acknowledged_at DATETIME,
  acknowledged_by_user_id INTEGER
);

CREATE TABLE IF NOT EXISTS storage_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  actor_label TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT 'storage',
  target_id TEXT,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  provider_result TEXT,
  db_result TEXT,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','failed','refused')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Analytics start here. Nothing before the first capture is invented.
CREATE TABLE IF NOT EXISTS storage_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  captured_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  object_count INTEGER NOT NULL DEFAULT 0,
  creator_count INTEGER NOT NULL DEFAULT 0,
  by_category_json TEXT NOT NULL DEFAULT '{}',
  by_feature_json TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT 'registry'
);
`;

export const STORAGE_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_storage_object_creator ON storage_objects(creator_user_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_storage_object_game ON storage_objects(game_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_storage_object_status ON storage_objects(status, ref_status, id DESC);
CREATE INDEX IF NOT EXISTS idx_storage_object_size ON storage_objects(size_bytes DESC);
CREATE INDEX IF NOT EXISTS idx_storage_object_hash ON storage_objects(sha256);
CREATE INDEX IF NOT EXISTS idx_storage_cleanup_item_run ON storage_cleanup_items(run_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_storage_alert_open ON storage_alerts(acknowledged_at, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_storage_alert_dedupe ON storage_alerts(dedupe_key) WHERE acknowledged_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_storage_audit_created ON storage_audit(id DESC);
CREATE INDEX IF NOT EXISTS idx_storage_snapshot_at ON storage_snapshots(captured_at DESC);
`;
