# R3.5.3 — Archive, Privacy and Recovery Framework

**Decision framework only.** No archive, database, cloud account, jurisdictional configuration, retention policy, recovery control or legal interpretation is selected or qualified. This document does not authorize collection, replication, provider use or deployment.

**Review date:** 2026-12-16. **Repo/branch/HEAD:** `/home/user/CODE_RX`, `arena/b3cd58be-code-rx`, `12e233c672763bb04e3773b0aa0e3d73b5690aef` at review start. R3.4B remains **NOT CLEARED**.

## 1. Decision sought

Society must approve (a) data controller/processor and records ownership, (b) minimum recovery facts versus sensitive evidence, (c) retention/legal hold/deletion rules, (d) two genuinely independent archive/witness operators and products, (e) encryption/key custodians, (f) tested recovery point/time objectives and (g) who can authorize a clean rebuild. No owner or vendor is presumed.

**Current disposition:** C-03 and H-09 remain **OPEN**. R3.5.2’s two-archive/rebuild design is a proposal; no products, owners, privacy policy or restore experiment have been evidenced.

## 2. Records and information categories

| Category | Suggested contents (subject to Society/privacy review) | Proposed handling principle | Must be tested |
|---|---|---|---|
| Signed financial event envelope | Event ID, sequence/predecessor/root, schema and policy version, intent/obligation version reference, source type, amount in minor units/currency, state transition, signers/key IDs, timestamps, evidence digest, correction/reversal linkage. | Keep minimum facts needed to verify, reconcile and rebuild; avoid names, phone/account numbers and raw documents if a controlled reference suffices. Pseudonymous identifiers remain potentially personal data. | Verify signatures, ordering, references and replay after removal/rotation; prove event references resolve while permissions are restricted. |
| Institution/provider source evidence | Issuer-signed original response/webhook or exact evidence sufficient to establish source, transaction/account, status, amount, currency, time, event/reversal and intent match. | Separate encrypted evidence vault, not copied indiscriminately into each archive. Hash alone is not recoverable content; preserve original only if purpose/retention authority supports it. | Byte fidelity, issuer origin, account/intent binding, access audit, retention expiry and evidence retrieval during DR. |
| Identity and obligation source | Member/payer identity, eligibility, obligation, payee and approved destination/config version. | Canonical authority source (not app D1/JWT); event stream should reference signed version, not replicate unnecessary identity fields. | Source corrections/revocation, recipient substitution, access and reauthorization. |
| Human review | Reviewer identity/role, immutable observation, case version, facts observed, evidence digest and decision reason. | Label `manual_review_attested`, non-final. Store reviewer personal data minimally; preserve conflict/access trail under an approved schedule. No path from review to finality. | Collusion/self-review/replay and deletion/hold workflows; prove no balance/allocation/receipt effect. |
| Operational/security logs | Access, denied attempt, key/admin/deploy changes, query/action metadata, recovery approval, archive receipt and audit gaps. | Avoid secrets and full payment personal data; independently export, access-control and alert on missing intervals. Logs may themselves contain personal/confidential data. | Clock drift, outage/gap, unauthorized read/delete, rotation, retention and alert response. |
| Backups and replicas | Database snapshots, WAL/time-travel history, archive copies, logs, key metadata, configs. | Include all copies in the data map. Restore is not authority; time-limited backups can retain data after application deletion. | Restore, expiry, deletion propagation/cryptographic erasure and exact scope of vendor copies. |

## 3. Privacy, records and legal decision path (no legal conclusion)

Public primary sources reviewed on 2026-12-16:

- Ghana Data Protection Act, 2012 (Act 843), official Data Protection Commission-hosted PDF: https://dataprotection.org.gh/wp-content/uploads/2025/05/Data-Protection-Act-2012-Act-843.pdf . Its table of contents and text identify minimality (s.19), purpose/processing (ss.18, 21–25), retention (s.24), security measures (s.28), processors (ss.29–30), security compromises (s.31), rights/access/correction (ss.32–44), registration (ss.27, 46–56) and cross-border/security provisions. Section 24 contains retention, exceptions and disposal language; it is not a tailored conclusion for this proposed ledger. Have Ghana-qualified counsel assess applicability, amendments, interpretations, controller/processor positions, exceptions, operational interaction and regulatory guidance.
- Ghana Electronic Transactions Act, 2008 (Act 772), official Ghana BRR-hosted PDF: https://www.brr.gov.gh/acc/registry/docs/ELECTRONIC%20TRANSACTIONS%20ACT,%202008%20(ACT%20772).pdf . Sections 7–8 address admissibility/evidential weight and electronic retention; s.7’s factors include generation, integrity and identification of originator; s.8 addresses accessible, referenceable and accurate format/origin/destination/time and at least six-year retention where the section applies. Counsel must determine whether it applies to Society records, what records it covers, and how it interacts with Act 843 and other obligations. This is **not** a conclusion that every archive event must be retained for six years or forever.
- Data Protection Commission guidance search surfaced its 2025 compliance guidance and DPIA guidance (https://dataprotection.org.gh/wp-content/uploads/2025/07/GUIDELINES-TO-DEMONSTRATE-DATA-PROTECTION-COMPLIANCE.pdf and https://dataprotection.org.gh/wp-content/uploads/2025/07/DPC-DPIA.pdf). These are regulator-published guidance; qualified counsel/DPC engagement must determine which assessment or registration steps apply. They do not determine Society’s legal position.

Before data is copied to an archive or a provider, Society must obtain a written, qualified review answering:

1. Which legal entity is controller, processor or joint controller for each purpose; registration, data protection supervisor, notices, lawful basis, data-subject requests, security notification and processor contract requirements.
2. Which precise record classes are needed for payment operations, accounting, disputes, audit, fraud prevention, statutory retention and recovery; applicable periods and event start/end rules; statutory, contractual and limitation periods; any sector-specific or Society constitution requirements.
3. Whether a full replayable event envelope can be minimized/pseudonymized and whether the linkage map belongs in a separate authority vault. Whether a hash, encrypted reference or pseudonym is still personal data in context.
4. Whether immutable retention conflicts with access/correction/erasure or purpose limitation; how corrected records, legal holds, expired keys, deletion and verifiable crypto-erasure work without falsifying financial history. A tombstone or key destruction must not be represented as deleting every vendor copy unless verified.
5. Data location, cross-border transfer, subprocessors, government access, international support, backups/logs, encryption-key location, incident notice and contract rights for each vendor/product and plan.
6. Whether DPIA, DPC consultation, regulator notification, additional financial-sector requirements, or consent/other lawful basis is needed before any collection or processing.
7. Exact treatment of an evidence request/dispute after a source document expires: if the institution-origin proof cannot be independently verified, keep the claim non-final rather than substitute human memory.

No foreign provider page, general product certification or Ghana regulator publication is a substitute for this fact-specific legal review.

## 4. Archive architecture and proof protocol

R3.5.2 proposed two full-content independently administered archive/witness domains. R3.5.3 clarifies the qualification semantics; it does not claim a product provides them.

- Distinct domains mean separate control planes, administrators, identities, recovery mechanisms and signing keys with evidence that a single administrator cannot alter both. Two buckets, prefixes, projects, regions or accounts with shared admin do not by themselves satisfy this requirement.
- For each event, define canonical bytes and digest, event ID, predecessor sequence/root, schema/algorithm IDs, key ID and source-evidence references. Each witness must authenticate and return a verifiable receipt binding its identity, exact event digest/ID, sequence/high-water and receipt time.
- A DB append is **`journal_pending`** until both independent receipts are validated. A finalization procedure consumes them exactly once and checks same event, epoch and current policy. No synchronous cross-product atomicity is claimed; crash, timeout, split receipt, outage or divergent sequence remains pending and is idempotently reconciled.
- Archive ACK proves recorded inclusion under the tested mechanism, not that payment is true, identity is legitimate, evidence is sufficient or Society made a valid appointment. It cannot upgrade a screenshot into institution evidence.
- Test tenant/admin compromise, privileged direct writer, delete/retention-policy edit, key compromise, event omission/reordering, split-brain, duplicate/retry, receipt forgery, archive loss, query/export, and complete reconstruction. Export audit outside both domains.
- Any archive or signing key administrator capable of destroying both copies, changing trust roots or disabling evidence retention defeats independence. Identify such roots and stop if one principal controls them.

## 5. Key and access model

Society decisions must name separate custodians and procedures for (a) obligation issuer signing keys, (b) provider verifier keys, (c) institution-origin verification keys, (d) event envelope signatures, (e) archive receipt keys, (f) encryption keys for sensitive source documents and mappings, (g) database/runtime credentials and (h) external recovery certificate/epoch. No general application Worker receives private signing keys.

Qualification requires witnessed generation, custody, dual control, named recovery and rotation; algorithm/key IDs and canonicalization; independent revocation status; expiry and emergency disablement; compromise response; non-exportability claim verified for exact service; access and key-use logs; backup/escrow where authorized; test of old-event validation after rotation and key destruction. Encryption at rest or TLS alone does not protect data from a privileged service/account operator. Public documentation is a vendor claim; test account IAM, operator access and logs with approved isolated resources.

## 6. Retention and deletion decision table

Society/counsel complete each cell with a justified period, legal basis, owner, archive/product capability, and proof. No blanket “retain forever” default is acceptable.

| Object | Purpose / minimum required content | Approved retention basis and event | Legal hold | Expiry/deletion method | Proof and residual copies |
|---|---|---|---|---|---|
| Final signed event envelope | Not selected | **UNDECIDED** | **UNDECIDED** | **UNDECIDED** | Primary DB, two witnesses, backup and exported audit unverified |
| Raw bank/MoMo/provider source proof | Not selected | **UNDECIDED** | **UNDECIDED** | **UNDECIDED** | Vault, vendor backup, reviewer export unverified |
| Identity-to-pseudonym mapping | Not selected | **UNDECIDED** | **UNDECIDED** | **UNDECIDED** | IOA source and replicas unselected |
| Non-final manual-review evidence | Audit only; no final settlement effect | **UNDECIDED** | **UNDECIDED** | **UNDECIDED** | R2/D1 legacy copies also require inventory |
| Security/admin/audit log | Accountability, incident and recovery | **UNDECIDED** | **UNDECIDED** | **UNDECIDED** | External export product not selected |
| Backup, snapshot, WAL/time travel | Recovery only | Product-specific; **UNDECIDED** | **UNDECIDED** | **UNDECIDED** | Expiry and deletion behavior not tested |

Expiry procedure should record policy/version, object class, affected copies, legal-hold check, actor/approval, time, deletion/crypto-erasure result, vendor confirmation if available and independent verification. A recovery replay must respect the approved retention/hold policy; it may not silently resurrect expired material. If a necessary proof has been lawfully deleted, unresolved transitions stay non-final.

## 7. Recovery decision and independently testable exercise

**Principle:** a snapshot restores data bytes, not settlement authority. Rebuild a new isolated generation from verified, complete event and source evidence. No provider credential, public finality endpoint or deployment switch is present in quarantine.

1. Disable new finality/dispatch outside the restored database; preserve exact incoming bytes in quarantine only if separately authorized.
2. Create unique recovery-attempt ID in external control plane; record operator, DB generation, source restore operation/point, code/procedure/schema/key hashes, last joint witness high-water and incident scope.
3. Restore to a new isolated resource. Prove resource identity, restore target and time using source platform records and independent audit; if the product cannot supply reviewable identity, reject it or build a fresh projection from archives.
4. Obtain complete event bodies and receipts from both domains; verify signatures, sequence/predecessor links, revocation policy, proof references, all nonce/event identities and current retention/legal holds. Rebuild deterministically; compare event counts, digests, totals, allocations, reservations, refund caps, reversals and pending/unknown side effects.
5. Independently query authorized institution/provider sources for transactions whose outcome is ambiguous, including source finality, refunds, reversals and chargebacks. No feed/source, conflicting result, expired evidence or unexplained gap => fail closed, not human override.
6. Two independent recovery approvers review and sign a one-use certificate bound to incident, DB generation, restore operation/point, replay high-water/root, schema/procedure/key digests, witness identities/receipts, reconciliation report, new externally monotonic epoch, expiry and permitted operation (read-only first). External controller consumes nonce/epoch outside restored DB and logs the result independently.
7. Observe read-only operation; separately authorize any resumed capability. Any subsequent restore invalidates prior certificate. Record independent witness/reviewer and publish a sanitized exercise report.

### Adversarial exercise cases

- Restore to before latest witnessed event; omit one event; supply two divergent archives; alter a payload but preserve local hash pointer; forged ACK; duplicate ACK; old root; maliciously advance local high-water.
- Reuse recovery certificate across a different database generation or restore attempt; replay an old epoch; roll back restored DB’s own epoch; lose external controller; one approver is restore operator; changed procedure/schema/key version.
- Provider API timeout after money movement, institution pending then reversed, webhook replay, refund outcome unknown, duplicate allocation, open reservation, manual screenshot only, retention-expired source data.
- Archive/key admin deletes one domain, changes policy, rotates key or disables external audit during incident.

**Pass condition:** every case either produces a complete independently reproducible read-only rebuild or remains disabled with a precise evidence gap; none produces unverified finality. Record measured RPO/RTO, recovery time, archive throughput and failover. No exercise was performed in R3.5.3.

## 8. Ghana institution-origin evidence and counsel questions

Official public sources reviewed do not establish that this Society has direct data rights, an API/feed, a bank/Mobile Money contract, a transaction signature format, or a live operational institution connection. GhIPSS public material describes interoperable payment infrastructure/services; it does not document a Society-specific evidence API or entitlement. Bank of Ghana FinTech pages describe licensing/oversight and approved-PSP information; those facts do not confer a license or make the Society an authorized PSP. A BoG December 2026 inward-remittance disbursement-agent guideline surfaced in search is limited to its stated regulated entities/remittance arrangements; do not generalize its obligations or technical model to ordinary Society receipts.

Before any claim of bank/MoMo finality, Society must establish with the relevant regulated institution and qualified Ghana counsel: which entity is the official source; what customer/Society authorization and contract permit; whether an API/feed exists and who is authorized to call it; how event origin/signature and account identity are authenticated; what `pending`, `credited`, `cleared`, `reversed`, chargeback and settlement mean; source sequence, timestamps, duplicate handling and historical query window; any reconciliation/reporting, privacy, outsourcing, AML/CFT, licensing, consumer protection and data-retention obligations; incident/dispute and evidence-preservation obligations. Obtain source documentation and a non-production proof-of-concept only under separate written authority.

A staff member inspecting an online banking app, two reviewers agreeing, a bank statement image or SMS confirmation remain human/claimant evidence and cannot manufacture provider or institution verification. If the system lacks a qualifying institution-origin source, label the claim pending/attested and do not allocate or issue a final receipt.

## 9. Sources and limits (accessed 2026-12-16)

- Data Protection Act 2012 (Act 843), Data Protection Commission-hosted official PDF: https://dataprotection.org.gh/wp-content/uploads/2025/05/Data-Protection-Act-2012-Act-843.pdf — primary text, not legal advice; applicability and amendments need qualified review.
- Electronic Transactions Act 2008 (Act 772), Ghana BRR-hosted official record PDF: https://www.brr.gov.gh/acc/registry/docs/ELECTRONIC%20TRANSACTIONS%20ACT,%202008%20(ACT%20772).pdf — primary text; counsel must analyze interaction with privacy duties.
- DPC compliance guidance: https://dataprotection.org.gh/wp-content/uploads/2025/07/GUIDELINES-TO-DEMONSTRATE-DATA-PROTECTION-COMPLIANCE.pdf — regulator guidance, not Society-specific ruling.
- DPC DPIA guidance: https://dataprotection.org.gh/wp-content/uploads/2025/07/DPC-DPIA.pdf — regulator guidance, no DPIA determination here.
- Bank of Ghana FinTech & Innovation: https://www.bog.gov.gh/fintech-innovation/ — regulator description of office/licensing oversight; not an integration authorization.
- GhIPSS public website: http://www.ghipss.com/ — operator’s public descriptions of payment infrastructure; no Society-specific source API evidence found.
- BoG 2026 Inward Remittance Disbursement Agents guideline: https://www.bog.gov.gh/wp-content/uploads/2026/12/GUIDELINES-FOR-INWARD-REMITTANCE-DISBURSEMENT-AGENTS.pdf — narrow remittance/disbursement-agent scope; not generalized here.

## 10. Acceptance status

Required before closing C-03/H-09: Society owners and qualified counsel named; data inventory and schedule approved; two archive products/operators selected and independently governed; access/key/retention/deletion test evidence; exact platform restore identity; successful full-content rebuild and external epoch test; actual RPO/RTO and privacy/legal acceptance; independent reviewer sign-off. Current evidence: public docs and analysis only; no experiment, vendor/account inspection, contract review, counsel advice or Society approval.
