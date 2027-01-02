# R3.5.10 — Complete Financial-Finality Writer Inventory

**Verdict:** local worktree source contains multiple finality-affecting and financial-truth writers. This is an inventory of repository-visible code, not proof of complete external coverage. All Society Payment source files are untracked at current HEAD. No endpoint, DB, provider or production role was exercised. Financial integrity remains **NOT CLEARED**; deployment and external write reachability **UNKNOWN**.

## Writer classes and treatment

| ID | Writer class / source | Effect and control observation | Disposition |
|---|---|---|---|
| FW-01 | Direct manual review: `routes.ts` → `workflow.ts` review function | Reviewer enters matching claim values and source label; code writes review, direct payment, verified submission, confirmed payment, allocation, audit; then member notification/receipt path. Auth/scope/self-review controls do not provide independent source authenticity. | Critical finality gap in source. Human review must not create canonical paid state. Keep non-final pending/observed only until protected SA proof. |
| FW-02 | Provider verify / settle: `provider-workflow.ts` | Helper can write payment, reconcile attempt, confirm payment, allocate and audit after adapter result. Provider policy unconditionally blocks normal operation; source path exists nonetheless. | Keep blocked. A future sole finality transition must be protected by SA, not this application writer. |
| FW-03 | Provider webhook | Event persistence and potential provider settlement via same helper. Route buffers full body before later handler cap. Policy blocks operation. | Retire or re-home writer; hard ingress bound must precede read. No live webhook claim. |
| FW-04 | Refund execute / confirm | Refund status updates and provider dispatch; method lacks linked compensating ledger postings. Provider execution is blocked. | No refund accounting qualification; require separate immutable linked reversal entries and proof. |
| FW-05 | Refund request / approval | Application D1 refund records and approval/audit; PHANTOM check does not prove cash outcome. | Administrative intent only, never financial finality. |
| FW-06 | Provider reconciliation | Writes matched/discrepancy result and audit. | A “matched” application label cannot certify source settlement. External evidence absent. |
| FW-07 | Direct claim intake / resubmission | Creates pending claim, relationships, audit and reviewer notification; duplicate/reference/open-obligation checks. | Non-final intake; ensure no UI or report implies payment. |
| FW-08 | Evidence upload | R2 object and metadata/hash; authorization and file checks. | Byte integrity is not source authenticity; R2 policy/retention unknown. |
| FW-09 | Intent and truth-input management | Request, scope, obligations, payer links, destination/profile/config, grants, status and policy writers across `workflow.ts`, `profiles.ts`, `service.ts`. These define what payment means and who can act. | Include in all-writer perimeter; bind immutable intent/version, issuer and authority. Not finality by themselves. |
| FW-10 | Schema/migration/trigger/restore | App `ensureSchema` invokes payment additive migrations, indexes, trigger replacement and readiness marker via shared D1. Installer includes trigger replacement capability. | App D1 capability is not separated. Actual deployed DDL rights unknown; require distinct deployment identity and bypass-denial tests. |
| FW-11 | Audit / trigger audit | App writes audit; trigger-generated audit is in same application DB domain. | Not an independent witness; failure/coverage and external durability unqualified. |
| FW-12 | Direct SQL, operator, dashboard, external services, restore identities | Could mutate records depending on actual privileges; external graph is unavailable. | Reachability unknown; cannot claim inventory proves no other writer. Test only in authorized isolated system. |

## Derived financial truth consumers

Allocation sum changes outstanding balance. `confirmed` status feeds receipt creation and member-facing claims. Notifications can say “payment confirmed.” CGM/member projections may surface payment state via shared APIs. These are consumers, but must be included because a shadow-finality projection can mislead even if canonical writes are blocked. The application’s own D1 values do not provide institution-authenticated proof.

## Invariant/control gaps

Source-level triggers constrain status edges, relation consistency and allocation ceilings, but accept records created by the same application domain and do not authenticate caller identity or origin. Provider-policy fail-closed behavior reduces current source reachability, but untracked code can be included in a build if committed and deployed; no runtime artifact mapping is available. D1 and schema installation share app DB authority in source. Refund, reversal, reconciliation, restore, notifications, audit, migration, manual SQL, import, export/replay, and operational repair must be covered before “complete” is asserted.

## Closure evidence required

Produce signed source/build SHA and deployed artifact map; enumerate every Worker/job/cron/queue/webhook/operator/restore/migration/dashboard/SQL principal; inspect grants and prove direct DML/DDL and guard replacement denied; enumerate event/state graph and all projections; test races, retries, timeout/outcome-unknown, duplicate/replay, source mismatch, audit outage and recovery; obtain separate external institution/provider evidence and independent accounting/security review. No such evidence is in this repository-only assessment. FW-01 and NF-01 remain OPEN.
