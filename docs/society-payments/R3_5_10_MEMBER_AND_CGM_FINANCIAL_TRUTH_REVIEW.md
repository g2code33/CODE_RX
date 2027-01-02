# R3.5.10 — Member and CGM Financial Truth Review

## Verdict

Member-facing financial truth is **NOT QUALIFIED**. Local Society Payment source can project application `confirmed` and allocation rows as paid, generate receipt-eligible output and reduce displayed balance, where those rows derive from the same app writer and not an independently authenticated institution source. No member/student, production UI, actual payment, account, report or CGM balance was accessed.

## Source and display concerns

Direct review code accepts reviewer-entered assertion values; downstream status/allocation feeds receipt and balance. A claim, submitted evidence, reviewer opinion, provider-captured status, institution-reported receipt, bank settlement, refund and final allocation are different states and must not collapse into “paid.” The current product screenshots are of CGM collections and expose apparent names/IDs; they do not show actual financial truth but pose separate privacy uncertainty. The tracked diff also adds shared CGM workspace routes and UI; no runtime behavior was tested.

## Required vocabulary and UX safeguards

Use explicit states such as `claim submitted`, `evidence pending`, `source verification pending`, `payment observed`, `settlement confirmed by source`, `allocated`, `refund pending`, `refund confirmed by source`, `outcome unknown`, `disputed`. Only SA-backed source proof may render paid/receipt/balance finality. Never represent a receipt of user-uploaded evidence as receipt of money. Clearly expose source and timestamp, uncertainty, dispute channel and duplicate-payment guidance. Avoid punitive access denial based solely on app projection. Keep CGM non-financial activity separate unless a qualified signed projection is deliberately specified.

## Acceptance criteria

API schema and UI state tests for every transition; no claim/review/attachment alone changes paid balance; no receipt or success notification before authorized source proof; refund and reversal links; stale/revoked/unknown states; member dispute and privacy-safe support; accessible language and local currency; projection freshness and signed origin; no personal data leakage in fixtures/screenshots. Require product, finance, privacy, accessibility and independent security review. None was executed. Member/CGM actual impact remains UNKNOWN; M-05/M-07 roadmap concerns and NF-01 remain open.
