# R3.5.6 — Board Mandate and PHANTOM Authority

**Status:** design interpretation of direction communicated by the project owner for this milestone. The communication is treated as the Board's direction for design purposes, but no Board instrument, resolution number, date, attendance, signature, quorum record or formal decision artifact was supplied. This document does not fabricate or substitute for one. It neither makes the direction legally effective nor records a Board meeting.

**Milestone boundary:** governance and security design only. No source, schema, database, credential, infrastructure, provider, deployment, account or settlement behavior changed. R3.4B remains **NOT CLEARED**; R3.5 remains **NOT APPROVED FOR IMPLEMENTATION**; all eight open findings remain open.

## 1. Direction received and faithfully represented

The communicated direction is that PHANTOM is vested with comprehensive authority to oversee and control the CodeRx Society Payments platform; can operate independently without appointing or assigning another founding member; can oversee and operate all six governance portfolios itself; may optionally assign founding members to assist with monitoring; retains full authority whether or not delegates exist; may override platform roles, permissions, administrative decisions and operational processes; and every PHANTOM action must be recorded and auditable.

R3.5.6 treats this as a **central and comprehensive governance mandate**, not as ordinary administrator status. PHANTOM is the top Society-designated platform governance and administrative authority. It may operate the control plane alone, assign and revoke optional scoped delegates, monitor all portfolios, intervene in any administrative/operational workflow, change roles and permissions, suspend access or operations, direct controlled recovery, and initiate financial workflow interventions. A delegate is an assistant, never a prerequisite, co-equal authority, or substitute for PHANTOM.

The mandate does not make PHANTOM an institution, bank, Mobile Money operator, payment provider, source of an external transaction fact, or an independent verifier of its own claims. Authority to command the platform and authority to establish what happened outside it are different powers. PHANTOM cannot make an unverified payment verified by declaring an override, nor silently rewrite history to make an intervention appear ordinary.

## 2. Authority envelope

| Authority domain | PHANTOM's mandate in the target design | Boundary that remains mandatory |
|---|---|---|
| Governance and policy administration | Operate the platform's governance plane; maintain portfolio policies, assignments, operating limits and escalation; initiate policy revisions. | A policy change that alters a mandatory financial evidence invariant or legal obligation requires a genuine formal Society/Board instrument, a new version, impact review and requalification before use. It cannot be smuggled in as a routine override. |
| Identity, roles and permissions | Grant, alter, suspend, revoke or restore platform roles; override conflicting application-level role decisions; appoint/reassign/revoke optional founding-member monitors. | PHANTOM identity itself is not an app-editable role. Credentials/trust roots cannot be silently replaced by PHANTOM through the same account being governed. All changes are versioned, externally audited and recoverable. |
| Administrative decisions | Review and supersede administrative determinations, including vendor/role/workflow choices within existing authorized policy; record original, superseding decision and rationale. | A superseding decision does not erase the prior decision, create external evidence or retrospectively legalize an action. Decisions beyond delegated authority remain subject to proper Society authority. |
| Operational workflow | Pause, resume within approved conditions, reroute, quarantine, reject, retry safely, or intervene in operational processing; issue authenticated exception commands. | The command enters only a qualified, typed state transition; no skip of cryptographic proof, atomicity, single-use, provenance, audit or archive requirements. Unknown external side effect remains unknown. |
| Infrastructure governance | Direct and oversee authorized accounts, configuration, deployment approvals, access reviews, backup/recovery and operations; request/change configuration under controlled change process. | No current product/account is selected or qualified. Production access/deployment is not granted by this design. Changes to trust-root enforcement require independent qualification; a separate account alone is not proof of independence. |
| Security and emergency | Trigger stop/suspension, revoke delegated/app/provider credentials through approved routes, contain incidents, preserve evidence, order forensic/recovery activity and monitor findings. | Stop is fail-safe. Resume/reactivation after compromise or restore requires the R3.5.2 external recovery and evidence gates, with independent verification of the recovery package; PHANTOM cannot self-certify missing evidence. |
| Financial operations | Intervene in payment/refund/reconciliation workflow by placing holds, freezing, rejecting, canceling before dispatch, initiating a permitted provider operation, or requesting append-only correction/reversal with exact references. | Initiation/action is not proof of completion. Settlement/allocation/finality requires the specified signed evidence from independently qualified provider/institution sources and the protected ledger transition. No fake confirmation, silent mutation, or human-only bank/MoMo finality. |
| Audit and accountability | Inspect all authorized audit records, findings, alerts and evidence; direct preservation and investigation; require each portfolio to report. | PHANTOM cannot delete, rewrite, suppress, or unilaterally redefine the independent audit history or evidence trust roots. Audit administration is outside its unilateral destructive privileges. |

This is not a “second admin” model. PHANTOM's commands have the highest governance priority over ordinary roles and workflows. A non-PHANTOM recovery/audit custodian may verify, preserve, witness or report evidence but has no ability to command platform operations, appoint or overrule PHANTOM, or independently enable services.

## 3. PHANTOM-only operating mode

PHANTOM must be able to perform the following with **zero delegates**: authenticate as the unique PHANTOM principal; view all six portfolio dashboards and pending decisions; add/reassign/revoke scoped roles; manage each portfolio's ordinary administrative and monitoring duties; change approved configurations; issue audited overrides; suspend the platform or any capability; initiate incident containment, provider/key/access revocation requests, quarantined recovery and evidence collection; review independent archive/audit receipts; and report to Society governance. No task may wait for a delegate merely because the delegate list is empty, all delegates are unavailable, or a delegate has been revoked.

The target design has a PHANTOM principal and controlled credential set, not a shared founding-member login. Identity proofing, credential ceremony, device/session binding, backup, revocation and reconstitution must be set by a genuine Society instrument and independently tested. No actual person, identity provider, device, key, service, account or product is named or qualified here. PHANTOM's credentials cannot be stored in the general app, browser local storage, application D1, or a general-purpose runtime secret accessible to app deployers.

To preserve central command without unchecked self-authorization, PHANTOM executes the full permitted authority within the stable proof/audit envelope. It may unilaterally direct safe-stop, access containment, ordinary role administration, monitoring and operational intervention. Any operation affecting real external funds remains PHANTOM-commandable but passes through a bounded operation capability, idempotency and durable audit process; provider result and financial finality are separately verified. No unavailable delegate is a blocker; independent audit is a verification function, not a required co-operator for every PHANTOM action.

## 4. Override hierarchy and non-negotiable interpretation

1. PHANTOM override supersedes any ordinary app/platform role decision, delegated responsibility, administrative approval or operational queue/process that conflicts with the communicated mandate, subject to authenticated scope and an auditable event.
2. PHANTOM may force a restrictive state (stop, freeze, quarantine, revoke, hold) immediately. Such actions fail safe even during audit/archive disruption and must produce a signed durable emergency record at the earliest safe point.
3. For non-restrictive actions, the system records the proposed override before effect, obtains durable independent audit acceptance, executes a typed operation, and records outcome/partial state. If the audit path is unavailable, do not perform the non-restrictive action.
4. A financial intervention can change platform workflow state only through a named append-only transition. The mandate includes PHANTOM's ability to supersede ordinary human approval/workflow steps (including a multi-person administrative approval gate) without delegate veto, after the mandate is formally recorded and the path is qualified. The command must be exact, transaction-bound, reasoned, idempotent, audited before effect and independently reported/monitored. This central override can initiate a real external side effect and therefore requires strong PHANTOM credential security. Correct an error by linked correction/compensating event; never update/delete original financial evidence or rewrite past ledger state.
5. PHANTOM cannot override external fact: no permission grants the ability to manufacture institution-origin transaction proof, provider-origin event proof, signed IOA intent, archive receipt or recovery certificate. It may authorize a new legitimate request or mark a claim disputed/pending, never claim an event occurred absent qualifying evidence.
6. Any proposed change to these invariant boundaries requires explicit formal Society/Board policy amendment and new security qualification. It cannot enter force as an individual PHANTOM override.

## 5. Formalization and records still needed

The message supplied for R3.5.6 is sufficient to design against the communicated direction. It is not the constitution/bylaws, delegation instrument or resolution. Before operational enrollment or implementation, the Society secretary/legal adviser must record the genuine authority instrument, scope, effective date, principal identity, succession/revocation process, conflict and review rules, and signed policy version. Do not infer the Board's legal authority from this project communication.

A **new supplemental mandate decision record is necessary** because D-01–D-16 predate this communicated direction and do not explicitly establish the PHANTOM central authority model. Do not invent a D-17 or change prior outcomes. The Society secretary should assign a valid register ID and attach the actual Board/Society instrument. The unnumbered supplemental record and required fields are specified in `R3_5_6_DECISION_AND_FINDINGS_TRACEABILITY.md`. Until then, every D-01–D-16 remains as originally recorded, **NOT YET PRESENTED**.

## 6. State distinctions

- **Direction received:** yes, in the project-owner communication supplied for this milestone.
- **Formal Board decision instrument verified or recorded:** no.
- **Design interpretation drafted:** yes, in R3.5.6 documents only.
- **PHANTOM technically implemented or enrolled:** no.
- **PHANTOM technical authority qualified:** no.
- **Independent assurance completed:** no; the documented review loops are same-agent adversarial reviews only.
- **Production or settlement authority granted:** no.
