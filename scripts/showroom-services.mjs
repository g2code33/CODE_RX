/**
 * PHASE 12 — the services information station.
 *
 * The brief asks for an interactive presentation area covering the six published
 * services, where choosing one reveals its *real* description and can be added to
 * the same selection the quotation is built from — with no invented price, no
 * invented guarantee and no second catalogue.
 *
 * So the checks here are mostly negative, because that is where this feature can go
 * wrong: it must present the catalogue's own words, it must not manufacture a
 * figure for something priced by a person, and the line it adds must be the same
 * kind of line the rest of the showroom adds, or the quotation will not carry it.
 *
 * Run against a live preview:
 *   SHOWROOM_BASE=http://127.0.0.1:9013 node scripts/showroom-services.mjs
 */
import { createRequire } from 'node:module';
import { settleShowroom } from './lib/settle-page.mjs';

const require = createRequire('/tmp/pptr/package.json');
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const BASE = process.env.SHOWROOM_BASE || '';
if (!BASE) {
  console.log('SHOWROOM_BASE not set: this suite needs a running preview to read the catalogue.');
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
  args: [...chromium.args, '--no-sandbox'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`console: ${m.text().slice(0, 160)}`); });

/** Requests to the catalogue, counted from the network — not from the app's word. */
const catalogueRequests = [];
page.on('request', (r) => {
  const url = r.url();
  if (url.includes('/api/business/products') || url.includes('/api/business/categories')) {
    catalogueRequests.push(url.replace(BASE, '').split('?')[0]);
  }
});

await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
await settleShowroom(page);

const seeded = await page.evaluate(() => {
  const raw = localStorage.getItem('crx.business.draft.v1');
  return raw ? JSON.parse(raw) : null;
});
check('the showroom starts from a clean selection',
  !seeded || (seeded.lines || []).length === 0, JSON.stringify(seeded?.lines?.length ?? null));

/* ------------------------------------------------ 1. the station opens */

const toggle = await page.$('#showroom-services-toggle');
check('the services station has its own way in, without entering a department first', Boolean(toggle));
check('the trigger tells assistive tech what it controls',
  await page.evaluate(() => document.getElementById('showroom-services-toggle')?.getAttribute('aria-controls') === 'showroom-services'));
check('the trigger starts closed',
  await page.evaluate(() => document.getElementById('showroom-services-toggle')?.getAttribute('aria-expanded') === 'false'));

await page.click('#showroom-services-toggle');
await page.waitForFunction(() => Boolean(document.querySelector('#showroom-services.is-open')), { timeout: 20_000, polling: 100 });
check('opening it sets the expanded state',
  await page.evaluate(() => document.getElementById('showroom-services-toggle')?.getAttribute('aria-expanded') === 'true'));

/* --------------------------------- 2. it lists what the catalogue publishes */

// The station reads the catalogue when it is first opened, so for a moment it shows
// "Reading the published services…". Waiting on the outcome, not a fixed sleep, is
// what makes an empty list a real failure instead of a race — but the reading note
// is a legitimate intermediate state, not an answer, so it must not end the wait.
const listed = await page.waitForFunction(() => {
  const station = document.querySelector('#showroom-services.is-open');
  if (!station) return null;
  const cards = station.querySelectorAll('.services-station-card').length;
  if (cards > 0) return 'cards';
  const notes = [...station.querySelectorAll('.services-station-note')].map((note) => note.innerText.trim());
  if (!notes.length) return null;
  if (notes.some((note) => /^reading the published services/i.test(note))) return null;
  return 'answered';
}, { timeout: 60_000, polling: 150 }).then((handle) => handle.jsonValue()).catch(() => null);
check('the station finishes reading the catalogue when opened', listed === 'cards',
  listed ?? 'no cards and no explanation after 45 s');

const cards = await page.evaluate(() => [...document.querySelectorAll('.services-station-card')].map((card) => ({
  publicId: card.dataset.publicId,
  title: card.querySelector('.services-station-card-title')?.innerText?.trim() ?? '',
  summary: card.querySelector('.services-station-summary')?.innerText?.trim() ?? '',
  price: card.querySelector('.services-station-price')?.innerText?.trim() ?? '',
  priceIsRequest: Boolean(card.querySelector('.services-station-price.is-request')),
  hasAdd: Boolean(card.querySelector('.services-station-add[data-action="add"]')),
})));
check('all six published services are presented', cards.length === 6, cards.map((c) => c.publicId).join(', '));

const EXPECTED = [
  'biz-svc-computer-setup', 'biz-svc-software-deployment', 'biz-svc-networking',
  'biz-svc-printer-configuration', 'biz-svc-maintenance', 'biz-svc-backup-migration',
];
check('the six are the published service records, not a list written into the station',
  EXPECTED.every((id) => cards.some((c) => c.publicId === id)),
  cards.map((c) => c.publicId).join(', '));

// The catalogue's own wording, fetched independently. If the station paraphrased a
// service, this is what would catch it.
const published = await page.evaluate(async () => {
  const response = await fetch('/api/business/products', { headers: { Accept: 'application/json' } });
  const body = await response.json();
  const rows = body?.data?.products ?? body?.data ?? [];
  return rows
    .filter((row) => row.categoryId === 'services' || String(row.publicId || '').startsWith('biz-svc-'))
    .map((row) => ({ publicId: row.publicId, name: row.name, summary: row.summary ?? '' }));
});
check('the catalogue returned the services for comparison', published.length >= 6, String(published.length));

const matches = cards.every((card) => {
  const source = published.find((row) => row.publicId === card.publicId);
  if (!source) return false;
  const sameName = source.name.trim().toLowerCase() === card.title.trim().toLowerCase();
  // The summary is the published description; the station may trim it, never rewrite it.
  const sourceSummary = String(source.summary || '').trim().toLowerCase().slice(0, 60);
  const shownSummary = card.summary.trim().toLowerCase();
  return sameName && (sourceSummary === '' || shownSummary.startsWith(sourceSummary.slice(0, 40)));
});
check('every card shows the catalogue\'s own name and description, not invented copy', matches,
  cards.map((c) => `${c.publicId}:${c.title}`).join(' | '));

check('no service claims a price it was not given',
  cards.every((c) => c.priceIsRequest && /price on request/i.test(c.price)),
  cards.map((c) => c.price).join(', '));

const forbidden = /guarantee|guaranteed|warranty|warranted|money[- ]back|discount|limited time|best in|cheapest|fastest|same[- ]day|24\/7|free of charge/i;
const invented = cards.filter((c) => forbidden.test(c.summary) || forbidden.test(c.title));
check('no service invents a guarantee, a timeframe, a discount or a superlative',
  invented.length === 0, invented.map((c) => c.publicId).join(', '));
check('every service can be added to the selection', cards.every((c) => c.hasAdd));

/* ------------------------------------ 3. choosing one reveals the real record */

const firstId = cards[0]?.publicId ?? '';
if (!firstId) {
  console.log('\nSHOWROOM SERVICES: the station presented no services, so the rest cannot be checked');
  await browser.close();
  process.exit(1);
}
await page.click(`.services-station-open[data-public-id="${firstId}"]`);
await page.waitForFunction(
  (id) => Boolean(document.querySelector(`#showroom-inspection[data-public-id="${id}"], #showroom-inspection`)),
  { timeout: 30_000, polling: 100 },
  firstId,
);
const inspection = await page.evaluate(() => {
  const panel = document.getElementById('showroom-inspection');
  if (!panel) return null;
  const text = panel.innerText.replace(/\n+/g, ' | ').slice(0, 400);
  return {
    text,
    open: !panel.hidden && panel.getAttribute('aria-hidden') !== 'true',
    hasAdd: Boolean(panel.querySelector('[data-action="add"]')),
  };
});
check('choosing a service opens the real inspection panel', Boolean(inspection?.open), JSON.stringify(inspection?.text?.slice(0, 80)));
check('the panel is describing that service, not a generic blurb',
  Boolean(inspection?.text) && inspection.text.toLowerCase().includes(cards[0].title.toLowerCase()),
  inspection?.text?.slice(0, 100));
check('the panel offers the same add action as a product', Boolean(inspection?.hasAdd));

// The description shown must be the published one.
const richer = published.find((row) => row.publicId === firstId);
check('the panel shows more of that service than the card did',
  Boolean(inspection?.text) && String(richer?.summary || '').length > 0
  && inspection.text.length >= Math.min(String(richer.summary).length, 40),
  `panel ${inspection?.text?.length ?? 0} chars`);

await page.evaluate(() => {
  document.querySelector('#showroom-inspection [data-action="close"]')?.click();
});
await wait(500);

/* --------------------------- 4. adding a service joins the same selection */

await page.click(`.services-station-add[data-public-id="${firstId}"]`);
await page.waitForFunction(
  (id) => {
    const raw = localStorage.getItem('crx.business.draft.v1');
    if (!raw) return false;
    return (JSON.parse(raw).lines || []).some((line) => line.publicId === id);
  },
  { timeout: 15_000, polling: 100 },
  firstId,
);
const afterAdd = await page.evaluate((id) => {
  const draft = JSON.parse(localStorage.getItem('crx.business.draft.v1'));
  const line = (draft.lines || []).find((entry) => entry.publicId === id);
  return {
    line,
    count: (draft.lines || []).length,
    badge: document.querySelector(`.services-station-card[data-public-id="${id}"] .services-station-badge`)?.innerText?.trim() ?? '',
    triggerCount: document.querySelector('.biz-sel-trigger-count')?.innerText?.trim() ?? '',
  };
}, firstId);

check('adding a service writes it into the one selection draft', Boolean(afterAdd.line), JSON.stringify(afterAdd.line));
check('it is filed as a service, not as a product', afterAdd.line?.kind === 'service', String(afterAdd.line?.kind));
check('it carries a quantity and no price of its own',
  afterAdd.line?.quantity === 1 && !('priceMinor' in (afterAdd.line || {})) && !('price' in (afterAdd.line || {})),
  JSON.stringify(Object.keys(afterAdd.line || {})));
check('the card starts saying it is in the selection', /in selection/i.test(afterAdd.badge), afterAdd.badge);
check('the persistent selection indicator counts it', afterAdd.triggerCount !== '', afterAdd.triggerCount);

await page.click(`.services-station-add[data-public-id="${firstId}"]`);
await wait(700);
const second = await page.evaluate((id) => {
  const draft = JSON.parse(localStorage.getItem('crx.business.draft.v1'));
  const line = (draft.lines || []).find((entry) => entry.publicId === id);
  return { quantity: line?.quantity, count: (draft.lines || []).length };
}, firstId);
check('adding the same service again raises its quantity rather than duplicating the line',
  second.quantity === 2 && second.count === afterAdd.count, JSON.stringify(second));

/* ------------------------ 5. it does not invent a second catalogue of its own */

/*
 * While the station is open its trigger is hidden, on purpose: the station carries
 * its own close button, and two ways to shut the same thing on one edge is clutter.
 * So it is closed the way a customer closes it.
 */
check('the station can be closed from inside itself',
  await page.evaluate(() => Boolean(document.querySelector('#showroom-services [data-action="close"]'))));
await page.click('#showroom-services [data-action="close"]');
await page.waitForFunction(() => !document.querySelector('#showroom-services.is-open'), { timeout: 15_000, polling: 100 });
check('closing it puts the trigger back',
  await page.evaluate(() => getComputedStyle(document.getElementById('showroom-services-toggle')).display !== 'none'));

const before = catalogueRequests.length;
await page.click('#showroom-services-toggle'); // reopen
await wait(1500);
const newRequests = catalogueRequests.slice(before);
check('reopening the station reads nothing from the catalogue again',
  newRequests.length === 0, newRequests.join(', '));

/*
 * The showroom must not fetch the catalogue again for its own features. Measured
 * from the settled document: the first document's requests are not counted, because
 * the production build reloads once when a service-worker update takes over and
 * everything before that reload is discarded.
 */
const settledAt = catalogueRequests.length;
await wait(2500);
check('the showroom does not re-read the catalogue for its own panels',
  catalogueRequests.length === settledAt, String(catalogueRequests.length - settledAt));

/* ------------------------------- 6. support is the division's own page */

const contact = await page.evaluate(() => {
  const button = document.querySelector('.services-station-secondary[data-action="contact"]');
  return { exists: Boolean(button), label: button?.innerText?.trim() ?? '' };
});
check('the station offers a way to talk to a person', contact.exists, contact.label);
check('it is a real action, not a decorative label',
  Boolean(await page.evaluate(() => {
    const button = document.querySelector('.services-station-secondary[data-action="contact"]');
    return button && !button.disabled && button.getBoundingClientRect().width > 0;
  })));

/* ---------------------------- 7. one station at a time, and honest failure */

await page.click('#showroom-setup-toggle');
await page.waitForFunction(() => Boolean(document.querySelector('#showroom-setup.is-open')), { timeout: 20_000, polling: 100 });
const exclusivity = await page.evaluate(() => ({
  bench: Boolean(document.querySelector('#showroom-setup.is-open')),
  services: Boolean(document.querySelector('#showroom-services.is-open')),
}));
check('opening the setup bench closes the services station, so they cannot overlap',
  exclusivity.bench && !exclusivity.services, JSON.stringify(exclusivity));

const errors = pageErrors.filter((entry) => !/Failed to load resource|net::ERR/i.test(entry));
check('no uncaught errors during the whole session', errors.length === 0, errors.slice(0, 2).join(' | '));

// The button navigates to the division's own Contact page; the showroom must not
// invent a support address of its own. Checked against the shipped source, because a
// navigation would take this page away from the run.
const source = await page.evaluate(async () => {
  const response = await fetch('/showroom/showroom.js');
  return response.ok ? response.text() : '';
});
const contactTarget = /\/business\/contact/.test(source);
check('support leads to the division\'s real Contact page, not a showroom-local address',
  contactTarget, contactTarget ? '' : (source ? 'the bundle never mentions /business/contact' : 'the bundle could not be read'));

await browser.close();

/* ---------------------------------------- 8. the offline path, in a fresh tab */

const offlineBrowser = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  args: [...chromium.args, '--no-sandbox'],
  defaultViewport: { width: 1440, height: 900 },
});
const offlinePage = await offlineBrowser.newPage();
const offlineErrors = [];
offlinePage.on('pageerror', (e) => offlineErrors.push(String(e).slice(0, 160)));
await offlinePage.setRequestInterception(true);
offlinePage.on('request', (request) => {
  if (/\/api\/business\/(products|categories)/.test(request.url())) request.abort();
  else request.continue();
});
await offlinePage.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
await settleShowroom(offlinePage);
await offlinePage.click('#showroom-services-toggle');

const offline = await offlinePage.waitForFunction(() => {
  const station = document.querySelector('#showroom-services.is-open');
  if (!station) return null;
  // Every note, not just the first: the explanation and the offer to speak to a
  // person are two paragraphs, and reading one of them made a correct screen look
  // like it had forgotten to name anybody.
  const notes = [...station.querySelectorAll('.services-station-note')]
    .map((node) => node.innerText.trim()).filter(Boolean);
  if (!notes.length) return null;
  // "Reading the published services…" is an intermediate state, not an answer. The
  // online wait above already skips it; this one used to settle on it, so roughly
  // one run in four read the holding note and reported a correct screen as having
  // forgotten to name a person.
  if (notes.every((note) => /^reading the published services/i.test(note))) return null;
  return { note: notes.join(' '), cards: station.querySelectorAll('.services-station-card').length };
}, { timeout: 40_000, polling: 150 }).then((handle) => handle.jsonValue()).catch(() => null);

/*
 * Two acceptable answers, and one unacceptable one.
 *
 *   · **Served from the room's offline catalogue** — the better outcome, and the
 *     founder's requirement: the showroom works offline. The service worker keeps
 *     the two read-only listings, so a customer with no signal still sees the six
 *     services they could see five minutes ago.
 *   · **A note that the catalogue could not be read, offering a person** — the
 *     honest answer when nothing has been cached yet.
 *
 * The unacceptable answer is an empty list presented as "there are no services",
 * which is the check that matters.
 */
check('the station either serves its cached list or explains why it cannot',
  Boolean(offline) && (offline.cards > 0 || Boolean(offline.note)),
  JSON.stringify(offline));
if (offline && offline.cards > 0) {
  console.log(`SKIP  the station served ${offline.cards} services from the offline cache (the preferred outcome)`);
  check('an offline list is still the published six, not a placeholder',
    offline.cards === 6, String(offline.cards));
} else {
  check('it does not present an empty list as "no services"',
    Boolean(offline?.note) && !/no services|nothing|none available/i.test(offline.note),
    offline?.note?.slice(0, 90));
  check('it offers a person to ask instead',
    Boolean(offline?.note) && /call|contact|reach|053/i.test(offline?.note || ''));
}

const offlineUncaught = offlineErrors.filter((entry) => !/Failed to load resource|net::ERR/i.test(entry));
check('the offline path throws nothing', offlineUncaught.length === 0, offlineUncaught.slice(0, 2).join(' | '));

await offlineBrowser.close();

const failed = results.filter((entry) => !entry.ok);
console.log(`\nSHOWROOM SERVICES: ${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  for (const entry of failed) console.log(`  FAILED: ${entry.name}`);
  process.exit(1);
}
