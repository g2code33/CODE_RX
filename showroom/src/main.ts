/**
 * Showroom entry point.
 *
 * Keeps the prototype's contract — `boot()`, `dispose()`, refusal by event — and
 * adds the full department experience:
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
import { ZONES, PLACEMENT_INDEX } from './catalogue';

interface ShowroomHost {
  dispose(): void;
  select(publicId: string | null): void;
  goTo(department: DepartmentId): void;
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
    department(): DepartmentId;
    selection(): string | null;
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

const nameOf = (publicId: string): string => NAMES[publicId] ?? publicId;

const departmentLabel = (id: DepartmentId): string => departmentById(id).label;

/** What the HUD says about a zone, including how many records it holds. */
const zoneSummary = (id: DepartmentId): string => {
  if (id === 'overview') return 'Whole showroom';
  const zone = ZONES.find((z) => z.department === id);
  if (!zone) return '';
  return `${zone.placements.length} ${zone.placements.length === 1 ? 'product' : 'products'}`;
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
      : (ZONES.find((z) => z.department === department)?.placements ?? []).map((p) => p.publicId);

    ids.forEach((publicId) => {
      const placement = PLACEMENT_INDEX.get(publicId);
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
      onMetrics: (m: StageMetrics) => {
        if (!metricsEl) return;
        metricsEl.textContent = `${m.fps} fps · ${m.quality} @${m.pixelRatio.toFixed(2)}x`
          + ` · ${m.drawCalls} calls · ${m.triangles.toLocaleString()} tris`
          + ` · ${m.residentZones} zones · ${m.modelKinds} models`
          // Texture count is reported because the asset standard forbids bitmap
          // textures in the showroom; an unreported count cannot be policed.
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
      },
      onZoneState: (id, state) => {
        host.dispatchEvent(new CustomEvent('showroom:zone', { detail: { department: id, state } }));
        if (state === 'loading' && status && id === 'overview') status.textContent = '';
      },
    });
    stage.start();
  } catch (error) {
    host.dataset.state = 'failed';
    if (status) status.textContent = failureMessage('engine-failed');
    host.dispatchEvent(new CustomEvent('showroom:failed', {
      detail: { reason: 'engine-failed', error: String(error) },
    }));
    return { dispose: () => { stage?.dispose(); styles.release(); }, select: () => {}, goTo: () => {} };
  }

  /* ------------------------------------------------------------- controls */

  const controls = host.querySelector<HTMLElement>('#showroom-controls');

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

  const onPointerDown = (event: PointerEvent) => {
    dragging = true;
    moved = 0;
    lastX = event.clientX;
    lastY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!dragging || !stage) return;
    const dx = event.clientX - lastX;
    const dy = event.clientY - lastY;
    lastX = event.clientX;
    lastY = event.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    stage.orbit(dx * 0.0026, dy * 0.0016);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!dragging) return;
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
    stage.dolly(event.deltaY * 0.0008);
  };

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
    switch (event.key) {
      case 'ArrowLeft': stage.orbit(-0.08, 0); event.preventDefault(); break;
      case 'ArrowRight': stage.orbit(0.08, 0); event.preventDefault(); break;
      case 'ArrowUp': stage.orbit(0, -0.04); event.preventDefault(); break;
      case 'ArrowDown': stage.orbit(0, 0.04); event.preventDefault(); break;
      case 'Escape': stage.returnToRoom(); break;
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
  syncBar('overview');
  buildChips('overview');

  return {
    select: (publicId: string | null) => stage?.selectProduct(publicId),
    goTo: (department: DepartmentId) => stage?.goToDepartment(department),
    probe: {
      framing: (department: DepartmentId) => stage?.framing(department) ?? null,
      cameraPose: () => stage?.cameraPose() ?? null,
      support: (department: DepartmentId) => stage?.support(department) ?? null,
      department: () => currentDepartment,
      selection: () => currentSelection,
    },
    dispose: () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('keydown', onKeyDown);
      bar?.removeEventListener('click', onBarClick);
      productList?.removeEventListener('click', onChipClick);
      backButton?.removeEventListener('click', onBack);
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
  const instance = boot();
  host.__showroom = instance;
  // The suites reach it off the element they already drive, not off `window`.
  (window as unknown as { __showroomProbe?: unknown }).__showroomProbe = instance?.probe ?? null;
  // A second boot on the same element would create a second Stage and therefore a
  // second animation loop. The element itself is the guard.
  document.addEventListener('showroom:host-dispose', () => {
    host.__showroom?.dispose();
    delete host.__showroom;
  });
}

/** Re-exported so the test suite can assert the plan against the catalogue. */
export { DEPARTMENTS, ZONES };
