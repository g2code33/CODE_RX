# R3.5.11 — R3.5.8 and R3.5.9 Preservation Assessment

**Assessment ID:** R3.5.11. **Purpose:** verify the current presence and preservation of the prior assessment reports without changing them. **Scope:** working-tree status, committed R3.5.10 baseline manifest, byte counts and SHA-256 comparisons. **Verdict:** R3.5.8 and R3.5.9 content is **VERIFIED preserved relative to the recorded R3.5.10 baseline snapshot**; it remains untracked and outside the R3.5.10 commit.

## Authorization, evidence and method

This review is read-only for prior reports. No R3.5.8/R3.5.9 file was staged, edited, renamed, moved or deleted. Used `git status --porcelain=v1 -uall`, `git ls-files --others --exclude-standard`, and parsed the 155-path size/SHA-256 table embedded in the committed `R3_5_10_COMPREHENSIVE_REPOSITORY_AND_BASELINE_ASSESSMENT.md`. Recomputed current size and SHA-256 for every path; confirmed none of the 29 prior reports appears in the `e424bdd` first-parent diff.

## Findings

| Series | Current files | Current Git state | Baseline hash result | Included in e424bdd? |
|---|---:|---|---|---|
| R3.5.8 | 10 | Untracked; all present | 10/10 exact byte-size and SHA-256 match to R3.5.10 recorded snapshot | No |
| R3.5.9 | 19 | Untracked; all present | 19/19 exact byte-size and SHA-256 match to R3.5.10 recorded snapshot | No |

All 29 path names are the expected R3.5.8 and R3.5.9 report families in `docs/society-payments/`. They remain untracked at the R3.5.11 baseline; they were neither added to the commit nor included in its 19-path diff. The current content matches the hash manifest embedded in the R3.5.10 commit. The manifest was recorded for R3.5.10’s initial untracked snapshot before the report package and subsequent push; there is no separate independently timestamped snapshot taken immediately before push. Accordingly, preservation is verified between that recorded baseline and now, not by an independent chain-of-custody service.

## Historical content caution

Matching bytes establishes no intervening content change relative to the recorded manifest. It does not establish authorship, correctness, formal approval, independent assurance, original creation time or whether a prior report’s historical test claim is true. Preserve their original claims as historical. Six R3.5.8 files contain later R3.5.9 supplemental notes; these remain intact and must not be mistaken for contemporaneous R3.5.8 evidence.

## Limitations, status and verdict

Hashes prove current bytes match the recorded R3.5.10 baseline, not authorship, truth of prior claims, or an independent snapshot taken immediately before the push. Cross-reference: baseline, commit-scope, worktree reconciliation and closeout reports.

- R3.5.8 preservation: **VERIFIED relative to R3.5.10 baseline hashes**.
- R3.5.9 preservation: **VERIFIED relative to R3.5.10 baseline hashes**.
- In R3.5.10 commit: **NO**.
- Current changes or deletion detected: **NONE**.
- Immediate pre-push snapshot independent of the recorded baseline: **NOT AVAILABLE**.

Cross-reference: post-push baseline, commit scope, worktree reconciliation and closeout reports.
