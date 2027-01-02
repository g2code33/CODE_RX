# R3.5.10 — Comprehensive Repository and Baseline Assessment

**Assessment date:** 2026-12-16 UTC. **Scope:** read-only local reconciliation and these 19 documentation-only reports. **Branch / HEAD:** `arena/b3cd58be-code-rx` / `12e233c672763bb04e3773b0aa0e3d73b5690aef`. **Overall verdict:** repository/worktree review completed to the limits below; financial integrity **NOT CLEARED**; historical exposure and deployment **UNKNOWN**; no technical qualification or authorization granted.

## Executive verdict and status matrix

| Area | R3.5.10 documentary assessment | Technical qualification / authority |
|---|---|---|
| Local tracked diff and untracked inventory | Reconciled against starting snapshot; 31 tracked modifications and 155 untracked file paths were present before this report package. | No clean build, deployed artifact, provenance chain or commit inclusion established. |
| Society Payments direct review | Local untracked source path can turn reviewer-entered assertions into confirmed payment/allocation/receipt-eligible application state. | Financial integrity **NOT CLEARED**; actual reachability/deployment **UNKNOWN**. |
| Provider / webhook / refund code | Provider operations are guarded by fail-closed source policy; workflows and writers still exist. Webhook route buffers before later cap. | No provider, institution, live route, D1, external outcome or ingress test. **NOT QUALIFIED.** |
| PHANTOM | Preserve broad six-portfolio governance target and ability to operate with zero delegates. | Formal mandate, identity, appointments, recorder and solo-operation qualification **NOT EVIDENCED**. |
| Settlement Authority / canonical ledger | Not present as a qualified separate authority in inspected source/config. | **NOT IMPLEMENTED / NOT PRODUCT-SELECTED / NOT QUALIFIED.** |
| Historical money/member exposure | No records queried. | **UNKNOWN**, not zero and not proven to have occurred. |
| Findings | C-01, C-02, C-03, H-09, M-01–M-04, NF-01 remain open. | No closure, downgrade, waiver or R3.4B clearance. |
| Implementation, external testing, staging, release | None performed. | Not authorized; actual deployment remains unknown. |

## Exact baseline and change boundary

At R3.5.10 inspection start: root `/home/user/CODE_RX`; branch above; HEAD above; zero staged paths; 31 modified tracked paths; 155 individual untracked file paths (~4.6 MiB). The tracked diff was 269,732 bytes with SHA-256 `99bf2566f57a00e146d370474c615111aeec1cc1b24a228ac34e21890dd7c65b` at the recorded capture. This digest is a local snapshot identifier only. Git history available here is a single grafted visible commit; deeper authorship, origin, transfer, and complete ancestry cannot be reconstructed from it. `git status` directory summaries do not contradict the 155-file count from `git ls-files --others --exclude-standard`.

These reports are the only files created by R3.5.10. No existing document or source was edited; no test or install was run; no external resource was contacted. No Git write operation was performed. Initial target collision check reported all 19 target paths absent. The complete R3.5.10 package list and final status are in the closeout.

## Tracked modifications — path-by-path assessment

All 31 modified paths are tracked relative to HEAD. None is a Society Payments source file under `functions/lib/society-payments/`; that module and the domain/tests are among the untracked paths. The tracked changes nevertheless wire that untracked source into the Worker and shared schema if present in a built checkout. Thus “untracked at this baseline” is not equivalent to “irrelevant,” “unreachable,” or “not deployed.” It also means the dirty checkout is not evidence that HEAD alone contains a coherent build.

| Path(s) | Observed change / assessment |
|---|---|
| `.github/workflows/deploy.yml` | Replaces fixed release-marker matching with parsing `FRESH_BUILD` from `src/main.tsx`, then checks API diagnostics and fetched HTML for the marker. Static workflow diff only; CI was not run and no production URL was fetched. Review risk: health and HTML are separate observations and a marker presence is not cryptographic artifact identity. |
| `functions/[[path]].ts`, `functions/class-group-routes.ts`, `functions/env.d.ts` | Registers untracked Society Payment routes, registers three untracked CGM collection route modules, exposes payment secret/restore-epoch binding names, and exports a CGM helper. Static integration surface; no secret values inspected. Binding names do not prove configured values or deployment. |
| `functions/lib/schema.ts` | Adds untracked Society Payment schema, migrations and trigger installation to app D1 schema initialization; bumps the shared CGM schema version. This is a material deploy/schema capability and expands change risk. No migration or D1 operation was executed. |
| `functions/lib/business/catalogue.ts` | Adds per-DB in-flight promise deduplication around catalogue bootstrap. Static concurrency fix; no runtime test. |
| `functions/lib/cgm/assignment.ts`, `core.ts` | Adds randomized assignment and uniform-draw candidate filtering; adds collection permission. Review concerns include RNG distribution/constraints and policy coverage; no tests run. |
| `functions/lib/cgm/attention.ts` | Adds collection approvals to PHANTOM attention tabs. UI queue accounting is not proof of formal PHANTOM mandate. |
| `functions/lib/cgm/routes-activities.ts`, `routes-student.ts`, `schema.ts` | Large changes add shared-collection activity, participation, attendance, report, and student paths/tables, plus assignment behavior. Attack surface and migrations materially expand; static source review only, no execution. |
| `scripts/business-studio-tests.mjs`, `cgm-browser-check.mjs`, `cgm-tests.mjs`, `cgm-ui-tests.mjs`, `client-portal-tests.mjs`, `login-journey-check.mjs`, `sampling-tests.mjs` | Test assertions/harness updates (including temporary-directory behavior, D1 shim regression, collection expectations, business Studio/progressive catalogue checks, and table inventory). Test source is not test evidence. Not run. |
| `package.json` | Adds three Society Payment test scripts; no dependencies added. Package scripts do not establish availability or success. |
| `src/components/Business/BusinessHome.tsx`, `BusinessPages.tsx`, `BusinessSetupStudio.tsx`, `BusinessShell.tsx`, `usePublicCatalogue.ts`, `src/lib/business/api.ts`, `src/index.css` | Business showroom/setup/pricing/catalogue progressive-loading and style updates. Static UI changes; no build/browser check. |
| `src/components/ClassGroups/ClassGroupsWorkspace.tsx`, `PhantomClasses.tsx`, `StudentPortal.tsx`, `src/lib/cgm.ts`, `src/index.css` | Collection workflows, student-facing shared workspaces/attachments, queue UI, and CSS. Potential personal-data handling is visible in screenshot assets; no live/student data accessed. Static review is not privacy/security qualification. |

The above is a path-level scope classification, not a full semantic audit of each branch/line, endpoint, migration, UI state, accessibility case, or race. Several large diffs exceeded tool-output display limits when printed as a single combined diff; they were inspected in narrower file-grouped ranges, with portions still subject to targeted follow-up. No claim of exhaustive correctness review is made.

## Untracked inventory and provenance disposition

The 155 untracked paths break down as follows: 15 Society Payment implementation files; 52 earlier Society Payment milestone/assessment documents; 29 synthetic webhook JSON fixtures; 19 R3.5.9 reports; 10 R3.5.8 reports; 5 Class Groups/business documents; 12 CGM screenshots; 5 CGM source files; 2 Class Groups UI source files; 3 Society Payment test scripts; 2 business visual assets; and 1 Society Payments shared-domain source file. The detailed path, byte length, and SHA-256 manifest is appended below. Hashes identify this captured byte content, not author, date, approval, integrity before capture, or history.

Source/document origin for every untracked path is **UNKNOWN** beyond current local presence. The 29 JSON webhook fixtures and named test scripts appear synthetic by content/context; absent a provenance record, treat them as repository-local test artifacts, not authentic provider messages. The `R3_5_7_ASSESSMENT_DOCUMENTS.zip` was inspected by listing entries only; its entries carry 2027-01-01 timestamps, later than this assessment date. This is a metadata anomaly, not proof of fabrication or a reliable creation time. No extraction or execution occurred. Collection screenshots include apparently named student identities, institution/class labels, and a student identifier; authenticity and consent/sanitization are unknown. Treat them as potentially identifiable, preserve, restrict access and do not republish until reviewed. No secrets were intentionally revealed; a keyword scan found code/test references, not verified credential values. No secret-value validation was attempted.

Six R3.5.8 documents contain later R3.5.9 supplemental provenance/assessment material: `R3_5_8_CLOSEOUT_REPORT.md`, `R3_5_8_DIRECT_PAYMENT_CONTAINMENT_DESIGN.md`, `R3_5_8_EVIDENCE_AND_ASSESSMENT_RECONCILIATION.md`, `R3_5_8_FINANCIAL_FINALITY_FINDING.md`, `R3_5_8_FINDINGS_AND_MILESTONE_CROSSWALK.md`, and `R3_5_8_MASTER_IMPLEMENTATION_AND_QUALIFICATION_PLAN.md`. Those additions are untracked local content, not independent proof of the historical statements they restate. Preserve their original milestone assertions as history and assess later notes as later reports.

## R3.5.8 / R3.5.9 evidence reconciliation

R3.5.8’s stated branch/HEAD, initial clean status and local test counts are historical report assertions, not replaced by this later checkout. R3.5.9’s report says initial 136 untracked and final 155 after its 19 reports; present R3.5.10 start is 155. Counts align arithmetically with those claims, but no intermediate Git snapshot/history proves exactly which paths changed when. R3.5.9 test table reports 49 local synthetic webhook assertions passing; signature and Society Payment suites did not start because `esbuild` was missing; no install, typecheck, build, D1 or external test. R3.5.10 did not rerun tests. Earlier R3.5.8’s 145 / 21 groups / 49 outputs and R3.5.7 test-history disagreement remain historical and unresolved. These are documentary observations, not independent reproduction.

The prompt’s R3.5.9 loop-log name `R3_5_9_LOOP_ENGINEERING_AND_ASSURANCE_LOG.md` does not match the actual `R3_5_9_LOOP_ENGINEERING_LOG.md`. No rename or repair was made. The current available history is grafted at HEAD and cannot establish source author/commit chronology.

## Financial and security assessment

The local untracked direct-review path in `functions/lib/society-payments/workflow.ts` (route connection in `routes.ts`) permits a reviewer-entered amount/currency/reference/source description to produce a `verified` review, payment row, `confirmed` status, allocation and receipt-eligible state after application checks. Optional evidence attachment integrity does not authenticate a bank/Mobile Money source. The separate provider workflows contain settlement/refund/reconciliation writers, but source policy rejects provider operations; the empty registry and fail-closed code are not live deployment evidence. The webhook route reads `arrayBuffer()` before the downstream 64 KiB check, so that later check does not bound ingress buffering. App D1 schema/trigger installation uses the shared application DB binding. Relational triggers can enforce consistency but cannot establish institutional origin or isolate a DDL-capable caller. Receipts/member balances derive from application status/allocation. These observations keep financial integrity **NOT CLEARED**.

No source establishes a deployed instance, actual database roles, external writer identities, live provider account, actual payment/refund, historic member exposure or cash outcome. Historical exposure is **UNKNOWN**; absence of accessible records is not evidence of zero activity. No application, provider, institution, member, D1, cloud account, archive or backup was accessed.

## Findings and gates

C-01 (separate database boundary), C-02 (independent issuer/owner), C-03 (restore/audit), H-09 (archive/recovery), M-01 (R3.4B.3 evidence), M-02 (diagnostic/build assurance), M-03 (abuse/ingress controls), M-04 (Queue decision), and NF-01 (reviewer-entered direct finality) remain **OPEN**. H-01 historical disposition is unchanged and is not a finding closed here. R3.4B remains **NOT CLEARED**. W1 is **NOT READY FOR IMPLEMENTATION AUTHORIZATION**. All six R3.5.8 conditions remain requirements, not achieved controls. No implementation, review approval, qualification, procurement, external testing, staging or release is authorized.

## Exact local untracked manifest at inspection start

The following manifest is read-only snapshot evidence. Byte lengths and digests are local identifiers; no author or provenance inference follows. The inventory excludes the 19 files created by this R3.5.10 package.

| Bytes | SHA-256 | Path |
|---:|---|---|
| 6724 | `700a7de7c766236117bc2610e955a30378d18f179e76404346f781a02f1ca818` | `docs/business-solutions/build-your-setup-qr.png` |
| 2947 | `3004044e5162ef999c87ae3e6dd3a806fbcb5f207fc8cd512f552f6dd95defcf` | `docs/business-solutions/build-your-setup-qr.svg` |
| 34210 | `ffc68c4f51f964f62c6861e1add919957668a5fb96e836e3d1bf32d28693b820` | `docs/class-group-collections-phase-1-assessment.md` |
| 6459 | `f1592d06d959663cf740b6feb7dc2e5c5add2cca5c49041e585f0a8e0d069ef6` | `docs/class-group-collections-phase-2.md` |
| 171704 | `29cacb97bc996706da93c18530650cd8862dc6877ddc1463957f60d7d8ed241a` | `docs/collections-phase-3-screenshots/01-overview.png` |
| 202848 | `45d9d38812d4683f972c0276243be7f41fbdad29fc252cb91510eda18f473b6c` | `docs/collections-phase-3-screenshots/02-create-class-collection.png` |
| 215028 | `979093917e0e30c829467910cdb0cc18f234aa9e637d5a5fa7874ae6ae368826` | `docs/collections-phase-3-screenshots/03-create-group-collection.png` |
| 203775 | `58ed6be9413885ebf7a98de42dce5f95f6cf2a3a276133fb1eb26d466cb06e01` | `docs/collections-phase-3-screenshots/04-collection-details.png` |
| 39872 | `45e35c62cb5ca37065705471e977820b752039382c8f2bd45f477e400e340dcc` | `docs/collections-phase-3-screenshots/05-source-management.png` |
| 147191 | `aaf71caa48c35f2dbe6820d0f83a17ed292542adc4af9ff3edcca08d1455a816` | `docs/collections-phase-3-screenshots/06-mobile-layout.png` |
| 101624 | `eb9596aa66c0b14cdc8990615ecf2d4cab388758018c7b33a54085a478c94ef4` | `docs/collections-phase-4-screenshots/01-student-portal.png` |
| 131560 | `e25789fd6f97b3c4ff322d79d67102b0d58c21ef9a5945b32096d6374a946337` | `docs/collections-phase-4-screenshots/02-student-group-collections.png` |
| 297639 | `1bebe3fd8cf18c5fc05f03918a56c49414449007b48f54bbf1d5b853d2e30425` | `docs/collections-phase-4-screenshots/03-opened-shared-workspace.png` |
| 260418 | `db15a6c251d26a35d60b2408ecf102f0759776675bd2874cfdba9f6d96707fd1` | `docs/collections-phase-4-screenshots/04-mobile-shared-workspace.png` |
| 11703 | `4e7451148393bcb8daa8ee8bb0602bec34f703f5f60c190ccd22b4963ca8893b` | `docs/collections-phase-5-demo.html` |
| 2716 | `785f7ddc7680c54bd8097e22eef5f8e0a28262f082c8e5f3e1d4cfd2cbc62b26` | `docs/collections-phase-5-demo.md` |
| 267323 | `1bac17b8963632a43fc194739d573fd27ddb53d64d9ba44710e799ebf56cc943` | `docs/collections-phase-5-screenshots/01-organizer-roster-preview.png` |
| 247238 | `d5337a91be9f0669ba3a8d7bea9d459157cd8df6c15ee8aa003c8fc5b3052f78` | `docs/collections-phase-5-screenshots/02-student-shared-activity.png` |
| 5819 | `6fa4ace683a7035f50f4557dfa4e72e6fd100c4f504b1b6796b4374b94e01053` | `docs/collections-phase-6.md` |
| 54794 | `58caa92ce15fbe99da3674763b3bd1c18a0b6af7f89b32cda8fbec8d3aae9b3d` | `docs/society-payments/MILESTONE_1_GOVERNANCE_AND_ARCHITECTURE.md` |
| 6694 | `067a19006a884ce6e966a941e25c2799c75eed88fdb216c8e02c80dc0fa8ce4a` | `docs/society-payments/MILESTONE_3D_D1_MIGRATION_VERIFICATION_PLAN.md` |
| 12849 | `472da5dfa06861ef5754d6edef886846b3fc64097b9e72c1dd019ba2cd698fec` | `docs/society-payments/MILESTONE_3_DIRECT_PAYMENT_BACKEND.md` |
| 3251 | `8c1f261d674df9959562ce4d9e721e4e021ad8297e3f67aa0dc7691cbf3f1867` | `docs/society-payments/MILESTONE_4C_R3_1_PAYSTACK_SIGNATURE_CONTRACT.md` |
| 22533 | `fbccc465b3a2cd7e5b773b9aee1705daa48c7acf5598eddd77c2cd5afe414f68` | `docs/society-payments/MILESTONE_4C_R3_2_PAYSTACK_WEBHOOK_CONTRACT.md` |
| 10155 | `2e524c261352af21effcaf766f6381a23f8941337c0395191d67ae3913fc6426` | `docs/society-payments/MILESTONE_4C_R3_4A_B_SYNTHETIC_IMPLEMENTATION.md` |
| 12565 | `5a773f02323e95e0bd5087891c6407632ec2eb9163005c44f97dd2a60df43602` | `docs/society-payments/MILESTONE_4_PROFILE_VERIFICATION_CHECKLIST.md` |
| 8078 | `2e4152929ddbeb01ec7b1c6fced84aa3a0b419b7383c981cfdb23989565c3d89` | `docs/society-payments/R3_4B_2_SECURITY_BOUNDARY_DECISION.md` |
| 29414 | `e9e00c28bc3be30b5ede5b042bf6afe2429f5cd9ce5a5ffeb8f15e65b6e1e403` | `docs/society-payments/R3_5_1_FINDINGS_REGISTER.md` |
| 29118 | `1e0bb0838f0043f1463a31f8474ab4bc1e8006f4a39cfd4a024c8687583210aa` | `docs/society-payments/R3_5_1_INDEPENDENT_DESIGN_REVIEW.md` |
| 14042 | `11248c73a5f3ab1c55582df7e85a0f5f8d15d7f8c374cae9c4fa11b68c69472b` | `docs/society-payments/R3_5_1_LOOP_ENGINEERING_LOG.md` |
| 22301 | `d09f51de4f2c332b150eaf47fb6885441bd575e295a8c2cf0263ec4e2d44e94e` | `docs/society-payments/R3_5_2_CRITICAL_HIGH_RESOLUTION.md` |
| 21086 | `a6d69b28d62a7295ad610ba494459f0a502f793c08fd90d76706de3c58e8653a` | `docs/society-payments/R3_5_2_FINDINGS_REGISTER.md` |
| 18595 | `4be96bc42a3622987ce2318208f18a05288a17dec7ad480f49977a5d2ecca552` | `docs/society-payments/R3_5_2_IMPLEMENTATION_QUALIFICATION_PLAN.md` |
| 15739 | `81d94f81270de3f8f04ebaa012487e79717385d97658f4bb0d3b4cda818c4de7` | `docs/society-payments/R3_5_2_LOOP_ENGINEERING_LOG.md` |
| 20045 | `5416b4f683e9918fa85548bd2b8f60d101056a5ba13490a6e5823cac5dca02f1` | `docs/society-payments/R3_5_3_ARCHIVE_PRIVACY_AND_RECOVERY_FRAMEWORK.md` |
| 12000 | `1d5eb7ed759c93be83ad5c1dbacd595f1f466e74190973db9525b8435ac64008` | `docs/society-payments/R3_5_3_AUTHORITY_OWNERSHIP_DECISION_FRAMEWORK.md` |
| 19266 | `a38f6ff980f375ff3b3fd39016a13865af6a70cdab6a3096a7040e91c15ac65a` | `docs/society-payments/R3_5_3_DATABASE_AND_INFRASTRUCTURE_QUALIFICATION.md` |
| 12047 | `14c7086a1a542cab2a7d91345348a972748b663fc62ab4f0f34f64b05d7ab989` | `docs/society-payments/R3_5_3_FINDINGS_REGISTER.md` |
| 11993 | `c40fe26e87febb139c9b4507c970b339838c0d880fbcce52bfd26082ccf2c733` | `docs/society-payments/R3_5_3_IMPLEMENTATION_READINESS_REPORT.md` |
| 7522 | `f3953c6324a7db4c174202ea1e2e378789d99812bf274f99860b5f9b6911f0d0` | `docs/society-payments/R3_5_3_LOOP_ENGINEERING_LOG.md` |
| 9787 | `c67e1921cc5b8734158a16c8d8c38b17ccd9da3d5865b9afdf4a683ccee734d6` | `docs/society-payments/R3_5_4_CLOSEOUT_REPORT.md` |
| 18701 | `66502b8f71cbeeb5671dd459ea020e222ef6409a64592380615b6977f75f1d4b` | `docs/society-payments/R3_5_4_EVIDENCE_INTAKE_REGISTER.md` |
| 7108 | `225ced309f35a2826a6e447af67cb6db3840dfedba3cfe27d91414147fade0b3` | `docs/society-payments/R3_5_4_LOOP_ENGINEERING_LOG.md` |
| 18313 | `295a2fec3d8b70fbeabffe527c694c53eefc9e6cf735754a3dd24a78b1011eef` | `docs/society-payments/R3_5_4_PRODUCT_SELECTION_DECISION_PACK.md` |
| 13734 | `8a1643329b26ab502d9173e119de400b27dba0506b61a3c67f6edcde6753e7eb` | `docs/society-payments/R3_5_4_ROLE_AND_RESPONSIBILITY_MATRIX.md` |
| 21746 | `4441c0b755bae58f31901537b51ffe33b97c1a643866a5b2b2f4b31e10aa6d1e` | `docs/society-payments/R3_5_4_SOCIETY_DECISION_REGISTER.md` |
| 6208 | `76dcc0e45a9aa7385fe58292bd39df814116b06458c574e73b71c504474c87ae` | `docs/society-payments/R3_5_5_CLOSEOUT_REPORT.md` |
| 20013 | `9415b5c60f871fd39aca42ca606399a6bc7cb01cdc787a38935d75e666ae8375` | `docs/society-payments/R3_5_5_EVIDENCE_REQUEST_PACK.md` |
| 6342 | `abc642df486dc4ac49c6c5f22739ff94ede960313ff672bda4c4bc26665453db` | `docs/society-payments/R3_5_5_FINDINGS_UPDATE.md` |
| 19047 | `416df4d5bc730684534ad170bebdcf94c4c9760153b44f805d3d9ff60892e1df` | `docs/society-payments/R3_5_5_FORMAL_DECISION_RECORDS.md` |
| 14590 | `436288b22ce079a5d052f9bb46055524ea229b4cc1a0d205097a0ebbea1b4cd3` | `docs/society-payments/R3_5_5_INSTITUTIONAL_APPOINTMENT_RECORDS.md` |
| 29091 | `162e67210a97903834787ba72ab56b4fd1f6e7f38962d605670a6b5eb1017339` | `docs/society-payments/R3_5_5_SOCIETY_DECISION_SESSION_PACK.md` |
| 12054 | `fb20a8c4b3566e5358513c25871855c9db77e658d7203109ee7f7f85a8fc2633` | `docs/society-payments/R3_5_6_BOARD_MANDATE_AND_PHANTOM_AUTHORITY.md` |
| 14348 | `c353e70a6c72983f792ff9ab3ce116a3cddcd93decc568b625a27a93dad79da3` | `docs/society-payments/R3_5_6_CLOSEOUT_REPORT.md` |
| 17565 | `33fcc85e31cfc2cd00aeba935f75beea52850256ac2b9794aa5414020710216b` | `docs/society-payments/R3_5_6_DECISION_AND_FINDINGS_TRACEABILITY.md` |
| 12138 | `422724bdaa8233aeba6d66e5fc5c4159eec8507b94b79a593ffc5e3995fe0d1d` | `docs/society-payments/R3_5_6_DELEGATION_AND_ROLE_MODEL.md` |
| 6807 | `57f7278ef9a2414578f19749a9e1915fbbd339dec6357e8a498a44a6376b3862` | `docs/society-payments/R3_5_6_LOOP_ENGINEERING_LOG.md` |
| 16955 | `1b0148d3781ddec287890de2a93cc9de8267d097ec4c303447129ce1b4452d6c` | `docs/society-payments/R3_5_6_OVERRIDE_AND_AUDIT_CONTROL_MODEL.md` |
| 16121 | `b30cea8fd09fc9003d4587ec597180a2ecd52a315587b148348a66ba01e38c71` | `docs/society-payments/R3_5_6_PHANTOM_GOVERNANCE_ARCHITECTURE.md` |
| 13654 | `414b9460b1812ba8b331fa82b78b5b46110a41b3025a866e452606c0fad5e10e` | `docs/society-payments/R3_5_6_SETTLEMENT_AUTHORITY_COMPATIBILITY_REVIEW.md` |
| 33177 | `2a14cc0faa08d20bf59c49d483b751b83eb20858943ed46eca3597018b79e72a` | `docs/society-payments/R3_5_7_ASSESSMENT_DOCUMENTS.zip` |
| 7189 | `effeed2d23888351cf3317dc11d77951c2b8bec7fd3b801d4c2bcddfe6472bc0` | `docs/society-payments/R3_5_7_CLOSEOUT_REPORT.md` |
| 9885 | `a122c8a148fc60c346851528438348f6405ae2af3cfe12318b14538c629f657e` | `docs/society-payments/R3_5_7_END_TO_END_PAYMENT_TRACE.md` |
| 18447 | `9e3a7090bfce555fe7aac0de23fd18825a7b2b218094c5af781d6af17bb67303` | `docs/society-payments/R3_5_7_FINDINGS_REASSESSMENT.md` |
| 5187 | `cdc135cd7e2a946577b6c29fdc186fd6a5bcee2dd934e165a0bd49f7de635a49` | `docs/society-payments/R3_5_7_LOOP_ENGINEERING_LOG.md` |
| 6215 | `5b752f58571676e602702ae1d62149a0484166a8041aec7c632a10f2e8d3f0bb` | `docs/society-payments/R3_5_7_MASTER_REMEDIATION_PROGRAMME.md` |
| 6883 | `4e39ccbbb25120f8be7d58cd5c6e2528d32ae64fd5259dfc362b6b812f0ee704` | `docs/society-payments/R3_5_7_MILESTONE_AND_GAP_ASSESSMENT.md` |
| 7575 | `14e6ede10219bd844fc8fac9aaf45e3752bddc3593c022c0891268e96e255d77` | `docs/society-payments/R3_5_7_PHANTOM_AND_ACCESS_CONTROL_ASSESSMENT.md` |
| 6848 | `89374bfe874ae7dcb27be7eb4455d88edad2317bdc0fa708ec6c3630ad9e7e06` | `docs/society-payments/R3_5_7_REPOSITORY_SECURITY_INVENTORY.md` |
| 6798 | `7a1e7f1a5c8ac19d65f4b932846099a4c83e79f26a81f2c66899b11fddfcc51d` | `docs/society-payments/R3_5_7_SECURITY_THREAT_AND_CONTROL_MATRIX.md` |
| 23658 | `45642eefb39a033f8ef981bbde47851a9d88728a3eab9151271fdd22dceaadc6` | `docs/society-payments/R3_5_8_CLOSEOUT_REPORT.md` |
| 13618 | `898c0795aa581f6e07ee19bfb8f55a9633b3ff04fad7e90480b5c4d99ea8a7d1` | `docs/society-payments/R3_5_8_DATABASE_PROVIDER_AND_INFRASTRUCTURE_REMEDIATION.md` |
| 13553 | `81537fe93c56ab645bb8698d5b2f58fcce081be2960fa0e36c49ccd7389d793e` | `docs/society-payments/R3_5_8_DIRECT_PAYMENT_CONTAINMENT_DESIGN.md` |
| 16244 | `68707f503083ac6e24b829d7c1bdaa1449a72cafdf2848ba46e6638244498255` | `docs/society-payments/R3_5_8_EVIDENCE_AND_ASSESSMENT_RECONCILIATION.md` |
| 13704 | `75d428e531aa7a786d386f817204e36b493248889554b176ee0198240b85bd72` | `docs/society-payments/R3_5_8_FINANCIAL_FINALITY_FINDING.md` |
| 18529 | `cd291bd45771964f8344e11f7ab5c775773c1d175b15cef89f77380544700d5c` | `docs/society-payments/R3_5_8_FINDINGS_AND_MILESTONE_CROSSWALK.md` |
| 12994 | `4fabbeaecbd184145057388fb4cf0af2a0204598092bc7c6e1fb5a2e7b1a19d2` | `docs/society-payments/R3_5_8_HISTORICAL_EXPOSURE_AND_RECOVERY_PLAN.md` |
| 29002 | `fe21d1bb4de7224bf6677d7e5da5e8c2c0687a430c0332eb1ac3f014509f0699` | `docs/society-payments/R3_5_8_MASTER_IMPLEMENTATION_AND_QUALIFICATION_PLAN.md` |
| 11641 | `fa37116462aa70dfabbb03a42e9decdf3b6a63a8e40f5f72c19f0af843f27a9d` | `docs/society-payments/R3_5_8_PHANTOM_IDENTITY_AND_AUDIT_CORRECTION.md` |
| 15555 | `ca2e7c82afbf878e4afeb5976d7f7d500f1c9771f01fcc89e89a66829cb7d994` | `docs/society-payments/R3_5_8_SETTLEMENT_AUTHORITY_AND_LEDGER_CORRECTION.md` |
| 5774 | `af87f8ce855ed6d6df99305b65ce686c1e13b5d5ad99abb794c142a23c3e01b0` | `docs/society-payments/R3_5_9_ARCHIVE_PRIVACY_BACKUP_AND_RECOVERY_QUALIFICATION.md` |
| 8380 | `ab9413e59a0f9a2aefd552d246e9ccc8b9336d5b961fe63e9e461735218de264` | `docs/society-payments/R3_5_9_COMPLETE_FINANCIAL_FINALITY_WRITER_INVENTORY.md` |
| 9531 | `5f3ec176edc200e978c267905f815139e4a268c3756d81417f70e7453296fa38` | `docs/society-payments/R3_5_9_COMPREHENSIVE_CLOSEOUT_REPORT.md` |
| 11781 | `7c94c164b25a4075987b68b216ef7302881c48c1eaa70991f1d81c29d35c9b34` | `docs/society-payments/R3_5_9_COMPREHENSIVE_REPOSITORY_AND_BASELINE_ASSESSMENT.md` |
| 6935 | `f2432ce8976f1c4fc2fdef909c3d72326255b9495f5256dfe4880f684fff128f` | `docs/society-payments/R3_5_9_DATABASE_AND_INFRASTRUCTURE_QUALIFICATION_MATRIX.md` |
| 4722 | `47ae0c0693dfaef52e68f89283c1e67f426e721b9469a514aff98631058f0ed3` | `docs/society-payments/R3_5_9_HISTORICAL_FINANCIAL_EXPOSURE_AND_PRESERVATION_PLAN.md` |
| 5892 | `bac8893bef84900f89460d17df40df89e77d1a799c4353e58f42c42efd037e39` | `docs/society-payments/R3_5_9_IMPLEMENTATION_AUTHORIZATION_AND_RELEASE_GATES.md` |
| 6935 | `15a579ce2cad05dc2fa8d6e31f55001ef56adf67f66161a7fa61f4b9b36ca497` | `docs/society-payments/R3_5_9_INSTITUTION_ORIGIN_ATTESTATION_AND_CRYPTOGRAPHIC_BOUNDARY.md` |
| 6113 | `1e18c44691624242e186a39442886119449e2bfcb190c22c85f1ce6f4f7e63f0` | `docs/society-payments/R3_5_9_LOOP_ENGINEERING_LOG.md` |
| 5956 | `f298c11109bc3302974ec020a3db2c333bf11c8de1163c7fe0bcae27554ccb22` | `docs/society-payments/R3_5_9_MASTER_FINDINGS_AND_CLOSURE_MATRIX.md` |
| 10829 | `c23e5a80d45c668e775c99db3285509b3b181baae7c044c7269c280a14a7497f` | `docs/society-payments/R3_5_9_MASTER_WORK_PACKAGE_AND_DEPENDENCY_PLAN.md` |
| 5129 | `df5d41a94f16c032ff8f8b2bd8bfcfd2a20ba8ba031d0740f83356cf4df93822` | `docs/society-payments/R3_5_9_MEMBER_AND_CGM_FINANCIAL_TRUTH_REVIEW.md` |
| 7671 | `2fc12d6333afd12123a0554a7c1d466a7a16bb2d2b3336c1bbc1744985b047dc` | `docs/society-payments/R3_5_9_PHANTOM_GOVERNANCE_AND_DELEGATION_QUALIFICATION.md` |
| 5502 | `c387d8c72c5d5e50fe06854a57e7d72dd4d86bf167cdec4ff73592540d7c61f0` | `docs/society-payments/R3_5_9_REFUND_REVERSAL_AND_RECONCILIATION_SECURITY_REVIEW.md` |
| 6397 | `e6b9451fc6e08b11f56be4bf359057a9e104546028c4559000d648eee66ab85c` | `docs/society-payments/R3_5_9_SETTLEMENT_AUTHORITY_AND_LEDGER_QUALIFICATION.md` |
| 5694 | `2d0a41e61c21a83553986aac3664141d19de086c5a67e994fce3ca5887d58d17` | `docs/society-payments/R3_5_9_SOCIETY_DECISION_AND_OWNERSHIP_REGISTER.md` |
| 5355 | `a91091040631277692e14268b7be6152a4a4e2c4c47a6abf559a4bebb2aa9d2e` | `docs/society-payments/R3_5_9_TESTING_AND_INDEPENDENT_ASSURANCE_PLAN.md` |
| 7483 | `0e104bcdffe1fe64e0f2ce059e3ad6d627ef1d8de3938bc04add608653c8a74e` | `docs/society-payments/R3_5_9_TRUSTED_AUDIT_AND_EMERGENCY_RECORDER_ARCHITECTURE.md` |
| 6964 | `0990529f95786ff7038da530dc71f5372dc57c333cd793d0a6462cdeb8ffdebd` | `docs/society-payments/R3_5_9_W1_CONTAINMENT_IMPLEMENTATION_READINESS.md` |
| 153148 | `9964214aae306c06b9fb9b6a130d99c7bf24a1844cda0207ff9ca08ac6f0596f` | `docs/society-payments/R3_5_SETTLEMENT_AUTHORITY_DESIGN.md` |
| 159 | `6497c97e571ec594f34202673e0d7f1b62f765c01a7b1972116d3b80bfdcf7fe` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/conflicting-charge-amount.json` |
| 194 | `642f5da8b838d4a8f91aabff5417d712aee159582054f2b20ae53a20d4123a33` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/conflicting-refund-identity.json` |
| 159 | `daf4ab7bf139456f2c0925db0e37f473abce510029fcd6a4c637d57a3dbfcdd2` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/conflicting-transaction-identity.json` |
| 159 | `513fbc618627024085b40942e044d29263dbe421cfb19ecfc9069e0774f6ddd6` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/duplicate-delivery.json` |
| 161 | `002b2e19eb79740f02a2fba67c05af1041fc5c5b38cbe8d2bc53e84d2e96842c` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/incorrect-envelope.json` |
| 160 | `053eeb592a865e180cbcb9cf6ed51409f3f3e0abcb6d448dbf2089af1a8e9b14` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/invalid-amount.json` |
| 159 | `58569ba6f680fbbd6d1f6cbc16b55259005f0bd55f3a3c037853c42156be0127` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/invalid-currency.json` |
| 49 | `456db4e77c8c2d1eeab47b57e484ef53bfd7a295b1c69e2c2b3c49041e0300e9` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/invalid-data-type.json` |
| 39 | `bcc04515d1c816f7a74696227598a86b5b16e8dff356d16ab03776a51112dfb8` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/malformed-json.json` |
| 26 | `f475ef62ee94fae69349c754deec26c4b785764629243d946ac009605398ff58` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/missing-data.json` |
| 143 | `fcb03ee40482d7636508268fe977719d98dce58c622bc707bd3b38356f63f6dd` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/missing-domain.json` |
| 134 | `1a983f21d5cdaf15e424c16f632a3eaa70e3a04a0464860c697a89414032d729` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/missing-event.json` |
| 129 | `bdaa367867e57b138732fc16817186c0bbe9b6cbf01145ff9705ff3f05220457` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/missing-reference.json` |
| 150 | `474bcdcba843c25aeba98941d4946b091abe01d2ad36621f0b45f34657008702` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/missing-refund-reference.json` |
| 145 | `0a35767027b4b91f61329634f195eb055ba63d14ac7e42a427215ff792ba52f6` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/missing-refund-transaction-id.json` |
| 133 | `9ee8afd75882b2d7063c5fbcde2be25adfd7295a4e219a851704661cb7f34f0b` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/missing-transaction-id.json` |
| 187 | `237f2923d0be46d79b9d1a104c8c3af0da32b4bae16805df3415a6043635e01b` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/refund-amount-mismatch.json` |
| 187 | `554037dad31096df790f80360fb137b2e660e9272cce4737a37089169d8ed9ff` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/refund-currency-mismatch.json` |
| 196 | `a3b9932bf59c03f4dc42c803e2483eecf6977561102a586a242c9ad9b692c884` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/refund-needs-attention-unsupported.json` |
| 173 | `0534a589447e824370a14a96fe83d5ea6d60b73472ea332ffb83a1e3d6bffcbe` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/refund-reference-wrong-type.json` |
| 190 | `a2def2d335836097afc9bfe97fbad1c088bb36b34eaba374a65282520f8f208e` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/transaction-reference-wrong-type.json` |
| 130 | `0d7ba231d0510c45d7e498791cf0c931464052592b1ac8e2ebec7e9597e961d8` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/unexpected-null-values.json` |
| 167 | `10e5b4ce3542082473a709819df1616847212c18763f7c48d4c752efa40e6446` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/unknown-event.json` |
| 139 | `034db619ff001750fac8a767c266a86498fa617a0fb8423f2d0a1925b5426d95` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/negative/unsupported-event.json` |
| 159 | `513fbc618627024085b40942e044d29263dbe421cfb19ecfc9069e0774f6ddd6` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/positive/charge-success.json` |
| 181 | `ccb7e4b1f0e29473f210d7a8a705218794d5de2659d2bfa0a9a22a5d6b072f51` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/positive/refund-failed.json` |
| 170 | `13f54d341f6bf6b8de935af5bdf899afa849e3683436d75fac14bea60dd8ec51` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/positive/refund-pending.json` |
| 187 | `20674bf04410a39c1909097bd35bbdd61908825fc655cae24329ab0723fd997e` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/positive/refund-processed.json` |
| 176 | `18125fc4689012fd8da5c1852eabeb3699986f4b31446507e6136707f4739317` | `docs/society-payments/fixtures/r3.2-paystack-webhooks/positive/refund-processing.json` |
| 44373 | `7564719cf535bbd91821dfe34b18cd30614e77242714895df31c9d6d36f0ee50` | `functions/lib/cgm/collections.ts` |
| 10164 | `a3f650b5fe809c662b562092962197c641c055cfb9cce6c2c4b3fa11c60d7953` | `functions/lib/cgm/routes-collection-activities.ts` |
| 36491 | `96bc6631bc43a5d07c436e76eef3b132e7a20532621d625e1b29c6e924b4040b` | `functions/lib/cgm/routes-collection-operations.ts` |
| 14352 | `0a3511b070982c338c4aa9c3c70a4b9f10d4f0af6f046b417c505e6f6cc41f1d` | `functions/lib/cgm/routes-collections.ts` |
| 9503 | `b8ee9cb58fd0f3013a00d33cc29fdcc93f1f29f9be54cfec2ded939ca3f8c2a8` | `functions/lib/cgm/sharedActivities.ts` |
| 4541 | `d90d398cfbead33e29862cf8939e76c1032e6b583d896c916b4a08bbcaf6370d` | `functions/lib/society-payments/account-crypto.ts` |
| 6931 | `d3272567bae78226697c5a1b65530e281bb96025c54e98df6c4797ee48ce6804` | `functions/lib/society-payments/evidence.ts` |
| 15517 | `2876e21ceedb44a8aa90adb5d41a7da6e81a44afb21ed61935b5b598d6cab613` | `functions/lib/society-payments/mock-provider.ts` |
| 8196 | `1161a5050a344642ba750dadb250a3d3cd22ba41440bb6ba299194f1eca637bd` | `functions/lib/society-payments/paystack-signature.ts` |
| 19632 | `5cffd8166b06ec5b33c00168d4711d6a997ce8029760421660e53950c4499c9b` | `functions/lib/society-payments/profiles.ts` |
| 1035 | `1e6a233b0945ef913437ba5ba700e54c7302128458d5cb967c3ed41dbb7c49ed` | `functions/lib/society-payments/provider-policy.ts` |
| 69664 | `894a64a794f9ce9628062ad7b431831c483ac2817a6091010543a9350b6438ce` | `functions/lib/society-payments/provider-workflow.ts` |
| 8626 | `0f115a70dbb05e187668890504fc35087e608bce552dfe7e40fecff54081dcb4` | `functions/lib/society-payments/provider.ts` |
| 20138 | `f2d651052e70281b5721ef43e40b78c1346c96887aae5af2110161f7b7f9c08e` | `functions/lib/society-payments/routes.ts` |
| 64952 | `6d421b8b64ce18a8527f3777c6d5e8b1d12d563de84dcf70cc027cb11305f7bd` | `functions/lib/society-payments/schema.ts` |
| 8000 | `c3db3d3af70832f745f0b70a7faafb82d31aa490d5eff5d5d20b6c0dc4112d1a` | `functions/lib/society-payments/secret-bindings.ts` |
| 40015 | `987334c36137c54c5eb93587dbc965561958f8a68ad0b46f0cf721f2a5db1334` | `functions/lib/society-payments/service.ts` |
| 2689 | `314daa601d2863ee6bbb09384fc520d96904225645153a5303011f78039ae212` | `functions/lib/society-payments/timestamps.ts` |
| 77527 | `db524bfb0c4454384b83c47460823c9d993d9eb8d8f9f7004e5b6c91c49be59e` | `functions/lib/society-payments/triggers.ts` |
| 69966 | `b2d7969bd3c7eb6af0fed4cbc8b38980ddd54b47528a1b87cfa270f6c210d33e` | `functions/lib/society-payments/workflow.ts` |
| 10739 | `39bfb5768b2887b65cd9193bbc5cf0a3fdc2668ab9e60084d84689e52bc621ef` | `scripts/paystack-signature-tests.mjs` |
| 28309 | `0a3bbf2e0b3cb0f49dfb7faa5cc6b10ce7144dde1faea185c1333eb2e74e758d` | `scripts/paystack-webhook-contract-tests.mjs` |
| 203862 | `054ae5d29a0166c6d65f72b53a8c522c4421e9087c39375a35cd5dce497411bd` | `scripts/society-payment-tests.mjs` |
| 9115 | `6478d981eaf15de6859ca96098fa624f6ad45df248abf12c29b468c15d0c260e` | `shared/society-payments/domain.ts` |
| 2446 | `6ba96d5ceb299f4f303cdaf82d65953d10003d3dc6679eb54452ee7cdfd337f7` | `src/components/ClassGroups/ApprovedCollectionsInClasses.tsx` |
| 81093 | `af05a298e45dc3d83f8a89679b8ae826656ce13d8c83f57e9770604d5c0f9e0d` | `src/components/ClassGroups/CollectionsArea.tsx` |

## Tracked diff exact-path reconciliation (31/31)

This list corresponds to the 31 paths reported modified at the initial snapshot. Notes are limited to observed diff purpose; they do not certify behavior.

| # | Path | Review disposition |
|---:|---|---|
| 1 | `.github/workflows/deploy.yml` | CI deployment self-test changed: derive `FRESH_BUILD`, check API diagnostics and root HTML marker. Workflow not run. |
| 2 | `functions/[[path]].ts` | Adds Society Payment route registration and CGM helper export. Depends on untracked source. |
| 3 | `functions/class-group-routes.ts` | Adds three collection route registrars; not executed. |
| 4 | `functions/env.d.ts` | Adds payment key, test/live secret-map, restore epoch and clearance binding names; values not read. |
| 5 | `functions/lib/business/catalogue.ts` | Deduplicates concurrent catalogue bootstrap per DB object; no runtime test. |
| 6 | `functions/lib/cgm/assignment.ts` | Adds randomized group placement; RNG/capacity/gender behavior not tested. |
| 7 | `functions/lib/cgm/attention.ts` | Adds collections approval queue tab. |
| 8 | `functions/lib/cgm/core.ts` | Adds uniform candidate filter and collection permission label. |
| 9 | `functions/lib/cgm/routes-activities.ts` | Large collection activity/group/attendance/report routes and logic; no execution. |
| 10 | `functions/lib/cgm/routes-student.ts` | Adds shared activity membership/eligibility and student path checks; no execution. |
| 11 | `functions/lib/cgm/schema.ts` | Adds collection/shared-activity schema and indexes; no migration run. |
| 12 | `functions/lib/schema.ts` | Incorporates untracked Society Payment DDL/migrations/triggers into app schema bootstrap; material DDL surface, not run. |
| 13 | `package.json` | Adds three Society Payment test scripts; dependencies unchanged. |
| 14 | `scripts/business-studio-tests.mjs` | Adds source assertions for software pricing and quantities; not run. |
| 15 | `scripts/cgm-browser-check.mjs` | Adds collection queue browser assertions; not run. |
| 16 | `scripts/cgm-tests.mjs` | Reworks local D1 shim/temp cache and adds regression checks; test source only, not run. |
| 17 | `scripts/cgm-ui-tests.mjs` | Adds UI source assertions for collection/PHANTOM surfaces; not run. |
| 18 | `scripts/client-portal-tests.mjs` | Small test expectation changes; not run. |
| 19 | `scripts/login-journey-check.mjs` | Adds page/setup-flow checks and fetch mocks/delays; not run. |
| 20 | `scripts/sampling-tests.mjs` | Pins expanded CGM table inventory; not run. |
| 21 | `src/components/Business/BusinessHome.tsx` | Adds progressive media-loading states; no browser/build test. |
| 22 | `src/components/Business/BusinessPages.tsx` | Business page/showroom adjustments; no browser/build test. |
| 23 | `src/components/Business/BusinessSetupStudio.tsx` | Adds software price options/quantity handling; no browser/build test. |
| 24 | `src/components/Business/BusinessShell.tsx` | Changes showroom setup entry presentation; no browser/build test. |
| 25 | `src/components/Business/usePublicCatalogue.ts` | Tracks enrichment vs initial catalogue loading; no runtime test. |
| 26 | `src/components/ClassGroups/ClassGroupsWorkspace.tsx` | Adds collections workspace navigation/area wiring; no browser test. |
| 27 | `src/components/ClassGroups/PhantomClasses.tsx` | Adds collection approval queue display/action; not an appointment/mandate. |
| 28 | `src/components/ClassGroups/StudentPortal.tsx` | Adds collection sections and student workspace interactions; handles potentially sensitive student context; no runtime/privacy test. |
| 29 | `src/index.css` | Adds collection contrast and business showroom/pricing styles; no visual/accessibility test. |
| 30 | `src/lib/business/api.ts` | Adds progressive catalogue callback/data hydration; no network/runtime test. |
| 31 | `src/lib/cgm.ts` | Adds client calls for collections, activities, attendance and attachment downloads; server-side auth not verified at runtime. |

The existing grouped diff assessment above should be read together with this exact-path table. No test outcome is inferred from test additions.

## Untracked source/security subinventory

The 155-row hash manifest is the path-level provenance snapshot. The following source-file roles provide the security disposition for executable source and tests; the broader documentation/fixture/image artifacts retain unknown origin as stated above.

| Path(s) | Role observed / security disposition |
|---|---|
| `functions/lib/society-payments/account-crypto.ts` | Receiving-account sealing/opening helpers; binding/key policy and key custody not qualified. |
| `functions/lib/society-payments/evidence.ts` | Evidence upload/attachment metadata; byte validation/hash does not prove institution origin; storage policy unknown. |
| `functions/lib/society-payments/mock-provider.ts` | Synthetic provider adapter; test/demo only, never external proof. |
| `functions/lib/society-payments/paystack-signature.ts` | Signature parsing/verification helper; synthetic code/tests do not qualify production key sourcing or integration. |
| `functions/lib/society-payments/profiles.ts` | Provider profiles/config and assignments; authority/status changes are financial-truth inputs. |
| `functions/lib/society-payments/provider-policy.ts` | Fail-closed provider operation policy observed in prior source review; no runtime deployment evidence. |
| `functions/lib/society-payments/provider-workflow.ts` | Provider initiation, verification, webhook, refund and reconciliation state writers; policy blocked in source, not independently qualified. |
| `functions/lib/society-payments/provider.ts` | Provider interfaces/registry; configured live adapter not established. |
| `functions/lib/society-payments/routes.ts` | HTTP route and auth/handler wiring; contains route-level body-buffer path. No endpoint invoked. |
| `functions/lib/society-payments/schema.ts` | Payment tables, additive migration/readiness logic; migration and D1 not run. |
| `functions/lib/society-payments/secret-bindings.ts` | Binding-reference resolution; no secret values were inspected; binding names are not proof of custody. |
| `functions/lib/society-payments/service.ts` | Shared actor/audit/authorization/service helpers; app-D1 audit is not independent. |
| `functions/lib/society-payments/timestamps.ts` | Timestamp normalization helper; source not externally time-qualified. |
| `functions/lib/society-payments/triggers.ts` | Relational state/immutability/allocation guards and installer definitions; same-domain schema capability undermines independent identity boundary. |
| `functions/lib/society-payments/workflow.ts` | Requests, obligations, direct claims, manual review, allocations, receipts and balances; reviewer assertion finality issue. |
| `shared/society-payments/domain.ts` | Shared domain types; type declarations do not enforce runtime source proof. |
| `functions/lib/cgm/collections.ts` | Collection domain helpers; untracked alongside modified route/schema wiring. No execution/security test. |
| `functions/lib/cgm/routes-collection-activities.ts` | Collection activity endpoints. |
| `functions/lib/cgm/routes-collection-operations.ts` | Collection lifecycle/operation endpoints. |
| `functions/lib/cgm/routes-collections.ts` | Collection management and access routes. |
| `functions/lib/cgm/sharedActivities.ts` | Shared-activity schema/helpers; no runtime migration check. |
| `src/components/ClassGroups/ApprovedCollectionsInClasses.tsx`, `CollectionsArea.tsx` | Untracked UI components; not built or browser-tested. |
| `scripts/paystack-signature-tests.mjs`, `paystack-webhook-contract-tests.mjs`, `society-payment-tests.mjs` | Test artifacts; R3.5.9 reported webhook synthetic suite pass and other two unable to start (`esbuild` absent). No R3.5.10 execution. |
| `docs/society-payments/fixtures/r3.2-paystack-webhooks/{positive,negative}/*.json` (29 paths) | Synthetic contract fixtures by naming/context; no cryptographic/provider authenticity; preserve and do not present as production events. |
| R3.5.8/R3.5.9 and earlier `docs/society-payments/*.md` (81 paths including the 19 R3.5.9 reports and 10 R3.5.8 reports) | Historical or later assessment assertions; untracked at baseline, not source provenance, decisions, independent assurance or deployment evidence. |
| `docs/class-group-collections-phase-1-assessment.md`, `phase-2.md`, `collections-phase-5-demo.{html,md}`, `collections-phase-6.md` | Product/design/demo documents, not approval or test evidence. |
| `docs/collections-phase-{3,4,5}-screenshots/*.png` (12 paths) | Potentially identifiable student/class data; authenticity and consent unknown; restrict pending privacy review. |
| `docs/business-solutions/build-your-setup-qr.{png,svg}` | Business visual assets; QR content has not been independently decoded/validated; no credential claim. |
| `docs/collections-phase-5-demo.html` | Local demo HTML, not evidence of deployed behavior. |

This disposition classifies every untracked path by the complete manifest and its functional category. It does not assert a complete line-by-line semantic or vulnerability audit of every historical Markdown paragraph, test fixture, route branch, screenshot pixel or binary payload. Unknown origin remains unknown; checksum is not chain of custody.
