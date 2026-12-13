/**
 * PHASE 13 — the content audit, as a check rather than a reading.
 *
 * Section 7 of the brief asks for every visible sentence to be reviewed and for
 * filler, placeholder copy, developer notes and unsupported claims to be removed.
 * A review is a moment; this is the standing version of it, so the copy cannot drift
 * back once nobody is looking.
 *
 * It walks every surface a customer can reach and applies three rules:
 *
 *   1. no developer notes, build labels or instrumentation in customer copy;
 *   2. no filler — the phrases that fill a page without saying anything;
 *   3. no unsupported claims — guarantees, superlatives, invented prices or lead times,
 *      and no checkout vocabulary, because this division quotes rather than sells.
 *
 * Product descriptions themselves are not judged here: they come from the catalogue,
 * which has its own suites, and rewriting them would be rewriting the product.
 *
 *   SHOWROOM_BASE=http://127.0.0.1:9013 node scripts/showroom-content-audit.mjs
 */
import { createRequire } from 'node:module';
import { settleOnSelector, settleShowroom } from './lib/settle-page.mjs';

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

/** Copy that is a note to ourselves rather than a sentence to a customer. */
const DEVELOPER = [
  /\bprototype\b/i, /\bplaceholder\b/i, /\blorem ipsum\b/i, /\btodo\b/i, /\bfixme\b/i,
  /\bcoming soon\b/i, /\bunder construction\b/i, /\bwip\b/i, /\bdebug\b/i,
  /\bfps\b/i, /\bdraw ?calls\b/i, /\btris\b/i, /\btex\b(?!t)/i, /\bpixel ratio\b/i,
  /\bv?\d+\.\d+\.\d+\b/, // a version number in customer copy
];

/** Sentences that fill space without saying anything. */
const FILLER = [
  /\bworld[- ]class\b/i, /\bcutting[- ]edge\b/i, /\bstate[- ]of[- ]the[- ]art\b/i,
  /\bwe are passionate\b/i, /\bwe care deeply\b/i, /\bseamlessly\b/i, /\bempower(ing)? your business\b/i,
  /\bunlock(ing)? (your|the) potential\b/i, /\btake your business to the next level\b/i,
  /\bone[- ]stop shop\b/i, /\bbest[- ]in[- ]class\b/i, /\bleverage\b/i, /\bsynerg/i,
  /\bfeel free to\b/i, /\bplease do not hesitate\b/i,
];

/** Claims the business has not made, or may not make here. */
const UNSUPPORTED = [
  /\bguarantee(d|s)?\b/i, /\bmoney[- ]back\b/i, /\bwarrant(y|ies|ed)\b/i,
  /\b(can|will) beat any (price|quote)\b/i, /\bcheapest\b/i, /\bbest price\b/i,
  /\b(\d+)\s*(hour|day|week)s? (guarantee|delivery|turnaround)\b/i,
  /\bsame[- ]day\b/i, /\b24\/7\b/i, /\b100% (safe|secure|reliable)\b/i,
];

/** Vocabulary from a shopping site. This division quotes; it does not sell online. */
const COMMERCE = [
  /\badd to (cart|basket)\b/i, /\bbuy now\b/i, /\bcheckout\b/i, /\bcheck out\b/i,
  /\bpay now\b/i, /\bpay online\b/i, /\bplace (your )?order\b/i, /\border now\b/i,
  /\bin stock\b/i, /\bout of stock\b/i, /\bfree shipping\b/i, /\bdelivery in \d+\b/i,
];

const browser = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  args: [...chromium.args, '--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1440, height: 900 },
});

const page = await browser.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 140)));

/** Every visible sentence inside the showroom, and the element it came from. */
const copyOf = () => page.evaluate(() => {
  const root = document.getElementById('showroom-root');
  if (!root) return [];
  const seen = new Set();
  const out = [];
  const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT']);
  const walk = (node) => {
    if (skip.has(node.tagName)) return;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return;
    if (node.children.length === 0) {
      const text = (node.textContent || '').trim();
      if (text && !seen.has(text)) {
        seen.add(text);
        out.push({ text, cls: String(node.className || node.tagName).slice(0, 36) });
      }
      return;
    }
    for (const child of node.children) walk(child);
  };
  walk(root);
  return out;
});

const audit = (label, entries) => {
  const hits = { developer: [], filler: [], unsupported: [], commerce: [] };
  for (const entry of entries) {
    for (const pattern of DEVELOPER) if (pattern.test(entry.text)) hits.developer.push(entry.text);
    for (const pattern of FILLER) if (pattern.test(entry.text)) hits.filler.push(entry.text);
    for (const pattern of UNSUPPORTED) if (pattern.test(entry.text)) hits.unsupported.push(entry.text);
    for (const pattern of COMMERCE) if (pattern.test(entry.text)) hits.commerce.push(entry.text);
  }
  check(`${label}: no developer notes or build labels in customer copy`, hits.developer.length === 0,
    hits.developer.slice(0, 3).join(' | '));
  check(`${label}: no filler`, hits.filler.length === 0, hits.filler.slice(0, 3).join(' | '));
  check(`${label}: no unsupported claim`, hits.unsupported.length === 0, hits.unsupported.slice(0, 3).join(' | '));
  check(`${label}: no checkout or payment vocabulary`, hits.commerce.length === 0, hits.commerce.slice(0, 3).join(' | '));
};

/* --------------------------------------------------------------- the room */

await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
await settleShowroom(page);
audit('the room', await copyOf());

// The frame readout is instrumentation. It may exist, but a customer must not see it.
const metricsVisible = await page.evaluate(() => {
  const node = document.getElementById('showroom-metrics');
  if (!node) return false;
  const style = getComputedStyle(node);
  return !node.hidden && style.display !== 'none';
});
check('frame statistics are not shown to the customer', metricsVisible === false);

/* --------------------------------------------------------- a department */

// The department that holds real photographed stock: the room shows nothing else.
await page.evaluate(() => document.querySelector('.dept[data-department="computers"]')?.click());
await wait(2000);
audit('a department', await copyOf());

/* --------------------------------------------------------- an inspection */

await page.evaluate(() => document.querySelector('.product-chip[data-public-id="biz-hw-basic-desktop"]')?.click());
await page.waitForFunction(() => !document.getElementById('showroom-inspection')?.hidden, { timeout: 30_000, polling: 120 });
await wait(2200);
const inspectionCopy = await page.evaluate(() => {
  const panel = document.getElementById('showroom-inspection');
  return [...panel.querySelectorAll('*')].filter((node) => node.children.length === 0)
    .map((node) => (node.textContent || '').trim()).filter(Boolean);
});
audit('an inspection', inspectionCopy.map((text) => ({ text, cls: 'inspection' })));
// The rules that matter most on this panel.
const priceCopy = inspectionCopy.filter((text) => /price/i.test(text));
check('an unpriced product says so rather than showing a figure',
  priceCopy.some((text) => /price on request/i.test(text)), priceCopy.join(' | '));
check('no currency amount appears on a product nobody has priced',
  !inspectionCopy.some((text) => /GHS\s?[\d,]+/.test(text)),
  inspectionCopy.find((text) => /GHS\s?[\d,]+/.test(text)) || '');

/* ------------------------------------------------------------- the bench */

await page.evaluate(() => document.querySelector('#showroom-inspection [data-action="back"]')?.click());
await wait(800);
await page.evaluate(() => document.getElementById('showroom-setup-toggle')?.click());
await page.waitForFunction(() => Boolean(document.querySelector('#showroom-setup.is-open')), { timeout: 20_000, polling: 120 });
await wait(2000);
audit('the setup bench', await copyOf());

/* ---------------------------------------------------------- the services */

await page.evaluate(() => document.querySelector('#showroom-setup [data-action="close"]')?.click());
await wait(500);
await page.evaluate(() => document.getElementById('showroom-services-toggle')?.click());
await page.waitForFunction(() => document.querySelectorAll('.services-station-card').length > 0, { timeout: 40_000, polling: 150 });
await wait(800);
const servicesCopy = await page.evaluate(() => [...document.querySelectorAll('#showroom-services *')]
  .filter((node) => node.children.length === 0)
  .map((node) => (node.textContent || '').trim()).filter(Boolean));
audit('the services station', servicesCopy.map((text) => ({ text, cls: 'services' })));
check('every service is still priced by a person, not by the page',
  servicesCopy.filter((text) => /price/i.test(text)).every((text) => /price on request/i.test(text)),
  servicesCopy.filter((text) => /price/i.test(text)).join(' | '));

/* ------------------------------------------------------- the quotation page */

await page.goto(`${BASE}/business/quotations`, { waitUntil: 'domcontentloaded' });
// Not a showroom page: settle on the quotation form itself, which is this surface's
// own readiness signal.
await settleOnSelector(page, 'main .biz-quote-form, main .biz-quote-summary, main');
const quotationCopy = await page.evaluate(() => [...document.querySelectorAll('main *')]
  .filter((node) => node.children.length === 0)
  .map((node) => (node.textContent || '').trim()).filter(Boolean));
audit('the quotation page', quotationCopy.map((text) => ({ text, cls: 'quotation' })));
check('the quotation page states there is no online payment',
  quotationCopy.some((text) => /no online payment/i.test(text)), quotationCopy.slice(0, 4).join(' | '));
check('the quotation page never offers to take a payment',
  !quotationCopy.some((text) => /\b(pay|payment|checkout)\b/i.test(text) && !/\bno\b|\bnot\b|without/i.test(text)),
  quotationCopy.find((text) => /\b(pay|payment)\b/i.test(text) && !/\bno\b|\bnot\b|without/i.test(text)) || '');

check('no uncaught errors while walking the copy', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

await browser.close();

const failed = results.filter((entry) => !entry.ok);
console.log(`\nSHOWROOM CONTENT AUDIT: ${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  for (const entry of failed) console.log(`  FAILED: ${entry.name}`);
  process.exit(1);
}
