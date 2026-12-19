#!/usr/bin/env node
/** Browser regression checks for the responsive Products and Price Enquiries experience. */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const BASE = (process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8892').replace(/\/$/, '');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM_PATH || '/tmp/chromium',
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const report = {};
try {
  const page = await browser.newPage();
  const loadAdImages = async () => {
    await page.$$eval('.biz-ad-slot img', (images) => images.forEach((image) => { image.loading = 'eager'; }));
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('.biz-ad-slot img')];
      return images.length === 2 && images.every((image) => image.complete && image.naturalWidth > 0);
    }, { timeout: 15_000 });
  };
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${BASE}/business/products`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector('.biz-product-grid-item', { timeout: 30_000 });
  await loadAdImages();
  await page.evaluate(() => { window.scrollTo({ top: 0, behavior: 'instant' }); document.getElementById('boot-splash')?.remove(); });
  report.products = await page.evaluate(() => {
    const list = document.querySelector('.biz-product-grid');
    const first = [...document.querySelectorAll('.biz-product-grid-item')].slice(0, 2).map((item) => {
      const rect = item.getBoundingClientRect();
      return { top: Math.round(rect.top), left: Math.round(rect.left), width: Math.round(rect.width), text: item.textContent.replace(/\s+/g, ' ').trim() };
    });
    const search = document.querySelector('.biz-search-input');
    const searchRect = search?.getBoundingClientRect();
    const body = document.body.innerText;
    return {
      title: document.querySelector('h1')?.textContent.trim(),
      categoryLandingRemoved: !body.includes('What we supply'),
      twoAcrossOnMobile: first.length === 2 && first[0].top === first[1].top && first[0].left !== first[1].left,
      tileWidth: first[0]?.width,
      firstTiles: first.map(({ text }) => text),
      searchFits: Boolean(searchRect && Math.abs(searchRect.width - search.parentElement.getBoundingClientRect().width) < 2),
      gridColumns: getComputedStyle(list).gridTemplateColumns,
      noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth,
      advertisementCount: document.querySelectorAll('.biz-ad-slot').length,
      advertiserButtonCount: document.querySelectorAll('.biz-ad-slot-action').length,
      advertisementVisible: [...document.querySelectorAll('.biz-ad-slot img')].length === 2 && [...document.querySelectorAll('.biz-ad-slot img')].every((image) => image.complete && image.naturalWidth > 0),
      adImageSrcs: [...document.querySelectorAll('.biz-ad-slot img')].map((image) => image.getAttribute('src')),
    };
  });
  assert(report.products.title === 'Products', 'The product page heading is not Products');
  assert(report.products.categoryLandingRemoved, 'The old What we supply category content is still present');
  assert(report.products.twoAcrossOnMobile, `The mobile grid is not two-up: ${JSON.stringify(report.products.firstTiles)}`);
  assert(report.products.searchFits && report.products.noHorizontalOverflow, 'The mobile search bar or page overflows');
  assert(report.products.firstTiles.every((text) => /View details/.test(text) && /Add to selection/i.test(text)), 'Product cards do not show the simplified details and selection actions');
  const categoryToggle = '[aria-controls="biz-category-options"]';
  const typeToggle = '[aria-controls="biz-type-options"]';
  assert(await page.$eval('#biz-category-options', (menu) => menu.hidden), 'Category choices should be hidden on first render');
  assert(await page.$eval('#biz-type-options', (menu) => menu.hidden), 'Product type choices should be hidden on first render');
  assert((await page.$eval(categoryToggle, (button) => button.getAttribute('aria-label'))).includes('All products'), 'Category should default to All products');
  assert((await page.$eval(typeToggle, (button) => button.getAttribute('aria-label'))).includes('All types'), 'Product type should default to All types');
  await page.click(categoryToggle);
  assert(!(await page.$eval('#biz-category-options', (menu) => menu.hidden)), 'Category menu did not open on tap');
  await page.click('h1');
  assert(await page.$eval('#biz-category-options', (menu) => menu.hidden), 'Category menu did not close after an outside tap');
  await page.click(typeToggle);
  assert(!(await page.$eval('#biz-type-options', (menu) => menu.hidden)), 'Product type menu did not open on tap');
  await page.evaluate(() => window.dispatchEvent(new Event('scroll')));
  assert(await page.$eval('#biz-type-options', (menu) => menu.hidden), 'Product type menu did not close on scroll');
  await page.click('.biz-product-view-switch button[aria-label="List view"]');
  report.products.listMode = await page.$eval('.biz-product-grid', (list) => ({ active: list.classList.contains('is-list'), columns: getComputedStyle(list).gridTemplateColumns }));
  assert(report.products.listMode.active, 'List view control did not switch the products layout');
  await page.click('.biz-product-view-switch button[aria-label="Grid view"]');
  report.products.gridModeRestored = await page.$eval('.biz-product-grid', (list) => list.classList.contains('is-grid'));
  assert(report.products.gridModeRestored, 'Grid view control did not restore the product grid');

  assert(report.products.advertisementCount === 2 && report.products.advertisementVisible && report.products.advertiserButtonCount === 2, 'Products should show two loaded ads with advertiser buttons and separate images');
  report.adImageSrcs = [...report.products.adImageSrcs];
  await page.goto(`${BASE}/business`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector('.crx-story-opening', { timeout: 30_000 });
  await loadAdImages();
  report.products.adVisibleOnHome = await page.$$eval('.biz-ad-slot img', (images) => images.length === 2 && images.every((image) => image.complete && image.naturalWidth > 0));
  report.products.adCountOnHome = await page.$$eval('.biz-ad-slot', (slots) => slots.length);
  report.adImageSrcs.push(...await page.$$eval('.biz-ad-slot img', (images) => images.map((image) => image.getAttribute('src'))));
  await page.goto(`${BASE}/business/discover`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector('.biz-discover-scenes', { timeout: 30_000 });
  await loadAdImages();
  report.products.adVisibleOnDiscover = await page.$$eval('.biz-ad-slot img', (images) => images.length === 2 && images.every((image) => image.complete && image.naturalWidth > 0));
  report.products.adCountOnDiscover = await page.$$eval('.biz-ad-slot', (slots) => slots.length);
  report.adImageSrcs.push(...await page.$$eval('.biz-ad-slot img', (images) => images.map((image) => image.getAttribute('src'))));
  assert(report.products.adVisibleOnHome && report.products.adCountOnHome === 2 && report.products.adVisibleOnDiscover && report.products.adCountOnDiscover === 2, 'Home and Discover should each show two loaded ads');

  await page.goto(`${BASE}/business/quotations`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector('form.biz-quote-form', { timeout: 30_000 });
  await loadAdImages();
  report.priceEnquiries = await page.evaluate(() => ({
    submitEnquiry: [...document.querySelectorAll('button')].some((button) => button.textContent.includes('Submit Enquiry')),
    askPrice: /Ask Price/i.test(document.body.innerText),
    oldQuotationCopyHidden: !/\bquotation\b/i.test(document.body.innerText),
    routeTransitionPresent: Boolean(document.querySelector('.biz-route-transition')),
    advertisementCount: document.querySelectorAll('.biz-ad-slot').length,
    advertiserButtonCount: document.querySelectorAll('.biz-ad-slot-action').length,
    advertisementVisible: [...document.querySelectorAll('.biz-ad-slot img')].length === 2 && [...document.querySelectorAll('.biz-ad-slot img')].every((image) => image.complete && image.naturalWidth > 0),
  }));
  assert(report.priceEnquiries.submitEnquiry && report.priceEnquiries.askPrice, 'Price Enquiry labels did not replace the old call-to-action copy');
  assert(report.priceEnquiries.oldQuotationCopyHidden, 'Customer-facing quotation wording remains on the Price Enquiries page');
  assert(report.priceEnquiries.routeTransitionPresent, 'Price Enquiries is missing the shared cinematic page transition');
  assert(report.priceEnquiries.advertisementCount === 2 && report.priceEnquiries.advertisementVisible && report.priceEnquiries.advertiserButtonCount === 2, 'Price Enquiries should show two loaded ads with advertiser buttons');
  report.adImageSrcs.push(...await page.$$eval('.biz-ad-slot img', (images) => images.map((image) => image.getAttribute('src'))));
  assert(new Set(report.adImageSrcs).size === 8, 'Each of the eight ads should have its own distinct sample image');
  assert(!errors.length, `Browser errors: ${errors.join('; ')}`);
  report.errors = errors;
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
