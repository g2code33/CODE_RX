/**
 * The site's side of the showroom: the door, the loader, and the fallback.
 *
 * This file is in the *main* bundle, so it must stay small and must never
 * import the engine. It carries no three.js, no scene and no geometry — only the
 * decision about whether to fetch `/showroom/showroom.js` and the code that
 * mounts it into the host element once it arrives.
 *
 * Two rules it exists to enforce:
 *
 *   1. **The catalogue is not behind the showroom.** This component renders the
 *      normal product list first, from the same API the catalogue uses. The 3D
 *      room replaces the *view*, not the data, and if it never loads the list is
 *      still on screen and still usable.
 *   2. **Leaving releases everything.** `dispose()` calls into the engine's own
 *      dispose and then drops the element, so exiting the showroom stops the
 *      animation loop, frees the GPU buffers and releases the WebGL context.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Box, Loader2 } from 'lucide-react';

/** The chunk the showroom's separate Vite build emits. */
const SHOWROOM_URL = '/showroom/showroom.js';

type Phase = 'checking' | 'fallback' | 'starting' | 'ready' | 'failed';

interface ShowroomApi {
  dispose(): void;
  select(index: number): void;
}

interface HostElement extends HTMLElement {
  __showroom?: ShowroomApi;
}

export interface BusinessShowroomProps {
  /** Leaves the showroom entirely, back to the catalogue. */
  onExit: () => void;
  /** The products to offer when 3D is unavailable, already loaded by the page. */
  fallback: ReactNode;
}

/**
 * Refusal lives here as well as in the engine, on purpose.
 *
 * The engine's own gate runs after the download, which is too late to save the
 * bytes — a Data Saver customer should not pay 148 KB to be told no. This cheap
 * check runs first, and the engine's gate stays as the second line of defence
 * for anything this one cannot see (a blocked GL context, a lost driver).
 */
const quickRefusal = (): 'reduced-data' | 'slow-network' | null => {
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  }).connection;
  if (connection?.saveData) return 'reduced-data';
  if (connection?.effectiveType === 'slow-2g' || connection?.effectiveType === '2g') return 'slow-network';
  return null;
};

const REFUSAL_COPY: Record<string, string> = {
  'reduced-data': 'Data Saver is on, so the 3D showroom is paused and the catalogue is shown instead.',
  'slow-network': 'This connection is too slow for the 3D showroom, so the catalogue is shown instead.',
  'no-webgl': 'This browser cannot display 3D graphics, so the catalogue is shown instead.',
  'lost-context': 'The 3D view stopped responding and has been closed. Your selection is unchanged.',
  'engine-failed': 'The 3D showroom could not download, so the catalogue is shown instead.',
  offline: 'You are offline, so the catalogue is shown instead.',
};

export const BusinessShowroom = ({ onExit, fallback }: BusinessShowroomProps) => {
  const [phase, setPhase] = useState<Phase>('checking');
  const [reason, setReason] = useState<string>('engine-failed');
  const mountRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<ShowroomApi | null>(null);
  /** Guards against a second import resolving after unmount, which would mount
   *  a stage the user has already left — and leak its loop. */
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    const refusal = quickRefusal();
    if (refusal) {
      setReason(refusal);
      setPhase('fallback');
      return () => { aliveRef.current = false; };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setReason('offline');
      setPhase('fallback');
      return () => { aliveRef.current = false; };
    }

    setPhase('starting');

    // The dynamic import is the whole architecture in one line: the engine is
    // requested here and nowhere else, so no other page can pull it in.
    import(/* @vite-ignore */ SHOWROOM_URL as string)
      .then(() => {
        if (!aliveRef.current) return;
        const host = mountRef.current as HostElement | null;
        if (!host) return;
        // The chunk boots itself on import when it finds its host element.
        const api = host.__showroom ?? null;
        if (!api) {
          setReason('engine-failed');
          setPhase('fallback');
          return;
        }
        apiRef.current = api;
        // The engine may already have refused *during* its own boot — it runs
        // synchronously on import, so its `showroom:refused` event fires before
        // this promise resolves. Setting 'ready' unconditionally here overrode
        // that refusal and left the customer looking at a dead canvas with an
        // error message floating over it. The engine's own state is the truth.
        const engineState = host.dataset.state;
        if (engineState === 'refused' || engineState === 'failed') {
          setReason(host.dataset.reason ?? 'engine-failed');
          setPhase('fallback');
          return;
        }
        setPhase('ready');
      })
      .catch(() => {
        if (!aliveRef.current) return;
        setReason('engine-failed');
        setPhase('fallback');
      });

    return () => {
      aliveRef.current = false;
      apiRef.current?.dispose();
      apiRef.current = null;
    };
  }, []);

  // The engine reports refusal and failure by event, because those happen after
  // this component's own check and are the engine's to describe.
  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;
    const onRefused = (event: Event) => {
      const detail = (event as CustomEvent).detail as { reason?: string } | undefined;
      setReason(detail?.reason ?? 'engine-failed');
      setPhase('fallback');
    };
    const onFailed = (event: Event) => {
      const detail = (event as CustomEvent).detail as { reason?: string } | undefined;
      setReason(detail?.reason ?? 'lost-context');
      setPhase('fallback');
    };
    host.addEventListener('showroom:refused', onRefused);
    host.addEventListener('showroom:failed', onFailed);
    return () => {
      host.removeEventListener('showroom:refused', onRefused);
      host.removeEventListener('showroom:failed', onFailed);
    };
  }, [phase]);

  const exit = useCallback(() => {
    apiRef.current?.dispose();
    apiRef.current = null;
    onExit();
  }, [onExit]);

  // `checking` is the same visual as `starting`: the page must never flash a
  // blank box while it decides what it is.
  const busy = phase === 'checking' || phase === 'starting';

  if (phase === 'fallback') {
    return (
      <div data-testid="showroom-fallback">
        <div className="mx-auto max-w-5xl px-4 pt-6 sm:px-6">
          <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3">
            <Box className="mt-0.5 h-4 w-4 flex-none text-slate-400" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-700">
                {REFUSAL_COPY[reason] ?? REFUSAL_COPY['engine-failed']}
              </p>
              <button
                type="button"
                onClick={onExit}
                className="mt-1 text-xs font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-800"
              >
                Back to the catalogue
              </button>
            </div>
          </div>
        </div>
        {fallback}
      </div>
    );
  }

  return (
    <div data-testid="showroom-shell" className="relative">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <button
          type="button"
          onClick={exit}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-slate-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Catalogue
        </button>
        <p className="text-xs font-medium text-slate-500">3D showroom — prototype</p>
      </div>

      {/* The engine's mount point. Its height is fixed here rather than by the
          engine, so the page does not reflow when the canvas arrives. */}
      <div
        className="relative mx-auto max-w-5xl px-4 sm:px-6"
        style={{ paddingBottom: '0.75rem' }}
      >
        <div
          id="showroom-root"
          ref={mountRef}
          data-state={busy ? 'starting' : 'ready'}
          className="relative overflow-hidden rounded-2xl border border-slate-200 bg-[#f2f0ec] shadow-sm"
          style={{ height: 'min(78vh, 700px)' }}
        >
          <canvas
            id="showroom-canvas"
            tabIndex={0}
            role="application"
            aria-label="Interactive 3D showroom. Use the arrow keys to look around, or select a product from the list."
            className="block h-full w-full outline-none"
          />
          <div id="showroom-hud" className="pointer-events-none absolute inset-0 flex flex-col justify-between">
            <p
              id="showroom-zone-label"
              aria-live="polite"
              className="absolute left-3 top-3 max-w-[44vw] truncate rounded-full border border-slate-900/10 bg-white/70 px-3 py-1.5 text-[11px] font-semibold text-slate-600 backdrop-blur"
              style={{ pointerEvents: 'none' }}
            >
              Whole showroom
            </p>
            <div
              id="showroom-selection"
              aria-live="polite"
              className="absolute right-4 top-4 inline-flex max-w-[58vw] items-center gap-2 rounded-full border border-slate-900/10 bg-white/85 px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-sm backdrop-blur"
              style={{ pointerEvents: 'none' }}
            >
              <span id="showroom-selection-dot" aria-hidden="true" className="h-1.5 w-1.5 flex-none rounded-full bg-slate-400" />
              <span id="showroom-selection-label" className="truncate">Showroom</span>
            </div>

            <p
              id="showroom-status"
              role="status"
              className="absolute left-1/2 top-1/2 max-w-[88%] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-slate-900/10 bg-white/95 px-4 py-3 text-center text-sm leading-relaxed text-slate-600 shadow-lg empty:hidden"
            />

            <div id="showroom-controls" data-mode="room" className="mt-auto flex flex-col items-center gap-2.5 px-4 pb-4">
              <p
                id="showroom-repr-note"
                hidden
                className="max-w-[90%] rounded-full border border-slate-900/10 bg-white/85 px-3 py-1 text-center text-[11px] font-medium text-slate-600"
              />
              <div
                id="showroom-product-list"
                role="group"
                aria-label="Products in this department"
                className="flex max-h-[84px] max-w-[680px] flex-wrap justify-center gap-2 overflow-y-auto"
                style={{ pointerEvents: 'auto' }}
              />
              <button
                id="showroom-back"
                type="button"
                hidden
                className="rounded-full border border-slate-900/10 bg-white/90 px-4 py-2 text-xs font-semibold text-slate-800"
                style={{ pointerEvents: 'auto' }}
              >
                Back to the room
              </button>
              {/* Built by the chunk from `layout.ts`: eight departments, never
                  scrolling horizontally. The host supplies the container only, so
                  the names cannot drift from the department table. */}
              <nav
                id="showroom-departments"
                aria-label="Departments"
                className="flex max-w-[calc(100vw-24px)] flex-nowrap items-center gap-0.5 rounded-full border border-slate-900/10 bg-white/92 p-1.5 shadow-lg backdrop-blur"
                style={{ pointerEvents: 'auto' }}
              />
            </div>

            <p id="showroom-metrics" aria-hidden="true" className="absolute bottom-3 left-3 rounded bg-white/70 px-1.5 py-1 font-mono text-[10.5px] text-slate-500" />
          </div>
        </div>
      </div>

      {busy && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
          <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/95 px-3 py-1.5 text-xs font-medium text-slate-600 shadow-sm">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Building the room
          </span>
        </div>
      )}
    </div>
  );
};
