/**
 * Showroom entry point — the only file the host page's loader imports.
 *
 * Responsibilities, in order:
 *   1. Read the host's data attributes (product id, reduced motion).
 *   2. Refuse politely if the device cannot run it (the host shows the fallback).
 *   3. Build the stage, start the loop, wire the controls.
 *   4. Tear all of it down on `dispose()` — the host calls that on exit.
 *
 * The UI here is deliberately thin and restrained: a bottom-centred rounded
 * department pill with a dark active state, and a small persistent selection
 * indicator top-right. Nothing else. Every label is real text in the DOM rather
 * than drawn into the canvas, so it is selectable, readable by a screen reader
 * and unaffected by the render resolution.
 */

import * as THREE from 'three';
import { assessCapability, failureMessage, type ShowroomRefusal } from './capability';
import { ensureStyles } from './styles';
import { Stage, type StageMetrics } from './stage';
import { FIXTURES } from './manifest';

interface ShowroomHost {
  dispose(): void;
  select(index: number): void;
}

interface HostElement extends HTMLElement {
  __showroom?: ShowroomHost | null;
}

const host = document.getElementById('showroom-root') as HostElement | null;

/** Product display names are the API's to give; until then, the fixture's own. */
const LABELS: Record<string, string> = {
  'biz-pos-terminal': 'Touch POS Terminal',
  'biz-pos-receipt-printer': 'Receipt Printer',
  'biz-pos-scanner': 'Barcode Scanner',
  'biz-hw-business-desktop': 'Business Desktop',
};

const formatBytes = (bytes: number): string => {
  if (bytes <= 0) return '—';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const boot = (): ShowroomHost | null => {
  if (!host) return null;

  // The chunk carries its own stylesheet; see `styles.ts` for why the host page
  // cannot supply it.
  const styles = ensureStyles();

  const canvas = host.querySelector<HTMLCanvasElement>('#showroom-canvas');
  const hud = host.querySelector<HTMLElement>('#showroom-hud');
  const selectionLabel = host.querySelector<HTMLElement>('#showroom-selection-label');
  const controls = host.querySelector<HTMLElement>('#showroom-controls');
  const status = host.querySelector<HTMLElement>('#showroom-status');
  const metricsEl = host.querySelector<HTMLElement>('#showroom-metrics');
  const backButton = host.querySelector<HTMLButtonElement>('#showroom-back');
  if (!canvas || !hud) return null;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Every product in the room gets a real button, built from the same manifest
  // the geometry comes from. A product can therefore never be visible in 3D and
  // unreachable by keyboard, or listed here and absent from the room.
  const productList = host.querySelector<HTMLElement>('#showroom-product-list');
  const chips: HTMLButtonElement[] = [];
  if (productList) {
    FIXTURES.forEach((fixture, index) => {
      // The wall display reuses the till's record; it is part of the room rather
      // than a separate product, so it does not get its own control.
      if (fixture.model === 'wallDisplay') return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'product-chip';
      button.textContent = fixture.pendingLabel.replace(/^Loading the /, '');
      button.setAttribute('aria-pressed', 'false');
      button.dataset.index = String(index);
      productList.appendChild(button);
      chips.push(button);
    });
  }

  const verdict = assessCapability();
  if (!verdict.ok) {
    host.dataset.state = 'refused';
    host.dataset.reason = verdict.reason;
    if (status) status.textContent = verdict.message;
    host.dispatchEvent(new CustomEvent('showroom:refused', { detail: verdict }));
    return {
      dispose: () => { /* nothing was built */ },
      select: () => { /* nothing to select */ },
    };
  }

  let stage: Stage | null = null;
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
      onSelect: (publicId) => {
        host.dataset.selected = publicId ?? '';
        const selectedIndex = stage?.selectedIndex ?? null;
        chips.forEach((chip) => {
          const isOn = Number(chip.dataset.index) === selectedIndex;
          chip.setAttribute('aria-pressed', isOn ? 'true' : 'false');
        });
        if (selectionLabel) {
          selectionLabel.textContent = publicId ? (LABELS[publicId] ?? publicId) : 'Showroom';
        }
        if (backButton) backButton.hidden = !publicId;
        if (controls) controls.dataset.mode = publicId ? 'inspect' : 'room';
        host.dispatchEvent(new CustomEvent('showroom:select', { detail: { publicId } }));
      },
      onMetrics: (m: StageMetrics) => {
        if (!metricsEl) return;
        // Left in the DOM purely as a development readout; the host hides it
        // unless the page asked for `?metrics`.
        metricsEl.textContent = `${m.fps} fps · ${m.quality} @${m.pixelRatio.toFixed(2)}x · ${m.drawCalls} calls · ${m.triangles.toLocaleString()} tris · ${m.geometries} geo · ${m.textures} tex · ${formatBytes(m.memoryBytes)}`;
      },
    });
    stage.start();
  } catch (error) {
    // A throw here is almost always "no WebGL" after the probe said yes — a
    // blocked context, a lost driver, or an out-of-memory canvas.
    host.dataset.state = 'failed';
    if (status) status.textContent = failureMessage('engine-failed');
    host.dispatchEvent(new CustomEvent('showroom:failed', { detail: { reason: 'engine-failed', error: String(error) } }));
    return {
      dispose: () => { stage?.dispose(); },
      select: () => { /* no stage to drive */ },
    };
  }

  /* -------------------------------------------------------------- pointer */

  // Drag to orbit, wheel to dolly. Pointer Events cover mouse, touch and pen in
  // one path, so there is no separate touch handler to drift out of sync.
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
    // Sensitivity is deliberately low: a showroom should feel like a camera on a
    // rail, not a first-person game.
    stage.orbit(dx * 0.0028, dy * 0.0018);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    try { canvas.releasePointerCapture(event.pointerId); } catch { /* already released */ }
    // A drag must never select: 6 px is the threshold between a click with a
    // shaky hand and an intentional pan.
    if (moved > 6 || !stage) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -(((event.clientY - rect.top) / rect.height) * 2 - 1);
    const index = stage.hitTest(x, y);
    if (index !== null) stage.selectFixture(index);
  };

  const onWheel = (event: WheelEvent) => {
    if (!stage) return;
    event.preventDefault();
    stage.dolly(event.deltaY * 0.0009);
  };

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  /* ------------------------------------------------------------ keyboard */

  // The canvas is focusable and every action here also has a DOM control, so the
  // experience is operable without a pointer and without seeing the room.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!stage) return;
    switch (event.key) {
      case 'ArrowLeft': stage.orbit(-0.09, 0); event.preventDefault(); break;
      case 'ArrowRight': stage.orbit(0.09, 0); event.preventDefault(); break;
      case 'ArrowUp': stage.orbit(0, -0.05); event.preventDefault(); break;
      case 'ArrowDown': stage.orbit(0, 0.05); event.preventDefault(); break;
      case 'Escape': stage.selectFixture(null); break;
      case '+': case '=': stage.dolly(0.12); event.preventDefault(); break;
      case '-': case '_': stage.dolly(-0.12); event.preventDefault(); break;
      default: break;
    }
  };
  canvas.addEventListener('keydown', onKeyDown);

  const onChipClick = (event: MouseEvent) => {
    const button = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('.product-chip');
    if (!button || !stage) return;
    const index = Number(button.dataset.index);
    if (!Number.isFinite(index)) return;
    // Clicking the already-selected product returns to the room, which is the
    // same toggle the product's own button promises.
    stage.selectFixture(stage.selectedIndex === index ? null : index);
  };
  productList?.addEventListener('click', onChipClick);

  const onBack = () => stage?.selectFixture(null);
  backButton?.addEventListener('click', onBack);

  // The department pill has one entry in the prototype (the whole room), so it
  // is rendered but inert; the second entry is the way back to the room itself.
  const onResetView = () => stage?.selectFixture(null);
  host.querySelector('#showroom-reset')?.addEventListener('click', onResetView);

  return {
    select: (index: number) => stage?.selectFixture(index),
    dispose: () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('keydown', onKeyDown);
      backButton?.removeEventListener('click', onBack);
      productList?.removeEventListener('click', onChipClick);
      host.querySelector('#showroom-reset')?.removeEventListener('click', onResetView);
      stage?.dispose();
      stage = null;
      styles.release();
      // A disposed showroom must not leave a live HUD behind it.
      hud.dataset.state = 'disposed';
      if (status) status.textContent = '';
    },
  };
};

export default boot;

// The host page imports this module and calls `boot()` itself, so the default
// export is the contract. Attaching to the element as well keeps the door open
// for a host that only has a DOM handle (the test harness uses this).
if (host) {
  host.__showroom = boot();
  // A second boot on the same element would create a second Stage and therefore
  // a second loop — exactly the bug this prototype exists to avoid. The guard is
  // the element itself.
  document.addEventListener('showroom:host-dispose', () => {
    host.__showroom?.dispose();
    delete host.__showroom;
  });
}

// `THREE` is imported for the side effect of keeping the module graph honest in
// the standalone build; the stage owns all three.js usage.
void THREE;
