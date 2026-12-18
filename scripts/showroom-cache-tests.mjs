/**
 * Showroom engine-cache lifecycle tests.
 *
 * This exercises the real built manifest and the real service-worker source. The
 * browser Cache API is represented by a persistent in-memory implementation so we
 * can deterministically simulate reloads, offline mode, broken responses, quotas and
 * worker activation without relying on a headless browser installation.
 *
 * Run after `npm run build`: node scripts/showroom-cache-tests.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { TextEncoder } from 'node:util';
import { fileURLToPath } from 'node:url';

const ROOT = process.cwd();
const ORIGIN = 'https://showroom.test';
const manifestPath = path.join(ROOT, 'dist/showroom/showroom-manifest.json');
const swPath = path.join(ROOT, 'public/sw.js');
if (!fs.existsSync(manifestPath)) {
  console.error('Missing built showroom manifest. Run npm run build first.');
  process.exit(2);
}
const builtManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const source = fs.readFileSync(swPath, 'utf8');
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const assetBytes = (url) => {
  const pathname = new URL(url, ORIGIN).pathname;
  const local = pathname.startsWith('/showroom/')
    ? path.join(ROOT, 'dist', pathname.slice(1))
    : path.join(ROOT, 'public', pathname.slice(1));
  return fs.readFileSync(local);
};
const sha256 = async (bytes) => Buffer.from(await webcrypto.subtle.digest('SHA-256', bytes)).toString('hex');
const versionFor = async (assets) => (await sha256(new TextEncoder().encode(
  assets.slice().sort((a, b) => a.url.localeCompare(b.url)).map((asset) => `${asset.url}:${asset.sha256}`).join('\n'),
))).slice(0, 24);

/* Verify that the shipped manifest covers the emitted graph, not a hand-written list. */
const emittedJs = new Set();
const visitChunk = (file) => {
  if (emittedJs.has(file)) return;
  emittedJs.add(file);
  const chunk = fs.readFileSync(path.join(ROOT, 'dist/showroom', file), 'utf8');
  const imports = /(?:\bfrom\s*|\bimport\s*\()\s*["']([^"']+\.js)["']/g;
  for (const match of chunk.matchAll(imports)) {
    const dependency = new URL(match[1], `file://${path.join(ROOT, 'dist/showroom', file)}`);
    const target = decodeURIComponent(dependency.pathname);
    const relative = path.relative(path.join(ROOT, 'dist/showroom'), target);
    if (!relative.startsWith('..') && fs.existsSync(target)) visitChunk(relative);
  }
};
visitChunk('showroom.js');
const manifestUrls = new Set(builtManifest.assets.map((asset) => asset.url));
check('the built manifest has a content-derived version',
  /^[a-f0-9]{24}$/.test(builtManifest.version)
    && await versionFor(builtManifest.assets) === builtManifest.version, builtManifest.version);
check('every emitted static and lazy showroom JS chunk is in the manifest',
  [...emittedJs].every((file) => manifestUrls.has(`/showroom/${file}`)), [...emittedJs].join(', '));
check('the stylesheet and all three Draco decoder assets are in the manifest',
  ['/showroom/showroom.css', '/draco/draco_wasm_wrapper.js', '/draco/draco_decoder.wasm', '/draco/draco_decoder.js']
    .every((url) => manifestUrls.has(url)));
check('product model GLBs are not part of engine preloading',
  builtManifest.assets.every((asset) => !/\.glb$/i.test(asset.url)));
let emittedAssetsValid = true;
for (const asset of builtManifest.assets) {
  const bytes = assetBytes(asset.url);
  if (bytes.byteLength !== asset.size || await sha256(bytes) !== asset.sha256) emittedAssetsValid = false;
}
check('every manifest size and SHA-256 matches the actual built or public file', emittedAssetsValid);

/* Small CacheStorage implementation with the same relevant semantics as browsers. */
const keyOf = (request) => {
  const value = typeof request === 'string' ? request : request.url;
  const url = new URL(value, ORIGIN);
  return `${url.origin}${url.pathname}${url.search}`;
};
class MemoryCache {
  constructor(name, state) { this.name = name; this.state = state; }
  async match(request) { const hit = this.state.get(keyOf(request)); return hit ? hit.clone() : undefined; }
  async put(request, response) {
    if (this.state.failCache === this.name) {
      const error = new Error('Storage quota exceeded');
      error.name = 'QuotaExceededError';
      throw error;
    }
    this.state.set(keyOf(request), response.clone());
  }
  async delete(request) { return this.state.delete(keyOf(request)); }
  async keys() { return [...this.state.keys()].map((url) => new Request(url)); }
  async addAll(requests) {
    for (const request of requests) {
      const response = await this.state.fetch(new Request(new URL(request, ORIGIN)));
      if (!response.ok) throw new Error(`addAll ${response.status}`);
      await this.put(request, response);
    }
  }
}
class MemoryCaches {
  constructor() { this.caches = new Map(); this.failCache = null; }
  async open(name) {
    if (!this.caches.has(name)) this.caches.set(name, new Map());
    const cache = new MemoryCache(name, this.caches.get(name));
    cache.state.failCache = this.failCache;
    return cache;
  }
  async keys() { return [...this.caches.keys()]; }
  async delete(name) { return this.caches.delete(name); }
  async match(request) {
    for (const name of this.caches.keys()) {
      const hit = await (await this.open(name)).match(request);
      if (hit) return hit;
    }
    return undefined;
  }
}

const createEnvironment = ({ caches = new MemoryCaches(), manifest = builtManifest, assets = null } = {}) => {
  const listeners = new Map();
  const calls = { manifest: 0, assets: new Map() };
  let offline = false;
  let failedUrl = null;
  let corruptedUrl = null;
  let openShowroom = false;
  const servedAssets = new Map(builtManifest.assets.map((asset) => [asset.url, assetBytes(asset.url)]));
  if (assets) for (const [url, bytes] of assets) servedAssets.set(url, bytes);
  const fetchImpl = async (requestLike) => {
    const request = requestLike instanceof Request ? requestLike : new Request(new URL(String(requestLike), ORIGIN));
    const url = new URL(request.url);
    if (url.pathname === '/showroom/showroom-manifest.json') {
      calls.manifest += 1;
      if (offline || failedUrl === url.pathname) throw new TypeError('network unavailable');
      return new Response(JSON.stringify(manifest), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    calls.assets.set(url.pathname, (calls.assets.get(url.pathname) ?? 0) + 1);
    if (offline || failedUrl === url.pathname) throw new TypeError('network unavailable');
    let bytes = servedAssets.get(url.pathname);
    if (!bytes) return new Response('not found', { status: 404 });
    if (corruptedUrl === url.pathname) bytes = Buffer.concat([Buffer.from(bytes), Buffer.from('corrupt')]);
    const type = url.pathname.endsWith('.css') ? 'text/css'
      : url.pathname.endsWith('.wasm') ? 'application/wasm'
        : url.pathname.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
    return new Response(bytes, { status: 200, headers: { 'Content-Type': type } });
  };
  caches.fetch = fetchImpl;
  const self = {
    location: { origin: ORIGIN },
    navigator: { storage: { estimate: async () => ({ quota: 100_000_000, usage: 0 }) } },
    clients: {
      matchAll: async () => openShowroom ? [{ url: `${ORIGIN}/business/showroom` }] : [],
      claim: async () => undefined,
    },
    registration: { showNotification: async () => undefined },
    addEventListener: (type, handler) => {
      const group = listeners.get(type) ?? [];
      group.push(handler);
      listeners.set(type, group);
    },
    skipWaiting: async () => undefined,
  };
  const context = vm.createContext({
    self, caches, fetch: fetchImpl, Request, Response, URL, URLSearchParams,
    crypto: webcrypto, TextEncoder, Blob, setTimeout, clearTimeout, console,
    Promise, Map, Set, Number, String, Array, Object, RegExp, Error, TypeError,
  });
  vm.runInContext(source, context, { filename: 'public/sw.js' });
  const call = async (type, event) => {
    const handler = (listeners.get(type) ?? []).find((candidate) => candidate);
    if (!handler) throw new Error(`No ${type} service-worker handler`);
    handler(event);
    if (event.waitPromise) await event.waitPromise;
    return event.respondPromise ? await event.respondPromise : undefined;
  };
  const message = async (data) => {
    let reply;
    const event = {
      data,
      ports: [{ postMessage: (value) => { reply = value; } }],
      source: { postMessage: (value) => { reply = value; } },
      waitUntil(promise) { this.waitPromise = promise; },
    };
    await call('message', event);
    return reply;
  };
  const fetchAsset = async (assetPath) => {
    const request = new Request(`${ORIGIN}${assetPath}`);
    const event = {
      request,
      waitUntil(promise) { this.waitPromise = promise; },
      respondWith(promise) { this.respondPromise = promise; },
    };
    const response = await call('fetch', event);
    if (event.waitPromise) await event.waitPromise;
    return response;
  };
  return {
    caches, calls, message, fetchAsset,
    setOffline(value) { offline = value; },
    failAt(value) { failedUrl = value; },
    corruptAt(value) { corruptedUrl = value; },
    setManifest(value, valueAssets) { manifest = value; if (valueAssets) for (const [url, bytes] of valueAssets) servedAssets.set(url, bytes); },
    setShowroomOpen(value) { openShowroom = value; },
    async activate() {
      const event = { waitUntil(promise) { this.waitPromise = promise; } };
      await call('activate', event);
    },
  };
};

const attempt = async (env, label = 'the request') => {
  const result = await env.message({ type: 'showroom-precache', saveData: false, effectiveType: '4g', downlink: 10 });
  return { ...result, label };
};
const allCached = async (cache, paths) => {
  for (const assetPath of paths) if (!await cache.match(assetPath)) return false;
  return true;
};

/* First visit: manifest assets are verified and committed as one complete version. */
const sharedCaches = new MemoryCaches();
const first = createEnvironment({ caches: sharedCaches });
const firstResult = await attempt(first);
check('a first online visit saves a complete compatible build',
  firstResult.status === 'cached' && firstResult.version === builtManifest.version,
  JSON.stringify(firstResult));
const firstStatus = await first.message({ type: 'showroom-status' });
check('the build is ready only after every required asset is in its version cache',
  firstStatus.ready && firstStatus.assetCount === builtManifest.assets.length,
  JSON.stringify(firstStatus));
const activeCacheName = `code-rx-showroom-build-${builtManifest.version}`;
const activeCache = await sharedCaches.open(activeCacheName);
check('the actual lazy-loaded parser and the CSS are cached with the entry',
  Boolean(await activeCache.match('/showroom/showroom.js'))
    && Boolean(await activeCache.match('/showroom/showroom.css'))
    && await allCached(activeCache, [...emittedJs].map((file) => `/showroom/${file}`)));
check('all decoder assets are present, with no model GLBs downloaded',
  await allCached(activeCache, ['/draco/draco_wasm_wrapper.js', '/draco/draco_decoder.wasm', '/draco/draco_decoder.js'])
    && ![...first.calls.assets.keys()].some((url) => url.endsWith('.glb')));

/* Reopening in a fresh worker context demonstrates CacheStorage persistence. */
const reopened = createEnvironment({ caches: sharedCaches });
const beforeReopen = new Map(reopened.calls.assets);
const reopenStatus = await reopened.message({ type: 'showroom-status' });
reopened.setOffline(true);
let offlineAssetsWorked = true;
for (const asset of builtManifest.assets) {
  const response = await reopened.fetchAsset(asset.url);
  if (!response?.ok || (await response.arrayBuffer()).byteLength !== asset.size) offlineAssetsWorked = false;
}
check('a second worker instance reuses the saved build after an offline reopen',
  reopenStatus.ready && offlineAssetsWorked && reopened.calls.assets.size === 0,
  JSON.stringify(reopenStatus));
const unchanged = await reopened.message({ type: 'showroom-precache', saveData: false, effectiveType: '4g' });
check('reopening the same release does not download the engine again while offline',
  unchanged.status === 'cached-network-unavailable' && unchanged.version === builtManifest.version);

/* First visit offline and reduced-data policy. */
const firstOffline = createEnvironment({ caches: new MemoryCaches() });
firstOffline.setOffline(true);
const noCacheResult = await attempt(firstOffline);
const noCacheStatus = await firstOffline.message({ type: 'showroom-status' });
check('a first offline visit is not falsely marked as cached',
  noCacheResult.status === 'failed' && noCacheStatus.ready === false);
const reducedData = createEnvironment({ caches: new MemoryCaches() });
const reducedResult = await reducedData.message({ type: 'showroom-precache', saveData: true, effectiveType: '4g' });
check('Data Saver blocks the automatic full-engine download',
  reducedResult.status === 'skipped-reduced-data' && reducedData.calls.manifest === 0);

/* Failures leave no partial build and never replace the last known-good pointer. */
const changedAssets = builtManifest.assets.slice();
const fixtureUrl = '/showroom/chunk-update-fixture.js';
const fixtureBytes = Buffer.from('export const updateFixture = "v2";');
changedAssets.push({ url: fixtureUrl, sha256: await sha256(fixtureBytes), size: fixtureBytes.byteLength });
const v2 = { ...builtManifest, version: await versionFor(changedAssets), assets: changedAssets };
const brokenUpdate = createEnvironment({ caches: sharedCaches, manifest: v2, assets: new Map([[fixtureUrl, fixtureBytes]]) });
brokenUpdate.failAt('/draco/draco_decoder.js');
const failedUpdate = await attempt(brokenUpdate);
check('an interrupted update leaves the previous active build untouched',
  failedUpdate.status === 'failed'
    && (await brokenUpdate.message({ type: 'showroom-status' })).version === builtManifest.version
    && !(await sharedCaches.keys()).includes(`code-rx-showroom-build-${v2.version}`),
  JSON.stringify(failedUpdate));

/* The next complete update changes active pointer but retains old code for live tabs. */
const updateLive = createEnvironment({ caches: sharedCaches, manifest: v2, assets: new Map([[fixtureUrl, fixtureBytes]]) });
updateLive.setShowroomOpen(true);
const updated = await attempt(updateLive);
const v1StillPresent = (await sharedCaches.keys()).includes(activeCacheName);
check('a complete newer build becomes active without deleting a build used by an open showroom',
  updated.status === 'updated' && updated.version === v2.version && v1StillPresent,
  JSON.stringify({ updated, previousBuildRetained: v1StillPresent }));

/* Integrity failure and quota failure cannot commit a staging cache. */
const badAssetUrl = '/showroom/chunk-corrupt-fixture.js';
const badBytes = Buffer.from('export const corrupt = true;');
const badAssets = [...changedAssets, { url: badAssetUrl, sha256: await sha256(badBytes), size: badBytes.byteLength }];
const v3Bad = { ...v2, version: await versionFor(badAssets), assets: badAssets };
const integrityFail = createEnvironment({
  caches: sharedCaches,
  manifest: v3Bad,
  assets: new Map([[fixtureUrl, fixtureBytes], [badAssetUrl, badBytes]]),
});
integrityFail.corruptAt(badAssetUrl);
const badResult = await attempt(integrityFail);
check('a corrupt lazy chunk fails integrity validation and leaves v2 active',
  badResult.status === 'failed' && badResult.reason === 'integrity'
    && (await integrityFail.message({ type: 'showroom-status' })).version === v2.version,
  JSON.stringify(badResult));

const quotaBytes = Buffer.from('export const quota = true;');
const quotaAssets = [...changedAssets, { url: '/showroom/chunk-quota-fixture.js', sha256: await sha256(quotaBytes), size: quotaBytes.byteLength }];
const v3 = { ...v2, version: await versionFor(quotaAssets), assets: quotaAssets };
const quotaEnv = createEnvironment({
  caches: sharedCaches,
  manifest: v3,
  assets: new Map([[fixtureUrl, fixtureBytes], ['/showroom/chunk-quota-fixture.js', quotaBytes]]),
});
sharedCaches.failCache = `code-rx-showroom-build-${v3.version}`;
const quotaResult = await attempt(quotaEnv);
sharedCaches.failCache = null;
check('a Cache API quota failure is reported and keeps the existing active version',
  quotaResult.status === 'failed' && quotaResult.reason === 'quota'
    && (await quotaEnv.message({ type: 'showroom-status' })).version === v2.version,
  JSON.stringify(quotaResult));

/* Build cleanup runs only with no open showroom, preserves the previous release and never model data. */
const modelCache = await sharedCaches.open('code-rx-showroom-models');
await modelCache.put(`${ORIGIN}/api/business/products/models/saved.glb?v=0123456789ab`, new Response('saved-model'));
const cleanAssets = [...changedAssets, { url: '/showroom/chunk-v3-fixture.js', sha256: await sha256(Buffer.from('v3')), size: 2 }];
const v3Good = { ...v2, version: await versionFor(cleanAssets), assets: cleanAssets };
const cleanEnv = createEnvironment({
  caches: sharedCaches,
  manifest: v3Good,
  assets: new Map([[fixtureUrl, fixtureBytes], ['/showroom/chunk-v3-fixture.js', Buffer.from('v3')]]),
});
const cleaned = await attempt(cleanEnv);
const namesAfterClean = await sharedCaches.keys();
check('obsolete engine builds are pruned only after no showroom client is using them',
  cleaned.status === 'updated'
    && namesAfterClean.includes(`code-rx-showroom-build-${v3Good.version}`)
    && namesAfterClean.includes(`code-rx-showroom-build-${v2.version}`)
    && !namesAfterClean.includes(activeCacheName));
await cleanEnv.activate();
const savedModelsRemain = await (await sharedCaches.open('code-rx-showroom-models')).match(
  `${ORIGIN}/api/business/products/models/saved.glb?v=0123456789ab`,
);
check('service-worker activation preserves the customer-saved model cache', Boolean(savedModelsRemain));

/* Invalid MIME/HTML and hash mismatch are not cached; verify no ready pointer is written. */
const invalidCache = new MemoryCaches();
const invalidEnv = createEnvironment({ caches: invalidCache });
invalidEnv.corruptAt(builtManifest.assets[0].url);
const invalidResult = await attempt(invalidEnv);
check('invalid or truncated assets never become an active build',
  invalidResult.status === 'failed' && (await invalidEnv.message({ type: 'showroom-status' })).ready === false);

/* Explicit capability fallback when Service Worker/Cache APIs are unavailable. */
check('the app guards service-worker registration and falls back to normal network import',
  /"serviceWorker" in navigator/.test(fs.readFileSync(path.join(ROOT, 'src/main.tsx'), 'utf8'))
    && /if \(!\('serviceWorker' in navigator\)\) return null/.test(fs.readFileSync(path.join(ROOT, 'src/components/Business/BusinessShowroom.tsx'), 'utf8')));

const failures = results.filter((result) => !result.ok);
console.log(`\nSHOWROOM CACHE TESTS: ${results.length - failures.length} passed, ${failures.length} failed`);
if (failures.length) {
  for (const failure of failures) console.log(`  FAILED: ${failure.name}`);
  process.exitCode = 1;
}
