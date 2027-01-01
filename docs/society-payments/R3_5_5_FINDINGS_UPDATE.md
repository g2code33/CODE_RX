# R3.5.5 — Findings Update

**Baseline:** `R3_5_2_FINDINGS_REGISTER.md` (17 findings: 3 Critical, 9 High, 4 Medium, 1 Low). This update preserves original finding IDs, titles, history and disposition. It is not a replacement for the complete historical register or technical qualification record.

**Update result:** No accepted new evidence was supplied in this work. No finding changes status. R3.4B remains **NOT CLEARED**; R3.5 remains **NOT APPROVED FOR IMPLEMENTATION** on the preserved R3.5.2 basis. This documentation does not authorize any implementation, account access, provider operation or deployment.

## Status reconciliation

| ID | Severity | Original finding title (preserved) | R3.5.2 status/disposition | R3.5.5 evidence/status update |
|---|---|---|---|---|
| C-01 | Critical | Same-account Worker deployment can undermine separate-D1 boundary | OPEN — implementation or infrastructure qualification required | No accepted control-plane/deployment/DB evidence. OPEN. |
| C-02 | Critical | Identity and obligation issuer lacks an independent source of truth/owner | OPEN — owner and qualification required | No authorized owner, source-of-truth evidence or adversarial test evidence. OPEN. |
| C-03 | Critical | Restore safety depended on unverified snapshot identity and incomplete audit data | OPEN — product/restore qualification required | No selected/qualified recovery product or witnessed restore/rebuild evidence. OPEN. |
| H-01 | High | Manual evidence and reviewer authority were too dependent on one app reviewer | CLOSED AT ARCHITECTURE LEVEL; implementation and feed qualification required | No new evidence; historical design-level status unchanged, not implementation closed. |
| H-02 | High | Merchant profile or receiving account could be redirected by one admin | CLOSED IN R3.5.1 DESIGN; implementation/provider qualification required | No new evidence; historical design-level status unchanged, not implementation closed. |
| H-03 | High | Authority compromise response was not operationally specified | CLOSED IN R3.5.1 DESIGN; incident drill required | No new exercise evidence; historical design-level status unchanged. |
| H-04 | High | Atomic settlement and webhook idempotency crossed transaction boundaries | CLOSED IN R3.5.1 DESIGN; selected-product qualification required | No new product/test evidence; historical design-level status unchanged. |
| H-05 | High | Refund limits, approvals and concurrent execution were incomplete | CLOSED IN R3.5.1 DESIGN; finance/product qualification required | No new product/test evidence; historical design-level status unchanged. |
| H-06 | High | Existing application DB/R2 paths could remain a shadow canonical ledger | CLOSED IN R3.5.1 DESIGN; cutover test required | No migration/cutover evidence; historical design-level status unchanged. |
| H-07 | High | “Settlement” status could be confused with provider capture or bank payout | CLOSED IN R3.5.1 DESIGN; provider contract/UI acceptance required | No provider-contract/UI evidence; historical design-level status unchanged. |
| H-08 | High | Database privilege and separate deployment roles were underspecified | CLOSED AT DESIGN LEVEL; exact DB native-role/procedure/crypto qualification required | No product or bypass-test evidence; historical design-level status unchanged. |
| H-09 | High | Full-content journal is a critical new store but product/privacy controls are not specified | OPEN — implementation or infrastructure qualification required | No archive product, privacy/legal evidence, immutable append, retention or recovery evidence accepted. OPEN. |
| M-01 | Medium | R3.4B.3 independent review artifact is not present | OPEN — evidence artifact required | No R3.4B.3 independent review artifact received or accepted. OPEN. |
| M-02 | Medium | 234 Functions diagnostics lack full root-cause attribution | OPEN — implementation-readiness work required | No complete pinned diagnostic inventory/root-cause evidence received. OPEN. |
| M-03 | Medium | Public HTTPS Authority endpoint abuse/availability policy needs exact controls | OPEN — thresholds and implementation qualification required | No approved exact controls or load/abuse test evidence received. OPEN. |
| M-04 | Medium | Queue is optional but operational delivery/dead-letter behavior has no chosen owner | OPEN — decide before any Queue implementation; non-blocking if omitted | No authorized omission/adoption decision or owner appointment; do not infer. OPEN. |
| L-01 | Low | Payment state vocabulary could overstate actual funds settlement | CLOSED IN DESIGN; acceptance test pending | No new acceptance test; historical design-level status unchanged. |

**Reconciliation totals:** 17 findings; 9 historical design-level closures (H-01–H-08 and L-01), 8 remain open/qualification-required (C-01, C-02, C-03, H-09, M-01, M-02, M-03, M-04). “Closed at design level” is not implementation closure or R3.4B clearance.

## Evidence intake and status discipline

The evidence request pack `R3_5_5_EVIDENCE_REQUEST_PACK.md` contains proposed packages for all eight open IDs. Every package remains **PROPOSED**. No status is **READY TO REQUEST** absent authorized scope and safeguards; none is **REQUESTED** because no transmission evidence exists. No evidence is **RECEIVED**, **UNDER INDEPENDENT REVIEW**, **VERIFIED**, **ACCEPTED**, **REJECTED** or **EXPIRED OR SUPERSEDED** in this session.

When genuine evidence later arrives, preserve source provenance, artifact integrity, scope and independent review. Change a finding only under the original R3.5.2 acceptance criteria with an explicit evidence reference, reviewer, date, limitations and history. Society decisions or appointments, product selection, proposed packages, same-agent document review, screenshots, human attestations and this update cannot close findings or substitute for qualified institution-origin proof. A finding status change does not itself clear R3.4B.

## Decision and appointment separation

No D-01–D-16 decision was recorded. No roleholder was nominated or appointed. Even a later properly authorized governance outcome or appointment would establish only its precise mandate; it would not establish database, archive, key, restore, institution-source, endpoint, privacy-control or audit qualification.
