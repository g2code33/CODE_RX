# R3.5.4 — Product Selection Decision Pack

**Purpose:** prepare a Society decision about which candidates (if any) should enter later isolated technical qualification. This is neither vendor approval nor qualification.

**Baseline:** R3.5.3 evaluated Cloudflare D1, PostgreSQL, Supabase Postgres and Amazon RDS PostgreSQL using first-party product/engine documentation. Product outcomes were **zero qualified**; no account, service, plan, database, role, contract or backup was tested. R3.5.2 §22 requires a proof-gated transactional ledger, no canonical D1, independent authority and complete independently witnessed event archive. R3.4B remains **NOT CLEARED**.

## 1. Decision requested from Society

D-06 should decide **which named candidate(s) may be considered for a separately authorized, synthetic-data qualification exercise**, or whether to defer/reject all candidates. It must not purport to select the production system, approve an account, authorize procurement/provisioning, close C-01/C-03/H-09, or turn on any provider or settlement operation.

Before a hands-on test is commissioned, Society should decide and record:

1. The approved data classification, purpose, jurisdiction/residency and contract constraints (with Ghana-qualified counsel/privacy owner as appropriate).
2. The exact threat boundary and adversaries: compromised general app/Worker Editor, CI/deployer, app D1 writer, runtime DB principal, procedure owner/migrator, cloud/account root, verifier/key custodian, archive operator, backup/restore admin and colluding roots.
3. Required architecture: canonical ledger cannot be D1 under current design; runtime has no arbitrary table DML/DDL; proof validation and nonce consumption must be inseparable from authorized transition; app data is non-authoritative; archive/restore state external to restored DB.
4. Required asymmetric proof primitive and where it executes. Existing PostgreSQL `pgcrypto` documentation does not establish asymmetric signature verification; D1 documentation does not establish a protected in-transaction proof procedure. If a separate service/function is proposed, Society must approve its trust boundary and demonstrate a DB-capability writer cannot bypass it.
5. Whether to test one or multiple vendors in parallel; procurement/free trial constraints, budget ceilings and who can administer test resources; no account creation until separate written technical test authorization.
6. Qualification evidence repository, independent test lead, witness, data deletion/cleanup and test stop authority.
7. Acceptance thresholds for RPO/RTO, concurrency/latency, audit gaps, outages, retention and costs—set before testing, not adjusted after a failure to obtain a pass.

No product can pass by name, vendor documentation, certification, marketing statement, product demo or successful application-layer test alone.

## 2. Candidate comparison from R3.5.3 baseline

| Candidate | Existing documented strengths relevant to test | Material gaps / adversarial risks | What evidence is documented vs absent | Society decision option |
|---|---|---|---|---|
| **Cloudflare D1** | Cloudflare documents prepared SQL through Worker bindings; `batch()` executes ordered statements in a SQLite transaction and rolls back on failure; Time Travel is automatic with plan-based 7/30-day windows; D1 security docs state at-rest encryption/TLS; Workers roles and binding rules are documented. | Binding holder can issue SQL through Worker; no demonstrated native per-table role/protected fixed procedure preventing arbitrary DML; no demonstrated built-in in-transaction asymmetric proof verifier; a Worker deployer can change code with its bindings; per-DB single-threaded; Time Travel in-place restore is not two-domain archive or external epoch. | First-party docs only; no actual account or D1 tests. Product documentation does not prove exact account authorization, restore identity, data residency, current plan or Society-specific contract. | Consider only as a **non-canonical projection** candidate under separate authorization. Do not select as canonical ledger on present evidence. If Society wishes to reconsider, it first needs a materially different independently qualified trust architecture; no exception implied. |
| **PostgreSQL engine (self-managed / managed family)** | Engine documents transactions, roles/grants, functions, `SECURITY DEFINER`, RLS and isolation semantics; potential to separate runtime DML, migrations and read privileges more precisely than binding-only D1. | Table owner/superuser and `BYPASSRLS` roles bypass protections; function owner/search_path/PUBLIC EXECUTE can create privilege escape; `pgcrypto` provides digest/HMAC/PGP encryption but docs state no PGP signing support and require trust in DB/system admins; no vendor-independent backup, audit, HA or HSM guarantee. | Engine documentation; no exact engine version/build, extension, role, signature function, restore, audit or workload experiments. | Possible **engine architecture** to take into product qualification if the exact proof-verification approach and administrator separation are demonstrated first. |
| **Supabase Postgres** | Managed Postgres candidate; first-party docs discuss RLS, grants and project backups/PITR. | Supabase docs warn table owners/views and service-role/secret can bypass RLS; elevated keys must remain server-side; project owner/control plane and backups are influential. RLS is row filter, not append-only audit. Plan-specific restore and role restrictions need direct adversarial test. | First-party docs only; no Supabase project, plan, region, backup configuration, key, grant, role or restore inspected. | Candidate for isolated qualification only if Society accepts provider/control-plane, residency, contract, key and role model after governance review. Not selected or qualified. |
| **Amazon RDS PostgreSQL** | AWS docs describe PostgreSQL managed service, IAM database authentication options, engine log export and automated backups/PITR (overview states up to 35 days); standard PostgreSQL features may support role separation. | AWS account/IAM, KMS, DB master/owner, parameter/extension availability and backup control plane remain privileged. Logs/backups require configuration and do not automatically give an independent immutable journal. Restore visibility and cross-account independence untested. Do not assume `pgcrypto` is available/configured or provides required asymmetric verification. | First-party AWS/engine docs only; no AWS account, service tier, instance, IAM/KMS/log settings, external backup vault, extension or restore test inspected. | Candidate for isolated qualification only if actual plan/config and cross-domain control are approved. Not selected or qualified. |

### Relative conclusion (not a vote)

The PostgreSQL family appears more promising for further evaluation of native roles/transactions than D1, but exact R3.5.2 proof-in-transaction enforcement is **not demonstrated** for PostgreSQL engine, Supabase or RDS. Supabase/RDS are distinct administrative products and must be tested separately, not treated as interchangeable. Society may decline all candidates. Do not implement a broad-DML Authority Worker as a fallback. If no candidate can prove the required cryptographic transaction gate and independent recovery, keep relevant channels disabled and commission a different design.

## 3. Evidence classes for the decision

- **Available baseline evidence:** R3.5.3 public vendor/engine documentation comparisons; URLs and limitations retained in `R3_5_3_DATABASE_AND_INFRASTRUCTURE_QUALIFICATION.md` §6. These establish only that a documented feature is described by its publisher.
- **Not received:** product terms, data processing agreements, residency/subprocessor statements for chosen plan, exact account role exports, support responses, proof that controls are enabled, signed restore records or Society risk acceptance.
- **Not independently verified:** any deployment-specific enforcement, direct SQL denial, signature validity, audit coverage, archive independence, backup deletion resistance, restoration outcome or performance objective.
- **No technical qualification:** zero hands-on tests were performed. Product acceptance cannot be inferred from source-document review.

## 4. Future hands-on adversarial qualification exercise (requires separate written authorization)

### Stage 0 — Governance and safe test setup

- Confirm D-01 through D-10 and D-15 decisions that affect owner, data, product jurisdiction, access and recovery; appoint technical test owner and reviewer from the roles matrix.
- Approve bounded written scope: named isolated test accounts/regions/services, synthetic records only, exact candidate/version/plan, maximum spend, test principals, test window, stop authority, destruction/retention plan and no production identifiers/credentials.
- Establish independent evidence capture (commands, tool/API raw output, logs, timestamp, configuration and hash); preserve initial/final role graphs. No real key material or real payment/customer data.
- Verify system is non-routable to payment/provider live endpoints and cannot make financial calls; no Paystack/live provider credential. This is a test-safety gate.

### Stage 1 — Design and admin-boundary challenge

1. Map every human, CI, cloud, database, key, provider and archive principal and control plane. Have tester act as general app deployer, Worker Editor, app-D1 writer, read model, runtime, migration, DB owner/root, archive admin and restore admin in isolated roles.
2. Try to acquire or add binding/credential; change code/config to exfiltrate accessible secrets; access other project/resource; impersonate a role; disable audit; replace procedure or key registry; use temporary objects/search path; exploit owner/RLS/BYPASSRLS; alter backup retention; delete both archive domains.
3. Expected: app-side identities cannot access canonical authority, secrets or archive; runtime cannot DML/DDL except exact approved calls; no single operator can rewrite code, key, data and independent audit in combination. Record all denials and any successful capability. A successful bypass is failure/stop, not a waiver.

### Stage 2 — Cryptographic/procedure enforcement and one-use transition

- Obtain exact schema, procedure/function source/build hash, role grants, extensions, key registry and canonical serialization test vectors.
- Submit valid synthetic issuer/provider/institution proof vectors; then alter one field/byte, algorithm, signature, key ID, issuer, revocation, audience, domain, version, nonce, expiry, amount/currency, account/destination, event ID, source status and environment.
- Test one signer twice, two signatures sharing one identity/domain, one verifier compromised, revoked key after issuance, rotation race, stale intent and conflicting identifier reuse.
- Attack with direct SQL/API bypass and a DB-capability principal. Interleave proof validation with concurrent updates, transactions, rollback, crash and lost acknowledgement.
- Expected: invalid proof rejected inside protected boundary; nonce/evidence used exactly once in same transaction; one unique event/allocation or no final state; no app-only boolean or best-effort trigger. If product cannot enforce proof in that trust boundary, reject.

### Stage 3 — Concurrency and failure semantics

- Race duplicate settlements, same transaction under two intents, same event ID with altered payload, concurrent allocations/refunds at and over cap, repeated procedure/API calls, outbox retry and clock/replay cases.
- Inject failure after each statement, transaction commit, archive append, first/second archive acknowledgement, finalization, provider stub effect and process restart. Simulate lost, delayed, duplicated and reordered messages.
- Expected: atomic DB transition, durable `journal_pending` when incomplete, no distributed-atomicity claim, idempotent retry, no repeat external side effect where source semantics permit, unknown outcome remains non-final pending independent reconciliation.

### Stage 4 — Archive/privacy/audit/recovery

- Demonstrate archive A/B operators/control planes and key custody are independent; use signed inclusion receipts tied to exact event digest/sequence. Attempt omission, alteration, reordering, forged/replayed receipt, deletion, retention-policy downgrade, key compromise, split-brain, shared root and audit export loss.
- Run privacy tests across DB, archive, logs, snapshots, backups and exports under preapproved synthetic data policy: least privilege; access and failed access; legal hold; expiry/deletion; restore after deletion; key rotation and independently verified copies. Do not test live member records.
- Restore stale snapshot into isolated new generation; prove platform restore operation/point; reconstruct from both full-content archives; reconcile event roots, balances, allocations, refund reservations and intentionally uncertain synthetic external events; attempt replay of epoch/certificate and local restore marker.
- Expected: exact clean rebuild and read-only quarantine or disabled result; independently verified RPO/RTO; missing evidence blocks finality. Snapshot never enables itself.

### Stage 5 — Availability, abuse and operator exercises

- Under agreed synthetic limits, measure throughput, latency, queue depth, lock contention, backup size, restore time, archive outage, provider-stub rate limit, malformed request burst and valid replay flood. Test audit/alert gap and stop/revoke path.
- Expected: approved thresholds met without relaxing proof; predictable 429/503, backpressure and safe fail-closed state; alert receipt and accountable response; no request causes provider/live financial effect.

### Stage 6 — Evidence review and disposition

- Independent reviewer validates chain of custody, exact product/version/config, identity matrix, raw attack output, logs, code/procedure hash, acceptance thresholds and retest.
- Record every pass/fail/deviation, residual risk, issue owner, retest and signed reviewer conclusion. Any unresolved Critical/High or untested path means **not qualified**. Society governing body separately accepts candidate for a later milestone; qualification is not production approval.

## 5. Candidate-specific questions before Society vote

### Cloudflare D1

- Is the proposed scope strictly a rebuildable projection? If canonical use is requested, what changed architecture provides native or independently protected roles, proof validation, account/deploy denial, external audit and full independent restore? What test falsifies this claim?
- Who controls Worker Editor, D1 binding, database ID, account root, Time Travel restore and migrations? Does Worker Editor deployment permit access to a binding under exact isolated test? How are any findings exported?
- Does plan/region/contract match size, data residency, retention, support and D1 Time Travel expectations? Distinguish encryption vendor claims from admin confidentiality and append-only evidence.

### PostgreSQL engine

- Which exact engine version/distribution, extension binaries, role owners, function security mode, `search_path`, public grants, transaction isolation, backup and audit configuration will be tested?
- Where does asymmetric signature verification run? Who can modify verification function/key registry? Can a direct database writer or owner bypass it? If only HMAC, how is secret protected from database/system admins and what compromise does it withstand?
- What independent provider administers backup/restore and logs, and how are full event payloads copied/verified independently?

### Supabase Postgres

- Which exact plan, project owner/admin, API exposure, service-role/secret key, default grants, RLS tables, views/functions and network controls exist? Can service-role, table owner or project admin read/change the event and RLS policy?
- How are daily backups/PITR enabled and retained on the exact plan; how are restore, role credentials, object store data and point identity handled? What copies remain after deletion?
- Can a secondary archive and audit domain be administered without the project owner’s unilateral control?

### Amazon RDS PostgreSQL

- Which exact AWS account/organization, IAM roles, master-user custody, KMS keys, subnet/network, IAM DB auth, parameter group/extensions, TLS, log exports/retention and backup plan are in scope?
- Are snapshots/logs protected from instance/account root deletion? Is cross-account/independent copy supported under Society-approved control? Are RPO/RTO and restore-operation identity demonstrated?
- Is an independently tested transaction-signature verification capability available for the chosen engine and admin boundary? No assumption based on the RDS label or PostgreSQL availability.

## 6. Product decision record template

```text
Decision ID: D-06 / D-07 / D-08 (as applicable)
Candidate(s) authorized for isolated qualification only:
Candidate(s) rejected/deferred and rationale:
Outcome: NOT YET PRESENTED | NEEDS MORE EVIDENCE | DEFERRED | REJECTED | APPROVED
Approving Society body/delegation, quorum and conflicts:
Decision date:
Exact qualification scope, synthetic-data boundary and spending/time limits:
Prohibited resources/actions:
Evidence owner and independent reviewer:
Success thresholds and stop criteria (fixed before test):
Evidence references / hashes / review date:
Conditions and expiry/reconsideration date:
Explicit statement: no product qualification, implementation, procurement, live provider, settlement or deployment authorization:
```

## 7. Current disposition

- D1, PostgreSQL engine, Supabase Postgres and Amazon RDS PostgreSQL remain **candidates only**; none selected and none qualified.
- The Society must first resolve applicable governance, data, privacy, key, risk and test-authority questions. A product selection vote must specify whether it authorizes only an isolated adversarial test, never provisioning by implication.
- Evidence received for a hands-on test: **none**. Qualification experiments performed: **zero**. Production, Cloudflare, Supabase, AWS and provider accounts were not accessed.
- C-01/C-03/H-09 remain open. No product decision closes those findings.
