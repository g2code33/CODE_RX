import {
  SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_NAME,
  SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_SQL,
  SOCIETY_PAYMENT_REQUIRED_TRIGGERS,
  SOCIETY_PAYMENT_TRIGGER_DEFINITIONS,
  normalizeSqliteTriggerDefinition,
} from './triggers';

/**
 * Society Payments additive D1 schema.
 *
 * This is deliberately separate from Business Solutions finance tables. The
 * application-wide schema runner may attempt these idempotent statements, but
 * payment operations must independently verify readiness before any access.
 */
export const SOCIETY_PAYMENT_SCHEMA_VERSION = 14;

export const SOCIETY_PAYMENT_SCHEMA = `
CREATE TABLE IF NOT EXISTS society_payment_scope_entities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_kind TEXT NOT NULL CHECK (entity_kind IN ('event','society_service')),
  public_ref TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_by_profile_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (created_by_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS society_payment_scope_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  registration_ref TEXT NOT NULL UNIQUE,
  scope_entity_id INTEGER NOT NULL,
  participant_kind TEXT NOT NULL CHECK (participant_kind IN ('member','cgm_student')),
  member_profile_id INTEGER,
  student_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  registration_basis TEXT NOT NULL CHECK (length(trim(registration_basis)) >= 5),
  added_by_profile_id INTEGER NOT NULL,
  added_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  removed_by_profile_id INTEGER,
  removed_at TEXT,
  removal_reason TEXT,
  FOREIGN KEY (scope_entity_id) REFERENCES society_payment_scope_entities(id) ON DELETE RESTRICT,
  FOREIGN KEY (member_profile_id) REFERENCES member_profiles(id) ON DELETE RESTRICT,
  FOREIGN KEY (student_id) REFERENCES cgm_students(id) ON DELETE RESTRICT,
  FOREIGN KEY (added_by_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (removed_by_profile_id) REFERENCES member_profiles(id),
  CHECK ((participant_kind = 'member' AND member_profile_id IS NOT NULL AND student_id IS NULL)
      OR (participant_kind = 'cgm_student' AND student_id IS NOT NULL AND member_profile_id IS NULL)),
  CHECK ((status = 'active' AND removed_at IS NULL AND removed_by_profile_id IS NULL)
      OR (status = 'inactive' AND removed_at IS NOT NULL AND removed_by_profile_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_event_participant_active_member
  ON society_payment_scope_participants(scope_entity_id, member_profile_id)
  WHERE status = 'active' AND participant_kind = 'member';
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_event_participant_active_student
  ON society_payment_scope_participants(scope_entity_id, student_id)
  WHERE status = 'active' AND participant_kind = 'cgm_student';
CREATE INDEX IF NOT EXISTS idx_sp_event_participant_lookup
  ON society_payment_scope_participants(scope_entity_id, participant_kind, status, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_event_participant_registration_ref
  ON society_payment_scope_participants(registration_ref);

CREATE TABLE IF NOT EXISTS society_payment_scopes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('society','class','group','activity_group','event','society_service')),
  class_id INTEGER,
  activity_id INTEGER,
  group_id INTEGER,
  source_class_id INTEGER,
  scope_entity_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','archived')),
  created_by_profile_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (class_id) REFERENCES cgm_classes(id) ON DELETE RESTRICT,
  FOREIGN KEY (activity_id) REFERENCES cgm_activities(id) ON DELETE RESTRICT,
  FOREIGN KEY (group_id) REFERENCES cgm_groups(id) ON DELETE RESTRICT,
  FOREIGN KEY (source_class_id) REFERENCES cgm_classes(id) ON DELETE RESTRICT,
  FOREIGN KEY (scope_entity_id) REFERENCES society_payment_scope_entities(id) ON DELETE RESTRICT,
  CHECK (
    (scope_kind = 'society' AND class_id IS NULL AND activity_id IS NULL AND group_id IS NULL AND source_class_id IS NULL AND scope_entity_id IS NULL)
    OR (scope_kind = 'class' AND class_id IS NOT NULL AND activity_id IS NULL AND group_id IS NULL AND source_class_id IS NULL AND scope_entity_id IS NULL)
    OR (scope_kind = 'group' AND class_id IS NULL AND activity_id IS NOT NULL AND group_id IS NOT NULL AND source_class_id IS NOT NULL AND scope_entity_id IS NULL)
    OR (scope_kind = 'activity_group' AND class_id IS NULL AND activity_id IS NOT NULL AND group_id IS NOT NULL AND source_class_id IS NOT NULL AND scope_entity_id IS NULL)
    OR (scope_kind IN ('event','society_service') AND class_id IS NULL AND activity_id IS NULL AND group_id IS NULL AND source_class_id IS NULL AND scope_entity_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_scope_society_singleton
  ON society_payment_scopes(scope_kind) WHERE scope_kind = 'society';
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_scope_class_owner
  ON society_payment_scopes(class_id) WHERE scope_kind = 'class';
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_scope_group_owner
  ON society_payment_scopes(group_id) WHERE scope_kind = 'group';
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_scope_activity_group_owner
  ON society_payment_scopes(activity_id, group_id, source_class_id) WHERE scope_kind = 'activity_group';
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_scope_entity_owner
  ON society_payment_scopes(scope_kind, scope_entity_id) WHERE scope_kind IN ('event','society_service');
CREATE INDEX IF NOT EXISTS idx_sp_scope_status_kind ON society_payment_scopes(status, scope_kind, id);

CREATE TABLE IF NOT EXISTS society_receiving_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  channel TEXT NOT NULL CHECK (channel IN ('mobile_money','bank_transfer')),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  display_name TEXT NOT NULL,
  provider_name TEXT NOT NULL,
  account_identifier_ciphertext TEXT NOT NULL,
  account_identifier_last4 TEXT,
  encryption_key_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active','inactive','deactivated')),
  created_by_profile_id INTEGER NOT NULL,
  updated_by_profile_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deactivated_at TEXT,
  FOREIGN KEY (created_by_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (updated_by_profile_id) REFERENCES member_profiles(id)
);
CREATE INDEX IF NOT EXISTS idx_sp_receiving_account_status ON society_receiving_accounts(status, channel, currency);

CREATE TABLE IF NOT EXISTS society_receiving_account_instructions (
  receiving_account_id INTEGER PRIMARY KEY,
  safe_instructions TEXT NOT NULL DEFAULT '',
  updated_by_profile_id INTEGER NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (receiving_account_id) REFERENCES society_receiving_accounts(id) ON DELETE RESTRICT,
  FOREIGN KEY (updated_by_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS society_scope_receiving_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  assignment_ref TEXT NOT NULL UNIQUE,
  scope_id INTEGER NOT NULL,
  receiving_account_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  assigned_by_profile_id INTEGER NOT NULL,
  assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_by_profile_id INTEGER,
  revoked_at TEXT,
  revocation_reason TEXT,
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT,
  FOREIGN KEY (receiving_account_id) REFERENCES society_receiving_accounts(id) ON DELETE RESTRICT,
  FOREIGN KEY (assigned_by_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (revoked_by_profile_id) REFERENCES member_profiles(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_scope_account_active
  ON society_scope_receiving_accounts(scope_id, receiving_account_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_sp_scope_account_list ON society_scope_receiving_accounts(scope_id, status, receiving_account_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_scope_account_assignment_ref ON society_scope_receiving_accounts(assignment_ref)
  WHERE assignment_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS society_payment_permissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_profile_id INTEGER NOT NULL,
  scope_id INTEGER NOT NULL,
  permission_key TEXT NOT NULL CHECK (permission_key IN (
    'payments.request.create',
    'payments.scope.collections.view',
    'payments.direct.review',
    'payments.receiving_account.select',
    'payments.reports.view',
    'payments.refund.request',
    'payments.receipt.evidence.view'
  )),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  granted_by_profile_id INTEGER NOT NULL,
  granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_by_profile_id INTEGER,
  revoked_at TEXT,
  reason TEXT,
  FOREIGN KEY (member_profile_id) REFERENCES member_profiles(id) ON DELETE RESTRICT,
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT,
  FOREIGN KEY (granted_by_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (revoked_by_profile_id) REFERENCES member_profiles(id),
  CHECK ((status = 'active' AND revoked_at IS NULL) OR (status = 'revoked' AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_permission_active_unique
  ON society_payment_permissions(member_profile_id, scope_id, permission_key) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_sp_permission_lookup
  ON society_payment_permissions(member_profile_id, scope_id, permission_key, status);

CREATE TABLE IF NOT EXISTS society_payment_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  scope_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  default_amount_minor INTEGER,
  fee_treatment TEXT NOT NULL CHECK (fee_treatment IN ('society_absorbs','payer_pays')),
  fee_quote_minor INTEGER,
  fee_quote_source TEXT,
  fee_quote_version TEXT,
  fee_quote_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','paused','closed','cancelled')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  due_at TEXT,
  created_by_profile_id INTEGER NOT NULL,
  published_at TEXT,
  closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_profile_id) REFERENCES member_profiles(id),
  CHECK (default_amount_minor IS NULL OR default_amount_minor > 0),
  CHECK (fee_quote_minor IS NULL OR fee_quote_minor >= 0),
  CHECK ((fee_quote_minor IS NULL AND fee_quote_source IS NULL AND fee_quote_version IS NULL AND fee_quote_at IS NULL)
      OR (fee_quote_minor IS NOT NULL AND fee_quote_source IS NOT NULL AND fee_quote_version IS NOT NULL AND fee_quote_at IS NOT NULL)),
  CHECK ((status = 'published' AND published_at IS NOT NULL) OR status <> 'published')
);
CREATE INDEX IF NOT EXISTS idx_sp_request_scope_status ON society_payment_requests(scope_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS society_payment_request_policies (
  request_id INTEGER PRIMARY KEY,
  purpose_key TEXT NOT NULL CHECK (purpose_key IN ('membership_fee','class_fee','group_contribution','event_competition','donation','sponsorship','society_service','other')),
  purpose_description TEXT NOT NULL DEFAULT '',
  approved_channels_json TEXT NOT NULL CHECK (json_valid(approved_channels_json)),
  eligible_payers_json TEXT NOT NULL CHECK (json_valid(eligible_payers_json)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (request_id) REFERENCES society_payment_requests(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_sp_request_policy_purpose ON society_payment_request_policies(purpose_key, request_id);

CREATE TABLE IF NOT EXISTS society_payment_obligations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  request_id INTEGER NOT NULL,
  scope_id INTEGER NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','cancelled')),
  due_at TEXT,
  destination_snapshot_json TEXT NOT NULL DEFAULT '{"version":1,"status":"legacy_unavailable","destinations":[],"requiresPhantomReview":true}' CHECK (json_valid(destination_snapshot_json)),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (request_id) REFERENCES society_payment_requests(id) ON DELETE RESTRICT,
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_sp_obligation_scope_status ON society_payment_obligations(scope_id, status, id);
CREATE INDEX IF NOT EXISTS idx_sp_obligation_request ON society_payment_obligations(request_id, status, id);

CREATE TABLE IF NOT EXISTS society_payment_legacy_destination_resolutions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  obligation_id INTEGER NOT NULL,
  resolution_version INTEGER NOT NULL CHECK (resolution_version > 0),
  decision TEXT NOT NULL CHECK (decision IN ('resolved','unresolved')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 20),
  destination_snapshot_json TEXT CHECK (destination_snapshot_json IS NULL OR json_valid(destination_snapshot_json)),
  evidence_refs_json TEXT NOT NULL CHECK (json_valid(evidence_refs_json) AND json_type(evidence_refs_json) = 'array'),
  resolved_by_profile_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (obligation_id) REFERENCES society_payment_obligations(id) ON DELETE RESTRICT,
  FOREIGN KEY (resolved_by_profile_id) REFERENCES member_profiles(id) ON DELETE RESTRICT,
  UNIQUE (obligation_id, resolution_version),
  CHECK ((decision = 'resolved' AND destination_snapshot_json IS NOT NULL AND json_array_length(evidence_refs_json) > 0)
      OR (decision = 'unresolved' AND destination_snapshot_json IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_legacy_resolution_once
  ON society_payment_legacy_destination_resolutions(obligation_id) WHERE decision = 'resolved';
CREATE INDEX IF NOT EXISTS idx_sp_legacy_resolution_latest
  ON society_payment_legacy_destination_resolutions(obligation_id, resolution_version DESC);

CREATE TABLE IF NOT EXISTS society_payment_obligation_payers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  obligation_id INTEGER NOT NULL,
  payer_kind TEXT NOT NULL CHECK (payer_kind IN ('member','cgm_student')),
  member_profile_id INTEGER,
  student_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (obligation_id) REFERENCES society_payment_obligations(id) ON DELETE RESTRICT,
  FOREIGN KEY (member_profile_id) REFERENCES member_profiles(id) ON DELETE RESTRICT,
  FOREIGN KEY (student_id) REFERENCES cgm_students(id) ON DELETE RESTRICT,
  CHECK ((payer_kind = 'member' AND member_profile_id IS NOT NULL AND student_id IS NULL)
      OR (payer_kind = 'cgm_student' AND student_id IS NOT NULL AND member_profile_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_obligation_payer_member
  ON society_payment_obligation_payers(obligation_id, member_profile_id) WHERE payer_kind = 'member';
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_obligation_payer_student
  ON society_payment_obligation_payers(obligation_id, student_id) WHERE payer_kind = 'cgm_student';
CREATE INDEX IF NOT EXISTS idx_sp_payer_member_lookup ON society_payment_obligation_payers(member_profile_id, obligation_id) WHERE payer_kind = 'member';
CREATE INDEX IF NOT EXISTS idx_sp_payer_student_lookup ON society_payment_obligation_payers(student_id, obligation_id) WHERE payer_kind = 'cgm_student';

CREATE TABLE IF NOT EXISTS society_payment_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  obligation_id INTEGER NOT NULL,
  payer_link_id INTEGER NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('mobile_money','bank_transfer','gateway')),
  status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created','pending','failed','expired','cancelled','reconciled')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  fee_minor INTEGER CHECK (fee_minor IS NULL OR fee_minor >= 0),
  fee_treatment TEXT NOT NULL CHECK (fee_treatment IN ('society_absorbs','payer_pays')),
  idempotency_key_hash TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  provider_name TEXT,
  provider_account_ref TEXT,
  provider_transaction_ref TEXT,
  destination_snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT,
  FOREIGN KEY (obligation_id) REFERENCES society_payment_obligations(id) ON DELETE RESTRICT,
  FOREIGN KEY (payer_link_id) REFERENCES society_payment_obligation_payers(id) ON DELETE RESTRICT,
  CHECK ((provider_transaction_ref IS NULL AND provider_name IS NULL) OR (provider_transaction_ref IS NOT NULL AND provider_name IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_sp_attempt_obligation_status ON society_payment_attempts(obligation_id, status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_attempt_idempotency ON society_payment_attempts(payer_link_id, idempotency_key_hash);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_attempt_provider_transaction
  ON society_payment_attempts(provider_name, provider_account_ref, provider_transaction_ref) WHERE provider_transaction_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS society_payment_initialization_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL,
  attempt_public_ref TEXT NOT NULL,
  original_attempt_reference TEXT NOT NULL,
  provider_transaction_reference TEXT NOT NULL,
  provider_transaction_id TEXT NOT NULL,
  provider_account_identity TEXT NOT NULL,
  provider_mode TEXT NOT NULL CHECK (provider_mode IN ('test','live')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  provider_status TEXT NOT NULL CHECK (provider_status IN ('pending','succeeded','failed')),
  evidence_source TEXT NOT NULL CHECK (evidence_source IN ('synthetic_mock','authenticated_provider')),
  evidence_nonce TEXT NOT NULL UNIQUE,
  evidence_digest TEXT NOT NULL UNIQUE,
  verified_at TEXT NOT NULL,
  recovery_claim_token TEXT NOT NULL,
  recovery_claim_generation INTEGER NOT NULL CHECK (recovery_claim_generation > 0),
  consumed_at TEXT,
  consumed_generation INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (attempt_id) REFERENCES society_payment_attempts(id) ON DELETE RESTRICT,
  UNIQUE (attempt_id, evidence_nonce),
  CHECK ((consumed_at IS NULL AND consumed_generation IS NULL)
    OR (consumed_at IS NOT NULL AND consumed_generation = recovery_claim_generation))
);
CREATE INDEX IF NOT EXISTS idx_sp_initialization_evidence_attempt ON society_payment_initialization_evidence(attempt_id, created_at DESC);

CREATE TABLE IF NOT EXISTS society_payment_obligation_reservations (
  obligation_id INTEGER PRIMARY KEY,
  attempt_public_ref TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('reserved','blocked_unknown','settled','released')),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  recovery_claim_token TEXT,
  recovery_claim_generation INTEGER NOT NULL DEFAULT 0 CHECK (recovery_claim_generation >= 0),
  FOREIGN KEY (obligation_id) REFERENCES society_payment_obligations(id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_sp_reservation_state ON society_payment_obligation_reservations(state, updated_at);

CREATE TABLE IF NOT EXISTS society_direct_payment_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  obligation_id INTEGER NOT NULL,
  payer_link_id INTEGER NOT NULL,
  scope_id INTEGER NOT NULL,
  receiving_account_id INTEGER NOT NULL,
  destination_snapshot_json TEXT NOT NULL,
  amount_claimed_minor INTEGER NOT NULL CHECK (amount_claimed_minor > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  channel TEXT NOT NULL CHECK (channel IN ('mobile_money','bank_transfer')),
  transaction_reference TEXT,
  normalized_reference TEXT,
  evidence_object_key TEXT,
  evidence_sha256 TEXT,
  evidence_content_type TEXT,
  evidence_size_bytes INTEGER CHECK (evidence_size_bytes IS NULL OR evidence_size_bytes >= 0),
  status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','verified','rejected','withdrawn')),
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reviewed_by_profile_id INTEGER,
  reviewed_at TEXT,
  review_reason TEXT,
  FOREIGN KEY (obligation_id) REFERENCES society_payment_obligations(id) ON DELETE RESTRICT,
  FOREIGN KEY (payer_link_id) REFERENCES society_payment_obligation_payers(id) ON DELETE RESTRICT,
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT,
  FOREIGN KEY (receiving_account_id) REFERENCES society_receiving_accounts(id) ON DELETE RESTRICT,
  FOREIGN KEY (reviewed_by_profile_id) REFERENCES member_profiles(id),
  CHECK ((status = 'pending_review' AND reviewed_by_profile_id IS NULL AND reviewed_at IS NULL)
      OR (status <> 'pending_review' AND reviewed_by_profile_id IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_sp_direct_scope_status ON society_direct_payment_submissions(scope_id, status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_sp_direct_payer ON society_direct_payment_submissions(payer_link_id, submitted_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_direct_evidence_key
  ON society_direct_payment_submissions(evidence_object_key) WHERE evidence_object_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_direct_verified_reference
  ON society_direct_payment_submissions(scope_id, receiving_account_id, normalized_reference)
  WHERE status = 'verified' AND normalized_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_direct_reference
  ON society_direct_payment_submissions(scope_id, receiving_account_id, normalized_reference)
  WHERE normalized_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_direct_reference_global
  ON society_direct_payment_submissions(receiving_account_id, normalized_reference)
  WHERE normalized_reference IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_direct_one_pending_per_payer
  ON society_direct_payment_submissions(obligation_id, payer_link_id)
  WHERE status = 'pending_review';

CREATE TABLE IF NOT EXISTS society_direct_payment_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id INTEGER NOT NULL UNIQUE,
  reviewer_profile_id INTEGER NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('verified','rejected')),
  actual_amount_minor INTEGER CHECK (actual_amount_minor IS NULL OR actual_amount_minor > 0),
  currency TEXT CHECK (currency IS NULL OR currency GLOB '[A-Z][A-Z][A-Z]'),
  actual_transaction_reference TEXT,
  normalized_reference TEXT,
  review_source TEXT NOT NULL CHECK (review_source IN ('bank_statement','mobile_money_statement','banking_app','not_verified')),
  reason TEXT NOT NULL DEFAULT '',
  reviewed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (submission_id) REFERENCES society_direct_payment_submissions(id) ON DELETE RESTRICT,
  FOREIGN KEY (reviewer_profile_id) REFERENCES member_profiles(id),
  CHECK ((outcome = 'verified' AND actual_amount_minor IS NOT NULL AND currency IS NOT NULL
      AND actual_transaction_reference IS NOT NULL AND normalized_reference IS NOT NULL AND review_source <> 'not_verified')
      OR outcome = 'rejected')
);
CREATE INDEX IF NOT EXISTS idx_sp_direct_reviews_reviewer ON society_direct_payment_reviews(reviewer_profile_id, reviewed_at DESC);

CREATE TABLE IF NOT EXISTS society_direct_payment_resubmissions (
  submission_id INTEGER PRIMARY KEY,
  previous_submission_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (submission_id) REFERENCES society_direct_payment_submissions(id) ON DELETE RESTRICT,
  FOREIGN KEY (previous_submission_id) REFERENCES society_direct_payment_submissions(id) ON DELETE RESTRICT,
  CHECK (submission_id > previous_submission_id)
);
CREATE INDEX IF NOT EXISTS idx_sp_direct_resubmission_parent ON society_direct_payment_resubmissions(previous_submission_id);

CREATE TABLE IF NOT EXISTS society_payment_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  obligation_id INTEGER NOT NULL,
  payer_link_id INTEGER NOT NULL,
  scope_id INTEGER NOT NULL,
  payment_attempt_id INTEGER UNIQUE,
  direct_submission_id INTEGER UNIQUE,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  fee_minor INTEGER CHECK (fee_minor IS NULL OR fee_minor >= 0),
  fee_treatment TEXT NOT NULL CHECK (fee_treatment IN ('society_absorbs','payer_pays')),
  channel TEXT NOT NULL CHECK (channel IN ('mobile_money','bank_transfer','gateway')),
  provider_name TEXT,
  provider_account_ref TEXT,
  provider_transaction_ref TEXT,
  receiving_account_id INTEGER,
  destination_snapshot_json TEXT NOT NULL,
  confirmation_source TEXT NOT NULL CHECK (confirmation_source IN ('direct_verified','provider_reconciled','manual_reconciled')),
  confirmed_by_profile_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending_confirmation' CHECK (status IN ('pending_confirmation','confirmed')),
  confirmed_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (obligation_id) REFERENCES society_payment_obligations(id) ON DELETE RESTRICT,
  FOREIGN KEY (payer_link_id) REFERENCES society_payment_obligation_payers(id) ON DELETE RESTRICT,
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT,
  FOREIGN KEY (payment_attempt_id) REFERENCES society_payment_attempts(id) ON DELETE RESTRICT,
  FOREIGN KEY (direct_submission_id) REFERENCES society_direct_payment_submissions(id) ON DELETE RESTRICT,
  FOREIGN KEY (receiving_account_id) REFERENCES society_receiving_accounts(id) ON DELETE RESTRICT,
  FOREIGN KEY (confirmed_by_profile_id) REFERENCES member_profiles(id),
  CHECK ((payment_attempt_id IS NULL) <> (direct_submission_id IS NULL)),
  CHECK ((status = 'pending_confirmation' AND confirmed_at IS NULL) OR (status = 'confirmed' AND confirmed_at IS NOT NULL)),
  CHECK (
    (confirmation_source = 'direct_verified' AND direct_submission_id IS NOT NULL AND payment_attempt_id IS NULL AND confirmed_by_profile_id IS NOT NULL)
    OR (confirmation_source = 'provider_reconciled' AND payment_attempt_id IS NOT NULL AND direct_submission_id IS NULL)
    OR (confirmation_source = 'manual_reconciled' AND confirmed_by_profile_id IS NOT NULL)
  ),
  CHECK ((provider_transaction_ref IS NULL AND provider_name IS NULL) OR (provider_transaction_ref IS NOT NULL AND provider_name IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_sp_payment_scope_confirmed ON society_payment_records(scope_id, status, confirmed_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_sp_payment_obligation ON society_payment_records(obligation_id, status, confirmed_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_payment_provider_identity
  ON society_payment_records(provider_name, provider_account_ref, provider_transaction_ref)
  WHERE provider_transaction_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS society_payment_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL UNIQUE,
  public_ref TEXT NOT NULL UNIQUE,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  generated_by_kind TEXT NOT NULL CHECK (generated_by_kind IN ('member','cgm_student')),
  generated_by_member_profile_id INTEGER,
  generated_by_student_id INTEGER,
  generated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (payment_id) REFERENCES society_payment_records(id) ON DELETE RESTRICT,
  FOREIGN KEY (generated_by_member_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (generated_by_student_id) REFERENCES cgm_students(id),
  CHECK ((generated_by_kind = 'member' AND generated_by_member_profile_id IS NOT NULL AND generated_by_student_id IS NULL)
      OR (generated_by_kind = 'cgm_student' AND generated_by_student_id IS NOT NULL AND generated_by_member_profile_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_sp_receipt_generated_at ON society_payment_receipts(generated_at DESC, id);

CREATE TABLE IF NOT EXISTS society_payment_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL,
  obligation_id INTEGER NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  allocation_kind TEXT NOT NULL DEFAULT 'settlement' CHECK (allocation_kind IN ('settlement','correction')),
  created_by_profile_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (payment_id) REFERENCES society_payment_records(id) ON DELETE RESTRICT,
  FOREIGN KEY (obligation_id) REFERENCES society_payment_obligations(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_profile_id) REFERENCES member_profiles(id)
);
CREATE INDEX IF NOT EXISTS idx_sp_allocation_obligation ON society_payment_allocations(obligation_id, currency, id);
CREATE INDEX IF NOT EXISTS idx_sp_allocation_payment ON society_payment_allocations(payment_id, id);

CREATE TABLE IF NOT EXISTS society_payment_refunds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  payment_id INTEGER NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]'),
  status TEXT NOT NULL DEFAULT 'pending_phantom_approval' CHECK (status IN ('pending_phantom_approval','approved_pending_execution','submitted','confirmed','rejected','failed')),
  requested_by_profile_id INTEGER NOT NULL,
  approved_by_profile_id INTEGER,
  approved_at TEXT,
  executed_by_profile_id INTEGER,
  executed_at TEXT,
  confirmed_at TEXT,
  provider_refund_ref TEXT,
  reason TEXT NOT NULL,
  outcome_note TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (payment_id) REFERENCES society_payment_records(id) ON DELETE RESTRICT,
  FOREIGN KEY (requested_by_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (approved_by_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (executed_by_profile_id) REFERENCES member_profiles(id),
  CHECK ((status IN ('pending_phantom_approval','rejected') AND approved_by_profile_id IS NULL AND approved_at IS NULL)
      OR status NOT IN ('pending_phantom_approval','rejected')),
  CHECK ((status = 'confirmed' AND confirmed_at IS NOT NULL) OR status <> 'confirmed')
);
CREATE INDEX IF NOT EXISTS idx_sp_refund_payment_status ON society_payment_refunds(payment_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_sp_refund_status ON society_payment_refunds(status, created_at);

CREATE TABLE IF NOT EXISTS society_payment_webhook_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_name TEXT NOT NULL,
  provider_account_ref TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  signature_verified INTEGER NOT NULL CHECK (signature_verified IN (0,1)),
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received','processing','processed','ignored','failed')),
  received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at TEXT,
  failure_code TEXT,
  UNIQUE (provider_name, provider_account_ref, provider_event_id)
);
CREATE INDEX IF NOT EXISTS idx_sp_webhook_processing ON society_payment_webhook_events(processing_status, received_at);

CREATE TABLE IF NOT EXISTS society_payment_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('member','cgm_student','system')),
  actor_member_profile_id INTEGER,
  actor_student_id INTEGER,
  action TEXT NOT NULL,
  scope_id INTEGER,
  record_type TEXT NOT NULL,
  record_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('allowed','denied','succeeded','failed')),
  reason_code TEXT,
  before_json TEXT,
  after_json TEXT,
  correlation_id TEXT,
  recovery_claim_token TEXT,
  recovery_claim_generation INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (actor_member_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (actor_student_id) REFERENCES cgm_students(id),
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT,
  CHECK ((actor_kind = 'member' AND actor_member_profile_id IS NOT NULL AND actor_student_id IS NULL)
      OR (actor_kind = 'cgm_student' AND actor_student_id IS NOT NULL AND actor_member_profile_id IS NULL)
      OR (actor_kind = 'system' AND actor_member_profile_id IS NULL AND actor_student_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_sp_audit_scope_time ON society_payment_audit(scope_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS idx_sp_audit_record ON society_payment_audit(record_type, record_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_legacy_resolution_audit_once
  ON society_payment_audit(action, record_id)
  WHERE record_type = 'payment_legacy_destination_resolution';

CREATE TABLE IF NOT EXISTS society_payment_reconciliations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  scope_id INTEGER,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('bank_statement','mobile_money_statement','provider_settlement','refund_confirmation','manual_review')),
  source_ref TEXT,
  source_sha256 TEXT,
  expected_amount_minor INTEGER CHECK (expected_amount_minor IS NULL OR expected_amount_minor >= 0),
  actual_amount_minor INTEGER CHECK (actual_amount_minor IS NULL OR actual_amount_minor >= 0),
  fee_amount_minor INTEGER CHECK (fee_amount_minor IS NULL OR fee_amount_minor >= 0),
  currency TEXT CHECK (currency IS NULL OR currency GLOB '[A-Z][A-Z][A-Z]'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','matched','discrepancy','resolved')),
  discrepancy_code TEXT,
  opened_by_profile_id INTEGER,
  resolved_by_profile_id INTEGER,
  resolution_note TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT,
  FOREIGN KEY (opened_by_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (resolved_by_profile_id) REFERENCES member_profiles(id)
);
CREATE INDEX IF NOT EXISTS idx_sp_reconciliation_scope_status ON society_payment_reconciliations(scope_id, status, created_at);

CREATE TABLE IF NOT EXISTS society_payment_idempotency (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('member','cgm_student')),
  actor_member_profile_id INTEGER,
  actor_student_id INTEGER,
  operation TEXT NOT NULL,
  scope_id INTEGER,
  idempotency_key_hash TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','failed')),
  response_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TEXT,
  FOREIGN KEY (actor_member_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (actor_student_id) REFERENCES cgm_students(id),
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT,
  CHECK ((actor_kind = 'member' AND actor_member_profile_id IS NOT NULL AND actor_student_id IS NULL)
      OR (actor_kind = 'cgm_student' AND actor_student_id IS NOT NULL AND actor_member_profile_id IS NULL)),
  CHECK ((status = 'completed' AND response_json IS NOT NULL AND completed_at IS NOT NULL) OR status <> 'completed')
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_idempotency_member
  ON society_payment_idempotency(actor_member_profile_id, operation, idempotency_key_hash) WHERE actor_kind = 'member';
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_idempotency_student
  ON society_payment_idempotency(actor_student_id, operation, idempotency_key_hash) WHERE actor_kind = 'cgm_student';
CREATE INDEX IF NOT EXISTS idx_sp_idempotency_pending ON society_payment_idempotency(status, created_at);

CREATE TABLE IF NOT EXISTS society_payment_schema_version (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL CHECK (version > 0),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- The restore epoch is compared with an independently retained Worker binding.
-- Missing or stale epochs fail closed for new gateway initialization.
CREATE TABLE IF NOT EXISTS society_payment_restore_barrier (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  epoch INTEGER NOT NULL CHECK (epoch >= 0),
  state TEXT NOT NULL CHECK (state IN ('blocked','cleared')),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT OR IGNORE INTO society_payment_restore_barrier (id, epoch, state) VALUES (1, 0, 'blocked');

-- Provider profiles are metadata only. Credentials live in explicitly
-- configured encrypted runtime bindings and are never stored in D1.
CREATE TABLE IF NOT EXISTS society_payment_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_ref TEXT NOT NULL UNIQUE,
  provider_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','suspended','deactivated')),
  created_by_profile_id INTEGER NOT NULL,
  updated_by_profile_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deactivated_at TEXT,
  FOREIGN KEY (created_by_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (updated_by_profile_id) REFERENCES member_profiles(id)
);
CREATE INDEX IF NOT EXISTS idx_sp_profile_status ON society_payment_profiles(status, provider_key, id);

-- Config versions are append-only. A new test/live configuration never
-- rewrites the configuration snapshot used by an existing payment attempt.
CREATE TABLE IF NOT EXISTS society_payment_profile_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  config_version INTEGER NOT NULL CHECK (config_version > 0),
  mode TEXT NOT NULL CHECK (mode IN ('test','live')),
  secret_binding_ref TEXT NOT NULL,
  secret_binding_version TEXT NOT NULL DEFAULT 'v1',
  application_identity TEXT NOT NULL,
  currencies_json TEXT NOT NULL CHECK (json_valid(currencies_json)),
  channels_json TEXT NOT NULL CHECK (json_valid(channels_json)),
  capabilities_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(capabilities_json)),
  created_by_profile_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (profile_id) REFERENCES society_payment_profiles(id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by_profile_id) REFERENCES member_profiles(id),
  UNIQUE (profile_id, mode, config_version)
);
CREATE INDEX IF NOT EXISTS idx_sp_profile_config_lookup ON society_payment_profile_configs(profile_id, mode, config_version DESC);

-- One assignment authorizes one profile for one canonical scope/purpose.
CREATE TABLE IF NOT EXISTS society_payment_profile_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL,
  scope_id INTEGER NOT NULL,
  purpose_key TEXT NOT NULL CHECK (purpose_key IN ('membership_fee','class_fee','group_contribution','event_competition','donation','sponsorship','society_service','other')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  assigned_by_profile_id INTEGER NOT NULL,
  assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_by_profile_id INTEGER,
  revoked_at TEXT,
  reason TEXT,
  FOREIGN KEY (profile_id) REFERENCES society_payment_profiles(id) ON DELETE RESTRICT,
  FOREIGN KEY (scope_id) REFERENCES society_payment_scopes(id) ON DELETE RESTRICT,
  FOREIGN KEY (assigned_by_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY (revoked_by_profile_id) REFERENCES member_profiles(id),
  CHECK ((status = 'active' AND revoked_at IS NULL) OR (status = 'revoked' AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_profile_assignment_active
  ON society_payment_profile_assignments(profile_id, scope_id, purpose_key) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_sp_profile_assignment_scope
  ON society_payment_profile_assignments(scope_id, purpose_key, status, profile_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_attempt_profile_identity
  ON society_payment_attempts(merchant_profile_id, provider_transaction_ref)
  WHERE merchant_profile_id IS NOT NULL AND provider_transaction_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_payment_profile_identity
  ON society_payment_records(merchant_profile_id, provider_transaction_ref)
  WHERE merchant_profile_id IS NOT NULL AND provider_transaction_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sp_refund_profile_identity
  ON society_payment_refunds(merchant_profile_id, status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sp_webhook_profile_event
  ON society_payment_webhook_events(merchant_profile_id, provider_event_id)
  WHERE merchant_profile_id IS NOT NULL;
`;

/**
 * Additive columns for databases that already have the Milestone 3 tables.
 * Historical obligations intentionally receive the legacy_unavailable marker:
 * the former schema did not preserve assignment identity at obligation creation,
 * so guessing from today's active assignment would silently rewrite history.
 */
export const SOCIETY_PAYMENT_ADDITIVE_MIGRATIONS = [
  { table: 'society_payment_attempts', column: 'initialization_state', sql: "ALTER TABLE society_payment_attempts ADD COLUMN initialization_state TEXT NOT NULL DEFAULT 'outcome_unknown' CHECK (initialization_state IN ('prepared','submitting_claimed','outcome_unknown','pending_provider','verified','failed_terminal','manual_review'))" },
  { table: 'society_payment_attempts', column: 'recovery_claim_token', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN recovery_claim_token TEXT' },
  { table: 'society_payment_attempts', column: 'recovery_claim_expires_at', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN recovery_claim_expires_at TEXT' },
  { table: 'society_payment_attempts', column: 'initialization_recovery_code', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN initialization_recovery_code TEXT' },
  { table: 'society_payment_profile_configs', column: 'secret_binding_version', sql: "ALTER TABLE society_payment_profile_configs ADD COLUMN secret_binding_version TEXT NOT NULL DEFAULT 'v1'" },
  { table: 'society_payment_attempts', column: 'secret_binding_version_snapshot', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN secret_binding_version_snapshot TEXT' },
  { table: 'society_payment_attempts', column: 'provider_account_identity_snapshot', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN provider_account_identity_snapshot TEXT' },
  { table: 'society_payment_records', column: 'secret_binding_version_snapshot', sql: 'ALTER TABLE society_payment_records ADD COLUMN secret_binding_version_snapshot TEXT' },
  { table: 'society_payment_records', column: 'provider_account_identity_snapshot', sql: 'ALTER TABLE society_payment_records ADD COLUMN provider_account_identity_snapshot TEXT' },
  { table: 'society_payment_refunds', column: 'secret_binding_version_snapshot', sql: 'ALTER TABLE society_payment_refunds ADD COLUMN secret_binding_version_snapshot TEXT' },
  { table: 'society_payment_refunds', column: 'provider_account_identity_snapshot', sql: 'ALTER TABLE society_payment_refunds ADD COLUMN provider_account_identity_snapshot TEXT' },
  { table: 'society_payment_webhook_events', column: 'secret_binding_version_snapshot', sql: 'ALTER TABLE society_payment_webhook_events ADD COLUMN secret_binding_version_snapshot TEXT' },
  { table: 'society_payment_webhook_events', column: 'provider_account_identity_snapshot', sql: 'ALTER TABLE society_payment_webhook_events ADD COLUMN provider_account_identity_snapshot TEXT' },
  { table: 'society_payment_reconciliations', column: 'secret_binding_version_snapshot', sql: 'ALTER TABLE society_payment_reconciliations ADD COLUMN secret_binding_version_snapshot TEXT' },
  { table: 'society_payment_reconciliations', column: 'provider_account_identity_snapshot', sql: 'ALTER TABLE society_payment_reconciliations ADD COLUMN provider_account_identity_snapshot TEXT' },
  { table: 'society_scope_receiving_accounts', column: 'assignment_ref', sql: 'ALTER TABLE society_scope_receiving_accounts ADD COLUMN assignment_ref TEXT' },
  { table: 'society_scope_receiving_accounts', column: 'revocation_reason', sql: 'ALTER TABLE society_scope_receiving_accounts ADD COLUMN revocation_reason TEXT' },
  { table: 'society_payment_scope_participants', column: 'registration_ref', sql: 'ALTER TABLE society_payment_scope_participants ADD COLUMN registration_ref TEXT' },
  { table: 'society_payment_obligations', column: 'destination_snapshot_json', sql: `ALTER TABLE society_payment_obligations ADD COLUMN destination_snapshot_json TEXT NOT NULL DEFAULT '{"version":1,"status":"legacy_unavailable","destinations":[],"requiresPhantomReview":true}' CHECK (json_valid(destination_snapshot_json))` },
  { table: 'society_payment_attempts', column: 'merchant_profile_id', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN merchant_profile_id INTEGER REFERENCES society_payment_profiles(id) ON DELETE RESTRICT' },
  { table: 'society_payment_attempts', column: 'profile_config_id', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN profile_config_id INTEGER REFERENCES society_payment_profile_configs(id) ON DELETE RESTRICT' },
  { table: 'society_payment_attempts', column: 'provider_key_snapshot', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN provider_key_snapshot TEXT' },
  { table: 'society_payment_attempts', column: 'provider_mode_snapshot', sql: "ALTER TABLE society_payment_attempts ADD COLUMN provider_mode_snapshot TEXT CHECK (provider_mode_snapshot IS NULL OR provider_mode_snapshot IN ('test','live'))" },
  { table: 'society_payment_attempts', column: 'profile_config_version_snapshot', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN profile_config_version_snapshot INTEGER' },
  { table: 'society_payment_attempts', column: 'application_identity_snapshot', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN application_identity_snapshot TEXT' },
  { table: 'society_payment_attempts', column: 'secret_binding_ref_snapshot', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN secret_binding_ref_snapshot TEXT' },
  { table: 'society_payment_records', column: 'merchant_profile_id', sql: 'ALTER TABLE society_payment_records ADD COLUMN merchant_profile_id INTEGER REFERENCES society_payment_profiles(id) ON DELETE RESTRICT' },
  { table: 'society_payment_records', column: 'profile_config_id', sql: 'ALTER TABLE society_payment_records ADD COLUMN profile_config_id INTEGER REFERENCES society_payment_profile_configs(id) ON DELETE RESTRICT' },
  { table: 'society_payment_records', column: 'provider_key_snapshot', sql: 'ALTER TABLE society_payment_records ADD COLUMN provider_key_snapshot TEXT' },
  { table: 'society_payment_records', column: 'provider_mode_snapshot', sql: "ALTER TABLE society_payment_records ADD COLUMN provider_mode_snapshot TEXT CHECK (provider_mode_snapshot IS NULL OR provider_mode_snapshot IN ('test','live'))" },
  { table: 'society_payment_records', column: 'profile_config_version_snapshot', sql: 'ALTER TABLE society_payment_records ADD COLUMN profile_config_version_snapshot INTEGER' },
  { table: 'society_payment_records', column: 'application_identity_snapshot', sql: 'ALTER TABLE society_payment_records ADD COLUMN application_identity_snapshot TEXT' },
  { table: 'society_payment_records', column: 'secret_binding_ref_snapshot', sql: 'ALTER TABLE society_payment_records ADD COLUMN secret_binding_ref_snapshot TEXT' },
  { table: 'society_payment_refunds', column: 'merchant_profile_id', sql: 'ALTER TABLE society_payment_refunds ADD COLUMN merchant_profile_id INTEGER REFERENCES society_payment_profiles(id) ON DELETE RESTRICT' },
  { table: 'society_payment_refunds', column: 'profile_config_id', sql: 'ALTER TABLE society_payment_refunds ADD COLUMN profile_config_id INTEGER REFERENCES society_payment_profile_configs(id) ON DELETE RESTRICT' },
  { table: 'society_payment_refunds', column: 'provider_key_snapshot', sql: 'ALTER TABLE society_payment_refunds ADD COLUMN provider_key_snapshot TEXT' },
  { table: 'society_payment_refunds', column: 'provider_mode_snapshot', sql: "ALTER TABLE society_payment_refunds ADD COLUMN provider_mode_snapshot TEXT CHECK (provider_mode_snapshot IS NULL OR provider_mode_snapshot IN ('test','live'))" },
  { table: 'society_payment_refunds', column: 'profile_config_version_snapshot', sql: 'ALTER TABLE society_payment_refunds ADD COLUMN profile_config_version_snapshot INTEGER' },
  { table: 'society_payment_refunds', column: 'profile_config_version_snapshot', sql: 'ALTER TABLE society_payment_refunds ADD COLUMN profile_config_version_snapshot INTEGER' },
  { table: 'society_payment_refunds', column: 'application_identity_snapshot', sql: 'ALTER TABLE society_payment_refunds ADD COLUMN application_identity_snapshot TEXT' },
  { table: 'society_payment_refunds', column: 'secret_binding_ref_snapshot', sql: 'ALTER TABLE society_payment_refunds ADD COLUMN secret_binding_ref_snapshot TEXT' },
  { table: 'society_payment_webhook_events', column: 'merchant_profile_id', sql: 'ALTER TABLE society_payment_webhook_events ADD COLUMN merchant_profile_id INTEGER REFERENCES society_payment_profiles(id) ON DELETE RESTRICT' },
  { table: 'society_payment_webhook_events', column: 'profile_config_id', sql: 'ALTER TABLE society_payment_webhook_events ADD COLUMN profile_config_id INTEGER REFERENCES society_payment_profile_configs(id) ON DELETE RESTRICT' },
  { table: 'society_payment_webhook_events', column: 'provider_key_snapshot', sql: 'ALTER TABLE society_payment_webhook_events ADD COLUMN provider_key_snapshot TEXT' },
  { table: 'society_payment_webhook_events', column: 'provider_mode_snapshot', sql: "ALTER TABLE society_payment_webhook_events ADD COLUMN provider_mode_snapshot TEXT CHECK (provider_mode_snapshot IS NULL OR provider_mode_snapshot IN ('test','live'))" },
  { table: 'society_payment_webhook_events', column: 'profile_config_version_snapshot', sql: 'ALTER TABLE society_payment_webhook_events ADD COLUMN profile_config_version_snapshot INTEGER' },

  { table: 'society_payment_webhook_events', column: 'application_identity_snapshot', sql: 'ALTER TABLE society_payment_webhook_events ADD COLUMN application_identity_snapshot TEXT' },
  { table: 'society_payment_webhook_events', column: 'secret_binding_ref_snapshot', sql: 'ALTER TABLE society_payment_webhook_events ADD COLUMN secret_binding_ref_snapshot TEXT' },
  { table: 'society_payment_reconciliations', column: 'merchant_profile_id', sql: 'ALTER TABLE society_payment_reconciliations ADD COLUMN merchant_profile_id INTEGER REFERENCES society_payment_profiles(id) ON DELETE RESTRICT' },
  { table: 'society_payment_reconciliations', column: 'profile_config_id', sql: 'ALTER TABLE society_payment_reconciliations ADD COLUMN profile_config_id INTEGER REFERENCES society_payment_profile_configs(id) ON DELETE RESTRICT' },
  { table: 'society_payment_reconciliations', column: 'provider_key_snapshot', sql: 'ALTER TABLE society_payment_reconciliations ADD COLUMN provider_key_snapshot TEXT' },
  { table: 'society_payment_reconciliations', column: 'provider_mode_snapshot', sql: "ALTER TABLE society_payment_reconciliations ADD COLUMN provider_mode_snapshot TEXT CHECK (provider_mode_snapshot IS NULL OR provider_mode_snapshot IN ('test','live'))" },
  { table: 'society_payment_reconciliations', column: 'profile_config_version_snapshot', sql: 'ALTER TABLE society_payment_reconciliations ADD COLUMN profile_config_version_snapshot INTEGER' },
  { table: 'society_payment_reconciliations', column: 'application_identity_snapshot', sql: 'ALTER TABLE society_payment_reconciliations ADD COLUMN application_identity_snapshot TEXT' },
  { table: 'society_payment_reconciliations', column: 'secret_binding_ref_snapshot', sql: 'ALTER TABLE society_payment_reconciliations ADD COLUMN secret_binding_ref_snapshot TEXT' },
  { table: 'society_payment_attempts', column: 'recovery_claim_generation', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN recovery_claim_generation INTEGER NOT NULL DEFAULT 0 CHECK (recovery_claim_generation >= 0)' },
  { table: 'society_payment_attempts', column: 'recovery_evidence_id', sql: 'ALTER TABLE society_payment_attempts ADD COLUMN recovery_evidence_id INTEGER' },
  { table: 'society_payment_obligation_reservations', column: 'recovery_claim_token', sql: 'ALTER TABLE society_payment_obligation_reservations ADD COLUMN recovery_claim_token TEXT' },
  { table: 'society_payment_obligation_reservations', column: 'recovery_claim_generation', sql: 'ALTER TABLE society_payment_obligation_reservations ADD COLUMN recovery_claim_generation INTEGER NOT NULL DEFAULT 0 CHECK (recovery_claim_generation >= 0)' },
  { table: 'society_payment_audit', column: 'recovery_claim_token', sql: 'ALTER TABLE society_payment_audit ADD COLUMN recovery_claim_token TEXT' },
  { table: 'society_payment_audit', column: 'recovery_claim_generation', sql: 'ALTER TABLE society_payment_audit ADD COLUMN recovery_claim_generation INTEGER' },
] as const;

/** Apply idempotent additive changes to existing Milestone 3 tables, one column at a time. */
export const applySocietyPaymentAdditiveMigrations = async (db: D1Database): Promise<boolean> => {
  let complete = true;
  const known = new Map<string, Set<string>>();
  for (const migration of SOCIETY_PAYMENT_ADDITIVE_MIGRATIONS) {
    try {
      let columns = known.get(migration.table);
      if (!columns) {
        const info = await db.prepare(`PRAGMA table_info(${migration.table})`).all<{ name?: string }>();
        columns = new Set((info.results || []).map((row) => row.name).filter((name): name is string => Boolean(name)));
        known.set(migration.table, columns);
      }
      if (columns.has(migration.column)) continue;
      try {
        await db.prepare(migration.sql).run();
        columns.add(migration.column);
      } catch (error) {
        const info = await db.prepare(`PRAGMA table_info(${migration.table})`).all<{ name?: string }>();
        const refreshed = new Set((info.results || []).map((row) => row.name).filter((name): name is string => Boolean(name)));
        known.set(migration.table, refreshed);
        if (refreshed.has(migration.column)) continue;
        complete = false;
        console.error(`[code-rx] Society payment migration refused: ${migration.table}.${migration.column}:`, error instanceof Error ? error.message : error);
      }
    } catch (error) {
      complete = false;
      console.error(`[code-rx] Society payment migration inspection failed: ${migration.table}.${migration.column}:`, error instanceof Error ? error.message : error);
    }
  }
  if (complete) {
    try {
      const attemptInfo = await db.prepare('PRAGMA table_info(society_payment_attempts)').all<{ name?: string }>();
      const attemptColumns = new Set((attemptInfo.results || []).map((row) => row.name));
      const reservationTable = await db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'society_payment_obligation_reservations'`).first();
      if (attemptColumns.has('status') && attemptColumns.has('obligation_id') && attemptColumns.has('public_ref')
        && attemptColumns.has('amount_minor') && attemptColumns.has('currency')
        && attemptColumns.has('provider_transaction_ref') && reservationTable) {
        await db.prepare(`UPDATE society_payment_attempts SET initialization_state = 'pending_provider'
          WHERE status = 'pending' AND provider_transaction_ref IS NOT NULL AND initialization_state = 'outcome_unknown'`).run();
        await db.prepare(`UPDATE society_payment_attempts SET initialization_state = 'verified'
          WHERE status = 'reconciled' AND provider_transaction_ref IS NOT NULL AND initialization_state = 'outcome_unknown'`).run();
        await db.prepare(`INSERT INTO society_payment_obligation_reservations
          (obligation_id, attempt_public_ref, state, amount_minor, currency)
          SELECT a.obligation_id, a.public_ref,
            CASE WHEN (a.status = 'pending' AND a.provider_transaction_ref IS NOT NULL) OR a.status = 'reconciled'
              THEN 'reserved' ELSE 'blocked_unknown' END,
            a.amount_minor, a.currency FROM society_payment_attempts a
          WHERE a.status IN ('created','pending','reconciled')
            AND a.id = (SELECT MIN(candidate.id) FROM society_payment_attempts candidate
              WHERE candidate.obligation_id = a.obligation_id AND candidate.status IN ('created','pending','reconciled'))
            AND NOT EXISTS (SELECT 1 FROM society_payment_obligation_reservations existing
              WHERE existing.obligation_id = a.obligation_id OR existing.attempt_public_ref = a.public_ref)`).run();
      }
    } catch (error) {
      complete = false;
      console.error('[code-rx] Society payment reservation backfill failed:', error instanceof Error ? error.message : error);
    }
  }
  return complete;
};

/**
 * Replace the legacy-resolution guard in one D1 transaction. A failed batch is
 * never retried statement-by-statement: the old trigger remains intact (D1 rolls
 * back the batch), the caller receives false, and schema readiness stays closed.
 */
export const replaceSocietyPaymentLegacyResolutionGuard = async (db: D1Database): Promise<boolean> => {
  try {
    const results = await db.batch([
      db.prepare(`DROP TRIGGER IF EXISTS ${SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_NAME}`),
      db.prepare(SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_SQL),
    ]);
    if (results.length !== 2 || results.some((result) => result.success !== true)) {
      console.error('[code-rx] Society payment legacy-resolution trigger replacement was refused.');
      return false;
    }
    const installed = await db.prepare(`SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?`)
      .bind(SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_NAME).first<{ sql: string | null }>();
    return normalizeSqliteTriggerDefinition(installed?.sql)
      === normalizeSqliteTriggerDefinition(SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_SQL);
  } catch (error) {
    console.error('[code-rx] Society payment legacy-resolution trigger replacement failed:', error instanceof Error ? error.message : error);
    return false;
  }
};

/** Replace outdated payment triggers in small atomic pairs, then verify every definition. */
export const replaceSocietyPaymentIntegrityTriggers = async (db: D1Database): Promise<boolean> => {
  try {
    // Keep the legacy-resolution replacement's explicit rollback/retry boundary.
    if (!await replaceSocietyPaymentLegacyResolutionGuard(db)) return false;
    for (const name of SOCIETY_PAYMENT_REQUIRED_TRIGGERS) {
      if (name === SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_NAME) continue;
      const expected = SOCIETY_PAYMENT_TRIGGER_DEFINITIONS.get(name);
      if (!expected) return false;
      const installed = await db.prepare(`SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?`)
        .bind(name).first<{ sql: string | null }>();
      if (normalizeSqliteTriggerDefinition(installed?.sql) === normalizeSqliteTriggerDefinition(expected)) continue;
      const results = await db.batch([
        db.prepare(`DROP TRIGGER IF EXISTS ${name}`),
        db.prepare(expected),
      ]);
      if (results.length !== 2 || results.some((result) => result.success !== true)) {
        console.error(`[code-rx] Society payment trigger replacement was refused: ${name}.`);
        return false;
      }
    }
    const rows = await db.prepare(`SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name IN (${SOCIETY_PAYMENT_REQUIRED_TRIGGERS.map(() => '?').join(',')})`)
      .bind(...SOCIETY_PAYMENT_REQUIRED_TRIGGERS).all<{ name: string; sql: string | null }>();
    const installed = new Map((rows.results || []).map((row) => [row.name, row.sql]));
    return SOCIETY_PAYMENT_REQUIRED_TRIGGERS.every((name) => {
      const expected = SOCIETY_PAYMENT_TRIGGER_DEFINITIONS.get(name);
      return Boolean(expected) && normalizeSqliteTriggerDefinition(installed.get(name))
        === normalizeSqliteTriggerDefinition(expected);
    });
  } catch (error) {
    console.error('[code-rx] Society payment integrity trigger replacement failed:', error instanceof Error ? error.message : error);
    return false;
  }
};

export const SOCIETY_PAYMENT_REQUIRED_TABLES = [
  'society_payment_scope_entities',
  'society_payment_scope_participants',
  'society_payment_legacy_destination_resolutions',
  'society_payment_scopes',
  'society_receiving_accounts',
  'society_receiving_account_instructions',
  'society_scope_receiving_accounts',
  'society_payment_permissions',
  'society_payment_requests',
  'society_payment_request_policies',
  'society_payment_obligations',
  'society_payment_obligation_payers',
  'society_payment_attempts',
  'society_payment_initialization_evidence',
  'society_payment_obligation_reservations',
  'society_direct_payment_submissions',
  'society_direct_payment_reviews',
  'society_direct_payment_resubmissions',
  'society_payment_records',
  'society_payment_receipts',
  'society_payment_allocations',
  'society_payment_refunds',
  'society_payment_webhook_events',
  'society_payment_audit',
  'society_payment_reconciliations',
  'society_payment_idempotency',
  'society_payment_profiles',
  'society_payment_profile_configs',
  'society_payment_profile_assignments',
  'society_payment_schema_version',
  'society_payment_restore_barrier',
] as const;

export const SOCIETY_PAYMENT_REQUIRED_INDEXES = [
  'idx_sp_scope_account_assignment_ref',
  'idx_sp_event_participant_active_member',
  'idx_sp_event_participant_active_student',
  'idx_sp_event_participant_lookup',
  'idx_sp_event_participant_registration_ref',
  'idx_sp_legacy_resolution_once',
  'idx_sp_legacy_resolution_latest',
  'idx_sp_scope_society_singleton',
  'idx_sp_scope_class_owner',
  'idx_sp_scope_group_owner',
  'idx_sp_scope_activity_group_owner',
  'idx_sp_scope_entity_owner',
  'idx_sp_scope_status_kind',
  'idx_sp_receiving_account_status',
  'idx_sp_scope_account_active',
  'idx_sp_scope_account_list',
  'idx_sp_permission_active_unique',
  'idx_sp_permission_lookup',
  'idx_sp_request_scope_status',
  'idx_sp_request_policy_purpose',
  'idx_sp_obligation_scope_status',
  'idx_sp_obligation_request',
  'idx_sp_obligation_payer_member',
  'idx_sp_obligation_payer_student',
  'idx_sp_payer_member_lookup',
  'idx_sp_payer_student_lookup',
  'idx_sp_attempt_obligation_status',
  'idx_sp_attempt_idempotency',
  'idx_sp_attempt_provider_transaction',
  'idx_sp_initialization_evidence_attempt',
  'idx_sp_reservation_state',
  'idx_sp_direct_scope_status',
  'idx_sp_direct_payer',
  'idx_sp_direct_evidence_key',
  'idx_sp_direct_verified_reference',
  'idx_sp_direct_reference',
  'idx_sp_direct_reference_global',
  'idx_sp_direct_one_pending_per_payer',
  'idx_sp_direct_reviews_reviewer',
  'idx_sp_direct_resubmission_parent',
  'idx_sp_payment_scope_confirmed',
  'idx_sp_payment_obligation',
  'idx_sp_payment_provider_identity',
  'idx_sp_receipt_generated_at',
  'idx_sp_allocation_obligation',
  'idx_sp_allocation_payment',
  'idx_sp_refund_payment_status',
  'idx_sp_refund_status',
  'idx_sp_webhook_processing',
  'idx_sp_audit_scope_time',
  'idx_sp_audit_record',
  'idx_sp_legacy_resolution_audit_once',
  'idx_sp_reconciliation_scope_status',
  'idx_sp_idempotency_member',
  'idx_sp_idempotency_student',
  'idx_sp_idempotency_pending',
  'idx_sp_profile_status',
  'idx_sp_profile_config_lookup',
  'idx_sp_profile_assignment_active',
  'idx_sp_profile_assignment_scope',
  'idx_sp_attempt_profile_identity',
  'idx_sp_payment_profile_identity',
  'idx_sp_refund_profile_identity',
  'idx_sp_webhook_profile_event',
] as const;
