# Milestone 4 — Paystack Profile Verification Checklist

**Purpose:** gate secure multi-merchant Paystack integration. This checklist is a planning/review artifact only. It does not enable payments, store credentials, or authorize a live transaction.

**Prepared:** 2026-12-16 UTC
**Repository:** `g2code33/CODE_RX`

## Verification state

No merchant dashboard was accessed. No credentials were requested or received. All merchant-specific settings below remain **unverified** until PHANTOM checks each business profile in its own Paystack dashboard, in test mode first.

The accessible public source snapshot is not a substitute for current Paystack docs: the `PaystackHQ/documentation` repository reported a last update of 2025-07-19, which is older than this checklist date. Its pages and the PaystackOSS code-snippet repository are cited below as evidence for what those public sources say, not as confirmation that an endpoint, signature format, or policy remains unchanged in December 2026. Before implementation, compare each item with Paystack's then-current developer documentation and record the reviewed page/version/date.

## Per-profile checklist

Complete a separate row/check for each profile. Do not copy a setting from one profile to another, even when the business names share ownership or use the same country.

| Verification item | CODERX SOCIETY | RX 30 – Calcitonin | J&J BULK SMS SERVICES |
|---|---|---|---|
| Paystack profile identity and legal/display name match the intended merchant | ☐ Pending | ☐ Pending | ☐ Pending |
| Ghana merchant eligibility, onboarding/verification, and account activation confirmed in dashboard | ☐ Pending | ☐ Pending | ☐ Pending |
| Test mode is available for this profile and can process test transactions | ☐ Pending | ☐ Pending | ☐ Pending |
| Test/live key pair and mode separation checked by PHANTOM in the secret manager; no key values copied into D1, source, logs, or chat | ☐ Pending | ☐ Pending | ☐ Pending |
| Exact enabled payment channels recorded from this profile's dashboard/API configuration | ☐ Pending | ☐ Pending | ☐ Pending |
| Transaction currencies accepted for this profile recorded, including whether GHS is enabled | ☐ Pending | ☐ Pending | ☐ Pending |
| Settlement currency and settlement timing confirmed | ☐ Pending | ☐ Pending | ☐ Pending |
| Merchant fees, taxes, payer/merchant fee responsibility, and any channel-specific variance recorded | ☐ Pending | ☐ Pending | ☐ Pending |
| Refund permission, eligible transaction types, limits, and profile-specific refund behavior confirmed | ☐ Pending | ☐ Pending | ☐ Pending |
| Refund status events, retries, failure handling, and settlement/reconciliation outcomes confirmed | ☐ Pending | ☐ Pending | ☐ Pending |
| Webhook endpoint/event configuration and the profile's signature-verification requirements checked | ☐ Pending | ☐ Pending | ☐ Pending |
| PHANTOM-approved payment categories/scopes recorded (do not infer from business name) | ☐ Pending | ☐ Pending | ☐ Pending |

### Profile assignment starting point — user-provided, not dashboard-verified

- **CODERX SOCIETY:** intended for Society-wide payments.
- **RX 30 – Calcitonin:** intended for class and group collections.
- **J&J BULK SMS SERVICES:** intended for Bulk SMS and other services only where PHANTOM assigns it.

These are the architecture supplied for this milestone; they do not prove any profile is activated, has a particular channel/currency/fee/refund setting, or is ready to accept test or live transactions.

### Record for each profile after PHANTOM review

- Dashboard profile label and non-secret internal profile reference:
- Checked by / date / test-or-live mode:
- Ghana eligibility and activation state:
- Test-mode availability and test transaction result:
- Enabled channels (copy the exact dashboard/API values):
- Accepted transaction currencies:
- Settlement currency and settlement cadence:
- Fees and fee responsibility by channel/currency:
- Refund ability, restrictions, and status/event outcomes:
- Webhook setup and signature scheme currently documented for this profile:
- PHANTOM-approved category/scope assignments:
- Open questions / evidence links:

Do not paste keys, webhook secrets, authorization headers, or credential-bearing screenshots into this document or chat. Configure secret values only through the approved encrypted secret store.

## Public documentation: what the accessible sources establish

The facts below are limited to the cited public Paystack source snapshot. They are generic API/documentation behavior, not proof of settings for any of the three merchants.

| Topic | Established by the accessible public source snapshot | Not established; must be checked before implementation |
|---|---|---|
| Server authentication and key safety | Paystack's API-basics page distinguishes test/live keys, says secret keys are for server-side API calls, and warns not to commit or use secret keys client-side. The current design must keep one credential binding per merchant profile. | That each named profile has usable test keys, which key types/features it has, or that a test profile is enabled. Never request key values in chat. |
| Transaction initialization | The public API examples show a server request to `POST /transaction/initialize` using `Authorization: Bearer SECRET_KEY`; the response returns a checkout authorization URL/reference in the documented flow. | Whether the profile is permitted to initialize in Ghana, which channels/currencies it can request, and its profile-specific transaction limits. |
| Transaction verification | The public docs show a server-side `GET /transaction/verify/:reference` request authenticated with the secret key and instruct implementers to inspect the transaction result (`data.status`), not just API-call success. | Which verification fields/edge cases are current, and whether the profile has special restrictions. Current field names must be rechecked against the live docs before coding. |
| Ghana / GHS | The public source tree includes a GHS currency example. The public supported-currency response also includes the message `Currency not supported by merchant`, demonstrating that currency support is merchant-dependent. | Ghana eligibility, whether GHS is enabled for each named profile, and settlement currency. A GHS example is not confirmation for any of these merchants. |
| Minor units | Public snippets send an integer `amount`; an older PaystackHQ payment-method example multiplies a user-entered amount by 100 in its UI example. | The exact current amount exponent/conversion for GHS and every currency enabled on each merchant profile. Do not apply `×100` generically based only on the older example. |
| Payment channels | Public PaystackHQ documentation describes multiple generic channels and checkout methods. The public pages are not proof that each channel is available in Ghana or enabled for any specific profile. | The exact enabled channel set for each profile; record the dashboard/API output separately. The integration must request only those PHANTOM-approved channels. |
| Webhook signatures | Public Paystack code snippets demonstrate HMAC-SHA512 verification over the webhook body. However, accessible snippets show different header/format examples (`x-paystack-signature` in one sample and a timestamped `paystack-signature` format in another). | Which exact header, signing input, timestamp/replay policy, and key rotation rules are current for the relevant profiles. Resolve the public-snippet discrepancy against current Paystack docs before implementing verification. |
| Refunds | Public API snippets show a refund-create endpoint and a response that can be `pending`; public event examples include `refund.pending`, `refund.processing`, `refund.processed`, and `refund.failed`. This supports treating a refund as asynchronous, not complete on request acceptance. | Whether refunds are enabled for each merchant, permitted sources/limits, fees/fee reversal, processing time, and exact current terminal/retry statuses. PHANTOM approval remains required regardless. |
| Fees | The cited public API examples do not establish an applicable fee schedule for any of these merchants. | Profile-specific rates, taxes, channel/currency variation, and whether the payer or merchant bears them. Do not calculate or disclose a payer fee until the matching profile schedule is verified. |
| Settlement | The cited examples do not establish profile-specific settlement currency, bank setup, cadence, or deductions. | Confirm these separately in each profile's dashboard/merchant terms. |

### Public source links

- [PaystackHQ documentation repository](https://github.com/PaystackHQ/documentation) — accessible snapshot; repository metadata showed last update 2025-07-19.
- [PaystackHQ API basics](https://github.com/PaystackHQ/documentation/blob/master/getting-started/api-basics.md) — API key modes and server-side secret-key guidance.
- [PaystackHQ payment-method examples](https://github.com/PaystackHQ/documentation/blob/master/receiving-payments/payment-methods/payment-methods.md) — generic checkout/payment-method examples.
- [PaystackHQ transaction verification guide](https://github.com/PaystackHQ/documentation/blob/master/receiving-payments/verifying-the-transaction.md) — server-side verification and checking transaction status.
- [PaystackOSS transaction initialization example](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/api/transactions/initialize/index.js).
- [PaystackOSS transaction verification example](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/api/transactions/verify/index.js).
- [PaystackOSS GHS currency example](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/api/introduction/supported-currency/ghs.json) and [merchant-dependent currency response](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/api/introduction/supported-currency/index.json).
- [PaystackOSS webhook signature examples](https://github.com/PaystackOSS/doc-code-snippets/tree/main/src/doc/payments/webhooks).
- [PaystackOSS refund API examples](https://github.com/PaystackOSS/doc-code-snippets/tree/main/src/api/refunds) and [refund status event examples](https://github.com/PaystackOSS/doc-code-snippets/tree/main/src/doc/payments/refunds/events).

## Multi-profile work that can proceed without merchant credentials

This work can be designed and tested with fake provider transport, no real credentials, and no network calls:

1. **Generic provider-profile registry:** PHANTOM-managed, non-secret profile ID, label, provider type, lifecycle state, currency/channel capability snapshots, and approved category/scope assignments. Do not encode the three names as provider-engine branches; future profiles must be data additions.
2. **Isolated secret resolution boundary:** store only a secret-reference/version identifier in app configuration; resolve each profile's test secret from Cloudflare encrypted secrets at request time. No secret material in D1, source, browser bundles, logs, audit JSON, or test fixtures.
3. **Immutable merchant identity:** add a foreign key/snapshot from each payment attempt, canonical payment, refund, webhook event, and reconciliation to its original provider profile. Never change a payment's profile after initialization; refunds must resolve the original profile.
4. **Capability gating:** profile-specific channel/currency/fee/refund settings are versioned configuration and fail closed when absent or stale. PHANTOM's profile-to-scope assignment is checked server-side on every use.
5. **Testable provider interface:** fake transport/fixtures for initialize, verify, webhook, and refund outcomes; no live requests. Pure tests can cover HMAC parsing, constant-time signature comparison, deduplication, retries, reference/amount/currency mismatches, and race-safe state transitions.
6. **Audit and reconciliation design:** profile IDs are retained in immutable financial history; every verification, refund, webhook, and settlement matching action is attributable and isolated by profile.

The actual Paystack adapter behavior, supported channel/currency list, fee calculation, refund request shape/status rules, and webhook signature configuration must wait for current documentation verification and the three independent dashboard checklists above. No live activation, production credentials, or deployment is authorized by this checklist.
