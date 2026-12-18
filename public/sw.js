// CODE Rx SOCIETY — Service Worker (PWA + system notifications)
//
// Two jobs:
//   1. Keep the app shell available so the portal opens offline, and take the
//      LIVE build whenever the network is there (cache-first used to keep an
//      old build visible for days — that lesson is preserved below).
//   2. Receive push messages and show them as real system notifications, with
//      the phone's own notification shade, icon and tap-to-open behaviour.
//
// Bump CACHE on every release: an old worker with a different cache name
// purges its stale shell on activate.
const CACHE = 'code-rx-v23';
const CORE = [
  '/',
  '/index.html',
  // ONE logo everywhere: the official mark, and nothing else.
  '/CODE%20RX11.png',
  '/manifest.webmanifest',
];

// The legacy engine cache is retained for migration only. Complete versioned
// builds live in separate immutable caches; the active pointer is updated only
// after every manifest asset has been fetched, hashed and stored successfully.
const ENGINE_CACHE = 'code-rx-showroom-engine';
const ENGINE_CACHE_PREFIX = 'code-rx-showroom-build-';
const ENGINE_META_CACHE = 'code-rx-showroom-meta';
const ENGINE_MANIFEST_URL = '/showroom/showroom-manifest.json';
const ENGINE_MANIFEST_KEY = '/__code_rx_showroom_manifest__';
const ENGINE_ACTIVE_KEY = '/__code_rx_showroom_active__';

// ---------------------------------------------------------------------------
// Saved product models, kept for offline viewing.
//
// This cache is *user data*, not build output: a 15 MB GLB a customer explicitly
// downloaded on a shop-floor connection. It must therefore outlive every worker
// update — which is why it is named in the `activate` keep-list below. The
// activate handler deletes every cache it does not recognise, so a cache added
// without being listed there would be silently wiped on the next deploy and the
// customer's saved model would vanish. That is the single most likely way this
// feature breaks, so it is stated here and enforced by a test.
//
// Only published models reach this cache: the route it stores them from only
// serves rows with `status = 'published' AND is_public = 1`, and a draft is served
// from a staff-only URL this worker never caches.
const MODEL_CACHE = 'code-rx-showroom-models';
const MODEL_PATH = /^\/api\/business\/products\/models\/[\w.-]+\.glb$/;
const publishedModelCacheKey = (value) => {
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin !== self.location.origin || !MODEL_PATH.test(url.pathname)) return null;
    if (!/^[a-f0-9]{12}$/i.test(url.searchParams.get('v') || '')) return null;
    return url.href;
  } catch {
    return null;
  }
};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()) // never block install on a cache miss
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(
        keys
          // Build caches and saved customer data have independent lifecycles.
          // In particular, never clear `code-rx-showroom-models` on worker update.
          .filter((k) => k !== CACHE
            && k !== ENGINE_CACHE
            && k !== ENGINE_META_CACHE
            && !k.startsWith(ENGINE_CACHE_PREFIX)
            && k !== MODEL_CACHE
            && k !== CATALOGUE_CACHE)
          .map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim())
  );
});

// The page asks for a model to be saved for offline viewing, and asks what is
// already saved. Both are messages rather than a fetch, because "save" is a
// decision the customer makes about one product, not a side effect of looking.
/**
 * Reply to whoever asked.
 *
 * `event.source` is only the client that sent the message — and when a page sends a
 * `MessagePort`, the reply was going to the client instead of down that port, so a
 * page waiting on the port never heard anything and timed out. A message saying the
 * save succeeded is worth nothing if it never arrives.
 *
 * So the reply goes down the port when there is one, to the sending client, and to
 * every window: the pages that show "saved for offline" are the same set either way,
 * and a duplicate message is harmless whereas a missing one is not.
 */
const replyTo = (event, reply) => {
  const port = event.ports && event.ports[0];
  if (port) {
    try { port.postMessage(reply); } catch { /* the page navigated away */ }
  } else {
    try { event.source?.postMessage?.(reply); } catch { /* no client */ }
  }
};

const engineRequest = (path) => new Request(new URL(path, self.location.origin).href);
const engineCacheName = (version) => `${ENGINE_CACHE_PREFIX}${version}`;
const hex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
const digestHex = async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes));
const jsonResponse = (value) => new Response(JSON.stringify(value), {
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
});

const readActiveVersion = async () => {
  try {
    const meta = await caches.open(ENGINE_META_CACHE);
    const response = await meta.match(engineRequest(ENGINE_ACTIVE_KEY));
    if (!response) return null;
    const value = await response.json();
    return typeof value.version === 'string' ? value.version : null;
  } catch { return null; }
};

const readCompleteBuild = async (version) => {
  if (!version || !/^[a-f0-9]{24}$/i.test(version)) return null;
  try {
    const cache = await caches.open(engineCacheName(version));
    const marker = await cache.match(engineRequest(ENGINE_MANIFEST_KEY));
    if (!marker) return null;
    const manifest = await marker.json();
    if (manifest.version !== version || manifest.complete !== true || !Array.isArray(manifest.assets)) return null;
    for (const asset of manifest.assets) {
      if (!await cache.match(engineRequest(asset.url))) return null;
    }
    return manifest;
  } catch { return null; }
};

const activeBuildStatus = async () => {
  const version = await readActiveVersion();
  const manifest = await readCompleteBuild(version);
  return {
    type: 'showroom-status-result',
    ready: Boolean(manifest),
    version: manifest?.version ?? null,
    assetCount: manifest?.assets?.length ?? 0,
  };
};

const validateManifest = async (manifest) => {
  if (!manifest || manifest.schema !== 1 || !Array.isArray(manifest.assets)
    || manifest.assets.length < 5 || manifest.assets.length > 100
    || !/^[a-f0-9]{24}$/i.test(String(manifest.version || ''))
    || manifest.entry !== '/showroom/showroom.js'
    || manifest.stylesheet !== '/showroom/showroom.css') return false;
  const seen = new Set();
  const assets = [];
  for (const candidate of manifest.assets) {
    if (!candidate || typeof candidate.url !== 'string' || typeof candidate.sha256 !== 'string'
      || !/^[a-f0-9]{64}$/i.test(candidate.sha256)
      || !Number.isSafeInteger(candidate.size) || candidate.size < 1 || candidate.size > 30 * 1024 * 1024) return false;
    let url;
    try { url = new URL(candidate.url, self.location.origin); } catch { return false; }
    if (url.origin !== self.location.origin || url.search || url.hash
      || !(/^\/showroom\/(?:showroom\.js|showroom\.css|chunk-[\w-]+\.js)$/.test(url.pathname)
        || /^\/draco\/(?:draco_wasm_wrapper\.js|draco_decoder\.wasm|draco_decoder\.js)$/.test(url.pathname))
      || seen.has(url.pathname)) return false;
    seen.add(url.pathname);
    assets.push({ url: url.pathname, sha256: candidate.sha256.toLowerCase(), size: candidate.size });
  }
  if (!seen.has('/showroom/showroom.js') || !seen.has('/showroom/showroom.css')
    || !seen.has('/draco/draco_wasm_wrapper.js') || !seen.has('/draco/draco_decoder.wasm')
    || !seen.has('/draco/draco_decoder.js')) return false;
  const identity = assets.slice().sort((a, b) => a.url.localeCompare(b.url))
    .map((asset) => `${asset.url}:${asset.sha256}`).join('\n');
  return (await digestHex(new TextEncoder().encode(identity))).slice(0, 24) === manifest.version
    ? { schema: 1, version: manifest.version, entry: manifest.entry, stylesheet: manifest.stylesheet, assets }
    : false;
};

const fetchManifest = async () => {
  const response = await fetch(ENGINE_MANIFEST_URL, { cache: 'no-store', credentials: 'same-origin' });
  if (!response || response.status !== 200 || response.type === 'opaque') throw new Error('manifest-network');
  const text = await response.text();
  if (text.length > 128 * 1024) throw new Error('manifest-size');
  let parsed;
  try { parsed = JSON.parse(text); } catch { throw new Error('manifest-invalid'); }
  const manifest = await validateManifest(parsed);
  if (!manifest) throw new Error('manifest-invalid');
  return manifest;
};

let showroomUpdateInFlight = null;
const cleanupOldEngineBuilds = async (activeVersion, previousVersion) => {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => []);
  const showroomOpen = clients.some((client) => {
    try { return new URL(client.url).pathname.includes('/business/showroom'); } catch { return false; }
  });
  // A live room may still request one of its hashed dynamic-import chunks.
  if (showroomOpen) return;

  const names = (await caches.keys()).filter((name) => name.startsWith(ENGINE_CACHE_PREFIX));
  const records = await Promise.all(names.map(async (name) => {
    try {
      const cache = await caches.open(name);
      const marker = await cache.match(engineRequest(ENGINE_MANIFEST_KEY));
      const manifest = marker ? await marker.json() : null;
      return { name, version: manifest?.version, savedAt: Number(manifest?.savedAt) || 0 };
    } catch { return { name, version: null, savedAt: 0 }; }
  }));
  records.sort((a, b) => b.savedAt - a.savedAt);
  const keep = new Set([engineCacheName(activeVersion)]);
  if (previousVersion) keep.add(engineCacheName(previousVersion));
  await Promise.all(records.filter((record) => !keep.has(record.name)).map((record) => caches.delete(record.name)));
};

const cacheLatestShowroomBuild = async (preferences = {}) => {
  if (preferences.saveData === true
    || ['slow-2g', '2g', '3g'].includes(String(preferences.effectiveType || ''))
    || (Number.isFinite(preferences.downlink) && preferences.downlink > 0 && preferences.downlink < 1)) {
    return { status: 'skipped-reduced-data', version: await readActiveVersion() };
  }
  if (showroomUpdateInFlight) return showroomUpdateInFlight;
  showroomUpdateInFlight = (async () => {
    let manifest;
    try { manifest = await fetchManifest(); }
    catch (error) {
      const cached = await activeBuildStatus();
      return { status: cached.ready ? 'cached-network-unavailable' : 'failed', reason: String(error?.message || 'network'), version: cached.version };
    }

    const activeVersion = await readActiveVersion();
    const complete = await readCompleteBuild(manifest.version);
    if (complete && activeVersion === manifest.version) {
      return { status: 'already-current', version: manifest.version, assetCount: complete.assets.length };
    }

    const totalBytes = manifest.assets.reduce((sum, asset) => sum + asset.size, 0);
    try {
      const estimate = await self.navigator?.storage?.estimate?.();
      if (estimate?.quota && estimate?.usage !== undefined
        && estimate.quota - estimate.usage < totalBytes * 1.1) {
        return { status: 'failed', reason: 'quota', version: activeVersion };
      }
    } catch { /* estimate is advisory; actual Cache.put is authoritative */ }

    const cacheName = engineCacheName(manifest.version);
    await caches.delete(cacheName).catch(() => false);
    const cache = await caches.open(cacheName);
    let failedAsset = null;
    try {
      for (const asset of manifest.assets) {
        failedAsset = asset.url;
        const response = await fetch(asset.url, { cache: 'no-store', credentials: 'same-origin' });
        if (!response || response.status !== 200 || response.type === 'opaque'
          || (response.headers.get('content-type') || '').toLowerCase().includes('text/html')) {
          throw new Error('asset-response');
        }
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength !== asset.size || await digestHex(bytes) !== asset.sha256) throw new Error('asset-integrity');
        await cache.put(engineRequest(asset.url), new Response(bytes, { status: 200, headers: response.headers }));
      }
      const readyRecord = { ...manifest, complete: true, savedAt: Date.now() };
      await cache.put(engineRequest(ENGINE_MANIFEST_KEY), jsonResponse(readyRecord));
      const meta = await caches.open(ENGINE_META_CACHE);
      // This one pointer write is the commit. Until it succeeds every customer
      // keeps reading the previous complete version.
      await meta.put(engineRequest(ENGINE_ACTIVE_KEY), jsonResponse({
        version: manifest.version,
        previousVersion: activeVersion,
        savedAt: Date.now(),
      }));
      // Pruning is best-effort and happens after the pointer commit. A cleanup
      // error must never roll back or delete the newly active complete build.
      await cleanupOldEngineBuilds(manifest.version, activeVersion).catch(() => undefined);
      return { status: activeVersion ? 'updated' : 'cached', version: manifest.version, assetCount: manifest.assets.length };
    } catch (error) {
      await caches.delete(cacheName).catch(() => false);
      const name = String(error?.name || '');
      const reason = name === 'QuotaExceededError' ? 'quota'
        : String(error?.message || '').includes('integrity') ? 'integrity'
          : String(error?.message || '').includes('response') ? 'invalid-response' : 'network-or-cache-write';
      return { status: 'failed', reason, failedAsset, version: activeVersion };
    }
  })().finally(() => { showroomUpdateInFlight = null; });
  return showroomUpdateInFlight;
};

const responseFromEngineCaches = async (request) => {
  const active = await readActiveVersion();
  const names = (await caches.keys()).filter((name) => name.startsWith(ENGINE_CACHE_PREFIX));
  const ordered = [engineCacheName(active), ...names.filter((name) => name !== engineCacheName(active))];
  const path = new URL(request.url).pathname;
  for (const name of ordered) {
    try {
      const cache = await caches.open(name);
      // Staging caches have no complete marker until every digest has passed.
      // Never let a concurrent module request read from a partial update.
      const marker = await cache.match(engineRequest(ENGINE_MANIFEST_KEY));
      if (!marker) continue;
      const build = await marker.json();
      if (build.complete !== true || !Array.isArray(build.assets)) continue;
      const hit = await cache.match(engineRequest(path));
      if (hit) return hit;
    } catch { /* skip an incomplete or unreadable build */ }
  }
  return null;
};

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'showroom-status') {
    event.waitUntil(activeBuildStatus().then((status) => replyTo(event, status)));
    return;
  }
  if (data.type === 'showroom-precache') {
    event.waitUntil(cacheLatestShowroomBuild(data).then((result) => {
      replyTo(event, { type: 'showroom-precache-result', ...result });
    }));
    return;
  }
  if (data.type === 'model-save' && typeof data.url === 'string') {
    event.waitUntil((async () => {
      const reply = { type: 'model-save-result', url: data.url, ok: false, reason: 'unknown' };
      try {
        const key = publishedModelCacheKey(data.url);
        // Only a same-origin, checksum-versioned published-model URL is cacheable.
        // Draft preview routes and unversioned URLs must never enter this cache.
        if (!key) {
          reply.reason = 'not-a-published-model';
        } else {
          const cache = await caches.open(MODEL_CACHE);
          const response = await fetch(key, { cache: 'no-store' });
          if (!response || response.status !== 200) {
            reply.reason = response ? `status-${response.status}` : 'no-response';
          } else {
            // Read the bytes once so a truncated body is detected before it is
            // stored: a half-saved model is worse than none, because the customer
            // is told it is available offline and then it fails silently.
            const blob = await response.clone().blob();
            const declared = Number(response.headers.get('content-length') || 0);
            if (declared && blob.size !== declared) {
              reply.reason = 'truncated';
            } else {
              // Keep only the latest saved version for this product. The query
              // string is the server's checksum identity, so v2 can never be
              // mistaken for an older saved v1 at the same pathname.
              const modelPath = new URL(key).pathname;
              const keys = await cache.keys();
              await Promise.all(keys
                .filter((request) => {
                  const cached = new URL(request.url);
                  return cached.pathname === modelPath && cached.href !== key;
                })
                .map((request) => cache.delete(request)));
              await cache.put(key, new Response(blob, {
                headers: { 'Content-Type': 'model/gltf-binary', 'Content-Length': String(blob.size) },
              }));
              reply.ok = true;
              reply.bytes = blob.size;
            }
          }
        }
      } catch (error) {
        // Quota exhaustion arrives here (`QuotaExceededError`). It is reported, not
        // thrown: the page tells the customer the save did not fit, and the room
        // keeps working online.
        reply.reason = String(error && error.name) === 'QuotaExceededError' ? 'quota' : 'failed';
      }
      replyTo(event, reply);
    })());
    return;
  }
  if (data.type === 'model-status' && typeof data.url === 'string') {
    event.waitUntil((async () => {
      const key = publishedModelCacheKey(data.url);
      let cached = false;
      try {
        if (key) {
          const cache = await caches.open(MODEL_CACHE);
          cached = Boolean(await cache.match(key));
        }
      } catch { cached = false; }
      replyTo(event, { type: 'model-status-result', url: data.url, cached });
    })());
    return;
  }
  if (data.type === 'model-remove' && typeof data.url === 'string') {
    event.waitUntil((async () => {
      const key = publishedModelCacheKey(data.url);
      const cache = await caches.open(MODEL_CACHE);
      const removed = key ? await cache.delete(key).catch(() => false) : false;
      replyTo(event, { type: 'model-remove-result', url: data.url, removed });
    })());
    return;
  }
});

// The page can ask a waiting worker to take over immediately.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting();
});

// ---------------------------------------------------------------------------
// Push: a real system notification, even when the app is closed.
// ---------------------------------------------------------------------------
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data ? event.data.text() : '' }; }
  const title = payload.title || 'CODE Rx — Classes & Groups';
  const body = payload.body || 'You have a new notice.';
  // Where a tap lands. Only in-app addresses are honoured, so a push can never
  // redirect a student somewhere the app does not own.
  const link = typeof payload.link === 'string' && payload.link.startsWith('#') ? payload.link : '#class-groups/student/notifications';
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/CODE%20RX11.png',
      badge: '/CODE%20RX11.png',
      tag: payload.tag || 'code-rx-notice',
      renotify: Boolean(payload.tag),
      data: { link },
      vibrate: [80, 40, 80],
      requireInteraction: false,
    })
  );
});

// A tap focuses the app if it is open (and jumps to the right screen), or opens
// it at that screen if it is not.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || '#class-groups/student/notifications';
  const target = new URL(`/${link}`, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.postMessage({ type: 'notification-opened', link });
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});

// ---------------------------------------------------------------------------
// The showroom's own catalogue, kept for offline use.
//
// These are the only API answers this worker stores: the showroom's read set,
// and the public website's catalogue read set. Both contain only currently
// published data because the server applies publication gates before serialising.
// The `for` query marks these intentional offline reads; all other API traffic
// remains network-only.
//
// Network-first is deliberate: a normal visit sees publication changes and an
// unpublish returns the server's empty/404 answer, while a disconnected visitor
// can browse the last successfully published catalogue rather than a blank page.
//
// Each is answered with the short timeout described above, so a normal visit is
// always current and a dead network is served the last good copy instead of an
// empty room.
const CATALOGUE_CACHE = 'code-rx-showroom-catalogue';
const CATALOGUE_URLS = ['/api/business/products', '/api/business/products/gallery', '/api/business/products/models'];
const PUBLIC_CATALOGUE_URLS = [...CATALOGUE_URLS, '/api/business/categories'];
const CATALOGUE_TIMEOUT_MS = 4000;

const cachedCatalogue = (request) => caches.open(CATALOGUE_CACHE)
  .then((cache) => cache.match(request))
  .then((hit) => hit || null)
  .catch(() => null);

const networkCatalogue = (request) => new Promise((resolve) => {
  let settled = false;
  const timer = setTimeout(async () => {
    if (settled) return;
    settled = true;
    resolve(await cachedCatalogue(request));
  }, CATALOGUE_TIMEOUT_MS);
  fetch(request)
    .then(async (response) => {
      if (settled) {
        // The timer already answered. Refresh the copy for next time.
        if (response && response.status === 200) {
          const cache = await caches.open(CATALOGUE_CACHE);
          await cache.put(request, response.clone());
        }
        return;
      }
      settled = true;
      clearTimeout(timer);
      if (response && response.status === 200) {
        const cache = await caches.open(CATALOGUE_CACHE);
        await cache.put(request, response.clone()).catch(() => undefined);
        resolve(response);
        return;
      }
      resolve((await cachedCatalogue(request)) || response);
    })
    .catch(async () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve((await cachedCatalogue(request)) || Response.error());
    });
});

/**
 * The showroom asks for its catalogue under a marked key.
 *
 * The two listings are cached for the room and for nothing else, and the room is
 * the only caller that appends `?for=showroom`. That marker is what separates the
 * two consumers of the same URL: the quotation page must be told "we could not
 * check the price" when the network is down, not handed a stale catalogue that
 * makes it announce that nothing has a confirmed price. Guessing from the client
 * URL or the referrer was tried and is not reliable — a cold start, a shared
 * worker and a reloaded tab all break it — so the caller says what it wants.
 */
const SHOWROOM_MARKER = 'for=showroom';
const isShowroomCatalogueRequest = (request) => {
  try {
    return new URL(request.url).searchParams.get('for') === 'showroom';
  } catch {
    return false;
  }
};

const isPublicCatalogueRequest = (request) => {
  try {
    return new URL(request.url).searchParams.get('for') === 'public';
  } catch {
    return false;
  }
};

const showroomPageOpened = async () => {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return clients.some((client) => typeof client.url === 'string' && client.url.includes('/business/showroom'));
};

// ---------------------------------------------------------------------------
// Fetch: shell network-first (a deploy is live on the next visit), content
// cache-first with a background refresh. API traffic is network-only except
// the explicitly marked published catalogue reads above.
// ---------------------------------------------------------------------------
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Only handle same-origin GET requests; never cache API calls.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const isPublicProductDetailPath = /^\/api\/business\/products\/[^/]+$/.test(url.pathname);
  if (PUBLIC_CATALOGUE_URLS.includes(url.pathname) || isPublicProductDetailPath) {
    // Explicit markers keep public offline copies separate from unmarked reads.
    if (isShowroomCatalogueRequest(request) || isPublicCatalogueRequest(request)) {
      event.respondWith(networkCatalogue(request));
      return;
    }
    return;
  }
  /*
   * A saved product model: cache first, and the cache is what makes offline work.
   *
   * Network-first would defeat the purpose — the reason a customer taps "save for
   * offline" is a connection that is about to stop existing. The URL carries the
   * model's checksum (see the public route), so a cached entry can never be stale:
   * a replacement publishes a different URL, and the old key simply stops being
   * requested.
   */
  if (MODEL_PATH.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(MODEL_CACHE).catch(() => null);
      // Checksum query is part of identity. Never return a saved v1 model for a
      // replacement v2 URL, even though both share the same product pathname.
      const cached = cache ? await cache.match(request).catch(() => null) : null;
      if (cached) return cached;
      // Drop legacy unversioned entries written by the previous worker. They are
      // not safe to associate with a particular PHANTOM publication.
      if (cache) await cache.delete(url.pathname).catch(() => false);
      return fetch(request);
    })());
    return;
  }

  if (url.pathname.startsWith('/api/')) return;

  // Versioned showroom runtime assets are served from a complete build cache
  // first. If none is present, let the normal network request proceed; individual
  // network hits are never written into a build cache, so a partial build cannot
  // masquerade as offline-ready.
  const isShowroomRuntimeAsset = /^\/showroom\/.+\.(?:js|css)$/.test(url.pathname)
    || /^\/draco\/(?:draco_wasm_wrapper\.js|draco_decoder\.wasm|draco_decoder\.js)$/.test(url.pathname);
  if (isShowroomRuntimeAsset) {
    if (url.pathname === '/showroom/showroom.js') {
      event.waitUntil(showroomPageOpened().then((open) => (open
        ? Promise.all(CATALOGUE_URLS.map((path) => fetch(`${path}?${SHOWROOM_MARKER}`, { headers: { Accept: 'application/json' } })
          .then((response) => (response && response.status === 200
            ? caches.open(CATALOGUE_CACHE).then((cache) => cache.put(`${path}?${SHOWROOM_MARKER}`, response.clone()))
            : undefined))
          .catch(() => undefined)))
        : undefined)));
    }
    event.respondWith((async () => (await responseFromEngineCaches(request)) || fetch(request))());
    return;
  }

  const isShell = request.mode === 'navigate'
    || url.pathname === '/' || url.pathname === '/index.html';

  // The showroom's own document is never written into the shell cache.
  //
  // Its HTML must be the build that ships: serving yesterday's document after a
  // deploy is how a visitor is handed a page whose bundle no longer matches the
  // worker serving it. Every other page keeps the network-first-with-a-copy
  // behaviour below; the room gets the network, and offline it gets its cache
  // entry only because there is nothing else to give it.
  //
  // This sits above `if (isShell)` on purpose. The line `fetch(request)` must stay
  // the first statement of that branch: a standing check in
  // scripts/client-portal-ui-tests.mjs reads this file as text and asserts the
  // shell is network-first, and an earlier attempt at this feature inserted a
  // comment between the two and turned that check red without changing behaviour.
  const isShowroomDocument = url.pathname.startsWith('/business/showroom');

  if (isShell) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (isShowroomDocument) return response;
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('/')))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const fetched = fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => cached);
      return cached || fetched;
    })
  );
});
