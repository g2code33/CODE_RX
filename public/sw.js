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
const CACHE = 'code-rx-v21';
const CORE = [
  '/',
  '/index.html',
  // ONE logo everywhere: the official mark, and nothing else.
  '/CODE%20RX11.png',
  '/manifest.webmanifest',
];

// The 3D showroom engine, kept in a cache of its own and revalidated in the
// background. It is a separate ~660 kB chunk that the app fetches on the
// showroom page and nowhere else, so it cannot be left to the ordinary
// navigate-fetch path, which only ever sees documents.
//
// Two things it fixes, both of which were real:
//   · offline — the room is the one page a customer might open on a shop floor
//     with no signal, and it used to fall back to the catalogue the moment the
//     engine could not be fetched;
//   · a bad connection — a failed or aborted `.js` fetch is not a "the room is
//     broken" event, and answering it with the catalogue made it look like one.
//
// A missing entry is never fatal: the fetch handler below falls back to the
// network, and the page's own fallback still exists for a first visit offline.
const ENGINE_CACHE = 'code-rx-showroom-engine';
const ENGINE_URL = '/showroom/showroom.js';
const ENGINE_ASSETS = [
  ENGINE_URL,
  '/showroom/showroom.css',
];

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
          // The engine cache has its own lifecycle: it is refreshed on install
          // and on demand, never thrown away because the shell moved on.
          .filter((k) => k !== CACHE && k !== ENGINE_CACHE)
          .map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim())
  );
});

// Warm the engine cache after install. A failure here is silent: the fetch
// handler still serves from the network, so an offline first visit is the only
// case that loses out, and that is the case the page already handles.
self.addEventListener('install', () => {
  caches.open(ENGINE_CACHE)
    .then((cache) => cache.addAll(ENGINE_ASSETS))
    .catch(() => undefined);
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
// These are the only API answers this worker stores, and they are stored
// because the founder's requirement is that the room works offline: a customer
// on a shop floor with no signal must still see the products Phantom uploaded.
// Everything else under `/api/` is left to the network, so nothing else can go
// stale — and these two are read-only listings that only ever grow.
//
// Each is answered network-first with a short timeout, so a normal visit is
// always current and a dead network is served the last good copy instead of an
// empty room.
const CATALOGUE_CACHE = 'code-rx-showroom-catalogue';
const CATALOGUE_URLS = ['/api/business/products', '/api/business/products/gallery'];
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

const showroomPageOpened = async () => {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return clients.some((client) => typeof client.url === 'string' && client.url.includes('/business/showroom'));
};

// ---------------------------------------------------------------------------
// Fetch: shell network-first (a deploy is live on the next visit), content
// cache-first with a background refresh. API traffic is never cached, except
// the showroom's two read-only catalogue listings above.
// ---------------------------------------------------------------------------
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Only handle same-origin GET requests; never cache API calls.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (CATALOGUE_URLS.includes(url.pathname)) {
    // Only the room's own marked request is cached; every other reader of this
    // URL gets the plain network, and the plain truth when it is unavailable.
    if (isShowroomCatalogueRequest(request)) {
      event.respondWith(networkCatalogue(request));
      return;
    }
    return;
  }
  if (url.pathname.startsWith('/api/')) return;

  // The showroom engine: cache-first, revalidated in the background. This is the
  // one asset whose failure the visitor experiences as a broken page, so it is
  // answered from the cache even when the network refuses.
  if (url.pathname === ENGINE_URL || url.pathname === '/showroom/showroom.css') {
    // Opening the showroom is the moment to have its catalogue in hand, rather
    // than the moment it is already needed and possibly already offline.
    if (url.pathname === ENGINE_URL) event.waitUntil(showroomPageOpened().then((open) => (open
      ? Promise.all(CATALOGUE_URLS.map((path) => fetch(`${path}?${SHOWROOM_MARKER}`, { headers: { Accept: 'application/json' } })
        .then((response) => (response && response.status === 200
          ? caches.open(CATALOGUE_CACHE).then((cache) => cache.put(`${path}?${SHOWROOM_MARKER}`, response.clone()))
          : undefined))
        .catch(() => undefined)))
      : undefined)));
    event.respondWith(
      caches.open(ENGINE_CACHE).then((cache) =>
        cache.match(request).then((cached) => {
          const revalidated = fetch(request)
            .then((response) => {
              if (response && response.status === 200) {
                cache.put(request, response.clone()).catch(() => undefined);
              }
              return response;
            })
            .catch(() => cached);
          return cached || revalidated;
        }),
      ),
    );
    return;
  }

  const isShell = request.mode === 'navigate'
    || url.pathname === '/' || url.pathname === '/index.html';

  if (isShell) {
    /*
     * The showroom is never answered from the shell cache.
     *
     * Its HTML is the build that ships, and serving yesterday's document after a
     * deploy is how a visitor is handed a page whose bundle no longer matches the
     * worker serving it. Every other page keeps the network-first-with-a-copy
     * behaviour; the room gets the network, and offline it gets its cache entry
     * only because there is nothing else to give it.
     */
    const isShowroomDocument = url.pathname.startsWith('/business/showroom');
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
