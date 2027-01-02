# R3.5.10 — Testing and Independent Assurance Plan

## R3.5.10 execution record

No test, typecheck, build, migration, browser, provider, database, production, institutional, backup or restore command was run in this assessment. No dependency was installed. This is intentional documentation-only scope, not a test failure or pass.

| Prior report claim | R3.5.10 treatment |
|---|---|
| R3.5.9 webhook contract: 49 focused synthetic assertions passed | Historical report claim; not rerun or independently reproduced. Does not prove route, signature, DB, provider or deployed behavior. |
| R3.5.9 signature test / Society Payment suite could not start (`esbuild` absent) | Historical blocked result; no current rerun. |
| R3.5.8 reports 145 Society Payment / 21 signature groups / 49 webhook assertions | Earlier historical assertions; tool/source/commit identity and R3.5.7 discrepancy remain unresolved. |
| Current modified `cgm-tests.mjs`, UI/browser tests and scripts | Test code changed; code review is not execution. No assertion count inferred. |
| Typecheck/build/D1/production/provider/restore | Not run. |

## Evidence classification

Local-source observation means read in the current dirty worktree; untracked source is not in HEAD. Prior report means asserted in a prior untracked document. Technical qualification requires reproducible exact source/toolchain/output plus an appropriate environment. Independent assurance requires a separately competent reviewer with no dependence on this agent’s conclusions. Same-agent adversarial review is not independent human assurance. Production, institution, provider and live account facts require authorized external evidence, not local code.

## Future test layers

1. Deterministic unit and domain/property tests for state machine, exact minor units, cryptography, expiry, revocation, nonce and canonicalization.
2. Route/API tests for auth, claims, uploads, receipts, webhooks, refund and all negative states; ingress cap before body buffering.
3. Full writer SQL tests, including direct DML/DDL/trigger replacement and runtime/PHANTOM/deploy/restore identities.
4. Concurrency, duplicate, replay, ordering, timeout, `outcome_unknown`, provider callback, refund cap, cross-currency and accounting balance tests.
5. Reproducible build/typecheck with pinned dependency tree and exact source digest; include all currently untracked required modules before claiming complete build.
6. Isolated D1/provider sandbox, separate identity evidence, no production data/secrets; explicit authorization before external sandbox use.
7. Recovery, archive, privacy, retention and restore high-water/epoch tests.
8. Separate independent appsec, database, crypto, accounting, privacy and operational reviewers, with signed scope/method/findings/residual risk.

No prior pass can close findings by itself. M-01/M-02/M-03 remain OPEN; R3.4B NOT CLEARED; no qualification or release recommendation is made.
