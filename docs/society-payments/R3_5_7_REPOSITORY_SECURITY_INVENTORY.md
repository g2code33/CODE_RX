# R3.5.7 — Repository Security Inventory

**Assessment mode:** read-only source/configuration/document review and safe local checks only. **No implementation or production qualification is asserted.**

## Scope and repository basis

The inspected checkout is branch `arena/b3cd58be-code-rx`, initially at `12e233c672763bb04e3773b0aa0e3d73b5690aef`. At assessment start, the working tree already contained 28 modified tracked paths, zero staged paths, and 116 untracked files (23 grouped untracked status entries). This R3.5.7 work began with all nine authorized output paths absent. Those pre-existing changes are not treated as assessment edits or independent evidence.

The active implementation is present as untracked source in this checkout. Its presence proves repository content only; it does not prove that these files are deployed, that production schema is current, that controls are installed, or that the claimed paths have passed tests.

## Inspected assets and trust boundaries

| Area | Repository evidence | Boundary / observation |
|---|---|---|
| API registration | `functions/[[path]].ts:1181-1190` registers `registerSocietyPaymentRoutes(app)`; `functions/lib/society-payments/routes.ts:155-417` declares payment routes. | Routes share the application Worker and its `Env.DB` / `Env.BUCKET`; no independent Settlement Authority route/service deployment was found in the inspected payment source/config. |
| Identity | `functions/lib/society-payments/service.ts:155-187` resolves member or CGM student sessions; lines 193-204 gate PHANTOM-only operations. | Fresh identity lookup is used; all identities and payment state still resolve through the app's existing database/session trust domains. |
| Scope and permissions | `service.ts:206-219,409-480`; `schema.ts:66-102,156-190`; `workflow.ts:178-321`. | PHANTOM bypasses scope grants; delegable permission checks are explicit and restricted to class/group/activity-group scopes. App-level guards and D1 invariants coexist. |
| Receiving accounts and profiles | `workflow.ts:555-625`; `profiles.ts:60-310`; `account-crypto.ts`; `secret-bindings.ts:1-126`. | Identifiers use encryption and versioned references; profile/config lifecycle is represented in the same application D1. No active production provider adapter is registered. |
| Direct payment/evidence | `workflow.ts:627-701,748-866`; `evidence.ts:31-138`; `routes.ts:320-365,397-412`. | Upload validation and access controls exist. Human review values are submitted via the same application API; they do not cryptographically establish institution-origin evidence. |
| Provider and refund workflows | `provider.ts:81-170`; `provider-policy.ts:1-35`; `provider-workflow.ts:65-73,82-127`; `routes.ts:368-395`. | All provider operations are centrally rejected by `assertProviderOperationAllowed`; the registered production registry is empty. The mock adapter is explicitly synthetic. |
| Payment schema and triggers | `schema.ts:16-18,919-1018`; `triggers.ts:22-...`; `service.ts:117-153`. | Readiness checks names and byte-normalized definitions for required tables, indexes, triggers and schema version. This is useful in-application fail-closed logic, not a barrier to a same-binding actor capable of DDL or deployment. |
| Audit and idempotency | `service.ts:654-702,704-824`; trigger definitions in `triggers.ts:1187-1196`. | Application audit redacts selected field names and writes append-only records; DB triggers protect ordinary DML, but the shared D1 administration boundary is unresolved. |
| Configuration | `wrangler.toml:4-19,21-53`; `functions/env.d.ts:4-39`; `.github/workflows/deploy.yml`. | One Worker entrypoint, one D1 binding and one R2 bucket appear in repository configuration. Runtime secrets are typed/configured as bindings; no credentials were read. |
| CI and test inventory | `package.json` scripts; `.github/workflows/deploy.yml`. | CI lists typecheck, selected existing test suites, build, browser journeys and a main-branch deploy stage. It does not run `test:society-payments` or the Paystack contract/signature tests in the inspected workflow. CI configuration is not a successful run. |
| PHANTOM interface | `src/components/PhantomControlCenter.tsx:16-20,100-130` and PHANTOM API handlers in `functions/[[path]].ts` (e.g. 1549 onward). | PHANTOM has extensive administrative UI/API authority. The payment UI itself was not found in the inspected control-center tab set; payment routes still provide PHANTOM administrative capabilities. |
| Governance evidence | `docs/society-payments/MILESTONE_1_GOVERNANCE_AND_ARCHITECTURE.md`; Milestones 3, 3D, 4 and R3.4B.2; R3.5.1–R3.5.6 files. | Documents contain requirements and design/test claims. They are not, by themselves, evidence of institution appointments, deployment configuration, current production state or independent review. |

## Configuration and test results

- `wrangler.toml` binds `DB` and `BUCKET`; the repository does not show an isolated canonical ledger DB or independently deployed settlement service.
- `Env` defines Society payment account-key, provider-secret, restore-epoch and clearance variables, but presence in an interface does not establish configured secrets or a functioning external verifier.
- `node --experimental-sqlite scripts/society-payment-tests.mjs` completed: **145 Society payment-domain assertions passed** in an isolated local SQLite/D1 shim. This includes a reviewer HTTP path and direct SQL sequence that inserts a matching manual review attestation, confirms a payment and allocates it. Temporary `esbuild@0.28.2` and `hono@4.13.1` were installed under `/tmp` and symlinked only for the run; the temporary link and packages were removed afterward. No project manifest or lockfile changed.
- `node --experimental-sqlite scripts/paystack-signature-tests.mjs` completed: **21 focused signature test groups passed** using synthetic vectors. Temporary `esbuild@0.28.2` was removed after the run. This is not provider verification.
- `node scripts/paystack-webhook-contract-tests.mjs` completed: **49 focused fixture/contract assertions passed**. Local contract coverage only; no live webhook route or provider call.
- `npm run typecheck` was attempted and **could not start**: `tsc` was not installed (`sh: 1: tsc not found`).
- No live/production D1 query, Cloudflare account inspection, provider/institution call, or restore exercise was performed; the local SQLite shim does not qualify Cloudflare D1.

## Important exclusions

No live/provider HTTP call, account/credential access, production/shared database query, schema install, mutation, D1/D1-compatible integration test, Cloudflare account inspection, deployment, migration, source edit or external service interaction was performed. File line references identify source under review; source assertions are not independent proof.
