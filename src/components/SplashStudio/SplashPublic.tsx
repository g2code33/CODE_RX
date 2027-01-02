/**
 * CODE Rx — the Splash as an entry point sees it (M14).
 *
 * A team link, a share link, a participant's own link and a published game's
 * public page each know a different credential, so each asks a different
 * endpoint — and every one of them returns the same server projection that
 * `SplashPreview` renders. Nothing is decided in the browser.
 *
 * Silence is deliberate: when a game has no published Splash, or the link is
 * not entitled to one, this renders nothing at all and the screen behind it is
 * exactly what it was before M14.
 */

import { useEffect, useRef, useState } from 'react';
import { SplashPreview } from './SplashPreview';
import { splashView, type SplashSurface, type SplashView } from '../../lib/splash';

export const SplashPublic = ({ surface, onLoaded }: { surface: SplashSurface; onLoaded?: (view: SplashView | null) => void }) => {
  const [view, setView] = useState<SplashView | null>(null);
  const [attempted, setAttempted] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // The surface identity, not the object identity, decides when to refetch.
  const key = surface.kind === 'public' ? `public:${surface.publicId}` : `${surface.kind}:${surface.token}`;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await splashView(surface);
        if (cancelled || !mounted.current) return;
        setView(result.splash ?? null);
        onLoaded?.(result.splash ?? null);
      } catch {
        // A missing Splash is not an error a participant should be shown.
        if (!cancelled && mounted.current) setView(null);
      } finally {
        if (!cancelled && mounted.current) setAttempted(true);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!attempted || !view) return null;

  return (
    <section className="mx-auto w-full max-w-3xl px-4 py-6" data-testid="splash-public" data-surface={surface.kind}>
      <SplashPreview view={view} />
    </section>
  );
};

export default SplashPublic;
