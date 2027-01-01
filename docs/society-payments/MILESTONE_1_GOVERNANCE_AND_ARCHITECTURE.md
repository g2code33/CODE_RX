# CodeRx Society Payments — Milestone 1 Governance and Architecture

**Status:** Specification for review; no payment implementation is authorized by this document alone.
**Prepared against:** the current `arena/b3cd58be-code-rx` checkout and working tree, with the `main` reference compared as noted below.
**Purpose:** Turn the Society payment policies supplied by the product owner into implementable controls while keeping recommendations and unresolved policy choices visibly separate from approved policy.

> **Important scope boundary:** This is the Society/CGM payment domain. It is not the Business Solutions accounting subsystem. No Paystack connection, payment endpoint, migration, credential, or production setting is introduced here. Current Paystack documentation and the actual merchant account have not been verified; gateway activation remains prohibited until that verification is complete.

## 1. Executive decisions and non-decisions

### Approved governing requirements

1. PHANTOM may create Society payment requests across approved Society scopes. A class or group administrator may create a request only in the explicitly authorized class or group scope. Leadership titles alone confer no financial permission.
2. Direct MoMo and bank-transfer submissions are unverified until an authorized reviewer checks the actual receiving-account records. PHANTOM can verify across scopes; specifically authorized class/group verifiers can verify only their assigned scope. No person may approve their own submission. Receipts are evidence, never automatic confirmation.
3. The creator selects one fee treatment per request: Society absorbs the applicable gateway fee, or the payer pays it. Before gateway checkout the payer must see the underlying amount, fee, and total. No unverified Paystack rate or channel is to be enabled.
4. PHANTOM approval is mandatory for every refund. Scoped administrators may request or recommend a refund but cannot approve it. Approval is not proof that money was returned; the refund stays pending until actual refund/reconciliation is recorded.
5. Class/group administrators see only their explicitly authorized scope. PHANTOM has system-wide visibility. Members and CGM students see only their own financial records. Private payer details must not leak through public progress, dashboards, exports, APIs, or receipt downloads.
6. Money is integer minor units with explicit currency; payer identity and amount are resolved/derived server-side; pending submissions do not settle obligations; confirmed payments are not edited or duplicated; evidence is private; transitions are guarded and idempotent; financial operations fail closed when required schema/services are unavailable.
7. Official receiving accounts are centrally governed: only PHANTOM can create, modify, activate, or deactivate them. Scoped administrators can select only approved accounts assigned to their scope. Historical obligations/submissions retain the destination details that applied when they were created.

### Decisions intentionally not made

The following are unresolved policy decisions, not implicit approvals: initial currency; installment schedule support; overpayments; open donations/sponsorships; refund thresholds or dual control; approval protocol for receiving-account changes; retention periods; receipt numbering/correction rules; and settlement treatment when provider fees differ from estimates. Section 15 records options and consequences. Recommendations there must be approved before any behavior depending on them is shipped.

## 2. Repository baseline and Milestone 0 reconciliation

The owner explicitly authorized continuing on this branch and merging later. This specification therefore describes the branch checkout, not a claim that the checkout is a clean `main` snapshot.

| Item | Observed state |
|---|---|
| Current branch / HEAD | `arena/b3cd58be-code-rx` / `12e233c672763bb04e3773b0aa0e3d73b5690aef` |
| `main` and `origin/main` references | Both `2193a6c91477117e0767f016f5c175f1caafb3f6` when inspected |
| Git history | Shallow checkout; no merge base reported; `HEAD...main` count was `1 1` |
| Worktree | Existing modified and untracked files, including Class & Group collections, CGM, Business Solutions, tests, docs, and assets. Preserved; this milestone adds only this specification file. |
| Main-vs-checkout delta reviewed | The 54-path committed-tree difference includes collection/CGM schema, route, service, client, test and UI changes, and Business Solutions changes. Relevant current-main paths included `functions/lib/cgm/schema.ts`, `functions/lib/cgm/service.ts`, `functions/class-group-routes.ts`, `functions/lib/cgm/routes-student.ts`, `functions/lib/schema.ts`, `functions/lib/business/schema.ts`, and `functions/lib/business/finance.ts`. |

### Architecture findings relevant to payments

- **Society authentication:** `functions/lib/auth.ts` issues a long-lived Society JWT with a `role` claim. CGM's `memberFromRequest` verifies the token and resolves the current actor through `getActor` in the database. Payment-sensitive authorization must follow that fresh-record pattern; it must not trust the JWT role claim alone.
- **PHANTOM:** CGM's `requireCgmPhantom` checks a freshly resolved member identity. Payment PHANTOM checks must likewise resolve current active Society membership/role server-side for every sensitive request, not rely on route names or UI hiding.
- **Class permissions:** `cgm_class_organizers` contains per-class organizer rows, role and `permissions_json`; `organizerContextFor` re-reads the row on each request, filters permissions against the known permission list, and applies its existing primary-organizer behavior. Financial authority must be a separate permission family and must not be inferred from that role behavior.
- **CGM student identity:** students use `cgm_students` and a separate `X-Code-Rx-Student-Session` credential. Session lookup is hash-based and records revocation/expiry; payment payer identity should be resolved from that server-validated session. Do not create another student or payer login for payments.
- **Class/activity/group ownership:** `cgm_activities` points to a class; `cgm_groups` points to an activity; group assignments point to the activity, group, and student. A group contribution must preserve its group, parent activity, and source class relationships. These are distinct financial scopes, not aliases.
- **Collections:** the current CGM collection layer can combine sources for shared operations. A collection is not automatically a class, group, or financial owner. A financial scope must resolve to its canonical underlying Society/CGM owner and preserve source relationships; collection membership must not mint a duplicate financial scope or payer identity.
- **Schema lifecycle:** the API invokes `ensureSchema` at request entry, but the current middleware logs schema failure and continues so unrelated route handlers can operate. Society payment routes must have their own explicit readiness guard and return unavailable without reading or mutating financial rows when their required schema is missing or unhealthy.
- **Notifications:** the platform has member notifications in `functions/lib/notifications.ts`, CGM student notifications in `cgm_student_notifications`, and PHANTOM inbox patterns. These are delivery surfaces only: notification success/failure must never be the financial source of truth. Notifications must avoid putting private amounts, account details, or receipt evidence in public/lock-screen content.
- **Business finance:** `business_invoices`, `business_invoice_lines`, `business_payments`, and related finance code already represent per-business invoices and recorded offline payments; current Business schema restricts currency to GHS. Business finance has its own unit ownership and accounting semantics. It is not the Society payment ledger, must not be reused for CGM dues or Society collections, and its currency or overpayment choices are not approved Society policy.
- **Gateway infrastructure:** no Society payment request, submission, receiving-account, refund, or Paystack domain was identified in the reviewed paths. Paystack documentation and the merchant's enabled channels/fee schedule remain unverified.

**Reconciliation conclusion:** Milestone 0 conclusions based on the older `12e233c` snapshot cannot be treated as a verified description of `main`. The current-main comparison confirms that CGM/collection paths and Business finance are more developed than a “no financial infrastructure” summary would imply. It does not reveal a Society payment ledger. Payment design must integrate with the current CGM/session patterns while remaining isolated from Business finance. Merge-time review must re-run this comparison against the then-current `main` and resolve conflicts without discarding the existing worktree.

## 3. Scope and ownership model

A payment scope is a stable, server-owned reference to exactly one canonical owner. Every obligation, account assignment, permission grant, report query, and audit event is scoped. A client-supplied scope ID is a lookup request, never proof of authority.

| Scope kind | Canonical owner | Ownership constraints |
|---|---|---|
| `society` | CodeRx Society singleton | PHANTOM can create/operate Society-wide requests. Do not allow a caller to manufacture a second Society scope. |
| `class` | One canonical `cgm_classes` row | A class administrator/verifier is limited to that class. Class leadership is not financial authorization. |
| `group` | One canonical `cgm_groups` row | Preserve the parent activity and its source class. Group scope does not grant rights over its parent class or sibling groups. |
| `activity_group` | A group contribution expressly associated with a parent activity | Persist group ID, activity ID, and source class ID separately. Validate all three relationships server-side; do not collapse the group into its activity or class. |
| `event` | A canonical event record | No event/payment owner should be created from arbitrary free-text IDs. Until a canonical event entity and ownership relation exist, event collections require a PHANTOM-approved Society service owner with explicit event metadata and cannot pretend to be a class/group. |
| `society_service` | A PHANTOM-approved service code/record | PHANTOM defines and governs the service. A class/group administrator cannot create a new Society service scope. |

### Ownership rules

- An obligation has one owning financial scope. It may have one or more payer obligations only if that distribution is explicit and auditable.
- `class`, `activity`, `group`, `event`, and `society_service` are distinct. A child relation is context, not inherited financial authority.
- For activity-associated group contributions, retain `group_id`, `activity_id`, and `source_class_id` on the financial scope or immutable obligation snapshot. Validate group belongs to activity and activity belongs to source class before creating/reading the scope.
- Do not use `cgm_collections` as an implicit financial account or as permission inheritance. PHANTOM must explicitly create/assign a financial scope if a collection is later approved as a collection owner.
- A resource deletion/archive must not cascade-delete financial records. Canonical financial rows are retained and keep their historical scope/resource identifiers; use restrictive FKs or soft archival.

## 4. Role and permission matrix

Financial grants are explicit, scope-bound, time/audit-recorded, and revocable. Store financial permissions independently of organizer/leadership role labels. Resolve active grants from current server records on every sensitive request. PHANTOM is the central authority and may be subject to additional controls for high-risk actions when policy is approved.

| Actor | Create request | View scope totals/collections | Review direct payment | Choose assigned destination | Manage official account registry | Scope report/export | Request/recommend refund | Approve refund | Own record |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| PHANTOM | All approved scopes | All scopes | All scopes; cannot self-approve own submission | Approved accounts | Yes | All scopes | Yes | Yes, every refund | Yes |
| Class financial administrator | Explicitly granted class only | Same class only | Only if separately granted `review_direct_payment`; never own submission | Only accounts assigned to that class | No | Same class only | Same class only | **No** | Yes |
| Group financial administrator | Explicitly granted group only | Same group only | Only if separately granted `review_direct_payment`; never own submission | Only accounts assigned to that group | No | Same group only | Same group only | **No** | Yes |
| Class/group leader without financial grant | No | No financial detail | No | No | No | No | No | No | Yes, if also a payer |
| Society member payer | No, unless separately granted an admin scope | No aggregate/other payer detail | No | No | No | No | Own refund-request rights are unresolved; scoped administrators may recommend within their scope | No | Own obligations, submissions, confirmed payments, and refund status |
| CGM student payer | No, unless separately granted an admin scope | No aggregate/other payer detail | No | No | No | No | Own refund-request rights are unresolved; scoped administrators may recommend within their scope | No | Own obligations, submissions, confirmed payments, and refund status |
| Provider/webhook worker | No human policy authority | No interactive visibility | May submit provider event for guarded reconciliation only | No | No | No | No | No | No |

### Permission identifiers proposed for Milestone 2

- `payments.request.create`
- `payments.scope.collections.view`
- `payments.direct.review`
- `payments.receiving_account.select` (scope assignment, not registry management)
- `payments.receiving_account.manage` (PHANTOM only)
- `payments.reports.view`
- `payments.refund.request` (scoped administrator; payer self-service only if separately approved)
- `payments.refund.approve` (PHANTOM only)
- `payments.records.own.view`
- `payments.receipt.evidence.view` (own submission or scoped reviewer with explicit need)

Separate financial permissions do not inherit from `primary`, `co_organizer`, `assistant`, group-leader, or activity-organizer labels. Grant, revoke, expiry, and scope changes are audit events. Revocation takes effect on the next authorized operation.

## 5. Request, obligation, and payer model

Keep the request (the published collection terms), the obligation (what a payer owes), each payer identity, each attempt/submission, and each confirmed payment as distinct records.

- A **payment request** is a scope-owned, creator-authored collection instruction with purpose, base amount rule, currency, due/availability dates, receiving-account eligibility, and frozen fee-treatment choice. It is not itself proof of money received.
- An **obligation** is the server-owned amount due to one payer or an explicitly defined set of payers. The server derives it from the request and approved roster/scope rules; the browser never supplies the authoritative amount or payer identity.
- An **obligation payer** associates exactly one existing Society member or CGM student identity with an obligation through an identity adapter. It does not create a new authentication account.
- A **payment attempt** is a proposed checkout or direct-payment submission. Failed, pending, and abandoned attempts do not reduce outstanding balance.
- A **canonical payment** is an immutable record of confirmed money received, with provider/bank/MoMo reference and one or more explicit allocations to obligations. Only confirmed allocations reduce outstanding balances.

Outstanding balance is derived from approved obligation amount minus confirmed, non-reversed allocations in the same currency. Do not cache a paid flag or use pending attempts/submissions in that calculation. Fee components are separately represented and must not inflate the underlying obligation amount.

## 6. Payment request lifecycle

1. **Authorize creator:** resolve current Society/PHANTOM identity and current class/group financial permission. Reject leadership-only authority.
2. **Resolve scope:** fetch canonical owner and all required parent/source relationships server-side. Confirm active/approved status and that the actor's grant names this exact scope.
3. **Validate terms:** validate amount or server-side amount rule, currency, purpose, due dates, payer audience, allowed payment channels, and an active PHANTOM-approved receiving destination assigned to the scope. Never accept a browser-provided arbitrary account number.
4. **Choose fee treatment:** creator selects `society_absorbs` or `payer_pays`. Freeze the selection and calculator/provider source version on the request. If a verified quote cannot be produced for the chosen channel/currency/merchant, do not offer gateway checkout.
5. **Publish:** persist a versioned request and create server-derived obligations. Edits after publication must create an auditable version/change; existing payer-facing terms and attempts must not silently change. Whether PHANTOM approval is required for scoped request publication is **not specified**; do not add such a requirement without policy approval.
6. **Payer disclosure:** before any gateway redirect/confirmation, show base amount, currency, fee treatment, fee amount (or clearly labeled provider quote), final amount, destination/channel, due date, and refund/fee caveats approved by policy.
7. **Collect:** create an idempotent attempt; provider redirect or direct submission remains pending. Do not change the obligation balance.
8. **Confirm/reconcile:** only guarded confirmation produces canonical payment/allocation rows. A failed/mismatched/duplicate provider event remains unconfirmed and enters reconciliation.
9. **Close/cancel:** closure prevents new attempts but preserves obligations, submissions, payments, fee snapshots, and audit history. It never erases money records.

## 7. Direct MoMo and bank-transfer verification lifecycle

1. The authenticated member/student submits a claimed amount, channel, transaction/reference details, destination selection, and private evidence. The server resolves the payer from session; ignores any claimed payer ID; verifies that the destination was approved for the scope/request; and stores the submission as `pending_review`.
2. Store evidence in private R2 under an opaque generated key. Persist content type, size, digest, submitter, and object key; validate allowed media/size. Never create a public object URL.
3. Pending submission is not a payment, receipt, or balance reduction. Display “submitted / awaiting verification” and do not issue a payment receipt.
4. Reviewer identity and scope grant are re-read from the database at decision time. Deny if reviewer is the submitter/payer, if the scope differs, if the grant is revoked, or if the submission is already terminal.
5. Reviewer checks actual receiving-account statement/records and confirms exact value/date/reference/destination before taking a guarded transition to `verified`. A `verified` transition atomically creates the canonical payment and obligation allocation(s), with unique transaction identity and audit event. A mismatch must be rejected or held for reconciliation, not silently adjusted.
6. Rejection requires a reason, preserves evidence and history, notifies only the payer, and does not reduce the balance. Re-submission is a new attempt linked to the same obligation, not an edit of the prior record.
7. Concurrent reviewers use a conditional state update/transaction. Exactly one transition may win; repeat requests return the existing result without duplicating money.

**Hard prohibition:** receipt OCR, uploaded receipt image, client-side callback, or notification cannot confirm a direct payment.

## 8. Paystack fee treatment and disclosure

### Per-request contract

Persist and expose, as applicable:

- `base_amount_minor` and explicit `currency` (the underlying obligation, not gateway charges).
- `fee_treatment`: `society_absorbs` or `payer_pays`.
- `fee_quote_minor`, quote timestamp, calculator version, provider/merchant configuration reference, and channel used to calculate the quote.
- `payer_total_minor` shown before checkout and the actual provider charge/fee/settlement amounts later observed, stored separately from the base obligation.
- Whether any fee component is refundable only after this is explicitly decided and verified for the actual channel/merchant.

### Calculation and disclosure contract

- No rate, cap, or channel availability may be hardcoded from memory or copied from Business Solutions.
- A provider-specific pure calculator receives the amount, currency, channel, merchant configuration version, fee treatment and verified pricing schedule. It returns base, fee, payer total, and source/version; it validates integer ranges and rounding explicitly. If it cannot produce a verified quote, gateway checkout is unavailable.
- For `society_absorbs`, the payer-facing total is the base obligation; the gateway fee is a Society expense/deduction reconciled separately.
- For `payer_pays`, show base + fee + final payable amount before leaving CodeRx. The fee computation must account for the provider's actual fee basis, including any fee-on-fee behavior only if verified. Do not hide fee in the base amount.
- Display the amount the user will authorize, not a stale estimate. If the provider reports a different fee/charge, retain both estimate and actuals and send the difference to reconciliation. Do not silently charge a payer above the disclosed total or silently alter the obligation.
- Production activation is gated on current Paystack documentation verification and a live merchant-account confirmation of applicable fees, enabled channels, settlement behavior, refunds, and webhook configuration. No activation occurs in Milestone 1 or 2.

The exact handling of provider fee variance, fee refundability, and payer re-consent is unresolved in Section 15.

## 9. Refund lifecycle

1. An authorized class/group administrator may submit or recommend a refund within the administrator's scope. The request is linked to one confirmed canonical payment and includes a reason/amount. The payment and historical allocations remain unchanged. Whether a member/student may initiate their own refund request is unresolved; until approved, they can use the Society's PHANTOM contact/review path rather than gaining a new payment permission.
2. The server verifies the administrator's exact scope grant (or, if owner-initiated requests are later approved, the payer's ownership), checks the unrefunded amount and currency, detects duplicates, and records `pending_phantom_approval`.
3. PHANTOM reviews and approves or rejects it. **Every refund requires PHANTOM approval.** Scoped administrators cannot approve a refund. A PHANTOM reviewer independent of the requester/recommender is a recommended additional safeguard, not an approved requirement; see Section 14.
4. Approved refund records move to `approved_pending_execution`; the original payment remains confirmed. A manual refund is not complete until bank/MoMo statement reconciliation; a later provider refund is not complete merely because a refund API was called.
5. On actual confirmed return, write a linked immutable refund record and audit/reconciliation event, then transition to `confirmed`. Rejection or failure remains recorded with reason; no original payment is deleted or edited.
6. A refund amount cannot exceed the remaining refundable amount across linked refunds. Partial refunds can be represented, but whether partial refunds are generally permitted and whether gateway fees are returned are unresolved policy decisions.

## 10. Financial visibility, privacy, and receiving-account governance

### Visibility

- Every API, report, export, notification link, and R2 evidence retrieval applies the same server-side permission check and exact-scope filter. “Hide in UI” is not authorization.
- Class/grp admin query predicates bind both canonical scope type and resource ID. Never query by a client-selected payment ID alone: join through obligation → request → scope and prove grant. A user with access to one class cannot enumerate another class by changing URL, ID, filters, export arguments, or receipt key.
- Members/students see only their own obligations, attempts, confirmed payments, refunds, and evidence. Use current session identity, not a body/query payer ID.
- Public/class/group dashboards may expose only approved aggregate progress and must not expose individual names, amounts owed/paid, references, evidence, or refund state. Aggregate display must avoid small-group inference where the audience could identify a payer; threshold policy is an unresolved privacy detail.
- Reports/exports are scoped, logged, and minimized. Evidence download is an authorization-controlled backend response from private R2, with short-lived access and audit; never return an unrestricted R2 URL.

### Receiving-account registry

- `society_receiving_accounts` is centrally controlled. Only PHANTOM may create, edit, activate, deactivate, or replace its official details.
- An account is selectable only through an active `society_scope_receiving_accounts` assignment to the exact scope and permitted channel/currency. Admins can select from that list but cannot type arbitrary destinations or modify registry attributes.
- Persist an immutable destination snapshot on the request/attempt (account ID plus masked display label and non-secret historical fields needed for evidence reconciliation). Secret credentials must be stored separately in protected environment/provider configuration, not in D1 rows or logs.
- Changing a registry record does not rewrite active requests, existing submissions, confirmed payments, or historical statements. New requests use the newly active version. Account changes and scope assignments are audit events.
- Only PHANTOM can enact changes under the approved policy. Whether a second PHANTOM must approve high-risk changes is unresolved.

## 11. Financial integrity, audit, and reconciliation requirements

- **Money:** store integer minor units; explicit ISO currency code; checked arithmetic and safe-integer/range validation; no floating point. Never aggregate currencies together without an explicit conversion ledger/policy.
- **Amounts and payer:** server derives obligation amount and identity from request/scope/current session. Browser values are untrusted input. Reject mismatched amount/currency, wrong scope, non-active payer session, and stale request versions.
- **State transitions:** use conditional writes/transactions and database uniqueness to enforce legal transitions and one confirmation/refund result. Never update a confirmed payment's amount, payer, currency, reference, or scope in place. Corrections are linked compensating/reversal records, subject to approved policy.
- **Idempotency:** require an idempotency key for financial create/transition operations; bind its stored result to authenticated actor, operation, scope, and canonical request hash. Provider event identifiers are unique per provider/account. Same key + same request returns prior outcome; same key + different request is rejected. Network retries cannot create second obligations, payments, refunds, or audit facts.
- **Duplicate payment:** normalize provider/bank/MoMo references without losing raw evidence; enforce scoped uniqueness where reference semantics permit. Do not rely on a matching amount/date as proof or as the only duplicate key.
- **Balance:** derive from confirmed allocations and confirmed linked refunds/reversals; pending submissions never reduce outstanding. Do not store a mutable paid flag. Avoid cross-currency subtraction.
- **Receipts:** issue only after confirmation. Receipt is an immutable reference to a confirmed canonical payment, not a receipt-upload image. Corrections never recycle or overwrite a receipt number; exact numbering/correction policy remains unresolved.
- **Evidence:** private R2 object key only, least privilege, size/type validation, opaque IDs, malware/content validation policy, download audit, and retention/legal hold. Never log receipt bodies, access tokens, bank secrets, full account numbers, or unnecessary personal data.
- **Audit:** append-only events include actor type/ID, action, canonical scope, affected record IDs, timestamp, outcome, reason, before/after relevant non-secret fields, correlation/idempotency key hash, and source channel. Failed authorization and rejected transitions should be security-audited without storing sensitive request content. Audit failure blocks financial writes; ordinary notification delivery failure does not.
- **Reconciliation:** retain provider webhook deliveries, bank/MoMo statement matching, actual fee and settlement facts, discrepancy cases, reviewer decisions, and resolution links. Never overwrite a source event; corrections add a new linked fact.
- **Fail closed:** absent D1 binding, missing tables/indexes, schema-version mismatch, missing required provider/financial service, or inability to resolve authorization results in no financial read/write/confirmation. Return an unavailable/authorization error; do not fall through to generic `ensureSchema` error handling or assume a default permission/account/fee.

### Proposed audit event taxonomy

`payment.request.created`, `.published`, `.changed`, `.closed`; `payment.obligation.created`, `.adjusted` (only via governed correction); `payment.attempt.created`, `.failed`, `.expired`; `payment.direct.submitted`, `.verified`, `.rejected`; `payment.confirmed`; `payment.allocation.created`, `.reversed`; `payment.refund.requested`, `.approved`, `.rejected`, `.submitted`, `.confirmed`, `.failed`; `payment.account.created`, `.changed`, `.activated`, `.deactivated`; `payment.account_scope.assigned`, `.revoked`; `payment.permission.granted`, `.revoked`; `payment.webhook.received`, `.duplicate`, `.invalid`, `.reconciled`; `payment.reconciliation.opened`, `.resolved`; `payment.export.created`; `payment.evidence.viewed`, `.downloaded`.

Names are proposals; the event semantics and mandatory fields above are requirements.

## 12. Authentication and identity integration

### Society member adapter

- Validate the existing bearer token with the existing auth verifier, then resolve the current user/profile/status/role from the database (CGM uses `getActor` from `memberFromRequest`).
- Confirm active membership and current PHANTOM identity from current records. Do not accept `role`, `member_profile_id`, or `isPhantom` from request JSON or stale JWT claims as authority.
- Resolve scoped financial permissions from current grants at request time, so a revocation is effective immediately.

### CGM student adapter

- Validate the existing student-session header using the current hashed session row, active student status, and revocation/expiry rules.
- Return canonical `cgm_students.id` as payer identity. Reject archived, locked, revoked, missing, or mismatched sessions.
- Do not create student login accounts, duplicate payer records, or allow a member token to impersonate a student (or vice versa).

### Shared payment identity

Represent payer identity as a tagged adapter reference, e.g. `{kind: 'member', member_profile_id}` or `{kind: 'cgm_student', student_id}` with exactly one populated foreign key. An optional crosswalk between a Society member and a CGM student must be separately consented, verified, and PHANTOM-governed; it is not required to pay and must not merge or duplicate either account. Whether a linked person can view both identity realms from one session requires a separate privacy decision.

## 13. API and database architecture implications

### API authorization contract (future routes; no endpoints implemented here)

Suggested route families:

- `POST /api/society-payments/requests` — request creation; current PHANTOM or exact-scope create grant.
- `GET /api/society-payments/requests/:id` — payer-owned view or exact-scope view grant; deny IDOR.
- `GET /api/society-payments/me` — derive payer from current session; no payer ID parameter.
- `POST /api/society-payments/obligations/:id/direct-submissions` — own payer only, amount checked against server obligation.
- `POST /api/society-payments/direct-submissions/:id/verify|reject` — current PHANTOM or exact-scope verifier; self-review denial; actual-account verification required.
- `POST /api/society-payments/refunds` — scoped administrator request/recommendation; payer-owned initiation only if approved in Section 14.
- `POST /api/society-payments/refunds/:id/approve|reject` — PHANTOM only, independent reviewer, idempotent.
- PHANTOM-only receiving-account registry operations; scoped account-assignment selection; scope-bound report/export endpoints; controlled receipt-evidence download.
- A future provider webhook endpoint accepts raw signed provider event data, validates signature/account/event identity, durably deduplicates and reconciles. It never trusts a browser callback.

For every route: check schema readiness first; authenticate; derive actor; validate current permission; resolve target through canonical scope joins; validate state/amount/currency; perform guarded write; write audit in the same consistency boundary; return minimal authorized fields. For financial writes, authorization, state transition, allocation, and audit should be atomic where D1 transaction/batch semantics permit; otherwise use a durable outbox/compensating design and do not report success before durable records exist.

### Proposed dedicated schema (design, not migration)

Use a distinct `society_payment_*` namespace. Tables must use integer minor-unit columns, explicit currency, UTC timestamps, checks, FKs where the canonical table exists, unique idempotency/provider identities, and indexes aligned to scope/state/payer access. Delete cascades must not remove ledger history.

| Proposed table | Purpose / critical constraints |
|---|---|
| `society_payment_scopes` | Unique `(scope_kind, canonical_owner_key)`; scope kind CHECK; canonical class/activity/group FK columns and relation validation. Society singleton unique. No arbitrary owner string for class/group. Event/service owner must use a canonical PHANTOM-governed record. |
| `society_payment_scope_relations` (or typed columns on scope) | Preserve `group_id`, `activity_id`, `source_class_id`; FKs to CGM rows; server validates group→activity→class consistency. Do not infer access transitively. |
| `society_payment_permissions` | Actor type and exactly-one actor FK, scope FK, permission enum, status, grantor, granted/revoked timestamps and reason; active lookup index; no role-only grants. |
| `society_payment_requests` | Scope FK, creator actor snapshot, status/version, purpose, amount rule, currency, fee treatment CHECK, fee quote/calculator metadata, destination/account version snapshot, published/closed timestamps. Request-level fee policy immutable for published version. |
| `society_payment_obligations` | Request FK, payer reference, base amount/currency, due date, status/version; uniqueness prevents duplicate payer obligation per request unless intentionally versioned. CHECK amount > 0 and currency agrees with request. |
| `society_payment_obligation_payers` | Obligation FK plus tagged existing member-profile or CGM-student FK and CHECK exactly one; unique obligation/payer as policy allows. No duplicate login/account table. |
| `society_payment_attempts` | Obligation FK, channel, attempt status, amount/currency snapshot, unique idempotency key hash, provider reference unique in provider/account namespace, created/expired timestamps. Pending attempts do not settle. |
| `society_payment_records` | Canonical confirmed payment, immutable positive amount/currency, payer/scope/request references, confirmation actor/source, external identity, destination snapshot, confirmed timestamp; unique provider transaction identity. Corrections link to originals instead of editing them. |
| `society_payment_allocations` | Links confirmed payment to one or more obligations; amount/currency checks, unique guarded allocation; supports precise balance derivation and future-approved split settlement. |
| `society_direct_payment_submissions` | Pending/rejected/verified state, payer, obligation, amount/currency claim, destination snapshot, private evidence metadata, transaction reference; self-review fields; unique verified transaction identity and guarded status transition. |
| `society_receiving_accounts` | PHANTOM-governed versioned official destinations, provider/channel/currency, masked display data, protected secret reference, status and lifecycle timestamps. Secrets never stored in plaintext here. |
| `society_scope_receiving_accounts` | Scope/account FK, active period/status, who assigned it, assignment audit; unique active assignment as appropriate. |
| `society_payment_refunds` | Original payment FK, amount/currency, requester/recommender, PHANTOM approver, execution/reconciliation state, reason and confirmed timestamp; no approval by scoped administrator; aggregate refunds bounded by original payment. |
| `society_payment_webhook_events` | Provider/account/event ID unique; raw payload stored securely or minimized hash/reference, signature validation result, processing state, received/processed timestamps. Duplicate deliveries are no-ops. |
| `society_payment_audit` | Append-only actor/action/scope/record/timestamp/outcome/change metadata and correlation key. No secrets or raw evidence. Writes required for consequential transitions. |
| `society_payment_reconciliations` | Statement/provider settlement source, expected and actual gross/fee/net, matching state, discrepancy, reviewer/resolution links. Preserve source rows and corrections. |
| `society_payment_schema_version` | Monotonic migration/readiness marker. Readiness also probes required tables/indexes; version alone is insufficient. |

**Foreign-key limitation:** D1/SQLite cannot express a normal FK to one of several owner tables selected by a polymorphic `scope_kind`. Prefer typed nullable FK columns with a CHECK enforcing exactly the appropriate owner, plus transactional application validation of cross-table relationships. Never substitute an unconstrained `resource_id` for class/group integrity. For event/service records that lack canonical entities today, add a separate PHANTOM-governed owner table before enabling those scope kinds.

## 14. Fee, currency, installments, and overpayment policy questions

These recommendations are not approved policy and must not be implemented as settled behavior without approval.

| Decision | Options | Recommended option and consequence (not approved) |
|---|---|---|
| Initial currency / multi-currency | (a) GHS-only launch; (b) multiple currencies with conversion/settlement rules. | Recommend GHS-only for launch because Society operations are Ghana-based and current Business finance is GHS-only. This does not authorize inheriting Business schema or assuming its restriction applies to Society. Multi-currency later requires explicit FX source, rounding, settlement, refund, reporting, and mixed-currency rules. |
| Installments / partials | (a) full amount only; (b) permit partial verified allocations without a schedule; (c) scheduled installments. | Recommend (b) as a narrow capability, while deferring scheduled installment plans. It supports actual partial direct transfers but requires precise outstanding-balance and cancellation rules. Do not assume this is approved. |
| Overpayment | (a) reject above outstanding; (b) accept as unapplied credit/suspense; (c) refund excess. | Recommend accept verified money as unapplied suspense, never mark obligation overpaid/settled beyond due, and require PHANTOM allocation/refund decision. Consequence: extra liability and reconciliation workflow. Not approved; do not silently copy Business Solutions' permissive overpayment rule. |
| Donations/sponsorships | (a) exclude; (b) model as separate voluntary contribution record; (c) treat as zero-obligation request. | Recommend exclude from obligation collections until separate legal/accounting policy defines donor identity, restrictions, receipts, refunds, and public disclosure. Do not treat a donation as a class/group due. |
| Refund limits/high-risk controls | (a) PHANTOM approval only; (b) amount threshold and second PHANTOM for high risk; (c) separate treasury reviewer. | Recommend mandatory second PHANTOM review above a threshold set by governance, plus independent execution/reconciliation. Threshold and reviewer separation are not approved. |
| Refund request initiation / PHANTOM self-review | (a) only scoped admins may submit/recommend; (b) payer may request own refund; (c) PHANTOM may initiate and approve their own request; require separation. | Approved: scoped admins may submit/recommend; PHANTOM approval is mandatory. Recommend allowing a payer to request their own refund and requiring a different PHANTOM approver for PHANTOM-originated requests. Neither extension nor self-review prohibition was explicitly approved; until decided, keep payer requests on the PHANTOM contact path and do not add a self-approval restriction beyond policy. |
| Receiving-account change approval | Only PHANTOM may change/activate under approved policy; who within PHANTOM approves? | Recommend dual PHANTOM approval for adding/changing live destination details, notification to affected scope, and freeze/hold of attempts during transition. This is additional control, not approved policy. |
| Financial record/evidence retention | Define duration, legal hold, deletion/archive behavior. | Recommend a written retention schedule approved by legal/accounting; keep records/evidence under hold for disputes, refunds, audits, and legal requests. Do not choose a number of years without counsel and operational need. |
| Receipt numbers/corrections | Sequence by Society-wide or scope/provider; correction / void / reissue process. | Recommend unique monotonic Society-wide reference, no reuse, linked correction/reversal, and reissue with explicit “corrected” relation; original remains retrievable. Prefix, numbering range, and tax/legal format require approval. |
| Provider fee variance/refunds | Society absorbs difference; payer re-consents; hold/reconcile; refund. | Recommend no undisclosed extra payer charge. Preserve quote and actual fee separately, pause mismatches, and route to reconciliation; if payer-pays amount would increase, require renewed consent or Society absorbs/refunds per an approved rule. Exact treatment remains undecided. |
| PHANTOM review for scoped request publication | No extra approval (within explicit permission); PHANTOM approval before publish. | The supplied policy grants scoped admins request-creation capability but does not require per-request PHANTOM approval. Recommend no per-request approval when the creator has the explicit financial grant, with PHANTOM able to revoke/close; do not add a PHANTOM-approval gate unless approved. |
| Public aggregate privacy threshold | Exact totals only; thresholded/rounded aggregates; no public progress. | Recommend no individual-level data and threshold/rounding for small groups to prevent inference. Choose threshold/rounding rules before exposing progress. |

## 15. Policy-to-enforcement traceability and acceptance criteria

`API` and `UI` cells describe future M2+ surfaces; no such payment routes or UI are created by this milestone. Tests are required before the relevant implementation is considered ready.

| ID / approved policy | Enforcement point | Affected API operations | UI surface | Testable acceptance criteria |
|---|---|---|---|---|
| GOV-1 Request creator authorization | Server actor resolver + scope-bound permission guard; current DB record | Create/update/publish request | PHANTOM console; scoped class/group collection form | PHANTOM can create across approved scopes; only explicitly granted class/group financial admin can create inside exact scope; leadership-only user is denied; revoked grant is denied next request. |
| GOV-2 Scope integrity | Typed scope resolver and owner relationship validation | All request, payer, review, report, export, receipt, refund routes | Scope picker and scope report | Class, activity, group, event, service remain distinct; wrong parent/source-class chain rejected; changing a scope ID cannot access another scope. |
| GOV-3 Explicit/revocable permissions | Financial permission store; server re-resolution | Grant/revoke and all protected operations | PHANTOM permissions UI; scoped settings | No financial permission implied by organizer/leader role; exact permission required; revoke invalidates immediately; no stale JWT claim grants access. |
| GOV-4 Direct verification/no self approval | Review command guard + atomic state transition | Submit, verify, reject | Payer submission status; reviewer queue | Receipt upload never confirms; pending does not change balance; reviewer checks scope and cannot equal payer/submitter; duplicate concurrent verify produces one canonical payment. |
| GOV-5 Paystack fee treatment | Request snapshot + verified server fee quote/calculator | Create request; fee quote; later checkout | Creator fee choice; payer pre-checkout summary | Both fee treatments are stored; base/fee/total visibly disclosed; unknown provider rate/channel disables checkout; no hardcoded unverified percentage; request preserves fee policy after later configuration changes. |
| GOV-6 Refund approval | Refund state machine, reviewer identity and separate PHANTOM permission | Request/recommend, approve/reject, execution/reconcile | Payer request; scoped admin recommendation; PHANTOM refund queue | Scoped admin cannot approve; every refund has PHANTOM approval; self-approval is denied; refund remains pending until actual confirmation; original payment remains unchanged. |
| GOV-7 Financial visibility | Per-request join from record to scope and payer; export/evidence guard | Own records, scope view, reports, export, receipt download | My payments; class/group finance; PHANTOM reports | Member/student sees own only; admin sees only exact granted scope; PHANTOM sees all; ID/URL/filter/export/R2-key tampering never crosses scope. |
| GOV-8 Receiving accounts | PHANTOM-only account registry; scope assignment guard; snapshots | Account create/change/activate/deactivate; select destination | PHANTOM account registry; scoped destination selector | Scoped admins cannot alter or type arbitrary accounts; only active assigned destination selectable; history stays unchanged after account modification/deactivation. |
| INT-1 Money representation | Shared pure money module + D1 checks | Request, attempt, payment, refund, report | Amount entry and fee disclosure | Integer minor units only; explicit currency; reject float, negative, unsafe, mismatched-currency, overflow values; no mixed-currency sum. |
| INT-2 Server-owned obligation/payer | Member/student identity adapters + obligation loader | Own record, submission, attempt, checkout | Payer record and submission form | Body payer ID is ignored/rejected; authenticated session maps to existing member/student; amount is derived from obligation; no duplicate payer account is created. |
| INT-3 Pending/confirmation balance | Derived balance from confirmed allocations; guarded confirmation | Submit, verify, provider reconcile, balance view | Payer outstanding view; collection progress | Pending attempt/submission has zero settlement effect; only confirmed allocation changes outstanding; partial/outstanding behavior follows approved policy. |
| INT-4 No duplicate financial fact | Idempotency keys, unique provider reference, conditional writes | Create, confirm, refund, callback | Retry-safe action states | Replayed key/event/reference cannot duplicate obligation/payment/refund; same idempotency key with different request is rejected; concurrent requests produce one legal transition. |
| INT-5 Immutable confirmation/corrections | Append-only payment/refund/audit records | Correction, reversal, refund | Receipt/history | Confirmed amount/payer/currency/scope cannot be edited/deleted; correction links to original; receipt only after confirmation. |
| INT-6 Private evidence | Private R2 object key, auth-controlled retrieval and audit | Upload, view/download receipt | Evidence upload and reviewer view | Object is not public; unauthorized/other-scope download denied; only authorized payer/reviewer downloads; access is audited; no secret in logs. |
| INT-7 Fail closed on readiness | Payment-specific schema/service readiness middleware | Every future payment endpoint | Unavailable state, no fake success | Missing D1/schema/version/index/auth/provider dependency returns unavailable and causes no write, receipt, or balance mutation; unrelated routes can continue independently. |
| AUD-1 Complete audit | Append-only payment audit service and write boundary | Every financial mutation, export, evidence access | Audit history/reports for PHANTOM | Actor, action, scope, target, time, result and relevant changes recorded; audit failure blocks financial mutation; secrets/evidence are excluded. |
| AUD-2 Reconciliation | Provider event/statement reconciliation records | Webhook ingestion, direct verification, refund confirmation | PHANTOM reconciliation queue | Duplicate webhook is safe; invalid signature is not applied; fee/net discrepancy opens a case; resolution links to immutable source events. |
| AUTH-1 Session integration | Existing Society and student session resolvers | All payer/admin routes | Existing member and CGM student authenticated surfaces | Expired/revoked/inactive identity denied; payer identity derived from the corresponding current session; one auth realm cannot impersonate the other. |
| PRIV-1 Public aggregate limits | Aggregate-only projection with threshold policy | Public progress/dashboard | Collection progress | No individual names, balances, references, evidence, or refund details in public/scope-wide aggregate views; small-group inference controls follow separately approved threshold. |

## 16. Milestone 2 implementation breakdown (plan only)

No Milestone 2 code is included in this file. Before implementation, approve the unresolved decisions that affect schema/state semantics and re-check the then-current branch/main baseline.

1. **Baseline and readiness spike:** confirm current D1 migration conventions and tests; define payment schema version/readiness probe separate from the generic schema boot; prove failures deny payment operations without blocking unrelated APIs.
2. **Pure domain foundation:** define tagged `PaymentActor`, payer adapters, `PaymentScope`, `Money`, currency, request/obligation, permission and state-transition types. Add safe integer arithmetic, currency equality, fee quote interface (no Paystack implementation), obligation balance and transition validation.
3. **Payment-specific permissions:** create explicit grant/revoke storage and a server guard that resolves Society member, current PHANTOM, class/group grant and canonical owner on every operation; add denial by default and cross-scope protection.
4. **Identity adapters:** resolve Society member from verified JWT plus current actor/profile; resolve CGM student from existing hashed session/current student record; never accept client payer IDs or create payer accounts.
5. **Schema design approval + additive migration:** implement dedicated `society_payment_*` tables only after approval of currency, partial/overpayment, scope-resource references, idempotency and audit details. Apply no destructive change; preserve existing business/CGM data and record schema version.
6. **Idempotency and guarded state core:** store idempotency key hashes and request hashes; use conditional transitions and unique provider transaction identities; add concurrency tests for duplicates/races.
7. **Audit taxonomy/service:** append-only actor/action/scope/record/time/change events, with a policy for audit failure and sensitive-field redaction; test immutable audit behavior.
8. **Schema readiness / fail-closed service boundary:** readiness checks required tables/indexes/version before any payment read/write; missing dependencies return unavailable and never make a payment appear successful.
9. **Focused tests:** money boundaries, identity spoofing, PHANTOM freshness, permission grant/revocation, group→activity→class integrity, cross-class/group isolation, duplicate provider refs, idempotency, illegal state transitions, pending-balance isolation, schema readiness, audit persistence, and R2 authorization design (when evidence support is implemented).
10. **Review gate:** code review against this spec and the then-current `main`; no Paystack integration or production activation in Milestone 2. Milestone 3 requires a separate explicit approval.

### Milestone 2 exit criteria

- Dedicated Society schema does not reuse Business Solutions ledger tables.
- Society member and CGM student payer identities resolve from existing sessions; no duplicate accounts and no client-trusted payer IDs.
- Financial permissions are explicit, scope-limited, server-checked, and revocable; PHANTOM central authority works from current records.
- Money routines use safe integer minor units and explicit currencies; no undocumented assumptions for unresolved installment/overpayment policy.
- Payment schema readiness fails closed; all core transitions/idempotency behavior is covered by automated tests.
- Audit/reconciliation interfaces are defined and tested for all financial mutations; no Paystack or UI activation occurs.

## 17. Review and approval checklist

- [ ] Confirm the approved requirements in Sections 1–13.
- [ ] Decide the unresolved items in Section 14, or explicitly defer each one and identify what behavior must remain unavailable.
- [ ] Approve or revise proposed schema and permission names in Section 13.
- [ ] Confirm that scoped request publication does not require per-request PHANTOM approval, or define that additional gate.
- [ ] Confirm aggregate privacy threshold, receipt numbering, retention, and high-risk account/refund controls.
- [ ] Reconcile this branch and its existing worktree with current `main` before merge; do not discard pre-existing changes.
- [ ] Explicitly approve Milestone 2 implementation after this specification is reviewed.
