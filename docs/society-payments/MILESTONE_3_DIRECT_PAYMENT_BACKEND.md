# Society Payments — Milestone 3 Backend

**Scope:** payment requests, payer obligations, PHANTOM-managed destinations, direct bank/Mobile Money submissions, private evidence, independent manual review, canonical confirmation/allocation, in-app notices, and payer receipts. This adds no Society payment UI and does not integrate Paystack.

## Policy boundaries kept fail-closed

- Requests use explicit three-letter currency codes and integer minor units. A currency is usable only when PHANTOM has an active official receiving account in that currency and has assigned it to the exact scope.
- Direct bank transfer and Mobile Money are the only payment methods in this milestone.
- Requests currently use `society_absorbs` fee treatment. `payer_pays` is rejected until a verified fee schedule is approved and integrated; no fee rate is inferred.
- A direct submission must pay the entire current obligation balance. Installments and overpayments are disabled; a reviewer must match the actual amount and normalized transaction reference to the submission before approval.
- Evidence upload, OCR, and payer claims never confirm a payment. Confirmation requires an independent authorized member reviewer and a recorded bank/Mobile Money verification source.
- Request creation is published immediately and generates one obligation per explicit, validated eligible payer. Requests can then be paused, resumed, closed, or cancelled, subject to pending-submission safeguards.
- Donations and sponsorships are supported as fixed-amount requests in Society, event, or Society-service scopes.
- No production account, key, payment-method activation, fee schedule, or external payment provider is configured by this code change.

## Authentication and API routes

Member endpoints use the existing `Authorization: Bearer …` session. CGM student endpoints use the existing `X-CGM-Student-Session` header. The server re-resolves current active identity for every call. Create-request and direct-submission endpoints require an `Idempotency-Key` header (16–200 characters).

Base path: `/api/society-payments`

### PHANTOM administration

- `POST /scopes` — resolve/create a canonical scope from Society, class, group, activity-group, event, or Society-service ownership data.
- `POST /scope-entities` — create an event or Society-service owner.
- `POST /permissions`, `DELETE /permissions/:id` — grant/revoke exact-scope, delegable payment permissions.
- `GET /receiving-accounts`, `POST /receiving-accounts` — list/create official destinations; new accounts begin inactive.
- `PATCH /receiving-accounts/:id/status` — activate or permanently retire an account.
- `POST /receiving-accounts/:id/scopes`, `DELETE /receiving-account-scopes/:id` — assign/revoke scope availability.

### Request and payer surfaces

- `POST /requests` — validate creator permission, scope, purpose, exact eligible payer identities, due date, currency, amount, approved channels, and active assigned destinations; publish the request and create obligations atomically.
- `GET /requests?scopeId=…` — exact-scope request list for PHANTOM or authorized scope viewers.
- `GET /requests/:id/obligations` — scope-authorized obligation and payer list.
- `PATCH /requests/:id/status` — pause, resume, close, or cancel under the allowed lifecycle.
- `GET /obligations`, `GET /obligations/:id` — payer-owned obligations and balance view.
- `GET /obligations/:id/destinations?channel=…` — full destination details and safe instructions only to the linked payer; account number/identifier is otherwise masked. The result comes from an encrypted, immutable destination snapshot captured when that obligation is created, not from live account assignments.
- `POST /obligations/:id/direct-submissions` — submit channel, approved receiving account, claimed amount, transaction reference, and optional rejected-submission parent for a resubmission.

### Evidence, verification, receipt

- `POST /direct-submissions/:id/evidence` — multipart `evidence` upload. Only JPEG, PNG, WebP, or PDF signatures are accepted; maximum file size is 8 MiB. Evidence is private in R2 with a random UUID key and SHA-256 metadata.
- `GET /direct-submissions/:id/evidence` — payer-owned or exact-scope reviewer retrieval; response is `private, no-store` and `nosniff`.
- `GET /direct-submissions/:id`, `GET /direct-submissions?scopeId=…`, `GET /direct-submissions/review-queue?scopeId=…` — owner or exact-scope reviewer views.
- `POST /direct-submissions/:id/review` — `decision: approve|reject`; approval requires reviewer-supplied `actualAmountMinor`, `actualCurrency`, actual transaction reference, and `reviewSource` (`bank_statement`, `mobile_money_statement`, or `banking_app`). The supplied currency is checked independently against both the immutable submission and its obligation; the immutable review attestation and audit record retain it. Canonical payment and allocation currency come from the validated obligation. Rejection requires a reason. Self-review is denied.
- `GET /payments/:id/receipt` — lazily creates/returns an immutable JSON receipt snapshot only to the payer of a confirmed canonical payment.

## Receiving-account encryption configuration

Set the Cloudflare Worker secret `SOCIETY_PAYMENT_ACCOUNT_KEYS` to a JSON key ring with versioned Base64 AES-256 keys, for example:

```json
{"v1":"<base64-encoded-32-byte-key>"}
```

The highest numeric `vN` is used for new account records. Keep prior key versions in the ring while encrypted official-account snapshots still reference them. Without a valid key ring, account creation and activation fail closed; account identifiers are never stored or returned in plaintext by the account registry.

## Integrity and audit boundaries

- Schema version 8 includes version 7's database-enforced exact-owner event/service payer eligibility, participant/assignment audit triggers, and immutable payer links. It adds strict canonical UTC timestamp validation to both legacy recovery layers and database-triggered legacy-resolution audit plus atomic resolved-snapshot update. Readiness requires the timestamp/audit triggers and the unique resolution-audit index; the marker advances only after all required migrations, indexes, and triggers install. Existing legacy obligations remain `legacy_unavailable`; historical assignment/registration IDs and timestamps are never invented or repaired. Timestamp values outside SQLite's canonical UTC `YYYY-MM-DD HH:MM:SS` form fail closed. New assignment starts are database-timed and immutable; revocation is a one-way, server-timed transition.
- A unique receiving-account/reference index rejects duplicate references across all scopes, including pending and rejected submissions. A separate partial unique index permits only one pending submission per payer/obligation.
- A review batch creates the immutable reviewer attestation, canonical Society payment record, status transition, full-balance Society allocation, and audit row atomically. Concurrent reviews cannot create two canonical payments. Society payment records remain in the Society Payments ledger and do not write into Business Solutions payment or stock ledgers.
- Canonical confirmation requires a verified source and exact outstanding obligation balance. Only confirmed payments can be allocated; allocations and receipts are immutable.
- Obligation destination snapshots retain the approved assignment/account identity, safe display details, and encrypted account identifier plus key version; plaintext identifiers are decrypted only for the linked payer's destination response. Snapshot data and destination identity cannot be updated after obligation creation. Existing obligations are served from their snapshot after assignment revocation, account retirement, or reassignment; new obligations still require currently active PHANTOM-approved destinations.
- Legacy intervention: no current/latest assignment is ever a fallback. `GET /legacy-obligations` is PHANTOM-only and exposes the legacy queue plus the count of verified historical evidence. `POST /obligations/:id/legacy-destination-resolution` requires an explicit `resolved` or `unresolved` decision and a rationale of at least 20 characters. A resolved decision requires an already verified direct submission for the same obligation and payer link, a retained review attestation, and an account assignment proven to predate the obligation and remain in force through submission. The workflow copies the immutable encrypted destination identity, appends an immutable evidence-linked resolution, updates only the exact obligation snapshot, and writes an audit record in one D1 batch. Unresolved decisions append history but leave destination retrieval fail-closed. Database constraints and unique resolution indexes guard unauthorized, duplicate, stale, and concurrent resolution. This is an API workflow; no member-facing payment browser journey is claimed.
- New-obligation database guard rejects `legacy_unavailable` even if callers omit the snapshot and hit the historical column default. A gateway-only request may use `not_applicable` only with an empty destination list; direct channels require a complete approved, encrypted destination snapshot.
- Event/competition and Society-service eligibility uses `society_payment_scope_participants`: PHANTOM-only registration/deactivation routes require a recorded registration basis, exact entity identity, an active payer, and append-only removal history. The obligation-payer `BEFORE INSERT` trigger checks the exact entity and typed participant identity at the insert transaction boundary; class/group eligibility continues through its existing CGM-specific application checks. A later deactivation does not delete existing payer rows or obligations. Registration identity and basis cannot be rewritten; registration and deactivation timestamps are database-timed; and registration/deactivation mutation plus central audit insertion is atomic. Obligation creation rejects members/students absent from the active exact-owner registration. No canonical registration registry was found in the inspected event/service payment architecture; this is the minimal Society Payments-specific model. No delegated event/service administration policy is introduced.
- Payment channel policies are checked by SQLite on initial insert and publication: JSON must be a distinct, non-empty array of supported values only (`bank_transfer`, `mobile_money`, `gateway`). Database checks reject malformed JSON, scalar/unknown values, and duplicate channels. Eligibility and actual encrypted destination availability are independently checked when obligations are created.
- The payer-eligibility `BEFORE INSERT` trigger and participant deactivation update serialize through SQLite/D1 write transactions. If obligation/payer creation commits first, the obligation remains historical when a later deactivation commits; if deactivation commits first, the payer insert is rejected and the enclosing request batch rolls back. This is a database-serialization guarantee for writes performed through D1/SQLite transactions, not a guarantee against a principal that can disable triggers or alter schema.
- Assignment and participant `AFTER` triggers insert central audit rows within the same transaction as each mutation. An audit insert failure aborts the mutation. The application authenticates/authorizes the PHANTOM actor; the trusted writer boundary is the Society Payments service and its D1 binding. A principal with schema-changing or unrestricted database-administration privileges can drop triggers or rewrite the schema and remains outside this control.
- Account ciphertext insertion/activation guards validate the version tag and encoded nonce/ciphertext shape only. They do **not** cryptographically verify AES-GCM authentication in SQLite. Application code uses versioned AES-256-GCM and validates/decrypts the identifier before snapshot creation and before returning a destination; the database shape guard is defense-in-depth, not an authenticity verifier.
- Refund boundary: PHANTOM approval is not bank or Mobile Money execution. Direct refunds still require an external transfer and independent evidence before the ledger can claim completion; no production bank/Mobile Money execution adapter is implemented here. Keep direct refund execution, settlement evidence verification, and reconciliation in a separately scoped later milestone after provider/operational controls are approved. Do not treat approval or a recorded intent as a completed refund.

## Focused verification

Run `npm run test:society-payments`. The suite uses in-memory SQLite, the production schema and triggers, the existing member/student session adapters, a private R2 shim, and the actual Hono payment routes.
