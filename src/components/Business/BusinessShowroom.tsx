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
let showroomMountSequence = 0;

type Phase = 'checking' | 'fallback' | 'starting' | 'ready' | 'failed';
type ShowroomWorker = ServiceWorker | null;
interface ShowroomWorkerReply {
  type?: string;
  ready?: boolean;
  version?: string | null;
  status?: string;
  reason?: string;
  failedAsset?: string | null;
  assetCount?: number;
}

const networkPreferences = () => {
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string; downlink?: number };
  }).connection;
  return {
    saveData: Boolean(connection?.saveData),
    effectiveType: connection?.effectiveType ?? 'unknown',
    downlink: connection?.downlink ?? null,
  };
};

const showroomWorker = async (): Promise<ShowroomWorker> => {
  if (!('serviceWorker' in navigator)) return null;
  try {
    if (navigator.serviceWorker.controller) return navigator.serviceWorker.controller;
    const registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 3500)),
    ]);
    return registration ? registration.active : null;
  } catch { return null; }
};

const askShowroomWorker = async (
  worker: ShowroomWorker,
  message: Record<string, unknown>,
  timeoutMs = 5000,
): Promise<ShowroomWorkerReply | null> => {
  if (!worker) return null;
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => {
      channel.port1.close();
      resolve(null);
    }, timeoutMs);
    channel.port1.onmessage = (event: MessageEvent<ShowroomWorkerReply>) => {
      window.clearTimeout(timer);
      channel.port1.close();
      resolve(event.data ?? null);
    };
    try { worker.postMessage(message, [channel.port2]); }
    catch {
      window.clearTimeout(timer);
      channel.port1.close();
      resolve(null);
    }
  });
};

const isNetworkImportError = (error: unknown): boolean =>
  /failed to fetch dynamically imported module|importing a module script failed|networkerror|loading chunk|fetch failed/i
    .test(String((error as Error | null)?.message ?? error ?? ''));

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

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
  'engine-failed': 'The 3D showroom could not be started. Your catalogue is still available below.',
  'engine-network': 'The showroom could not be reached after several attempts. Your catalogue is still available below.',
  'engine-evaluation': 'The showroom files arrived but could not be started. Your catalogue is still available below.',
  'engine-initialization': 'The 3D room could not finish starting on this device. Your catalogue is still available below.',
  offline: 'You are offline and this device has no complete saved showroom yet. Your catalogue is still available below.',
  'cache-unavailable': 'This browser cannot save the showroom for offline use. It will try to open online.',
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
  const moduleInstanceRef = useRef<string>('');
  if (!moduleInstanceRef.current) {
    moduleInstanceRef.current = `${Date.now().toString(36)}-${++showroomMountSequence}`;
  }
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

  const loadGenerationRef = useRef(0);

  useEffect(() => {
    const generation = ++loadGenerationRef.current;
    aliveRef.current = true;
    let readyTimer = 0;
    const isCurrent = () => aliveRef.current && generation === loadGenerationRef.current;
    const setFallback = (nextReason: string, failedAsset?: string | null) => {
      if (!isCurrent()) return;
      const host = mountRef.current;
      if (host) {
        host.dataset.loadFailure = nextReason;
        if (failedAsset) host.dataset.failedAsset = failedAsset;
      }
      setReason(nextReason);
      setPhase('fallback');
    };

    setPhase('starting');
    const load = async () => {
      const host = mountRef.current as HostElement | null;
      if (!host) return;
      const preferences = networkPreferences();
      const worker = await showroomWorker();
      const status = await askShowroomWorker(worker, { type: 'showroom-status' }, 5000);
      if (!isCurrent()) return;

      const cachedBuildReady = status?.ready === true;
      const dataRestricted = Boolean(quickRefusal());
      host.dataset.engineVersion = status?.version ?? 'not-cached';
      host.dataset.engineSource = cachedBuildReady ? 'cache' : 'network-pending';
      host.dataset.cacheStatus = cachedBuildReady ? 'complete' : 'not-ready';
      console.info('[code-rx] Showroom runtime', {
        version: status?.version ?? null,
        source: cachedBuildReady ? 'cache' : 'network',
        complete: cachedBuildReady,
        assets: status?.assetCount ?? 0,
      });

      // Check the complete build before Data Saver or offline status. A previously
      // saved showroom is usable without spending a byte from the current network.
      if (!cachedBuildReady && dataRestricted) {
        const refusal = quickRefusal();
        setFallback(refusal ?? 'cache-unavailable');
        return;
      }

      let updateResult: ShowroomWorkerReply | null = null;
      if (worker && !dataRestricted) {
        const cacheRequest = askShowroomWorker(worker, {
          type: 'showroom-precache',
          ...preferences,
          reason: 'open',
        }, 12_000);
        if (!cachedBuildReady) {
          // On a first visit give the complete, integrity-checked build a short
          // head start. If the network is slow, continue to the normal loader
          // rather than making a partial cache a prerequisite for going online.
          updateResult = await cacheRequest;
          if (updateResult?.status === 'cached' || updateResult?.status === 'updated'
            || updateResult?.status === 'already-current') {
            host.dataset.engineVersion = updateResult.version ?? 'unknown';
            host.dataset.engineSource = 'cache';
            host.dataset.cacheStatus = 'complete';
          }
        } else {
          // Existing saved build is used immediately; any newer manifest is
          // fetched and committed in the background without interrupting it.
          void cacheRequest.then((result) => {
            if (!result || !isCurrent()) return;
            host.dataset.updateStatus = result.status ?? 'unknown';
            if (result.version) host.dataset.latestEngineVersion = result.version;
            if (result.failedAsset) host.dataset.failedAsset = result.failedAsset;
            console.info('[code-rx] Showroom update', {
              status: result.status ?? 'unknown',
              version: result.version ?? null,
              failedAsset: result.failedAsset ?? null,
            });
          });
        }
      }

      if (!isCurrent()) return;
      // The page module has side effects that attach one Stage to the current
      // host. A stable per-mount query makes browser module caching reusable
      // within this mount, while re-entry gets a fresh module evaluation; the
      // service worker normalizes to the manifest path and serves its saved copy.
      const moduleUrl = `${SHOWROOM_URL}?instance=${encodeURIComponent(moduleInstanceRef.current)}`;
      const loadEngine = () => import(/* @vite-ignore */ moduleUrl as string);
      let importError: unknown = null;
      let loaded = false;
      for (let attempt = 0; attempt < 3 && !loaded; attempt += 1) {
        try {
          await loadEngine();
          loaded = true;
        } catch (error) {
          importError = error;
          if (!isNetworkImportError(error) || attempt === 2) break;
          // Bounded exponential retry gives a transient connection a chance to
          // recover. It does not retry syntax/evaluation or WebGL failures.
          await wait([300, 900][attempt]);
          if (!isCurrent()) return;
        }
      }
      if (!loaded) {
        const networkFailure = isNetworkImportError(importError);
        const reason = navigator.onLine === false ? 'offline'
          : networkFailure ? 'engine-network' : 'engine-evaluation';
        setFallback(reason, updateResult?.failedAsset);
        return;
      }
      if (!isCurrent()) return;

      // Dynamic import resolves only after the entry and its static dependency
      // graph have evaluated. If that succeeded but the host was not booted, the
      // failure is initialization—not a download failure.
      const api = host.__showroom ?? null;
      if (!api) {
        setFallback(host.dataset.reason === 'no-webgl' ? 'no-webgl' : 'engine-initialization');
        return;
      }
      apiRef.current = api;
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
      host.addEventListener('showroom:open-selection', onOpenSelection);
      openPanelRef.current = selection.openPanel;
      api.onSelectionCommand?.((command: SelectionCommand) => {
        if (command.type === 'remove') {
          removeRef.current(command.publicId);
          return;
        }
        if (command.type === 'setQuantity') {
          if (typeof command.quantity === 'number') setQtyRef.current(command.publicId, command.quantity);
          return;
        }
        addRef.current({
          publicId: command.publicId,
          kind: command.kind ?? 'product',
          name: command.name ?? command.publicId,
          quantity: command.quantity ?? 1,
        });
      });

      const waitForRoom = (): Promise<'ready' | 'refused' | 'failed' | 'timeout'> => new Promise((resolve) => {
        const currentState = host.dataset.state;
        if (currentState === 'ready') { resolve('ready'); return; }
        if (currentState === 'refused') { resolve('refused'); return; }
        if (currentState === 'failed') { resolve('failed'); return; }
        let settled = false;
        const finish = (state: 'ready' | 'refused' | 'failed' | 'timeout') => {
          if (settled) return;
          settled = true;
          window.clearTimeout(readyTimer);
          host.removeEventListener('showroom:ready', onReady);
          host.removeEventListener('showroom:refused', onRefused);
          host.removeEventListener('showroom:failed', onFailed);
          resolve(state);
        };
        const onReady = () => finish('ready');
        const onRefused = () => finish('refused');
        const onFailed = () => finish('failed');
        host.addEventListener('showroom:ready', onReady, { once: true });
        host.addEventListener('showroom:refused', onRefused, { once: true });
        host.addEventListener('showroom:failed', onFailed, { once: true });
        // This is a renderer-initialization guard, not a network timeout. Real
        // engine errors settle through the events above; keep the loading state
        // until the renderer reports readiness or failure.
        readyTimer = window.setTimeout(() => finish('timeout'), 45_000);
        if (host.dataset.state === 'ready') finish('ready');
      });

      const roomState = await waitForRoom();
      if (!isCurrent()) return;
      if (roomState === 'ready') {
        host.dataset.loadFailure = '';
        setPhase('ready');
      } else if (roomState === 'refused' || roomState === 'failed') {
        setFallback(host.dataset.reason ?? (roomState === 'refused' ? 'no-webgl' : 'engine-initialization'));
      } else {
        setFallback('engine-initialization');
      }
    };

    void load().catch((error: unknown) => {
      if (!isCurrent()) return;
      const host = mountRef.current;
      // Keep stack traces in local developer diagnostics only; never put them in
      // customer-facing copy or DOM attributes.
      console.warn('[code-rx] Showroom startup failed', (error as Error)?.name ?? 'unknown');
      setFallback(host?.dataset.state === 'ready' ? 'engine-initialization'
        : navigator.onLine === false ? 'offline' : 'engine-evaluation');
    });

    return () => {
      aliveRef.current = false;
      loadGenerationRef.current += 1;
      window.clearTimeout(readyTimer);
      const host = mountRef.current as HostElement | null;
      if (apiRef.current) {
        if (host) {
          // Tell the module instance attached to this exact host to dispose and
          // release its document listener, without affecting another showroom.
          host.dispatchEvent(new Event('showroom:host-dispose'));
          if (host.__showroom === apiRef.current) {
            apiRef.current.dispose();
            delete host.__showroom;
          }
        } else {
          apiRef.current.dispose();
        }
      }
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
