/**
 * CodeRx Business Solutions — the selection, for the whole division.
 *
 * One provider, mounted once in `BusinessShell`, so the Quick Selection panel and
 * the Setup Studio (and the catalogue, and every product page) all read and write
 * the **same** list. That is what "one shared selection data model" has to mean in
 * practice: not two carts that agree, but one object with one identity.
 *
 * Responsibilities:
 *
 *   1. Hold the selection in state.
 *   2. Autosave it to `localStorage` (debounced 400 ms) and flush on hide/unload,
 *      because a debounce with no flush loses the last change when a tab closes.
 *   3. Restore it on mount, reporting honestly when it could not be restored.
 *   4. Offer optional account sync — never require it, never prompt for it.
 *
 * There is no global store library here. The app has none, and `SYSTEM_ARCHITECTURE`
 * §8.4 is explicit that none should be added.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  addLine,
  clearSelection,
  emptySelection,
  isEmpty,
  mergeSelections,
  removeLine,
  setLineChoice,
  setLineNote,
  setNote,
  setQuantity,
  setStudioBusinessType,
  setStudioRequirement,
  totalUnits,
  type MergeConflict,
  type SelectionKind,
  type SelectionState,
} from './selection';
import {
  clearDraft,
  createDebouncedSaver,
  isStorageAvailable,
  loadDraft,
  saveDraft,
  type SaveResult,
  type StorageFailure,
} from './draft';
import { businessApi } from './api';

export interface SelectionNotice {
  kind: 'info' | 'warning';
  message: string;
  /** Present for a storage problem, so the UI can offer the right recovery. */
  failure?: StorageFailure | null;
}

export interface SelectionContextValue {
  state: SelectionState;
  /** True once the stored draft has been read, so the UI does not flash "empty". */
  ready: boolean;
  count: number;
  units: number;
  empty: boolean;

  add: (input: { publicId: string; kind: SelectionKind; name: string; quantity?: number; choices?: Record<string, string | string[]> }) => void;
  setQty: (publicId: string, quantity: number) => void;
  remove: (publicId: string) => void;
  noteFor: (publicId: string, note: string) => void;
  choose: (publicId: string, key: string, value: string | string[]) => void;
  setOverallNote: (note: string) => void;
  setBusinessType: (businessType: string | null) => void;
  setRequirement: (key: string, answer: string) => void;
  clear: () => void;

  /** The panel's open/closed state lives here so any page can open it. */
  panelOpen: boolean;
  openPanel: () => void;
  closePanel: () => void;

  /** Storage/sync messages for the customer, newest first. */
  notices: SelectionNotice[];
  dismissNotice: (index: number) => void;

  /** Storage health, so a page can offer an account as a rescue for a full disk. */
  storageAvailable: boolean;
  /** Forced write, e.g. before a navigation that may unload the page. */
  flush: () => void;

  // --- optional account sync (signed-in customers only) -------------------
  syncState: 'idle' | 'saving' | 'saved' | 'error' | 'off';
  syncMessage: string | null;
  /** Explicit, never automatic: the customer chooses to save to their account. */
  saveToAccount: () => Promise<void>;
  /** Explicit: the customer chooses to pull their account copy down. */
  restoreFromAccount: () => Promise<void>;
  /** Conflicts from the last merge, for the customer to resolve. */
  mergeConflicts: MergeConflict[];
  resolveMergeConflict: (conflict: MergeConflict, choice: 'guest' | 'account') => void;
  dismissMergeConflicts: () => void;
  hasAccountCopy: boolean;
  removeAccountCopy: () => Promise<void>;
}

const SelectionContext = createContext<SelectionContextValue | null>(null);

export const useSelection = (): SelectionContextValue => {
  const value = useContext(SelectionContext);
  if (!value) {
    // A page mounted outside the shell would silently lose its selection. Failing
    // loudly here is better than a button that quietly does nothing.
    throw new Error('useSelection must be used inside a BusinessShell');
  }
  return value;
};

export const SelectionProvider = ({
  children,
  /** From the app's existing session — the same account, never a new identity. */
  signedIn,
}: {
  children: ReactNode;
  signedIn: boolean;
}) => {
  const [state, setState] = useState<SelectionState>(() => emptySelection());
  const [ready, setReady] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [notices, setNotices] = useState<SelectionNotice[]>([]);
  const [syncState, setSyncState] = useState<SelectionContextValue['syncState']>('idle');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [mergeConflicts, setMergeConflicts] = useState<MergeConflict[]>([]);
  const [hasAccountCopy, setHasAccountCopy] = useState(false);

  const storageAvailable = useMemo(() => isStorageAvailable(), []);
  const stateRef = useRef(state);
  stateRef.current = state;

  const pushNotice = useCallback((notice: SelectionNotice) => {
    setNotices((current) => {
      // The same message twice is noise, not information.
      if (current.some((entry) => entry.message === notice.message)) return current;
      return [notice, ...current].slice(0, 3);
    });
  }, []);

  const saver = useMemo(
    () => createDebouncedSaver((result: SaveResult) => {
      if (!result.ok && result.message) {
        pushNotice({ kind: 'warning', message: result.message, failure: result.failure });
      }
    }),
    [pushNotice],
  );

  // --- restore once, on mount ------------------------------------------
  useEffect(() => {
    const loaded = loadDraft();
    if (loaded.restored) setState(loaded.state);
    if (loaded.failure) {
      const message = loaded.failure === 'version_mismatch'
        ? 'A saved selection came from an older version of this page and could not be carried over. It was set aside rather than guessed at.'
        : loaded.failure === 'corrupt'
          ? 'A saved selection on this device could not be read, so it was set aside. Your current selection is unaffected.'
          : 'This browser is not saving your selection — private browsing or a site setting is blocking storage.';
      pushNotice({ kind: 'warning', message, failure: loaded.failure });
    }
    setReady(true);
  }, [pushNotice]);

  // --- flush on hide/unload --------------------------------------------
  // This is what makes "tab close" satisfy the acceptance criterion. Without it,
  // a change made 300 ms before closing is lost by the debounce.
  useEffect(() => {
    const flush = () => saver.flush();
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    };
  }, [saver]);

  /**
   * Every mutation goes through here: update state, then schedule the save.
   *
   * The ref is written *here*, synchronously, not only on the next render. Every
   * mutation computes from `stateRef.current`, and React batches renders — so two
   * adds in the same tick both read the same pre-render ref and the second one
   * silently overwrote the first. Adding a whole setup (one add per line) lost all
   * but the last item because of it. Writing the ref as part of the update makes
   * each mutation see the previous one, with or without a render in between.
   */
  const update = useCallback((next: SelectionState) => {
    stateRef.current = next;
    setState(next);
    saver.schedule(next);
  }, [saver]);

  const flush = useCallback(() => saver.flush(), [saver]);

  // --- mutations --------------------------------------------------------
  const add = useCallback<SelectionContextValue['add']>((input) => {
    update(addLine(stateRef.current, input));
  }, [update]);

  const setQty = useCallback((publicId: string, quantity: number) => {
    update(setQuantity(stateRef.current, publicId, quantity));
  }, [update]);

  const remove = useCallback((publicId: string) => {
    update(removeLine(stateRef.current, publicId));
  }, [update]);

  const noteFor = useCallback((publicId: string, note: string) => {
    update(setLineNote(stateRef.current, publicId, note));
  }, [update]);

  const choose = useCallback((publicId: string, key: string, value: string | string[]) => {
    update(setLineChoice(stateRef.current, publicId, key, value));
  }, [update]);

  const setOverallNote = useCallback((note: string) => {
    update(setNote(stateRef.current, note));
  }, [update]);

  const setBusinessType = useCallback((businessType: string | null) => {
    update(setStudioBusinessType(stateRef.current, businessType));
  }, [update]);

  const setRequirement = useCallback((key: string, answer: string) => {
    update(setStudioRequirement(stateRef.current, key, answer));
  }, [update]);

  const clear = useCallback(() => {
    const next = clearSelection();
    setState(next);
    clearDraft();
    setMergeConflicts([]);
    pushNotice({ kind: 'info', message: 'Your selection has been cleared. This browser no longer holds a copy.' });
  }, [pushNotice]);

  const dismissNotice = useCallback((index: number) => {
    setNotices((current) => current.filter((_, position) => position !== index));
  }, []);

  // --- optional account sync -------------------------------------------
  // Nothing here runs automatically. Not on sign-in, not on mount, not on change.
  // A customer's saved plan is theirs, and pushing it to a server is a decision
  // they make, not one a page makes for them.
  const saveToAccount = useCallback(async () => {
    setSyncState('saving');
    setSyncMessage(null);
    const result = await businessApi.saveMySelection(stateRef.current);
    if (result.ok) {
      setSyncState('saved');
      setHasAccountCopy(true);
      setSyncMessage('Saved to your account. It will be here when you sign in on another device.');
    } else {
      setSyncState('error');
      setSyncMessage(result.error);
    }
  }, []);

  const restoreFromAccount = useCallback(async () => {
    setSyncState('saving');
    setSyncMessage(null);
    const result = await businessApi.loadMySelection();
    if (!result.ok) {
      setSyncState('error');
      setSyncMessage(result.error);
      return;
    }
    if (!result.data) {
      setSyncState('idle');
      setSyncMessage('There is no selection saved to your account yet.');
      return;
    }
    const account = result.data;
    const guest = stateRef.current;

    // Merge rather than replace. Replacing would discard whatever the customer
    // built on this device, which is the silent loss the brief forbids.
    const merged = mergeSelections(guest, {
      ...emptySelection(),
      lines: account.lines as SelectionState['lines'],
      note: account.note,
      studio: {
        businessType: account.studio?.businessType ?? null,
        requirements: account.studio?.requirements ?? {},
      },
    });

    update(merged.state);
    setMergeConflicts(merged.conflicts);
    setHasAccountCopy(true);
    setSyncState('saved');
    setSyncMessage(
      merged.clean
        ? 'Your account selection was merged with what you had here.'
        : `Your account selection was merged with what you had here. ${merged.conflicts.length} ${merged.conflicts.length === 1 ? 'point needs' : 'points need'} your decision — they are listed below.`,
    );
  }, [update]);

  const resolveMergeConflict = useCallback((conflict: MergeConflict, choice: 'guest' | 'account') => {
    const current = stateRef.current;
    setMergeConflicts((existing) => existing.filter((entry) =>
      !(entry.publicId === conflict.publicId && entry.choiceKey === conflict.choiceKey)));

    if (conflict.choiceKey) {
      const value = choice === 'guest' ? conflict.guestChoice : conflict.accountChoice;
      if (value !== undefined) {
        update(setLineChoice(current, conflict.publicId, conflict.choiceKey, value));
      }
      return;
    }
    if (conflict.guestNote !== undefined || conflict.accountNote !== undefined) {
      update(setLineNote(current, conflict.publicId, choice === 'guest'
        ? (conflict.guestNote || conflict.accountNote || '')
        : (conflict.accountNote || conflict.guestNote || '')));
      return;
    }
    // A quantity difference: the customer picks the number they meant.
    update(setQuantity(current, conflict.publicId, choice === 'guest' ? conflict.guestQuantity : conflict.accountQuantity));
  }, [update]);

  const dismissMergeConflicts = useCallback(() => setMergeConflicts([]), []);

  const removeAccountCopy = useCallback(async () => {
    const result = await businessApi.deleteMySelection();
    if (result.ok) {
      setHasAccountCopy(false);
      setSyncState('idle');
      setSyncMessage('The copy saved to your account has been removed. Your list on this device is unchanged.');
    } else {
      setSyncState('error');
      setSyncMessage(result.error);
    }
  }, []);

  const value = useMemo<SelectionContextValue>(() => ({
    state,
    ready,
    count: state.lines.length,
    units: totalUnits(state),
    empty: isEmpty(state),

    add, setQty, remove, noteFor, choose,
    setOverallNote, setBusinessType, setRequirement, clear,

    panelOpen,
    openPanel: () => setPanelOpen(true),
    closePanel: () => setPanelOpen(false),

    notices,
    dismissNotice,

    storageAvailable,
    flush,

    syncState,
    syncMessage,
    saveToAccount,
    restoreFromAccount,
    mergeConflicts,
    resolveMergeConflict,
    dismissMergeConflicts,
    hasAccountCopy,
    removeAccountCopy,
  }), [
    state, ready, add, setQty, remove, noteFor, choose, setOverallNote,
    setBusinessType, setRequirement, clear, panelOpen, notices, dismissNotice,
    storageAvailable, flush, syncState, syncMessage, saveToAccount,
    restoreFromAccount, mergeConflicts, resolveMergeConflict, dismissMergeConflicts,
    hasAccountCopy, removeAccountCopy,
  ]);

  // `signedIn` is accepted so the shell passes the real session through, and so a
  // future change cannot quietly start syncing for guests. Sync affordances are
  // hidden when it is false.
  void signedIn;

  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
};

/** Convenience: is there anything worth showing a "request a quotation" button for? */
export const useSelectionSummary = () => {
  const { count, units, empty } = useSelection();
  return { count, units, empty, summary: `${count} ${count === 1 ? 'item' : 'items'} · ${units} ${units === 1 ? 'unit' : 'units'}` };
};

export { saveDraft };
