# R3.5.10 — Trusted Audit and Emergency Recorder Architecture

**Disposition:** future design requirement only. No primary recorder, emergency recorder, archive, watchdog, identity, key, owner, product or deployment was evidenced as implemented or qualified. No account or audit store was accessed.

## Threat boundary

Application audit rows and trigger-generated audit are in the same D1 domain as application writers/schema capability. They can support operational traceability but are not independent evidence against a privileged DB/deploy actor. A local hash or append-only trigger does not independently prove caller, source, completeness, durable retention or restore high-water. No actor—PHANTOM included—may erase originals, create institution-origin truth, or claim financial finality on an audit label alone.

## Proposed two-path model (unselected)

1. **Primary durable recorder:** independent administrative/security domain; separate identity and key custody; append-only sequence with signed canonical event envelopes; synchronous acknowledgment before protected state effect; capture actor, exact action/target, reason, policy, source evidence hash, intent version, nonce, state before/after, build/schema identity, timestamp source and outcome. Detect missing sequence, duplicate, reorder, altered event and retention failure. Financial action remains pending if no durable receipt.
2. **Restrictive-only emergency recorder:** independently administered, separately keyed, tamper-evident monotonic sequence and durable acknowledgment. Allow only suspend, deny, quarantine, revoke or hold; never initiate/approve settlement, change recipient, delete evidence, clear restore hold, release funds or create finality. Reconcile to primary recorder before normal operations restart.
3. **Fail-closed watchdog:** if neither recorder is available, block privileged mutable actions and all financial finality. A “log after action” exception is not allowed. Any externally qualified emergency stop is a distinct control, not an undocumented bypass.

These are requirements only, not a named cloud product selection. PHANTOM retains governance and zero-delegate target; emergency recording must not become a delegate or silently narrow PHANTOM’s mandate. PHANTOM must still not impersonate institution or SA.

## Qualification cases

Test with unique synthetic identities/keys: event signature and canonicalization; sequencing under concurrency; duplicate/replay; tamper/truncation/deletion; full-content witness/high-water; primary outage; emergency outage; both recorder outage; acknowledgement loss; rollback/restore; clock skew; key rotation/revocation; operator compromise; PHANTOM solo mode; emergency command allowlist; reconciliation and audit gap response. Demonstrate that an effect cannot precede required receipt. Independent auditor must verify source and evidence rather than rely on implementer-provided screenshots.

## Current evidence and status

R3.5.9’s recorder architecture is a proposal. Current local app audit writers use D1; no external recorder or receipt protocol was found in the reviewed worktree description. R3.5.10 did not access infrastructure or execute tests. The existence of provider or database audit products is not evidence they are configured. Owners, retention, lawful basis, archive domain, key custody and restore operator remain **UNKNOWN / NOT EVIDENCED**. Required condition 1 from R3.5.8 is not satisfied by this report. No finding closes; H-09 and C-03 remain OPEN.
