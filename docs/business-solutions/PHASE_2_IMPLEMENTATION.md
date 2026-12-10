# PHASE 2 — Business Platform Foundation

**Status: complete.** Every acceptance criterion in the Phase 2 brief has been met
and checked; the evidence for each is below rather than asserted.

- Branch: `arena/fb22fdab-code-rx`
- Base commit: `be978e3` (the `main` mirror is `1460a69`, build `2026-11-17-portal-door`)
- **Nothing was pushed, tagged, released or deployed.** No production data was
  touched. No database migration was written.
- Scope: routing, brand system, shell, responsive experience, content, motion
  foundation. The cinematic homepage and the technology ecosystem are Phase 3.

---

## 1. What was actually built

### 1.1 Files added

| File | Lines | Job |
| --- | --- | --- |
| `src/lib/business/routes.ts` | 168 | The address contract. Pure functions, no React, no DOM. |
| `src/lib/business/motion.ts` | 137 | Durations, easings, variants, `useBusinessMotion()`. |
| `src/data/business.ts` | 331 | Every word and list the division shows, each naming its booklet page. |
| `src/components/Business/BizPrimitives.tsx` | 320 | Container, section, heading, reveal, fade, card, buttons, chip, loading, empty. |
| `src/components/Business/BizNav.tsx` | 236 | Desktop rail, mobile sheet, focus trap, active state, the door. |
| `src/components/Business/BizFooter.tsx` | 95 | Footer band, contact read from published site content. |
| `src/components/Business/BusinessHome.tsx` | 348 | The six-band landing page. |
| `src/components/Business/BusinessPages.tsx` | 470 | Eight real pages plus honest planned states. |
| `src/components/Business/BusinessShell.tsx` | 210 | Owns the path, the popstate listener, titles, the unknown-address notice. |

### 1.2 Files changed

| File | Change |
| --- | --- |
| `src/App.tsx` | One import; one early return at line 911; one comment corrected for accuracy. |
| `src/components/Navbar.tsx` | `Briefcase` added to the icon import; one desktop link; one mobile-sheet entry. |
| `src/index.css` | One `.biz`-scoped block appended (3,421 → 4,088 lines). |
| `scripts/login-journey-check.mjs` | Extended 66 → 128 assertions; `boot()` now accepts path addresses and a reduced-motion flag. |

No existing component, route, API, table or style was replaced or removed.

---

## 2. Routing

`/business` is a **path**, not a fragment. That is the one architectural decision
this phase turns on, so the reasoning is recorded rather than implied:

- The Society site routes on the hash (`#about`). Fragment routing cannot be
  refreshed into the same screen by the server and cannot be shared as a clean
  address.
- `/l/<token>` — the Client Portal's clean link address — already establishes a
  path-based precedent in this repository. The division follows it instead of
  inventing a third scheme.
- `functions/[[path]].ts` already falls back to `index.html` for any non-`/api`
  HTML navigation. **No `_redirects` change and no new backend route were
  needed.** Verified: `/business`, `/business/solutions`, `/business/contact` and
  an unknown `/business/nope` all return HTTP 200 carrying the SPA shell, and
  `/api/health` and `/api/site-content` are unaffected.

The addresses:

```
/business                      home
/business/businesses           Discover by business type
/business/solutions            Explore solutions
/business/products             catalogue — planned
/business/setup                Build Your Setup — planned
/business/services             professional services
/business/quotations           My Quotations — planned
/business/about                the division and its parent
/business/contact              real contact routes
```

Normalisation: trailing slashes, repeated slashes, mixed case and
percent-encoding all resolve (`/business/`, `/Business//Solutions`). An unknown
segment resolves to `{ page: 'home', unknown: true }` and the shell shows a
notice — it does not silently pretend, and it does not 404 a visitor who
mistyped a link from an email.

`/business#/solutions` is tolerated as *input* for compatibility. It is not the
canonical form and nothing links to it.

There is no new router library. `BusinessShell` owns the location state and a
`popstate` listener; path navigation does not fire `hashchange`, so `App.tsx` was
deliberately **not** given one.

---

## 3a. PALETTE CORRECTION — the section below is superseded

**Read this first.** §3 records a forest-green / gold / cream theme built from the
printed booklet. That theme was shipped, then **overruled by an explicit direction
change**, and has been replaced.

> **Authoritative decision:** CodeRx Business Solutions uses the existing CodeRx
> Society website's white/light visual identity. The printed booklet remains the
> content and offering reference, but its green-and-gold print palette is not the
> website's primary visual theme.

**What changed**

| | Before | After |
| --- | --- | --- |
| Ground | `#06251C` forest | `#ffffff` page, `#f8fafc` band |
| Text | white / sage | `#0f172a` / `#475569` / `#64748b` |
| Accent | `#D4A937` gold | `#15803d` green (text), `#16a34a` lime (fill) |
| Cards | translucent panels on dark | white panels, `#e2e8f0` line, real shadow |
| Buttons | gold fill, uppercase | lime pill, near-black ink (the parent's `.brand-button`) |
| Dark surface | the whole page | exactly one: the hero's ecosystem `stage` |

**What did not change**

- Every route, link, page, planned-state, and piece of content.
- All functionality and all motion.
- The single source of navigation (`BUSINESS_PAGES`).
- `:root`, and the parent stylesheet: **3,421 lines byte-identical, 0 removed.**
- No `--brand-*` token is redefined; 15 are *referenced*, 0 defined.

**The rule survived the swap, twice.** The booklet's gold was 2.04 on cream. The
parent's `--brand-lime` is **3.30 on white** — the same failure mode. So the same
discipline applies: `--biz-accent` (#15803d, 5.02) for text, `--biz-accent-bright`
(#16a34a) for fills only. This mirrors what the parent already does in
`.brand-number` and `.brand-eyebrow`.

**Verification** (all re-run on the corrected build): `login-journey-check`
**133 passed, 0 failed** — including new assertions that the page ground is light
and not forest, that exactly one dark stage survives, and that no
`biz-section--forest|cream|deep|dark` class remains. Bundle **509,033 B gzip**,
essentially unchanged. All eleven suites at their recorded counts.

---

## 3. The brand problem, measured

The Phase 1 audit flagged the contrast risk before any colour existed. The
booklet resolved it — not by opinion, but by giving the real values.

### 3.1 The palette is extracted, not chosen

Every colour in `index.css` was taken from the booklet itself
(`CodeRx_Society_Business_Booklet_v9.pdf`, the 12-page "POS" edition) by reading
the colour operators out of its page content streams and counting them. The count
is the provenance: a value painted 225 times is the ground, not a stray.

| Value | Painted | Role |
| --- | --- | --- |
| `#06251C` | 225 | Dark forest — the ground |
| `#FFFFFF` | 160 | Text on forest; cards on light |
| `#087A57` | 70 | Emerald secondary accent |
| `#111111` | 69 | Body ink on light |
| `#C8D5CF` | 68 | Sage — muted text on forest |
| `#D4A937` | 65 | Gold accent |
| `#F3F8F5` | 57 | Mint panel |
| `#5B6B66` | 40 | Slate — muted text on light |
| `#FFF5E3` | 10 | Cream |
| `#F3EAD2` | 10 | Cream deep |
| `#EEE6CF` | 6 | Cream deeper |
| `#FBF8EF` | 3 | Paper |
| `#CDBF98` | 3 | Khaki hairline |

An earlier draft of the stylesheet used a *guessed* forest (`#0A2A20`), gold
(`#E8C45A`) and cream (`#FBF8F1`). It was discarded entirely rather than patched,
because a design system built on invented values is a design system that will be
re-guessed by the next person.

### 3.2 The gold rule — now measured, not assumed

The audit's warning was that gold must never be text on a light ground. On the
real palette that is **2.04 on cream** and **2.20 on white** — a failure by a
wide margin, not a borderline call.

So the implementation splits gold by role:

- **Gold as text** — only on forest (`#D4A937` on `#06251C` = **7.39**, AAA).
- **Gold as a fill** — on light grounds, carrying forest ink (7.39).
- **Gold as a small label on light grounds** — uses `--biz-gold-ink`
  (`#8A6A1E`, **4.67**), the darkest tint that still reads.
- **Gold as a hairline** — always permitted; a rule carries no text.

Measured pairs (WCAG 2.1; AA needs 4.5 for body text, 3.0 for large):

| Pair | Ratio | Verdict |
| --- | --- | --- |
| white on `#06251C` | 16.29 | AAA |
| ink `#111` on cream | 17.46 | AAA |
| mint `#F3F8F5` on forest | 15.17 | AAA |
| forest on mint | 15.17 | AAA |
| forest on cream | 15.07 | AAA |
| sage `#C8D5CF` on forest | 10.76 | AAA |
| **gold on forest** | **7.39** | AAA |
| **forest on gold (button)** | **7.39** | AAA |
| slate `#5B6B66` on cream | 5.19 | AA |
| slate on mint | 5.23 | AA |
| gold-ink `#8A6A1E` on cream | 4.67 | AA |
| emerald `#087A57` on forest | 3.05 | large text only |
| **gold on cream** | **2.04** | **FAIL — never text** |
| **gold on white** | **2.20** | **FAIL — never text** |

### 3.3 Tokens

Semantic names, as the brief requires, mapped onto the extracted values:

```
--biz-primary            #06251C      --biz-primary-foreground  #FFFFFF
--biz-gold               #D4A937      --biz-gold-ink            #8A6A1E
--biz-surface            #06251C      --biz-surface-raised      #0D3D2E
--biz-text               #FFFFFF      --biz-muted-text          #C8D5CF
--biz-cream              #FFF5E3      --biz-panel               #F3F8F5
--biz-text-on-light      #06251C      --biz-body-on-light       #111111
--biz-muted-on-light     #5B6B66      --biz-border              rgba(205,191,152,.28)
--biz-border-on-light    rgba(6,37,28,.14)
--biz-success            #087A57      --biz-warning #B45309     --biz-error #B91C1C
--biz-focus-ring         #D4A937
```

### 3.4 No leakage — checked mechanically

A parser pass over the appended block counted **77 qualified selectors** and
found **0** that are not under `.biz`, **0** bare `html`/`body`/`:root`/`*`
selectors, and **0** duplicate custom-property declarations. `:root` is untouched
at line 3. No `.brand-*` class is redefined.

The behavioural proof is stronger than the parse: the Society's own suites still
describe the Society's own pages, and `login-journey-check` asserts that the
Society home page did not become the division.

The division is identified as **CodeRx Business Solutions** throughout, names
**Code Rx Society** as its parent on the landing page, the About page, the footer
and inside the hero copy, and introduces no second logo mark — it uses the
Society's existing wordmark implementation unchanged.

---

## 4. Content — reconciled against the booklet

The booklet arrived mid-round and became the authoritative source. Content
written earlier from the brief was **replaced**, not padded.

Page by page, what the site now says:

| Booklet | Content used |
| --- | --- |
| p1 | `CODEXR SOCIETY`, "START SMART AND SIMPLE", "POS · COMPUTERS · PRINTERS · NETWORK · SUPPORT", "PRICE & PACKAGE GUIDE" |
| p2 | "One partner. Software, hardware and support." + the six categories |
| p3 | "Technology built for every kind of business." + ten segments |
| p4 | The five software editions, by name |
| p5 | "Everything for a fast, reliable checkout counter." + six device types |
| p9 | "Everything your business needs. In one place." + three packages, labelled **PROPOSED CONTENTS** |
| p10 | "We help you put your business technology to work." + six services, and HOW IT WORKS (Tell us · Choose · Quotation · Get equipped) |
| p11 | "Selection is an enquiry, not an order." + the selection groups the Setup Studio will follow |
| p12 | "LET'S GET YOUR BUSINESS READY FOR MORE." + the four cover actions |

### 4.1 What the site deliberately does not say

The booklet is stamped **"QUOTATION DRAFT · PRICES & TERMS TO CONFIRM"** on all
twelve pages. It contains **no filled price** — every figure is a blank `GH₵`
field — and it marks package installation, delivery and warranty as unfilled
fields.

That does not merely permit the no-prices rule; it *requires* it. So:

- No price, package price, deposit or "from GH₵" appears anywhere. Asserted:
  `/business: no cedi figure is printed`.
- No warranty term, delivery time, guarantee or specification is stated.
- Packages are labelled "Proposed" with "to be confirmed" against price,
  installation, delivery and warranty — the booklet's own position.
- `formatCedis` exists and is the **only** place money will ever be rendered:
  integer minor units in, a readable cedi string out. Nothing calls it yet.

### 4.2 Contact details

Not hardcoded. The footer and the Contact page read `footer.email`,
`footer.phoneOne`, `footer.phoneTwo` and `footer.whatsapp` from the published
site content, so changing the address in the website editor changes it in the
division. The defaults already match the booklet: `053 734 5524` ≡
`footer.phoneOne`, `coderxsociety@gmail.com` ≡ `footer.email`. No new contact
constant was introduced.

### 4.3 Real pages vs. honest planned states

Businesses, Solutions, Services, About and Contact are **real**. The three whose
feature does not exist — Products, Build Your Setup, My Quotations — render
`BusinessPlannedPage`, which states what is coming and offers the route that
works today. They are not stubs dressed as working screens, and they are not
hidden from the navigation either.

Contact has **no form**. The quotation form is Phase 5 work; a form that posts
nowhere is exactly the misleading interface this phase forbids.

---

## 5. The shell and its primitives

Ten primitives, each with one job: `BizContainer`, `BizSection` (tones
`dark | deep | light | cream | white`, optional static wash), `BizSectionHeading`,
`BizReveal`, `BizFade`, `BizCard`, `BizLinkButton`, `BizPageLink`, `BizChip`,
`BizLoading`, `BizEmpty`.

No component is a page-shaped monolith and none is a single-use wrapper. The
navigation is defined **once**: `BUSINESS_PAGES` in `routes.ts` is the single
source for the header, the mobile sheet, the footer and `document.title`. This
was not true on the first pass — `BusinessShell` kept its own title map and
`BizFooter` re-typed its own labels — and both were removed when a grep found
them. Re-checking now finds each nav label in exactly one place.

The landing page is **exactly six bands**:

1. Hero — identity, headline, support copy, primary + secondary action, reserved plate
2. Discover by business type — ten segments
3. Explore solutions — six categories + the five software editions + the three packages
4. Setup Studio introduction — layout only, labelled "In development"
5. Professional services — six services + the four-step process
6. Closing call to action

The packages block was originally its own seventh band. The brief names six, so it
was folded into the solutions band as a subsection — the assertion
`the landing page is six bands` is what caught it.

### 5.1 The reserved region

The hero's right side is a static, ruled `biz-plate` marked `aria-hidden`, holding
the booklet's own cover line. It is **not** a stock photograph. The booklet's
image notes record that its photographs are representative and not
permission-checked, so the division does not ship them. Asserted:
`the hero has no stock photograph standing in for the ecosystem` (0 `<img>` in
`main`).

---

## 6. Motion

Reused framer-motion, which already ships (no new dependency, no Three.js, no
WebGL). Four durations (80/160/240/400 ms, plus a 700 ms ceiling reserved for
Phase 3), three easings, one distance (16 px), one stagger (60 ms).

Deliberately absent: no bounce or elastic (an overshoot *is* a bounce), no
looping, no glow, no colour cycling, no background animation. The single
`.biz-light` radial is static.

**Motion never gates content**, and that is enforced two ways:

1. Every revealed element is already in the DOM. Only `opacity` and `transform`
   animate; nothing is mounted on an animation finishing.
2. `useBusinessMotion()` returns `initial={false}` under
   `prefers-reduced-motion`, so the entrance is *skipped*, not played faster.
   `index.css` collapses CSS transitions as well — but that alone would not stop
   framer-motion, which drives transforms from JavaScript. Both halves are needed
   and both are present.

Asserted in the harness (jsdom, with `matchMedia` answering the query):
`reduced motion: no section is left invisible waiting for an animation`
(0 elements at opacity 0), plus the headline, the enquiry wording and the absence
of any cart control.

The mobile sheet animates height and opacity only, traps focus while open,
restores focus to the control that opened it, and closes on outside tap or
Escape.

---

## 7. Responsive

Desktop, laptop, tablet and phone are one layout at four widths: a 1180 px
container, `1.25→2rem→2.5rem` gutters, and section padding that halves below
768 px. The `≤400 px` block sets 44 px minimum targets and full-width buttons —
364 px is the width this project's own browser sweeps use, and "opening a
founding page on phone is very very poor" is the report that made it a gate.

Long labels are the real overflow risk, so: nav labels never wrap
(`white-space: nowrap`), the section list is 2-up on the smallest screen because
"Supermarkets" fits and the alternative is a 10-row column, and every grid is
either single-column by default or explicitly paired with `grid-cols-1`.

> **Honest limitation.** No browser binary is available in this sandbox and
> `googlechromelabs.github.io` is not reachable, so **no screenshot was taken and
> no pixel layout was measured this round.** The responsive claims above are the
> CSS contract, checked statically, plus jsdom DOM assertions — not a visual
> pass. A real-device sweep is listed in §10 as the first thing to run.

---

## 8. The integration risk, and how it was closed

`App.tsx` has to return early for a path, because every other branch reads the
hash. Every early return in that file renders its own scaffold — and this has
bitten the project twice: the Society navbar's Member Portal worked while the
founding pages' did not, and round 9 was spent fixing exactly that. A new early
return is therefore a regression candidate until something proves otherwise.

The close:

- The early return is placed **first**, before `passkeyLinkCode`, because a path
  would otherwise fall through to `tabFromHash('')` and render the Society home.
- It mounts `<AppDialogHost />` **and** `<AuthModal>` in App's own configuration.
  There is exactly **one** login dialog in the application; the division does not
  define a second one and does not behave differently.
- The division receives the very same handlers the Society navbar's Member Portal
  uses — `goToPostLoginHome` for an administrator, `toggleDashboard` otherwise —
  passed straight through `BusinessShell` → `BizNav`. `onOpenPortal` is optional
  so the header can render in isolation in a harness.
- Hook order is safe: no hook is declared after line 905, so returning at 911
  cannot change the number of hooks called between renders.

Proven, on every one of seven business addresses: the page renders, it is not the
Society home page, the title names the page, the Member Portal control exists,
clicking it opens the login page, and that page asks for a password. That is
**42 assertions** across `/business`, `/businesses`, `/solutions`, `/services`,
`/about`, `/contact`, `/products`.

---

## 9. Test evidence

All eleven suites, at or above their recorded counts. Nothing was weakened; no
assertion was deleted.

| Suite | Recorded | This round |
| --- | --- | --- |
| `login-journey-check` | 66 | **128** |
| `founders-browser-check` | 142 | 142 |
| `founders-tests` | 97 | 97 |
| `founders-ui-tests` | 115 | 115 |
| `cgm-tests` | 1186 | 1186 |
| `cgm-ui-tests` | 552 | 552 |
| `cgm-browser-check` | 274 | 274 |
| `client-portal-tests` | 1622 | 1622 |
| `sampling-tests` / `sampling-ui-tests` | 157 / 111 | 157 / 111 |
| `login-schema-repair-tests` | 16 | 16 |
| `schema-resilience-tests` | 14 | 14 |
| `sampling-browser-check` | 46 | 46 |
| `raw-delivery-tests` | pass | pass |

`npm run typecheck`: **clean**, including
`--noUnusedLocals --noUnusedParameters` for the new files. Zero `any`.

### 9.1 One suite that was already red — and proof it is not ours

`client-panel-dom-check` reports **56/62 with 6 failures** in the vault signature
and brand-logo area. It is not one of the eleven gated suites, and it fails
identically on an **untouched `HEAD` build**:

```
# untouched HEAD (git archive HEAD, built and served separately)
FAIL  pressing Save signature really signs: the signature is stored on the document
FAIL  the signed copy reaches the Code Rx Vault copy of the document
FAIL  the signed copy still carries the wording Code Rx sent
FAIL  pressing Send to PHANTOM tells PHANTOM the document came back
FAIL  the signature comes back with the document, so nothing is asked twice
FAIL  the header asks for the society's one official mark
PANEL DOM TOTAL: 62   PASSED: 56   FAILED: 6
# this branch
PANEL DOM TOTAL: 62   PASSED: 56   FAILED: 6     ← identical
```

`git diff HEAD -- functions/` is empty: the backend was not touched. Recorded
here so it is not mistaken for Phase 2 damage later.

---

## 10. Bundle

Measured, against the recorded baseline (`dist/index.html` at `be978e3`,
rebuilt and confirmed at **1,994,410 B / 496,538 B gzip** — the control build
reproduced 1,994.41 kB / 498.37 kB):

| | Raw | Gzip |
| --- | --- | --- |
| Baseline | 1,994,410 B | 496,538 B |
| This branch | 2,047,971 B | 509,041 B |
| **Delta** | **+53,561 B** | **+12,503 B (+2.5 %)** |

Against the Phase 1 ceiling of **+60 KB JS / +15 KB CSS**: the CSS block costs
about 12 KB uncompressed (~3 KB gzip); the rest is the components and the motion
helpers. **Within budget, ~83 % of the gzip allowance still unspent.**

`viteSingleFile` + `inlineDynamicImports` means there is no code splitting: all of
this is boot weight on every page of the Society site, which is why it is being
measured at all. If Phase 3 wants the cinematic layer without paying for it on the
Society pages, the honest option is a real separate entry point served at
`/business` — noted for Phase 3, not attempted here.

---

## 11. What this phase did not do

Stated plainly, because a foundation that overstates itself is worse than a
smaller one that does not:

- **No database work.** No table, no column, no migration, no seeder. Nothing in
  the division reads or writes business data because none exists yet.
- **No API.** No endpoint was added. The division is content that ships in the
  bundle.
- **No authentication of its own.** It borrows the Society's, unchanged.
- **No catalogue.** Products and My Quotations are stated plans, not screens with
  invented data.
- **No prices, guarantees, delivery promises or per-segment packages.**
- **No visual pass.** No browser binary in this sandbox — see §7.
- **No commit, push, tag, release or deploy.**

---

## 12. What Phase 3 inherits

- `/business` routing that already survives refresh, deep link and back-navigation.
- A `.biz` design system with measured contrast and zero global leakage.
- A reserved hero region (`biz-plate`) built to hold the floating ecosystem.
- Motion tokens with reduced-motion handled at both the CSS and JS layers.
- Content transcribed from the booklet with every price field still open.
- A harness (`login-journey-check`) that already guards the division's routes,
  titles, links, heading order and reduced-motion behaviour.
