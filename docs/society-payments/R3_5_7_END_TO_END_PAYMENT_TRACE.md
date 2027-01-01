# R3.5.7 — End-to-End Payment Trace

**Purpose:** record repository-observed flows and where they stop. This is static inspection, not execution against an institution, production database or deployed Worker.

## 1. Authentication and request creation

1. `routes.ts:99-109` wraps most operations with `assertSocietyPaymentSchemaReady` and `resolvePaymentActor`. `service.ts:155-187` rejects dual member/student credentials, re-resolves member or CGM student identity, and requires current active status. Payment actor role is sourced through `memberFromRequest` / `studentFromRequest`, not a client-supplied payer ID.
2. `POST /requests` at `routes.ts:276-285` records an idempotent operation. `workflow.ts:178-245` validates scope permission, actor kind, scope status, purpose, amount/currency, due date, fee treatment, channels, active assigned destinations and explicit eligible payers. Gateway channel is rejected at `workflow.ts:212-214`.
3. `workflow.ts:249-305` batches request, policy, obligations, payer links, publication and audit statements. Schema triggers validate several row/state relationships; D1 atomicity and deployed trigger state were not tested here. Idempotency is in app D1 (`service.ts:728-803`) and is not an external authorization proof.

## 2. Direct bank / Mobile Money collection

1. A payer obtains their obligation and its immutable captured destination through `workflow.ts:347-394,510-542`; full account identifier is decrypted for the linked payer after snapshot validation. New official receiving accounts are PHANTOM-managed, initially inactive and encrypted (`workflow.ts:555-625`).
2. `POST /obligations/:id/direct-submissions` at `routes.ts:320-333` is idempotent. `workflow.ts:627-701` requires an open obligation/request, approved direct channel, exact full outstanding amount, valid reference, matching captured destination, no duplicate account/reference, and a valid rejected-submission link. It records a pending claim, not proof of funds.
3. Evidence route at `routes.ts:352-365` checks declared size and calls `evidence.ts:31-100`, which validates allowed MIME/signature and 8 MiB size, stores an opaque R2 object, hashes it and links it to the pending submission. Retrieval at `evidence.ts:102-138` requires payer ownership or exact-scope evidence permission and writes an audit record. This evidence can be a payer-uploaded artifact and is not institution-origin proof.
4. `POST /direct-submissions/:id/review` at `routes.ts:347-350` invokes `workflow.ts:748-856`. The reviewer is authorized for scope; self-review is rejected; approval input requires actual amount/currency/reference and a named source (`bank_statement`, `banking_app` or `mobile_money_statement`), matching full obligation/submission values and normalized reference. But those “actual” values are caller-supplied by the authenticated reviewer. No bank API, institution signature, independently authenticated statement ingestion or external verifier is invoked in this flow.
5. On approval, the same `db.batch` inserts a review attestation, creates `direct_verified` payment, marks it confirmed, allocates the full amount and appends audit (`workflow.ts:815-856`). The trigger requires the review row to match the submission; it cannot prove the reviewer actually observed a bank record. The final record/receipt is therefore application reviewer attestation, not independently verified cash receipt. This is a material implementation gap against the R3.5 Settlement Authority proof boundary.
6. The route does not require that an evidence file was attached, and `reviewDirectSubmission` does not load or validate `society_direct_payment_submissions.evidence_object_key` or fetch R2 bytes before confirmation. Evidence upload is optional and separately stored; even when present it is not institution-authenticated. The reviewer fields are sufficient for finalization.
7. Receipt generation is payer-identity-bound and only for `status='confirmed'` (`workflow.ts:868-921`). Receipt existence does not strengthen the underlying evidence provenance.

### Direct-database adversarial path

A separate direct-SQL path is present in the local test source (`scripts/society-payment-tests.mjs:1073-1096`): it creates a pending direct payment, attempts confirmation before a review (expected to be rejected), then inserts a `society_direct_payment_reviews` row with reviewer profile 3 and hand-entered matching amount/currency/reference plus `review_source='bank_statement'`; it updates the submission to `verified`, confirms the payment and inserts a full allocation. The assertions around those writes expect the DML sequence to succeed. This fixture bypasses the HTTP route and does not query a bank or read evidence bytes.

The schema triggers do enforce relational consistency and a reviewer-profile condition (`triggers.ts:263-280,304-320,876-895,977-999,1037-1059`), but they validate stored values, not caller identity or proof origin. A same-D1-capability SQL writer can supply a currently eligible reviewer profile and fabricated-but-matching attestation fields. This sequence was **executed successfully in the repository’s isolated Node SQLite test harness**: `scripts/society-payment-tests.mjs:1073-1096` inserts the pending payment, directly inserts the matching reviewer attestation, transitions it to verified, confirms it and inserts a full allocation. The full local payment suite passed **145 assertions**. No bank statement, external evidence or live database participated. This establishes the behavior of the repository’s SQLite fixture, not Cloudflare D1 runtime semantics or production exposure.

## 3. Gateway / provider collection

- A request including gateway is refused (`workflow.ts:212-214`); the explicit gateway-attempt route returns 503 (`routes.ts:368-372`).
- Other attempt routes call provider workflow (`routes.ts:374-381`), but provider policy is an unconditional rejection (`provider-policy.ts:26-35`). `createGatewayAttempt` also calls the unconditional restore-clearance rejection before its state work (`provider-workflow.ts:65-73,82-92`).
- `handleProviderWebhook` has a detailed intended path (`provider-workflow.ts:602-693`) and profile-bound signature/identity checks in source, but the first provider-policy call rejects before DB/provider processing. It is not active proof of a production webhook pipeline.
- `provider.ts:100-170` exposes only the private synthetic registry factory; `routes.ts:150-153` creates an empty production registry. No live adapter is registered. The mock is explicitly synthetic, not a provider.
- Schema triggers deny gateway attempt inserts, provider-source ledger records, confirmations and allocations (`triggers.ts:615-...`, `913-...`, `969-...`, `1027-...`). These are defense in depth inside shared D1; they do not defeat a Worker/DB binding principal that can issue DDL or replace triggers. R3.4B.2 expressly preserves this limitation.

## 4. Refund lifecycle

- `POST /payments/:id/refunds`, `/refunds/:id/approve`, `/execute`, and `/verify` are routed at `routes.ts:383-395`.
- Provider workflow requests and snapshots refund inputs against confirmed payment/profile data; PHANTOM-only approval is enforced by `authorizeRefundApproval` and approval state is represented in the schema (`provider-workflow.ts:695 onward`; `schema.ts:512-539`; `triggers.ts:1070-1126`).
- Actual execute/verify reaches provider policy / adapter gates, which reject provider operations before live execution; no refund was created or transmitted in this assessment. Provider reconciliation remains disabled.
- There is no independent institution/bank payout proof, restore verifier or Settlement Authority service evidenced here. Database refund labels and test code cannot establish cash outflow.

## 5. Bypass and fail-closed trace

| Attempted route / condition | Repository response/control | Remaining qualification gap |
|---|---|---|
| Missing/ambiguous session | 401 from `withActor`; dual auth rejected in `service.ts:159-162` | No live identity compromise or revocation test performed. |
| Missing/stale payment schema | 503 from `PaymentSchemaNotReadyError`; readiness checks exact trigger SQL and version (`service.ts:122-152`) | No live D1 schema inspection; application itself can install/replace DDL via shared DB setup (`schema.ts` and `functions/lib/schema.ts:1972-2014`). |
| Unapproved destination / payer / scope | Application validation and SQL constraints | Not an independent IOA; shared mutable D1 remains source for payer, eligibility, amount, role and destination. |
| Human reviewer submits fabricated “actual” facts | Self-approval, amount/currency/reference mismatch checks, immutable attestation | Matching false facts still pass if reviewer input is fabricated; no source authenticity verifier. |
| Gateway init / verify / webhook / refund / reconciliation | Explicit 503/rejection policy; empty prod registry | Correctly disabled by code as inspected, but deployment/runtime state not verified. |
| Direct SQL DML against protected rows | Many schema checks and triggers | No same-binding DDL/trigger-removal resistance; R3.4B F1-B remains open. |
| Restore from stale DB snapshot | Restore clearance function unconditionally throws in current source (`provider-workflow.ts:65-73`) | Fail-closed local code is not a qualified independent restore architecture or proof of deployed blocking. |

## Conclusion

The direct workflow ends in a canonical confirmed payment and balance allocation based on one app reviewer’s self-entered verification fields. It is not proof-gated by institution-origin evidence. The gateway/provider/refund routes are intended to remain disabled and the implementation has several explicit fail-closed gates; that does not satisfy the independent SA boundary or establish production status. No exact end-to-end payment was executed.
