# R3.5.6 — PHANTOM Governance Architecture

**Status:** proposed target governance/security architecture only. It does not select products, create appointments, grant access, authorize testing or implement any behavior. Direction is communicated, not accompanied by a formal Board instrument. R3.4B remains **NOT CLEARED**; implementation is not approved.

## 1. Architecture: one central command authority, multiple independent truth controls

PHANTOM is the Society's top-level governance/control-plane principal for the CodeRx Society Payments platform. It has comprehensive authority to operate the governance and administrative plane, supervise and intervene across every portfolio, manage roles and optional assignments, override ordinary platform decisions/processes, direct incident response and initiate financial workflow actions. Its authority remains complete in PHANTOM-only mode.

That central command authority is not synonymous with every technical trust root. The R3.5.2 Settlement Authority (SA) remains the narrowly constrained transition mechanism that consumes independently sourced, signed evidence and enforces ledger invariants. PHANTOM commands the system and may administer the SA's operational environment under controlled authority; neither PHANTOM nor an app administrator may instruct the ledger to accept unsupported financial facts. The proof-gated transition engine does not trust a PHANTOM permission bit as proof of a bank/provider event.

```text
Society / Board formal mandate (instrument still to be supplied)
                         |
             PHANTOM central governance principal
             /       |        |       \
     six portfolio  roles   overrides  incident/recovery direction
       controls    & optional                |
                   assignments               v
              ordinary platform services / controlled admin workflows
                         |
       authenticated commands + mandatory durable external audit
                         |
       +-----------------+---------------------+
       |                                       |
IOA-signed obligation                provider/institution-origin evidence
       |                                       |
       +--------> Proof-gated Settlement Authority <---->
                 fixed transitions / DB boundary
                         |
                 append-only event + outbox
                         |
       independently administered archives / witness / recovery epoch
```

The drawing represents a desired logical separation, not deployed topology. A separate Worker, database, account, organization name, bucket or signature is not proof of independence. Exact identities, product capabilities, operator controls, contracts, deployment boundaries and recovery behavior all require evidence and qualification. No infrastructure was inspected or accessed for this milestone.

## 2. Six portfolios: PHANTOM accountable in all, optional monitors only

“Direct” below means PHANTOM can perform and remain accountable for the duties itself without delegates. It does not mean there is an approved real-world appointee, service credential, legal appointment or qualified product. Delegates receive least privilege only after a genuine scoped appointment; no default unrestricted financial, DB, deployment, key or archive access.

| Portfolio | PHANTOM direct responsibilities and intervention authority | Optional founding-member support | Boundary, reporting and evidence |
|---|---|---|---|
| **1. Payment authority and governance** | Maintain mandate/decision register; oversee IOA and SA scopes; define approved operating policies; reconcile authority versions; approve administrative workflow decisions; suspend intents or settlement paths; issue controlled changes and resolve conflicts. In PHANTOM-only mode, PHANTOM may itself operate the IOA administrative/issuance workflow if a valid Society mandate, D-01 source decision and qualified purpose-limited signing mechanism assign it that role; no founding-member issuer is required. | Monitor policy/decision completeness; assemble evidence; prepare reports; flag source/role conflicts. No independent intent-signing or finality authority by appointment alone. | App D1/JWT is non-authoritative. PHANTOM can be an authorized IOA operator, but its platform permission cannot substitute for authoritative source facts or external payment evidence. Intent-signing key/purpose remains distinct from PHANTOM session key and is not exposed to app code. Report decision ID, policy version, authority basis, evidence references, conflict and unresolved actions. |
| **2. Institutional appointments and separation of duties** | Select/propose and appoint roles only under valid Society instrument; assign term/scope, assess conflicts, revoke or reassign; inspect access; override ordinary assignments; ensure removal triggers credential revocation and handover. | Verify role evidence, conflict disclosures, terms and checklist completion; monitor expiry and access review. No self-appointment or inherited admin rights. | Appointment and access grant are separate records. A role nomination does not establish competence or technical qualification. Audit instrument, acceptance, scope, access grant, expiry/revocation and revocation proof. |
| **3. Database and infrastructure governance** | Govern approved environments, architecture, operator roles, change requests, deploy approvals, budget/risks, monitoring and access review; intervene, isolate or stop; order controlled restore or rollback. | Review account/principal inventories, drift and alert reports; witness non-production evidence collection; propose changes. No default DB superuser, key, deployment or cloud-account access. | Product must prove protected in-transaction checks, least privilege and independently retained audit. PHANTOM cannot direct a non-proof-gated write to canonical tables. Report account/config version, artifact digest, actor, approval basis, test result and residual risk. |
| **4. Financial evidence verification and management** | Directly operate the evidence-management portfolio: initiate authorized source queries/intake, bind evidence to the exact intent/account/amount, run or invoke the qualified cryptographic verification process, inspect results/exceptions, reconcile and decide workflow disposition; pause/quarantine a transaction/channel. No founding-member verifier is required for PHANTOM to manage this portfolio. | Monitor evidence completeness and reconciliation; prepare exception packs; perform allowed independent source checks if separately appointed and qualified. | Verification outcome must derive from qualified provider/institution-origin evidence and the protected verifier process; PHANTOM command, identity or screenshot cannot generate the source fact or sign as the external institution. Store source, signature, account/intent binding, status semantics, verifier and archive receipt. |
| **5. Archive, privacy and disaster recovery** | Set and administer approved archive/records/privacy policy; monitor retention/hold/deletion, archive acknowledgements and recovery objectives; initiate quarantine, reconstruction and emergency stop; direct a recovery exercise. | Monitor retention expiries, availability and test evidence; assist with inventory/reconciliation under scope. Cannot control both archives or approve own recovery work. | Archive product/legal basis/RPO remain unqualified. Full event history and independent witnesses; recovery cannot use restored DB as authority. Report dual archive roots, sequence/high-water, restore ID, reconciliation, unknown side effects and independent review. |
| **6. Security oversight, audit and accountability** | Review all security findings, alerts and audit records; prioritize remediation; order containment, credential revocation and forensic preservation; require portfolio reports; commission independent review; disclose status to Society governance. | Monitor assigned controls, triage alerts, prepare evidence packages, witness tests; no power to suppress, edit or self-certify findings. | Append-only, tamper-evident and separately retained audit; PHANTOM cannot delete or rewrite it. Report event IDs, chain verification, exceptions, reviewers, finding IDs and disposition; independent assurance is separately evidenced. |

All roles, members, products and evidence remain unappointed/unselected unless separately proven. Monitoring does not itself confer operational authority. Reports must distinguish control observed, claim received, test executed, independent verification and accepted evidence.

## 3. PHANTOM-only mode and control-plane design

The design must not use a quorum of delegates, human co-signers, appointed backup administrator or active second portfolio owner as a prerequisite to routine PHANTOM operation. With zero delegates PHANTOM can perform all six portfolio duties, change roles, pause/stop, respond, monitor, issue permissible override commands and initiate recovery. Loss of a delegate cannot block any of these operations.

Target principal/session safeguards, subject to later qualification:

- One non-shared, Society-recognized PHANTOM identity; human, service or hybrid identity form must be decided and documented rather than assumed. Attribute every action to a cryptographically authenticated PHANTOM principal and credential/key version.
- Strong phishing-resistant authentication, protected non-exportable signing key, device/session binding, step-up authentication for high-impact actions, bounded session lifetime, replay protection and authenticated command audience/version/nonce/expiry.
- The PHANTOM key is not accessible to general app code, app database administrators, delegates, a browser, routine CI, or the SA runtime. Separate operational credentials by domain; no embedded secret in source/config exposed to app deployers.
- **Universal privileged-action mediation:** every PHANTOM command to application, identity, cloud, database, deployment, key-management, provider, archive, monitoring or recovery control planes must pass the authenticated audit gateway or a qualified native privileged-session proxy whose signed events are durably ingested before effects. No direct console, alternate credential, shell, API key or undocumented break-glass path may bypass event capture. If a provider/admin surface cannot enforce session mediation and source-log export, that surface is not qualified for PHANTOM administration. Emergency revocation uses a dedicated audited stop path.
- Role and policy changes are signed, versioned events with previous/new state digests and an external audit receipt; caches/tokens carry policy version and are revoked/invalidated upon change. Authoritative permission checks occur at the protected service boundary, not only in UI middleware.
- Read access to logs is broad enough for PHANTOM to oversee; write/delete/retention administration for independent audit is not a PHANTOM privilege. A limited audit custodian verifies and preserves records, cannot control PHANTOM or platform operations.
- Emergency stop is reachable without routine delegates. Stop action is fail-safe if the ordinary audit service is unavailable; a separately protected signed local/external emergency record must later reconcile. No nonrestrictive operation proceeds without durable audit acceptance.
- Recovery can reconstitute PHANTOM credentials through documented Society authority and independently verifiable identity/recovery procedure. An auditor/recovery custodian may validate evidence and issue/consume only the narrow recovery control; cannot appoint a different central operator or exercise PHANTOM powers.

PHANTOM's direct infrastructure governance means it can order and operate authorized changes. Any operation affecting trust roots (proof keys, ledger procedures, audit archives, recovery epoch) has explicit versioned process and requalification. PHANTOM may unilaterally stop or roll back to a previously verified safe version; it cannot silently substitute a proof verifier, disable independent audit, make itself an institution, or set a “verified” database bit outside the fixed procedure.

## 4. Authority planes and enforcement boundaries

| Plane | PHANTOM authority | Independent/technical enforcement |
|---|---|---|
| Governance | Highest platform governance authority under communicated Board direction; controls appointments, policy administration, assignments and exceptions. | Genuine Board/Society instrument required before formal operation; original and superseding records preserved. Legal limits and charter terms must be validated by Society. |
| Application administration | Override app roles, access, settings and workflow decisions; pause accounts/features and revoke sessions. | Authenticated central authorization service, short-lived claims/policy version, audit-before-effect; no UI-only gates. |
| Infrastructure administration | Direct approved infrastructure governance and operational change; can order containment/rollback. | Exact cloud/account/service and DB roles unselected; scoped credentials and independently logged changes; transition engine's proof constraints cannot be bypassed by app roles. |
| Financial operations | Direct and override administrative steps; place holds, reject, initiate/cancel permitted provider actions, request correction/reversal, manage exception workflows. | Provider calls use bounded, idempotent, transaction-specific command. Results stay pending/unknown until qualified source evidence; final ledger change requires proof and archive gate. |
| Settlement authorization | Govern policy and initiate transaction workflows. | IOA intent and provider/institution-origin evidence are separate and signature-verified inside qualified database transition; PHANTOM role is never accepted as substitute evidence. |
| Independent verification | Set required scopes, receive findings and order tests. | Reviewer and institution/provider source remain independently authenticated; PHANTOM cannot verify its own override as independent assurance. |
| Audit and recovery | Inspect, preserve, initiate incident and request restore. | Append-only signed event stream, separate archives/control plane, one-use external epoch; PHANTOM cannot erase audit or self-certify restored truth. |

## 5. Exceptional intervention lifecycle

For each proposed intervention: authenticate PHANTOM; classify action; bind target/resource and current version; state reason, authority and expected effect; check legal/approved scope; write event to independent audit; execute the explicit command or safe-stop; record actual result and partial/unknown effects; reconcile external side effects; attach source evidence and reviewer; notify/report as policy requires. Any failed, denied, retried or partially applied intervention remains an auditable event. A retry has a fresh event ID linked to the prior idempotency key and does not erase first attempt.

During a compromised PHANTOM session, revoke/contain credentials and stop outward financial actions, preserve signed audit streams, reconcile bank/provider effects and reconstruct from independent archives. Recovery of the principal does not restore settlement clearance; external epoch, keys and independent proof sources must be requalified. Keep operations disabled when evidence is incomplete.

## 6. Open architectural dependencies

The model depends on a valid Society/Board instrument; a defined PHANTOM identity and secure credential lifecycle; D-01 IOA source and owner; D-02 SA owner; D-03 keys; D-04 appointment/revocation; D-05 independent audit/recovery scope; D-06 database qualification; D-07 archives; D-08 control-plane independence; D-09/10 retention/privacy; D-11 institution proof; D-12 financial separation; D-13 stop/recovery; D-14 verifier model; D-15 RPO/RTO; D-16 Queue decision. No dependency is satisfied by this architecture document. Traceability and supplemental decision proposal are in `R3_5_6_DECISION_AND_FINDINGS_TRACEABILITY.md`.
