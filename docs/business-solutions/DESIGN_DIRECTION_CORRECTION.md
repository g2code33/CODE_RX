# Design-direction correction — white/light Society identity

**Date:** this round · **Status:** applied and verified · **Supersedes:** the
forest-green / gold / cream direction of Phases 1–2.

---

## 1. The decision

> **CodeRx Business Solutions uses the existing CodeRx Society website's
> white/light visual identity. The printed booklet remains the content and
> offering reference, but its green-and-gold print palette is not the website's
> primary visual theme.**

| | Authority |
| --- | --- |
| Colour, type, buttons, cards, borders, shadows, spacing | **the Society website** (`:root`, `.brand-*`) |
| Categories, families, services, segments, packages, journey, copy | **the booklet** |
| Motion | the existing Framer Motion infrastructure |

**PHANTOM administration is excluded** — it keeps its own design system. The
public light theme is not forced onto it.

---

## 2. What was inspected, not guessed

Before changing anything, the parent site's real implementation was read:

- `src/index.css` `:root` — 14 tokens (`--brand-ink`, `--brand-deep`,
  `--brand-panel`, `--brand-panel-strong`, `--brand-line`, `--brand-text`,
  `--brand-text-secondary`, `--brand-muted`, `--brand-green`, `--brand-lime`,
  `--brand-mint`, `--brand-white`, `--brand-footer`).
- `.brand-card`, `.brand-card-hover`, `.brand-button`, `.brand-eyebrow`,
  `.brand-number`, `.brand-title`, `.brand-section`, `.brand-section--alt`.
- The class idioms actually used in components: `#15803d` (110 uses),
  `#16a34a` (67), `#475569` (66), `#0f172a` (40), `#64748b` (27),
  `#e2e8f0`, `#f1f5f9`, `#f8fafc`.

Two facts from that inspection shaped the whole correction:

1. **`--brand-white` is `#0f172a`** — the ink, not white. A token whose name
   lies is a trap; the division therefore names its own (`--biz-text`) and
   references the parent's value.
2. **`--brand-lime` `#16a34a` is only 3.30 on white.** It fails as small text.
   The parent already resolves this: `.brand-number` and `.brand-eyebrow` use
   `--brand-green` (#15803d, 5.02) for small labels and keep lime for fills.
   **The division copies that split exactly.** This is the same failure mode as
   the booklet's gold (2.04 on cream) — the rule survived the palette swap.

---

## 3. The adopted tokens

`src/index.css`, `.biz` scope. Everything is a **reference** to a parent token or
one of the parent's two literal greens. Nothing is invented.

```css
--biz-page:            var(--brand-ink);              /* #ffffff */
--biz-band:            var(--brand-deep);             /* #f8fafc */
--biz-surface:         var(--brand-panel);            /* #ffffff */
--biz-surface-raised:  var(--brand-panel-strong);     /* #f1f5f9 */
--biz-line:            var(--brand-line);             /* #e2e8f0 */
--biz-text:            var(--brand-text);             /* #0f172a */
--biz-text-secondary:  var(--brand-text-secondary);   /* #475569 */
--biz-muted-text:      var(--brand-muted);            /* #64748b */
--biz-accent:          var(--brand-green);            /* #15803d  text-safe */
--biz-accent-bright:   var(--brand-lime);             /* #16a34a  fill only */
--biz-accent-ink:      #03170a;                       /* on a lime fill */
--biz-stage:           #040704;                       /* the ONE dark surface */
```

### Contrast, measured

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
| `#f2f8ed` on `#16753a` (button hover) | 5.34 | AA |
| ⚠️ `#16a34a` on white | **3.30** | **fill / large only** |
| on the stage `#040704`: `#f2f8ed` 18.73 · `#b8ff3d` 16.78 · `#c8d5cf` 13.38 · `#9db3a8` 9.11 | | AAA |

---

## 4. Band rhythm

The parent alternates `--brand-ink` and `--brand-deep` with a 1px
`--brand-line` between sections. The division has exactly **three** grounds:

| Tone | Ground | Used for |
| --- | --- | --- |
| `white` | `#ffffff` | the page |
| `light` | `#f8fafc` | alternating bands, page headers |
| `stage` | `#040704` | **once**: the hero's floating technology ecosystem |

`stage` is deliberately not called `dark`. The parent uses `#040704` for exactly
two panels (its hero brand card and the Connect Card), never as a page theme; the
name should stop anyone reaching for it as general-purpose background.

**Adjacent bands never share a ground.** This replaced an earlier assertion that
required four distinct grounds — that was correct for the old five-tone dark
theme and wrong for this one. The property that matters is separation, not
variety.

Homepage rhythm: `light → white → light → white → light → white`.

---

## 5. What changed, file by file

| File | Change |
| --- | --- |
| `src/index.css` | The `.biz` block rebuilt on the parent's tokens. **3,421 lines of parent CSS byte-identical; 0 removed.** |
| `src/components/Business/BizPrimitives.tsx` | `BizTone` is now `white \| light \| stage`; doc comment explains why `stage` is not `dark`. |
| `src/components/Business/BusinessHome.tsx` | Band tones remapped; hero CTAs corrected to **Explore solutions** (primary) and **Build your setup** (secondary) as the phase specifies; the plate's ink switched to the stage's own. |
| `src/components/Business/BusinessPages.tsx` | 17 band tones remapped to the light alternation. |
| `src/components/Business/BizNav.tsx`, `BizFooter.tsx` | Token references updated; markup was already theme-agnostic. |
| `scripts/login-journey-check.mjs` | The band assertion corrected; 4 new assertions guard the light direction (see §7). |
| `docs/business-solutions/*` | Blueprint §0, design system §2.2b, Phase 2 §3a, roadmap note. |

**Not touched:** any route, any link, any content string, any motion variant, any
page structure, any backend file.

---

## 6. Proof of scope

Mechanical checks over the **built** artifact (`dist/index.html`, the thing that
actually ships):

```
rules whose selector starts with .biz: 78
OLD forest/gold/cream palette inside .biz rules: NONE ✓
--brand-* REFERENCED: --brand-deep --brand-green --brand-ink --brand-lime
                      --brand-line --brand-muted --brand-panel
                      --brand-panel-strong --brand-text --brand-text-secondary
--brand-* DECLARED (must be empty): NONE ✓
```

And against the repository:

```
:root block identical to HEAD:                      True
lines removed from src/index.css:                   0
selectors leaking outside .biz:                     0 of 79
bare html/body/:root/* selectors in the block:      0
.brand-* classes redefined:                         none
```

> One colour worth explaining: `#e8c45a` still appears in the shipped CSS. It
> belongs to the **Connect Card** (`src/index.css`, pre-existing), not to the
> division. The user's rule that the Connect Card must not be redesigned is why
> it is still there.

---

## 7. Verification

`login-journey-check` — **133 passed, 0 failed** (was 128 before the correction).
New assertions:

- `/business: the page ground is light, not forest` — reads the *computed*
  background and refuses `rgb(6, 37, 28)` / `rgb(4, 27, 20)`.
- `/business: one dark stage survives for the ecosystem` — the plate must exist.
- `/business: no forest/gold/cream band classes remain` — no
  `biz-section--forest|cream|deep|dark` in the DOM.
- `/business: adjacent bands never share a ground`.

All eleven standing suites at their recorded counts; typecheck clean; production
build passes. Bundle **2,047,647 B raw / 509,033 B gzip** — a 19 B gzip change
from the previous build, because this was a token remap rather than new code.

---

## 8. Not done here

The **cinematic hero** the phase describes — the floating ecosystem of twelve
device types — is not built. It was not built because the product imagery does
not exist: the phase requires consistent lighting, isolated backgrounds, correct
proportions, no mismatched equipment and no inaccurate branding, and the only
candidate folder in Drive (`pictures pos system`) is explicitly the *unapproved*
draft's material with unverified permissions and an AI-generated cover.

The reserved `biz-plate` on the hero is the honest interim: a finished, ruled,
dark stage in the correct position, carrying the booklet's cover line — not a
stock photograph, and not twelve mismatched cut-outs pretending to be a product
family. Give me approved imagery and the ecosystem is the next thing built.
