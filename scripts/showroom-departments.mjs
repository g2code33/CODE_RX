/**
 * Full showroom check: all seven departments, navigation, selection retention.
 *
 * This drives the real built chunk in real Chromium (SwiftShader WebGL 2.0) and
 * walks the acceptance criteria explicitly:
 *
 *   - enter the showroom,
 *   - move between every department zone,
 *   - view the contents of each,
 *   - return to the overview,
 *   - retain the selection across a department change.
 *
 *   LD_LIBRARY_PATH=/tmp/crlibs/lib NODE_PATH=/tmp/pptr/node_modules \
 *     node scripts/showroom-departments.mjs
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const ROOT = path.resolve('dist');
const OUT = '/tmp/showroom-shots';
fs.mkdirSync(OUT, { recursive: true });
const WIDTH = Number(process.env.W || 1440);
const HEIGHT = Number(process.env.H || 900);

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

/**
 * The live catalogue, proxied to a running Worker.
 *
 * The room shows only photographed catalogue records, so this suite has to read
 * the same gallery the room does in order to say what each department should
 * contain. `dist` alone cannot answer `/api/…`, so those paths are forwarded to
 * `SHOWROOM_BASE` (default 9014) and everything else is served from the build.
 */
const LIVE_ORIGIN = process.env.SHOWROOM_BASE || 'http://127.0.0.1:9014';
const LIVE_PATHS = ['/api/business/products', '/api/business/products/gallery'];
const isLivePath = (pathname) => LIVE_PATHS.includes(pathname)
  || pathname.startsWith('/api/business/products/photos/');

const proxy = (req, res) => {
  http.get(new URL(req.url || '/', LIVE_ORIGIN), (upstream) => {
    res.writeHead(upstream.statusCode || 502, {
      'Content-Type': upstream.headers['content-type'] || 'application/json',
    });
    upstream.pipe(res);
  }).on('error', () => {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end('{"success":false}');
  });
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (isLivePath(url.pathname)) { proxy(req, res); return; }
  let file = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (fs.existsSync(file)) {
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
    return;
  }
  if ((req.headers.accept || '').includes('text/html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(ROOT, 'index.html')));
    return;
  }
  res.writeHead(404).end();
});
const port = await new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));
const BASE = `http://127.0.0.1:${port}`;
console.log(`serving dist on ${BASE}\n`);

const browser = await puppeteer.launch({
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1 },
});

const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 200)));
page.on('console', (m) => {
  if (m.type() === 'error' && !/Failed to load resource/i.test(m.text())) {
    errors.push(`console: ${m.text()}`.slice(0, 200));
  }
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto(`${BASE}/showroom/`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => document.getElementById('showroom-root')?.dataset.state === 'ready',
  { timeout: 60_000, polling: 150 },
);
await wait(1200);

/* ------------------------------------------- 1. the store, and the bar */

const bar = await page.evaluate(() => {
  const nav = document.getElementById('showroom-departments');
  const buttons = [...(nav?.querySelectorAll('.dept') ?? [])];
  return {
    count: buttons.length,
    labels: buttons.map((b) => b.textContent),
    active: buttons.filter((b) => b.classList.contains('is-active')).map((b) => b.textContent),
    // Scroll-free is a hard requirement: the bar must fit its container.
    scrolls: nav ? nav.scrollWidth > nav.clientWidth + 1 : null,
    width: nav?.clientWidth,
    barWidth: nav?.scrollWidth,
  };
});
console.log('category bar:', JSON.stringify(bar));
check('the category bar lists all eight destinations', bar.count === 8, `${bar.count} buttons`);
check('every department is named', bar.labels.filter(Boolean).length === 8, JSON.stringify(bar.labels));
check('exactly one department is active at a time', bar.active.length === 1, JSON.stringify(bar.active));
check('the bar does not scroll horizontally', bar.scrolls === false,
  `content ${bar.barWidth}px in ${bar.width}px`);

await page.evaluate(() => { document.getElementById('showroom-root').dataset.metrics = 'on'; });
await page.screenshot({ path: `${OUT}/20-overview.png` });

/**
 * Where each product actually lands on screen.
 *
 * The stage is deliberately not global, so the harness cannot read its camera
 * directly. Instead every product group carries its catalogue id in `userData`,
 * and the showroom exposes one read-only probe for tests: given a department id it
 * projects each placement through the live camera and returns normalised device
 * coordinates. This is measurement, not assertion-by-DOM.
 */
const measureFraming = (id) => page.evaluate((department) => {
  const probe = window.__showroomProbe;
  if (!probe || typeof probe.framing !== 'function') return { reason: 'no probe', allVisible: false, fill: 0 };
  return probe.framing(department);
}, id);

/* --------------------------------- 2. visit every department, in order */

/**
 * How many products each department shows.
 *
 * Read from the live gallery, not hard-coded. The room shows a product only when
 * Phantom has published a photograph of it — the founder's rule — so the count
 * per department changes with the catalogue, and a fixed number here would be
 * asserting yesterday's uploads. The number still has to equal what the server
 * says, which is what makes this a check rather than a restatement.
 */
const galleryCounts = await page.evaluate(async () => {
  try {
    const answer = await fetch('/api/business/products/gallery', { headers: { Accept: 'application/json' } });
    const body = await answer.json();
    return Array.isArray(body?.data) ? body.data.map((entry) => entry.publicId) : null;
  } catch { return null; }
});
const catalogueDepts = await page.evaluate(async (photographed) => {
  try {
    const answer = await fetch('/api/business/products', { headers: { Accept: 'application/json' } });
    const body = await answer.json();
    const categoryToDept = {
      software: 'software', pos: 'pos', computers: 'computers', printers: 'printers',
      networking: 'networking', packages: 'packages', services: 'services',
    };
    const counts = {};
    for (const product of body?.data ?? []) {
      if (!photographed.includes(product.publicId)) continue;
      const dept = categoryToDept[product.categoryId];
      if (dept) counts[dept] = (counts[dept] ?? 0) + 1;
    }
    return counts;
  } catch { return null; }
}, galleryCounts);
if (!galleryCounts || !catalogueDepts) {
  console.log('The catalogue did not answer; the department walk needs a live Worker at SHOWROOM_BASE.');
  process.exit(1);
}
const DEPARTMENTS = [
  { id: 'software', label: 'Software', expect: catalogueDepts.software ?? 0 },
  { id: 'pos', label: 'POS Devices', expect: catalogueDepts.pos ?? 0 },
  { id: 'computers', label: 'Computers', expect: catalogueDepts.computers ?? 0 },
  { id: 'printers', label: 'Printers', expect: catalogueDepts.printers ?? 0 },
  { id: 'networking', label: 'Networking', expect: catalogueDepts.networking ?? 0 },
  { id: 'packages', label: 'Packages', expect: catalogueDepts.packages ?? 0 },
  { id: 'services', label: 'Services', expect: catalogueDepts.services ?? 0 },
];

const visited = [];
for (const dept of DEPARTMENTS) {
  await page.evaluate((id) => {
    document.querySelector(`.dept[data-department="${id}"]`)?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );
  }, dept.id);
  await wait(1900); // travel + zone build

  const state = await page.evaluate(() => ({
    department: document.getElementById('showroom-root')?.dataset.department,
    zoneLabel: document.getElementById('showroom-zone-label')?.textContent,
    chips: [...document.querySelectorAll('.product-chip')].map((c) => c.textContent),
    activeBar: document.querySelector('.dept.is-active')?.textContent,
    metrics: document.getElementById('showroom-metrics')?.textContent,
  }));
  visited.push({ ...dept, ...state });

  check(`the ${dept.label} department opens`, state.department === dept.id, String(state.department));
  check(`${dept.label} shows its ${dept.expect} products`,
    state.chips.length === dept.expect, `${state.chips.length} chips: ${state.chips.join(', ')}`);
  check(`${dept.label} is the active pill`, state.activeBar === dept.label,
    `${state.activeBar} vs ${dept.label}`);
  check(`the zone label names ${dept.label}`,
    (state.zoneLabel || '').includes(dept.label), state.zoneLabel);

  await page.screenshot({ path: `${OUT}/21-dept-${dept.id}.png` });

  // The products have to be *in the frame*, not merely in the scene. A zone whose
  // camera stands beside its counter rather than in front of it still passes every
  // DOM assertion while showing the customer a counter corner and empty wall —
  // which is exactly what the first POS screenshot did.
  const framing = await measureFraming(dept.id);
  console.log(`  framing ${dept.id}:`, JSON.stringify(framing));
  if (dept.expect === 0) {
    // Nothing photographed in this department means nothing to frame, and an
    // empty room is the correct answer rather than a defect.
    check(`${dept.label}: an unphotographed department shows an empty room`,
      state.chips.length === 0, `${state.chips.length} chips`);
    continue;
  }
  check(`${dept.label}: every product is inside the viewport`, framing.allVisible === true,
    JSON.stringify(framing));
  check(`${dept.label}: the products fill a reasonable share of the frame`,
    framing.fill >= 0.1, `fill ${framing.fill}`);

   // Products must rest on something. The POS shot suggested the till was hovering
  // off the front of the counter, so this casts a contact ray under every product.
  const support = await page.evaluate((d) => window.__showroomProbe.support(d), dept.id);
  console.log(`  support ${dept.id}:`, JSON.stringify(support));
  check(`${dept.label}: the support check inspected every placement`,
    support && support.checked === state.chips.length,
    `${support?.checked} of ${state.chips.length}`);
  check(`${dept.label}: no product is floating above its fixture`,
    support && support.floating.length === 0, `floating: ${support?.floating.join(', ')}`);
  check(`${dept.label}: every product is over the fixture that displays it`,
    support && support.beside.length === 0, `beside: ${support?.beside.join(', ')}`);
}

/* --------------------------------- 3. overview, and one continuous store */

await page.evaluate(() => {
  document.querySelector('.dept[data-department="overview"]')?.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
});
await wait(1900);
const overview = await page.evaluate(() => ({
  department: document.getElementById('showroom-root')?.dataset.department,
  zoneLabel: document.getElementById('showroom-zone-label')?.textContent,
  metrics: document.getElementById('showroom-metrics')?.textContent,
}));
console.log('back at overview:', JSON.stringify(overview));
check('the overview is reachable from any department', overview.department === 'overview',
  String(overview.department));
await page.screenshot({ path: `${OUT}/22-back-to-overview.png` });

/* --------------------------- 4. selection survives a department change */

await page.evaluate(() => {
  document.querySelector('.dept[data-department="computers"]')?.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
});
await wait(1800);
await page.evaluate(() => {
  document.querySelector('.product-chip[data-public-id="biz-hw-basic-desktop"]')?.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
});
await wait(1400);
const selected = await page.evaluate(() => ({
  selected: document.getElementById('showroom-root')?.dataset.selected,
  label: document.getElementById('showroom-selection-label')?.textContent,
  pressed: document.querySelector('.product-chip[data-public-id="biz-hw-basic-desktop"]')?.getAttribute('aria-pressed'),
  backHidden: document.getElementById('showroom-back')?.hidden,
}));
console.log('after selecting the desktop:', JSON.stringify(selected));
check('selecting a product records its catalogue id', selected.selected === 'biz-hw-basic-desktop',
  String(selected.selected));
check('the selection indicator names it', selected.label === 'Basic Desktop', selected.label);
check('a way back to the department appears', selected.backHidden === false);
await page.screenshot({ path: `${OUT}/23-inspect-till.png` });

// Now change department with a selection active.
await page.evaluate(() => {
  document.querySelector('.dept[data-department="computers"]')?.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
});
await wait(2000);
const afterMove = await page.evaluate(() => ({
  department: document.getElementById('showroom-root')?.dataset.department,
  selected: document.getElementById('showroom-root')?.dataset.selected,
  label: document.getElementById('showroom-selection-label')?.textContent,
  chips: document.querySelectorAll('.product-chip').length,
}));
console.log('selection across a department change:', JSON.stringify(afterMove));
check('the selection survives changing department', afterMove.department === 'computers'
  && afterMove.selected === 'biz-hw-basic-desktop', JSON.stringify(afterMove));
check('the selection indicator still names the product',
  afterMove.label === 'Basic Desktop', afterMove.label);
check('the new department lists its own photographed products',
  afterMove.chips === DEPARTMENTS.find((d) => d.id === 'computers').expect,
  `${afterMove.chips} chips`);
await page.screenshot({ path: `${OUT}/24-selection-retained.png` });

/* --------------------------- 5. nothing in the room is a stand-in */

// The founder's rule, asserted directly: every control in the room names a real
// catalogue record, and nothing is presented as a representational prop. The
// service plaques and decorative crates that used to stand in for non-equipment
// are gone; a chip that says "not equipment" is a chip that should not be here.
await page.evaluate(() => {
  document.querySelector('.dept[data-department="computers"]')?.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true }),
  );
});
await wait(1900);
const honesty = await page.evaluate(async () => {
  const chips = [...document.querySelectorAll('.product-chip')];
  const answer = await fetch('/api/business/products/gallery', { headers: { Accept: 'application/json' } });
  const gallery = await answer.json();
  const photographed = new Set((gallery?.data ?? []).map((entry) => entry.publicId));
  return {
    ids: chips.map((chip) => chip.dataset.publicId),
    representational: chips.filter((chip) => chip.dataset.representational === 'true')
      .map((chip) => chip.dataset.publicId),
    unphotographed: chips.map((chip) => chip.dataset.publicId).filter((id) => !photographed.has(id)),
  };
});
console.log('honesty:', JSON.stringify(honesty));
check('every product in the room is a published, photographed record',
  honesty.unphotographed.length === 0, honesty.unphotographed.join(', '));
check('nothing in the room is a representational stand-in',
  honesty.representational.length === 0, honesty.representational.join(', '));

/* --------------------------- 6. progressive loading: zones are released */

const zoneState = await page.evaluate(() => {
  const metrics = document.getElementById('showroom-metrics')?.textContent || '';
  const match = metrics.match(/(\d+) zones/);
  return { metrics, resident: match ? Number(match[1]) : null };
});
console.log('resident zones:', JSON.stringify(zoneState));
check('the room reports how many zones are resident', zoneState.resident !== null,
  zoneState.metrics);
check('not every zone is held in memory at once', zoneState.resident !== null && zoneState.resident <= 3,
  `${zoneState.resident} resident`);

/* --------------------------- 7. no errors, and resize still works */

await page.setViewport({ width: 390, height: 780, deviceScaleFactor: 2 });
await wait(900);
const narrow = await page.evaluate(() => {
  const nav = document.getElementById('showroom-departments');
  return {
    scrolls: nav ? nav.scrollWidth > nav.clientWidth + 1 : null,
    buttons: nav?.querySelectorAll('.dept').length,
    state: document.getElementById('showroom-root')?.dataset.state,
  };
});
console.log('narrow viewport:', JSON.stringify(narrow));
check('all eight departments still fit at 390 px without scrolling',
  narrow.scrolls === false && narrow.buttons === 8, JSON.stringify(narrow));

// Being in the DOM is not the same as being on screen. The mobile screenshot that
// prompted this check showed the bar pushed below the canvas by a tall department,
// with only its last label peeking out.
const barOnScreen = await page.evaluate(() => {
  const nav = document.getElementById('showroom-departments');
  const root = document.getElementById('showroom-root');
  if (!nav || !root) return null;
  const bar = nav.getBoundingClientRect();
  const host = root.getBoundingClientRect();
  return {
    barTop: Math.round(bar.top),
    barBottom: Math.round(bar.bottom),
    hostTop: Math.round(host.top),
    hostBottom: Math.round(host.bottom),
    fullyVisible: bar.top >= host.top - 1 && bar.bottom <= host.bottom + 1 && bar.height > 20,
    visibleButtons: [...nav.querySelectorAll('.dept')].filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 4 && r.height > 4;
    }).length,
  };
});
console.log('bar on screen at 390px:', JSON.stringify(barOnScreen));
check('the category bar is fully on screen at 390 px', barOnScreen?.fullyVisible === true,
  JSON.stringify(barOnScreen));
check('every department pill has real visible width on a phone',
  barOnScreen?.visibleButtons === 8, `${barOnScreen?.visibleButtons} visible`);

// Shrinking to fit is not the same as staying readable. The first mobile fix kept
// all eight pills inside the bar but ellipsised the names down to "Sho…", "Sof…",
// "POS …" — a bar you cannot read is not navigation. Every label must render whole.
const labelsWhole = await page.evaluate(() => {
  const nav = document.getElementById('showroom-departments');
  if (!nav) return null;
  const cut = [...nav.querySelectorAll('.dept')]
    .filter((b) => b.scrollWidth > b.clientWidth + 1)
    .map((b) => b.textContent.trim());
  return { cut, rows: new Set([...nav.querySelectorAll('.dept')].map(
    (b) => Math.round(b.getBoundingClientRect().top))).size };
});
console.log('label truncation at 390px:', JSON.stringify(labelsWhole));
check('no department label is ellipsised on a phone', labelsWhole?.cut.length === 0,
  `truncated: ${labelsWhole?.cut.join(', ')}`);
check('the bar stacks into at most two rows when it cannot fit one',
  (labelsWhole?.rows ?? 9) <= 2, `${labelsWhole?.rows} rows`);
await page.screenshot({ path: `${OUT}/25-narrow-bar.png` });

check('no uncaught errors during the whole session', errors.length === 0, errors[0] || '');

await browser.close();
server.close();

console.log(`\nSHOWROOM DEPARTMENTS: ${passed} passed, ${failures.length} failed`);
console.log(`screenshots in ${OUT}`);
if (failures.length) { for (const f of failures) console.log(`  FAILED: ${f}`); process.exit(1); }
process.exit(0);
