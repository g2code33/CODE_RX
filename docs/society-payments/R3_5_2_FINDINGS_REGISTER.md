# R3.5.2 — Complete Findings Register

**Target design:** `R3_5_SETTLEMENT_AUTHORITY_DESIGN.md` §22 (normative R3.5.2 addendum).
**Prior source:** `R3_5_1_FINDINGS_REGISTER.md`; original IDs, severity and titles are preserved.
**Status rule:** design closure is not implementation closure. “Open” means exact owner/product/control or implementation evidence remains missing. No finding clears R3.4B.
**R3.5.1 baseline:** 17 findings = 3 Critical, 9 High, 4 Medium, 1 Low; 8 design-closed and 9 open.
**R3.5.2 disposition:** 17 findings = 3 Critical, 9 High, 4 Medium, 1 Low; **9 closed at design level, 8 open/qualification required**. R3.4B remains **NOT CLEARED**. Overall verdict **NOT APPROVED FOR IMPLEMENTATION**.

## Critical

### C-01 — Critical — Same-account Worker deployment can undermine separate-D1 boundary

- **Original finding:** Separate D1 + Service Binding was treated as sufficient despite Worker Editor binding/deploy capability and same-account Service Binding constraint.
- **Original evidence:** One general Worker/one D1 in `wrangler.toml`; Cloudflare docs describe scoped Worker deployment with D1 binding without separate bound-D1 permission; Service Binding target same-account. Exact account behavior not tested.
- **Affected trust boundary:** App Worker/app-D1 writer/Worker Editor and CI → canonical ledger, proof services, keys and Authority deployments.
- **Proposed resolution:** No canonical D1; app and app-D1 roles have no database credential, no procedure API credential, no proof keys or authority deploy right. Ledger exposes fixed proof-gated procedures only. Separate operator/account scope is defense-in-depth, not the authorization premise; caller must present independently signed proofs.
- **Verification evidence required:** Isolated account identity/access matrix; no canonical D1 binding; app runtime, Worker Editor, app D1 writer, CI, preview and dashboard denial tests; direct SQL/DDL/grant attempts denied; unsigned and forged proof requests rejected by ledger-side verification; record deployed role/procedure hashes and audit evidence.
- **Status:** **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.** No Cloudflare or DB infrastructure was tested.
- **Residual risk:** Root account and procedure administrators; compromises that obtain keys or change the enforcement function.

### C-02 — Critical — Identity and obligation issuer lacks an independent source of truth/owner

- **Original finding:** A signed intent sourced from mutable app D1/JWT or app-admin assertions is not a root of trust; no canonical owner defined for payer, obligation, amount, currency, scope, reviewer role or merchant identity.
- **Original evidence:** `functions/[[path]].ts` uses shared app D1; `workflow.ts` creates obligations; `profiles.ts` configures profiles/assignments via PHANTOM in same D1; app JWT and records share trust domain.
- **Affected trust boundary:** App D1/JWT/admin → intent issuer → signed terms consumed by ledger.
- **Proposed resolution:** Require a Society-appointed independent Identity/Obligation Authority; it owns payer eligibility, obligation, amount/currency, purpose, channel, merchant destination/config, reviewer roles and versions. It signs exact canonical intent bytes, audience, expiry, nonce and config digest. Two distinct administrators approve changes; external revocation/audit. App D1/JWT are explicitly non-authoritative.
- **Verification evidence required:** Named owner/system/key custodians, governance and audit; compromised app Worker/D1 attempts to alter all signed fields; one-admin and replay/revocation/expiry tests; independent review of identity, key lifecycle, availability and conflict policy.
- **Status:** **OPEN — OWNER AND QUALIFICATION REQUIRED.** The organization/owner is unknown and cannot be invented by design.
- **Residual risk:** Root authority or both administrators can issue false facts; identity-source compromise.

### C-03 — Critical — Restore safety depended on unverified snapshot identity and incomplete audit data

- **Original finding:** Local marker/hash does not identify active snapshot or reconstruct manual/refund facts; stale restore can omit events; replayed clearance/epoch may re-enable settlement.
- **Original evidence:** R3.4B.2 states local barrier is not independent clearance; D1 Time Travel is in-place overwrite/cancels queries; exact Worker-visible restore generation was not established; prior manual evidence can reside in app R2/D1.
- **Affected trust boundary:** Snapshot/restore operator and restored DB → event truth, archive, control-plane recovery authorization.
- **Proposed resolution:** Signed append-only sequence is recovery source; two independent full-content archive/witness domains; DB is a projection rebuilt in quarantine. Recovery certificate is one-use and externally consumed, bound to provider restore operation/point, new DB generation, witnessed root/high-water, schema/key digest, reconciliation report and monotonic epoch.
- **Verification evidence required:** Restore behind latest witness; tamper/omit/diverge event; replay reservation, provider webhook, refund and recovery cert; prove provider operation ID/point, archive inclusion and deterministic full rebuild; any gap or uncertainty keeps system disabled.
- **Status:** **OPEN — PRODUCT/RESTORE QUALIFICATION REQUIRED.** No product, archive or restore exercise selected/run.
- **Residual risk:** Archive/control-plane collusion or unavailable original provider/source evidence; must stop rather than infer.

## High

### H-01 — High — Manual evidence and reviewer authority were too dependent on one app reviewer

- **Original finding:** One app reviewer could confirm manual payment; payer screenshot or mutable app R2 could be mistaken for independent bank proof; two signatures still cannot prevent collusion.
- **Original evidence:** `workflow.ts:748–856` writes review, `direct_verified` payment and allocation after one reviewer; `routes.ts:347–350` exposes the route; evidence uses app `BUCKET` at `routes.ts:352–365`.
- **Affected trust boundary:** Payer/app R2/reviewers/admin → payment provenance, final status, allocation, receipt and balance.
- **Proposed resolution:** Human-only attestations are never settlement capabilities. A bank/Mobile Money channel reaches finality only through institution-origin proof or qualified direct institution query with independent signed verification. Human review records remain immutable `manual_review_attested`, non-final and non-allocating. No reviewer, PHANTOM/admin or risk acceptance can override.
- **Verification evidence required:** Screenshot/forged statement, one/two colluding reviewers, reviewer+admin, self-approval, duplicate signatures, replay, stale case, amount/currency/account substitution, app-R2 tampering and direct app-D1 write never produce a final event. Bank proof binds institution transaction, account, intent, amount, currency, status, sequence/time/reversals. Check labels and audit trails.
- **Status:** **CLOSED AT ARCHITECTURE LEVEL — implementation and feed qualification required.** The closure comes from removing human finality, not assuming two approvals are secure.
- **Residual risk:** Institution/feed or all verifier roots are compromised; without an institution proof direct-payment claims cannot finalize.

### H-02 — High — Merchant profile or receiving account could be redirected by one admin

- **Original finding:** One PHANTOM/app administrator or mutable app D1 could change destination/profile before a valid intent is signed.
- **Original evidence:** `profiles.ts` creates/configures/activates/assigns profile/config rows in shared D1; existing triggers do not authenticate caller.
- **Affected trust boundary:** Merchant profile, receiving account, provider identity, application/currency/scope → signed intent.
- **Proposed resolution:** Immutable destination/config version owned by independent obligation authority; exact digest pinned to intent; two distinct change approvers; provider/account identity independently confirmed; old intents never redirected.
- **Verification evidence required:** One-admin redirect, stale/revoked config, account substitution, mixed test/live, old-version replay and application identity change must fail; receipt binds approved version.
- **Status:** **CLOSED IN R3.5.1 DESIGN; implementation/provider qualification required.**
- **Residual risk:** Both approvers, independent owner or account root collude.

### H-03 — High — Authority compromise response was not operationally specified

- **Original finding:** Authority threat response lacked safe stop/revoke/forensic/rebuild sequence.
- **Original evidence:** Earlier threat row acknowledged compromise but did not specify ordered containment and independent recovery.
- **Affected trust boundary:** Authority runtime/deployer, provider keys, database, proof keys, event archive, deployment control.
- **Proposed resolution:** External kill switch; stop finality/dispatch; revoke provider, issuer and DB identities; pause consumers; freeze/reconcile external accounts; preserve witnessed sequence and forensic artifacts; rebuild clean projection; rotate/revoke keys; independent two-person reactivation.
- **Verification evidence required:** Isolated compromise exercise proves requests stop, all credentials revoked, evidence preserved, every unknown side effect reconciled and no restart absent independent reapproval.
- **Status:** **CLOSED IN R3.5.1 DESIGN; incident drill required.**
- **Residual risk:** Authority can lie while compromised; external event log supports detection/recovery but cannot prove judgment honest.

### H-04 — High — Atomic settlement and webhook idempotency crossed transaction boundaries

- **Original finding:** Provider receipt, settlement, allocation, idempotency, Queue and audit were treated across non-atomic boundaries; duplicate/race/partial effects possible.
- **Original evidence:** `handleProviderWebhook` in `provider-workflow.ts` separately inserts, updates and calls settlement helper; provider call cannot be in D1 batch.
- **Affected trust boundary:** Provider event/API ↔ ledger transaction, allocation, outbox and external journal.
- **Proposed resolution:** Fixed serializable ledger transition validates proof and atomically consumes nonce, deduplicates, changes state, allocates, records idempotent result/audit/outbox. External effects are state-machine/outbox operations; journal acknowledgement gates finality; no distributed atomicity claimed.
- **Verification evidence required:** Concurrent duplicate webhooks/intents; injected DB failure at every write; crash after provider call, archive append and before finalization; conflicting event-ID reuse. Exactly one immutable event or visible pending/unknown state.
- **Status:** **CLOSED IN R3.5.1 DESIGN; selected-product qualification required.**
- **Residual risk:** Product lacks transactional signature check/unique constraints, in which case architecture rejected.

### H-05 — High — Refund limits, approvals and concurrent execution were incomplete

- **Original finding:** No complete concurrent refundable-cap reservation, separation, or timeout-unknown state; stale balance can allow over-refund.
- **Original evidence:** `requestProviderRefund` inserts separately; execute calls provider then updates; current provider policy blocks actual operation.
- **Affected trust boundary:** Requester/approver/executor/provider ↔ original settlement and refundable amount.
- **Proposed resolution:** Immutable refund request linked to original proof; two separate signed approvals; requester/executor separation; serialized reservation equation; independent provider refund proof, unknown lookup before retry; compensating event only.
- **Verification evidence required:** Concurrent partial refund race, amount above cap, duplicate execute, timeout/replay, wrong original/account/currency, identity collision, failed and reversal paths.
- **Status:** **CLOSED IN R3.5.1 DESIGN; finance/product qualification required.**
- **Residual risk:** Provider idempotency/lookup semantics unavailable; keep operation disabled.

### H-06 — High — Existing application DB/R2 paths could remain a shadow canonical ledger

- **Original finding:** Moving writes alone leaves stale canonical rows, app readers/receipts and mutable app evidence that can conflict with Authority truth.
- **Original evidence:** Current direct/provider paths share app D1; evidence uses app R2; UI/receipt projections may read legacy records.
- **Affected trust boundary:** Legacy app D1/R2 and frontends ↔ canonical ledger, public receipt and reports.
- **Proposed resolution:** External ledger sole source; all app D1 records are quarantine/import evidence; retire writers/readers; app reads signed/read-only projections; official receipts verify Authority signature; migration manifest classifies every row and ambiguous record remains non-final.
- **Verification evidence required:** Mutate old app D1/R2 after cutover; prove balances/receipt unchanged; enumerate all routes/readers; row-level migration reconciliation and second replay.
- **Status:** **CLOSED IN R3.5.1 DESIGN; cutover test required.**
- **Residual risk:** Incomplete endpoint inventory or misclassified historical record.

### H-07 — High — “Settlement” status could be confused with provider capture or bank payout

- **Original finding:** Provider success/capture may not mean bank payout or irreversibility; generic settled terminology could mislead.
- **Original evidence:** Provider result uses `succeeded`; no provider payout/chargeback semantics established in local source.
- **Affected trust boundary:** Provider status → user receipt, accounting balance and Society bank-cash assertion.
- **Proposed resolution:** `provider_verified` and `bank_feed_verified` are distinct provenance; provider capture is not payout; reversals/chargebacks are separate events. Never use generic “settled” absent defined semantics.
- **Verification evidence required:** Provider-specific contract/UI/accounting tests for capture, payout, delay, reversal, chargeback and refund; finance review of receipts/reports.
- **Status:** **CLOSED IN R3.5.1 DESIGN; provider contract/UI acceptance required.**
- **Residual risk:** Provider semantics remain unknown until authorized sandbox qualification.

### H-08 — High — Database privilege and separate deployment roles were underspecified

- **Original finding:** Broad Authority DB credential could DDL, alter roles, rewrite audit or deploy changes and recreate the same trust issue.
- **Original evidence:** Current general Worker has D1 capability and runs schema DDL; external DB was only proposed, no role model selected.
- **Affected trust boundary:** Database runtime, migration/admin, restore, deployment and immutable audit/event history.
- **Proposed resolution:** Base-table DML denied to runtime/API roles; fixed procedures only; separate non-login procedure owner, migration, key, archive, restore and audit roles; no account-A credentials. Procedures validate signed proof in the protected transaction.
- **Verification evidence required:** Runtime/app role attempts table DML/DDL/grants/trigger or function replacement/sequence reset/audit delete/archive mutation and invalid signed transitions; all denied. Authorized migration under two-person review and external audit.
- **Status:** **CLOSED AT DESIGN LEVEL; exact DB native-role/procedure/crypto product qualification required.**
- **Residual risk:** DB superuser/procedure migration role remains TCB; if no DB-side proof validation exists, reject product.

### H-09 — High — Full-content journal is a critical new store but product/privacy controls are not specified

- **Original finding:** Full journal duplicates financial/member data; product, key owner, privacy retention/deletion/legal hold, restore SLO and immutable append proof absent.
- **Original evidence:** R3.5.1 proposed full encrypted payloads/idempotent append but selected no product/account/owner; prior checkpoint was hash-only.
- **Affected trust boundary:** Ledger event stream/archive readers/writers, recovery authorities, privacy/key/retention administration.
- **Proposed resolution:** Two independent immutable archive/witness domains; minimize and pseudonymize event bodies; encrypt in transit/at rest; separate read/write/signing/encryption keys; policy for retention/legal hold/deletion, access logs, RPO/RTO and key revocation; raw documents separately encrypted.
- **Verification evidence required:** Product/legal/privacy review; deny unauthorized read/write/delete; concurrent append/retry, signed inclusion/high-water, durability/failover, restore/rebuild, key rotation, deletion/legal hold and measurable RPO/RTO.
- **Status:** **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.**
- **Residual risk:** Product/legal conflict, archive collusion/privacy breach or failure to reproduce full facts.

## Medium

### M-01 — Medium — R3.4B.3 independent review artifact is not present

- **Original finding:** Prior local SQLite exploit evidence is not preserved in a standalone sanitized report.
- **Proposed resolution:** Preserve exact local SQLite version/settings, SQL, output, and explicit D1 limitation; do not imply production access.
- **Verification evidence required:** Independent replay of saved local tests and reconciliation to prior disposition.
- **Status:** **OPEN — evidence artifact required.**
- **Residual risk:** Prior test evidence may be incomplete/unreproducible.

### M-02 — Medium — 234 Functions diagnostics lack full root-cause attribution

- **Original finding:** Four payment diagnostics were diagnosed, remaining 234 diagnostics not classified by file/line root cause.
- **Proposed resolution:** Pinned TypeScript/lockfile diagnostic inventory; group by root cause, scoped remediation, no-growth then zero-error CI gate; no blanket suppression.
- **Verification evidence required:** Rerun root, Functions and separate new service typechecks with exact version; zero diagnostics and independent review.
- **Status:** **OPEN — implementation-readiness work required.**
- **Residual risk:** Existing Worker types/test reliability remain uncertain.

### M-03 — Medium — Public HTTPS Authority endpoint abuse/availability policy needs exact controls

- **Original finding:** Signed intent prevents fabrication but does not stop flooding, provider lookup exhaustion or replay load; quotas/WAF/telemetry unspecified.
- **Proposed resolution:** Body caps, bounded parse/crypto work, per-principal/IP/intent quotas, nonce dedupe, provider query budget/circuit breaker, alerts, backpressure and safe 429/503.
- **Verification evidence required:** Distributed burst, malformed, valid replay, provider outage, rate exhaustion and recovery/load tests.
- **Status:** **OPEN — thresholds and implementation qualification required.**
- **Residual risk:** Public endpoint can be denied service while failing closed.

### M-04 — Medium — Queue is optional but operational delivery/dead-letter behavior has no chosen owner

- **Original finding:** Queue is absent from current config; if adopted, retries/DLQ/ownership and at-least-once operation need defined controls.
- **Proposed resolution:** Omit Queue from initial architecture unless a documented need and owner exist. If introduced, opaque IDs only, outbox source, dedupe contract, owner, retry/DLQ, alerts and recovery procedure.
- **Verification evidence required:** If used, duplicate/partial ack/poison/DLQ/outage tests and one ledger effect; otherwise verify no Queue dependency for correctness.
- **Status:** **OPEN — decide before any Queue implementation; non-blocking if omitted.**
- **Residual risk:** Optional queue could be introduced later without owner/operational controls.

## Low

### L-01 — Low — Payment state vocabulary could overstate actual funds settlement

- **Original finding:** Generic “settled” language may conflate provider capture and cleared cash.
- **Proposed resolution:** Distinct `provider_verified`, `bank_feed_verified`, `manual_review_attested`, payout and reversal states with precise receipt copy.
- **Verification evidence required:** Contract/receipt/report review in authorized provider integration.
- **Status:** **CLOSED IN DESIGN; acceptance test pending.**
- **Residual risk:** User-facing wording may regress without UI contract test.

## Disposition summary

| Severity | Total | Closed at design level | Open/qualification |
|---|---:|---:|---:|
| Critical | 3 | 0 | 3 |
| High | 9 | 8 (H-01–H-08) | 1 (H-09) |
| Medium | 4 | 0 | 4 |
| Low | 1 | 1 (L-01) | 0 |
| **Total** | **17** | **9** | **8** |

Open IDs: **C-01, C-02, C-03, H-09, M-01, M-02, M-03, M-04**. The three Critical and one open High findings preclude implementation handoff; no finding clears R3.4B, enables Paystack/provider/gateway settlement, authorizes deployment or starts R4.
