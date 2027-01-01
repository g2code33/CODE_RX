# R3.5.3 — Authority Ownership Decision Framework

**Purpose:** turn R3.5.2’s unowned trust roots into explicit Society decisions and falsifiable gates. This is a decision framework, not an appointment, product selection, implementation authorization or legal opinion.

**Baseline:** repository `/home/user/CODE_RX`; branch `arena/b3cd58be-code-rx`; HEAD `12e233c672763bb04e3773b0aa0e3d73b5690aef` at review start. R3.4B remains **NOT CLEARED**. No named Society owner, vendor, institution integration or key custodian is established by this document.

## 1. Decision rule

The Society’s duly authorized governing body (or an expressly delegated authority whose delegation is documented) must approve each owner, scope, conflict policy, funding, risk acceptance and replacement. A title or recommendation is not an appointment. Record the decision, date, authority basis, names, acceptance, term, conflicts, delegation limits and independent reviewer. Require at least two distinct authorized approvers for changes to settlement authority, trust roots, recipient/account configuration, reviewer eligibility, key/recovery policy and finality rules. A two-person decision is governance defense-in-depth, not evidence that the asserted payment occurred.

No implementation starts on an unresolved root, shared credential, undocumented delegation, unverified identity source or authority whose appointing body cannot be shown. The app’s D1/JWT, Worker deployers, PHANTOM/admin claims, payment submitters and human reviewers are not authoritative by default.

## 2. Required Society appointments and separations

| Decision / role | Accountable Society decision | Minimum independence / prohibition | Evidence required before qualification |
|---|---|---|---|
| **C-02 Identity and Obligation Authority (IOA)** | Name accountable owner and appointing instrument; define authoritative member/payer eligibility, obligation, payee, exact amount/currency, purpose/channel, destination/config version and eligible reviewer roles. Choose authoritative source records and dispute/correction path. | Separate administrative and signing authority from general app, app DB, payment submitter and provider verifier. Two named change approvers; no self-approval of one’s obligation/destination. App data may be input evidence, never silently authoritative. | Approved RACI and source-of-truth map; identity proofing and change process; immutable versioning; independently witnessed key ceremony; revocation/expiry/availability/runbook; adversarial app/D1/admin mutation and one-admin-change evidence. **No owner/source presently selected.** |
| **Ledger/procedure owner** | Select accountable operator for canonical ledger, fixed transitions, role grants, schema/procedure changes and availability. | Operational runtime cannot receive DDL, base-table DML, role administration or archive deletion. Procedure owner is non-login; migration capability is just-in-time, artifact-bound, independently approved and externally audited. Do not combine with app release authority or proof-key custody. | Selected-product role matrix and raw denial tests, change approvals, procedure/hash inventory, break-glass log and independent review. This appointment cannot make an unqualified product safe. |
| **Provider proof authorities (two domains)** | Name distinct evidence-verifier operators and define eligible provider/API/origin evidence and finality semantics for each channel. | Two independently administered identities, credentials, deployment, keys, network path and audit; each independently checks exact provider account/transaction. Neither can write ledger or mint IOA terms; one cannot impersonate both. | Provider-specific contract and origin evidence; independent endpoint/credential proof; forged, replay, altered, wrong-account, outage, collusion-boundary tests. No provider is qualified here. |
| **Institution-origin evidence owner** | Name bank/Mobile Money relationship owner; determine lawful, contractually authorized source (bank feed/API, issuer-signed record, or independent authenticated inquiry), source institution, account and finality/reversal semantics. | Human screenshot, SMS, statement upload, recipient confirmation, or Society reviewer cannot substitute for institution-origin proof. Provider status and bank credit are distinct facts. | Executed terms/authorization and exact documented evidence format, cryptographic or independently authenticated provenance, account binding, status/sequence/reversal semantics, test evidence, reconciliation and outage procedure. No Society integration or entitlement is evidenced. |
| **Archive/witness operators (two domains)** | Select two operators, products, jurisdictions and accountable records/privacy owners; define retention, key custody and recovery service objectives. | Distinct control planes, operator credentials, signing/encryption keys, restore and deletion authority. Different bucket names in one account/admin are not independence. No ledger runtime can rewrite/delete archive content. | Product and organizational separation evidence, inclusion receipts, write/read/delete denial, key lifecycle, failure/fork/restore/replay, RPO/RTO exercise and signed privacy/records decision. No product/owner selected. |
| **Privacy/data protection and records owner** | Appoint appropriately accountable Society owner and qualified Ghana privacy/records counsel. Determine controller/processor roles, purposes, lawful basis, notices, data-subject workflows, retention schedule, legal hold, cross-border processing, deletion/cryptographic-erasure and regulatory consultation. | Must not be assumed from technical architecture or vendor labels. Archive immutability cannot waive applicable data-subject or statutory obligations. | Data inventory/flow, DPIA or other assessment if advised, vendor processor terms, applicable law analysis, retention matrix, hold/deletion drill and independent review. No legal conclusion made here. |
| **Recovery controller and independent approvers** | Name external kill-switch owner, recovery coordinator, two independent approvers and third-party reviewer; define who can resume each operation. | Recovery certificate/epoch state must live outside restored ledger and be one-use; operators cannot unilaterally clear their own incident. Restored snapshot is not authority. | Observed quarantine restore, event replay, institution/provider reconciliation, new generation and external epoch test; access log and renewed approval. No recovery product/runbook has been exercised. |
| **Finance/accounting owner** | Approve event/state vocabulary, reconciliation policy, refund cap, accounting treatment, evidence preservation and receipt/report text. | Cannot transform a manual attestation into finality or accept unverified claims as cash. Provider capture, bank credit, payout, reversal and refund are separately labelled. | Signed accounting policy; sample transaction mapping; source reconciliation and no-feed exception policy; independent finance review. |
| **Independent qualification reviewer** | Select reviewer with no implementation/operator/key-custody responsibility and define review scope and evidence retention. | Review cannot self-certify product, appointment, integration, legal position or prior loop. An agent’s self-review is not independent human assurance. | Signed conflict declaration; reproducible scripts/raw evidence, findings and disposition; Society acceptance. |

Names, people and organizations remain **UNSELECTED** until documented Society decisions. Do not fill this table by inference from repository authorship, current branch contributors, vendor account ownership or presumed Society practice.

## 3. C-02 canonical intent decision

Society must decide and document each field’s authority and source before implementation:

| Signed intent field | Question Society must answer | Evidence/negative test |
|---|---|---|
| Subject/payer and eligibility | Which Society-maintained source establishes identity, membership and authority to pay? How are conflicts, loss, suspension and correction handled? | Replace app JWT/member ID and mutate app D1; issuer must use independently controlled record/version or refuse. |
| Obligation/payee/purpose | Who may create the obligation and establish that it is due? | Unauthorized or conflicted creator, revoked role, changed amount/purpose and duplicate obligation are rejected. |
| Amount/currency | Who approves exact integer minor units, currency and precision/rounding policy? | Unit, decimal, overflow, currency substitution and stale-version tests fail closed. |
| Destination/account/profile | Who verifies recipient ownership and permitted payment channel, and how are changes independently confirmed? | Old intent cannot redirect; changed account requires new version and two-approver change evidence. |
| Reviewer/approver role | Where is eligibility and conflict status sourced? | App roles and PHANTOM edits alone cannot issue eligible reviewer capability. Human review still cannot finalize bank/MoMo claim. |
| Audience, nonce, expiry, environment | Who owns key status, clock policy, revocation and canonical serialization? | Wrong audience/domain/schema, expired/future/revoked key, replay, test/live confusion and changed canonical bytes are rejected inside qualified transaction boundary. |
| Corrections and disputes | Who can correct source errors without rewriting issued facts? | Append correction/revocation; old proof remains historically verifiable but cannot authorize a new transition. |

**Required disposition:** C-02 stays **OPEN** until Society appoints the IOA and the source, governance, independent key controls, revocation and direct adversarial evidence are accepted. A proposed role definition is not an appointment.

## 4. Separation-of-duty decisions that must not be conflated

- **Origin authority:** establishes who/what is owed. It does not attest a transfer occurred.
- **Institution/provider evidence:** establishes a specific transfer/status under the source’s semantics. It does not establish that the obligation was authorized.
- **Ledger transition:** validates both independently, consumes nonces and commits exactly one permitted state transition. A DB transaction cannot manufacture source truth.
- **Human observation:** may record an immutable `manual_review_attested` fact. It is non-final and non-allocating. More reviewers do not create institution-origin proof.
- **Archive acknowledgement:** proves inclusion/retention under a tested archive contract. It does not prove the financial fact was true or the Society authority legitimate.
- **Recovery approval:** authorizes a specific quarantined generation only after independent reconciliation. It does not retroactively cure missing event evidence.

## 5. Approval record template

For each decision, preserve: decision ID; question; selected option and rejected options; Society authority/delegation; approving names and dates; conflicts; accountable owner and acceptance; independent reviewer; system/source/product/version; data jurisdiction and contracts; threat model; verification commands/results/artifact hashes; residual risk and owner; review date/trigger; rollback/termination process. Unanswered fields explicitly remain `UNSELECTED`.

## 6. Gates and dispositions

- **C-02 — OPEN.** No Society appointment, canonical source, key owner or test exists in this review.
- **C-01 — OPEN.** An ownership model cannot substitute for tested role/deployment/DB denials.
- **C-03/H-09 — OPEN.** Archive, privacy, retention and recovery owners/products are not selected or exercised.
- **H-01 — architecture rule retained.** Humans have no finality capability; institution-origin evidence is required for bank/Mobile Money finality.

This framework is ready to support authorized Society decisions, not to execute them. Overall milestone verdict is in `R3_5_3_IMPLEMENTATION_READINESS_REPORT.md`.
