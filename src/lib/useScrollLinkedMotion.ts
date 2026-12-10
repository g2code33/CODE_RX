import { useEffect, useState } from 'react';

/**
 * Whether scroll-linked motion should run at all.
 *
 * Three separate reasons to say no, and every one of them is a real visitor:
 *
 *   1. **Reduced motion.** The visitor has asked the operating system not to
 *      animate things. Scroll-linked transforms are the most nauseating kind, so
 *      they stop entirely rather than merely slowing down.
 *   2. **Coarse pointers.** On a phone, a long scroll is the primary gesture. A
 *      composition that drifts and spreads under the thumb makes the page feel
 *      like it is fighting back — exactly the "large parallax on mobile"
 *      complaint the brief names.
 *   3. **Battery saver.** Where `navigator.connection.saveData` is set, the
 *      visitor has asked for less work, and scroll-linked transforms are work.
 *
 * The hook deliberately returns `false` on the server and on the first render,
 * so the animated path is never the one that runs before we know the answer —
 * that ordering is what prevents a flash of motion for someone who asked for
 * none.
 *
 * It does not disable the hero's assembly or the drag-to-inspect gesture; those
 * are explicit interactions, not ambient motion. It gates the *scroll-linked*
 * part only.
 */
export const useScrollLinkedMotion = (): boolean => {
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const coarse = window.matchMedia('(pointer: coarse)');
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;

    const evaluate = () => {
      setAllowed(!reduced.matches && !coarse.matches && connection?.saveData !== true);
    };

    evaluate();

    // React to the OS setting changing mid-visit — a visitor who enables
    // reduced motion should not have to reload to be believed.
    const onChange = () => evaluate();
    reduced.addEventListener?.('change', onChange);
    coarse.addEventListener?.('change', onChange);

    return () => {
      reduced.removeEventListener?.('change', onChange);
      coarse.removeEventListener?.('change', onChange);
    };
  }, []);

  return allowed;
};
