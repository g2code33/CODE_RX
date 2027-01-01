# R3.5.7 — Findings Reassessment

**Source of exact original definitions:** `R3_5_2_FINDINGS_REGISTER.md` (original IDs, severity, exact titles and criteria); `R3_5_5_FINDINGS_UPDATE.md` and `R3_5_6_DECISION_AND_FINDINGS_TRACEABILITY.md` for current OPEN status. The quoted titles below are retained verbatim. No original finding is closed, downgraded, renamed or otherwise dispositioned by this assessment. R3.4B remains **NOT CLEARED**.

## Original eight OPEN findings

| ID / severity / exact original title | Original current status (preserved) | R3.5.7 repository-backed reassessment |
|---|---|---|
| **C-01 — Critical — Same-account Worker deployment can undermine separate-D1 boundary** | **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.** | `wrangler.toml:4-19` shows one application Worker and `DB` binding. No separate canonical ledger DB or independently operated Settlement Authority deployment is in the inspected repo. Triggers/readiness are defense in depth; R3.4B.2 expressly says same-binding DDL can replace guards. No cloud/IAM/DDL denial test. **Still open.** |
| **C-02 — Critical — Identity and obligation issuer lacks an independent source of truth/owner** | **OPEN — OWNER AND QUALIFICATION REQUIRED.** | `workflow.ts:178-321` creates payer obligations using current app D1 and session-resolved identities; `profiles.ts` administers merchant config in that same app database. The project has no evidenced formal IOA owner, appointment or independent signing system. **Still open.** |
| **C-03 — Critical — Restore safety depended on unverified snapshot identity and incomplete audit data** | **OPEN — PRODUCT/RESTORE QUALIFICATION REQUIRED.** | `assertGatewayRestoreClearance` unconditionally throws (`provider-workflow.ts:65-73`), which is fail-closed source behavior. No independent archive/manifest, external epoch/one-use certificate implementation, deployed verification or restore test was found. **Still open.** |
| **H-09 — High — Full-content journal is a critical new store but product/privacy controls are not specified** | **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.** | App audit table and append-only triggers exist, but no independent full-content journal/witness archive, selected product/owner, privacy/retention/legal hold, independent key custody, restore SLO or archive denial test is evidenced. **Still open.** |
| **M-01 — Medium — R3.4B.3 independent review artifact is not present** | **OPEN — evidence artifact required.** | The R3.4B.2/R3.5 documents describe local findings and limitations; no standalone sanitized R3.4B.3 independent review artifact/replay was identified. This assessment is not that artifact. **Still open.** |
| **M-02 — Medium — 234 Functions diagnostics lack full root-cause attribution** | **OPEN — implementation-readiness work required.** | No typecheck was completed: `tsc` missing. The prior diagnostic count/status is historical source data, not remeasured. No pinned full diagnostic inventory/root-cause report exists in R3.5.7. **Still open.** |
| **M-03 — Medium — Public HTTPS Authority endpoint abuse/availability policy needs exact controls** | **OPEN — thresholds and implementation qualification required.** | Webhook input cap appears in source; no numeric per-principal/IP quotas, provider query budgets, alert thresholds, WAF policy, load/burst/replay exercise or public Authority endpoint qualification was evidenced. No live endpoint was tested. **Still open.** |
| **M-04 — Medium — Queue is optional but operational delivery/dead-letter behavior has no chosen owner** | **OPEN — decide before any Queue implementation; non-blocking if omitted.** | `wrangler.toml` shows no Queue binding and synchronous app paths exist. No formal Society decision to omit Queue or assigned owner/retry/DLQ/alert/recovery plan was verified. **Still open.** |

## Historical findings context

R3.5.2 says H-01 through H-08 were closed **at architecture/design level**, not implementation closure; L-01 was closed in design with acceptance testing pending. These historical design dispositions are preserved. R3.5.7 does not silently reopen or change those original statuses. The direct-payment implementation observed here does expose a significant current code/design mismatch: a single app reviewer’s caller-supplied “actual” fields create a confirmed payment and allocation (`workflow.ts:784-856`), contrary to the R3.5 SA proof boundary. This is recorded separately below rather than changing an original finding status.

## New R3.5.7 observations (not original findings)

1. **Direct-payment finality lacks institution-origin proof in the inspected implementation.** `reviewDirectSubmission` accepts amount, currency, transaction reference and review source from the route body, then writes a confirmed payment/allocation in the same app DB batch. It does not require or read an evidence object. No institution API, signed feed, independently authenticated statement ingestion or external verification is called. The UI wording/source enum and immutable review row do not validate evidence authenticity. This is a material implementation gap against the existing proof-gated design and related historical H-01 resolution, but no existing finding status is altered here.
2. **Direct SQL can follow the same source-state sequence under the shared database capability.** `scripts/society-payment-tests.mjs:1073-1096` constructs SQL to insert a pending payment, inserts a reviewer attestation using hardcoded matching facts, transitions the submission to verified, confirms the payment, then adds an allocation. The source test expects the sequence after preliminary rejection assertions to succeed. Relevant DB triggers enforce profile/scope/payer/state/amount relationships but accept the stored attestation as sufficient; they cannot authenticate the SQL caller or the asserted statement source. This local test code was not executed in this assessment because its `esbuild` import is unavailable. No production DB was inspected.
3. **Exposure to real existing payment records is unknown.** The code path is registered in this branch, but this assessment did not establish whether that exact build is deployed or query any production/shared database. The repository does not let this review determine whether genuine existing records were confirmed through this route, whether matching institution records exist, or whether any received-funds claim is incorrect. Preserve records and status; require separately authorized, evidence-led reconciliation before making conclusions about actual transactions.
4. **Payment source and canonical ledger share the application D1 capability.** This is aligned with existing C-01/C-02 scope, not a separate closure or remediation.
5. **Local test evidence now confirms the source path, within limits.** The local payment suite passed 145 assertions, including the direct-SQL matching review-attestation → verified submission → confirmed payment → allocation sequence; the signature suite passed 21 synthetic groups; the webhook contract suite passed 49 fixture assertions. These are local SQLite/fixture results, not Cloudflare D1, production or provider evidence. Typecheck could not start because `tsc` is absent.
6. **No evidence of deployed current state.** Source declarations and configuration do not establish what production currently serves or which secrets/DB triggers are active.

## Original criteria and history (verbatim source fields)

The following original source fields are reproduced from `R3_5_2_FINDINGS_REGISTER.md`. R3.5.1 baseline counts and R3.5.2 design dispositions are historical only; R3.5.5/R3.5.6 confirm the same eight IDs remain open. R3.5.7 adds no original evidence and changes no original status.

### C-01 — Critical — Same-account Worker deployment can undermine separate-D1 boundary

- **Original finding:** Separate D1 + Service Binding was treated as sufficient despite Worker Editor binding/deploy capability and same-account Service Binding constraint.
- **Original evidence:** One general Worker/one D1 in `wrangler.toml`; Cloudflare docs describe scoped Worker deployment with D1 binding without separate bound-D1 permission; Service Binding target same-account. Exact account behavior not tested.
- **Affected trust boundary:** App Worker/app-D1 writer/Worker Editor and CI → canonical ledger, proof services, keys and Authority deployments.
- **Proposed resolution:** No canonical D1; app and app-D1 roles have no database credential, no procedure API credential, no proof keys or authority deploy right. Ledger exposes fixed proof-gated procedures only. Separate operator/account scope is defense-in-depth, not the authorization premise; caller must present independently signed proofs.
- **Verification evidence required:** Isolated account identity/access matrix; no canonical D1 binding; app runtime, Worker Editor, app D1 writer, CI, preview and dashboard denial tests; direct SQL/DDL/grant attempts denied; unsigned and forged proof requests rejected by ledger-side verification; record deployed role/procedure hashes and audit evidence.
- **R3.5.2 residual risk:** Root account and procedure administrators; compromises that obtain keys or change the enforcement function.
- **R3.5.1 baseline:** 17 findings = 3 Critical, 9 High, 4 Medium, 1 Low; 8 design-closed and 9 open. R3.5.2 status: **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.**

### C-02 — Critical — Identity and obligation issuer lacks an independent source of truth/owner

- **Original finding:** A signed intent sourced from mutable app D1/JWT or app-admin assertions is not a root of trust; no canonical owner defined for payer, obligation, amount, currency, scope, reviewer role or merchant identity.
- **Original evidence:** `functions/[[path]].ts` uses shared app D1; `workflow.ts` creates obligations; `profiles.ts` configures profiles/assignments via PHANTOM in same D1; app JWT and records share trust domain.
- **Affected trust boundary:** App D1/JWT/admin → intent issuer → signed terms consumed by ledger.
- **Proposed resolution:** Require a Society-appointed independent Identity/Obligation Authority; it owns payer eligibility, obligation, amount/currency, purpose, channel, merchant destination/config, reviewer roles and versions. It signs exact canonical intent bytes, audience, expiry, nonce and config digest. Two distinct administrators approve changes; external revocation/audit. App D1/JWT are explicitly non-authoritative.
- **Verification evidence required:** Named owner/system/key custodians, governance and audit; compromised app Worker/D1 attempts to alter all signed fields; one-admin and replay/revocation/expiry tests; independent review of identity, key lifecycle, availability and conflict policy.
- **R3.5.2 residual risk:** Root authority or both administrators can issue false facts; identity-source compromise.
- **R3.5.1 baseline:** 17 findings = 3 Critical, 9 High, 4 Medium, 1 Low; 8 design-closed and 9 open. R3.5.2 status: **OPEN — OWNER AND QUALIFICATION REQUIRED.**

### C-03 — Critical — Restore safety depended on unverified snapshot identity and incomplete audit data

- **Original finding:** Local marker/hash does not identify active snapshot or reconstruct manual/refund facts; stale restore can omit events; replayed clearance/epoch may re-enable settlement.
- **Original evidence:** R3.4B.2 states local barrier is not independent clearance; D1 Time Travel is in-place overwrite/cancels queries; exact Worker-visible restore generation was not established; prior manual evidence can reside in app R2/D1.
- **Affected trust boundary:** Snapshot/restore operator and restored DB → event truth, archive, control-plane recovery authorization.
- **Proposed resolution:** Signed append-only sequence is recovery source; two independent full-content archive/witness domains; DB is a projection rebuilt in quarantine. Recovery certificate is one-use and externally consumed, bound to provider restore operation/point, new DB generation, witnessed root/high-water, schema/key digest, reconciliation report and monotonic epoch.
- **Verification evidence required:** Restore behind latest witness; tamper/omit/diverge event; replay reservation, provider webhook, refund and recovery cert; prove provider operation ID/point, archive inclusion and deterministic full rebuild; any gap or uncertainty keeps system disabled.
- **R3.5.2 residual risk:** Archive/control-plane collusion or unavailable original provider/source evidence; must stop rather than infer.
- **R3.5.1 baseline:** 17 findings = 3 Critical, 9 High, 4 Medium, 1 Low; 8 design-closed and 9 open. R3.5.2 status: **OPEN — PRODUCT/RESTORE QUALIFICATION REQUIRED.**

### H-09 — High — Full-content journal is a critical new store but product/privacy controls are not specified

- **Original finding:** Full journal duplicates financial/member data; product, key owner, privacy retention/deletion/legal hold, restore SLO and immutable append proof absent.
- **Original evidence:** R3.5.1 proposed full encrypted payloads/idempotent append but selected no product/account/owner; prior checkpoint was hash-only.
- **Affected trust boundary:** Ledger event stream/archive readers/writers, recovery authorities, privacy/key/retention administration.
- **Proposed resolution:** Two independent immutable archive/witness domains; minimize and pseudonymize event bodies; encrypt in transit/at rest; separate read/write/signing/encryption keys; policy for retention/legal hold/deletion, access logs, RPO/RTO and key revocation; raw documents separately encrypted.
- **Verification evidence required:** Product/legal/privacy review; deny unauthorized read/write/delete; concurrent append/retry, signed inclusion/high-water, durability/failover, restore/rebuild, key rotation, deletion/legal hold and measurable RPO/RTO.
- **R3.5.2 residual risk:** Product/legal conflict, archive collusion/privacy breach or failure to reproduce full facts.
- **R3.5.2 status:** **OPEN — IMPLEMENTATION OR INFRASTRUCTURE QUALIFICATION REQUIRED.**

### M-01 — Medium — R3.4B.3 independent review artifact is not present

- **Original finding:** Prior local SQLite exploit evidence is not preserved in a standalone sanitized report.
- **Proposed resolution:** Preserve exact local SQLite version/settings, SQL, output, and explicit D1 limitation; do not imply production access.
- **Verification evidence required:** Independent replay of saved local tests and reconciliation to prior disposition.
- **R3.5.2 residual risk:** Prior test evidence may be incomplete/unreproducible.
- **R3.5.2 status:** **OPEN — evidence artifact required.**

### M-02 — Medium — 234 Functions diagnostics lack full root-cause attribution

- **Original finding:** Four payment diagnostics were diagnosed, remaining 234 diagnostics not classified by file/line root cause.
- **Proposed resolution:** Pinned TypeScript/lockfile diagnostic inventory; group by root cause, scoped remediation, no-growth then zero-error CI gate; no blanket suppression.
- **Verification evidence required:** Rerun root, Functions and separate new service typechecks with exact version; zero diagnostics and independent review.
- **R3.5.2 residual risk:** Existing Worker types/test reliability remain uncertain.
- **R3.5.2 status:** **OPEN — implementation-readiness work required.**

### M-03 — Medium — Public HTTPS Authority endpoint abuse/availability policy needs exact controls

- **Original finding:** Signed intent prevents fabrication but does not stop flooding, provider lookup exhaustion or replay load; quotas/WAF/telemetry unspecified.
- **Proposed resolution:** Body caps, bounded parse/crypto work, per-principal/IP/intent quotas, nonce dedupe, provider query budget/circuit breaker, alerts, backpressure and safe 429/503.
- **Verification evidence required:** Distributed burst, malformed, valid replay, provider outage, rate exhaustion and recovery/load tests.
- **R3.5.2 residual risk:** Public endpoint can be denied service while failing closed.
- **R3.5.2 status:** **OPEN — thresholds and implementation qualification required.**

### M-04 — Medium — Queue is optional but operational delivery/dead-letter behavior has no chosen owner

- **Original finding:** Queue is absent from current config; if adopted, retries/DLQ/ownership and at-least-once operation need defined controls.
- **Proposed resolution:** Omit Queue from initial architecture unless a documented need and owner exist. If introduced, opaque IDs only, outbox source, dedupe contract, owner, retry/DLQ, alerts and recovery procedure.
- **Verification evidence required:** If used, duplicate/partial ack/poison/DLQ/outage tests and one ledger effect; otherwise verify no Queue dependency for correctness.
- **R3.5.2 residual risk:** Optional queue could be introduced later without owner/operational controls.
- **R3.5.2 status:** **OPEN — decide before any Queue implementation; non-blocking if omitted.**

**R3.5.5 status-history evidence:** its reconciliation says C-01: “No accepted control-plane/deployment/DB evidence. OPEN.” C-02: “No authorized owner, source-of-truth evidence or adversarial test evidence. OPEN.” C-03: “No selected/qualified recovery product or witnessed restore/rebuild evidence. OPEN.” H-09: “No archive product, privacy/legal evidence, immutable append, retention or recovery evidence accepted. OPEN.” M-01: “No R3.4B.3 independent review artifact received or accepted. OPEN.” M-02: “No complete pinned diagnostic inventory/root-cause evidence received. OPEN.” M-03: “No approved exact controls or load/abuse test evidence received. OPEN.” M-04: “No authorized omission/adoption decision or owner appointment; do not infer. OPEN.” R3.5.6 traceability again records no owner/source/test, no product/restore evidence, no archive/privacy evidence, no independent artifact, no diagnostic evidence, no limits/test, and no decision/owner, all OPEN.

## Disposition

Eight original findings remain **OPEN**, with exact original severities, titles, criteria, historical evidence and status descriptions preserved. No evidence was received, independently verified or accepted for closure. No approved decision, finding resolution or R3.4B clearance is implied.
