import { useCallback, useEffect, useState } from 'react';
import { ClipboardList, FileText, RefreshCw, ShieldCheck, Target, Users } from 'lucide-react';
import { cgm, type ForceGetConflict } from '../../lib/cgm';
import { OfflineBanner } from './OfflineBanner';
import { appDialog } from '../AppDialog';
import { useOutsideDismiss } from '../../lib/useOutsideDismiss';
import { RecentItems } from '../RecentItems';

/**
 * CODE Rx — PHANTOM Control Center (Class & Group Management oversight).
 *
 * Server-verified PHANTOM-only area: organizer applications, class approvals,
 * sensitive profile changes, registration-approval delegation, disputes,
 * organizer activity, the module flag and the audit trail. Every action is
 * re-checked server-side and audited; the UI never decides anything.
 */

const card = 'rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5';
const label = 'text-[10px] font-black uppercase tracking-[0.16em] text-slate-400';
const inputClass = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 focus:border-emerald-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-100';

const formatWhen = (value: unknown) => {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

type Tab = 'overview' | 'policies' | 'applications' | 'classes' | 'collections' | 'sensitive' | 'rechoose' | 'moves' | 'force-get' | 'delegation' | 'disputes' | 'organizers' | 'audit';

const TABS: Array<[Tab, string]> = [
  ['overview', 'Overview'],
  ['policies', 'Module settings'],
  ['applications', 'Organizer applications'],
  ['classes', 'Class approvals'],
  ['collections', 'Collection approvals'],
  ['sensitive', 'Sensitive changes'],
  ['rechoose', 'Re-choose requests'],
  ['moves', 'Moves & swaps'],
  ['force-get', 'Force Get Requests'],
  ['delegation', 'Registration delegation'],
  ['disputes', 'Disputes'],
  ['organizers', 'Organizer activity'],
  ['audit', 'Audit trail'],
];

/**
 * The sections where PHANTOM actually decides something. The rest only report,
 * so the queue chip counts these and nothing else.
 */
const QUEUE_TABS: Tab[] = ['applications', 'classes', 'collections', 'sensitive', 'rechoose', 'moves', 'force-get', 'disputes'];

type PhantomRows = Record<Tab, any[] | undefined>;

/**
 * The number on a tab is what ARRIVED since PHANTOM last opened that section, so
 * it disappears the moment the section is viewed. Undecided work is never hidden
 * by that: a section that still has decisions waiting keeps a small amber dot
 * (no number), and the Overview carries the live totals.
 */
const tabBadge = (attention: any, key: Tab): { unseen: number; pending: number } | null => {
  const tab = (attention?.tabs || []).find((entry: any) => entry?.key === key);
  if (!tab) return null;
  const unseen = Number(tab.unseen || 0);
  const pending = Number(tab.pending || 0);
  if (!unseen && !pending) return null;
  return { unseen, pending };
};

/** Everything still waiting on a decision, across every queue. */
const tabQueueTotal = (attention: any) =>
  QUEUE_TABS.reduce((sum, key) => sum + Number(tabBadge(attention, key)?.pending || 0), 0);

const tabBadgeTitle = (badge: { unseen: number; pending: number }) =>
  badge.unseen
    ? (badge.pending
      ? `${badge.unseen} new since you last opened this — ${badge.pending} decision(s) still waiting`
      : `${badge.unseen} new since you last opened this`)
    : `${badge.pending} decision(s) still waiting (nothing new)`;

const POLICY_META: Array<{ key: string; title: string; description: string; valueLabels: Record<string, string> }> = [
  {
    key: 'organizer_application_mode', title: 'Organizer applications',
    description: 'How Society members apply to become organizers.',
    valueLabels: { approval: 'Wait for PHANTOM approval', auto: 'Automatic after email verification', closed: 'Closed — PHANTOM invites only' },
  },
  {
    key: 'class_creation_mode', title: 'Class creation',
    description: 'What happens when an organizer creates a class.',
    valueLabels: { approval: 'Draft, then wait for PHANTOM approval', auto: 'Automatic — active immediately', closed: 'Closed — PHANTOM creates classes' },
  },
  {
    key: 'student_registration_mode', title: 'Student registration',
    description: 'Index number + class entry password sign-ups.',
    valueLabels: { approval: 'Wait for organizer approval', auto: 'Automatic — passkey issued at once', closed: 'Closed — organizers add or import students' },
  },
  {
    key: 'membership_request_mode', title: 'Join &amp; membership requests',
    description: 'Students joining an extra class with an invitation code.',
    valueLabels: { approval: 'Wait for organizer approval', auto: 'Automatic — join instantly', closed: 'Closed — no join requests' },
  },
  {
    key: 'move_approval_mode', title: 'Moving & swapping members',
    description: 'What happens when an organizer moves or swaps a member between groups.',
    valueLabels: { approval: 'Wait for PHANTOM approval', auto: 'Apply immediately' },
  },
  {
    key: 'profile_change_mode', title: 'Profile changes',
    description: 'Student-submitted name, contact and gender corrections.',
    valueLabels: { approval: 'Wait for organizer approval', auto: 'Automatic — applied immediately' },
  },
];

const PoliciesPanel = ({ rows, busy, onSave }: {
  rows: any[];
  busy: boolean;
  onSave: (policies: Array<{ key: string; value: string }>) => Promise<void>;
}) => {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const valueFor = (key: string) => draft[key] || String((rows.find((row) => row.key === key) || {}).value || 'approval');
  return (
    <div className="space-y-3">
      <div className={card}>
        <p className="text-xs font-black uppercase tracking-wider text-emerald-700">Module settings</p>
        <p className="mt-1 text-xs font-medium text-slate-500">Every process below normally waits for an approval — the spec default. Flip any of them to run automatically, or close it entirely. Choices apply module-wide, instantly, and every automatic decision is written to the audit trail.</p>
      </div>
      {POLICY_META.map((policy) => {
        const current = valueFor(policy.key);
        return (
          <div key={policy.key} className={card}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-black text-slate-900">{policy.title}</p>
                <p className="text-xs font-medium text-slate-500">{policy.description}</p>
              </div>
              <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={policy.title}>
                {Object.entries(policy.valueLabels).map(([value, text]) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={current === value}
                    disabled={busy}
                    onClick={() => setDraft((state) => ({ ...state, [policy.key]: value }))}
                    className={`rounded-full px-3 py-1.5 text-[10px] font-black uppercase tracking-wider transition ${current === value ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700'}`}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || !rows.length || !Object.keys(draft).length}
          className="cgm-primary-button"
          onClick={async () => {
            setNote(null);
            try {
              await onSave(Object.entries(draft).map(([key, value]) => ({ key, value })));
              setDraft({});
              setNote('Module settings saved — they apply immediately.');
            } catch (failure: any) { setNote(failure?.message || 'Could not save the settings.'); }
          }}
        >
          Save module settings
        </button>
        {note && <p role="status" className="text-xs font-bold text-emerald-700">{note}</p>}
      </div>
    </div>
  );
};

export const PhantomClassGroups = ({ onExit, embedded, onAttentionChange }: {
  onExit?: () => void;
  embedded?: boolean;
  /** Told when a section is opened, so the control-center badge can follow. */
  onAttentionChange?: () => void;
}) => {
  // The open section lives in the address, so a reload (or a phone reclaiming
  // the tab) reopens the same section instead of the overview.
  const [tab, setTabState] = useState<Tab>(() => {
    const key = String(typeof window === 'undefined' ? '' : window.location.hash).replace('#class-groups/phantom', '').replace(/^\//, '').trim();
    return (TABS.some(([value]) => value === key) ? key : 'overview') as Tab;
  });
  const setTab = (next: Tab) => {
    setTabState(next);
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      try { window.history.replaceState(null, '', `#class-groups/phantom/${next}`); } catch { /* a blocked history is not fatal */ }
    }
  };
  const [overview, setOverview] = useState<any>(null);
  const [rows, setRows] = useState<PhantomRows>({} as PhantomRows);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The Force Get queue row currently expanded, with its full detail payload.
  const [forceGetDetail, setForceGetDetail] = useState<any>(null);
  const [forceGetLoading, setForceGetLoading] = useState(false);
  // The section list is a drawer on small screens; any click off it closes it.
  const [navOpen, setNavOpen] = useState(false);
  useOutsideDismiss(navOpen, () => setNavOpen(false), '.cgm-sidenav, [data-testid="phantom-nav-toggle"]');

  // PHANTOM's attention board: per-section backlog plus "new since you last
  // looked". `null` means "not loaded yet" — tab badges stay hidden rather than
  // flashing a false 0.
  const [attention, setAttention] = useState<any>(null);
  const loadOverview = useCallback(async () => { setOverview(await cgm.phantomOverview().catch(() => null)); }, []);
  const loadAttention = useCallback(async () => {
    setAttention(await cgm.phantomAttention().catch(() => null));
  }, []);

  /**
   * "I have looked at this section." Called when a tab is opened, so that tab's
   * badge clears for this PHANTOM account. The queue itself is untouched — a
   * request that arrives afterwards brings the number straight back.
   */
  const markSeen = useCallback(async (which: Tab) => {
    const data: any = await cgm.phantomAttentionSeen(which).catch(() => null);
    const board = data?.board || data?.data?.board;
    if (board) setAttention(board);
    else await loadAttention();
    // The control center's "Class Groups" tab is the sum of these sections, so
    // it has to fall the moment one of them is opened here.
    onAttentionChange?.();
  }, [loadAttention, onAttentionChange]);
  const loadTab = useCallback(async (which: Tab) => {
    const loaders: Partial<Record<Tab, () => Promise<unknown>>> = {
      policies: () => cgm.phantomPolicies(),
      applications: () => cgm.phantomOrganizerApplications(),
      classes: () => cgm.phantomClasses(),
      collections: () => cgm.phantomCollections(),
      sensitive: () => cgm.phantomSensitiveChanges(),
      rechoose: () => cgm.phantomRechooseRequests(),
      moves: () => cgm.phantomMoveRequests(),
      'force-get': () => cgm.phantomForceGetRequests(),
      delegation: () => cgm.phantomDelegations(),
      disputes: () => cgm.phantomDisputes(),
      organizers: () => cgm.phantomOrganizerActivity(),
      audit: () => cgm.phantomAudit(),
    };
    const load: (() => Promise<any>) | undefined = loaders[which];
    if (!load) { setRows((current) => ({ ...current, [which]: [] })); return; }
    const data = await load().catch(() => null);
    setRows((current) => ({ ...current, [which]: (Array.isArray(data) ? data : data?.data || []) as any[] }));
  }, []);

  // Refresh says it is working instead of looking dead on a slow phone. It
  // reloads the section that is open — never switches back to the overview.
  const [refreshing, setRefreshing] = useState(false);
  const refreshTab = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadOverview(), loadTab(tab), loadAttention()]);
    } finally { setRefreshing(false); }
  }, [loadOverview, loadTab, loadAttention, tab]);

  useEffect(() => { void loadOverview(); void loadAttention(); }, [loadOverview, loadAttention]);
  useEffect(() => {
    void loadTab(tab);
    // Opening a section is what clears its badge — but only once the section is
    // actually on screen, so a failed load does not silently eat the count.
    void markSeen(tab);
  }, [tab, loadTab, markSeen]);

  // Twelve sections do not fit on a phone, so the strip scrolls sideways and
  // this one chip answers "is anything waiting?" without opening every tab.
  const queueWaiting = tabQueueTotal(attention);
  const openFirstQueue = () => {
    const waiting = QUEUE_TABS.find((key) => Number(tabBadge(attention, key)?.pending || 0) > 0);
    setTab(waiting || QUEUE_TABS[0]);
  };

  const act = async (work: () => Promise<unknown>, note: string) => {
    setBusy(true); setMessage(null);
    try { await work(); setMessage(note); await Promise.all([loadOverview(), loadTab(tab), loadAttention()]); }
    catch (failure: any) { setMessage(failure?.message || 'That did not work.'); }
    finally { setBusy(false); }
  };

  const body = (
    <>
          {message && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{message}</p>}

          {/* The module flag is the master switch for everything below — keep
              it visible from every sub-section, not only the overview. */}
          {overview && (
            <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${overview.moduleEnabled ? 'border-emerald-200 bg-emerald-50/60' : 'border-amber-300 bg-amber-50'}`}>
              <div className="flex items-center gap-2.5">
                <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${overview.moduleEnabled ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <p className="text-sm font-black text-slate-900">
                  Module {overview.moduleEnabled ? 'ENABLED' : 'DISABLED'}
                  <span className="ml-2 text-xs font-semibold text-slate-500">{overview.moduleEnabled ? 'routes are live for organizers and students.' : 'every class & group route answers 404 until you enable it.'}</span>
                </p>
                <p className="mt-0.5 text-xs font-semibold text-slate-500">
                  Verification email delivery: {overview.email?.configured
                    ? <span className="text-emerald-700">ready</span>
                    : <span className="text-amber-600">not configured — missing {(overview.email?.missing || []).join(', ')}</span>}
                </p>
              </div>
              <button type="button" disabled={busy} className={overview.moduleEnabled ? 'mini-button text-red-600' : 'cgm-primary-button'} onClick={() => void act(() => cgm.phantomModule(!overview.moduleEnabled), overview.moduleEnabled ? 'Module disabled.' : 'Module enabled.')}>
                {overview.moduleEnabled ? 'Disable module' : 'Enable module'}
              </button>
            </div>
          )}

          {tab === 'policies' && (
            <PoliciesPanel
              rows={rows.policies || []}
              busy={busy}
              onSave={async (policies) => {
                await cgm.phantomSavePolicies(policies);
                await Promise.all([loadOverview(), loadTab('policies')]);
              }}
            />
          )}

          {tab === 'overview' && overview && (
            <>
              <div className={card}>
                <p className={label}>Module</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-black text-slate-900">Class &amp; Group Management is {overview.moduleEnabled ? 'enabled' : 'disabled'}</p>
                    <p className="text-xs font-medium text-slate-500">Disabling hides student and organizer entry points; all data is preserved.</p>
                  </div>
                  <button type="button" disabled={busy} className={overview.moduleEnabled ? 'mini-button text-red-600' : 'cgm-primary-button'} onClick={() => void act(() => cgm.phantomModule(!overview.moduleEnabled), overview.moduleEnabled ? 'Module disabled.' : 'Module enabled.')}>
                    {overview.moduleEnabled ? 'Disable module' : 'Enable module'}
                  </button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ['Classes', (overview.counters?.classes_active || 0) + (overview.counters?.classes_blocked || 0)],
                  ['Members', overview.counters?.students_active],
                  ['Live activities', overview.counters?.activities_live],
                  ['Applications', overview.counters?.organizer_apps],
                  ['Audit (7d)', overview.counters?.audit_week],
                  ['Open queues', Number(attention?.totalPending ?? 0)],
                ].map(([text, value]) => (
                  <div key={String(text)} className="rounded-xl bg-slate-50 p-4">
                    <p className={label}>{text as string}</p>
                    <p className="mt-1 text-2xl font-black text-slate-800">{Number(value || 0)}</p>
                  </div>
                ))}
              </div>
              {/* The tab numbers clear when PHANTOM looks, so the Overview is
                  where the live backlog lives: nothing waiting can go unseen. */}
              {attention && (
                <div className={card}>
                  <p className={label}>Waiting on you</p>
                  {(attention.tabs || []).filter((entry: any) => entry.queue && Number(entry.pending) > 0).length === 0
                    ? <p className="mt-2 text-xs font-medium text-slate-400">Nothing is waiting on PHANTOM right now.</p>
                    : (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {(attention.tabs || []).filter((entry: any) => entry.queue && Number(entry.pending) > 0).map((entry: any) => (
                          <button
                            key={entry.key}
                            type="button"
                            data-testid={`phantom-overview-queue-${entry.key}`}
                            className="mini-button"
                            onClick={() => setTab(entry.key as Tab)}
                          >
                            {entry.label}
                            <span className="ml-1.5 rounded-full bg-slate-900 px-1.5 py-0.5 text-[10px] font-black text-white">{entry.pending}</span>
                            {Number(entry.unseen) > 0 && (
                              <span data-testid={`phantom-overview-new-${entry.key}`} className="ml-1 rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-black text-white">{entry.unseen} new</span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  <p className="mt-3 text-[11px] font-semibold text-slate-400">Tab numbers count what arrived since you last opened that section; this list counts every decision that is still open.</p>
                </div>
              )}
            </>
          )}

          {tab === 'applications' && (
            <ListBlock title="Organizer applications" rows={rows.applications} emptyText="No applications await review."
              render={(row) => (
                <>
                  <div>
                    <p className="text-sm font-black text-slate-800">{row.name} <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-black uppercase text-slate-500">{String(row.status).replace('_', ' ')}</span></p>
                    <p className="text-[11px] font-semibold text-slate-400">{row.institution} · {row.email} · {formatWhen(row.createdAt)}{row.emailVerified ? ' · email verified' : ' · email NOT verified'}</p>
                    {row.motivation && <p className="mt-1 text-xs text-slate-500">“{row.motivation}”</p>}
                    {row.reviewReason && <p className="mt-1 text-xs font-semibold text-amber-600">PHANTOM: {row.reviewReason}</p>}
                  </div>
                  {['pending', 'email_verified'].includes(String(row.status)) && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} className="cgm-primary-button" onClick={() => void act(() => cgm.phantomOrganizerAction(Number(row.id), 'approve'), `${row.name} approved as organizer.`)}>Approve</button>
                      <button type="button" disabled={busy} className="mini-button" onClick={async () => { const reason = await appDialog.prompt({ title: 'Request a correction', label: 'What must the applicant fix?', multiline: true, confirmLabel: 'Send' }); if (reason) await act(() => cgm.phantomOrganizerAction(Number(row.id), 'correction', reason), 'Correction requested.'); }}>Correction</button>
                      <button type="button" disabled={busy} className="mini-button text-red-600" onClick={async () => { const reason = await appDialog.prompt({ title: 'Reject this application', label: 'Rejection reason', multiline: true, confirmLabel: 'Reject' }); if (reason) await act(() => cgm.phantomOrganizerAction(Number(row.id), 'reject', reason), 'Application rejected.'); }}>Reject</button>
                    </div>
                  )}
                  {row.status === 'approved' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} className="mini-button text-amber-600" onClick={async () => { const reason = await appDialog.prompt({ title: 'Suspend this organizer', label: 'Suspension reason', multiline: true, confirmLabel: 'Suspend' }); if (reason) await act(() => cgm.phantomOrganizerAction(Number(row.id), 'suspend', reason), 'Organizer suspended.'); }}>Suspend</button>
                      <button type="button" disabled={busy} className="mini-button text-red-600" onClick={async () => { const reason = await appDialog.prompt({ title: 'Revoke the organizer role', label: 'Revocation reason', multiline: true, confirmLabel: 'Revoke' }); if (reason) await act(() => cgm.phantomOrganizerAction(Number(row.id), 'revoke', reason), 'Organizer role revoked.'); }}>Revoke</button>
                    </div>
                  )}
                  {['suspended', 'correction'].includes(String(row.status)) && (
                    <div className="flex flex-wrap gap-1.5">
                      {row.status === 'suspended' && <button type="button" disabled={busy} className="mini-button" onClick={() => void act(() => cgm.phantomOrganizerAction(Number(row.id), 'reinstate'), 'Organizer reinstated.')}>Reinstate</button>}
                      {row.status === 'correction' && <button type="button" disabled={busy} className="mini-button" onClick={() => void act(() => cgm.phantomOrganizerAction(Number(row.id), 'approve'), 'Application approved.')}>Approve now</button>}
                    </div>
                  )}
                </>
              )}
            />
          )}

          {tab === 'classes' && (
            <ListBlock title="Class approvals" rows={rows.classes} emptyText="No classes await review."
              render={(row) => (
                <>
                  <div>
                    <p className="text-sm font-black text-slate-800">{row.name} <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-black uppercase text-slate-500">{row.status}</span></p>
                    <p className="text-[11px] font-semibold text-slate-400">{row.code} · {row.institution} · organizer {row.createdBy || '—'} · {row.memberCount} members · {formatWhen(row.createdAt)}</p>
                    {row.reviewReason && <p className="mt-1 text-xs font-semibold text-amber-600">Last review: {row.reviewReason}</p>}
                  </div>
                  {row.status === 'pending' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} className="cgm-primary-button" onClick={() => void act(() => cgm.phantomClassAction(Number(row.id), 'approve'), `${row.name} approved — invitations can go live.`)}>Approve</button>
                      <button type="button" disabled={busy} className="mini-button" onClick={async () => { const reason = await appDialog.prompt({ title: 'Request a correction', label: 'What must the organizer fix before resubmitting?', multiline: true, confirmLabel: 'Send' }); if (reason) await act(() => cgm.phantomClassAction(Number(row.id), 'correction', reason), 'Correction requested — the class returns to draft.'); }}>Correction</button>
                      <button type="button" disabled={busy} className="mini-button text-red-600" onClick={async () => { const reason = await appDialog.prompt({ title: 'Reject this class', label: 'Rejection reason', multiline: true, confirmLabel: 'Reject' }); if (reason) await act(() => cgm.phantomClassAction(Number(row.id), 'reject', reason), 'Class rejected.'); }}>Reject</button>
                    </div>
                  )}
                  {row.status === 'active' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} className="mini-button text-amber-600" onClick={async () => { const reason = await appDialog.prompt({ title: 'Suspend this class', label: 'Suspension reason', multiline: true, confirmLabel: 'Suspend' }); if (reason) await act(() => cgm.phantomClassAction(Number(row.id), 'suspend', reason), 'Class suspended.'); }}>Suspend</button>
                      <button type="button" disabled={busy} className="mini-button text-red-600" onClick={() => void act(() => cgm.phantomClassAction(Number(row.id), 'archive'), 'Class archived.')}>Archive</button>
                    </div>
                  )}
                  {row.status === 'suspended' && (
                    <button type="button" disabled={busy} className="mini-button" onClick={() => void act(() => cgm.phantomClassAction(Number(row.id), 'reinstate'), 'Class reinstated.')}>Reinstate</button>
                  )}
                  {row.status === 'draft' && (
                    <div>
                      <p className="text-xs font-semibold text-slate-400">Still a draft — the organizer has not submitted it for approval yet. You can override.</p>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <button type="button" disabled={busy} className="cgm-primary-button" onClick={() => void act(() => cgm.phantomClassAction(Number(row.id), 'approve'), `${row.name} approved (override) — invitations can go live.`)}>Submit &amp; approve (override)</button>
                        <button type="button" disabled={busy} className="mini-button text-red-600" onClick={async () => { const reason = await appDialog.prompt({ title: 'Reject this draft class', label: 'Rejection reason', multiline: true, confirmLabel: 'Reject' }); if (reason) await act(() => cgm.phantomClassAction(Number(row.id), 'reject', reason), 'Draft class rejected.'); }}>Reject</button>
                      </div>
                    </div>
                  )}
                  {row.status === 'rejected' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} className="cgm-primary-button" onClick={() => void act(() => cgm.phantomClassAction(Number(row.id), 'approve'), `${row.name} approved — invitations can go live.`)}>Approve now</button>
                    </div>
                  )}
                </>
              )}
            />
          )}

          {tab === 'collections' && (
            <ListBlock title="Collection approvals" rows={rows.collections} emptyText="No shared workspaces await review."
              render={(row) => {
                const classSources: any[] = row.sources?.classes || [];
                const groupSources: any[] = row.sources?.groups || [];
                const sourceSummary = [
                  ...classSources.map((source) => ({ key: `class-${source.relationship_id}`, label: `${source.name} · ${source.code || `class ${source.class_id}`} · ${source.institution || '—'}`, status: source.source_status, linkStatus: source.status })),
                  ...groupSources.map((source) => ({ key: `group-${source.relationship_id}`, label: `${source.group_name || `Group ${source.position}`} · ${source.activity_name || 'activity'} · ${source.class_name} (${source.class_code})`, status: source.source_status, linkStatus: source.status })),
                ];
                return (
                  <>
                    <div className="min-w-0">
                      <p className="text-sm font-black text-slate-800">{row.name} <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-black uppercase text-amber-800">{row.status}</span></p>
                      <p className="text-[11px] font-semibold text-slate-400">{row.kind === 'classes' ? 'Class collection' : 'Group collection'} · submitted by {row.created_by_label || 'organizer'} · {formatWhen(row.updated_at || row.created_at)}</p>
                      {row.description && <p className="mt-1 text-xs text-slate-600">{row.description}</p>}
                      <div className="mt-2 rounded-xl bg-slate-50 p-3">
                        <p className="text-[9px] font-black uppercase tracking-wider text-slate-500">Linked original sources ({sourceSummary.length})</p>
                        {sourceSummary.length ? <ul className="mt-1 space-y-1">{sourceSummary.map((source) => <li key={source.key} className="text-[11px] font-semibold text-slate-700">{source.label} <span className={source.status === 'active' && source.linkStatus === 'active' ? 'text-emerald-700' : 'text-rose-700'}>· {source.status === 'active' ? source.linkStatus : `source ${source.status}`}</span></li>)}</ul> : <p className="mt-1 text-xs font-semibold text-rose-700">No active source links. Approval will be refused until valid sources are restored.</p>}
                      </div>
                    </div>
                    {row.status === 'pending' && <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} className="cgm-primary-button" onClick={() => void act(() => cgm.phantomCollectionAction(Number(row.id), 'approve'), `${row.name} approved and activated.`)}>Approve collection</button>
                      <button type="button" disabled={busy} className="mini-button text-red-600" onClick={async () => { const reason = await appDialog.prompt({ title: 'Reject this collection', label: 'Rejection reason', multiline: true, confirmLabel: 'Reject' }); if (reason !== null) await act(() => cgm.phantomCollectionAction(Number(row.id), 'reject', reason || undefined), 'Collection rejected.'); }}>Reject</button>
                    </div>}
                  </>
                );
              }}
            />
          )}

          {tab === 'rechoose' && (
            <ListBlock title="Re-choose requests — organizers asking members to start over" rows={rows.rechoose} emptyText="No re-choose requests await review."
              render={(row) => (
                <>
                  <div className="min-w-0">
                    <p className="text-sm font-black text-slate-800">{row.studentName} — choose a group again</p>
                    <p className="text-[11px] font-semibold text-slate-400">
                      {row.className}{row.classCode ? ` (${row.classCode})` : ''} · {row.activityName} · currently {row.groupName || 'unplaced'}
                      {row.indexNumber ? ` · index ${row.indexNumber}` : ''} · {formatWhen(row.createdAt)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Requested by {row.requesterLabel || 'the organizer'}{row.requestedVia ? ` · original placement: ${String(row.requestedVia).replace(/_/g, ' ')}` : ''}
                    </p>
                    {row.reason && <p className="mt-1 text-xs italic text-slate-500">“{row.reason}”</p>}
                    {row.status === 'approved' && <p className="mt-1 text-[11px] font-bold text-emerald-700">Released — the member can pick a group again.</p>}
                    {row.status === 'rejected' && <p className="mt-1 text-[11px] font-bold text-red-600">Rejected{row.reviewReason ? ` — ${row.reviewReason}` : ''}.</p>}
                  </div>
                  {row.status === 'pending' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} data-testid="cgm-phantom-approve-rechoose" className="cgm-primary-button" onClick={() => void act(() => cgm.phantomDecideRechoose(Number(row.id), 'approve'), `${row.studentName} may now choose a group again.`)}>Approve</button>
                      <button type="button" disabled={busy} className="mini-button text-red-600" onClick={async () => { const reason = await appDialog.prompt({ title: 'Reject this re-choose request', label: 'Rejection reason', multiline: true, confirmLabel: 'Reject' }); if (reason !== null) await act(() => cgm.phantomDecideRechoose(Number(row.id), 'reject', reason || undefined), 'Re-choose request rejected.'); }}>Reject</button>
                    </div>
                  )}
                </>
              )}
            />
          )}

          {tab === 'moves' && (
            <ListBlock title="Moves, swaps & removals — organizers cannot change a membership without you" rows={rows.moves} emptyText="No membership-change requests yet."
              render={(row) => (
                <>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-black text-slate-800">
                      {row.kind === 'swap' ? 'Swap' : row.kind === 'remove' ? 'Remove' : 'Move'} · {row.studentName}
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-black uppercase text-slate-500">{String(row.status)}</span>
                    </p>
                    <p className="text-[11px] font-semibold text-slate-400">
                      {row.className}{row.classCode ? ` (${row.classCode})` : ''} · {row.activityName} · {row.kind === 'remove'
                        ? `removing them from ${row.fromGroupName || 'their group'}`
                        : `${row.fromGroupName || 'unplaced'} → ${row.toGroupName || '—'}`}
                      {row.kind === 'swap' && row.partnerName ? ` · swapping with ${row.partnerName} (${row.partnerFromGroupName || '—'})` : ''}
                      {row.indexNumber ? ` · index ${row.indexNumber}` : ''} · {formatWhen(row.createdAt)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">Asked by {row.requesterLabel || 'the organizer'}{row.reason ? `: “${row.reason}”` : ''}</p>
                    {row.status === 'approved' && (
                      <p className="mt-1 text-[11px] font-bold text-emerald-700">
                        Approved{row.reviewerLabel ? ` by ${row.reviewerLabel}` : ''}{row.appliedAt ? ` · applied ${formatWhen(row.appliedAt)}` : ''} — the change is live.
                      </p>
                    )}
                    {row.status === 'rejected' && (
                      <p className="mt-1 text-[11px] font-bold text-red-600">Rejected{row.reviewReason ? ` — ${row.reviewReason}` : ''}. Nobody moved.</p>
                    )}
                  </div>
                  {row.status === 'pending' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} data-testid="cgm-phantom-approve-move" className="cgm-primary-button"
                        onClick={() => void act(() => cgm.phantomDecideMove(Number(row.id), 'approve'), `${row.studentName} — ${row.kind} approved and applied.`)}>
                        Approve &amp; apply
                      </button>
                      <button type="button" disabled={busy} data-testid="cgm-phantom-reject-move" className="mini-button text-red-600"
                        onClick={async () => {
                          const reason = await appDialog.prompt({ title: 'Reject this move', label: 'Why are you rejecting it? (the organizer sees this)', multiline: true, confirmLabel: 'Reject' });
                          if (reason === null) return;
                          await act(() => cgm.phantomDecideMove(Number(row.id), 'reject', String(reason).trim() || undefined), 'Move rejected — nobody moved.');
                        }}>
                        Reject
                      </button>
                    </div>
                  )}
                </>
              )}
            />
          )}

          {tab === 'force-get' && (
            <>
              <ListBlock
                title="Force Get requests — organizers proposing a destination"
                rows={rows['force-get']}
                emptyText="No Force Get requests await review."
                render={(row) => (
                  <>
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-sm font-black text-slate-800">
                        <Target className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                        {row.activityName} · {row.studentCount} student(s) · v{row.version}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-400">
                        Request #{row.id} · {row.className}{row.classCode ? ` (${row.classCode})` : ''} · by {row.requesterLabel || 'the organizer'} · {formatWhen(row.submittedAt)}
                      </p>
                      {row.explanation && <p className="mt-1 text-xs italic text-slate-500">“{row.explanation}”</p>}
                      {row.status !== 'pending' && (
                        <p className={`mt-1 text-[11px] font-bold ${row.status === 'approved' ? 'text-emerald-700' : 'text-red-600'}`}>
                          {String(row.status).toUpperCase()}{row.reviewerLabel ? ` by ${row.reviewerLabel}` : ''}{row.reviewReason ? ` — ${row.reviewReason}` : ''}
                        </p>
                      )}
                      <button
                        type="button"
                        className="mt-1 text-[11px] font-black text-emerald-700 underline decoration-emerald-300"
                        data-testid="cgm-phantom-force-get-detail"
                        onClick={() => {
                          setForceGetLoading(true);
                          void cgm.phantomForceGetRequest(Number(row.id))
                            .then((detail) => setForceGetDetail({ ...detail, queueRow: row }))
                            .catch(() => setForceGetDetail(null))
                            .finally(() => setForceGetLoading(false));
                        }}
                      >
                        {forceGetLoading ? 'Loading detail…' : 'View full detail'}
                      </button>
                    </div>
                    {row.status === 'pending' && (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          data-testid="cgm-phantom-approve-force-get"
                          className="cgm-primary-button"
                          onClick={() => void act(
                            () => cgm.phantomDecideForceGet(Number(row.id), 'approve', undefined, Number(row.version)),
                            `Force Get v${row.version} approved — the designations now reserve those seats.`,
                          )}
                        >Approve</button>
                        <button
                          type="button"
                          disabled={busy}
                          className="mini-button text-red-600"
                          data-testid="cgm-phantom-reject-force-get"
                          onClick={async () => {
                            const reason = await appDialog.prompt({ title: 'Reject this Force Get request', label: 'Why are you rejecting it? (the organizer sees this)', multiline: true, confirmLabel: 'Reject' });
                            if (reason === null) return;
                            if (!String(reason).trim()) { setMessage('A rejection needs a reason.'); return; }
                            await act(() => cgm.phantomDecideForceGet(Number(row.id), 'reject', String(reason).trim(), Number(row.version)), 'Force Get request rejected.');
                          }}
                        >Reject</button>
                      </div>
                    )}
                  </>
                )}
              />
              {forceGetDetail && (
                <div className={card} data-testid="cgm-phantom-force-get-panel">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className={label}>Request #{forceGetDetail.request?.id} · version {forceGetDetail.request?.version}</p>
                      <p className="mt-1 text-sm font-black text-slate-900">{forceGetDetail.request?.activityName} — {forceGetDetail.request?.className}</p>
                      <p className="text-[11px] font-semibold text-slate-400">
                        {forceGetDetail.request?.studentCount} student(s) · organizer {forceGetDetail.request?.requesterLabel || '—'} · submitted {formatWhen(forceGetDetail.request?.submittedAt)}
                      </p>
                    </div>
                    <button type="button" className="mini-button" onClick={() => setForceGetDetail(null)}>Close detail</button>
                  </div>
                  {forceGetDetail.request?.explanation && (
                    <p className="mt-2 rounded-xl bg-slate-50 px-3 py-2 text-xs italic text-slate-600">“{forceGetDetail.request.explanation}”</p>
                  )}
                  {(forceGetDetail.conflicts || []).length > 0 && (
                    <div className="mt-2 space-y-1.5 rounded-xl bg-red-50 px-3 py-2" data-testid="cgm-phantom-force-get-conflict">
                      <p className="text-[10px] font-black uppercase tracking-[0.14em] text-red-700">
                        Approval is blocked — the proposed composition breaks this activity's rules
                      </p>
                      {(forceGetDetail.conflicts || []).map((conflict: ForceGetConflict) => (
                        <div key={`${conflict.kind}-${conflict.groupId}`} className="text-[11px] font-bold text-red-700">
                          <p>
                            <span className="font-black">{conflict.kind === 'gender' ? 'Gender separation' : 'Capacity'} · {conflict.groupName}</span>
                            {' — '}{conflict.message}
                          </p>
                          {conflict.pools?.length > 0 && (
                            <p className="font-semibold text-red-600">Pools involved: {conflict.pools.join(' + ')}</p>
                          )}
                          <ul className="mt-0.5 space-y-0.5">
                            {(conflict.students || []).map((student: ForceGetConflict['students'][number], index: number) => (
                              <li key={`${student.studentId}-${student.role}-${index}`} className="font-semibold text-red-600">
                                {student.fullName || `student #${student.studentId}`} · {student.gender} ·{' '}
                                {student.role === 'proposed' ? 'in this proposal'
                                  : student.role === 'reserved' ? 'holds a reserved approved seat here'
                                    : 'already a member of this group'}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                      <p className="text-[10px] font-bold text-red-600">
                        Reject the request and ask the organizer for a same-pool revision, or change the activity's gender rule first.
                        Approving is refused until the conflict is gone.
                      </p>
                    </div>
                  )}
                  {forceGetDetail.genderRule === 'separate' && forceGetDetail.canApprove === false && (forceGetDetail.conflicts || []).length === 0 && (
                    <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-[11px] font-bold text-red-700">
                      Approval is blocked by an invalid row — reject and ask the organizer to revise.
                    </p>
                  )}
                  {Number(forceGetDetail.invalidItems || 0) > 0 && (
                    <p className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-[11px] font-bold text-red-700">
                      {forceGetDetail.invalidItems} row(s) are no longer valid (ineligible student or deleted group) — reject and ask for a revision.
                    </p>
                  )}
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {(forceGetDetail.groups || []).map((bucket: any) => (
                      <div key={bucket.groupId} className={`rounded-xl border px-3 py-2 ${bucket.conflict || bucket.genderConflict ? 'border-red-200 bg-red-50' : 'border-slate-100 bg-slate-50'}`}>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-black text-slate-900">{bucket.groupName}</p>
                          <p className={`text-[11px] font-black ${bucket.conflict ? 'text-red-600' : 'text-slate-500'}`}>
                            {bucket.size} now → +{bucket.projected} = {bucket.projectedTotal}/{bucket.capacity ?? '∞'}
                            {bucket.reserved ? ` · ${bucket.reserved} reserved` : ''}
                          </p>
                        </div>
                        <ul className="mt-1 space-y-0.5">
                          {(bucket.students || []).map((student: any) => (
                            <li key={`${student.studentId || `row-${student.rosterEntryId}`}`} className="text-[11px] font-semibold text-slate-600">
                              {student.fullName}
                              {student.unregistered ? (
                                <span className="text-sky-700" data-testid="cgm-phantom-force-get-unregistered">
                                  {' '}· on the class roster, not registered yet — the seat is held and becomes theirs when they register
                                </span>
                              ) : (
                                <>
                                  <span className="text-slate-400"> · now {student.currentGroupName || 'unplaced'}</span>
                                  <span className="text-slate-400"> · {student.sampled ? 'sampled' : 'not sampled yet'}</span>
                                  {student.rechooseState ? <span className="text-amber-600"> · re-choose {student.rechooseState}</span> : null}
                                </>
                              )}
                            </li>
                          ))}
                        </ul>
                        {forceGetDetail.genderRule === 'separate' && (
                          <p className="mt-1 text-[10px] font-black text-slate-500">
                            Gender pools: {(bucket.genderPools || []).length
                              ? (bucket.genderPools || []).join(' + ')
                              : 'none yet (empty group)'}
                            {bucket.genderConflict ? ' — this would MIX pools' : ''}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-[10px] font-semibold text-slate-400">
                    Approving creates designations only — nobody is moved. Each student is placed in the approved group when they sample,
                    and students who already have a group keep it until their own approved Re-choose releases it.
                    A row marked "not registered yet" gets a held seat instead: it counts for capacity and gender, and becomes that
                    student's own designation the moment they register.
                  </p>
                </div>
              )}
            </>
          )}

          {tab === 'sensitive' && (
            <ListBlock title="Sensitive profile changes" rows={rows.sensitive} emptyText="No sensitive changes await review."
              render={(row) => (
                <>
                  <div>
                    <p className="text-sm font-black text-slate-800">{row.studentName} — {String(row.field).replace(/_/g, ' ')}</p>
                    <p className="text-[11px] font-semibold text-slate-400"><span className="line-through">{row.oldValue || '—'}</span> → <span className="text-emerald-700">{row.newValue}</span> · index {row.indexNumber} · {formatWhen(row.createdAt)}</p>
                    {row.reason && <p className="mt-1 text-xs text-slate-500">“{row.reason}”</p>}
                    {row.status !== 'pending' && (
                      <p className={`mt-1 text-[11px] font-bold ${row.status === 'approved' ? 'text-emerald-700' : 'text-red-600'}`}>
                        {String(row.status).toUpperCase()}{row.reviewerLabel ? ` by ${row.reviewerLabel}` : ''}{row.reviewedAt ? ` · ${formatWhen(row.reviewedAt)}` : ''}{row.reviewReason ? ` — ${row.reviewReason}` : ''}
                      </p>
                    )}
                  </div>
                  {row.status === 'pending' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} className="cgm-primary-button" onClick={() => void act(() => cgm.phantomDecideSensitiveChange(Number(row.id), 'approve'), 'Change applied to the permanent identity.')}>Approve</button>
                      <button type="button" disabled={busy} className="mini-button text-red-600" onClick={async () => { const reason = await appDialog.prompt({ title: 'Reject this change', label: 'Rejection reason', multiline: true, confirmLabel: 'Reject' }); if (reason) await act(() => cgm.phantomDecideSensitiveChange(Number(row.id), 'reject', reason), 'Change rejected.'); }}>Reject</button>
                    </div>
                  )}
                </>
              )}
            />
          )}

          {tab === 'delegation' && <DelegationTab rows={rows.delegation} act={act} busy={busy} />}

          {tab === 'disputes' && (
            <ListBlock title="Reported announcements" rows={rows.disputes} emptyText="No open disputes."
              render={(row) => (
                <>
                  <div>
                    <p className="text-sm font-black text-slate-800">{row.title}</p>
                    <p className="text-[11px] font-semibold text-slate-400">{row.className} · reported {formatWhen(row.createdAt)} · <span className="uppercase">{row.status}</span></p>
                    {row.excerpt && <p className="mt-1 text-xs text-slate-500">“{row.excerpt}”</p>}
                    {row.reason && <p className="mt-1 text-xs font-semibold text-amber-600">Reason: {row.reason}</p>}
                  </div>
                  {row.status === 'open' && (
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" disabled={busy} className="mini-button" onClick={() => void act(() => cgm.phantomResolveDispute(Number(row.id), 'dismiss'), 'Report dismissed.')}>Dismiss</button>
                      <button type="button" disabled={busy} className="mini-button text-red-600" onClick={() => void act(() => cgm.phantomResolveDispute(Number(row.id), 'remove'), 'Announcement removed and report resolved.')}>Remove post</button>
                    </div>
                  )}
                </>
              )}
            />
          )}

          {tab === 'organizers' && (
            <ListBlock title="Organizer activity" rows={rows.organizers} emptyText="No organizer activity yet."
              render={(row) => (
                <div className="flex w-full flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-black text-slate-800">{row.name}</p>
                    <p className="text-[11px] font-semibold text-slate-400">{row.email} · {row.classesOrganized} class(es) · {row.studentsManaged} students · last action {formatWhen(row.lastActionAt)}</p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase ${row.status === 'active' || row.status === 'approved' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{String(row.status).replace('_', ' ')}</span>
                </div>
              )}
            />
          )}

          {tab === 'audit' && (
            <ListBlock title="Audit trail" rows={rows.audit} emptyText="No class & group events recorded yet."
              render={(row) => (
                <div className="flex w-full flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-700">{auditAction(row)}</p>
                    <p className="text-[11px] font-semibold text-slate-400">{auditActor(row)} · {auditTarget(row)}</p>
                  </div>
                  <span className="text-xs font-bold text-slate-400">{formatWhen(auditWhen(row))}</span>
                </div>
              )}
            />
          )}
    </>
  );

  if (embedded) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-black text-slate-900">Class &amp; Group Management oversight</p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="phantom-queue-chip"
              onClick={openFirstQueue}
              title={queueWaiting
                ? `${queueWaiting} decision(s) waiting across the queues`
                : 'No decision is waiting right now'}
              aria-label={queueWaiting
                ? `Queues — ${queueWaiting} decision(s) waiting. Open the first queue that needs you.`
                : 'Queues — nothing waiting. Open the queue sections.'}
              className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-black uppercase tracking-wider ${queueWaiting ? 'bg-amber-500 text-white' : 'bg-slate-100 text-slate-600'}`}
            >
              Queues ({queueWaiting})
            </button>
            <div
              role="tablist"
              aria-label="PHANTOM sections"
              data-testid="phantom-tabstrip"
              className="flex min-w-0 max-w-full items-center gap-1.5 overflow-x-auto pb-1 md:flex-wrap md:overflow-visible md:pb-0"
            >
            {TABS.map(([key, text]) => {
              const badge = tabBadge(attention, key);
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`phantom-tab-${key}`}
                  onClick={() => setTab(key)}
                  title={badge ? tabBadgeTitle(badge) : text}
                  className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[10px] font-black uppercase tracking-wider transition ${active ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700'}`}
                >
                  <span>{text}</span>
                  {badge && Boolean(badge.unseen) && (
                    <span
                      data-testid={`phantom-tab-badge-${key}`}
                      aria-label={`${badge.unseen} new ${badge.unseen === 1 ? 'item' : 'items'} in ${text}`}
                      className={`min-w-[1.1rem] rounded-full px-1.5 py-0.5 text-center text-[10px] font-black ${active ? 'bg-white text-emerald-700' : 'bg-rose-600 text-white'}`}
                    >
                      {badge.unseen}
                    </span>
                  )}
                  {badge && !badge.unseen && Boolean(badge.pending) && (
                    <span
                      aria-hidden="true"
                      data-testid={`phantom-tab-waiting-${key}`}
                      className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-white/80' : 'bg-amber-500'}`}
                    />
                  )}
                </button>
              );
            })}
            </div>
          </div>
        </div>
        {body}
      </div>
    );
  }

  return (
    <div className="cgm-shell">
      <OfflineBanner />
      <header className="cgm-topbar">
        <div className="flex items-center gap-3">
          <button
            type="button"
            data-testid="phantom-nav-toggle"
            className="cgm-nav-toggle"
            aria-expanded={navOpen}
            aria-label="Toggle PHANTOM navigation"
            onClick={() => setNavOpen((open) => !open)}
          >
            <ShieldCheck className="h-4 w-4" />
          </button>
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-slate-900 text-white"><ShieldCheck className="h-5 w-5" /></span>
          <div>
            <p className="text-sm font-black text-slate-900">PHANTOM — Class &amp; Group Oversight</p>
            <p className="text-[11px] font-semibold text-slate-400">Every decision is re-verified server-side and audited</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="mini-button"
            data-testid="cgm-phantom-refresh"
            onClick={() => { void refreshTab(); }}
            disabled={refreshing}
            aria-busy={refreshing}
            aria-label={refreshing ? 'Refreshing' : 'Refresh this section'}
            title="Refresh this section — you stay where you are"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button type="button" className="mini-button" onClick={onExit}>Exit</button>
        </div>
      </header>

      <div className="cgm-body">
        <nav className={`cgm-sidenav ${navOpen ? 'cgm-sidenav--open' : ''}`} aria-label="PHANTOM sections">
          {TABS.map(([key, text]) => (
            <button
              key={key}
              type="button"
              onClick={() => { setTab(key); setNavOpen(false); }}
              aria-current={tab === key ? 'page' : undefined}
              className={`cgm-side-link ${tab === key ? 'cgm-side-link--active' : ''}`}
            >
              {key === 'overview' ? <ShieldCheck className="h-4 w-4" /> : key === 'audit' ? <FileText className="h-4 w-4" /> : key === 'organizers' ? <Users className="h-4 w-4" /> : <ClipboardList className="h-4 w-4" />}
              <span className="flex-1 text-left">{text}</span>
              {(() => {
                const badge = tabBadge(attention, key);
                if (!badge) return null;
                if (!badge.unseen) {
                  return <span aria-hidden="true" data-testid={`phantom-nav-waiting-${key}`} title={tabBadgeTitle(badge)} className="h-1.5 w-1.5 rounded-full bg-amber-500" />;
                }
                return (
                  <span
                    data-testid={`phantom-nav-badge-${key}`}
                    aria-label={`${badge.unseen} new ${badge.unseen === 1 ? 'item' : 'items'} in ${text}`}
                    title={tabBadgeTitle(badge)}
                    className="rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-black text-white"
                  >
                    {badge.unseen}
                  </span>
                );
              })()}
            </button>
          ))}
        </nav>

        <main className="cgm-main space-y-5">{body}</main>
      </div>
    </div>
  );
};

/**
 * Every oversight list shows the LATEST FIVE entries with one control to reveal
 * the rest — the same rule the rest of the app follows (see ListReveal).
 */
const ListBlock = ({ title, rows, emptyText, render }: { title: string; rows?: any[]; emptyText: string; render: (row: any) => React.ReactNode }) => (
  <div className={card}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className={label}>{title}</p>
      {rows !== undefined && rows.length > 0 && (
        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">{rows.length} total</span>
      )}
    </div>
    {rows === undefined && <p className="mt-2 text-sm font-semibold text-slate-400">Loading…</p>}
    {rows !== undefined && rows.length === 0 && <p className="mt-2 text-xs font-medium text-slate-400">{emptyText}</p>}
    <ul className="divide-y divide-slate-100">
      <RecentItems
        items={rows || []}
        label="entries"
        testId="cgm-phantom-list-reveal"
        render={(row, index) => (
          <li key={row.id ?? index} className="flex flex-wrap items-center justify-between gap-3 py-3.5">{render(row)}</li>
        )}
      />
    </ul>
  </div>
);

/**
 * The audit trail is the record of record, so it never prints a placeholder:
 * every row names its actor, its target and its moment. Older rows written
 * before entity ids were recorded say what they were about instead of "—".
 */
const auditActor = (row: any) => row.actor || row.actor_label || row.actorType || 'System';
const auditAction = (row: any) => String(row.action || '').replace(/[._]/g, ' ').replace(/^cgm /, '');
const auditTarget = (row: any) => {
  const type = row.entityType || row.entity_type || '';
  const rawId = row.entityId ?? row.entity_id;
  const id = rawId === null || rawId === undefined || rawId === '' ? null : String(rawId);
  const parts: string[] = [];
  if (type) parts.push(`${String(type).replace(/_/g, ' ')}${id ? ` #${id}` : ''}`);
  if (row.classId || row.class_id) parts.push(`class #${row.classId || row.class_id}`);
  if (row.activityId || row.activity_id) parts.push(`activity #${row.activityId || row.activity_id}`);
  return parts.length ? parts.join(' · ') : (row.context?.reason || row.context?.message || 'module-wide');
};
const auditWhen = (row: any) => row.createdAt || row.created_at || row.reviewedAt || row.reviewed_at || null;

const DelegationTab = ({ rows, act, busy }: { rows?: any[]; act: (work: () => Promise<unknown>, note: string) => Promise<void>; busy: boolean }) => {
  const [memberId, setMemberId] = useState('');
  const [classId, setClassId] = useState('');
  const [maxBatch, setMaxBatch] = useState('');
  return (
    <>
      <div className={card}>
        <p className={label}>Delegate registration approvals</p>
        <p className="mt-1 text-xs font-medium text-slate-500">Let a trusted member approve student registrations for one class. Optional per-batch cap. Revocation is immediate; every delegated approval is audited.</p>
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            await act(() => cgm.phantomGrantDelegation({
              memberId: Number(memberId),
              classId: Number(classId),
              ...(maxBatch ? { maxBatch: Number(maxBatch) } : {}),
            }), 'Delegation granted.');
            setMemberId(''); setClassId(''); setMaxBatch('');
          }}
        >
          <div><label className={label} htmlFor="cgm-del-member">Member id</label><input id="cgm-del-member" required type="number" min="1" className={`${inputClass} mt-1 w-32`} value={memberId} onChange={(event) => setMemberId(event.target.value)} /></div>
          <div><label className={label} htmlFor="cgm-del-class">Class id</label><input id="cgm-del-class" required type="number" min="1" className={`${inputClass} mt-1 w-32`} value={classId} onChange={(event) => setClassId(event.target.value)} /></div>
          <div><label className={label} htmlFor="cgm-del-max">Max approvals (optional)</label><input id="cgm-del-max" type="number" min="1" className={`${inputClass} mt-1 w-40`} value={maxBatch} onChange={(event) => setMaxBatch(event.target.value)} /></div>
          <button type="submit" disabled={busy} className="cgm-primary-button">Grant</button>
        </form>
      </div>
      <ListBlock title="Delegations" rows={rows} emptyText="No delegations granted."
        render={(row) => (
          <>
            <div>
              <p className="text-sm font-black text-slate-800">{row.memberName || `Member #${row.memberId}`} → {row.className || `Class #${row.classId}`}</p>
              <p className="text-[11px] font-semibold text-slate-400">{row.maxBatch ? `max ${row.maxBatch} approvals` : 'unlimited approvals'} · {row.approvalsUsed} used · granted {formatWhen(row.createdAt)}{row.status !== 'active' ? ` · ${row.status}` : ''}</p>
            </div>
            {row.status === 'active' && (
              <button type="button" disabled={busy} className="mini-button text-red-600" onClick={() => void act(() => cgm.phantomRevokeDelegation(Number(row.id)), 'Delegation revoked.')}>Revoke</button>
            )}
          </>
        )}
      />
    </>
  );
};
