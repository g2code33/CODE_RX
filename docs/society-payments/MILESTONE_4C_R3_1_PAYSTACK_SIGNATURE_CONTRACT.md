# Milestone 4C-R3.1 — Pure Paystack Webhook Signature Contract

**Scope:** standalone cryptographic verification only. This module is not a provider adapter and is not registered by any route. It does not parse event JSON, access bindings/secrets, perform network requests, persist replay state, or implement webhook acknowledgement.

## Header and message

The verifier accepts the modern `Paystack-Signature` value in this form:

```text
t=<Unix-seconds>,v1=<key-id>:<128-lowercase-hex-HMAC-SHA512>[,v1=<key-id>:<digest>...]
```

It requires exactly one decimal `t` field and one or more well-formed `v1` fields. `key-id` must match the `whk_` identifier shape. Unknown well-formed header fields are ignored. Duplicate timestamps, missing signatures, malformed IDs, non-lowercase/non-hex signatures, or signatures not exactly 128 hex characters fail closed. Header length is capped at 8,192 characters.

For each allowlisted key ID present in the header, the verifier checks HMAC-SHA512 over:

```text
UTF8(<original decimal t text> + ".") || exact raw request-body bytes
```

The timestamp text as received is preserved for the MAC message; its numeric value is used for freshness only. Body bytes are copied before asynchronous crypto so a caller cannot mutate the signed input while verification is in progress. No JSON decode/re-encode occurs.

The full configured secret, including `whsec_`, is UTF-8 encoded as the HMAC key. The verifier uses Workers-compatible `crypto.subtle.importKey` and `crypto.subtle.verify` with HMAC/SHA-512. The implementation relies on the platform cryptographic verification primitive; it does not compare digest bytes with an early-exit JavaScript string comparison.

## Freshness and rotation

The default allowed skew is 300 seconds, inclusive at both boundaries. Tests may pass an explicit clock and tolerance. The caller supplies the signer keys for one profile/mode only. Key IDs are selectors, not secret lookup instructions. Any matching signature under an explicitly supplied key is sufficient; unknown key IDs are ignored if a known signature matches. If no signature uses an allowlisted ID, verification returns `unknown_key_id`.

A revoked key is removed from the caller’s key list. A header signed only by that key then fails as unknown. During an authorized rotation overlap, the caller may supply both old and new key IDs/secrets; this module does not manage rotation timing or secret storage. API credential rotation is outside this module and must not be coupled to signer rotation.

## Outcomes and limitations

Success returns `{ valid: true, matchedKeyId, timestampSeconds }`. Failure returns `{ valid: false, reason }` with a bounded reason code. No failure contains a secret, raw header, or crypto exception. The module does not log.

This verifies only that the supplied bytes match a fresh MAC under a supplied key. It does **not** establish merchant/profile/account identity, event identity, event validity, durable replay protection, body-size limits for a streamed HTTP request, secret rotation policy, HTTP response behavior, or payment/refund truth. Callers must enforce those separately. Legacy `x-paystack-signature` verification using an API secret is intentionally unsupported.
