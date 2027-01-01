# R3.4B.2 — security boundary decision and disposition

## Decision

**Gateway collection, provider initialization, gateway verification, webhook settlement, reconciliation, and gateway refunds remain disabled.** The repository's existing single D1 binding cannot provide a database identity distinction between an authorized application call and arbitrary SQL executed with that same binding. The change therefore does not present a trigger, marker, nonce, caller-supplied token, hash, synthetic evidence row, or D1 batch as authorization. Trigger guards are defense in depth for ordinary DML only; they are not a security boundary against code that can issue DDL or remove those triggers.

Direct bank-transfer and Mobile Money payment submissions/review remain separate application workflows; they are not evidence of provider settlement and are outside this gateway boundary decision.

## Threat model

| Threat | What this code can establish | Disposition |
|---|---|---|
| A. Defective or malicious application code invoking the normal payment service | Gateway routes and provider workflow entry points fail closed; creating a request that approves `gateway` is rejected. | **IMPLEMENTED / LOCALLY VERIFIED** as code-path blocking, not protection from an actor able to alter and redeploy the Worker. |
| B. Direct SQL writer with the same D1 binding capability as the application | D1 receives SQL through `prepare`/`run`, `exec`, and `batch`; triggers evaluate SQL state, not caller identity. The D1 API documents no per-statement caller identity or row-level capability that a trigger can inspect. A D1 binding is a capability granted to the Worker. | Gateway DML is rejected by required guards when intact; a same-capability writer who can alter schema can remove/replace those guards. **NOT IMPLEMENTED** as a complete separation from that writer. Gateway stays blocked. |
| C. Compromised provider adapter | The adapter's returned values are not independent proof if the adapter itself is compromised. | No real provider adapter is included or enabled. A future settlement authority must independently authenticate provider responses and minimize adapter authority. |
| D. Forged or replayed provider evidence | A local row, digest, nonce, marker, status, or test callback is caller-writable SQL data and cannot authenticate itself. | Synthetic evidence is never accepted as gateway clearance; provider operations remain disabled. Independent cryptographic/API verification and replay controls are **NOT IMPLEMENTED**. |
| E. Snapshot restoration or stale-state replay | A mutable barrier in the restored database cannot establish freshness or prove complete reconciliation after restore. | No gateway restore clearance is accepted. Independent snapshot identity, an external monotonic epoch/manifest, complete intent reconciliation, replay prevention, freshness, and stale-clearance invalidation are **NOT IMPLEMENTED**. |

## What D1 documents support (and do not support)

- A Worker accesses D1 using a configured binding and D1's SQL statement API. Prepared statements bind values, while `exec` accepts SQL text. D1 `batch()` is documented to execute statements sequentially as a transaction and roll back the batch if a statement fails. This is transaction behavior, **not** an authenticated write capability or proof of provider provenance.
- Workers bindings are documented as resource capabilities supplied to the Worker. Cloudflare's D1 proxy tutorial describes access controls and table allowlists as application/API logic around D1, rather than documenting a trigger-visible SQL caller identity, per-table grants, or a read-only D1 query role. This review does not invent those capabilities.
- D1 is SQLite-compatible and documents SQL/SQLite conventions. This is enough to reject a design that depends on an undocumented authorization marker visible inside a trigger; it is not production qualification of this repository's trigger definitions. Exact Cloudflare D1 support/behavior for `DROP TRIGGER`, trigger execution, `INSERT OR REPLACE`, recursive triggers, migration rollback, and this project's batches remains **EXTERNALLY UNVERIFIED**. The Worker binding exposes the database API, and the repository's schema installer itself issues trigger DDL through that binding; without a separate D1 qualification, the design cannot rely on an undocumented barrier preventing same-binding code from changing guards.
- A distinct Worker reached through a Service Binding can provide a code-level service boundary, but merely moving code is insufficient if the caller retains a D1 binding to the same canonical ledger. A defensible future design must keep the canonical settlement database binding and provider verification secrets exclusively in a separately deployed, independently reviewed settlement authority. The general application must have no write-capable binding to canonical payment/allocation rows; it should submit narrowly scoped commands. That trusted authority must validate provider evidence itself and make idempotent, atomic ledger decisions. This infrastructure is not provisioned or implemented in R3.4B.2.

References: [D1 Database API](https://developers.cloudflare.com/d1/worker-api/d1-database/), [D1 SQL statements](https://developers.cloudflare.com/d1/sql-api/sql-statements/), [Workers bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/), [Build an API to access D1 using a proxy Worker](https://developers.cloudflare.com/d1/tutorials/build-an-api-to-access-d1/), and [Service bindings](https://developers.cloudflare.com/workers/runtime-apis/bindings/service-bindings/).

## Implemented local defenses

- Gateway request creation, attempt initialization, verification, recovery, webhook handling, and reconciliation are blocked. No synthetic restore callback is accepted. No live operation is enabled.
- Required SQLite triggers reject inserts/updates for gateway attempts and reject provider-sourced payment records, confirmation, and allocation. These are defense-in-depth DML guards only; they are not claimed to resist a same-capability actor that can change DDL.
- Attempt `public_ref` is included in immutable-update protection. Attempt and reservation `BEFORE INSERT` collision guards reject replacement of existing protected identities. Attempt deletion is rejected. The reservation migration backfill is idempotent without `INSERT OR IGNORE`, so installed conflict guards do not prevent a legitimate no-op replay.
- Trigger readiness now compares the exact stored definition after removing only SQLite's `IF NOT EXISTS` header normalization. It does not collapse whitespace or treat comments as equivalent.
- Society Payment schema target is version 14. It is stamped only after additive migration, required indexes, and the full required trigger set report success. SQLite tests do not prove D1 batch atomicity.

## Required future work before any gateway can be re-enabled

1. Deploy and security-review an isolated settlement authority with exclusive write access to canonical payments and allocations; remove that authority from the normal application D1 binding.
2. Verify provider evidence in the settlement authority using authenticated provider signatures or independent authoritative lookup, with account/amount/currency/reference binding, freshness, idempotency, and replay prevention. A compromised adapter must not itself be the sole verifier.
3. Implement independently retained restore manifests bound to snapshot identity and a monotonic external epoch; reconcile every outstanding intent and prevent stale clearances from surviving restore.
4. Qualify D1 behavior and the full migration orchestration in an isolated Cloudflare test account before deployment. This task did not provision or access one.
5. Obtain a fresh independent security review before changing the disabled policy.

Until all prerequisites are met and reviewed, gateway functionality must remain blocked. This document does not clear R3.4B or authorize R3.4C, Paystack, deployment, or production activation.
