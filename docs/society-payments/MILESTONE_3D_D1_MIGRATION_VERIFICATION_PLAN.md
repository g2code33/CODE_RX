# Milestone 3D Society Payments — controlled D1 migration verification plan

**Status: PLAN ONLY. Not executed. No production D1 was accessed or modified.**

## Objective

Verify the version 8 additive migration, event/service payer-eligibility trigger, canonical legacy-evidence timestamp checks, resolution audit/snapshot trigger, unique resolution-audit index, and assignment/participant audit triggers against a disposable, isolated D1 database before any production rollout is considered. This is not a deployment authorization and does not authorize live payment activation.

## Preconditions

1. Obtain separate approval for a non-production D1 test resource and an isolated test deployment or migration runner. Do not reuse production bindings, live merchant profiles, production account identifiers, or production secrets.
2. Create a point-in-time clone/snapshot of the exact prior-schema fixture to be tested. Record its schema marker, table row counts, and hashes/exports of the relevant tables before migration.
3. Confirm the clone contains representative existing `society_payment_obligations`, `society_payment_obligation_payers`, `society_scope_receiving_accounts`, and `society_payment_scope_participants` rows, including nullable legacy assignment/registration references. Use synthetic identities and ciphertext only.
4. Disable provider/network egress for the test deployment. Use only synthetic test keys and the mock provider; do not create or activate live profiles.

## Migration procedure

1. Run the normal schema bootstrap against only the isolated clone. Capture its full logs and exit result.
2. Confirm `society_payment_schema_version.version` is 7 only after the new required indexes and triggers are present.
3. Inspect `PRAGMA table_info(society_scope_receiving_accounts)` for nullable `assignment_ref` and `revocation_reason`, and `PRAGMA table_info(society_payment_scope_participants)` for nullable `registration_ref` on the legacy layout. Confirm existing row values and timestamps are unchanged.
4. Query `sqlite_master` to confirm the required version 8 objects are installed, including `trg_sp_obligation_payer_event_service_eligibility`, `trg_sp_legacy_resolution_initial_guard`, `trg_sp_legacy_resolution_audit_and_snapshot`, payer immutability triggers, assignment/participant audit triggers, and the unique `idx_sp_legacy_resolution_audit_once` index. Inspect definitions, not names alone.
5. Run the same bootstrap a second time. Verify it is idempotent: no extra rows, no changed historical identity/timestamps, no duplicate audit entries, and no schema marker regression.

## Database-level behavior checks

Run with transaction rollback after each synthetic case and capture the SQL error/result:

- Insert an event or service obligation-payer link for an active participant registered to the exact entity: accepted.
- Attempt the same for an inactive participant, another event, another service, a member/student kind mismatch, and an unregistered identity: rejected by the database trigger.
- For every timestamp used by historical recovery (`obligation.created_at`, `submission.submitted_at`, `review.reviewed_at`, `assignment.assigned_at`, and non-NULL `assignment.revoked_at`), verify canonical UTC `YYYY-MM-DD HH:MM:SS` validation rejects malformed syntax, impossible calendar dates, invalid components, timezone suffixes, missing required values, and empty strings. Verify valid canonical history and interval boundaries still behave correctly. Do not rewrite historical timestamp data.
- Directly insert valid and invalid legacy-resolution rows. A valid insert must create exactly one audit row and, when resolved, update the obligation snapshot atomically. Inject audit and snapshot failures separately and verify neither resolution nor audit remains committed. Verify a rejected resolution insert leaves no audit event.
- In the same test transaction, race the payer association against participant deactivation using two independent D1 clients. Verify serializable outcomes only: either the payer association commits first and remains historical after later deactivation, or deactivation commits first and the payer/request batch aborts. No committed new payer association may reference a registration that was inactive at its insert boundary.
- Verify pre-existing obligation/payer rows remain present and retrievable after participant deactivation.
- Insert/revoke a valid receiving-account assignment and register/deactivate a participant through direct SQL using a synthetic PHANTOM identity. Verify that each successful mutation receives exactly one append-only central audit row in the same transaction. Install a temporary audit-insert failure trigger in the clone and verify the corresponding mutation rolls back.
- Attempt payer identity update/delete, resolution-history update/delete, and audit update/delete; verify they are rejected. Attempt a duplicate audit row for the same resolution identity and verify the unique index rejects it.
- Verify invalid or incomplete migration state does not advance the payment schema marker and Society Payments operations fail closed with schema-not-ready behavior.

## Failure, retry, and rollback checks

1. On a separate disposable copy, inject a controlled failure for each new additive column and each required trigger/index installation path.
2. Verify the schema marker does not advance when any required migration/index/trigger is refused.
3. Retry after removing the injected failure. Confirm the migration completes without duplicate columns, indexes, triggers, audit rows, or mutation of historical obligation/payer associations.
4. Discard the disposable failure-injection clones after retaining sanitized logs and verification output under the approved test-artifact policy.

## Evidence to retain

- Clone identifier and prior schema marker (no production identifier).
- Before/after row counts and integrity checks for the four relevant data tables.
- Sanitized bootstrap logs, installed trigger/index definitions, and schema marker values.
- SQL case results and transaction rollback evidence.
- Repeat-run/idempotency comparison.
- Confirmation that provider egress was disabled and no live account/profile activation occurred.

## Limits

This plan is not evidence that deployed D1 has migrated successfully. The local SQLite-backed suite is not a substitute for D1’s deployed transaction/DDL behavior. No production access, production migration, deployment, live profile change, or payment activation is part of this plan. Any production migration requires a separate approval, backup/recovery procedure, controlled rollout plan, and post-migration verification.