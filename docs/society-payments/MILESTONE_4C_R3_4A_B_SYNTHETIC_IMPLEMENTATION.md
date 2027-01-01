# Milestone 4C R3.4A–B synthetic implementation notes

**Scope:** synthetic-only implementation and deterministic local tests. This is not a release, live-provider qualification, Cloudflare D1 contention qualification, production restore qualification, or Stage B authorization. Local SQLite results do not establish Cloudflare D1 behavior, restore safety, provider authenticity, or independent evidence.

## R3.4A — central test-only policy and pinned credentials

- Provider mode is centrally restricted to `test`. There is no environment override; credentials cannot enable live mode.
- The provider registry is constructed only through a module-private construction key; the public synthetic factory creates its own mock and does not accept caller-provided adapters. Its returned adapter is registry-guarded, exposes no raw dispatch function, and rejects replacement of registered operation methods. Mock operation methods also enforce the central mode policy. There is no live adapter registration.
- Profile configurations pin an exact credential version. Attempts, payment records, refunds, webhook rows, and reconciliation rows preserve the binding reference/version and non-secret account identity. Secret material is not persisted in those rows.
- Rotation does not replace a pinned version. Revoked versions and provider/account identity mismatches are refused. Legacy string bindings are synthetic `v1` compatibility entries only.
- The only registered adapter is the deterministic in-memory mock. It contains no network client call and no provider endpoint is contacted.

## R3.4B — findings and implementation status

### F1 — attempt initial-state boundary and reservation integrity

- **IMPLEMENTED:** the database `BEFORE INSERT` guard requires a gateway attempt to begin as `status='created'` and `initialization_state='prepared'`; non-gateway attempts must begin with `initialization_state='outcome_unknown'`. A forged `failed_terminal` marker cannot be inserted as a new attempt.
- **IMPLEMENTED:** reservation identity (`obligation_id`, `attempt_public_ref`, `amount_minor`, and `currency`) is immutable across updates. Existing same-attempt claim/recovery updates remain possible; terminal release remains disabled. Attempts to detach/reassign a reservation or alter its amount are covered by direct-SQL tests.
- **LOCALLY VERIFIED:** focused synthetic tests cover forged INSERT state, immutable reservation identity, rejected terminal-state UPDATE/release, valid same-attempt recovery, and retry denial while a reservation is unresolved.
- **OPEN — F1-B:** the database still cannot distinguish the application’s provider-call/response from arbitrary SQL that writes the same mutable attempt fields. `submitting_claimed`, `pending_provider`, provider references, the `PROVIDER_RESPONSE_RECEIVED` marker, and `verified` are not backed by a database-verifiable authorization proof. A direct-SQL attack was reproduced that writes the claim, marker, forged provider references, and pending-provider state; the source/confirmation triggers validate row linkage and statuses, not independently authenticated provider evidence. The complete forged-ledger path was not separately exercised in this pass. Do not represent submission, provider response, or settlement as protected at the SQL boundary; R3.4B remains uncleared. No terminal failure/release authorization is added, and uncertain attempts remain reserved.
- **NOT IMPLEMENTED:** a database-verifiable authorization mechanism for provider submission/response and settlement (for example, an application-authenticated proof that the database itself can validate) is not available here. Text markers, mutable token fields, and synthetic evidence are not such proof.
- **EXTERNALLY UNVERIFIED:** local SQLite tests do not establish D1 concurrency, rollback, or restore semantics.

### F3 — independent restore-manifest evidence

- **IMPLEMENTED:** gateway initialization fails closed unless a verifier returns a verified manifest result, a positive epoch, a manifest identifier, and an affirmative complete-outstanding-intent-reconciliation result. The local barrier is only checked for consistency with that verifier result; local clearance state and environment strings are not proof.
- **NOT IMPLEMENTED:** a production independent manifest verifier, independently retained manifest/evidence store, and authoritative reconciliation integration are not available in this milestone. The verifier callback used by the local harness is a synthetic test seam, not independent evidence and not deployable configuration.
- **LOCALLY VERIFIED:** tests confirm missing verifier, incomplete reconciliation, and a mismatch between the synthetic verifier result and local barrier all block. Other workflow tests use only the explicitly synthetic fixture to exercise surrounding code; they do not demonstrate a real clearance.
- **EXTERNALLY UNVERIFIED:** no production restore, manifest integrity, backup ordering, or outstanding-intent reconciliation has been qualified. **Gateway initialization must remain operationally blocked until genuine independent evidence and reconciliation infrastructure is implemented and reviewed.** The legacy `SOCIETY_PAYMENT_RESTORE_EPOCH` and `SOCIETY_PAYMENT_RESTORE_CLEARANCE` strings are not consumed as proof.

### F5 — synthetic provider dispatch and registration

- **IMPLEMENTED:** the synthetic factory exposes no raw `invoke` dispatch or caller-supplied adapter path. Registry instances and prototype lookup are frozen, a private WeakSet brand rejects duck-typed or proxied registries at workflow boundaries, and all provider workflow operations obtain adapters only through the branded registry. The direct mock factory returns a non-replaceable façade; direct mock methods enforce the test-only policy.
- **LOCALLY VERIFIED:** tests assert no raw dispatch property is exposed, direct and registered operation replacement is rejected, arbitrary/proxied registries are rejected, only the captured synthetic implementation runs, and live mode is denied.
- **EXTERNALLY UNVERIFIED:** local tests do not prove deployment/module isolation. No real provider adapter or provider API is included.

### Trigger assurance

- **IMPLEMENTED:** security-critical payment trigger definitions are compared by normalized SQL at readiness, not only by name. Schema installation atomically replaces each stale trigger as a drop/create pair, then verifies the complete required definition set. A failed pair stops migration; any partial multi-trigger upgrade leaves the schema marker unadvanced and readiness closed. Unrelated trigger names and application data are not targeted.
- **IMPLEMENTED:** payment schema marker version is 13 for this trigger assurance revision.
- **LOCALLY VERIFIED:** tests cover stale same-name legacy and attempt guards, exact definition checks, atomic failure/rollback, retry, idempotent reinstall, and preservation of unrelated triggers.
- **EXTERNALLY UNVERIFIED:** this assurance is based on the repository's D1-compatible interface and local SQLite shim. It is not a Cloudflare D1 transactional or migration qualification.

## Recovery and reservation details retained from R3.4B

- Initialization recovery state distinguishes `prepared` (persisted intent, not yet called by this code path), `submitting_claimed` (the call may begin), `outcome_unknown`, `manual_review`, `pending_provider`, `failed_terminal`, and `verified`. Recovery never invokes initialization.
- If a response is received but storing its provider reference fails, the attempt stays reserved and carries a persistence-failure recovery code. A lost response or exception also preserves the reservation.
- The PHANTOM-only recovery entry point can call only an explicitly implemented read-only `lookupInitialization`. Missing lookup, `not_found`, exceptions, incomplete evidence, stale/revoked credentials, and mismatched reference/account/mode/amount/currency all leave the attempt in manual review with its reservation blocked.
- Synthetic lookup observations are bound to the local attempt, account/mode, amount/currency, correlation reference, nonce, digest, freshness window, and active recovery claim; evidence is one-time consumable and conflicting nonce/digest reuse is rejected. These local fields and digests are not cryptographic provider authentication: a direct database writer can fabricate synthetic evidence. Terminal failure and reservation release therefore remain disabled absent an independent authorization boundary.
- If lookup reports pending or succeeded, recovery stores the provider reference and returns the attempt to `pending_provider`; it creates no payment record. Only the existing canonical verification/settlement path can create a confirmed financial record. Canonical success marks initialization state `verified`.
- A 45-second per-attempt lease uses monotonic generations. Attempt, reservation, evidence consumption, and recovery audit writes are fenced to the current token/generation/lease, with expected row-count checks. Local synthetic tests cover expiry/takeover; this is not D1 multi-client concurrency qualification.
- Same-key retries after ambiguity and competing idempotency keys do not initialize again. A later credential version does not replace the attempt's pinned version. Local SQLite snapshot tests do not prove that records survive a production snapshot predating them.

## Overall disposition

R3.4B is **NOT CLEARED** pending independent security review. F1-B remains **OPEN** because provider submission, provider response, and settlement transitions lack a database-verifiable authorization boundary. F3's production independent-verification and reconciliation infrastructure is **NOT IMPLEMENTED**, and restore safety and D1 behavior remain **EXTERNALLY UNVERIFIED**. This work does not activate refunds, Paystack or other providers, deployments, or R3.4C–E. Keep gateway initialization blocked where independent restore evidence is unavailable; route unresolved cases to PHANTOM/manual review. No operational guarantee is inferred from synthetic fixtures or a local database row.
