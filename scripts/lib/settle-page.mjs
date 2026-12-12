/**
 * Waiting for a page that will still be there.
 *
 * Why this exists
 * ---------------
 * In a production build the site registers a service worker and reloads itself
 * exactly once when a new worker takes over (`src/main.tsx`, `controllerchange`).
 * Measured on the shipped bundle, that reload lands **about five seconds after the
 * first document finishes loading** — long after `domcontentloaded`, long after the
 * showroom announces `data-state="ready"`, and long after the quotation form is on
 * screen.
 *
 * That is correct deployment behaviour and it must not be "fixed" in the app: it is
 * what stops a visitor being stranded on a stale build. But it is fatal to a browser
 * test that uses "the element exists" as its readiness signal, because the element
 * exists in a document that is about to be discarded. The failure mode is not a
 * wrong assertion — it is `Execution context was destroyed`, mid-test, at whatever
 * line happened to be running.
 *
 * So readiness here means: the element is present **and** the document has been
 * quiet for longer than the takeover can plausibly take. A navigation resets the
 * clock, the wait continues in the new document, and nothing is clicked or typed
 * until it settles.
 *
 * This is deliberately a wait, not a workaround: the suite lives in the same world
 * as the customer, and the customer's browser does this too.
 */

/** Longer than the observed takeover (≈5 s) with margin for a cold cache. */
export const QUIET_MS = 8500;

/**
 * Block until `isReady(page)` is true and the main frame has not navigated for
 * `QUIET_MS`.
 *
 * @param {import('puppeteer-core').Page} page
 * @param {(page: any) => Promise<boolean>} isReady  may throw; a throw counts as "no"
 * @param {{ timeout?: number, label?: string }} [options]
 */
export const settlePage = async (page, isReady, options = {}) => {
  const timeout = options.timeout ?? 180_000;
  const label = options.label ?? 'the page';

  let quietSince = Date.now();
  let watching = false;
  const watch = () => {
    if (watching) return;
    watching = true;
    // `framenavigated` fires for the initial document too, which only ever extends
    // the window — the safe direction.
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) quietSince = Date.now();
    });
  };
  watch();

  const deadline = Date.now() + timeout;
  let seen = false;
  let lastError = '';
  while (Date.now() < deadline) {
    let ready = false;
    try {
      ready = await isReady(page);
    } catch (error) {
      // A destroyed execution context means a navigation; that is the thing we are
      // waiting out, not a failure.
      lastError = String(error?.message || error).slice(0, 120);
      ready = false;
    }
    if (ready) seen = true;
    if (seen && Date.now() - quietSince > QUIET_MS) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${label} never settled${lastError ? ` (${lastError})` : ''}`);
};

/** Convenience: settle on a CSS selector existing. */
export const settleOnSelector = (page, selector, options = {}) =>
  settlePage(page, async (target) => Boolean(
    await target.evaluate((sel) => Boolean(document.querySelector(sel)), selector).catch(() => false),
  ), { label: selector, ...options });

/** Convenience: settle on the showroom reporting itself ready with its trigger built. */
export const settleShowroom = (page, options = {}) =>
  settlePage(page, async (target) => Boolean(await target.evaluate(() => (
    document.getElementById('showroom-root')?.dataset.state === 'ready'
    && Boolean(document.getElementById('showroom-setup-toggle'))
  )).catch(() => false)), { label: 'the showroom', ...options });
