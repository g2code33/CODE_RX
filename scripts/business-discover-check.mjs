#!/usr/bin/env node
/**
 * Real-browser Discover/navigation evidence at the approved viewport sizes.
 * Uses only the locally built site and its original concept artwork.
 *
 * Example:
 *   LD_LIBRARY_PATH=/tmp/al2023/lib NODE_PATH=/tmp/arena-browser/node_modules \
 *   CHROMIUM_PATH=/tmp/chromium CODE_RX_PREVIEW=http://127.0.0.1:8892 \
 *     node scripts/business-discover-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const BASE = (process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8892').replace(/\/$/, '');
const OUTPUT = path.resolve('docs/business-solutions/discover-evidence');
const VIEWPORTS = [[360, 800], [390, 844], [430, 932], [768, 1024], [1024, 768], [1440, 1000], [1920, 1080]];
const EXPECTED_NAV = ['Home', 'Discover', 'Products', 'My Price Enquiries', '3D Showroom'];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const assert = (condition, message) => { if (!condition) throw new Error(message); };

fs.mkdirSync(OUTPUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM_PATH || '/tmp/chromium',
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const report = { source: 'local app preview with the PHANTOM-backed API and illustrative fallback art', viewports: [], destinations: [], contactSupport: false, floatingSetupRoutes: [], reducedMotion: null, errors: [] };

try {
  // Verify the mobile sheet separately. The shell closes itself on navigation,
  // so the capture pages below remain in a clean, closed-menu state.
  const navPage = await browser.newPage();
  await navPage.setViewport({ width: 390, height: 844 });
  await navPage.goto(`${BASE}/business/discover`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await navPage.waitForSelector('.biz-menu-toggle', { timeout: 30_000 });
  await navPage.waitForFunction(() => !document.getElementById('boot-splash'), { timeout: 15_000 })
    .catch(() => navPage.evaluate(() => document.getElementById('boot-splash')?.remove()));
  await wait(600); // allow the client event handlers to hydrate before clicking
  await navPage.evaluate(() => window.scrollTo(0, 600));
  await wait(120);
  report.headerPinnedOnBusinessPage = await navPage.evaluate(() => {
    const header = document.querySelector('.biz-nav');
    return Boolean(header && getComputedStyle(header).position === 'fixed' && Math.abs(header.getBoundingClientRect().top) < 1);
  });
  const societyHeaderPage = await browser.newPage();
  await societyHeaderPage.setViewport({ width: 1440, height: 900 });
  await societyHeaderPage.goto(`${BASE}/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await societyHeaderPage.waitForSelector('.brand-nav', { timeout: 30_000 });
  await societyHeaderPage.evaluate(() => window.scrollTo(0, 600));
  await wait(120);
  report.headerPinnedOnSocietyPage = await societyHeaderPage.evaluate(() => {
    const header = document.querySelector('.brand-nav');
    return Boolean(header && getComputedStyle(header).position === 'fixed' && Math.abs(header.getBoundingClientRect().top) < 1);
  });
  assert(report.headerPinnedOnBusinessPage && report.headerPinnedOnSocietyPage, 'The site header must stay pinned while scrolling across both Society and Business pages');
  await societyHeaderPage.close();
  await navPage.evaluate(() => window.scrollTo(0, 0));
  await navPage.evaluate(() => document.querySelector('.biz-menu-toggle')?.click());
  await navPage.waitForFunction(() => document.querySelector('.biz-menu-toggle')?.getAttribute('aria-expanded') === 'true' && document.body.classList.contains('biz-nav-open'), { timeout: 5_000 });
  const mobileLabels = await navPage.$$eval('.biz-nav nav[aria-label="Business Solutions mobile"] a', (links) => links.map((link) => link.textContent.trim()));
  assert(JSON.stringify(mobileLabels) === JSON.stringify(EXPECTED_NAV), `Mobile primary nav mismatch: ${mobileLabels.join('|')}`);
  report.mobilePrimaryNavigation = mobileLabels;
  report.setupActionStepsAsideForMobileMenu = await navPage.evaluate(() => getComputedStyle(document.querySelector('.biz-setup-fab')).display === 'none');
  assert(report.setupActionStepsAsideForMobileMenu, 'The floating action overlaps the open mobile navigation sheet');
  await navPage.close();

  for (const [width, height] of VIEWPORTS) {
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto(`${BASE}/business/discover`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForSelector('.biz-discover-scene', { timeout: 30_000 });
    await page.evaluate(() => {
      document.getElementById('boot-splash')?.remove();
      document.querySelectorAll('.biz-discover-showcase-photo').forEach((img) => { img.loading = 'eager'; });
    });
    await page.waitForFunction(() => [...document.querySelectorAll('.biz-discover-showcase-photo')].length === 3 && [...document.querySelectorAll('.biz-discover-showcase-photo')].every((img) => img.complete), { timeout: 30_000 });
    await page.waitForFunction(() => document.querySelectorAll('#discover-businesses .biz-discover-name-list button').length === 10 && document.querySelectorAll('#discover-services .biz-discover-name-list button').length > 0 && document.querySelectorAll('.biz-discover-details--solutions .biz-discover-product').length > 0, { timeout: 30_000 });
    await page.waitForFunction(() => !document.getElementById('boot-splash'), { timeout: 15_000 })
      .catch(() => page.evaluate(() => document.getElementById('boot-splash')?.remove()));
    await wait(150);

    if (width >= 1024) {
      const labels = await page.$$eval('.biz-nav nav[aria-label="Business Solutions"] a', (links) => links.map((link) => link.textContent.trim()));
      assert(JSON.stringify(labels) === JSON.stringify(EXPECTED_NAV), `Desktop primary nav mismatch at ${width}: ${labels.join('|')}`);
    }

    const metrics = await page.evaluate(() => {
      const root = document.documentElement;
      const body = document.body;
      const images = [...document.querySelectorAll('.biz-discover-showcase-photo')];
      const primary = [...document.querySelectorAll('.biz-nav nav[aria-label="Business Solutions"] a')].map((link) => ({ label: link.textContent.trim(), href: link.getAttribute('href') }));
      return {
        width: innerWidth,
        height: innerHeight,
        documentWidth: Math.max(root.scrollWidth, body.scrollWidth),
        horizontalOverflow: Math.max(root.scrollWidth, body.scrollWidth) > innerWidth + 1,
        sceneCount: document.querySelectorAll('.biz-discover-scene').length,
        galleryImageCount: images.length,
        discoverBackground: getComputedStyle(document.querySelector('.biz-discover')).backgroundColor,
        title: document.querySelector('h1')?.textContent.replace(/\s+/g, ' ').trim(),
        imageStatus: images.map((image) => ({ src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0, naturalWidth: image.naturalWidth })),
        primaryNav: primary,
        floatingSetupVisible: Boolean(document.querySelector('.biz-setup-fab[type="button"]')?.getClientRects().length),
        floatingSetupLabel: document.querySelector('.biz-setup-fab')?.innerText.trim(),
        destinations: [...document.querySelectorAll('.biz-discover-shortcuts a')].map((link) => ({ label: link.innerText.trim(), href: link.getAttribute('href') })),
        businessNames: [...document.querySelectorAll('#discover-businesses .biz-discover-name-list button strong')].map((item) => item.innerText.trim()),
        solutionCount: document.querySelectorAll('.biz-discover-details--solutions .biz-discover-product').length,
        solutionCategoryCount: document.querySelectorAll('#discover-solutions .biz-discover-name-list button').length,
        solutionCategoriesHaveNoExplanations: document.querySelectorAll('#discover-solutions .biz-discover-name-list p').length === 0,
        serviceCount: document.querySelectorAll('#discover-services .biz-discover-name-list button').length,
        noExplanatoryBusinessCopy: document.querySelectorAll('#discover-businesses .biz-discover-name-list p, #discover-businesses .biz-discover-scene-description').length === 0,
        noExploreButtons: document.querySelectorAll('.biz-discover-scene-link').length === 0,
      };
    });
    assert(metrics.sceneCount === 3, `Expected three published local destination seeds at ${width}`);
    assert(metrics.businessNames.length === 10 && metrics.solutionCount === 8 && metrics.solutionCategoryCount > 0 && metrics.solutionCategoriesHaveNoExplanations && metrics.serviceCount > 0 && metrics.noExplanatoryBusinessCopy, `Discover lists are incomplete or contain repeated explanations at ${width}`);
    assert(metrics.galleryImageCount === 3, `Expected one visible slideshow image in each section at ${width}, got ${metrics.galleryImageCount}`);
    assert(metrics.discoverBackground === 'rgb(255, 255, 255)', `Discover canvas is not white at ${width}: ${metrics.discoverBackground}`);
    assert(!metrics.horizontalOverflow, `Horizontal overflow at ${width}: ${metrics.documentWidth}px`);
    assert(metrics.floatingSetupVisible && metrics.floatingSetupLabel.includes('Build Your Setup'), `Build Your Setup action missing at ${width}`);
    assert(metrics.imageStatus.every((image) => image.loaded), `Discover imagery failed to load at ${width}: ${JSON.stringify(metrics.imageStatus)}`);
    assert(metrics.destinations.length === 3, `Destination jump links missing at ${width}`);
    assert(metrics.noExploreButtons, `A per-destination Explore button remains at ${width}`);

    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await wait(80);
    metrics.floatingSetupAvoidsFooterContent = await page.evaluate(() => {
      const action = document.querySelector('.biz-setup-fab')?.getBoundingClientRect();
      if (!action) return false;
      return [...document.querySelectorAll('.biz-footer p, .biz-footer a, .biz-footer button')].every((element) => {
        const content = element.getBoundingClientRect();
        return !content.width || !content.height || content.bottom <= action.top || content.top >= action.bottom
          || content.right <= action.left || content.left >= action.right;
      });
    });
    assert(metrics.floatingSetupAvoidsFooterContent, `Build Your Setup action obscures footer content at ${width}x${height}`);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await wait(80);

    const fullName = `discover-${width}x${height}-full.png`;
    const sceneNames = [];
    const scenes = await page.$$('.biz-discover-scene');
    // A full-page capture does not naturally scroll, so first enter each scene
    // to exercise the real reveal transition, then capture the settled journey.
    for (const scene of scenes) {
      await scene.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await wait(650);
    }
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await wait(700);
    await page.screenshot({ path: path.join(OUTPUT, fullName), fullPage: true, timeout: 60_000 });
    for (let index = 0; index < scenes.length; index += 1) {
      const scene = scenes[index];
      await scene.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await wait(220);
      const fileName = `scene-${['businesses', 'solutions', 'services'][index]}-${width}x${height}.png`;
      await scene.screenshot({ path: path.join(OUTPUT, fileName), timeout: 60_000 });
      sceneNames.push(fileName);
    }
    report.viewports.push({ ...metrics, fullPageScreenshot: fullName, selectedSceneScreenshots: sceneNames, pageErrors });
    report.destinations = metrics.destinations;
    if (pageErrors.length) report.errors.push(...pageErrors.map((error) => `${width}x${height}: ${error}`));
    await page.close();
  }

  // All shell-managed business routes receive the same fixed action. The 3D
  // Showroom is deliberately not visited or inspected here per the task boundary.
  for (const route of ['/business', '/business/discover', '/business/products', '/business/products/biz-pos-terminal', '/business/setup', '/business/quotations', '/business/contact', '/business/businesses', '/business/solutions', '/business/services', '/business/about']) {
    const page = await browser.newPage();
    await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForSelector('.biz-setup-fab[type="button"]', { timeout: 30_000 });
    report.floatingSetupRoutes.push(route);
    await page.close();
  }

  const supportPage = await browser.newPage();
  await supportPage.goto(`${BASE}/business/quotations`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await supportPage.waitForSelector('.biz-quote-support a[href="/business/contact"]', { timeout: 30_000 });
  report.contactSupport = true;
  await supportPage.close();

  // Exercise the existing public catalogue → product detail → quotation route.
  const productJourney = await browser.newPage();
  await productJourney.goto(`${BASE}/business/products`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await productJourney.waitForSelector('a[href="/business/products/biz-pos-terminal"]', { timeout: 30_000 });
  await productJourney.evaluate(() => document.querySelector('a[href="/business/products/biz-pos-terminal"]')?.click());
  await productJourney.waitForFunction(() => location.pathname === '/business/products/biz-pos-terminal', { timeout: 30_000 });
  await productJourney.waitForFunction(() => /Touch POS Terminal/i.test(document.querySelector('.biz h1')?.textContent || ''), { timeout: 30_000 });
  await productJourney.evaluate(() => document.querySelector('.biz a[href="/business/quotations#request"]')?.click());
  await productJourney.waitForFunction(() => location.pathname === '/business/quotations' && location.hash === '#request', { timeout: 30_000 });
  await productJourney.waitForSelector('.biz-quote-form', { timeout: 30_000 });
  report.productToQuotationJourney = true;
  await productJourney.close();

  const reduced = await browser.newPage();
  await reduced.setViewport({ width: 390, height: 844 });
  await reduced.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await reduced.goto(`${BASE}/business/discover`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await reduced.waitForSelector('.biz-discover-shortcuts a', { timeout: 30_000 });
  report.reducedMotion = await reduced.evaluate(() => ({
    preferenceHonored: matchMedia('(prefers-reduced-motion: reduce)').matches,
    headingVisible: Boolean(document.querySelector('h1')?.getClientRects().length),
    destinationLinksVisible: [...document.querySelectorAll('.biz-discover-shortcuts a')].every((link) => link.getClientRects().length > 0),
    setupActionVisible: Boolean(document.querySelector('.biz-setup-fab')?.getClientRects().length),
    scenes: document.querySelectorAll('.biz-discover-scene').length,
  }));
  assert(report.reducedMotion.preferenceHonored && report.reducedMotion.headingVisible && report.reducedMotion.destinationLinksVisible && report.reducedMotion.setupActionVisible, 'Reduced-motion render hid page content or navigation');
  await reduced.close();

  // Exercise PHANTOM's existing Site Content media map without writing to the
  // local database: an admin-published image must override its local fallback.
  const mediaOverride = await browser.newPage();
  await mediaOverride.setRequestInterception(true);
  mediaOverride.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/site-content' && request.method() === 'GET') {
      return request.respond({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { media: {
          'businessDiscover.businesses.01': { src: '/discover-services.jpg', alt: 'PHANTOM-managed replacement image' },
        } } }),
      });
    }
    return request.continue();
  });
  await mediaOverride.goto(`${BASE}/business/discover`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await mediaOverride.waitForFunction(() => {
    const image = document.querySelector('#discover-businesses .biz-discover-showcase-photo');
    return image?.getAttribute('src') === '/discover-services.jpg' && image?.alt === 'PHANTOM-managed replacement image';
  }, { timeout: 30_000 });
  report.phantomMediaOverride = true;
  await mediaOverride.close();

  const keyboardPage = await browser.newPage();
  await keyboardPage.setViewport({ width: 1440, height: 1000 });
  await keyboardPage.goto(`${BASE}/business/discover`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await keyboardPage.waitForSelector('.biz-setup-fab', { timeout: 30_000 });
  await keyboardPage.waitForFunction(() => !document.getElementById('boot-splash'), { timeout: 15_000 })
    .catch(() => keyboardPage.evaluate(() => document.getElementById('boot-splash')?.remove()));
  let setupFocused = false;
  for (let index = 0; index < 200; index += 1) {
    await keyboardPage.keyboard.press('Tab');
    setupFocused = await keyboardPage.evaluate(() => document.activeElement?.classList?.contains('biz-setup-fab'));
    if (setupFocused) break;
  }
  report.accessibility = await keyboardPage.evaluate((setupActionKeyboardReachable) => ({
    setupActionKeyboardReachable,
    visibleFocusRing: document.activeElement?.classList?.contains('biz-setup-fab')
      && getComputedStyle(document.activeElement).outlineStyle !== 'none',
    allImagesHaveAlt: [...document.querySelectorAll('.biz-discover img')].every((image) => image.hasAttribute('alt')),
    allControlsNamed: [...document.querySelectorAll('.biz-discover a, .biz-discover button')]
      .every((element) => Boolean(element.getAttribute('aria-label') || element.innerText.trim())),
  }), setupFocused);
  assert(report.accessibility.setupActionKeyboardReachable && report.accessibility.visibleFocusRing && report.accessibility.allImagesHaveAlt && report.accessibility.allControlsNamed, 'Discover keyboard or accessible naming check failed');
  await keyboardPage.close();

  const setupTogglePage = await browser.newPage();
  await setupTogglePage.setViewport({ width: 1440, height: 1000 });
  await setupTogglePage.goto(`${BASE}/business/discover`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await setupTogglePage.waitForSelector('.biz-setup-fab[type="button"]', { timeout: 30_000 });
  const originalPath = await setupTogglePage.evaluate(() => location.pathname);
  await setupTogglePage.click('.biz-setup-fab');
  await setupTogglePage.waitForSelector('.biz-setup-overlay-panel[role="dialog"]', { timeout: 15_000 });
  await setupTogglePage.evaluate(() => [...document.querySelectorAll('.biz-studio-type')].find((button) => button.textContent.includes('Custom'))?.click());
  await setupTogglePage.waitForSelector('#biz-custom-type-name', { timeout: 5_000 });
  report.customBusinessType = await setupTogglePage.evaluate(() => ({
    fieldVisible: Boolean(document.querySelector('#biz-custom-type-name')),
    imageSlotVisible: Boolean(document.querySelector('.biz-studio-custom-type-image img')),
  }));
  assert(report.customBusinessType.fieldVisible && report.customBusinessType.imageSlotVisible, 'Custom business type name or image slot is missing');
  await setupTogglePage.evaluate(() => [...document.querySelectorAll('.biz-studio-type')].find((button) => button.textContent.includes('Retail shop'))?.click());
  const clickContinue = () => setupTogglePage.evaluate(() => [...document.querySelectorAll('.biz-setup-overlay-content .biz-studio-controls button')].find((button) => button.textContent.includes('Continue'))?.click());
  await clickContinue();
  await clickContinue();
  await setupTogglePage.waitForFunction(() => document.querySelectorAll('.biz-studio-category-toggle').length > 0, { timeout: 30_000 });
  report.setupCategoryDisclosure = await setupTogglePage.evaluate(() => {
    const toggle = document.querySelector('.biz-studio-category-toggle');
    const category = toggle?.closest('.biz-studio-category');
    return {
      initiallyHidden: toggle?.getAttribute('aria-expanded') === 'false' && !category?.querySelector('ul'),
      arrowInitiallyDown: !toggle?.querySelector('.biz-studio-category-arrow')?.classList.contains('is-open'),
    };
  });
  await setupTogglePage.click('.biz-studio-category-toggle');
  await setupTogglePage.waitForFunction(() => document.querySelector('.biz-studio-category-toggle')?.getAttribute('aria-expanded') === 'true', { timeout: 5_000 });
  report.setupCategoryDisclosure.opensOnTap = await setupTogglePage.evaluate(() => Boolean(document.querySelector('.biz-studio-category ul')) && document.querySelector('.biz-studio-category-arrow')?.classList.contains('is-open'));
  await setupTogglePage.click('.biz-studio-category-toggle');
  await setupTogglePage.waitForFunction(() => document.querySelector('.biz-studio-category-toggle')?.getAttribute('aria-expanded') === 'false', { timeout: 5_000 });
  report.setupCategoryDisclosure.closesOnTap = await setupTogglePage.evaluate(() => !document.querySelector('.biz-studio-category ul') && !document.querySelector('.biz-studio-category-arrow')?.classList.contains('is-open'));
  assert(report.setupCategoryDisclosure.initiallyHidden && report.setupCategoryDisclosure.arrowInitiallyDown && report.setupCategoryDisclosure.opensOnTap && report.setupCategoryDisclosure.closesOnTap, 'Setup categories must start hidden and toggle with a reversing arrow');
  report.setupOverlay = await setupTogglePage.evaluate((path) => ({
    stayedOnCurrentPage: location.pathname === path,
    modalShown: Boolean(document.querySelector('.biz-setup-overlay-panel[aria-modal="true"]')),
    noBusinessTypeExplanations: document.querySelectorAll('.biz-studio-type-blurb, .biz-studio-main .biz-lead').length === 0,
  }), originalPath);
  await setupTogglePage.click('.biz-setup-fab');
  await setupTogglePage.waitForSelector('.biz-setup-overlay', { hidden: true, timeout: 5_000 });
  report.setupOverlay.closedByRetoggle = true;
  await setupTogglePage.click('.biz-setup-fab');
  await setupTogglePage.waitForSelector('.biz-setup-overlay', { timeout: 15_000 });
  await setupTogglePage.keyboard.press('Escape');
  await setupTogglePage.waitForSelector('.biz-setup-overlay', { hidden: true, timeout: 5_000 });
  report.setupOverlay.closedByEscape = true;
  assert(report.setupOverlay.stayedOnCurrentPage && report.setupOverlay.modalShown && report.setupOverlay.noBusinessTypeExplanations && report.setupOverlay.closedByRetoggle && report.setupOverlay.closedByEscape, 'Build Your Setup overlay toggle or clean interface failed');
  await setupTogglePage.close();

  report.destinationVisits = [];
  for (const destination of report.destinations) {
    const journey = await browser.newPage();
    await journey.setViewport({ width: 1440, height: 1000 });
    await journey.goto(`${BASE}/business/discover`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await journey.waitForSelector(`.biz-discover-shortcuts a[href="${destination.href}"]`, { timeout: 30_000 });
    await journey.evaluate((href) => document.querySelector(`.biz-discover-shortcuts a[href="${href}"]`)?.click(), destination.href);
    await journey.waitForFunction((href) => location.hash === href && Boolean(document.querySelector(href)), {}, destination.href);
    report.destinationVisits.push({ href: destination.href, opened: await journey.evaluate((href) => location.hash === href && Boolean(document.querySelector(href)), destination.href) });
    await journey.close();
  }
  assert(report.destinationVisits.length === 3 && report.destinationVisits.every((visit) => visit.opened), 'One or more Discover jump links did not reach their in-page section');

  const slideshowCheck = await browser.newPage();
  await slideshowCheck.setViewport({ width: 1440, height: 1000 });
  await slideshowCheck.goto(`${BASE}/business/discover`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await slideshowCheck.waitForFunction(() => document.querySelectorAll('#discover-businesses .biz-discover-name-list button').length === 10, { timeout: 30_000 });
  await slideshowCheck.$$eval('#discover-businesses .biz-discover-name-list button', (buttons) => buttons[9]?.click());
  await slideshowCheck.waitForFunction(() => document.querySelector('#discover-businesses .biz-discover-showcase-caption strong')?.textContent === 'Companies');
  report.businessSlideshow = await slideshowCheck.evaluate(() => ({
    businessCount: document.querySelectorAll('#discover-businesses .biz-discover-name-list button').length,
    imageEditorKey: document.querySelector('#discover-businesses .biz-discover-showcase-photo')?.getAttribute('data-site-element'),
    companiesSelected: document.querySelector('#discover-businesses .biz-discover-name-list button[aria-pressed="true"] strong')?.textContent,
    stillOnDiscover: location.pathname === '/business/discover',
  }));
  await slideshowCheck.waitForFunction(() => document.querySelector('#discover-businesses .biz-discover-showcase-caption strong')?.textContent !== 'Companies', { timeout: 2_500 });
  report.businessSlideshow.advancesAutomatically = true;
  await slideshowCheck.waitForFunction(() => document.querySelectorAll('#discover-businesses .biz-discover-showcase-frame').length >= 2, { timeout: 3_000 });
  report.businessSlideshow.crossfadesWithoutBlank = await slideshowCheck.evaluate(() => document.querySelectorAll('#discover-businesses .biz-discover-showcase-frame').length >= 2);
  await slideshowCheck.click('.biz-discover-products-toggle');
  await slideshowCheck.waitForFunction(() => document.querySelectorAll('.biz-discover-product-photo-card').length > 8, { timeout: 30_000 });
  report.solutionsOldFormat = await slideshowCheck.evaluate(() => ({
    categories: document.querySelectorAll('#discover-solutions .biz-discover-name-list button').length,
    productsExpanded: document.querySelectorAll('.biz-discover-product-photo-card').length,
    visibleNames: document.querySelectorAll('.biz-discover-product-photo-caption strong').length,
    visiblePrices: [...document.querySelectorAll('.biz-discover-product-photo-caption > span')].filter((price) => price.textContent.trim()).length,
    expanded: document.querySelector('.biz-discover-products-toggle')?.getAttribute('aria-expanded'),
    photoOnlyGrid: Boolean(document.querySelector('.biz-discover-products--photo-grid')) && document.querySelectorAll('.biz-discover-product-photo-card h4, .biz-discover-product-photo-card p').length === 0,
    productLinks: [...document.querySelectorAll('.biz-discover-product-photo-card')].every((card) => card.getAttribute('href')?.startsWith('/business/products/')),
    firstProductHref: document.querySelector('.biz-discover-product-photo-card')?.getAttribute('href'),
  }));
  report.buildYourSetupAnimation = await slideshowCheck.$eval('.biz-setup-fab', (element) => getComputedStyle(element).animationName.includes('biz-setup-fab-glow'));
  assert(report.businessSlideshow.businessCount === 10 && report.businessSlideshow.companiesSelected === 'Companies' && report.businessSlideshow.stillOnDiscover && report.businessSlideshow.advancesAutomatically && report.businessSlideshow.crossfadesWithoutBlank, 'Business list or seamless two-second slideshow did not work');
  assert(report.solutionsOldFormat.categories > 0 && report.solutionsOldFormat.productsExpanded === 45 && report.solutionsOldFormat.visibleNames === 45 && report.solutionsOldFormat.visiblePrices === 45 && report.solutionsOldFormat.expanded === 'true' && report.solutionsOldFormat.photoOnlyGrid && report.solutionsOldFormat.productLinks && report.solutionsOldFormat.firstProductHref?.startsWith('/business/products/'), 'Show all did not open the photo-only grid with product links');
  assert(report.buildYourSetupAnimation, 'Build Your Setup action is missing its lively animation');
  await slideshowCheck.close();

  assert(report.errors.length === 0, `Browser errors: ${report.errors.join('; ')}`);
  fs.writeFileSync(path.join(OUTPUT, 'visual-check.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
