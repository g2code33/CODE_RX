# R3.5.5 — Evidence Request Pack

**Status:** proposed packages only. No requests have been sent and no evidence has been received, reviewed, verified, accepted or rejected in this session. External contact is prohibited unless separately explicitly authorized. A package being ready does not itself authorize contact. Do not change an item to REQUESTED without dated proof of an actual authorized transmission. Never place credentials, secrets, full account identifiers or unnecessary personal data in this register.

## State vocabulary and transition controls

Use only: **PROPOSED**, **READY TO REQUEST**, **REQUESTED**, **RECEIVED**, **UNDER INDEPENDENT REVIEW**, **VERIFIED**, **ACCEPTED**, **REJECTED**, **EXPIRED OR SUPERSEDED**. Begin each item at PROPOSED. READY TO REQUEST means scope, recipient, authority, data-minimization and security controls are prepared; it does not mean sent. REQUESTED requires a real, authorized request artifact. RECEIVED requires retained artifact and receipt metadata. VERIFIED is an evidenced result of qualified independent checks. ACCEPTED/REJECTED requires documented acceptance criteria and authorized reviewer sign-off. Expiry/supersession preserves the prior record and its reason.

| Finding | Baseline status | Evidence-package state | Impact |
|---|---|---|---|
| C-01 | OPEN | PROPOSED | Critical |
| C-02 | OPEN | PROPOSED | Critical |
| C-03 | OPEN | PROPOSED | Critical |
| H-09 | OPEN | PROPOSED | High |
| M-01 | OPEN | PROPOSED | Medium |
| M-02 | OPEN | PROPOSED | Medium |
| M-03 | OPEN | PROPOSED | Medium |
| M-04 | OPEN | PROPOSED | Medium |

## Common intake, provenance and confidentiality controls

- Request only after authorized human approval, with approved purpose, recipient, secure channel, minimum scope, retention/deletion terms and any required agreement. This document does not authorize external contact.
- Record request ID, date, sender/approver, recipient organization and role, exact scope, channel, receipt acknowledgment and evidence provenance. Keep source artifacts access-restricted; log cryptographic digest, format, source, creation/issuance date, received date and chain of custody without exposing secrets.
- Prefer directly issued institution/product documents or independently confirmed provider evidence, obtained through an authorized channel. Authenticate issuer, signatory/authority, document integrity, applicable terms/version, account/environment/scope, validity and revocation/expiry. Verify claims with issuer through an independently sourced official route only when separately authorized.
- Screenshots, user statements, internal attestations, repository documents, product marketing pages and human review can aid triage but do not establish institution origin, entitlements, actual control-plane separation, technical qualification or transaction finality. Do not accept them as substitutes.
- Segregate personal, financial and security-sensitive evidence. Redact where legally and evidentially safe; preserve an immutable restricted original when necessary. Define access, lawful purpose, residency/transfer, retention, legal hold, deletion and incident reporting before intake. Never request passwords, API secrets, private keys or live account access.
- Independent review must be by a suitably authorized person not responsible for the control being evidenced; capture methods, source validation, scope, limitations, exceptions and review date. Unverifiable, stale, out-of-scope, altered or contradictory materials are rejected or held for clarification, never silently upgraded.

## C-01 — Worker/deployment boundary and protected-ledger access qualification

- **State:** PROPOSED
- **Target evidence/providers:** The Society-authorized isolated test environment, account owner and platform/provider records, only after an explicit test authorization. No infrastructure has been accessed or tested. The finding is the trust boundary between app Worker/app-D1 writer/Worker Editor/CI and canonical ledger, proof services, keys and Authority deployments; it is not solved merely by selecting a database.
- **Request package:** Exact account and deployment-role inventory; bindings and service routes; CI, preview and dashboard principals; database/procedure privileges; proof-signing/verification boundaries; deploy and migration authority; audit records; test identities and synthetic test plan. Obtain account-scoped official evidence of roles/configuration and controlled denial-test outputs: app runtime, app-D1 writer, Worker Editor, CI, preview and dashboard must not bind/deploy/change canonical ledger, keys or Authority; direct SQL/DDL/grant attempts and unsigned/forged proof requests must fail. Record deployed role/procedure hashes and audit evidence.
- **Authenticity / verification:** Verify account ownership and principal scope from official account-origin records through an authorized route. Independently run/observe negative tests in isolated non-production environment; preserve exact configuration, commands, raw outputs and limitations. Product documentation and screenshots alone do not demonstrate configured separation.
- **Acceptance:** Evidence demonstrates the app and its writers/deployers cannot modify canonical state, credentials, proof services or protected deployments; ledger-side proof validation rejects unsigned/forged requests; allowed fixed procedures and audit trail are independently reviewed. Any privileged root or residual bypass is described and accepted only through the approved qualification process.
- **Rejection / expiry:** Reject untested role claims, broad/shared account roots without tested controls, app D1/Worker access to canonical capabilities, or missing denial-test artifacts. Expire on binding, identity, deployment, procedure, account or provider changes.
- **Confidentiality:** Restricted account topology and role evidence. No access tokens, credentials, private keys, production records or production account access requested.
- **State now:** PROPOSED; no request or artifact exists.

## C-02 — Independent Identity and Obligation Authority (IOA) source and owner

- **State:** PROPOSED
- **Target evidence/providers:** Society governing authority and the independently governed IOA/source systems it may later appoint or authorize. No organization, owner, system or person is currently identified; no appointment is inferred.
- **Request package:** Society authority/delegation and signed appointment instrument; canonical source map for payer eligibility, obligation, amount/currency, purpose, channel, merchant destination/configuration and reviewer roles; source identity/proofing and change/dispute process; dual-approval rules, versioning, availability, external revocation and immutable audit; key lifecycle and conflict controls. Require an exact signed-intent format binding canonical bytes, audience, expiry, nonce and configuration digest, plus tests that app D1/JWT/admin assertions cannot alter each signed field, and tests for one-admin changes, replay, revocation and expiry.
- **Authenticity / verification:** Verify appointment authority, source issuer identity, signatory authority, evidence integrity/version, system scope and conflicts using independent records. Obtain source-system evidence through authorized direct channels; independently inspect and test adversarial scenarios in a synthetic environment. A Society vote, app database, JWT, screenshot or app-admin statement alone is not an independent source of truth.
- **Acceptance:** An authorized independent owner and authoritative source for all required fields are evidenced; governance, change/revocation/dispute/audit and key controls are independently reviewed; adversarial tests show compromised app/D1/JWT and unilateral changes cannot create valid obligations. No acceptance if owner/source remains unknown.
- **Rejection / expiry:** Reject app-controlled sources, unsigned or mutable terms, unverified issuer/appointment, missing field ownership or inadequate audit/revocation. Expire on owner/source/key/governance changes.
- **Confidentiality:** Restrict identity, membership and financial data; request schemas and synthetic tests first; do not transfer member records or secrets.
- **State now:** PROPOSED; no owner appointed, request sent or evidence received.

## C-03 — Restore identity, completeness, replay resistance and recovery qualification

- **State:** PROPOSED
- **Target evidence/providers:** Any future Society-selected database, archive and witness operators plus the authorized recovery operator; exact product and systems remain unselected/unqualified. No restore exercise or provider operation is authorized by this package.
- **Request package:** Provider-origin restore operation ID and point/generation; signed append-only full-content event archive and two independent witness/archive domains; witnessed root/high-water, schema/key digests, reconciliation report, external one-use recovery certificate/epoch, immutable audit and deterministic quarantine rebuild test. Include event-source completeness for manual/refund facts, replay/duplicate handling, archive outage behavior and a test plan injecting omitted, stale, divergent and tampered records and replayed clearance/reservation/webhook/certificate.
- **Authenticity / verification:** Verify restore ID/point/generation directly from authorized provider-origin records; independently validate archive/witness signatures, chronology, source digests and control-plane independence; observe isolated rebuild and compare complete records, not only hashes. Test that a gap, unknown restore point or replay keeps the service disabled. Local marker, app database, screenshot or operator assertion does not establish active snapshot identity or completeness.
- **Acceptance:** Independently reproducible quarantine restore binds actual provider restore operation/point to a new generation, complete witnessed high-water and reconciliation; no stale/replayed clearance can reactivate; missing source evidence remains non-final/disabled. Reviewer records all residual limits and signs off within approved gate.
- **Rejection / expiry:** Reject local-only restore markers, hash-only evidence without reconstructable events, unverified provider restore identity, missing manual/refund facts, shared archive roots without proof, or any ambiguous/replayed state. Expire after product, archive, restore procedure, schema, key or recovery-control change.
- **Confidentiality:** Restricted financial/recovery evidence; use synthetic records only; no production archive copies or recovery credentials.
- **State now:** PROPOSED; no provider/product selected, request or artifact exists.

## H-09 — Full-content journal, privacy, immutability and recovery controls

- **State:** PROPOSED
- **Target evidence/providers:** Future Society-selected full-content journal/archive and witness service operators, records/privacy authority and Ghana-qualified counsel, if later appointed; no product, account, owner or legal conclusion is selected here.
- **Request package:** Product/account and control-plane evidence; data minimization and classification; encryption/key separation; immutable append/inclusion and retention semantics; authorized read/write/delete and audit; residency/processor terms; retention/legal hold/deletion and backup/recovery matrix; measured RPO/RTO and durability/failover/restore tests. Include privacy/legal analysis and synthetic concurrent append/retry, tamper, unauthorized read/write/delete, key rotation, legal hold, deletion and full-rebuild results.
- **Authenticity / verification:** Authenticate provider and account scope, contract, signed service records and assurance period; validate legal advice author/qualification/scope and source law; independently test actual configuration and control-plane separation. Marketing claims, policy, human review or appointment alone are not proof of immutable append, deletion or recovery.
- **Acceptance:** Approved product-specific configuration satisfies append integrity, access separation, audit, full-content reconstructability, privacy/retention/legal-hold requirements and measured recovery objectives; independent reviewer accepts evidence and records limitations. Product selection alone is not qualification.
- **Rejection / expiry:** Reject hash-only checkpoints where full facts are needed, shared-admin archives, unsupported deletion/immutability claims, missing counsel/privacy basis or untested restore. Expire on product, account, terms, legal, data-classification or control change.
- **Confidentiality:** Highest restriction for member/transaction data and security design; synthetic data for tests; no secrets or production payloads transmitted absent separately approved necessity and safeguards.
- **State now:** PROPOSED; no request, product or evidence exists.

## M-01 — R3.4B.3 independent review artifact

- **State:** PROPOSED
- **Target evidence/providers:** Historical local R3.4B.3 test operator/reviewer or a newly authorized independent reviewer; repository artifacts and exact local SQLite test environment. No external provider is required by this package, and no prior missing report is invented.
- **Request package:** Locate or commission a standalone sanitized report preserving exact local SQLite version/settings, test SQL/commands, raw outputs, environment and limitations; attribute exploit/root-cause results and disposition; clearly distinguish local SQLite evidence from D1/provider/production behavior. Include independent replay against preserved artifacts and comparison to prior R3.4B findings.
- **Authenticity / verification:** Verify repository history/artifact provenance, hashes, tool versions and reproducibility; independent reviewer reruns only in isolated local test environment and records deviations. Do not claim prior reports/tests occurred beyond retained evidence.
- **Acceptance:** Durable, complete, independently replayable report resolves the specified evidence gap with limitations and no unsupported claim of production or D1 validation.
- **Rejection / expiry:** Reject undocumented recollection, incomplete output, altered test source or claims extrapolating local SQLite to production. Supersede if test environment or source artifacts materially differ.
- **Confidentiality:** Sanitize secrets/personal data; retain test artifacts in controlled repository records.
- **State now:** PROPOSED; report not received or independently accepted.

## M-02 — Complete Functions diagnostic root-cause inventory

- **State:** PROPOSED
- **Target evidence/providers:** Repository maintainers and authorized CI/build environment; exact pinned toolchain, lockfile and source revision.
- **Request package:** Capture full baseline of all reported 234 Functions diagnostics with file/line/code, group by verified root cause, remediation and ownership; preserve TypeScript/compiler/dependency versions and commands; rerun root, Functions and any separate new service typechecks; include zero-error/no-growth gate and independent review. No blanket suppression or fabricated classification.
- **Authenticity / verification:** Reproduce from pinned clean dependency state and exact source revision; retain full machine output and command exit codes; independent reviewer checks every diagnostic is attributed and suppressions are justified.
- **Acceptance:** Complete inventory accounts for all baseline diagnostics, agreed remediation is applied or explicitly dispositioned, and required CI typechecks pass at zero unexplained errors with reproducible logs.
- **Rejection / expiry:** Reject partial counts, unpinned environment, suppressed errors without evidence, or output that cannot be reproduced. Expire after toolchain/source changes invalidate the diagnostic baseline.
- **Confidentiality:** Ordinary repository engineering evidence; redact environment secrets and tokens from logs.
- **State now:** PROPOSED; no diagnostic package was requested or received.

## M-03 — Public HTTPS Authority abuse and availability controls

- **State:** PROPOSED
- **Target evidence/providers:** Future Authority endpoint owner and selected hosting/provider, only after separate authorized test scope; no endpoint or infrastructure was accessed.
- **Request package:** Approved exact body/parse limits, bounded crypto work, per-principal/IP/intent quotas, nonce dedupe, provider-query budget/circuit breaker, alert thresholds, backpressure and safe 429/503 behavior; configuration/route inventory and isolated distributed-burst, malformed, replay, provider-outage, quota-exhaustion and recovery tests with resource/latency observations.
- **Authenticity / verification:** Validate account/configuration records from authorized control plane; independently run controlled tests in isolated non-production environment and retain raw metrics/logs, traffic generator version, time window and setup. Marketing capacity claims are not measured service behavior.
- **Acceptance:** Exact thresholds and fail-closed behavior are approved, tests show bounded resource/provider work and useful alerts under stated scenarios, and no proof checks are bypassed under load.
- **Rejection / expiry:** Reject unspecified thresholds, tests lacking reproducible load profile, missing alert evidence, or degradation that permits unverified finality. Repeat after route, provider, limits or deployment changes.
- **Confidentiality:** Restricted endpoint/security configuration; synthetic traffic only; no production denial-of-service testing.
- **State now:** PROPOSED; no test or request occurred.

## M-04 — Queue omission/adoption, operational delivery and owner

- **State:** PROPOSED
- **Target evidence/providers:** Society governing body for an actual omission/adoption decision; if later adopted, named operations owner and selected Queue provider. No decision, owner, product or Queue is established.
- **Request package:** Document dependency graph proving correctness without Queue or submit a separately authorized candidate evaluation plan with accountable producer/consumer/on-call roles, outbox source, message data minimization, idempotency/deduplication, retry/backoff, poison/DLQ, alerting, acknowledgment, outage and recovery process. Include synthetic duplicate, partial-ack, poison, outage and DLQ replay tests proving one ledger effect. A message is never financial truth/proof.
- **Authenticity / verification:** Verify governance decision and owner appointment independently; authenticate provider/account configuration if a candidate is later selected; observe controlled tests and correlate durable outbox/ledger audit records.
- **Acceptance:** Either an authorized omission is recorded and evidence confirms no Queue dependency for correctness, or adoption has an authorized owner and product-specific qualification satisfying delivery/retry/DLQ tests. No Queue implementation by convenience.
- **Rejection / expiry:** Reject unowned adoption, unbounded retries, message as authority, or tests without idempotent ledger evidence. Reassess on owner/provider/architecture change.
- **Confidentiality:** Minimize message payloads; synthetic test data; keep provider/account topology restricted.
- **State now:** PROPOSED; no decision, appointment, request or artifact exists.

## Per-item state and custody ledger (complete only when real events occur)

| Finding | Current state | State-change date | Artifact/request reference | Source and custodian | Independent reviewer | Decision / limitations |
|---|---|---|---|---|---|---|
| C-01 | PROPOSED | | | | | |
| C-02 | PROPOSED | | | | | |
| C-03 | PROPOSED | | | | | |
| H-09 | PROPOSED | | | | | |
| M-01 | PROPOSED | | | | | |
| M-02 | PROPOSED | | | | | |
| M-03 | PROPOSED | | | | | |
| M-04 | PROPOSED | | | | | |

**Current-session result:** no package was transmitted; no external party contacted; no artifact was received or independently reviewed; no finding changed status.
