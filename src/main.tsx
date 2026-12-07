import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

/**
 * The boot splash ships inside index.html: a still frame of the CODE Rx mark
 * with the words "Opening the SOCIETY". It is what a visitor sees for the
 * instant before React paints, so it has no business staying on screen.
 */
const removeSplash = () => {
  const splash = document.getElementById("boot-splash");
  if (!splash) return;
  splash.setAttribute("data-leaving", "1");
  window.setTimeout(() => splash.remove(), 400);
};

/**
 * The last line of defence against a blank page.
 *
 * A blank screen is indistinguishable from "the site is broken", and it used to
 * be the whole report: the splash sat there, or white, and there was nothing to
 * click and nothing to read. Every failure now ends in a readable panel that
 * says what to do — reload, or drop the cached copy for this one visit.
 */
const showBootFailure = (reason: string) => {
  const root = document.getElementById("root");
  if (!root || root.childElementCount > 0) return; // React got there first
  removeSplash();
  const escaped = reason.replace(/[<>&]/g, (character) =>
    ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" } as Record<string, string>)[character] || character);
  root.innerHTML = `
    <div role="alert" style="min-height:100vh;display:grid;place-items:center;background:#020604;color:#e8ffe0;padding:24px;font-family:ui-sans-serif,system-ui,sans-serif">
      <div style="max-width:520px;border:1px solid rgba(184,255,61,.35);border-radius:20px;padding:28px;background:rgba(184,255,61,.06)">
        <p style="margin:0 0 10px;font-size:11px;letter-spacing:.22em;text-transform:uppercase;color:#b8ff3d">CODE Rx</p>
        <h1 style="margin:0 0 12px;font-size:22px;font-weight:900;line-height:1.2">This page did not finish opening.</h1>
        <p style="margin:0 0 8px;font-size:14px;line-height:1.6;color:#c9e6bf">
          Reload the page. If it keeps happening, the copy stored on this device is out of date —
          open it fresh once and it will repair itself.
        </p>
        <p style="margin:0 0 18px;font-size:12px;line-height:1.5;color:#7f9a78;word-break:break-word">${escaped}</p>
        <a href="?fresh=1" style="display:inline-block;padding:12px 18px;border-radius:12px;background:#b8ff3d;color:#020604;font-weight:900;font-size:13px;text-decoration:none">Reload the live site</a>
      </div>
    </div>`;
};

window.addEventListener("error", (event) => {
  showBootFailure(String(event.error?.message || event.message || "Unknown error"));
});
window.addEventListener("unhandledrejection", (event) => {
  const reason = (event as PromiseRejectionEvent).reason;
  showBootFailure(String((reason as Error)?.message || reason || "Request failed"));
});

try {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
  // React has the tree now; the splash has done its job.
  window.setTimeout(removeSplash, 900);
} catch (error) {
  showBootFailure(String((error as Error)?.message || error));
}

// Anything a previous build left behind, dropped once. This is what makes
// "reload and it is still broken" stop being true: an old cached shell or an
// old worker is removed on the next visit, so a shipped fix actually lands.
const FRESH_BUILD = "2026-11-17-community-hub";

// The bundle is its own witness: the API asks the page that loaded it which
// build it is, stores the answer, and reports it. That turns "is production
// running the build I just deployed?" into a fact CI can check, instead of an
// assumption made after a green deploy step.
declare global {
  interface Window {
    __codeRxBuild?: string;
    __codeRxReportBuild?: (build: string) => void;
  }
}
window.__codeRxBuild = FRESH_BUILD;
/**
 * Tells the API which build this page is, so the self-test can report the
 * build that is genuinely live. Sent as plain text: no JSON, no preflight, and
 * it is allowed to fail silently — it is an observation, not a requirement.
 */
const reportBuild = () => {
  try {
    void fetch("/api/build", { method: "POST", body: FRESH_BUILD, keepalive: true }).catch(() => undefined);
  } catch {
    /* reporting is best effort */
  }
};
window.__codeRxReportBuild = reportBuild;
reportBuild();
window.addEventListener("load", reportBuild);
try {
  if (localStorage.getItem("codeRx_build") !== FRESH_BUILD) {
    localStorage.setItem("codeRx_build", FRESH_BUILD);
    const url = new URL(window.location.href);
    if (url.searchParams.get("fresh") !== "1") {
      Promise.all([
        "serviceWorker" in navigator
          ? navigator.serviceWorker.getRegistrations().then((registrations) =>
              Promise.all(registrations.map((registration) => registration.unregister())))
          : Promise.resolve(),
        "caches" in window
          ? caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
          : Promise.resolve(),
      ]).catch(() => undefined);
    }
  }
} catch {
  /* private mode: nothing to clean */
}

// PWA: register the service worker in production builds only.
//
// `updateViaCache: 'none'` makes the browser re-check /sw.js itself on every
// load instead of trusting an HTTP-cached copy — an old worker is exactly what
// keeps a shipped fix invisible. When a new worker takes over (`controllerchange`)
// the page reloads ONCE, so the visitor lands on the build that was just
// deployed rather than the one they happened to be holding.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  let reloadedForNewWorker = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloadedForNewWorker) return;
    reloadedForNewWorker = true;
    window.location.reload();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((registration) => {
      // A worker installed while this tab was already open must activate now.
      registration.update().catch(() => undefined);
      if (registration.waiting) registration.waiting.postMessage({ type: "skip-waiting" });
    }).catch((err) => {
      console.warn("[code-rx] Service worker registration failed:", err);
    });
  });
}
