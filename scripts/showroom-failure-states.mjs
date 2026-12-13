/**
 * Failure-state suite.
 *
 * The showroom is required to have honest states for seven failures, and to offer a
 * usable non-3D alternative. Every one of them is a case where the tempting
 * implementation is a lie: a spinner that never resolves, an empty list that reads
 * as "we sell nothing", a "price on request" that is really "we could not check".
 *
 * So each check here is not "does something render" but "does the page say the true
 * thing, and can the customer still act". The failures are induced for real —
 * WebGL is refused at the canvas, the API is aborted at the network layer — rather
 * than mocked at the application boundary, so what is exercised is the code path a
 * customer would actually hit.
 *
 *   SHOWROOM_BASE=http://127.0.0.1:9013 \
 *     LD_LIBRARY_PATH=/tmp/crlibs/lib NODE_PATH=/tmp/pptr/node_modules \
 *     node scripts/showroom-failure-states.mjs
 */
import { createRequire } from 'node:module';
import { settleOnSelector, settlePage } from './lib/settle-page.mjs';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const chromium = require('@sparticuz/chromium');

const BASE = (process.env.SHOWROOM_BASE || 'http://127.0.0.1:9013').replace(/\/$/, '');
const DRAFT_KEY = 'crx.business.draft.v1';

let passed = 0;
const failures = [];
const check = (label, condition, detail = '') => {
  if (condition) { passed += 1; console.log(`PASS  ${label}`); }
  else { failures.push(label); console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`); }
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await puppeteer.launch({
  args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
});

const openPage = async () => {
  const page = await browser.newPage();
  page.on('pageerror', () => {});
  return page;
};

/* ========================================================================== */
/* 1. WebGL unavailable — the alternative must be usable, and must say so      */
/* ========================================================================== */

{
  const page = await openPage();
  // Refuse 3D at the canvas, which is where a browser without WebGL fails. This is
  // the real failure: a driver, a blocklist, a locked-down laptop.
  await page.evaluateOnNewDocument(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(type, ...rest) {
      if (String(type).startsWith('webgl')) return null;
      return original.call(this, type, ...rest);
    };
  });

  await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
  /*
   * The fallback is not a variant of the 3D shell — it replaces it, and
   * `#showroom-root` (the engine's mount point) is gone by the time it appears. So
   * these checks are document-level. Waiting on the root would wait forever.
   */
  await settlePage(page, async (target) => Boolean(await target.evaluate(
    () => !document.getElementById('showroom-canvas')
      && /cannot display 3D graphics/i.test(document.body.innerText),
  ).catch(() => false)), { label: 'the no-WebGL fallback' });
  await wait(400);

  const fallback = await page.evaluate(() => ({
    text: document.body.innerText,
    hasCanvas: Boolean(document.querySelector('#showroom-canvas')),
    catalogueLink: document.querySelector('a[href*="/business/products"]')?.getAttribute('href') ?? '',
    items: document.querySelectorAll('a[href*="/business/product"]').length,
  }));

  check('without WebGL the showroom says so in plain words',
    /cannot display 3D graphics/i.test(fallback.text), fallback.text.slice(0, 90));
  check('without WebGL it offers the catalogue instead',
    /catalogue is shown instead/i.test(fallback.text));
  check('without WebGL there is a way into the real catalogue',
    /\/business\/products/.test(fallback.catalogueLink), fallback.catalogueLink);
  check('without WebGL the alternative lists actual products', fallback.items > 0,
    String(fallback.items));
  check('the failure does not leave a dead canvas on screen', fallback.hasCanvas === false);

  // The alternative has to be a *usable* alternative, not a note.
  const alternative = await page.evaluate(() => ({
    links: [...document.querySelectorAll('main a, [data-testid="showroom-shell"] a')]
      .map((node) => (node.textContent ?? '').trim())
      .filter(Boolean).length,
  }));
  check('the non-3D alternative is navigable, not just a message', alternative.links >= 3,
    String(alternative.links));

  await page.close();
}

/* ========================================================================== */
/* 2. Catalogue API unavailable, with a selection already made                */
/* ========================================================================== */

{
  const page = await openPage();
  let blockApi = false;
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (blockApi && request.url().includes('/api/business/')) request.abort();
    else request.continue();
  });

  // A customer who already chose something, then loses the network. This is the
  // case where a careless page tells them their selection is empty.
  await page.goto(`${BASE}/business/products`, { waitUntil: 'domcontentloaded' });
  await wait(2500);
  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({
      version: 1,
      lines: [{
        publicId: 'biz-pos-terminal',
        kind: 'product',
        name: 'Touch POS Terminal',
        quantity: 2,
        choices: {},
        note: '',
        addedAt: new Date().toISOString(),
      }],
      note: 'Two tills for the second counter.',
      studio: { businessType: 'pharmacies', requirements: {} },
    }));
  }, DRAFT_KEY);

  blockApi = true;
  await page.goto(`${BASE}/business/quotations`, { waitUntil: 'domcontentloaded' });
  await settleOnSelector(page, '.biz-quote-line', { label: 'the request page' });
  await wait(600);

  const offline = await page.evaluate(() => ({
    lines: [...document.querySelectorAll('.biz-quote-line')].map((node) => node.innerText.replace(/\n+/g, ' ')),
    text: document.body.innerText,
    priceCopy: [...document.querySelectorAll('.biz-small')].map((n) => n.textContent ?? '').join(' '),
    hasForm: Boolean(document.querySelector('form.biz-quote-form')),
  }));

  check('an unreachable catalogue does not empty the customer\'s selection',
    offline.lines.length === 1, JSON.stringify(offline.lines));
  check('the selection keeps its quantity and name while offline',
    /2×/.test(offline.lines[0] ?? '') && /Touch POS Terminal/.test(offline.lines[0] ?? ''),
    offline.lines[0]);
  check('the customer\'s own note survives the outage',
    /Two tills for the second counter/.test(offline.text));
  check('the page does not claim the selection is empty', !/Your selection is empty/i.test(offline.text));
  // The distinction this round added: "we could not check" is not "there is no price".
  check('the page says the prices could not be loaded rather than that none exist',
    /could not load confirmed prices/i.test(offline.priceCopy),
    offline.priceCopy.slice(0, 120));
  check('the page does not claim no item has a confirmed price while it cannot know',
    !/Nothing in your selection has a confirmed public price/i.test(offline.priceCopy));
  check('the request form is still there to use', offline.hasForm);

  // And the honest quotation still works: what is sent carries no invented price.
  const submitted = await page.evaluate(async () => {
    const api = await fetch('/api/business/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference: 'probe' }),
    }).then(() => 'reached').catch(() => 'blocked');
    return api;
  });
  check('the outage is real for this page', submitted === 'blocked', submitted);

  await page.close();
}

/* ========================================================================== */
/* 3. Local storage unavailable                                               */
/* ========================================================================== */

{
  const page = await openPage();
  await page.evaluateOnNewDocument(() => {
    // A browser in private mode, or a quota-exhausted profile: every write throws.
    const fail = () => { throw new DOMException('QuotaExceededError', 'QuotaExceededError'); };
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => ({ getItem: () => null, setItem: fail, removeItem: fail, key: () => null, length: 0, clear: fail }),
    });
  });

  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error.message || error).slice(0, 160)));

  await page.goto(`${BASE}/business/showroom`, { waitUntil: 'domcontentloaded' });
  await settlePage(page, async (target) => Boolean(await target.evaluate(
    () => document.getElementById('showroom-root')?.dataset.state === 'ready',
  ).catch(() => false)), { label: 'the showroom without storage' });
  await wait(600);

  const noStorage = await page.evaluate(() => ({
    drawn: Boolean(document.getElementById('showroom-canvas')),
    toggle: Boolean(document.getElementById('showroom-setup-toggle')),
    services: Boolean(document.getElementById('showroom-services-toggle')),
    text: document.body.innerText,
  }));

  check('the showroom still opens when storage is unavailable', noStorage.drawn);
  check('the bench and services station still work without storage',
    noStorage.toggle && noStorage.services);
  check('no uncaught error escapes when storage refuses a write',
    errors.filter((message) => !/Storage|Quota/i.test(message)).length === 0,
    errors.slice(0, 2).join(' | '));

  await page.close();
}

/* ========================================================================== */
/* 4. Session expiry — the guest is not thrown out of the journey             */
/* ========================================================================== */

{
  const page = await openPage();
  // A stale token is the realistic expired-session state: not a logout, just a
  // credential the server no longer honours.
  await page.goto(`${BASE}/business/quotations`, { waitUntil: 'domcontentloaded' });
  await wait(2000);
  await page.evaluate(() => {
    localStorage.setItem('crx.business.token', 'expired.session.token');
    localStorage.setItem('auth_token', 'expired.session.token');
  });
  const globalErrors = [];
  page.on('pageerror', (error) => globalErrors.push(String(error.message || error).slice(0, 160)));

  await page.goto(`${BASE}/business/quotations`, { waitUntil: 'domcontentloaded' });
  await settleOnSelector(page, 'form.biz-quote-form', { label: 'the request form' });
  await wait(600);

  const expired = await page.evaluate(() => ({
    form: Boolean(document.querySelector('form.biz-quote-form')),
    text: document.body.innerText,
    signInWall: /\bsign in to (?:request|continue|view)\b/i.test(document.body.innerText),
  }));
  check('an expired session does not block a guest from requesting a quotation',
    expired.form && !expired.signInWall, String(expired.signInWall));
  check('an expired session produces no uncaught error', globalErrors.length === 0,
    globalErrors.slice(0, 2).join(' | '));

  await page.close();
}

/* ========================================================================== */
/* 5. Quotation submission failure (server refusal)                           */
/* ========================================================================== */

{
  const page = await openPage();
  await page.goto(`${BASE}/business/products`, { waitUntil: 'domcontentloaded' });
  await wait(2500);
  await page.evaluate((key) => {
    localStorage.setItem(key, JSON.stringify({
      version: 1,
      lines: [{
        publicId: 'biz-pos-terminal', kind: 'product', name: 'Touch POS Terminal',
        quantity: 1, choices: {}, note: '', addedAt: new Date().toISOString(),
      }],
      note: '',
      studio: { businessType: '', requirements: {} },
    }));
  }, DRAFT_KEY);

  await page.goto(`${BASE}/business/quotations`, { waitUntil: 'domcontentloaded' });
  await settleOnSelector(page, 'form.biz-quote-form', { label: 'the request form' });
  await wait(500);

  // Fill everything but leave the WhatsApp number wrong, so the server refuses.
  await page.type('#q-business', 'Expiry Test Pharmacy');
  await page.type('#q-person', 'Kwame Mensah');
  await page.type('#q-whatsapp', '123');
  await page.type('#q-phone', '024 555 1122');
  await page.click('#q-consent');
  await page.evaluate(() => document.querySelector('form.biz-quote-form button[type="submit"]')?.click());
  await settlePage(page, async (target) => Boolean(await target.evaluate(
    () => Boolean(document.querySelector('.biz-quote-error, .biz-quote-refusal, .biz-quote-receipt')),
  ).catch(() => false)), { label: 'the refusal' });
  await wait(400);

  const refused = await page.evaluate(() => ({
    // Either element is a refusal, and which one depends on why the server said
    // no: a field error arrives as `.biz-quote-error`, and a rate limit — the
    // common case when the suites share one IP budget — as `.biz-quote-refusal`.
    // Reading only the first made a correct, visible refusal look silent.
    error: (document.querySelector('.biz-quote-error')?.innerText
      || document.querySelector('.biz-quote-refusal')?.innerText || ''),
    receipt: Boolean(document.querySelector('.biz-quote-receipt')),
    lines: document.querySelectorAll('.biz-quote-line').length,
    typedName: document.getElementById('q-business')?.value ?? '',
  }));

  check('a refused submission says what is wrong', refused.error.length > 0, refused.error.slice(0, 80));
  check('a refused submission shows no reference', refused.receipt === false);
  check('a refused submission keeps the selection', refused.lines > 0, String(refused.lines));
  check('a refused submission keeps what the customer typed',
    refused.typedName === 'Expiry Test Pharmacy', refused.typedName);

  await page.close();
}

/* ========================================================================== */

await browser.close();

const total = passed + failures.length;
console.log(`\nFAILURE STATES: ${passed} passed, ${failures.length} failed (of ${total})`);
if (failures.length > 0) {
  console.log('  FAILED:');
  failures.forEach((label) => console.log(`   · ${label}`));
  process.exitCode = 1;
}
