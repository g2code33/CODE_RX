# R3.5.7 — PHANTOM and Access-Control Assessment

## Assessment standard

R3.5.6 communicates a design target of central, comprehensive PHANTOM authority, solo operation, and optional delegates, bounded by immutable financial proof and ledger controls. It is not an authenticated Board instrument or implementation proof. This review distinguishes the target from repository behavior.

## Identity, authentication and current role

- General Society authentication uses HMAC JWT middleware (`functions/lib/auth.ts:77-127,135-159`). The token can be long-lived; payment actor resolution separately calls the existing current-record member resolver (`service.ts:155-187`). This is stronger than trusting the JWT role claim alone, but the account, role data, JWT issuer and payment data remain in the same app trust context.
- Payment PHANTOM classification comes from `memberFromRequest`'s current actor fields and `assertPhantom` (`service.ts:165-174,193-204`). Source inspection did not establish credential lifecycle, MFA, hardware-backed identity, person-to-role appointment, recovery protections or production role configuration.
- R3.5.6 is explicit that no formal Board/Society instrument, D-17 or actual appointment was recorded or verified; all 16 original decisions remain NOT YET PRESENTED. Nothing in this assessment upgrades that status.

## Central authority in the payment domain

- `authorizePaymentScope` allows any active PHANTOM actor past scope permissions (`service.ts:409-432`), while non-PHANTOM grant-based operations are restricted to active exact scopes and grantable permissions.
- Receiving-account creation/status/assignment/revocation and profile creation/configuration/activation/assignment require PHANTOM (`workflow.ts:555-625`; `profiles.ts:60-63` and exported operations). Provider profile audit records actor identity.
- Refund approval and provider reconciliation/recovery entry points require PHANTOM (`service.ts:197-204`; `provider-workflow.ts:429-440,875-885`). Human direct-submission review permits PHANTOM through the general scope-authorization exception.
- The user-facing `PhantomControlCenter` has extensive application modules (`PhantomControlCenter.tsx:16-20,100-130`) and a centralized PHANTOM API exists. The inspected tabs do not evidence a dedicated Society Payments operator surface. Solo PHANTOM use is structurally possible at payment authorization level; usability/operational readiness is not demonstrated.

## Reviewer endpoint reachability (specific answer)

`POST /api/society-payments/direct-submissions/:id/review` is registered at `routes.ts:347-350`; `withActor` requires a valid current member/student identity (`routes.ts:99-109`; `service.ts:155-187`). The workflow then checks exact-scope `payments.direct.review` permission (`workflow.ts:765-776`).

- **PHANTOM:** can reach this reviewer action in any valid payment scope because `authorizePaymentScope` returns for active PHANTOM before checking a scoped grant (`service.ts:409-432`), and a PHANTOM who is not the payer passes the independent-review rule.
- **Ordinary member reviewer:** can reach it only with an active `payments.direct.review` grant for that exact class/group/activity-group scope. PHANTOM creates the grant; granting is PHANTOM-only and those are the only delegable scope kinds (`service.ts:434-450`).
- **Ordinary admin:** the application does not branch on generic `user.role='admin'` to grant payment review. An admin who is not PHANTOM needs the same explicit active payment permission; the admin role by itself is insufficient.
- **CGM student:** cannot review; after scope authorization, `workflow.ts:776` requires actor kind `member`.
- **Self-review:** payer is denied (`workflow.ts:767-775` and the SQL trigger at `triggers.ts:263-280`).

These are source-path conclusions, not proof of actual deployed role assignments or live reachability.

## Delegates

- Payment permission grant/revoke is PHANTOM-only (`service.ts:434-519`). Permissions are stored per exact scope; only a subset is grantable, on class/group/activity-group scopes. Receiving account management and refund approval are not grantable. This supports optional scoped helpers, not delegates as a prerequisite.
- Authority design constraints remain: PHANTOM can appoint/revoke scoped helpers and override ordinary admin workflows; delegates do not become co-equal authority. No actual delegate appointments, revocation exercise or production assignment was observed.

## Non-overridable controls and proof boundaries

PHANTOM’s broad authorization bypass must not imply authority to mint facts or alter final money evidence. In current code, however, the direct review action accepts reviewer-supplied amount, currency, reference and “review source” strings, then creates confirmed canonical payment/allocation (`workflow.ts:784-856`). This is human review attestation, not independently authenticated bank/Mobile Money proof. Therefore repository behavior does **not** yet meet the R3.5.6 requirement that PHANTOM cannot create source truth or bypass the proof-gated ledger transition. Any PHANTOM can perform this reviewer action if not the payer, under current application logic.

Gateway/provider operations are centrally denied (`provider-policy.ts:26-35`); gateway request/attempt is separately refused (`workflow.ts:212-214`; `routes.ts:368-372`); production provider registry is empty (`routes.ts:150-153`). PHANTOM does not override these gates through normal code. This is the correct fail-closed intent, but no deployed-code verification or independent database boundary is established.

## Security observations

1. **Central vs independently appointed authority:** code recognizes the PHANTOM role, but role metadata in shared app D1 is not a formal mandate or an independently rooted authority identity.
2. **Override policy:** application-level PHANTOM bypass is broad and covers all scopes (`service.ts:419`); that is aligned with central intervention target, but needs a signed mandate, purpose limitation, complete durable audit, and protected financial non-overrides.
3. **Evidence source:** reviewer-entered facts can satisfy code checks. The UI may guide the operator to consult records, but UI language does not authenticate the origin of those records.
4. **Audit boundary:** payment audit is intended append-only and redacts selected field names; app D1 administrators may remain able to modify schema/data. Independent retention and access evidence are absent.
5. **Availability and solo operation:** PHANTOM-only operation is not blocked by an obligatory delegate in the inspected permission model. No degraded-mode, key loss, compromise or succession exercise was performed.

## Verdict

**PHANTOM role/control implementation: PARTIALLY PRESENT IN SOURCE, NOT QUALIFIED.** The central-permission model and optional scoped delegation are visible. The source does not prove a formal appointment, production identity security or audit independence. Human finality in direct payment is incompatible with the stated mandatory Settlement Authority proof boundary. Preserve broad governance authority but prohibit it from forging provider/institution evidence, asserting independent facts, bypassing verified proof, rewriting historical financial records, or self-certifying restore. PHANTOM may operate IOA administration only when the genuine Society mandate, D-01 source-of-truth decision and a qualified purpose-limited signing mechanism authorize it; session authority alone creates neither source truth nor payment evidence.
