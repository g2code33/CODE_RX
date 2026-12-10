# Code Rx Society — Business Solutions
## Phase 1 · Document 4 of 5 — Cinematic Design System

**Scope:** identity, colour, type, layout, the motion system, reduced-motion policy, performance/device strategy, and the 3D decision with its evidence.

**What "cinematic" means here, stated once so it is not argued per-screen:** cinematic is *depth, restraint and timing* — a dark ground with light falling on one subject, generous negative space, type that carries hierarchy, and motion that reveals rather than performs. It is **not** glow, not constant motion, not effects.

The brief's own prohibition list is the design brief: no flashing, no bouncing, no constant spinning, no glow, no continuous colour cycling. Everything below is built to pass that list without becoming inert.

---

## 1. Identity position

```
CODE RX SOCIETY                     ← institution, community, academy
Code Rx Business Solutions          ← the commercial line inside it
"START SMART AND SIMPLE"            ← the method the line sells
```

The relationship is **one institution with a specialist practice**, the way a university has a commercial arm. So the business line inherits the parent's credibility and adopts its own register:

| | Parent site | Business Solutions |
|---|---|---|
| Ground | white / light slate | deep forest |
| Accent | mid green (#15803D) | gold |
| Voice | warm, community | precise, calm |
| Structure | sections scrolling | destinations, pages |
| Feeling | belonging | confidence |

**Booklet line (supplied copy):** "Start smart and simple." Used as the primary line on the business home, and as a quieter recurring anchor. It is never used as a button label.

---

## 2. Colour — with a real conflict to resolve

### 2.1 The conflict, stated honestly

The repository contains **three** palettes and the audit found no fourth:

1. **The live site** (`src/index.css` `:root`) — a *light* slate theme: `--brand-ink:#ffffff`, `--brand-panel:#ffffff`, `--brand-deep:#f8fafc`, `--brand-line:#e2e8f0`, accents `#16a34a`/`#15803d`/`#4ade80`.
2. **The Connect Card** (`google_drive/Code Rx Society — Connect Card.html`) — a *dark* lime/gold theme: `--g:#7cff1a`, `--gold:#e8c45a`, `--bg:#040704`, `--ink:#eaffd8`, with `#2c4a14`, `#1f5210`, `#0a1c06`.
3. **The booklet** — forest green, gold, cream, white, per the brief.
   ~~**The booklet is not in the repository**, so its exact values cannot be
   read.~~ **Resolved in Phase 2:** the booklet was delivered
   (`CodeRx_Society_Business_Booklet_v9.pdf`, 12 pages) and its exact palette was
   extracted. **§2.2a below replaces the guessed values in §2.2.**

`#7cff1a` (electric lime) and a deep forest green are not the same colour family, and the live site's light slate is a third. Left unresolved, the business section will look like a third brand.

### 2.2 Proposed resolution — a scoped palette, not a site-wide change

**Do not touch `:root`.** Overwriting the existing tokens would restyle the entire live site — an explicit breach of "no redesign of existing components". Instead, a scoped block:

```css
/* Everything is nested under .biz — the live site is untouched. */
.biz {
  --biz-forest-900: #0A2A20;   /* deepest ground  */
  --biz-forest-800: #0F3D2E;   /* primary ground  */
  --biz-forest-700: #1B5E45;   /* raised surface  */
  --biz-forest-600: #2A6F55;   /* hover / border  */
  --biz-gold-500:   #E8C45A;   /* on dark ground  */
  --biz-gold-600:   #C9A23F;
  --biz-gold-700:   #8A6A1E;   /* on light ground */
  --biz-gold-800:   #7A5D1A;
  --biz-cream-100:  #FBF8F1;
  --biz-cream-200:  #F7F3E8;   /* page ground, light screens */
  --biz-ink-900:    #14201B;
  --biz-ink-600:    #4A5A50;
  --biz-white:      #FFFFFF;
}
```

`#0F3D2E` / `#E8C45A` / `#F7F3E8` / `#FFFFFF` are the four brief colours; the rest are tints and shades derived from them. **The lime `#7cff1a` is deliberately not carried in.** It belongs to the Connect Card's own artefact — which the user has ruled must not be redesigned — and it would fight the forest/gold identity on any page that contains both. Recommendation: keep the Connect Card exactly as shipped, and keep lime out of `/business`.

**This needs sign-off.** It is a brand decision, not an engineering one. Everything below works with the values above; substituting the booklet's own values later is a one-block edit.

### 2.2a The booklet's real palette — SUPERSEDES the values above

The §2.2 tokens were derived from a *description* of the booklet, because the
booklet was not available when Phase 1 was written. It now is. These are the
actual values, read out of the PDF's page content streams and counted:

| Value | Painted | Role | Replaces |
| --- | --- | --- | --- |
| `#06251C` | 225 | dark forest — the ground | `#0A2A20` |
| `#FFFFFF` | 160 | text on forest; cards on light | `#FFFFFF` |
| `#087A57` | 70 | emerald accent | — (new) |
| `#111111` | 69 | body ink on light | `#14201B` |
| `#C8D5CF` | 68 | sage — muted on forest | — (new) |
| `#D4A937` | 65 | gold | `#E8C45A` |
| `#F3F8F5` | 57 | mint panel | `#F7F3E8` |
| `#5B6B66` | 40 | slate — muted on light | `#4A5A50` |
| `#FFF5E3` | 10 | cream | `#FBF8F1` |
| `#F3EAD2` / `#EEE6CF` / `#FBF8EF` | 10 / 6 / 3 | cream depths, paper | — |
| `#CDBF98` | 3 | khaki hairline | — |

**The guessed forest was wrong** (`#0A2A20` vs the real `#06251C`), the guessed
gold was **too pale** (`#E8C45A` vs `#D4A937`), and the guessed cream was
**too cool** (`#FBF8F1` vs `#FFF5E3`). The whole block in `index.css` was rebuilt
from these values rather than patched, because a system built on invented numbers
gets re-invented by the next person.

**The gold rule survives, and it is now measured rather than feared:**
`#D4A937` on `#06251C` is **7.39 (AAA)** but on cream it is **2.04** and on white
**2.20** — a hard failure. So gold is text **only** on forest; on light grounds it
is a fill (with forest ink on it, 7.39) or a hairline, and small gold labels use
`--biz-gold-ink` `#8A6A1E` (**4.67**, AA).

The lime `#7cff1a` decision from §2.2 is unchanged: it stays out of `/business`.

### 2.2b ADOPTED — the Society website's white/light identity

**This is the authoritative palette for the division.** §2.2 and §2.2a are kept
above only as history: they describe a forest/gold/cream direction that was
approved and then superseded. Nothing in the shipped CSS uses them.

The division is a section of the Society website, so it takes that website's own
tokens. It **references** them and never redefines them:

| Token | Value | Role |
| --- | --- | --- |
| `--brand-ink` | `#ffffff` | the page |
| `--brand-deep` | `#f8fafc` | alternating band, footer |
| `--brand-panel` | `#ffffff` | card surface |
| `--brand-panel-strong` | `#f1f5f9` | raised / hover surface |
| `--brand-line` | `#e2e8f0` | border |
| `--brand-text` | `#0f172a` | primary ink |
| `--brand-text-secondary` | `#475569` | secondary ink |
| `--brand-muted` | `#64748b` | muted ink |
| `--brand-green` | `#15803d` | emphasis green — **text-safe** |
| `--brand-lime` | `#16a34a` | bright green — **fill only** |
| `#040704` | literal | the one dark surface (the parent's own hero/Connect Card ground) |

Measured on the real tokens:

| Pair | Ratio | Verdict |
| --- | --- | --- |
| `#0f172a` on white | 17.85 | AAA |
| `#0f172a` on `#f8fafc` | 17.06 | AAA |
| `#475569` on white | 7.58 | AAA |
| `#475569` on `#f8fafc` | 7.24 | AAA |
| `#64748b` on white | 4.76 | AA |
| `#64748b` on `#f8fafc` | 4.55 | AA |
| `#15803d` on white | 5.02 | AA |
| `#15803d` on `#f8fafc` | 4.79 | AA |
| `#03170a` on `#16a34a` (primary button) | 5.63 | AA |
| ⚠️ `#16a34a` on white | **3.30** | **large text / fill only** |

**The one rule that carries over, and it is the same rule twice.** The booklet's
gold was 2.04 on cream; the parent's `--brand-lime` is **3.30 on white**. Both
are accents that fail as small text. The parent already solved this: `.brand-number`
and `.brand-eyebrow` use `--brand-green` (#15803d, 5.02) for small labels and keep
lime for fills, hairlines and dark-ground accents. The division follows the same
split — **green for text, lime for fill** — and the `biz-*` tokens are named so
that the distinction is hard to get wrong (`--biz-accent` vs `--biz-accent-bright`).

**Band rhythm.** The parent alternates `--brand-ink` and `--brand-deep` with a
1px `--brand-line` between sections. The division has exactly three grounds —
`white`, `light`, and `stage` — and never places two adjacent bands on the same
ground. `stage` is the single dark band, used once, for the floating technology
ecosystem; it is named `stage` rather than `dark` precisely so nobody reaches for
it as general-purpose background.

**Cards** copy `.brand-card`: 1px `--brand-line`, 1.35rem radius, white panel, a
real shadow. Hover lifts 3px and warms the border to the accent — the parent's
`.brand-card-hover`, at a lighter weight.

**Buttons** copy `.brand-button`: pill radius, lime fill, near-black ink, 900
weight, uppercase, 0.11em tracking. Secondary is the parent's outlined treatment
on white.

### 2.3 Measured contrast (computed, not estimated)

WCAG 2.1 ratios, **recalculated on the booklet's real palette** (§2.2a). The
Phase 1 table below this one was computed against the guessed values; these are
the numbers that govern the shipped CSS.

| Foreground | Background | Ratio | Verdict |
|---|---|---|---|
| `#FFFFFF` white | `#06251C` forest | **16.29** | AAA |
| `#111111` ink | `#FFF5E3` cream | **17.46** | AAA |
| `#F3F8F5` mint | `#06251C` forest | **15.17** | AAA |
| `#06251C` forest | `#F3F8F5` mint | **15.17** | AAA |
| `#06251C` forest | `#FFF5E3` cream | **15.07** | AAA |
| `#C8D5CF` sage | `#06251C` forest | **10.76** | AAA |
| `#D4A937` gold | `#06251C` forest | **7.39** | AAA |
| `#06251C` forest | `#D4A937` gold (button) | **7.39** | AAA |
| `#5B6B66` slate | `#FFF5E3` cream | **5.19** | AA |
| `#5B6B66` slate | `#F3F8F5` mint | **5.23** | AA |
| `#8A6A1E` gold-ink | `#FFF5E3` cream | **4.67** | AA (small text safe) |
| `#087A57` emerald | `#06251C` forest | **3.05** | large text only |
| ⚠️ `#D4A937` gold | `#FFF5E3` cream | **2.04** | **FAIL — never text** |
| ⚠️ `#D4A937` gold | `#FFFFFF` white | **2.20** | **FAIL — never text** |

**The rule this produces, and it is not negotiable:** gold is a
**dark-ground accent**. It may be *text* on forest (**7.39**), or a *background*
carrying forest ink (**7.39**). It may **never** be text on cream or white —
**2.04** and **2.20** are not borderline, they are illegible. On light screens
gold appears only as a fill, a hairline rule, or as `--biz-gold-ink` `#8A6A1E`
(**4.67**) for a small label.

Darker-gold fallbacks, if a future screen needs a different tint on light:
`#B8912C` 2.73 (fails) · `#A07E22` 3.53 (fails) · `#8A6A1E` **4.67** ✓ ·
`#7A5D1A` **5.70** ✓.

### 2.4 Functional colour

State is communicated by **icon + text + colour**, never colour alone (colour-blind safety, and it survives greyscale printing — which matters, because procurement officers print).

| Meaning | Colour | Paired icon | Copy |
|---|---|---|---|
| Compatibility confirmed | `#E8C45A` on dark / `#15803D` on light | ✓ check | "Confirmed compatible" |
| Recommended (with caveat) | `#E8C45A` (dark) / `#8A6A1E` (light) | ◆ diamond | "Recommended — see note" |
| Needs verification | neutral ink `#4A5A50` / cream on dark | ? question | "We'll confirm this" |
| Price confirmed | forest/gold | — | formatted currency |
| Request price | outlined, gold border | — | "Request Price" |
| Error / blocked | `#B91C1C` on white (6.47), `#FCA5A5` on forest | ! | "Not compatible — [reason]" |

**`needs_verification` is never red.** It is neutral. Red is reserved for a *confirmed* incompatibility, which is a different and rarer thing. Painting an unknown state red would train customers to read "we don't know yet" as "no", which is both wrong and commercially harmful.

---

## 3. Typography

- **Display:** a high-contrast serif or a tight geometric sans for headlines, set large with negative tracking (`-0.02em`), at most 2 lines on mobile. Business headlines carry the page; they are not decoration.
- **Body:** the site's existing sans stack (do not introduce a third family). Body copy 16–18 px, measure 60–72 characters, line-height 1.6.
- **Numerals:** tabular figures (`font-variant-numeric: tabular-nums`) on every price, quantity and total — so a quotation column aligns and a customer can trust what they read.
- **Scale (mobile → desktop):** `clamp()` throughout. Display `clamp(2.25rem, 6vw, 4rem)`; h2 `clamp(1.5rem, 3.5vw, 2.25rem)`; body `1rem → 1.125rem`; caption `0.8125rem`.
- **Never:** all-caps paragraphs, letter-spaced body text, justified text, text below 14 px for anything a customer must read.

---

## 4. Layout and depth

**The cinematic stack,** per screen, back to front:

1. **Ground** — flat forest `#0F3D2E` (never a gradient mesh, never a moving background).
2. **Atmosphere** — one very large, very soft radial light source, static, low opacity, positioned per page. Static is the point: a moving light is a glow effect.
3. **Subject** — the product photograph or type block. One subject per screen.
4. **Surface** — cards are *not* floating boxes with shadows; they are raised by **tone** (`#1B5E45` on `#0F3D2E`) plus a 1 px hairline at `rgba(232,196,90,0.18)`. Shadows are soft and low, used only for genuinely elevated layers (sheets, popovers).
5. **Type** — cream, never pure white for paragraphs (softer, and reads better on forest).

**Grid:** 12-column desktop, 6 tablet, 4 mobile. Content max 1180 px. Gutters 24 px mobile / 32 px desktop. Section rhythm 96 px desktop / 56 px mobile.

**Mobile-first, specifically:** 364 px is the tested width in this project's own browser sweeps. Every business screen is checked there first: no horizontal scroll, no text under 14 px, tap targets ≥ 44 × 44 px, and the "Request quotation" action reachable with one thumb (sticky bar).

**Light screens.** Catalogue listing and product detail are **cream** (`#F7F3E8`) with forest ink — a calmer reading surface for dense specification content, and a deliberate bridge to the light parent site. The *cinematic* dark ground is reserved for the business home, the setup studio summary, and the quotation view. This alternation is what keeps "cinematic" from becoming "dark mode everywhere", which is both tiring and hard to read at length.

---

## 5. Motion system

### 5.1 Tokens

```css
.biz {
  --biz-dur-instant: 80ms;    /* press feedback */
  --biz-dur-fast:    160ms;   /* hover, focus, toggles */
  --biz-dur-base:    240ms;   /* most transitions */
  --biz-dur-slow:    400ms;   /* section reveal, sheet */
  --biz-dur-cinema:  700ms;   /* one hero reveal per page, max */

  --biz-ease-out:   cubic-bezier(0.16, 1, 0.3, 1);      /* entrances */
  --biz-ease-inout: cubic-bezier(0.65, 0, 0.35, 1);     /* moves */
  --biz-ease-soft:  cubic-bezier(0.4, 0, 0.2, 1);       /* opacity */

  --biz-stagger: 60ms;        /* per item, capped at 6 items */
  --biz-rise: 16px;           /* the only entrance distance */
}
```

### 5.2 The five permitted motions

| Motion | Where | Spec |
|---|---|---|
| **Rise + fade** | section entrance, card grid | `translateY(16px) → 0`, opacity `0 → 1`, `--biz-dur-slow`, `--biz-ease-out`, stagger 60 ms capped at 6 |
| **Reveal** | hero, product subject | clip-path or mask wipe, `--biz-dur-cinema`, once per page load |
| **Cross-fade** | media swap (gallery, media state) | opacity only, `--biz-dur-base`, no scale |
| **Sheet** | mobile summary, option drawer | `translateY(100%) → 0`, `--biz-dur-slow`, `--biz-ease-out` |
| **State pulse** | async submit confirmation | one 200 ms opacity ease, once — never looping |

### 5.3 Forbidden — matching the brief, as a hard list

- No flashing or strobing of any kind (nothing above ~3 Hz, and nothing that could approach photosensitivity thresholds).
- No bouncing (no overshoot easing on entrance; `back`/`elastic` are banned).
- No constant spinning. A loading indicator may rotate only while a request is genuinely in flight, and must be a determinate bar where progress is knowable.
- No glow. Shadows are allowed; luminous halos are not. `box-shadow` with a large blur and a light colour is banned in `.biz`.
- No continuous colour cycling, gradient animation, or hue rotation.
- No parallax on mobile, no scroll-jacking, no cursor followers, no ambient loops.
- **Motion never gates content.** Nothing becomes readable only after an animation completes. If the reveal fails, the text is still there — implemented by animating `opacity`/`transform` on already-present DOM, never by conditional mounting.

### 5.4 Reduced motion

The repository today honours `prefers-reduced-motion` in only **2 of 75** components and never uses framer-motion's `useReducedMotion`. The business line must not repeat that, so the policy is global and imposed rather than per-component and remembered:

```css
@media (prefers-reduced-motion: reduce) {
  .biz *, .biz *::before, .biz *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

Plus, in React, a single `useBizMotion()` hook wrapping `useReducedMotion()` that returns `initial={false}` so framer-motion skips the entrance entirely rather than shortening it. Both layers are needed: CSS cannot stop a JS-driven transform, and JS cannot override a stylesheet rule it does not know about.

**Also required:** reduced motion must not *remove* information. A compatibility state that is revealed with a fade must still be present in the DOM and announced; the `sr-only` text pattern already used in `ConnectCardAnimation.tsx` is the precedent.

---

## 6. Component specifications

### 6.1 Product card

```
┌──────────────────────────┐
│  [media frame 4:3]       │  cream surface, hairline border
│                          │
│  CATEGORY · small caps   │  ink-600, 13px, tracking 0.06em
│  Product name            │  18–20px, forest, 2 lines max
│  One-line outcome        │  15px, ink-600, 2 lines max
│                          │
│  [GH₵ 4,850]  or  [Request Price →]   │
│  ◆ Confirmed with X      │  compat chip, only when a rule exists
└──────────────────────────┘
```

The media frame has a **defined empty state**: a forest-tinted plate with a hairline grid and the product's initials — never a broken-image icon, never a grey box.

### 6.2 Compatibility chip

Three variants, each icon + text + colour: `✓ Confirmed` / `◆ Recommended` / `? Needs verification`. The chip is a `<button>` that opens a small explainer with the `basis` and a plain-English sentence ("Based on the manufacturer's compatibility list, reviewed 12 March 2026"). If no basis exists, it says so: "No confirmation on file yet."

### 6.3 Price display

- Confirmed: tabular figures, currency symbol, thin space, `Request quotation` as the adjacent action.
- Unconfirmed: the words **Request Price** in a gold-outlined button that opens the request flow with the product preselected. It is a *feature*, styled with confidence.
- A price that is confirmed but stale (currency mismatch, `price_confirmed_at` older than a configured horizon) is treated as unconfirmed and flagged to the Business Centre. Stale price display is how a business loses money.

### 6.4 The "four media states" page skeleton

Same DOM order for all four; only the media slot changes. This is why a catalogue with no photography still looks designed:

```
breadcrumb → title → one-line outcome → [MEDIA SLOT] → key facts (3 max)
→ specs table (admin-authored only) → compatibility block → options preview
→ CTA (Request quotation / Request Price) → provenance line
```

The provenance line is a small, honest footer: *"Specifications supplied by Code Rx Business Solutions. Ask us to confirm anything before you commit."* It costs nothing and it prevents an invented-spec impression.

---

## 7. The 3D decision — evaluated, then decided

### 7.1 The question

Should product detail use real WebGL 3D (Three.js / React Three Fiber) so a pharmacist can rotate a unit?

### 7.2 Evidence

| Factor | Finding | Source |
|---|---|---|
| Build | `viteSingleFile` sets `out.inlineDynamicImports = true`; a single 1,994,410 B `index.html` exists today | `vite.config.ts`, `node_modules/vite-plugin-singlefile` L44, `dist/` |
| Lazy loading | `React.lazy` / `Suspense` appear **nowhere**; only micro `await import()` in `src/lib/cgm.ts`/`sampling.ts` | grep |
| Baseline payload | 1,994,410 B raw, **496,538 B gzip** | `gzip -c dist/index.html \| wc -c` |
| Effect of `inlineDynamicImports` | A dynamic `import('three')` still lands in the same file — **no download is deferred** | plugin source |
| Three.js cost | ~500–600 KB minified (+ R3F/drei on top) → roughly **+45 %** on a 497 KB gzip payload, for **every visitor on every page** | well-established bundle size |
| Audience | largely mobile, Ghana; data cost is a real consideration | deployment context |
| Photo-sequence alternative | 12–24 stills × ~30 KB = 360–720 KB, **per product, on demand, cached separately** | media pipeline design |
| Accessibility | WebGL canvas is opaque to screen readers; needs a full non-3D fallback anyway | WCAG |
| GPU/battery | decode + texture memory on low-end Android; no `saveData` respect unless hand-built | device reality |
| Existing motion stack | framer-motion 12.43 already bundled (45 call sites) — motion is free, WebGL is not | audit §9 |

### 7.3 Decision

**Reject WebGL for Phases 2–5.** Ship "cinematic" as: one subject per screen, deep forest ground, one soft static light, a single hero reveal per page, and **drag-to-rotate photo sequences** for products that warrant it.

Justification in one line: **the build cannot defer WebGL, so its cost is not paid on the product page — it is paid by every visitor on every page of the entire site**, while the photographic alternative delivers 80 % of the perceived value, loads only when viewed, caches independently, degrades on slow connections, and works without a GPU.

### 7.4 The gated successor

If 3D is still wanted, the order is fixed:

1. **Split the build**, or give `/business` its own entry, so a chunk can be deferred at all (`inlineDynamicImports: false`, `manualChunks`). This is a build-configuration decision with its own risk and must be a separate, measured change.
2. Then, R3F with **one** low-poly model, a hard budget (≤ 300 KB gzip for the chunk), `<Suspense>` with a photographic placeholder that is *pixel-comparable* to the model, and a mandatory `saveData`/`effectiveType` opt-out.
3. Only for products with a real model file. Everything else keeps the photo sequence.

**Never** the reverse — adopting WebGL and hoping to optimise later. In this configuration there is nothing to optimise.

### 7.5 What "3D-lite" looks like in practice

Drag-to-rotate from a frame sequence, delivered by the existing R2 pipeline:

- Frames preloaded progressively (first 8 immediately, remainder on idle).
- Pointer/touch drag maps to frame index; a slow idle rotation of **one full turn** is offered as a *button*, never as an autoplay loop.
- Reduced motion: the sequence becomes a static hero + a "View from other angles" gallery.
- No WebGL context, no shader compile, no GPU memory, works on any device that can show an image.

---

## 8. Performance and device strategy

**Budget for the whole business surface, as committed targets:**

| Metric | Target | Why |
|---|---|---|
| LCP (mobile, 4G) | ≤ 2.5 s | the payload is already 497 KB gzip |
| Additional JS for `/business` | ≤ 60 KB gzip (~12 % of current) | keeps the single file honest |
| Additional CSS | ≤ 15 KB gzip | scoped tokens + component styles only |
| Product image (card) | ≤ 60 KB webp/avif | 3 widths generated at upload |
| Product hero | ≤ 180 KB | lazy, `loading="lazy"`, explicit `width`/`height` |
| CLS | < 0.05 | every media slot has reserved aspect ratio |
| INP | < 200 ms | no heavy work on input; autosave is debounced |
| 3D frames | 0 KB by default | only on drag-initiated products |

**Device strategy:**

- Mobile-first at 364 px, verified in the project's existing puppeteer sweep before any release.
- `saveData` / `2g`/`3g` `effectiveType` → skip frame sequences and galleries beyond 3 images; show a single hero.
- Images: `srcset` + `sizes`, `decoding="async"`, explicit dimensions, `content-visibility: auto` on long lists.
- No web fonts loaded for `/business` that the site does not already load; if a display face is required, subset it and preload **one** weight.
- Every list virtualised only if it exceeds ~50 items; before that, pagination is simpler and more reliable.

**The one non-negotiable:** the business surface must not slow down the existing site. Since it ships in the same single file, its JS and CSS are added to the initial payload of `#home` too. Hence the 60 KB JS / 15 KB CSS ceilings — they are the actual protection for the existing product.

---

## 9. Accessibility requirements (testable)

1. Contrast: every text/background pair meets AA; the measured table in §2.3 is the reference, and gold-on-light is prohibited.
2. `needs_verification` is never conveyed by colour alone (icon + text).
3. Focus: visible 2 px gold ring at 2 px offset on every interactive element, on both dark and light grounds; never `outline: none`.
4. Keyboard: the Setup Studio is fully operable — steps, options, quantity steppers, and the summary — without a pointer. The mobile sheet traps focus and returns it on close.
5. Screen readers: compatibility states, prices and "Request Price" are announced; the studio announces step completion ("Step 2 of 4 complete").
6. Semantic structure: one `<h1>` per page, real `<table>` for specs with `<th scope>`, `<button>` for actions and `<a>` for navigation.
7. Zoom: 200 % with no loss of content or function; no fixed-height text containers.
8. Reduced motion: the global policy in §5.4, and no information is lost when it applies.
9. Touch: ≥ 44 × 44 px, ≥ 8 px spacing between adjacent targets.
10. Forms: labels always visible (no placeholder-as-label), errors adjacent to the field with `aria-describedby`, and a summary at the top of long forms.

---

## 10. Design debt this document consciously accepts

- The palette conflict in §2.1 is **unresolved pending the booklet**; the values above are contrast-verified placeholders that satisfy the brief's four colours.
- No logo lockup for the sub-brand exists yet; Phase 2 uses the parent mark plus typographic treatment.
- Photography does not exist yet. The layout is designed to be excellent without it (§6.4) precisely because it will arrive late.
- The display typeface is not chosen (the booklet or a brand decision supplies it).

---

## 11. Addendum — the motion system as built (Phase 3)

The document above described the *planned* system (§3–§5). This section records what was
actually built, so the two do not drift. Where they differ, this section is the state of
the repository.

### 11.1 One dark surface, not a dark theme

§2.1 specified a four-colour dark palette (forest / gold / cream). That specification is
superseded by `DESIGN_DIRECTION_CORRECTION.md`: the division is **white/light**, and there
is exactly **one** dark surface in it — the hero ecosystem, on the Society's own stage
ground `#040704`. The cinematic weight comes from contrast and composition rather than
from a dark theme spread across the page.

### 11.2 The five permitted motions, instantiated

| Permitted motion (§5) | Where it is, in code |
|---|---|
| Entrance / assembly | `BIZ_ECOSYSTEM_STAGGER` 0.055 s, applied in **depth order** (far → mid → near) |
| Float / idle | `BIZ_FLOAT_AMPLITUDE` 5/8/11 px by band, `BIZ_FLOAT_DURATION` 7.5 s, per-object `phase` offset |
| Depth (stamped) | `BIZ_DEPTH_BLUR` 1.6/0.5/0, `BIZ_DEPTH_OPACITY` .62/.85/1 — **static**, never animated |
| Scroll-linked recession | `BIZ_RECEDE_OFFSET ['start start','end start']`, `BIZ_RECEDE_SPREAD` 1.22, `BIZ_RECEDE_OPACITY` .55, via MotionValue |
| Inspection response | drag ±14 px (`dragMomentum: false`), selection lift, explicit reset |

Forbidden and confirmed absent: flashing, blinking, colour cycling, excessive bounce,
unnecessary rotation, glow, constant spinning.

### 11.3 Depth without perspective

The rule from §6 stands and is enforced structurally rather than by disclaimer: **the
composition is layered visual inspection, never described as 3D.** There is no camera, no
projection and no perspective solve to call 3D. Depth is a static stamp per band. A check
asserts the string "3D" never reaches the page — it cannot, because there is nothing to
describe that way.

### 11.4 Motion gates, in order

`useScrollLinkedMotion()` returns `false` on first render and only then answers, so
scroll-linked motion never runs before the answer is known. It is `false` when:

1. `prefers-reduced-motion: reduce`, **or**
2. `pointer: coarse` (touch — no large parallax on mobile), **or**
3. `saveData` is on.

When it is false, the objects settle but remain **present, labelled, selectable and
reset-able**. Reduced motion removes the float; it never removes the content. Verified by
booting the bundle with the media query answering true.

### 11.5 The stage ink token

Lime (`#b8ff3d`) measures **3.30:1 on white** — a fill, never body text. On the stage it
measures **16.78:1** and is legitimate ink. Because Phase 3 added nine new stage rules,
the hex now exists exactly once, as `--biz-stage-ink-lime`, and every stage rule
references the token. A suite check enforces both halves: declared once, never painted on
a light surface.

### 11.6 Accessibility of the composition

- The composition layer is `aria-hidden="true"`; it is a picture of an arrangement.
- A parallel, **visible** `<ul>` of the same twelve objects carries the semantics and the
  keyboard route. It is not `sr-only` — hiding it would leave the hero mouse-only.
- Selection is conveyed by a border **and** a marker dot, never by colour alone.
- Every object is a real `<button>` with an `aria-label`.

### 11.7 Design debt, updated

- **Photography still does not exist** (`ECOSYSTEM_ASSET_COUNT` is 0 of 12). The layout is
  designed to be honest without it: drawn plates with a visible "Image pending" caption
  and a documented `ART_DIRECTION` contract in the data.
- The palette conflict in §2.1 is now **resolved**, not merely deferred — see §11.1.
- Display typeface: still the parent site's stack. No new font was introduced.
