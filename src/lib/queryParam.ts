/**
 * M15 — a tiny, hash-safe query-string helper.
 *
 * The CodeRx site routes on `location.hash` (`src/App.tsx` owns that router and
 * treats an unknown hash as "the console"). Portal views therefore travel in the
 * **query string**, which `App.tsx` already preserves verbatim across its own
 * `replaceState` calls. `replaceState` never fires `hashchange`, so writing a
 * view here cannot re-route the app or fight the hash router.
 */

export const readQueryParam = (name: string): string | null => {
  if (typeof window === 'undefined') return null;
  try {
    return new URL(window.location.href).searchParams.get(name);
  } catch {
    return null;
  }
};

export const writeQueryParam = (name: string, value: string | null): void => {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    if (value === null || value === '') url.searchParams.delete(name);
    else url.searchParams.set(name, value);
    const next = `${url.pathname}${url.search}${url.hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next === current) return;
    window.history.replaceState(null, '', next);
  } catch { /* private mode / detached document */ }
};
