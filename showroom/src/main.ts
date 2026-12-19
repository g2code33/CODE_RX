/**
 * Showroom entry point.
 *
 * Owns the engine lifecycle — `boot()`, `dispose()`, refusal by event — and
 * provides the full department experience:
 *
 *   - a bottom-centred floating category bar with all seven departments,
 *   - a persistent selection indicator that survives department changes,
 *   - a product list for the current department,
 *   - honest labels for representational items (software, services).
 *
 * All names and categories come from `layout.ts` / `catalogue.ts`, which are
 * checked against the live catalogue by the test suite. Nothing is invented here.
 */

import { ensureStyles } from './styles';
import { assessCapability, failureMessage, type ShowroomRefusal } from './capability';
import { Stage, type StageMetrics } from './stage';
import { BAR_ORDER, DEPARTMENTS, departmentById, type DepartmentId } from './layout';
import { ZONES, PLACEMENT_INDEX, placementOf, neighboursOf, visibleZones, setGallery, setProducts, photographableCount, nameOfProduct, photosOf } from './catalogue';
import { PhotoViewer } from './photos';
import type { PublishedModel } from './models3d';
import { InspectionSource } from './inspection-data';
import { InspectionPanel } from './inspection-panel';
import { SetupBench, type BenchState } from './setup-bench';
import { ServicesStation, toServiceSummary, type ServicesState } from './services-station';
import { checkPairings, isBenchable, type BenchProduct, type PairingNote } from './setup-data';

interface ShowroomHost {
  dispose(): void;
  select(publicId: string | null): void;
  goTo(department: DepartmentId): void;
  /**
   * Rebuild the room from a catalogue that has just arrived.
   *
   * The room boots before its catalogue does (see the boot block at the bottom of
   * this file), so it has to be told when the contents turn up. Optional because
   * the refusal stubs return only the three methods a page needs to not crash:
   * an engine that never built a room has no room to reload.
   */
  reloadCatalogue?(): void;
  /** Revalidate the server's versioned model listing without rebuilding the room. */
  refreshModels?(): Promise<void>;
  /**
   * The selection the showroom has asked the site to hold.
   *
   * The showroom does not own the selection — `selection.ts` does, and the site is
   * what persists it. So the showroom emits an intent and the site performs it;
   * nothing here writes storage, and a second cart is never created.
   */
  onAddToSelection?: (listener: (detail: {
    publicId: string; name: string; kind: 'product' | 'service' | 'package'; quantity: number;
  }) => void) => () => void;
  /** Called when the inspection opens or closes, so the page can react (e.g. focus). */
  onInspectionChange?: (listener: (open: boolean) => void) => () => void;
  /** The page's current selection, so the panel can say "2 in your selection". */
  setSelectionUnits?: (units: Record<string, number>) => void;

  /**
   * The selection as lines, pushed by the page whenever it changes.
   *
   * `setSelectionUnits` gives counts, which is enough for the panel's "2 in your
   * selection" line but not for a bench, which has to show *which* records and let
   * the customer change quantities and remove them. Both are pushes of the site's
   * one selection; neither is a copy of it, and nothing here is ever written back
   * to storage.
   */
  setSelectionLines?: (lines: Array<{ publicId: string; name: string; kind: 'product' | 'service' | 'package'; quantity: number }>) => void;

  /** The page performs these, because `selection.ts` owns the rules. */
  onSelectionCommand?: (listener: (command: {
    type: 'add' | 'remove' | 'setQuantity';
    publicId: string;
    name?: string;
    kind?: 'product' | 'service' | 'package';
    quantity?: number;
  }) => void) => () => void;

  /** Open the site's own selection panel. Never a second one. */
  openSelectionPanel?: () => void;
  /**
   * Read-only measurement for browser suites.
   *
   * They need to know where products land *on screen*, which no DOM assertion can
   * answer. Framing and counters only — no setters, no scene graph. The 3D is
   * still not the source of truth for any catalogue fact.
   */
  probe?: {
    framing(department: DepartmentId): ReturnType<Stage['framing']> | null;
    cameraPose(): ReturnType<Stage['cameraPose']> | null;
    support(department: DepartmentId): ReturnType<Stage['support']> | null;
    subjectBounds(): ReturnType<Stage['subjectBounds']>;
    freeFrame(): { left: number; top: number; right: number; bottom: number };
    inspectionState(): ReturnType<Stage['inspectionState']>;
    /** Test-only: run the composition solver now and report whether it landed. */
    forceReframe(): boolean;
    department(): DepartmentId;
    selection(): string | null;
    bench(): { open: boolean; lines: string[]; notes: PairingNote[] | null };
  };
}

interface HostElement extends HTMLElement {
  __showroom?: ShowroomHost | null;
}

const host = document.getElementById('showroom-root') as HostElement | null;

/** Catalogue names, kept in step with `functions/lib/business/seed.ts`. */
const NAMES: Record<string, string> = {
  'biz-sw-startup-a': 'Start Up Business A',
  'biz-sw-startup-b': 'Start Up Business B',
  'biz-sw-startup-c': 'Start Up Business C',
  'biz-sw-master': 'Master Business',
  'biz-sw-advanced': 'Advanced',
  'biz-pos-terminal': 'Touch POS Terminal',
  'biz-pos-receipt-printer': 'Receipt Printer',
  'biz-pos-scanner': 'Barcode Scanner',
  'biz-pos-cash-drawer': 'Cash Drawer',
  'biz-pos-customer-display': 'Customer Display',
  'biz-pos-hand-pos': 'Hand POS Device',
  'biz-hw-business-desktop': 'Business Desktop',
  'biz-hw-touch-pos-terminal': 'Touch POS Terminal',
  'biz-hw-laptop': 'Laptop',
  'biz-hw-tablet': 'Tablet',
  'biz-hw-monitor': 'Monitor',
  'biz-hw-ups': 'UPS Backup',
  'biz-hw-keyboard-mouse': 'Keyboard and Mouse',
  'biz-hw-webcam': 'Webcam',
  'biz-pr-receipt-pos': 'Receipt & POS Printer',
  'biz-pr-ink-cartridges': 'Ink Cartridges',
  'biz-pr-a4-paper': 'A4 Copy Paper',
  'biz-pr-thermal-rolls': 'Thermal Paper Rolls',
  'biz-net-router': 'Wi-Fi Router',
  'biz-net-switch': 'Network Switch',
  'biz-net-access-point': 'Access Point',
  'biz-net-ethernet': 'Ethernet Cables',
  'biz-acc-flash-drive': 'Flash Drive',
  'biz-acc-external-hdd': 'External HDD',
  'biz-acc-memory-card': 'Memory Card',
  'biz-acc-power-bank': 'Power Bank',
  'biz-acc-extension-socket': 'Extension Socket',
  'biz-acc-chargers': 'Chargers',
  'biz-acc-headset': 'Webcam and Headset',
  'biz-acc-keyboard-mouse': 'Keyboard and Mouse',
  'biz-pkg-startup': 'Startup Business Package',
  'biz-pkg-master': 'Master Package',
  'biz-pkg-advanced': 'Advanced Package',
  'biz-svc-computer-setup': 'Computer Setup',
  'biz-svc-software-deployment': 'Software Deployment',
  'biz-svc-networking': 'Networking',
  'biz-svc-printer-configuration': 'Printer Configuration',
  'biz-svc-maintenance': 'Maintenance & Support',
  'biz-svc-backup-migration': 'Backup & Migration',
};

// The catalogue is the authority on its own names. The literal map below is kept
// only as a fallback for a product the room knows about but the API did not
// return (a module paused between the two requests).
const nameOf = (publicId: string): string => nameOfProduct(publicId) ?? NAMES[publicId] ?? publicId;

const departmentLabel = (id: DepartmentId): string => departmentById(id).label;

/** What the HUD says about a zone, including how many records it holds. */
const zoneSummary = (id: DepartmentId): string => {
  if (id === 'overview') return 'Whole showroom';
  const zone = visibleZones().find((z) => z.department === id);
  if (!zone) return '';
  return `${zone.placements.length} ${zone.placements.length === 1 ? 'product' : 'products'}`;
};

/**
 * How long the room will wait for its catalogue before starting without it.
 *
 * The clock starts when the request starts, but on a software raster the *body*
 * is not consumed until the engine's first frames are through: measured on the
 * SwiftShader build, headers land ~2 s after the request and the read completes
 * soon after — while the old 3500 ms deadline aborted the read mid-flight, so
 * the room never learned what had been photographed and showed its empty state
 * forever. The deadline must clear the build-and-first-frame window, not just
 * the network.
 *
 * Still bounded on purpose: the room does not need the answer to *start* — it
 * needs it to know what is on the counters, and it can be told later (see
 * `reloadCatalogue`). Waiting on the network before building anything is how the
 * showroom came to sit on "Building the room" for ever: a cold Worker has to
 * bootstrap the catalogue schema on its first request, and on a slow connection
 * that is tens of seconds, long past the point where the page gives up and
 * reports a failed engine. Twelve seconds is past every healthy answer (the
 * Worker's cold start included) and still cancels a dead fetch quickly.
 *
 * `AbortSignal.timeout` rather than a `Promise.race`: it cancels the request, so a
 * dead fetch cannot hold a connection open behind the room that is already built.
 */
const CATALOGUE_DEADLINE_MS = 12_000;

/**
 * The published-model listing, as it last arrived.
 *
 * Module-level rather than local because the room is built *before* the catalogue
 * (see the boot block at the bottom of this file), so the listing usually arrives
 * when there is already a stage — but on a very fast network it can arrive first.
 * Either order works because both sides write to this one place.
 */
let publishedModels: PublishedModel[] = [];
type ModelAvailability = 'loading' | 'ready' | 'unavailable';
type ProductModelState = 'loading' | 'ready' | 'failed' | 'no-model' | 'unavailable';
let modelAvailability: ModelAvailability = 'loading';
const productModelStates = new Map<string, ProductModelState>();
const productModelErrors = new Map<string, string>();

/**
 * The room's "here are the models" hook, installed by `boot`.
 *
 * The room starts before the API answers. This indirection lets the model list be
 * applied in either order without coupling the fetch to the renderer lifecycle.
 */
let applyPublishedModels: ((models: PublishedModel[]) => void) | null = null;
/** The published model for one product, in the shape the panel needs. */
const modelFor = (publicId: string): PublishedModel | null =>
  publishedModels.find((model) => model.publicId === publicId) ?? null;

const modelUrlFor = (publicId: string): string | null => modelFor(publicId)?.url ?? null;

const receivePublishedModels = (response: any): boolean => {
  if (!Array.isArray(response?.data)) {
    modelAvailability = 'unavailable';
    return false;
  }
  publishedModels = response.data.flatMap((row: any): PublishedModel[] => {
    if (!row || typeof row.publicId !== 'string' || typeof row.url !== 'string') return [];
    let url: URL;
    try { url = new URL(row.url, window.location.origin); }
    catch { return []; }
    const checksum = String(row.checksum || '');
    const version = url.searchParams.get('v') || '';
    if (url.origin !== window.location.origin
      || !/^\/api\/business\/products\/models\/[\w.-]+\.glb$/.test(url.pathname)
      || !/^[a-f0-9]{64}$/i.test(checksum)
      || version.toLowerCase() !== checksum.slice(0, 12).toLowerCase()) return [];
    return [{
      publicId: row.publicId,
      modelId: String(row.modelId || ''),
      checksum,
      url: `${url.pathname}?${url.searchParams.toString()}`,
      byteSize: Number(row.byteSize) || 0,
      triangles: row.triangles === null || row.triangles === undefined
        ? null
        : Number.isFinite(Number(row.triangles)) ? Number(row.triangles) : null,
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : null,
    }];
  });
  modelAvailability = response?.meta?.available === false ? 'unavailable' : 'ready';
  applyPublishedModels?.(publishedModels);
  return true;
};

const fetchJson = async (url: string, init: RequestInit = {}): Promise<any> => {
  try {
    const response = await fetch(url, {
      ...init,
      headers: { Accept: 'application/json', ...(init.headers || {}) },
      signal: init.signal ?? (typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
        ? AbortSignal.timeout(CATALOGUE_DEADLINE_MS)
        : undefined),
    });
    return response.ok ? await response.json() : null;
  } catch {
    // A timeout, an abort, a dropped connection and a malformed body are all the
    // same answer here: we do not know yet what has been photographed.
    return null;
  }
};

/**
 * Fetch the products that have a published photograph.
 *
 * Read once, after the room is built, and handed to `reloadCatalogue` when it
 * answers. A failure is not an error: it means we do not yet know what has been
 * photographed, and the honest showroom for that state is an empty one with a
 * sentence saying so — which is what the room shows until the contents land.
 */
const loadGallery = async (): Promise<void> => {
  // The catalogue is read alongside the gallery and the model listing because a
  // product's department comes from its category, and the room needs all three
  // before it can place anything. Three requests, in parallel, once — not one
  // per product. `?for=showroom` is not decoration: it is how the service worker
  // knows these requests are the room's and may be answered from its offline
  // copy. Every other reader of the same URLs — the catalogue page, the
  // quotation page — must get the plain network, so none of them can be handed
  // a stale answer.
  const [catalogue, galleryResponse, modelResponse] = await Promise.all([
    fetchJson('/api/business/products?for=showroom'),
    fetchJson('/api/business/products/gallery?for=showroom'),
    // Which products have a published model. One small listing, so the room never
    // asks that question per product — and never fetches a 15 MB GLB to find out.
    fetchJson('/api/business/products/models?for=showroom'),
  ]);
  try {
    const products = Array.isArray(catalogue?.data) ? catalogue.data : [];
    if (products.length) {
      setProducts(products.map((p: any) => ({ publicId: p.publicId, categoryId: p.categoryId, name: p.name })));
    }
    const entries = Array.isArray(galleryResponse?.data) ? galleryResponse.data : [];
    setGallery(entries);
    // The published model listing is a metadata-only read. GLB bytes are fetched
    // only for products that stand in a built zone — one department's models at
    // a time, never the whole catalogue — so the shelf shows the 3D while the
    // listing itself stays a few hundred bytes.
    receivePublishedModels(modelResponse);
  } catch {
    // A malformed answer is the same as no answer: no photographs, no products.
  }
};

const boot = (): ShowroomHost | null => {
  if (!host) return null;
  const styles = ensureStyles();

  const canvas = host.querySelector<HTMLCanvasElement>('#showroom-canvas');
  const hud = host.querySelector<HTMLElement>('#showroom-hud');
  const selectionLabel = host.querySelector<HTMLElement>('#showroom-selection-label');
  const status = host.querySelector<HTMLElement>('#showroom-status');
  const metricsEl = host.querySelector<HTMLElement>('#showroom-metrics');
  const backButton = host.querySelector<HTMLButtonElement>('#showroom-back');
  const bar = host.querySelector<HTMLElement>('#showroom-departments');
  const productList = host.querySelector<HTMLElement>('#showroom-product-list');
  const zoneLabel = host.querySelector<HTMLElement>('#showroom-zone-label');
  const reprNote = host.querySelector<HTMLElement>('#showroom-repr-note');
  if (!canvas || !hud) return null;

  /** Published photographs that would not load, counted for the status line. */
  let failedPhotos = 0;

  /** Published models that would not load, counted for the status line. */
  let failedModels = 0;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const verdict = assessCapability();
  if (!verdict.ok) {
    host.dataset.state = 'refused';
    host.dataset.reason = verdict.reason;
    if (status) status.textContent = verdict.message;
    host.dispatchEvent(new CustomEvent('showroom:refused', { detail: verdict }));
    return {
      dispose: () => { styles.release(); },
      select: () => {},
      goTo: () => {},
    };
  }

  let stage: Stage | null = null;
  let currentDepartment: DepartmentId = 'overview';
  let currentSelection: string | null = null;
  let refreshModelsInFlight: Promise<void> | null = null;
  let modelRefreshTimer = 0;
  let disposed = false;
  const refreshModels = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (refreshModelsInFlight) return refreshModelsInFlight;
    refreshModelsInFlight = (async () => {
      const response = await fetchJson('/api/business/products/models?for=showroom', { cache: 'no-store' });
      if (disposed) return;
      const received = receivePublishedModels(response);
      if (received && currentSelection) void renderPanel();
    })().finally(() => { refreshModelsInFlight = null; });
    return refreshModelsInFlight;
  };
  const onModelRefreshVisibility = () => {
    if (!document.hidden) void refreshModels();
  };

  /* --------------------------------------------------------- category bar */

  const barButtons = new Map<DepartmentId, HTMLButtonElement>();
  if (bar) {
    bar.replaceChildren();
    BAR_ORDER.forEach((id) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'dept';
      button.textContent = departmentLabel(id);
      button.dataset.department = id;
      button.setAttribute('aria-pressed', 'false');
      bar.appendChild(button);
      barButtons.set(id, button);
    });
  }

  const syncBar = (active: DepartmentId) => {
    barButtons.forEach((button, id) => {
      const isActive = id === active;
      button.classList.toggle('is-active', isActive);
      button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      if (isActive) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
  };

  /* ------------------------------------------------------- product chips */

  const buildChips = (department: DepartmentId) => {
    if (!productList) return;
    productList.replaceChildren();
    const ids = department === 'overview'
      // The overview offers every department rather than 44 chips: the bar is the
      // category control and the overview is the category overview.
      ? []
      : (visibleZones().find((z) => z.department === department)?.placements ?? []).map((p) => p.publicId);

    ids.forEach((publicId) => {
      const placement = placementOf(publicId);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'product-chip';
      button.textContent = nameOf(publicId);
      button.dataset.publicId = publicId;
      button.setAttribute('aria-pressed', 'false');
      // Representational items say so, in the control itself. A support agreement
      // is not a machine and the interface must not imply one.
      if (placement?.representational) button.dataset.representational = 'true';
      productList.appendChild(button);
    });
  };

  const syncChips = (selection: string | null) => {
    productList?.querySelectorAll<HTMLButtonElement>('.product-chip').forEach((chip) => {
      const on = chip.dataset.publicId === selection;
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  };

  /* --------------------------------------------------------------- stage */

  // The gallery has already been read by the time this runs — see the bottom of
  // this file, where the boot is deferred until the photographs are known. The
  // room therefore builds its zones once, with the right contents, instead of
  // building empty ones and replacing them in front of the customer.
  // Nothing photographed yet: say so, in the room's own status line, instead of
  // presenting an empty hall that looks like a failure to load.
  if (photographableCount() === 0 && status) {
    status.textContent = 'No products have been photographed yet, so the room is empty. '
      + 'Every product you add a picture to appears here.';
    host.dataset.empty = 'true';
  }

  try {
    stage = new Stage({
      canvas,
      reducedMotion,
      onFailure: (reason: ShowroomRefusal) => {
        host.dataset.state = 'failed';
        if (status) status.textContent = failureMessage(reason);
        host.dispatchEvent(new CustomEvent('showroom:failed', { detail: { reason } }));
      },
      onReady: () => {
        host.dataset.state = 'ready';
        host.dispatchEvent(new CustomEvent('showroom:ready'));
      },
      /*
       * A published photograph that will not load.
       *
       * The mount stays blank — a stand-in picture would be a fake product, and the
       * founder's rule is explicit. What it must not do is stay *silent*: a blank
       * frame with no explanation looks like a bug in the room, so the failure is
       * recorded on the element for the suites and a one-line note says the picture
       * is being fetched again. It is not a room-level failure: everything else in
       * the showroom still works.
       */
      onPhotoFailure: (url) => {
        failedPhotos += 1;
        host.dataset.photoFailureCount = String(failedPhotos);
        if (status) {
          // Counted, not guessed. One missing picture and a room whose every
          // picture is missing are different facts and read differently — the
          // second one is why the counters look bare, so it has to say so.
          const total = photographableCount();
          status.textContent = failedPhotos >= total
            ? 'The photographs could not be fetched just now, so the frames are blank. The products are still listed, and the panel has the details.'
            : `${failedPhotos} ${failedPhotos === 1 ? 'photograph' : 'photographs'} could not be fetched, so ${failedPhotos === 1 ? 'its frame is' : 'those frames are'} blank. Everything else in the room is live.`;
        }
        host.dispatchEvent(new CustomEvent('showroom:photo-failed', { detail: { url } }));
      },
      onMetrics: (m: StageMetrics) => {
        if (!metricsEl) return;
        // The element is present for the suites but hidden for the customer (see the
        // mount point in BusinessShowroom.tsx); no frame statistics are written into a
        // surface a visitor can see.
        if (metricsEl.hidden) return;
        metricsEl.textContent = `${m.fps} fps · ${m.quality} @${m.pixelRatio.toFixed(2)}x`
          + ` · ${m.drawCalls} calls · ${m.triangles.toLocaleString()} tris`
          + ` · ${m.residentZones} zones · ${m.prints} prints`
          /*
           * Photographs, not "textures": what stands on the counter is the
           * product's published picture, so the count that matters is how many of
           * those are decoded and how many are on the floor. It is the same number
           * as `textures` on purpose — one bitmap per print, none decorative — and
           * stated as photos so a reader cannot mistake invention for upload.
           */
          + ` · ${m.photos} photos`
          + ` · ${m.textures} tex`
          + ` · ${m.memoryBytes > 0 ? `${Math.round(m.memoryBytes / 1024)} KB` : '—'}`;
      },
      onDepartment: (id) => {
        currentDepartment = id;
        host.dataset.department = id;
        syncBar(id);
        buildChips(id);
        syncChips(currentSelection);
        if (zoneLabel) zoneLabel.textContent = `${departmentLabel(id)} · ${zoneSummary(id)}`;
        if (controls) controls.dataset.mode = 'room';
        if (backButton) backButton.hidden = true;
      },
      onSelect: (selection) => {
        currentSelection = selection?.publicId ?? null;
        if (selection) currentDepartment = selection.department;
        host.dataset.selected = currentSelection ?? '';
        if (selectionLabel) {
          selectionLabel.textContent = currentSelection ? nameOf(currentSelection) : 'Showroom';
        }
        if (backButton) backButton.hidden = !currentSelection;
        if (controls) controls.dataset.mode = currentSelection ? 'inspect' : 'room';
        syncChips(currentSelection);
        if (reprNote) {
          const placement = currentSelection ? PLACEMENT_INDEX.get(currentSelection) : null;
          // Only shown for items that are not physical products.
          reprNote.hidden = !placement?.representational;
          reprNote.textContent = placement?.representational
            ? 'Shown as an information display. This is a service, not equipment.'
            : '';
        }
        host.dispatchEvent(new CustomEvent('showroom:select', {
          detail: selection ? { publicId: selection.publicId, department: selection.department } : { publicId: null },
        }));
        if (selection) {
          void renderPanel();
          // Focus follows the panel when it opens, so a keyboard user lands on the
          // thing that just appeared rather than being left on the canvas.
          window.setTimeout(() => panel.focusIfOutside(), 60);
        } else {
          delete host.dataset.inspecting;
          const hadFocus = panel.contains(document.activeElement);
          panel.hide();
          inspectionListeners.forEach((listener) => listener(false));
          // Returning to the room should put the keyboard back where it was, not
          // drop it on <body>.
          if (hadFocus) canvas.focus({ preventScroll: true });
        }
      },
      /*
       * What was actually placed, published on the host element.
       *
       * A room that silently keeps the photograph when a model fails is
       * indistinguishable from a room that never had a model — from the outside. These
       * two counters make the difference observable, so "the model is showing" can be
       * checked rather than assumed, and a failure is reported instead of swallowed.
       */
      onModelState: (publicId, state, reason) => {
        productModelStates.set(publicId, state);
        if (reason) productModelErrors.set(publicId, reason);
        else if (state !== 'failed') productModelErrors.delete(publicId);
        host.dispatchEvent(new CustomEvent('showroom:model-state', {
          detail: { publicId, state, reason: reason || null },
        }));
        if (currentSelection === publicId) void renderPanel();
      },
      onModelReady: (publicId) => {
        host.dataset.modelCount = String(stage?.placedModelCount() ?? 0);
        host.dataset.publishedModelCount = String(stage?.publishedModelCount() ?? 0);
        host.dispatchEvent(new CustomEvent('showroom:model-ready', {
          detail: {
            publicId,
            placed: stage?.placedModelCount() ?? 0,
            published: stage?.publishedModelCount() ?? 0,
            failures: failedModels,
          },
        }));
        if (currentSelection === publicId) composeInspection(publicId);
      },
      onModelFailure: (publicId, reason) => {
        failedModels += 1;
        productModelErrors.set(publicId, reason);
        host.dataset.modelFailureCount = String(failedModels);
        host.dispatchEvent(new CustomEvent('showroom:model-failed', { detail: { publicId, reason } }));
        if (currentSelection === publicId) void renderPanel();
      },
      /*
       * Publish how many photographs are standing on the counters. With a model
       * placed the answer must be 0 — the model took the print's place — and
       * this is what lets a test assert "only the 3D is on the desk" instead of
       * trusting a screenshot's judgement.
       */
      onPrintState: (visiblePrints) => {
        host.dataset.visiblePrints = String(visiblePrints);
      },
      onZoneState: (id, state) => {
        host.dispatchEvent(new CustomEvent('showroom:zone', { detail: { department: id, state } }));
        if (state === 'loading' && status && id === 'overview') status.textContent = '';
      },
    });
    stage.start();
    // The listing may have arrived before the stage existed (the room boots first),
    // so it is installed as a hook as well as applied once. Between the two, either
    // order works — and with the hook in place a *later* listing actually reaches the
    // room, which is the normal case: the catalogue fetch finishes after boot.
    const room = stage;
    applyPublishedModels = (models) => room.setPublishedModels(models);
    if (publishedModels.length) room.setPublishedModels(publishedModels);
  } catch (error) {
    host.dataset.state = 'failed';
    if (status) status.textContent = failureMessage('engine-failed');
    host.dispatchEvent(new CustomEvent('showroom:failed', {
      detail: { reason: 'engine-failed', error: String(error) },
    }));
    return { dispose: () => { stage?.dispose(); styles.release(); }, select: () => {}, goTo: () => {} };
  }

  /* --------------------------------------------------------- setup bench */

  /**
   * The bench reads and writes the *site's* selection, never its own.
   *
   * Three pieces make that true, and they are worth stating because the whole round
   * depends on them:
   *
   *   · `selectionLines` is pushed in by the page on every change. The showroom holds
   *     it only to render the bench; it is a view, and it is replaced wholesale.
   *   · every mutation is emitted as a command and performed by the page through
   *     `selection.ts` (`addLine` merges duplicates by raising quantity, so a second
   *     add of the same till cannot create a second line).
   *   · nothing here reads or writes `localStorage`. The draft key stays owned by
   *     `draft.ts` and the provider.
   */
  let selectionLines: Array<{
    publicId: string; name: string; kind: 'product' | 'service' | 'package'; quantity: number;
  }> = [];

  const selectionCommandListeners = new Set<(command: {
    type: 'add' | 'remove' | 'setQuantity';
    publicId: string;
    name?: string;
    kind?: 'product' | 'service' | 'package';
    quantity?: number;
  }) => void>();

  const emitSelection = (command: {
    type: 'add' | 'remove' | 'setQuantity';
    publicId: string;
    name?: string;
    kind?: 'product' | 'service' | 'package';
    quantity?: number;
  }) => {
    selectionCommandListeners.forEach((listener) => listener(command));
  };

  /** Catalogue records the bench may offer. Filled from the same source as the panel. */
  let benchCatalogue: BenchProduct[] = [];
  let benchCatalogueLoaded = false;

  let benchNotes: PairingNote[] | null = null;
  /** The bench's line ids at the last pairing check, so a re-render does not re-ask. */
  let lastPairingIds = '';
  let benchNotesState: BenchState['notesState'] = 'idle';
  let benchToken = 0;

  const kindFor = (categoryId: string): 'product' | 'service' | 'package' =>
    categoryId === 'services' ? 'service' : categoryId === 'packages' ? 'package' : 'product';

  /** The bench's view of the selection: equipment only, with confirmed prices. */
  const benchState = (): BenchState => {
    const lines = selectionLines
      .map((line) => {
        const product = benchCatalogue.find((entry) => entry.publicId === line.publicId);
        return {
          publicId: line.publicId,
          name: line.name,
          categoryId: product?.categoryId ?? 'other',
          quantity: line.quantity,
          price: product?.price
            ? { formatted: product.price.formatted ?? `${product.price.currency} ${(product.price.minor / 100).toFixed(2)}` }
            : null,
        };
      })
      // Equipment only: a licence or a service is in the selection, but it is not a
      // thing that stands on a bench. It is counted and mentioned, not listed.
      .filter((line) => isBenchable({ publicId: line.publicId, name: line.name, categoryId: line.categoryId }));

    return {
      lines,
      otherCount: selectionLines.length - lines.length,
      notes: benchNotes ?? [],
      notesState: benchNotesState,
      available: benchCatalogue,
      loading: !benchCatalogueLoaded,
      offline: inspectionSource.offline && benchCatalogue.length === 0,
    };
  };

  const renderBench = () => {
    bench.render(benchState());
    const toggle = host.querySelector<HTMLButtonElement>('#showroom-setup-toggle');
    if (toggle) {
      const count = selectionLines
        .filter((line) => {
          const product = benchCatalogue.find((entry) => entry.publicId === line.publicId);
          return product ? isBenchable(product) : false;
        })
        .reduce((n, line) => n + line.quantity, 0);
      const badge = toggle.querySelector('.setup-toggle-count');
      toggle.setAttribute('aria-expanded', bench.isOpen ? 'true' : 'false');
      if (badge instanceof HTMLElement) {
        badge.textContent = String(count);
        badge.hidden = count === 0;
      }
    }
  };

  /**
   * Re-check the pairings on the bench.
   *
   * Debounced, because a customer dragging a quantity stepper should not fire a
   * request per click. A token guards against out-of-order responses: the last
   * request to be *started* is the only one allowed to write its answer.
   */
  let pairingTimer = 0;
  const refreshPairings = () => {
    window.clearTimeout(pairingTimer);
    const ids = benchState().lines.map((line) => line.publicId);
    if (ids.length < 2) {
      benchNotes = [];
      benchNotesState = 'ready';
      renderBench();
      return;
    }
    benchNotesState = 'loading';
    renderBench();
    const token = (benchToken += 1);
    pairingTimer = window.setTimeout(async () => {
      const notes = await checkPairings(ids);
      if (token !== benchToken) return;
      benchNotes = notes;
      benchNotesState = notes === null ? 'failed' : 'ready';
      renderBench();
    }, 220);
  };

  const bench = new SetupBench(host, {
    add: (publicId) => {
      const product = benchCatalogue.find((entry) => entry.publicId === publicId);
      if (!product) return;
      emitSelection({
        type: 'add',
        publicId,
        name: product.name,
        kind: kindFor(product.categoryId),
        quantity: 1,
      });
    },
    remove: (publicId) => emitSelection({ type: 'remove', publicId }),
    setQuantity: (publicId, quantity) => emitSelection({ type: 'setQuantity', publicId, quantity }),
    inspect: (publicId) => {
      // Inspect from the bench means: take the customer to the product in the room.
      // The bench stays open, so they can come straight back to what they were doing.
      stage?.selectProduct(publicId);
    },
    addSetupToSelection: () => {
      for (const line of benchState().lines) {
        emitSelection({ type: 'add', publicId: line.publicId, name: line.name, quantity: line.quantity });
      }
      canvas.focus();
    },
    close: () => {
      bench.setOpen(false);
      renderBench();
      stage?.reframeInspection(freeFrame());
      canvas.focus();
    },
    openSelection: () => {
      // The site's own panel. There is no second panel to open, and this is the only
      // "review" path — the bench does not draw a summary of its own.
      host.dispatchEvent(new CustomEvent('showroom:open-selection', { bubbles: true }));
    },
  });

  /** The way in. Built here so the bench owns its own trigger. */
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'showroom-setup-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'showroom-setup');
  toggle.innerHTML = '<span aria-hidden="true">Build a setup</span><span class="setup-toggle-count" hidden></span>';
  toggle.addEventListener('click', () => {
    const next = !bench.isOpen;
    // One station at a time. The services station already closes the bench when it
    // opens; without the mirror of that rule, opening the bench over an open station
    // leaves two panels on one edge, overlapping on a laptop and on top of each other
    // entirely on a phone.
    if (next && services.open) {
      services.setOpen(false);
      renderServices();
    }
    bench.setOpen(next);
    renderBench();
    if (next) {
      void loadBenchCatalogue().then(() => {
        refreshPairings();
        bench.focusIfOutside();
      });
    }
    stage?.reframeInspection(freeFrame());
  });
  host.appendChild(toggle);

  /**
   * Load the catalogue for the bench.
   *
   * The same two requests the inspection panel makes, through the same source, so
   * the showroom still adds no new load to the site.
   */
  const loadBenchCatalogue = async (): Promise<void> => {
    if (benchCatalogueLoaded) return;
    await inspectionSource.load();
    benchCatalogue = (inspectionSource.allProducts() ?? []).map((product) => ({
      publicId: product.publicId,
      name: product.name,
      categoryId: product.categoryId,
      price: product.price ?? null,
      summary: product.summary ?? undefined,
    }));
    benchCatalogueLoaded = true;
    renderBench();
  };

  /* ------------------------------------------------- services station */

  /**
   * The services department's information station.
   *
   * Built from the same `InspectionSource` the panel uses, so the six services it
   * lists are the six the catalogue publishes — not a list written here. Keeping it
   * on that source also means the showroom still makes exactly the two catalogue
   * requests it always made, once.
   */
  const services = new ServicesStation(host, {
    inspect: (publicId) => {
      // The real panel, on the real record. The station does not re-describe a
      // service; it opens the thing that already does.
      stage?.selectProduct(publicId);
    },
    add: (publicId) => {
      const data = inspectionSource.inspectionFor(publicId);
      emitSelection({
        type: 'add',
        publicId,
        name: data?.product.name ?? nameOf(publicId),
        kind: 'service',
        quantity: 1,
      });
      renderServices();
    },
    openSelection: () => {
      host.dispatchEvent(new CustomEvent('showroom:open-selection', { bubbles: true }));
    },
    contact: () => {
      // The division's own Contact page — the same one in the navigation. The
      // showroom does not carry a support address of its own.
      window.location.href = '/business/contact';
    },
    close: () => {
      services.setOpen(false);
      renderServices();
      stage?.reframeInspection(freeFrame());
      canvas.focus();
    },
  });

  const servicesState = (): ServicesState => {
    if (!servicesLoaded) {
      return inspectionSource.offline ? { status: 'offline' } : { status: servicesLoading ? 'loading' : 'idle' };
    }
    if (inspectionSource.offline && servicesLoaded) return { status: 'offline' };
    const records = inspectionSource.allProducts()
      .filter((product) => product.categoryId === 'services');
    const published = records
      .map(toServiceSummary)
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    const selected: Record<string, number> = {};
    for (const line of selectionLines) selected[line.publicId] = line.quantity;
    return {
      status: 'ready',
      services: published,
      // The number the department is *meant* to hold, from the room's own placement
      // table. If the catalogue publishes fewer, the station says "3 of 6" rather
      // than quietly presenting three as the whole offer.
      total: (visibleZones().find((zone) => zone.department === 'services')?.placements ?? []).length,
      selected,
    };
  };

  const renderServices = () => {
    const badge = servicesToggle.querySelector('.services-toggle-count');
    if (badge instanceof HTMLElement) {
      const chosen = selectionLines
        .filter((line) => line.kind === 'service')
        .reduce((n, line) => n + line.quantity, 0);
      badge.textContent = String(chosen);
      badge.hidden = chosen === 0;
    }
    servicesToggle.setAttribute('aria-expanded', services.open ? 'true' : 'false');
    if (!services.open) return;
    services.render(servicesState());
  };

  let servicesLoaded = false;
  let servicesLoading = false;

  /** Read the catalogue the first time the station is opened, then keep it. */
  const loadServices = async (): Promise<void> => {
    if (servicesLoaded || servicesLoading) return;
    servicesLoading = true;
    renderServices();
    await inspectionSource.load();
    servicesLoaded = true;
    servicesLoading = false;
    renderServices();
  };

  /** The way in. Its own trigger, beside the bench's, top-left under the frame. */
  const servicesToggle = document.createElement('button');
  servicesToggle.type = 'button';
  servicesToggle.id = 'showroom-services-toggle';
  servicesToggle.setAttribute('aria-expanded', 'false');
  servicesToggle.setAttribute('aria-controls', 'showroom-services');
  servicesToggle.innerHTML = '<span aria-hidden="true">Services</span><span class="services-toggle-count" hidden></span>';
  servicesToggle.addEventListener('click', () => {
    const next = !services.open;
    // One station at a time: two non-modal panels beside a room is a desk, not a
    // showroom, and on a phone they would overlap outright.
    if (next && bench.isOpen) {
      bench.setOpen(false);
      renderBench();
    }
    services.setOpen(next);
    renderServices();
    if (next) {
      void loadServices().then(() => services.focusIfOutside());
    }
    stage?.reframeInspection(freeFrame());
  });
  host.appendChild(servicesToggle);

  /* ----------------------------------------------------------- inspection */

  /**
   * The catalogue source for the panel.
   *
   * Loaded lazily on the first inspection rather than at boot: a customer who
   * walks around the room without selecting anything never pays for the two
   * catalogue requests, and the room's own startup is unchanged.
   */
  const inspectionSource = new InspectionSource();
  // The site mounts this chunk inside its shell, with the catalogue behind it. The
  // standalone prototype page does not, and says so through the probe it is handed.
  // The prototype page (`/showroom/`) has no catalogue behind it; the site's shell
  // does. The suite's static server only ever serves the former, so that is detected
  // by the absence of the shell rather than by a request that is certain to 404.
  inspectionSource.catalogueAvailable = Boolean(host.closest('[data-testid="showroom-shell"]'));
  /*
   * Offline model saving.
   *
   * The worker owns the cache, so the page asks it rather than reading `caches`
   * itself: two writers to one cache is how a "saved" label goes wrong. The three
   * messages are answered on a port, and every answer is written back into the
   * panel state so the customer sees what actually happened.
   *
   * `savedModels` is a per-page memory of the answers. Without it every re-render
   * would re-ask the worker, and the button would flicker between two truths.
   */
  const savedModels = new Map<string, 'unknown' | 'saved' | 'not-saved'>();
  const modelErrors = new Map<string, string | null>();
  const savingModels = new Set<string>();

  const tellWorker = <T,>(message: unknown): Promise<T | null> => new Promise((resolve) => {
    const worker = navigator.serviceWorker?.controller;
    if (!worker) { resolve(null); return; }
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => resolve(null), 15000);
    channel.port1.onmessage = (event) => {
      window.clearTimeout(timer);
      resolve(event.data as T);
    };
    try {
      worker.postMessage(message, [channel.port2]);
    } catch {
      window.clearTimeout(timer);
      resolve(null);
    }
  });

  /** Ask the worker whether a model is already on this device. */
  const refreshSaved = async (publicId: string): Promise<void> => {
    const url = modelUrlFor(publicId);
    if (!url) return;
    const reply = await tellWorker<{ cached?: boolean }>({ type: 'model-status', url });
    savedModels.set(publicId, reply?.cached ? 'saved' : reply ? 'not-saved' : 'unknown');
    if (currentSelection === publicId) void renderPanel();
  };

  const panelActions = {
    close: () => { stage?.returnToRoom(); },
    previous: () => { stage?.stepSelection(-1); },
    next: () => { stage?.stepSelection(1); },
    backToDepartment: () => { stage?.returnToRoom(); },
    rotate: (yaw: number, pitch: number) => { stage?.rotateInspection(yaw, pitch); },
    zoom: (delta: number) => { stage?.zoomInspection(delta); },
    resetView: () => { stage?.resetInspection(); },
    add: (quantity: number) => {
      if (!currentSelection) return;
      // Remember the quantity so the next render (or the next visit to this
      // product in the department) opens on the same number.
      quantities.set(currentSelection, quantity);
      const data = inspectionSource.inspectionFor(currentSelection);
      // `services` is the site's own rule for a service line (see
      // `recommend.ts` and `BusinessSetupStudio`). The showroom reuses it rather
      // than inventing a second taxonomy.
      // The site's own mapping, character for character: `services` is a service
      // line and `packages` is a proposed bundle (see `BusinessProductDetail`).
      // Getting this wrong files a bundle as a product in the quotation.
      const categoryId = data?.product.categoryId;
      const kind = categoryId === 'services' ? 'service'
        : categoryId === 'packages' ? 'package'
          : 'product';
      const name = data?.product.name ?? nameOf(currentSelection);
      const detail = { publicId: currentSelection, name, kind, quantity } as const;
      addListeners.forEach((listener) => listener(detail));
      canvas.focus();
      void revealAdded(detail);
    },
    saveModel: () => {
      const publicId = currentSelection;
      const url = publicId ? modelUrlFor(publicId) : null;
      if (!publicId || !url || savingModels.has(publicId)) return;
      savingModels.add(publicId);
      modelErrors.set(publicId, null);
      savedModels.set(publicId, 'unknown');
      void renderPanel();
      void tellWorker<{ ok?: boolean; reason?: string }>({ type: 'model-save', url }).then((reply) => {
        savingModels.delete(publicId);
        if (reply?.ok) {
          savedModels.set(publicId, 'saved');
          modelErrors.set(publicId, null);
        } else {
          savedModels.set(publicId, 'not-saved');
          // Each refusal gets its own sentence. "Could not save" for a full device
          // tells the customer nothing they can act on.
          const reason = reply?.reason;
          modelErrors.set(publicId, reason === 'quota'
            ? 'This device is out of storage for downloads. Free some space and try again.'
            : reason === 'not-a-published-model'
              ? 'This model is not available to download yet.'
              : reason === 'truncated'
                ? 'The download was cut short. Try again on a steadier connection.'
                : reason === null || reason === undefined
                  ? 'The model could not be saved. It will still work while you are online.'
                  : 'The model could not be saved. It will still work while you are online.');
        }
        if (currentSelection === publicId) void renderPanel();
      });
    },
    removeModel: () => {
      const publicId = currentSelection;
      const url = publicId ? modelUrlFor(publicId) : null;
      if (!publicId || !url) return;
      void tellWorker<{ ok?: boolean }>({ type: 'model-remove', url }).then(() => {
        savedModels.set(publicId, 'not-saved');
        modelErrors.set(publicId, null);
        if (currentSelection === publicId) void renderPanel();
      });
    },
  };

  const panel = new InspectionPanel(host, panelActions);

  /**
   * The photographs of the product being inspected.
   *
   * Mounted beside the panel rather than inside it: the panel is about the
   * product's facts and the choice to add it, this is about looking at it, and
   * keeping them separate means the photograph viewer can be shown to a customer
   * who has only clicked a product on a counter, without also opening a quotation
   * panel. The viewer never zooms the room — see `photos.ts`.
   */
  const photoViewer = new PhotoViewer({
    /*
     * The frame the customer is looking at is the frame on the stand.
     *
     * The room shows one print per product, and the panel pages through that
     * product's photographs. If the print kept showing the first one, a customer
     * who paged to frame 3 would be reading the other two while the counter still
     * showed frame 1 — two different pictures of one product, in one view. So the
     * print follows the panel, in both directions, for whichever products have more
     * than one upload.
     */
    onFrame: (publicId, photo) => stage?.showPhotoOnPrint(publicId, photo),
  });
  const addListeners = new Set<(detail: {
    publicId: string; name: string; kind: 'product' | 'service' | 'package'; quantity: number;
  }) => void>();
  const inspectionListeners = new Set<(open: boolean) => void>();

  let compatToken = 0;

  /** Quantities chosen per product, so navigating the department keeps them. */
  const quantities = new Map<string, number>();

  const layoutFor = (): 'side' | 'sheet' =>
    (window.matchMedia('(max-width: 860px)').matches ? 'sheet' : 'side');

  /**
   * How far to move the product across and up the frame, given where the panel is.
   *
   * A side card takes the right of the frame, so the product moves left: `shift`.
   * A bottom sheet takes the bottom, so the product moves *up*: `lift`. The lift is
   * computed from the sheet's real height over the canvas's, because the sheet is
   * sized in `vh` and shrinks on short viewports — a fixed constant put the product
   * behind the sheet on a 390 × 844 phone, where the sheet covers the bottom 40 % of
   * the canvas and the product had been centred straight into it.
   *
   * The divisor of 2 is the half-frame: `lift` is expressed in units where 0.5 is
   * half a frame of the free area.
   */
  /**
   * The area of the canvas the product may use.
   *
   * Everything the interface puts over the canvas is measured here, so the
   * composition answers to the real chrome rather than to a breakpoint constant:
   * the card or the sheet, the chip row, and the category bar. The chip row is the
   * awkward one — it is laid out by flexbox around the selected product's own chip,
   * so it wraps to two or three rows on a phone and its height cannot be predicted
   * from a media query. `getBoundingClientRect` knows.
   */
  const freeFrame = (
    layout: 'side' | 'sheet' = layoutFor(),
  ): { left: number; top: number; right: number; bottom: number } => {
    const rect = canvas.getBoundingClientRect();
    const inset = 12;
    const free = {
      left: rect.left + inset,
      top: rect.top + inset,
      right: rect.right - inset,
      bottom: rect.bottom - inset,
    };

    const box = panel.bounds();
    const measured = box.width > 0;

    if (layout === 'sheet') {
      /*
       * The sheet floats above the canvas's bottom edge, so its *top* edge is what
       * matters. Measured when it exists; otherwise estimated from the same numbers
       * the stylesheet uses, because the camera is posed at the moment of selection —
       * before the panel has been laid out — and a composition solved against a
       * zero-height sheet put the product straight underneath it.
       */
      const top = measured
        ? box.top
        : rect.bottom - 96 - Math.min(window.innerHeight * 0.46, 340);
      free.bottom = Math.min(free.bottom, top - 6);
      const chips = host.querySelector<HTMLElement>('#showroom-product-list');
      // `offsetParent` is null when CSS has hidden the row, and a hidden row occupies
      // no space — counting it as free area would shrink the frame for nothing.
      const chipsTop = chips && chips.offsetParent ? chips.getBoundingClientRect().top : 0;
      if (chipsTop > rect.top && chipsTop < rect.bottom) free.bottom = Math.min(free.bottom, chipsTop - 4);
    } else {
      // A side card: it takes the right, from its real left edge when it has one.
      const left = measured ? box.left : rect.right - 14 - Math.min(320, rect.width - 28);
      free.right = Math.min(free.right, left - 14);
    }
    return free;
  };

  /**
   * Re-render the panel for the current selection.
   *
   * Called on selection, on department change and on resize. All of its data comes
   * from `inspectionSource`; nothing about the product is derived from the scene.
   */
  const renderPanel = async () => {
    const id = currentSelection;
    if (!id) {
      delete host.dataset.inspecting;
      panel.hide();
      inspectionListeners.forEach((listener) => listener(false));
      return;
    }

    panel.setLayout(layoutFor());
    // On a phone the sheet covers the chip row, and the panel already carries
    // Previous / Next / Back. Leaving the chips underneath it is chrome the customer
    // can neither see nor reach, and it steals the height the product needs.
    host.dataset.inspecting = layoutFor();

    if (!inspectionSource.loaded) {
      panel.render({
        data: null, offline: false, loading: true, index: 0, total: 0,
        quantity: 1, addedQuantity: 0, compatibility: [], compatibilityLoading: false,
        model: modelFor(id),
        modelStatus: productModelStates.get(id)
          ?? (modelFor(id) ? 'loading' : modelAvailability === 'ready' ? 'no-model' : 'unavailable'),
        modelLoadError: productModelErrors.get(id) ?? null,
      });
      await inspectionSource.load();
      if (currentSelection !== id) return;
    }

    const data = inspectionSource.inspectionFor(id);
    const neighbours = neighboursOf(id);
    const index = Math.max(0, neighbours.indexOf(id));
    // Restore whatever quantity the customer had already dialled in for this
    // product; default to one.
    panel.setQuantity(quantities.get(id) ?? 1);

    panel.render({
      data,
      offline: inspectionSource.offline,
      loading: false,
      index,
      total: neighbours.length,
      quantity: quantities.get(id) ?? 1,
      addedQuantity: addedCount(id),
      compatibility: data?.compatibility ?? [],
      compatibilityLoading: Boolean(data),
      model: modelFor(id),
      modelStatus: productModelStates.get(id)
        ?? (modelFor(id) ? 'loading' : modelAvailability === 'ready' ? 'no-model' : 'unavailable'),
      modelLoadError: productModelErrors.get(id) ?? null,
      modelSaved: savedModels.get(id) ?? 'unknown',
      modelSaving: savingModels.has(id),
      modelError: modelErrors.get(id) ?? null,
    });
    composeInspection(id);
    // Ask the worker once per product per page. A re-render must not re-ask, or the
    // label would flip while the customer is reading it.
    if (modelFor(id) && !savedModels.has(id)) void refreshSaved(id);
    inspectionListeners.forEach((listener) => listener(true));

    // Photographs, for this product only. Everything about them comes from the
    // published gallery, so what is on screen is what Phantom uploaded.
    const gallery = photosOf(id);
    photoViewer.setPhotos(id, gallery?.photos ?? []);
    if (photoViewer.isOpen) panel.root.insertBefore(photoViewer.root, panel.root.querySelector('.inspection-body'));

    // Verified pairings, asked of the server. `needs_verification` answers are
    // filtered out by the source, so this list only ever contains real claims.
    const token = (compatToken += 1);
    if (data) {
      const siblings = neighbours.filter((other) => other !== id).slice(0, 4);
      const notes = await inspectionSource.compatibility(id, siblings);
      if (token !== compatToken || currentSelection !== id) return;
      panel.render({
        data: { ...data, compatibility: notes },
        offline: inspectionSource.offline,
        loading: false,
        index,
        total: neighbours.length,
        quantity: quantities.get(id) ?? 1,
        addedQuantity: addedCount(id),
        compatibility: notes,
        model: modelFor(id),
        modelStatus: productModelStates.get(id)
          ?? (modelFor(id) ? 'loading' : modelAvailability === 'ready' ? 'no-model' : 'unavailable'),
        modelLoadError: productModelErrors.get(id) ?? null,
        modelSaved: savedModels.get(id) ?? 'unknown',
        modelSaving: savingModels.has(id),
        modelError: modelErrors.get(id) ?? null,
        compatibilityLoading: false,
      });
      panel.setQuantity(quantities.get(id) ?? 1);
    }
  };

  /**
   * How many of each product the site's selection already holds.
   *
   * The showroom never keeps its own copy. The page pushes this in whenever its
   * selection changes, so the panel and the selection panel cannot disagree — and
   * the showroom cannot drift into being a second cart.
   */
  let selectionUnits: Record<string, number> = {};

  const addedCount = (publicId: string): number => selectionUnits[publicId] ?? 0;

  /** Reflect an addition back into the panel's own line, without a navigation. */
  /**
   * Compose the current selection into the free frame, retrying until it lands.
   *
   * Two phases. The first solve runs immediately against an *estimated* panel box,
   * because the camera is posed at the moment of selection — before the panel has
   * been laid out — and a composition solved against a zero-height sheet put the
   * product straight underneath it. The poll then corrects against the measured box
   * and keeps correcting while the layout settles: on a phone the sheet's height and
   * the canvas's box both change after the panel is populated. It stops the first
   * time the product is genuinely inside the free frame.
   */
  const composeInspection = (publicId: string) => {
    stage?.reframeInspection(freeFrame(layoutFor()));
    let attempts = 0;
    let settled = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (currentSelection !== publicId || attempts > 30) {
        window.clearInterval(timer);
        return;
      }
      const free = freeFrame();
      if (stage?.inspectionInsideFrame(free)) {
        settled += 1;
        if (settled >= 3) window.clearInterval(timer);
        return;
      }
      settled = 0;
      stage?.reframeInspection(free);
    }, 150);
  };

  const revealAdded = async (detail: {
    publicId: string; name: string; kind: 'product' | 'service' | 'package'; quantity: number;
  }) => {
    const current = addedCount(detail.publicId);
    panel.confirmAdded(detail.name, detail.quantity, current + detail.quantity);
    // The site persists asynchronously; re-render on the next tick so the inline
    // "in your selection" line reflects what the page actually holds.
    window.setTimeout(() => {
      if (currentSelection === detail.publicId) void renderPanel();
    }, 240);
  };

  /* ------------------------------------------------------------- controls */

  const controls = host.querySelector<HTMLElement>('#showroom-controls');

  /*
   * Tell the stylesheet how tall the bottom strip really is.
   *
   * The sheets that dock above it (inspection, bench, services) were positioned with
   * a hard-coded `bottom`, and every change to the strip — taller pills for touch, a
   * wrapped category bar, a two-line chip list — silently broke the clearance and let
   * a panel sit on the navigation. The height is knowable, so it is measured instead
   * of guessed, and the CSS reads `--showroom-controls-h`. A ResizeObserver keeps it
   * true through wrapping, font loading and rotation.
   */
  if (controls && typeof ResizeObserver !== 'undefined') {
    const publishControlsHeight = () => {
      host.style.setProperty('--showroom-controls-h', `${Math.ceil(controls.getBoundingClientRect().height)}px`);
    };
    new ResizeObserver(publishControlsHeight).observe(controls);
    publishControlsHeight();
    window.addEventListener('resize', publishControlsHeight, { passive: true });
  }

  // Category bar: click a department. This is the primary navigation and it is a
  // real set of buttons, so it works with a keyboard and a screen reader.
  const onBarClick = (event: MouseEvent) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.dept');
    const id = button?.dataset.department as DepartmentId | undefined;
    if (!id || !stage) return;
    stage.goToDepartment(id);
  };
  bar?.addEventListener('click', onBarClick);

  const onChipClick = (event: MouseEvent) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.product-chip');
    const id = button?.dataset.publicId;
    if (!id || !stage) return;
    stage.selectProduct(stage.currentSelection === id ? null : id);
  };
  productList?.addEventListener('click', onChipClick);

  const onBack = () => stage?.returnToRoom();
  backButton?.addEventListener('click', onBack);

  /* -------------------------------------------------------- pointer input */

  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let moved = 0;

  /**
   * Live pointers, by id.
   *
   * Two of them is a pinch. The showroom supported a one-finger drag from the
   * start (it is a pointer event, so touch was always covered), but zoom on a
   * phone had no gesture at all — a pinching customer closed the panel by
   * accident, because the browser's own pinch zoom took the gesture. Tracking
   * pointers lets the second finger become a zoom and stops the pinch from being
   * read as a drag that ends in a stray selection.
   */
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchDistance = 0;

  const onPointerDown = (event: PointerEvent) => {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDistance = Math.hypot(a.x - b.x, a.y - b.y);
      // A pinch is never a click, whatever it is preceded by.
      moved = Infinity;
    }
    dragging = true;
    moved = pointers.size === 2 ? Infinity : 0;
    lastX = event.clientX;
    lastY = event.clientY;
    // Capture keeps a fast drag tracked outside the canvas. It throws when the
    // pointer is already gone — a real race on touch (a second finger lifting during
    // the first), and always the case for synthesised events. Losing capture is not
    // worth losing the gesture over.
    try { canvas.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!stage) return;
    if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDistance > 0) {
        // Fingers apart zooms in, which is the direction every map and photo viewer
        // on the platform uses — so a growing distance must be a *positive* zoom.
        stage.dolly((distance - pinchDistance) * 0.0022);
      }
      pinchDistance = distance;
      dragging = false;
      return;
    }

    if (!dragging) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    stage.orbit(dx * 0.0026, dy * 0.0016);
  };

  const onPointerUp = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchDistance = 0;
    if (!dragging) {
      try { canvas.releasePointerCapture(event.pointerId); } catch { /* released */ }
      return;
    }
    dragging = false;
    try { canvas.releasePointerCapture(event.pointerId); } catch { /* released */ }
    // A drag must never select: 6 px separates a shaky click from a pan.
    if (moved > 6 || !stage) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
    const id = stage.pick(x, y);
    if (id) stage.selectProduct(id);
  };

  const onWheel = (event: WheelEvent) => {
    if (!stage) return;
    event.preventDefault();
    // The rig routes this to the inspection zoom while a product is selected, and to
    // the room dolly otherwise. The two want opposite signs: scrolling *down* walks
    // the camera into the room, but on a product it must back away — which is what
    // every photo viewer on the platform does. Measured, not assumed: the first
    // version magnified on a downward scroll and shrank on an upward one.
    stage.dolly((currentSelection ? -event.deltaY : event.deltaY) * 0.0008);
  };

  /**
   * What the room opens on.
   *
   * The establishing pose aims down the hall at the island, which is right when
   * the counters are full. When the counters are nearly empty — a new catalogue,
   * or one that has only just started being photographed — that same pose is a
   * close-up of an empty plinth, and it reads as a broken showroom rather than an
   * honest one. So when the overview itself has no products but exactly one
   * department does, the room opens in that department: the customer sees the
   * product there is, instead of the furniture it is not standing on.
   */
  if (stage) {
    // `visibleZones()` holds the seven departments; the overview places nothing.
    const perDepartment = visibleZones().filter((zone) => zone.placements.length > 0);
    if (perDepartment.length === 1) {
      const only = perDepartment[0].department as DepartmentId;
      // `goToDepartment` is the same path the department bar uses, so the bar,
      // the chips and the camera cannot disagree about where the guest is.
      stage.goToDepartment(only);
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  /* ---------------------------------------------------------- keyboard */

  // Every action here also has a DOM control, so the experience is operable
  // without a pointer and without seeing the room.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!stage) return;
    // While the panel is open, a key pressed inside it belongs to its own controls:
    // arrow keys must not orbit the room while the customer is on the quantity
    // stepper, and typing in a field must never move the camera.
    const inPanel = event.target instanceof Element && event.target.closest('#showroom-inspection');
    if (inPanel) return;

    // Arrow keys are already the camera's, so paging a department is bound to the
    // Page keys — the same keys a customer would use to page a deck or a document.
    // Shift is not needed, and Escape closes, which is the convention the whole
    // site uses.
    if (currentSelection && (event.key === 'PageUp' || event.key === 'PageDown')) {
      event.preventDefault();
      stage.stepSelection(event.key === 'PageUp' ? -1 : 1);
      return;
    }

    switch (event.key) {
      case 'ArrowLeft': stage.orbit(-0.08, 0); event.preventDefault(); break;
      case 'ArrowRight': stage.orbit(0.08, 0); event.preventDefault(); break;
      case 'ArrowUp': stage.orbit(0, -0.04); event.preventDefault(); break;
      case 'ArrowDown': stage.orbit(0, 0.04); event.preventDefault(); break;
      case 'Escape': if (currentSelection) stage.returnToRoom(); else stage.goToOverview(); break;
      case 'Enter': {
        // Open the first product of the department from the canvas, so the room is
        // usable without hunting for a chip.
        if (currentSelection) break;
        const first = visibleZones().find((z) => z.department === currentDepartment)?.placements[0];
        if (first) { stage.selectProduct(first.publicId); event.preventDefault(); }
        break;
      }
      case '+': case '=': stage.dolly(0.1); event.preventDefault(); break;
      case '-': case '_': stage.dolly(-0.1); event.preventDefault(); break;
      case '[': stage.goToDepartment(previousDepartment(currentDepartment)); break;
      case ']': stage.goToDepartment(nextDepartment(currentDepartment)); break;
      default: break;
    }
  };
  canvas.addEventListener('keydown', onKeyDown);

  // The overview button in the bar is the overview department, so the separate
  // reset control from the prototype is no longer needed.
  // Re-compose on resize: the panel moves from a right-hand card to a bottom
  // sheet, so the free area of the frame changes with it.
  let lastLayout = layoutFor();
  const onResize = () => {
    const next = layoutFor();
    if (next !== lastLayout) {
      lastLayout = next;
      if (currentSelection) void renderPanel();
      return;
    }
    // Same layout, new size: the free area changed, so the composition must too.
    if (currentSelection) stage?.reframeInspection(freeFrame());
  };
  window.addEventListener('resize', onResize);

  syncBar('overview');
  buildChips('overview');
  document.addEventListener('visibilitychange', onModelRefreshVisibility);
  modelRefreshTimer = window.setInterval(() => {
    if (!document.hidden) void refreshModels();
  }, 30_000);

  return {
    select: (publicId: string | null) => stage?.selectProduct(publicId),
    goTo: (department: DepartmentId) => stage?.goToDepartment(department),
    refreshModels,
    /**
     * The catalogue has arrived after the room was built.
     *
     * Everything derived from it has to be redone, not just the geometry: the chip
     * row, the zone label, and the empty-state sentence (which must disappear the
     * moment there is something to show). `buildZoneRecords` inside
     * `reloadCatalogue` reads `visibleZones()`, which reads the gallery that has
     * just been written.
     */
    reloadCatalogue: () => {
      stage?.reloadCatalogue();

      // The empty sentence is decided once, at boot, from an empty gallery. Undo
      // it now that there is stock, and put it back if there genuinely is none.
      const empty = photographableCount() === 0;
      if (empty) {
        if (status) {
          status.textContent = 'No products have been photographed yet, so the room is empty. '
            + 'Every product you add a picture to appears here.';
        }
        host.dataset.empty = 'true';
      } else {
        if (status) status.textContent = '';
        delete host.dataset.empty;
      }

      const department = currentDepartment;
      syncBar(department);
      buildChips(department);
      syncChips(currentSelection);
      if (zoneLabel) zoneLabel.textContent = `${departmentLabel(department)} · ${zoneSummary(department)}`;
      if (currentSelection) void renderPanel();
      onResize();
    },
    /** The page pushes its current selection in; the panel reads it, never owns it. */
    setSelectionLines: (lines) => {
      /*
       * Replace the view wholesale rather than diffing.
       *
       * The page is the owner; this is a projection of its state. Diffing would mean
       * keeping a second notion of what the list "should" be, which is exactly the
       * drift this design exists to avoid.
       */
      const changed = JSON.stringify(lines) !== JSON.stringify(selectionLines);
      selectionLines = lines.map((line) => ({ ...line }));
      const next = benchState();
      const ids = next.lines.map((line) => line.publicId).join(',');
      if (changed && ids !== lastPairingIds) {
        lastPairingIds = ids;
        refreshPairings();
      }
      renderBench();
      renderServices();
    },
    onSelectionCommand: (listener) => {
      selectionCommandListeners.add(listener);
      return () => selectionCommandListeners.delete(listener);
    },
    openSelectionPanel: () => host.dispatchEvent(new CustomEvent('showroom:open-selection', { bubbles: true })),
    setSelectionUnits: (units: Record<string, number>) => {
      const changed = JSON.stringify(units) !== JSON.stringify(selectionUnits);
      selectionUnits = { ...units };
      if (changed && currentSelection) void renderPanel();
    },
    onAddToSelection: (listener) => {
      addListeners.add(listener);
      return () => addListeners.delete(listener);
    },
    onInspectionChange: (listener) => {
      inspectionListeners.add(listener);
      return () => inspectionListeners.delete(listener);
    },
    probe: {
      framing: (department: DepartmentId) => stage?.framing(department) ?? null,
      cameraPose: () => stage?.cameraPose() ?? null,
      support: (department: DepartmentId) => stage?.support(department) ?? null,
      subjectBounds: () => stage?.subjectBounds() ?? {
        publicId: null, screen: null, coverage: 0, heightFraction: 0,
        clearOfPanel: true, canvas: { width: 0, height: 0 },
      },
      freeFrame: () => {
        const f = freeFrame();
        const c = canvas.getBoundingClientRect();
        return {
          left: Math.round(f.left - c.left), top: Math.round(f.top - c.top),
          right: Math.round(f.right - c.left), bottom: Math.round(f.bottom - c.top),
        };
      },
      forceReframe: () => stage?.reframeInspection(freeFrame()) ?? false,
      inspectionState: () => stage?.inspectionState() ?? {
        active: false, moved: false, moving: false, shift: 0, lift: 0, zoom: 1, aspect: 0, frame: 0,
      },
      department: () => currentDepartment,
      selection: () => currentSelection,
      bench: () => ({
        open: bench.isOpen,
        lines: benchState().lines.map((line) => line.publicId),
        notes: benchNotes,
      }),
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('keydown', onKeyDown);
      bar?.removeEventListener('click', onBarClick);
      productList?.removeEventListener('click', onChipClick);
      backButton?.removeEventListener('click', onBack);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onModelRefreshVisibility);
      window.clearInterval(modelRefreshTimer);
      window.clearTimeout(pairingTimer);
      panel.dispose();
      bench.dispose();
      toggle.remove();
      stage?.dispose();
      stage = null;
      styles.release();
      hud.dataset.state = 'disposed';
      if (status) status.textContent = '';
    },
  };
};

const nextDepartment = (current: DepartmentId): DepartmentId => {
  const index = BAR_ORDER.indexOf(current);
  return BAR_ORDER[(index + 1) % BAR_ORDER.length];
};

const previousDepartment = (current: DepartmentId): DepartmentId => {
  const index = BAR_ORDER.indexOf(current);
  return BAR_ORDER[(index - 1 + BAR_ORDER.length) % BAR_ORDER.length];
};

export default boot;

if (host) {
  /*
   * The catalogue starts first; the room builds alongside it.
   *
   * `loadGallery` used to run after `boot()`, so the customer's chips waited
   * behind the whole room build — seconds on a software raster, and long enough
   * for a fast network to look like a broken one. Starting the fetch first lets
   * the two proceed in parallel, and both orderings were designed for: the
   * listing is buffered for `boot` (`publishedModels` applies it when the stage
   * exists), and this `.then` cannot run before `boot()` returns, because the
   * fetch cannot resolve until the synchronous build has finished.
   *
   * The honest empty state is unchanged: until the catalogue answers, `boot`
   * still reads `photographableCount() === 0` and says so — a room built from an
   * empty catalogue is the truth for a moment, not a lie. What was a lie was the
   * page telling a customer "The 3D showroom could not download" when the engine
   * was fine and the catalogue was merely slow.
   */
  void loadGallery().then(() => {
    // The element may be gone by the time the network answers: the customer can
    // have left the page. Touching a disposed stage would throw inside a promise
    // nobody is watching.
    if (!host.isConnected) return;
    host.__showroom?.reloadCatalogue?.();
    host.dispatchEvent(new CustomEvent('showroom:catalogue', {
      detail: { products: photographableCount() },
    }));
  });

  const instance = boot();
  host.__showroom = instance;
  // The suites reach it off the element they already drive, not off `window`.
  (window as unknown as { __showroomProbe?: unknown }).__showroomProbe = instance?.probe ?? null;
  if (!host.dataset.state) host.dataset.state = instance ? 'ready' : 'failed';
  host.dispatchEvent(new CustomEvent('showroom:engine-ready'));
  // A second boot on the same element would create a second Stage and therefore a
  // second animation loop. The element itself is the guard.
  const onHostDispose = (event: Event) => {
    // React dispatches on the exact mount node. The document-level event remains
    // supported for the standalone browser suites, but a mount-local dispose
    // must never tear down a different showroom entered in another tab/instance.
    if (event.target !== host && event.target !== document) return;
    host.__showroom?.dispose();
    delete host.__showroom;
    document.removeEventListener('showroom:host-dispose', onHostDispose);
  };
  document.addEventListener('showroom:host-dispose', onHostDispose);
}

/** Re-exported so the test suite can assert the plan against the catalogue. */
export { DEPARTMENTS, ZONES, setGallery, photographableCount };
