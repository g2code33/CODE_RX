# R3.5.11 — Worktree and Uncommitted Change Reconciliation

**Assessment ID:** R3.5.11. **Purpose:** distinguish the R3.5.10 initial worktree counts from the current post-push repository state. **Scope:** read-only index, tracked tree, worktree and hash-manifest checks. **Verdict:** current state is reconciled; old counts were historical and changed through intervening commits, not cleanup in R3.5.11.

## Authorization, evidence and method

Read-only Git status, porcelain-v1 `-uall`, staged/unstaged diffs, history path comparison (`12e233c…` to `119b57f…`), and current byte/hash checks against R3.5.10’s embedded manifest. No index or worktree mutation, reset, cleanup, stage, commit or push was performed. The index was already aligned to current HEAD at the start of this assessment.

## Counts at two observation points

| State | Staged | Modified tracked | Deleted tracked | Untracked | Basis |
|---|---:|---:|---:|---:|---|
| R3.5.10 initial inspection (historical) | 0 | 31 | 0 | 155 | R3.5.10 baseline report and prior session status output |
| R3.5.11 before creating its reports | 0 | 0 | 0 | 29 | Current `git status --porcelain=v1 -uall` |
| R3.5.11 after creating ten reports | 0 | 0 | 0 | 39 | Expected final: 29 preserved prior reports + 10 R3.5.11 reports; verified in closeout |

Current pre-R3.5.11 untracked paths are exactly 10 R3.5.8 and 19 R3.5.9 Markdown reports. All 31 paths that were modified relative to the original `12e233c…` base appear in the commit history before `e424bdd` (through parent `119b57f…`); comparison confirmed all 31. Of the 155 original untracked paths, 126 are now tracked in that parent tree and 29 remain untracked. All 155 current files match the sizes and SHA-256 values in the R3.5.10 baseline manifest. Thus `0 modified / 29 untracked` is not evidence the earlier user work was deleted; the remote branch advanced and committed 126 earlier paths and the 31 prior tracked diffs before the R3.5.10 documentation commit.

The 19 R3.5.10 reports are tracked at HEAD and unmodified. No staged paths or deleted tracked paths were present. At final validation the only new untracked paths are these ten R3.5.11 reports; the 29 previous reports remain unchanged.

## Provenance limitations

The R3.5.10 closeout records its pre-push status and explicitly says no commit/push occurred during that assessment. A later user request authorized pushing the reports; the subsequent parent-based commit and successful push are separately observable. The closeout is a historical report, not current status. Git cannot identify which actor made each earlier commit or independently prove the former dirty files’ authorship. No deletion/cleanup was done by R3.5.11.

## Findings, limitations and status / verdict

Finding: the current branch state is explainable by the remote-history advance and preserved baseline hashes; it is not the old R3.5.10 dirty status. Limitation: Git metadata alone does not attribute each earlier change to an actor.

Current branch state is **PARTIALLY VERIFIED** with strong content-hash continuity for the 155 R3.5.10 baseline files and an explainable history transition. No unexplained R3.5.11 worktree changes were found. Cross-reference: baseline, e424bdd provenance, prior-work preservation and closeout reports.
