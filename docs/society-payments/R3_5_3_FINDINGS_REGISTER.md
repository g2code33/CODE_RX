# R3.5.3 — Findings Register and Qualification Disposition

**Authority baseline:** R3.5.2 17-item register in `R3_5_2_FINDINGS_REGISTER.md`; original IDs, severity and titles are preserved. This R3.5.3 register extends evidence and decision requirements; it does not erase historical findings or treat vendor documents as qualification tests.

**Review date:** 2026-12-16. **Repository:** `/home/user/CODE_RX`; branch `arena/b3cd58be-code-rx`; starting HEAD `12e233c672763bb04e3773b0aa0e3d73b5690aef`. **R3.4B: NOT CLEARED.** **Overall R3.5.3 disposition:** decision frameworks prepared; **no product, owner, integration, archive or implementation control qualified.**

## 1. Evidence vocabulary

- **Vendor/engine documentation:** first-party public description, cited by URL in `R3_5_3_DATABASE_AND_INFRASTRUCTURE_QUALIFICATION.md` and `R3_5_3_ARCHIVE_PRIVACY_AND_RECOVERY_FRAMEWORK.md`; not an observed deployment or proof the exact feature meets Society controls.
- **Repository evidence:** historical R3.5.2 source inspection as cited in the earlier registers; not re-run as part of this documentation milestone.
- **Experiment:** a test actually run against the named target with reproducible artifact. **None were run in R3.5.3.**
- **Assumption/decision required:** no evidence yet; owner/product/organization must be selected by Society or the condition remains open.
- “Framework-ready” means a question and acceptance test are explicit; it never means the finding is closed.

## 2. Original finding inventory and current disposition

| ID | Severity | Original title (preserved) | R3.5.2 status | R3.5.3 action/evidence | Disposition after R3.5.3 |
|---|---|---|---|---|---|
| **C-01** | Critical | Same-account Worker deployment can undermine separate-D1 boundary | Open | Candidate architecture comparison; Cloudflare docs reviewed for Worker Editor/bindings, D1 batch/limits/security/Time Travel, Service Binding. No exact account/identity or DB-denial test; D1 lacks demonstrated protected asymmetric-proof procedure. Candidate gate matrix created. | **OPEN — infrastructure qualification required.** No candidate qualified. |
| **C-02** | Critical | Identity and obligation issuer lacks an independent source of truth/owner | Open | Authority ownership framework specifies Society approval and non-invented IOA appointment, canonical fields, approvals, key/revocation and direct tests. No Society appointment/source/key/owner evidence. | **OPEN — Society owner/source decision and qualification required.** Decision framework does not close the root. |
| **C-03** | Critical | Restore safety depended on unverified snapshot identity and incomplete audit data | Open | Restore framework specifies independent domains, content/sequence receipts, quarantined rebuild, point/generation evidence and external single-use epoch; D1 restore docs reviewed. No archive/product or actual restore/DR test. | **OPEN — archive, product and restore qualification required.** |
| **H-01** | High | Manual evidence and reviewer authority were too dependent on one app reviewer | Closed at architecture level | Reaffirmed: human review remains `manual_review_attested`, non-final; bank/MoMo finality requires institution-origin proof. Ghana research produced no Society-specific integration or evidence entitlement. | **CLOSED AT DESIGN LEVEL ONLY; institution-origin source and implementation tests remain required.** No human-review override. |
| **H-02** | High | Merchant profile or receiving account could be redirected by one admin | Closed at design level in R3.5.1 | No new implementation/qualification evidence. R3.5.2 immutable config/version and independent approval requirements retained. | **CLOSED AT DESIGN LEVEL ONLY; previous product/implementation tests remain.** |
| **H-03** | High | Authority compromise response was not operationally specified | Closed at design level in R3.5.1 | No compromise drill, credential revocation or forensic test in R3.5.3. | **CLOSED AT DESIGN LEVEL ONLY; incident exercise remains.** |
| **H-04** | High | Atomic settlement and webhook idempotency crossed transaction boundaries | Closed at design level in R3.5.1 | Candidate docs confirm specific primitives (D1 batch atomicity; PostgreSQL transaction/function/role features); no Society transaction or concurrency tests and no cross-store atomicity claim. | **CLOSED AT DESIGN LEVEL ONLY; selected ledger proof/transaction qualification remains.** |
| **H-05** | High | Refund limits, approvals and concurrent execution were incomplete | Closed at design level in R3.5.1 | No provider, finance policy or refund race tests. | **CLOSED AT DESIGN LEVEL ONLY; selected provider/finance qualification remains.** |
| **H-06** | High | Existing application DB/R2 paths could remain a shadow canonical ledger | Closed at design level in R3.5.1 | No new route/source inventory or cutover test; read-model and legacy migration gates preserved. | **CLOSED AT DESIGN LEVEL ONLY; cutover evidence remains.** |
| **H-07** | High | “Settlement” status could be confused with provider capture or bank payout | Closed at design level in R3.5.1 | Ghana/regulatory and product sources reviewed do not establish Society’s provider/bank semantics; disjoint event vocabulary retained. No contract/UI review. | **CLOSED AT DESIGN LEVEL ONLY; institution/provider/finance meaning must be qualified.** |
| **H-08** | High | Database privilege and separate deployment roles were underspecified | Closed at design level in R3.5.1 | PostgreSQL and managed service docs reveal owner/RLS/bypass/privileged credentials and `SECURITY DEFINER` risk. No role grants, runtime or bypass tests run. | **CLOSED AT DESIGN LEVEL ONLY; exact product/admin qualification remains.** |
| **H-09** | High | Full-content journal is a critical new store but product/privacy controls are not specified | Open | Archive/privacy/recovery framework adds data classes, legal decision questions, witness semantics, retention matrix and adversarial DR gates; Ghana Act 843/Act 772 primary text and DPC guidance reviewed. No counsel, policy, owner, product or exercise. | **OPEN — Society privacy/records decisions, qualified Ghana legal review and archive qualification required.** |
| **M-01** | Medium | R3.4B.3 independent review artifact is not present | Open | No local SQLite replay, no R3.4B.3 artifact inspected/reproduced or created. New product documentation is not a substitute. | **OPEN — historical evidence artifact/replay required.** |
| **M-02** | Medium | 234 Functions diagnostics lack full root-cause attribution | Open | No TS command, tests or typechecks run; R3.5.1 historical report preserved (root passed, Functions reported 238; 4 known and 234 unclassified). | **OPEN — pinned fresh inventory/root-cause classification required.** |
| **M-03** | Medium | Public HTTPS Authority endpoint abuse/availability policy needs exact controls | Open | Added test gates for limits, bounded parsing/crypto/provider work, burst/replay/outage and fail-closed behavior. No numeric thresholds or implementation/load tests selected. | **OPEN — measurable thresholds and endpoint qualification required.** |
| **M-04** | Medium | Queue is optional but operational delivery/dead-letter behavior has no chosen owner | Open | Retain R3.5.2 choice: omit Queue from correctness path until justified owner/retry/DLQ/alert plan; none is selected, no Queue test. | **OPEN — non-blocking only while omitted; decide before adoption.** |
| **L-01** | Low | Payment state vocabulary could overstate actual funds settlement | Closed at design level | Reaffirmed distinct provider, institution-origin, manual attestation, payout/reversal labels; no UI/provider copy test. | **CLOSED IN DESIGN ONLY; acceptance test remains.** |

## 3. Severity / closure accounting

No finding changed severity in this review. No finding was newly closed by product documentation, web research, or this framework work.

| Severity | Total | Existing design-level closed | Open / qualification required | Newly closed by R3.5.3 |
|---|---:|---:|---:|---:|
| Critical | 3 | 0 | 3 | 0 |
| High | 9 | 8 (H-01–H-08) | 1 (H-09) | 0 |
| Medium | 4 | 0 | 4 (M-01–M-04) | 0 |
| Low | 1 | 1 (L-01) | 0 | 0 |
| **Total** | **17** | **9** | **8** | **0** |

**Open IDs:** C-01, C-02, C-03, H-09, M-01, M-02, M-03, M-04. Nine older design closures are not implementation/qualification closure. R3.4B remains **NOT CLEARED**.

## 4. Candidate products and evidence limits

| Candidate evaluated | Evidence consulted | Test actually performed | Qualification result |
|---|---|---|---|
| Cloudflare D1 + Workers | Cloudflare first-party docs: batch, limits, Time Travel, data security, migrations, authorization, Service Bindings | None; no account/database/Worker touched | Not qualified for canonical ledger. Candidate for non-authoritative projection only, not an independent archive. |
| PostgreSQL engine + pgcrypto | PostgreSQL first-party docs on roles, RLS, functions and pgcrypto | None; no local or managed DB test | Not qualified. `pgcrypto` docs do not show required asymmetric signature verification; PGP signing explicitly unsupported; admin trust remains. |
| Supabase Postgres | Supabase first-party RLS and backups docs | None; no project/config/role inspected | Not qualified; owner, `service_role`/RLS bypass and backups need isolated adversarial tests. |
| Amazon RDS PostgreSQL | AWS first-party auth, PostgreSQL log export and service overview docs | None; no account/instance/key/backup touched | Not qualified; exact IAM, master/admin, log and backup controls need tests. |

Four candidate products/products families are documented for comparison, but **zero are qualified**. The sources and their limits/URLs are listed in the infrastructure qualification document. This is not an endorsement, quote or contract review.

## 5. Ghana institution-origin evidence and legal findings

- Bank of Ghana’s public FinTech pages describe regulator licensing/oversight, approved institution lists and service categories; GhIPSS public descriptions identify interoperable payment infrastructure. None found documents a Society-specific API entitlement, contract, signed transaction format or direct bank/Mobile Money evidence integration. **No integration is claimed.**
- Official Ghana Act 843 and Act 772 texts were reviewed, as were DPC-published compliance/DPIA guidance. They identify questions on purpose, minimality, retention, security, processors, data-subject rights, cross-border handling, electronic records, integrity and evidential weight. No legal conclusion, retention period for this Society, controller/processor determination, license assessment or regulator interpretation is offered. Ghana-qualified counsel and, where advised, the Data Protection Commission/Bank of Ghana must advise on the specific facts.
- The Bank of Ghana 2026 inward remittance disbursement-agent guideline is narrow to its defined activity/participants; it is not treated as a general Society payment integration or licensing rule.
- Human reviewer opinion, screenshot, SMS, receipt image and manual reconciliation cannot create institution-origin proof. Without qualified source evidence, a claim remains non-final.

## 6. Qualification order

1. Society authority appointments and data/legal decisions (C-02/H-09).
2. Product architecture and direct negative-permission/procedure/cryptographic tests (C-01/H-08).
3. Institution/provider proof source, semantics and authorized integration tests (H-01/H-07).
4. Independent archive, privacy, restore, reconciliation and single-use external epoch exercise (C-03/H-09).
5. Refund/concurrency and legacy cutover tests (H-04–H-06).
6. M-01 replay, M-02 diagnostics, M-03 measurable abuse tests; M-04 remains omitted or separately qualified.
7. Independent reviewer and separate future activation decision. R3.4B clearance is an independent prerequisite.

No sequencing step here authorizes its execution. R3.5.3 verdict is in the final report.
