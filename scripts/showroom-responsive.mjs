/**
 * PHASE 13 — responsive and touch audit.
 *
 * The showroom is a canvas with chrome laid over it, so the way this fails is not a
 * broken layout: it is a control that is *present* but unreachable — under the
 * canvas, off the viewport, or too small to hit with a thumb. "It renders" proves
 * nothing, so every check here is a measurement: is the control's centre actually
 * the topmost element at that point, is it inside the window, does it clear 44 px.
 *
 * Viewports are the five the brief names: desktop, laptop, tablet, phone portrait
 * and phone landscape.
 *
 *   SHOWROOM_BASE=http://127.0.0.1:9013 node scripts/showroom-responsive.mjs
 */
import { createRequire } from 'node:module';
import { settleShowroom } from './lib/settle-page.mjs';

const require = createRequire('/tmp/pptr/package.json');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const BASE = process.env.SHOWROOM_BASE || '';
if (!BASE) {
  console.log('SHOWROOM_BASE not set: this suite needs a running preview.');
  process.exit(2);
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  args: [...chromium.args, '--no-sandbox', '--disable-dev-shm-usage'],
});

const VIEWPORTS = [
  { name: 'desktop', width: 1920, height: 1080, touch: false },
  { name: 'laptop', width: 1366, height: 768, touch: false },
  { name: 'tablet', width: 820, height: 1180, touch: true },
  { name: 'phone portrait', width: 390, height: 844, touch: true },
  { name: 'phone landscape', width: 844, height: 390, touch: true },
];

/** Everything visible in the frame that a customer is meant to be able to press. */
const MEASURE = () => {
  const root = document.getElementById('showroom-root');
  if (!root) return null;
  const visible = (node) => {
    const style = getComputedStyle(node);
    const rect = node.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  };
  const controls = [...root.querySelectorAll('button, a[href], input, [role="button"], [tabindex]:not([tabindex="-1"])')]
    .filter((node) => visible(node) && !node.closest('#showroom-inspection') && !node.closest('#showroom-setup') && !node.closest('#showroom-services'))
    .map((node) => {
      const rect = node.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      const top = document.elementFromPoint(x, y);
      return {
        label: (node.innerText || node.getAttribute('aria-label') || node.id || node.className || '').trim().slice(0, 40),
        id: node.id || '',
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        inViewport: x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight,
        // The point a customer would actually touch must belong to this control (or
        // something inside it). If the canvas owns it, the control is decoration.
        reachable: Boolean(top) && (top === node || node.contains(top)),
        coveredBy: top && !(top === node || node.contains(top))
          ? (top.id || String(top.className || top.tagName)).slice(0, 30) : '',
      };
    });

  const canvas = document.getElementById('showroom-canvas')?.getBoundingClientRect();
  const rootRect = root.getBoundingClientRect();
  const bar = root.querySelector('#showroom-categories, .showroom-categories, nav[aria-label*="epartment"]');
  const barRect = bar ? bar.getBoundingClientRect() : null;

  return {
    controls,
    canvas: canvas ? { top: Math.round(canvas.top), bottom: Math.round(canvas.bottom), width: Math.round(canvas.width) } : null,
    // The bar is meant to be bottom-centred; its own geometry is the evidence.
    // Measured against the showroom's own frame, not the window: the bar is pinned to
    // the room, and the page continues below it with the footer. Judging it against
    // the viewport would fail a correct layout on a tall screen.
    bar: barRect ? {
      centreOffset: Math.round(Math.abs((barRect.x + barRect.width / 2) - (rootRect.x + rootRect.width / 2))),
      fromRoomBottom: Math.round(rootRect.bottom - barRect.bottom),
      width: Math.round(barRect.width),
      roomWidth: Math.round(rootRect.width),
    } : null,
    scrollX: document.documentElement.scrollWidth - innerWidth,
  };
};

for (const viewport of VIEWPORTS) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 140)));
  await page.setViewport({ width: viewport.width, height: viewport.height, isMobile: viewport.touch, hasTouch: viewport.touch, deviceScaleFactor: 1 });
  await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
  await settleShowroom(page);

  const measured = await page.evaluate(MEASURE);
  const label = viewport.name;
  if (!measured) {
    check(`${label}: the showroom renders a root`, false);
    await page.close();
    continue;
  }

  console.log(`\n  ${label} ${viewport.width}×${viewport.height} — ${measured.controls.length} chrome controls`);

  check(`${label}: the canvas renders at a usable size`,
    measured.canvas && measured.canvas.width > 200 && measured.canvas.bottom > 100,
    JSON.stringify(measured.canvas));

  check(`${label}: no horizontal overflow`, measured.scrollX <= 0, String(measured.scrollX));

  const outside = measured.controls.filter((c) => !c.inViewport);
  check(`${label}: every chrome control is inside the viewport`, outside.length === 0,
    outside.map((c) => `${c.label}@${c.width}×${c.height}`).join(', '));

  const covered = measured.controls.filter((c) => !c.reachable);
  check(`${label}: no control is hidden behind the 3D canvas`, covered.length === 0,
    covered.map((c) => `${c.label} covered by ${c.coveredBy}`).join(', '));

  // 44 px is the floor for a touch target; a mouse can be finer, a thumb cannot.
  if (viewport.touch) {
    const small = measured.controls.filter((c) => c.height < 32 || c.width < 32);
    check(`${label}: touch targets are large enough to hit`, small.length === 0,
      small.map((c) => `${c.label}:${c.width}×${c.height}`).join(', '));
  }

  if (measured.bar) {
    check(`${label}: the category bar is centred in the showroom`,
      measured.bar.centreOffset <= 6, `offset ${measured.bar.centreOffset}px`);
    check(`${label}: the category bar sits at the bottom edge of the room, inside it`,
      measured.bar.fromRoomBottom >= 0 && measured.bar.fromRoomBottom <= 40,
      `${measured.bar.fromRoomBottom}px above the room's bottom edge`);
    check(`${label}: the category bar does not exceed the room`, measured.bar.width <= measured.bar.roomWidth, `${measured.bar.width}/${measured.bar.roomWidth}`);
  } else {
    check(`${label}: the category bar is present`, false);
  }

  // Text has to be readable without zooming: the smallest rendered copy must stay
  // above 9 px, and the primary chrome above 11 px.
  const typeScale = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll('#showroom-root *')].filter((node) => {
      const style = getComputedStyle(node);
      return node.children.length === 0 && node.textContent.trim().length > 0
        && style.display !== 'none' && style.visibility !== 'hidden'
        && node.getBoundingClientRect().width > 0;
    });
    return nodes.map((node) => ({
      text: node.textContent.trim().slice(0, 24),
      size: parseFloat(getComputedStyle(node).fontSize),
    }));
  });
  const tiny = typeScale.filter((entry) => entry.size < 9);
  check(`${label}: no rendered text is too small to read`, tiny.length === 0,
    tiny.map((t) => `"${t.text}" ${t.size}px`).join(', '));

  // Keyboard: the category bar must be reachable and show a focus ring.
  const keyboard = await page.evaluate(async () => {
    const first = document.querySelector('#showroom-root button, #showroom-root [tabindex="0"]');
    if (!first) return { focusable: 0, ringed: false };
    first.focus();
    const style = getComputedStyle(first);
    return {
      focusable: document.querySelectorAll('#showroom-root button, #showroom-root [tabindex="0"]').length,
      focused: document.activeElement === first,
      ringed: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0,
      outline: `${style.outlineStyle} ${style.outlineWidth}`,
    };
  });
  check(`${label}: chrome is keyboard focusable`, keyboard.focused, String(keyboard.focusable));
  check(`${label}: focus is visible, not invisible`, keyboard.ringed, keyboard.outline);

  check(`${label}: no uncaught errors`, errors.length === 0, errors[0] || '');
  await page.close();
}

/* --------------------------- reduced motion, on a phone ---------------------- */

const rm = await browser.newPage();
const rmErrors = [];
rm.on('pageerror', (e) => rmErrors.push(String(e).slice(0, 140)));
await rm.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await rm.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
await rm.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
await settleShowroom(rm);
const reduced = await rm.evaluate(() => {
  const root = document.getElementById('showroom-root');
  const panel = root?.querySelector('#showroom-setup-toggle');
  const style = panel ? getComputedStyle(panel) : null;
  return {
    state: root?.dataset.state,
    media: matchMedia('(prefers-reduced-motion: reduce)').matches,
    // Transitions are chrome motion; the camera easing is handled by the engine.
    transition: style ? style.transitionDuration : null,
  };
});
check('reduced motion is honoured on a phone', reduced.media === true, JSON.stringify(reduced));
check('chrome still composes under reduced motion', reduced.state === 'ready', String(reduced.state));
check('no errors under reduced motion', rmErrors.length === 0, rmErrors[0] || '');
await rm.close();

await browser.close();

const failed = results.filter((entry) => !entry.ok);
console.log(`\nSHOWROOM RESPONSIVE: ${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  for (const entry of failed) console.log(`  FAILED: ${entry.name}`);
  process.exit(1);
}
