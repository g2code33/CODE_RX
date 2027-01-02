# R3.5.10 — Master Work Package and Dependency Plan

**Disposition:** planning only. No work package authorizes implementation, external testing, procurement, production access, staging or release. Original M1–M9 remain authoritative; this plan does not replace them.

## Six R3.5.8 conditions — current disposition

| Condition | Requirement | R3.5.10 status |
|---|---|---|
| 1. Minimum trusted audit | Independent primary recorder plus restrictive-only emergency route and outage fail-closed behavior | Design requirement only; no product/owner/recorder/qualification |
| 2. Complete writer inventory | All finality and truth writers, controls, negative tests | Repository-source inventory updated; external identities/deploy unknown; no denial test |
| 3. Exact cryptographic boundary | Issuer, payload, account, amount/currency, expiry/revocation, nonce, key and verifier | Contract requirements restated; no issuer/source/key/product selected |
| 4. Historical preservation | Preserve original data/provenance; separate authorized read-only investigation | No production record access; actual operational preservation not qualified; exposure UNKNOWN |
| 5. PHANTOM independent operation | Zero delegates, optional scoped delegation, revocation/non-impersonation; financial separation | Target preserved; formal mandate/identity and solo-mode tests absent |
| 6. Finding-specific closure | Each finding linked to work, tests, authority and independent review; W1 alone closes none | Matrix updated; all nine tracked findings open |

## Dependency programme (owners not assigned)

| WP | Scope | Depends on | Acceptance / present status |
|---|---|---|---|
| W1 | Non-final direct-claim containment, member truth, all writers | Authenticated authority, trusted audit, complete perimeter, build provenance | No reviewer-only finality; all bypasses denied. **NOT READY**. |
| W2 | PHANTOM mandate, identity, zero-delegate, delegation/revocation | Society instrument and identity owner | Authentic instrument and adversarial IAM tests. Not evidenced. |
| W3 | Independent IOA and signed obligation intent | D-01/D-03/D-04, issuer/key owner | Canonical intent, expiry/revocation/replay tests. Not selected. |
| W4 | Database/infrastructure separation | D-06/D-08, DB/deploy owners | Runtime DML/DDL denial, immutable procedure and artifact identity. Not qualified. |
| W5 | Institution/provider source evidence | D-11/D-14, source contract and keys | Account identity, event semantics, source proof and authorized vectors. None evidenced. |
| W6 | SA and canonical ledger | W2–W5 plus accounting policy | Atomic proof-gated journal, nonce, allocations, idempotency and independent review. Not implemented. |
| W7 | Refund/reversal/reconciliation | W5/W6 and finance authority | Linked compensations, caps, unknown outcomes and source evidence. Not qualified. |
| W8 | Trusted primary/emergency audit | G0/W2 and recorder owners | Signed receipt, fail-closed operation and independent verification. Design only. |
| W9 | Archive/privacy/backup/recovery | Society retention decisions, archive owners | Full content/witness, legal retention and quarantined restore. Not qualified. |
| W10 | Member/CGM financial truth | W1/W6/W7 | Honest state language, projection provenance and disputes. Not qualified. |
| W11 | Reproducible test and independent assurance | W1–W10 | Pinned suites, direct-write tests and separate reviewers. Not started. |
| W12 | Isolated staging and release gates | All prior packages | Written non-prod authorization, signed build, restore/rollback rehearsal; not authorized. |

Dependency order: authenticate governance and owners (G0), then W2/W3/W4/W5/W8/W9 design and qualification; W1 review only after its whole writer/control perimeter; W6 proof-gated ledger; W7/W10; W11 independent evidence; W12 only by separate authority. M-04 Queue remains optional and cannot become a hidden correctness dependency. No package is assigned to an individual. C-01/C-02/C-03/H-09/M-01–M-04/NF-01 stay open.
