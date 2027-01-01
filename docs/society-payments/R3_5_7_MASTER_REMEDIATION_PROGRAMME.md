# R3.5.7 — Master Remediation Programme

**Status:** proposed evidence and authorization sequence only. This plan authorizes no code change, procurement, institution contact, cloud action, payment, production deployment or decision execution.

## Priority 0 — Maintain the stop line

- Keep gateway initialization, provider verification/webhooks, reconciliation and provider refunds disabled; do not reinterpret synthetic mock or local DB rows as authorization.
- Do not treat current direct-review confirmation/allocation as independently verified receipt. Until a separately authorized remedy is designed and qualified, avoid activation or new financial reliance on this path; handle real-life cases outside the system under authorized Society processes.
- Preserve all current records, logs and working-tree state. No destructive migration, trigger replacement, activation or backfill without a separately approved scope and recovery plan.
- Keep R3.4B **NOT CLEARED** and all eight findings OPEN.

## Workstreams and dependency order

| Order | Workstream | Required deliverables / acceptance evidence | Blocks |
|---|---|---|---|
| 1 | Formal governance | Secretary/legal adviser authenticates actual mandate, scope, effective date, PHANTOM identity/succession, conflict/review rules and authority instrument. Record D-01 through D-16 only when genuinely decided with evidence. | All implementation, appointments and operational enrollment. |
| 2 | Identity / Obligation Authority (C-02) | Appointed owner and authoritative source inventory; qualified purpose-limited signing mechanism; exact canonical obligation/destination/reviewer identity proof; revocation, expiry, nonce, audience and one-admin adversarial denial tests. PHANTOM may operate IOA administration only if mandate and D-01 authorize it; its session is not source truth. | Any signed intent, proof-gated ledger transition or final payment claim. |
| 3 | Settlement Authority and canonical DB boundary (C-01 / R3.4B F1-B) | Isolated independently reviewed service with exclusive canonical write access; app/Worker/CI/preview/operator direct SQL and DDL denied; authority verifies issuer/provider evidence itself; deployment/key/DB role matrix and hashes; negative direct-write and forged-proof results. | Any provider or institution-integrated financial finality. |
| 4 | Direct payment evidence | Remove human reviewer source fields as sufficient finality; specify institution-origin statement/feed/API verification, exact intent/account/amount/currency/reference/status/time/reversal binding and immutable source event. Demonstrate upload/human attestation alone cannot confirm/allocate. Preserve reviewer/PHANTOM governance as case handling, not proof generation. | Any direct bank/MoMo payment marked confirmed or allocated. |
| 5 | Provider operations / refunds | Recheck current provider contracts, exact account/profile and live credentials under separate authorization; complete adapter/webhook signature, transaction, settlement, refund and reversal evidence; idempotent/atomic DB effects; no mock-derived production proof. | Any provider connection, gateway, refund or reconciliation enablement. |
| 6 | Restore/archive/privacy (C-03, H-09) | Select and qualify independent archive/witness products and owners; full-content event sequence, integrity/inclusion, encrypted minimized payloads, privacy/legal basis, retention/hold/deletion, key policy, RPO/RTO and access controls; witnessed restore bound to actual provider restore operation/generation and one-use external epoch; reconcile every pending intent/refund. | Any restart after restore, historical replay or archival assurance. |
| 7 | Abuse, availability, Queue and operating model (M-03/M-04; H-03) | Numeric quotas/body caps/provider budgets, alerting, circuit breaker, safe stop, incident response and drills. Formal Queue omission or named owner and outbox/retry/DLQ/poison/recovery tests if adopted. | Public endpoint/operational launch. |
| 8 | Reproducible implementation verification (M-01/M-02) | Install exact lockfile-pinned dependencies in authorized CI; produce saved sanitized R3.4B.3 exploit/replay artifact; complete root-cause TS diagnostics and required zero-error gate; run local suites, separately qualified D1 concurrency/migration/restore tests, and independent review. | Any milestone completion claim. |
| 9 | Independent final qualification / release | Independent security reviewer attests exact scope/build/infra/evidence; acceptance of all relevant findings by authorized governance; production-only deployment approval and rollback/reconciliation plan. | Production activation; R3.4B clearance. |

## Decision and evidence controls

- Keep proposed, requested, received, independently verified and accepted as separate evidence states. No evidence request is sent by this plan.
- Record named institution/authority, method, source version, timestamp, raw evidence custody, verification result, dissent and acceptance role only when actually obtained.
- Keep PHANTOM central oversight and solo operation as a target; delegates remain optional. Retain non-overridable evidence provenance, proof verification, immutable ledger history, and no arbitrary PHANTOM write to canonical financial records.
- IOA administrative work can be PHANTOM-operated only after genuine mandate plus D-01 and a qualified purpose-limited signing mechanism. Appointment, scope and key control cannot be inferred from `isPhantom` in app D1.
- If any layer cannot be independently qualified or staffed, omit/defer that function and keep it unavailable; do not substitute a nominal dual-approval label or a test fixture.

## Stop / restart gates

Stop on missing authority, unknown account/owner, unexplained evidence gap, DDL reachability from app principal, failed signature or replay check, unknown external side effect, stale restore identity, incomplete reconciliation, privacy/legal rejection, unavailable audit, threshold breach, or rollback uncertainty. Restart only with independently verified evidence, a fresh one-use authorized recovery/activation decision and recorded approval. This section is a proposed future control sequence, not a deployed feature.
