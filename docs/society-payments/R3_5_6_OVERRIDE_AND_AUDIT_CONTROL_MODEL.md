# R3.5.6 — Override and Audit Control Model

**Status:** proposed design; no code, audit store, cryptographic control, credentials or infrastructure were modified or tested. Board direction is communicated but no formal authority artifact was supplied. R3.4B remains **NOT CLEARED**.

## 1. Override is a command capability, not a truth capability

PHANTOM holds the highest governance and administrative command authority in the target model. Its authenticated command may supersede ordinary roles, permissions, administrative decisions and operating procedures. Every command—including reads of sensitive control data, changes, overrides, failures, denials, retries, partial execution and emergency action—is recorded as a PHANTOM audit event.

An override does **not** transform a command into external evidence, rewrite financial history or allow a direct write around the qualified ledger transition engine. The operation is explicitly classified and routed through the relevant fixed procedure. PHANTOM can direct an allowed action and initiate recovery; the result is recorded as attempted/succeeded/failed/partial/unknown. Provider or bank/Mobile Money facts become verified only when source-origin evidence passes independent verification and ledger-side checks.

## 2. Override classes and required treatment

| Class | PHANTOM power | Required control and event type | Prohibited shortcut |
|---|---|---|---|
| **Role override** | Add, alter, suspend, revoke, restore and supersede application/platform roles; resolve conflicts with ordinary administrators; appoint/reassign/revoke delegates. | `PHANTOM_ROLE_OVERRIDE`; prior/new role and policy version digests; principal, scope, expiry, reason, revocation/cache invalidation receipts; durable audit before effect. | No silent role edit, shared account, unbounded token, or delegate-to-PHANTOM impersonation. |
| **Permission override** | Supersede ordinary permission decisions, grant temporary scoped capabilities or deny/remove them. | `PHANTOM_PERMISSION_OVERRIDE`; exact target/action/resource, scope and duration, prior grant, rule, effect and audit receipt; protected central policy service checks at enforcement boundary. | No client-side/UI-only role check; no hidden standing bypass. |
| **Administrative decision override** | Supersede or reverse an administrative determination within Society mandate. | `PHANTOM_ADMIN_DECISION_OVERRIDE`; prior decision retained; linked successor decision, rationale, authority/policy version, affected parties and notification/review status. | Never delete prior decision or represent the new decision as the old one. |
| **Configuration intervention** | Change approved operational configuration, roll back to a verified version, suspend a feature or stage a policy change. | `PHANTOM_CONFIG_INTERVENTION`; before/after config digest, artifact/build, diff, scope, validation, approvals required by the applicable invariant, rollout and rollback result. Proof-policy changes trigger formal amendment and requalification, not routine hot override. | No direct production mutation without audit, no silent trust-root replacement, no bypass of mandatory proof configuration. |
| **Operational workflow intervention** | Pause, resume within current qualification, quarantine, reject, reroute, safely retry or resolve an administrative queue/workflow. | `PHANTOM_WORKFLOW_INTERVENTION`; current state/version, allowed transition, idempotency/correlation, affected records, side-effect and result status. | No forced transition to a financial final state without exact qualified proof. |
| **Emergency suspension / containment** | Immediately stop affected functions, revoke sessions/credentials through authorized mechanism, freeze dispatch/finality, isolate environment and order preservation. | `PHANTOM_EMERGENCY_SUSPEND` and child events; fail-safe latch/signed emergency record, target scope, trigger, time, effects, revocation results, follow-up reconciliation and clearance requirements. May use independent emergency recorder if main archive is down. | No restart from local flag or unaudited operator assurance. Emergency stop must not wait for an unavailable delegate. |
| **Access revocation** | Remove role, session, API key or assigned capability; request revoke for provider/institution credentials through authorized channel. | `PHANTOM_ACCESS_REVOKE`; target credential/key ID/version (never secret), endpoints, time, acknowledgment, residual sessions/tokens and verification result. | Do not log secret values; do not claim revocation completed before issuer confirms and tests. |
| **Delegation override** | Reassign, narrow, suspend or revoke any delegated portfolio appointment, irrespective of delegate agreement. | `PHANTOM_DELEGATION_CHANGE`; appointing instrument, member identity, portfolio/scope/expiry, grant version, access actions and revocation confirmation. | Assignment alone never grants financial, infrastructure or key access; no member can block PHANTOM or assume PHANTOM identity. |
| **Recovery intervention** | Declare incident, order quarantine, initiate restore/rebuild, freeze outward actions and request evidence/review. | `PHANTOM_RECOVERY_INITIATED`; incident/recovery IDs, restore target, archive heads, credentials, actors, containment status and evidence references. Separate recovery certificate and external monotonic epoch required for restart. | PHANTOM cannot use restore to self-certify database truth or clear missing/divergent evidence. |
| **Financial workflow intervention** | Put transaction on hold/dispute, cancel before dispatch, initiate approved provider operation, request a linked correction/refund/reversal or reconcile an exception. | `PHANTOM_FINANCIAL_INTERVENTION`; transaction/intent, exact operation/amount/currency/account config, reason, command proof, provider idempotency key, audit receipt, external result and independent proof/reference. | No synthetic provider/bank evidence; no direct balance edit; no delete/update of historical event; unknown side effects remain unknown. |
| **Audit access / export** | Read and export audit evidence for oversight and response. | `PHANTOM_AUDIT_ACCESS` / `PHANTOM_AUDIT_EXPORT`; query scope, purpose, filters, recipient, redaction, digest and delivery receipt. | No audit retention change/delete/rewrite permission; no unaudited export or secret leakage. |
| **Authentication/session** | Establish and end privileged PHANTOM sessions. | `PHANTOM_AUTH_SUCCESS`, `PHANTOM_AUTH_FAILURE`, `PHANTOM_SESSION_START/STEP_UP/END/REVOKE`; credential/key version, device/session risk, MFA result, source context and trusted server timestamp. | No anonymous/borrowed/shared session; failed or suspected hostile attempts must also be retained. |

No override category silently suspends the audit requirement. A corrupt or compromised PHANTOM session may be attributed to the authenticated principal/credential, not conclusively to the legitimate human or Board; incident analysis must state that limitation.

## 3. PHANTOM audit event contract

Every PHANTOM command must enter through a qualified audit gateway or native privileged-session proxy covering application, identity, cloud, DB, deployment, key, provider, archive, monitoring and recovery control planes. There is no PHANTOM alternate password, direct shell/API path or unaudited break-glass. If a surface cannot feed signed session/action records into the independent audit boundary before effect, PHANTOM administration of that surface is not qualified. Each authenticated control-plane invocation produces a unique event, including read/export and rejected/failed attempts. A state-changing command has a pre-effect intent record and post-effect result record linked by event/correlation ID, or one atomic accepted event containing intent plus an explicitly pending result followed by result event. No successful nonrestrictive action occurs until durable independent acceptance of its pre-effect event. The gateway records a denied/unavailable-sink result in a separately durable signed ingress journal before rejecting the operation; if neither journal can accept it, no command is processed and a persistent health alarm/sequence counter exposes the gap. If effect/result is uncertain, record `outcome_unknown` and reconcile; never retry as if no side effect occurred.

Minimum event fields:

```text
schema_version; event_id; sequence_domain; monotonic_sequence;
actor_principal_id="PHANTOM"; actor_credential_key_id/version;
authentication/session_id; authentication strength; device/context digest;
action_type; override_class; target_resource_type/id;
portfolio; scope; authorization/policy/delegation version;
previous_state_digest; requested_new_state_digest;
reason/justification; authority-instrument or policy reference;
request_id; idempotency_key; transaction/workflow_id (if applicable);
correlation_id; parent_event_id; server_received_at_utc;
trusted_timestamp/evidence; outcome (accepted/denied/failed/partial/unknown);
error/result code; affected-resource count; external side-effect references;
source-evidence references and content digests (never secret payloads);
service/build/schema/procedure/config digests; archive receipt(s);
record_hash; prior_record_hash; PHANTOM signature; archive/witness signatures.
```

Event time is generated by a qualified trusted time source, with monotonic sequence/counter and bounded clock uncertainty recorded. Client-provided times are auxiliary only. PHANTOM's action is signed by a protected key unavailable to the general application. The server signs/attests receipt and independent archive domains anchor the hash chain and sequence/high-water. An event lacking valid signatures, time provenance or sequence continuity is an audit exception, not accepted evidence.

Sensitive personal/financial payloads and credentials are not copied into logs. The event binds immutable source-artifact digests and access-controlled references. Confidentiality, minimization, legal hold, retention and deletion policy remain D-09/D-10 decisions; hash linkage does not eliminate privacy obligations.

## 4. Tamper evidence, independence and historical retention

Target controls require all of the following before any assurance claim:

1. A strictly sequenced, hash-linked event stream with PHANTOM signature, server receipt signature and a trusted timestamp/counter; canonical serialization/version and signing-key lifecycle are documented.
2. Durable append to two independently administered archive/witness domains, each returning a verifiable inclusion receipt/high-water; distinct operator identities, control planes, credentials, keys, retention/deletion authorities and tested failure modes. Two buckets or accounts under one root do not prove independence.
3. The PHANTOM operator, application runtime, ledger runtime and ordinary DB administrator cannot update/delete/overwrite signed prior records, alter signing history or change both archive roots. Retention/delete keys are separate and legal holds are explicit. Any authorized privacy deletion is a separately logged event with minimum tombstone/receipt preserving the chain subject to qualified legal advice.
4. Periodic independent verification of signatures, sequence continuity, cross-archive inclusion, timestamp bounds, access/export logs, retention/hold, backup and restore. Auditor is read/verify/report-only, not an operational controller or PHANTOM's replacement.
5. A new schema/policy version cannot reinterpret old audit events as a different action. Preserve old canonical bytes, schema, key status, signatures, revocation records and verification procedures.

Local append-only SQL triggers, application restrictions, disabled edit buttons or a database table alone are not immutable against DB owner/admin. WORM/object lock, signed hash chains, external witnesses, legal retention and physical/provider administrator controls are product-specific properties that need direct configuration evidence and attack testing. No product is selected or qualified here.

## 5. Failure, retry, concurrency and partial effects

- **Archive unavailable:** nonrestrictive commands fail closed before effect. Record failure at the ingress/control gateway and in a qualified independent emergency spool. No financial dispatch, role expansion, policy/config change, restart or grant proceeds without durable audit receipt.
- **Emergency stop while primary audit is unavailable:** an authenticated PHANTOM stop may proceed only through a separately qualified, independently controlled signed emergency recorder/spool with monotonic counter and durable receipt. It records the command/attempt and result before or atomically with the fail-safe stop, then synchronizes to both archives when restored. If neither audit journal can durably accept an event, no PHANTOM command is processed; the platform's independently configured fail-closed watchdog must automatically keep financial operations disabled (that automatic system state is not represented as a PHANTOM action). Do not claim the emergency path works until it has been tested.
- **Action executes but receipt/result is lost:** mark partial/unknown; do not duplicate. Query effect from authoritative subsystem under an audited reconciliation; append outcome as a new linked event.
- **Repeated action:** use unique event ID plus idempotency/correlation key; same command retry returns original result where safe and adds an attempt event. A replay with altered payload is denied and logged.
- **Concurrent overrides:** serialize per resource/policy version using compare-and-swap/transactional sequence; first valid change wins or explicit conflict event rejects. Record both actors/commands, stale version and final state; never use last-write-wins without audit.
- **Privilege escalation:** protected service evaluates policy at execution time and binds capability to action, resource, scope, version, expiry and nonce. PHANTOM's complete authority is still a bounded root; no client boolean or delegate claim is trusted. Log denied escalation attempts.
- **PHANTOM credential compromise:** invoke separate emergency revocation path; suspend outward provider actions and privileged sessions; preserve all archive streams and affected artifacts; identify exact key/session/time window; reconcile provider/bank effects; rotate/re-enroll only after Society authority and independent evidence review. Do not erase suspected malicious events. Credential use establishes key use, not the genuine operator.
- **Audit corruption, sequence gap or archive disagreement:** alert, freeze nonrestrictive operations and finality, preserve both versions, launch incident. Do not “repair” by rewriting; append a signed reconciliation/incident event with independent review. Unresolved gaps block restart/qualification.

## 6. PHANTOM accountability and limited independent functions

PHANTOM must have self-service operational scope across all portfolios, but cannot be its own sole audit witness. An independent auditor may read, verify chain/receipts, report exceptions and retain a separately controlled copy. A recovery custodian may witness a restore attempt, verify a certificate and operate a narrow external monotonic recovery control only after the Society's authorized procedure. Neither may direct normal platform operation, set PHANTOM's mandate, appoint PHANTOM, replace PHANTOM, grant routine access or unilaterally reactivate settlement.

A Board/Society-appointed authority remains able to revise the mandate using a genuine formal instrument; that is constitutional/governance action, not a shadow administrator. The Society must document how PHANTOM identity is initially enrolled and reconstituted if credentials are lost, without giving an auditor broad operational control. No such instrument or recovery identity is presently supplied.

## 7. Financial correction versus falsification

- **Override decision:** creates a new administrative/operational decision linked to the original; preserves original actor, time, status and reasons.
- **Correction:** append a correction/compensating event referencing the erroneous event, evidence, author and reviewer; projection derives corrected view, but original remains immutable and visible.
- **Financial intervention:** authenticated PHANTOM command can hold, cancel, initiate provider action, request refund or dispute. The command's effect is recorded separately from provider/bank result; posting/finality occurs only after qualified source evidence and proof-gated transition.
- **Falsification:** writing “paid,” manufacturing bank/provider proof, changing source account/amount, deleting prior failure or substituting a screenshot is categorically prohibited and must be rejected/logged. No PHANTOM override capability permits it.

See `R3_5_6_SETTLEMENT_AUTHORITY_COMPATIBILITY_REVIEW.md` for end-to-end evidence and ledger boundaries.
