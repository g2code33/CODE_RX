# R3.5 — Independent Settlement Authority Design

> **R3.5.2 NORMATIVE UPDATE — DESIGN ONLY.** This document retains the R3.5/R3.5.1 decision history below. The R3.5.1 sections accurately describe that earlier proposal but contain controls now superseded (notably sole reliance on a separate Cloudflare account, unrestricted service-level DB writes, and human dual-review finality). **The current normative architecture is §22; where prior text conflicts with §22, §22 governs.** R3.4B remains **NOT CLEARED**; provider, gateway and settlement operations remain disabled. This update authorizes no implementation, infrastructure, or activation.

**Status:** Architecture-only design proposal; no implementation or production approval.
**Security disposition:** R3.4B remains **NOT CLEARED**. Gateway/provider operations stay disabled.
**Review baseline:** branch `arena/b3cd58be-code-rx`, HEAD `12e233c672763bb04e3773b0aa0e3d73b5690aef`.
**Scope:** Society Payments only. This design does not authorize R4, Paystack integration, deployment, or activation.

## 1. Executive summary

The checked-in system has one general API Worker and one application D1 binding; direct/manual review currently writes the confirmed payment and allocation in that Worker. Triggers cannot authenticate a SQL caller. The previous R3.4B.3 review evidence reproduced provider identifiers on non-gateway/manual records and a childless confirmed-payment `INSERT OR REPLACE` case under the tested local SQLite setup. None of those protections is proof of Cloudflare D1 isolation.

**Revised recommendation after adversarial review:** do not use a same-account, separate D1 binding as the sole boundary against an app deployer. Cloudflare documents that a scoped Workers Editor can deploy/configure its Worker with D1 bindings without separate permission to the bound D1 resource; Service Bindings target Workers in the same Cloudflare account. The general Worker deployment identity therefore must not be able to modify the authority Worker or bind the authority database. Use a separately administered Cloudflare account for the Settlement Authority and a distinct external relational ledger service with native database roles/transaction isolation, as the canonical write store. The two Cloudflare accounts communicate over HTTPS, not a cross-account Service Binding. The general app account receives neither a database credential nor access to the authority account. An authenticated app relay is not trusted to assert provider success or manual evidence.

The Settlement Authority cannot safely accept a signed payment intent whose amount, payer, obligation, business scope, reviewer role or merchant destination is sourced only from the general Worker’s mutable D1. Those facts must be governed in the authority-owned ledger by a separately authenticated and independently approved obligation/configuration workflow. A separately controlled identity issuer signs principal/intent evidence only after checking that authoritative state. Until the organization identifies those owners and key controls, this is a blocking dependency, not a complete root of trust.

The authoritative ledger is the separate relational ledger; existing app D1 payment rows become legacy/import evidence only. Every canonical state transition is committed with a unique decision/event identity and durable outbox in one DB transaction. A complete, independently administered full-content event journal/archive must receive and acknowledge each final settlement/refund/manual-attestation event before the Authority reports it as final. D1/UI projections are rebuildable and never authority. Restore uses the external journal and monotonic control-plane state; the design does not assume a Worker can inspect a D1 bookmark at runtime.

Direct bank/Mobile Money payment remains a legitimate distinct manual channel. Its result is a human-reviewed **manual attestation**, never provider verification. Payer-uploaded evidence alone is insufficient; two distinct authorized reviewers must each inspect the receiving account’s independent source for every manual confirmation. Collusion and false external records remain explicit residual human risks. Provider account identity is pinned to the signed intent/configuration version and cannot be changed by one administrator.

**Verdict:** the revised target architecture is a defensible design pattern, not current infrastructure. R3.4B remains **NOT CLEARED**. This R3.5.1 review is **NOT APPROVED FOR IMPLEMENTATION** because the identity/obligation authority, external ledger/archive product and account-specific deployment/restore controls are not yet selected or qualified. Gateway/provider operations remain disabled.

## 2. Existing architecture and verified baseline

### 2.1 Git/workspace baseline

Before authoring this document, the branch was `arena/b3cd58be-code-rx`, HEAD was `12e233c672763bb04e3773b0aa0e3d73b5690aef`. The captured initial `git status --short --branch --untracked-files=all` showed extensive pre-existing modifications and untracked files spanning Society Payments, CGM/Class Groups, Business Solutions, documentation and fixtures. Ignored `.cgm-cache/`, `dist/`, and `node_modules/` were present. This design document is the only path authorized for creation in R3.5; no implementation, tests, configuration, SQL, migrations or secrets are to be changed.

### 2.2 Worker and binding ownership in the checked-in configuration

Verified from `wrangler.toml`, `functions/env.d.ts`, `functions/[[path]].ts`, `package.json`, and the Functions source:

- The checked-in Wrangler configuration names one API Worker, `coderxsociety-api`, with `main = "functions/[[path]].ts"`.
- It declares one D1 binding, `DB`, pointing at database name `code-rx-db`, and one R2 binding, `BUCKET`, pointing at `code-rx-storage`.
- `[env.dev]` and `[env.production]` contain Worker names; this repository config does not declare a separate settlement Worker, settlement database, Queue producer/consumer, Service Binding, or authority service.
- `functions/[[path]].ts` creates the shared Hono API and registers Society Payment routes. The API, Auth, CGM, Business and payment modules receive the same `c.env.DB`; that Worker can execute prepared DML and batches across the bound database. The `Env` type also gives it the R2 `BUCKET` binding.
- The `Env` declaration includes `SOCIETY_PAYMENT_ACCOUNT_KEYS`, test/live provider-secret maps, and restore epoch/clearance names. Their type declarations do not prove those secrets are configured in Cloudflare. The checked-in Wrangler vars do not define those payment secrets. No deployed Worker settings or secrets were inspected.
- No Queue binding or Queue handler is declared in this repository’s current `Env`/Wrangler setup. Queue behavior below is a future design dependency.

A binding is a capability exposed to its Worker. The reviewed Cloudflare authorization documentation adds an important deployment risk: an Editor scoped to an individual Worker can deploy that Worker, and deploying a Worker with a D1 binding requires Worker Editor permission but does **not** require permission on the bound D1 resource. Thus a same-account attacker/deployer with Editor on the general Worker may be able to add a D1 binding to its Worker if it knows the resource ID. Worker-level scoping prevents editing a different Worker but does not, by itself, prevent rebinding a resource to the edited Worker. This must be confirmed in an isolated account, but the documented permission model means same-account Worker Editor is not accepted as a trust separation. Service Bindings require the target Worker to be in the same Cloudflare account, so they are not the cross-account transport for the recommended isolation.

No caller identity or D1 SQL role that distinguishes statements made by two Workers with the same D1 resource was found in the reviewed documentation. This is a documentation-based finding, not a claim that Cloudflare can never introduce such a feature. The revised architecture therefore uses account separation for the Worker runtime boundary and a database with native roles for canonical ledger writes; Cloudflare Worker bindings and D1 are not the canonical database authorization mechanism.

### 2.3 Current payment paths and authority-bearing writes

Source inspection verified these current paths:

| Capability | Current source path | Present behavior and design implication |
|---|---|---|
| Payment request/obligations | `functions/lib/society-payments/routes.ts`, `workflow.ts` | Request creation rejects the `gateway` channel. Direct bank/Mobile Money obligations and submissions remain supported. These are in the general Worker and same D1. |
| Direct/manual confirmation and allocation | `routes.ts` → `workflow.ts:reviewDirectSubmission` | Reviewer-supplied amount, currency, reference and `reviewSource` are checked; a review row, `direct_verified` payment, confirmation and allocation are written in a D1 batch. This is a manual reviewer attestation, not an independent provider lookup. |
| Gateway attempt initialization | `routes.ts` → `provider-workflow.ts:createGatewayAttempt` | Route returns 503; exported workflow also hits unconditional provider policy and restore denial before provider work. |
| Verification and webhook | `provider-workflow.ts:verifyGatewayAttempt`, `handleProviderWebhook` | Normal provider operations are blocked by `provider-policy.ts`; production registry is empty. The private settlement helper is only reached from these workflows. |
| Recovery and reconciliation | `provider-workflow.ts:recoverGatewayInitialization`, `reconcileProviderAttempt` | Both are blocked. Current local `society_payment_restore_barrier` is not trusted or used to authorize the gateway. `assertGatewayRestoreClearance` always throws. |
| Provider refund execution/verification | `provider-workflow.ts:executeApprovedProviderRefund`, `verifyProviderRefund` | Provider dispatch is blocked. Manual refund request/approval can exist without a provider call; PHANTOM approval is not refund settlement. |
| Ledger and constraints | `schema.ts`, `triggers.ts`, `service.ts` | v14 schema, triggers and readiness checks are useful DML defense-in-depth, not caller authentication. |
| Application schema orchestration | `functions/lib/schema.ts:ensureSchema` | General Worker’s D1 binding runs schema DDL/migrations and other application DML. Do not assume a separately named helper or Service Binding creates database privilege separation. |

The current D1 tables include `society_payment_attempts`, `society_payment_obligation_reservations`, `society_payment_records`, `society_payment_allocations`, webhook events, refunds, reconciliations, initialization evidence, direct submissions/reviews and audit. The current canonical writes are not all owned by one isolated authority: direct review writes payment/allocations in `workflow.ts`; provider settlement code has its own write path in `provider-workflow.ts`; both are bundled into the same general API Worker.

### 2.4 R3.4B.3 findings and implications

The independent review reported and reproduced:

1. `provider_name`, `provider_account_ref`, and `provider_transaction_ref` can be added to a non-gateway attempt; the attempt immutable-update list does not include them.
2. Provider identifiers can be included on a direct/manual-source record that is later confirmed and allocated; explicit `provider_reconciled` and gateway tags remain blocked, but fields alone do not establish source.
3. A childless confirmed payment can be replaced by `INSERT OR REPLACE` under the tested SQLite configuration with recursive triggers disabled; the immutable-delete trigger blocks the corresponding case with recursive triggers enabled. D1 recursive-trigger behavior remains unqualified.
4. Triggers do not authenticate the SQL caller. A writer with sufficient database capability can forge values; a writer able to change schema can remove DML guards.
5. Independent restore verification, snapshot identity binding, complete reconciliation, evidence freshness and replay protection are not implemented.
6. Cloudflare D1 and Queue behavior has not been qualified against an isolated Cloudflare test account.
7. `tsc --noEmit -p tsconfig.functions.json` reported 238 diagnostics, including four in Society Payments. This design does not declare those modules type-safe.

Relevant current tests include `scripts/society-payment-tests.mjs`, `scripts/paystack-signature-tests.mjs`, `scripts/paystack-webhook-contract-tests.mjs`, and `scripts/schema-resilience-tests.mjs`. None is production D1 qualification.

### 2.5 Evidence classification for material claims

| Claim | Classification | Evidence / limitation |
|---|---|---|
| Current checked-in deployment has one `DB` binding to `code-rx-db`; payment routes are registered in `functions/[[path]].ts`; no separate Authority, queue or service binding appears in repository config. | **VERIFIED IN SOURCE** | `wrangler.toml`, `functions/env.d.ts`, `functions/[[path]].ts`; this does not enumerate deployed Cloudflare settings. |
| Direct review writes `direct_verified` payment + allocation + audit in the general Worker; provider workflow uses the same D1. | **VERIFIED IN SOURCE** | `workflow.ts:748–856`; `provider-workflow.ts:settleVerifiedAttempt`; route lines 347–395. |
| Gateway initialize route returns 503; central provider policy throws; registry is empty. | **VERIFIED IN SOURCE** | `routes.ts:368–395`; `provider-policy.ts`; `routes.ts` provider registry initialization. No provider call executed. |
| Local trigger/SQLite defenses and known R3.4B.3 attacks. | **VERIFIED BY LOCAL TEST** for the specific SQLite probes reported in the earlier audit; **not D1 evidence** | `scripts/society-payment-tests.mjs` contains local trigger/DML probes. The separate R3.4B.3 independent review report is not present as a standalone file in the checked-in docs; this review records the prior audit’s findings as reported evidence, not a fresh reproduction of every attack. |
| D1 `batch()` sequential transactional rollback behavior; Worker bindings as capabilities; Service Binding same-account target; Worker Editor can deploy binding config without bound-resource permission; D1 Time Travel restore properties. | **DOCUMENTED BUT UNVERIFIED** for this account/configuration | Authoritative docs in §15/§21. Docs define product behavior, not this repository’s deployed IAM or actual runtime behavior. |
| Cross-account account separation, app Worker Editor denial, selected external DB role enforcement, journal durability/order, restore-operation evidence, webhook/account setup. | **REQUIRES CLOUDFLARE / PROVIDER QUALIFICATION** | No Cloudflare or provider account was accessed; no resource was created. Product/provider-specific behavior must be tested on isolated non-production infrastructure. |
| Whether production has additional Workers, secrets, dashboard bindings, deploy tokens, live DB or provider account configuration. | **UNKNOWN** | This review did not access Cloudflare/production, credentials, secrets or shared databases. Repository declarations do not prove deployed settings. |
| Whether chosen identity/obligation issuer, external ledger vendor, journal store, legal retention and manual statement access meet governance needs. | **REQUIRES EXTERNAL SECURITY REVIEW** and owner selection | No system owner/product/policy is named or provisioned; design requirements do not prove an operational root of trust. |

## 3. Security objectives and non-negotiable invariants

1. **Exclusive ledger authority:** only the Settlement Authority can write canonical settled-payment, allocation, provider-event, provider-refund and settlement-audit facts.
2. **No ambient canonical write capability:** the general API Worker has no D1 binding, SQL credential, Queue consumer credential or indirect route that permits direct canonical ledger DML/DDL.
3. **Evidence, not assertion:** callers can submit an intent or evidence bytes; they cannot assert that a provider succeeded. The authority verifies provider evidence itself.
4. **Trusted intent:** settlement must bind to an immutable, independently authorized intent. A request read from the general Worker’s mutable D1 is not independent evidence against a compromised general Worker.
5. **Source separation:** manual review is labeled and stored as manual review. Manual rows cannot contain provider transaction identity or be reclassified as provider-confirmed. Provider rows cannot be settled using reviewer-entered labels.
6. **Append-only financial facts:** confirmed payment/allocation/refund events are not replaced or edited in place. Corrections use linked compensating entries, subject to approved accounting policy.
7. **Atomic local decision:** ledger confirmation, allocation, idempotency result, audit decision and outbox record commit together in the authority database. Provider network calls are outside a DB transaction and are handled by a durable state machine.
8. **At-least-once safe:** duplicate messages, webhooks, retries, concurrent calls and provider timeouts produce one financial fact or a visible unresolved case—never an unreviewed second charge/settlement.
9. **Restore outside the trust domain:** no row restored from the same snapshot can independently clear that snapshot for settlement.
10. **Fail closed:** missing authority, bad signature, unsupported provider status, stale/ambiguous identity, unavailable reconciliation, failed audit, schema drift or untrusted deployment leaves settlement unavailable.

## 4. Trust boundaries and data-flow diagrams

### 4.1 Recommended logical boundary

```mermaid
flowchart LR
  subgraph APP[Cloudflare account A — general application]
    P[Payer browser]
    G[General API Worker + app D1]
    P --> G
  end
  subgraph AUTH[Separately administered account B — settlement]
    A[Settlement Authority Worker]
    L[(External relational canonical ledger\nrole-restricted transaction store)]
    J[(Independent full-content immutable event journal)]
    A -->|least-privilege runtime DB role| L
    A -->|durable idempotent event/outbox protocol| J
  end
  I[Independent Identity + Obligation Authority] -->|signed, audience-bound intent + principal assertion| A
  G -->|HTTPS relay; untrusted input; no DB credential| A
  V[Provider] -->|direct signed webhook| A
  A <-->|provider API verification / refund lookup| V
  M1[Manual reviewer 1] -->|independent statement attestation| A
  M2[Manual reviewer 2] -->|separate independent review| A
  E[External Restore Control Plane] -->|signed epoch + journal high-water certificate| A
  A -->|read API / signed receipt projection| G
  L -->|rebuildable noncanonical projection only| G
  A --> Q[Optional at-least-once Queue]
  Q -->|opaque command ID; deduped by ledger| A
  G -. no account access, DB credential, or binding .-> L
```

This is the target trust topology, not provisioned infrastructure. Account A and account B must have separate administrator/deployment principals and separate access policy. Cloudflare Service Bindings cannot span accounts according to the reviewed documentation; the API boundary is HTTPS with strict identity/intent signatures and no privileged secret shared with account A. The independent Identity/Obligation Authority, external role-restricted ledger, journal, restore control plane and account separation do not currently exist in the checked-in configuration. If a selected system cannot provide the stated transaction, native role, journal and restore evidence, do not substitute same-account D1 or app validation; stop and reselect the storage boundary.

### 4.2 Binding and caller trust

- A Service Binding is a private Worker-to-Worker call path when configured; it is useful for narrowing endpoints. It does **not** revoke a caller’s other bindings, prevent that caller from submitting forged business data, or create a database role for the callee. Cloudflare documents Service Binding targets as same-account Workers; do not draw a cross-account Service Binding in this design.
- Account A may relay public or authenticated requests over HTTPS, but the Authority does not trust that relay as an identity or settlement assertion. The Authority validates signed principal/intent evidence from a distinct Identity/Obligation Authority and directly verifies provider evidence. No account-A credential may mint those signatures.
- The external canonical database credential, Authority Worker, signing/verification keys and full-content journal are controlled only in account B/independent data plane. The general Worker and its app D1 writer cannot query or bind that data plane. This is enforced through account/resource separation and database principals, not source-code convention.
- The Authority deploy pipeline must be scoped to the Authority Worker only; account-A deploy identities must be absent from account B. Database runtime role cannot perform schema DDL, grant roles, alter audit/journal or change provider-account configuration. Separate migration and restore identities require dual control. Account super-admins, database superusers, identity-issuer admins and colluding control-plane owners remain explicit trusted principals and must be independently monitored.

## 5. Recommended architecture and ownership

### 5.1 Components

**A. General API Worker (existing `coderxsociety-api`)**

- Continues general Society/Class/Business and nonfinancial application work.
- May create a payment request submission or relay the user to an authority flow.
- Must not write/read authoritative settlement facts directly after cutover. Payment dashboards, receipts and balances query the authority’s narrow read API/projection.
- Must not possess settlement database bindings, provider API secrets, provider webhook signer secrets, restore-signing keys or the intent-signing private key.
- Existing Society payment ledger tables in the general D1 must be treated as migration/archive data, never a second canonical ledger. The cutover must remove all canonical readers/writers from the general Worker or make them incapable of changing official balances.

**B. Identity, Obligation and Intent Authority (new independent trust dependency)**

- Authenticates members, reviewers and administrators from a system not controlled by account A’s Worker or D1. Issues short-lived audience-bound identity assertions and signed intents only after checking its own canonical obligation/configuration records.
- Owns the authoritative payment obligation, eligible payer, scope, amount/currency, destination/merchant-profile assignment, allowed channel and version. No app-D1 value is an authority for these fields. Admin changes are proposals; publication requires two distinct, independently authenticated approvers and an immutable change record.
- The canonical obligation, member eligibility, reviewer roles and approved merchant-profile versions live in the external relational store. This service alone can create/amend those records using a narrow DB role; every change is immutable and requires two distinct administrator signatures. The Settlement runtime has read-only access to approved obligation/config versions and cannot alter them.
- Its signing private key is unavailable to the general Worker, Settlement Worker runtime and browser. The current app `JWT_SECRET` is not reused. The issuer signs exact canonical bytes/schema version, issuer/key ID, audience, subject, intent ID, obligation version, amount minor units, currency, provider account/config digest, channel, expiration and unique nonce. Revocation and key rotation are external, auditable and fail closed.
- **Owner/operator, identity source, key lifecycle and high-availability plan are not identified today.** Selecting and independently assessing this owner is a Critical prerequisite; until then no intent is trusted.

**C. Settlement Authority Worker (new; account B)**

- Owns the narrow API, provider verification, intent consumption, canonical ledger commands, manual attestation validation, refunds, reconciliation and authorization-state transitions.
- Uses a least-privilege runtime role on the external relational ledger. That role has only required DML/execute permissions; it cannot run migrations, create/drop tables/triggers, grant privileges, modify database roles, or rewrite protected journal records. Only a distinct reviewed migration identity can perform schema changes.
- Runs in separately administered Cloudflare account B. The public HTTPS endpoint accepts a strict signed intent/reviewer/provider protocol, not “success” assertions from account A. No cross-account Service Binding is assumed. Only Authority code gets provider credentials; account-A Worker/deploy credentials cannot access account B, the external database, or its secrets.
- Writes a durable pending decision/outbox transaction before external effects; never holds a DB transaction open across provider network calls. Financial finality uses the journal protocol in §10 and is not reported until the independent journal has durably acknowledged it.

**D. Canonical ledger and independent event journal (new)**

- Use a separately administered managed relational database with native database principals/roles, atomic transactions, unique constraints, serializable/conditional transition support, transaction-log/PITR recovery and auditable administration. The exact product must be selected and qualified before infrastructure implementation; D1 is not the canonical database.
- Separate database principals are required for (1) Identity/Obligation Authority writes to obligation/configuration and approval records, (2) Settlement Authority reads approved obligations and writes payment/attempt/allocation/refund/outbox state, (3) Manual Review case/evidence attestations, (4) migration DDL, and (5) restore/audit export. No single runtime role can perform all duties. A runtime role cannot alter schema/roles or bypass append-only protections; journal append is an explicit idempotent API/role, not unrestricted `UPDATE` access.
- Migration, restore and audit-export identities are separated. The journal stores complete, privacy-protected, signed financial event payloads and sequence/high-water metadata—not only hashes—so finalized facts can be rebuilt after stale restore.
- The external journal must offer idempotent append/unique event IDs and durable acknowledgement. It is the independent recovery source; if unavailable, new financial decisions may remain pending but are never represented as final. A D1/UI projection can be rebuilt and is never the canonical record.

**E. Manual Review Authority (new logical workflow with two independent reviewers)**

- Owns manual submissions, evidence custody, reviewer identity, dual-review attestations and manual-source postings. It does not impersonate a provider.
- Every manual confirmation requires two different, authorized reviewers, neither the payer nor requester, who independently access the receiving bank/Mobile Money source using accounts not controlled by the payer or general Worker. Each records the source/statement row, observed amount/currency/reference/account, observation time and signed decision. A payer-uploaded image is corroboration only, never the independent source.
- Reviewer identities and authorization are verified by the Identity/Obligation Authority; a signed attestation carries a single-use case/decision ID and evidence digest. If independent statement access or either reviewer is unavailable, leave the case pending. The two-reviewer rule reduces single-person fraud; it cannot prevent collusion or an incorrect bank source.
- The ledger proves that two authorized reviewers signed matching facts, not that both were truthful. An independent bank/Mobile Money API/feed directly attested to the Authority is the stronger machine-verifiable source. If no such feed exists, manual confirmation remains a distinct human-risk channel and requires written risk acceptance by the Society finance/security owner plus periodic independent bank-statement audit. If that residual risk is unacceptable, keep manual cases pending rather than finalize them.

**F. External Restore and Audit Control Plane**

- Stores full-content immutable event-journal acknowledgements, deployment/configuration audit, restore incidents, monotonic epochs, current journal high-water and signed restore approvals outside the canonical DB restore domain.
- Is administered separately from account A, the Authority Worker and DB runtime. A DB-local marker, token, nonce, hash or epoch never clears restore.

**G. Optional Queue**

- Carries opaque event/command IDs only; deliveries are assumed at-least-once. It is a wake-up mechanism, never authority. An outbox poller re-reads the canonical DB; it marks a job complete only after the side effect/result is durably recorded and idempotently journaled.

**D. Manual Review Authority (new logical service/workflow; may be a separately isolated module in the Settlement Authority deployment)**

- Owns review submissions, protected evidence, reviewer separation, manual attestations and manual-source ledger postings.
- Does not call or impersonate a provider. If a bank/Mobile Money API is unavailable, the result is explicitly `manual_attested`, not `provider_verified`.
- For higher-risk approvals, requires two authorized people or an independent PHANTOM approver. The requester/payer cannot approve their own record. Exact dual-control thresholds are a policy decision before implementation.

**E. External Restore and Audit Control Plane**

- Stores signed restore manifests/epochs and full-content event-journal acknowledgements outside the relational ledger’s restore domain.
- Is separately permissioned from ordinary app deployments and unavailable to the general Worker. A database-local `society_payment_restore_barrier` row is never clearance evidence.

**F. Optional Queue**

- Carries only durable command/event identifiers and idempotency keys. It may accelerate work; it does not authorize a settlement and its payload is not independent evidence.
- The authority persists state before enqueue/ack and deduplicates every delivery in its own ledger.

### 5.2 Canonical record ownership

| Data/action | Sole authority after cutover |
|---|---|
| Provider payment intent / provider account snapshot | Settlement Authority, based on signed Identity/Intent Issuer envelope |
| Raw webhook receipt, signature result, provider lookup result | Settlement Authority verifier |
| Canonical provider payment confirmation | Settlement Authority only |
| Payment allocation and obligation balance effect | Settlement Authority only |
| Provider event/transaction deduplication | Settlement Authority unique keys and state machine |
| Manual submission evidence and manual-review decision | Manual Review Authority, with source kept distinct |
| Manual payment posting | Settlement Authority after validating signed manual attestation |
| Provider refund execution and provider refund settlement | Settlement Authority only |
| Manual refund execution/confirmation | Manual Review Authority supplies independent bank/MoMo evidence; Settlement Authority posts a distinct manual refund event |
| Restore clearance | External Restore Control Plane signs; Settlement Authority verifies and consumes it |
| Audit decision/outcome | Settlement Authority appends local event and anchors a checkpoint externally |

No general Worker route is a canonical writer. A scoped application administrator is an initiator/recommender, not a settlement authority.

### 5.3 Enforceable canonical write boundary and cutover

**Current answer to “can the general Worker write canonical payment/allocation rows?”: yes.** It holds `DB` for `code-rx-db`, and `workflow.ts:748–856` directly inserts a confirmed `direct_verified` payment, allocation and audit row. Other provider paths in `provider-workflow.ts` are code in the same Worker and use that same binding. There is no existing independent writer boundary.

**Target answer: no direct canonical writes by the general Worker, enforced as follows:**

1. Deploy Authority and the relational ledger under separate account/data-plane administrators. Account A’s Worker Editor/deploy token, D1 writer, user JWT and app code cannot bind/query the account-B ledger. The general Worker has no SQL credential, database binding, migration token, provider secret or Authority signing key. General Worker calls the Authority over HTTPS using an independently signed intent, not a shared service token.
2. The canonical record tables exist only in the external ledger. App D1 Society Payment tables become legacy/archive state and cannot determine canonical balances/receipts. The app’s query endpoints for old records are retired or changed to read the Authority API. Projection data is read-only/non-authoritative, versioned and periodically reconciled.
3. The Authority runtime database role is restricted to approved stored procedures/tables and cannot run DDL, change roles, alter account configuration or rewrite immutable events. A separately controlled migration role is offline except approved migration windows. DB superuser and control-plane admins are named TCB roles with alerting and dual control.
4. Account B exposes only narrow HTTPS commands. It validates signed intent, actor and reviewer claims from the independent authority. A request that arrives through compromised account A is still untrusted. Webhooks go directly to account B and are independently signature/API verified.
5. Every code/config/binding/secret change to account B requires a distinct, independently reviewed deployment principal; account A deploy identities must fail an authorization test. All grants, worker deployment versions, account binding changes and DB-role changes are externally logged.

This is an enforceable proposed boundary because the compromised app runtime and its deployment identity lack any database principal or cross-account binding capability. It is **not yet verified in infrastructure**. A Cloudflare account super-admin, account-B Worker Editor/deployer, database superuser or compromised authority can still attack the trusted authority. Defense against those principals is governance, separation-of-duties, external immutable monitoring and recovery—not a claim that the system can cryptographically prevent its root administrators from changing it.

### 5.4 Merchant/account integrity and Authority-compromise response

- A payment intent is signed against one immutable `merchant_profile_id`, provider account identity, environment, provider-key/config version, receiving destination/application identity, currency, permitted channel, amount and obligation version. The provider account is never selected from a browser request at initialize/verify time.
- Profile creation, destination changes, secret-binding changes, enabling live capability and scope assignment are proposals. Two different administrators authenticate and approve the exact configuration digest; one cannot propose and approve. An independent reviewer verifies the merchant account identity through the provider’s authenticated control plane and records the evidence before activation. Old versions remain immutable; changing profile invalidates or cancels unsubmitted intents and never changes an existing transaction’s account snapshot.
- A compromised Authority is treated as breach of the trusted computing base: external control-plane kill switch disables incoming settlement commands and public route; revoke provider API/webhook secrets, issuer keys and database role; stop deployments and queues; preserve forensic images/logs and external journal high-water; alert bank/provider and affected users; reconcile all attempted/unknown payments/refunds directly with provider and statements; freeze finality and manual attestations; rebuild a clean Authority/database projection from reviewed immutable journal; rotate keys; require two independent reviewers and a fresh security review before controlled reactivation. Do not resume by restoring a DB-local barrier or reusing the compromised Authority signer.
- Authority compromise cannot be prevented by its own code once the privileged process/role is compromised. The external journal and policy can make tampering detectable/recoverable, but they do not prove the Authority’s judgment was honest. This residual trust is explicit and requires independent deployment/DB control owners.

## 6. Architecture alternatives

Scoring: 1 = poor, 3 = conditional, 5 = strong; for cost/complexity, 5 means simplest/lowest burden. Scores are design judgments, not measured Cloudflare test results.

| Architecture | Security isolation | Canonical write ownership | Provider evidence integrity | Manual-review separation | Atomic consistency | Disaster recovery | Cloudflare compatibility | Operational simplicity | Low cost/maintenance | Independent verifiability |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **A. Current shared D1 + trigger/application policy** | 1 | 1 | 1 | 2 | 4* | 1 | 5 | 5 | 5 | 1 |
| **B. Dedicated Worker + separate D1 in same CF account; Service Binding** | 2 | 3 | 3 | 3 | 4* | 2 | 5 | 3 | 4 | 2 |
| **C. Separate CF account for Authority + separate D1; HTTPS API** | 4 | 4 | 4 | 4 | 4* | 3 | 4 | 2 | 3 | 4 |
| **D. Separate CF account for Authority + external role-restricted relational ledger + independent full event journal; HTTPS API** | 5 | 5 | 5 | 5 | 5* | 5* | 3 | 1 | 2 | 5 |

`*` Atomic consistency is achievable only for ledger-local effects in the same transaction. It does not cover provider calls or Queue delivery. D’s 5 reflects native relational transactions/constraints plus a specified journal/finality protocol, not an already selected/qualified product. External DB connectivity from the chosen Worker platform is a qualification gate.

| Option | Boundary and failure model | Consistency/recovery/cost | Decision |
|---|---|---|---|
| **A. Shared D1 with triggers** | General Worker, arbitrary D1 writer and routes share one resource; triggers see SQL state, not caller identity. | Easiest, atomic batches possible, but cannot resist app-capability or schema-writer compromise; no independent restore source. | **Rejected.** |
| **B. Separate Worker and D1 in one Cloudflare account** | Runtime isolation exists only while app Worker lacks the binding. Cloudflare docs say a Worker-scoped Editor can deploy a D1 binding without permission to the bound D1; same-account app deployers can therefore potentially add it. Service Binding is same-account only and does not authenticate payloads. | Simplifies API routing, but deployment boundary is porous against the explicitly modeled app Editor. D1 restore remains a destructive in-place operation and no caller-level roles are assumed. | **Rejected as the sole boundary.** Can be a test-only comparison, not production target for this threat model. |
| **C. Separate Cloudflare accounts, separate D1 and HTTPS API** | Account-A deployers cannot bind account-B D1. Account B has distinct deploy identities. Cross-account HTTPS is reachable; API requires independent signed intent. | Strong app compromise separation, but D1 remains a single authority capability with no documented row/table role; authority Worker compromise is broad. Requires D1 recovery gate and an independent full-content archive. Moderate Cloudflare fit. | **Acceptable fallback only if D1 semantics and external journal are qualified.** |
| **D. Separate Cloudflare account + external managed relational ledger with native DB roles/transactions + full-content journal; app talks HTTPS** | General Worker/account A has no database principal, DB credential, Authority deploy right or resource binding. Account B hosts only the narrow Authority endpoint. Runtime DB role cannot DDL/grant/alter config. Root admins remain TCB and are separated/monitored. | Canonical obligation, payment, allocation, refund and outbox events use a relational transaction; event journal is idempotent and provides full facts for recovery. D1 is only an app/cache projection. Higher cost, external networking and product-specific DR qualification. | **Recommended target**, conditional on selecting and qualifying the exact database, identity issuer, journal and account controls before implementation. |

**Why D is recommended:** It gives a real database-principal boundary as well as Cloudflare-account separation, covers app Worker compromise and app-D1 writer compromise, and provides an explicit path to rebuild from full facts after restore. It is not installed or qualified here. If an appropriately role-restricted database and immutable journal cannot be operated and tested, stop; do not silently downgrade to A or B. C may be reconsidered only after its same-account, D1 DDL, restore and event-journal limitations pass a formal risk acceptance by the independent reviewer.

## 7. Authority API contracts

All authority endpoints use versioned, strict schemas; bounded payload size; canonical serialization; actor and request IDs; rate limits; idempotency keys; and an explicit result type. They accept no SQL, arbitrary status, provider name chosen by a browser, or boolean `verified` field.

| Contract (illustrative; not implemented) | Caller and input | Authority checks and output |
|---|---|---|
| `POST /v1/intents` | Public HTTPS; browser/app may relay, but cannot supply authority facts; includes independent issuer’s signed principal + obligation/intent envelope, request ID and idempotency key | Verify signature/key/revocation, audience, subject, expiry, nonce, exact obligation version/amount/currency, signed merchant account/config digest and payer scope. Confirm obligation state in canonical ledger. Create `prepared` intent once and return opaque Authority intent ID. A request lacking independently signed authorization is rejected regardless of app-admin permission. |
| `POST /webhooks/{provider}/{accountKey}` | Provider sends raw bytes and signature over HTTPS directly to authority | Resolve configured account/key; verify signature over exact raw bytes; parse only after signature; persist dedup receipt; independently query provider if required; return provider-appropriate acknowledgement only after durable acceptance. |
| `POST /internal/v1/intents/{id}/reconcile` | Scheduled authority task or tightly scoped operator command | Authority performs read-only provider lookup itself; command cannot include a “succeeded” response. Return matched/discrepancy/manual-review state. |
| `GET /v1/settlements/{id}` | General API or authenticated payer | Read-only projection with only actor-authorized fields. No database credential or generic query interface is exposed. |
| `POST /v1/manual-submissions` | Payer/session authenticated by an independent identity verifier | Store a pending manual submission and evidence reference; do not create canonical payment or change balance. Return review case ID. |
| `POST /v1/manual-cases/{id}/decision` | Two independent reviewer assertions, each signed by the separate identity authority; evidence digests and statement-source IDs | Verify distinct reviewers, no payer/requester conflict, active roles, independent-source records, exact case/amount/currency/reference/receiving account and one-use decision IDs. Require both approvals before `manual_attested`; reject any provider identity/status fields. |
| `POST /v1/refund-requests` | Authorized payer/scope recommender | Link to one settled original, validate refundable balance, create idempotent `requested` record. Does not call provider or mark refunded. |
| `POST /internal/v1/refunds/{id}/approve` | Independent PHANTOM approver | Verify signed actor, separation of duties, amount/currency and duplicate state; persist approval. |
| `POST /internal/v1/refunds/{id}/execute` | Settlement Authority internal job only | Calls provider using authority-held credentials and stable provider idempotency reference; records outcome or uncertainty. No public caller dispatches a refund. |
| `POST /v1/merchant-config/proposals` / `/approve` | One admin proposes; a different admin signs approval; direct provider-control-plane evidence reference required | Bind profile/provider key, merchant account identity, environment, currency, application identity, allowed capability and secret version into a canonical config digest. Two-party approval activates an immutable version. A single admin or app D1 edit cannot redirect an existing or future approved intent. |
| `POST /internal/v1/restore/clearance` | External Restore Control Plane | Verify signed certificate, exact DB generation and journal high-water (not a D1-local row/bookmark guess), monotonic epoch, expiry and completed reconciliation; consume certificate ID outside restored DB. |

**Authentication requirements:** a Service Binding is a route restriction, not sufficient end-user authorization; cross-account Service Bindings are not assumed. Authority HTTPS routes validate signed identity/intent from an issuer outside the general Worker’s trust domain. The current shared HMAC `JWT_SECRET` cannot be repurposed. Signed claims must bind exact canonical bytes, algorithm allowlist, issuer, key ID, audience, subject, issued/expiry times, nonce, obligation/config version and operation; enforce key revocation and reject unknown algorithms/claims according to strict versioned schema. Authentication proves who/what made the statement, not that a provider or bank transaction occurred. Provider verification is separately performed by Authority; manual fact requires two independent reviewers.

## 8. Provider verification lifecycle

1. **Create intent:** independently validate the signed intent envelope and persist the immutable intent in the authority ledger. Use a globally unique authority `intent_id`, immutable payer/obligation version, amount minor units, currency, purpose, allowed provider account/profile, expected app identity, expiry and idempotency key. Save a digest for integrity checking, but trust derives from signature/issuer and exclusive authority ownership—not from the digest.
2. **Reserve:** use a unique open-intent/reservation key per obligation and an atomic conditional insert/update. A second active intent must conflict; `INSERT OR REPLACE` is prohibited. Keep the original intent row and record append-only transitions.
3. **Initialize:** authority generates its own provider reference and request idempotency key, persists `submission_pending` and an outbox action before the network call. Only authority-held provider credentials may be used. A timeout leaves `outcome_unknown`; never automatically resubmit unless provider idempotency semantics are documented and proven for that account. Prefer read-only lookup by the stable authority reference.
4. **Capture webhook:** provider webhook terminates at the authority endpoint. Preserve the exact raw bytes until signature verification. Resolve secret by pinned provider/account/config version. Enforce provider-documented signature algorithm, canonical header parsing, timing-safe comparison and key rotation policy. Do not trust an event ID, transaction ID, account string, amount or status merely because the general API forwarded it.
5. **Deduplicate:** persist unique `(provider, provider_account_id, provider_event_id)` and unique `(provider, provider_account_id, provider_transaction_id)` constraints. Same event ID and identical body digest is an idempotent retry. Same event ID with different body, or same transaction identity with conflicting intent/amount, is quarantined and alerts; do not overwrite the first event.
6. **Independently verify:** verify signature and provider event schema, then query the provider’s authoritative transaction endpoint when supported/required. Bind response to exact account/profile, authority reference, provider transaction ID, amount in integer minor units, ISO currency, transaction status, recipient/application identity, transaction type and provider environment. Provider account identity comes from the immutable two-admin-approved config snapshot, never the webhook body or browser. If no independent lookup exists, define and test the provider’s webhook trust contract and residual compromise risk before launch. In this design `provider_confirmed` means the provider reports the transaction as paid/captured under its contract; it does **not** mean the provider has paid out cleared funds to the Society’s bank or that chargeback risk ended. Bank payout reconciliation is a separate later event and must not be mislabeled as checkout confirmation.
7. **Freshness/replay:** record provider event time and authority receive time; enforce the provider’s documented timestamp window with approved clock-skew tolerance. A delayed retry may be handled by current authoritative API lookup rather than blindly rejected or accepted. Nonce/event IDs are single-use. A replay cannot create a second ledger entry or advance an already terminal intent.
8. **Commit the verified transition:** first persist the raw webhook receipt/digest and verification work state idempotently; it is not confirmation. After provider lookup, run one external relational DB transaction with unique `(provider, account, event_id)` and `(provider, account, transaction_id)` keys, a compare-and-set intent transition, exact-once settlement fact, obligation allocation, amount/refund/reservation checks, idempotency response, audit event and durable outbox. Verify affected-row counts and uniqueness outcome; a loser returns the prior result or a conflict. If any statement fails, roll back the entire local transaction. Do not use process locks or `INSERT OR REPLACE` as concurrency control.
9. **Journal before finality:** the transaction writes a full immutable event to an outbox with a stable event ID and state `journal_pending`. A retry-safe journal publisher appends the complete event to the independent full-content journal under that ID and receives a durable acknowledgement. A second conditional transaction marks the event `finalized` and records the journal receipt/high-water; only then may the API issue an authoritative confirmed receipt. If the journal is unavailable, state remains pending/unknown; never claim finality. Recovery scans pending/outbox entries, retries idempotently, and rebuilds database projections from the journal if the DB snapshot is stale.
10. **External effects and partial failure:** provider initialization/refund API calls occur only after an intent/outbox transaction and are outside DB transactions. Persist `outcome_unknown` on timeout; lookup provider by stable idempotency/reference before any retry. Queue send/ack is also outside DB transaction; the outbox is polled/replayed and consumers dedupe by event ID. D1 `batch()` is not the target canonical transaction and no atomicity across external services is assumed.
11. **Discrepancy:** mismatch, unsupported status, reused identity, missing lookup, stale/ambiguous intent or provider API outage means `manual_review`/`discrepancy`, not confirmed. Reconciliation is a new append-only decision, never editing evidence to fit the ledger.

For Paystack or another provider, the exact signing format, account identity, idempotency guarantees, charge/refund lookup behavior, retention and webhook retry policy remain provider-specific work for a later approved milestone. The existing signature/webhook contract docs and fixtures are test inputs, not proof of live provider behavior.

## 9. Manual-payment lifecycle and provenance

1. A payer submits a direct bank-transfer/Mobile Money claim for an eligible obligation; the input is explicitly **unverified**. It includes claimed amount/currency, receiving destination, payer-supplied reference, channel and evidence object reference. It cannot set reviewer, actual verified amount, provider identity or settlement source.
2. Evidence is stored only in Authority-controlled encrypted object storage and linked by immutable content digest, size/type, collector, timestamp, access audit and retention class. The general Worker’s `BUCKET`/R2 binding and app D1 are not trusted custody for canonical evidence. A payer-uploaded screenshot/PDF is claimant evidence only, never the independent statement source.
3. Two different reviewers, neither payer/requester nor each other’s supervisor where policy forbids, each authenticate independently and inspect the receiving bank/Mobile Money portal or original statement directly. They compare exact destination account, statement row/reference, amount minor units, currency, date/status and intended obligation. Each signs their own decision/evidence digest. Both must agree; any discrepancy stays `manual_review`. No single-reviewer exception is allowed for a canonical manual confirmation. The process reduces but cannot eliminate collusion or false-source risk.
4. The Authority validates both signatures, issuer/key/revocation, distinct identities/roles, case/submission version, exact payment facts, source account identity, single-use decision IDs, no prior settlement/refund conflict and current obligation status. In one canonical DB transaction it records `manual_attestation_pending_journal`, links both reviewer statements and the evidence digest, creates the allocation and outbox event. It becomes `manual_attested`/confirmed only after the independent journal acknowledges the complete event; without that ack it remains pending.
5. Manual rows use an exclusive source discriminator such as `manual_attested`; they contain no provider name/account/transaction/event identifiers and have no provider evidence foreign key. Provider settlements use a different record/table and provider identity. A provider source cannot be supplied in a manual API contract. Database checks and application type unions reinforce that split, while exclusive ledger-write authority supplies the trust boundary.
6. UI, receipts, reports and audit labels must say “manually reviewed”/“manual attestation,” not “provider verified.” A bank statement reviewer is a human control, not an API verification. A manual refund is similarly a separate manual evidence flow.

The existing `reviewDirectSubmission` in `functions/lib/society-payments/workflow.ts` currently writes `direct_verified` records inside the general Worker. After cutover it must become a submission/attestation command only; it may not remain an alternate canonical write path.

## 10. Ledger integrity, idempotency and concurrency

### 10.1 Data model and invariants

The authority’s ledger should use append-only facts and explicit state projections:

- `payment_intent` is immutable after authorization except a constrained terminal/cancel transition with actor/reason.
- `provider_event_receipt` stores provider/account/event identity, raw-body digest and verification status. It is not itself a payment.
- `provider_transaction_verification` stores the independently checked provider transaction identity, response reference/time, amount, currency, state, provider/account/config version and intent link.
- `provider_settlement` is the authoritative immutable confirmation fact; `manual_attestation` is a separate type/table/source.
- `payment_allocation` is immutable and unique to a settlement fact and obligation. Corrections are compensating entries, not updates/deletes.
- `refund_request`, `refund_approval`, `refund_execution`, `refund_settlement` and `manual_refund_evidence` are separate linked records.
- No manual-source table accepts provider metadata; no provider table accepts manual-review status as provider evidence. SQL CHECK/FK/unique constraints reinforce application validation.

### 10.2 Explicit controls for R3.4B.3 findings

| Finding | Authority control | Database/operational control |
|---|---|---|
| Provider metadata on non-gateway attempts | Distinct provider-only intent/evidence entities; callers cannot write these records. Authority cross-validates provider identity against intent. | Separate tables/types and CHECK/FK relations; prevent provider metadata columns on manual attempts; no `OR REPLACE`; ledger DB binding absent from general Worker. Test all provider identity update/insert paths. |
| Fake provider fields on manual payments | Manual API rejects provider fields; manual decision signs only a `manual_attested` record. | Separate manual/provider record structures; manual rows have no provider IDs. Strict schema validation rejects extra fields, while exclusive write authority means a direct SQL writer from main D1 cannot insert canonical rows. |
| `INSERT OR REPLACE` identity replacement | Authority code uses plain `INSERT`, conditional `UPDATE`, and `ON CONFLICT DO NOTHING` only where exact idempotence is intended; never silently rebind identity. | Unique immutable public IDs; FK-protected append-only facts; test `OR REPLACE`, `OR IGNORE`, conflict clauses, DELETE and both recursive-trigger settings on isolated D1. Triggers are supplemental; absence of the app binding is the primary control. |
| Immutable payments/allocations | No update/delete API after final posting; corrections require linked compensating event and independent journal entry. | Native relational role denies unauthorized DML; unique append-only events and immutable external journal; app projection is noncanonical. DB superusers remain TCB. |
| Atomic confirmation and allocation | Authority makes one conditional relational-DB settlement transaction; if intent, dedup, payment, allocation, idempotency result, audit or outbox write fails, none commit. Finality waits for external journal acknowledgement. | Chosen DB transaction isolation, conditional writes and affected-row results require qualification. No provider/journal/Queue distributed transaction is assumed. |
| Duplicate provider event/transaction | Idempotency keyed by provider + account + event and transaction identity, compared against payload/intent. | Unique indexes, immutable receipt rows, reject conflicting reuse. Queue redelivery and webhook retries are expected. |
| Concurrent settlement attempts | One intent claim/unique reservation, one state transition, one settlement fact. Loser observes prior outcome and returns it. | Unique constraints and compare-and-set conditions within atomic batch; load test competing Workers against D1. No process-local mutex is relied on. |
| Duplicate refunds | One idempotency record per refund command and one provider refund ID per account; enforce cumulative refund ceiling. | Unique constraints and conditional state transition; never `OR REPLACE`; record unknown outcome and lookup before retry. |
| Partial failures/timeouts | Durable relational-DB outbox state before external call; idempotent provider request where supported; otherwise read-only lookup and manual investigation. | Transactional outbox, retry-safe event IDs, journal-before-finality, explicit unknown state and discrepancy workflow. No DB+journal/provider/Queue distributed transaction is assumed. |

Avoid `INSERT OR REPLACE` throughout financial code. The R3.4B.3 reproducer makes this a security regression test and a source-review rule, not a trigger-based assumption about `recursive_triggers`.

## 11. Refund authority

Refunds have two distinct paths; neither edits or deletes the original payment:

### Provider refund

1. An authorized payer or scoped recommender requests a refund linked to exactly one confirmed provider settlement, with amount, currency and reason. This creates a pending request only.
2. Two distinct authorized approvers, neither requester nor executor, approve the exact refund amount/currency/reason and original settlement. Every provider refund approval is dual-control; no threshold exception. Approval is not execution or proof of return.
3. In one serializable/conditional DB transaction the Authority reserves the refund amount against the original payment, ensuring `sum(finalized refunds + active reservations) + requested amount <= original refundable amount` in the original currency, with unique idempotency and one active provider refund command. A losing concurrent request conflicts. It pins original provider/account/transaction/config and a stable provider refund idempotency reference, commits `execution_pending` plus outbox, then calls provider with Authority-only credentials.
4. On timeout, record `refund_outcome_unknown`; query provider by the stable refund reference before any retry. Do not create a second refund. Verify refund status, exact provider refund ID, original transaction, amount, currency and account. Only an authoritative completed/returned state becomes a `provider_refund_settlement` fact.
5. Link refund settlement to the original payment; update the balance projection through a compensating/refund ledger fact. Audit every request, rejection, approval, dispatch, provider response, reconciliation and final settlement.

### Manual refund

- Two separate approvers authorize a planned transfer; neither may be executor or reviewer. Approval is not completion.
- An authorized treasurer executes via the approved external channel. Two different reviewers independently inspect the destination-account statement/transaction record and sign evidence; both must differ from requester and executor. Evidence lives in Authority-controlled object storage.
- Settlement Authority records a distinct `manual_refund_attested` only after both signed observations and full-content journal acknowledgement. No provider refund ID/provider-confirmed label is accepted. If independent statement evidence is unavailable, state remains pending/manual review.

Policy decisions still required: refund-request eligibility, partial refund and fee treatment, dual control thresholds, manual evidence retention, whether payer self-service request is allowed and who may execute a manual transfer. Until approved, keep provider refund paths disabled and manual status conservative.

## 12. Restore and disaster recovery

The canonical store is the role-restricted external relational database; Cloudflare D1 Time Travel is **not** the ledger recovery mechanism. Cloudflare documents D1 Time Travel as an in-place overwrite to a bookmark with in-flight queries cancelled. The reviewed docs also say it cannot yet clone/fork a database. Neither a restored local row nor a Worker-provided database binding proves which data generation is active.

### Durable journal and finality protocol

- Maintain an independent, full-content append-only financial event journal with unique event IDs, strictly monotonic per-ledger sequence/high-water, signed event envelopes and durable append acknowledgement. It contains enough encrypted, access-controlled facts to rebuild canonical payment/obligation/allocation/refund/manual state, not just a hash. Retention, key lifecycle and privacy erasure/legal hold rules require approval.
- The relational ledger transaction writes an event/outbox entry as `journal_pending`. A separate idempotent publisher appends the exact event to the external journal; it stores the journal’s authenticated acknowledgement/sequence; only then a conditional transaction may move the record to `finalized` and emit a signed receipt. No acknowledgement means no final payment/refund/manual confirmation. A crash after journal append but before DB finalization is recovered by replaying the same event ID and verifying the journal response. A DB restore behind journal high-water is rebuilt by replaying later full events.
- For provider attempts that may have reached the provider but have no final journal event, query provider and reconcile by immutable authority reference, account and transaction ID. For reservations, reconstruct intent and release/settle only from event history and direct provider check. For webhooks, compare event receipt IDs and payload digests with provider/API data. For refunds, independently query each execution, provider refund ID, amount, currency and state. For manual payments/refunds, rebuild only from journaled two-reviewer attestations and preserved evidence; if unavailable, do not infer success.

### Restore and reactivation protocol

1. External control plane instantly disables initialization, refund dispatch and finalization. Stop all Authority deployments/queue consumers or place them in quarantine; provider webhooks may be persisted to a separate quarantine ingress, never acknowledged as processed until durable.
2. Capture incident ID, affected database identity/generation, provider accounts, externally recorded journal high-water, last finalized decision ID, deployment/config version and operator identities in a separately administered immutable log.
3. Restore the relational DB only into a quarantined generation. The restore operator records the managed database’s provider-issued operation ID/point-in-time target, backup/transaction-log position and response. The platform must expose auditable evidence that identifies the selected restore point; if not, restore to a new database and replay from the full event journal, or reject that platform.
4. Verify schema/migrations/roles and replay the external journal from the last matching event sequence. Compare canonical aggregate and per-event digests, obligations, reservations, webhook event IDs, payments, allocations, refund requests/executions/settlements, reviewer attestations and outbox watermarks. Query provider API/statement sources for every unresolved or possibly executed external operation after the snapshot.
5. Resolve discrepancies by a new signed compensating/reconciliation event, never edit history. Any missing journal event, unknown provider outcome, unexplained sequence gap, unmatched allocation or reviewer evidence gap blocks finalization for the affected scope; no fabricated “repair” from the restored DB is allowed.
6. A separate control plane creates a one-use signed clearance bound to provider restore-operation ID, DB resource and generation, verified point-in-time/WAL target, journal high-water, schema and role digests, reconciliation report digest, new monotonic epoch, expiry and two approver identities. External control state consumes the certificate ID and epoch; the database never stores the only copy.
7. Authority verifies the certificate using a key unavailable to the DB runtime, checks exact generation/restore receipt and latest journal high-water, and activates read-only first. After a monitored reconciliation window, two independent approvers authorize provider dispatch/finalization. Any subsequent restore or control-plane epoch change revokes clearance immediately.
8. If exact restore target/generation cannot be externally established, or the external journal is unavailable/incomplete, **do not reactivate**. Prefer rebuilding a fresh database from immutable events. Do not use the old D1 local `society_payment_restore_barrier` as evidence.

D1 bookmark identity and exact running state cannot be assumed introspectable by the Worker. Cloudflare Time Travel is limited by plan retention (documented as 7 or 30 days in the reviewed page); an external full journal is required for longer recovery and complete manual-event reconstruction. Exact Cloudflare restore/account audit and any external relational service’s WAL/PITR, immutable archive and generation evidence remain **REQUIRES CLOUDFARE/PROVIDER QUALIFICATION**. A local SQLite restore test is not sufficient.

## 13. Auditability and observability

The Settlement Authority writes an append-only decision journal with actor/service principal, action, intent/payment/refund IDs, request/correlation ID, deployment version/hash, time, prior and new state, canonical request digest, provider/account/config identity, evidence source and digest, validation result, idempotency key hash, outcome/reason code and restore epoch where applicable. Avoid secrets, full credentials, unnecessary payment identifiers or raw bank data in logs.

Record and alert on:

- accepted, duplicate, invalid-signature, stale, malformed and conflicting webhooks;
- every provider lookup/response and amount/account/currency/status mismatch;
- rejected direct SQL/service commands, bad intent signatures, revoked principals, attempted manual/provider source confusion and repeated idempotency conflicts;
- all manual evidence views/downloads and reviewer decisions;
- refund request, approval, execution, uncertain outcome, lookup and settlement;
- initialization timeout/unknown state, reservation conflict and stuck outbox/Queue items;
- schema/trigger/version drift, failed batches, D1 errors, rate limits and Queue DLQ growth;
- restore start/bookmark, manifest verification, reconciliation exceptions and reactivation approval;
- Worker deployment, D1/Queue/Service Binding binding changes, secret rotation and role changes.

Local append-only triggers are not tamper-evidence against the database owner. Periodically export signed hash-chain checkpoints and decision events to a separately administered immutable archive/SIEM. Alert if local sequence/head diverges from the external anchor. Establish retention, privacy, access and incident-response rules before launch.

## 14. Threat model

| Threat | Capability / attack path | Potential impact | Required control | Residual risk | Independent test |
|---|---|---|---|---|---|
| 1. Ordinary authenticated member | Submits fake transaction reference, altered amount, replayed request, self-review or refund attempt through public routes. | False claim, unauthorized payment/refund, privacy exposure. | Authority validates signed intent and current principal; payer can submit only a pending manual claim; reviewer separation; idempotency and scope enforcement. | Social engineering or compromised payer account; provider/bank disputes. | API negative tests for cross-scope, self-review, amount/currency mismatch, replay and extra fields. |
| 2. Malicious/compromised administrator | Misuses app/PHANTOM roles, changes obligation/amount/destination, approves self, suppresses discrepancy. | Unauthorized charge, misallocated payment/refund, fabricated eligibility. | App D1 is not source of truth; canonical obligation/profile changes require two distinct separately authenticated approvers, signed immutable version and out-of-band audit; refunds require separate dual approval. | Two-admin collusion, identity-authority compromise, account-B super-admin. | Try one-admin redirect, replay old config, approve self; verify independent signer denies and audit alert fires. |
| 3. Compromised general application Worker | Controls account-A routes and app D1; can make arbitrary HTTPS calls, change projections/UI and replay/alter unsigned request data. | Cannot directly write canonical ledger in account B; may deceive UI or abuse a valid signed intent if issuer permits. | Account B and external DB credentials are inaccessible from account A; HTTPS commands require separately signed exact intent; canonical obligation is Authority-owned; signed receipts let clients detect tampering. | It can suppress/lie in its own UI; compromised identity issuer or valid user’s authentic request remains a risk. | Deploy malicious app code in account A with all app bindings; attempt direct DB, new binding, altered intent/refund and fake receipt. Expect no DB access and signature rejection. |
| 4. Attacker with existing application D1 write capability | Arbitrary DML/DDL in `code-rx-db`, including fake old payments, obligations, profiles, manual reviews and replacements. | Current app records/projections can be poisoned; before cutover current manual review posts canonical records in this same DB. | External canonical DB in account B with separate role/credentials; current app DB is not authoritative for obligation, balance or receipt; no cross-account D1 binding/credential. | Legacy records may mislead users until all readers are cut over; external database superuser remains TCB. | Use app-D1 writer identity to query/mutate ledger and signed obligation source; all access denied; verify app receipts are not trusted. |
| 5. Compromised Settlement Authority | Malicious runtime or Authority-scoped deployer holds DB role/provider secrets and forges decisions. | Can create false ledger facts or real charges/refunds; core TCB compromised. | External kill switch, immediate provider/issuer/DB credential revocation, disable route/queue, preserve forensic state, reconcile directly, rebuild from independent journal; two-party reactivation after clean review. | The Authority can lie while compromised; journal detects/recover but does not prove decision truth. A superuser or journal signer collusion remains. | Simulate compromise in isolation; revoke all keys/roles, verify no new requests/finality, rebuild and reconcile complete event history before re-enable. |
| 6. Forged/replayed webhook | Sends fake body/signature, reuses event ID with changed content, replays valid signed event or delays old event. | False/double settlement or suppressed legitimate payment. | Raw-body signature check in authority, account-pinned secret, event + transaction unique keys, payload collision detection, provider lookup, freshness and monotonic transition. | Provider signing key compromise, provider bugs, webhook timestamp ambiguity. | Valid/invalid signature, duplicate, conflicting body, old timestamp, wrong account/amount/currency/state and concurrent-delivery suite. |
| 7. Compromised provider credentials | Attacker has provider secret or account access and can perform provider actions / forge provider responses. | Real unauthorized charge/refund or fraudulent signed webhook. | Credentials only in authority; scoped/minimal provider access if available; account alerts, rotation/revocation, transaction lookup, settlement limits, dual control and independent statement reconciliation. | Credential compromise can cause actual money movement; cryptography cannot distinguish provider from stolen key. | Controlled provider sandbox test; key rotation/revocation drill; alert simulation and reconciliation of unauthorized transaction. |
| 8. Malicious/incorrect manual reviewer | Fabricates observation, colludes with payer, uses wrong statement/account, or both reviewers collude. | False manual attestation and misallocated funds, never legitimate provider proof. | Two distinct reviewers on every manual finalization independently inspect receiving-account source using separate accounts; dual signed case-specific claims, immutable protected evidence, requester/payer exclusion, manual-only source and external audit. | Collusion, compromised bank portal, or false source record cannot be eliminated by application controls; bank statement verification remains a human trust decision. | Attempt one-reviewer/self-review, duplicate signer, forged image, wrong destination/reference/amount and collusion drill. |
| 9. Restore or migration compromise | Restores stale DB, tampers with backup, replays event, changes schema/roles or reuses old clearance. | Lost/duplicate facts, refunds or allocations; stale intent may charge again. | Full-content external journal with idempotent sequence; DB is rebuilt/replayed to journal high-water; exact restore-operation receipt plus external epoch, dual approval and reconciliation; no local clearance. | If journal/control plane or database admins collude, integrity may fail; exact product restore evidence remains to qualify. | Restore behind high-water, omit manual event, replay provider/refund event, reuse certificate and alter role schema; must block/require replay. |
| 10. Insider with deployment privileges | Account-A Worker Editor adds a D1 binding/deploys malicious route; account-B Authority Editor or DB admin changes code, credentials, roles or logging. | Same-account boundary bypass, Authority compromise or key theft. | Account separation; account-A identities absent from account B; individual-Worker role scope; distinct approval for account-B binding/deploy and DB grants; immutable external deploy/audit logs; database runtime role cannot DDL/grant. | Account-B super-admin/DB superuser can defeat controls; organizational collusion remains TCB. | Prove account-A Editor cannot bind/query account-B resources or alter Authority; try unauthorized deploy/binding/secret/role change and verify deny + independent alert. |

Threat controls that rely only on application checks, local markers, trigger values or a database writer’s claimed actor are insufficient for threats 3–5 and 9–10.

## 15. Cloudflare qualification plan

### 15.1 Documented capabilities reviewed

- [D1 Database API](https://developers.cloudflare.com/d1/worker-api/d1-database/) documents `prepare`, bound values and `batch`; a batch runs statements in order in one SQLite transaction and rolls back as a unit on statement/commit failure. This does not give caller identity or make a network provider call part of that transaction.
- [Workers bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/) describes a binding as a capability/API granted to a Worker. The current docs reviewed do not document D1 table grants or an authenticated SQL caller identity a trigger can inspect.
- [Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/) let one Worker call another internally via RPC/HTTP and document that the target Worker must be on the same Cloudflare account. They provide service routing/separation, not proof that a call payload is true or that an existing D1 binding has been revoked. Cross-account authority calls in this design therefore use HTTPS; no cross-account Service Binding is assumed.
- [Workers authorization](https://developers.cloudflare.com/workers/authorization/) documents Worker-scoped roles and states that deploying a Worker with a D1 binding requires Editor access to that Worker but not separate permissions to the bound D1. This means same-account Worker-level scope alone does not prove an Editor cannot deploy changed binding configuration. The documentation does not establish whether all cross-account resource IDs are accepted; treat rebinding as a real threat until an isolated account test proves otherwise. The recommended account separation intends to prevent account-A Editor from reaching account-B data and requires qualification.
- [Versions & deployments](https://developers.cloudflare.com/workers/configuration/deployments/) documents that a version includes code, bindings and compatibility settings; deployment history tracks creator/time/version. This supports external deployment audit, not a protection against an authorized Editor.
- [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/) makes secret values available to the bound Worker through `env`; secrets must therefore be attached only to the Authority Worker. Secret storage does not protect a secret from code running in that same Worker.
- [D1 Time Travel and backups](https://developers.cloudflare.com/d1/reference/time-travel/) documents point-in-time restore by bookmark, retention windows depending on plan, and that restore overwrites the database/cancels in-flight queries. It is not an independent settlement manifest or proof that provider-side activity matches the restored state.
- [Queues delivery guarantees](https://developers.cloudflare.com/queues/reference/delivery-guarantees/) documents at-least-once delivery by default and recommends unique message IDs/idempotency for duplicate-safe processing. [Batching/retries](https://developers.cloudflare.com/queues/configuration/batching-retries/) documents batching, per-message ack/retry, and retry/DLQ behavior. Exactly-once financial effects must be implemented by the consumer’s idempotent ledger, not assumed from Queue delivery.

### 15.2 Properties requiring an isolated Cloudflare test account — UNVERIFIED

No Cloudflare resources were created or accessed for this design. The following require a test account with separate nonproduction D1 resources, Worker deployments, secret bindings and Queues:

| Qualification | Required evidence |
|---|---|
| Cross-account database isolation | In two isolated Cloudflare accounts, prove account-A Worker and Worker Editor cannot bind, query by API, enumerate or reconfigure account-B D1/DB; verify account-B service token/roles are absent from account A. Check Wrangler, dashboard, preview, local bindings and CI. |
| Worker binding/deploy privilege | In a disposable same-account account, verify a Worker-scoped Editor can deploy an added D1 binding without D1 permission, as documented. Confirm this defeats same-account worker-scope-only assumptions. Verify account-A Editor cannot bind an account-B database; record exact denial/evidence. |
| Service Binding boundary | Verify same-account target requirement. Do not use it cross-account. For HTTPS authority endpoint, verify strict signed request schema, audience, replay and no shared caller token; app compromise must not mint intent signature. |
| Deployment permissions | Use distinct account-owned tokens scoped only to the individual required Worker; prove CI cannot deploy/change settings/secrets for Authority from account A. Verify worker version includes binding/config and independently log actor/version. Root admin exception remains explicit. |
| External relational ledger roles | Confirm separate app/Authority/admin credentials; runtime role cannot DDL, grant, alter account profile or mutate immutable events; transaction isolation and compare-and-set semantics prevent duplicate settlement/refund under simultaneous sessions. Prove account-A app D1 credentials cannot authenticate to the database. |
| Full-content event journal | Append same event ID concurrently; prove exactly one canonical journal entry, durable receipt, authenticated sequence/high-water, idempotent retry, no mutation/delete by Authority runtime, replay after DB loss and privacy/retention policy. A hash-only audit log is insufficient for manual fact reconstruction. |
| Secrets | Ensure provider/intent/restore keys are only attached to the intended service. Test least-privilege deploy roles, secret rotation/revocation and that general Worker deployments cannot bind/read authority secrets. |
| D1 triggers/DDL | On disposable D1, execute exact current and proposed trigger SQL; test trigger DDL support, `sqlite_master` canonical definitions, trigger invocation, errors, replacement batches and schema readiness. Do not use SQLite behavior as substitute. |
| `INSERT OR REPLACE` and recursive triggers | Run attempt, reservation, payment, allocation, direct/manual, webhook and refund replacement/delete attacks with recursive-trigger settings and relevant FKs. Record actual D1 semantics and any configuration differences. Design remains safe without relying on recursive-trigger behavior. |
| Atomic batches/failure | Inject failure at each statement and at commit-equivalent points; verify no partial confirmation/allocation/audit/outbox result. Confirm reported result metadata/changed-row semantics in concurrency tests. |
| Concurrency | Send simultaneous duplicate intent, webhook, provider lookup, confirmation, allocation and refund commands from distinct Worker isolates. Demonstrate one financial fact and a stable idempotent response. |
| DDL/migrations | Test vN→vN+1 on real disposable D1 fixtures, failed `DROP/CREATE` pair, partial migration, marker non-advancement, readiness denial, retry, unrelated trigger preservation and row/aggregate preservation. Never run on production during qualification. |
| Backup/restore | Restore external relational DB behind journal high-water. Verify provider-issued restore operation ID/PITR target; replay full journal incl. manual attestations and refunds; consume one-use external epoch; show missing identity/evidence blocks finality. D1 Time Travel only tests projection rebuild/retirement; it never clears the canonical ledger. |
| Queue | Verify actual at-least-once duplicates, batch retries, partial ack, visibility/retry/DLQ behavior and producer/consumer permissions. Re-deliver identical and conflicting event messages; authority ledger must dedupe. |
| Secret/account and webhook behavior | Use provider sandbox only after a separately authorized milestone; test raw request forwarding, signature validation, key rotation, account binding, provider lookup and timeout/retry without live credentials or live funds. |

Any difference between documented Cloudflare behavior and test-account behavior is a design review blocker. No test account/resources are part of this R3.5 document-only task.

## 16. TypeScript and code-quality assessment

The R3.4B.3 review ran the dedicated Functions project typecheck and reported 238 diagnostics, four in Society Payments. Source inspection identifies:

| Location | Cause | Proposed correction (not applied) |
|---|---|---|
| `functions/lib/society-payments/mock-provider.ts:297` | `boundMethods.get(property)` has type `Function | undefined`; control flow around assignment does not narrow the value sufficiently for `Map<PropertyKey, Function>.set`. | Restructure binding as a non-optional local inside the missing branch, or explicitly narrow/assert only after constructing the bound function. Preserve the proxy behavior and avoid broad `any`/non-null assertions. Add a unit-level proxy test and rerun strict TypeScript. |
| `functions/lib/society-payments/provider.ts:134` | `Object.hasOwn` is declared in ES2022, but root `tsconfig.json` sets `target: ES2020` and `lib` to ES2020/DOM. | Prefer `Object.prototype.hasOwnProperty.call(operationByMethod, property)` if retaining ES2020 lib, or separately approve an ES2022 lib/runtime baseline. Keep the property allowlist semantics and test inherited-property names. |
| `functions/lib/society-payments/provider.ts:138` | Same ES2022 `Object.hasOwn` library mismatch in `defineProperty` trap. | Same correction as line 134; test both traps. |
| `functions/lib/society-payments/triggers.ts:1204` | The inferred tuple element is `[string | null, union-of-trigger-literals]`; predicate claims `readonly [string, string]`, which TypeScript rejects as not assignable to the inferred tuple. | Widen the mapped entries to an explicit `readonly [string | null, string][]` before filtering, or use a type guard that narrows only the nullable name and preserves the SQL string type. Keep the runtime filter excluding DDL/non-trigger entries. |

Additional authority typing requirements: parse every boundary payload from `unknown` using strict runtime schemas; use discriminated unions for provider-confirmed, manual-attested, pending/unknown and refund states; make provider identifiers impossible in the manual command type; represent currency/minor units as validated domain types; require exhaustive state transitions and reject unrecognized provider status. Static types do not prove signature validity, authorization or database permissions. The new authority must have a dedicated strict, no-emit project check using its actual Worker/runtime and DB driver types, and typed API/DB integration tests. Do not use an `any`-typed driver result as verification evidence.

`tsconfig.functions.json` includes `functions/` but `npm run typecheck` invokes root `tsconfig.json`, which excludes the Worker code. A fresh read-only run of `./node_modules/.bin/tsc --noEmit -p tsconfig.functions.json --pretty false` on this branch reproduced **238 diagnostics**. By file, the largest groups are `functions/lib/cgm/routes-leader` (87), `functions/[[path]]` (36), `functions/lib/sampling/routes` (33), `functions/lib/cgm/routes-collection-operations` (33), and `functions/lib/cgm/routes-student` (8); Society Payments has 4 (the three files above). By diagnostic code, the largest groups are TS18047 (87), TS2345 (46), TS2347 (33), TS18048 (28), TS2339 (11), TS2769 (9), TS2322 (6), TS2783 (4), TS2554 (3), TS2552 (3); smaller groups are TS2550 (2), TS2300 (2), and TS7053, TS7006, TS2677, TS18046 (one each). These totals describe observed diagnostics, not 238 independently understood defects: the complete file/line diagnostic inventory and grouping by root cause should be regenerated and reviewed from the chosen clean base with exact TypeScript version and lockfile. Classify and fix underlying types in scoped batches (including Hono context, D1/Workers types, implicit async/result types, WebCrypto `BufferSource`, generated bindings and existing route types as applicable), and keep a no-growth CI gate during remediation. Do not suppress the project with blanket `skipLibCheck` changes, `any`, relaxed strictness or an exclusion of `functions/`. Re-run root and Functions checks separately and report counts by file. This R3.5 work does not resolve the 238-diagnostic baseline.

## 17. Dependency-ordered implementation readiness plan (future work only)

No phase starts without written approval of the prior phase. Provider/gateway remains disabled through every phase below; Phase 10 uses provider sandbox only after separate written authorization; Phase 11 may not activate live money movement.

| Phase | Scope and prerequisites | Deliverables | Tests and independent acceptance | Explicitly prohibited until later authorization |
|---|---|---|---|---|
| **0. Design approval / root-of-trust ownership** | This revised architecture, threat model, data ownership, two-review manual policy, provider-account approval and refund policy; named identity/obligation authority, database/journal operators and independent reviewer. | Signed architecture decision record, role matrix, data classification/retention, issuer/key lifecycle, independent obligation/config workflow, named database/journal candidate, manual statement source policy and risk acceptance. | External security/governance review confirms no authority field comes solely from app D1, app JWT or one admin. Open Critical/High items must be closed or explicit decision is “stop.” | No source code, schema, Cloudflare resource, credential or provider call. |
| **1. Infrastructure qualification** | Phase 0 approval; isolated non-production Cloudflare accounts A/B; non-production external DB/journal; separate least-privilege identities. | Evidence package for cross-account deploy/binding denial, HTTPS route, DB role, journal append/ack, provider-independent restore and key separation; selected vendor/platform and support/SLA/retention. | Red team account-A Worker Editor + app-D1 writer; prove no direct authority DB, Worker or secret access. Test role cannot DDL/grant; test journal uniqueness/replay and restore behind high-water. Independent Cloudflare/database review signs evidence. | No production/shared DB, live secrets, provider API, payments or deployment to production. |
| **2. Authority implementation (provider disabled)** | Phases 0–1 complete; no D1 fallback as canonical. | Authority API, external role-restricted ledger, obligation/config records, typed state machine, event/outbox, signed receipt, audit and kill-switch; test-only endpoints behind non-production account. | Unit/integration tests for authorization/role denial, signed claims, transaction atomicity, concurrency and audit. Independent review verifies account B only and no provider dispatch. | No real provider adapter, provider credentials or gateway enablement. |
| **3. Manual-review separation** | Authority stable; identity issuer and independent bank/MoMo statement access approved; two-review roles established. | Manual claim/evidence workflow; Authority-owned encrypted evidence store; distinct `manual_attested` event; dual signatures; source label on all receipt/report paths. | Forged screenshot, one reviewer, self-review, duplicate reviewer, wrong account/currency/reference, replay and audit-download tests. Independent human-controls review. | Manual balances not final until journal receipt; no provider metadata, no claims of provider verification. |
| **4. Provider verification design-to-sandbox contract** | Provider selected; provider’s exact signature, lookup, account identity, event-ID, amount/currency, status/reversal/refund semantics documented; sandbox authorized. | Versioned adapter contract, raw-body signature verifier, provider-account registry and webhook/API lookup plan; policy for captured vs payout-cleared vs reversed/chargeback state. | Contract/fixture tests and sandbox-only signature, event replay, wrong account, stale event, amount/currency mismatch, timeout, key rotation and account pinning. Independent provider-security review. | No real adapter registration in production, live credentials, live charge/refund or gateway enablement. |
| **5. Ledger migration / read-model cutover** | Authority ledger has completed validation; historical v14 data inventory and reconciliation rules approved; no unexplained old record assumed true. | Signed source-to-target migration manifest, disposition per old payment/attempt/refund/manual row, quarantined ambiguous records; app dashboards/receipts moved to Authority API; old writers/readers retired. | Reconcile row/event IDs, amounts, allocations, provider refs, manual evidence and totals; replay migration twice; prove old app D1 mutation cannot alter canonical balances/receipts. Independent accounting and security review. | No silent import of `confirmed`, provider-tagged manual rows or childless/replaced records as verified facts. |
| **6. Restore/recovery implementation** | External DB/journal selected and Phase 1 restore test passed; clear external on/off gate and separate restore team. | Restore playbook, immutable full-event journal, generation/high-water manifest, dual-control certificate, clean rebuild procedure and incident runbook. | Restore stale/tampered DB, omit journal event, simulate provider activity after point-in-time, replay certificate/epoch, lose external service; prove no false finality and full rebuild. Independent DR exercise. | No production restore, clearance marker or resumption without reconciliation. |
| **7. Refund implementation** | Provider and manual workflows separately accepted; original payment/identity pinned; refund policy and dual control approved. | Request/approval/execution/verification state machine, atomic outstanding refund reservation, stable provider idempotency, unknown outcome and manual-refund evidence paths. | Concurrent partial refunds, total over-refund, provider timeout/replay, wrong original/provider/account, duplicate approval, manual source confusion, journal recovery. Independent finance/security sign-off. | No provider refund credential or dispatch until sandbox phase separately authorized. |
| **8. Security testing and type safety** | Phases 2–7 code available only in isolated non-production; threat matrix complete. | Full diagnostic baseline, CI gate for root + Functions + Authority TypeScript; test reports, penetration report, deployment-role proof, account/log audit. | `tsc --noEmit -p tsconfig.functions.json` and new Authority project both pass; no broad suppression. Ten-attacker suite and independent review reproduce all acceptance criteria. | No gateway activation merely because typecheck or local SQLite passes. |
| **9. Paystack test integration (separate authorization)** | Prior security phases accepted; explicit written sandbox authorization; no live secrets/funds; exact Paystack contract verified from authoritative provider docs/sandbox. | Test-only adapter in isolated account, key separation, webhook endpoint and test account mapping; report of verified provider semantics. | Test-mode-only credentials and account IDs, wrong mode fails closed; amount/reference/account/status/event replay, refund timeout/reconcile and key rotation pass. Independent reviewer inspects no live path. | No live adapter, live key, real charge/refund, gateway exposure or production binding. |
| **10. Production qualification (no automatic activation)** | All prior phases signed, named on-call/incident owners, production account design and independent review passed. | Production readiness dossier, exact Worker/account/DB grants, restore and kill-switch evidence, independent operator access review, monitoring, rollback and dated launch approval. | Independent reviewer repeats negative access tests and verifies actual deployed bindings/config, journal high-water, restore certificate, provider account and audit. Management explicitly approves a later separate launch milestone. | This document does not authorize production deployment, live Paystack, gateway activation or R4. |

Type safety is a gate, not a security boundary. No implementation phase may claim safety solely from mock or SQLite tests. This table is a future work plan; no implementation is started in R3.5.1.

## 18. Independent verification and acceptance criteria

A later implementation is not accepted until an independent reviewer can reproduce all of the following:

- **Capability proof:** account-A app runtime, app-D1 writer and Worker Editor cannot query, bind, deploy, alter or retrieve account-B Authority/ledger/journal resources; database runtime role cannot DDL/grant or mutate immutable journal. Test actual tokens/accounts in isolation, including same-account binding test, dashboard, preview and CI.
- **Intent trust proof:** malicious app Worker/D1 writer/admin cannot mint or alter obligation, payer, amount/currency, destination/profile, permitted channel or reviewer role; two signed approvals and issuer verification enforce exact versions. No app D1/JWT trust. Expired/replayed/revoked claims fail.
- **Provider evidence proof:** valid signature/authoritative lookup for exact provider account, intent, amount, currency, unique event/transaction, status and freshness settles once; every malformed, forged, replayed, stale, conflicting and wrong-account case fails closed.
- **Manual/provider separation:** manual source has separate type/table/API and cannot accept provider IDs; no payer screenshot alone; two independent reviewers; manual result and receipt explicitly say `manual_attested`, never provider verified.
- **Ledger proof:** relational transaction atomically changes intent, dedup result, allocation, idempotency response, audit and outbox; journal append/finalization is idempotent and confirmed receipt only after durable journal ack. Concurrency, conflicts and partial failures produce one event; no alternate app path or `INSERT OR REPLACE` can change canonical facts.
- **Refund proof:** two approvers separated from requester/executor; atomic refund reservation enforces cumulative ceiling under concurrency; timeout/replay safe; only independently verified provider refund is provider-confirmed; manual refund remains manual.
- **Restore proof:** restore target has provider-issued/auditable identity; full journal can replay all finalized/provider/manual/refund facts; stale generation, sequence gap, missing manual evidence, repeated certificate/epoch or incomplete provider reconciliation blocks new finality and dispatch. If exact state is unknowable, no reactivate.
- **Cloudflare proof:** all UNVERIFIED items in §15 qualified and documented by isolated-account evidence. SQLite suite results are not substituted.
- **Type safety:** `tsc --noEmit -p tsconfig.functions.json` passes; root typecheck passes; no broad suppressions conceal errors.
- **Operational proof:** independent audit exports, alerting, incident response, key rotation, rollback and restore exercises completed. D1 administrators and Worker deployers are documented trust principals.
- **Independent security review:** no reviewer relies on local mutable state, application conventions, a shared D1 binding, or synthetic/test-only evidence as proof of authority.

Failure of any item keeps gateway/provider functionality disabled.

## 19. Outstanding decisions and unresolved risks

1. **Independent identity/obligation authority — BLOCKING:** named owner, identity source, canonical obligation record, administrator change policy, key management/revocation, availability and independent audit are unknown. App D1/JWT cannot be the only root.
2. **Ledger/journal product — BLOCKING:** select the exact role-restricted relational database and independent full-content journal; verify native role/transaction/sequence/backup semantics, data location, availability, retention, encryption and cost. No provider product has been selected or qualified.
3. **Cloudflare account separation — BLOCKING:** confirm separate account ownership, inability of account-A Worker Editor to bind/query account-B resources, public HTTPS design, and separate deploy identities; no test account was used.
4. **Restore target evidence — BLOCKING:** product must prove the restored generation/point-in-time via provider-issued audit evidence and allow full replay to independent journal high-water. If impossible, choose an alternate ledger/recovery platform; never use D1-local clearance.
5. **Authority compromise TCB:** Authority runtime/DB superuser can falsify state while compromised. Kill switch, revocation, external journal and recovery mitigate/detect but do not prove honest judgment. Assign separate operators and independent audit.
6. **Manual source governance:** identify independent bank/MoMo statement sources, reviewer identities, evidence retention/privacy and collusion controls. Two reviewers reduce single-person fraud; human misstatement/collusion remains residual risk.
7. **Merchant profile governance:** who verifies recipient account and owns two-person config activation, key rotation, active version and deactivation? Must be separately authenticated and independently reviewed.
8. **Historical ledger migration:** reconcile v14/older rows, provider metadata on manual rows, duplicate reservations/attempts, childless confirmed records and receipts; no old status is automatically trusted.
9. **Provider-specific truth:** webhook signature, account scope, lookup, event semantics, transaction status/reversal/payout, idempotency and refund API semantics remain UNKNOWN until Paystack/provider docs and sandbox qualification. No live behavior asserted.
10. **Queue/service reliability:** Queue remains optional; if used, define producer permissions, durable outbox, retry/DLQ operations and idempotent replay. Queue is never a source of financial truth.
11. **TypeScript remediation:** 238 Functions diagnostics remain; four Society Payments corrections are proposed but unapplied. Full causes for the other diagnostics are not diagnosed. No type safety claim is made.
12. **Availability/fail-closed behavior:** if identity authority, ledger, event journal, provider lookup, external restore gate or signing key is unavailable, finality and new external payment/refund calls stop; only safe status/pending display is allowed.

## 20. Source and test traceability

| Design topic | Current files to revisit during a later implementation |
|---|---|
| Worker bindings and routing | `wrangler.toml`; `functions/env.d.ts`; `functions/[[path]].ts`; `functions/lib/schema.ts`; `package.json` |
| Authentication and actor scopes | `functions/lib/auth.ts`; `functions/lib/society-payments/service.ts`; `functions/lib/society-payments/routes.ts` |
| Request, obligation, manual submission/review, direct ledger writes | `functions/lib/society-payments/workflow.ts`; `functions/lib/society-payments/evidence.ts` |
| Provider policy and adapter registry | `functions/lib/society-payments/provider-policy.ts`; `provider.ts`; `provider-workflow.ts`; `secret-bindings.ts`; `mock-provider.ts` |
| Schema, readiness, migration, trigger assurance | `functions/lib/society-payments/schema.ts`; `triggers.ts`; `functions/lib/schema.ts`; `service.ts` |
| Direct provider signature/webhook contracts | `paystack-signature.ts`; `docs/society-payments/MILESTONE_4C_R3_1_PAYSTACK_SIGNATURE_CONTRACT.md`; `MILESTONE_4C_R3_2_PAYSTACK_WEBHOOK_CONTRACT.md`; webhook fixtures under `docs/society-payments/fixtures/r3.2-paystack-webhooks/` |
| Prior architecture and boundaries | `MILESTONE_1_GOVERNANCE_AND_ARCHITECTURE.md`; `MILESTONE_3_DIRECT_PAYMENT_BACKEND.md`; `MILESTONE_3D_D1_MIGRATION_VERIFICATION_PLAN.md`; `MILESTONE_4C_R3_4A_B_SYNTHETIC_IMPLEMENTATION.md`; `R3_4B_2_SECURITY_BOUNDARY_DECISION.md`; R3.4B.3 findings recorded in the earlier audit context and summarized in §2.4 (no standalone R3.4B.3 review file was found in `docs/society-payments/`) |
| Current tests to extend, not treat as production proof | `scripts/society-payment-tests.mjs`; `scripts/paystack-signature-tests.mjs`; `scripts/paystack-webhook-contract-tests.mjs`; `scripts/schema-resilience-tests.mjs`; `tsconfig.functions.json` |

## 21. Cloudflare documentation references and status labels

References checked for documented platform behavior:

- [D1 Database API](https://developers.cloudflare.com/d1/worker-api/d1-database/)
- [Workers bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/)
- [Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/)
- [Workers roles and permissions](https://developers.cloudflare.com/workers/authorization/)
- [Workers versions and deployments](https://developers.cloudflare.com/workers/configuration/deployments/)
- [Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)
- [D1 Time Travel and backups](https://developers.cloudflare.com/d1/reference/time-travel/)
- [Queues delivery guarantees](https://developers.cloudflare.com/queues/reference/delivery-guarantees/)
- [Queues batching, retries and delays](https://developers.cloudflare.com/queues/configuration/batching-retries/)

**Documented:** bindings expose configured resource capabilities; Worker Editor can deploy an existing Worker with a D1 binding without separate D1 permission; Service Binding target must be same account; D1 `batch()` is transactional; Queue is at-least-once by default; D1 Time Travel overwrites the DB to a bookmark and cancels in-flight queries with plan-limited retention.

**Not documented by reviewed pages / not assumed:** trigger-visible D1 caller identity, per-table D1 SQL grants, cross-account Service Binding, Worker runtime introspection of exact restore bookmark/generation, transactional atomicity spanning DB+journal/provider/Queue, or independent proof that application/provider state matches a restored snapshot.

**REQUIRES CLOUDFLARE / DATABASE QUALIFICATION:** account-A Editor cannot access account-B resources; chosen Worker HTTP deployment and service-token boundaries; external relational DB network connection/roles; DDL/migration/transaction isolation; competing transaction semantics; backup/restore operation identity; full event-journal durability/ack/replay; deployment audit; secret separation; Queue behavior if adopted. These were not tested with a Cloudflare or DB account.

---

**R3.5.1 design verdict:** **NOT APPROVED FOR IMPLEMENTATION.** The revised architecture closes design weaknesses by selecting separate-account Authority, role-restricted relational canonical ledger and full-content external event journal, but root-of-trust ownership and exact data/restore products remain blocking and unqualified. R3.4B remains **NOT CLEARED**. No authority, code, SQL, test, config, secret or infrastructure has been implemented or activated by this review.

---

# §22. R3.5.2 normative architecture — signed-evidence, constrained-ledger design

**Status:** Proposed architecture only. No source, schema, infrastructure, credential, or operational behavior changed in R3.5.2.
**Decision:** Replace the R3.5.1 proposal’s broad “Authority Worker has ledger DML” model with a **proof-gated ledger transition boundary**. Cloudflare Workers and D1 are not the authorization boundary for canonical state. A narrowly scoped ledger transition engine is the only writer, and its database enforcement accepts only context-bound, single-use, independently signed evidence capabilities. Human review alone cannot produce a final payment event.

## 22.1 Change record and decision hierarchy

This update preserves, rather than erases, the R3.5/R3.5.1 history. It changes these decisions:

1. **Canonical write authority:** R3.5.1 suggested an Authority Worker with a native DB runtime role. R3.5.2 rejects any application/service role with unrestricted `INSERT`/`UPDATE`/`DELETE` on canonical financial tables. The database exposes only audited transition procedures; base-table DML is denied to application roles. Procedures validate signed proof packages, current state, uniqueness, amounts, currency, destination, authorization, and single-use nonces inside the same serializable/atomic transaction.
2. **Evidence trust:** A successful HTTP/API response, adapter result, database field, Hono route, D1 trigger, service name, or signature from a service that also has broad write capability is not sufficient evidence. Provider and obligation proofs are independently signed by distinct trust domains; the ledger transition procedure verifies signatures and binds all claims to the same intent and immutable configuration version.
3. **Manual finality:** R3.5.1 dual human review is insufficient against collusion. In R3.5.2 reviewers may create attributable, immutable human-review records, but **human attestations alone can never make a canonical payment final, allocate funds, or increase an authoritative balance**. Final manual-channel payment requires a direct authenticated bank/Mobile Money data feed with a verifiable institution-origin proof accepted by the evidence policy. Without that feed, the claim remains `manual_claim_pending`/`manual_review_only`; no final receipt or balance credit is allowed.
4. **Restore:** A relational snapshot plus later “reconciliation” does not itself establish truth. The signed append-only financial event stream and independently anchored sequence checkpoints are the recovery source; restored SQL state is a disposable projection. Settlement stays disabled until reconstruction and external clearance criteria in §22.7 pass.
5. **Cloudflare:** Account separation remains useful blast-radius reduction, not the canonical-write proof. No canonical D1 binding exists in the target. No cross-account Service Binding, undocumented D1 caller role, or claim that Worker scoping hides same-Worker secrets is assumed.

The previous R3.5.1 findings remain the historical baseline. Their original wording, evidence, severity, and prior dispositions are preserved in the R3.5.2 resolution and findings documents. A proposed design correction is not implementation or infrastructure evidence.

## 22.2 Threat model and trust boundary

### Principals considered

- **General application Worker, app D1 writer, browser, user, payer or app administrator:** untrusted for all canonical financial assertions. The app may relay opaque request IDs and read signed status, never write financial truth.
- **Provider webhook sender and provider API:** evidence source, not automatically trusted input. Raw webhook signature and/or independently authenticated provider lookup must be verified under the pinned provider account and transaction context.
- **Obligation/identity issuer:** separate, Society-appointed authority that owns payer eligibility, obligation amount/currency, purpose, permitted channel, and merchant destination version. It signs an immutable intent capability; app D1/JWT is never an issuer source.
- **Provider-evidence verifiers:** two independently administered verifier domains (separate operator, deployment identity, secret boundary and audit). Each directly verifies provider-origin evidence and signs a canonical evidence attestation. A single compromised verifier cannot meet the configured 2-of-2 verifier policy. Provider keys are absent from the general app and ledger transition runtime.
- **Manual reviewers:** may report what they observed; cannot mint a provider/bank proof and have no direct settlement-write credential or finality signing key.
- **Ledger transition engine and database:** database transition procedures enforce the invariant; ordinary Worker/service DB credentials can call only the procedures and cannot issue base-table DML, DDL, role grants or audit mutation. The database’s superuser, procedure deployer, key-policy administrators and the independent proof authorities remain explicit TCB roles, separated and monitored.
- **External recovery/witness operators:** independently anchor signed event sequence/checkpoint and recovery epochs. A restored database cannot mint its own freshness certificate.

### Recommended deployment topology

```text
Browser / General Worker (Cloudflare account A; app D1 is non-authoritative)
        | HTTPS: opaque request + signed proof package; no DB credential
        v
Proof-gated Ledger API (separately administered deployment; narrow service identity)
        | EXECUTE fixed transition procedures only; no table DML/DDL
        v
External transactional relational ledger (canonical event stream + projections)
        | append exact signed event; durable receipt/checkpoint
        v
Independent immutable archive / witness service (separate operator and recovery domain)

Identity/Obligation Authority -- signed intent capability ------------------+
Provider verifier 1 --------- signed provider-evidence capability ----------+--> ledger procedure
Provider verifier 2 --------- signed provider-evidence capability ----------+
Ledger procedure ------------ one-use signed dispatch capability --> isolated provider egress gateway --> Provider API
Bank/Mobile-money feed ------ institution-origin proof (if supported) ------+
Human reviewers ------------- non-final review events only -----------------+
```

**Required guarantee:** Account A and every general application database-capability writer lack (a) credentials to the canonical database or ledger procedure API, (b) issuer/verifier private keys, (c) deployment privilege over the ledger/proof services, and (d) ability to create the required independent proof signatures. Even if a secondary app service is compromised, it can submit arbitrary claims but cannot satisfy ledger-side signature, binding, and one-use transition checks.

The proposed DB vendor must support (or be paired with a separately evaluated transaction boundary that supports) all of the following in one atomic transaction: native roles; no direct table DML to app roles; fixed procedures; cryptographic signature verification over canonical bytes inside the protected transition boundary; atomic nonce consumption; unique constraints; serializable/conditional transition; auditable DDL; and durable append sequence. If any capability is absent, **reject that product** rather than emulate it with a trigger, a broadly privileged Worker, or application-only checks. No such product has been selected or tested, so this is a design requirement, not a verified product claim.

### Alternatives and selection

Scores are relative design judgments (1 weak/high burden, 5 strong/low burden as labeled); not measured product performance.

| Option | Security boundary and failure modes | Operations/cost | Migration | Decision |
|---|---|---|---|---|
| A. Existing shared app Worker + D1 + triggers | Same D1 capability allows arbitrary SQL; triggers cannot authenticate caller; schema-capable writer can alter guards; manual one-review path currently creates `direct_verified` payment and allocation. | Lowest cost/complexity. | No migration. | **Reject.** Cannot meet exclusive authority requirement. |
| B. Separate Worker + separate D1 in same Cloudflare account, Service Binding | Better code separation, but Worker Editor/binding permissions and D1 caller-role semantics are not a sufficiently evidenced barrier; same-account Service Binding does not prove request truth or caller authorization; D1 remains a broad capability. | Low/moderate cost; Cloudflare-native. | Moderate; still inherits D1 privilege/restore qualification. | **Reject as canonical ledger boundary.** May serve non-authoritative projections only. |
| C. Separate Cloudflare accounts + Authority Worker + external relational DB, broad runtime DML | Prevents ordinary account-A access if credentials are absent, but a compromised/deployed Authority runtime holding table DML can forge rows; provider/identity proof is still an application convention. | Higher operating burden; moderate cost. | Requires ledger migration and cutover. | **Reject as insufficient alone.** Account separation is necessary defense-in-depth, not procedure-level evidence enforcement. |
| D. Independently administered proof authorities + proof-gated relational transition procedures + external immutable witness/archive | Runtime/API has procedure-only authority. DB validates independent signatures, exact intent/config/provider/bank fields and nonce in the same transaction; one secondary proof service cannot alone meet 2-of-2 provider verification. Root DB/procedure admins and colluding independent authorities remain TCB. | Highest complexity and cost; requires product that supports transactional signature enforcement, two verifier domains, key governance, independent archive and formal on-call/recovery. | Highest migration impact: reclassify all existing records; no legacy `confirmed` status auto-imported. | **Recommend conditionally.** Strongest defensible architecture if all product capability gates in §22.2/§22.7 qualify; otherwise stop and redesign, never fall back to A–C. |

**Failure-mode comparison:** A/B fail under same-capability SQL or deployment changes; C fails under compromise of its broad-DML Authority Worker; D contains app compromise and one verifier compromise, but does not claim safety after compromise/collusion of the database procedure owner, both verifier domains, or the organization’s root identity/obligation authority. D deliberately fails closed when signatures, authoritative source proofs, archive acknowledgement, or recovery state are unavailable.

## 22.3 Canonical transitions, evidence protocol, and database enforcement

### Signed evidence package (SEP)

All values use versioned canonical serialization with an explicit algorithm allowlist. The ledger procedure receives typed bytes and signatures—not a caller-supplied `verified=true`, provider status, reviewer label, or arbitrary row object. Each signature is bound to a domain separator (`CodeRx/Settlement/<purpose>/v1`), issuer, key ID, audience=canonical ledger ID, schema version, subject, issuance/expiry, one-use nonce, request/intent ID, immutable obligation/configuration version, currency, integer minor-unit amount, destination/account identity, environment and evidence digest.

A provider-confirmation SEP contains:

- independently issued and unrevoked obligation/intent capability binding payer eligibility, exact amount/currency, permitted channel, merchant/provider account/config digest, expiry and unique intent nonce;
- two signatures from independently administered provider evidence verifiers, each attesting it directly verified the same provider transaction against the provider’s authoritative API and/or cryptographically verified the exact provider-origin webhook bytes;
- provider key/name, account identity, test/live environment, provider event and transaction identifiers, original authority reference, exact amount/currency/status/type, event time, verification time, raw evidence digest, verifier identity/key versions and unique evidence nonce;
- no app-supplied fields trusted for identity, amount, currency, destination, provider account, status or transaction identity.

The two verifier signatures protect against one compromised verifier process/key domain. They do not protect against collusion of both verifier operators, provider-side falsification, common-mode provider compromise, or an identity/obligation authority that issues false terms. Each verifier must be independently deployed/administered, query the provider directly, have distinct secrets/keys and audit, and be unable to write the ledger. A provider without a documented authoritative lookup or verifiable origin proof is not eligible for automated finality. Keep provider operations disabled until a provider-specific contract is qualified.

### Ledger-side validation and fixed procedures

The selected ledger must implement `consume_intent`, `record_provider_settlement`, `record_bank_feed_settlement`, `record_manual_review`, `request_refund`, `approve_refund`, `authorize_provider_dispatch`, `record_provider_refund`, `append_correction`, `finalize_event`, and `recover_projection` as versioned fixed transition procedures. Exact names are illustrative. The security property is mandatory:

1. Application roles have `EXECUTE` on only the minimum transition API and `SELECT` on explicitly limited views. They have **no** direct table DML, DDL, grant, trigger, function replacement, sequence reset, replication-slot, audit delete, or role-management permission. General app accounts cannot authenticate to the database or procedures at all.
2. The transition procedure, owned by a non-login role, validates signatures using pinned public keys and exact canonical message bytes; checks issuer/key status, audience, expiry, nonce, domain separation, fields, intent/configuration linkage and revocation; and consumes one-use nonces within the same transaction as the state change.
3. It reads authoritative intent, current state, prior reservations, dedup keys and policy within the same serializable/conditional transaction; locks or compare-and-sets the target obligation/intent; validates the remaining amount/currency/destination and all uniqueness constraints; and writes event, allocation, idempotency response, audit, reservation change and outbox as one commit. Any failed predicate or statement rolls back the entire transition.
4. `provider_settlement` and `bank_feed_settlement` are distinct event variants; provider identifiers are rejected on manual-review events. Human reviewer signatures can create a `manual_review_attested` audit event only. They are not accepted by `record_provider_settlement` or `record_bank_feed_settlement` in place of institution/verifier proofs.
5. Refund requires a signed refund intent pinned to the original settlement, amount/currency and account; two distinct independent approver capabilities; requester/executor separation; an atomic reservation so `confirmed refunds + active reservations + requested amount <= original refundable amount`; and an independent provider refund proof before provider-refund finality. Manual transfer evidence follows the bank-feed rule; reviewer attestation alone is not a final reversal.
6. Updates/deletes/replacement of a final event are prohibited. Correction/reversal is a new, linked, signed compensating event. Unique constraints cover intent nonce, obligation reservation, provider/account/event ID, provider/account/transaction ID, source proof digest, refund ID and allocation identity. Conflicting identity reuse is quarantined and alerted. Never use SQLite `INSERT OR REPLACE`; qualify replacement/conflict semantics on the selected target DB.
7. A transaction cannot produce a final receipt until the complete signed event has been committed to the authoritative event stream and durable archive/witness acknowledgement is attached. No out-of-transaction provider call, Queue delivery, log, local cache, or app D1 row creates financial finality.

The database's cryptographic verification primitive and transaction semantics are **not assumed to exist in any particular Cloudflare or database product**. Product selection must demonstrate signature verification in the protected transaction boundary (e.g., an audited database-supported cryptographic function with its own verification keys, or an equivalently isolated transactional verifier that cannot be bypassed by any DB-capability writer). If cryptographic verification is only in the same application process that has direct DML, or if any client can bypass the fixed procedures, reject the product/design. This is an open qualification gate, not verified capability.

### State and concurrency invariants

- `intent` has one immutable authorized version. A changed obligation/account requires a new signed version; existing intent cannot be redirected.
- A unique active reservation binds intent, obligation, payer, amount, currency and destination. Concurrent claims serialize; the loser reads the committed result or conflicts. No assignment/reassignment to a different obligation after provider initiation.
- Provider event and transaction identity are separately unique and account-pinned. Exact duplicate/retry returns prior outcome; same ID with different digest or terms is quarantined. Freshness windows come from the provider contract; stale valid events require authoritative lookup and never blindly finalize.
- Allocation is exactly-once against the same immutable obligation and no more than available amount. Refund reservations use the same serialized cap and never mutate the original payment.
- Pending, unknown, failed, disputed, reversed, manual-claim, and finalized are separate states. Missing evidence or unavailable services leave the state non-final. A payer-visible app projection cannot change or upgrade state.
- Existing app D1 rows, triggers, SQLite tests and SQL backups are not canonical evidence. Historical migration must classify each record as verified from external proof, unresolved/manual claim, or rejected/quarantined. No old `confirmed` or `direct_verified` bit alone is imported as final.

### Actual source comparison

Source inspection for R3.5.2 reconfirmed: `wrangler.toml` declares one `DB` binding and one `BUCKET` on `coderxsociety-api`; `Env` exposes that D1 and app R2 to the shared Worker. `routes.ts` maps `POST /direct-submissions/:id/review` to `workflow.ts:reviewDirectSubmission`, which currently takes one actor’s reported actual amount/currency/reference/source and batches a `direct_verified` confirmed payment plus allocation in app D1. `provider-workflow.ts:settleVerifiedAttempt` also writes payment/allocation through `env.DB`; webhook code validates a signature in that same process. `profiles.ts` accepts one PHANTOM actor to append/activate/assign configs in app D1. `provider-policy.ts` currently throws for all provider operations and the gateway-init route returns 503. Thus current code does not satisfy §22.2 or §22.3; disabled provider policy is retained. This source inspection validates the need for the boundary; it does not implement or qualify it.

## 22.4 Manual payment, human collusion, evidence and provenance

### Finality policy (the resolution to H-01)

**A human decision is never a settlement proof.** The ledger transition boundary has no procedure that converts reviewer signatures, a screenshot, an emailed receipt, a bank statement copied by an administrator, or a manually entered amount/reference into a final payment/allocation. This is the primary anti-collusion control; additional reviewer count is not represented as a cryptographic guarantee.

A direct bank transfer or Mobile Money claim may become final only when the financial institution or regulated payment channel supplies a verifiable institution-origin transaction proof through an approved API/feed, or an independently authenticated query result supported by the two separate verifier signatures in §22.3. The proof must bind the receiving account, institution transaction ID, immutable intent/reference, exact minor-unit amount, currency, final/settled status, institution timestamp/sequence, event ID and any reversal state. The institution proof is checked against the independent signed intent and unique source/nonce. A bank feed showing a pending credit or a payer-submitted screenshot is insufficient. A later reversal is a new signed compensating event.

If no institution-origin proof/feed or qualified direct query is available, the payment remains **`manual_claim_pending`** or **`manual_review_attested`**. Reviewers may document an observation but that state: (a) is not a confirmed payment; (b) creates no authoritative allocation or balance credit; (c) cannot produce an official settled receipt; (d) cannot satisfy the provider-evidence procedure; and (e) cannot be overridden by two reviewers, a PHANTOM/admin, or a database capability writer. The Society must either arrange a qualifying institution feed or explicitly accept that those claims cannot be finalized in this system. This conservative choice preserves manual-payment provenance while removing human collusion from the financial authority boundary.

### Reviewer independence and controls for non-final records

For audit-quality manual review records (not finality), enforce all of the following:

- Reviewer identity and current role come from the independent identity authority, not app JWT/PHANTOM rows. The payer, submission requester, payee/treasurer, merchant-profile proposer, administrator who changed the underlying obligation/destination, direct report, and any reviewer with a disqualifying supervisory/conflict relationship are ineligible for that case. Two people from the same credential, device key, delegated session, household/financial control, or prohibited reporting chain count as one and are rejected.
- Each reviewer authenticates separately with individual phishing-resistant credentials; the case assignment is randomized/rotated among eligible reviewers; no one can select both reviewers. Reviewers see the signed intent and immutable evidence manifest, record observed source, destination/account identifier, transaction ID/reference, amount minor units, currency, institution timestamp/status, and independent source retrieval time. They sign separate, case-version-bound statements, never a shared approval.
- The system prohibits same reviewer twice, duplicate signatures/nonces, replay against another case/intent, stale case version, changed destination/config digest, mismatched amount/currency, and decision after expiry/revocation. A disagreement, missing source proof, unavailable independent access, or evidence mismatch stays pending and escalates to a non-financial dispute queue; escalation cannot grant settlement privilege.
- Screenshots/files submitted by payer are quarantined claimant evidence only. No app R2 object or administrator-uploaded statement is treated as institution-origin proof. Sensitive source documents are encrypted with per-case access, least-privilege read access, malware/content handling, immutable access logs, retention limit/legal hold policy and verified deletion at expiration.
- Decisions are append-only signed events, with event ID, case version, reviewer identity/key, timestamp, reason code, facts observed and evidence digests. Rejection/review correction appends a superseding event; no retrospective edit or deletion. Every view/export, failed access, role change, case reassignment and override attempt is externally audited. Quarterly independent reviewers sample statements against bank-origin feeds and inspect conflicts/collusion signals.
- An administrator cannot elevate themselves, alter source evidence, change obligation terms, approve a rejected case, reassign an active reviewer pair, or mark a human statement as bank-origin. Configuration/role changes are separately versioned, two-person approved and audit-anchored; administrators cannot issue institution signatures or the independent verifier keys.

Residual risk remains that all institution feed/verifier authorities or relevant bank operators collude, source institution data is wrong, or root identity/key control is compromised. These are explicit TCB/financial-institution risks; human dual review alone is not claimed to solve them. If the institution supports no origin-authenticated proof and risk owners demand a final payment state, this architecture is **not suitable for that channel**. Do not weaken the proof rule.

### Provenance and externally visible status

Use disjoint event variants and status terms:

- `provider_verified`: only a §22.3 provider proof package accepted by the provider-specific transition procedure.
- `bank_feed_verified`: only an institution-origin proof accepted by the bank-feed procedure. This is a bank/Mobile Money source, not provider verification.
- `manual_review_attested`: two human statements recorded for audit; explicitly **non-final**, no allocation, no balance credit.
- `manual_claim_pending`, `disputed`, `unknown`, `reversed`: non-final or compensating states; do not present them as settled.

No event variant accepts both provider identifiers and manual reviewer attestations as interchangeable proof. Receipts, UI, reports and accounting exports show provenance and whether the claim is final; they never use a generic `verified` label. Historical `direct_verified` app-D1 rows are not promoted automatically.

## 22.5 Cloudflare and database controls: guaranteed vs required qualification

### Cloudflare’s role

Cloudflare Workers may host the general application, separate proof-verifier endpoints, or a read-only signed projection. Cloudflare D1 is **not** the canonical ledger or authorization boundary in this design. No D1 trigger, binding name, Hono middleware, Service Binding, app JWT, or claim that account A cannot enumerate account B is relied upon to authorize settlement.

- **Documented/platform-level control:** a Worker only receives configured bindings/secrets; a scoped deployment role is constrained by the Cloudflare role assignment; Service Bindings are an in-account Worker-to-Worker mechanism. These can reduce accidental access and blast radius, but a secret attached to a Worker is usable by code running in that Worker and a deploy principal can change code within its authorization.
- **Not a Cloudflare guarantee assumed here:** D1 per-table native SQL roles, trigger-visible caller identity, cross-account Service Binding, non-extractability of a secret from maliciously deployed Worker code, or a Worker-visible exact D1 restore generation. None is used as a control.
- **Required account split:** app deployment principals must not administer proof services, ledger procedure API, database, private verification keys, archive or restore control plane. The target uses separate organization/account owners where practical. The signed-proof requirement remains effective even if a compromised app Worker can reach the public API.
- **Deployment/config drift:** proof service deploys and procedure/key changes require two distinct reviewers, reproducible signed build artifacts, protected CI identity, no app-account deploy credential, immutable version/config inventory, and out-of-band alerting. No individual/scoped admin has direct procedure-DDL or signing-key administration rights: a non-login DB owner holds DDL grants; a just-in-time migration identity is released only by an independently controlled deployment gate after two distinct artifact-bound approvals and signature/hash verification. The deploy gate records exact procedure hash, grant diff, identity and time in both archives before activation. Cloudflare dashboard/API audit visibility and exact role enforcement must be tested. If one scoped administrator can change code and attach/obtain a finality key or bypass database procedures, the boundary fails; do not grant that role.
- **Credentials/secrets:** provider API secrets exist only in isolated provider-verifier and operation-specific egress-gateway domains, never in the general Worker or ledger transition runtime. Egress keys are scoped/limited where supported and usable only behind one-use signed dispatch capabilities; the gateway remains a money-movement TCB. Proof private keys are in independently controlled signing devices/HSM or equivalent and not readable as general Worker environment values. The ledger DB runtime identity is procedure-only, not exposed to account A. The app receives only signed public receipts/limited read API.
- **Internal authentication:** service-to-service requests use mutual service identity (mTLS or an equivalent short-lived workload identity) plus signed, audience-bound proof packages. Network reachability is not authorization; no long-lived shared bearer token authorizes settlement. Verify exact transport/client capabilities for chosen runtime before selecting it.
- **Availability:** any missing verifier, ledger, clock/nonce service, archive witness, revocation feed or recovery control leaves affected transitions non-final. Rate-limited read-only/pending status may remain available. No fail-open mode.

### Database enforcement proof (acceptance artifact, not assertion)

Before adopting a relational product, an independent tester must obtain the exact database image/version/config and demonstrate: (1) app and API roles cannot `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, DDL, alter procedures/triggers/keys, grant roles, reset sequences or rewrite event history; (2) procedure inputs without correct signatures fail even when all other fields are internally consistent; (3) altered signature, unknown issuer, revoked key, expired/future token, wrong domain/audience, changed amount/currency/destination/account/config/intent, duplicate nonce, same transaction ID against another obligation, same event ID with different payload, and replay after restore all fail; (4) 2-of-2 verifier policy fails with one signer or two signatures from the same identity; (5) concurrent identical settlement/refund races produce one event and allocation; and (6) direct DML remains denied when runtime configuration changes. The database product must expose auditable procedure and role definitions and safe signature-key rotation/revocation. These are infrastructure qualification tests, not runs in this milestone.

If only external HTTPS API access is supported, that API must itself provide an equivalent independently enforced transition boundary, and its DB credential cannot be available to general/proof Worker code. An API that simply trusts its caller or holds broad DML while implementing all checks in the same mutable app process is rejected.

## 22.6 Ledger, refunds, historic records and audit accountability

### Authoritative event model

The canonical source is an append-only sequence of signed financial transition events committed through the fixed proof-gated procedures. Relational current-state tables are transactionally maintained projections of those events, not independent authority. Each event binds event ID, predecessor sequence/root, intent/obligation/config version, source/provenance, amount/currency, destination identity, evidence digest/signers, state transition, actor/service identities, timestamp and prior event reference. Sensitive personal/bank payloads are minimized from the event body and separately encrypted with a keyed evidence reference; the event retains enough immutable, signed facts to prove financial transitions and replay balances without exposing unnecessary source documents.

Final provider or bank-feed events become authoritative only after one DB transaction validates required SEP signatures, consumes all nonces, enforces state/amount/reservation constraints, appends the event, records allocation/refund effects and outbox, and advances the sequence exactly once. A signed, full-content event is synchronously replicated to two independently administered immutable witness/archive domains. The event is externally final only when the archives provide verifiable inclusion/sequence acknowledgements matching the same event digest and sequence. A dedicated `finalize_event` transition verifies both archive signatures/inclusion receipts against pinned witness keys, distinct archive identities, exact event ID/digest/sequence and current epoch in one conditional transaction. A DB commit without both archive acknowledgements is `journal_pending`; no final receipt, spending availability, or settled allocation projection is exposed. If archive loss or partial acknowledgement occurs, retry idempotently or remain pending—never manufacture an ack.

Provider initiation/refund API effects are outside a database transaction. Before initiating, persist a uniquely keyed command/outbox record; send a stable provider idempotency/reference only if the provider contract guarantees it; on timeout mark `outcome_unknown`, query provider by exact account/reference, and do not repeat an ambiguous side effect. Queue delivery is at-least-once and carries only an opaque event ID; the database transition key is the deduplication authority. Database+journal+provider+queue is never described as one distributed ACID transaction.

### Refund/reversal authority

- Request is non-final; exact original signed settlement and profile/account version are pinned. Two independent approvers sign separate one-use capabilities, neither requester nor executor. A serialized ledger procedure reserves the refundable ceiling under concurrency.
- Provider dispatch is executed only by a separately credentialed egress gateway after approval. The ledger procedure emits a one-use signed dispatch capability bound to exact operation (initialize/refund), intent/original transaction, account/config version, amount/currency, idempotency reference, nonce and expiry; the gateway verifies and consumes it before calling the provider. No other Worker receives the provider credential. The gateway and provider account credential remain TCB: compromise can cause an external money movement, so use the narrowest provider scopes/limits available, independent alerts and immediate revocation. Such a side effect is not canonical settlement/refund proof; provider verifier signatures and ledger transition are still required. A provider verifier produces the required independent refund evidence signatures, bound to original provider transaction, refund ID, amount, currency, account and status. An initiation response is not refund proof.
- A refund becomes final only after the same event/archive protocol. Failure, timeout, dispute, chargeback or reversal is an append-only event linked to the original; do not update/delete the original settlement or allocation. Manual bank refund requires institution-origin feed evidence; human review remains non-final.

### Historical migration

Before cutover, freeze new financial writes only under a separately authorized future migration plan; inventory all legacy obligations, submissions, evidence objects, payments, allocations, provider fields, refunds, reservations, duplicate identifiers and trigger/schema versions. Produce a signed manifest with source hash, extraction timestamp, row IDs, exact disposition, evidence provenance, independent reviewer and target event IDs. Classify each row as (a) externally re-verifiable final proof, (b) manual claim with institution-feed proof still needed, (c) unresolved/ambiguous, or (d) rejected/duplicate/forged. Do not infer authenticity from `confirmed`, `direct_verified`, status, trigger result or absence of errors. Only (a), and (b) after institution proof, may be imported into final ledger events; the rest stay quarantined/non-final. Dual-control accounting reconciliation and independent signoff are mandatory. App D1 readers/writers are then retired or limited to signed, read-only projections.

### Audit requirements

Audit every intent issuance/revocation, key rotation, provider lookup, webhook receipt/verification, failed proof, transition, allocation, manual observation/access, refund approval/dispatch/result, role/config/deploy change, restore, archive ack, reactivation and denied attempt. Each record includes actor/service identity, key ID/version, event and correlation IDs, exact policy/schema version, before/after state digests, source/evidence digest, timestamp, deployment build, result and reason. Never log secrets, complete bank credentials or unredacted personal documents.

The event sequence is hash-linked and digitally signed; two independent immutable archives anchor sequence roots and retain full replay facts subject to approved minimization/encryption. Archive readers, writers and retention admins are separated; read/export is audited; no operational DB runtime may delete/overwrite an archive item or checkpoint. Independent auditors regularly compare DB projection to archived events and bank/provider statements. Incident response preserves keys, logs, deployment artifacts, sequence heads and affected evidence before rotation/rebuild. Local append-only triggers are only defense-in-depth and are not evidence against DB-owner compromise.

## 22.7 Restore, disaster recovery, and replay authorization

A database snapshot never restores settlement authority. The database is reconstructed as a projection from the last mutually witnessed, signed event sequence and every event thereafter. If the independent event stream cannot be fully recovered and verified, remain disabled and investigate; do not trust an internally consistent snapshot.

1. **Contain:** external kill control disables new provider/bank finalization, refund dispatch and balance finality; pause consumers. Keep ingress in a separate quarantine queue only if it can preserve exact signed bytes without acknowledging processed/final state.
2. **Identify recovery:** create an incident-scoped, random `recovery_attempt_id` in the independent control plane. Capture database resource ID, provider-issued restore operation/target, point-in-time/log position, prior and current worker/procedure build, last independently witnessed sequence/root, archive identities, key revocation state and operator identities. Never accept IDs generated solely by restored DB.
3. **Quarantine restore:** restore into a new isolated generation or empty database. Do not bind it to public endpoints or provider credentials. Verify signed schema/procedure/build manifests and role grants; reject unapproved drift. No restored row or local epoch may turn a gate on.
4. **Replay/verify:** obtain full event payloads from both independent archive domains; verify signatures, sequence continuity, hash links, event IDs, revocation policy and every SEP; replay idempotently into the new projection through the latest jointly witnessed high-water. Compare event count, roots, totals, allocations, reservations, refund caps, statuses and per-event digests. Query provider/bank sources for every uncertain external operation after the restore target. Reconcile webhook and message queues, active reservations, unknown provider calls, refunds, manual claims and reversals.
5. **Reject uncertainty:** any missing/divergent archive event, invalid signature, sequence gap, unverified restore point, mismatched source identity, unresolved side effect, unexplained total, missing institution evidence, reused nonce/certificate or schema/key mismatch blocks activation. Create signed compensating/reconciliation events only from independently verified evidence; never rewrite history or fill gaps from an app D1 row.
6. **External clearance:** two independent recovery approvers review evidence and sign a one-use certificate binding incident/recovery attempt, new DB generation, provider restore operation/point, schema/procedure/key digests, archive identities, replay high-water/root, reconciliation report digest, new monotonically increasing external epoch, expiry and allowed operations (initially read-only). The independent control plane consumes the certificate ID/epoch outside the restored database and records it in both archives.
7. **Re-enable:** ledger verifies the certificate and current external epoch, runs read-only observation, proves no public settlement credentials/route were present during quarantine, then requires a separate two-approver activation for each financial operation. Every restart/restore invalidates prior clearance; certificates are not reusable in another DB generation. If the platform cannot provide auditable restore operation identity or external monotonic state, rebuild a new projection from the archive or reject the product.

**D1 qualification boundary:** D1 may host rebuildable UI/cache projections only. D1 Time Travel restore, SQLite trigger behavior, bookmark string or `society_payment_restore_barrier` never authorizes canonical payment or reactivation. D1 results cannot substitute for qualification of the selected external ledger/archive product.

## 22.8 Implementation-readiness and TypeScript implications

R3.5.1 recorded root `tsc --noEmit` passing and `tsc --noEmit -p tsconfig.functions.json --pretty false` failing with **238 diagnostics** under TypeScript 5.9.3; four are Society Payments and the other 234 remain incompletely root-cause-classified. R3.5.2 ran no TypeScript check and changed no source, so the prior 238 diagnostic baseline is preserved, not represented as freshly verified or fixed.

Future implementation must use strict runtime schemas from `unknown` for every HTTPS/DB/provider payload, discriminated event unions for `provider_verified`, `bank_feed_verified`, `manual_review_attested`, pending/unknown/refund/reversal, opaque validated minor-unit/currency types, and exhaustive transition tables. Private keys and database authority must not be represented as generic `Env` string fields in the general app. Separate TS projects should compile each verifier/ledger adapter against real Worker and DB driver types. Integration tests must prove DB stored procedure rejects invalid proof even when the caller bypasses TypeScript and sends raw SQL/API requests.

The future remediation plan must preserve the no-suppression policy: regenerate exact diagnostics with pinned TypeScript/package lock; classify all 238 by file/line/root cause; address the four known Society Payments errors without `any`/blanket suppression; batch-fix remaining Functions diagnostics; add no-growth CI gate, then zero-diagnostic gate for root, Functions and each new trust service. Passing TypeScript is necessary readiness evidence, never authorization or cryptographic proof.

## 22.9 Residual trust, open qualification gates, and non-approval

This design still trusts: the institution/provider truth source; appointed identity/obligation authority; key-generation, HSM/key policy and revocation administrators; DB superuser and fixed-procedure migration administrators; two genuinely independent provider verification domains; independent archive operators; and collusion across those separately governed roots. Those principals require separate legal/organizational ownership, audit and incident plans. No architecture eliminates collusion of all roots of trust.

The following remain explicitly **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED**:

- C-01: prove the deployed account/identity/credential split, no canonical D1 path and inability of account-A/app deploy identities to reach proof/database/admin capabilities. The target no longer relies on cross-account D1 binding denial; exact deployed permissions still need evidence.
- C-02: appoint the independent Society identity/obligation owner; select identity source, canonical record governance, key lifecycle, availability, revocation and independent audit. No owner may be invented in this design task.
- C-03: select and test a transactional ledger/archive/restore product that enforces cryptographic proof validation and supplies two independently verifiable full-event archives, monotonic sequence/checkpoint, restore-operation identity and one-use external recovery epochs.
- H-09: select archive product and approve event minimization, encryption, key custody, retention/legal hold/deletion, RPO/SLO and privacy/security audit. No archive product or jurisdictional policy is selected.
- M-01: preserve/reproduce the prior R3.4B.3 evidence artifact.
- M-02: attribute all 238 Functions diagnostics by file/line/root cause and complete the separate implementation typecheck gate.
- M-03: set measurable public endpoint abuse/rate-limit quotas and test bounded provider lookups/availability.
- M-04: omit Queue from the first design unless owner/retry/DLQ policy is approved; if adopted, qualify it separately.

H-01 is closed at the **architecture level** by removing human attestation as a valid finality capability. This is not closure by two approvals: reviewers have no procedure/credential that creates a final payment. Implementation must prove that invariant, and bank-feed source qualification is still required for any direct bank/MoMo finality. H-02–H-08 and L-01 remain closed at R3.5.1 design level only; every previously listed acceptance test remains mandatory. R3.4B remains **NOT CLEARED**. Verdict for R3.5.2: **NOT APPROVED FOR IMPLEMENTATION**.

No application, schema, SQL, database, credential, configuration, Cloudflare resource, provider or deployment change is made or authorized by this design.
