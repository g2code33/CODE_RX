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
import { useSelection } from '../../lib/business/useSelection';

/** The chunk the showroom's separate Vite build emits. */
const SHOWROOM_URL = '/showroom/showroom.js';

type Phase = 'checking' | 'fallback' | 'starting' | 'ready' | 'failed';

interface ShowroomApi {
  dispose(): void;
  select(publicId: string | null): void;
  goTo(department: string): void;
  /** The page pushes its selection in; the showroom never keeps its own copy. */
  setSelectionUnits?: (units: Record<string, number>) => void;
  onAddToSelection?: (listener: (detail: {
    publicId: string; name: string; kind: 'product' | 'service' | 'package'; quantity: number;
  }) => void) => () => void;
  onInspectionChange?: (listener: (open: boolean) => void) => () => void;
  /** The same selection as lines, for the setup bench. Still one object. */
  setSelectionLines?: (lines: Array<{
    publicId: string; name: string; kind: 'product' | 'service' | 'package'; quantity: number;
  }>) => void;
  /** Bench mutations, performed here through `selection.ts`. */
  onSelectionCommand?: (listener: (command: SelectionCommand) => void) => () => void;
  /** Open the site's own selection panel — never a second one. */
  openSelectionPanel?: () => void;
}

/** A change the bench asks the site to make to its one selection. */
type SelectionCommand = {
  type: 'add' | 'remove' | 'setQuantity';
  publicId: string;
  name?: string;
  kind?: 'product' | 'service' | 'package';
  quantity?: number;
};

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
  /*
   * Frame statistics are for the suites, not the customer.
   *
   * Read once from the address bar: `?metrics=1` shows the engine's live readout, in
   * the standalone prototype page and here. A customer never sees it, and the suites
   * still can.
   */
  const showMetrics = typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('metrics') === '1';
  const selection = useSelection();
  const [phase, setPhase] = useState<Phase>('checking');
  const [reason, setReason] = useState<string>('engine-failed');
  const mountRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<ShowroomApi | null>(null);
  /** Guards against a second import resolving after unmount, which would mount
   *  a stage the user has already left — and leak its loop. */
  const aliveRef = useRef(true);

  /**
   * The selection's `add` and current units, held in refs.
   *
   * The engine registers its listener once, when the chunk resolves. Passing the
   * live `add` directly would freeze the first render's closure — and every add
   * after the first would be a no-op against a stale state. Refs keep the listener
   * stable and the data current.
   */
  const addRef = useRef(selection.add);
  addRef.current = selection.add;
  const setQtyRef = useRef(selection.setQty);
  setQtyRef.current = selection.setQty;
  const removeRef = useRef(selection.remove);
  removeRef.current = selection.remove;
  const openPanelRef = useRef(selection.openPanel);
  openPanelRef.current = selection.openPanel;

  /**
   * What the showroom is told about the selection: `publicId -> units`.
   *
   * The showroom does not own a selection and must never become a second cart, so
   * the page pushes this in and the panel reads it. Derived from the one model in
   * `selection.ts`.
   */
  const units = selection.state.lines.reduce<Record<string, number>>((acc, line) => {
    acc[line.publicId] = line.quantity;
    return acc;
  }, {});
  const unitsRef = useRef(units);
  unitsRef.current = units;

  /**
   * The selection as lines, for the bench.
   *
   * Derived from the same `state.lines` the panel reads. It is passed through as-is
   * rather than recomputed into a new shape, so there is one description of a line in
   * the whole division.
   */
  const lines = selection.state.lines.map((line) => ({
    publicId: line.publicId,
    name: line.name,
    kind: line.kind,
    quantity: line.quantity,
  }));
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const linesKey = JSON.stringify(lines);
  /** Serialised so the effect below only fires on a real change, not on new identity. */
  const unitsKey = JSON.stringify(units);

  useEffect(() => {
    aliveRef.current = true;
    const refusal = quickRefusal();
    if (refusal) {
      setReason(refusal);
      setPhase('fallback');
      return () => { aliveRef.current = false; };
    }
    /**
     * Is the engine already in hand?
     *
     * The service worker keeps `/showroom/showroom.js` in its own cache, so an
     * offline visitor who has opened the room once still has it. `navigator.onLine`
     * is not the question — on a shop floor it reports "online" on a hotspot with
     * no route out, and it reports "offline" for a laptop whose Wi-Fi is off while
     * the engine sits in the cache. Asking the cache is the only honest check, and
     * a first visit offline is still handled by the catch below.
     */
    const engineCached = async (): Promise<boolean> => {
      try {
        if (!('caches' in window)) return false;
        const cache = await caches.open('code-rx-showroom-engine');
        return Boolean(await cache.match(SHOWROOM_URL));
      } catch {
        return false;
      }
    };

    setPhase('starting');

    // The dynamic import is the whole architecture in one line: the engine is
    // requested here and nowhere else, so no other page can pull it in.
    //
    // It is attempted twice before the room is called broken. A single aborted
    // chunk request — a tunnel, a proxy, a suspended tab — used to throw the
    // customer straight onto the catalogue page and read as "the showroom is
    // down", which is not what had happened.
    const loadEngine = () => import(/* @vite-ignore */ SHOWROOM_URL as string);
    const attempt = async () => {
      try {
        return await loadEngine();
      } catch (first) {
        // A cached copy is served by the worker without touching the network, so
        // this retry is genuinely a second chance rather than the same request.
        if (!(await engineCached())) throw first;
        return loadEngine();
      }
    };

    attempt()
      .then(() => {
        if (!aliveRef.current) return;
        const host = mountRef.current as HostElement | null;
        if (!host) return;
        // The chunk boots itself on import when it finds its host element.
        //
        // It builds the room first and reads the catalogue afterwards, so the
        // signal is about the engine, not the network. That ordering is the fix
        // for the opposite design: waiting for the catalogue meant a cold Worker
        // (which bootstraps the catalogue schema on its first request) could keep
        // the page on "Building the room" until this timeout expired, and the
        // customer was told the showroom "could not download" when it had in fact
        // downloaded fine and was only waiting for a database.
        const booted = host.__showroom
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              let done = false;
              const finish = () => { if (!done) { done = true; resolve(); } };
              host.addEventListener('showroom:engine-ready', finish, { once: true });
              // Belt and braces: a script that never signals must not hang the
              // page in 'starting' for ever. Generous, because this is now only a
              // guard against a chunk that failed to evaluate at all — the slow
              // path it used to cover is gone.
              window.setTimeout(finish, 20000);
            });
        return booted.then(() => {
        const api = host.__showroom ?? null;
        if (!api) {
          setReason('engine-failed');
          setPhase('fallback');
          return;
        }
        apiRef.current = api;
        // The engine asks the page to perform the addition; the page owns the
        // selection, so there is exactly one cart and one storage key.
        api.onAddToSelection?.((detail) => {
          addRef.current({
            publicId: detail.publicId,
            kind: detail.kind,
            name: detail.name,
            quantity: detail.quantity,
          });
        });
        api.setSelectionUnits?.(unitsRef.current);
        api.setSelectionLines?.(linesRef.current);
        // "Review your selection" on the bench opens the division's one panel. The
        // showroom does not render a selection list of its own, so there is nothing
        // that could disagree with the panel the rest of the site uses.
        host.addEventListener('showroom:open-selection', onOpenSelection);
        openPanelRef.current = selection.openPanel;
        // Every bench mutation is performed here, through the same functions the
        // catalogue and the Studio call. The showroom never touches storage and never
        // keeps its own copy, so a product added in the room and one added on the
        // catalogue page are the same line by construction.
        // Two channels, because they mean different things and neither duplicates
        // the other:
        //   · `onAddToSelection` — a single product the customer inspected and added,
        //     which the showroom then reveals in place;
        //   · `onSelectionCommand` — an explicit add/remove/setQuantity from the setup
        //     bench, which the page executes verbatim.
        // Both end in `selection.ts`, so the merge rules apply to either path.
        api.onSelectionCommand?.((command: SelectionCommand) => {
          if (command.type === 'remove') {
            removeRef.current(command.publicId);
            return;
          }
          if (command.type === 'setQuantity') {
            if (typeof command.quantity === 'number') {
              setQtyRef.current(command.publicId, command.quantity);
            }
            return;
          }
          addRef.current({
            publicId: command.publicId,
            kind: command.kind ?? 'product',
            name: command.name ?? command.publicId,
            quantity: command.quantity ?? 1,
          });
        });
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
        });
      })
      .catch(async () => {
        if (!aliveRef.current) return;
        // Say which one it was. "The 3D showroom could not download" is true but
        // unhelpful when the actual cause is that there is no connection.
        setReason(await engineCached() ? 'engine-failed' : (navigator.onLine === false ? 'offline' : 'engine-failed'));
        setPhase('fallback');
      });

    return () => {
      aliveRef.current = false;
      apiRef.current?.dispose();
      apiRef.current = null;
    };
  }, []);

  /**
   * The bench asks for the selection panel; the shell owns it.
   *
   * Stable across renders so the effect below can add and remove the same identity.
   * The showroom never touches React state directly — it emits an event, and the
   * shell does what the rest of the division does when a customer reviews a
   * selection.
   */
  const onOpenSelection = useCallback(() => {
    openPanelRef.current();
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
    host.addEventListener('showroom:open-selection', onOpenSelection);
    return () => {
      host.removeEventListener('showroom:open-selection', onOpenSelection);
      host.removeEventListener('showroom:refused', onRefused);
      host.removeEventListener('showroom:failed', onFailed);
    };
  }, [phase, onOpenSelection]);

  /**
   * Push every selection change into the showroom.
   *
   * This is what makes "2 in your selection" true inside the panel, including for
   * lines added on the catalogue page before the showroom was opened. It is a
   * push, not a poll: the showroom has no way to read storage and no reason to.
   */
  useEffect(() => {
    apiRef.current?.setSelectionUnits?.(unitsRef.current);
    apiRef.current?.setSelectionLines?.(linesRef.current);
  }, [unitsKey, linesKey]);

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

  /*
   * The room is the page.
   *
   * It used to be a 976x700 card floating in a page: a 69px division header, a
   * strip of chrome above it, a footer 311px below it, rounded corners and a
   * border. The founder's sentence for it was "the showroom must cover the
   * entire page", and that is what this is — the mount fills the viewport
   * underneath the division's one control strip and nothing else is on screen.
   *
   * Height is expressed as `100dvh` minus the header, via a custom property, so
   * the room is the viewport on every device rather than a fraction of it. The
   * fallback for a browser without `dvh` is `100vh`, which is the old behaviour
   * rather than a broken layout.
   */
  return (
    <div data-testid="showroom-shell" className="showroom-page">
      {/* The only chrome over the room: one way back, and what to do next. It
          floats on the canvas instead of sitting above it, so no pixel of height
          is spent on a toolbar. */}
      <div className="showroom-page-bar">
        <button
          type="button"
          onClick={exit}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white/90 px-3 py-1.5 text-xs font-semibold text-slate-700 backdrop-blur hover:border-slate-300"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Catalogue
        </button>
        {/* One control, nothing else. The room carries its own department bar,
            zone label and selection pill; a sentence up here only fought them for
            the same corner of the screen. */}
        <span aria-hidden="true" />
      </div>

      <div className="showroom-page-stage">
        <div
          id="showroom-root"
          ref={mountRef}
          data-state={busy ? 'starting' : 'ready'}
          className="showroom-page-canvas relative h-full w-full overflow-hidden bg-[#f2f0ec]"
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

            {/*
              Frame statistics for the suites, not for the customer.

              This used to sit in the corner of the room showing frame rate, draw calls
              and the resident model count to anyone browsing. That is instrumentation,
              and a business owner looking at a showroom should not be shown "0.8 fps ·
              248 calls". It is kept in the DOM — the visual and performance suites
              read it — but it is not rendered unless `?metrics=1` asks for it.
            */}
            <p
              id="showroom-metrics"
              aria-hidden="true"
              hidden={!showMetrics}
              className="absolute bottom-3 left-3 rounded bg-white/70 px-1.5 py-1 font-mono text-[10.5px] text-slate-500"
            />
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
