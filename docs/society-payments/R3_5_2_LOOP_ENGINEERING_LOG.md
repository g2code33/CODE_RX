# R3.5.2 — Loop Engineering Log

**Milestone:** R3.5.2 design-only critical/high resolution.
**Repository/branch/base:** `/home/user/CODE_RX`; `arena/b3cd58be-code-rx`; HEAD `12e233c672763bb04e3773b0aa0e3d73b5690aef`.
**Fresh R3.5.2 loops:** **4 of maximum 4 completed.** These are new loops and do not reuse/count the four R3.5.1 loops.
**Independence:** No subagents or separate human reviewer were available. The adversarial passes below were done sequentially by the same agent; they are not independent human opinions.
**Change boundary:** Only the R3.5 design and the four R3.5.2 documents are authorized. No source/config/schema/database/credential/provider/Cloudflare/deployment operation was performed.

## Starting point and mandatory inspection

Confirmed repository root `/home/user/CODE_RX`, branch `arena/b3cd58be-code-rx`, HEAD `12e233c672763bb04e3773b0aa0e3d73b5690aef`. Captured full `git status --short --branch --untracked-files=all` before edits and `git diff --cached --stat` was empty. Initial status had 28 pre-existing tracked modifications and 114 status entries (tracked + untracked); R3.5 and R3.5.1 artifacts were already untracked workspace files. All four requested R3.5.1 files were read in full before any R3.5.2 edit. Read additional evidence from `wrangler.toml`, `functions/env.d.ts`, R3.4B.2 boundary decision, payment route/manual review workflow, provider settlement/webhook/refund workflow, provider policy, profile management and relevant trigger definitions.

### Original outstanding Critical/High inventory (no new finding invented)

From the R3.5.1 register: **C-01, C-02, C-03, H-01, H-09**. Full verbatim description, evidence, affected component, required correction and original status are preserved in `R3_5_2_CRITICAL_HIGH_RESOLUTION.md`; all 17 IDs and original severity/title are tracked in `R3_5_2_FINDINGS_REGISTER.md`.

### Source facts rechecked

- `wrangler.toml` has one `coderxsociety-api` Worker, D1 `DB` and R2 `BUCKET`; no distinct canonical ledger/authority is configured there.
- `Env` exposes app D1 and app R2 to this application runtime; declared provider/restore variables are not proof of deployed secrets.
- `routes.ts` calls `reviewDirectSubmission`; `workflow.ts` currently accepts one reviewer’s actual amount/currency/reference/source and batches review plus `direct_verified` payment, confirmation, allocation and audit in app D1.
- `provider-workflow.ts:settleVerifiedAttempt` writes provider record/allocation through the same `env.DB`; webhook verification and state handling occur within that application service.
- `profiles.ts` allows one PHANTOM actor to append/activate/assign profile configuration in app D1.
- `provider-policy.ts` currently throws for all provider operations, and the gateway-attempt route returns 503. No provider operation was invoked.
- The current R3.5.1 source review states D1 triggers do not authenticate SQL callers and SQLite trigger/`OR REPLACE` observations do not establish D1 behavior.

No source code or tests were changed/run in R3.5.2.

## Loop 1 — Reopen the write boundary; compare architecture options

### Inspect
Read the current R3.5.1 recommendation and its C-01/C-02 evidence beside current Worker/D1 ownership and R3.4B.2. Confirmed that moving code to another Worker or account does not itself prevent the new Worker’s broad-DML credential from forging rows.

### Challenge
- **Architecture:** separate account + external DB credential in one Worker is better than shared D1, but that Worker can still issue arbitrary DML if compromised.
- **Cloudflare:** Worker binding scope is not a database row/table authorization claim; D1 trigger-visible caller roles are not established. Cross-account denial is also not tested.
- **Payment/ledger:** a signed caller envelope is not enough if its signing service trusts app D1 or the receiving process has broad DML.
- **Adversarial:** app D1 writer, app Worker Editor or compromised relay can send arbitrary HTTPS assertions; endpoint authentication alone does not prove payment.
- **Restore/DR:** app/service split does not make a restored DB fresh or complete.
- **Readiness:** no actual target product, crypto verification primitive or role model exists to validate.

### Findings / correction
No new findings were added. R3.5.1 C-01/C-02 remain open. R3.5.2 design changed recommendation to a proof-gated external relational ledger, fixed transition procedures, no canonical D1, no broad DML service role, and required separate signed obligation/source capabilities. The architecture alternatives table explicitly rejects A (shared D1), B (same-account Worker/D1), and C (separate account + broad runtime DML); D is conditionally recommended.

### Re-review and verification
Re-read §22.1–22.3 against current source. The diagram and text now say that app D1/Worker can submit claims but does not have the ledger database/procedure identity or private keys. Procedures, not Worker middleware, are the enforcement locus. Cross-account D1 behavior is not asserted as proven. Kept C-01/C-02 open pending account/product/owner evidence. Continued because a procedure that merely trusted the calling application would still fail.

## Loop 2 — Challenge signatures, provider evidence and DB-capability bypass

### Inspect
Revisited provider initialization, webhook handling, `settleVerifiedAttempt`, profile config and current shared D1 write paths. Reviewed R3.5.1 H-04/H-08 and the D1 trigger boundary conclusion.

### Challenge
- A HMAC verifier that also knows the signing secret may forge evidence; a verifier Worker holding DB DML can bypass its own code checks.
- Provider adapter results and caller-supplied `verified` booleans are application-generated claims, not provider-origin proof.
- A single verifier compromise, same event ID with altered body, account substitution, replayed nonce, changed amount/currency/destination, `INSERT OR REPLACE`, or concurrent settlement could defeat a purely descriptive API contract.
- It is unsupported to assert any named database already provides the required in-transaction signature verification or role semantics.

### Findings / correction
No new findings added. Refined §22.3: context/domain/audience-bound canonical signed evidence package; separate issuer and 2-of-2 independently administered provider verifiers; database application roles get fixed procedure execution and limited reads only, no base-table DML/DDL/grants; procedures verify signatures, consume nonces and atomically bind intent, account/config, amount/currency, event/transaction IDs, allocation, audit and outbox. The exact DB cryptographic primitive is explicitly a qualification requirement; if signatures are checked only in the same broad-DML app process, reject the product. Specified immutable history, unique keys, conditional/serializable transitions and no replacement semantics.

### Re-review and verification
Compared all authority-bearing operations in the proposed protocol: intent issuance, provider-confirmed settlement, allocation, correction, refunds and reconciliation. Application callers and a single provider verifier cannot produce the necessary package; DB direct DML is denied by role. Re-read source to confirm that this is a future boundary, not current behavior. No live provider/Cloudflare/DB checks were available or performed. Kept C-01, C-02, C-03 and H-09 open and H-04/H-08 only design-closed. Continued because manual approval still exposed a human collusion path.

## Loop 3 — Falsify two-person manual review

### Inspect
Read the full `reviewDirectSubmission` transaction and routes/evidence path. Confirmed one reviewer presently posts `direct_verified` payment/allocation in app D1 and evidence may be in app R2. Re-read H-01’s exact original finding and residual-collusion conclusion.

### Challenge
- Two reviewers may collude, share access, be under one administrator or review a forged statement; neither signature proves bank credit.
- Reviewer+administrator collusion could change case facts/destination, choose reviewers or alter evidence if the same app trust domain controls roles/storage.
- Screenshots, copied statements and manually entered actual amount/reference can be fabricated or altered; reviewers may repeat/replay a decision against a different intent.
- A risk-acceptance statement does not convert a human assertion into independent financial evidence.

### Findings / correction
No new findings added. The design rejects human-only finality completely. Human case decisions create append-only `manual_review_attested` records only; they cannot allocate, credit a balance, create final receipts, satisfy provider procedures or be overridden by admin. Bank/Mobile Money finality requires an institution-origin proof or separately authenticated direct query under the independent evidence policy, bound to account, intent, transaction, amount, currency, status and sequence/time. If no feed/proof exists, claim remains pending/non-final. Added reviewer separation, no self-approval, separate identities, evidence custody/access audits, immutable case-version signatures, replay controls, independent audits, and explicit status/provenance taxonomy.

### Re-review and verification
Reread §22.4 against H-01 and source paths. Tried attack paths for two-reviewer collusion, reviewer+admin, fake payer screenshot, app-R2 tampering, wrong currency/amount/destination, duplicate/replayed case and provider reclassification. In each, humans lack any procedure/credential/key able to create finality; only the institution-origin proof path can finalize. This resolves H-01 by removing human finality, not by claiming two-person controls eliminate collusion. No actual bank feed or implementation exists; channel finalization remains unqualified. Continued because recovery and audit needed a consistent authority source.

## Loop 4 — Restore, archive, audit, Cloudflare limits and readiness

### Inspect
Reviewed §22.1–22.8 together and compared to original C-03/H-09 plus R3.5.1 Cloudflare and TypeScript evidence. Checked the target against app binding/config reality and the requirement to retain R3.4B disabled.

### Challenge
- A local signed hash or database snapshot cannot show event completeness; one archive could be stale, missing or jointly mutable.
- A database commit plus an unacknowledged archive entry could be misrepresented as final; archive failure must remain pending.
- A restored DB may reuse a clearance/epoch, omit provider/refund effects, or have schema/procedure/key drift.
- Full-content archive creates privacy, retention, key ownership and deletion conflicts not solved by encryption alone.
- Cloudflare secret bindings do not hide a secret from code running in that Worker; account separation is not database role enforcement. D1/SQLite must not be called canonical.
- A documentation change cannot fix or remeasure TypeScript diagnostics; the 238 count is prior evidence only.

### Findings / correction
No new findings added. §22.6–22.9 defines signed append-only events, two independent immutable witness/archive domains, no final receipt before matching durable acknowledgements, external one-use recovery epoch/certificate, quarantined rebuild/replay, external reconciliation, drift checks and fail-closed handling. It explicitly keeps H-09 open until product/privacy/legal/retention/RPO evidence exists; C-03 stays open until selected product and restore tests pass. Added Cloudflare “documented vs not assumed vs test required,” key/deploy caveats, and TypeScript baseline/remediation without claiming fresh results.

### Re-review and verification
Read all of §22 back from the saved design file. Cross-checked: H-01 resolution is non-final by construction; C-01 does not depend on a speculative cross-account D1 property; C-02 still requires an appointed owner; C-03 still requires actual restore proof; H-09 still requires product/privacy selection. The architecture and final verdict do not contradict R3.4B.2 or enable provider/gateway work. The loop cap is reached; no fifth loop.

## Traceability / closure decisions after four new loops

| ID | Original severity | R3.5.1 status | R3.5.2 design disposition | Why it is not a fabricated PASS |
|---|---|---|---|---|
| C-01 | Critical | Open | **Open — qualification required** | Changed to no canonical D1 + proof-gated procedures, but actual account/identity and product controls were not tested. |
| C-02 | Critical | Open | **Open — owner required** | Independent owner/identity root is specified but cannot be appointed or assessed here. |
| C-03 | Critical | Open | **Open — product/restore required** | Event recovery protocol is specified; no archive/ledger product or restore evidence exists. |
| H-01 | High | Open | **Closed at architecture level** | Human reviewers have no finality capability; implementation/feed tests remain mandatory. |
| H-02 | High | Closed in design | **Closed in design only** | Exact profile/owner implementation and provider account tests remain. |
| H-03 | High | Closed in design | **Closed in design only** | Containment/rebuild drill remains. |
| H-04 | High | Closed in design | **Closed in design only** | Transaction/signature/archive semantics must qualify on product. |
| H-05 | High | Closed in design | **Closed in design only** | Finance policy and concurrent refund tests remain. |
| H-06 | High | Closed in design | **Closed in design only** | Legacy reader/writer retirement and row-level migration remain. |
| H-07 | High | Closed in design | **Closed in design only** | Provider contract and customer-facing tests remain. |
| H-08 | High | Closed in design | **Closed in design only** | Database native role/procedure/signature model remains unselected/unqualified. |
| H-09 | High | Open | **Open — product/privacy qualification required** | Archive encryption/retention and durability have not been selected/tested. |

All 17 IDs, including M-01–M-04 and L-01, remain in `R3_5_2_FINDINGS_REGISTER.md`.

## Checks actually performed

- Read the four complete R3.5.1 deliverables before edits.
- Inspected repo, branch, HEAD and full initial status; cached diff was empty.
- Read the relevant current Worker configuration, Env, R3.4B.2 decision, payment manual review, provider settlement/webhook/refund/policy, merchant profile and trigger source.
- Read back the saved R3.5.2 normative design sections after the design edits and checked its finding-to-gate statements against original finding IDs.
- **No tests, TypeScript check, SQLite/D1 probe, provider API/sandbox, Cloudflare account test, database product test, deployment or infrastructure action was run.** The previous R3.5.1 Functions result remains 238 diagnostics; no claim of improvement.
- Final closeout after all five outputs were written: `git diff --check` passed for tracked changes; a direct scan found no trailing whitespace in the five deliverables; staged diff is empty. Initial status had 114 entries; final has 118. Removing exactly the four new R3.5.2 untracked documents from the final porcelain status yields a byte-for-byte match to the captured initial status. Existing 28 tracked diffs and all pre-existing untracked files remain unchanged in status; tracked `git diff --stat` is 2,007 insertions / 204 deletions across those same 28 pre-existing unrelated paths.

## Stop decision

Four new loops are complete. Findings counts remain 17 total: 3 Critical, 9 High, 4 Medium, 1 Low. Nine are design-closed (H-01–H-08 and L-01); eight remain open (C-01, C-02, C-03, H-09, M-01–M-04). **NOT APPROVED FOR IMPLEMENTATION.** R3.4B remains **NOT CLEARED**. No activation, Paystack, deployment or R4 work is authorized.
