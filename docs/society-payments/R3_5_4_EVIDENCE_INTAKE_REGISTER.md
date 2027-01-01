# R3.5.4 — Evidence Intake Register

**Purpose:** specify what evidence could close each outstanding finding and how an independent reviewer can accept or reject it. This is an intake plan, not evidence receipt or approval.

**Baseline:** R3.5.2/R3.5.3 preserve 17 findings, with eight still open: C-01, C-02, C-03, H-09, M-01, M-02, M-03, M-04. R3.4B remains **NOT CLEARED**. No item below is verified or accepted by this register.

## 1. Evidence status definitions

- **Proposed:** evidence artifact/test suggested for a future authorized qualification.
- **Requested:** formally requested from an identified provider/owner. Listing a request in this plan is **not** proof a request was sent. For every row here, no external request has been sent or confirmed.
- **Received:** artifact actually supplied into an authorized evidence repository with provenance, date, provider identity and integrity hash. **None received for this R3.5.4 intake.**
- **Independently verified:** independent reviewer has authenticated origin, reproduced/tested the claim against exact target/configuration and recorded result. **None verified.**
- **Accepted:** authorized reviewer/owner has accepted the item against stated criteria and linked it to a finding. **None accepted.**

A vendor document may support a candidate comparison but cannot satisfy an experiment, legal approval, Society appointment, contract, source entitlement or deployment-specific role test. No evidence should contain secrets, personal records, production data or account identifiers in this governance package; future authorized artifacts belong in a controlled evidence vault and may be cited by a sanitized artifact ID/hash.

## 2. Finding-specific intake plan

### C-01 — Same-account Worker deployment can undermine separate-D1 boundary — Critical — OPEN

| Intake field | Required record |
|---|---|
| **Required evidence (proposed)** | Named exact candidate service and isolated tenant/account; diagram and actual principal/resource/binding graph; sanitized IAM/deploy-role export; no canonical D1 evidence; direct tests for general app runtime, app D1 writer, Worker Editor, CI, preview and dashboard identities attempting access to DB/procedure endpoint, deploy authority, secrets and archive. Direct DB-client attempts: DML, DDL, grant, procedure/trigger replacement, sequence reset, key changes. Proof-bypass suite: unsigned/altered/revoked/expired/wrong audience/account/amount/intent, replay and wrong signer. Preserve raw outputs, build/config hashes and deny evidence. |
| **Evidence provider** | Future appointed Settlement Authority/Cloudflare account owner, selected DB operator, deployment/security administrator; test performed by independent qualification tester. No owner currently appointed. |
| **Independent verification method** | Reviewer obtains actual account roles/resource IDs through authorized least-privilege access; repeats each attack with the exact principal and target; compares bindings/config/code hashes to signed artifact; checks no alternate credential or service path; verifies logs independently. Never infer deployed access from docs or repository config. |
| **Acceptance criteria** | App/CI/preview/Worker Editor cannot reach canonical DB/procedure/admin/key/archive boundary; runtime has only minimum fixed procedures/views, no arbitrary table DML/DDL; proof enforcement remains in protected transaction; all negative tests deny and audit logs show complete attempts. Candidate and exact configuration/version are identified. |
| **Rejection criteria** | Any app/deploy identity can acquire canonical binding/credential, mutate authoritative rows/procedure/key, access proof keys, erase audit, or have its unsigned claim accepted; missing principal inventory; screenshots without raw logs; untested assumptions or shared administrator. |
| **Status ledger** | Proposed: **YES, defined here**. Requested: **NO, no formal request sent**. Received: **NO**. Independently verified: **NO**. Accepted: **NO**. Current: **OPEN; qualification not started/authorized**. |

### C-02 — Identity and obligation issuer lacks independent source/owner — Critical — OPEN

| Intake field | Required record |
|---|---|
| **Required evidence (proposed)** | Society appointment/delegation for IOA; accepted role and accountable people; authority/source map for payer/member, obligation, payee, exact amount/currency, purpose, channel, destination/config version and reviewer roles; canonical record governance; conflict/change/dispute policy; identity proofing; signed immutable version format; key ceremony/custody/revocation/availability/audit policy; two distinct approvers for protected changes. Adversarial app D1/JWT mutation, one-admin change, role conflict, expiry/revocation, wrong audience, replay and redirect results. |
| **Evidence provider** | Society secretary/governing body and appointed IOA; canonical identity/obligation-source custodian; key custodians. None appointed/identified. |
| **Independent verification method** | Verify authority instrument/quorum and acceptance directly with Society; trace every signed field to independent source; inspect canonical records and control-plane permissions; reviewer with no implementation/key role mutates app source/claims and attempts issuance/ledger acceptance; independently verify signatures, version, revocation and audit. |
| **Acceptance criteria** | A valid Society appointment and separate authoritative source exist; each signed term is governed and immutable/versioned; app D1/JWT and a single admin cannot establish or change trusted fields; key revocation and change control independently evidenced. |
| **Rejection criteria** | Role/title without appointment instrument; issuer relies on app-supplied identity or mutable app D1; shared key/admin; undocumented source or unsigned amendment; mere policy text with no operational test; signer confirms its own assertions without independent source. |
| **Status ledger** | Proposed: **YES**. Requested: **NO, no actual Society request/vote**. Received: **NO**. Independently verified: **NO**. Accepted: **NO**. Current: **OPEN; no owner/source evidence**. |

### C-03 — Restore safety depends on external complete event truth — Critical — OPEN

| Intake field | Required record |
|---|---|
| **Required evidence (proposed)** | Exact DB/archive products, account/domain operators, data flows, complete replayable event schema and archive-receipt format; proof that archive identities/control planes/keys are independently controlled; append/inclusion/high-water protocol; restore operation/point identity from platform records; external one-use recovery controller and epoch; retention/legal hold; witnessed DR report with raw execution, events, hashes, roots, totals and RPO/RTO. Attack exercise includes stale/tampered snapshot, omitted/divergent event, missing archive, forged/replayed ACK/certificate, wrong generation, unknown provider/refund/manual event, schema/key drift and unresolved external side effect. |
| **Evidence provider** | Appointed DB and two archive operators; cloud/service provider evidence for restore identity; recovery controller; finance and institution/provider sources for reconciliation; independent DR tester. None appointed/selected. |
| **Independent verification method** | Witness test on isolated synthetic resources; independently retrieve restore-operation record; rebuild a new quarantined generation from both complete archives; check every signature/link/high-water, totals, refunds/reservations/reversals and source references; test external epoch rollback/replay; prove finality remains disabled on discrepancies. |
| **Acceptance criteria** | Full deterministic and independently reproducible rebuild; two truly independent full-content sources; receipts bind same event/sequence; exact restore identity and generation; external single-use epoch prevents replay; reconciled side effects; measured objectives and independent sign-off. Any evidence gap stays disabled. |
| **Rejection criteria** | Hash-only backup, same-admin buckets, locally generated restore marker, no operation identity, incomplete replay facts, manually inferred gap, one archive, reused certificate/epoch, unexplained totals or finality enabled from snapshot alone. |
| **Status ledger** | Proposed: **YES**. Requested: **NO, no product/owner/test request sent**. Received: **NO**. Independently verified: **NO**. Accepted: **NO**. Current: **OPEN; no archive/restore test**. |

### H-09 — Full-content archive introduces privacy, retention and key risk — High — OPEN

| Intake field | Required record |
|---|---|
| **Required evidence (proposed)** | Society-approved data inventory/classification, purposes and minimization; Ghana-qualified counsel’s written fact-specific review of Act 843/Act 772 and applicable financial-sector/contract duties; controller/processor and DPC registration/supervisor/DPIA consultation decisions as applicable; retention schedule per event/source/log/identity map/backup; legal hold, access/correction/erasure, deletion/crypto-erasure and backup-expiry proof; cross-border/subprocessor/vendor contract/location; archive/key/admin separation and read/write/delete/audit tests; key rotation/revocation and breach notification; measured RPO/RTO, privacy impact and DR review. |
| **Evidence provider** | Society-appointed privacy/records owner and finance owner; Ghana-qualified counsel; DPC/regulator or institution response if advised; selected vendors and archive operators; independent privacy/security reviewer. None appointed/selected. |
| **Independent verification method** | Confirm legal adviser qualification and engagement scope (not substitute opinion); inspect approved policy and contracts; sample data through all primary/archive/log/backup copies; exercise a data-subject request, legal hold, retention expiry and recovery under approved policy; review access logs and attempt unauthorized read/delete; verify all replicas and vendor terms. |
| **Acceptance criteria** | Written, fact-specific advice and governing-body-approved policy identify lawful purpose/roles, record classes, periods, holds, deletion, location and accountable owner; controls demonstrably operate on each copy; archive can rebuild without unauthorized resurrection; independent reviewer signs evidence pack. |
| **Rejection criteria** | “Retain forever” without advice; assume every record has six-year retention or exemption; rely only on encryption/vendor certification; no copy inventory; immutable event conflicts unaddressed; legal opinion inferred from statute text; no way to test deletion/hold. |
| **Status ledger** | Proposed: **YES**. Requested: **NO, no counsel/owner/vendor request made**. Received: **NO** (public source texts in R3.5.3 are research, not this approval). Independently verified: **NO**. Accepted: **NO**. Current: **OPEN; no Society policy or counsel opinion**. |

### M-01 — R3.4B.3 independent review evidence artifact absent — Medium — OPEN

| Intake field | Required record |
|---|---|
| **Required evidence (proposed)** | Sanitized report containing exact SQLite build/version/compile settings, fixture/schema, SQL commands, recursive-trigger/foreign-key settings, raw outputs and deterministic reproduction script; identify what prior statements are reported only; explicitly state SQLite results are not D1 evidence. Preserve provenance and hashes. |
| **Evidence provider** | Original R3.4B.3 reviewer/test author or a new authorized independent tester; evidence custodian. No artifact received. |
| **Independent verification method** | Reviewer not author replays saved local fixture with exact version/settings, compares output byte-for-byte/expected semantics and checks each statement to prior finding; separate D1 limitation review. Do not access D1 without separate authority. |
| **Acceptance criteria** | Reproducible, complete, sanitized local artifact; scope and limitations clear; findings traceable to original; separate independent reviewer records pass/variance. |
| **Rejection criteria** | Narrative without SQL/output/settings; result cannot be reproduced; production/D1 claims inferred from SQLite; confidential or personal data exposed. |
| **Status ledger** | Proposed: **YES**. Requested: **NO, no author request sent**. Received: **NO**. Independently verified: **NO**. Accepted: **NO**. Current: **OPEN; artifact absent in current review**. |

### M-02 — Incomplete 234 Functions diagnostic attribution — Medium — OPEN

| Intake field | Required record |
|---|---|
| **Required evidence (proposed)** | Clean, authorized worktree/commit and lockfile identity; pinned TS version; exact root and Functions commands and full raw diagnostics; all 238 historical-baseline comparisons classified by file/line/root cause (four known Society Payment issues and 234 remainder); remediation plan and no-growth/zero-error CI outputs for root, Functions and new services. |
| **Evidence provider** | Future authorized implementation/quality owner and CI operator; independent reviewer. No R3.5.4 checks run. |
| **Independent verification method** | Check source/lockfile/worktree provenance; run exact commands in isolated non-mutating CI or clean authorized checkout; compare raw logs, ensure all diagnostics accounted for with no blanket suppression or changed strictness. |
| **Acceptance criteria** | Complete diagnostic inventory for stated baseline; root cause for each item and reproducible fresh command outputs; zero relevant diagnostics when implementation gate requires it; independently reviewed. Typecheck does not substitute security tests. |
| **Rejection criteria** | Counts only, changed compiler/config hiding errors, broad `any`/skip suppression, partial file list, unpinned version, use of present dirty tree without provenance, or claim pass based on historical root check. |
| **Status ledger** | Proposed: **YES**. Requested: **NO, no implementation-team request**. Received: **NO**. Independently verified: **NO**. Accepted: **NO**. Current: **OPEN; historical TypeScript report only**. |

### M-03 — Authority endpoint abuse/availability controls lack measurable thresholds — Medium — OPEN

| Intake field | Required record |
|---|---|
| **Required evidence (proposed)** | Approved service objectives, threat model, request/body limits, per-principal/IP/intent limits, bounded parsing/signature/provider query policy, replay dedup, circuit breaker, WAF/telemetry/alert and 429/503 behavior; isolated synthetic load/abuse results for malformed floods, distributed bursts, valid replay, provider outage, saturation and recovery. |
| **Evidence provider** | Appointed Settlement Authority/security/SRE owner; product/network operator; independent load/security tester. No role/threshold chosen. |
| **Independent verification method** | Reviewer approves limits before test; repeats with controlled synthetic principals and provider stub; measure CPU/work/query budget, latency, queue depth, errors/alerts and recovery; verify no final transition/provider effect on abuse/outage. |
| **Acceptance criteria** | Thresholds are numeric, approved and traced to capacity/objectives; resource work bounded; overload fails closed with safe response; alerts, backpressure and recovery behave as specified; raw test evidence reproducible. |
| **Rejection criteria** | “Rate limit it” without numbers; provider calls before proof/limits; unbounded body/crypto/database work; replay creates money movement; outage or saturation produces final state; test performed against production. |
| **Status ledger** | Proposed: **YES**. Requested: **NO, no operator/test request**. Received: **NO**. Independently verified: **NO**. Accepted: **NO**. Current: **OPEN; no thresholds/test**. |

### M-04 — Optional Queue ownership/retry/DLQ policy unresolved — Medium — OPEN

| Intake field | Required record |
|---|---|
| **Required evidence (proposed)** | Explicit authorized Society decision to omit Queue (with evidence core correctness has no Queue dependency) **or**, before adoption, named producer/consumer owners, data minimization, outbox source, at-least-once idempotency, retry/backoff/DLQ/poison thresholds, monitoring/on-call, retention and recovery policy plus isolated duplicate/partial-ack/outage/DLQ tests. |
| **Evidence provider** | Society-governed product/operations owner; Queue service operator; independent tester. No Queue owner selected; current framework recommends omission unless needed. |
| **Independent verification method** | Review signed decision and architecture dependency graph; if adopted, inject duplicate deliveries, lost/partial ack, poison message, outage, DLQ retry and consumer crash; trace one ledger effect and inspect alerts. |
| **Acceptance criteria** | If omitted: approved design/decision shows no Queue correctness dependency. If adopted: owner accepted, retries are at-least-once safe, one financial effect per event, poison/DLQ and outage recovery tested. |
| **Rejection criteria** | Queue silently introduced; no accountable on-call owner; message is treated as financial truth; duplicate delivery creates second effect; DLQ retry bypasses proof/idempotency; unapproved settlement consequence. |
| **Status ledger** | Proposed: **YES**. Requested: **NO, no owner/decision request**. Received: **NO**. Independently verified: **NO**. Accepted: **NO**. Current: **OPEN; non-blocking only while explicitly not adopted**. |

## 3. Evidence provenance record template

For each future item, store in the authorized evidence repository, then record a sanitized pointer here:

```text
Evidence ID / finding ID:
Artifact title, version and SHA-256:
Status: PROPOSED | REQUESTED | RECEIVED | INDEPENDENTLY VERIFIED | ACCEPTED | REJECTED
Provider identity/role and authority:
Date received (UTC) / request reference:
Source environment, exact product/version/config and test principal:
Collection method and chain of custody:
Personal/confidential data review and redactions:
Independent reviewer / conflict statement:
Reproduction command / expected / actual / raw output reference:
Acceptance criterion result and exceptions:
Decision authority and acceptance/rejection rationale:
Related decision IDs / finding status after review:
Retention/location/access restriction:
```

**Current intake tally:** 8 open finding packages specified; formal evidence requests sent: **0**; evidence received for closure: **0**; independently verified: **0**; accepted for closure: **0**. Public documentation and the R3.5.3 framework documents are baseline inputs only, not accepted closure evidence.
