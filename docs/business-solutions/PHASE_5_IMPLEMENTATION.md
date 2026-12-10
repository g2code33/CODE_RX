# Phase 5 — The customer selection experience

**Scope:** a Quick Selection panel available from every catalogue and product page,
and a six-step Business Setup Studio. Together they let a customer assemble a
business setup, leave, come back, and ask for one written quotation.

**Not in scope, and not built:** checkout, payment, orders, stock reservation.
The model remains enquiry → quotation → confirm → fulfil, and there is no payment
field anywhere in this phase's code.

**Status:** complete, tested, **not pushed, not tagged, not released, not deployed.**
Awaiting approval before Phase 6.

---

## 1. The one decision that shapes everything else

The brief asks for a selection that survives a reload, survives a second device,
and never becomes a stale price list. Those pull against each other: to restore a
selection you must store it, and the moment you store a price you have committed a
number that a person may later change.

So the stored selection is **price-free by construction**, not by discipline:

```ts
// src/lib/business/selection.ts
export const toStorableSelection = (state: SelectionState) => ({
  version: DRAFT_VERSION,
  lines: state.lines.map((line) => ({
    publicId: line.publicId,
    kind: line.kind,
    name: line.name,
    quantity: line.quantity,
    choices: line.choices,
    note: line.note,
    businessType: line.businessType,
    addedAt: line.addedAt,
  })),
  ...
});
```

It is an allow-list, not a spread. A field added to `SelectionLine` in a future
phase does not reach storage until someone writes it here, and a test asserts the
exact key set:

```
['addedAt', 'businessType', 'choices', 'kind', 'name', 'note', 'publicId', 'quantity']
```

Prices are then *read at render time* from the live catalogue — the only place a
confirmed price exists — by `useCataloguePrices`. An item whose price the server
stops sending stops showing a price on the next fetch, with no invalidation logic
to get wrong.

### The consequence for the subtotal

The panel shows **"Confirmed prices subtotal"**, never "total". When no item has a
confirmed price — which is the entire seeded catalogue today, 0 of 45 — it says so
and shows GHS 0.00 as a stated absence, not as a bargain:

> No item in this selection has a confirmed public price yet, so the subtotal is
> GHS 0.00. Every price will be confirmed in writing in your quotation. This is not
> a total, and it is not a quotation.

Once one price *is* confirmed, items without one are excluded and the panel says
how many and why. Exactly one of those two messages renders — an earlier draft
rendered both, which read as two problems rather than one fact. Caught by the
Phase 5 browser check, not by review.

---

## 2. Recommendation is not compatibility — enforced in the type

This is the failure the brief is most careful about. It is prevented structurally:
`Recommendation.compatibleWith` is typed `null`, so no code path can set it to a
compatibility answer, and the Studio reads compatibility from a *separate* server
call.

```ts
export interface Recommendation {
  product: PublicProduct;
  reasons: RecommendationReason[];
  /** Always null here: compatibility is decided by the server, per pair. */
  compatibleWith: null;
}
```

Three states, never collapsed:

| State | Where it comes from | What the customer reads |
|---|---|---|
| Recommendations | Verified segment → category relationships | "A category a pharmacy typically draws on" |
| Compatibility | `business_compatibility_rules`, per pair, with a basis | "Confirmed compatible — verified against the supplied pairing" |
| Nothing known | No rule exists | "Not yet verified" + caveat |

### Grounding was wrong once, and that is worth recording

The first draft of `recommend.ts` carried its own copy of the segment→category
table. It had already drifted from the verified data in `src/data/business.ts`:

| Segment | Verified (`BUSINESS_SEGMENTS`) | My hand-written copy |
|---|---|---|
| retail | software, pos, printers, support | also claimed **computers** |
| startups | software, computers, networking, support | **lost computers** |
| restaurants | software, pos, printers, support | also claimed **networking** |
| supermarkets | software, pos, printers, networking, support | **lost networking** |

Nothing would have failed. The Studio would simply have recommended the wrong
things for four of the ten business types, in a way no test covered and no human
would have audited.

The fix was not to correct the table — it was to **delete it** and import the
verified one:

```ts
import { BUSINESS_SEGMENTS } from '../../data/business';
```

The Studio's type labels and blurbs are derived from the same table, so the
"Pharmacy" card in step 1 describes a pharmacy using the sentence the division
already publishes, not prose invented for the occasion. A test asserts the two
stay identical, but the real protection is that there is only one copy.

Vocabulary note: the booklet's `support` maps to the catalogue's `services` (seeded
as `professional-services`). That alias is the single line of translation in the
module.

---

## 3. Quick Selection panel

`src/components/Business/BusinessSelectionPanel.tsx`, mounted once in the shell so a
customer can never meet two lists that disagree.

**Reachable from everywhere.** A floating trigger in `BusinessShell`, present on
every page except the Studio (which has its own summary column). Adding from a
catalogue card or a product page confirms in place and does **not** throw the panel
over the grid — adding three items should not mean dismissing three sheets.

**What it does:** change quantities (stepper, named per item for screen readers),
remove, per-item notes, an overall note, confirmed-price subtotal, excluded items,
continue exploring, and exactly one forward action — *Start a quotation request*.

**What it never does:** say cart, basket or checkout; collect payment details;
create an order. A test strips comments and asserts the visible copy contains none
of that vocabulary, and that "no payment step" is stated on the panel itself.

**Accessibility:** labelled landmark, focus moves in on open and is restored on
close, Escape closes, a Tab trap while it is modal on narrow screens (none on wide
screens, where it is a companion column), scrim hidden from assistive technology,
`aria-live` on the quantity, and `prefers-reduced-motion` honoured by removing the
movement rather than shortening it.

---

## 4. Setup Studio

`src/components/Business/BusinessSetupStudio.tsx`, at `/business/setup` — which was
a "planned" placeholder in Phase 4 and no longer is.

Six steps: **type → requirements → choose → configure → review → save/request.**

- **Step 1** is the only required answer, because it is the only one that changes
  what is recommended. Continue is disabled until it is given, and the button says
  *why* rather than sitting grey.
- **Step 2** asks four questions, each with a stated reason, and every one is
  skippable: *"Skip any you would rather answer with us."*
- **Step 3** lists recommendations grouped in planning order (software → POS →
  computers → printers → networking → services), with the disclaimer in place.
  Packages are shown **separately and last**, labelled *"Proposed contents; terms to
  be confirmed"* — the booklet marks their contents proposed, so they are a plan,
  not a recommendation.
- **Step 4** is where quantities, notes, removal and compatibility appear.
  Compatibility is fetched from the server as pairs against the first non-service
  line — never inferred from category, never transitively.
- **Step 5** reviews the setup: what the customer told us, every line with its
  confirmed price or "Price on request", how many pairings need verification, and
  what is still missing.
- **Step 6** offers saving and a quotation request, and states twice that neither
  submits nor orders anything.

**Backwards revisable.** Every earlier step is clickable, and the Studio remembers a
restored business type so a returning customer does not re-answer step 1.

**Readiness copy names the gap:** *"still needed: business type, at least one
product, how many counters"* — never "please fill all fields".

---

## 5. Persistence

### Guest (the default, and it needs no account)

`src/lib/business/draft.ts`: 400 ms debounce, versioned key
`crx.business.draft.v1`, forced flush before the page is hidden, and a version
mismatch discards cleanly rather than half-reading an old shape.

Two failure paths, both deliberate:

- **Unreadable draft** — set aside under a `setaside.` key rather than deleted. A
  customer should not lose a selection to a parse error.
- **Quota exceeded** — recovers by reclaiming the module's *own* set-aside keys,
  and if that fails says so plainly in the panel rather than pretending to save.

### Signed-in (optional, never forced)

Three routes under `/api/business/me/selection` (`GET`/`PUT`/`DELETE`), all
`requireAuth`, all binding `user_id` from `actorFromContext` — never from the body.
A body carrying `price`/`unitPrice`/`total` is rejected `400`: *"A saved selection
cannot contain prices."*

The panel hides the cross-device controls entirely when signed out. There is no
"sign in to continue", no nag, and no second identity system — the existing CodeRx
token is used as-is.

### Merge, and the rule that makes it honest

`mergeSelections` combines rather than replaces:

- quantities combine by **`max`** — symmetric, never summed, so the result does not
  depend on which device merged
- union of lines, no duplicate `publicId`
- notes concatenate; identical notes de-duplicated
- disagreeing choices produce a `MergeConflict` carrying **both** values, with the
  guest value held provisionally until the customer decides

`clean` means *nothing needs a human's decision*. An earlier definition counted
one-sided lines as conflicts, which made an all-additive merge report unclean; that
was wrong and the definition was fixed, not the test.

A quantity difference **is** reported as a decision (`"3"` vs `"5"`), because taking
`max` is a choice the customer did not make and should be able to undo.

---

## 6. Testing

| Suite | Result |
|---|---|
| `business-selection-tests.mjs` | **106 / 0** |
| `business-studio-tests.mjs` (new) | **128 / 0** |
| `business-selection-check.mjs` (new, real bundle in jsdom) | **87 / 0** |
| `business-compat-tests.mjs` | 63 / 0 |
| `business-price-gate-tests.mjs` | 17 / 0 |
| `business-catalogue-check.mjs` | 78 / 0 |
| `cgm-tests` / `cgm-ui-tests` | 1186 / 0 · 552 / 0 |
| `client-portal-tests` / `-ui-tests` | 1622 / 0 · 698 / 0 |
| `founders-tests` / `-ui-tests` | 97 / 0 · 115 / 0 |
| `sampling-tests` / `-ui-tests` | 157 / 0 · 111 / 0 |
| `login-journey-check` | 133 / 0 |
| `schema-resilience-tests` | 14 / 0 |
| `login-schema-repair-tests` | 16 / 0 |
| `raw-delivery-tests` | all pass |
| `client-panel-dom-check` | 56 / 6 — **pre-existing** |

**On the 6 failures in `client-panel-dom-check`:** verified against a clean worktree
at base `be978e3` and the count is identical (56/6) there. They concern client
document signatures and the PHANTOM hand-off, nothing in this division. Recorded
rather than fixed, because fixing them is unrelated cleanup and this phase is
additive only.

**Phase 4 checks updated, not deleted.** Four assertions in
`business-catalogue-check.mjs` encoded the Phase 4 placeholder — *"no card offers
Add to selection"*, *"…and disabled"*, *"…via aria-describedby"*, *"the explanation
says when it arrives"*. Phase 5 makes all four false by design, so they were
rewritten to assert the new truth (a working, per-item-labelled control; no cart
vocabulary; "nothing is ordered / no payment step"). The suite grew 77 → 78.

### What jsdom cannot answer

The panel width at 390 px, the Studio's three-column breakpoint, touch-target sizes
and horizontal overflow are printed as **SKIP** with the reason. jsdom has no layout
engine; claiming those pass would be a lie.

### Gates

- `npx tsc --noEmit` — **clean**
- `npx tsc -p tsconfig.functions.json` — **191**, the unchanged baseline
- `npm run build` — succeeds
- Budget, measured against a base build of `be978e3`: **JS +34.0 KB gzip of 60**,
  **CSS +6.3 KB gzip of 15**

---

## 7. Decisions taken, and what was refused

| Decision | Why |
|---|---|
| A panel, not a page | Selecting happens *while* browsing; leaving the catalogue loses the thread |
| Adding from a card does not open the panel | Three adds should not cost three dismissals |
| One `SelectionProvider` in the shell | Two lists that can disagree is the bug worth designing out |
| Prices read live, never stored | A stored price is a stale claim a person may have changed |
| Recommendations built from the imported segment table | A second copy had already drifted across four sectors |
| Packages shown last, as proposals | The booklet marks their contents proposed; a recommendation would upgrade that |
| Account sync hidden when signed out | Optional means optional; no prompt, no nag |
| `max`, not sum, on merge | Symmetric and reversible; the customer is told which two numbers were chosen between |

**Refused:** a cart or checkout of any kind · a payment field · storing a price ·
inferring compatibility from a category or a recommendation · inventing packages,
specs or prices · a second identity system · a second admin interface · forcing
account creation · rewriting any working component.

---

## 8. Known limits, stated plainly

- **`business_configuration_steps` is not yet used by the Studio.** The tables exist
  (created inert in Phase 4) and the choices model stores arbitrary
  `key → value` per line, but no read route exposes the step definitions, so this
  phase's configuration UI is quantity, note and compatibility rather than a generic
  option renderer. Building the generic renderer needs an admin authoring surface
  that does not exist yet; rendering empty steps would be worse than not rendering
  them. This is the honest gap in Phase 5 and it is called out rather than papered
  over.
- **Quotation submission is Phase 6.** The panel's forward action points at
  `/business/quotations#request`, which is still the planned screen; the Studio says
  so in as many words rather than offering a button that fails.
- **No confirmed prices exist in the catalogue** (0 of 45), so the priced paths —
  confirmed subtotal, per-item exclusion — are covered by unit and copy tests but
  have not been seen with real money in them.
- **Real-device visual pass outstanding:** 390 px layout, the 1180 px Studio
  breakpoint and touch targets are unverified by any engine available here.

---

**Phase 5 stops here.** Nothing pushed, tagged, released or deployed. Awaiting
approval before Phase 6.
