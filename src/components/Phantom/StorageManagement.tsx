/**
 * CODE Rx — PHANTOM Storage Management Centre (M14).
 *
 * Platform-wide storage control, not a Splash screen with a settings tab. Ten
 * sections, all reading live data from the storage service:
 *
 *   Overview · Creators · Capacity & Allocations · Files & Assets ·
 *   Cleanup Centre · Cleanup Policies · Storage Alerts · Analytics ·
 *   Provider Resources · Audit History
 *
 * The rule this screen tries hardest to keep: never state a number it does not
 * have. Cloudflare R2 does not expose bucket capacity to a Worker, so the
 * capacity card says "Unavailable" and explains why, rather than showing a
 * plausible figure. Likewise a switch that would need a scheduler says so.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity, AlertTriangle, ArchiveRestore, BarChart3, Check, CircleAlert, Database,
  FileSearch, HardDrive, History, Layers, Lock, Play, RefreshCw, ScanSearch, Search,
  ShieldAlert, SlidersHorizontal, Users, WifiOff,
} from 'lucide-react';
import {
  bytesLabel, storage,
  type CleanupCandidate, type CleanupRun, type CreatorRow, type FileRow, type ResourceRow,
  type StorageAlert, type StorageOverview, type StorageSettings,
} from '../../lib/storage';

type Section =
  | 'overview' | 'creators' | 'capacity' | 'files' | 'cleanup'
  | 'policies' | 'alerts' | 'analytics' | 'resources' | 'audit';

const SECTIONS: Array<{ id: Section; label: string; icon: any }> = [
  { id: 'overview', label: 'Overview', icon: HardDrive },
  { id: 'creators', label: 'Creators', icon: Users },
  { id: 'capacity', label: 'Capacity & Allocations', icon: Layers },
  { id: 'files', label: 'Files & Assets', icon: FileSearch },
  { id: 'cleanup', label: 'Cleanup Centre', icon: ArchiveRestore },
  { id: 'policies', label: 'Cleanup Policies', icon: SlidersHorizontal },
  { id: 'alerts', label: 'Storage Alerts', icon: AlertTriangle },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'resources', label: 'Provider Resources', icon: Database },
  { id: 'audit', label: 'Audit History', icon: History },
];

/** The fifteen cleanup switches, A–O, and what each one really does. */
const CLEANUP_TOGGLES: Array<{
  key: string; letter: string; label: string; detail: string; status?: 'unsupported' | 'locked';
}> = [
  { key: 'autoCleanup', letter: 'A', label: 'Automatic cleanup', detail: 'Run a cleanup without a person pressing preview first. Off by default; a run always needs a preview and an approval.' },
  { key: 'oldFileCleanup', letter: 'B', label: 'Old files', detail: 'Consider files older than the minimum age in the policy.' },
  { key: 'largeFileCleanup', letter: 'C', label: 'Large files', detail: 'Consider files above the policy size ceiling.' },
  { key: 'orphanCleanup', letter: 'D', label: 'Orphaned files', detail: 'Consider files no feature references. Off by default: an orphan is a question, not a verdict.' },
  { key: 'tempUploadCleanup', letter: 'E', label: 'Temporary uploads', detail: 'Consider uploads that never finished. They hold a reservation, so this is safety, not housekeeping.' },
  { key: 'duplicateReview', letter: 'F', label: 'Duplicate review', detail: 'Flag files that share a SHA-256 so a human can decide, rather than deleting one of them.' },
  { key: 'archiveBeforeDelete', letter: 'G', label: 'Archive before deleting', detail: 'Quarantine first; the bytes stay and the file can be restored.' },
  { key: 'cleanupBeforeUpload', letter: 'H', label: 'Cleanup before upload', detail: 'When a creator is at their quota, offer them eligible files to clean before refusing the upload.' },
  { key: 'alertsEnabled', letter: 'I', label: 'Storage alerts', detail: 'Raise and de-duplicate threshold alerts.' },
  { key: 'quotaEnforcement', letter: 'J', label: 'Quota enforcement', detail: 'Always on: the upload path is where a quota is actually enforced.' },
  { key: 'blockUploadAtQuota', letter: 'K', label: 'Block uploads at quota', detail: 'Refuse a new file when the creator has no allowance left. Reducing a quota never deletes anything.' },
  { key: 'scheduledReports', letter: 'L', label: 'Scheduled reports', detail: 'Would need a scheduled job, which this deployment does not run.', status: 'unsupported' },
  { key: 'usageMonitoring', letter: 'M', label: 'Usage monitoring', detail: 'Capture usage snapshots so the analytics section has real history.' },
  { key: 'providerCapacityMonitoring', letter: 'N', label: 'Provider capacity monitoring', detail: 'R2 does not report bucket capacity to a Worker, so there is nothing to monitor.', status: 'unsupported' },
  { key: 'cleanupPreviewRequired', letter: 'O', label: 'Preview before deleting', detail: 'An integrity guard: a permanent delete cannot happen without a preview.', status: 'locked' },
];

const card = 'rounded-2xl border border-slate-200 bg-white p-4';
const field = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500';
const label = 'text-[10px] font-black uppercase tracking-widest text-slate-500';
const button = 'inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] font-black uppercase tracking-wide text-slate-700 disabled:opacity-50';
const primary = 'inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-[11px] font-black uppercase tracking-wide text-white disabled:opacity-50';

const Stat = ({ title, value, hint, tone = 'slate' }: { title: string; value: string; hint?: string; tone?: 'slate' | 'emerald' | 'amber' | 'red' | 'muted' }) => {
  const tones: Record<string, string> = {
    slate: 'text-slate-900', emerald: 'text-emerald-700', amber: 'text-amber-700',
    red: 'text-red-700', muted: 'text-slate-400',
  };
  return (
    <div className={card}>
      <p className={label}>{title}</p>
      <p className={`mt-1 text-xl font-black ${tones[tone]}`}>{value}</p>
      {hint ? <p className="mt-1 text-[11px] font-semibold leading-5 text-slate-500">{hint}</p> : null}
    </div>
  );
};

const StatusPill = ({ status }: { status: string }) => {
  const style = status === 'active' ? 'bg-emerald-100 text-emerald-800'
    : status === 'quarantined' ? 'bg-amber-100 text-amber-900'
      : status === 'deleted' ? 'bg-slate-200 text-slate-600'
        : status === 'failed' ? 'bg-red-100 text-red-700'
          : 'bg-sky-100 text-sky-800';
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${style}`}>{status}</span>;
};

export const StorageManagement = () => {
  const [section, setSection] = useState<Section>('overview');
  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [settings, setSettings] = useState<StorageSettings | null>(null);
  const [creators, setCreators] = useState<CreatorRow[]>([]);
  const [defaultQuota, setDefaultQuota] = useState(0);
  const [unclassifiedNote, setUnclassifiedNote] = useState('');
  const [files, setFiles] = useState<FileRow[]>([]);
  const [candidates, setCandidates] = useState<CleanupCandidate[]>([]);
  const [runs, setRuns] = useState<CleanupRun[]>([]);
  const [alerts, setAlerts] = useState<StorageAlert[]>([]);
  const [analytics, setAnalytics] = useState<any>(null);
  const [resources, setResources] = useState<{ provider: any; resources: ResourceRow[]; unsupported: string[]; expansionRequires: string } | null>(null);
  const [audit, setAudit] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Files & Assets filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [refFilter, setRefFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [sort, setSort] = useState<'newest' | 'largest' | 'oldest' | 'creator'>('newest');

  // Cleanup controls
  const [cleanupOlderThan, setCleanupOlderThan] = useState(30);
  const [cleanupRefStatus, setCleanupRefStatus] = useState('unreferenced');
  const [cleanupReason, setCleanupReason] = useState('');
  const [activeRun, setActiveRun] = useState<{ id: number; candidates: number; bytes: number } | null>(null);
  const [confirmRunId, setConfirmRunId] = useState('');

  const [auditFilter, setAuditFilter] = useState('');
  const [reconcileReport, setReconcileReport] = useState<any>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const refreshOverview = useCallback(async () => {
    const next = await storage.overview();
    if (mounted.current) setOverview(next);
  }, []);

  const loadSection = useCallback(async (target: Section) => {
    setError(null);
    try {
      if (target === 'overview') await refreshOverview();
      if (target === 'capacity') {
        const [nextSettings, nextOverview] = await Promise.all([storage.settings(), storage.overview()]);
        if (!mounted.current) return;
        setSettings(nextSettings.settings);
        setOverview(nextOverview);
      }
      if (target === 'creators') {
        const next = await storage.creators();
        if (!mounted.current) return;
        setCreators(next.creators);
        setDefaultQuota(next.defaultQuotaBytes);
        setUnclassifiedNote(next.unclassifiedNote);
      }
      if (target === 'files') {
        const next = await storage.files({ search, status: statusFilter, refStatus: refFilter, ownerStatus: ownerFilter, sort, limit: 200 });
        if (mounted.current) setFiles(next.files);
      }
      if (target === 'cleanup') {
        const [nextRuns, nextCandidates] = await Promise.all([
          storage.cleanupRuns(),
          storage.candidates({ olderThanDays: cleanupOlderThan }),
        ]);
        if (!mounted.current) return;
        setRuns(nextRuns.runs);
        setCandidates(nextCandidates.candidates);
      }
      if (target === 'policies') {
        const next = await storage.settings();
        if (mounted.current) setSettings(next.settings);
      }
      if (target === 'alerts') {
        const next = await storage.alerts();
        if (mounted.current) setAlerts(next.alerts);
      }
      if (target === 'analytics') {
        const next = await storage.analytics();
        if (mounted.current) setAnalytics(next);
      }
      if (target === 'resources') {
        const next = await storage.resources();
        if (mounted.current) setResources(next);
      }
      if (target === 'audit') {
        const next = await storage.audit({ action: auditFilter, limit: 200 });
        if (mounted.current) setAudit(next.audit);
      }
    } catch (failure: any) {
      if (mounted.current) setError(failure?.message || 'That storage view could not be loaded.');
    }
  }, [auditFilter, cleanupOlderThan, ownerFilter, refFilter, refreshOverview, search, sort, statusFilter]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const next = await storage.overview();
        if (!cancelled && mounted.current) {
          setOverview(next);
          setError(null);
        }
      } catch (failure: any) {
        if (!cancelled && mounted.current) setError(failure?.message || 'The storage centre could not be opened.');
      } finally {
        if (!cancelled && mounted.current) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (section === 'overview') return;
    void loadSection(section);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  const run = async (key: string, action: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    setNotice(null);
    setError(null);
    try { await action(); }
    catch (failure: any) { if (mounted.current) setError(failure?.message || 'That action could not be completed.'); }
    finally { if (mounted.current) setBusy(null); }
  };

  const saveSettings = async (patch: Record<string, unknown>, message: string) => {
    await run('settings', async () => {
      const next = await storage.saveSettings(patch);
      if (!mounted.current) return;
      setSettings(next.settings);
      setNotice(message);
      await refreshOverview();
    });
  };

  const previewCleanup = async () => {
    await run('preview', async () => {
      const result = await storage.previewCleanup({
        olderThanDays: cleanupOlderThan,
        refStatus: cleanupRefStatus || undefined,
        reason: cleanupReason || undefined,
      });
      if (!mounted.current) return;
      setActiveRun(result.run);
      setConfirmRunId('');
      setNotice(`Preview ${result.run.id}: ${result.run.candidates} file(s), ${bytesLabel(result.run.bytes)}. Nothing has been changed yet.`);
      await loadSection('cleanup');
    });
  };

  const executeCleanup = async () => {
    if (!activeRun) return;
    await run('execute', async () => {
      const result = await storage.executeCleanup(activeRun.id, { confirmRunId: Number(confirmRunId), reason: cleanupReason || undefined });
      if (!mounted.current) return;
      setNotice(`Run ${activeRun.id}: ${result.run.archived} archived, ${result.run.deleted} deleted, ${result.run.failed} failed, ${result.run.skipped} skipped.`);
      setActiveRun(null);
      setConfirmRunId('');
      await loadSection('cleanup');
      await refreshOverview();
    });
  };

  if (loading) {
    return (
      <div className="p-6" data-testid="storage-management-loading">
        <p className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">Opening the storage centre…</p>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="storage-management">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-700">PHANTOM</p>
          <h2 className="text-xl font-black text-slate-900">Storage Management</h2>
          <p className="text-xs font-semibold text-slate-500">
            Platform-wide: every feature's files, every creator's allowance, and one honest answer about capacity.
          </p>
        </div>
        <button type="button" className={button} onClick={() => void run('refresh', async () => { await refreshOverview(); await loadSection(section); })} disabled={busy !== null} data-testid="storage-refresh">
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </header>

      {notice ? <p className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800" role="status" data-testid="storage-notice">{notice}</p> : null}
      {error ? <p className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-bold text-red-700" role="alert" data-testid="storage-error">{error}</p> : null}

      <nav className="flex flex-wrap gap-1 rounded-2xl bg-slate-100 p-1" data-testid="storage-sections">
        {SECTIONS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => { setSection(entry.id); setNotice(null); }}
            data-testid={`storage-section-${entry.id}`}
            aria-pressed={section === entry.id}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[11px] font-black ${section === entry.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
          >
            <entry.icon className="h-3.5 w-3.5" /> {entry.label}
          </button>
        ))}
      </nav>

      {/* ------------------------------------------------------------------ */}
      {section === 'overview' && overview ? (
        <section className="space-y-4" data-testid="storage-overview">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Stat
              title="Provider capacity"
              value={overview.capacity.capacityUnavailable ? 'Unavailable' : bytesLabel(overview.capacity.providerReportedBytes)}
              hint={overview.capacity.capacityUnavailable
                ? 'Cloudflare R2 does not report bucket capacity to a Worker. No figure is invented here.'
                : `Reported by the provider on ${overview.capacity.providerReportedAt}.`}
              tone={overview.capacity.capacityUnavailable ? 'muted' : 'slate'}
            />
            <Stat title="Platform allocation" value={bytesLabel(overview.capacity.platformAllocationBytes)} hint={`${bytesLabel(overview.capacity.reservedBytes)} reserved inside it. A decision by PHANTOM, not a disk.`} />
            <Stat title="Consumed" value={bytesLabel(overview.usage.totalBytes)} hint={`${overview.usage.percentOfAllocation}% of the usable allocation · ${overview.usage.objectCount} objects`} tone={overview.usage.percentOfAllocation >= 90 ? 'red' : overview.usage.percentOfAllocation >= 75 ? 'amber' : 'emerald'} />
            <Stat title="Creators" value={String(overview.creators.total)} hint={`${overview.creators.overQuota} over quota · ${overview.creators.suspended} paused`} tone={overview.creators.overQuota ? 'amber' : 'slate'} />
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className={card}>
              <h3 className="text-sm font-black text-slate-900">By feature</h3>
              <ul className="mt-2 space-y-1" data-testid="storage-by-feature">
                {overview.byFeature.map((row) => (
                  <li key={row.feature} className="flex items-center justify-between text-xs font-semibold text-slate-600">
                    <span>{row.feature}</span><span>{bytesLabel(row.bytes)} · {row.objects}</span>
                  </li>
                ))}
                {!overview.byFeature.length ? <li className="text-xs font-semibold text-slate-400">Nothing stored yet.</li> : null}
              </ul>
            </div>
            <div className={card}>
              <h3 className="text-sm font-black text-slate-900">By category</h3>
              <ul className="mt-2 space-y-1" data-testid="storage-by-category">
                {overview.byCategory.map((row) => (
                  <li key={row.category} className="flex items-center justify-between text-xs font-semibold text-slate-600">
                    <span>{row.category}</span><span>{bytesLabel(row.bytes)} · {row.objects}</span>
                  </li>
                ))}
                {!overview.byCategory.length ? <li className="text-xs font-semibold text-slate-400">Nothing stored yet.</li> : null}
              </ul>
            </div>
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            <div className={card}>
              <h3 className="text-sm font-black text-slate-900">Largest files</h3>
              <ul className="mt-2 space-y-1">
                {overview.largest.map((entry) => (
                  <li key={entry.id} className="truncate text-[11px] font-semibold text-slate-600">{bytesLabel(entry.size)} · {entry.key}</li>
                ))}
                {!overview.largest.length ? <li className="text-xs font-semibold text-slate-400">No files yet.</li> : null}
              </ul>
            </div>
            <div className={card}>
              <h3 className="text-sm font-black text-slate-900">Cleanup</h3>
              <p className="mt-2 text-xs font-semibold text-slate-600">{overview.cleanup.candidates} candidate(s) · {bytesLabel(overview.cleanup.recoverableBytes)} recoverable</p>
              <p className="mt-1 text-[11px] font-semibold text-slate-500">Last executed run: {overview.cleanup.lastRunAt || 'never'} · {overview.cleanup.failures} failed item(s)</p>
              <p className="mt-1 text-[11px] font-semibold text-slate-500">{overview.usage.quarantinedCount} quarantined · {overview.usage.pendingCount} pending · {overview.usage.failedCount} failed upload(s)</p>
            </div>
            <div className={card}>
              <h3 className="text-sm font-black text-slate-900">Open alerts</h3>
              <ul className="mt-2 space-y-1">
                {overview.alerts.map((entry) => (
                  <li key={entry.id} className="text-[11px] font-semibold text-slate-600"><CircleAlert className={`mr-1 inline h-3 w-3 ${entry.severity === 'critical' ? 'text-red-500' : 'text-amber-500'}`} />{entry.message}</li>
                ))}
                {!overview.alerts.length ? <li className="text-xs font-semibold text-slate-400">Nothing needs attention.</li> : null}
              </ul>
            </div>
          </div>

          <div className={card}>
            <h3 className="text-sm font-black text-slate-900">Recent activity</h3>
            <p className="text-[11px] font-semibold text-slate-500">Recorded since {overview.activityWindow.measuredSince || 'no activity yet'}. Nothing before that is reconstructed.</p>
            <ul className="mt-2 space-y-1" data-testid="storage-recent-activity">
              {overview.recentActivity.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-600">
                  <span>{entry.action} <span className="text-slate-400">by {entry.actor || 'system'}</span></span>
                  <span className="text-slate-400">{entry.at}{entry.target ? ` · #${entry.target}` : ''}</span>
                </li>
              ))}
              {!overview.recentActivity.length ? <li className="text-xs font-semibold text-slate-400">No storage actions have been recorded yet.</li> : null}
            </ul>
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {section === 'creators' ? (
        <section className="space-y-3" data-testid="storage-creators">
          <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-600">
            {unclassifiedNote} Default allowance: {bytesLabel(defaultQuota)}.
          </p>
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full min-w-[860px]">
              <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-widest text-slate-400">
                <tr>
                  <th className="px-3 py-3 text-left">Creator</th>
                  <th className="text-left">Used</th>
                  <th className="text-left">Quota</th>
                  <th className="text-left">State</th>
                  <th className="px-3 py-3 text-right">Change</th>
                </tr>
              </thead>
              <tbody>
                {creators.map((creator) => (
                  <CreatorRowEditor key={creator.creatorUserId} creator={creator} busy={busy !== null} onSave={async (patch) => {
                    await run(`quota:${creator.creatorUserId}`, async () => {
                      const result = await storage.setQuota(creator.creatorUserId, patch);
                      if (!mounted.current) return;
                      setNotice(`Creator ${creator.creatorUserId}: quota is now ${bytesLabel(result.usage.quotaBytes)}. ${result.deletedFiles} files were deleted — a quota change never removes a file.`);
                      await loadSection('creators');
                    });
                  }} />
                ))}
                {!creators.length ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">No creator has stored a file yet.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {section === 'capacity' && settings ? (
        <section className="grid gap-3 lg:grid-cols-2" data-testid="storage-capacity">
          <div className={card}>
            <h3 className="text-sm font-black text-slate-900">Allocation</h3>
            <p className="mt-1 text-[11px] font-semibold leading-6 text-slate-500">
              An allocation is a decision about how much the platform may use, not a provider limit.
              Lowering it below current usage stops new uploads; it never deletes a file.
            </p>
            <div className="mt-3 space-y-2">
              <NumberField title="Platform allocation (MB)" value={settings.platformAllocationBytes} onSave={(bytes) => void saveSettings({ platformAllocationBytes: bytes }, 'Platform allocation saved.')} busy={busy !== null} testid="storage-allocation" />
              <NumberField title="Reserved inside it (MB)" value={settings.reservedBytes} onSave={(bytes) => void saveSettings({ reservedBytes: bytes }, 'Reserved capacity saved.')} busy={busy !== null} testid="storage-reserved" />
              <NumberField title="Default creator quota (MB)" value={settings.defaultQuotaBytes} onSave={(bytes) => void saveSettings({ defaultQuotaBytes: bytes }, 'Default quota saved. It applies to creators without an individual quota.')} busy={busy !== null} testid="storage-default-quota" />
              <NumberField title="Maximum single file (MB)" value={settings.maxFileBytes} onSave={(bytes) => void saveSettings({ maxFileBytes: bytes }, 'Per-file ceiling saved.')} busy={busy !== null} testid="storage-max-file" />
            </div>
            <p className="mt-3 text-[11px] font-semibold text-slate-400">Settings version {settings.version}{settings.updatedAt ? ` · last changed ${settings.updatedAt} by ${settings.updatedBy || 'PHANTOM'}` : ''}</p>
          </div>
          <div className="space-y-3">
            <div className={card}>
              <h3 className="text-sm font-black text-slate-900">Where the numbers come from</h3>
              <ul className="mt-2 space-y-1 text-[11px] font-semibold leading-6 text-slate-600">
                <li><b>Physical capacity</b> — {overview?.capacity.capacityUnavailable ? 'not reported by the provider' : bytesLabel(overview?.capacity.providerReportedBytes)}. Never estimated.</li>
                <li><b>Platform allocation</b> — {bytesLabel(settings.platformAllocationBytes)} (a PHANTOM decision).</li>
                <li><b>Reserved</b> — {bytesLabel(settings.reservedBytes)} held back from allocation.</li>
                <li><b>Creator quotas</b> — individual where set, otherwise the {bytesLabel(settings.defaultQuotaBytes)} default.</li>
                <li><b>Consumed</b> — {bytesLabel(overview?.usage.totalBytes)} measured from the registry.</li>
              </ul>
            </div>
            <div className={card}>
              <h3 className="text-sm font-black text-slate-900">Expansion</h3>
              <p className="mt-1 text-[11px] font-semibold leading-6 text-slate-600">
                Adding capacity is a provider action: a new bucket needs a binding in <code>wrangler.toml</code> and a deploy.
                This console will never claim storage was expanded — it can only report what the provider is bound to.
              </p>
              <p className="mt-1 text-[11px] font-semibold text-slate-400">Current binding: {overview?.provider.binding || 'BUCKET'} ({overview?.provider.provider || 'r2'}).</p>
            </div>
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {section === 'files' ? (
        <section className="space-y-3" data-testid="storage-files">
          <div className={`${card} space-y-2`}>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              <label className="block lg:col-span-2">
                <span className={label}>Search</span>
                <div className="relative">
                  <Search className="absolute left-2 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input className={`${field} pl-7`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="key or content item" data-testid="storage-file-search" />
                </div>
              </label>
              <label className="block">
                <span className={label}>Status</span>
                <select className={field} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                  <option value="">Any</option><option value="active">Active</option><option value="quarantined">Quarantined</option>
                  <option value="pending">Pending</option><option value="failed">Failed</option>
                </select>
              </label>
              <label className="block">
                <span className={label}>Reference</span>
                <select className={field} value={refFilter} onChange={(event) => setRefFilter(event.target.value)} data-testid="storage-file-ref">
                  <option value="">Any</option><option value="referenced">Referenced</option>
                  <option value="unreferenced">Unreferenced</option><option value="unknown">Unknown</option>
                </select>
              </label>
              <label className="block">
                <span className={label}>Sort</span>
                <select className={field} value={sort} onChange={(event) => setSort(event.target.value as any)}>
                  <option value="newest">Newest</option><option value="largest">Largest</option>
                  <option value="oldest">Oldest</option><option value="creator">By creator</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1 text-[11px] font-black uppercase tracking-wide text-slate-500">
                Ownership
                <select className={`${field} w-auto`} value={ownerFilter} onChange={(event) => setOwnerFilter(event.target.value)} data-testid="storage-file-owner">
                  <option value="">Any</option><option value="verified">Verified</option><option value="unclassified">Unclassified</option>
                </select>
              </label>
              <button type="button" className={button} onClick={() => void loadSection('files')} disabled={busy !== null} data-testid="storage-file-apply">
                <ScanSearch className="h-3.5 w-3.5" /> Apply
              </button>
              <span className="text-[11px] font-semibold text-slate-400">{files.length} shown (max 200)</span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full min-w-[900px]">
              <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-widest text-slate-400">
                <tr>
                  <th className="px-3 py-3 text-left">File</th><th className="text-left">Owner</th>
                  <th className="text-left">Size</th><th className="text-left">State</th>
                  <th className="px-3 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => (
                  <tr key={file.id} className="border-t border-slate-100" data-testid={`storage-file-${file.id}`}>
                    <td className="px-3 py-2">
                      <p className="text-xs font-black text-slate-800">#{file.id} · {file.category}</p>
                      <p className="truncate text-[11px] font-semibold text-slate-500">{file.key}</p>
                      <p className="text-[10px] font-semibold text-slate-400">{file.mime || 'unknown type'} · {file.uploadedAt}</p>
                    </td>
                    <td className="text-[11px] font-semibold text-slate-600">
                      {file.creatorUserId ? `${file.creatorName || `#${file.creatorUserId}`}` : 'Unclassified'}
                      {file.ownerStatus === 'unclassified' ? <span className="ml-1 rounded bg-amber-100 px-1 text-[9px] font-black uppercase text-amber-900">review</span> : null}
                      {file.gameTitle ? <><br /><span className="text-slate-400">{file.gameTitle}</span></> : null}
                    </td>
                    <td className="text-[11px] font-semibold text-slate-600">{bytesLabel(file.size)}</td>
                    <td className="text-[11px] font-semibold text-slate-600">
                      <StatusPill status={file.status} />
                      <p className="mt-1 text-[10px] font-semibold text-slate-400">ref: {file.refStatus}</p>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {file.status === 'quarantined' ? (
                        <button type="button" className={button} disabled={busy !== null} data-testid={`storage-file-restore-${file.id}`}
                          onClick={() => void run(`restore:${file.id}`, async () => {
                            await storage.restore(file.id);
                            if (!mounted.current) return;
                            setNotice(`File #${file.id} restored and served again.`);
                            await loadSection('files');
                          })}>
                          <ArchiveRestore className="h-3.5 w-3.5" /> Restore
                        </button>
                      ) : (
                        <button type="button" className={button} disabled={busy !== null} data-testid={`storage-file-quarantine-${file.id}`}
                          onClick={() => void run(`quarantine:${file.id}`, async () => {
                            await storage.quarantine(file.id, 'Quarantined by PHANTOM from the storage centre.');
                            if (!mounted.current) return;
                            setNotice(`File #${file.id} quarantined. The bytes are kept; it is simply not served.`);
                            await loadSection('files');
                          })}>
                          <ShieldAlert className="h-3.5 w-3.5" /> Quarantine
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!files.length ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">No files match those filters.</td></tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {section === 'cleanup' ? (
        <section className="space-y-3" data-testid="storage-cleanup">
          <div className={`${card} space-y-3`}>
            <h3 className="text-sm font-black text-slate-900">1 · Preview, then approve</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="block">
                <span className={label}>Older than (days)</span>
                <input className={field} type="number" min={1} value={cleanupOlderThan} data-testid="storage-cleanup-days" onChange={(event) => setCleanupOlderThan(Number(event.target.value) || 1)} />
              </label>
              <label className="block">
                <span className={label}>Reference state</span>
                <select className={field} value={cleanupRefStatus} data-testid="storage-cleanup-ref" onChange={(event) => setCleanupRefStatus(event.target.value)}>
                  <option value="">Any</option><option value="unreferenced">Unreferenced</option>
                  <option value="unknown">Unknown</option><option value="referenced">Referenced</option>
                </select>
              </label>
              <label className="block">
                <span className={label}>Reason (audited)</span>
                <input className={field} value={cleanupReason} data-testid="storage-cleanup-reason" onChange={(event) => setCleanupReason(event.target.value)} placeholder="Why this run?" />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={busy !== null} data-testid="storage-cleanup-preview" onClick={() => void previewCleanup()}>
                <Play className="h-3.5 w-3.5" /> {busy === 'preview' ? 'Previewing…' : 'Preview a run'}
              </button>
              <button type="button" className={button} disabled={busy !== null} data-testid="storage-cleanup-reload" onClick={() => void loadSection('cleanup')}>
                <RefreshCw className="h-3.5 w-3.5" /> Reload candidates
              </button>
            </div>
            <p className="text-[11px] font-semibold leading-6 text-slate-500">
              A preview writes a run and its candidates and changes nothing in the bucket. Files that are referenced, unclassified,
              younger than the minimum age, or used by a published Splash are listed with the reason they were protected.
            </p>
          </div>

          {activeRun ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4" data-testid="storage-cleanup-approve">
              <h3 className="flex items-center gap-2 text-sm font-black text-amber-900"><AlertTriangle className="h-4 w-4" /> Approve run {activeRun.id}</h3>
              <p className="mt-1 text-xs font-semibold leading-6 text-amber-900">
                {activeRun.candidates} file(s), {bytesLabel(activeRun.bytes)}. With archive-before-delete on, files are quarantined and can be restored.
                A permanent delete needs the extra confirmation below.
              </p>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <label className="block">
                  <span className={label}>Repeat the run number to confirm</span>
                  <input className={`${field} w-32`} value={confirmRunId} data-testid="storage-cleanup-confirm-input" onChange={(event) => setConfirmRunId(event.target.value)} placeholder={String(activeRun.id)} />
                </label>
                <button type="button" className={primary} disabled={busy !== null || Number(confirmRunId) !== activeRun.id} data-testid="storage-cleanup-execute" onClick={() => void executeCleanup()}>
                  <Check className="h-3.5 w-3.5" /> {busy === 'execute' ? 'Executing…' : 'Execute this run'}
                </button>
                <button type="button" className={button} onClick={() => { setActiveRun(null); setConfirmRunId(''); }}>Cancel</button>
              </div>
            </div>
          ) : null}

          <div className={`${card}`}>
            <h3 className="text-sm font-black text-slate-900">Candidates now ({candidates.length})</h3>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[720px]">
                <thead className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                  <tr><th className="py-2 text-left">File</th><th className="text-left">Size</th><th className="text-left">Age</th><th className="text-left">Verdict</th></tr>
                </thead>
                <tbody>
                  {candidates.map((candidate) => (
                    <tr key={candidate.id} className="border-t border-slate-100" data-testid={`storage-candidate-${candidate.id}`}>
                      <td className="py-2 pr-2 text-[11px] font-semibold text-slate-600">
                        #{candidate.id} · {candidate.category}
                        <p className="truncate text-[10px] text-slate-400">{candidate.key}</p>
                      </td>
                      <td className="text-[11px] font-semibold text-slate-600">{bytesLabel(candidate.sizeBytes)}</td>
                      <td className="text-[11px] font-semibold text-slate-600">{candidate.ageDays}d</td>
                      <td className="text-[11px] font-semibold">
                        {candidate.eligible
                          ? <span className="text-emerald-700">Eligible — {candidate.reason}</span>
                          : <span className="text-amber-800">Protected — {candidate.protection}</span>}
                      </td>
                    </tr>
                  ))}
                  {!candidates.length ? <tr><td colSpan={4} className="py-6 text-center text-xs font-semibold text-slate-500">Nothing is eligible right now.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </div>

          <div className={card}>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900">Run history</h3>
              <span className="text-[11px] font-semibold text-slate-400">{runs.length} run(s)</span>
            </div>
            <ul className="mt-2 space-y-1" data-testid="storage-cleanup-runs">
              {runs.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-600">
                  <span>Run {entry.id} · {entry.mode} · {entry.status} · {entry.candidates} candidate(s) · {bytesLabel(entry.bytes)}</span>
                  <span className="text-slate-400">{entry.actor_label || 'PHANTOM'} · {entry.created_at}{entry.completed_at ? ` → ${entry.completed_at}` : ''}</span>
                </li>
              ))}
              {!runs.length ? <li className="text-xs font-semibold text-slate-400">No cleanup has ever run.</li> : null}
            </ul>
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {section === 'policies' && settings ? (
        <section className="space-y-3" data-testid="storage-policies">
          <div className={card}>
            <h3 className="text-sm font-black text-slate-900">Cleanup switches</h3>
            <p className="text-[11px] font-semibold text-slate-500">
              Versioned settings, saved server-side and audited. A switch that cannot do what its name says is shown as unavailable.
            </p>
            <div className="mt-3 grid gap-2 lg:grid-cols-2">
              {CLEANUP_TOGGLES.map((toggle) => {
                const value = Boolean(settings.toggles[toggle.key]);
                const disabled = toggle.status === 'unsupported' || toggle.status === 'locked' || busy !== null;
                return (
                  <label key={toggle.key} className={`flex items-start gap-3 rounded-xl border px-3 py-2 ${toggle.status ? 'border-slate-100 bg-slate-50' : 'border-slate-200'}`} data-testid={`storage-toggle-${toggle.key}`}>
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={value}
                      disabled={disabled}
                      onChange={(event) => void saveSettings({ toggles: { [toggle.key]: event.target.checked } }, `Switch ${toggle.letter} saved.`)}
                    />
                    <span>
                      <span className="text-xs font-black text-slate-900">{toggle.letter}. {toggle.label}</span>
                      {toggle.status === 'unsupported' ? <span className="ml-2 rounded bg-slate-200 px-1 text-[9px] font-black uppercase text-slate-600">unavailable</span> : null}
                      {toggle.status === 'locked' ? <span className="ml-2 inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1 text-[9px] font-black uppercase text-emerald-800"><Lock className="h-2.5 w-2.5" />enforced</span> : null}
                      <span className="mt-0.5 block text-[11px] font-semibold leading-5 text-slate-500">{toggle.detail}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className={card}>
            <h3 className="text-sm font-black text-slate-900">Policy</h3>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <PolicyField title="Minimum age (days)" value={settings.policy.minAgeDays} testid="policy-min-age" onSave={(value) => void saveSettings({ policy: { minAgeDays: value } }, 'Minimum age saved.')} busy={busy !== null} />
              <PolicyField title="Quarantine retention (days)" value={settings.policy.quarantineRetentionDays} testid="policy-quarantine-days" onSave={(value) => void saveSettings({ policy: { quarantineRetentionDays: value } }, 'Quarantine retention saved.')} busy={busy !== null} />
              <PolicyField title="Frequency (hours)" value={settings.policy.frequencyHours} testid="policy-frequency" onSave={(value) => void saveSettings({ policy: { frequencyHours: value } }, 'Frequency saved.')} busy={busy !== null} />
              <PolicyField title="Max eligible size (MB)" value={Math.round(settings.policy.maxEligibleSizeBytes / 1024 / 1024)} testid="policy-max-size" onSave={(value) => void saveSettings({ policy: { maxEligibleSizeBytes: value * 1024 * 1024 } }, 'Eligible size ceiling saved.')} busy={busy !== null} />
            </div>
            <p className="mt-2 text-[11px] font-semibold text-slate-500">
              Frequency is stored policy, not a scheduler: this deployment runs no cron, so a run happens when an operator starts one.
              Approval is always required — a permanent delete cannot be reached without the preview.
            </p>
            {settings.policy.creators.length || settings.policy.games.length || settings.policy.categories.length ? (
              <p className="mt-1 text-[11px] font-semibold text-slate-500">
                Scoped policy: {settings.policy.creators.length} creator(s), {settings.policy.games.length} game(s), {settings.policy.categories.length} categor(y/ies).
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {section === 'alerts' ? (
        <section className="space-y-3" data-testid="storage-alerts">
          <div className={`${card} flex flex-wrap items-center justify-between gap-2`}>
            <p className="text-[11px] font-semibold text-slate-600">
              Thresholds are evaluated on demand. An alert with the same dedupe key is counted, not duplicated, until it is acknowledged.
            </p>
            <button type="button" className={button} disabled={busy !== null} data-testid="storage-alerts-evaluate"
              onClick={() => void run('evaluate', async () => {
                const result = await storage.evaluateAlerts();
                if (!mounted.current) return;
                setNotice(result.alertsEnabled
                  ? result.raised.length ? `Evaluated: ${result.raised.join(', ')}.` : 'Evaluated: nothing crossed a threshold.'
                  : 'Alerts are switched off in the policy.');
                await loadSection('alerts');
              })}>
              <Activity className="h-3.5 w-3.5" /> Evaluate thresholds
            </button>
          </div>
          <div className="space-y-2">
            {alerts.map((alert) => (
              <div key={alert.id} className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 ${alert.acknowledged_at ? 'border-slate-200 bg-slate-50' : alert.severity === 'critical' ? 'border-red-200 bg-red-50' : 'border-amber-200 bg-amber-50'}`} data-testid={`storage-alert-${alert.id}`}>
                <div>
                  <p className="text-xs font-black text-slate-900">{alert.kind} · seen {alert.count}×</p>
                  <p className="text-[11px] font-semibold text-slate-600">{alert.message}</p>
                  <p className="text-[10px] font-semibold text-slate-400">First {alert.first_seen_at} · last {alert.last_seen_at}{alert.target ? ` · ${alert.target}` : ''}</p>
                </div>
                {alert.acknowledged_at ? (
                  <span className="text-[10px] font-black uppercase text-slate-400">Acknowledged</span>
                ) : (
                  <button type="button" className={button} disabled={busy !== null} data-testid={`storage-alert-ack-${alert.id}`}
                    onClick={() => void run(`alert:${alert.id}`, async () => {
                      await storage.acknowledgeAlert(alert.id);
                      if (!mounted.current) return;
                      setNotice('Alert acknowledged.');
                      await loadSection('alerts');
                    })}>Acknowledge</button>
                )}
              </div>
            ))}
            {!alerts.length ? <p className="rounded-2xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-500">No storage alerts have been raised.</p> : null}
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {section === 'analytics' && analytics ? (
        <section className="space-y-3" data-testid="storage-analytics">
          <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900">Usage over time</h3>
              <button type="button" className={button} disabled={busy !== null} data-testid="storage-analytics-capture"
                onClick={() => void run('snapshot', async () => {
                  await storage.snapshot();
                  if (!mounted.current) return;
                  setNotice('Snapshot captured.');
                  await loadSection('analytics');
                })}>
                <BarChart3 className="h-3.5 w-3.5" /> Capture snapshot
              </button>
            </div>
            <p className="mt-1 text-[11px] font-semibold leading-6 text-slate-600" data-testid="storage-analytics-window">{analytics.historyNote}</p>
            <p className="text-[11px] font-semibold text-slate-500">Trustworthy from: {analytics.trustworthyFrom || 'not yet — no snapshot exists'}.</p>
            <p className="mt-1 text-[11px] font-semibold text-slate-500">Not available from this provider: {analytics.unsupported.join(', ')}.</p>
            <ul className="mt-2 space-y-1" data-testid="storage-snapshots">
              {analytics.snapshots.map((entry: any) => (
                <li key={entry.id} className="flex justify-between text-[11px] font-semibold text-slate-600">
                  <span>{entry.captured_at}</span><span>{bytesLabel(entry.total_bytes)} · {entry.object_count} objects · {entry.creator_count} creators</span>
                </li>
              ))}
              {!analytics.snapshots.length ? <li className="text-xs font-semibold text-slate-400">No snapshots yet. The series starts when you capture one.</li> : null}
            </ul>
          </div>
          <div className={card}>
            <h3 className="text-sm font-black text-slate-900">Current distribution</h3>
            <p className="mt-1 text-xs font-semibold text-slate-600">{bytesLabel(analytics.current.totalBytes)} across {analytics.current.objectCount} objects.</p>
            <ul className="mt-2 space-y-1">
              {analytics.current.byCategory.map((row: any) => (
                <li key={row.category} className="flex justify-between text-[11px] font-semibold text-slate-600"><span>{row.category}</span><span>{bytesLabel(row.bytes)}</span></li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {section === 'resources' && resources ? (
        <section className="space-y-3" data-testid="storage-resources">
          <div className={card}>
            <h3 className="text-sm font-black text-slate-900">Provider: {resources.provider.provider.toUpperCase()} · binding {resources.provider.binding}</h3>
            <table className="mt-2 w-full text-[11px] font-semibold text-slate-600">
              <tbody>
                <tr className="border-t border-slate-100"><td className="py-1.5">Object listing (reconciliation)</td><td>{resources.provider.list ? 'Supported' : 'Unsupported'}</td></tr>
                <tr className="border-t border-slate-100"><td className="py-1.5">Object metadata</td><td>{resources.provider.metadata ? 'Supported' : 'Unsupported'}</td></tr>
                <tr className="border-t border-slate-100"><td className="py-1.5">Delete</td><td>{resources.provider.delete ? 'Supported' : 'Unsupported'}</td></tr>
                <tr className="border-t border-slate-100"><td className="py-1.5">Usage</td><td>Computed from the registry (the provider exposes no bucket total)</td></tr>
                <tr className="border-t border-slate-100"><td className="py-1.5">Capacity</td><td className="text-red-600">Unsupported — no figure is reported</td></tr>
                <tr className="border-t border-slate-100"><td className="py-1.5">Archive</td><td>Quarantine flag (no archival storage class is reachable)</td></tr>
                <tr className="border-t border-slate-100"><td className="py-1.5">Restore</td><td>{resources.provider.restore ? 'Supported for quarantined objects' : 'Unsupported'}</td></tr>
                <tr className="border-t border-slate-100"><td className="py-1.5">Expansion</td><td className="text-amber-700">External action required</td></tr>
              </tbody>
            </table>
            <p className="mt-2 text-[11px] font-semibold text-slate-500">{resources.expansionRequires}</p>
            <ul className="mt-1 list-disc pl-4 text-[11px] font-semibold text-slate-500">
              {resources.provider.notes.map((note: string) => <li key={note}>{note}</li>)}
            </ul>
          </div>

          <div className={card}>
            <h3 className="text-sm font-black text-slate-900">Resources</h3>
            <div className="mt-2 space-y-2">
              {resources.resources.map((resource) => (
                <div key={resource.id} className="rounded-xl border border-slate-200 px-3 py-2" data-testid={`storage-resource-${resource.id}`}>
                  <p className="text-xs font-black text-slate-900">{resource.label} {resource.usable ? <span className="ml-1 rounded bg-emerald-100 px-1 text-[9px] font-black uppercase text-emerald-800">in use</span> : <span className="ml-1 rounded bg-slate-200 px-1 text-[9px] font-black uppercase text-slate-600">not writable</span>}</p>
                  <p className="text-[11px] font-semibold text-slate-600">{resource.provider} · binding {resource.bindingLabel} · bucket {resource.bucketName || '—'}</p>
                  <p className="text-[11px] font-semibold text-slate-500">Capacity: {resource.physicalBytes === null ? <span className="text-slate-400">unavailable</span> : bytesLabel(resource.physicalBytes)} · {bytesLabel(resource.bytes)} used across {resource.objects} object(s)</p>
                  {resource.notes ? <p className="text-[11px] font-semibold text-slate-400">{resource.notes}</p> : null}
                </div>
              ))}
            </div>
          </div>

          <div className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">Reconciliation</h3>
                <p className="text-[11px] font-semibold text-slate-500">Compare the registry with the bucket. Listing is bounded to the first 1,000 keys and says so.</p>
              </div>
              <button type="button" className={button} disabled={busy !== null} data-testid="storage-reconcile"
                onClick={() => void run('reconcile', async () => {
                  const report = await storage.reconcile();
                  if (!mounted.current) return;
                  setReconcileReport(report);
                  setNotice('Reconciliation finished.');
                  await refreshOverview();
                })}>
                <WifiOff className="h-3.5 w-3.5" /> Run reconciliation
              </button>
            </div>
            {reconcileReport ? (
              <div className="mt-2 space-y-1 text-[11px] font-semibold text-slate-600" data-testid="storage-reconcile-report">
                <p>Checked {reconcileReport.checkedAt} · registry {reconcileReport.registryObjects} · bucket {reconcileReport.bucketListed}{reconcileReport.listTruncated ? ' (truncated)' : ''}</p>
                <p>{reconcileReport.missingFromBucket.length} registered file(s) missing from the bucket.</p>
                <p>{reconcileReport.inBucketNotRegistered.length} bucket object(s) with no registry record.</p>
                <p className="text-slate-400">Unregistered objects are reported, never adopted automatically: adopting one would be inventing an owner.</p>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* ------------------------------------------------------------------ */}
      {section === 'audit' ? (
        <section className="space-y-3" data-testid="storage-audit">
          <div className={`${card} flex flex-wrap items-end gap-2`}>
            <label className="block">
              <span className={label}>Action contains</span>
              <input className={field} value={auditFilter} data-testid="storage-audit-filter" onChange={(event) => setAuditFilter(event.target.value)} placeholder="quota, cleanup, upload…" />
            </label>
            <button type="button" className={button} disabled={busy !== null} onClick={() => void loadSection('audit')}>
              <Search className="h-3.5 w-3.5" /> Filter
            </button>
            <p className="text-[11px] font-semibold text-slate-500">Append-only: there is no endpoint that edits or deletes this record.</p>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full min-w-[760px]">
              <thead className="bg-slate-50 text-[10px] font-black uppercase tracking-widest text-slate-400">
                <tr><th className="px-3 py-3 text-left">Action</th><th className="text-left">Actor</th><th className="text-left">Target</th><th className="text-left">Result</th><th className="px-3 py-3 text-right">When</th></tr>
              </thead>
              <tbody>
                {audit.map((entry) => (
                  <tr key={entry.id} className="border-t border-slate-100" data-testid={`storage-audit-${entry.id}`}>
                    <td className="px-3 py-2 text-[11px] font-black text-slate-800">{entry.action}{entry.reason ? <span className="ml-1 font-semibold text-slate-400">({entry.reason})</span> : null}</td>
                    <td className="text-[11px] font-semibold text-slate-600">{entry.actor_label || 'system'}</td>
                    <td className="text-[11px] font-semibold text-slate-600">{entry.target_type}{entry.target_id ? ` #${entry.target_id}` : ''}</td>
                    <td className="text-[11px] font-semibold"><StatusPill status={entry.status === 'ok' ? 'active' : entry.status === 'refused' ? 'failed' : entry.status} /></td>
                    <td className="px-3 py-2 text-right text-[11px] font-semibold text-slate-400">{entry.created_at}</td>
                  </tr>
                ))}
                {!audit.length ? <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-slate-500">No storage audit entries yet.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Small editors
// ---------------------------------------------------------------------------

const NumberField = ({ title, value, onSave, busy, testid }: { title: string; value: number; onSave: (bytes: number) => void; busy: boolean; testid: string }) => {
  const [mb, setMb] = useState(String(Math.round(value / 1024 / 1024)));
  useEffect(() => { setMb(String(Math.round(value / 1024 / 1024))); }, [value]);
  return (
    <div className="flex items-end gap-2">
      <label className="block flex-1">
        <span className={label}>{title}</span>
        <input className={field} type="number" min={0} value={mb} data-testid={testid} onChange={(event) => setMb(event.target.value)} />
      </label>
      <button type="button" className={button} disabled={busy} data-testid={`${testid}-save`} onClick={() => {
        const bytes = Number(mb) * 1024 * 1024;
        if (Number.isFinite(bytes) && bytes >= 0) onSave(Math.round(bytes));
      }}>Save</button>
    </div>
  );
};

const PolicyField = ({ title, value, onSave, busy, testid }: { title: string; value: number; onSave: (value: number) => void; busy: boolean; testid: string }) => {
  const [local, setLocal] = useState(String(value));
  useEffect(() => { setLocal(String(value)); }, [value]);
  return (
    <div>
      <span className={label}>{title}</span>
      <div className="flex gap-1">
        <input className={field} type="number" min={1} value={local} data-testid={testid} onChange={(event) => setLocal(event.target.value)} />
        <button type="button" className={button} disabled={busy} onClick={() => {
          const parsed = Number(local);
          if (Number.isFinite(parsed) && parsed > 0) onSave(Math.round(parsed));
        }}>Save</button>
      </div>
    </div>
  );
};

const CreatorRowEditor = ({ creator, onSave, busy }: { creator: CreatorRow; onSave: (patch: { quotaBytes?: number; suspended?: boolean; reason?: string; resetToDefault?: boolean }) => Promise<void>; busy: boolean }) => {
  const [mb, setMb] = useState(String(Math.round(creator.quotaBytes / 1024 / 1024)));
  const [reason, setReason] = useState('');
  useEffect(() => { setMb(String(Math.round(creator.quotaBytes / 1024 / 1024))); }, [creator.quotaBytes]);
  return (
    <tr className="border-t border-slate-100" data-testid={`storage-creator-${creator.creatorUserId}`}>
      <td className="px-3 py-2">
        <p className="text-xs font-black text-slate-800">{creator.name || `Creator #${creator.creatorUserId}`}</p>
        <p className="text-[11px] font-semibold text-slate-500">{creator.email || 'no email'} · {creator.objects} file(s) · {creator.games} game(s)</p>
      </td>
      <td className="text-[11px] font-semibold text-slate-600">
        {bytesLabel(creator.bytes)}
        <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-slate-200">
          <div className={`h-full ${creator.percent >= 100 ? 'bg-red-500' : creator.percent >= 75 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, creator.percent)}%` }} />
        </div>
      </td>
      <td className="text-[11px] font-semibold text-slate-600">
        {bytesLabel(creator.quotaBytes)} <span className="text-slate-400">({creator.tier})</span>
        {creator.overQuota ? <span className="ml-1 rounded bg-red-100 px-1 text-[9px] font-black uppercase text-red-700">over</span> : null}
      </td>
      <td className="text-[11px] font-semibold text-slate-600">
        {creator.suspended ? <span className="text-amber-700">Uploads paused</span> : <span className="text-emerald-700">Uploads open</span>}
        {creator.unclassified ? <p className="text-[10px] font-semibold text-slate-400">{creator.unclassified} unclassified file(s)</p> : null}
      </td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap items-center justify-end gap-1">
          <input className={`${field} w-20`} type="number" min={0} value={mb} data-testid={`storage-quota-input-${creator.creatorUserId}`} onChange={(event) => setMb(event.target.value)} />
          <button type="button" className={button} disabled={busy} data-testid={`storage-quota-set-${creator.creatorUserId}`}
            onClick={() => { const bytes = Number(mb) * 1024 * 1024; if (Number.isFinite(bytes) && bytes >= 0) void onSave({ quotaBytes: Math.round(bytes), reason }); }}>MB</button>
          <button type="button" className={button} disabled={busy} data-testid={`storage-quota-default-${creator.creatorUserId}`}
            onClick={() => void onSave({ resetToDefault: true, reason })}>Default</button>
          <button type="button" className={button} disabled={busy} data-testid={`storage-quota-suspend-${creator.creatorUserId}`}
            onClick={() => void onSave({ suspended: !creator.suspended, reason })}>{creator.suspended ? 'Resume' : 'Pause'}</button>
        </div>
        <input className={`${field} mt-1 w-full`} placeholder="Reason (audited)" value={reason} onChange={(event) => setReason(event.target.value)} />
      </td>
    </tr>
  );
};

export default StorageManagement;
