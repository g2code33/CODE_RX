# R3.5.6 — Delegation and Role Model

**Status:** proposed design only. No founding member, PHANTOM principal, portfolio owner, permission, credential, access grant or institutional appointment is supplied or verified. Delegation is optional by Board direction; R3.4B remains **NOT CLEARED**.

## 1. Authority hierarchy

1. **Society/Board authority:** establishes, amends or revokes the PHANTOM mandate through genuine governance instruments. The project communication is direction for this design; it is not a verified instrument.
2. **PHANTOM:** central, highest platform governance and administrative authority. Operates every portfolio alone; can directly perform all portfolio duties; appoint, scope, reassign, suspend and revoke delegations; override any ordinary platform role, decision or workflow; and order emergency containment and controlled recovery. PHANTOM is never dependent on a member.
3. **Optional founding-member delegates:** perform only the enumerated assistance/monitoring tasks within a specific portfolio, term and resource scope. Appointment does not confer standing administrative, financial, database, infrastructure, key, provider or archive privileges.
4. **Services and machine identities:** execute only authenticated, short-lived, policy-bound capabilities; they are not Society decision-makers and cannot invent authority.
5. **Independent reviewer/auditor or recovery witness:** read, verify and report within scope; no operating control or power over PHANTOM. This limited accountability function is not a competing administrator.

A delegate cannot exercise, inherit, copy, impersonate, subdelegate or block PHANTOM's authority. A member's founding status by itself grants no system role.

## 2. Appointment and capability model

Each delegation is a separately versioned Society record with: appointment ID; actual appointing authority and instrument; member identity proof; one or more portfolio IDs; exact actions allowed; explicit prohibited actions; resource/data scope; read/write distinction; term and expiry; conflict disclosures; confidentiality/training acceptance; reporting cadence; escalation route; access mechanism; review date; suspension/revocation conditions; and revocation confirmation. Keep names/records in controlled Society records; none are prefilled here.

PHANTOM performs delegation changes through authenticated commands recorded to the independent audit path. The access service issues a narrow capability bound to principal, portfolio, action, resource, version, purpose, expiry and nonce. It checks the current assignment at execution, not merely at login. Capabilities are short lived, revocable and invalidated on role/policy version change; access is reviewed and verified from provider-origin IAM exports in later qualification. A delegation record is not an access-control test or proof a credential was revoked.

**Permitted by default (if specifically appointed):** view portfolio status and approved non-secret reports; monitor control health; flag an exception; prepare a recommendation/evidence package; acknowledge assigned task; witness a non-production test; report an incident. Any additional act must be enumerated.

**Not granted by default:** change canonical identity/obligation source; issue IOA intent; verify provider/institution proof; create or finalize ledger events; execute or approve refunds; alter recipients/account configuration; deploy to production; access DB superuser/DDL; manage private keys; change archive retention/delete policy; control both archive domains; clear recovery epoch; edit PHANTOM identity, mandate or audit history; appoint another delegate; export complete sensitive member/financial data; represent own claim as independent review.

If Society later authorizes limited financial or infrastructure tasks, they remain constrained by proper separation, protected evidence gates, transaction-level controls and audit. Membership alone never qualifies a delegate.

## 3. Portfolio delegation boundaries

| Portfolio | Permitted delegated support when explicitly appointed | Reserved to PHANTOM / excluded by default | Required report and revocation response |
|---|---|---|---|
| Payment authority and governance | Monitor decision register, prepare source inventory, flag expired policy or conflict, draft options. | PHANTOM controls the central mandate and may supersede ordinary policy decisions. Delegates cannot declare an IOA source authoritative or issue signed obligations unless separately and explicitly appointed/qualified under D-01/D-03. | Report decision/policy version, gap and evidence link. PHANTOM may immediately remove scope and invalidate capabilities. |
| Institutional appointments and separation | Check documentation completeness, monitor expiries, disclose conflicts, recommend appointment/replacement. | PHANTOM decides routine platform assignment under valid mandate; only proper Society body can amend constitutional appointments. Delegates cannot self-appoint, grant themselves roles or approve own access. | Report instrument/acceptance/access state. Removal triggers session/token revocation and key/access review. |
| Database and infrastructure governance | Review read-only inventory, alert on drift, prepare test plans, witness authorized isolated tests. | No DB owner, DDL, production deploy, cloud root, production credential or archive access by default; PHANTOM directs approved operational changes but cannot bypass database proof gates. | Report account/service/principal, version, evidence and unverified claims. Revoke provider role and validate denial. |
| Financial evidence verification and management | Monitor missing/late evidence, reconcile metadata, prepare an exception report; independently verify only if separately appointed as a properly independent verifier. | No human/delegate statement creates institution-origin proof or finality; no delegate can impersonate either verifier or PHANTOM. | Report source identity, evidence digest, scope, status and exception; revoke source/channel access promptly. |
| Archive, privacy and disaster recovery | Monitor archive receipt/retention and privacy tasks; prepare inventory; witness recovery without self-approval. | No unilateral archive mutation, dual archive administration, retention purge, restore clearance or restart. PHANTOM may initiate recovery; independent evidence gate remains. | Report sequence/high-water, receipts, gaps and custody. Revoke data access and preserve legal holds. |
| Security oversight, audit and accountability | Monitor alerts/findings, prepare evidence package, perform scoped read-only audit checks, escalate. | No audit deletion/rewrite/suppression, no self-certification, no change to root policy. PHANTOM can inspect/control operations; cannot erase independent record. | Report finding ID, events, methods/limitations. Preserve evidence before removal; verify export/access revocation. |

## 4. Required scenario behavior

| Scenario | Expected behavior | PHANTOM authority continuity check |
|---|---|---|
| **A. PHANTOM operates alone** | Zero delegates is a valid steady state. PHANTOM performs all six portfolios, monitors, changes assignments (including none), intervenes and starts containment/recovery. | No delegated quorum or unavailable human dependency blocks any PHANTOM command. Independent audit is a record/verifier service, not co-operator. |
| **B. One founding member, one portfolio** | Single scoped monitor assignment, e.g. reporting only for one portfolio. | PHANTOM still acts in all portfolios and can immediately override/revoke this one assignment. Member cannot inherit related financial/admin rights. |
| **C. Different members across portfolios** | Each receives distinct portfolio/task scope; cross-portfolio access is denied unless separately enumerated. | PHANTOM remains single central controller, reviews cross-portfolio conflicts and sees all reports. No member is an implicit superuser. |
| **D. Multiple members in one portfolio** | Each assignment is separately scoped; coordination/conflicts are logged. Where multiple members submit changes, PHANTOM resolves/overrides them; only authorized policy commands execute. | No implied quorum grants greater power. Multiple delegates cannot combine permissions to impersonate PHANTOM or create evidence unavailable to each. |
| **E. PHANTOM changes an assignment** | Append replacement/reassignment event; old scope is revoked; invalidate cached tokens/sessions; new capability binds new version; preserve both histories. | If delivery of revocation is uncertain, quarantine old access and fail closed; PHANTOM can continue without waiting for either member. |
| **F. PHANTOM revokes an assignment** | Record reason/scope/time, revoke credentials/tokens, remove groups/keys, confirm denial from provider/IAM source; preserve audit and evidence. | PHANTOM retains all portfolio control. Unconfirmed external revocation is reported as outstanding and treated as still exposed. |
| **G. Delegate unavailable** | Escalate to PHANTOM; mark assignment unavailable and remove/expire if needed; preserve tasks; PHANTOM performs work directly. | No task waits for replacement or member consent; only legally reserved Society decisions await proper Society authority, not operational monitor tasks. |
| **H. All delegations revoked simultaneously** | Bulk revoke is one parent PHANTOM action with per-assignment child events and independent completion acknowledgements; invalidate all capabilities, keys, sessions and pending requests. | PHANTOM-only mode remains fully functional; zero-delegate alerts are informational, not blocking. Any orphaned access keeps exposure open and operations restricted until confirmed revoked. |

## 5. Conflict, concurrency and abuse controls

- Unique personal identities; no shared accounts; authentication attribution and role versions on every action.
- Delegates may not assign roles, elevate themselves, alter mandate, change access-control policy, deactivate audit, create service credentials, or delegate onward.
- Compare-and-swap against current assignment version prevents stale concurrent changes. Each accepted, denied, failed, partial or replayed attempt is audited with target, old/new digests, actor and result.
- Least-privilege data views; sensitive export requires purpose, scope, short expiration, redaction and an audit event. Portfolio monitor does not imply raw transaction detail access.
- Conflict-of-interest disclosures are recorded; recusal limits the member, not PHANTOM. PHANTOM may override a delegate's administrative recommendation; it must preserve the original and rationale.
- PHANTOM can revoke or narrow any delegate unilaterally within the communicated mandate. A delegate cannot veto, delay, reset or modify PHANTOM. If PHANTOM credentials are compromised, the separate Society credential-recovery/incident route is activated; a delegate does not automatically become PHANTOM.

## 6. Revocation and recovery checklist

For each revocation: (1) authenticate PHANTOM and record intent; (2) identify exact member, portfolio and assignment version; (3) deny new requests at central policy boundary; (4) revoke active sessions/tokens, app groups, external credentials, keys and scheduled work as applicable; (5) verify access denial with independently sourced control-plane evidence; (6) rotate any shared/exposed credential; (7) preserve relevant audit/data and pending operation states; (8) report unresolved provider revocation; (9) maintain PHANTOM's access and complete direct portfolio handover. Never recycle credentials to a successor or infer successful revocation from UI removal alone.

A compromised/unavailable PHANTOM is not solved by silently promoting a founding member. Society governance must validate the mandate and recovery authority, quarantine old identity, preserve all audit, re-establish a new PHANTOM credential under a documented succession instrument, and independently verify all root changes. The recovery actor is limited to identity recovery and evidence verification, not ordinary platform control.
