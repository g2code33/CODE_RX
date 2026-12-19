#!/usr/bin/env node
/**
 * Capture the six-scene homepage at the approved viewport sizes using the
 * supplied PHANTOM API snapshot. Product media requests intentionally return
 * 404 in this local visual harness because the user supplied API JSON, not the
 * image/GLB bytes. The page must show its explicit media-fetch failure state.
 *
 * Requires puppeteer-core and Chromium from the workspace browser setup:
 *   NODE_PATH=/tmp/pptr/node_modules LD_LIBRARY_PATH=/tmp/al2023/lib \
 *     CODE_RX_PREVIEW=http://127.0.0.1:8884 node scripts/business-home-visual-check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const BASE = (process.env.CODE_RX_PREVIEW || 'http://127.0.0.1:8884').replace(/\/$/, '');
const OUTPUT = path.resolve('docs/business-solutions/homepage-redesign-evidence');
const INVENTORY = path.resolve('coderx-live-inventor');
const snapshots = new Map([
  ['/api/business/categories', 'categories.json'],
  ['/api/business/products', 'products.json'],
  ['/api/business/products/gallery', 'products-gallery.json'],
  ['/api/business/products/models', 'products-models.json'],
]);
const viewportSet = [
  [360, 800], [390, 844], [430, 932], [768, 1024], [1024, 768], [1440, 1000], [1920, 1080],
];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

fs.mkdirSync(OUTPUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: process.env.CHROMIUM_PATH || '/tmp/chromium',
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});
const report = { base: BASE, mediaBytesAvailable: false, viewports: [], sceneShots: [], reducedMotion: null };

const setupPage = async (viewport, reducedMotion = false) => {
  const page = await browser.newPage();
  await page.setViewport({ width: viewport[0], height: viewport[1], deviceScaleFactor: 1 });
  await page.setBypassServiceWorker(true);
  if (reducedMotion) await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  page.on('request', async (request) => {
    const url = new URL(request.url());
    const route = url.pathname;
    if (snapshots.has(route) && url.searchParams.get('for') === 'public') {
      const filename = snapshots.get(route);
      const snapshot = JSON.parse(fs.readFileSync(path.join(INVENTORY, filename), 'utf8'));
      if (route === '/api/business/products') {
        const limit = Math.min(Number(url.searchParams.get('limit') || 200), 200);
        const offset = Number(url.searchParams.get('offset') || 0);
        snapshot.data = snapshot.data.slice(offset, offset + limit);
      }
      return request.respond({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot),
      });
    }
    if (/^\/api\/business\/products\/photos\//.test(url.pathname)) {
      return request.respond({ status: 404, contentType: 'application/json', body: '{"success":false,"error":"Media bytes are not present in the supplied snapshot."}' });
    }
    return request.continue();
  });
  await page.setRequestInterception(true);
  await page.goto(`${BASE}/business`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForSelector('.crx-story-scene', { timeout: 30_000 });
  await page.waitForFunction(() => document.querySelectorAll('.crx-story-scene').length === 6, { timeout: 30_000 });
  await wait(1200);
  // The local shell can retain its boot overlay when its unrelated site-state
  // API is absent. Only remove it after confirming the requested homepage rendered.
  await page.evaluate(() => document.getElementById('boot-splash')?.remove());
  return page;
};

try {
  for (const viewport of viewportSet) {
    const page = await setupPage(viewport);
    const [width, height] = viewport;
    const metrics = await page.evaluate(() => {
      const root = document.documentElement;
      const body = document.body;
      const scenes = [...document.querySelectorAll('.crx-story-scene')];
      return {
        title: document.querySelector('h1')?.textContent?.trim() || '',
        scenes: scenes.length,
        ids: scenes.map((scene) => scene.id),
        viewportWidth: innerWidth,
        documentWidth: Math.max(root.scrollWidth, body.scrollWidth),
        horizontalOverflow: Math.max(root.scrollWidth, body.scrollWidth) > innerWidth + 1,
        sceneBounds: scenes.map((scene) => ({ id: scene.id, top: Math.round(scene.getBoundingClientRect().top + scrollY), height: Math.round(scene.getBoundingClientRect().height) })),
        failedMediaStates: document.querySelectorAll('.crx-story-image-empty').length,
        imageElements: document.querySelectorAll('.crx-story-image img').length,
      };
    });
    const pathName = `homepage-${width}x${height}-full.png`;
    await page.screenshot({ path: path.join(OUTPUT, pathName), fullPage: true, animations: 'disabled' });
    report.viewports.push({ ...metrics, width, height, screenshot: pathName });
    await page.close();
  }

  // Individual full-width scene captures at desktop, tablet and phone sizes;
  // these complement the seven full-page viewport captures.
  for (const [label, viewport] of [['desktop', [1440, 1000]], ['tablet', [768, 1024]], ['mobile', [390, 844]]]) {
    const page = await setupPage(viewport);
    for (const sceneId of ['ecosystem', 'featured-products', 'software', 'business-environments', 'showroom-preview', 'closing']) {
      const scene = await page.$(`#${sceneId}`);
      if (!scene) throw new Error(`Missing scene #${sceneId}`);
      const filename = `scene-${label}-${sceneId}.png`;
      await page.evaluate((id) => {
        const target = document.getElementById(id);
        const navHeight = document.querySelector('.biz-nav')?.getBoundingClientRect().height || 0;
        if (target) window.scrollTo(0, Math.max(0, target.getBoundingClientRect().top + window.scrollY - navHeight));
      }, sceneId);
      await wait(250);
      await page.screenshot({ path: path.join(OUTPUT, filename), animations: 'disabled' });
      report.sceneShots.push({ viewport: label, scene: sceneId, screenshot: filename });
    }
    await page.close();
  }

  const keyboardPage = await setupPage([1440, 1000]);
  let quoteLinkReached = false;
  for (let tab = 0; tab < 80; tab += 1) {
    await keyboardPage.keyboard.press('Tab');
    const reached = await keyboardPage.evaluate(() => {
      const active = document.activeElement;
      return active instanceof HTMLAnchorElement
        && active.getAttribute('href') === '/business/quotations#request';
    });
    if (reached) { quoteLinkReached = true; break; }
  }
  report.keyboard = await keyboardPage.evaluate((quoteLinkReached) => {
    const active = document.activeElement;
    const style = active ? getComputedStyle(active) : null;
    return {
      quoteLinkReached,
      activeElement: active?.tagName || null,
      focusedLabel: active?.textContent?.trim() || '',
      visibleFocusRing: Boolean(style && style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2),
    };
  }, quoteLinkReached);
  await keyboardPage.close();

  const reducedPage = await setupPage([390, 844], true);
  report.reducedMotion = await reducedPage.evaluate(() => ({
    scenes: document.querySelectorAll('.crx-story-scene').length,
    headlineVisible: Boolean(document.querySelector('.biz h1')?.getClientRects().length),
    quoteLinkVisible: Boolean(document.querySelector('#closing a[href="/business/quotations#request"]')?.getClientRects().length),
    scrollAnimations: getComputedStyle(document.querySelector('.crx-story-opening')).animationName,
  }));
  await reducedPage.close();

  fs.writeFileSync(path.join(OUTPUT, 'visual-check.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
