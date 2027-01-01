# Milestone 4C-R3.2 — Paystack Webhook Contract and Fixture Engineering

**Status: contract/fixtures only.** This document and its test fixtures are not a Paystack adapter, production parser, webhook route, queue/inbox implementation, settlement path, or refund workflow. No Paystack API access, dashboard access, credential use, or live-mode support is included.

The fixture validator in `scripts/paystack-webhook-contract-tests.mjs` is deliberately test-only. It is not imported by the application and is not suitable for production parsing.

## Evidence and uncertainty rules

The local source snapshot records Paystack OSS example payloads for `charge.success` and each of the four refund event names below. The refund examples show `transaction_reference`, nullable `refund_reference`, and decimal-string `amount` values in pending/processing examples, while reviewed `refund.processed` and `refund.failed` examples use JSON-number amounts. These are examples, not a complete, versioned schema guarantee for every delivery or merchant profile. Reviewed source snapshots: PaystackOSS/doc-code-snippets webhook examples (`transaction-successful.json`, containing event `charge.success`) and refund event examples, checked 2026-12-16. R3.2A deliberately requires decimal-string amounts for all four refund events in its local synthetic fixture profile, so it conflicts with the reviewed `refund.processed` and `refund.failed` examples. This local policy is not a Paystack guarantee; actual provider behavior remains **UNCONFIRMED**, and the discrepancy must be reconciled before integration. Accordingly:

- **Fixture contract** means the minimum structure represented by these synthetic test vectors, not a claim that Paystack guarantees every field on every delivery.
- **UNCONFIRMED** means the exact webhook-delivery guarantee, type, or semantics must be checked against current Paystack documentation and the approved merchant profile before any integration. A missing or conflicting required fixture-contract identity is unresolved/manual review, never a reason to infer a successful payment/refund.
- Refund examples establish asynchronous states, but do not prove merchant-specific enablement, retries, or exact terminal semantics.
- The event body is not documented here as containing a stable Paystack event ID. Do not invent one from `id`, a reference, or a local fingerprint.

The five names below are the **only** supported event names for this initial contract. In particular, `charge.failed` is not supported. Other names are unknown/unsupported and must not be silently added.

## Common envelope

Synthetic fixture envelope:

```json
{"event":"<exact supported name>","data":{}}
```

| Field | Fixture-contract type/rule | Evidence status |
|---|---|---|
| `event` | Required non-empty string; exact, case-sensitive match to one of the five supported names. | Present in documented examples; delivery schema guarantee/versioning **UNCONFIRMED**. |
| `data` | Required JSON object (not null or array). | Present in documented examples; required on every delivery **UNCONFIRMED**. |
| Other envelope/data members | Permitted as extensions; ignored by this fixture validator and never used as identity unless separately specified. | Names, meanings, and stability **UNCONFIRMED**. |

Incorrect JSON, a non-object envelope, missing `event`, missing `data`, or a non-object `data` fails fixture validation. Valid-but-unsupported events are classified separately from malformed payloads. Both are non-settling outcomes; HTTP acknowledgement policy is outside this milestone. Neither `data.domain` nor sample `data.integration` is treated as verified provider-account identity or as sufficient mode selection; account identity/mode must come from the separate approved configuration and verification boundary.

## Supported event contracts

The required columns below are the **R3.2 fixture acceptance profile**. The profile is intentionally stricter than the evidence currently available: delivery guarantees for field presence/type are marked **UNCONFIRMED**. If an actual signed delivery lacks a required identity field, future integration must quarantine it for reconciliation/manual review rather than guess or settle.

| Exact event | Expected `data` object and required fixture fields | Optional/conditional fields | Authoritative verification and manual review |
|---|---|---|---|
| `charge.success` | `id`: provider transaction ID, represented in the example as a JSON integer token; `reference`: non-empty string; **local amount rule:** positive JSON integer token, no fraction/exponent, at most `Number.MAX_SAFE_INTEGER`; `currency`: string (three uppercase ASCII letters in the example); `domain`: string. These are fields in the reviewed example, not guaranteed delivery fields; all delivery guarantees are **UNCONFIRMED**. | `status`: example string `success`; if present, require exact match. The sample also contains `message` (nullable), `gateway_response`, `paid_at`, `created_at`, `channel`, `ip_address`, `metadata`, `log`, nullable `fees`, `customer`, `authorization`, and `plan`; all optionality, nested schemas and stability are **UNCONFIRMED** and they are not copied into fixtures or trusted. | Verify by provider API against the immutable local attempt: provider account/mode, exact transaction ID/reference, amount, currency, and authoritative status. Any absent or mismatched identity/value, unsupported currency semantics, or API uncertainty => unresolved/manual review. `charge.success` alone does not confirm payment. |
| `refund.pending` | `transaction_reference`: non-empty string; `refund_reference`: present in the sample but `null`; **local amount rule:** positive canonical decimal JSON string, at most `Number.MAX_SAFE_INTEGER`; `currency`: string; `domain`: string; fixture `status` exactly `pending`. These are local acceptance rules, not delivery guarantees (**UNCONFIRMED**). No provider refund ID or numeric original transaction ID is established by this event sample. | `processor` string, `integration` number and `customer` object appear in samples but are not relied upon; exact guarantees/semantics **UNCONFIRMED**. | `transaction_reference` is only a candidate original transaction reference. A null refund reference leaves provider refund identity unresolved. Resolve provider refund ID and original transaction ID/reference against an approved local operation and provider API; verify account/mode and amount/currency. Pending is unresolved, not confirmed failure or completion. Missing/conflicting identity => manual review. |
| `refund.processing` | Same local required fields and amount rule as `refund.pending`; fixture `status` exactly `processing`. The example amount is a decimal string. Field delivery guarantees remain **UNCONFIRMED**. | Same optional sample fields as `refund.pending`. | Same identity checks. Processing is non-terminal evidence only; verify status via provider API. Null/missing/conflicting identity => manual review. |
| `refund.processed` | Same local required fields and amount rule as `refund.pending`; fixture `status` exactly `processed`. **Evidence conflict:** the reviewed Paystack example uses a JSON-number amount; this local profile intentionally rejects that representation in favor of a decimal string. The sample does not establish a provider refund ID or numeric transaction ID. | `processor` string, `integration` number, and `customer` object occur in examples but are not relied upon; exact guarantees/semantics **UNCONFIRMED**. | Never complete a refund from this event alone. Resolve provider refund ID, original provider transaction ID and reference, approved local operation, account/mode, exact amount/currency, and terminal provider status through authoritative API verification. Any mismatch/uncertainty => manual review. |
| `refund.failed` | Same local required fields and amount rule as `refund.pending`; fixture `status` exactly `failed`. **Evidence conflict:** the reviewed Paystack example uses a JSON-number amount; this local profile intentionally rejects that representation in favor of a decimal string. That example is not a normative guarantee. | Same optional sample fields as `refund.processed`. | A webhook failure indication is evidence, not authoritative final truth. Verify refund and original-transaction identities/status by provider API. A pending or `not_found` API result remains unresolved, never confirmed failure. Conflict => manual review. |

### Unsupported and malformed outcomes

- `charge.failed` is explicitly **unsupported** in this initial set. It is not an alias for a failed verification result.
- `refund.needs-attention` appears in the reviewed public snippets but is explicitly **unsupported** by this initial set; do not silently add it.
- Any other unlisted event is **unknown/unsupported**. Do not silently process it as a supported event.
- A malformed JSON body, malformed envelope, missing required fixture-contract field, null/wrong-type value, invalid amount/currency, or identity conflict is **invalid or unresolved**. It cannot cause settlement or refund completion.
- Whether a future HTTP handler returns a particular status, durably quarantines a delivery, or acknowledges an unsupported signed event is not specified or implemented here.

## Provider identifiers and precision

Three identifier domains must remain distinct:

1. **Provider transaction/refund IDs**: Paystack-controlled identifiers. Transaction IDs may be unsigned 64-bit values; represent and compare them as canonical decimal **strings**, never JavaScript `Number` values.
2. **Local IDs**: CodeRx database identifiers, with their own local representation and namespace. Never compare them to provider IDs by numeric coercion.
3. **Payment references**: opaque string correlation values (for example the synthetic `SYN-CHG-R32-001`). They are not transaction IDs, refund IDs, or event IDs.

The raw fixtures intentionally include `18446744073709551615` (unsigned 64-bit maximum), which ordinary `JSON.parse` converts to an imprecise Number. Tests extract the decimal token from original fixture bytes and compare it as text/`BigInt`; they do not use the rounded parsed Number as identity. A correct production implementation needs a lossless JSON token parser (or an equivalent parser that preserves selected numeric lexemes) before it can safely consume numeric provider IDs. **That parser is an explicit integration prerequisite and is not implemented here.** The fixture-only extractor is intentionally not reusable as a production parser.

### R3.2A local amount representation rules

These are explicit local fixture-profile rules, not universal Paystack schema guarantees:

- `charge.success`: amount must be a positive JSON integer token with no fraction or exponent notation, in the safe integer range `1..Number.MAX_SAFE_INTEGER`.
- Each of the four refund events: amount must be a positive canonical decimal JSON string (digits only, no sign or leading zero) whose exact integer value is at most `Number.MAX_SAFE_INTEGER`.
- The test-only validator retains `type`, the original numeric token or string value, and its decimal form. It does not convert numeric strings to `Number`, and performs no floating-point financial arithmetic. `BigInt` is used only to validate exact positivity/range.
- Wrong type, zero/negative, non-canonical form, fraction/exponent, or overflow fails the local fixture contract. Expected-vs-approved amount or currency mismatches map to unresolved/manual review in the test-only comparison helpers.

**Evidence limitation:** the reviewed `refund.processed` and `refund.failed` public examples use JSON-number amounts while this local profile requires decimal strings; the profile intentionally rejects those example representations. The pending/processing examples observed use strings. Before integration, reconcile this policy with current Paystack payload behavior and make an explicit per-event choice. These fixture rules do not establish merchant policy, currency support, or currency exponents; those remain unconfirmed.

## Local delivery fingerprint

This value is a **local delivery fingerprint**, not a Paystack event ID.

Inputs are: (1) an independently verified, immutable provider-account identity string for one merchant account, (2) a mode token (`test` or `live`; defining the token does **not** enable live mode), and (3) the exact received raw body bytes.

Canonical construction (all lengths are unsigned 32-bit big-endian byte lengths):

```text
body_digest = SHA-256(raw_body_bytes)
account_bytes = UTF-8(exact canonical verified account identity)
mode_bytes = UTF-8(exact mode token: "test" or "live")
preimage = UTF-8("CODERX-PAYSTACK-DELIVERY-FINGERPRINT\0v1")
         || u32be(len(account_bytes)) || account_bytes
         || u32be(len(mode_bytes)) || mode_bytes
         || u32be(32) || body_digest
fingerprint = lowercase_hex(SHA-256(preimage))
```

The account identity must be verified and canonicalized by a separate trusted process before this construction; a profile label or user-supplied account value is not sufficient. The exact canonical string is UTF-8 encoded without case folding or Unicode normalization. Length-prefixing plus domain separation prevents delimiter ambiguity. The final lowercase 64-character hex digest is the local deduplication key.

Same account + same mode + byte-identical body yields the same fingerprint. Different account, mode, or body bytes are isolated into different fingerprint namespaces/values (subject to normal hash-collision assumptions). JSON reserialization, whitespace changes, key reordering, or other byte changes produce a different body digest/fingerprint even when parsed JSON is semantically equivalent. Exact duplicate deliveries may be treated as duplicates for local delivery handling; this does not establish provider event identity and does not replace canonical payment-settlement idempotency. A changed body gets a different fingerprint and must still undergo validation/reconciliation; never treat it as a provider event-ID collision.

The test script contains a test-only implementation of this encoding. No persistence, unique index, inbox, route, or replay-state mechanism is added.

## Refund identity contract boundary

A webhook cannot, by itself, establish that the refund corresponds to an authorized local operation. The reviewed event examples use `data.transaction_reference` as a candidate original-transaction reference and `data.refund_reference` as a candidate refund reference; the latter is explicitly `null` in the reviewed pending and processing examples. Neither field is established as a guaranteed stable identifier. The four supported event examples do not establish a numeric provider refund ID or numeric original transaction ID in the body. Do not fabricate those identifiers or convert either reference into an ID. The separate refund API response example contains numeric `id` and `transaction` fields, but that does not make them fields of the webhook. The public refund-create example accepts a request `reference`, but that does not prove every event will echo it (the pending/processing examples return `refund_reference: null`). The precise current API lookup path for a null/missing event refund reference, and binding that response to the approved local refund operation, remains an integration prerequisite to verify.

Before any future refund confirmation, independently verify all of:

- provider refund ID resolved from authoritative API data and linked to the approved local refund operation;
- original provider transaction ID **and** original transaction reference against the original payment (the webhook reference is only a candidate);
- approved local refund operation and its exact requested amount/currency;
- verified provider-account identity and immutable provider mode/profile for the original payment;
- provider-API-confirmed amount, currency, and terminal refund status.

A non-null `refund_reference` may be used only as a candidate lookup/correlation value after provider documentation and API semantics are verified. Null/missing reference, missing/conflicting transaction reference, unresolved provider refund ID, account/mode/value mismatch, or nonterminal/`not_found` provider status remains unresolved/manual review. `refund.pending` and `refund.processing` are never completion. `refund.processed` does not bypass API verification. `refund.failed` does not itself prove terminal provider failure. This document does not alter or implement a refund workflow.

## Trust boundaries (must remain separate)

1. **Signature verification** establishes that the raw delivery authenticated under an explicitly approved signer. It does not establish payload truth, event identity, or account identity.
2. **Payload validation** establishes only that the body matches a local structural contract. It does not prove provider-side transaction/refund status.
3. **Transaction/refund verification** must query the provider API using the immutable approved account/mode/credential binding and check exact identifiers, amount, currency, and status. `pending` or `not_found` is unresolved, not confirmed failure.
4. **Canonical settlement/refund completion** is a separate guarded domain operation with its own idempotency, identity, persistence, and authorization controls. A valid signature or `charge.success` event must never directly imply a successful payment; a refund webhook must never directly complete a refund.

## Existing local contract mismatch to resolve before integration

The existing provider-neutral `ProviderWebhookEvent` requires `eventId`, and the existing generic webhook workflow deduplicates by that provider event ID. The R3.2 evidence review does not establish a stable Paystack event ID in delivered bodies. Do not populate that field with a transaction ID, refund ID, payment reference, or this local fingerprint. Before any Paystack adapter is wired, revise/extend the integration design in a separately authorized milestone to use the verified account + mode + exact-body local fingerprint (or a future provider event ID only if documented and verified), while retaining separate canonical settlement idempotency. No existing interface, route, schema, workflow, or settlement code is changed in R3.2.

## Fixture inventory

All fixtures are deterministic synthetic UTF-8 files under `docs/society-payments/fixtures/r3.2-paystack-webhooks/`. IDs, references, amounts, and dates are synthetic; there are no credentials or customer data. Tests read the raw bytes directly. `duplicate-delivery.json` is byte-identical to the positive `charge-success.json` fixture.

Positive:

- `positive/charge-success.json`
- `positive/refund-pending.json`
- `positive/refund-processing.json`
- `positive/refund-processed.json`
- `positive/refund-failed.json`

Negative/unresolved:

- `negative/missing-event.json`
- `negative/unknown-event.json`
- `negative/missing-data.json`
- `negative/invalid-data-type.json`
- `negative/missing-transaction-id.json`
- `negative/missing-reference.json`
- `negative/invalid-amount.json`
- `negative/invalid-currency.json`
- `negative/missing-domain.json`
- `negative/unexpected-null-values.json`
- `negative/malformed-json.json`
- `negative/incorrect-envelope.json`
- `negative/conflicting-transaction-identity.json`
- `negative/conflicting-charge-amount.json`
- `negative/conflicting-refund-identity.json`
- `negative/refund-amount-mismatch.json`
- `negative/refund-currency-mismatch.json`
- `negative/refund-reference-wrong-type.json`
- `negative/transaction-reference-wrong-type.json`
- `negative/unsupported-event.json` (`charge.failed`)
- `negative/refund-needs-attention-unsupported.json` (`refund.needs-attention`)
- `negative/duplicate-delivery.json`
- `negative/missing-refund-transaction-id.json` (missing original transaction reference)
- `negative/missing-refund-reference.json`

## Reviewed public example sources

Reviewed public GitHub examples on 2026-12-16:

- [PaystackOSS webhook event examples](https://github.com/PaystackOSS/doc-code-snippets/tree/main/src/doc/payments/webhooks/events), including [`transaction-successful.json`](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/doc/payments/webhooks/events/transaction-successful.json), whose envelope event is `charge.success`.
- [PaystackOSS refund event examples](https://github.com/PaystackOSS/doc-code-snippets/tree/main/src/doc/payments/refunds/events): [`refund-pending.json`](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/doc/payments/refunds/events/refund-pending.json), [`refund-processing.json`](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/doc/payments/refunds/events/refund-processing.json), [`refund-processed.json`](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/doc/payments/refunds/events/refund-processed.json), [`refund-failed.json`](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/doc/payments/refunds/events/refund-failed.json), and [`refund-needs-attention.json`](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/doc/payments/refunds/events/refund-needs-attention.json).
- [PaystackOSS refund API snippets](https://github.com/PaystackOSS/doc-code-snippets/tree/main/src/api/refunds), including [refund creation](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/api/refunds/create/index.js), [fetch by ID](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/api/refunds/fetch/index.js), and a [sample refund API response](https://github.com/PaystackOSS/doc-code-snippets/blob/main/src/api/refunds/fetch/response.json). The current create directory listing notes a refund-reference example update in October 2026. Exact endpoint behavior and the fetch-by-reference flow still require verification before integration.

These are examples, not a normative schema. The public examples contain demo customer information; none of it was copied into these fixtures. Field guarantees, profile-specific behavior, and current API lookup semantics remain **UNCONFIRMED** unless stated narrowly as an example above.

## Out of scope

No production event parser, Paystack adapter, provider registration, webhook route, signature-verifier connection, inbox/outbox, database/schema/migration, queue, cron, settlement, reconciliation, refund workflow, secret access, external request, live-mode support, or production operation is created or changed by this milestone.
