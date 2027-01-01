# R3.5.4 — Role and Responsibility Matrix

**Purpose:** define required institutional roles and incompatible duties for a future Society decision. This is a role model, not an appointment, delegation, access grant or claim that any control exists.

**Current appointment status:** every role below is **UNAPPOINTED / NOT EVIDENCED** for R3.5.4. No actual people or organizations are named. Appointment authority must be verified from the Society constitution/bylaws or specific written delegation before a role is accepted.

## 1. RACI definitions and operating boundaries

- **A — Accountable:** one organizational role owns the result and reports to Society governance.
- **R — Responsible:** carries out the task under approved scope.
- **C — Consulted:** provides documented advice before decision.
- **I — Informed:** receives approved record/report.
- **—:** no routine authority for that task.

RACI does not confer privileges. Real access must be separately granted, minimized, time-limited where possible and technically tested. “Two independent” means distinct operators/credentials/control planes and no unilateral shared root; two accounts under one admin are insufficient. An independent auditor must not operate or build the system under review.

## 2. Institutional roles and appointment status

| Role ID | Required institutional role | Appointment / evidence status | Principal duties | Must not hold by default |
|---|---|---|---|---|
| **R-GOV** | Society governing body or formally delegated decision authority | **Not identified / not evidenced.** Verify instrument, scope, quorum, conflicts. | Appoints accountable roles; approves policy, risk, procurement, retention and delegation; records outcomes and review dates; may reject or defer. | Technical evidence production and self-certification; operational signing/deploy/DB credentials. |
| **R-IOA** | Identity and Obligation Authority | **No owner/source/appointment.** D-01 pending. | Owns authoritative payer eligibility, obligation, payee/amount/currency, approved destination/config and eligible reviewer-role versions; signs exact intent under approved key governance. | General app D1/JWT authority, direct provider evidence verification, ledger final write, archive deletion, sole appointment/revocation of own oversight. |
| **R-SA** | Settlement Authority owner/operator | **No owner/appointment.** D-02 pending. | Operates proof-gated transition and read models; enforces non-final/final states; maintains operational incident controls. | IOA signing keys, app release ownership, unrestricted table DML/DDL, provider evidence key(s), both archive domains, unilateral recovery/re-enable. |
| **R-PV1 / R-PV2** | Two independent provider-evidence verification authorities | **No operators/provider contract.** D-14 pending. | Independently query/verify the same provider account/transaction and sign separate purpose-bound evidence; record provenance and revocation. | One shared admin/deploy/credential domain; ledger DML; IOA term issuance; finance posting; each verifier cannot also pose as the other. |
| **R-IE** | Institution relationship and origin-evidence owner | **No person, bank/MoMo relationship or feed evidence.** D-11 pending. | Establish authorized institution source/contract and source semantics; coordinate test evidence and reconciliation with relevant regulated institution. | Unilateral finality decision based on screenshots/SMS/manual entry; provider verifier key; ledger admin. |
| **R-FIN** | Finance/accounting owner | **Not appointed.** D-12 pending. | Defines accounting state mapping, reconciliation, finance limits and refund policy; reviews statements/reports and exceptions. | Same person requests, approves, executes and independently posts a refund; create IOA proof; turn manual observation into finality. |
| **R-ARCH-A** | Archive/witness operator A | **No product/operator selected.** D-07/D-08 pending. | Independently retain complete signed event facts and issue verifiable inclusion/high-water receipts; respond to audited recovery requests. | Control archive B, IOA/provider signing keys, canonical ledger finality or unilateral retention-policy deletion. |
| **R-ARCH-B** | Archive/witness operator B | **No product/operator selected.** D-07/D-08 pending. | Same witness duties in a genuinely independent domain; independently verify sequence continuity. | Shared root/admin/control plane with R-ARCH-A; unilateral finality or recovery approval. |
| **R-REC** | Recovery controller and two recovery approvers (distinct role identities) | **No control plane, owner or approvers.** D-05/D-13/D-15 pending. | External stop and recovery-attempt record; verify quarantined rebuild/reconciliation; issue/consume one-use epoch certificate; read-only observation and separate restart authorization. | Sole control over restored DB and epoch; certifying own restore; approve own incident actions; provider evidence signing; archive A and B admin. |
| **R-SEC** | Society Security Authority / security reviewer | **Not appointed.** | Maintains threat model, approves security evidence requirements, key/deployment separation and incident playbook; reviews but does not self-certify independent audit. | Sole implementer and independent assessor of own controls; IOA or archive root key; unilateral finality exception. |
| **R-AUD** | Independent audit / qualification reviewer | **Not appointed; no engagement.** | Reproduces evidence; reviews role/access map, controls, data handling, incident/DR tests and finding closure; reports directly to governing authority. | Operational admin, product implementer, key custodian, evidence provider whose claims it accepts, or person whose work is under review. |
| **R-PRIV** | Society privacy/records owner with Ghana-qualified counsel | **Not appointed; no counsel opinion.** | Data inventory, controller/processor analysis, purpose, minimization, retention/hold/deletion, transfer and regulatory decision package. | Archive operator’s unilateral retention decision or product owner self-approval of legal basis. |
| **R-OPS** | Deployment/platform operations owner | **Not appointed.** | Scoped deploys, monitoring, change record and break-glass under approved access; preserves audit trails. | Cross-control app + Settlement Authority deploy, IOA signing keys, ledger superuser and both archive control planes. |

## 3. Responsibility map (policy and future operations)

A = accountable; R = responsible; C = consulted; I = informed; “A*” requires the Society governing body’s explicit approval, not technical owner discretion. Cells are proposed role allocation only; roles remain unfilled.

| Activity | R-GOV | R-IOA | R-SA | R-PV1 | R-PV2 | R-IE | R-FIN | R-ARCH-A | R-ARCH-B | R-REC | R-SEC | R-AUD | R-PRIV | R-OPS |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Appoint/replace trust-root owners and approve delegation | A/R | I | I | I | I | I | C | I | I | C | C | C | C | I |
| Approve identity/obligation source and policy | A* | R | C | — | — | C | C | I | I | I | C | C | C | I |
| Issue exact signed intent / obligation version | I | A/R | C | — | — | — | C | I | I | — | C | I | — | — |
| Approve IOA data/key policy and rotation | A* | R (two custodians) | I | — | — | — | C | — | — | C | C | C | C | I |
| Independently verify provider source (same event) | I | — | C | R | R | — | C | I | I | — | C | I | — | — |
| Verify institution-origin bank/MoMo evidence | I | C (intent match only) | R (ledger transition) | — | — | R (authorized source) | C | I | I | — | C | C | C | — |
| Execute canonical transition after proofs | I | C | A/R | C (proof only) | C (proof only) | C (source only) | C | C (receipt only) | C (receipt only) | — | C | I | I | — |
| Finance reconciliation and accounting/report policy | A* | C | C | C | C | C | A/R | I | I | I | C | C | C | I |
| Request/approve/execute/post refund | I | C (new obligation if needed) | R (procedure) | C (evidence) | C (evidence) | C (if bank source) | A (policy), separate R for each action | I | I | — | C | C | I | — |
| Archive event and validate receipt | I | I | R (submit/consume receipt) | I | I | I | I | R | R | C | C | C | C | — |
| Approve retention/privacy schedule | A* | C | C | I | I | C | C | C | C | C | C | C | R | I |
| Operate deployment and audit trail | I | I | C | C | C | — | I | I | I | I | C | C | C | R |
| Independent security/product qualification | A (receives decision) | C | C | C | C | C | C | C | C | C | C | A/R | C | C |
| Incident stop and credential/key revocation | A (policy) | R (issuer key) | R (service/db role) | R (verifier 1) | R (verifier 2) | C | C | C | C | A/R (external stop) | C | I | C | R (deploy credentials) |
| Quarantined recovery/rebuild and reactivation recommendation | A* (re-enable policy) | C | R (rebuild only) | C | C | C | C | R (witness) | R (witness) | A/R (external certificate) | C | R (independent observe) | C | C |

No RACI entry permits a human-only bank/Mobile Money claim to be final. Institution-origin proof, obligation authority, ledger enforcement and archive inclusion are separate facts and duties.

## 4. Incompatible duties and prohibited combinations

| Combination / conflict | Rule | Reason and consequence |
|---|---|---|
| IOA term signer + general app D1/JWT administrator | **Prohibited as sole authority path.** Any unavoidable operational overlap requires explicit governance exception plus independent source and separately tested controls; no app data becomes root. | Compromised app can mint apparently valid terms; C-02 remains open if separation not proven. |
| IOA authority + all settlement signing/verifying keys | **Prohibited.** | One compromise can invent obligation and certify payment. |
| General app deployer + Settlement Authority deployer/binding secret administrator | **Prohibited absent technically demonstrated independent approval/control.** | App deploy can bypass service separation or exfiltrate accessible binding secrets. |
| Settlement runtime + DB owner/migration/role administrator | **Prohibited.** | Runtime could rewrite procedures, event rows, keys and audit. |
| One provider verifier operator/credential/deploy domain acting as both PV1 and PV2 | **Prohibited.** | Two signatures from one trust domain are one authority, not independent verification. |
| Provider verifier + IOA term-issuer for same channel | **Prohibited as sole control.** | Same party could create terms and attest an event to those fabricated terms. |
| Finance refund requester + both approvers + executor/poster | **Prohibited.** | No effective separation; over-refund/fraud risk. Require distinct case-level identities and cap reservation. |
| Same archive admin/key/control plane for A and B | **Prohibited for independence claim.** | Shared root can alter/delete both witnesses; use separate operators/control planes and prove it. |
| Ledger runtime or archive A admin + archive B retention/deletion root | **Prohibited for independent archive claim.** | One principal can erase or manipulate both domains. |
| Recovery operator + sole recovery approver / own incident auditor | **Prohibited.** | A compromised/restoring operator cannot self-clear. Two distinct approvers plus independent audit/rebuild evidence. |
| Security implementer + independent auditor of same control | **Prohibited for independence claim.** | Self-review does not establish independent assurance. |
| Privacy counsel/records owner + product vendor as sole legal decision-maker | **Prohibited.** | Vendor guidance is not Ghana-specific legal advice or Society approval. |
| Human reviewer(s) + bank/MoMo finality capability | **No human override permitted.** | Human observations remain non-final; required proof must be institution-origin and independently qualified. |

A small organization may have limited staffing. That does not authorize removing the proof boundary. If incompatible duties cannot be separated, omit or defer the dependent financial function rather than claim independence.

### Optional Queue responsibility

No Queue producer/consumer is currently selected or appointed. If D-16 approves later adoption, Society must appoint a distinct Queue operations owner with an on-call/dead-letter responsibility, plus producer and consumer service identities; define how the outbox remains authoritative and how duplicates are deduplicated by the ledger. Queue ownership cannot be combined with an unreviewed financial approval or proof-signing privilege. Until that decision and separate qualification, omit Queue from the correctness path.

## 5. Appointment and replacement evidence checklist

For each role R-*: Society secretary records appointment ID; governing authority/delegation; named natural persons and organizational operator; acceptance and term; scope, limits and veto; conflict and recusal; deputy/succession; access requested (separate from appointment); independent reviewer; key/admin domain; incident contacts; removal/replacement; immediate credential/key revocation and handover; review date. Actual names and approvals belong in authorized Society minutes, not fabricated in this template.

## 6. Current status

- Required role categories are mapped; **no actual role appointment or external organization was verified** in R3.5.4.
- The matrix is a proposed separation model, not a finding closure or approved RACI.
- D-01 through D-16 in the decision register must be presented to the proper Society authority. Until then all appointments are NOT PRESENTED/UNAPPOINTED.
- C-01, C-02, C-03, H-09, M-01–M-04 remain at their existing statuses. R3.4B remains **NOT CLEARED**.
