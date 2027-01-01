/**
 * Society payment integrity triggers are kept apart from the platform's
 * semicolon-splitting DDL bundle. Each value is one complete SQLite statement.
 */
import { canonicalSqliteUtcTimestampSql } from './timestamps';

const encryptedIdentifierShape = (ciphertext: string, keyVersion: string): string => `(
  ${keyVersion} IS NOT NULL AND length(${keyVersion}) >= 2
  AND substr(${keyVersion}, 1, 1) = 'v' AND substr(${keyVersion}, 2) NOT GLOB '*[^0-9]*'
  AND ${ciphertext} IS NOT NULL
  AND substr(${ciphertext}, 1, length(${keyVersion})) = ${keyVersion}
  AND length(${ciphertext}) - length(replace(${ciphertext}, '.', '')) = 2
  AND instr(${ciphertext}, '.') = length(${keyVersion}) + 1
  AND length(substr(${ciphertext}, length(${keyVersion}) + 2, 16)) = 16
  AND substr(${ciphertext}, length(${keyVersion}) + 2, 16) NOT GLOB '*[^A-Za-z0-9+/]*'
  AND substr(${ciphertext}, length(${keyVersion}) + 18, 1) = '.'
  AND length(substr(${ciphertext}, length(${keyVersion}) + 19)) >= 28
  AND length(substr(${ciphertext}, length(${keyVersion}) + 19)) % 4 = 0
  AND substr(${ciphertext}, length(${keyVersion}) + 19) NOT GLOB '*[^A-Za-z0-9+/=]*'
)`;

export const SOCIETY_PAYMENT_TRIGGERS = [
  // Upgrade the prior unconditional immutability trigger so the new PHANTOM
  // evidence-backed recovery batch can update only its exact resolved snapshot.
  `DROP TRIGGER IF EXISTS trg_sp_obligation_destination_snapshot_immutable`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_scope_relationship_insert
   BEFORE INSERT ON society_payment_scopes
   WHEN (NEW.scope_kind IN ('group','activity_group') AND NOT EXISTS (
     SELECT 1 FROM cgm_groups g JOIN cgm_activities a ON a.id = g.activity_id
     WHERE g.id = NEW.group_id AND g.activity_id = NEW.activity_id AND a.class_id = NEW.source_class_id
   )) OR (NEW.scope_kind IN ('event','society_service') AND NOT EXISTS (
     SELECT 1 FROM society_payment_scope_entities e
     WHERE e.id = NEW.scope_entity_id AND e.entity_kind = NEW.scope_kind AND e.status = 'active'
   ))
   BEGIN
     SELECT RAISE(ABORT, 'Invalid Society payment scope owner relationship');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_scope_account_assignment_insert_guard
   BEFORE INSERT ON society_scope_receiving_accounts
   WHEN NEW.status <> 'active' OR NEW.revoked_at IS NOT NULL OR NEW.revoked_by_profile_id IS NOT NULL
     OR NEW.assignment_ref IS NULL OR length(trim(NEW.assignment_ref)) < 8
     OR NEW.assigned_at <> CURRENT_TIMESTAMP
     OR NOT EXISTS (
       SELECT 1 FROM society_payment_scopes scope
       JOIN society_receiving_accounts account ON account.id = NEW.receiving_account_id
       JOIN member_profiles actor ON actor.id = NEW.assigned_by_profile_id AND actor.status = 'active'
       LEFT JOIN roles role ON role.id = actor.primary_role_id
       LEFT JOIN users user ON user.id = actor.user_id
       WHERE scope.id = NEW.scope_id AND scope.status = 'active' AND account.status = 'active'
         AND (role.code = 'phantom' OR user.role = 'phantom')
     )
   BEGIN
     SELECT RAISE(ABORT, 'Receiving-account assignment must be current, active and PHANTOM-authorized');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_scope_account_assignment_identity_immutable
   BEFORE UPDATE OF id, assignment_ref, scope_id, receiving_account_id, assigned_by_profile_id, assigned_at
   ON society_scope_receiving_accounts
   BEGIN
     SELECT RAISE(ABORT, 'Receiving-account assignment identity and start time are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_scope_account_assignment_status_transition
   BEFORE UPDATE ON society_scope_receiving_accounts
   WHEN NOT (OLD.status = 'active' AND NEW.status = 'revoked'
     AND NEW.id = OLD.id AND NEW.assignment_ref = OLD.assignment_ref AND NEW.scope_id = OLD.scope_id
     AND NEW.receiving_account_id = OLD.receiving_account_id
     AND NEW.assigned_by_profile_id = OLD.assigned_by_profile_id
     AND NEW.assigned_at = OLD.assigned_at
     AND NEW.revoked_at = CURRENT_TIMESTAMP AND NEW.revoked_at >= OLD.assigned_at
     AND NEW.revoked_by_profile_id IS NOT NULL
     AND length(COALESCE(NEW.revocation_reason, '')) <= 1000
     AND EXISTS (SELECT 1 FROM member_profiles actor
       LEFT JOIN roles role ON role.id = actor.primary_role_id LEFT JOIN users user ON user.id = actor.user_id
       WHERE actor.id = NEW.revoked_by_profile_id AND actor.status = 'active'
         AND (role.code = 'phantom' OR user.role = 'phantom')))
   BEGIN
     SELECT RAISE(ABORT, 'Assignment may only be revoked once; its original interval is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_scope_account_assignment_immutable_delete
   BEFORE DELETE ON society_scope_receiving_accounts
   BEGIN
     SELECT RAISE(ABORT, 'Receiving-account assignment history is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_scope_relationship_update
   BEFORE UPDATE OF scope_kind, class_id, activity_id, group_id, source_class_id, scope_entity_id ON society_payment_scopes
   WHEN (NEW.scope_kind IN ('group','activity_group') AND NOT EXISTS (
     SELECT 1 FROM cgm_groups g JOIN cgm_activities a ON a.id = g.activity_id
     WHERE g.id = NEW.group_id AND g.activity_id = NEW.activity_id AND a.class_id = NEW.source_class_id
   )) OR (NEW.scope_kind IN ('event','society_service') AND NOT EXISTS (
     SELECT 1 FROM society_payment_scope_entities e
     WHERE e.id = NEW.scope_entity_id AND e.entity_kind = NEW.scope_kind AND e.status = 'active'
   ))
   BEGIN
     SELECT RAISE(ABORT, 'Invalid Society payment scope owner relationship');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_initial_state
   BEFORE INSERT ON society_payment_profiles
   WHEN NEW.status <> 'draft'
   BEGIN
     SELECT RAISE(ABORT, 'Merchant profiles must begin in draft state');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_identity_immutable
   BEFORE UPDATE OF public_ref, provider_key, created_by_profile_id, created_at
   ON society_payment_profiles
   BEGIN
     SELECT RAISE(ABORT, 'Merchant profile identity is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_status_transition
   BEFORE UPDATE OF status ON society_payment_profiles
   WHEN NOT ((OLD.status = 'draft' AND NEW.status IN ('active','deactivated'))
     OR (OLD.status = 'active' AND NEW.status IN ('suspended','deactivated'))
     OR (OLD.status = 'suspended' AND NEW.status IN ('active','deactivated')))
   BEGIN
     SELECT RAISE(ABORT, 'Invalid merchant profile lifecycle transition');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_config_initial_guard
   BEFORE INSERT ON society_payment_profile_configs
   WHEN NOT EXISTS (
     SELECT 1 FROM society_payment_profiles p
     WHERE p.id = NEW.profile_id AND p.status IN ('draft','active','suspended')
       AND NEW.config_version = COALESCE((SELECT MAX(c.config_version) FROM society_payment_profile_configs c
         WHERE c.profile_id = NEW.profile_id AND c.mode = NEW.mode), 0) + 1
   )
   BEGIN
     SELECT RAISE(ABORT, 'Profile configuration must append the next version to a non-deactivated profile');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_config_binding_version_guard
   BEFORE INSERT ON society_payment_profile_configs
   WHEN NEW.secret_binding_version IS NULL OR length(NEW.secret_binding_version) < 2 OR length(NEW.secret_binding_version) > 9
     OR substr(NEW.secret_binding_version, 1, 1) <> 'v'
     OR substr(NEW.secret_binding_version, 2, 1) NOT GLOB '[1-9]'
     OR substr(NEW.secret_binding_version, 2) GLOB '*[^0-9]*'
   BEGIN
     SELECT RAISE(ABORT, 'Provider credential binding version must be immutable version metadata');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_config_immutable_update
   BEFORE UPDATE ON society_payment_profile_configs
   BEGIN
     SELECT RAISE(ABORT, 'Merchant profile configurations are immutable; append a new version');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_config_immutable_delete
   BEFORE DELETE ON society_payment_profile_configs
   BEGIN
     SELECT RAISE(ABORT, 'Merchant profile configuration history is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_assignment_initial_guard
   BEFORE INSERT ON society_payment_profile_assignments
   WHEN NEW.status <> 'active' OR NOT EXISTS (
     SELECT 1 FROM society_payment_profiles p JOIN society_payment_scopes s ON s.id = NEW.scope_id
     WHERE p.id = NEW.profile_id AND p.status = 'active' AND s.status = 'active'
   )
   BEGIN
     SELECT RAISE(ABORT, 'Profile assignment requires an active profile and financial scope');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_assignment_immutable
   BEFORE UPDATE OF profile_id, scope_id, purpose_key, assigned_by_profile_id, assigned_at
   ON society_payment_profile_assignments
   BEGIN
     SELECT RAISE(ABORT, 'Merchant profile assignment identity is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_profile_assignment_status_transition
   BEFORE UPDATE OF status ON society_payment_profile_assignments
   WHEN NOT (OLD.status = 'active' AND NEW.status = 'revoked')
   BEGIN
     SELECT RAISE(ABORT, 'Profile assignment can only be revoked');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_receiving_account_initial_state
   BEFORE INSERT ON society_receiving_accounts
   WHEN NEW.status <> 'inactive'
   BEGIN
     SELECT RAISE(ABORT, 'Official receiving accounts must begin inactive');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_receiving_account_ciphertext_shape
   BEFORE INSERT ON society_receiving_accounts
   WHEN NOT ${encryptedIdentifierShape('NEW.account_identifier_ciphertext', 'NEW.encryption_key_version')}
   BEGIN
     SELECT RAISE(ABORT, 'Receiving-account identifier must use the versioned encrypted representation');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_receiving_account_activation_ciphertext_guard
   BEFORE UPDATE OF status ON society_receiving_accounts
   WHEN NEW.status = 'active' AND NOT ${encryptedIdentifierShape('NEW.account_identifier_ciphertext', 'NEW.encryption_key_version')}
   BEGIN
     SELECT RAISE(ABORT, 'Only versioned encrypted account identifiers can be activated');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_receiving_account_details_immutable
   BEFORE UPDATE OF public_ref, channel, currency, display_name, provider_name, account_identifier_ciphertext,
     account_identifier_last4, encryption_key_version, created_by_profile_id, created_at
   ON society_receiving_accounts
   BEGIN
     SELECT RAISE(ABORT, 'Official receiving account details are immutable; create a replacement account');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_receiving_account_status_transition
   BEFORE UPDATE OF status ON society_receiving_accounts
   WHEN NOT ((OLD.status = 'inactive' AND NEW.status IN ('active','deactivated'))
     OR (OLD.status = 'active' AND NEW.status = 'deactivated'))
   BEGIN
     SELECT RAISE(ABORT, 'Invalid official receiving account status transition');
   END`,
  `DROP TRIGGER IF EXISTS trg_sp_payment_request_policy_initial_guard`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_request_policy_initial_guard
   BEFORE INSERT ON society_payment_request_policies
   WHEN NOT EXISTS (SELECT 1 FROM society_payment_requests r WHERE r.id = NEW.request_id AND r.status = 'draft')
     OR CASE
       WHEN NOT json_valid(NEW.approved_channels_json) THEN 1
       WHEN json_type(NEW.approved_channels_json) <> 'array' THEN 1
       WHEN json_array_length(NEW.approved_channels_json) < 1 OR json_array_length(NEW.approved_channels_json) > 3 THEN 1
       WHEN EXISTS (SELECT 1 FROM json_each(NEW.approved_channels_json) channel
         WHERE channel.type <> 'text' OR channel.value NOT IN ('bank_transfer','mobile_money','gateway')) THEN 1
       WHEN (SELECT COUNT(*) FROM json_each(NEW.approved_channels_json)) <>
         (SELECT COUNT(DISTINCT channel.value) FROM json_each(NEW.approved_channels_json) channel) THEN 1
       ELSE 0 END = 1
   BEGIN
     SELECT RAISE(ABORT, 'Payment policy requires a draft request and a unique array of supported channels');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_request_channel_policy_guard
   BEFORE UPDATE OF status ON society_payment_requests
   WHEN NEW.status = 'published' AND NOT EXISTS (
     SELECT 1 FROM society_payment_request_policies policy
     WHERE policy.request_id = NEW.id AND CASE
       WHEN NOT json_valid(policy.approved_channels_json) THEN 0
       WHEN json_type(policy.approved_channels_json) <> 'array' THEN 0
       WHEN json_array_length(policy.approved_channels_json) < 1 OR json_array_length(policy.approved_channels_json) > 3 THEN 0
       WHEN EXISTS (SELECT 1 FROM json_each(policy.approved_channels_json) channel
         WHERE channel.type <> 'text' OR channel.value NOT IN ('bank_transfer','mobile_money','gateway')) THEN 0
       WHEN (SELECT COUNT(*) FROM json_each(policy.approved_channels_json)) <>
         (SELECT COUNT(DISTINCT channel.value) FROM json_each(policy.approved_channels_json) channel) THEN 0
       ELSE 1 END = 1
   )
   BEGIN
     SELECT RAISE(ABORT, 'Published requests require a valid supported-channel policy');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_request_policy_immutable
   BEFORE UPDATE ON society_payment_request_policies
   BEGIN
     SELECT RAISE(ABORT, 'Published request policy snapshots are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_request_policy_immutable_delete
   BEFORE DELETE ON society_payment_request_policies
   BEGIN
     SELECT RAISE(ABORT, 'Payment request policy snapshots are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_request_terms_immutable
   BEFORE UPDATE OF public_ref, scope_id, title, description, currency, default_amount_minor,
     fee_treatment, fee_quote_minor, fee_quote_source, fee_quote_version, fee_quote_at,
     version, due_at, created_by_profile_id, created_at
   ON society_payment_requests
   BEGIN
     SELECT RAISE(ABORT, 'Published Society payment request terms are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_request_status_transition
   BEFORE UPDATE OF status ON society_payment_requests
   WHEN NOT (
     (OLD.status = 'draft' AND NEW.status IN ('published','cancelled'))
     OR (OLD.status = 'published' AND NEW.status IN ('paused','closed','cancelled'))
     OR (OLD.status = 'paused' AND NEW.status IN ('published','closed','cancelled'))
   ) OR (NEW.status = 'published' AND (NOT EXISTS (
       SELECT 1 FROM society_payment_request_policies p WHERE p.request_id = NEW.id
     ) OR NOT EXISTS (
       SELECT 1 FROM society_payment_obligations o WHERE o.request_id = NEW.id
     )))
   BEGIN
     SELECT RAISE(ABORT, 'Invalid Society payment request transition or incomplete publication');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_direct_review_initial_guard
   BEFORE INSERT ON society_direct_payment_reviews
   WHEN NOT EXISTS (
     SELECT 1 FROM society_direct_payment_submissions d
     JOIN society_payment_obligation_payers p ON p.id = d.payer_link_id
     JOIN member_profiles reviewer ON reviewer.id = NEW.reviewer_profile_id AND reviewer.status = 'active'
     LEFT JOIN roles role ON role.id = reviewer.primary_role_id
     LEFT JOIN users u ON u.id = reviewer.user_id
     WHERE d.id = NEW.submission_id AND d.status = 'pending_review'
       AND NOT (p.payer_kind = 'member' AND p.member_profile_id = NEW.reviewer_profile_id)
       AND ((u.role = 'phantom' OR role.code = 'phantom') OR EXISTS (
         SELECT 1 FROM society_payment_permissions permission
         WHERE permission.member_profile_id = NEW.reviewer_profile_id AND permission.scope_id = d.scope_id
           AND permission.permission_key = 'payments.direct.review' AND permission.status = 'active'
       ))
   )
   BEGIN
     SELECT RAISE(ABORT, 'Review requires a pending submission and an independent reviewer');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_direct_review_immutable_update
   BEFORE UPDATE ON society_direct_payment_reviews
   BEGIN
     SELECT RAISE(ABORT, 'Direct payment verification reviews are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_direct_review_immutable_delete
   BEFORE DELETE ON society_direct_payment_reviews
   BEGIN
     SELECT RAISE(ABORT, 'Direct payment verification reviews are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_direct_resubmission_guard
   BEFORE INSERT ON society_direct_payment_resubmissions
   WHEN NOT EXISTS (
     SELECT 1 FROM society_direct_payment_submissions fresh
     JOIN society_direct_payment_submissions previous ON previous.id = NEW.previous_submission_id
     WHERE fresh.id = NEW.submission_id AND fresh.status = 'pending_review'
       AND previous.status = 'rejected' AND fresh.obligation_id = previous.obligation_id
       AND fresh.payer_link_id = previous.payer_link_id
   )
   BEGIN
     SELECT RAISE(ABORT, 'Resubmission must link a rejected submission for the same payer and obligation');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_direct_reviewed_transition_guard
   BEFORE UPDATE OF status ON society_direct_payment_submissions
   WHEN (NEW.status = 'verified' AND NOT EXISTS (
       SELECT 1 FROM society_direct_payment_reviews r
       WHERE r.submission_id = NEW.id AND r.reviewer_profile_id = NEW.reviewed_by_profile_id
         AND r.outcome = 'verified' AND r.actual_amount_minor = NEW.amount_claimed_minor
         AND r.currency = NEW.currency AND r.currency = (
           SELECT o.currency FROM society_payment_obligations o WHERE o.id = NEW.obligation_id
         ) AND r.normalized_reference = NEW.normalized_reference
     )) OR (NEW.status = 'rejected' AND NOT EXISTS (
       SELECT 1 FROM society_direct_payment_reviews r
       WHERE r.submission_id = NEW.id AND r.reviewer_profile_id = NEW.reviewed_by_profile_id
         AND r.outcome = 'rejected' AND length(trim(r.reason)) > 0
     ))
   BEGIN
     SELECT RAISE(ABORT, 'Verification status requires an immutable reviewer attestation');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_event_participant_initial_guard
   BEFORE INSERT ON society_payment_scope_participants
   WHEN NEW.status <> 'active' OR NEW.removed_by_profile_id IS NOT NULL OR NEW.removed_at IS NOT NULL
     OR NEW.registration_ref IS NULL OR length(trim(NEW.registration_ref)) < 8
     OR NEW.added_at <> CURRENT_TIMESTAMP
     OR NOT EXISTS (
       SELECT 1 FROM society_payment_scope_entities entity
       JOIN society_payment_scopes scope ON scope.scope_entity_id = entity.id
       JOIN member_profiles actor ON actor.id = NEW.added_by_profile_id AND actor.status = 'active'
       LEFT JOIN roles role ON role.id = actor.primary_role_id
       LEFT JOIN users user ON user.id = actor.user_id
       WHERE entity.id = NEW.scope_entity_id AND entity.status = 'active'
         AND scope.scope_kind = entity.entity_kind AND scope.status = 'active'
         AND (role.code = 'phantom' OR user.role = 'phantom')
     )
     OR (NEW.participant_kind = 'member' AND NOT EXISTS (
       SELECT 1 FROM member_profiles participant WHERE participant.id = NEW.member_profile_id AND participant.status = 'active'
     ))
     OR (NEW.participant_kind = 'cgm_student' AND NOT EXISTS (
       SELECT 1 FROM cgm_students participant WHERE participant.id = NEW.student_id AND participant.status = 'active'
     ))
   BEGIN
     SELECT RAISE(ABORT, 'Event/service participant registration requires an active participant and PHANTOM-owned scope');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_event_participant_status_transition
   BEFORE UPDATE ON society_payment_scope_participants
   WHEN NOT (OLD.status = 'active' AND NEW.status = 'inactive'
     AND NEW.id = OLD.id AND NEW.registration_ref IS OLD.registration_ref
     AND NEW.scope_entity_id = OLD.scope_entity_id AND NEW.participant_kind = OLD.participant_kind
     AND NEW.member_profile_id IS OLD.member_profile_id AND NEW.student_id IS OLD.student_id
     AND NEW.registration_basis = OLD.registration_basis
     AND NEW.added_by_profile_id = OLD.added_by_profile_id AND NEW.added_at = OLD.added_at
     AND NEW.removed_by_profile_id IS NOT NULL AND NEW.removed_at = CURRENT_TIMESTAMP
     AND length(trim(COALESCE(NEW.removal_reason,''))) >= 3
     AND EXISTS (SELECT 1 FROM member_profiles actor
       LEFT JOIN roles role ON role.id = actor.primary_role_id LEFT JOIN users user ON user.id = actor.user_id
       WHERE actor.id = NEW.removed_by_profile_id AND actor.status = 'active'
         AND (role.code = 'phantom' OR user.role = 'phantom')))
   BEGIN
     SELECT RAISE(ABORT, 'Participant registrations are historical; PHANTOM may only append a deactivation');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_event_participant_immutable_delete
   BEFORE DELETE ON society_payment_scope_participants
   BEGIN
     SELECT RAISE(ABORT, 'Event/service participant history is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_obligation_payer_event_service_eligibility
   BEFORE INSERT ON society_payment_obligation_payers
   WHEN EXISTS (
     SELECT 1 FROM society_payment_obligations obligation
     JOIN society_payment_scopes scope ON scope.id = obligation.scope_id
     WHERE obligation.id = NEW.obligation_id
       AND scope.scope_kind IN ('event','society_service')
       AND (scope.status <> 'active' OR NOT EXISTS (
         SELECT 1 FROM society_payment_scope_entities entity
         JOIN society_payment_scope_participants participant ON participant.scope_entity_id = entity.id
         WHERE entity.id = scope.scope_entity_id AND entity.entity_kind = scope.scope_kind AND entity.status = 'active'
           AND participant.status = 'active'
           AND ((NEW.payer_kind = 'member' AND participant.participant_kind = 'member'
               AND participant.member_profile_id = NEW.member_profile_id AND NEW.student_id IS NULL)
             OR (NEW.payer_kind = 'cgm_student' AND participant.participant_kind = 'cgm_student'
               AND participant.student_id = NEW.student_id AND NEW.member_profile_id IS NULL))
       ))
   )
   BEGIN
     SELECT RAISE(ABORT, 'Event/service obligation payer requires an active exact-owner participant registration');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_obligation_payer_immutable_update
   BEFORE UPDATE ON society_payment_obligation_payers
   BEGIN
     SELECT RAISE(ABORT, 'Obligation payer identity is historical and immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_obligation_payer_immutable_delete
   BEFORE DELETE ON society_payment_obligation_payers
   BEGIN
     SELECT RAISE(ABORT, 'Historical obligation payer associations cannot be deleted');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_scope_account_assignment_audit_insert
   AFTER INSERT ON society_scope_receiving_accounts
   BEGIN
     INSERT INTO society_payment_audit
       (actor_kind, actor_member_profile_id, action, scope_id, record_type, record_id, outcome, after_json)
     VALUES ('member', NEW.assigned_by_profile_id, 'payment.account_scope.assigned', NEW.scope_id,
       'scope_receiving_account', NEW.assignment_ref, 'succeeded',
       json_object('receivingAccountId', NEW.receiving_account_id, 'assignedAt', NEW.assigned_at));
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_scope_account_assignment_audit_revoke
   AFTER UPDATE OF status ON society_scope_receiving_accounts
   WHEN OLD.status = 'active' AND NEW.status = 'revoked'
   BEGIN
     INSERT INTO society_payment_audit
       (actor_kind, actor_member_profile_id, action, scope_id, record_type, record_id, outcome, before_json, after_json)
     VALUES ('member', NEW.revoked_by_profile_id, 'payment.account_scope.revoked', NEW.scope_id,
       'scope_receiving_account', NEW.assignment_ref, 'succeeded',
       json_object('receivingAccountId', OLD.receiving_account_id, 'status', OLD.status),
       json_object('receivingAccountId', NEW.receiving_account_id, 'status', NEW.status,
         'revokedAt', NEW.revoked_at, 'reason', NEW.revocation_reason));
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_event_participant_audit_insert
   AFTER INSERT ON society_payment_scope_participants
   BEGIN
     INSERT INTO society_payment_audit
       (actor_kind, actor_member_profile_id, action, scope_id, record_type, record_id, outcome, after_json)
     SELECT 'member', NEW.added_by_profile_id, 'payment.scope_participant.registered', scope.id,
       'payment_scope_participant', NEW.registration_ref, 'succeeded',
       json_object('scopeEntityId', NEW.scope_entity_id, 'kind', NEW.participant_kind,
         'participantId', COALESCE(NEW.member_profile_id, NEW.student_id), 'basis', NEW.registration_basis)
     FROM society_payment_scopes scope WHERE scope.scope_entity_id = NEW.scope_entity_id;
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_event_participant_audit_deactivate
   AFTER UPDATE OF status ON society_payment_scope_participants
   WHEN OLD.status = 'active' AND NEW.status = 'inactive'
   BEGIN
     INSERT INTO society_payment_audit
       (actor_kind, actor_member_profile_id, action, scope_id, record_type, record_id, outcome, before_json, after_json)
     SELECT 'member', NEW.removed_by_profile_id, 'payment.scope_participant.deactivated', scope.id,
       'payment_scope_participant', NEW.registration_ref, 'succeeded',
       json_object('scopeEntityId', OLD.scope_entity_id, 'kind', OLD.participant_kind,
         'memberProfileId', OLD.member_profile_id, 'studentId', OLD.student_id, 'basis', OLD.registration_basis),
       json_object('status', NEW.status, 'reason', NEW.removal_reason)
     FROM society_payment_scopes scope WHERE scope.scope_entity_id = NEW.scope_entity_id;
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_legacy_resolution_initial_guard
   BEFORE INSERT ON society_payment_legacy_destination_resolutions
   WHEN NOT EXISTS (
       SELECT 1 FROM society_payment_obligations obligation
       WHERE obligation.id = NEW.obligation_id
         AND json_extract(obligation.destination_snapshot_json, '$.status') = 'legacy_unavailable'
     )
     OR NEW.resolution_version <> COALESCE((SELECT MAX(version.resolution_version)
       FROM society_payment_legacy_destination_resolutions version WHERE version.obligation_id = NEW.obligation_id), 0) + 1
     OR NOT EXISTS (
       SELECT 1 FROM member_profiles actor
       LEFT JOIN roles role ON role.id = actor.primary_role_id LEFT JOIN users user ON user.id = actor.user_id
       WHERE actor.id = NEW.resolved_by_profile_id AND actor.status = 'active'
         AND (role.code = 'phantom' OR user.role = 'phantom')
     )
     OR (NEW.decision = 'resolved' AND (
       NOT json_valid(NEW.destination_snapshot_json)
       OR json_extract(NEW.destination_snapshot_json, '$.version') <> 1
       OR json_extract(NEW.destination_snapshot_json, '$.status') <> 'captured'
       OR json_array_length(json_extract(NEW.destination_snapshot_json, '$.destinations')) <> 1
       OR json_array_length(NEW.evidence_refs_json) <> 1
       OR NOT EXISTS (
         SELECT 1 FROM society_payment_obligations obligation
         JOIN society_direct_payment_submissions submission ON submission.obligation_id = obligation.id AND submission.status = 'verified'
         JOIN society_direct_payment_reviews review ON review.submission_id = submission.id AND review.outcome = 'verified'
           AND review.reviewer_profile_id = submission.reviewed_by_profile_id
           AND review.actual_amount_minor = submission.amount_claimed_minor
           AND review.currency = submission.currency AND review.normalized_reference = submission.normalized_reference
         JOIN society_payment_obligation_payers payer ON payer.id = submission.payer_link_id AND payer.obligation_id = obligation.id
         JOIN society_payment_request_policies policy ON policy.request_id = obligation.request_id
         JOIN json_each(policy.approved_channels_json) approved_channel ON approved_channel.value = submission.channel
         JOIN json_each(NEW.evidence_refs_json) evidence
         JOIN json_each(NEW.destination_snapshot_json, '$.destinations') destination
         JOIN society_scope_receiving_accounts assignment ON assignment.id = json_extract(evidence.value, '$.assignmentId')
         JOIN society_receiving_accounts account ON account.id = assignment.receiving_account_id
         WHERE obligation.id = NEW.obligation_id AND submission.id = json_extract(evidence.value, '$.submissionId')
           AND submission.scope_id = obligation.scope_id
           AND submission.currency = obligation.currency AND submission.channel = account.channel
           AND json_extract(evidence.value, '$.type') = 'direct_submission'
           AND submission.receiving_account_id = account.id AND assignment.scope_id = obligation.scope_id
           AND assignment.receiving_account_id = account.id
           AND CASE WHEN ${canonicalSqliteUtcTimestampSql('obligation.created_at')}
               AND ${canonicalSqliteUtcTimestampSql('submission.submitted_at')}
               AND ${canonicalSqliteUtcTimestampSql('assignment.assigned_at')}
               AND ${canonicalSqliteUtcTimestampSql('review.reviewed_at')}
               AND (assignment.revoked_at IS NULL OR ${canonicalSqliteUtcTimestampSql('assignment.revoked_at')})
             THEN assignment.assigned_at <= obligation.created_at
               AND assignment.assigned_at <= submission.submitted_at
               AND review.reviewed_at >= submission.submitted_at
               AND ((assignment.status = 'active' AND assignment.revoked_at IS NULL)
                 OR (assignment.status = 'revoked' AND assignment.revoked_at >= submission.submitted_at))
             ELSE 0 END
           AND account.currency = obligation.currency
           AND json_extract(destination.value, '$.receivingAccountId') = account.id
           AND json_extract(destination.value, '$.assignmentId') = assignment.id
           AND json_extract(destination.value, '$.receivingAccountPublicRef') = account.public_ref
           AND json_extract(destination.value, '$.accountIdentifierCiphertext') = account.account_identifier_ciphertext
           AND json_extract(destination.value, '$.encryptionKeyVersion') = account.encryption_key_version
           AND json_extract(destination.value, '$.channel') = account.channel
           AND json_extract(destination.value, '$.currency') = account.currency
       )
     ))
     OR (NEW.decision = 'unresolved' AND NEW.destination_snapshot_json IS NOT NULL)
   BEGIN
     SELECT RAISE(ABORT, 'Legacy destination resolution is unauthorized, unsupported, or not grounded in historical evidence');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_legacy_resolution_audit_and_snapshot
   AFTER INSERT ON society_payment_legacy_destination_resolutions
   BEGIN
     INSERT INTO society_payment_audit
       (actor_kind, actor_member_profile_id, action, scope_id, record_type, record_id, outcome, before_json, after_json)
     SELECT 'member', NEW.resolved_by_profile_id,
       'payment.obligation.legacy_destination.' || NEW.decision, obligation.scope_id,
       'payment_legacy_destination_resolution', NEW.public_ref, 'succeeded',
       json_object('destinationStatus', 'legacy_unavailable'),
       json_object('obligationId', NEW.obligation_id, 'resolutionRef', NEW.public_ref,
         'resolutionVersion', NEW.resolution_version, 'decision', NEW.decision,
         'evidenceRefs', json(NEW.evidence_refs_json))
     FROM society_payment_obligations obligation WHERE obligation.id = NEW.obligation_id;
     UPDATE society_payment_obligations
       SET destination_snapshot_json = NEW.destination_snapshot_json
       WHERE id = NEW.obligation_id AND NEW.decision = 'resolved'
         AND json_extract(destination_snapshot_json, '$.status') = 'legacy_unavailable';
     SELECT CASE WHEN NEW.decision = 'resolved' AND changes() <> 1
       THEN RAISE(ABORT, 'Legacy resolution destination snapshot was not updated atomically') END;
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_legacy_resolution_immutable_update
   BEFORE UPDATE ON society_payment_legacy_destination_resolutions
   BEGIN
     SELECT RAISE(ABORT, 'Legacy destination resolution history is append-only');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_legacy_resolution_immutable_delete
   BEFORE DELETE ON society_payment_legacy_destination_resolutions
   BEGIN
     SELECT RAISE(ABORT, 'Legacy destination resolution history is append-only');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_obligation_destination_snapshot_guard
   BEFORE INSERT ON society_payment_obligations
   WHEN NOT json_valid(NEW.destination_snapshot_json)
     OR COALESCE(json_type(NEW.destination_snapshot_json, '$.version'), '') <> 'integer'
     OR json_extract(NEW.destination_snapshot_json, '$.version') <> 1
     OR COALESCE(json_type(NEW.destination_snapshot_json, '$.status'), '') <> 'text'
     OR json_extract(NEW.destination_snapshot_json, '$.status') NOT IN ('captured','not_applicable')
     OR COALESCE(json_type(NEW.destination_snapshot_json, '$.destinations'), '') <> 'array'
     OR NOT EXISTS (
       SELECT 1 FROM society_payment_request_policies policy
       WHERE policy.request_id = NEW.request_id AND CASE
         WHEN NOT json_valid(policy.approved_channels_json) THEN 0
         WHEN json_type(policy.approved_channels_json) <> 'array' THEN 0
         WHEN json_array_length(policy.approved_channels_json) < 1 OR json_array_length(policy.approved_channels_json) > 3 THEN 0
         WHEN EXISTS (SELECT 1 FROM json_each(policy.approved_channels_json) channel
           WHERE channel.type <> 'text' OR channel.value NOT IN ('bank_transfer','mobile_money','gateway')) THEN 0
         WHEN (SELECT COUNT(*) FROM json_each(policy.approved_channels_json)) <>
           (SELECT COUNT(DISTINCT channel.value) FROM json_each(policy.approved_channels_json) channel) THEN 0
         ELSE 1 END = 1
     )
     OR (json_extract(NEW.destination_snapshot_json, '$.status') = 'captured' AND (
       json_array_length(json_extract(NEW.destination_snapshot_json, '$.destinations')) < 1
       OR NOT EXISTS (
         SELECT 1 FROM society_payment_request_policies policy, json_each(policy.approved_channels_json) channel
         WHERE policy.request_id = NEW.request_id AND channel.value IN ('bank_transfer','mobile_money')
       )
       OR EXISTS (
         SELECT 1 FROM society_payment_request_policies policy, json_each(policy.approved_channels_json) channel
         WHERE policy.request_id = NEW.request_id AND channel.value IN ('bank_transfer','mobile_money')
           AND NOT EXISTS (
             SELECT 1 FROM json_each(NEW.destination_snapshot_json, '$.destinations') d
             WHERE json_extract(d.value, '$.channel') = channel.value
               AND json_extract(d.value, '$.currency') = NEW.currency
           )
       )
     ))
     OR (json_extract(NEW.destination_snapshot_json, '$.status') = 'not_applicable' AND (
       json_array_length(json_extract(NEW.destination_snapshot_json, '$.destinations')) <> 0
       OR EXISTS (
         SELECT 1 FROM society_payment_request_policies policy, json_each(policy.approved_channels_json) channel
         WHERE policy.request_id = NEW.request_id AND channel.value IN ('bank_transfer','mobile_money')
       )
     ))
     OR EXISTS (
       SELECT 1 FROM json_each(NEW.destination_snapshot_json, '$.destinations') d
       WHERE COALESCE(json_type(d.value, '$.assignmentId'), '') <> 'integer'
         OR COALESCE(json_type(d.value, '$.receivingAccountId'), '') <> 'integer'
         OR NOT EXISTS (
           SELECT 1 FROM society_scope_receiving_accounts sa
           JOIN society_receiving_accounts ra ON ra.id = sa.receiving_account_id
           JOIN society_payment_request_policies policy ON policy.request_id = NEW.request_id
           WHERE sa.id = json_extract(d.value, '$.assignmentId')
             AND ra.id = json_extract(d.value, '$.receivingAccountId')
             AND sa.scope_id = NEW.scope_id AND sa.status = 'active' AND ra.status = 'active'
             AND ra.currency = NEW.currency AND ra.channel = json_extract(d.value, '$.channel')
             AND ra.public_ref = json_extract(d.value, '$.receivingAccountPublicRef')
             AND ra.account_identifier_ciphertext = json_extract(d.value, '$.accountIdentifierCiphertext')
             AND ra.encryption_key_version = json_extract(d.value, '$.encryptionKeyVersion')
             AND ${encryptedIdentifierShape('ra.account_identifier_ciphertext', 'ra.encryption_key_version')}
             AND EXISTS (SELECT 1 FROM json_each(policy.approved_channels_json) ch WHERE ch.value = ra.channel)
         )
     )
   BEGIN
     SELECT RAISE(ABORT, 'Obligation destination snapshot must contain valid approved encrypted destinations');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_obligation_destination_snapshot_immutable
   BEFORE UPDATE OF destination_snapshot_json ON society_payment_obligations
   WHEN NOT EXISTS (
     SELECT 1 FROM society_payment_legacy_destination_resolutions resolution
     WHERE resolution.obligation_id = OLD.id AND resolution.decision = 'resolved'
       AND resolution.destination_snapshot_json = NEW.destination_snapshot_json
       AND NEW.destination_snapshot_json <> OLD.destination_snapshot_json
   )
   BEGIN
     SELECT RAISE(ABORT, 'Society obligation destination snapshots are immutable except for an evidence-backed PHANTOM resolution');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_attempt_no_replace_conflict
   BEFORE INSERT ON society_payment_attempts
   WHEN EXISTS (
     SELECT 1 FROM society_payment_attempts existing
     WHERE existing.id = NEW.id OR existing.public_ref = NEW.public_ref
       OR (existing.payer_link_id = NEW.payer_link_id
         AND existing.idempotency_key_hash = NEW.idempotency_key_hash)
       OR (NEW.provider_transaction_ref IS NOT NULL
         AND existing.provider_name = NEW.provider_name
         AND existing.provider_account_ref = NEW.provider_account_ref
         AND existing.provider_transaction_ref = NEW.provider_transaction_ref)
   )
   BEGIN
     SELECT RAISE(ABORT, 'Society payment attempt identity already exists and cannot be replaced');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_gateway_attempts_disabled_insert
   BEFORE INSERT ON society_payment_attempts
   WHEN NEW.channel = 'gateway'
   BEGIN
     SELECT RAISE(ABORT, 'Gateway attempts are disabled until an isolated settlement authority is implemented');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_gateway_attempts_disabled_update
   BEFORE UPDATE ON society_payment_attempts
   WHEN OLD.channel = 'gateway' OR NEW.channel = 'gateway'
   BEGIN
     SELECT RAISE(ABORT, 'Gateway attempts are read-only while gateway settlement is disabled');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_attempt_initial_state
   BEFORE INSERT ON society_payment_attempts
   WHEN NEW.status <> 'created'
     OR (NEW.channel = 'gateway' AND NEW.initialization_state <> 'prepared')
     OR (NEW.channel <> 'gateway' AND NEW.initialization_state <> 'outcome_unknown')
     OR (NEW.channel = 'gateway' AND EXISTS (
       SELECT 1 FROM society_payment_obligation_reservations reservation
       WHERE reservation.obligation_id = NEW.obligation_id AND reservation.state <> 'released'
     ))
     OR (NEW.channel = 'gateway' AND NOT EXISTS (
       SELECT 1 FROM society_payment_profiles p
       JOIN society_payment_profile_configs c ON c.id = NEW.profile_config_id AND c.profile_id = p.id
       JOIN society_payment_obligations o ON o.id = NEW.obligation_id
       JOIN society_payment_requests r ON r.id = o.request_id
       JOIN society_payment_request_policies pol ON pol.request_id = r.id
       JOIN society_payment_profile_assignments pa ON pa.profile_id = p.id AND pa.scope_id = o.scope_id
         AND pa.purpose_key = pol.purpose_key AND pa.status = 'active'
       WHERE p.id = NEW.merchant_profile_id AND p.status = 'active'
         AND c.mode = NEW.provider_mode_snapshot
         AND c.config_version = NEW.profile_config_version_snapshot
         AND p.provider_key = NEW.provider_key_snapshot
         AND ((NEW.provider_name IS NULL AND NEW.provider_account_ref IS NULL AND NEW.provider_transaction_ref IS NULL)
           OR (p.provider_key = NEW.provider_name AND p.public_ref = NEW.provider_account_ref AND NEW.provider_transaction_ref IS NOT NULL))
         AND c.application_identity = NEW.application_identity_snapshot
         AND c.secret_binding_ref = NEW.secret_binding_ref_snapshot
         AND (NEW.secret_binding_version_snapshot IS NULL OR c.secret_binding_version = NEW.secret_binding_version_snapshot)
         AND NEW.currency IN (SELECT value FROM json_each(c.currencies_json))
         AND json_array_length(c.channels_json) > 0
     ))
     OR (NEW.channel <> 'gateway' AND (NEW.merchant_profile_id IS NOT NULL OR NEW.profile_config_id IS NOT NULL
       OR NEW.provider_key_snapshot IS NOT NULL OR NEW.provider_mode_snapshot IS NOT NULL
       OR NEW.profile_config_version_snapshot IS NOT NULL OR NEW.application_identity_snapshot IS NOT NULL
       OR NEW.secret_binding_ref_snapshot IS NOT NULL))
   BEGIN
     SELECT RAISE(ABORT, 'Society payment attempt must start with a valid immutable profile snapshot');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_attempt_status_transition
   BEFORE UPDATE OF status ON society_payment_attempts
   WHEN NOT (
     (OLD.status = 'created' AND NEW.status IN ('pending','failed','expired','cancelled','reconciled'))
     OR (OLD.status = 'pending' AND NEW.status IN ('failed','expired','cancelled','reconciled'))
   ) OR (NEW.status = 'reconciled' AND NOT EXISTS (
     SELECT 1 FROM society_payment_records p WHERE p.payment_attempt_id = NEW.id AND p.status = 'pending_confirmation'
   )) OR (NEW.status IN ('failed','expired','cancelled') AND EXISTS (
     SELECT 1 FROM society_payment_records p WHERE p.payment_attempt_id = NEW.id
   ))
   BEGIN
     SELECT RAISE(ABORT, 'Invalid Society payment attempt transition');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_attempt_details_immutable
   BEFORE UPDATE OF public_ref, obligation_id, payer_link_id, channel, amount_minor, currency, fee_minor,
     fee_treatment, idempotency_key_hash, request_hash, destination_snapshot_json, created_at,
     merchant_profile_id, profile_config_id, provider_key_snapshot, provider_mode_snapshot,
     profile_config_version_snapshot, application_identity_snapshot, secret_binding_ref_snapshot,
     secret_binding_version_snapshot, provider_account_identity_snapshot
   ON society_payment_attempts
   BEGIN
     SELECT RAISE(ABORT, 'Society payment attempt terms are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_attempt_immutable_delete
   BEFORE DELETE ON society_payment_attempts
   BEGIN
     SELECT RAISE(ABORT, 'Society payment attempt history is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_attempt_recovery_claim_guard
   BEFORE UPDATE OF recovery_claim_token, recovery_claim_generation, recovery_claim_expires_at ON society_payment_attempts
   WHEN NOT (
     NEW.recovery_claim_token IS NOT NULL
     AND NEW.recovery_claim_generation = OLD.recovery_claim_generation + 1
     AND NEW.recovery_claim_expires_at > CURRENT_TIMESTAMP
     AND NEW.recovery_claim_expires_at <= datetime('now', '+46 seconds')
     AND (OLD.recovery_claim_token IS NULL OR OLD.recovery_claim_expires_at IS NULL OR OLD.recovery_claim_expires_at <= CURRENT_TIMESTAMP)
     AND OLD.initialization_state IN ('prepared','submitting_claimed','outcome_unknown','manual_review')
   )
   BEGIN
     SELECT RAISE(ABORT, 'Recovery claim must increment generation after the prior lease expires');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_initialization_evidence_insert_guard
   BEFORE INSERT ON society_payment_initialization_evidence
   WHEN NEW.evidence_source <> 'synthetic_mock'
     OR NEW.attempt_public_ref <> NEW.original_attempt_reference
     OR NEW.provider_transaction_reference <> NEW.attempt_public_ref
     OR length(NEW.evidence_nonce) < 16
     OR length(NEW.evidence_digest) <> 64
     OR NEW.evidence_digest GLOB '*[^0-9a-f]*'
     OR julianday(NEW.verified_at) IS NULL
     OR julianday(NEW.verified_at) < julianday('now', '-5 minutes')
     OR julianday(NEW.verified_at) > julianday('now', '+60 seconds')
     OR NOT EXISTS (
       SELECT 1 FROM society_payment_attempts a
       WHERE a.id = NEW.attempt_id AND a.public_ref = NEW.attempt_public_ref
         AND a.channel = 'gateway' AND a.status = 'created'
         AND a.amount_minor = NEW.amount_minor AND a.currency = NEW.currency
         AND a.provider_mode_snapshot = NEW.provider_mode
         AND a.provider_account_identity_snapshot = NEW.provider_account_identity
         AND a.recovery_claim_token = NEW.recovery_claim_token
         AND a.recovery_claim_generation = NEW.recovery_claim_generation
         AND a.recovery_claim_expires_at > CURRENT_TIMESTAMP
     )
   BEGIN
     SELECT RAISE(ABORT, 'Initialization evidence does not match the active synthetic recovery claim');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_initialization_evidence_consume_guard
   BEFORE UPDATE OF consumed_at, consumed_generation ON society_payment_initialization_evidence
   WHEN OLD.consumed_at IS NOT NULL OR NEW.consumed_at IS NULL
     OR NEW.consumed_generation <> NEW.recovery_claim_generation
     OR NOT EXISTS (
       SELECT 1 FROM society_payment_attempts a
       WHERE a.id = NEW.attempt_id AND a.recovery_evidence_id = NEW.id
         AND a.recovery_claim_token = NEW.recovery_claim_token
         AND a.recovery_claim_generation = NEW.recovery_claim_generation
         AND a.recovery_claim_expires_at > CURRENT_TIMESTAMP
         AND a.initialization_state = 'pending_provider'
     )
   BEGIN
     SELECT RAISE(ABORT, 'Initialization evidence can be consumed once by its current recovery claim');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_initialization_evidence_immutable_update
   BEFORE UPDATE ON society_payment_initialization_evidence
   WHEN NEW.id <> OLD.id OR NEW.attempt_id <> OLD.attempt_id OR NEW.attempt_public_ref <> OLD.attempt_public_ref
     OR NEW.original_attempt_reference <> OLD.original_attempt_reference
     OR NEW.provider_transaction_reference <> OLD.provider_transaction_reference
     OR NEW.provider_transaction_id <> OLD.provider_transaction_id
     OR NEW.provider_account_identity <> OLD.provider_account_identity OR NEW.provider_mode <> OLD.provider_mode
     OR NEW.amount_minor <> OLD.amount_minor OR NEW.currency <> OLD.currency OR NEW.provider_status <> OLD.provider_status
     OR NEW.evidence_source <> OLD.evidence_source OR NEW.evidence_nonce <> OLD.evidence_nonce
     OR NEW.evidence_digest <> OLD.evidence_digest OR NEW.verified_at <> OLD.verified_at
     OR NEW.recovery_claim_token <> OLD.recovery_claim_token
     OR NEW.recovery_claim_generation <> OLD.recovery_claim_generation
     OR OLD.consumed_at IS NOT NULL
   BEGIN
     SELECT RAISE(ABORT, 'Initialization evidence is immutable except for one-time consumption');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_initialization_evidence_immutable_delete
   BEFORE DELETE ON society_payment_initialization_evidence
   BEGIN
     SELECT RAISE(ABORT, 'Initialization evidence is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_recovery_audit_claim_guard
   BEFORE INSERT ON society_payment_audit
   WHEN NEW.action LIKE 'payment.gateway_attempt.recovery_%'
     AND (NEW.recovery_claim_token IS NULL OR NEW.recovery_claim_generation IS NULL
       OR NOT EXISTS (
         SELECT 1 FROM society_payment_attempts a
         WHERE a.public_ref = NEW.record_id
           AND a.recovery_claim_token = NEW.recovery_claim_token
           AND a.recovery_claim_generation = NEW.recovery_claim_generation
           AND a.recovery_claim_expires_at > CURRENT_TIMESTAMP
           AND a.initialization_state IN ('manual_review','pending_provider')
       ))
   BEGIN
     SELECT RAISE(ABORT, 'Recovery audit requires the current unexpired claim generation');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_attempt_initialization_state_transition
   BEFORE UPDATE OF initialization_state ON society_payment_attempts
   WHEN NEW.initialization_state = 'failed_terminal'
     OR NOT (
       (OLD.initialization_state = 'prepared' AND NEW.initialization_state IN ('submitting_claimed','manual_review'))
       OR (OLD.initialization_state = 'submitting_claimed' AND NEW.initialization_state IN ('outcome_unknown','pending_provider','manual_review'))
       OR (OLD.initialization_state IN ('prepared','submitting_claimed','pending_provider','outcome_unknown','manual_review')
         AND NEW.initialization_state = 'verified')
       OR (OLD.initialization_state IN ('outcome_unknown','manual_review') AND NEW.initialization_state IN ('pending_provider','manual_review'))
       OR (OLD.initialization_state = NEW.initialization_state)
     )
     OR (NEW.initialization_state = 'pending_provider' AND OLD.initialization_state <> 'submitting_claimed'
       AND NOT EXISTS (
         SELECT 1 FROM society_payment_initialization_evidence e
         WHERE e.id = NEW.recovery_evidence_id AND e.attempt_id = NEW.id
           AND e.recovery_claim_token = NEW.recovery_claim_token
           AND e.recovery_claim_generation = NEW.recovery_claim_generation
           AND e.provider_status IN ('pending','succeeded')
           AND e.consumed_at IS NULL
       ))
     OR (NEW.initialization_state = 'manual_review' AND COALESCE(NEW.initialization_recovery_code, '') <> 'RESERVATION_ACQUISITION_LOST'
       AND (NEW.recovery_claim_token IS NULL OR NEW.recovery_claim_expires_at <= CURRENT_TIMESTAMP))
   BEGIN
     SELECT RAISE(ABORT, 'Invalid or unverified Society payment initialization recovery transition');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_reservation_no_replace_conflict
   BEFORE INSERT ON society_payment_obligation_reservations
   WHEN EXISTS (
     SELECT 1 FROM society_payment_obligation_reservations existing
     WHERE existing.obligation_id = NEW.obligation_id OR existing.attempt_public_ref = NEW.attempt_public_ref
   )
   BEGIN
     SELECT RAISE(ABORT, 'Society obligation reservation identity already exists and cannot be replaced');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_reservation_insert_guard
   BEFORE INSERT ON society_payment_obligation_reservations
   WHEN NEW.state <> 'reserved' OR NOT EXISTS (
     SELECT 1 FROM society_payment_attempts a
     WHERE a.public_ref = NEW.attempt_public_ref AND a.obligation_id = NEW.obligation_id
       AND a.amount_minor = NEW.amount_minor AND a.currency = NEW.currency
       AND a.channel = 'gateway' AND a.initialization_state IN ('prepared','submitting_claimed')
   )
   BEGIN
     SELECT RAISE(ABORT, 'Reservation must bind the exact prepared gateway attempt');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_reservation_update_guard
   BEFORE UPDATE ON society_payment_obligation_reservations
   WHEN NEW.obligation_id IS NOT OLD.obligation_id
     OR NEW.attempt_public_ref IS NOT OLD.attempt_public_ref
     OR NEW.amount_minor IS NOT OLD.amount_minor
     OR NEW.currency IS NOT OLD.currency
     OR NEW.state = 'released'
     OR (NEW.attempt_public_ref = OLD.attempt_public_ref
       AND (NEW.state <> OLD.state OR NEW.recovery_claim_token IS NOT OLD.recovery_claim_token
         OR NEW.recovery_claim_generation <> OLD.recovery_claim_generation)
       AND NOT EXISTS (
         SELECT 1 FROM society_payment_attempts a
         WHERE a.public_ref = NEW.attempt_public_ref AND a.obligation_id = NEW.obligation_id
           AND a.recovery_claim_token IS NEW.recovery_claim_token
           AND a.recovery_claim_generation = NEW.recovery_claim_generation
           AND ((NEW.state = 'blocked_unknown' AND a.initialization_state = 'outcome_unknown'
               AND NEW.recovery_claim_token IS NULL AND NEW.recovery_claim_generation = 0)
             OR (a.recovery_claim_expires_at > CURRENT_TIMESTAMP
               AND ((NEW.state = 'blocked_unknown' AND a.initialization_state = 'manual_review')
                 OR (NEW.state = 'reserved' AND a.initialization_state = 'pending_provider'
                   AND a.recovery_evidence_id IS NOT NULL))))
       ))
   BEGIN
     SELECT RAISE(ABORT, 'Reservation updates require a live matching recovery claim; terminal release is disabled pending a database-verifiable authorization boundary');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_reservation_immutable_delete
   BEFORE DELETE ON society_payment_obligation_reservations
   BEGIN
     SELECT RAISE(ABORT, 'Society payment reservation history is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_direct_initial_state
   BEFORE INSERT ON society_direct_payment_submissions
   WHEN NEW.status <> 'pending_review' OR NEW.reviewed_by_profile_id IS NOT NULL OR NEW.reviewed_at IS NOT NULL
   BEGIN
     SELECT RAISE(ABORT, 'Direct payment submissions must begin pending review');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_direct_status_transition
   BEFORE UPDATE OF status ON society_direct_payment_submissions
   WHEN NOT (OLD.status = 'pending_review' AND NEW.status IN ('verified','rejected','withdrawn'))
     OR (NEW.status = 'verified' AND EXISTS (
       SELECT 1 FROM society_payment_obligation_payers payer
       WHERE payer.id = NEW.payer_link_id AND payer.payer_kind = 'member'
         AND payer.member_profile_id = NEW.reviewed_by_profile_id
     ))
     OR (NEW.status = 'verified' AND NOT EXISTS (
       SELECT 1 FROM society_payment_records p
       WHERE p.direct_submission_id = NEW.id AND p.status = 'pending_confirmation'
         AND p.obligation_id = NEW.obligation_id
         AND p.payer_link_id = NEW.payer_link_id
         AND p.scope_id = NEW.scope_id
         AND p.amount_minor = NEW.amount_claimed_minor
         AND p.currency = NEW.currency
     ))
   BEGIN
     SELECT RAISE(ABORT, 'Invalid Society direct-payment submission transition');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_direct_details_immutable
   BEFORE UPDATE OF obligation_id, payer_link_id, scope_id, receiving_account_id, destination_snapshot_json,
     amount_claimed_minor, currency, channel, transaction_reference, normalized_reference, submitted_at
   ON society_direct_payment_submissions
   BEGIN
     SELECT RAISE(ABORT, 'Submitted Society direct-payment terms are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_direct_evidence_attach_once
   BEFORE UPDATE OF evidence_object_key, evidence_sha256, evidence_content_type, evidence_size_bytes
   ON society_direct_payment_submissions
   WHEN NOT (OLD.status = 'pending_review' AND NEW.status = 'pending_review'
     AND OLD.evidence_object_key IS NULL AND NEW.evidence_object_key IS NOT NULL
     AND NEW.evidence_sha256 IS NOT NULL AND NEW.evidence_content_type IS NOT NULL
     AND NEW.evidence_size_bytes IS NOT NULL)
   BEGIN
     SELECT RAISE(ABORT, 'Private Society payment evidence may be attached once while pending review');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_gateway_settlement_disabled_source
   BEFORE INSERT ON society_payment_records
   WHEN NEW.channel = 'gateway' OR NEW.payment_attempt_id IS NOT NULL
     OR NEW.confirmation_source = 'provider_reconciled'
   BEGIN
     SELECT RAISE(ABORT, 'Provider-sourced payment records are disabled pending an isolated settlement authority');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_record_source_guard
   BEFORE INSERT ON society_payment_records
   WHEN NEW.status <> 'pending_confirmation'
     OR NEW.channel = 'gateway'
     OR NEW.payment_attempt_id IS NOT NULL
     OR NEW.confirmation_source = 'provider_reconciled'
     OR (NEW.direct_submission_id IS NOT NULL AND (
       NEW.merchant_profile_id IS NOT NULL OR NEW.profile_config_id IS NOT NULL
       OR NEW.provider_mode_snapshot IS NOT NULL OR NEW.application_identity_snapshot IS NOT NULL
       OR NEW.secret_binding_ref_snapshot IS NOT NULL OR NOT EXISTS (
         SELECT 1 FROM society_direct_payment_submissions d
         WHERE d.id = NEW.direct_submission_id AND d.status = 'pending_review'
           AND d.obligation_id = NEW.obligation_id AND d.payer_link_id = NEW.payer_link_id
           AND d.scope_id = NEW.scope_id AND d.amount_claimed_minor = NEW.amount_minor
           AND d.currency = NEW.currency AND d.receiving_account_id = NEW.receiving_account_id
       )
     )) OR (NEW.payment_attempt_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM society_payment_attempts a
       JOIN society_payment_obligations o ON o.id = a.obligation_id
       WHERE a.id = NEW.payment_attempt_id AND a.status IN ('created','pending')
         AND a.channel = 'gateway' AND a.obligation_id = NEW.obligation_id AND a.payer_link_id = NEW.payer_link_id
         AND o.scope_id = NEW.scope_id AND a.amount_minor = NEW.amount_minor
         AND a.currency = NEW.currency AND a.provider_name = NEW.provider_name
         AND a.provider_account_ref = NEW.provider_account_ref
         AND a.provider_transaction_ref = NEW.provider_transaction_ref
         AND a.merchant_profile_id = NEW.merchant_profile_id
         AND a.profile_config_id = NEW.profile_config_id
         AND a.provider_key_snapshot = NEW.provider_key_snapshot
         AND a.provider_mode_snapshot = NEW.provider_mode_snapshot
         AND a.profile_config_version_snapshot = NEW.profile_config_version_snapshot
         AND a.application_identity_snapshot = NEW.application_identity_snapshot
         AND a.secret_binding_ref_snapshot = NEW.secret_binding_ref_snapshot
         AND a.secret_binding_version_snapshot IS NEW.secret_binding_version_snapshot
         AND a.provider_account_identity_snapshot IS NEW.provider_account_identity_snapshot
     ))
   BEGIN
     SELECT RAISE(ABORT, 'Society payment source or merchant profile snapshot is not confirmable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_record_immutable_update
   BEFORE UPDATE OF public_ref, obligation_id, payer_link_id, scope_id, payment_attempt_id, direct_submission_id,
     amount_minor, currency, fee_minor, fee_treatment, channel, provider_name, provider_account_ref,
     provider_transaction_ref, receiving_account_id, destination_snapshot_json, confirmation_source,
     confirmed_by_profile_id, created_at, merchant_profile_id, profile_config_id, provider_key_snapshot,
     provider_mode_snapshot, profile_config_version_snapshot, application_identity_snapshot, secret_binding_ref_snapshot,
     secret_binding_version_snapshot, provider_account_identity_snapshot
   ON society_payment_records
   BEGIN
     SELECT RAISE(ABORT, 'Society payment terms are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_gateway_settlement_disabled_confirmation
   BEFORE UPDATE OF status, confirmed_at ON society_payment_records
   WHEN OLD.channel = 'gateway' OR NEW.channel = 'gateway'
     OR OLD.payment_attempt_id IS NOT NULL OR NEW.payment_attempt_id IS NOT NULL
     OR OLD.confirmation_source = 'provider_reconciled' OR NEW.confirmation_source = 'provider_reconciled'
   BEGIN
     SELECT RAISE(ABORT, 'Provider-sourced confirmation is disabled pending an isolated settlement authority');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_record_confirmation_transition
   BEFORE UPDATE OF status, confirmed_at ON society_payment_records
   WHEN OLD.payment_attempt_id IS NOT NULL OR NEW.payment_attempt_id IS NOT NULL
     OR OLD.confirmation_source = 'provider_reconciled' OR NEW.confirmation_source = 'provider_reconciled'
     OR OLD.channel = 'gateway' OR NEW.channel = 'gateway'
     OR NOT (OLD.status = 'pending_confirmation' AND NEW.status = 'confirmed'
     AND OLD.confirmed_at IS NULL AND NEW.confirmed_at IS NOT NULL
     AND ((NEW.direct_submission_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM society_direct_payment_submissions d WHERE d.id = NEW.direct_submission_id AND d.status = 'verified'
         AND d.reviewed_by_profile_id = NEW.confirmed_by_profile_id
     )) OR (NEW.payment_attempt_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM society_payment_attempts a WHERE a.id = NEW.payment_attempt_id AND a.status = 'reconciled'
     )))
     AND EXISTS (
       SELECT 1 FROM society_payment_obligations o
       WHERE o.id = NEW.obligation_id AND o.status = 'open'
         AND NEW.amount_minor = o.amount_minor - COALESCE((
           SELECT SUM(a.amount_minor) FROM society_payment_allocations a WHERE a.obligation_id = o.id AND a.currency = o.currency
         ),0)
     ))
   BEGIN
     SELECT RAISE(ABORT, 'Society payment cannot be confirmed before its source is verified or reconciled');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_payment_record_immutable_delete
   BEFORE DELETE ON society_payment_records
   BEGIN
     SELECT RAISE(ABORT, 'Confirmed Society payment records are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_receipt_confirmed_payer_guard
   BEFORE INSERT ON society_payment_receipts
   WHEN NOT EXISTS (
     SELECT 1 FROM society_payment_records p
     JOIN society_payment_obligation_payers payer ON payer.id = p.payer_link_id
     WHERE p.id = NEW.payment_id AND p.status = 'confirmed'
       AND ((NEW.generated_by_kind = 'member' AND payer.payer_kind = 'member' AND payer.member_profile_id = NEW.generated_by_member_profile_id)
         OR (NEW.generated_by_kind = 'cgm_student' AND payer.payer_kind = 'cgm_student' AND payer.student_id = NEW.generated_by_student_id))
   )
   BEGIN
     SELECT RAISE(ABORT, 'Receipt is available only to the confirmed payment owner');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_receipt_immutable_update
   BEFORE UPDATE ON society_payment_receipts
   BEGIN
     SELECT RAISE(ABORT, 'Issued Society receipts are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_receipt_immutable_delete
   BEFORE DELETE ON society_payment_receipts
   BEGIN
     SELECT RAISE(ABORT, 'Issued Society receipts are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_gateway_settlement_disabled_allocation
   BEFORE INSERT ON society_payment_allocations
   WHEN EXISTS (
     SELECT 1 FROM society_payment_records p WHERE p.id = NEW.payment_id
       AND (p.channel = 'gateway' OR p.payment_attempt_id IS NOT NULL
         OR p.confirmation_source = 'provider_reconciled')
   )
   BEGIN
     SELECT RAISE(ABORT, 'Provider-sourced allocation is disabled pending an isolated settlement authority');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_allocation_consistency
   BEFORE INSERT ON society_payment_allocations
   WHEN EXISTS (
     SELECT 1 FROM society_payment_records p WHERE p.id = NEW.payment_id
       AND (p.channel = 'gateway' OR p.payment_attempt_id IS NOT NULL
         OR p.confirmation_source = 'provider_reconciled')
   ) OR NOT EXISTS (
     SELECT 1 FROM society_payment_records p
     JOIN society_payment_obligations o ON o.id = NEW.obligation_id
     WHERE p.id = NEW.payment_id AND p.status = 'confirmed' AND p.scope_id = o.scope_id
       AND p.obligation_id = NEW.obligation_id
       AND p.currency = NEW.currency AND o.currency = NEW.currency
       AND ((p.direct_submission_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM society_direct_payment_submissions d WHERE d.id = p.direct_submission_id AND d.status = 'verified'
       )) OR (p.payment_attempt_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM society_payment_attempts a WHERE a.id = p.payment_attempt_id AND a.status = 'reconciled'
       )))
       AND COALESCE((SELECT SUM(a.amount_minor) FROM society_payment_allocations a WHERE a.payment_id = p.id), 0) + NEW.amount_minor <= p.amount_minor
       AND COALESCE((SELECT SUM(a.amount_minor) FROM society_payment_allocations a WHERE a.obligation_id = o.id), 0) + NEW.amount_minor <= o.amount_minor
   )
   BEGIN
     SELECT RAISE(ABORT, 'Inconsistent or excessive Society payment allocation');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_allocation_immutable_update
   BEFORE UPDATE ON society_payment_allocations
   BEGIN
     SELECT RAISE(ABORT, 'Society payment allocations are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_allocation_immutable_delete
   BEFORE DELETE ON society_payment_allocations
   BEGIN
     SELECT RAISE(ABORT, 'Society payment allocations are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_refund_initial_state
   BEFORE INSERT ON society_payment_refunds
   WHEN NEW.status <> 'pending_phantom_approval' OR NEW.approved_by_profile_id IS NOT NULL OR NEW.approved_at IS NOT NULL
   BEGIN
     SELECT RAISE(ABORT, 'Refunds must begin pending PHANTOM approval');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_refund_insert_guard
   BEFORE INSERT ON society_payment_refunds
   WHEN NOT EXISTS (
     SELECT 1 FROM society_payment_records p
     WHERE p.id = NEW.payment_id AND p.status = 'confirmed' AND p.currency = NEW.currency
       AND p.merchant_profile_id IS NEW.merchant_profile_id
       AND p.profile_config_id IS NEW.profile_config_id
       AND p.provider_key_snapshot IS NEW.provider_key_snapshot
       AND p.provider_mode_snapshot IS NEW.provider_mode_snapshot
       AND p.profile_config_version_snapshot IS NEW.profile_config_version_snapshot
       AND p.application_identity_snapshot IS NEW.application_identity_snapshot
       AND p.secret_binding_ref_snapshot IS NEW.secret_binding_ref_snapshot
       AND COALESCE((SELECT SUM(r.amount_minor) FROM society_payment_refunds r
         WHERE r.payment_id = p.id AND r.status NOT IN ('rejected','failed')), 0) + NEW.amount_minor <= p.amount_minor
   )
   BEGIN
     SELECT RAISE(ABORT, 'Refund exceeds confirmed payment or changes its immutable merchant profile');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_refund_details_immutable
   BEFORE UPDATE OF payment_id, amount_minor, currency, requested_by_profile_id, reason, created_at,
     merchant_profile_id, profile_config_id, provider_key_snapshot, provider_mode_snapshot,
     profile_config_version_snapshot, application_identity_snapshot, secret_binding_ref_snapshot,
     secret_binding_version_snapshot, provider_account_identity_snapshot
   ON society_payment_refunds
   BEGIN
     SELECT RAISE(ABORT, 'Society refund request terms are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_refund_status_transition
   BEFORE UPDATE OF status ON society_payment_refunds
   WHEN NOT (
     (OLD.status = 'pending_phantom_approval' AND NEW.status IN ('approved_pending_execution','rejected'))
     OR (OLD.status = 'approved_pending_execution' AND NEW.status IN ('submitted','failed'))
     OR (OLD.status = 'submitted' AND NEW.status IN ('confirmed','failed'))
   )
   BEGIN
     SELECT RAISE(ABORT, 'Invalid Society refund transition');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_refund_approval_guard
   BEFORE UPDATE OF status ON society_payment_refunds
   WHEN NEW.status = 'approved_pending_execution' AND (
     NEW.approved_by_profile_id IS NULL OR NEW.approved_at IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM member_profiles mp
       LEFT JOIN users u ON u.id = mp.user_id
       LEFT JOIN roles r ON r.id = mp.primary_role_id
       WHERE mp.id = NEW.approved_by_profile_id AND mp.status = 'active'
         AND (u.role = 'phantom' OR r.code = 'phantom')
     )
   )
   BEGIN
     SELECT RAISE(ABORT, 'A current PHANTOM approver and approval time are required');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_webhook_event_initial_guard
   BEFORE INSERT ON society_payment_webhook_events
   WHEN NEW.signature_verified <> 1 OR NEW.processing_status <> 'received'
     OR NOT EXISTS (
       SELECT 1 FROM society_payment_profiles p
       JOIN society_payment_profile_configs c ON c.id = NEW.profile_config_id AND c.profile_id = p.id
       WHERE p.id = NEW.merchant_profile_id AND p.provider_key = NEW.provider_key_snapshot
         AND p.provider_key = NEW.provider_name AND p.public_ref = NEW.provider_account_ref
         AND c.mode = NEW.provider_mode_snapshot AND c.config_version = NEW.profile_config_version_snapshot
         AND c.application_identity = NEW.application_identity_snapshot
         AND c.secret_binding_ref = NEW.secret_binding_ref_snapshot
         AND (NEW.secret_binding_version_snapshot IS NULL OR c.secret_binding_version = NEW.secret_binding_version_snapshot)
     )
   BEGIN
     SELECT RAISE(ABORT, 'Webhook event must have a verified signature and exact profile snapshot');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_webhook_event_identity_immutable
   BEFORE UPDATE OF provider_name, provider_account_ref, provider_event_id, event_type, payload_sha256,
     signature_verified, received_at, merchant_profile_id, profile_config_id, provider_key_snapshot,
     provider_mode_snapshot, profile_config_version_snapshot, application_identity_snapshot,
     secret_binding_ref_snapshot, secret_binding_version_snapshot, provider_account_identity_snapshot
   ON society_payment_webhook_events
   BEGIN
     SELECT RAISE(ABORT, 'Webhook event identity and profile snapshot are immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_webhook_event_status_transition
   BEFORE UPDATE OF processing_status ON society_payment_webhook_events
   WHEN NOT ((OLD.processing_status = 'received' AND NEW.processing_status IN ('processing','ignored','failed'))
     OR (OLD.processing_status = 'processing' AND NEW.processing_status IN ('processed','ignored','failed'))
     OR (OLD.processing_status = 'failed' AND NEW.processing_status = 'processing'))
   BEGIN
     SELECT RAISE(ABORT, 'Invalid webhook event processing transition');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_reconciliation_profile_insert_guard
   BEFORE INSERT ON society_payment_reconciliations
   WHEN (NEW.merchant_profile_id IS NULL AND (NEW.profile_config_id IS NOT NULL OR NEW.provider_key_snapshot IS NOT NULL
       OR NEW.provider_mode_snapshot IS NOT NULL OR NEW.profile_config_version_snapshot IS NOT NULL
       OR NEW.application_identity_snapshot IS NOT NULL OR NEW.secret_binding_ref_snapshot IS NOT NULL
       OR NEW.secret_binding_version_snapshot IS NOT NULL OR NEW.provider_account_identity_snapshot IS NOT NULL))
     OR (NEW.merchant_profile_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM society_payment_profiles p
       JOIN society_payment_profile_configs c ON c.id = NEW.profile_config_id AND c.profile_id = p.id
       WHERE p.id = NEW.merchant_profile_id AND p.provider_key = NEW.provider_key_snapshot
         AND c.mode = NEW.provider_mode_snapshot AND c.config_version = NEW.profile_config_version_snapshot
         AND c.application_identity = NEW.application_identity_snapshot
         AND c.secret_binding_ref = NEW.secret_binding_ref_snapshot
         AND (NEW.secret_binding_version_snapshot IS NULL OR c.secret_binding_version = NEW.secret_binding_version_snapshot)
     ))
   BEGIN
     SELECT RAISE(ABORT, 'Reconciliation merchant profile snapshot is inconsistent');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_reconciliation_profile_immutable
   BEFORE UPDATE OF merchant_profile_id, profile_config_id, provider_key_snapshot, provider_mode_snapshot,
     profile_config_version_snapshot, application_identity_snapshot, secret_binding_ref_snapshot,
     secret_binding_version_snapshot, provider_account_identity_snapshot
   ON society_payment_reconciliations
   BEGIN
     SELECT RAISE(ABORT, 'Reconciliation merchant profile snapshot is immutable');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_audit_immutable_update
   BEFORE UPDATE ON society_payment_audit
   BEGIN
     SELECT RAISE(ABORT, 'Society payment audit records are append-only');
   END`,
  `CREATE TRIGGER IF NOT EXISTS trg_sp_audit_immutable_delete
   BEFORE DELETE ON society_payment_audit
   BEGIN
     SELECT RAISE(ABORT, 'Society payment audit records are append-only');
   END`,
] as const;

const triggerNameFromDefinition = (statement: string): string | null =>
  /^CREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z0-9_]+)/i.exec(statement.trim())?.[1] || null;

export const SOCIETY_PAYMENT_TRIGGER_DEFINITIONS = new Map(
  SOCIETY_PAYMENT_TRIGGERS.map((statement) => [triggerNameFromDefinition(statement), statement] as const)
    .filter((entry): entry is readonly [string, string] => Boolean(entry[0])),
);

export const SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_NAME = 'trg_sp_legacy_resolution_initial_guard';
const societyPaymentLegacyResolutionGuard = SOCIETY_PAYMENT_TRIGGER_DEFINITIONS.get(SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_NAME);
if (!societyPaymentLegacyResolutionGuard) throw new Error('Society payment legacy-resolution guard definition is missing');
export const SOCIETY_PAYMENT_LEGACY_RESOLUTION_INITIAL_GUARD_SQL = societyPaymentLegacyResolutionGuard;

/**
 * Canonical trigger comparison is deliberately byte-exact after removing only
 * SQLite's documented storage omission of `IF NOT EXISTS` from CREATE TRIGGER.
 * Whitespace, comments, quoting, and token boundaries can change SQL meaning;
 * this is not a parser and must never claim semantic equivalence.
 */
export const normalizeSqliteTriggerDefinition = (definition: unknown): string | null => {
  if (typeof definition !== 'string') return null;
  const source = definition.trim();
  if (!/^CREATE\s+TRIGGER\b/i.test(source)) return null;
  return source.replace(/^CREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?/i, 'CREATE TRIGGER ');
};

export const SOCIETY_PAYMENT_REQUIRED_TRIGGERS = [
  'trg_sp_profile_initial_state',
  'trg_sp_profile_identity_immutable',
  'trg_sp_profile_status_transition',
  'trg_sp_profile_config_initial_guard',
  'trg_sp_profile_config_binding_version_guard',
  'trg_sp_profile_config_immutable_update',
  'trg_sp_profile_config_immutable_delete',
  'trg_sp_profile_assignment_initial_guard',
  'trg_sp_profile_assignment_immutable',
  'trg_sp_profile_assignment_status_transition',
  'trg_sp_scope_relationship_insert',
  'trg_sp_scope_account_assignment_insert_guard',
  'trg_sp_scope_account_assignment_identity_immutable',
  'trg_sp_scope_account_assignment_status_transition',
  'trg_sp_scope_account_assignment_immutable_delete',
  'trg_sp_event_participant_initial_guard',
  'trg_sp_event_participant_status_transition',
  'trg_sp_event_participant_immutable_delete',
  'trg_sp_obligation_payer_event_service_eligibility',
  'trg_sp_obligation_payer_immutable_update',
  'trg_sp_obligation_payer_immutable_delete',
  'trg_sp_scope_account_assignment_audit_insert',
  'trg_sp_scope_account_assignment_audit_revoke',
  'trg_sp_event_participant_audit_insert',
  'trg_sp_event_participant_audit_deactivate',
  'trg_sp_legacy_resolution_initial_guard',
  'trg_sp_legacy_resolution_audit_and_snapshot',
  'trg_sp_legacy_resolution_immutable_update',
  'trg_sp_legacy_resolution_immutable_delete',
  'trg_sp_receiving_account_initial_state',
  'trg_sp_receiving_account_ciphertext_shape',
  'trg_sp_receiving_account_activation_ciphertext_guard',
  'trg_sp_receiving_account_details_immutable',
  'trg_sp_receiving_account_status_transition',
  'trg_sp_payment_request_policy_initial_guard',
  'trg_sp_payment_request_channel_policy_guard',
  'trg_sp_payment_request_policy_immutable',
  'trg_sp_payment_request_policy_immutable_delete',
  'trg_sp_payment_request_terms_immutable',
  'trg_sp_payment_request_status_transition',
  'trg_sp_direct_review_initial_guard',
  'trg_sp_direct_review_immutable_update',
  'trg_sp_direct_review_immutable_delete',
  'trg_sp_direct_resubmission_guard',
  'trg_sp_direct_reviewed_transition_guard',
  'trg_sp_scope_relationship_update',
  'trg_sp_obligation_destination_snapshot_guard',
  'trg_sp_obligation_destination_snapshot_immutable',
  'trg_sp_attempt_no_replace_conflict',
  'trg_sp_gateway_attempts_disabled_insert',
  'trg_sp_gateway_attempts_disabled_update',
  'trg_sp_attempt_initial_state',
  'trg_sp_attempt_status_transition',
  'trg_sp_attempt_immutable_delete',
  'trg_sp_attempt_details_immutable',
  'trg_sp_attempt_recovery_claim_guard',
  'trg_sp_initialization_evidence_insert_guard',
  'trg_sp_initialization_evidence_consume_guard',
  'trg_sp_initialization_evidence_immutable_update',
  'trg_sp_initialization_evidence_immutable_delete',
  'trg_sp_recovery_audit_claim_guard',
  'trg_sp_attempt_initialization_state_transition',
  'trg_sp_reservation_no_replace_conflict',
  'trg_sp_reservation_insert_guard',
  'trg_sp_reservation_update_guard',
  'trg_sp_reservation_immutable_delete',
  'trg_sp_direct_initial_state',
  'trg_sp_direct_status_transition',
  'trg_sp_direct_details_immutable',
  'trg_sp_direct_evidence_attach_once',
  'trg_sp_gateway_settlement_disabled_source',
  'trg_sp_payment_record_source_guard',
  'trg_sp_payment_record_immutable_update',
  'trg_sp_gateway_settlement_disabled_confirmation',
  'trg_sp_payment_record_confirmation_transition',
  'trg_sp_payment_record_immutable_delete',
  'trg_sp_receipt_confirmed_payer_guard',
  'trg_sp_receipt_immutable_update',
  'trg_sp_receipt_immutable_delete',
  'trg_sp_gateway_settlement_disabled_allocation',
  'trg_sp_allocation_consistency',
  'trg_sp_allocation_immutable_update',
  'trg_sp_allocation_immutable_delete',
  'trg_sp_refund_initial_state',
  'trg_sp_refund_insert_guard',
  'trg_sp_refund_details_immutable',
  'trg_sp_refund_status_transition',
  'trg_sp_refund_approval_guard',
  'trg_sp_webhook_event_initial_guard',
  'trg_sp_webhook_event_identity_immutable',
  'trg_sp_webhook_event_status_transition',
  'trg_sp_reconciliation_profile_insert_guard',
  'trg_sp_reconciliation_profile_immutable',
  'trg_sp_audit_immutable_update',
  'trg_sp_audit_immutable_delete',
] as const;
