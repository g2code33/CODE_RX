# R3.5.1 — Findings Register

**Target:** `R3_5_SETTLEMENT_AUTHORITY_DESIGN.md`
**Disposition rule:** “Closed in design” means the architecture text now specifies a control. It does **not** mean code, Cloudflare/DB qualification or implementation acceptance has passed. Any explicit acceptance evidence listed below is still mandatory.
**Counts:** 3 Critical, 9 High, 4 Medium, 1 Low = **17 findings**.
**Final design disposition:** 8 closed in design; 9 remain open/blocking or awaiting external qualification (3 Critical, 2 High, 4 Medium). R3.5.1 is **NOT APPROVED FOR IMPLEMENTATION**.

## Critical

### C-01 — Same-account Worker deployment can undermine separate-D1 boundary

- **Description:** Original recommendation treated a separate D1 binding and Service Binding as a sufficient boundary. It did not account for an app Worker Editor being able to deploy changed Worker binding configuration, nor that Service Bindings are same-account.
- **Evidence:** `wrangler.toml` has one general Worker and one D1. Cloudflare Workers authorization docs say an existing Worker can be deployed with a D1 binding using Worker Editor and no separate permission on the bound D1. Service Binding docs require the target Worker to be on the same account. Documentation is not a test of this account’s exact binding validation.
- **Affected component:** Worker runtime/database boundary, CI/deployment identity, Service Binding.
- **Exploitability:** High if an attacker has the general Worker’s Editor/deploy identity and can reference a settlement database in that account; not demonstrated in a Cloudflare account in this review.
- **Consequence:** Malicious app deployment could obtain direct D1 access, bypass Authority and write fake canonical rows.
- **Required correction:** Revised design rejects same-account D1 + Service Binding as sole isolation. Put Authority and data in separately administered account B; external database credentials/roles are absent from account A; use HTTPS signed protocols, not cross-account Service Binding. Do not claim isolation before test.
- **Verification method:** In an isolated account, attempt same-account new D1 binding under Worker-scoped Editor; separately prove account-A Editor cannot bind/query account-B resource or deploy/change Authority, using actual CI/dashboard identities. Test local/preview/deploy config too.
- **Status:** **OPEN — BLOCKING QUALIFICATION.** Design corrected; actual cross-account denial not proven.

### C-02 — Identity and obligation issuer lacks an independent source of truth/owner

- **Description:** A signed intent is not trustworthy if its issuer reads mutable app D1/JWT or accepts administrator claims from the same compromised general Worker. The original document named an issuer but did not define who owns canonical payer, obligation, amount, currency, scope, reviewer role or receiving merchant identity.
- **Evidence:** `functions/[[path]].ts` uses the app `Env` and same D1; `workflow.ts` creates requests/obligations; `profiles.ts` creates and activates merchant profiles/config and scope assignments in same DB using PHANTOM. The current app JWT secret and data store are in the general app trust domain.
- **Affected component:** Identity/Intent Issuer, obligation authority, administrator policy, merchant profile registry.
- **Exploitability:** High if app Worker/D1 or one admin can change values that issuer trusts; attacker can obtain valid-looking signature over forged financial terms.
- **Consequence:** Incorrect payer/obligation/amount/destination can be authoritatively settled despite valid cryptographic signature.
- **Required correction:** The design now requires an independently operated Identity/Obligation Authority that owns canonical terms and reviewer roles, signs exact immutable versions, supports revocation, and requires two distinct admin approvals for changes. App D1/JWT are explicitly non-authoritative. Name the owner, identity system, signing key lifecycle, availability and audit policy before implementation.
- **Verification method:** External review of trust/deployment/key ownership; adversarial tests against a compromised app Worker and app D1 writer altering obligation, member, scope, profile and reviewer fields; all must fail signature/state validation.
- **Status:** **OPEN — BLOCKING OWNER/ROOT-OF-TRUST DECISION.** Architectural requirement added; actual owner and system are unknown.

### C-03 — Restore safety depended on unverified snapshot identity and incomplete audit data

- **Description:** A signed hash or local restore marker cannot establish the active snapshot or reconstruct missing manual/refund facts. A stale restore could discard events after the bookmark; replayed clearance/epochs could re-enable processing.
- **Evidence:** R3.4B.2 says current local barrier is not independent clearance. Cloudflare D1 Time Travel docs describe in-place overwrite and cancellation of in-flight queries and do not establish app/provider reconciliation; reviewed docs say D1 does not yet clone/fork. A Worker-visible exact running bookmark/generation API was not established. Existing manual evidence can be in app R2/D1.
- **Affected component:** Canonical database, event journal, restore control plane, manual evidence custody, refunds and reservations.
- **Exploitability:** High after restore or by an operator with stale snapshot and local clearance; exact exploit depends on chosen DB product.
- **Consequence:** Duplicate payment/refund, lost allocation, false receipt, settled event forgotten, manual confirmation lost or stale event replayed.
- **Required correction:** Use a complete, independently administered full-content append-only financial journal with stable event IDs/high-water. Final status is withheld until external durable journal ack. Restore into quarantine, prove provider-issued operation/point identity, replay to journal high-water, reconcile every unresolved provider/manual/refund/reservation, use one-use external epoch and two-person certificate. If point identity or journal is unavailable, never reactivate.
- **Verification method:** On selected test product restore stale/tampered DB behind journal, omit a manual event, replay provider/refund, reuse certificate/epoch, and verify full rebuild or hard block. Confirm journal idempotence, sequence and external restore receipt.
- **Status:** **OPEN — BLOCKING PRODUCT/RESTORE QUALIFICATION.** Design materially corrected; exact database/journal and operation evidence are not selected.

## High

### H-01 — Manual evidence and reviewer authority were too dependent on one app reviewer

- **Description:** The original design allowed a reviewer attestation but did not require two people on each manual settlement or independent evidence custody. A payer screenshot or mutable app-R2 object could be mistaken for bank confirmation.
- **Evidence:** `workflow.ts:748–856` writes manual approval/confirmed record/allocation after one reviewer; `routes.ts:347–350` exposes this route in general Worker. Evidence routes use app `BUCKET` (`routes.ts:352–365`).
- **Affected component:** Manual submission, evidence custody, reviewer roles, ledger provenance.
- **Exploitability:** One malicious/compromised reviewer or app Worker can approve false statements under current source.
- **Consequence:** Fake manual payment appears confirmed; if source labels overlap, users may infer provider-verification assurance.
- **Required correction:** Authority-owned encrypted evidence storage, two distinct reviewers on every manual confirmation, both independently inspect receiving account statement using independent access, no payer/requester self-review, dual signed case-specific facts, and immutable `manual_attested` ledger/event. Provider IDs prohibited. If an independent bank/MoMo API/feed is unavailable, manual finality requires written finance/security-owner acceptance of human risk plus periodic independent statement audit; otherwise leave pending. Two signatures cannot prevent collusion or prove a false statement.
- **Verification method:** Test one reviewer, duplicate reviewer, self-review, fake image, wrong destination, currency/amount/reference and collusion; independent manual-control reviewer samples statement observations and confirms log custody. Governance must accept risk or require independent bank feed.
- **Status:** **OPEN — HIGH.** Source/provenance is better specified, but fraud by two colluding reviewers cannot be prevented by this architecture alone; the control owner must accept the bounded residual risk or require direct bank/MoMo evidence.

### H-02 — Merchant profile or receiving account could be redirected by one admin

- **Description:** The prior design bound profile data to an intent but did not adequately prevent a malicious PHANTOM/app admin from changing the source profile or assigning a new destination before signing.
- **Evidence:** `profiles.ts` stores profile, config and assignments in shared D1; current endpoints permit create/config/status/assign flows. An app D1 writer/deployer can alter those values; existing profile immutability triggers do not authenticate caller.
- **Affected component:** Merchant profile, provider account identity, application identity, currency/capability, scope assignment.
- **Exploitability:** A compromised administrator or app D1 writer can redirect future initialization or cause a valid signed intent to name a fraudulent destination if signer trusts the mutable source.
- **Consequence:** Money routed to wrong merchant/account; provider event may match that wrong account and still appear internally valid.
- **Required correction:** Identity/Obligation Authority owns canonical merchant config; changes are immutable proposals approved by two distinct admins; independent account verification through provider control plane; exact profile/config digest, environment/account identity/currency and application identity pinned to intent/refund; no single-user activation. Existing intents remain pinned.
- **Verification method:** One-admin redirect, account ID substitution, stale config, mixed test/live, revoked profile and replay old signed config must fail. Independently inspect provider account mapping.
- **Status:** **CLOSED IN DESIGN; OWNER/IMPLEMENTATION/PROVIDER ACCOUNT QUALIFICATION REQUIRED.**

### H-03 — Authority compromise response was not operationally specified

- **Description:** Minimizing Authority code and external audit did not define a safe shutdown, credential revocation, forensic preservation and recovery sequence if the Authority runtime or deployer is compromised.
- **Evidence:** Prior design threat row identified a compromised Authority but described primarily minimization/review; it lacked complete kill/revoke/rebuild order.
- **Affected component:** Authority Worker, provider credentials, database role, issuer keys, event journal, deployment and incident response.
- **Exploitability:** A compromised Authority or Authority-scoped deployer is inside the original TCB and can create fraudulent outcomes or real provider actions.
- **Consequence:** False settlements/refunds, credential theft and tampered logs. External journal can detect/recover but cannot certify dishonest Authority judgment.
- **Required correction:** Separate external kill switch; stop endpoints/queues and finality; revoke provider, issuer and DB credentials; freeze provider accounts; preserve forensic/log/journal watermarks; reconcile directly; rebuild clean DB from journal; rotate keys and require independent two-person reactivation/review. Explicitly acknowledge the Authority as TCB.
- **Verification method:** Simulate Authority compromise in isolated environment and demonstrate immediate stop, each credential revoke, event preservation, reconciliation and no reactivation without independent review.
- **Status:** **CLOSED IN DESIGN; INCIDENT DRILL REQUIRED.**

### H-04 — Atomic settlement and webhook idempotency crossed transaction boundaries

- **Description:** Prior text mixed D1 batch, webhook receipt, allocation, idempotency, Queue enqueue and audit. A batch cannot atomically commit a provider call or external Queue/journal. The original webhook flow persisted an event before later settlement.
- **Evidence:** Current `handleProviderWebhook` in `provider-workflow.ts` inserts event, then updates processing and invokes separate settlement helper. `settleVerifiedAttempt` uses a batch but did not make provider call part of it. D1 batch docs only document DB transaction behavior.
- **Affected component:** Provider event receipt, settlement transition, allocations, audit, outbox and retries.
- **Exploitability:** Concurrent duplicates, timeout after side effect, conflicting event-ID reuse, partial DB effects or second charge/refund if retry not idempotent.
- **Consequence:** Duplicate/missing confirmation/allocation or unresolved money movement.
- **Required correction:** Revised design separates receipt from final decision; uses provider/account/event and provider/account/transaction unique keys; one relational transaction for intent compare-and-set + settlement + allocation + idempotency response + audit + durable outbox; validates affected-row counts; journal ack before finality; provider/Queue calls outside DB transactions and idempotently retried. No `INSERT OR REPLACE`.
- **Verification method:** Inject transaction failure at each statement; race duplicate webhooks/intents from multiple isolates; crash after provider call, after journal append and before finalization; verify exactly one canonical event and stable result.
- **Status:** **CLOSED IN DESIGN; SELECTED DATABASE/JOURNAL QUALIFICATION REQUIRED.**

### H-05 — Refund limits, approvals and concurrent execution were incomplete

- **Description:** Previous text said validate remaining refundable amount but did not specify a reservation/cumulative cap under concurrent requests, consistent two-party approval, or safe unknown-state handling.
- **Evidence:** Current `requestProviderRefund` inserts requests separately; `executeApprovedProviderRefund` calls provider then updates status; request/approval/dispatch are not one external transaction. Provider policy currently blocks those operations.
- **Affected component:** Refund request, approval, provider call, refund settlement and manual refund.
- **Exploitability:** Two concurrent partial refund requests can each pass stale “remaining amount” checks; timeout can lead to repeated execution; approval/execute role may overlap.
- **Consequence:** Over-refund, duplicate money movement or original payment incorrectly marked refunded.
- **Required correction:** Revised design requires two distinct approvers, requester/executor separation, atomic refundable-amount reservation, stable refund idempotency, unknown state and provider lookup before retry, exact original transaction/account/currency match, separate manual refund evidence and compensation event.
- **Verification method:** Concurrent partial requests up to/over cap, duplicate execution, timeout/replay, changed original/account, failed/pending provider response and manual-refund source confusion tests.
- **Status:** **CLOSED IN DESIGN; FINANCE POLICY AND IMPLEMENTATION TEST REQUIRED.**

### H-06 — Existing application DB/R2 paths could remain a shadow canonical ledger

- **Description:** Moving writes is insufficient if old app routes still issue canonical records or if dashboards/receipts continue trusting app D1. App-controlled evidence storage could be changed independently.
- **Evidence:** Current direct review and provider paths use same app D1; receipts and obligation projections read from that DB; `Env.BUCKET` is app-wide R2. The old R3.5 text said tables should be noncanonical but did not prescribe an explicit cutover acceptance gate.
- **Affected component:** Legacy payment tables, app APIs, balances/receipts, evidence storage, reports.
- **Exploitability:** A compromised app D1 writer can poison old balances/receipts; a stale UI can present old rows as official while Authority says otherwise.
- **Consequence:** Conflicting financial truth, manual evidence substituted, duplicate migration or users deceived.
- **Required correction:** Revised plan makes external ledger sole canonical record; old D1 rows are quarantined/import evidence; all app readers/writers retire or call signed/read-only Authority APIs; official receipt has verifiable Authority signature; evidence lives in Authority-controlled store; migration is row-by-row reviewed and ambiguous rows remain quarantined.
- **Verification method:** Mutate old app D1 after cutover and show canonical balances/receipts unchanged; compare all reader endpoints; inspect migration manifest and legacy route retirement.
- **Status:** **CLOSED IN DESIGN; CUTOVER TEST REQUIRED.**

### H-07 — “Settlement” status could be confused with provider capture or bank payout

- **Description:** A provider `succeeded` response does not prove cleared funds are paid out to the Society; transaction may later reverse/charge back. The prior design used `settled/captured` language without clearly defining business meaning.
- **Evidence:** Provider interface uses status `succeeded`; no live provider adapter is registered. Provider contract and payout semantics are future/unknown.
- **Affected component:** Payment state names, receipt, balance/report, payout reconciliation.
- **Exploitability:** Not necessarily attacker-only; staff or users can mistake an authenticated transaction status for cleared/irreversible Society cash.
- **Consequence:** Premature spending, inaccurate accounting or contested receipt.
- **Required correction:** Revised design defines `provider_confirmed` as provider reports paid/captured per verified contract, explicitly not bank payout nor end of chargeback risk. Payout/settlement-to-bank is a separate event; source labels and receipt copy must distinguish it.
- **Verification method:** API/UI contract test for provider-confirmed vs payout-cleared vs reversed/chargeback; finance reviewer verifies reports/receipts.
- **Status:** **CLOSED IN DESIGN; PROVIDER CONTRACT/USER-FACING TEST REQUIRED.**

### H-08 — Database privilege and separate deployment roles were underspecified

- **Description:** “Authority owns a database” could still leave one broad credential able to DDL, alter roles, overwrite audit or deploy changes, merely relocating the same trust problem.
- **Evidence:** Current general Worker uses `DB` for broad schema setup and application DML; D1 binding itself provides resource capability, not caller-specific roles. External database is only proposed, not selected.
- **Affected component:** External canonical database, runtime role, migration role, restore admin and deploy pipeline.
- **Exploitability:** Any shared admin credential or Authority runtime DDL privilege defeats write restrictions and append-only intent.
- **Consequence:** Attacker can forge, delete or redefine canonical facts and bypass all app workflow logic.
- **Required correction:** Revised design requires a native least-privilege runtime DB role, no DDL/grants/role changes, separate reviewed migration/restore identities, separate account-B deployment pipeline and immutable external logs. Superusers remain TCB.
- **Verification method:** Attempt DDL, grant, update/delete protected event, change provider config and deploy Authority using runtime/app credentials; expect denial; test authorized migration under two-party review.
- **Status:** **CLOSED IN DESIGN; EXACT DATABASE ROLE MODEL MUST BE QUALIFIED.**

### H-09 — Full-content journal is a critical new store but product/privacy controls are not specified

- **Description:** The revised full-content journal is necessary to rebuild manual/provider/refund facts, but it duplicates financial/member data and itself becomes security-sensitive. The design does not name a journal product, encryption/key owner, retention/deletion/legal-hold policy, restore SLO or proof of immutable append semantics.
- **Evidence:** The design proposes full encrypted event payloads, idempotent append and external ack, but no product/account/owner is selected. Only hash checkpoints existed in the previous text.
- **Affected component:** Full-content event journal, manual evidence, legal/privacy retention, cryptographic keys, recovery service.
- **Exploitability:** Journal reader may expose personal/financial data; compromised writer may insert fabricated events; incomplete/delayed journal can make “final” state unrecoverable.
- **Consequence:** Privacy breach, data retention noncompliance, inability to rebuild, or durable false canonical history.
- **Required correction:** Select independently administered append-only store; event minimization/encryption at rest and in transit; separate read/write keys and signer; strict retention/legal-hold/delete policy; key rotation, audit and recovery RPO/SLO; finality only after durable acknowledged append. Design independent evidence checks for journal event signatures.
- **Verification method:** External privacy/security review; test unauthorized read/update/delete, replay, concurrent duplicate append, ack durability, failover, restore, key revocation and full rebuild under approved retention.
- **Status:** **OPEN — HIGH / PRODUCT AND PRIVACY REVIEW REQUIRED.**

## Medium

### M-01 — R3.4B.3 independent review artifact is not present

- **Description:** The current docs tree contains R3.4B.2 but no standalone R3.4B.3 report; detailed exploit results come from prior audit context rather than a durable evidence artifact.
- **Evidence:** `find docs/society-payments` listed no `R3_4B_3_*` file. Current tests contain relevant SQLite probes but do not independently document all reported B.3 outcomes.
- **Affected component:** Prior-finding provenance and audit trail.
- **Exploitability:** Not a direct payment exploit; reviewers cannot independently reproduce exact prior environment/command or judge evidence completeness.
- **Consequence:** Security decision evidence may be lost or misquoted.
- **Required correction:** Preserve a sanitized review record with exact SQLite version/settings, SQL, output and limitation statement in the authorized documentation tree, without credentials or production data.
- **Verification method:** Independent reviewer replays the saved local SQLite probes and reconciles them to the B.3 disposition; D1 remains explicitly untested.
- **Status:** **OPEN — EVIDENCE DOCUMENTATION REQUIRED.**

### M-02 — 234 Functions diagnostics lack full root-cause attribution

- **Description:** The four Society Payments diagnostics were individually verified, but the other 234 are not classified by file/line root cause. Counts alone do not complete remediation planning.
- **Evidence:** Fresh TypeScript 5.9.3 check yielded 238 errors; summary counts and largest files/codes are in design §16 and review §5. Static no-emit only.
- **Affected component:** Current API Worker maintainability and future authority code quality.
- **Exploitability:** Type errors are not themselves an exploit, but incorrect boundaries/results can hide authorization/transaction defects and reduce test reliability.
- **Consequence:** Team cannot estimate/type-fix whole Worker; root `npm run typecheck` is not a substitute because it excludes `functions/`.
- **Required correction:** Generate full line-level diagnostic artifact from chosen clean base/lockfile; classify each diagnostic root cause; fix without broad `any`/strictness suppression; create no-growth CI gate and separate Authority check. Keep payment disabled until strict check passes.
- **Verification method:** Independent reviewer reruns `tsc --noEmit -p tsconfig.functions.json`, verifies zero diagnostics, root typecheck, new Authority no-emit check and CI coverage.
- **Status:** **OPEN — IMPLEMENTATION READINESS WORK REQUIRED.**

### M-03 — Public HTTPS Authority endpoint abuse/availability policy needs exact controls

- **Description:** Separate-account HTTPS avoids an unsafe same-account binding but exposes an internet-reachable endpoint. Signed intent prevents fabrication but does not prevent request flooding, expensive provider lookups or replay-based resource exhaustion.
- **Evidence:** Revised architecture explicitly uses HTTPS and strict signed envelope; no actual endpoint/WAF/rate-limit thresholds/abuse telemetry have been selected. Section 7 generically says rate limits.
- **Affected component:** Authority ingress, identity issuer, provider lookup and availability.
- **Exploitability:** Anyone can make malformed requests; an app attacker can replay valid but single-use envelopes and cause load; an authenticated user can exhaust quotas.
- **Consequence:** Settlement denial of service, provider API rate exhaustion or delayed reconciliation. Fail-closed behavior prevents unauthorized settlement but can still harm availability.
- **Required correction:** Specify bounded raw-body size, signature verification before expensive parsing/lookup, per-IP/principal/intent quotas, nonce cache/dedup, provider lookup budget/circuit breaker, WAF/abuse alert, queue backpressure and safe 429/503 behavior. Never return provider secrets/evidence.
- **Verification method:** Load/abuse test malformed payload, valid replay, distributed request bursts and provider outage; verify bounded work, no money movement, alert and recovery.
- **Status:** **OPEN — IMPLEMENTATION QUALIFICATION.**

### M-04 — Queue is optional but operational delivery/dead-letter behavior has no chosen owner

- **Description:** Queue is not needed for a minimal synchronous authority; if adopted, at-least-once/retry/DLQ behavior is product-configured and requires an operator/ownership procedure. The design marks it optional but does not yet name an owner or a decision gate.
- **Evidence:** No Queue binding/handler exists in current Wrangler/Env. Cloudflare Queue docs say at-least-once delivery and retries/DLQ behavior; no Queue was accessed or created.
- **Affected component:** Outbox publisher, consumer, retry/DLQ, audit and on-call ownership.
- **Exploitability:** Poison/replayed event may delay work or create duplicate processing if consumer bypasses ledger idempotency.
- **Consequence:** Stuck pending payments/refunds or retry storm; no proof of settlement should result.
- **Required correction:** Keep Queue out of first implementation unless required. If used, name producer/consumer owner, outbox source, ack/retry/DLQ thresholds, poison-message workflow, dedupe contract and alert thresholds; core correctness remains relational ledger + journal.
- **Verification method:** Queue qualification in isolated account and simulated duplicate, partial ack, DLQ recovery, poison message and outage; reviewer proves exactly-once ledger outcome despite at-least-once delivery.
- **Status:** **OPEN — DECIDE BEFORE QUEUE IMPLEMENTATION; NOT A CORE-LEDGER BLOCKER IF OMITTED.**

## Low

### L-01 — Payment state vocabulary could overstate actual funds settlement

- **Description:** Generic “settled” terms risk conflating provider-captured transaction with payout/cleared funds.
- **Evidence:** Existing provider result interface has `succeeded`; provider payout/chargeback semantics are not known from local code.
- **Affected component:** API states, receipt, reporting and user communications.
- **Exploitability:** Primarily human interpretation/accounting error.
- **Consequence:** Misleading proof of cash received.
- **Required correction:** Revised design consistently labels provider capture as `provider_confirmed`, separate from bank payout reconciliation and chargeback state.
- **Verification method:** Contract and UI language review in provider integration phase.
- **Status:** **CLOSED IN DESIGN.**

## Disposition summary

| Finding | Severity | Final status |
|---|---|---|
| C-01 | Critical | Open — cross-account binding/deploy qualification |
| C-02 | Critical | Open — identity/obligation root owner unknown |
| C-03 | Critical | Open — journal/database restore product unselected/unqualified |
| H-01 | High | Open — dual-reviewer collusion/human-source risk requires direct feed or finance/security risk acceptance |
| H-02 | High | Closed in design; signer/account governance pending |
| H-03 | High | Closed in design; compromise drill pending |
| H-04 | High | Closed in design; transaction/journal qualification pending |
| H-05 | High | Closed in design; finance policy/test pending |
| H-06 | High | Closed in design; ledger cutover test pending |
| H-07 | High | Closed in design; provider contract/UI test pending |
| H-08 | High | Closed in design; DB role qualification pending |
| H-09 | High | Open — journal product/privacy/immutability requirements not selected |
| M-01 | Medium | Open — prior B.3 evidence artifact not present |
| M-02 | Medium | Open — full Functions diagnostic root-cause inventory incomplete |
| M-03 | Medium | Open — Authority HTTPS abuse/availability controls need exact thresholds |
| M-04 | Medium | Open — optional Queue ownership/operational decision |
| L-01 | Low | Closed in design |

A “closed in design” entry remains subject to the implementation and independent acceptance gates in the design. No finding status clears R3.4B, enables a gateway or authorizes R4.
