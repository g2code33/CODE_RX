# R3.5.5 — Society Decision Session Pack

**Facilitator copy — for an authorized human session only.** This is not minutes, a motion, an appointment, or evidence that a meeting occurred. It contains no named representatives, signatures, vote or date. Preserve D-01–D-16 exactly. No external request or contact is authorized by this pack.

**Repository:** `/home/user/CODE_RX` · **Branch:** `arena/b3cd58be-code-rx` · **HEAD:** `12e233c672763bb04e3773b0aa0e3d73b5690aef` at session preparation. **R3.4B remains NOT CLEARED.**

## 1. Session purpose and guardrails

The purpose is to obtain genuine, traceable Society outcomes on the R3.5.4 governance decisions—not to approve implementation by accumulation. The secretary must first validate the Society’s constitutional or written delegation authority, quorum, conflicts and scope. If that cannot be established, do not record a binding outcome; use **NEEDS MORE EVIDENCE** or **DEFERRED** only if the body is authorized to do so, otherwise leave **NOT YET PRESENTED**.

For every item, record a separate form in `R3_5_5_FORMAL_DECISION_RECORDS.md`. Permitted statuses are **APPROVED**, **REJECTED**, **DEFERRED**, **NEEDS MORE EVIDENCE**, **NOT YET PRESENTED**. Capture dissent and recusals. No blank/default is approval. “Approved” means only the exact governance/policy choice and conditions voted; it does not qualify a product, authorize account access, implementation, testing, provider activity, deployment or settlement. Such work requires a separate written milestone authorization.

Non-waivable boundaries: R3.4B remains **NOT CLEARED**; no human attestation, screenshot, SMS, reviewer consensus or risk vote can create institution-origin bank/Mobile Money proof; product documentation is not product qualification; missing proof or an unknown restore outcome remains non-final/disabled.

## 2. Recommended agenda grouping and dependencies

1. **Authority, decision legitimacy and appointments — D-01 to D-05.** Confirm governing body/delegation first. D-04 appointment/replacement policy should be considered alongside D-01–D-05, not after access is granted. D-01 IOA and D-02 Settlement Authority are distinct roles. D-03 key governance is policy only until later qualified key custody. D-05 separates independent audit and recovery authority.
2. **Product and trust-domain choices — D-06 to D-08.** These depend on authority, data classification and threat boundaries. A candidate may be approved only for a future, separately authorized synthetic-data qualification exercise; no production selection or provisioning by implication. D-08 requires control-plane independence, not just two buckets.
3. **Records, privacy and external evidence — D-09 to D-11.** D-09 retention and D-10 privacy/processing need qualified Ghana legal/records advice and data inventory. D-11 depends on a named institution relationship, authorization/contract and exact source semantics; with no eligible feed, the channel remains non-final or excluded.
4. **Operations, finance, recovery and optional features — D-12 to D-16.** D-12 financial duties; D-13 stop/revocation; D-14 future provider proof model (not a Paystack approval); D-15 measurable recovery objectives; D-16 Queue omission/adoption. D-15 follows candidate/service objectives and no results are measured. D-16 may be approved to omit Queue independently; adoption requires an owner and separate qualification.

**Can be decided independently:** the Society may adopt a no-go/deferral for a particular product/channel, establish appointment procedures, or expressly omit Queue without selecting a database. D-09/D-10 can authorize a policy-development process but not personal-data processing absent legal/privacy completion. **Dependent:** owners cannot be appointed to an undefined or unauthorized body; concrete keys require D-03 plus later qualification; product qualification requires D-06 and test authorization; archive/recovery depends on D-07/D-08/D-09/D-10/D-15; institution finality requires D-11 and later source qualification; provider proof requires D-14 and a future provider-specific authorization; use of Queue requires D-16 and operations owner. None of the decisions clears security findings.

## 3. Decision docket — present each item separately

### D-01 — Identity and Obligation Authority (IOA) owner and source

- **Exact question:** Which independent accountable authority and canonical sources establish payer/member eligibility, obligation, payee, amount/currency, purpose, destination/configuration and reviewer roles—or will the Society defer payment paths requiring signed intents?
- **Why it matters:** mutable app D1/JWT/admin facts cannot be a root of trust; an issuer can sign false terms if it trusts those facts (C-02).
- **Alternatives:** (A) appoint distinct Society-controlled IOA; (B) appoint qualified external operator with Society governance/audit; (C) do not issue payment intents and defer/omit relevant channels.
- **Required approval role:** Society governing body or documented delegate; proposed IOA accepts; independent security/governance role reviews conflicts. No role-holder is identified.
- **Evidence needed:** authority instrument, conflicts, source-of-truth map, identity proofing, change/revocation/dispute/availability/audit plan and direct app-D1/JWT/one-admin adversarial test plan.
- **Security implications:** source/root compromise can create valid signatures over false obligations; app data remains non-authoritative; two change approvers do not replace independent source validation.
- **If approved:** creates only a Society appointment/policy mandate within conditions; operational use still requires key/product tests and separate authorization.
- **If rejected:** no IOA-signed intent; keep affected path disabled or commission redesign.
- **If deferred:** C-02 remains open; no trust keys, obligation imports or payment implementation.
- **Dependencies:** governing authority/quorum, D-03 key policy, D-04 appointment rules; informs D-02, D-06, D-11, D-12 and D-14.

### D-02 — Settlement Authority owner/operator

- **Exact question:** Who is accountable for the proof-gated Settlement Authority and what is its scope, relationship to the Society, operating boundary and termination process?
- **Why it matters:** broad-DML service or deploy compromise can forge canonical state; this operator must be distinct from the general app and cannot own every root.
- **Alternatives:** (A) separate Society-operated service owner; (B) contracted independent operator under Society policy/audit; (C) no Settlement Authority and no finality path.
- **Required approval role:** Society governing body/delegate; candidate owner’s acceptance; security and finance review.
- **Evidence needed:** mandate, operator/control graph, access/deploy separation, service boundary, monitoring, incident/availability, audit, termination and independent-review plan.
- **Security implications:** must not combine with IOA keys, both provider verifiers, unrestricted DB administrator, both archives or unilateral recovery.
- **If approved:** assigns accountability only; exact product, credentials and execution remain unapproved.
- **If rejected:** no settlement authority; app D1 must not become fallback canonical ledger.
- **If deferred:** C-01/H-08 remain open and operations disabled.
- **Dependencies:** D-01/D-03/D-04/D-05; prerequisites for D-06–D-08 and D-13–D-15.

### D-03 — Signing-key governance

- **Exact question:** What Society policy governs separate IOA, provider-verifier, institution-source, event, archive, encryption and recovery keys, their custodians, rotation, revocation and compromise?
- **Why it matters:** shared/exportable keys or shared administrators collapse independent evidence and recovery boundaries.
- **Alternatives:** (A) approve a policy requiring independently governed hardware-backed/key-service domains, subject to test; (B) separately governed signing authorities; (C) defer all signed finality capabilities.
- **Required approval role:** governing body for risk/policy; specifically delegated Security/Key Governance Authority for operations; independent key-custody reviewer.
- **Evidence needed:** key/data-flow inventory, algorithms/canonicalization, generation/custody, access, revocation, rotation, emergency stop, audit and recovery plan. No real key generation in this session.
- **Security implications:** IOA, verifier, archive and recovery keys must not share unilateral root; app Worker must not receive private authority keys.
- **If approved:** authorizes only the policy; exact service and key operations require qualification and later written scope.
- **If rejected:** do not issue or rely on authority signatures.
- **If deferred:** C-02/C-03 remain open; no credentials/keys.
- **Dependencies:** D-01/D-02/D-04/D-05/D-07/D-08; feeds D-14.

### D-04 — Appointment, replacement and revocation procedure

- **Exact question:** How are trust-root owners appointed, accepted, termed, suspended/replaced, conflicted, succeeded and immediately revoked, and who has legal/constitutional authority for each action?
- **Why it matters:** informal replacement or lingering access silently transfers authority; a person must not appoint/revoke oversight of themselves.
- **Alternatives:** (A) fixed-term named appointments by governing body; (B) documented role-based procedure with authority/delegation and succession; (C) defer appointments and stop all dependent functions.
- **Required approval role:** Society’s authorized nominating/appointing body; secretary records instrument and quorum; independent reviewer checks role separation.
- **Evidence needed:** constitution/bylaws/delegation, eligibility/conflicts, term, removal/appeal, succession, access revocation and handover runbook.
- **Security implications:** credentials/keys must be revoked on removal; an appointment does not itself grant or qualify access.
- **If approved:** defines formal personnel lifecycle, not a named appointment or system access.
- **If rejected:** no qualifying roleholder; dependent service remains disabled.
- **If deferred:** no interim app admin is presumed to fill the role.
- **Dependencies:** D-01–D-05; applies to every later appointment.

### D-05 — Independent audit and recovery authorities

- **Exact question:** Who independently audits security/evidence, who operates the external recovery controller, and which distinct approvers may recommend or authorize a quarantined restore/reactivation?
- **Why it matters:** shared control of live ledger, both archives and external epoch can rewrite history; recovery approval is not proof of payment.
- **Alternatives:** (A) independent auditor plus two Society recovery approvers; (B) separate external recovery custodian and audit reviewer; (C) no recovery authority—remain disabled after loss/restore.
- **Required approval role:** governing body appoints; proposed auditor/recovery roles accept; independent reviewer declares conflicts.
- **Evidence needed:** independence/control graph, veto/reporting authority, restore-generation evidence, certificate/epoch design, audit mandate and exercise plan.
- **Security implications:** no restore operator self-certifies; one archive/database admin cannot control both archives and reactivation epoch.
- **If approved:** appointment/policy only; restore and reactivation still require product qualification and separate authorization.
- **If rejected:** no restart after restore; keep system disabled.
- **If deferred:** C-03 stays open; no restore capable of finality.
- **Dependencies:** D-04/D-07/D-08/D-09/D-10/D-13/D-15.

### D-06 — Canonical database candidate for qualification

- **Exact question:** Which named candidate, if any, may enter an isolated, separately authorized, synthetic-data technical qualification exercise as canonical-ledger architecture?
- **Why it matters:** product/role/proof enforcement determines whether app compromise or a DB writer can forge records (C-01/H-08); naming a product is not proof.
- **Alternatives:** (A) D1 only as non-authoritative projection under current design; (B) PostgreSQL engine/service candidate; (C) Supabase Postgres; (D) Amazon RDS PostgreSQL; (E) defer/reject all or commission a different architecture. No production product is recommended or selected.
- **Required approval role:** governing body for procurement, jurisdiction and risk, on independent technical/security recommendations; proposed product owner accepts.
- **Evidence needed:** this product pack, cost/contract/residency, exact plan/version, roles/proof primitive, threat model, test identities, budget and a separate test authorization.
- **Security implications:** PostgreSQL owner/BYPASSRLS and `SECURITY DEFINER` risks; Supabase elevated roles; RDS account/IAM/master/key risks; D1 binding and absent demonstrated procedure-proof guarantees. Every candidate requires direct bypass testing.
- **If approved:** may authorize *consideration for qualification only* if the motion says so; it does not provision or qualify a product.
- **If rejected:** no canonical DB selection; keep payment finality disabled or re-design.
- **If deferred:** C-01/C-03/H-08 remain open; no account access/provisioning.
- **Dependencies:** D-01–D-05 and D-08–D-10; D-15 defines objectives. Test scope/authorization is separate.

### D-07 — Archive and recovery product candidates

- **Exact question:** Which candidate archive/witness/recovery products, if any, may enter separate qualification for full replay evidence, signed receipts and restore support?
- **Why it matters:** hash-only checkpoints cannot reconstruct events; archives shared under one admin are not independent (C-03/H-09).
- **Alternatives:** (A) two independently operated archive domains; (B) archive plus separately controlled witness only if later tests prove equivalent independence and full recovery; (C) defer archive and keep finality disabled.
- **Required approval role:** governing body for data/procurement risk; records/privacy and security roles advise; each proposed operator accepts.
- **Evidence needed:** data class/retention, service/API/contract, jurisdiction, receipt/inclusion/sequence semantics, restore/expiry, operators/control planes, cost and exercise plan.
- **Security implications:** distinct buckets/regions/accounts with shared root do not prove independence; immutable retention must reconcile with privacy and law.
- **If approved:** candidate evaluation only with separate test authorization; not archive qualification.
- **If rejected:** no finality/recovery implementation; affected channel stops.
- **If deferred:** C-03/H-09 stay open; no data is copied.
- **Dependencies:** D-05/D-08/D-09/D-10/D-15; candidate DB decision D-06.

### D-08 — Administrative independence model

- **Exact question:** What separate control planes, operators, identities, keys and audit domains are mandatory for DB, deployment, archives, recovery and audit?
- **Why it matters:** two resources under one unilateral administrator are one trust domain.
- **Alternatives:** (A) distinct operators/control planes and separate break-glass; (B) independent providers with contractual/technical barriers; (C) reject/defer any design with a common unilateral root.
- **Required approval role:** governing body/authorized risk committee with Security and independent Audit advice; proposed operators disclose shared owners.
- **Evidence needed:** actual principal/control-plane graph later, contracts, shared root assessment, cross-domain attack plan and independent log export.
- **Security implications:** shared app deploy, admin, key, support or backup root can collapse the separation; must test direct control, not accept naming claims.
- **If approved:** sets minimum policy; no claim that a candidate passes.
- **If rejected:** reject that architecture; no finality.
- **If deferred:** no independence claim; C-01/C-03/H-09 remain open.
- **Dependencies:** D-01–D-07 and D-13; needed before any role/product test.

### D-09 — Financial-event retention, legal hold and deletion

- **Exact question:** For each event, evidence, log, identity map and backup class, what purpose, lawful retention basis, period, hold, expiry and deletion method applies?
- **Why it matters:** over-retention creates privacy/security harm; premature erasure may remove financial evidence; immutable copies and recoveries may reintroduce expired information.
- **Alternatives:** (A) class-specific justified schedules; (B) separate periods tied to documented purpose/law; (C) defer all archive/data processing pending advice.
- **Required approval role:** governing body on written advice from Society records owner, finance and Ghana-qualified counsel; regulator consultation if advised.
- **Evidence needed:** data inventory, applicable legal analysis of Act 843/Act 772 and other obligations, retention/hold/delete matrix, replica/backups map and deletion/recovery test plan.
- **Security implications:** no blanket “forever” or assumption that a statute imposes the same period on all data; key deletion is not proof every vendor copy disappeared.
- **If approved:** establishes policy only within legal advice; technical deletion/recovery must later be verified.
- **If rejected:** no archive/data collection for payment records.
- **If deferred:** H-09 open; no personal/financial archive copying.
- **Dependencies:** D-07/D-08/D-10/D-15; consult D-11 evidence scope.

### D-10 — Personal-information/privacy policy

- **Exact question:** What purposes, controller/processor roles, lawful basis, data minimization, notices, subject rights, cross-border, processors, security/breach and DPIA/regulatory steps apply?
- **Why it matters:** transaction logs, account identifiers, personal records and backups may remain personal data; vendor encryption alone does not resolve lawful processing.
- **Alternatives:** (A) minimize/pseudonymize and segregate linkage map; (B) retain necessary personal information under counsel-approved safeguards; (C) do not process until advice/policy complete.
- **Required approval role:** governing body after appointed Society privacy/records owner and Ghana-qualified counsel advise; DPC consultation if advised.
- **Evidence needed:** fact-specific counsel opinion; data-flow/classification; controller/processor analysis; notices, contract/location, access/erasure and DPIA/registration applicability.
- **Security implications:** pseudonyms may still identify a person; logs, archives and backups are in scope; immutable replication increases exposure.
- **If approved:** policy only; does not authorize actual data processing or transfer without separate scope.
- **If rejected:** no personal-data payment implementation.
- **If deferred:** H-09 remains open; no data moved to a vendor.
- **Dependencies:** D-01/D-05/D-07/D-08/D-09/D-15.

### D-11 — Institution-origin bank/Mobile Money evidence policy

- **Exact question:** Which bank or Mobile Money source (if any) may provide legally/contractually authorized, authenticated transaction-origin evidence, with what finality/reversal semantics, or will the channel remain non-final/be excluded?
- **Why it matters:** a payment claim, SMS, screenshot, manually viewed statement or reviewer agreement is not source-authenticated evidence; public GhIPSS/BoG material does not establish Society feed/API entitlement.
- **Alternatives:** (A) authorized institution-signed API/feed; (B) independently authenticated direct institution query if contract and exact source support it; (C) no finality, leave manual claim/attestation non-final; (D) exclude the channel.
- **Required approval role:** governing body advised by finance, appointed institution-relationship owner, Security and Ghana-qualified counsel; institution separately authorizes access/contract.
- **Evidence needed:** institution name, authority/contract, source/API specification, signatures/authentication, account binding, pending/credited/cleared/reversal semantics, identifiers, sequence/time, reconciliation and isolated test plan.
- **Security implications:** no human override or provider status substitution; source failure/missing proof remains pending. No institution or integration is assumed.
- **If approved:** authorizes policy/relationship work within conditions, not feed integration, provider verification or financial operations.
- **If rejected:** no bank/MoMo finality; keep non-final or omit channel.
- **If deferred:** no external contact/integration; H-01 source evidence remains unqualified.
- **Dependencies:** D-01/D-03/D-09/D-10/D-12; a later technical source qualification is required.

### D-12 — Finance administration separation of duties

- **Exact question:** Who may propose obligations/recipients, reconcile transactions, request/approve/execute/post refunds, set caps and approve accounting labels, with which incompatible roles separated?
- **Why it matters:** role conflicts can permit recipient redirection, duplicate/over-refunds or false accounting; finance approval does not prove transfer origin.
- **Alternatives:** (A) distinct proposer/approver/executor/poster; (B) documented compensating oversight for staffing limits while preserving proof rules; (C) omit unsupported refund/profile/accounting function.
- **Required approval role:** governing body/finance committee on appointed finance owner’s proposal; independent audit reviews conflicts.
- **Evidence needed:** role/person conflict map, refund caps, approval limits, reconciliation/accounting policy and examples for pending/capture/payout/reversal.
- **Security implications:** no one requests, approves and executes same refund; manual review cannot create finality; dual approval not provider evidence.
- **If approved:** establishes finance policy, not tested controls or refund authorization.
- **If rejected:** omit affected financial function.
- **If deferred:** provider/refund/financial operation remains disabled.
- **Dependencies:** D-01/D-02/D-04/D-11/D-13/D-14.

### D-13 — Incident response, external stop and authority revocation

- **Exact question:** Who can immediately stop the authority, revoke affected keys/credentials and preserve evidence; what independent approvals are required before read-only recovery and later reactivation?
- **Why it matters:** compromised authority can cause external money movement; a restored local flag cannot safely clear itself.
- **Alternatives:** (A) Society-controlled external kill switch plus independent recovery/re-enable; (B) delegated stop but Society-controlled re-enable; (C) no restart until new governing-body decision.
- **Required approval role:** governing body approves policy; named incident commander and recovery role accept duties; Security reviewer checks procedure.
- **Evidence needed:** role/contact tree, stop test plan, credential/key revoke paths, forensic preservation, direct institution/provider reconciliation and recovery sequence.
- **Security implications:** preserve audit/journal and unresolved effects before rotation; restore/recovery certificates are external, one-use; no operator self-clear.
- **If approved:** policy only; no credentials, kill-switch or drill created here.
- **If rejected:** do not operate a financial authority.
- **If deferred:** no authority deployment or incident-driven restart.
- **Dependencies:** D-03/D-04/D-05/D-08/D-14/D-15.

### D-14 — Provider evidence-verification model (not Paystack authorization)

- **Exact question:** For each future provider, which source/origin/API evidence and independent verifier arrangement can support a provider event, or will that provider channel remain disabled?
- **Why it matters:** webhook handling in one compromised verifier is not an independent proof; provider `succeeded` does not prove bank payout.
- **Alternatives:** (A) two independently administered verifiers checking same provider account/event; (B) a different source-proof design only after qualification; (C) no provider finality; (D) defer/exclude provider channel.
- **Required approval role:** governing body on technical/security/finance advice; separately appointed account owner and PV1/PV2; no actual roleholders selected.
- **Evidence needed:** provider contract/docs, exact webhook byte/signature and API lookup semantics, account/environment binding, key scope, stale/reversal/refund semantics and independent test plan.
- **Security implications:** verifier separation must be operational, not two signatures from one operator; provider evidence does not establish obligation legitimacy or payout; no Paystack operations authorized.
- **If approved:** allows future evaluation/policy only; requires separate provider-specific test authorization and no live account.
- **If rejected:** provider operation and finality stay disabled.
- **If deferred:** no provider contacts, keys, integration or calls; C-01/H-04/H-07 remain open for future qualification.
- **Dependencies:** D-01/D-02/D-03/D-04/D-08/D-11/D-12/D-13.

### D-15 — Recovery objectives and residual-risk position

- **Exact question:** What measurable recovery-point/time, archive outage behavior, availability and residual evidence-loss risk will Society require, and will it accept fail-closed service interruption rather than weakened verification?
- **Why it matters:** unmeasured RPO/RTO, same-root archives or availability pressure can lose events or invite unsafe reactivation.
- **Alternatives:** (A) set objectives only after measured isolated options; (B) accept stricter fail-closed availability with unsupported claims pending; (C) decline ledger until objectives can be met.
- **Required approval role:** governing body/authorized risk committee; finance, security, records/privacy and independent audit advise.
- **Evidence needed:** loss-impact analysis, vendor/service terms, costs, data-loss scenarios and later measured DR results; no measurements exist now.
- **Security implications:** objectives do not permit bypassing proof, archive independence, legal hold or recovery evidence.
- **If approved:** records target policy; actual ability remains unverified.
- **If rejected:** reject the candidate/flow.
- **If deferred:** C-03/H-09 stay open; no SLO is claimed.
- **Dependencies:** D-05/D-07/D-08/D-09/D-10; product D-06 for measured candidate work.

### D-16 — Queue omission/adoption and operational owner

- **Exact question:** Will the initial design omit Queue, or should a named operational owner and candidate Queue enter separate qualification? Queue must not become financial truth or proof boundary.
- **Why it matters:** delivery is typically at least once; retries, poison messages, partial acknowledgements and DLQ need owner/idempotency controls.
- **Alternatives:** (A) expressly omit Queue; (B) defer and omit meanwhile; (C) allow candidate Queue into later isolated qualification only after owners and controls are specified.
- **Required approval role:** governing body or formally delegated product/operations authority; proposed owner accepts; independent security reviewer reviews adoption.
- **Evidence needed:** dependency graph/no-Queue correctness rationale or named producer/consumer/on-call, outbox contract, retry/DLQ policy, monitoring and synthetic duplicate/outage test plan.
- **Security implications:** a Queue message cannot authorize payment, replace database idempotency or relax one-use proof; duplicate delivery must remain harmless.
- **If approved:** omission avoids Queue work, or candidate evaluation only if explicitly authorized; no service is created.
- **If rejected:** do not adopt Queue; if product needs it, defer that dependent function.
- **If deferred:** M-04 remains open; Queue may not be introduced by implementation convenience.
- **Dependencies:** none to decide omission; adoption depends on D-02/D-04/D-06/D-08/D-13 and an operations appointment.

## 4. Opening/closing checklist for facilitator

- [ ] Verify governing body/delegation instrument, scope, quorum and decision authority.
- [ ] Verify conflict disclosures/recusals; confirm no vendor/implementer is the sole approver of its own work.
- [ ] Confirm proposed appointees are present only to accept/answer; they do not self-appoint.
- [ ] Present each D-ID, alternatives and dependency. Capture outcome and dissent on its own form.
- [ ] Mark evidence precisely; vendor docs/proposed tests are not received or verified evidence.
- [ ] If evidence is missing, choose NEEDS MORE EVIDENCE or DEFERRED only when authorized; assign a follow-up role and date, otherwise leave NOT YET PRESENTED.
- [ ] Read back decisions and conditions; attach genuine signed minutes outside this template. Do not type or simulate signatures.
- [ ] Confirm explicit non-authorization for implementation, account access, procurement/provisioning, institution contact, provider calls, settlement and deployment.

**Session result:** not populated. No evidence of a Society meeting or actual vote was available while preparing this pack.
