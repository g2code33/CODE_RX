# R3.5.1 — Independent Settlement Authority Design Review

**Project:** CodeRx Society Payments
**Target:** `docs/society-payments/R3_5_SETTLEMENT_AUTHORITY_DESIGN.md`
**Verdict:** **NOT APPROVED FOR IMPLEMENTATION**
**Security disposition:** R3.4B remains **NOT CLEARED**. Provider/gateway operations must remain disabled.
**Review date:** 2026-12-16 (session date; UTC)
**Branch / base:** `arena/b3cd58be-code-rx` / `12e233c672763bb04e3773b0aa0e3d73b5690aef`.

## 1. Executive decision

The original R3.5 architecture was directionally right about removing canonical ledger writes from the general Worker, but it did not withstand the full deployment-privilege and recovery challenge:

- A same-account separate D1 binding plus Service Binding was not a sufficient boundary against a general-Worker deployer. Cloudflare documents Worker-scoped Editor roles and says deploying a Worker with a D1 binding does not require separate access to that D1. Service Bindings target a Worker in the same Cloudflare account, so they cannot be used as an assumed cross-account boundary.
- A signed intent was not a root of trust if the issuer still relied on mutable app D1, app JWTs, PHANTOM-only profile configuration or app-controlled reviewer roles.
- A database-local restore barrier and hash-only checkpoint could not recover a manual payment or prove the running database was at the intended restore point.
- The manual review flow needed distinct human provenance, independent evidence custody and separation from app Worker/R2 privileges.

The design has been revised to recommend **a Settlement Authority in a separately administered Cloudflare account, using HTTPS rather than cross-account Service Binding, with an external role-restricted relational ledger and an independently administered full-content event journal**. The general application has no account/DB credential or authority signing key. Obligation and identity data must also be Authority-governed, not accepted from the general app D1. Manual confirmation requires two distinct independent reviewers and remains `manual_attested`, never provider verification. Two human signatures cannot prove truth or prevent collusion; absent a direct bank/Mobile Money feed, manual finality also needs explicit finance/security risk acceptance and independent statement audits. Settlement finality is withheld until the complete financial event has durable external journal acknowledgement.

This is a defensible target topology on paper, but the independent identity/obligation authority, database/journal product and restore evidence are not selected or qualified. Three Critical and several other findings remain open. Therefore the design is **not approved for implementation handoff**. A future phase must first name trusted owners and qualify exact infrastructure. No implementation is authorized by this review.

## 2. Review independence and method

No independent subagent/reviewer tool was available. The six passes below were performed **sequentially by the same agent**, using separate adversarial lenses; they are not six independent human opinions. The previous R3.4B.3 review report was not present as a standalone file in `docs/society-payments/`; I read R3.4B.2 and the current tests/source, and treated the prior R3.4B.3 findings recorded in the session audit context as reported findings. I did not claim a fresh reproduction of every prior SQLite exploit in this review.

Four complete documentation improvement loops were executed, each with Inspect → Challenge across A–F → record/disposition → revise → review revised design → verify/continue. The full step log and finding closure map are in `R3_5_1_LOOP_ENGINEERING_LOG.md`; detailed finding evidence and verification criteria are in `R3_5_1_FINDINGS_REGISTER.md`.

## 3. Baseline and evidence boundary

### 3.1 Repository baseline

- Branch: `arena/b3cd58be-code-rx`
- HEAD: `12e233c672763bb04e3773b0aa0e3d73b5690aef`
- Initial design SHA-256: `a2348f48c1b16d3a5538e61a78036d8338df017ba649f42e51b23eff7b92b805`
- Final design SHA-256 after four loops and final consistency edits: `52454d474a6dcfe4f5666cd3329426ed8bb92d8627a3fe42e94b29199b2b8751`
- The complete initial `git status --short --branch --untracked-files=all` was captured. It contained many pre-existing modified tracked paths and untracked Society Payments, CGM/Class Groups, Business Solutions, documentation, fixtures and images. Ignored `.cgm-cache/`, `dist/`, `node_modules/` were present. They are not review outputs and were left untouched.
- No production/cloud account, database, credential, secret or provider was accessed.

Final status comparison is recorded in §11. The expected delta is limited to the authorized R3.5 design document and three new R3.5.1 review documents; the rest of the captured workspace status must remain unchanged.

### 3.2 Evidence classes applied

| Class | Meaning in this review | Examples |
|---|---|---|
| **VERIFIED IN SOURCE** | Checked against this checkout’s code/configuration. | One `DB` binding in `wrangler.toml`; general Worker route registration; direct-review write path; provider policy failure. |
| **VERIFIED BY LOCAL TEST** | A specific test/probe ran against local SQLite/test harness, not Cloudflare D1. | Prior R3.4B.3 SQLite probes as previously reported; the current test source also exercises selected triggers with in-memory SQLite. |
| **DOCUMENTED BUT UNVERIFIED** | Cloudflare documentation describes the product feature, but this account/configuration has not been tested. | D1 batch rollback; Worker binding roles; Service Binding same-account rule; Time Travel behavior. |
| **REQUIRES CLOUDFLARE QUALIFICATION** | Must be reproduced with isolated Cloudflare accounts/deploy identities and non-production resources. | Account A cannot bind or query account B; D1 semantics; actual deployment scope and restore evidence. |
| **REQUIRES EXTERNAL SECURITY REVIEW** | Needs named owners, governance, a selected product, policy or independent assessment. | Identity/obligation signer, DB/journal product, reviewer access to bank statements, DB superuser and Authority deploy TCB. |
| **UNKNOWN** | Not determinable from repository and not accessed in this task. | Deployed Workers/bindings/secrets, production database state, real provider behavior, external reviewers/owners. |

The revised design includes a material-claim classification table in §2.5 and preserves the explicit unknowns.

## 4. Verified current architecture and write-path review

### 4.1 Workers, D1 and service configuration

Repository inspection found only `wrangler.toml` for the application Worker. It names `coderxsociety-api`, entry `functions/[[path]].ts`, one D1 binding `DB` to `code-rx-db`, and R2 `BUCKET` to `code-rx-storage`. `[env.dev]` and `[env.production]` only name environments. There is no checked-in Settlement Worker, separate settlement D1/database, Queue, service binding or authority service. `functions/env.d.ts` declares provider/restore variables but declarations do not prove configured secrets. The Worker registers `registerSocietyPaymentRoutes(app)` and general application code uses the same `c.env.DB`.

Only one Society Payments Worker/database access path is present in checked-in config; this is not a claim about deployed Cloudflare dashboard configuration. A deployed Worker, binding or secret not represented in this repository remains **UNKNOWN**.

### 4.2 Canonical writes today

- `functions/lib/society-payments/routes.ts:347–350` calls `reviewDirectSubmission(c.env.DB, ...)`.
- `workflow.ts:748–856` validates reviewer-entered fields and then in a D1 batch writes review history, a `direct_verified` `society_payment_records` row, confirms it, inserts `society_payment_allocations` and writes audit. This is a human/manual workflow executed by the general Worker, not provider verification.
- `provider-workflow.ts:settleVerifiedAttempt` also writes provider-confirmed records and allocations through `env.DB`; the provider code is in the same Worker and same DB binding. Routes include a gateway initialization `503`, and `provider-policy.ts` throws for all provider operations; provider registry is empty. No live provider call occurred.
- `functions/lib/schema.ts:ensureSchema` and payment schema readiness/migration code execute DDL/DML using the general Worker’s same DB capability.
- The app’s Society Payment tables cover requests, obligations, payer links, attempts/reservations, records/allocations, refunds, webhook events, direct submissions/reviews and audit. Triggers and checks provide SQL-state DML defenses but no authenticated caller identity.
- Direct submission evidence is in app-controlled R2 via `Env.BUCKET` and app D1. That cannot be canonical evidence custody after an app Worker compromise; R3.5 was updated to require Authority-controlled evidence storage.

Thus the answer to required challenge A for the **current** architecture is unequivocally **yes**: the general Worker can directly write the existing canonical tables. R3.4B.3’s NOT CLEARED disposition is correct. Its protection is not enforceable by triggers or Service Binding. The revised proposal prevents it only after a real account/credential cutover to a distinct external ledger and removal of app reads/writes as authoritative paths.

## 5. Independent review passes

### PASS A — Security architecture

**Challenge:** database write separation, app/DB compromise, identity source, authority root, human manual review and source provenance.

**Finding:** the original “separate D1 + Service Binding” recommendation did not account for deployment binding changes or authority-sourced business truth. App D1 writer can poison obligations, profiles and reviewer permissions; a signed envelope is not independent if its signer trusts those rows. Current direct reviewers are members with scope permission, not an independently administered manual review authority.

**Disposition:** design revised to separate Cloudflare accounts, no cross-account Service Binding, an external relational database with DB-native runtime role, authority-owned canonical obligations/profile versions, separate identity signer, two-person config approval, two independent manual reviewers, and a compromise kill/revoke/rebuild plan. Account-B super-admin, identity issuer, DB superuser and reviewer collusion remain trust risks. C-01/C-02/C-03 and H-01/H-02/H-03/H-06/H-08/H-09 remain in the register with conditions.

### PASS B — Cloudflare infrastructure

**Challenge:** D1 bindings, Worker Editor scope, Service Bindings, secrets, deploy roles, D1 batches/DDL/restore, Queue semantics.

**Documented facts checked:**

- D1 `batch()` docs describe sequential execution in one SQLite transaction with rollback on failure; this is not authorization or provider atomicity.
- Workers bindings are capabilities. Workers authorization docs say deploying an existing Worker with a D1 binding requires Editor access to that Worker but no separate permission on the bound D1. This makes same-account Worker-scoped Editor insufficient as a claimed database-binding barrier unless the exact account/resource behavior proves otherwise.
- Service Binding docs say its target Worker must be on the same Cloudflare account. They cannot be treated as a cross-account call path.
- Worker versions include code and bindings; version/deployment history tracks actor/version, which aids audit but does not stop an authorized Editor.
- D1 Time Travel overwrites database state, cancels in-flight queries and has plan-limited retention. Reviewed docs state D1 does not yet clone/fork a database. No trigger identity, D1 per-table grants or exact Worker-visible restore generation was established.
- Queue defaults to at-least-once. Idempotence must be in the ledger; no D1+Queue atomicity is assumed.

**Disposition:** same-account D1/Service Binding is rejected as the sole boundary. Revised design chooses HTTPS between separately administered accounts, with independent signed claims. Exact cross-account denial, DB role, network connection, deployment permissions and restore receipts remain unverified; C-01/C-03/H-08 remain blocking evidence requirements.

### PASS C — Payment and ledger

**Challenge:** obligation identity, signed intent, account/amount/currency binding, provider transaction identity, event uniqueness, payment confirmation vs payout, allocation, refund idempotency, concurrency and failures.

**Finding:** a signed “intent” alone did not prove amount/payer/profile was authentic unless the issuer owned the underlying obligation and profile state. An event-receipt insert is not the same transaction as final settlement; a successful provider result is not a bank payout; refund pending requests need aggregate reservations to prevent concurrent over-refund. Any system call outside the DB transaction can fail after the DB commit.

**Disposition:** revised design requires Authority-owned obligations/config, two-admin merchant config, intent binding to exact account/config version, provider lookup and raw webhook verification, provider event+transaction uniqueness, one local relational transaction for intent transition/dedup/payment/allocation/idempotency/audit/outbox, external journal append and “finalized” only after durable journal ack. Refund reservations use a conditional aggregate cap and two approvers; timeouts become unknown and require provider lookup. Provider-specific contracts are still UNKNOWN until a future sandbox phase. H-02/H-04/H-05/H-07 and C-02/H-09 remain documented.

### PASS D — Adversarial attack review

The ten required attacker profiles were challenged: ordinary member, malicious administrator, compromised general Worker, app D1 writer, compromised Authority, forged/replayed webhook, provider credential holder, malicious/manual reviewer, stale/tampered restore operator, and deployment insider. The revised design maps every one to a control and explicit residual risk in §14; this summary does not claim that an application check alone blocks them.

The decisive boundary for app Worker/D1 compromise is **no database principal, binding, credential, authority signing key or deployment access in account B**, not Hono middleware or triggers. A compromised general Worker can still send arbitrary HTTPS messages and falsify its own UI; the independent issuer rejects fabricated authority fields, and signed Authority receipts permit verification. An Authority compromise can create false judgments while active; kill/revoke, external journal, incident reconciliation and clean rebuild are containment/detection, not proof of honesty. A provider-key holder may perform real money movements; revocation and direct provider statement reconciliation are required. Two manual reviewers reduce one-person fraud but cannot stop collusion. See C-02/C-03/H-01/H-03/H-08/H-09.

### PASS E — Restore and disaster recovery

**Challenge:** snapshot identity, manifests, epoch replay, all open reservations/attempts/events/refunds, manual facts and reactivation.

**Finding:** a hash checkpoint or D1-local restore barrier cannot restore missing manual facts; a Worker cannot be assumed to identify the exact D1 bookmark active. Old signed clearances can be copied or replayed absent an external consumed epoch. Provider reconciliation cannot reconstruct all manual statement decisions.

**Disposition:** revised design requires complete encrypted full-content event journal with stable IDs/high-water, a DB transaction outbox, idempotent durable journal append, and no final status until external journal receipt. Restore is quarantined, journal replay/rebuild is mandatory, all provider attempts/reservations/refunds are checked, manual facts are recovered only from signed reviewer events/evidence, and an externally consumed generation/epoch certificate with dual approval gates reactivation. Exact external DB backup operation identity, journal guarantee and event sequence are not yet product-selected or qualified; C-03/H-09 remain open. If exact restore target or journal is uncertain, stop—do not reactivate.

### PASS F — TypeScript and implementation readiness

**Read-only checks:** TypeScript `5.9.3`; root `tsc --noEmit --pretty false` passed (exit 0). `tsc --noEmit -p tsconfig.functions.json --pretty false` failed (exit 2), with 238 diagnostics. Four Society Payments diagnostics reproduced exactly:

| File / line | Verified cause | Result |
|---|---|---|
| `mock-provider.ts:297` | Cached method local remains `Function | undefined` at `Map<PropertyKey, Function>.set`. | TS2345. |
| `provider.ts:134` | `Object.hasOwn` is absent from ES2020 TypeScript library surface. | TS2550. |
| `provider.ts:138` | Same `Object.hasOwn` ES2020-lib mismatch in `defineProperty` trap. | TS2550. |
| `triggers.ts:1204` | Filter predicate tuple `[string,string]` is not assignable to inferred tuple with nullable trigger name. | TS2677. |

Largest diagnostic file counts: `functions/lib/cgm/routes-leader` 87, `functions/[[path]]` 36, `functions/lib/sampling/routes` 33, `functions/lib/cgm/routes-collection-operations` 33, `functions/lib/cgm/routes-student` 8. Diagnostic-code totals: TS18047 87, TS2345 46, TS2347 33, TS18048 28, TS2339 11, TS2769 9, TS2322 6, TS2783 4, TS2554 3, TS2552 3, TS2550 2, TS2300 2, and TS7053/TS7006/TS2677/TS18046 one each. These are diagnostic counts, not a complete root-cause analysis for all 238. No TS source was edited. H-02 covers the incomplete baseline attribution and clean implementation gate.

## 6. Ten-attacker outcome matrix

| Attacker | Prevented by design? | Enforcing boundary | Evidence now | Residual / required independent test |
|---|---|---|---|---|
| Ordinary member | Unauthorized finalization prevented if claims/obligation owner is correct; can submit manual claim only. | External identity/intent issuer, Authority state machine, event uniqueness. | Source shows app auth only; target is design requirement. | Compromised user/account/social engineering; test cross-scope, replay, amount and extra fields. |
| Administrator account | One admin cannot alter obligation/profile or approve own refund under target two-person policy. | Signed config/obligation versions with two distinct principals, Authority permission model. | Current code uses PHANTOM/app D1; no target signer exists. | Two-admin collusion/root identity issuer; test redirected destination, old config and revoked admin. |
| Compromised general Worker | Direct canonical write prevented if cross-account and credentials are absent; can still send arbitrary HTTP and mislead its own UI. | Separate Cloudflare account, external DB credentials and signed intent; not middleware. | Only current account/config inspected; target unprovisioned. | Full red-team actual account-A Editor and malicious code; validate signed receipts/issuer. |
| General Worker D1 writer | Cannot write external canonical DB if no database principal/network credential; can poison legacy app D1. | External DB native role boundary + separate account; legacy D1 never canonical. | Current app has same D1 binding; target not provisioned. | Test access denied and old UI not authoritative after cutover. |
| Settlement Authority compromise | Not prevented during compromise. Contained/detected; finality gates and external journal preserve/recover facts. | Separate kill/revocation control plane, provider/issuer/DB credential revocation, independent journal. | Requirements only, no infrastructure. | Authority may falsify; simulate compromise and recovery. This is a TCB residual. |
| Forged/replayed webhook | Forgery/replay should fail or dedupe. | Raw-body signature + pinned account key + provider lookup + unique event/transaction + freshness. | Existing app policy blocks providers; local fixtures only. | Provider key compromised/provider contract unknown; sandbox replay/identity tests. |
| Provider credential holder | Cannot be blocked from making real provider-side changes if credential compromised; detect/contain and reconcile. | Least privilege, provider alerts/limits, key revoke, account-level reconciliation. | No provider account/secret accessed. | Provider actual credential scope and revocation timing unknown; test sandbox. |
| Malicious manual reviewer | One reviewer cannot finalize; two may still collude or both misread a statement. | Independent statement access + separate identities + dual attestation + journal. | Current source checks a single reviewer; target is unbuilt. | Human collusion/source integrity; blind sample/collusion drill and separate bank accounts. |
| Stale/tampered restore | Must not finalize from stale DB. | Full external journal, replay to high-water, external consumed epoch/certificate, dual reactivation. | Restore product/point identity unknown. | Vendor cannot prove target or archive is incomplete: stop; qualify/choose different product. |
| Deployment insider | Account-A app deployer cannot modify B if account split/permissions hold; account-B super-admin can defeat Authority. | Separate accounts, scoped deploy principals, DB role, independent config audit. | Cloudflare role docs only; actual permissions untested. | Account-B root admins remain TCB; try unauthorized cross-account binding/deploy/secret changes. |

## 7. Architecture decision and explicit criteria

The revised design compares four alternatives on ten criteria using 1–5 scores, where 5 is strongest except “operational simplicity” and “low cost,” where 5 is easiest/cheapest. The complete scorecard is in the design document §6.

- **A, shared D1 + triggers:** rejected; one caller capability and SQL-state-only triggers.
- **B, separate Worker/D1 in same Cloudflare account + Service Binding:** rejected as sole boundary; same-account Worker Editor can deploy bindings without D1 permission according to docs, and Service Binding is same-account only.
- **C, separate Cloudflare accounts + separate D1 + HTTPS:** runtime app boundary is better, but D1 is still authority-code capability with DDL/restore uncertainty; conditional fallback only.
- **D, separate Cloudflare Authority account + external native-role relational canonical ledger + independent full-content event journal + HTTPS:** **recommended target**, conditional on exact product, identity owner, database privilege model, restore evidence and account qualification. D1 remains only a noncanonical projection.

The recommendation is not a claim of current enforcement. The answer to required challenge A for current source is “general Worker can write.” The answer for the target is “it cannot directly write only after separate-account/no-credential control is provisioned and tested.” The account-B super-admin/DB superuser/Authority runtime remain trusted principals.

## 8. Manual, provider, refund, atomic and restore rules retained in revised design

- Manual bank/Mobile Money is legitimate; it is not provider-verified. No provider IDs or event IDs exist in manual record type/API. Dual reviewers each consult the independent receiving-account statement; payer screenshot alone is not proof. Manual finality is journaled and marked `manual_attested`.
- Provider evidence must match Authority intent, provider account/config version, reference, transaction ID, exact amount minor units, currency, status and allowed environment. Provider “captured/paid” is not bank payout settlement and chargeback risk remains.
- Local ledger transition and event dedup/allocation/idempotency/audit/outbox are transactional; cross-system events are a durable outbox/journal process; no Queue/provider/DB distributed atomicity is assumed. Every duplicate/retry is keyed and idempotent.
- Refund has separate request, two-person approval, reserved cumulative refundable amount, provider execution, lookup on unknown outcome and settlement proof. Manual refund has separate evidence and two-reviewer signoff.
- Restore replays full event payloads to journal high-water, reconciles open reservations/provider events/refunds/manual evidence, uses external epoch and one-use certificate, and fails closed when exact point or evidence cannot be established.

## 9. Open blockers and final gate

The findings register records three unresolved Critical issues (identity/obligation owner, restore/journal product proof, cross-account permission proof), two unresolved High issues (manual two-reviewer collusion/human-source risk and journal product/privacy/legal retention), and four Medium issues (missing standalone R3.4B.3 artifact, full typecheck diagnostic attribution, public HTTPS abuse/rate-limit controls, and Queue operational decision). Closed-in-design findings still require implementation evidence and independent acceptance; “design-corrected” does not mean “implemented.”

No source/app change can close the architecture TCB gaps. Phase 0 in the design plan must name owners and approve controls; Phase 1 must qualify infrastructure. No implementation, test run against D1, provider sandbox, Paystack adapter, Cloudflare access or live operation was performed in this review.

## 10. Sources checked

Repository evidence: `wrangler.toml`; `functions/env.d.ts`; `functions/[[path]].ts`; `functions/lib/schema.ts`; `functions/lib/society-payments/{routes.ts,workflow.ts,provider-workflow.ts,provider-policy.ts,profiles.ts,schema.ts,triggers.ts,service.ts,provider.ts,mock-provider.ts}`; `scripts/society-payment-tests.mjs`; `tsconfig.json`; `tsconfig.functions.json`; `package.json`; `docs/society-payments/R3_4B_2_SECURITY_BOUNDARY_DECISION.md`.

Cloudflare documentation (documented behavior, not account qualification):

- D1 Database API: https://developers.cloudflare.com/d1/worker-api/d1-database/
- Workers bindings: https://developers.cloudflare.com/workers/runtime-apis/bindings/
- Service Bindings: https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/
- Workers authorization/roles: https://developers.cloudflare.com/workers/authorization/
- Versions and deployments: https://developers.cloudflare.com/workers/configuration/deployments/
- Secrets: https://developers.cloudflare.com/workers/configuration/secrets/
- D1 Time Travel: https://developers.cloudflare.com/d1/reference/time-travel/
- Queues delivery: https://developers.cloudflare.com/queues/reference/delivery-guarantees/
- Queue retry/batching: https://developers.cloudflare.com/queues/configuration/batching-retries/

## 11. Final status and safety statement

Initial tracked/untracked status was captured before review. After review, only the authorized paths changed/created:

- Edited at the authorized existing path (currently untracked in Git): `docs/society-payments/R3_5_SETTLEMENT_AUTHORITY_DESIGN.md`
- Created: `docs/society-payments/R3_5_1_INDEPENDENT_DESIGN_REVIEW.md`
- Created: `docs/society-payments/R3_5_1_FINDINGS_REGISTER.md`
- Created: `docs/society-payments/R3_5_1_LOOP_ENGINEERING_LOG.md`

All pre-existing tracked modifications and untracked assets/files remained present; ignored `.cgm-cache/`, `dist/`, and `node_modules/` remained in place. Nothing was staged. No application code, environment/configuration, schema/migration, fixture, credential, secret, database record or Cloudflare resource was changed. No commit, push, deployment, provider API call or R4 work occurred.

**Final verdict: NOT APPROVED FOR IMPLEMENTATION.** R3.4B remains **NOT CLEARED**. Do not enable Paystack or gateway settlement. Do not deploy or begin R4. A later written approval must follow owner/product selection, external qualification, implementation of all controls and a fresh independent review.

### Final verification appendix (2026-12-16)

The review date was confirmed against the current session date. Trailing whitespace was removed from all four deliverable Markdown files; `git diff --check` passes for tracked changes, and a direct trailing-whitespace scan found none in the four deliverables. This is final document consistency/formatting verification, not another architecture review-improvement loop; the four-loop maximum remains respected. The open manual-source finding H-01 and corresponding open counts are reflected in the register and review summary.

Final SHA-256:

- Design: `52454d474a6dcfe4f5666cd3329426ed8bb92d8627a3fe42e94b29199b2b8751`
- Findings register: `e9e00c28bc3be30b5ede5b042bf6afe2429f5cd9ce5a5ffeb8f15e65b6e1e403`
- Loop log: `11248c73a5f3ab1c55582df7e85a0f5f8d15d7f8c374cae9c4fa11b68c69472b`

Current Git comparison on `arena/b3cd58be-code-rx`: no staged changes; tracked `git diff --stat` reports 28 pre-existing unrelated modified files (2,007 insertions, 204 deletions) and does not include untracked files. The current status still contains the pre-existing unrelated untracked assets/files recorded in the initial status, plus the authorized design and three review outputs. No unrelated baseline path was intentionally modified by this review. Ignored `.cgm-cache/`, `dist/` and `node_modules/` remain present. No commit, push, deployment, provider API or infrastructure action occurred.
