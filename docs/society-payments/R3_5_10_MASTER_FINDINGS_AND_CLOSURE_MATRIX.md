# R3.5.10 — Master Findings and Closure Matrix

**Rule:** preserve original finding language, severity and acceptance process. This supplemental matrix does not replace an authoritative register, close/downgrade/waive a finding, or imply independent assurance.

| ID | R3.5.10 status | Evidence / limitation | Minimum closure evidence still required |
|---|---|---|---|
| C-01 — Critical: same-account Worker / separate DB boundary | **OPEN** | App schema/migration/trigger installation uses app D1 binding in modified tracked source; exact deployment and identity graph unknown. | Selected architecture, principal/grant map, protected procedure, deployed hashes, direct DML/DDL/trigger replacement denial and independent DB review. |
| C-02 — Critical: independent issuer/owner/source of truth | **OPEN** | No IOA appointment, source/key evidence; app obligation/profile/payer data in untracked source. | Authentic decision/appointments, independent issuer/source, key lifecycle/replay/one-admin tests and independent review. |
| C-03 — Critical: restore identity/audit completeness | **OPEN** | Same-domain app D1 audit and schema; no external archive/restore/epoch evidence. | Independent event witness, complete source/high-water, separate restore identity, quarantine/epoch and replay/reconciliation tests. |
| H-09 — High: archive/recovery | **OPEN** | No qualified archive, privacy retention, backup owner or restore. | Policy, product, access separation, full content, restore rehearsal, privacy/legal/independent review. |
| M-01 — R3.4B.3 evidence/replay | **OPEN** | No sanitized raw replay was performed in R3.5.10; earlier reports are claims. | Authorized evidence bundle, exact environment/source hash, reproducible replay, independent reviewer. |
| M-02 — diagnostic/build assurance | **OPEN** | No test/build/typecheck; history grafted; untracked requirements. | Pinned toolchain/source tree, diagnostic inventory and reproducible build with output. |
| M-03 — abuse/availability/ingress controls | **OPEN** | Webhook buffers before downstream size check; no load/route test; source policy blocks current provider code. | Pre-read hard cap, quotas, rate/parse/crypto limits, monitoring and failure/load evidence. |
| M-04 — Queue decision | **OPEN / optional** | No Queue binding/product/owner/decision qualified. | Authenticated D-16/owner if adopted; otherwise documented omission and no correctness dependency. |
| NF-01 — direct reviewer finality (R3.5.8) | **OPEN** | Local untracked direct-review source writes confirmed/allocation/receipt-eligible state from reviewer assertions. Deployment unknown. | W1 containment plus all-writer inventory; IOA/source proof; SA/DB boundary; recorder/archive/recovery; member truth; independent negative tests and decision. |

H-01 historical status is unchanged and distinct; this assessment does not reopen or close it. W1 alone closes none of these. R3.4B remains **NOT CLEARED**. Financial integrity **NOT CLEARED**; historic exposure and deployment **UNKNOWN**.
