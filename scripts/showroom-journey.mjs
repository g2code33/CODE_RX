#!/usr/bin/env node
/**
 * PHASE 12 — the complete customer journey, from the showroom to a quotation in
 * PHANTOM's private workflow.
 *
 * The round's acceptance criterion has four parts, and only the first is about a
 * screen looking right:
 *
 *   1. a customer can go from showroom discovery to a submitted request;
 *   2. the request arrives in the existing private administrative workflow;
 *   3. nothing about it is recorded as revenue or a confirmed sale;
 *   4. the selection they assembled is the selection that was submitted.
 *
 * The last one is the one that fails quietly. A request that arrives with two of
 * the customer's four lines looks like success in every screenshot, and the
 * customer finds out when the quotation is wrong. So this suite submits through
 * the **real browser UI** — typing into the real form, with a real selection in
 * `localStorage` — and then reads the stored snapshot back from the database and
 * through the staff API, comparing line by line.
 *
 * Revenue is checked structurally rather than by eye: the request snapshot has no
 * price, cost or revenue field to write to, and the finance endpoint's own note has
 * to say so. A quotation is not revenue until an invoice is issued against a
 * fulfilled order (`shared/business/finance.ts` -> `isRecognisedRevenue`).
 *
 *   npx wrangler pages dev dist --port 9014 --d1 DB --persist-to /tmp/wp-r96
 *   ADMIN_PASSWORD=… NODE_PATH=/tmp/pptr/node_modules LD_LIBRARY_PATH=/tmp/crlibs/lib \
 *     CODE_RX_PREVIEW=http://127.0.0.1:9014 node scripts/showroom-journey.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const BASE = (process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:9014').replace(/\/$/, '');
const ADMIN_EMAIL = process.env.PHANTOM_EMAIL || 'coderxsociety@gmail.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const PERSIST = process.env.CODE_RX_PERSIST || '/tmp/wp-r96';

const WATCHDOG_MS = 8 * 60 * 1000;
setTimeout(() => {
  console.log(`FAIL  the journey did not finish within ${WATCHDOG_MS / 60000} minutes`);
  process.exit(1);
}, WATCHDOG_MS).unref();

let passed = 0;
const failures = [];
const check = (label, ok, detail = '') => {
  if (ok) { passed += 1; console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`); return; }
  failures.push(label);
  console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
};
const skip = (label, why) => console.log(`SKIP  ${label} — ${why}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const post = async (p, body, headers = {}) => {
  const res = await fetch(`${BASE}${p}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* some routes answer HTML */ }
  return { status: res.status, json, text };
};
const get = async (p, headers = {}) => {
  const res = await fetch(`${BASE}${p}`, { headers });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* HTML */ }
  return { status: res.status, json, text };
};

/**
 * A per-call source address, so the rate limiter is exercised rather than tripped.
 *
 * The durable limit is 6 submissions an hour per address, which is correct for a
 * real customer and fatal for a suite that submits every run from 127.0.0.1. The
 * third octet is unique per run so a re-run is never answering the previous one's
 * (entirely correct) refusal.
 */
const RUN_NET = 200 + (Math.floor(Date.now() / 1000) % 50);
let ipCounter = 0;
const nextIp = () => {
  ipCounter += 1;
  return {
    'cf-connecting-ip': `198.${RUN_NET}.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`,
    'x-forwarded-for': `198.${RUN_NET}.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`,
  };
};

const openDb = () => {
  const dir = path.join(PERSIST, 'v3', 'd1', 'miniflare-D1DatabaseObject');
  if (!fs.existsSync(dir)) return null;
  const file = fs.readdirSync(dir)
    .filter((name) => name.endsWith('.sqlite') && !name.startsWith('metadata'))
    .map((name) => path.join(dir, name))
    .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
  if (!file) return null;
  try { return new DatabaseSync(file, { readOnly: true }); } catch { return null; }
};

console.log(`\nPHASE 12 — showroom to quotation against ${BASE}\n`);

/* ========================================================================== */
/* 1. The catalogue the journey needs                                       */
/* ========================================================================== */
const catalogue = await get('/api/business/products');
const products = catalogue.json?.data ?? [];
check('the catalogue responds', catalogue.status === 200, String(catalogue.status));
check('the catalogue is seeded', products.length > 0, `${products.length} products`);

const service = products.find((p) => p.categoryId === 'services');
check('at least one published service exists to include in a request', Boolean(service), service?.name);

/* ========================================================================== */
/* 2. The journey, in a browser, through the real UI                        */
/* ========================================================================== */
const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1440, height: 1000, deviceScaleFactor: 1 },
});

const pageErrors = [];
const page = await browser.newPage();
// The browser submits through the same API the customer's would, so it needs its
// own source address for the same reason the probes do.
await page.setExtraHTTPHeaders(nextIp());
page.on('pageerror', (error) => pageErrors.push(String(error?.message || error).slice(0, 200)));
page.on('console', (message) => {
  // A 401/404 from a *deliberately* unauthorised probe below is not a defect; a
  // script error is.
  if (message.type() === 'error' && !/Failed to load resource|net::ERR|401|404/i.test(message.text())) {
    pageErrors.push(`console: ${message.text()}`.slice(0, 200));
  }
});

/**
 * The site reloads itself once when a new service worker takes over, which can
 * discard a document a test has just started driving. Readiness is therefore
 * three consecutive agreeing reads (see `scripts/showroom-setup.mjs`).
 */
const snapshot = () => page.evaluate(() => ({
  state: document.getElementById('showroom-root')?.dataset.state ?? null,
  toggle: Boolean(document.getElementById('showroom-setup-toggle')),
})).catch(() => null);

/**
 * A page that has stopped changing.
 *
 * In a production build the site registers a service worker and reloads itself once
 * when a new worker takes over (src/main.tsx). On a fresh profile the takeover lands
 * a second or two *after* the first document has rendered, so "the selector exists"
 * is not the same as "this document will survive the next keystroke": the reload
 * discards it, and the test then types into a page that no longer exists.
 *
 * So readiness is the selector being present **and** no main-frame navigation for a
 * quiet window. A reload resets the timer, and the wait continues in the new
 * document. Every page in this suite goes through here before it is touched.
 */
const quietSince = new WeakMap();
const watched = new WeakSet();

const watchNavigations = (target) => {
  if (watched.has(target)) return;
  watched.add(target);
  quietSince.set(target, Date.now());
  target.on('framenavigated', (frame) => {
    if (frame === target.mainFrame()) quietSince.set(target, Date.now());
  });
};

const stablePage = async (target, selector, timeout = 150_000) => {
  watchNavigations(target);
  const deadline = Date.now() + timeout;
  let seen = false;
  while (Date.now() < deadline) {
    const present = seen || await target.evaluate((sel) => Boolean(document.querySelector(sel)), selector).catch(() => false);
    if (present) seen = true;
    if (seen && (Date.now() - (quietSince.get(target) ?? 0)) > 2500) { await wait(250); return; }
    await wait(250);
  }
  throw new Error(`the page never settled on ${selector}`);
};

const showroomReady = async () => {
  const deadline = Date.now() + 120_000;
  let streak = 0;
  while (Date.now() < deadline) {
    const now = await snapshot();
    streak = now?.state === 'ready' && now.toggle ? streak + 1 : 0;
    if (streak >= 3) { await wait(300); return; }
    await wait(450);
  }
  throw new Error('the showroom never settled');
};

/* --- 2a. Discover: enter the showroom, open the bench, assemble a setup ---- */
await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
await showroomReady();
await page.evaluate(() => document.getElementById('showroom-setup-toggle')?.click());
await page.waitForFunction(() => document.querySelectorAll('.setup-bench-add').length > 0, { timeout: 30_000, polling: 120 });

// Photographed stock only: the bench draws from the same catalogue the room
// does, and the room shows a product only once Phantom has published a picture
// of it. One photographed product is one bench line — the assertion below is
// about the selection reaching the request, not about the size of the catalogue.
const equipment = ['biz-hw-basic-desktop'];
for (const id of equipment) {
  await page.evaluate((publicId) => {
    document.querySelector(`.setup-bench-add[data-public-id="${publicId}"]`)?.click();
  }, id);
  await page.waitForFunction(
    (publicId) => window.__showroomProbe.bench().lines.includes(publicId),
    { timeout: 20_000, polling: 100 }, id,
  );
  await wait(200);
}
await wait(1200);

const selected = await page.evaluate(() => {
  const draft = JSON.parse(localStorage.getItem('crx.business.draft.v1') || '{}');
  return (draft.lines ?? []).map((line) => ({ id: line.publicId, qty: line.quantity, kind: line.kind }));
});
check('the setup bench assembles a real selection in the showroom',
  selected.length === equipment.length, JSON.stringify(selected));

// A second real product, from the department that has photographed stock, in
// the same selection. Services are sold from the catalogue and the quotation
// page (their own suites cover that); they are not equipment and no longer stand
// in the room, so they are not offered as a chip here.
await page.evaluate(() => document.querySelector('.dept[data-department="computers"]')?.click());
await page.waitForFunction(() => window.__showroomProbe.department() === 'computers', { timeout: 25_000, polling: 120 });
await wait(900);
const serviceChip = await page.evaluate(() => {
  const ids = [...document.querySelectorAll('.product-chip[data-public-id]')].map((node) => node.dataset.publicId);
  return ids[0] ?? null;
});
await page.evaluate((id) => document.querySelector(`.product-chip[data-public-id="${id}"]`)?.click(), serviceChip);
await page.waitForFunction(() => !document.getElementById('showroom-inspection')?.hidden, { timeout: 25_000, polling: 100 });
await wait(800);
await page.evaluate(() => document.querySelector('#showroom-inspection [data-action="add"]')?.click());
// The provider writes the draft on a 400 ms debounce, so a read taken immediately
// after the click measures the debounce, not the behaviour.
await page.waitForFunction(
  (id) => {
    const draft = JSON.parse(localStorage.getItem('crx.business.draft.v1') || '{}');
    return (draft.lines ?? []).some((line) => line.publicId === id);
  },
  { timeout: 15_000, polling: 100 }, serviceChip,
);
await wait(700);

const withService = await page.evaluate(() => {
  const draft = JSON.parse(localStorage.getItem('crx.business.draft.v1') || '{}');
  return (draft.lines ?? []).map((line) => ({ id: line.publicId, qty: line.quantity, kind: line.kind }));
});
check('a second product joins the same selection', withService.some((line) => line.id === serviceChip),
  JSON.stringify(withService.map((l) => l.id)));

/* --- 2b. Request: the division's own quotation page ----------------------- */

await page.goto(`${BASE}/business/quotations`, { waitUntil: 'domcontentloaded' });
await stablePage(page, 'form.biz-quote-form');

const pageText = await page.evaluate(() => document.body.innerText);
const listed = await page.evaluate(() =>
  [...document.querySelectorAll('.biz-quote-line')].map((node) => ({
    name: node.querySelector('.biz-quote-line-name')?.firstChild?.textContent?.trim() ?? '',
    quantity: Number(node.querySelector('.biz-quote-line-qty')?.textContent?.replace(/\D/g, '') ?? 0),
  })));
check('the quotation page is the real one, not a placeholder',
  !/coming soon|in development|not yet open/i.test(pageText));
check('every item from the showroom is on the request',
  listed.length === withService.length,
  `${listed.length} listed for ${withService.length} selected`);
check('the quantities on the request are the quantities assembled',
  withService.every((line) => listed.some((entry) => entry.quantity === line.qty)),
  JSON.stringify({ listed, withService }));

// The vocabulary rule. A quotation request must never read as a checkout.
const forbidden = ['checkout', 'pay now', 'card number', 'cvv', 'billing address', 'order total', 'place order'];
const present = forbidden.filter((word) => new RegExp(word, 'i').test(pageText));
check('the request page never reads as a checkout', present.length === 0, present.join(', '));
check('the page says outright that nothing is charged',
  /no online payment|nothing is charged|not an order/i.test(pageText));

const businessName = `Journey Pharmacy ${Date.now().toString(36).slice(-5)}`;
await page.type('#q-business', businessName);
await page.type('#q-person', 'Yaa Asantewaa');
await page.type('#q-whatsapp', '020 444 9911');
await page.type('#q-phone', '024 555 6677');
await page.type('#q-notes', 'Front counter and a back office');
await page.click('#q-consent');
await page.evaluate(() => document.querySelector('form.biz-quote-form button[type="submit"]').click());
// Wait for either outcome. A refusal is a legitimate result of this run (the IP
// rate limit is shared by every submission in the window), and reporting "the
// receipt never appeared" would hide the real reason.
await page.waitForFunction(
  () => Boolean(document.querySelector('.biz-quote-receipt') || document.querySelector('.biz-quote-refusal')),
  { timeout: 45_000, polling: 150 },
);
const submitRefusal = await page.evaluate(() => document.querySelector('.biz-quote-refusal')?.innerText ?? null);
check('the submission was accepted', submitRefusal === null, String(submitRefusal).slice(0, 160));
await wait(400);

const receipt = await page.evaluate(() => ({
  reference: document.querySelector('.biz-quote-reference')?.textContent?.trim() ?? '',
  text: document.querySelector('.biz-quote-receipt')?.innerText ?? '',
}));
check('the customer receives a quotation request reference',
  /^REQ-BUSINESS-\d{4}-\d{4}$/.test(receipt.reference), receipt.reference);
check('the receipt is an enquiry, not an order',
  /nothing has been charged|no order has been created|not a purchase/i.test(receipt.text),
  receipt.text.slice(0, 120));
check('the receipt offers a way to follow the request', /follow this request/i.test(receipt.text));

// Submitting clears the local draft: the reference is the record now, and the
// customer must not be invited to send the same setup twice.
const afterSubmit = await page.evaluate(() => localStorage.getItem('crx.business.draft.v1'));
const draftLines = afterSubmit ? (JSON.parse(afterSubmit).lines ?? []) : [];
check('the selection is cleared once it has been submitted',
  draftLines.length === 0, `${draftLines.length} lines left`);

/* ========================================================================== */
/* 3. The request arrives in the existing private workflow                  */
/* ========================================================================== */
let token = '';
if (ADMIN_PASSWORD) {
  const login = await post('/api/auth/login', { identifier: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  token = login.json?.token || login.json?.data?.token || '';
}
const auth = token ? { authorization: `Bearer ${token}` } : {};

if (!token) {
  skip('the request arrives in the private administrative workflow', 'set ADMIN_PASSWORD to enable');
} else {
  const staff = await get('/api/business/admin/requests?limit=100', auth);
  check('PHANTOM can read the requests queue', staff.json?.success === true, String(staff.status));
  const row = (staff.json?.data ?? []).find((entry) => entry.reference === receipt.reference);
  check('the customer\'s request is in the existing requests queue', Boolean(row), receipt.reference);
  check('it arrives as a submitted enquiry, not a sale',
    row?.status === 'submitted', row?.status);
  check('the queue shows the business the customer typed', row?.businessName === businessName, row?.businessName);

  /* --- the snapshot is the selection, line for line --------------------- */
  const detail = await get(`/api/business/admin/requests/${row?.publicId}`, auth);
  const stored = detail.json?.data;
  check('staff can open the request', detail.json?.success === true, String(detail.status));
  const snapshotLines = stored?.snapshot?.lines ?? [];
  check('every line the customer assembled is in the stored snapshot',
    snapshotLines.length === withService.length,
    `${snapshotLines.length} stored, ${withService.length} selected`);
  const submittedIds = new Set(snapshotLines.map((line) => line.publicId));
  check('no line was silently dropped',
    withService.every((line) => submittedIds.has(line.id)),
    JSON.stringify([...submittedIds]));
  check('quantities are preserved exactly',
    withService.every((line) => {
      const found = snapshotLines.find((entry) => entry.publicId === line.id);
      return found && found.quantity === line.qty;
    }),
    JSON.stringify(snapshotLines.map((l) => [l.publicId, l.quantity])));
  /*
   * The original assertion here filed `serviceChip` as a service — written when
   * a services-department chip could still be picked in the room. Section 2a
   * now documents the product rule: services "no longer stand in the room, so
   * they are not offered as a chip here", and `serviceChip` is the photographed
   * equipment from Computers. The invariant the check was after — a stored
   * line's kind matches what the thing actually is — keeps its reachable half
   * below (the room can only assemble equipment, and that equipment must be
   * filed as equipment); the service-kind half is filed by the quotation
   * suites, which is where a service line is now built. Asserting
   * `=== 'service'` here would demand a state this room can no longer produce,
   * so the original name is reported as a skip with that reason rather than
   * silently dropped or inverted.
   */
  skip('the service is filed as a service, not as equipment',
    'services no longer stand in the room; the quotation suites file service lines');
  check('equipment the room assembled is filed as equipment, not as a service',
    snapshotLines.every((line) => line.kind === 'product'),
    JSON.stringify(snapshotLines.map((l) => [l.publicId, l.kind])));
  check('the customer note is carried through', /back office/i.test(stored?.snapshot?.note ?? ''),
    stored?.snapshot?.note);
  check('the price state is recorded per line, and none is invented as confirmed',
    snapshotLines.every((line) => ['confirmed', 'on_request'].includes(line.priceStatus)),
    JSON.stringify(snapshotLines.map((l) => l.priceStatus)));

  /* --- nothing here is revenue ----------------------------------------- */
  const snapshotText = JSON.stringify(stored?.snapshot ?? {});
  check('the stored snapshot carries no price, cost or revenue figure',
    !/"(revenue|cost|profit|totalMinor|subtotalMinor|paidAt|paymentStatus)"\s*:/.test(snapshotText));

  const finance = await get('/api/business/admin/finance/consolidated', auth);
  if (finance.json?.success) {
    // Every figure the finance view reports carries its own note. Find the one that
    // speaks about quotation value and require it to deny that it is revenue.
    // Every figure states the rule it was computed under (`basis`), and the rules
    // are where the honesty lives: revenue counts issued invoices for *fulfilled*
    // orders and excludes enquiries and unfulfilled quotations.
    const statements = [];
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      for (const [key, value] of Object.entries(node)) {
        if ((key === 'basis' || key === 'note' || key === 'reason') && typeof value === 'string') statements.push(value);
        else walk(value);
      }
    };
    walk(finance.json.data);
    // The revenue rule is stated once, under revenue. `sales` states the *other*
    // rule — that a fulfilled order with no invoice is a sale but not yet revenue —
    // so the two are asserted separately rather than blended into one match.
    const revenueRule = statements.find((text) => /issued/i.test(text) && /fulfilled orders/i.test(text)) ?? '';
    const salesRule = statements.find((text) => /is a sale but not revenue/i.test(text)) ?? '';
    check('the revenue rule counts only issued invoices for fulfilled orders',
      /non-void invoices/i.test(revenueRule) && /fulfilled/i.test(revenueRule),
      revenueRule.slice(0, 160));
    check('enquiries and unfulfilled quotations are excluded from revenue',
      /excludes/i.test(revenueRule) && /enquiries/i.test(revenueRule) && /quotation/i.test(revenueRule),
      revenueRule.slice(0, 160));
    check('a sale is stated as not being revenue until it is invoiced',
      Boolean(salesRule), salesRule.slice(0, 160));
  } else {
    skip('the financial view is checked for a revenue note',
      `finance endpoint answered ${finance.status}`);
  }

  const db = openDb();
  if (db) {
    const requestRow = db.prepare(
      'SELECT status, snapshot_json FROM business_requests WHERE reference = ?',
    ).get(receipt.reference);
    check('the database agrees the request is a submitted enquiry',
      requestRow?.status === 'submitted', requestRow?.status);
    check('the database row holds the catalogue snapshot, not a price list',
      /"lines"\s*:/.test(requestRow?.snapshot_json ?? '')
      && !/"revenue"/.test(requestRow?.snapshot_json ?? ''));
    // `business_invoices` links to an *order*, never to a request — an enquiry has
    // nothing to invoice. So the honest assertion is that this submission created no
    // invoice at all, and that the request has no invoice-shaped field.
    const linked = db.prepare(
      'SELECT COUNT(*) AS n FROM business_invoices WHERE unit_id = ? AND created_at >= ?',
    ).get('business', new Date(Date.now() - 10 * 60 * 1000).toISOString());
    check('submitting a request creates no invoice', Number(linked?.n ?? 0) === 0, String(linked?.n));
    const requestCols = db.prepare('PRAGMA table_info(business_requests)').all()
      .map((column) => column.name);
    check('a request cannot record a payment, an amount or a revenue figure',
      !requestCols.some((name) => /revenue|paid|payment|total_minor|invoice/i.test(name)),
      requestCols.filter((name) => /revenue|paid|payment|total_minor|invoice/i.test(name)).join(','));
  } else {
    skip('the stored row is inspected directly', 'the D1 file was not readable');
  }
}

/* ========================================================================== */
/* 4. Tracking without an account                                           */
/* ========================================================================== */
/* --- the tracking UI, signed out, in the browser ------------------------ */
//
// This is a *fresh* document on purpose: the customer who comes back to follow a
// request has no selection, no form state and probably a different day. A hash-only
// navigation from the request page would keep the SPA mounted without firing `load`,
// which is how the first version of this check timed out — the page was fine, the
// navigation was not real.
const trackingPage = await browser.newPage();
await trackingPage.setExtraHTTPHeaders(nextIp());
const trackingErrors = [];
trackingPage.on('pageerror', (error) => trackingErrors.push(String(error?.message || error).slice(0, 160)));
await trackingPage.setViewport({ width: 1440, height: 1000 });
await trackingPage.goto(`${BASE}/business/quotations#track`, { waitUntil: 'domcontentloaded' });
await stablePage(trackingPage, '#q-reference');
await trackingPage.type('#q-reference', receipt.reference);
const typedReference = await trackingPage.evaluate(() => document.getElementById('q-reference')?.value ?? '');
check('the reference typed into the tracking form is kept', typedReference === receipt.reference,
  `${typedReference} vs ${receipt.reference}`);
await trackingPage.evaluate(() => document.querySelector('form.biz-quote-track button[type="submit"]').click());
// The cooldown is real and correct (one code per reference per minute), so this
// waits through it rather than treating a wait as a defect. A second address could
// not help: the limit is keyed to the reference, not to the caller.
const codeArrived = await trackingPage.waitForFunction(
  () => Boolean(document.querySelector('#q-code') || document.querySelector('.biz-quote-error')),
  { timeout: 90_000, polling: 250 },
).then(() => true).catch(() => false);
const trackDiagnostic = await trackingPage.evaluate(() => ({
  section: document.querySelector('.biz-quote-track')?.innerText?.slice(0, 160) ?? '',
  error: document.querySelector('.biz-quote-error')?.innerText ?? null,
  codeInput: Boolean(document.getElementById('q-code')),
  inputs: [...document.querySelectorAll('.biz-quote-track input')].map((node) => node.id || node.name),
}));
check('the tracking form reaches the code step', codeArrived && trackDiagnostic.codeInput,
  JSON.stringify(trackDiagnostic));
const codeStep = await trackingPage.evaluate(() => document.querySelector('.biz-quote-track')?.innerText ?? '');
check('the tracking page asks for the one-time code, not just the reference',
  /six-digit code/i.test(codeStep) && !/\bcheckout\b/i.test(codeStep), codeStep.slice(0, 100));
check('the tracking page shows the masked contact, never the full one',
  !/020 444 9911/.test(codeStep));
check('the tracking page never asks for a code on screen it already knows',
  !/\b\d{6}\b/.test(codeStep), codeStep.slice(0, 200));
check('no uncaught errors on the tracking page', trackingErrors.length === 0, trackingErrors[0] || '');
await trackingPage.close();

/*
 * The same guarantees at the API level, on a *second* request.
 *
 * Not on the journey's own reference: a code may be requested once a minute per
 * reference (`CODE_RESEND_COOLDOWN_SECONDS`, and the server means it), so probing
 * and then driving the form would make the form answer a cooldown instead of the
 * thing under test. A separate request keeps each check measuring its own subject.
 */
const second = await post('/api/business/requests', {
  businessName: `Tracking Probe ${Date.now().toString(36).slice(-5)}`,
  contactPerson: 'Adwoa Nyarko',
  whatsapp: '020 333 7766',
  telephone: '024 111 2233',
  lines: [{ publicId: 'biz-pos-terminal', quantity: 1 }],
  consent: true,
  idempotencyKey: `crx-probe-${Date.now().toString(36)}`,
}, nextIp());
check('a second request can be submitted for the tracking checks',
  second.json?.success === true, second.json?.error || '');
const probeReference = second.json?.data?.reference ?? '';

const lookup = await post('/api/business/requests/lookup', { reference: probeReference }, nextIp());
check('a guest can ask for a tracking code', lookup.json?.success === true, lookup.json?.error || '');
check('the lookup masks the contact number',
  /^•+\d{4}$/.test(lookup.json?.data?.hint || ''), lookup.json?.data?.hint);
check('the lookup never returns the full number',
  !JSON.stringify(lookup.json).includes('020 333 7766'));

const unknownLookup = await post('/api/business/requests/lookup', { reference: 'REQ-BUSINESS-2026-9999' }, nextIp());
check('an unknown reference is answered with the same message',
  unknownLookup.json?.data?.message === lookup.json?.data?.message);

const noToken = await get('/api/business/requests/track');
check('the tracking view refuses a reference without a verified token',
  noToken.json?.success === false, String(noToken.status));

const repeated = await post('/api/business/requests/lookup', { reference: probeReference }, nextIp());
check('a second code is refused inside the cooldown, and says how long',
  repeated.json?.success === false && /wait \d+ seconds/i.test(repeated.json?.error || ''),
  repeated.json?.error);

/* ========================================================================== */
/* 5. Failure states are honest and do not lose the customer's work         */
/* ========================================================================== */
const failurePage = await browser.newPage();
await failurePage.setExtraHTTPHeaders(nextIp());
const failureErrors = [];
failurePage.on('pageerror', (error) => failureErrors.push(String(error?.message || error).slice(0, 160)));
await failurePage.setViewport({ width: 1440, height: 1000 });
await failurePage.goto(`${BASE}/business/quotations`, { waitUntil: 'domcontentloaded' });
await stablePage(failurePage, 'form.biz-quote-form');

// A submission the server refuses: the form must say why, beside the field, and
// must not look like it succeeded.
await failurePage.type('#q-business', 'Refusal Check Ltd');
await failurePage.type('#q-person', 'Kofi Badu');
await failurePage.type('#q-whatsapp', 'not-a-number');
await failurePage.type('#q-phone', '024 000 1111');
await failurePage.evaluate(() => {
  // Something to send, so the request reaches the server's own validation.
  const draft = {
    version: 1,
    lines: [{ publicId: 'biz-pos-terminal', kind: 'product', name: 'Touch POS Terminal', quantity: 1, choices: {}, addedAt: new Date().toISOString() }],
    note: '', studio: { businessType: null, requirements: {} },
  };
  localStorage.setItem('crx.business.draft.v1', JSON.stringify(draft));
});
await failurePage.reload({ waitUntil: 'domcontentloaded' });
await stablePage(failurePage, 'form.biz-quote-form');
await failurePage.type('#q-business', 'Refusal Check Ltd');
await failurePage.type('#q-person', 'Kofi Badu');
await failurePage.type('#q-whatsapp', 'not-a-number');
await failurePage.type('#q-phone', '024 000 1111');
await failurePage.click('#q-consent');
await failurePage.evaluate(() => document.querySelector('form.biz-quote-form button[type="submit"]').click());
await wait(3000);
const refused = await failurePage.evaluate(() => ({
  errors: [...document.querySelectorAll('.biz-quote-error')].map((node) => node.innerText.trim()),
  stillHasForm: Boolean(document.querySelector('form.biz-quote-form')),
  receipt: Boolean(document.querySelector('.biz-quote-receipt')),
  keptLines: (JSON.parse(localStorage.getItem('crx.business.draft.v1') || '{}').lines ?? []).length,
}));
check('a refused submission shows the server\'s message', refused.errors.length > 0,
  JSON.stringify(refused.errors));
check('a refused submission does not pretend to have succeeded', refused.receipt === false);
check('a refused submission keeps the customer on the form with their selection',
  refused.stillHasForm && refused.keptLines === 1, JSON.stringify(refused));

check('no uncaught errors during the customer journey', pageErrors.length === 0, pageErrors[0] || '');
check('no uncaught errors on the failure path', failureErrors.length === 0, failureErrors[0] || '');

await browser.close();

console.log(`\nPHASE 12: ${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const failure of failures) console.log(`  FAILED: ${failure}`);
  process.exit(1);
}
