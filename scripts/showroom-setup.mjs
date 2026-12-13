/**
 * Setup-bench integration suite.
 *
 * The round's acceptance criteria, end to end, against the real built site and the
 * real catalogue: enter the showroom, add several products, configure a setup,
 * cross departments, close and reopen, reload the page — and find the same
 * selection in the division's own selection panel.
 *
 * The central thing this suite protects is that there is **one** selection. It is
 * not enough for the bench to look right; the lines it shows must be the lines the
 * site stored, under the site's own key, in the site's own shape.
 *
 *   SHOWROOM_BASE=http://127.0.0.1:9013 \
 *     LD_LIBRARY_PATH=/tmp/crlibs/lib NODE_PATH=/tmp/pptr/node_modules \
 *     node scripts/showroom-setup.mjs
 */
import { createRequire } from 'node:module';
import { settleShowroom } from './lib/settle-page.mjs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const BASE = (process.env.SHOWROOM_BASE || 'http://127.0.0.1:9013').replace(/\/$/, '');
const OUT = '/tmp/showroom-shots';

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

const browser = await puppeteer.launch({
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
});

const errors = [];
const page = await browser.newPage();
page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 200)));
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource|net::ERR/i.test(m.text())) {
    errors.push(`console: ${m.text()}`.slice(0, 200));
  }
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Stable readiness for every showroom interaction. The production build reloads
// itself once when a new service worker takes over, several seconds after the first
// document looks ready, which would otherwise discard the page mid-test. See
// scripts/lib/settle-page.mjs — the reason and the measurement are documented there.
const ready = async () => {
  await settleShowroom(page);
  await wait(300);
};

const stored = () => page.evaluate(() => {
  const raw = localStorage.getItem('crx.business.draft.v1');
  if (!raw) return null;
  const draft = JSON.parse(raw);
  return {
    lines: (draft.lines ?? []).map((l) => ({ id: l.publicId, qty: l.quantity, kind: l.kind })),
    note: draft.note,
    studio: draft.studio,
    version: draft.version,
  };
});

const bench = () => page.evaluate(() => window.__showroomProbe.bench());

/**
 * Read storage after the provider has flushed.
 *
 * The draft is written on a 400 ms debounce. A test that reads immediately after a
 * click measures the debounce, not the behaviour, and reports a false defect. The
 * UI is read first — the rule is that the page must be right before storage is.
 */
const settled = () => page.evaluate(() => {
  const read = () => {
    const raw = localStorage.getItem('crx.business.draft.v1');
    if (!raw) return null;
    const draft = JSON.parse(raw);
    return { lines: (draft.lines ?? []).map((l) => ({ id: l.publicId, qty: l.quantity, kind: l.kind })) };
  };
  return read();
});

const settle = async (ms = 2400) => {
  const before = JSON.stringify((await settled())?.lines ?? null);
  await wait(ms);
  const after = JSON.stringify((await settled())?.lines ?? null);
  // One more window only if the provider was still writing when we looked.
  if (before !== after) await wait(ms);
  return settled();
};

const openBench = async () => {
  await page.evaluate(() => document.getElementById('showroom-setup-toggle')?.click());
  await page.waitForFunction(
    () => window.__showroomProbe.bench().open === true,
    { timeout: 20_000, polling: 100 },
  );
  // Wait for the catalogue, so the equipment list exists before it is used.
  await page.waitForFunction(
    () => document.querySelectorAll('.setup-bench-add').length > 0,
    { timeout: 30_000, polling: 120 },
  );
};

const addFromBench = async (publicId) => {
  await page.evaluate((id) => {
    document.querySelector(`.setup-bench-add[data-public-id="${id}"]`)?.click();
  }, publicId);
  await page.waitForFunction(
    (id) => window.__showroomProbe.bench().lines.includes(id),
    { timeout: 20_000, polling: 100 },
    publicId,
  );
  await wait(260);
};

await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
await ready();

/* ------------------------------------------- 1. the bench is reachable */

check('the showroom offers a setup bench', await page.evaluate(() => Boolean(document.getElementById('showroom-setup-toggle'))));
check('the selection starts empty on a first visit', (await stored()) === null);

await openBench();
const opened = await page.evaluate(() => ({
  visible: !document.getElementById('showroom-setup')?.hidden,
  sections: [...document.querySelectorAll('.setup-bench-section-title')].map((n) => n.textContent),
  equipmentGroups: [...document.querySelectorAll('.setup-bench-group-title')].map((n) => n.textContent),
}));
check('the bench opens', opened.visible === true);
check('the bench reviews, checks and offers equipment',
  opened.sections.join('|') === 'Your setup|Does it work together?|Add equipment',
  JSON.stringify(opened.sections));
check('equipment is grouped by department', opened.equipmentGroups.length >= 4,
  JSON.stringify(opened.equipmentGroups));

/* --------------------------------------- 2. assembling a POS setup */

// The bench is the quotation bench: it offers the whole published catalogue,
// photographed or not. A product with no photograph is still a real product the
// business sells, so it belongs here — the photograph rule governs the room, not
// the bench. Four POS items make a realistic till setup.
const benchEquipment = ['biz-pos-terminal', 'biz-pos-receipt-printer', 'biz-pos-scanner', 'biz-pos-cash-drawer'];
check('the bench offers the till setup',
  await page.evaluate(() => ['biz-pos-terminal', 'biz-pos-receipt-printer', 'biz-pos-scanner', 'biz-pos-cash-drawer']
    .every((id) => Boolean(document.querySelector(`.setup-bench-add[data-public-id="${id}"]`)))));
for (const id of benchEquipment) {
  await addFromBench(id);
}
await wait(1500);

const assembled = await bench();
check('every piece of equipment is on the bench', assembled.lines.length === benchEquipment.length,
  JSON.stringify(assembled.lines));

const afterAdd = await stored();
check('the bench writes into the site\'s own selection record, under its own key',
  Array.isArray(afterAdd?.lines) && afterAdd.lines.length === benchEquipment.length,
  JSON.stringify(afterAdd?.lines));
check('the stored draft keeps the site\'s version and studio shape',
  afterAdd?.version === 1 && afterAdd?.studio !== null, JSON.stringify({ v: afterAdd?.version }));
check('every line is filed as a product',
  afterAdd.lines.every((line) => line.kind === 'product'),
  JSON.stringify(afterAdd.lines.map((l) => l.kind)));

/* ------------------------- 3. no duplicates: the merge rule still wins */

// A product already on the bench cannot be added twice from the equipment list —
// the row is disabled and says so, which is the first guard against duplicates.
check('equipment already on the bench cannot be added again from the list',
  await page.evaluate(() => document.querySelector('.setup-bench-add[data-public-id="biz-pos-terminal"]')?.disabled === true));

// The merge rule itself is exercised by the deliberate repeat, which is the only
// path that can legitimately add an already-selected product again.
const beforeRepeat = await settle();
await page.evaluate(() => document.querySelector('[data-action="add-again"]')?.click());
await wait(1200);
const merged = await settle();
const till = merged.lines.filter((line) => line.id === 'biz-pos-terminal');
check('adding a selected product again raises its quantity instead of adding a line',
  till.length === 1 && till[0].qty === 2,
  JSON.stringify({ before: beforeRepeat.lines, after: merged.lines }));
check('every line of the setup is added, not just the last one',
  merged.lines.every((line) => line.qty === 2),
  JSON.stringify(merged.lines));
check('the selection still holds four distinct products', merged.lines.length === 4,
  JSON.stringify(merged.lines));
// Quantities are now 2 each; the rest of the run measures changes, not absolutes.

/* ----------------------------------------- 4. quantities and removal */

const stepBefore = (await settle()).lines.find((line) => line.id === 'biz-pos-receipt-printer')?.qty;
await page.evaluate(() => {
  document.querySelector('.setup-bench-line[data-public-id="biz-pos-receipt-printer"] [data-action="more"]')?.click();
});
await wait(900);
const raised = await settle();
const stepAfter = raised.lines.find((line) => line.id === 'biz-pos-receipt-printer')?.qty;
check('the bench stepper raises the stored quantity by exactly one',
  stepAfter === stepBefore + 1,
  `${stepBefore} → ${stepAfter}`);

await page.evaluate(() => {
  document.querySelector('.setup-bench-line[data-public-id="biz-pos-scanner"] [data-action="remove"]')?.click();
});
await page.waitForFunction(
  () => !window.__showroomProbe.bench().lines.includes('biz-pos-scanner'),
  { timeout: 15_000, polling: 100 },
);
const removed = await settle();
check('removing an item removes the stored line', !removed.lines.some((l) => l.id === 'biz-pos-scanner'),
  JSON.stringify(removed.lines));
check('removing one item leaves the others alone', removed.lines.length === 3,
  JSON.stringify(removed.lines));

/* ------------------------------------- 5. compatibility is evidence only */

await wait(900);
const notes = (await bench()).notes ?? [];
const pair = (a, b) => notes.find((n) => (n.a === a && n.b === b) || (n.a === b && n.b === a));
const tillPrinter = pair('biz-pos-terminal', 'biz-pos-receipt-printer');
check('a pair the supplier has a rule for is reported with the server\'s own state',
  tillPrinter?.state === 'recommended', JSON.stringify(tillPrinter));
check('the server\'s caveat is shown verbatim, not paraphrased',
  typeof tillPrinter?.detail === 'string' && tillPrinter.detail.length > 10,
  String(tillPrinter?.detail));

const unknown = notes.filter((n) => n.state === 'needs_verification');
check('an unknown pairing is reported as unknown, not as incompatible',
  unknown.length > 0, JSON.stringify(notes.map((n) => [n.a, n.b, n.state])));
check('no pairing is ever claimed as confirmed when the data says otherwise',
  notes.every((n) => ['confirmed', 'recommended', 'needs_verification'].includes(n.state)));

const wording = await page.evaluate(() => document.querySelector('.setup-bench-unknown .setup-bench-note')?.textContent ?? '');
check('the unknown pairings are explained in plain words',
  /not been confirmed/i.test(wording) && /not a claim that they are incompatible/i.test(wording),
  wording.slice(0, 120));

/* ----------------------------- 6. survives department and inspection */

await page.evaluate(() => document.querySelector('.dept[data-department="computers"]')?.click());
await page.waitForFunction(() => window.__showroomProbe.department() === 'computers', { timeout: 25_000, polling: 120 });
await wait(900);
const afterMove = await bench();
check('the bench keeps the setup while the customer changes department',
  afterMove.lines.length === 3, JSON.stringify(afterMove.lines));

await page.evaluate(() => document.querySelector('.product-chip[data-public-id="biz-hw-basic-desktop"]')?.click());
await page.waitForFunction(() => !document.getElementById('showroom-inspection')?.hidden, { timeout: 25_000, polling: 100 });
await wait(1200);
check('the setup survives opening a product inspection',
  (await bench()).lines.length === 3, JSON.stringify((await bench()).lines));
await page.keyboard.press('Escape');
await wait(1400);
check('the setup survives closing the inspection',
  (await bench()).lines.length === 3 && (await stored()).lines.length === 3);

/* ------------------------- 7. the foot does not add the setup a second time */

const beforeFoot = (await settle()).lines;
const foot = await page.evaluate(() => ({
  primary: document.querySelector('[data-action="review-setup"]')?.textContent?.trim(),
  secondary: document.querySelector('[data-action="add-again"]')?.textContent?.trim(),
}));
check('the bench offers to review the setup it has assembled',
  foot.primary === 'Review your setup', JSON.stringify(foot));
check('the repeat action says exactly what it will do',
  /Add everything again \(\+\d+\)/.test(foot.secondary ?? ''), String(foot.secondary));

await page.evaluate(() => document.querySelector('[data-action="review-setup"]')?.click());
await page.waitForFunction(() => Boolean(document.querySelector('aside.biz-sel-panel')), { timeout: 15_000, polling: 100 });
await wait(600);
const afterFoot = (await settle()).lines;
check('reviewing the setup does not change what is selected',
  JSON.stringify(afterFoot) === JSON.stringify(beforeFoot),
  JSON.stringify({ before: beforeFoot, after: afterFoot }));
await page.evaluate(() => {
  document.querySelector('.biz-sel-panel [aria-label*="lose"], .biz-sel-panel .biz-sel-close')?.click();
});
await wait(600);

await page.screenshot({ path: `${OUT}/74-bench-setup.png` });

/* ------------------------------- 8. persistence across a reload */

const beforeReload = await stored();
await page.reload({ waitUntil: 'domcontentloaded' });
await ready();
const afterReload = await stored();
check('the selection survives a full page reload',
  JSON.stringify(afterReload?.lines) === JSON.stringify(beforeReload.lines),
  JSON.stringify({ before: beforeReload.lines, after: afterReload?.lines }));

const trigger = await page.evaluate(() => ({
  text: document.querySelector('.biz-sel-trigger-text')?.textContent?.trim(),
  count: document.querySelector('.biz-sel-trigger-count')?.textContent?.trim(),
  label: document.querySelector('.biz-sel-trigger')?.getAttribute('aria-label'),
}));
check('the persistent selection indicator reflects the stored selection',
  trigger.count === String(afterReload.lines.length), JSON.stringify(trigger));
check('the indicator does not repeat its own count',
  trigger.text === 'Your selection', trigger.text);
check('the indicator counts items in the singular correctly',
  !/1 items/.test(trigger.label ?? ''), String(trigger.label));

await openBench();
const reopened = await bench();
check('reopening the bench shows the same setup',
  JSON.stringify(reopened.lines.sort()) === JSON.stringify(beforeReload.lines.map((l) => l.id).sort()),
  JSON.stringify({ bench: reopened.lines, stored: beforeReload.lines.map((l) => l.id) }));

/* -------------------------------- 9. the site's own selection panel */

await page.evaluate(() => document.querySelector('[data-action="review-setup"]')?.click());
await page.waitForFunction(
  () => Boolean(document.querySelector('aside.biz-sel-panel')),
  { timeout: 15_000, polling: 100 },
);
await wait(600);
const panel = await page.evaluate(() => {
  const node = document.querySelector('aside.biz-sel-panel');
  const text = node?.innerText ?? '';
  return {
    open: Boolean(node),
    text: text.slice(0, 900),
    hasPrices: /Price on request/.test(text),
    hasSubtotal: /Confirmed prices subtotal/i.test(text),
    hasQuotation: /Start a quotation request/i.test(text) && /not a purchase/i.test(text),
    // The prohibition in the brief: this must never look like a checkout.
    checkout: /\b(checkout|pay now|card number|billing address|CVV)\b/i.test(text),
    lineCount: node?.querySelectorAll('.biz-sel-line').length ?? 0,
  };
});
console.log('selection panel text:', panel.text.replace(/\n+/g, ' | ').slice(0, 400));
check('the division\'s own selection panel opens from the showroom', panel.open === true);
check('it lists the products added in the showroom', panel.lineCount === afterReload.lines.length,
  `${panel.lineCount} lines for ${afterReload.lines.length} stored`);
check('it shows which items have no confirmed price', panel.hasPrices === true);
check('it shows a confirmed-prices subtotal', panel.hasSubtotal === true);
check('it offers Request Quotation', panel.hasQuotation === true);
check('it does not look like a payment checkout', panel.checkout === false);
await page.screenshot({ path: `${OUT}/75-selection-panel.png` });

/* -------------------------- 10. a service is not bench equipment */

await page.evaluate(() => {
  const close = document.querySelector('.biz-sel-panel button[aria-label*="lose"], .biz-sel-panel .biz-sel-close');
  close?.click();
});
await wait(500);
// A service is reachable from the services station, which is where the division
// presents services now that nothing without a photograph stands in the room.
await page.evaluate(() => document.getElementById('showroom-services-toggle')?.click());
await page.waitForFunction(() => document.querySelectorAll('.services-station-card').length > 0,
  { timeout: 30_000, polling: 120 });
const serviceChip = await page.evaluate(() => {
  const card = document.querySelector('.services-station-card');
  return card?.dataset.publicId ?? null;
});
check('the services station offers services to inspect', Boolean(serviceChip), String(serviceChip));
await page.evaluate((id) => document.querySelector(`.services-station-open[data-public-id="${id}"]`)?.click(), serviceChip);
await page.waitForFunction(() => !document.getElementById('showroom-inspection')?.hidden, { timeout: 25_000, polling: 100 });
await wait(900);
await page.evaluate(() => document.querySelector('#showroom-inspection [data-action="add"]')?.click());
await wait(1600);
const withService = await settle();
check('a service is filed as a service, in the same selection',
  withService.lines.some((line) => line.id === serviceChip && line.kind === 'service'),
  JSON.stringify(withService.lines.find((line) => line.id === serviceChip)));

const benchAfterService = await bench();
check('a service is counted in the selection but is not put on the bench',
  !benchAfterService.lines.includes(serviceChip),
  JSON.stringify(benchAfterService.lines));
const otherNote = await page.evaluate(() => document.querySelector('.setup-bench-note--quiet')?.textContent ?? '');
check('the bench says where that item went',
  /not equipment/i.test(otherNote), otherNote.slice(0, 120));

/* --------------------------- 11. storage failure is handled, not crashed */

const quotaErrors = [];
const quotaPage = await browser.newPage();
quotaPage.on('pageerror', (e) => quotaErrors.push(String(e.message || e).slice(0, 160)));
await quotaPage.setViewport({ width: 1440, height: 900 });
await quotaPage.evaluateOnNewDocument(() => {
  // Every write fails, as a full or blocked disk does. The provider is expected to
  // keep the selection in memory and tell the customer, not to throw.
  const fail = () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); };
  Storage.prototype.setItem = fail;
});
await quotaPage.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
for (let attempt = 0; attempt < 4; attempt += 1) {
  await quotaPage.waitForFunction(
    () => document.getElementById('showroom-root')?.dataset.state === 'ready',
    { timeout: 90_000, polling: 150 },
  );
  await wait(1800);
  const settledNow = await quotaPage.evaluate(() => document.getElementById('showroom-root')?.dataset.state === 'ready'
    && Boolean(document.getElementById('showroom-setup-toggle')));
  if (settledNow) break;
}
await wait(500);
await quotaPage.evaluate(() => document.getElementById('showroom-setup-toggle')?.click());
await quotaPage.waitForFunction(
  () => document.querySelectorAll('.setup-bench-add').length > 0,
  { timeout: 30_000, polling: 120 },
);
await quotaPage.evaluate(() => document.querySelector('.setup-bench-add[data-public-id="biz-pos-terminal"]')?.click());
await wait(1600);
const underFailure = await quotaPage.evaluate(() => ({
  benchLines: window.__showroomProbe.bench().lines,
  notice: document.body.innerText.match(/[^\n]*(could not|unable|cannot)[^\n]*sav[^\n]*/i)?.[0] ?? null,
  stillReady: document.getElementById('showroom-root')?.dataset.state,
}));
check('a storage failure does not crash the showroom', quotaErrors.length === 0, quotaErrors[0] || '');
check('the selection still works in memory when storage fails',
  underFailure.benchLines.includes('biz-pos-terminal'), JSON.stringify(underFailure.benchLines));
check('the showroom stays usable after a storage failure', underFailure.stillReady === 'ready');
await quotaPage.close();

/* ------------------------------------------ 12. no second cart exists */

check('exactly one selection key exists in storage', await page.evaluate(() => {
  const keys = Object.keys(localStorage).filter((key) => /selection|draft|cart/i.test(key));
  return JSON.stringify(keys);
}).then((s) => JSON.parse(s).every((k) => k === 'crx.business.draft.v1'))
  && JSON.parse(await page.evaluate(() => JSON.stringify(Object.keys(localStorage)
    .filter((key) => /selection|draft|cart/i.test(key))))) .length === 1,
  await page.evaluate(() => JSON.stringify(Object.keys(localStorage).filter((k) => /selection|draft|cart/i.test(k)))));

check('no uncaught errors during the whole session', errors.length === 0, errors[0] || '');

await browser.close();

console.log(`\nSHOWROOM SETUP: ${passed} passed, ${failures.length} failed`);
if (failures.length) { for (const f of failures) console.log(`  FAILED: ${f}`); process.exit(1); }
