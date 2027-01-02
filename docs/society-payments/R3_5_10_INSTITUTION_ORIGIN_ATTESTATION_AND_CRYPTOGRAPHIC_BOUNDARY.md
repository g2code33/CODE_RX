# R3.5.10 — Institution-Origin Attestation and Cryptographic Boundary

## Verdict

**Institution-origin attestation and independently enforceable cryptographic finality boundary: NOT PRESENT / NOT QUALIFIED in the inspected worktree.** The direct manual review accepts human-entered fields and a source label; no bank/Mobile Money feed, signed statement/API contract, issuer key, institutional identity or legal relationship was accessed. Provider signature helpers and fixtures are synthetic; current provider policy blocks operational calls. Actual historical receipts remain **UNKNOWN**.

## Facts that must remain distinct

1. User claim / optional uploaded image is not institution-origin evidence.
2. Hashing a file proves byte consistency, not who issued it or whether an account received funds.
3. Human reviewer attestation documents a decision, not bank/Mobile Money source truth.
4. Provider webhook signature, if ever verified, proves an allowlisted provider signed bytes; it does not necessarily prove payout/settlement to the Society account.
5. `confirmed` in application D1 is not an independent canonical financial fact.
6. No source-level signature helper test or fixture qualifies production key custody, deployment, parser, callback route, provider semantics or institution acceptance.

## Future envelope requirements (not selected)

Canonical signed bytes must bind issuer identity and credential version; institution and receiving account; immutable obligation intent/version and recipient; amount in integer minor units and currency; source event, transaction/reference identity and exact lifecycle status; issuance/observation time, expiry, nonce/idempotency and audience; policy version; key ID/algorithm and revocation status; evidence digest and inclusion/sequence proof. Verification must occur inside a separately controlled authority, not trust caller booleans such as `verified`, `confirmed`, `reviewSource` or `reviewed_by`. Reject ambiguous identity, wrong recipient/account/currency/amount, expired/revoked/replayed key or nonce, unsupported event, duplicate transaction and incomplete settlement. Unknown outcome remains pending/manual-review, not success or blind retry.

## Required adversarial verification

Canonicalization ambiguity, encoding/JSON duplicate keys, signature substitution, issuer and account confusion, amount/currency overflow, wrong transaction/refund identity, expiry boundary, stale/revoked key, rotation, nonce replay, duplicate and out-of-order event, forged UI/admin assertion, one-admin compromise, provider-captured versus bank-settled state, partial payout, fee/chargeback/refund, unavailable source and response loss. Use synthetic data first; any provider/institution sandbox requires separate written authorization and controlled account. No such tests occurred in R3.5.10.

**Status:** exact issuer/source/account contract not selected; key custody unknown; verifier not qualified; independent proof boundary absent; R3.5.8 condition 3 unmet; NF-01 and C-02 remain OPEN. No financial finality authorized.
