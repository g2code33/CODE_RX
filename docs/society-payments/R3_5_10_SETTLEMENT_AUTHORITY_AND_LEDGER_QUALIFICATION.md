# R3.5.10 — Settlement Authority and Ledger Qualification

## Verdict

**Settlement Authority (SA): NOT IMPLEMENTED / NOT PRODUCT-SELECTED / NOT QUALIFIED.** No independent canonical ledger or protected procedure was demonstrated in this checkout. The application D1 and trigger set are not a qualified SA. No DB account, role, procedure, isolation or DDL privilege test was run.

## Current source boundary

Untracked direct-review code writes confirmed payment/allocation using reviewer-entered assertions in the app D1 path. Provider verify/webhook helpers can write confirmed/allocation but policy blocks their normal use. Schema setup/migration/trigger replacement is integrated with the app `DB` binding in the tracked diff. Triggers check relational consistency and allocation ceilings; they do not authenticate caller or bank origin. Reports, receipts and balances consume app status/allocation. No canonical SA trust boundary is visible in source/config reviewed here.

## Future minimum contract (design only)

Only fixed protected transitions may make finality after independently validating issuer, account, obligation intent/version, amount/currency, exact source event/status, signature, expiry/revocation and one-use nonce. Atomically consume evidence and intent, record immutable event, balanced postings per currency, allocation/projection outbox and idempotent outcome. Use serializable/CAS semantics, uniqueness, race-safe caps, no over-allocation, linked compensation for refund/reversal, explicit `outcome_unknown`, replay-safe restore and independently witnessed high-water. The runtime/app principal must lack base-table DML/DDL, trigger/procedure replacement, grant, audit rewrite and archive-delete rights. Deployment/DDL identity is separately governed. A second Worker or database alone is not a trust boundary unless actual principals and grants prove isolation.

## Qualification evidence required

Product capability evaluation, Society accounting policy and owner, signed source contract, actual identity/grant graph, negative app/PHANTOM/runtime SQL+DDL tests, trigger/procedure replacement attempts, concurrency/replay/restore tests, balanced journal reconciliation, independent cryptographic/database/accounting review, exact build/schema hashes, durable audit/archive, operational rollback and explicit authorization. No candidate product or owner is selected. SQLite is supplemental only, not D1 qualification.

**Status:** SA/ledger not present or qualified; C-01/C-02/NF-01 remain open; no accounting conclusion, settlement authority or release permission follows from this report.
