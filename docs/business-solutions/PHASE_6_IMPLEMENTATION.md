# Phase 6 — Request, quotation, acceptance

**Scope:** the second half of the journey —

```
Discover → Explore → Select → Configure → Request Quotation → Formal Quotation → Confirm → Fulfil
                                          └──────────── Phase 6 ────────────┘
```

A customer who has assembled a selection asks for one written quotation without
creating an account. Staff triage the request, build a priced quotation, issue it,
and revise it into a new version when the customer wants a change. The customer
tracks the request with a reference and a one-time code, opens the document through
an unguessable link, and accepts or declines it.

**Not in scope, and not built:** checkout, online payment, orders, invoices,
stock reservation. `DEVELOPMENT ROADMAP` puts those in Phase 7+ and the brief
excludes them here. Acceptance records a decision and hands to an operational
workflow; it does not create a sale.

**Status:** complete, tested, **not pushed, not tagged, not released, not deployed.**
Awaiting approval before Phase 7.

---

## 1. The seven financial concepts, kept apart

The brief asks for seven distinct things and forbids collapsing them. They are
distinct in the schema, not only in prose:

| Concept | Where it lives | Can it be mistaken for revenue? |
|---|---|---|
| Enquiry | `business_requests` | No. Carries no price at all — see §4. |
| Quotation | `business_quotations` | No. A priced offer, `status` distinct from any sale. |
| Confirmed sale | **not modelled in Phase 6** | Not representable, by design. |
| Invoice | **no table exists** | A test asserts no `%invoice%` table exists. |
| Payment collected | **no table exists** | A test asserts no `%payment%` table exists. |
| Outstanding balance | **not modelled** | Cannot be computed from nothing. |
| Expense | **not modelled** | Out of Phase 6 scope. |

This is the cheapest possible enforcement: the concepts that must not be conflated
with revenue have no storage to be written into. `business_quotations.status` has no
value meaning "sold". An accepted quotation is `accepted`, and the request it belongs
to is `accepted`; the words "completed" and "revenue" appear nowhere in that path.

The acceptance response says so to the customer, in the API's own words:

> Your acceptance is recorded. Our team will contact you to confirm delivery and
> installation arrangements. No payment has been taken, and no invoice has been raised.

---

## 2. Money: integers, and a total the server always recomputes

Every money column in the Phase 6 DDL is `INTEGER` major-unit-minor — pesewas — and
there is no `REAL` anywhere in the schema, deliberately. `shared/business/money.ts`
performs all arithmetic with integer operations only; `formatMoney` divides by 100
once, for display.

The order of computation is fixed and is the one thing that must not be improvised:

```
subtotal   = Σ (qty × unitPriceMinor)        per line, integer
discount   = rate XOR fixed amount           never both
net        = subtotal − discount             discount may not exceed subtotal
taxable    = net + delivery + installation
tax        = round(taxable × rateBasisPoints / 10000)   exclusive
total      = taxable + tax                   (inclusive mode derives back instead)
```

**Never assume prices include tax.** `taxMode` is `null` unless stated, and then it
is `exclusive` or `inclusive` explicitly. **Never invent a rate.** `taxRateBasisPoints`
is `null` unless a staff member supplied one; a quotation with no tax configuration
totals its goods and states that no tax was applied.

**The client cannot assert an amount.** `assertNoClientTotals` refuses a payload
carrying a result — `totalMinor`, `subtotalMinor`, `netMinor`, `taxMinor`,
`lineTotalMinor`, or a nested `tax.amountMinor`. It is a 400, not a silent override:
a client whose total is ignored believes it is authoritative.

### The guard was wrong twice, in opposite directions

Worth recording, because both were invisible to unit tests and both were found by
running the flow:

1. The first key list included `tax`, so **every quotation with a tax rate was
   rejected**. A rate is an input a staff member typed; refusing it makes configurable
   tax impossible.
2. The second included `discountMinor`, so **every discounted quotation was rejected**.

The line is: a `*Minor` the server can derive from other fields is a *result*; a rate,
a flag or a free-standing charge (`unitPriceMinor`, `deliveryMinor`, `installationMinor`,
`discountMinor`, `tax.rateBasisPoints`) is an *input*. `RESULT_KEYS` now says exactly
that, and four tests pin both sides — including that a *nested* `taxMinor` is still
refused.

---

## 3. Schema changes

`functions/lib/business/schema.ts` holds `BUSINESS_SCHEMA`: **24 tables, 51
statements, idempotent** (`CREATE TABLE IF NOT EXISTS` throughout). New in Phase 6:

| Table | Purpose |
|---|---|
| `business_requests` | The enquiry. Customer details, snapshot, status. |
| `business_request_status_history` | Every transition: from, to, actor, reason, time. |
| `business_quotations` | One row **per version**, not per request. |
| `business_quotation_lines` | Line snapshot: description, qty, unit price, configuration. |
| `business_quotation_versions` | The immutable issued payload, as JSON. |
| `business_quote_tokens` | Hashed document tokens: expiring, usage-limited, revocable. |
| `business_quote_verifications` | One-time codes, stored as SHA-256 only. |
| `business_tracking_sessions` | Token earned by a verified customer, 45 min. |
| `business_rate_limits` | Durable throttles for guest-facing endpoints. |
| `business_staff_grants` | Capability rows, revoked rather than deleted. |
| `business_request_events` | The audit trail the customer may also see. |
| `business_sequences` | The atomic counter behind every reference. |

### Two schema bugs that only a live Worker could expose

**`business_sequences` was referenced but never declared.** The reference allocator
did `INSERT … ON CONFLICT DO UPDATE … RETURNING`, against a table that did not exist
in any DDL. Every submission 500'd on `no such table: business_sequences`. Fixed by
adding the table; the DDL now replays 51 statements with 0 failures in `node:sqlite`.

**`BUSINESS_SCHEMA` was never appended to the global `SCHEMA`.** `functions/lib/schema.ts`
ran its 139 statements and never ran the business ones. It appeared to work because
`ensureBusinessCatalogue` created the catalogue tables on the catalogue path — so
anything that touched a *non-catalogue* table first (submitting a request) hit a
missing table. `SYSTEM_ARCHITECTURE.md` §2 says one `ensureSchema` per cold start
creates the whole platform; the code now does. This also explains why the
`client-portal` table count was quietly measuring a database without business tables.

### Reference numbering

`REQ-BUSINESS-<year>-NNNN` and `QT-BUSINESS-<year>-NNNN`, allocated by the Phase 1
sanctioned mechanism: a single `INSERT … ON CONFLICT … DO UPDATE … RETURNING` on
`business_sequences (unit_id, kind, year)`. Never a read-then-increment. Verified
live with 12 concurrent submissions → 12 distinct, gap-free references.

---

## 4. Snapshot integrity

A request stores a `snapshot_json` at submission. It holds identifiers, names,
configurations, quantities, the customer's notes, and — **only where the catalogue
carries a confirmed price** — the confirmed price.

While the catalogue is unpriced, the snapshot contains **no `price` and no `total` key
anywhere**; each line carries `priceStatus: 'on_request'`. A test asserts the absence
by grepping the serialised snapshot, because the failure mode is a zero appearing
where a price should be.

Later catalogue edits cannot rewrite a submitted request: the request reads its own
snapshot, and an issued quotation reads its own frozen `business_quotation_versions`
payload. Both are copies, and copies are the point.

**Phone numbers are preserved as typed and also normalised.** A customer who writes
`053 734 5524` keeps that string in `whatsapp_number`, with `+233537345524` beside it
in `whatsapp_normalized`. Keeping only the normalised form would have thrown away what
the customer actually said.

---

## 5. Status workflow

Eight statuses, distinct from quotation status:

```
submitted → under_review → preparing_quotation → quotation_sent
        → awaiting_customer_response → accepted → completed
                                  ↘ declined ↗
```

Transitions are a finite enumerated table (`ALLOWED_TRANSITIONS` in
`shared/business/request-status.ts`), validated server-side against the same table the
customer's page uses, so the two cannot disagree. Every move writes a
`business_request_status_history` row (from, to, actor, label, reason) **and** an audit
row. An illegal jump — `preparing_quotation → accepted` — is refused with its own
sentence: *"A request cannot move from preparing quotation to accepted."*

Two distinctions are load-bearing:

- **`quotation_sent` ≠ `awaiting_customer_response`.** Sending a document and waiting
  for a reply are two facts with two timestamps. Collapsing them loses the one that
  matters when a customer says "I never got it".
- **`accepted` ≠ `completed`.** Acceptance is the customer's decision. Completion is
  the operational fact that the work was delivered.

Staff can move a request to `declined`, but they cannot accept on the customer's
behalf — `accepted` is reachable only through the customer's verified response path.

---

## 6. Quotation builder and versioning

`buildQuotation` (`functions/lib/business/quotation-builder.ts`) takes lines and
adjustments, computes every figure, and returns the full payload. It has no notion of
a client-supplied total.

### A revision is a new record — the one hard rule I broke first

The first implementation of `POST …/revise` **updated the issued row in place**: same
`public_id`, same reference, `version` bumped 1 → 2, figures replaced. It returned a
plausible version number and looked correct. It was the exact thing the brief forbids.

It was caught by an end-to-end probe, not by reading the code: the document token a
customer already held began serving the *revised* figures. A quotation that had been
sent at ₵10,350.00 started rendering ₵9,832.50 to anyone following the link they were
given.

The corrected behaviour, which is what the schema's own comment had described all
along:

1. A new row carries the new figures as version N+1, with **its own reference**
   (`reference` is `UNIQUE`, which is what makes "which document did the customer
   accept?" answerable).
2. The old row keeps its figures, its lines, its payload and its tokens.
3. The old row becomes `superseded` and points at its successor via `superseded_by_id`.
4. The old document **still renders**, with a red banner naming the version that
   replaced it — because the customer must be able to see what they were sent, and must
   not mistake it for current.

`LOCKED_QUOTATION_STATUSES` also changed: `issued` was in it, which made `canRevise`
reject the ordinary case of "the customer was sent a quote and asked for a change".
Freezing a document and forbidding revision are different things — the document is
frozen, and a revision produces a *new* one.

An **accepted** quotation cannot be revised at all. The customer agreed to a specific
document; rewriting it is not a revision, it is a different offer wearing the same
reference.

---

## 7. Endpoints

### Guest — no account at any point

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/business/requests` | Submit. Validates, snapshots, allocates a reference. |
| `POST` | `/api/business/requests/lookup` | Ask for a one-time code by reference. |
| `POST` | `/api/business/requests/verify` | Exchange a code for a tracking token. |
| `GET` | `/api/business/requests/track` | The tracked view. Token header or query. |
| `POST` | `/api/business/requests/respond` | Accept or decline the open quotation. |
| `GET` | `/api/business/quotes/:token` | The quotation, for the customer. |
| `GET` | `/api/business/documents/quotations/:token` | The printable document. |

### Staff — `requireAuth` + capability + audit

| Method | Path | Capability |
|---|---|---|
| `GET` | `/api/business/admin/requests` | `business.requests.view` |
| `GET` | `/api/business/admin/requests/:publicId` | `business.requests.view` |
| `POST` | `/api/business/admin/requests/:publicId/status` | `business.requests.triage` |
| `POST` | `/api/business/admin/quotations` | `business.quotes.create` |
| `GET` | `/api/business/admin/quotations/:publicId` | `business.quotes.view` *(new)* |
| `POST` | `/api/business/admin/quotations/:publicId/issue` | `business.quotes.issue` |
| `POST` | `/api/business/admin/quotations/:publicId/revise` | `business.quotes.create` |

`business.quotes.view` was added to the capability vocabulary during this phase: a
staff member who may read a quotation is not necessarily one who may create one, and
conflating them would have made review impossible without granting write access.

**A denied capability is `404`, never `403`.** A 403 confirms the unit or document
exists and that someone else may work on it. Verified live: no token → 401, forged
token → 401, insufficient capability → 404 `{"success":false,"error":"Not found"}`.

---

## 8. Customer tracking and its protections

**A reference alone reveals nothing.** `POST /lookup` returns the same sentence for a
real reference and an invented one:

> If that reference exists, we have sent a code to the contact number on the request.

A real reference additionally returns a masked hint (`••••••5524`), the channel, an
expiry, and an honest `delivered`/`deliveryNote` pair — see §10.

**The code.** Six digits, stored only as `sha256('code-rx:business:otp:v1:' + code)`,
ten-minute expiry, five attempts. It is never returned by any endpoint and cannot be
read back by staff. Verifying it mints a tracking token: 256 bits, hashed at rest,
45 minutes.

**Brute force and enumeration.** Two layers: a per-endpoint throttle in
`business_rate_limits` (durable, survives isolate restarts) and the per-code attempt
counter. The D1-backed throttle **fails open** if the table is unavailable — losing
the throttle should not take the business offline — while capabilities **fail closed**,
because a permission check that cannot run must not pass.

**Never a full contact detail in an unverified answer.** The lookup masks; the tracked
view masks; the email mask keeps the first letter and the domain (`a••@example.com`)
so a customer can recognise their own reference without the address being disclosed.

---

## 9. The document

`renderQuotationDocument` produces print-first HTML: A4 margins, no flex-only
structure, a page-break rule before the terms.

It carries the business identity from the verified source of truth
(`BUSINESS_IDENTITY`, drawn from `src/data/editorSchema.ts` — CodeRx, `053 734 5524`,
`coderxsociety@gmail.com`, not strings invented for the occasion), the customer
identity, reference, version, every line with its quantity and unit price, subtotal,
adjustments, tax with its label and rate, total, terms, validity, notes and
prepared-by.

Two things it always states:

- **"This is a quotation, not an invoice."** No payment is taken on the website, no
  payment details are collected, and accepting creates no invoice and no debt.
- **No payment instruction of any kind.** A test asserts the absence of *account
  number*, *pay now*, *bank transfer* and *mobile money*.

Headers on every document response:

```
content-security-policy: default-src 'none'; style-src 'unsafe-inline'; img-src 'none';
                         base-uri 'none'; form-action 'none'
cache-control:  private, no-store
x-robots-tag:   noindex, nofollow, noarchive
referrer-policy: no-referrer
x-content-type-options: nosniff
```

**No public predictable URLs.** The token is 256 bits of randomness, stored as a hash,
expiring at the earlier of the quotation's validity and 30 days, capped at 20 uses, and
revocable. A malformed or unknown token is a 404 that says "ask us for a new one" — it
never distinguishes "wrong token" from "no such quotation".

---

## 10. Delivery: what actually happens, and what does not

This is the one place where the implementation is narrower than the brief, and the
copy says so rather than pretending.

- **Email** reuses the existing `sendEmail` integration. Where it is configured, it
  works.
- **WhatsApp has no sender in this repository.** No WhatsApp Business API credential
  or client exists, and Phase 6 did not invent one. The lookup therefore returns
  `delivered: false` with `deliveryNote: 'whatsapp_requires_call'`, and the customer is
  told plainly:

  > Automated code delivery is not available right now. Call 053 734 5524 and we will
  > confirm your reference with you directly.

**An earlier version of this copy was a lie.** It said staff would "read you the code"
— but only the SHA-256 hash is stored, so nobody can read a code back. The corrected
sentence promises only what the system can do: confirm the reference. This is worth
recording because the failure mode is general — *do not promise a staff action the
system cannot perform.*

---

## 11. Security summary

| Control | Implementation |
|---|---|
| Server-side authorisation | Capability checked per route; UI never the only gate. |
| Denied capability | `404`, never `403` (no existence disclosure). |
| Client totals | Refused with 400, never trusted, never silently ignored. |
| Audit | Request access, quotation create/issue/revise, status transitions, acceptance, decline, document access. |
| Actor attribution | Every history row names the actor; customer decisions are `customer`, never `staff`. |
| Document tokens | 256-bit, hashed at rest, expiring, usage-capped, revocable. |
| Codes | SHA-256 only, 10 min, 5 attempts, throttled. |
| PII in responses | Masked until verified; masked in the tracked view too. |
| Document serving | `no-store`, strict CSP, `noindex`, `no-referrer`, `nosniff`. |

---

## 12. Testing

### Phase 6 suites

| Suite | Result |
|---|---|
| `scripts/business-quotation-tests.mjs` — Phase 6 foundations | **202 / 0** |
| `scripts/business-quotation-check.mjs` — the whole journey, live *(new)* | **99 / 0** |

The foundations suite covers money arithmetic, the totals guard on both sides of the
input/result line, transition legality, snapshot integrity, versioning rules, tax
modes, and reference parsing.

The journey suite drives a real Worker with a real database: submit → validate →
concurrent references → idempotent replay → triage → draft → issue → document →
lookup → code → track → accept; then a second request to exercise revise → v2 →
both documents → decline. It asserts on stored rows, not only responses, which is how
the in-place-revision bug became visible.

### Standing suites — all green

| Suite | Result |
|---|---|
| `cgm-tests` / `cgm-ui-tests` | 1186 / 0 · 552 / 0 |
| `client-portal-tests` / `-ui-tests` | 1622 / 0 · 698 / 0 |
| `founders-tests` / `-ui-tests` | 97 / 0 · 115 / 0 |
| `sampling-tests` / `-ui-tests` | 157 / 0 · 111 / 0 |
| `login-journey-check` | 133 / 0 |
| `schema-resilience-tests` | 14 / 0 |
| `login-schema-repair-tests` | 16 / 0 |
| `raw-delivery-tests` | all pass |
| `business-selection-tests` | 106 / 0 |
| `business-studio-tests` | 128 / 0 |
| `business-compat-tests` | 63 / 0 |
| `business-price-gate-tests` | 17 / 0 |
| `business-catalogue-check` | 78 / 0 |
| `business-selection-check` | 87 / 0 |

**Two assertions in `client-portal-tests` were updated, and it matters why.** They
assert exact table and index counts. Appending `BUSINESS_SCHEMA` to the global `SCHEMA`
made the 24 business tables visible to that suite for the first time — it had been
measuring a database that lacked them. The counts now derive the business tables and
indexes from the database rather than hardcoding a larger number, so the next module to
be registered does not silently break it.

`client-panel-dom-check` was **not** run as a gate: it is 56/6 at base `be978e3`, a
pre-existing condition recorded in Phase 5 and unrelated to this division.

### Typecheck and build

| Gate | Result |
|---|---|
| `npx tsc -p tsconfig.functions.json --noEmit` | **191** errors — the unchanged baseline (count `error TS`, not `error`) |
| `npx tsc -p tsconfig.json --noEmit` | **0** errors, with `shared` now included |
| `npm run build` | success — `dist/index.html` 2,166.97 kB / gzip 539.55 kB |

`tsconfig.json` now includes `shared`, which it did not before. The business modules
are used by both the browser bundle and the Worker, and a break in one that nothing
imported yet was invisible to `tsc`.

---

## 13. Decisions taken, and what was refused

**Taken.**

- Pure money, numbering, status and snapshot logic lives in `shared/business/` so the
  browser and the Worker cannot disagree about arithmetic.
- A quotation version is its own numbered document, with its own reference.
- A superseded version still renders, with a banner naming its successor.
- `accepted` is unreachable by staff.
- Capability denial is 404.
- The document is served from the frozen payload, never from live tables.
- D1 throttling fails open; capability checks fail closed.

**Refused.**

- Any checkout, payment, invoice or order concept.
- Any `REAL` column for money.
- A default tax rate, or a default tax mode.
- Trusting, or silently ignoring, a client-supplied total.
- Rewriting an issued quotation in place.
- A public, predictable document URL.
- Full contact details in an unverified response.
- Promising a WhatsApp delivery the system cannot perform.

---

## 14. Known limits, stated plainly

1. **No WhatsApp sender.** Automated code delivery over WhatsApp is not implemented;
   the customer is told to call, and the copy says so. Email works where configured.
2. **No delivery of the quotation itself.** The token exists and the document renders,
   but Phase 6 does not send the link — there is no WhatsApp channel to send it on, and
   wiring email to the issue path is a small follow-up rather than a hidden gap.
3. **Expiry sweeps are lazy.** An expired token or code is marked when it is next
   touched, not by a scheduled job. The behaviour is correct either way; the rows are
   tidied late.
4. **`business.quotes.view` grants are not seeded for anyone but PHANTOM.** There is one
   staff actor today. Grant management is Phase 7.
5. **The 191 pre-existing `tsc -p tsconfig.functions.json` errors remain**, unchanged
   by this phase and out of scope.
6. **`client-panel-dom-check` remains 56/6**, pre-existing at base and unrelated.
