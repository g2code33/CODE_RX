# R3.5.2 — Critical and High Findings Resolution

**Scope:** Design-only follow-up to R3.5.1. No source/schema/config/credential/database/infrastructure/provider/deployment changes.
**Baseline:** repository `/home/user/CODE_RX`, branch `arena/b3cd58be-code-rx`, HEAD `12e233c672763bb04e3773b0aa0e3d73b5690aef`.
**Prior disposition preserved:** R3.5.1 was **NOT APPROVED FOR IMPLEMENTATION** and R3.4B remains **NOT CLEARED**. R3.5.2 does not imply approval or activation.
**Method disclosure:** four new sequential adversarial design loops were performed by the same agent. They are not independent human opinions. This document extracts original open findings from the R3.5.1 register; it does not invent or downgrade them.

## 1. Resolution decision

The R3.5.1 proposal is not sufficient as written: an Authority Worker with broad database DML could forge state if compromised; account separation by itself does not constrain database writes; and two human signatures cannot prove a manual payment or stop collusion.

R3.5.2 recommends a **proof-gated relational ledger** with (1) no canonical D1; (2) native database roles denying application/base-table DML; (3) fixed transactional transition procedures that validate independently signed, purpose-bound, single-use evidence capabilities inside the protected transaction; (4) distinct obligation issuer and independently administered provider verifiers; (5) institution-origin proof as the only path from a direct bank/Mobile Money claim to finality; and (6) a full signed event stream mirrored to independent immutable witness/archive domains. General application services, app D1 writers, a single verifier or two human reviewers cannot create final payment state.

The exact database, signature-verification primitive, archive products, organization owners and account controls are unselected and unqualified. Therefore C-01, C-02, C-03 and H-09 remain open. H-01 is closed at design level by removing human-only finality, not by treating two approvals as sufficient. The overall verdict remains **NOT APPROVED FOR IMPLEMENTATION**.

## 2. Verbatim extraction: unresolved R3.5.1 Critical and High findings

The following quoted fields are copied from `R3_5_1_FINDINGS_REGISTER.md`; formatting only is adjusted. “Affected component” is the register’s original boundary description. The explicit trust-boundary column adds no change to the original evidence or conclusion.

### C-01 — Critical — Same-account Worker deployment can undermine separate-D1 boundary

> **Description:** Original recommendation treated a separate D1 binding and Service Binding as a sufficient boundary. It did not account for an app Worker Editor being able to deploy changed Worker binding configuration, nor that Service Bindings are same-account.
>
> **Evidence:** `wrangler.toml` has one general Worker and one D1. Cloudflare Workers authorization docs say an existing Worker can be deployed with a D1 binding using Worker Editor and no separate permission on the bound D1. Service Binding docs require the target Worker to be on the same account. Documentation is not a test of this account’s exact binding validation.
>
> **Affected component:** Worker runtime/database boundary, CI/deployment identity, Service Binding.
>
> **Required correction:** Revised design rejects same-account D1 + Service Binding as sole isolation. Put Authority and data in separately administered account B; external database credentials/roles are absent from account A; use HTTPS signed protocols, not cross-account Service Binding. Do not claim isolation before test.

**Affected trust boundary:** app Worker/app-D1 writer/Worker Editor → canonical database, Authority deployment and secrets.
**Original R3.5.1 status:** OPEN — BLOCKING QUALIFICATION; actual cross-account denial not proven.

**R3.5.2 correction:** Do not place the canonical ledger in D1 and do not expose a broad-DML ledger credential to any general Worker. Use an external transactional relational ledger with fixed procedures and procedure-only roles. App callers have no database identity/credential; HTTPS reachability accepts no unsigned success claim. Account separation remains defense-in-depth; R3.5.2 no longer depends on proving a cross-account D1 binding denial. Scoped app admins/deployers cannot mint the required obligation/provider/institution proofs.

**Verification criteria:** In isolated accounts and the selected database, prove app runtime, Worker Editor, app-D1 writer, CI, preview and dashboard principals cannot bind/query/deploy to the ledger or reach secrets; test same-account binding behavior only to document the threat; prove no canonical D1 binding exists; direct DML/DDL/grant attempts fail; malformed/unsigned proof packages cannot be accepted through the transition API. Record exact identities, commands, denial evidence, builds and database role/procedure hashes.

**Status:** **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.** Design removes the vulnerable D1 assumption, but deployed IAM/account and DB authorization have not been tested.
**Residual risk:** account root, ledger procedure owner, malicious migration/deploy chain and collusion across proof-key administrators remain TCB. No individual scoped administrator may hold procedure-DDL rights; use a non-login owner and a just-in-time migration identity released only after two distinct artifact-bound approvals and externally logged procedure/grant hashes. This control itself requires qualification.

### C-02 — Critical — Identity and obligation issuer lacks an independent source of truth/owner

> **Description:** A signed intent is not trustworthy if its issuer reads mutable app D1/JWT or accepts administrator claims from the same compromised general Worker. The original document named an issuer but did not define who owns canonical payer, obligation, amount, currency, scope, reviewer role or receiving merchant identity.
>
> **Evidence:** `functions/[[path]].ts` uses the app `Env` and same D1; `workflow.ts` creates requests/obligations; `profiles.ts` creates and activates merchant profiles/config and scope assignments in same DB using PHANTOM. The current app JWT secret and data store are in the general app trust domain.
>
> **Affected component:** Identity/Intent Issuer, obligation authority, administrator policy, merchant profile registry.
>
> **Required correction:** The design now requires an independently operated Identity/Obligation Authority that owns canonical terms and reviewer roles, signs exact immutable versions, supports revocation, and requires two distinct admin approvals for changes. App D1/JWT are explicitly non-authoritative. Name the owner, identity system, signing key lifecycle, availability and audit policy before implementation.

**Affected trust boundary:** app authentication and mutable obligation/profile D1 → identity/intent signing root → payment terms accepted by ledger.
**Original R3.5.1 status:** OPEN — BLOCKING OWNER/ROOT-OF-TRUST DECISION.

**R3.5.2 correction:** Require Society appointment of a separate owner before implementation. That authority must own canonical member/payer eligibility, obligation, amount/currency, merchant destination/account/profile, reviewer roles, allowed channel and immutable versions. Every issued intent signs exact canonical bytes, audience, subject, configuration digest, expiry, key ID and nonce. Two independent administrators approve changes; revocation is external and auditable. The current app D1/JWT, UI, PHANTOM claim or a single administrator is never a source of truth. This specifies the necessary role but cannot name a real owner absent organizational evidence.

**Verification criteria:** Governance document names accountable organization/people, identity source, key custodians, availability, revocation, audit and conflict policy. Independent threat test compromises app Worker and app D1 writer and attempts to alter payer, obligation, amount, currency, destination, scope, reviewer role and old-version state; issuer/ledger reject all unsigned or stale values. Test one-admin change, two-identity independence, key rotation/revocation, expiry, replay and signed-version immutability.

**Status:** **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.** Owner and identity system are not selected.
**Residual risk:** Society root authority or both change approvers can issue false terms; organizational governance and independent audit are part of TCB.

### C-03 — Critical — Restore safety depended on unverified snapshot identity and incomplete audit data

> **Description:** A signed hash or local restore marker cannot establish the active snapshot or reconstruct missing manual/refund facts. A stale restore could discard events after the bookmark; replayed clearance/epochs could re-enable processing.
>
> **Evidence:** R3.4B.2 says current local barrier is not independent clearance. Cloudflare D1 Time Travel docs describe in-place overwrite and cancellation of in-flight queries and do not establish app/provider reconciliation; reviewed docs say D1 does not yet clone/fork. A Worker-visible exact running bookmark/generation API was not established. Existing manual evidence can be in app R2/D1.
>
> **Affected component:** Canonical database, event journal, restore control plane, manual evidence custody, refunds and reservations.
>
> **Required correction:** Use a complete, independently administered full-content append-only financial journal with stable event IDs/high-water. Final status is withheld until external durable journal ack. Restore into quarantine, prove provider-issued operation/point identity, replay to journal high-water, reconcile every unresolved provider/manual/refund/reservation, use one-use external epoch and two-person certificate. If point identity or journal is unavailable, never reactivate.

**Affected trust boundary:** database backup/restore operator and restored DB → external event authority, archive witnesses and reactivation control plane.
**Original R3.5.1 status:** OPEN — BLOCKING PRODUCT/RESTORE QUALIFICATION.

**R3.5.2 correction:** Make the signed append-only event sequence the recovery source; database tables are rebuildable projections. Require two independent immutable archive/witness domains and signed sequence roots. Restore into a new quarantined generation, replay every full event to the latest jointly witnessed high-water, reconcile all provider/bank side effects, reservations, allocations, refunds, reversals and manual claims, then consume a one-use external recovery certificate bound to generation, provider restore operation, replay root, schema/key digest, report digest and new monotonic epoch. A stale or internally consistent snapshot cannot enable finality. If archive history or point identity cannot be proven, do not reactivate.

**Verification criteria:** Selected product restore exercises behind a witnessed sequence, tampered snapshot, omitted event, missing archive, divergent roots, replayed webhook/refund, open reservation, manual claim, reuse of recovery certificate/epoch, role/schema drift and uncertain provider outcome. Confirm exact provider-issued restore operation/point evidence, full deterministic rebuild, independent archive inclusion proofs, rejected replay, read-only quarantine and disabled state on every discrepancy.

**Status:** **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.** Event protocol is designed; ledger/archive/restore products and their evidence are not selected or proven.
**Residual risk:** collusion of both archive domains and recovery administrators, or provider/institution records unavailable after incident, can prevent reliable recovery; system must stop rather than invent state.

### H-01 — High — Manual evidence and reviewer authority were too dependent on one app reviewer

> **Description:** The original design allowed a reviewer attestation but did not require two people on each manual settlement or independent evidence custody. A payer screenshot or mutable app-R2 object could be mistaken for bank confirmation.
>
> **Evidence:** `workflow.ts:748–856` writes manual approval/confirmed record/allocation after one reviewer; `routes.ts:347–350` exposes this route in general Worker. Evidence routes use app `BUCKET` (`routes.ts:352–365`).
>
> **Affected component:** Manual submission, evidence custody, reviewer roles, ledger provenance.
>
> **Required correction:** Authority-owned encrypted evidence storage, two distinct reviewers on every manual confirmation, both independently inspect receiving account statement using independent access, no payer/requester self-review, dual signed case-specific facts, and immutable `manual_attested` ledger/event. Provider IDs prohibited. If an independent bank/MoMo API/feed is unavailable, manual finality requires written finance/security-owner acceptance of human risk plus periodic independent statement audit; otherwise leave pending. Two signatures cannot prevent collusion or prove a false statement.

**Affected trust boundary:** payer submission/app R2/human reviewers/finance administrators → manual evidence → canonical payment, allocation, receipt and balances.
**Original R3.5.1 status:** OPEN — HIGH; two colluding reviewers cannot be prevented by the two-signature rule.

**R3.5.2 correction:** Resolve the trust issue by removing human attestation as a finality capability. A direct bank/Mobile Money claim becomes final only on a qualified institution-origin transaction proof or separately authenticated direct institution query verified under the proof policy. Two human reviewers may create immutable `manual_review_attested` observations but have no ledger procedure/credential/key that can produce a confirmed allocation or official settled receipt. Without the institution proof, claim remains non-final indefinitely; no admin/risk acceptance can convert it to final. Keep exact provenance separate from `provider_verified`.

**Verification criteria:** Attempt final settlement using payer screenshot, forged statement, one reviewer, duplicate reviewer, colluding reviewers, reviewer+administrator collusion, self-review, stale/replayed case, changed amount/currency/destination, reused transaction ID, compromised app R2, app-D1 direct write and attempted manual-to-provider reclassification. Every route must fail to create final event/allocation. An institution-origin proof must bind account, transaction ID, intent, amount, currency, status, sequence/time and reversals; duplicate/replay/conflict fails. Verify immutable review history, separate reviewer identities/access logs, independent statement audit and no user-facing “verified/settled” claim for a human-only state.

**Status:** **CLOSED AT ARCHITECTURE LEVEL; implementation and institution-feed qualification remain mandatory.** Resolution is non-final-by-default, not two-person trust. If no feed exists, no manual finality is supported.
**Residual risk:** bank/feed issuer compromise or collusion of all verifier/ledger roots; incorrectly sourced institution data; inability to finalize manual claims without an electronic proof path.

### H-09 — High — Full-content journal is a critical new store but product/privacy controls are not specified

> **Description:** The revised full-content journal is necessary to rebuild manual/provider/refund facts, but it duplicates financial/member data and itself becomes security-sensitive. The design does not name a journal product, encryption/key owner, retention/deletion/legal-hold policy, restore SLO or proof of immutable append semantics.
>
> **Evidence:** The design proposes full encrypted event payloads, idempotent append and external ack, but no product/account/owner is selected. Only hash checkpoints existed in the previous text.
>
> **Affected component:** Full-content event journal, manual evidence, legal/privacy retention, cryptographic keys, recovery service.
>
> **Required correction:** Select independently administered append-only store; event minimization/encryption at rest and in transit; separate read/write keys and signer; strict retention/legal-hold/delete policy; key rotation, audit and recovery RPO/SLO; finality only after durable acknowledged append. Design independent evidence checks for journal event signatures.

**Affected trust boundary:** canonical ledger/event stream → two independent archive/witness domains → privacy/key/retention and restore operators.
**Original R3.5.1 status:** OPEN — HIGH / PRODUCT AND PRIVACY REVIEW REQUIRED.

**R3.5.2 correction:** Define two independent archive domains, full replay facts with minimized/pseudonymous event contents, encryption in transit/at rest, separate signing/encryption keys, append-only permissions, audited reads/exports, rotation/revocation, retention/legal hold/deletion and recovery service objectives. No journal consumer can write the canonical ledger; no ledger runtime can delete archive entries. Cryptographically verify archived event envelopes and sequence links. Keep unnecessary raw bank documents outside the journal in separate encrypted evidence storage; journal records a signed digest/reference and preservation policy.

**Verification criteria:** Privacy impact and legal retention review; product threat model; unauthorized read/update/delete and role tests; concurrent duplicate append; signed inclusion/sequence checkpoint; durable ack under failover; archive replay and restore; key rotation/revocation; data minimization and expiry/legal-hold exercise; RPO/RTO measurements; independent comparison to source statements and ledger projections.

**Status:** **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.** Controls are specified, but no archive vendor, legal policy, key owner or durability test is evidenced.
**Residual risk:** archive domain/operator collusion, privacy breach, legal conflict between immutable retention and deletion obligations, or incomplete archive replication. Until owners accept and products pass, no implementation.

## 3. Traceability matrix — all unresolved Critical and High findings

| Original ID / severity | Original trust boundary | Architectural correction | Verification criteria/evidence | R3.5.2 disposition |
|---|---|---|---|---|
| C-01 / Critical | App Worker/D1/Editor → canonical DB and Authority deploy/secrets | No canonical D1; no app DB identity; proof-gated external ledger procedures; account separation is defense-in-depth, not permission assumption. | Actual app/CI/preview/dashboard identities denied DB, proof key, authority deploy and DDL; signed proof required even via public HTTPS; no D1 binding. | **Open — qualification required** |
| C-02 / Critical | Mutable app D1/JWT/admin → intent and obligation source | Society-appointed independent identity/obligation authority; immutable signed intent and config; 2-person change approval, external revocation; app facts non-authoritative. | Named owner and key policy; compromised app/D1 field mutation rejected; expired/revoked/replayed/one-admin change tests. | **Open — owner and qualification required** |
| C-03 / Critical | Restored DB/operator → current event truth and clearance | Signed event stream, two independent archive witnesses, quarantined projection rebuild, external one-use recovery epoch/certificate. | Restore stale/tampered/missing/divergent event; reconcile external side effects; prove no reactivation absent complete event/root/operation evidence. | **Open — product/restore qualification required** |
| H-01 / High | Human reviewers/app evidence → final manual payment | Human-only decisions are non-final; direct institution-origin proof required for any bank/MoMo finality; no human override procedure. | Collusion/self-approval/screenshot/admin/replay/destination manipulation never creates final allocation; institution proof tests; immutable audit. | **Closed at architecture level; feed qualification required** |
| H-09 / High | Ledger/archive contents → privacy, integrity, retention and recovery | Two separately administered signed immutable archives; minimize/pseudonymize, encrypt, separate keys/roles, approved retention/legal policy, measurable RPO/RTO. | Product, privacy/legal review, durability, access-denial, replay, key lifecycle, deletion/hold and full rebuild evidence. | **Open — product/policy qualification required** |

**Closure rule:** “Closed at architecture level” means the proposed design removes the attack path in principle. It is not evidence that any control exists. The implementation qualification plan defines mandatory acceptance tests. All remaining findings stay blocking for implementation approval.

## 4. Alternatives and why the correction is necessary

- Same-account D1 plus triggers is rejected because D1 binding/SQL access is a resource capability, not a caller-authenticated role; a schema-capable writer may alter guards.
- Separate Worker/D1 or same-account Service Binding is rejected as the sole boundary because service routing does not authenticate proof and does not provide caller-specific D1 roles.
- Separate Cloudflare accounts plus a broad-DML Authority Worker improves isolation but still lets compromised authority code holding DML fabricate state.
- Proof-gated procedures plus independent signed intent/source evidence constrain even a DB API caller or secondary Worker: the caller can invoke fixed operations but cannot forge issuer/verifier/institution signatures or bypass atomic nonce/state checks. This is only defensible if exact database procedure/crypto behavior qualifies; absent that proof, stop rather than downgrade.

## 5. Final state

All five R3.5.1 outstanding Critical/High findings are accounted for. Three Critical and one High remain open; H-01 is resolved only by prohibiting human-only finality; H-02–H-08 retain their R3.5.1 design-level closure with implementation evidence gates. The total original finding inventory and all dispositions are in `R3_5_2_FINDINGS_REGISTER.md`.

**Verdict: NOT APPROVED FOR IMPLEMENTATION.** R3.4B remains **NOT CLEARED**. This resolution authorizes no code, infrastructure, provider, deployment, Paystack, or settlement operation.
