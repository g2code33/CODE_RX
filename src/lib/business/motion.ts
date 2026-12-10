/**
 * CodeRx Business Solutions — motion foundation.
 *
 * The cinematic layer itself belongs to Phase 3. What lands here is the small,
 * boring, shared vocabulary that Phase 3 will extend: four durations, three
 * easings and one distance, so that no screen invents its own timing.
 *
 * Two rules are enforced rather than documented:
 *
 *   1. **Motion never gates content.** These variants animate `opacity` and
 *      `transform` on elements that are already in the DOM. Nothing is mounted
 *      conditionally on an animation finishing, so a reduced-motion visitor (or
 *      a browser that drops the animation) still gets every word.
 *   2. **Reduced motion is a decision, not a stylesheet trick.** `index.css`
 *      already collapses CSS transitions and animations under
 *      `prefers-reduced-motion`. That does not stop framer-motion, which drives
 *      transforms from JavaScript. `useBusinessMotion` is the second half: it
 *      returns `initial={false}`, so the entrance is skipped outright instead of
 *      being performed at speed.
 *
 * The library is already in the shipped bundle (framer-motion is used by the
 * Hero, Projects, Terms and other existing screens), so this adds no download.
 */
import { useReducedMotion } from 'framer-motion';
import type { Transition, Variants } from 'framer-motion';

/** Durations in seconds, matching the `--biz-dur-*` tokens in `index.css`. */
export const BIZ_DURATION = {
  /** Press and hover feedback. */
  instant: 0.08,
  /** Toggles, hovers, small state changes. */
  fast: 0.16,
  /** Most transitions. */
  base: 0.24,
  /** Section reveals and sheets. */
  slow: 0.4,
  /** One hero reveal per page. Phase 3 owns its use. */
  cinema: 0.7,
} as const;

/**
 * Easings. Deliberately no `back`/`elastic`: an overshoot is a bounce, and
 * bouncing is on the forbidden list for this division.
 */
export const BIZ_EASE = {
  out: [0.16, 1, 0.3, 1],
  inOut: [0.65, 0, 0.35, 1],
  soft: [0.4, 0, 0.2, 1],
} as const;

/** The only entrance distance used in the division. */
export const BIZ_RISE = 16;

/** Per-item delay for a staggered list. Capped by the components at six items. */
export const BIZ_STAGGER = 0.06;

/** Shared transitions, so a caller passes one object instead of four numbers. */
export const bizTransition = {
  base: { duration: BIZ_DURATION.base, ease: BIZ_EASE.out } as Transition,
  slow: { duration: BIZ_DURATION.slow, ease: BIZ_EASE.out } as Transition,
  fade: { duration: BIZ_DURATION.base, ease: BIZ_EASE.soft } as Transition,
  sheet: { duration: BIZ_DURATION.slow, ease: BIZ_EASE.out } as Transition,
};

/** Rise and fade — the standard entrance. */
export const bizRiseVariants: Variants = {
  hidden: { opacity: 0, y: BIZ_RISE },
  visible: { opacity: 1, y: 0, transition: bizTransition.slow },
};

/** Opacity only — for media swaps and anything that must not move. */
export const bizFadeVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: bizTransition.fade },
};

/** The mobile sheet's travel. */
export const bizSheetVariants: Variants = {
  hidden: { opacity: 0, y: 24 },
  visible: { opacity: 1, y: 0, transition: bizTransition.sheet },
};

/**
 * `initial` for an entrance, honouring the visitor's motion preference.
 *
 * Use as `<motion.div {...businessMotion.entrance}>`. Under reduced motion the
 * element is simply present: no animation, and — importantly — no state in
 * which it is invisible and waiting.
 */
export interface BusinessMotion {
  reduced: boolean;
  /** Spread onto a `motion.*` element that uses `bizRiseVariants`. */
  entrance: { initial: false | 'hidden'; animate: 'visible' };
  /** Duration in seconds, zeroed under reduced motion. */
  duration: (seconds: number) => number;
}

export const useBusinessMotion = (): BusinessMotion => {
  // framer-motion's own media-query hook; SSR/jsdom safe (returns false when
  // matchMedia is absent).
  const reduced = useReducedMotion() === true;
  return {
    reduced,
    entrance: { initial: reduced ? false : 'hidden', animate: 'visible' },
    duration: (seconds: number) => (reduced ? 0 : seconds),
  };
};

/* ───────────────────────────────────────────────────────────────────────────
 * THE ECOSYSTEM'S MOTION
 * ───────────────────────────────────────────────────────────────────────────
 *
 * Four behaviours, and nothing else. Every one of them is transform or opacity,
 * because those are the two properties a compositor can animate without
 * re-laying out the page.
 *
 *   1. FLOAT      a slow, phase-offset bob. Sine, so it has no bounce and no
 *                 snap — an object that reverses abruptly reads as broken.
 *   2. RECEDE     scroll-linked. As the hero leaves, the cluster drifts apart and
 *                 dims very slightly, so the eye is handed to the next band
 *                 instead of being dragged away from it.
 *   3. INSPECT    drag an object and it lifts, brightens and reports itself;
 *                 release and it settles back. No rotation, no orbit.
 *   4. REVEAL     the cluster assembles once, from slightly outside its final
 *                 positions, in depth order.
 *
 * **This is layered visual inspection, not a 3D model.** Nothing here computes
 * perspective projection or depth sorting from a camera; the depth is stamped
 * into the artwork as scale, blur and opacity. Calling it a 3D viewer would be
 * the kind of overclaim this division must not make.
 *
 * Reduced motion: `useBusinessMotion().reduced` suppresses 1, 2 and 3 outright.
 * The objects are still there, still positioned, still clickable.
 */

/** Per-depth-band float amplitude, in pixels. Far objects move least. */
export const BIZ_FLOAT_AMPLITUDE = { far: 5, mid: 8, near: 11 } as const;

/** Per-depth-band resting blur, in pixels — the entire depth cue. */
export const BIZ_DEPTH_BLUR = { far: 1.6, mid: 0.5, near: 0 } as const;

/** Per-depth-band resting opacity. */
export const BIZ_DEPTH_OPACITY = { far: 0.62, mid: 0.85, near: 1 } as const;

/** One full float cycle. Slow enough to be ambience, not animation. */
export const BIZ_FLOAT_DURATION = 7.5;

/**
 * The scroll range over which the cluster recedes, as framer-motion
 * `offset` values: begin when the hero's bottom reaches the viewport bottom,
 * finish when it has left by a quarter.
 */
type ScrollOffset = 'start start' | 'end start';
export const BIZ_RECEDE_OFFSET: ScrollOffset[] = ['start start', 'end start'];

/**
 * How far the cluster spreads as it recedes, as a multiplier applied to each
 * object's distance from the composition centre. 1 = no change.
 */
export const BIZ_RECEDE_SPREAD = 1.22;

/** How much the cluster dims at full recede. Small on purpose. */
export const BIZ_RECEDE_OPACITY = 0.55;

/** The assembly's per-object stagger, in seconds. Capped by the component. */
export const BIZ_ECOSYSTEM_STAGGER = 0.055;
