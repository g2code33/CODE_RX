/**
 * CodeRx Business Solutions — the catalogue schema.
 *
 * This is the DDL described in `SYSTEM_ARCHITECTURE.md` §3.2–§3.3, transcribed
 * rather than reinvented. Where the document gives a constraint, the constraint
 * is here as SQL, because a guarantee written as a comment is not a guarantee:
 *
 *   · `spec_origin CHECK(spec_origin='admin_authored')` is a database-level
 *     statement that no specification is machine-generated. The column has one
 *     legal value and a CHECK that enforces it. Writing anything else fails the
 *     insert.
 *   · `price_confirmed_at` is the only thing that makes a price public. A price
 *     without it is not a price the server will ever send.
 *   · the compatibility self-pairing CHECK is in the table, not in the evaluator,
 *     so a rule cannot be written that names a thing against itself.
 *
 * Everything is `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`, so
 * applying this twice is safe and reverting the code leaves the tables inert.
 * Nothing here drops or alters an existing table.
 *
 * The unit is `business`. It is a column value, not a separate database, so a
 * future "CodeRx Pharmacy" division is a row, not a migration.
 */

/** The single business unit that exists today. */
export const BUSINESS_UNIT_ID = 'business';

export const BUSINESS_SCHEMA = `
CREATE TABLE IF NOT EXISTS business_units (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  intro TEXT,
  status TEXT NOT NULL DEFAULT 'published',
  -- Phase 8: lifecycle, branding and the operational capability switches.
  --
  -- 'status' above was 'published' in Phases 1-7, which was a visibility flag rather
  -- than a lifecycle. Phase 8 introduces a real state machine (draft/active/paused/
  -- archived) in the 'lifecycle' column and leaves 'status' alone, because every Phase
  -- 4-7 query already reads it and a rename would mean touching code that is working.
  -- 'lifecycle' is therefore authoritative and 'status' is derived from it, kept in
  -- step by 'setModuleLifecycle'.
  lifecycle TEXT NOT NULL DEFAULT 'active',
  description TEXT,
  -- Branding and capabilities are JSON so a future switch needs no migration.
  -- 'parseCapabilities' normalises on read, so an unknown key is simply absent.
  branding_json TEXT,
  capabilities_json TEXT,
  -- Who created it, so "where did this module come from" has an answer.
  created_by INTEGER,
  -- Why it was last archived or paused. Kept on the unit rather than only in the audit
  -- log, so the management centre can explain an archived module without a join.
  lifecycle_note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Staff assignment is a grant row, so the per-module roster needs no new table: a
-- user's modules are the distinct unit_ids they hold a live grant for. This index makes
-- "which modules can this person see?" a single indexed read.
CREATE INDEX IF NOT EXISTS idx_business_grant_by_user
  ON business_staff_grants (user_id, revoked_at);

-- Suspension is a grant-level fact, not a user-level one: suspending somebody from one
-- module must not touch their access to another. 'suspended_at' on the grant does that,
-- and 'revoked_at' stays what it always was — removed, not paused.
CREATE TABLE IF NOT EXISTS business_staff_suspensions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  unit_id TEXT NOT NULL,
  reason TEXT,
  suspended_by INTEGER,
  suspended_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  lifted_at TEXT,
  lifted_by INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_suspension_live
  ON business_staff_suspensions (user_id, unit_id)
  WHERE lifted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_business_suspension_lookup
  ON business_staff_suspensions (unit_id, lifted_at);

-- Per-module record ownership for the operational tables Phase 8 introduces. Inventory
-- and sales records carry unit_id directly; child tables inherit scope through their
-- parent, which is stated in the Phase 8 document so the choice is auditable.
CREATE TABLE IF NOT EXISTS business_stock_items (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  product_public_id TEXT NOT NULL,
  sku TEXT,
  location TEXT,
  on_hand INTEGER NOT NULL DEFAULT 0,
  reorder_level INTEGER NOT NULL DEFAULT 0,
  updated_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_stock_unique
  ON business_stock_items (unit_id, product_public_id, location);

CREATE INDEX IF NOT EXISTS idx_business_stock_unit
  ON business_stock_items (unit_id, on_hand);

CREATE TABLE IF NOT EXISTS business_stock_movements (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  stock_item_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('receipt','issue','adjustment')),
  quantity INTEGER NOT NULL,
  reason TEXT,
  actor_user_id INTEGER,
  actor_label TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_stock_movement
  ON business_stock_movements (unit_id, stock_item_id, created_at);

CREATE TABLE IF NOT EXISTS business_categories (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  intro TEXT,
  -- Category-level education. Expanded from the booklet's short labels, and
  -- classified: 'verified_coderx' | 'verified_manufacturer' | 'educational' |
  -- 'unconfirmed'. The last one must never be rendered as fact.
  content_class TEXT NOT NULL DEFAULT 'verified_coderx',
  covers_json TEXT,
  audience_json TEXT,
  considerations_json TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, slug)
);

CREATE TABLE IF NOT EXISTS business_products (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  unit_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  sku TEXT,
  name TEXT NOT NULL,
  tagline TEXT,
  summary TEXT,
  description TEXT,
  -- Intended uses and who it is for. JSON arrays of strings; no spec claims.
  outcomes_json TEXT,
  audience_json TEXT,
  -- 'published' | 'draft' | 'retired'. Only 'published' is reachable publicly.
  status TEXT NOT NULL DEFAULT 'draft',
  media_kind TEXT NOT NULL DEFAULT 'gallery',
  primary_media_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  -- The Phase 1 guarantee. One legal value, enforced.
  spec_origin TEXT NOT NULL DEFAULT 'admin_authored'
    CHECK (spec_origin = 'admin_authored'),
  -- Verified specifications, keyed by the product *type* (see specKinds below),
  -- so software, printers, computers and accessories never share a shape.
  specs_json TEXT,
  features_json TEXT,
  -- Warranty and lead time are free text that is NULL until a human confirms
  -- them. The UI shows nothing at all when they are NULL.
  warranty_text TEXT,
  lead_time_text TEXT,
  source_reference TEXT,
  price_minor INTEGER,
  currency TEXT NOT NULL DEFAULT 'GHS',
  price_confirmed_at TEXT,
  price_confirmed_by TEXT,
  published_at TEXT,
  retired_at TEXT,
  created_by TEXT,
  updated_by TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, slug)
);

CREATE TABLE IF NOT EXISTS business_variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  sku TEXT,
  name TEXT NOT NULL,
  attributes_json TEXT,
  price_minor INTEGER,
  currency TEXT NOT NULL DEFAULT 'GHS',
  price_confirmed_at TEXT,
  status TEXT NOT NULL DEFAULT 'published',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS business_options (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  product_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'option'
    CHECK (kind IN ('option', 'accessory', 'consumable')),
  price_minor INTEGER,
  currency TEXT NOT NULL DEFAULT 'GHS',
  price_confirmed_at TEXT,
  status TEXT NOT NULL DEFAULT 'published',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS business_product_options (
  product_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  min_qty INTEGER NOT NULL DEFAULT 1,
  max_qty INTEGER,
  PRIMARY KEY (product_id, option_id)
);

CREATE TABLE IF NOT EXISTS business_configuration_steps (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  help_text TEXT,
  selection TEXT NOT NULL DEFAULT 'single'
    CHECK (selection IN ('single', 'multi')),
  required INTEGER NOT NULL DEFAULT 0,
  min_select INTEGER NOT NULL DEFAULT 1,
  max_select INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS business_step_options (
  step_id TEXT NOT NULL,
  option_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (step_id, option_id)
);

CREATE TABLE IF NOT EXISTS business_media (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'image'
    CHECK (kind IN ('image', 'model_still', 'video', 'doc')),
  r2_key TEXT NOT NULL,
  alt_text TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Ordered stills for drag-to-rotate. Loaded on demand, on a product page only.
CREATE TABLE IF NOT EXISTS business_media_frames (
  media_id TEXT NOT NULL,
  frame_index INTEGER NOT NULL,
  r2_key TEXT NOT NULL,
  PRIMARY KEY (media_id, frame_index)
);

CREATE TABLE IF NOT EXISTS business_compatibility_rules (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  unit_id TEXT NOT NULL,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('product', 'variant', 'option')),
  subject_id TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('product', 'variant', 'option')),
  target_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('confirmed', 'recommended', 'needs_verification')),
  caveat_text TEXT,
  basis TEXT NOT NULL
    CHECK (basis IN ('manufacturer_document', 'supplier_statement', 'internal_test', 'observed')),
  source_reference TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT,
  -- Expiry is evaluated on read. A lapsed rule is not deleted: it is evidence
  -- that we once confirmed this, and the UI says so.
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- No self-pairing: a thing is not compared with itself.
  CHECK (subject_type <> target_type OR subject_id <> target_id)
);

-- One rule per ordered pair, so resolution is deterministic.
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_compat_pair
  ON business_compatibility_rules (subject_type, subject_id, target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_business_compat_subject
  ON business_compatibility_rules (subject_type, subject_id);
CREATE INDEX IF NOT EXISTS idx_business_compat_target
  ON business_compatibility_rules (target_type, target_id);

CREATE INDEX IF NOT EXISTS idx_business_products_category
  ON business_products (unit_id, category_id, status, sort_order);
CREATE INDEX IF NOT EXISTS idx_business_products_public
  ON business_products (public_id, status);
CREATE INDEX IF NOT EXISTS idx_business_categories_unit
  ON business_categories (unit_id, status, sort_order);
CREATE INDEX IF NOT EXISTS idx_business_variants_product
  ON business_variants (product_id, status, sort_order);
CREATE INDEX IF NOT EXISTS idx_business_media_product
  ON business_media (product_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_business_option_links
  ON business_product_options (product_id);
CREATE INDEX IF NOT EXISTS idx_business_steps_product
  ON business_configuration_steps (product_id, sort_order);

-- ---------------------------------------------------------------------------
-- Selection sync (Phase 5)
-- ---------------------------------------------------------------------------
-- A customer's saved *selection*. It is deliberately not a request, not a
-- quotation and not an order:
--
--   · no price and no money column exists on it, so it cannot become a financial
--     record by accident
--   · lines_json holds opaque public ids plus quantities and choices — a plan,
--     never a snapshot of what anything costs
--   · ownership is user_id, and every route filters on it, so one account can
--     never read another's plan
--
-- The unique index on user_id is the whole concurrency story: one saved selection
-- per account, upserted. Two devices writing at once converge rather than fork,
-- which is what a customer expects from a saved list.
--
-- Note: no backticks in this comment block. The DDL is a template literal, so a
-- backtick here would end it.
CREATE TABLE IF NOT EXISTS business_selection_drafts (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  unit_id TEXT NOT NULL,
  lines_json TEXT NOT NULL,
  note TEXT,
  studio_json TEXT,
  -- Set when this draft was produced by merging a guest selection, so a support
  -- conversation can distinguish "saved here" from "merged from a device".
  merged_from_guest INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id)
);

CREATE INDEX IF NOT EXISTS idx_business_draft_user
  ON business_selection_drafts (user_id);

-- ===========================================================================
-- PHASE 6 — quotation requests, quotations and guest verification
-- ===========================================================================
--
-- Nothing here creates money. That is the point of the phase's financial
-- separation: an enquiry is not a quotation, a quotation is not a sale, and only a
-- payment is revenue. Consequently this block contains NO invoice table, NO payment
-- table and NO order table. A quotation that is accepted writes a *sale intent* row
-- and waits for a human; it does not become an invoice.
--
-- WARNING, inherited from the Phase 1 documents and learned the hard way in Phase 4:
-- this DDL is inside a JavaScript template literal, so a backtick or a bare double
-- quote inside it terminates the string and breaks schema boot for the WHOLE API on
-- every cold start. Comments here use single quotes only, and no semicolons appear
-- outside statement terminators.

-- The enquiry. It holds no money and no total: a request is intent, not a price.
--
-- reference is UNIQUE, which is the real guarantee behind the atomic sequence -- if
-- two concurrent submits ever collided, the second INSERT would fail rather than two
-- customers sharing a number.
CREATE TABLE IF NOT EXISTS business_requests (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  unit_id TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted','under_review','preparing_quotation','quotation_sent',
                      'awaiting_customer_response','accepted','declined','completed')),
  -- Contact details exactly as supplied, plus normalised forms for matching. The
  -- original is kept because a phone number that was reformatted is a phone number
  -- someone may fail to recognise.
  business_name TEXT NOT NULL,
  contact_person TEXT NOT NULL,
  whatsapp_number TEXT NOT NULL,
  telephone TEXT NOT NULL,
  email TEXT,
  whatsapp_normalized TEXT NOT NULL,
  telephone_normalized TEXT NOT NULL,
  business_type TEXT,
  -- The frozen submission: names, quantities, choices and confirmed-at-the-time
  -- prices. Later catalogue edits must never rewrite this.
  snapshot_json TEXT NOT NULL,
  special_requests TEXT,
  notes TEXT,
  -- Where the selection came from, for the record the brief asks for.
  source TEXT NOT NULL DEFAULT 'selection'
    CHECK (source IN ('selection','studio','mixed')),
  -- Duplicate-submit protection. A client that retries after a timeout sends the
  -- same key and receives the same reference rather than a second enquiry.
  idempotency_key TEXT,
  -- Link to a signed-in customer when there is one. Null for the normal case: a
  -- guest. Never required, never used to gate anything.
  user_id INTEGER,
  consent_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_request_idempotency
  ON business_requests (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_business_request_reference ON business_requests (reference);
CREATE INDEX IF NOT EXISTS idx_business_request_status ON business_requests (unit_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_business_request_phone ON business_requests (whatsapp_normalized);

-- Every status change, with who did it and why. Append-only by convention: rows are
-- never updated. 'actor' is staff, customer or system, and actor_user_id is null for
-- a guest.
CREATE TABLE IF NOT EXISTS business_request_status_history (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('staff','customer','system')),
  actor_user_id INTEGER,
  actor_label TEXT,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_request_history
  ON business_request_status_history (request_id, created_at);

-- A formal quotation. One request may have several quotations over time; one
-- quotation may have several versions (see business_quotation_versions).
--
-- Every money column is an INTEGER of minor units. There is no REAL anywhere in this
-- schema, deliberately: a float in a money column is a dispute waiting to happen.
--
-- totals are RECOMPUTED from the lines by the server on every write; these columns
-- exist so a document can be re-read without recomputation and so an issued
-- historical document is immutable.
CREATE TABLE IF NOT EXISTS business_quotations (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE,
  unit_id TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,
  request_id TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','issued','accepted','declined','expired','void','superseded')),
  currency TEXT NOT NULL DEFAULT 'GHS',
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  net_minor INTEGER NOT NULL DEFAULT 0,
  delivery_minor INTEGER NOT NULL DEFAULT 0,
  installation_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  tax_label TEXT,
  tax_rate_basis_points INTEGER,
  tax_mode TEXT CHECK (tax_mode IN ('exclusive','inclusive')),
  total_minor INTEGER NOT NULL DEFAULT 0,
  terms_text TEXT,
  notes TEXT,
  valid_until TEXT,
  prepared_by TEXT,
  prepared_by_user_id INTEGER,
  issued_at TEXT,
  issued_by_user_id INTEGER,
  accepted_at TEXT,
  accepted_name TEXT,
  declined_at TEXT,
  decline_reason TEXT,
  superseded_by_id TEXT,
  revision_reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_quote_request ON business_quotations (request_id);
CREATE INDEX IF NOT EXISTS idx_business_quote_reference ON business_quotations (reference);
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_quote_version
  ON business_quotations (request_id, version);

-- The lines. description_snapshot and unit_price_minor live on the line, not on the
-- product, because a quotation must remain readable after a product is renamed or
-- repriced. This is not denormalisation for speed; it is the document's integrity.
CREATE TABLE IF NOT EXISTS business_quotation_lines (
  id TEXT PRIMARY KEY,
  quotation_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  product_public_id TEXT,
  kind TEXT NOT NULL DEFAULT 'product' CHECK (kind IN ('product','service','package','charge')),
  description_snapshot TEXT NOT NULL,
  configuration_snapshot TEXT,
  qty INTEGER NOT NULL,
  unit_price_minor INTEGER NOT NULL,
  line_total_minor INTEGER NOT NULL,
  compatibility_state_snapshot TEXT,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_business_quote_lines
  ON business_quotation_lines (quotation_id, sort_order);

-- Every version of every quotation, kept forever. An issued quotation is never
-- overwritten: a revision creates a new version row and marks the old one superseded.
-- This table holds the immutable payload so an issued document can be reproduced
-- exactly as it was sent, even after the live tables move on.
CREATE TABLE IF NOT EXISTS business_quotation_versions (
  id TEXT PRIMARY KEY,
  quotation_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  reason TEXT,
  created_by_user_id INTEGER,
  created_by_label TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (quotation_id, version)
);

-- Guest access to a quotation. Modelled directly on client_links: the raw token is
-- 256 bits of randomness, exists only in the message sent to the customer, and is
-- stored here only as a hash. Expiring, usage-limited, revocable.
CREATE TABLE IF NOT EXISTS business_quote_tokens (
  id TEXT PRIMARY KEY,
  quotation_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp','email','link')),
  allow_view INTEGER NOT NULL DEFAULT 1,
  allow_download INTEGER NOT NULL DEFAULT 1,
  max_uses INTEGER NOT NULL DEFAULT 20,
  use_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by_user_id INTEGER
);

CREATE INDEX IF NOT EXISTS idx_business_quote_token_hash
  ON business_quote_tokens (token_hash);
CREATE INDEX IF NOT EXISTS idx_business_quote_token_quote
  ON business_quote_tokens (quotation_id);

-- One-time codes for guest tracking, and the tokens they earn.
--
-- code_hash is a domain-separated SHA-256, never the code. A six-digit code is
-- trivially brute-forced from a hash, which is exactly why the attempt counter and
-- the durable throttles exist -- the hash alone is not the protection.
CREATE TABLE IF NOT EXISTS business_quote_verifications (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp','email')),
  destination_hash TEXT NOT NULL,
  destination_hint TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','used','expired','locked','superseded')),
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_verification_request
  ON business_quote_verifications (request_id, created_at);

-- A verification token, issued once a code is accepted. Hashed at rest like the
-- quote token, expiring, revocable.
CREATE TABLE IF NOT EXISTS business_tracking_sessions (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ip_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_business_tracking_token
  ON business_tracking_sessions (token_hash);

-- Durable rate limiting, because the in-memory limiter is per-isolate.
-- One row per scope key, advanced by a single atomic UPSERT.
CREATE TABLE IF NOT EXISTS business_rate_limits (
  scope_key TEXT PRIMARY KEY,
  counter INTEGER NOT NULL DEFAULT 0,
  window_started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  locked_until TEXT
);

-- Reference numbering. One row per (unit, kind, year), advanced by a single atomic
-- statement. This table is the whole reason references cannot collide under
-- concurrency: there is no read-then-write anywhere in the allocation path.
--
-- PRIMARY KEY (unit_id, kind, year) is what makes the UPSERT in
-- shared/business/numbering.ts a single statement rather than a race.
CREATE TABLE IF NOT EXISTS business_sequences (
  unit_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  year INTEGER NOT NULL,
  next_value INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (unit_id, kind, year)
);

-- Staff authority. (user, unit, capability) is the atomic unit of authority, checked
-- by the isolate module on every admin handler. Revoked rather than deleted, so a
-- support question about who could do what last March has an answer.
CREATE TABLE IF NOT EXISTS business_staff_grants (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  unit_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  granted_by INTEGER,
  granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT,
  revoked_by INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_grant_unique
  ON business_staff_grants (user_id, unit_id, capability);
CREATE INDEX IF NOT EXISTS idx_business_grant_lookup
  ON business_staff_grants (user_id, unit_id, revoked_at);

-- Audit of every customer-side action that can change a commercial fact. Staff
-- actions also go to the platform audit_logs via audit(); this table exists because a
-- guest has no actor row there and the event still has to be recorded.
CREATE TABLE IF NOT EXISTS business_request_events (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('staff','customer','system')),
  actor_user_id INTEGER,
  ip_hash TEXT,
  detail_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_request_events
  ON business_request_events (request_id, created_at);

-- ===========================================================================
-- PHASE 7 -- administration, governance and audit
-- ===========================================================================
--
-- Everything below is additive. It exists because Phase 7 makes staff act on the
-- catalogue and on money, and none of the Phase 6 tables record *why* a price is
-- what it is, *who* is responsible for a request, or *what the row looked like
-- before someone changed it*. Those are the three questions an administrator asks
-- after something goes wrong, so they get storage rather than good intentions.

-- Internal notes on a request. Deliberately a separate table from
-- business_requests.notes: that column is the CUSTOMER's note and is shown on the
-- tracking page. An internal note must never be joined into a guest response, and
-- the surest way to guarantee that is to put it somewhere a guest query does not
-- look. A shared column with a boolean flag would be one forgotten WHERE clause
-- away from leaking a staff comment to a customer.
CREATE TABLE IF NOT EXISTS business_request_notes (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  body TEXT NOT NULL,
  author_user_id INTEGER,
  author_label TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_request_notes
  ON business_request_notes (request_id, created_at);

-- Who is working on a request. Assignment is an operational fact, not a permission:
-- being assigned a request grants nothing. It exists so "who is dealing with the Adom
-- Pharmacy quote?" has an answer that is not a group chat.
CREATE TABLE IF NOT EXISTS business_request_assignments (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  assigned_by_user_id INTEGER,
  assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  released_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_business_request_assignments
  ON business_request_assignments (request_id, released_at);

-- Every change to a public price, kept forever.
--
-- The product row holds the CURRENT price; this table holds every price it has ever
-- been. A price change without this is an unexplained number: the brief requires
-- previous value, new value, actor, timestamp and reason, and only the first of those
-- five survives on the product row itself.
--
-- previous_minor is nullable because the first price ever set has no predecessor --
-- and that is a different fact from "the previous price was zero", which is why it is
-- NULL rather than 0.
CREATE TABLE IF NOT EXISTS business_price_history (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  product_public_id TEXT NOT NULL,
  previous_minor INTEGER,
  new_minor INTEGER,
  currency TEXT NOT NULL DEFAULT 'GHS',
  reason TEXT NOT NULL,
  actor_user_id INTEGER,
  actor_label TEXT,
  action TEXT NOT NULL CHECK (action IN ('set','confirm','unconfirm','clear')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_price_history
  ON business_price_history (product_id, created_at);

-- Before/after snapshots for administrative edits.
--
-- Business users may read their own division's audit trail; nobody may edit it. The
-- platform audit_logs row records WHAT happened; this records WHAT CHANGED, which is
-- the part an investigation actually needs and the part a diff of two timestamps
-- cannot reconstruct.
CREATE TABLE IF NOT EXISTS business_change_log (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  entity_label TEXT,
  action TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  actor_user_id INTEGER,
  actor_label TEXT,
  capability TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_change_log_entity
  ON business_change_log (entity_type, entity_id, created_at);
CREATE INDEX IF NOT EXISTS idx_business_change_log_created
  ON business_change_log (created_at);

-- The named roles the brief lists, as data rather than as a switch statement.
--
-- A role is a bundle of capabilities. It is not a fourth authentication system: a
-- role resolves to rows in business_staff_grants, which is the single source of
-- truth for what an actor may do. Deleting a role leaves the grants it produced
-- alone, so revoking a role cannot silently widen anyone's access.
CREATE TABLE IF NOT EXISTS business_roles (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  key TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  capabilities_json TEXT NOT NULL DEFAULT '[]',
  is_system INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, key)
);

-- A staff member's role, and the grants it produced. applied_at is when the role
-- last wrote grants, so the UI can say "assigned Sales Manager" while the actual
-- authority remains the grant rows.
CREATE TABLE IF NOT EXISTS business_role_assignments (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  unit_id TEXT NOT NULL,
  role_key TEXT NOT NULL,
  assigned_by_user_id INTEGER,
  assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at TEXT,
  UNIQUE (user_id, unit_id, role_key)
);

CREATE INDEX IF NOT EXISTS idx_business_role_assignments
  ON business_role_assignments (user_id, unit_id, revoked_at);

-- Media, extended for Phase 7.
--
-- The Phase 6 table recorded a single R2 key per product image. Two things were
-- missing: the checksum, so an upload can be proven to be the file that was
-- validated rather than a later replacement under the same key; and the variant
-- bookkeeping the product pages need. A separate table keeps the existing rows
-- valid -- no ALTER, no backfill, no downtime.
CREATE TABLE IF NOT EXISTS business_media_assets (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('product','category','package','service')),
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'image' CHECK (kind IN ('image','sequence')),
  r2_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  checksum_sha256 TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  alt_text TEXT,
  caption TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_primary INTEGER NOT NULL DEFAULT 0,
  is_public INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  uploaded_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_media_assets_owner
  ON business_media_assets (owner_type, owner_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_business_media_assets_key
  ON business_media_assets (r2_key);

-- Catalogue publication state, one row per unit.
--
-- "Can the public see the catalogue?" is a switch that should be visible and
-- reversible, not an inference from whether any product happens to be published.
CREATE TABLE IF NOT EXISTS business_settings (
  unit_id TEXT NOT NULL,
  setting_key TEXT NOT NULL,
  setting_value TEXT,
  updated_by_user_id INTEGER,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (unit_id, setting_key)
);

-- A product's publication readiness, recorded at the moment somebody published it.
-- The brief forbids publishing unverified specifications, so the check is stored:
-- "this was published with 6 of 6 required fields and a confirmed price" is a fact
-- that survives later edits to the product.
CREATE TABLE IF NOT EXISTS business_publications (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('product','category','package','service')),
  entity_id TEXT NOT NULL,
  entity_label TEXT,
  action TEXT NOT NULL CHECK (action IN ('publish','unpublish','archive','restore')),
  checks_json TEXT,
  passed INTEGER NOT NULL DEFAULT 0,
  actor_user_id INTEGER,
  actor_label TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_publications_entity
  ON business_publications (entity_type, entity_id, created_at);

-- ===========================================================================
-- PHASE 9 — inventory, procurement, CRM, fulfilment and after-sales
--
-- Every table below carries 'unit_id' directly. Phase 8 explained why: the brief
-- requires explicit module ownership, and a scope that is only inherited through a
-- parent is a scope a reviewer has to trace rather than read.
--
-- Stock is never *stored* as a computed figure. 'on_hand' on the item row is a cache of
-- the movement ledger, updated in the same statement as the movement that changed it, so
-- the ledger remains the record of truth and a balance can always be rebuilt from it.
-- ===========================================================================

-- Where stock sits. A module may have one location or many; a warehouse and a shop
-- counter are both locations, and a transfer between them is a recorded movement rather
-- than an edit to two numbers.
CREATE TABLE IF NOT EXISTS business_stock_locations (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'store'
    CHECK (kind IN ('store','warehouse','van','supplier','damaged','quarantine')),
  address TEXT,
  is_default INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_business_location_unit
  ON business_stock_locations (unit_id, status);

-- Stock items are now per location. Phase 8 keyed them on (unit, product, location-name);
-- Phase 9 promotes the location to a row so it can be transferred between and reported on.
CREATE TABLE IF NOT EXISTS business_stock_levels (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  location_id TEXT NOT NULL,
  product_public_id TEXT NOT NULL,
  sku TEXT,
  on_hand INTEGER NOT NULL DEFAULT 0,
  reserved INTEGER NOT NULL DEFAULT 0,
  reorder_level INTEGER NOT NULL DEFAULT 0,
  updated_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, location_id, product_public_id)
);

CREATE INDEX IF NOT EXISTS idx_business_level_unit
  ON business_stock_levels (unit_id, product_public_id);
CREATE INDEX IF NOT EXISTS idx_business_level_low
  ON business_stock_levels (unit_id, on_hand, reorder_level);

-- The ledger. Append-only: no route updates or deletes a row here, because a stock
-- history that can be edited is not a stock history.
--
-- 'previous_on_hand' and 'resulting_on_hand' are stored rather than derived so an
-- auditor can see what the balance was at the moment of the movement without replaying
-- every row before it.
CREATE TABLE IF NOT EXISTS business_stock_ledger (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  level_id TEXT,
  location_id TEXT,
  product_public_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  delta INTEGER NOT NULL,
  previous_on_hand INTEGER,
  resulting_on_hand INTEGER,
  previous_reserved INTEGER,
  resulting_reserved INTEGER,
  reason TEXT,
  reference_type TEXT,
  reference_id TEXT,
  actor_user_id INTEGER,
  actor_label TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_ledger_product
  ON business_stock_ledger (unit_id, product_public_id, created_at);
CREATE INDEX IF NOT EXISTS idx_business_ledger_reference
  ON business_stock_ledger (unit_id, reference_type, reference_id);

-- Transfers. The UNIQUE reference is the second guard against double-counting: even if a
-- caller retried a dispatch, the constraint refuses a second transfer row for the same
-- reference.
CREATE TABLE IF NOT EXISTS business_stock_transfers (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  reference TEXT NOT NULL,
  product_public_id TEXT NOT NULL,
  from_location_id TEXT NOT NULL,
  to_location_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','dispatched','received','cancelled','rejected')),
  requested_by INTEGER,
  dispatched_by INTEGER,
  dispatched_at TEXT,
  received_by INTEGER,
  received_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, reference)
);

CREATE INDEX IF NOT EXISTS idx_business_transfer_unit
  ON business_stock_transfers (unit_id, status, created_at);

-- ---------------------------------------------------------------------------
-- Procurement
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS business_suppliers (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  trading_name TEXT,
  category TEXT,
  email TEXT,
  telephone TEXT,
  address TEXT,
  payment_terms TEXT,
  lead_time_days INTEGER,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','archived')),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, code)
);

CREATE INDEX IF NOT EXISTS idx_business_supplier_unit
  ON business_suppliers (unit_id, status, name);

-- A named person at a supplier. Separate from the supplier row so a business can have
-- several, and so one leaving does not require editing the company record.
CREATE TABLE IF NOT EXISTS business_supplier_contacts (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT,
  email TEXT,
  telephone TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_supplier_contact
  ON business_supplier_contacts (unit_id, supplier_id, status);

CREATE TABLE IF NOT EXISTS business_purchase_orders (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  public_id TEXT NOT NULL,
  reference TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','submitted','approved','partial','received','closed','cancelled')),
  currency TEXT NOT NULL DEFAULT 'GHS',
  -- The commitment in money. This is what was agreed, NOT what was paid: the brief is
  -- explicit that a purchase order is not an expense. Payments live elsewhere.
  committed_minor INTEGER NOT NULL DEFAULT 0,
  expected_at TEXT,
  requested_by INTEGER,
  approved_by INTEGER,
  approved_at TEXT,
  cancellation_reason TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, reference)
);

CREATE INDEX IF NOT EXISTS idx_business_po_unit
  ON business_purchase_orders (unit_id, status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_po_public
  ON business_purchase_orders (public_id);

CREATE TABLE IF NOT EXISTS business_purchase_order_lines (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  purchase_order_id TEXT NOT NULL,
  product_public_id TEXT,
  description TEXT NOT NULL,
  quantity_ordered INTEGER NOT NULL,
  quantity_received INTEGER NOT NULL DEFAULT 0,
  unit_cost_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'GHS',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_po_line
  ON business_purchase_order_lines (unit_id, purchase_order_id);

-- Goods received. One row per delivery, not per line, because a delivery arrives as a
-- physical event and partial deliveries are the norm rather than the exception.
CREATE TABLE IF NOT EXISTS business_goods_receipts (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  purchase_order_id TEXT NOT NULL,
  location_id TEXT,
  reference TEXT,
  received_by INTEGER,
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  note TEXT,
  damaged_quantity INTEGER NOT NULL DEFAULT 0,
  UNIQUE (unit_id, reference)
);

CREATE INDEX IF NOT EXISTS idx_business_receipt_po
  ON business_goods_receipts (unit_id, purchase_order_id, received_at);

CREATE TABLE IF NOT EXISTS business_goods_receipt_lines (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  receipt_id TEXT NOT NULL,
  purchase_order_line_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  damaged_quantity INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_receipt_line
  ON business_goods_receipt_lines (unit_id, receipt_id);

-- ---------------------------------------------------------------------------
-- CRM
--
-- One profile per customer identity, shared across modules. The profile holds contact
-- details only; every history row that could leak one module's private work into another
-- carries its own 'unit_id' and is filtered by it.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS business_customers (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL,
  -- The module that first created the profile, kept for reporting only. Access is decided
  -- by grants and by per-module history rows, never by this column.
  origin_unit_id TEXT NOT NULL,
  -- Normalised match key: 'tel:0244123456' or 'mail:a@b.com'. NULL when the customer gave
  -- no usable contact detail, in which case no merge is ever attempted.
  identity_key TEXT,
  business_name TEXT NOT NULL,
  contact_person TEXT,
  telephone TEXT,
  telephone_normalized TEXT,
  email TEXT,
  address TEXT,
  category TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','archived')),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_customer_public
  ON business_customers (public_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_customer_identity
  ON business_customers (identity_key) WHERE identity_key IS NOT NULL;

-- A module's relationship with a shared customer. Two modules can both work with the same
-- pharmacy; each gets its own row here, and the profile above stays single.
CREATE TABLE IF NOT EXISTS business_customer_modules (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  account_ref TEXT,
  first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_activity_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, customer_id)
);

CREATE INDEX IF NOT EXISTS idx_business_customer_module
  ON business_customer_modules (unit_id, customer_id);

-- Internal notes are scoped to a module and never returned to a customer.
CREATE TABLE IF NOT EXISTS business_customer_notes (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  body TEXT NOT NULL,
  author_user_id INTEGER,
  author_label TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_customer_note
  ON business_customer_notes (unit_id, customer_id, created_at);

-- Communication records: what was said, to whom, when. Recorded by a person; nothing in
-- this phase sends anything automatically.
CREATE TABLE IF NOT EXISTS business_customer_communications (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('call','email','whatsapp','sms','visit','letter','other')),
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  summary TEXT NOT NULL,
  detail TEXT,
  occurred_at TEXT NOT NULL,
  recorded_by INTEGER,
  recorded_by_label TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_communication
  ON business_customer_communications (unit_id, customer_id, occurred_at);

CREATE TABLE IF NOT EXISTS business_followups (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'general'
    CHECK (kind IN ('general','quotation','order','support','renewal')),
  subject TEXT NOT NULL,
  detail TEXT,
  due_date TEXT NOT NULL,
  assigned_to INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','cancelled')),
  completed_at TEXT,
  completed_by INTEGER,
  outcome TEXT,
  -- Explicit: this phase has no automated sending, so a reminder is for a person.
  delivery_mode TEXT NOT NULL DEFAULT 'manual',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_followup_due
  ON business_followups (unit_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_business_followup_assignee
  ON business_followups (unit_id, assigned_to, status);

-- Sales opportunities and complaints share a shape, so they share a table with a kind.
CREATE TABLE IF NOT EXISTS business_opportunities (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  stage TEXT NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new','qualified','proposed','won','lost','deferred')),
  estimated_minor INTEGER,
  currency TEXT NOT NULL DEFAULT 'GHS',
  owner_user_id INTEGER,
  expected_close_date TEXT,
  lost_reason TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_opportunity
  ON business_opportunities (unit_id, customer_id, stage);

-- ---------------------------------------------------------------------------
-- Fulfilment: order → delivery / installation → completion
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS business_orders (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  public_id TEXT NOT NULL,
  reference TEXT NOT NULL,
  -- The accepted quotation this order came from, and the exact version accepted. Stored
  -- as a version number rather than a pointer so a later revision cannot retroactively
  -- change what the customer agreed to.
  quotation_id TEXT NOT NULL,
  quotation_version INTEGER NOT NULL,
  customer_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','allocated','scheduled','in_progress','fulfilled','cancelled')),
  currency TEXT NOT NULL DEFAULT 'GHS',
  total_minor INTEGER NOT NULL DEFAULT 0,
  -- Set only when the order is fulfilled. NULL means "not a sale yet", which is the
  -- distinction the brief requires be visible in the data.
  fulfilled_at TEXT,
  fulfilled_by INTEGER,
  cancellation_reason TEXT,
  notes TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, reference),
  -- One order per accepted quotation. Accepting the same quotation twice cannot create
  -- two orders, because the reference derives from the quotation and this index refuses
  -- the duplicate.
  UNIQUE (unit_id, quotation_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_order_public
  ON business_orders (public_id);
CREATE INDEX IF NOT EXISTS idx_business_order_unit
  ON business_orders (unit_id, status, created_at);

CREATE TABLE IF NOT EXISTS business_order_lines (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  product_public_id TEXT,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_total_minor INTEGER NOT NULL DEFAULT 0,
  allocated_quantity INTEGER NOT NULL DEFAULT 0,
  short_quantity INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_order_line
  ON business_order_lines (unit_id, order_id);

CREATE TABLE IF NOT EXISTS business_schedules (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('delivery','installation')),
  scheduled_for TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','in_progress','completed','failed','cancelled')),
  assigned_to INTEGER,
  assigned_label TEXT,
  location_note TEXT,
  completion_notes TEXT,
  completed_at TEXT,
  completed_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_schedule_order
  ON business_schedules (unit_id, order_id, kind, status);

-- ---------------------------------------------------------------------------
-- After-sales
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS business_warranties (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  order_id TEXT,
  customer_id TEXT,
  product_public_id TEXT,
  term_text TEXT,
  starts_at TEXT,
  ends_at TEXT,
  -- Coverage is only reported once this is set. A proposed term is not a promise.
  confirmed_at TEXT,
  confirmed_by INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_warranty_unit
  ON business_warranties (unit_id, order_id, customer_id);

CREATE TABLE IF NOT EXISTS business_support_requests (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  public_id TEXT NOT NULL,
  reference TEXT NOT NULL,
  customer_id TEXT,
  order_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('question','complaint','return','repair','maintenance')),
  severity TEXT NOT NULL DEFAULT 'normal' CHECK (severity IN ('low','normal','high','critical')),
  subject TEXT NOT NULL,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','in_progress','awaiting_customer','resolved','closed')),
  assigned_to INTEGER,
  resolution TEXT,
  resolved_at TEXT,
  closed_at TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, reference)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_support_public
  ON business_support_requests (public_id);
CREATE INDEX IF NOT EXISTS idx_business_support_unit
  ON business_support_requests (unit_id, status, created_at);

-- The service history of a support case: every step, who did it, when.
CREATE TABLE IF NOT EXISTS business_support_events (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  support_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT,
  actor_user_id INTEGER,
  actor_label TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_support_event
  ON business_support_events (unit_id, support_id, created_at);

-- ---------------------------------------------------------------------------
-- Phase 10 — financial management
-- ---------------------------------------------------------------------------
-- Four tables, and the shape of each is an argument about what money is.
--
-- The single most important absence: **there is no balance column anywhere**.
-- Not on the invoice, not on the order, not in a summary table. The brief says
-- "do not store an independently editable outstanding amount that can drift away
-- from actual transactions", and the only way to be certain of that is to have
-- nowhere to put one. paid_minor and balance_minor in every response are
-- computed from business_payments at read time.
--
-- The second absence: **no profit column**. MASTER_BLUEPRINT.md §8.3 — a stored
-- profit becomes a lie the moment a cost changes. Profit is a query over these
-- tables, every time it is asked for.
--
-- The third: **no paid flag on an invoice**. "Is this paid?" is a question about
-- the payment rows, and a cached boolean is a second answer that can disagree with
-- the first. status records only what happened to the *document* (draft, issued,
-- void); whether it is settled is derived.

CREATE TABLE IF NOT EXISTS business_invoices (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  public_id TEXT NOT NULL UNIQUE,
  reference TEXT NOT NULL UNIQUE,
  -- The sale this invoice bills. Required: an invoice for nothing is a demand with
  -- no subject, and revenue recognition needs to know whether the work was done.
  order_id TEXT NOT NULL,
  customer_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'issued', 'void')),
  currency TEXT NOT NULL DEFAULT 'GHS'
    CHECK (currency IN ('GHS')),
  -- Every amount is integer minor units. A REAL column here would be the bug the
  -- whole money module exists to prevent.
  subtotal_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  net_minor INTEGER NOT NULL DEFAULT 0,
  -- Tax treatment, frozen onto the document at issue. Not read from configuration
  -- at report time: an invoice issued at 12.5 % must still read 12.5 % after the
  -- rate changes, because it is a document a customer has already seen.
  tax_mode TEXT NOT NULL DEFAULT 'none'
    CHECK (tax_mode IN ('none', 'exclusive', 'inclusive')),
  tax_label TEXT,
  tax_rate_basis_points INTEGER,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL DEFAULT 0,
  issue_date TEXT,
  due_date TEXT,
  -- The period the invoice relates to, for reporting. Distinct from the issue date:
  -- work done in October may be invoiced in November, and a P&L dated by issue
  -- would put it in the wrong month. Stated separately so the choice is explicit.
  period_start TEXT,
  period_end TEXT,
  notes TEXT,
  terms_text TEXT,
  -- Issue is an event with an actor and a time, recorded in one statement.
  issued_at TEXT,
  issued_by INTEGER,
  voided_at TEXT,
  voided_by INTEGER,
  void_reason TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- A taxed invoice must carry its rate, and an untaxed one must not. Enforced in
  -- the database so no code path can produce a document that says both.
  CHECK (
    (tax_mode = 'none' AND tax_rate_basis_points IS NULL AND tax_label IS NULL)
    OR (tax_mode IN ('exclusive', 'inclusive') AND tax_rate_basis_points > 0 AND tax_label IS NOT NULL)
  ),
  -- An issued invoice has an issue date; a draft has none. This is the constraint
  -- that makes "issued" mean something rather than being a label somebody set.
  CHECK (status = 'draft' OR issue_date IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_business_invoice_unit
  ON business_invoices (unit_id, issue_date);
CREATE INDEX IF NOT EXISTS idx_business_invoice_order
  ON business_invoices (unit_id, order_id);
CREATE INDEX IF NOT EXISTS idx_business_invoice_status
  ON business_invoices (unit_id, status, due_date);

-- Exactly one *live* invoice per order.
--
-- Not a plain UNIQUE constraint, because the brief says "preserve issued invoice
-- history" and a voided invoice must be able to sit beside its replacement. A
-- partial index enforces the rule that actually matters — a sale is not billed
-- twice at the same time — while leaving the historical record intact.
--
-- This is also the duplicate-counting guard for the consolidated view: two live
-- invoices against one order is the shape of a double-count, and the database
-- refuses to allow it rather than trusting a report to dedupe afterwards.
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_invoice_live_per_order
  ON business_invoices (unit_id, order_id)
  WHERE status <> 'void';

CREATE TABLE IF NOT EXISTS business_invoice_lines (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  -- Carried so a line can be costed without joining back through the invoice. The
  -- cost basis lookup is per product, and a missing product id means no basis.
  product_public_id TEXT,
  description TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  line_total_minor INTEGER NOT NULL DEFAULT 0,
  -- The cost of these units at the moment of sale, from the weighted average of
  -- what was actually paid to a supplier. NULL means "no cost basis exists" and is
  -- the value that makes a P&L withhold gross profit rather than claim 100 % margin.
  -- Deliberately nullable: a zero here would claim the goods were free.
  unit_cost_minor INTEGER,
  cost_source TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS idx_business_invoice_line
  ON business_invoice_lines (invoice_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_business_invoice_line_product
  ON business_invoice_lines (unit_id, product_public_id);

-- Payments: money actually received. Many per invoice, which is what makes partial
-- payment normal rather than an exception to be worked around.
CREATE TABLE IF NOT EXISTS business_payments (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  public_id TEXT NOT NULL UNIQUE,
  reference TEXT NOT NULL,
  invoice_id TEXT NOT NULL,
  customer_id TEXT,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'GHS'
    CHECK (currency IN ('GHS')),
  method TEXT NOT NULL
    CHECK (method IN ('cash', 'bank_transfer', 'mobile_money', 'cheque', 'card_terminal', 'credit_note', 'other')),
  -- The external identifier: a bank transaction number, a MoMo id, a cheque number.
  -- This is what makes a payment traceable to a statement, and what the duplicate
  -- check keys on. Cash legitimately has none.
  external_reference TEXT,
  -- Built only when an external reference exists. NULL otherwise, and SQLite allows
  -- many NULLs in a UNIQUE index — which is exactly the behaviour required: two cash
  -- payments of the same amount on the same day are both real and both recorded.
  identity_key TEXT,
  paid_on TEXT NOT NULL,
  notes TEXT,
  recorded_by INTEGER,
  -- A payment is never edited. A mistake is reversed by a second row, so the pair
  -- sums to zero and the history explains itself.
  reversed_at TEXT,
  reversed_by INTEGER,
  reverses_payment_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (amount_minor > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_business_payment_identity
  ON business_payments (unit_id, identity_key)
  WHERE identity_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_business_payment_invoice
  ON business_payments (unit_id, invoice_id, paid_on);
CREATE INDEX IF NOT EXISTS idx_business_payment_date
  ON business_payments (unit_id, paid_on);

-- Expense categories are per module rows rather than a fixed database CHECK, so a
-- module can add a category without a migration. The seeded set is the ten in
-- shared/business/finance.ts; is_custom marks the ones a module added.
CREATE TABLE IF NOT EXISTS business_expense_categories (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  label TEXT NOT NULL,
  is_custom INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (unit_id, slug)
);

CREATE TABLE IF NOT EXISTS business_expenses (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  public_id TEXT NOT NULL UNIQUE,
  reference TEXT NOT NULL,
  category_slug TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'GHS'
    CHECK (currency IN ('GHS')),
  -- The date the cost was incurred, which is the date a P&L uses. Not created_at:
  -- an October invoice for September's rent belongs in September.
  expense_date TEXT NOT NULL,
  supplier_id TEXT,
  supplier_name TEXT,
  -- Supporting documents. A storage key, never a URL the client can forge, and
  -- never required — refusing an expense for want of a receipt means expense
  -- records stop being kept, which is worse than an expense with no document.
  attachment_key TEXT,
  status TEXT NOT NULL DEFAULT 'recorded'
    CHECK (status IN ('recorded', 'approved', 'rejected', 'reversed')),
  approved_by INTEGER,
  approved_at TEXT,
  rejection_reason TEXT,
  -- A rejected or reversed expense stays in the table. The brief requires reversal
  -- over deletion, and a deleted expense is a cost that vanishes from history.
  reversed_by INTEGER,
  reversed_at TEXT,
  reverses_expense_id TEXT,
  notes TEXT,
  recorded_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (amount_minor > 0)
);

CREATE INDEX IF NOT EXISTS idx_business_expense_unit
  ON business_expenses (unit_id, expense_date);
CREATE INDEX IF NOT EXISTS idx_business_expense_category
  ON business_expenses (unit_id, category_slug, expense_date);

-- Product cost basis: deliberately NOT a view.
--
-- business_products has a price and no cost, and Phase 9 refused to invent one. The
-- honest basis is what was actually paid, so it is derived from *received* purchase order
-- lines — receipt, not order, because a commitment to buy is not yet a cost.
--
-- This was written as a view and then removed, for two reasons found by the schema-repair
-- suite. First, the view referenced gr.created_at, and business_goods_receipts has
-- received_at — so it was wrong, and SQLite does not validate a view until something
-- re-parses the schema, at which point an unrelated ALTER TABLE fails with
-- "error in view business_product_cost_basis: no such column". A dormant invalid view
-- turns every future migration into a crash landing. Second, nothing ever queried it:
-- finance.ts computes the weighted average in JavaScript via the pure weightedAverageCost,
-- and an issued invoice snapshots unit_cost_minor per line. A view would have been a
-- second, drifting source of truth for the same number.
--
-- So the cost basis is a query in code, for the same reason profit is a query: a cached
-- average becomes wrong the moment a delivery arrives.
-- Phase 1 (3D) — uploaded GLB product models.
--
-- A separate table from 'business_media_assets' on purpose. That table's 'kind'
-- CHECK admits only 'image' and 'sequence', and widening it would mean rewriting
-- the constraint that every product photograph depends on — for a feature that
-- has nothing in common with an image beyond "it is attached to a product". A
-- model has a glTF version, a triangle count, a node count and a self-contained
-- requirement; none of that belongs in a photograph's row.
--
-- Publication is deliberately the same *shape* as photographs ('status' +
-- 'is_public') so the founder has one mental model: a draft is private to staff,
-- a published row is what the showroom may fetch. Only one model per product may
-- be published at a time, enforced by a partial unique index rather than by
-- hoping the application remembers.
--

CREATE TABLE IF NOT EXISTS business_product_3d_models (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL,
  -- The catalogue product this model stands for. A 'public_id', not a row id,
  -- because that is the identifier every route, the showroom and the tests use.
  product_public_id TEXT NOT NULL,
  -- The name the operator uploaded, for a human to read. NEVER used to build a
  -- storage key: a filename is attacker-controlled (see mediaKey).
  original_filename TEXT NOT NULL,
  -- Server-generated, random, and the only thing that becomes a path.
  r2_key TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'model/gltf-binary',
  byte_size INTEGER NOT NULL,
  checksum_sha256 TEXT NOT NULL,
  -- What validation actually found in the bytes. Reported to the operator so
  -- "is this model usable" has an answer that is not a guess.
  gltf_version INTEGER NOT NULL,
  triangle_count INTEGER,
  node_count INTEGER,
  mesh_count INTEGER,
  material_count INTEGER,
  texture_count INTEGER,
  -- Summary of the scene's extent, in metres, as glTF declares it.
  extent_x REAL,
  extent_y REAL,
  extent_z REAL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  is_public INTEGER NOT NULL DEFAULT 0,
  -- Set when this row replaces an earlier one, so the history of a product's
  -- models is readable rather than only its current state.
  replaces_id TEXT,
  uploaded_by_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_business_3d_product
  ON business_product_3d_models (product_public_id, status);

CREATE INDEX IF NOT EXISTS idx_business_3d_key
  ON business_product_3d_models (r2_key);

-- One published model per product. A partial unique index is the guarantee; an
-- application-level check would be a race between two administrators publishing.
CREATE UNIQUE INDEX IF NOT EXISTS idx_business_3d_one_published
  ON business_product_3d_models (product_public_id)
  WHERE is_public = 1;
`.trim();

/**
 * The column set the API reads for a product, in one place.
 *
 * Selecting '*' would work, and would also mean that adding a column later
 * silently changes a public response. The columns a public endpoint may see are
 * named here, so `supplier_cost_minor` (or anything else internal added later)
 * can never arrive on a guest response by accident.
 */
export const PUBLIC_PRODUCT_COLUMNS = [
  'public_id', 'unit_id', 'category_id', 'slug', 'sku', 'name', 'tagline',
  'summary', 'description', 'outcomes_json', 'audience_json', 'status',
  'media_kind', 'primary_media_id', 'sort_order', 'specs_json', 'features_json',
  'warranty_text', 'lead_time_text', 'source_reference',
  'price_minor', 'currency', 'price_confirmed_at', 'published_at',
  'updated_at',
] as const;

/**
 * Product types, and the specification fields each one is allowed to carry.
 *
 * This is the answer to "do not force software, printers, computers and
 * accessories into the same specification structure". A printer is described by
 * print width and paper, a computer by what is inside it, software by what it
 * does and how many tills it covers. An empty field is absent — never 'null',
 * never a placeholder, never "TBC" rendered as a value.
 *
 * The lists are also the validation allow-list: a spec key that is not in its
 * type's list is rejected when an administrator writes it, so a typo becomes an
 * error rather than a spec nobody can source.
 */
export const SPEC_KINDS = {
  software: {
    label: 'Business software',
    fields: ['edition', 'modules', 'deployment', 'devicesIncluded', 'usersIncluded', 'supportIncluded'],
  },
  pos_device: {
    label: 'POS device',
    fields: ['screenSize', 'connectivity', 'interfaces', 'power', 'inBox'],
  },
  computer: {
    label: 'Computer',
    fields: ['processor', 'memory', 'storage', 'display', 'operatingSystem', 'interfaces', 'power'],
  },
  printer: {
    label: 'Printer',
    fields: ['printMethod', 'printWidth', 'paperType', 'speed', 'interfaces', 'power'],
  },
  consumable: {
    label: 'Consumable',
    fields: ['paperType', 'width', 'length', 'gsm', 'packSize', 'compatibilityText'],
  },
  network: {
    label: 'Networking',
    fields: ['ports', 'speed', 'standards', 'wireless', 'power'],
  },
  accessory: {
    label: 'Accessory',
    fields: ['capacity', 'length', 'interfaces', 'power', 'inBox'],
  },
  service: {
    label: 'Professional service',
    fields: ['includes', 'engagement', 'prerequisites'],
  },
} as const;

export type SpecKind = keyof typeof SPEC_KINDS;

/** The friendliest label for a spec key, used as the row label in a spec table. */
export const SPEC_FIELD_LABELS: Record<string, string> = {
  edition: 'Edition',
  modules: 'Modules included',
  deployment: 'Deployment',
  devicesIncluded: 'Devices included',
  usersIncluded: 'Users included',
  supportIncluded: 'Support included',
  screenSize: 'Screen size',
  connectivity: 'Connectivity',
  interfaces: 'Interfaces',
  power: 'Power',
  inBox: 'In the box',
  processor: 'Processor',
  memory: 'Memory',
  storage: 'Storage',
  display: 'Display',
  operatingSystem: 'Operating system',
  printMethod: 'Print method',
  printWidth: 'Print width',
  paperType: 'Paper type',
  speed: 'Print speed',
  paperLength: 'Roll length',
  width: 'Width',
  length: 'Length',
  gsm: 'Paper weight',
  packSize: 'Pack size',
  compatibilityText: 'Compatibility',
  ports: 'Ports',
  standards: 'Standards',
  wireless: 'Wireless',
  capacity: 'Capacity',
  engagement: 'How it is delivered',
  includes: 'What is included',
  prerequisites: 'What we need from you',
};

/** True when 'key' is a legal spec field for 'kind'. The write path uses this. */
export const isValidSpecField = (kind: string, key: string): boolean => {
  const entry = (SPEC_KINDS as Record<string, { fields: readonly string[] }>)[kind];
  if (!entry) return false;
  return entry.fields.includes(key);
};

/**
 * Columns Phase 8 adds to a table that already exists.
 *
 * 'CREATE TABLE IF NOT EXISTS' does nothing to a table that is already there, so a
 * database created in Phase 7 would keep a 'business_units' with no 'lifecycle' column
 * and every Phase 8 query would fail. SQLite has no 'ADD COLUMN IF NOT EXISTS', so the
 * statements below are issued one at a time inside a try/catch: the first run adds the
 * column, every later run gets "duplicate column name" and continues.
 *
 * That is the same posture the schema runner already takes for DDL, and it is why the
 * runner must never treat a failed statement as fatal.
 *
 * Kept separate from `BUSINESS_SCHEMA` rather than appended to it, because these are
 * upgrades to existing tables rather than new tables, and mixing the two makes the DDL
 * constant harder to read for what it is.
 */
export const BUSINESS_COLUMN_UPGRADES: string[] = [
  "ALTER TABLE business_units ADD COLUMN lifecycle TEXT NOT NULL DEFAULT 'active'",
  'ALTER TABLE business_units ADD COLUMN description TEXT',
  'ALTER TABLE business_units ADD COLUMN branding_json TEXT',
  'ALTER TABLE business_units ADD COLUMN capabilities_json TEXT',
  'ALTER TABLE business_units ADD COLUMN created_by INTEGER',
  'ALTER TABLE business_units ADD COLUMN lifecycle_note TEXT',
];

/**
 * Backfill: a Phase 7 unit was 'published' and is therefore 'active`; anything else was
 * hidden and is treated as `paused`, because guessing 'active' for a hidden unit would
 * put it on the public site.
 *
 * Runs after the column upgrade, and is idempotent because it only touches rows whose
 * lifecycle has not been set yet — a unit that has been through Phase 8 keeps whatever
 * state an administrator chose.
 */
export const BUSINESS_LIFECYCLE_BACKFILL = `
UPDATE business_units
   SET lifecycle = CASE WHEN status = 'published' THEN 'active' ELSE 'paused' END
 WHERE lifecycle IS NULL OR lifecycle = '';
`;
