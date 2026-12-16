#!/usr/bin/env node
/**
 * Milestone 4 focused browser regression suite.
 *
 * Run against a built preview or Vite dev server:
 *   BUSINESS_BASE=http://127.0.0.1:4173 node scripts/business-milestone4-browser.mjs
 *
 * Captures four responsive screenshots in artifacts/milestone4/ and measures
 * actual rendered BusinessShell geometry. Puppeteer is the same external browser
 * tool used by the repository's showroom browser checks; no dependency is added.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const requireBrowser = createRequire('/tmp/pptr/package.json');
const requireProject = createRequire(import.meta.url);
const puppeteer = requireBrowser('puppeteer-core');
const chromium = requireBrowser('@sparticuz/chromium');
const esbuild = requireProject('esbuild');

const BASE = process.env.BUSINESS_BASE;
if (!BASE) {
  console.error('BUSINESS_BASE is required (for example, http://127.0.0.1:4173).');
  process.exit(2);
}
const OUT = path.resolve('artifacts/milestone4');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (label, condition, detail = '') => {
  results.push({ label, pass: Boolean(condition), detail });
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitForSplashExit = async (page) => {
  await page.waitForFunction(() => {
    const splash = document.querySelector('#boot-splash');
    return !splash || splash.hasAttribute('data-leaving');
  }, { timeout: 10_000 });
};
const anchorTop = async (page, id) => page.$eval(`#${id}`, (element) => element.getBoundingClientRect().top);
// Fragment anchors can be near the document end, where the browser cannot
// place the target directly below the sticky nav. Require a useful portion of
// the actual section to enter the viewport instead of asserting an impossible offset.
const waitForAnchorAligned = async (page, id) => page.waitForFunction((anchor) => {
  const target = document.getElementById(anchor);
  if (!target) return false;
  const top = target.getBoundingClientRect().top;
  return top >= 56 && top < 160;
}, { timeout: 10_000 }, id);
const anchorHasVisibleArea = async (page, id) => page.$eval(`#${id}`, (element) => {
  const rect = element.getBoundingClientRect();
  return rect.top < innerHeight - 120 && rect.bottom > 120;
});

// Exercise the exact pure predicate imported by App.tsx, not a duplicate policy.
const routeSource = readFileSync('src/lib/business/routes.ts', 'utf8');
const { code: routeCode } = esbuild.transformSync(routeSource, { loader: 'ts', format: 'esm', target: 'node20' });
const routes = await import(`data:text/javascript;base64,${Buffer.from(routeCode).toString('base64')}`);
for (const [pathName, hash, expected] of [
  ['/business/quotations', '#request', true],
  ['/business/quotations', '#track', true],
  ['/business/quotations/', '#REQUEST', true],
  ['/business/quotations/item', '#request', false],
  ['/business/products', '#request', false],
  ['/', '#request', false],
  ['/business/quotations', '#admin', false],
  ['/business/quotations', '#phantom', false],
  ['/business/quotations', '#builder', false],
  ['/business/quotations', '#vault', false],
]) {
  check(`Business quotation hash policy ${pathName}${hash}`, routes.isBusinessQuotationAnchor(pathName, hash) === expected,
    `expected ${expected}`);
}
check('Society route resolver remains unchanged for request fragment',
  routes.resolveBusinessLocation('/', '#request').unknown === true,
  'request is not a Business route');

const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--disable-dev-shm-usage'],
  executablePath: await chromium.executablePath(),
  headless: 'shell',
  defaultViewport: { width: 1440, height: 1000, deviceScaleFactor: 1 },
});

const user = {
  id: 1,
  email: 'phantom@example.invalid',
  name: 'PHANTOM',
  role: 'phantom',
  isPhantom: true,
  memberCode: 'TEST-ADMIN',
  codename: 'PHANTOM',
  codenamePath: 'direct_founding',
};
const fixtureProducts = ['Regression item A', 'Regression item B', 'Regression item C'].map((name, i) => ({
  publicId: `regression-${i + 1}`,
  categoryId: 'test-category',
  slug: `regression-${i + 1}`,
  sku: null,
  name,
  tagline: 'Browser regression fixture',
  summary: null,
  description: null,
  outcomes: [],
  audience: [],
  mediaKind: 'none',
  primaryMediaId: null,
  specs: {},
  features: [],
  warranty: null,
  leadTime: null,
  sourceReference: null,
  status: 'published',
  updatedAt: null,
}));
const category = [{ id: 'test-category', slug: 'test-category', name: 'Test category', intro: null, covers: [], audience: [], considerations: [], sortOrder: 0 }];
const draft = {
  version: 1,
  lines: [{ publicId: 'regression-1', kind: 'product', name: 'Regression item A', quantity: 2, choices: {}, note: '', addedAt: '2026-12-16T00:00:00.000Z' }],
  note: '',
  studio: { businessType: null, requirements: {} },
  updatedAt: '2026-12-16T00:00:00.000Z',
};

const preparePage = async (page) => {
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/auth/me') {
      return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ user }) });
    }
    if (url.pathname.startsWith('/api/business/products')) {
      let data = [];
      if (url.pathname.endsWith('/gallery')) data = [];
      else if (url.pathname.endsWith('/models')) data = [];
      else if (url.pathname.includes('/products/')) data = {};
      else data = fixtureProducts;
      return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
    }
    if (url.pathname.startsWith('/api/business/categories')) {
      return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: category }) });
    }
    if (url.pathname === '/api/site-content') {
      return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ content: null }) });
    }
    return request.continue();
  });
};

const rect = (r) => r && ({ x: +r.x.toFixed(1), y: +r.y.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1), bottom: +r.bottom.toFixed(1), right: +r.right.toFixed(1) });
const overlap = (a, b) => Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y));
const intersect = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.x, b.x)) > 0 && overlap(a, b) > 0;

try {
  // Guest direct entry, refresh, and anchor-to-anchor navigation.
  const guest = await browser.newPage();
  await guest.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await preparePage(guest);
  await guest.goto(`${BASE}/business/quotations#request`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await guest.waitForSelector('.biz-quote-form', { timeout: 30_000 });
  await waitForAnchorAligned(guest, 'request');
  const guestRequestTop = await anchorTop(guest, 'request');
  check('guest direct #request renders and scrolls to quotation form', await guest.$('.biz-quote-form') !== null && await anchorHasVisibleArea(guest, 'request'), `section top=${guestRequestTop.toFixed(1)}px`);
  await guest.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await guest.waitForSelector('.biz-quote-form', { timeout: 30_000 });
  await waitForAnchorAligned(guest, 'request');
  const guestRequestRefreshTop = await anchorTop(guest, 'request');
  check('guest refresh preserves #request destination and scroll', guest.url().endsWith('/business/quotations#request') && await guest.$('.biz-quote-form') !== null && await anchorHasVisibleArea(guest, 'request'), `section top=${guestRequestRefreshTop.toFixed(1)}px`);
  await guest.evaluate(() => { window.location.hash = 'track'; });
  await guest.waitForFunction(() => location.hash === '#track' && Boolean(document.querySelector('#track')));
  await waitForAnchorAligned(guest, 'track');
  const guestTrackNavTop = await anchorTop(guest, 'track');
  check('guest anchor navigation reaches and scrolls to #track', guest.url().endsWith('#track') && await anchorHasVisibleArea(guest, 'track'), `section top=${guestTrackNavTop.toFixed(1)}px`);
  await guest.evaluate(() => { window.location.hash = 'request'; });
  await guest.waitForFunction(() => location.hash === '#request' && Boolean(document.querySelector('#request')));
  await waitForAnchorAligned(guest, 'request');
  const guestRequestNavTop = await anchorTop(guest, 'request');
  check('guest anchor navigation returns and scrolls to #request', guest.url().endsWith('#request') && await guest.$('.biz-quote-form') !== null && await anchorHasVisibleArea(guest, 'request'), `section top=${guestRequestNavTop.toFixed(1)}px`);
  await guest.goto(`${BASE}/business/quotations#track`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await guest.waitForSelector('#track', { timeout: 30_000 });
  await waitForAnchorAligned(guest, 'track');
  const guestTrackTop = await anchorTop(guest, 'track');
  check('guest direct #track opens and scrolls to tracking destination', guest.url().endsWith('#track') && await anchorHasVisibleArea(guest, 'track'), `section top=${guestTrackTop.toFixed(1)}px`);
  await guest.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await guest.waitForSelector('#track', { timeout: 30_000 });
  await waitForAnchorAligned(guest, 'track');
  const guestTrackRefreshTop = await anchorTop(guest, 'track');
  check('guest refresh preserves and scrolls to #track', guest.url().endsWith('#track') && await anchorHasVisibleArea(guest, 'track'), `section top=${guestTrackRefreshTop.toFixed(1)}px`);

  // Site screenshots and actual visual geometry. Seed a valid local draft only
  // in this isolated browser context so the screenshot includes the live count.
  await guest.goto(`${BASE}/business/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await guest.evaluate((value) => localStorage.setItem('crx.business.draft.v1', JSON.stringify(value)), draft);
  await guest.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await guest.waitForSelector('.biz-sel-trigger', { timeout: 30_000 });
  await wait(700);
  const viewports = [
    { name: 'desktop', width: 1440, height: 1000 },
    { name: 'tablet-768', width: 768, height: 1024 },
    { name: 'phone-390', width: 390, height: 844 },
    { name: 'phone-360', width: 360, height: 800 },
  ];
  for (const viewport of viewports) {
    await guest.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: 1 });
    await guest.goto(`${BASE}/business/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await guest.waitForSelector('.biz-home-stage', { timeout: 30_000 });
    await guest.waitForSelector('.biz-sel-trigger', { timeout: 30_000 });
    await waitForSplashExit(guest);
    await wait(450);
    const geometry = await guest.evaluate(() => {
      const get = (selector) => document.querySelector(selector)?.getBoundingClientRect() || null;
      const value = (r) => r && ({ x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom });
      const stage = get('.biz-home-stage');
      const empty = get('.biz-home-stage-empty, .biz-home-stage-no-photo');
      const caption = get('.biz-home-stage-caption');
      const rail = get('.biz-home-stage-rail');
      const trigger = get('.biz-sel-trigger');
      const nav = get('.biz-nav');
      const menu = get('.biz-menu-toggle');
      const brand = get('.biz-nav-inner > a');
      const stageLabel = document.querySelector('.biz-home-stage-wait, .biz-home-stage-no-photo-label');
      const captionTitle = document.querySelector('.biz-home-stage-caption h2');
      const railLabel = document.querySelector('.biz-home-stage-rail button > span:nth-child(2)');
      const touch = document.querySelector('.biz-sel-trigger');
      const center = touch ? touch.getBoundingClientRect() : null;
      const top = center ? document.elementFromPoint(center.x + center.width / 2, center.y + center.height / 2) : null;
      return {
        viewport: { width: innerWidth, height: innerHeight, documentWidth: document.documentElement.scrollWidth },
        stage: value(stage), empty: value(empty), caption: value(caption), rail: value(rail),
        trigger: value(trigger), nav: value(nav), menu: value(menu), brand: value(brand),
        targetMinHeight: touch ? parseFloat(getComputedStyle(touch).minHeight) : 0,
        stageLabelFont: stageLabel ? parseFloat(getComputedStyle(stageLabel).fontSize) : 0,
        captionTitleFont: captionTitle ? parseFloat(getComputedStyle(captionTitle).fontSize) : 0,
        railLabelFont: railLabel ? parseFloat(getComputedStyle(railLabel).fontSize) : 0,
        badge: Boolean(touch?.querySelector('.biz-sel-trigger-count')),
        triggerCenterReachable: Boolean(top && (top === touch || touch.contains(top))),
      };
    });
    const saved = path.join(OUT, `${viewport.name}.png`);
    await guest.screenshot({ path: saved, fullPage: false });
    console.log(`SCREENSHOT ${saved}`);
    if (viewport.width >= 681 && viewport.width <= 1199) {
      const panel = geometry.empty;
      const caption = geometry.caption;
      const rail = geometry.rail;
      const yPanelCaption = panel && caption ? overlap(panel, caption) : 0;
      const xPanelCaption = panel && caption ? Math.max(0, Math.min(panel.right, caption.right) - Math.max(panel.x, caption.x)) : 0;
      const yCaptionRail = caption && rail ? overlap(caption, rail) : 0;
      const xCaptionRail = caption && rail ? Math.max(0, Math.min(caption.right, rail.right) - Math.max(caption.x, rail.x)) : 0;
      check(`tablet ${viewport.width}px no stage panel/caption overlap`, !(yPanelCaption > 0 && xPanelCaption > 0), `vertical=${yPanelCaption.toFixed(1)}px`);
      check(`tablet ${viewport.width}px caption clears selector rail`, !(yCaptionRail > 0 && xCaptionRail > 0), `vertical=${yCaptionRail.toFixed(1)}px`);
      check(`tablet ${viewport.width}px caption title remains >=16px`, geometry.captionTitleFont >= 16, `${geometry.captionTitleFont}px`);
      check(`tablet ${viewport.width}px stage label remains >=12px`, geometry.stageLabelFont >= 12, `${geometry.stageLabelFont}px`);
      check(`tablet ${viewport.width}px selector labels remain >=11px`, geometry.railLabelFont >= 11, `${geometry.railLabelFont}px`);
    }
    if (viewport.width <= 400) {
      check(`phone ${viewport.width}px selection trigger has >=44px target`, geometry.targetMinHeight >= 44 && geometry.trigger.height >= 44,
        `measured ${geometry.trigger.width.toFixed(1)}×${geometry.trigger.height.toFixed(1)}px`);
      check(`phone ${viewport.width}px selection count is visible`, geometry.badge);
      check(`phone ${viewport.width}px trigger does not cover hero visual`, !intersect(geometry.trigger, geometry.stage));
      check(`phone ${viewport.width}px trigger clears nav brand`, !intersect(geometry.trigger, geometry.brand));
      check(`phone ${viewport.width}px trigger clears menu control`, !intersect(geometry.trigger, geometry.menu));
      check(`phone ${viewport.width}px trigger center remains operable`, geometry.triggerCenterReachable);
      check(`phone ${viewport.width}px page has no horizontal overflow`, geometry.viewport.documentWidth <= geometry.viewport.width);
    }
    console.log(`GEOMETRY ${viewport.width}x${viewport.height} ${JSON.stringify(geometry)}`);
    if (viewport.width === 390) {
      await guest.click('.biz-sel-trigger');
      await guest.waitForSelector('.biz-sel-panel', { timeout: 5_000 });
      check('390px selection trigger opens its panel on real click', await guest.$('.biz-sel-panel') !== null);
      await guest.$eval('.biz-sel-close', (button) => button.click());
      await guest.waitForSelector('.biz-sel-trigger', { timeout: 5_000 });
    }
  }

  // Browser-sweep intermediate widths through the tablet breakpoint band.
  for (const width of [681, 700, 820, 900, 901, 960, 1024, 1100, 1199]) {
    await guest.setViewport({ width, height: 1024, deviceScaleFactor: 1 });
    await guest.goto(`${BASE}/business/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await guest.waitForSelector('.biz-home-stage', { timeout: 30_000 });
    await waitForSplashExit(guest);
    await wait(200);
    const m = await guest.evaluate(() => {
      const get = (selector) => document.querySelector(selector)?.getBoundingClientRect();
      const empty = get('.biz-home-stage-empty, .biz-home-stage-no-photo');
      const caption = get('.biz-home-stage-caption');
      const rail = get('.biz-home-stage-rail');
      const vertical = (a, b) => a && b ? Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) : 0;
      const horizontal = (a, b) => a && b ? Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) : 0;
      return { stage: get('.biz-home-stage')?.toJSON(), panelCaption: vertical(empty, caption) && horizontal(empty, caption), captionRail: vertical(caption, rail) && horizontal(caption, rail) };
    });
    check(`intermediate tablet width ${width}px avoids stacked overlap`, !m.panelCaption && !m.captionRail, JSON.stringify(m));
  }

  // The admin session is isolated and API-authenticated by a local test fixture.
  const admin = await browser.newPage();
  await admin.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await preparePage(admin);
  await admin.evaluateOnNewDocument((value) => {
    localStorage.setItem('codeRx_token', 'milestone4-browser-test-token');
    localStorage.setItem('codeRx_user', JSON.stringify(value));
  }, user);
  await admin.goto(`${BASE}/business/quotations#request`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await admin.waitForSelector('.biz-quote-form', { timeout: 30_000 });
  await admin.waitForFunction(() => [...document.querySelectorAll('button')].some((button) => button.innerText.trim() === 'Console'), { timeout: 20_000 });
  await waitForAnchorAligned(admin, 'request');
  const adminRequestTop = await anchorTop(admin, 'request');
  check('admin direct #request stays on and scrolls to quotation form', admin.url().endsWith('#request') && await admin.$('.biz-quote-form') !== null && await admin.$('.biz') !== null && await anchorHasVisibleArea(admin, 'request'), `section top=${adminRequestTop.toFixed(1)}px`);
  await admin.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await admin.waitForSelector('.biz-quote-form', { timeout: 30_000 });
  await admin.waitForFunction(() => [...document.querySelectorAll('button')].some((button) => button.innerText.trim() === 'Console'), { timeout: 20_000 });
  await waitForAnchorAligned(admin, 'request');
  const adminRequestRefreshTop = await anchorTop(admin, 'request');
  check('admin refresh preserves and scrolls to #request', admin.url().endsWith('#request') && await admin.$('.biz-quote-form') !== null && await anchorHasVisibleArea(admin, 'request'), `section top=${adminRequestRefreshTop.toFixed(1)}px`);
  await admin.evaluate(() => { window.location.hash = 'track'; });
  await admin.waitForFunction(() => location.hash === '#track' && Boolean(document.querySelector('#track')));
  await waitForAnchorAligned(admin, 'track');
  const adminTrackNavTop = await anchorTop(admin, 'track');
  check('admin in-app #track anchor stays on and scrolls to Business quotations', await admin.$('.biz-quote-form') !== null && await admin.$('.biz') !== null && await anchorHasVisibleArea(admin, 'track'), `section top=${adminTrackNavTop.toFixed(1)}px`);
  await admin.evaluate(() => { window.location.hash = 'request'; });
  await admin.waitForFunction(() => location.hash === '#request' && Boolean(document.querySelector('#request')));
  await waitForAnchorAligned(admin, 'request');
  const adminRequestNavTop = await anchorTop(admin, 'request');
  check('admin in-app #request anchor stays on and scrolls to Business quotations', await admin.$('.biz-quote-form') !== null && await admin.$('.biz') !== null && await anchorHasVisibleArea(admin, 'request'), `section top=${adminRequestNavTop.toFixed(1)}px`);
  await admin.goto(`${BASE}/business/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await admin.waitForFunction(() => [...document.querySelectorAll('button')].some((button) => button.innerText.trim() === 'Console'), { timeout: 20_000 });
  await admin.goto(`${BASE}/business/quotations#track`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await admin.waitForSelector('#track', { timeout: 30_000 });
  await waitForAnchorAligned(admin, 'track');
  const adminTrackTop = await anchorTop(admin, 'track');
  check('admin direct #track opens and scrolls to tracking destination', admin.url().endsWith('#track') && await admin.$('#track') !== null && await admin.$('.biz') !== null && await anchorHasVisibleArea(admin, 'track'), `section top=${adminTrackTop.toFixed(1)}px`);
  await admin.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
  await admin.waitForSelector('#track', { timeout: 30_000 });
  await admin.waitForFunction(() => [...document.querySelectorAll('button')].some((button) => button.innerText.trim() === 'Console'), { timeout: 20_000 });
  await waitForAnchorAligned(admin, 'track');
  const adminTrackRefreshTop = await anchorTop(admin, 'track');
  check('admin refresh preserves and scrolls to #track', admin.url().endsWith('#track') && await admin.$('#track') !== null && await admin.$('.biz') !== null && await anchorHasVisibleArea(admin, 'track'), `section top=${adminTrackRefreshTop.toFixed(1)}px`);

  for (const [hash, expected] of [
    ['admin', 'Admin Core'],
    ['phantom', 'PHANTOM'],
    ['builder', 'Live Website Builder'],
    ['vault', 'CODE'],
  ]) {
    await admin.goto(`${BASE}/business/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await admin.waitForFunction(() => [...document.querySelectorAll('button')].some((button) => button.innerText.trim() === 'Console'), { timeout: 20_000 });
    await admin.goto(`${BASE}/business/quotations#${hash}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await waitForSplashExit(admin);
    await admin.waitForFunction(() => !document.querySelector('.biz'), { timeout: 20_000 });
    await wait(250);
    const isBusiness = await admin.$('.biz') !== null;
    const text = await admin.evaluate(() => document.body.innerText);
    const matched = hash === 'vault'
      ? await admin.$('.vault-shell') !== null
      : text.toLowerCase().includes(expected.toLowerCase());
    check(`explicit #${hash} Console route remains functional`, !isBusiness && matched,
      `businessShell=${isBusiness}, expected=${expected}`);
  }

  const failures = results.filter((result) => !result.pass);
  fs.writeFileSync(path.join(OUT, 'browser-results.json'), JSON.stringify({ base: BASE, results, failures }, null, 2));
  console.log(`\nMilestone 4 browser suite: ${results.length - failures.length}/${results.length} passed; ${failures.length} failed.`);
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
