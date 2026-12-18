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

// Bundle identity for diagnostics only. Service-worker and engine-cache
// lifecycles own their data; a website release must never clear customer caches.
const FRESH_BUILD = "2026-12-18-showroom-cache-v1";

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
// PWA registration and showroom warming are deliberately deferred until after
// the page has loaded. The room stays out of the initial JS bundle and the cache
// work starts only in an idle window, never in the navigation's critical path.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const connection = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string; downlink?: number };
  }).connection;
  const reducedData = Boolean(connection?.saveData)
    || connection?.effectiveType === "slow-2g"
    || connection?.effectiveType === "2g"
    || connection?.effectiveType === "3g"
    || (typeof connection?.downlink === "number" && connection.downlink < 1);

  const warmShowroomWhenIdle = (registration: ServiceWorkerRegistration) => {
    if (reducedData) return;
    const run = () => {
      const worker = navigator.serviceWorker.controller ?? registration.active;
      if (!worker) return;
      // Persist permission is best-effort; a refusal never blocks the site or
      // the showroom. Cache writes still degrade gracefully when storage is full.
      void navigator.storage?.persist?.().catch(() => false);
      const channel = new MessageChannel();
      channel.port1.onmessage = (event: MessageEvent) => {
        const result = event.data as { status?: string; version?: string; failedAsset?: string };
        console.info("[code-rx] Showroom cache", {
          status: result?.status ?? "unknown",
          version: result?.version ?? null,
          failedAsset: result?.failedAsset ?? null,
        });
        channel.port1.close();
      };
      worker.postMessage({
        type: "showroom-precache",
        saveData: Boolean(connection?.saveData),
        effectiveType: connection?.effectiveType ?? "unknown",
        downlink: connection?.downlink ?? null,
        reason: "idle",
      }, [channel.port2]);
    };
    const idle = (window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    }).requestIdleCallback;
    if (idle) idle(run, { timeout: 15_000 });
    else window.setTimeout(run, 4000);
  };

  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((registration) => {
      registration.update().catch(() => undefined);
      if (registration.waiting) registration.waiting.postMessage({ type: "skip-waiting" });
      warmShowroomWhenIdle(registration);
    }).catch((err) => {
      // Registration is optional; the site remains usable without offline support.
      console.warn("[code-rx] Service worker registration failed:", err?.name ?? "unknown");
    });
  }, { once: true });
}
