/**
 * CodeRx Business Solutions — draft persistence.
 *
 * A thin, defensive layer over `localStorage`. Everything that can go wrong with
 * browser storage actually does, on real devices, at the worst moment:
 *
 *   · Safari private mode throws on `setItem` (quota is zero)
 *   · a full disk throws `QuotaExceededError` mid-session
 *   · a site-data clear removes the key between two visits
 *   · an old release wrote a shape this build does not understand
 *   · a user has storage disabled entirely by policy
 *
 * Every one of those must leave the customer with a working selection in memory
 * and an honest note about what happened to their saved copy — never a crash, and
 * never a silent loss they only discover at the quotation stage.
 *
 * `SYSTEM_ARCHITECTURE.md` §8.4 specifies: `localStorage` under
 * `crx.business.draft.v1`, debounced 400 ms, schema-versioned, a version mismatch
 * discards rather than crashing. This implements exactly that, and adds the
 * failure handling the design implies but does not spell out.
 */
import {
  DRAFT_STORAGE_KEY,
  emptySelection,
  parseSelection,
  toStorableSelection,
  type SelectionState,
} from './selection';

/** The debounce the architecture specifies. */
export const AUTOSAVE_DEBOUNCE_MS = 400;

export type StorageFailure =
  | 'unavailable'      // storage cannot be reached at all (private mode, policy)
  | 'quota'            // it works, but it is full
  | 'corrupt'          // something is stored, but it cannot be read as a selection
  | 'version_mismatch' // a selection from an older or newer build
  | 'write_failed';    // any other write error

export interface LoadResult {
  state: SelectionState;
  /** Present when a stored draft existed but could not be used. */
  failure: StorageFailure | null;
  /** True when a usable stored draft was restored. */
  restored: boolean;
}

export interface SaveResult {
  ok: boolean;
  failure: StorageFailure | null;
  /** The message shown to the customer, or null when the save was fine. */
  message: string | null;
}

/**
 * What the customer is told when a save fails.
 *
 * Deliberately specific and deliberately calm. "Something went wrong" would leave
 * them unsure whether their work exists; naming the cause lets them act — free
 * space, leave private browsing, or simply keep the tab open.
 */
const FAILURE_MESSAGES: Record<StorageFailure, string> = {
  unavailable:
    'This browser is not saving your selection — private browsing or a site setting is blocking storage. Your list is still here and works normally; it will be lost if you close this tab.',
  quota:
    'Your browser is out of space to save this, so the last change was not kept. Your selection is still on this page — remove an item or free some space to keep it.',
  corrupt:
    'A saved selection on this device could not be read, so it was set aside rather than guessed at. Your current selection is unaffected.',
  version_mismatch:
    'A saved selection came from an older version of this page and could not be carried over. Rather than risk showing you the wrong items, it was set aside.',
  write_failed:
    'Your selection could not be saved to this browser. It is still on this page and works normally.',
};

/** Is `localStorage` usable at all? Checked by writing, because presence lies. */
export const isStorageAvailable = (): boolean => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const probe = '__crx_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
};

const isQuotaError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: string; code?: number; message?: string };
  return candidate.name === 'QuotaExceededError'
    || candidate.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || candidate.code === 22
    || candidate.code === 1014
    || /quota/i.test(candidate.message || '');
};

/**
 * Load the stored draft.
 *
 * Never throws. A stored value that cannot be used is *set aside* (moved to a
 * side key) rather than deleted, so a customer who later contacts support can
 * still be helped — and so a bug in one release does not destroy data written by
 * another.
 */
export const loadDraft = (): LoadResult => {
  if (!isStorageAvailable()) {
    return { state: emptySelection(), failure: null, restored: false };
  }

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
  } catch {
    return { state: emptySelection(), failure: 'unavailable', restored: false };
  }

  if (!raw) return { state: emptySelection(), failure: null, restored: false };

  const parsed = parseSelection(raw);
  if (parsed) return { state: parsed, failure: null, restored: true };

  // Decide which kind of unusable it is, so the message is accurate.
  let failure: StorageFailure = 'corrupt';
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && typeof value.version === 'number') {
      failure = 'version_mismatch';
    }
  } catch { failure = 'corrupt'; }

  // Set aside, never delete.
  try {
    window.localStorage.setItem(`${DRAFT_STORAGE_KEY}.setaside.${Date.now()}`, raw.slice(0, 200_000));
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch { /* if even this fails, the read has already failed safely */ }

  return { state: emptySelection(), failure, restored: false };
};

/**
 * Save the draft.
 *
 * If the write fails on quota, one recovery is attempted before giving up: the
 * set-aside copies from previous failures are dropped, which is the only space
 * this module itself owns. That is a "useful recovery behaviour" in the sense the
 * brief asks for — it does not clear anything the customer needs.
 */
export const saveDraft = (state: SelectionState): SaveResult => {
  if (!isStorageAvailable()) {
    return { ok: false, failure: 'unavailable', message: FAILURE_MESSAGES.unavailable };
  }

  const payload = JSON.stringify(toStorableSelection(state));

  try {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, payload);
    return { ok: true, failure: null, message: null };
  } catch (error) {
    if (!isQuotaError(error)) {
      return { ok: false, failure: 'write_failed', message: FAILURE_MESSAGES.write_failed };
    }

    // Recovery attempt: reclaim the space this module set aside.
    try {
      const stale: string[] = [];
      for (let index = 0; index < window.localStorage.length; index += 1) {
        const key = window.localStorage.key(index);
        if (key && key.startsWith(`${DRAFT_STORAGE_KEY}.setaside.`)) stale.push(key);
      }
      for (const key of stale) window.localStorage.removeItem(key);
      window.localStorage.setItem(DRAFT_STORAGE_KEY, payload);
      return { ok: true, failure: null, message: null };
    } catch {
      return { ok: false, failure: 'quota', message: FAILURE_MESSAGES.quota };
    }
  }
};

/** Remove the stored draft. Used only when a customer explicitly discards. */
export const clearDraft = (): void => {
  try { window.localStorage.removeItem(DRAFT_STORAGE_KEY); } catch { /* nothing to do */ }
};

/** The message for a failure, for a caller that only has the code. */
export const failureMessage = (failure: StorageFailure | null): string | null =>
  failure ? FAILURE_MESSAGES[failure] : null;

/**
 * A debounced saver.
 *
 * Returns `flush` so a page can force a write when it is being hidden — the
 * `visibilitychange`/`pagehide` path is what makes "tab close" in the acceptance
 * criteria actually true. A debounce with no flush loses the last change on
 * close, which is precisely the bug the criterion exists to catch.
 */
export const createDebouncedSaver = (
  onResult: (result: SaveResult) => void,
  delay: number = AUTOSAVE_DEBOUNCE_MS,
) => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: SelectionState | null = null;

  const write = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!pending) return;
    const state = pending;
    pending = null;
    onResult(saveDraft(state));
  };

  return {
    schedule(state: SelectionState) {
      pending = state;
      if (timer) clearTimeout(timer);
      timer = setTimeout(write, delay);
    },
    flush: write,
    cancel() {
      if (timer) { clearTimeout(timer); timer = null; }
      pending = null;
    },
  };
};
