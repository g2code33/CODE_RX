import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, ArrowLeft, ArrowRight, Check, ChevronRight, CircleAlert, Clock3,
  FolderOpen, Layers, LoaderCircle, Plus, RefreshCw, RotateCcw, Search,
  ShieldCheck, Users, X,
} from 'lucide-react';
import { cgm, CgmError } from '../../lib/cgm';
import { card, inputClass, label } from './tokens';

type CollectionKind = 'classes' | 'groups';
type View = 'overview' | 'create' | 'detail';
type CollectionRow = {
  id: number; name: string; description: string; kind: CollectionKind; status: string;
  studentCount: number | null; created_at?: string; updated_at?: string;
};
type SourceOption = {
  id: number; kind: 'class' | 'group'; code?: string; name: string; institution?: string;
  classId?: number; className?: string; classCode?: string; activityId?: number; activityName?: string;
  position?: number; studentCount: number;
};

const statusTone: Record<string, string> = {
  active: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  removed: 'border-slate-200 bg-slate-100 text-slate-600',
  pending: 'border-amber-200 bg-amber-50 text-amber-800',
  draft: 'border-slate-200 bg-slate-50 text-slate-700',
  rejected: 'border-rose-200 bg-rose-50 text-rose-700',
  suspended: 'border-orange-200 bg-orange-50 text-orange-800',
  archived: 'border-slate-300 bg-slate-100 text-slate-600',
};
const titleCase = (value: string) => value ? `${value[0].toUpperCase()}${value.slice(1)}` : value;
const sourceLabel = (kind: CollectionKind) => kind === 'classes' ? 'Class Collection' : 'Group Collection';
const sourceOptionsFor = (value: any): SourceOption[] => Array.isArray(value) ? value : [];
const asMessage = (error: unknown) => error instanceof CgmError ? error.message : error instanceof Error ? error.message : 'We could not complete that request. Please try again.';

const SourceDescriptor = ({ kind, source }: { kind: CollectionKind; source: any }) => kind === 'classes' ? (
  <>
    <span className="font-bold text-slate-800">{source.name}</span>
    <span className="text-slate-500">{source.code ? ` · ${source.code}` : ''}{source.institution ? ` · ${source.institution}` : ''}</span>
  </>
) : (
  <>
    <span className="font-bold text-slate-800">{source.group_name || source.name || `Group ${source.position}`}</span>
    <span className="text-slate-500"> · {source.activity_name || source.activityName || 'Activity'} · {source.class_name || source.className || 'Class'}{source.class_code || source.classCode ? ` (${source.class_code || source.classCode})` : ''}</span>
  </>
);

const StatusPill = ({ status }: { status: string }) => (
  <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[.12em] ${statusTone[status] || statusTone.draft}`}>
    {status === 'pending' ? <Clock3 className="h-3 w-3" /> : status === 'active' ? <Check className="h-3 w-3" /> : null}
    {titleCase(status)}
  </span>
);

const CountTile = ({ label: title, value, icon: Icon, accent = false }: { label: string; value: string | number; icon: any; accent?: boolean }) => (
  <div className={`rounded-2xl border p-4 ${accent ? 'border-amber-200 bg-amber-50/80' : 'border-emerald-100 bg-white'}`}>
    <div className="flex items-center justify-between gap-2">
      <span className={label}>{title}</span>
      <Icon className={`h-4 w-4 ${accent ? 'text-amber-600' : 'text-emerald-700'}`} />
    </div>
    <p className="mt-2 text-2xl font-black tracking-tight text-slate-900">{value}</p>
  </div>
);

const ConfirmDialog = ({
  title, body, confirmLabel, busy, onCancel, onConfirm,
}: {
  title: string; body: string; confirmLabel: string; busy?: boolean;
  onCancel: () => void; onConfirm: () => void;
}) => (
  <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/50 p-3 backdrop-blur-sm sm:items-center" onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="collection-confirm-title" className="w-full max-w-lg rounded-3xl border border-white/70 bg-white p-5 shadow-2xl sm:p-7">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-amber-50 text-amber-700"><CircleAlert className="h-5 w-5" /></span>
        <div>
          <h2 id="collection-confirm-title" className="text-lg font-black text-slate-900">{title}</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">{body}</p>
        </div>
      </div>
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" className="mini-button justify-center" onClick={onCancel} disabled={busy}>Keep working</button>
        <button type="button" className="cgm-primary-button justify-center" onClick={onConfirm} disabled={busy}>
          {busy ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : null}{busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </section>
  </div>
);

export const CollectionsArea = ({
  initialCollectionId = null,
  onInitialCollectionOpened,
}: {
  initialCollectionId?: number | null;
  onInitialCollectionOpened?: () => void;
}) => {
  const [view, setView] = useState<View>('overview');
  const [kindFilter, setKindFilter] = useState<'all' | CollectionKind>('all');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [collections, setCollections] = useState<CollectionRow[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [collectionActivities, setCollectionActivities] = useState<any[]>([]);
  const [phase6Announcements, setPhase6Announcements] = useState<any[]>([]);
  const [phase6Report, setPhase6Report] = useState<any>(null);
  const [phase6Busy, setPhase6Busy] = useState(false);
  const [phase6Form, setPhase6Form] = useState({ title: '', body: '', audienceKind: 'collection', audienceId: '' });
  const [phase6AttendanceForm, setPhase6AttendanceForm] = useState({ activityId: '', title: '', sessionDate: new Date().toISOString().slice(0, 10) });
  const [phase6AttendanceDetail, setPhase6AttendanceDetail] = useState<any>(null);
  const [phase6AttendanceMarks, setPhase6AttendanceMarks] = useState<Record<number, string>>({});
  const [phase6Correction, setPhase6Correction] = useState<{ recordId: number; studentId: number } | null>(null);
  const [phase6CorrectionReason, setPhase6CorrectionReason] = useState('');
  const [managedActivityId, setManagedActivityId] = useState<number | null>(null);
  const [managedActivity, setManagedActivity] = useState<any>(null);
  const [activityManagerBusy, setActivityManagerBusy] = useState(false);
  const [manualAssignment, setManualAssignment] = useState({ studentId: '', groupId: '' });
  const [activityPreview, setActivityPreview] = useState<any>(null);
  const [activityParticipantIds, setActivityParticipantIds] = useState<number[]>([]);
  const [activityFormOpen, setActivityFormOpen] = useState(false);
  const [activityForm, setActivityForm] = useState({ name: '', description: '', strategy: 'balanced', groupCount: '4', attendanceEnabled: false });
  const [activitySaving, setActivitySaving] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [options, setOptions] = useState<Record<CollectionKind, SourceOption[]>>({ classes: [], groups: [] });
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState('');
  const loadedOptions = useRef<Set<CollectionKind>>(new Set());
  const [kind, setKind] = useState<CollectionKind>('classes');
  const [form, setForm] = useState({ name: '', description: '' });
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [sourceSearch, setSourceSearch] = useState('');
  const [preview, setPreview] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [potentialPreview, setPotentialPreview] = useState<any>(null);
  const [potentialLoading, setPotentialLoading] = useState(false);
  const [reviewCreate, setReviewCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [addSourceId, setAddSourceId] = useState('');
  const [confirm, setConfirm] = useState<{ title: string; body: string; confirmLabel: string; action: () => Promise<void> } | null>(null);
  const previewSequence = useRef(0);

  const loadCollections = useCallback(async (archived = includeArchived) => {
    setListLoading(true);
    setListError('');
    try { setCollections(await cgm.collections(archived) as CollectionRow[]); }
    catch (failure) { setListError(asMessage(failure)); }
    finally { setListLoading(false); }
  }, [includeArchived]);

  const loadOptions = useCallback(async (forKind: CollectionKind, force = false) => {
    if (!force && loadedOptions.current.has(forKind)) return;
    setOptionsLoading(true);
    setOptionsError('');
    try {
      const result = await cgm.collectionSources(forKind);
      setOptions((current) => ({ ...current, [forKind]: sourceOptionsFor(result) }));
      loadedOptions.current.add(forKind);
    } catch (failure) { setOptionsError(asMessage(failure)); }
    finally { setOptionsLoading(false); }
  }, []);

  const loadDetail = useCallback(async (id: number) => {
    setDetailLoading(true);
    setDetailError('');
    setError('');
    setMessage('');
    try {
      const result = await cgm.collection(id);
      setDetail(result);
      setNameDraft(String(result?.name || ''));
      setDescriptionDraft(String(result?.description || ''));
      setAddSourceId('');
      return result;
    } catch (failure) { setDetailError(asMessage(failure)); return null; }
    finally { setDetailLoading(false); }
  }, []);

  useEffect(() => { void loadCollections(); }, [loadCollections]);
  useEffect(() => {
    if (!initialCollectionId) return;
    setView('detail');
    setDetail(null);
    void loadDetail(Number(initialCollectionId));
    onInitialCollectionOpened?.();
  }, [initialCollectionId, loadDetail, onInitialCollectionOpened]);
  useEffect(() => {
    if (view === 'create') void loadOptions(kind);
    if (view === 'detail' && detail?.kind) void loadOptions(detail.kind);
  }, [view, kind, detail?.kind, loadOptions]);

  useEffect(() => {
    if (view !== 'detail' || detail?.status !== 'active' || !detail?.id) { setCollectionActivities([]); return; }
    let live = true;
    void cgm.collectionActivities(Number(detail.id)).then((rows: any[]) => { if (live) setCollectionActivities(Array.isArray(rows) ? rows : []); })
      .catch((failure) => { if (live) setError(asMessage(failure)); });
    return () => { live = false; };
  }, [view, detail?.id, detail?.status]);

  useEffect(() => {
    setPhase6AttendanceDetail(null);
    setPhase6AttendanceMarks({});
    setPhase6Correction(null);
    setPhase6CorrectionReason('');
    setPhase6Report(null);
  }, [detail?.id]);

  useEffect(() => {
    if (view !== 'detail' || detail?.status !== 'active' || !detail?.id) { setPhase6Announcements([]); setPhase6Report(null); return; }
    let live = true;
    void cgm.collectionAnnouncements(Number(detail.id)).then((rows: any[]) => { if (live) setPhase6Announcements(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (live) setPhase6Announcements([]); });
    return () => { live = false; };
  }, [view, detail?.id, detail?.status]);

  const loadManagedActivity = async (activityId: number) => {
    setActivityManagerBusy(true); setError('');
    try { setManagedActivity(await cgm.activityDetail(activityId)); setManagedActivityId(activityId); }
    catch (failure) { setError(asMessage(failure)); }
    finally { setActivityManagerBusy(false); }
  };

  const mutateManagedActivity = async (action: () => Promise<unknown>, success: string) => {
    if (!managedActivityId || !detail?.id) return;
    setActivityManagerBusy(true); setError('');
    try {
      await action();
      setManagedActivity(await cgm.activityDetail(managedActivityId));
      setCollectionActivities(await cgm.collectionActivities(Number(detail.id)) as any[]);
      setMessage(success);
    } catch (failure) { setError(asMessage(failure)); }
    finally { setActivityManagerBusy(false); }
  };

  useEffect(() => {
    if (view !== 'create' || selectedIds.length === 0) {
      setPreview(null);
      setPreviewError('');
      setPreviewLoading(false);
      return;
    }
    const sequence = ++previewSequence.current;
    setPreviewLoading(true);
    setPreviewError('');
    const timer = window.setTimeout(async () => {
      try {
        const result = await cgm.previewCollectionSources(kind, selectedIds);
        if (sequence === previewSequence.current) setPreview(result);
      } catch (failure) {
        if (sequence === previewSequence.current) { setPreview(null); setPreviewError(asMessage(failure)); }
      } finally { if (sequence === previewSequence.current) setPreviewLoading(false); }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [view, kind, selectedIds]);

  const detailKind = detail?.kind as CollectionKind | undefined;
  const detailSources = useMemo(() => {
    if (!detail || !detailKind) return [];
    return Array.isArray(detail.sources?.[detailKind]) ? detail.sources[detailKind] : [];
  }, [detail, detailKind]);
  const activeSourceIds = useMemo(() => new Set(detailSources.filter((source: any) => source.status === 'active').map((source: any) => Number(detailKind === 'classes' ? source.class_id : source.group_id))), [detailSources, detailKind]);
  const detailSourceOptions = detailKind ? options[detailKind] : [];
  const addableOptions = detailSourceOptions.filter((source) => !activeSourceIds.has(Number(source.id)));
  const sourceBreakdown = useMemo(() => {
    const rows = detail?.status === 'active' ? detail?.sourceBreakdown || [] : potentialPreview?.sources || [];
    return new Map<number, number>(rows.map((source: any) => [Number(source.sourceId ?? source.id), Number(source.studentCount || 0)]));
  }, [detail?.sourceBreakdown, detail?.status, potentialPreview]);
  const detailPotentialCount = Number(potentialPreview?.studentCount || 0);
  useEffect(() => {
    if (!detail || !detailKind || detail.status === 'active') { setPotentialPreview(null); setPotentialLoading(false); return; }
    const ids = detailSources.filter((source: any) => source.status === 'active').map((source: any) => Number(detailKind === 'classes' ? source.class_id : source.group_id));
    if (!ids.length) { setPotentialPreview({ studentCount: 0, sources: [] }); setPotentialLoading(false); return; }
    let live = true;
    setPotentialLoading(true);
    void cgm.previewCollectionSources(detailKind, ids).then((result: any) => {
      if (live) setPotentialPreview(result);
    }).catch(() => { if (live) setPotentialPreview(null); }).finally(() => { if (live) setPotentialLoading(false); });
    return () => { live = false; };
  }, [detail?.id, detail?.status, detailKind, detailSources]);

  const openDetail = async (row: CollectionRow) => {
    setView('detail');
    setDetail(null);
    await loadDetail(Number(row.id));
  };
  const startCreate = (nextKind: CollectionKind) => {
    setKind(nextKind);
    setForm({ name: '', description: '' });
    setSelectedIds([]);
    setSourceSearch('');
    setPreview(null);
    setPreviewError('');
    setError('');
    setMessage('');
    setReviewCreate(false);
    setView('create');
  };
  const backToOverview = () => {
    setView('overview');
    setDetail(null);
    setError('');
    setMessage('');
    void loadCollections();
  };
  const selectedOptions = useMemo(() => {
    const byId = new Map(options[kind].map((entry) => [Number(entry.id), entry]));
    return selectedIds.map((id) => byId.get(id)).filter(Boolean) as SourceOption[];
  }, [kind, options, selectedIds]);
  const filteredOptions = useMemo(() => {
    const query = sourceSearch.trim().toLowerCase();
    if (!query) return options[kind];
    return options[kind].filter((source) => [source.name, source.code, source.institution, source.className, source.classCode, source.activityName]
      .some((value) => String(value || '').toLowerCase().includes(query)));
  }, [kind, options, sourceSearch]);

  const submitCreate = async () => {
    if (!form.name.trim() || selectedIds.length === 0 || !preview || previewLoading) return;
    setSaving(true); setError('');
    try {
      const created = await cgm.createCollection({
        kind, name: form.name.trim(), description: form.description.trim(), sourceIds: selectedIds,
      }) as any;
      await loadCollections();
      setReviewCreate(false);
      setView('detail');
      await loadDetail(Number(created.id));
    } catch (failure) { setError(asMessage(failure)); setReviewCreate(false); }
    finally { setSaving(false); }
  };

  const detailMutation = async (action: () => Promise<unknown>, success: string) => {
    if (!detail?.id) return;
    setSaving(true); setError(''); setMessage('');
    try {
      await action();
      await Promise.all([loadDetail(Number(detail.id)), loadCollections()]);
      setMessage(success);
      loadedOptions.current.clear();
      if (detailKind) await loadOptions(detailKind, true);
    } catch (failure) { setError(asMessage(failure)); }
    finally { setSaving(false); }
  };

  const askToConfirm = (definition: { title: string; body: string; confirmLabel: string; action: () => Promise<void> }) => setConfirm(definition);
  const performConfirm = async () => {
    const pending = confirm;
    if (!pending) return;
    setSaving(true); setError(''); setMessage('');
    try { await pending.action(); setConfirm(null); }
    catch (failure) { setError(asMessage(failure)); setConfirm(null); }
    finally { setSaving(false); }
  };

  const addSource = async () => {
    if (!detail?.id || !detailKind || !addSourceId) return;
    const sourceId = Number(addSourceId);
    await detailMutation(() => cgm.addCollectionSource(Number(detail.id), detailKind === 'classes' ? 'class' : 'group', sourceId), 'Source added. The collection is a draft until it is reviewed again.');
  };

  const list = collections.filter((entry) => (kindFilter === 'all' || entry.kind === kindFilter) && (includeArchived ? entry.status === 'archived' : entry.status !== 'archived'));
  const activeCount = collections.filter((entry) => entry.status === 'active').length;
  const filteredClassCount = collections.filter((entry) => entry.kind === 'classes').length;
  const filteredGroupCount = collections.filter((entry) => entry.kind === 'groups').length;

  return (
    <div className="cgm-collections-area space-y-5" data-testid="cgm-collections-area">
      {view === 'overview' && (
        <>
          <div className="collections-dark-surface relative overflow-hidden rounded-[1.7rem] border border-emerald-950/10 bg-gradient-to-br from-[#073b30] via-[#0b5b43] to-[#0f6d50] p-5 text-white shadow-xl shadow-emerald-950/10 sm:p-7">
            <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full border-[1.5rem] border-white/5" />
            <div aria-hidden="true" className="pointer-events-none absolute bottom-[-5rem] right-32 h-48 w-48 rounded-full bg-amber-400/10 blur-3xl" />
            <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
              <div className="max-w-2xl">
                <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[.2em] text-emerald-100"><Layers className="h-3.5 w-3.5" /> Shared workspaces</p>
                <h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">Collections</h1>
                <p className="mt-2 max-w-xl text-sm leading-6 text-emerald-50/85">Bring existing classes or activity groups into a shared view. Collections link to original spaces; they never become another class or copy student records.</p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <button type="button" onClick={() => startCreate('classes')} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/20 bg-white px-4 text-sm font-black text-emerald-950 shadow-md transition hover:-translate-y-0.5 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300" data-testid="collections-create-class">
                  <Plus className="h-4 w-4" /> Create Class Collection
                </button>
                <button type="button" onClick={() => startCreate('groups')} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-amber-200/50 bg-amber-400 px-4 text-sm font-black text-emerald-950 shadow-md transition hover:-translate-y-0.5 hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" data-testid="collections-create-group">
                  <Plus className="h-4 w-4" /> Create Group Collection
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <CountTile label="All collections" value={collections.length} icon={FolderOpen} />
            <CountTile label="Class collections" value={filteredClassCount} icon={Users} />
            <CountTile label="Group collections" value={filteredGroupCount} icon={Layers} />
            <CountTile label="Active & approved" value={activeCount} icon={ShieldCheck} accent />
          </div>

          <section className={card} aria-labelledby="collections-list-heading">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className={label}>Original spaces, connected</p>
                <h2 id="collections-list-heading" className="mt-1 text-xl font-black text-slate-900">Your collections</h2>
                <p className="mt-1 text-xs font-medium text-slate-500">Only collections whose every source is within your permission are shown.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2" aria-label="Filter collections">
                {(['all', 'classes', 'groups'] as const).map((filter) => (
                  <button key={filter} type="button" aria-pressed={kindFilter === filter} onClick={() => setKindFilter(filter)} className={`rounded-full px-3 py-2 text-xs font-black transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${kindFilter === filter ? 'bg-emerald-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-emerald-50'}`}>
                    {filter === 'all' ? 'All' : filter === 'classes' ? 'Class Collections' : 'Group Collections'}
                  </button>
                ))}
                <button type="button" className="mini-button" aria-pressed={includeArchived} onClick={() => setIncludeArchived((value) => !value)}>
                  <Archive className="mr-1 inline h-3.5 w-3.5" /> {includeArchived ? 'Show current' : 'Archived'}
                </button>
              </div>
            </div>
            {listError && <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800"><CircleAlert className="mr-2 inline h-4 w-4" />{listError} <button className="ml-2 underline" onClick={() => void loadCollections()}>Retry</button></div>}
            {listLoading ? (
              <div className="mt-5 grid gap-3 md:grid-cols-2" aria-live="polite" aria-busy="true" data-testid="collections-loading">
                {[1, 2].map((item) => <div key={item} className="h-32 animate-pulse rounded-2xl bg-slate-100" />)}
                <span className="sr-only">Loading collections…</span>
              </div>
            ) : list.length ? (
              <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {list.map((entry) => (
                  <button key={entry.id} type="button" onClick={() => void openDetail(entry)} className="group rounded-2xl border border-slate-200 bg-white p-4 text-left transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-lg hover:shadow-emerald-950/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300" data-testid={`collection-card-${entry.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <span className={`grid h-10 w-10 place-items-center rounded-2xl ${entry.kind === 'classes' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-700'}`}>{entry.kind === 'classes' ? <Users className="h-5 w-5" /> : <Layers className="h-5 w-5" />}</span>
                      <StatusPill status={entry.status} />
                    </div>
                    <p className="mt-4 text-base font-black text-slate-900">{entry.name}</p>
                    <p className="mt-1 line-clamp-2 min-h-9 text-xs leading-5 text-slate-500">{entry.description || 'No description provided.'}</p>
                    <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{sourceLabel(entry.kind)}</span>
                      {entry.status === 'active' ? <span className="text-xs font-black text-emerald-800">{entry.studentCount ?? 0} unique students</span> : <span className="text-xs font-semibold text-slate-400">Available after approval</span>}
                    </div>
                    <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-emerald-800 group-hover:gap-2">Open details <ChevronRight className="h-3.5 w-3.5" /></span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="mt-5 rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/40 px-5 py-10 text-center" data-testid="collections-empty">
                <FolderOpen className="mx-auto h-8 w-8 text-emerald-700" />
                <h3 className="mt-3 text-base font-black text-slate-900">{includeArchived ? 'No archived collections' : 'No collections here yet'}</h3>
                <p className="mx-auto mt-1 max-w-md text-sm leading-6 text-slate-600">{includeArchived ? 'When you archive a collection, it stays here with its source links and history.' : 'Create a collection to connect classes or existing activity groups while leaving every original record in place.'}</p>
                {!includeArchived && <button type="button" className="cgm-primary-button mt-4" onClick={() => startCreate(kindFilter === 'groups' ? 'groups' : 'classes')}><Plus className="mr-2 h-4 w-4" />Start a collection</button>}
              </div>
            )}
          </section>
        </>
      )}

      {view === 'create' && (
        <>
          <button type="button" onClick={backToOverview} className="mini-button"><ArrowLeft className="mr-1 inline h-4 w-4" /> Collections overview</button>
          <div className="overflow-hidden rounded-[1.6rem] border border-emerald-100 bg-white shadow-sm">
            <div className="collections-dark-surface border-b border-emerald-100 bg-gradient-to-r from-emerald-950 to-emerald-800 px-5 py-6 text-white sm:px-7">
              <p className="text-[10px] font-black uppercase tracking-[.2em] text-emerald-200">New shared workspace · Step 1 of 2</p>
              <h1 className="mt-1 text-2xl font-black">Create {sourceLabel(kind)}</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-emerald-50/85">Choose the existing {kind === 'classes' ? 'classes' : 'groups'} this collection references. Their identities and membership records stay in their original spaces.</p>
            </div>
            <div className="grid gap-5 p-4 sm:p-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(18rem,.75fr)]">
              <div className="space-y-5">
                <section className={`${card} !p-4 sm:!p-5`}>
                  <p className={label}>Collection information</p>
                  <div className="mt-3 grid gap-4">
                    <div>
                      <label className={label} htmlFor="collection-name">Collection name</label>
                      <input id="collection-name" value={form.name} onChange={(event) => setForm((value) => ({ ...value, name: event.target.value }))} className={`${inputClass} mt-1`} maxLength={120} placeholder={kind === 'classes' ? 'e.g. First-year lab classes' : 'e.g. Shared case-study groups'} autoComplete="off" required />
                    </div>
                    <div>
                      <label className={label} htmlFor="collection-description">Description <span className="normal-case tracking-normal text-slate-400">· optional</span></label>
                      <textarea id="collection-description" value={form.description} onChange={(event) => setForm((value) => ({ ...value, description: event.target.value }))} className={`${inputClass} mt-1 min-h-20 resize-y`} maxLength={2000} placeholder="What connects these original spaces?" />
                    </div>
                  </div>
                </section>

                <section className={`${card} !p-4 sm:!p-5`} aria-labelledby="collection-source-picker-heading">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className={label}>Choose original sources</p>
                      <h2 id="collection-source-picker-heading" className="mt-1 text-base font-black text-slate-900">{kind === 'classes' ? 'Classes you can manage' : 'Groups you can manage'}</h2>
                    </div>
                    <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-black text-emerald-900">{selectedIds.length} selected</span>
                  </div>
                  <div className="relative mt-4">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input aria-label={`Search ${kind}`} className={`${inputClass} pl-9`} placeholder={kind === 'classes' ? 'Search name, code or institution' : 'Search group, activity, class or institution'} value={sourceSearch} onChange={(event) => setSourceSearch(event.target.value)} />
                  </div>
                  {optionsError && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{optionsError} <button type="button" className="underline" onClick={() => void loadOptions(kind, true)}>Retry</button></p>}
                  {optionsLoading ? (
                    <div className="mt-4 space-y-2" aria-live="polite" aria-busy="true" data-testid="collection-sources-loading">
                      {[1, 2, 3].map((item) => <div key={item} className="h-[4.5rem] animate-pulse rounded-xl bg-slate-100" />)}
                      <span className="sr-only">Loading eligible sources…</span>
                    </div>
                  ) : filteredOptions.length ? (
                    <div className="mt-3 max-h-[26rem] space-y-2 overflow-y-auto pr-1">
                      {filteredOptions.map((source) => {
                        const selected = selectedIds.includes(Number(source.id));
                        return (
                          <label key={source.id} className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${selected ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-200' : 'border-slate-200 bg-white hover:border-emerald-200 hover:bg-emerald-50/30'}`}>
                            <input type="checkbox" checked={selected} onChange={() => setSelectedIds((current) => selected ? current.filter((id) => id !== Number(source.id)) : [...current, Number(source.id)])} className="mt-1 h-4 w-4 rounded border-slate-300 accent-emerald-700 focus-visible:ring-2 focus-visible:ring-emerald-400" aria-label={`Select ${source.kind}: ${source.name}${source.code ? `, ${source.code}` : ''}`} />
                            <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${kind === 'classes' ? 'bg-white text-emerald-800' : 'bg-amber-50 text-amber-700'}`}>{kind === 'classes' ? <Users className="h-4 w-4" /> : <Layers className="h-4 w-4" />}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm leading-5"><SourceDescriptor kind={kind} source={source} /></span>
                              {kind === 'groups' && <span className="mt-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">Original group · {source.institution || 'Institution not listed'}</span>}
                            </span>
                            <span className="shrink-0 text-right"><span className="block text-sm font-black text-slate-900">{source.studentCount}</span><span className="text-[9px] font-bold uppercase tracking-wider text-slate-400">active students</span></span>
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="mt-4 rounded-xl border border-dashed border-slate-200 px-4 py-7 text-center">
                      <p className="text-sm font-black text-slate-700">{options[kind].length ? 'No sources match that search' : `No eligible ${kind} found`}</p>
                      <p className="mt-1 text-xs leading-5 text-slate-500">Only active sources in classes where you have collection permission are listed.</p>
                    </div>
                  )}
                </section>
              </div>

              <aside className="space-y-4">
                <div className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-white p-4 sm:p-5" aria-live="polite" data-testid="collection-selection-summary">
                  <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[.17em] text-amber-800"><ShieldCheck className="h-4 w-4" /> Selection summary</p>
                  <p className="mt-3 text-sm font-semibold text-slate-700">Unique students across chosen sources</p>
                  <p className="mt-1 text-4xl font-black tracking-tight text-emerald-950" data-testid="collection-preview-count">{previewLoading ? <LoaderCircle className="inline h-7 w-7 animate-spin" /> : selectedIds.length ? (preview?.studentCount ?? '—') : '0'}</p>
                  {previewError && <p role="alert" className="mt-2 text-xs font-semibold text-rose-700">{previewError}</p>}
                  {previewLoading && <p className="mt-1 text-xs text-slate-500">Rechecking active memberships…</p>}
                  <div className="mt-4 border-t border-amber-200 pt-3">
                    <p className={label}>Selected original spaces</p>
                    {selectedOptions.length ? <ul className="mt-2 space-y-2">
                      {selectedOptions.map((source) => (
                        <li key={source.id} className="flex items-start justify-between gap-3 rounded-xl bg-white/80 p-2.5 text-xs">
                          <span className="min-w-0"><span className="block font-black text-slate-800">{source.name}</span><span className="mt-0.5 block truncate text-[10px] text-slate-500">{kind === 'classes' ? `${source.code || ''} · ${source.institution || ''}` : `${source.activityName || ''} · ${source.className || ''}`}</span></span>
                          <span className="shrink-0 font-black text-emerald-800">{source.studentCount} <span className="font-semibold text-slate-400">in source</span></span>
                        </li>
                      ))}
                    </ul> : <p className="mt-2 rounded-xl bg-white/70 px-3 py-4 text-center text-xs font-medium text-slate-400">Choose one or more {kind} to preview the combined count.</p>}
                  </div>
                  <div className="collections-dark-surface mt-4 rounded-xl bg-emerald-950 px-3 py-3 text-xs leading-5 text-emerald-50">
                    <p className="font-black">One shared view, original records</p>
                    <p className="mt-1 text-emerald-100/80">Membership stays live in each source. Students who appear more than once count once in the combined total.</p>
                  </div>
                  <button type="button" onClick={() => setReviewCreate(true)} disabled={!form.name.trim() || !selectedIds.length || previewLoading || !preview || Boolean(previewError) || saving} className="cgm-primary-button mt-4 w-full justify-center disabled:cursor-not-allowed disabled:opacity-50" data-testid="collection-review-create">
                    Review selection <ArrowRight className="ml-2 h-4 w-4" />
                  </button>
                  {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</p>}
                </div>
              </aside>
            </div>
          </div>
        </>
      )}

      {view === 'detail' && (
        <>
          <button type="button" onClick={backToOverview} className="mini-button"><ArrowLeft className="mr-1 inline h-4 w-4" /> Collections overview</button>
          {detailLoading ? (
            <div className={`${card} animate-pulse`} data-testid="collection-detail-loading" aria-busy="true"><div className="h-8 w-1/3 rounded-lg bg-slate-100" /><div className="mt-5 h-32 rounded-2xl bg-slate-100" /><span className="sr-only">Loading collection details…</span></div>
          ) : detailError ? (
            <div className={card}><p role="alert" className="text-sm font-semibold text-rose-700">{detailError}</p><button type="button" className="mini-button mt-3" onClick={() => detail?.id && void loadDetail(Number(detail.id))}><RefreshCw className="mr-1 inline h-3.5 w-3.5" />Try again</button></div>
          ) : detail && detailKind ? (
            <>
              <div className="collections-dark-surface relative overflow-hidden rounded-[1.6rem] border border-emerald-950/10 bg-gradient-to-br from-[#073b30] to-[#0e654c] p-5 text-white shadow-lg shadow-emerald-950/10 sm:p-7">
                <div className="relative flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                  <div>
                    <p className="flex flex-wrap items-center gap-2 text-[10px] font-black uppercase tracking-[.18em] text-emerald-100"><span>{sourceLabel(detailKind)}</span><span className="text-amber-300">·</span><span>Original spaces linked</span></p>
                    <h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">{detail.name}</h1>
                    <p className="mt-2 max-w-2xl text-sm leading-6 text-emerald-50/85">{detail.description || 'No description provided.'}</p>
                  </div>
                  <StatusPill status={detail.status} />
                </div>
                <div className="relative mt-5 grid grid-cols-2 gap-3 sm:max-w-lg">
                  <div className="rounded-xl border border-white/10 bg-white/10 p-3"><p className="text-[9px] font-black uppercase tracking-[.16em] text-emerald-100">Active sources</p><p className="mt-1 text-2xl font-black">{detailSources.filter((source: any) => source.status === 'active').length}</p></div>
                  <div className="rounded-xl border border-amber-300/30 bg-amber-300/10 p-3"><p className="text-[9px] font-black uppercase tracking-[.16em] text-amber-100">{detail.status === 'active' ? 'Unique students' : 'Potential students'}</p><p className="mt-1 text-2xl font-black">{detail.status === 'active' ? detail.studentCount ?? detailPotentialCount : potentialLoading ? <LoaderCircle className="inline h-5 w-5 animate-spin" /> : potentialPreview ? detailPotentialCount : '—'}</p></div>
                </div>
              </div>
              {message && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{message}</p>}
              {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800">{error}</p>}

              {detail.status === 'active' && <section className={card} aria-labelledby="collection-activities-heading" data-testid="collection-activities">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><p className={label}>Independent CGM activity</p><h2 id="collection-activities-heading" className="mt-1 text-lg font-black text-slate-900">Shared activities</h2><p className="mt-1 text-xs leading-5 text-slate-500">Collection activity groups are separate from original classes and groups. Source leadership and assignments stay unchanged.</p></div>
                  <button type="button" className="cgm-primary-button justify-center" disabled={saving} onClick={() => { setActivityFormOpen((open) => !open); setActivityPreview(null); setActivityParticipantIds([]); }}> <Plus className="mr-1 h-4 w-4" /> Create activity</button>
                </div>
                {collectionActivities.length > 0 && <div className="mt-4 grid gap-2 sm:grid-cols-2">{collectionActivities.map((activity: any) => <article key={activity.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3"><div className="flex items-start justify-between gap-2"><div><p className="text-sm font-black text-slate-900">{activity.name}</p><p className="mt-1 text-xs text-slate-600">{activity.eligibleCount} eligible · {activity.groupCount} groups · {activity.assignedCount} placed</p><p className="mt-1 text-[10px] font-black uppercase tracking-wide text-emerald-800">{activity.assignmentStrategy.replaceAll('_', ' ')} · {activity.status}</p></div><StatusPill status={activity.status} /></div><button type="button" className="mini-button mt-3 w-full justify-center" disabled={activityManagerBusy} onClick={() => void loadManagedActivity(Number(activity.id))}>Manage activity groups and assignments</button></article>)}</div>}
                {managedActivityId && managedActivity?.activity && <div className="mt-4 rounded-2xl border border-emerald-200 bg-white p-4" data-testid="shared-activity-manager">
                  <div className="flex flex-wrap items-start justify-between gap-2"><div><p className={label}>Activity management · independent of source groups</p><h3 className="mt-1 text-base font-black text-slate-900">{managedActivity.activity.name}</h3><p className="mt-1 text-xs text-slate-600">{managedActivity.activity.status} · {managedActivity.config?.assignmentStrategy || collectionActivities.find((item: any) => Number(item.id) === managedActivityId)?.assignmentStrategy}</p></div><button type="button" className="mini-button" onClick={() => { setManagedActivityId(null); setManagedActivity(null); }}>Close</button></div>
                  <div className="mt-3 flex flex-wrap gap-2"><button type="button" className="mini-button" disabled={activityManagerBusy} onClick={() => void mutateManagedActivity(() => cgm.addGroups(managedActivityId, { count: Math.max(2, Number(managedActivity.config?.groupCount || 4)), capacity: managedActivity.config?.capacity || null }), 'Activity groups are ready.')}>Add planned activity groups</button>
                    {['balanced', 'randomized'].includes(String(collectionActivities.find((item: any) => Number(item.id) === managedActivityId)?.assignmentStrategy)) && <button type="button" className="mini-button" disabled={activityManagerBusy} onClick={() => void mutateManagedActivity(() => cgm.generateGroups(managedActivityId, {}), 'Eligible students were assigned in this activity only.')}>Generate activity assignments</button>}
                    {['draft', 'paused'].includes(String(managedActivity.activity.status)) && <button type="button" className="mini-button" disabled={activityManagerBusy} onClick={() => void mutateManagedActivity(() => cgm.activityLifecycle(managedActivityId, 'open'), 'Shared activity opened for eligible students.')}>Open to eligible students</button>}
                    {['open', 'published', 'active'].includes(String(managedActivity.activity.status)) && <button type="button" className="mini-button" disabled={activityManagerBusy} onClick={() => void mutateManagedActivity(() => cgm.activityLifecycle(managedActivityId, 'complete'), 'Shared activity completed.')}>Complete activity</button>}
                  </div>
                  {managedActivity.groups?.length > 0 && <div className="mt-3 grid gap-2 sm:grid-cols-2">{managedActivity.groups.map((group: any) => <div key={group.id} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs"><strong>{group.name}</strong><span className="float-right text-slate-600">{group.size} placed{group.capacity ? ` / ${group.capacity}` : ''}</span></div>)}</div>}
                  {collectionActivities.find((item: any) => Number(item.id) === managedActivityId)?.assignmentStrategy === 'manual' && managedActivity.unassigned?.length > 0 && managedActivity.groups?.length > 0 && <form className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(event) => { event.preventDefault(); if (!manualAssignment.studentId || !manualAssignment.groupId) return; void mutateManagedActivity(() => cgm.assignActivityStudent(managedActivityId, Number(manualAssignment.studentId), Number(manualAssignment.groupId)), 'Manual placement requested. Any required PHANTOM approval remains in force.'); }}><select className={inputClass} aria-label="Eligible unassigned student" value={manualAssignment.studentId} onChange={(event) => setManualAssignment({ ...manualAssignment, studentId: event.target.value })}><option value="">Choose eligible student</option>{managedActivity.unassigned.map((student: any) => <option key={student.id} value={student.id}>{student.full_name}</option>)}</select><select className={inputClass} aria-label="Shared activity group" value={manualAssignment.groupId} onChange={(event) => setManualAssignment({ ...manualAssignment, groupId: event.target.value })}><option value="">Choose activity group</option>{managedActivity.groups.map((group: any) => <option key={group.id} value={group.id}>{group.name}</option>)}</select><button type="submit" className="mini-button" disabled={activityManagerBusy || !manualAssignment.studentId || !manualAssignment.groupId}>Place student</button></form>}
                  {activityManagerBusy && <p className="mt-3 text-xs font-semibold text-emerald-800" aria-live="polite">Updating shared activity…</p>}
                </div>}
                {activityFormOpen && <div className="mt-4 space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
                  <div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-bold text-slate-700">Activity name<input className={inputClass} value={activityForm.name} onChange={(event) => setActivityForm({ ...activityForm, name: event.target.value })} maxLength={160} /></label><label className="text-xs font-bold text-slate-700">Grouping mode<select className={inputClass} value={activityForm.strategy} onChange={(event) => setActivityForm({ ...activityForm, strategy: event.target.value })}><option value="manual">Manual placement</option><option value="balanced">Balanced groups</option><option value="randomized">Randomized groups</option><option value="equal_probability">Independent equal-probability draw</option></select></label><label className="text-xs font-bold text-slate-700">Number of activity groups<input type="number" min="2" max="50" className={inputClass} value={activityForm.groupCount} onChange={(event) => setActivityForm({ ...activityForm, groupCount: event.target.value })} /></label><label className="text-xs font-bold text-slate-700">Description<input className={inputClass} value={activityForm.description} onChange={(event) => setActivityForm({ ...activityForm, description: event.target.value })} maxLength={2000} /></label><label className="flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 p-3 text-xs font-bold text-emerald-950"><input type="checkbox" checked={activityForm.attendanceEnabled} onChange={(event) => setActivityForm({ ...activityForm, attendanceEnabled: event.target.checked })} />Enable separate collection attendance</label></div>
                  <div className="flex flex-wrap items-center gap-2"><button type="button" className="mini-button" disabled={activitySaving} onClick={async () => { setActivitySaving(true); setError(''); try { const result: any = await cgm.previewCollectionActivityParticipants(Number(detail.id)); setActivityPreview(result); setActivityParticipantIds((result.students || []).map((student: any) => Number(student.studentId))); } catch (failure) { setError(asMessage(failure)); } finally { setActivitySaving(false); } }}>{activitySaving ? 'Loading roster…' : 'Preview eligible roster'}</button>{activityPreview && <span className="text-xs font-bold text-emerald-800">{activityPreview.total} unique eligible student{activityPreview.total === 1 ? '' : 's'}</span>}</div>
                  {activityPreview && <div className="max-h-64 overflow-auto rounded-xl border border-slate-200 bg-white p-2"><div className="flex items-center justify-between px-2 py-1"><p className="text-[10px] font-black uppercase tracking-wide text-slate-500">Roster preview · current active sources</p><button type="button" className="text-[10px] font-bold text-emerald-800 underline" onClick={() => setActivityParticipantIds(activityParticipantIds.length === activityPreview.students.length ? [] : activityPreview.students.map((student: any) => Number(student.studentId)))}>{activityParticipantIds.length === activityPreview.students.length ? 'Clear all' : 'Select all'}</button></div>{activityPreview.students.map((student: any) => <label key={student.studentId} className="flex items-start gap-2 border-t border-slate-100 px-2 py-2 text-xs"><input type="checkbox" checked={activityParticipantIds.includes(Number(student.studentId))} onChange={(event) => setActivityParticipantIds((ids) => event.target.checked ? [...ids, Number(student.studentId)] : ids.filter((id) => id !== Number(student.studentId)))} /><span><strong>{student.fullName}</strong><span className="block text-slate-500">{student.sources.map((source: any) => source.label).join(' · ')}</span></span></label>)}</div>}
                  <div className="flex justify-end gap-2"><button type="button" className="mini-button" onClick={() => setActivityFormOpen(false)}>Cancel</button><button type="button" className="cgm-primary-button" disabled={activitySaving || !activityPreview || !activityForm.name.trim() || activityParticipantIds.length === 0} onClick={async () => { setActivitySaving(true); setError(''); try { await cgm.createCollectionActivity(Number(detail.id), { name: activityForm.name, description: activityForm.description, strategy: activityForm.strategy, groupCount: Number(activityForm.groupCount), attendanceEnabled: activityForm.attendanceEnabled, participantIds: activityParticipantIds }); setActivityFormOpen(false); setActivityForm({ name: '', description: '', strategy: 'balanced', groupCount: '4', attendanceEnabled: false }); setActivityPreview(null); await loadDetail(Number(detail.id)); setCollectionActivities(await cgm.collectionActivities(Number(detail.id)) as any[]); setMessage('Shared activity created. Original memberships and assignments were not changed.'); } catch (failure) { setError(asMessage(failure)); } finally { setActivitySaving(false); } }}>{activitySaving ? 'Creating…' : 'Create shared activity'}</button></div>
                </div>}
              </section>}

              {detail.status === 'active' && <section className={card} aria-labelledby="collection-operations-heading" data-testid="collection-phase6-operations">
                <div className="flex flex-wrap items-start justify-between gap-3"><div><p className={label}>Phase 6 · shared operations</p><h2 id="collection-operations-heading" className="mt-1 text-lg font-black text-slate-900">Announcements, attendance & reports</h2><p className="mt-1 max-w-2xl text-xs leading-5 text-slate-500">These records belong to this collection only. They do not publish into original class feeds or attendance books.</p></div>
                  <button type="button" className="mini-button" disabled={phase6Busy} onClick={async () => { setPhase6Busy(true); try { setPhase6Report(await cgm.collectionReport(Number(detail.id))); } catch (failure) { setError(asMessage(failure)); } finally { setPhase6Busy(false); } }}>{phase6Busy ? 'Loading…' : 'Refresh consolidated report'}</button>
                </div>
                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <form className="space-y-3 rounded-2xl border border-emerald-100 bg-emerald-50/40 p-4" onSubmit={async (event) => { event.preventDefault(); setPhase6Busy(true); setError(''); try { const audience: any = { kind: phase6Form.audienceKind }; if (phase6Form.audienceKind === 'classes') audience.classIds = [Number(phase6Form.audienceId)]; if (phase6Form.audienceKind === 'groups') audience.groupIds = [Number(phase6Form.audienceId)]; await cgm.createCollectionAnnouncement(Number(detail.id), { title: phase6Form.title, body: phase6Form.body, audience }); setPhase6Form({ ...phase6Form, title: '', body: '' }); setPhase6Announcements(await cgm.collectionAnnouncements(Number(detail.id)) as any[]); setMessage('Collection announcement posted. Student notifications are deduplicated; original class feeds were not changed.'); } catch (failure) { setError(asMessage(failure)); } finally { setPhase6Busy(false); } }}>
                    <p className="text-xs font-black uppercase tracking-wide text-emerald-900">Post a collection-only announcement</p>
                    <label className="block text-xs font-bold text-slate-700">Audience<select className={inputClass} value={phase6Form.audienceKind} onChange={(event) => setPhase6Form({ ...phase6Form, audienceKind: event.target.value, audienceId: '' })}><option value="collection">All current collection participants</option>{detailKind === 'classes' && <option value="classes">One source class</option>}{detailKind === 'groups' && <option value="groups">One source group</option>}</select></label>
                    {phase6Form.audienceKind !== 'collection' && <label className="block text-xs font-bold text-slate-700">Source<select required className={inputClass} value={phase6Form.audienceId} onChange={(event) => setPhase6Form({ ...phase6Form, audienceId: event.target.value })}><option value="">Choose source…</option>{detailSources.filter((source: any) => source.status === 'active').map((source: any) => { const id = phase6Form.audienceKind === 'classes' ? Number(source.class_id) : Number(source.group_id); return <option key={id} value={id}>{phase6Form.audienceKind === 'classes' ? source.name : `${source.group_name || `Group ${source.position}`} · ${source.activity_name}`}</option>; })}</select></label>}
                    <label className="block text-xs font-bold text-slate-700">Title<input required maxLength={180} className={inputClass} value={phase6Form.title} onChange={(event) => setPhase6Form({ ...phase6Form, title: event.target.value })} /></label>
                    <label className="block text-xs font-bold text-slate-700">Message<textarea required maxLength={2000} rows={3} className={inputClass} value={phase6Form.body} onChange={(event) => setPhase6Form({ ...phase6Form, body: event.target.value })} /></label>
                    <button type="submit" disabled={phase6Busy || !phase6Form.title.trim() || !phase6Form.body.trim() || (phase6Form.audienceKind !== 'collection' && !phase6Form.audienceId)} className="cgm-primary-button disabled:opacity-50">{phase6Busy ? 'Posting…' : 'Post announcement'}</button>
                    <div className="max-h-48 space-y-2 overflow-auto">{phase6Announcements.map((notice: any) => <article key={notice.id} className="rounded-xl border border-white bg-white p-3"><p className="text-sm font-black text-slate-900">{notice.title}</p><p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-slate-600">{notice.body}</p><p className="mt-2 text-[10px] font-semibold text-slate-400">{notice.recipientCount} unique recipients · {notice.audienceKind} · {notice.createdAt}</p></article>)}</div>
                  </form>
                  <div className="space-y-3 rounded-2xl border border-amber-100 bg-amber-50/40 p-4">
                    <p className="text-xs font-black uppercase tracking-wide text-amber-900">Collection attendance</p>
                    {collectionActivities.length ? <>
                      <label className="block text-xs font-bold text-slate-700">Shared activity<select className={inputClass} value={phase6AttendanceForm.activityId} onChange={(event) => setPhase6AttendanceForm({ ...phase6AttendanceForm, activityId: event.target.value })}><option value="">Choose activity…</option>{collectionActivities.filter((activity: any) => ['open', 'published', 'active'].includes(activity.status)).map((activity: any) => <option key={activity.id} value={activity.id}>{activity.name}</option>)}</select></label>
                      <div className="grid gap-2 sm:grid-cols-2"><label className="text-xs font-bold text-slate-700">Session title<input className={inputClass} value={phase6AttendanceForm.title} onChange={(event) => setPhase6AttendanceForm({ ...phase6AttendanceForm, title: event.target.value })} /></label><label className="text-xs font-bold text-slate-700">Date<input type="date" className={inputClass} value={phase6AttendanceForm.sessionDate} onChange={(event) => setPhase6AttendanceForm({ ...phase6AttendanceForm, sessionDate: event.target.value })} /></label></div>
                      <button type="button" className="mini-button" disabled={phase6Busy || !phase6AttendanceForm.activityId || !phase6AttendanceForm.title.trim()} onClick={async () => { setPhase6Busy(true); setError(''); try { const created: any = await cgm.createCollectionAttendanceSession(Number(phase6AttendanceForm.activityId), { title: phase6AttendanceForm.title, sessionDate: phase6AttendanceForm.sessionDate }); const sessionId = Number(created.sessionId || created.data?.sessionId); const session: any = await cgm.collectionAttendanceSession(sessionId); setPhase6AttendanceDetail(session); setPhase6AttendanceMarks({}); setMessage('Collection attendance roster frozen from the activity’s eligible participants.'); } catch (failure) { setError(asMessage(failure)); } finally { setPhase6Busy(false); } }}>{phase6Busy ? 'Opening…' : 'Open attendance session'}</button>
                    </> : <p className="text-xs leading-5 text-slate-500">Create and open a shared activity before taking its independent attendance.</p>}
                    {phase6AttendanceDetail && <div className="space-y-2 border-t border-amber-200 pt-3"><p className="text-sm font-black text-slate-900">{phase6AttendanceDetail.session?.title} · {phase6AttendanceDetail.students?.length || 0} eligible</p><div className="max-h-56 space-y-1 overflow-auto">{(phase6AttendanceDetail.students || []).map((student: any) => <div key={student.studentId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2 text-xs"><label className="flex min-w-0 flex-1 items-center justify-between gap-2"><span>{student.fullName}<span className="block text-[9px] text-slate-400">{student.sources.map((source: any) => `${source.kind} ${source.id}`).join(' · ')}</span></span><select aria-label={`Attendance for ${student.fullName}`} value={phase6AttendanceMarks[student.studentId] || student.status || ''} className="rounded border border-slate-200 p-1" onChange={(event) => setPhase6AttendanceMarks({ ...phase6AttendanceMarks, [student.studentId]: event.target.value })}><option value="">Unrecorded</option><option value="present">Present</option><option value="late">Late</option><option value="absent">Absent</option><option value="excused">Excused</option></select></label>{student.recordId && phase6AttendanceMarks[student.studentId] && phase6AttendanceMarks[student.studentId] !== student.status && <button type="button" className="text-[10px] font-black text-amber-800 underline" disabled={phase6Busy} onClick={() => { setPhase6Correction({ recordId: Number(student.recordId), studentId: Number(student.studentId) }); setPhase6CorrectionReason(''); }}>Correct with reason</button>}{phase6Correction?.recordId === Number(student.recordId) && <div className="basis-full rounded-lg border border-amber-200 bg-amber-50 p-2"><label className="block text-[10px] font-bold text-amber-950">Reason required for correction<textarea maxLength={500} rows={2} className={inputClass} value={phase6CorrectionReason} onChange={(event) => setPhase6CorrectionReason(event.target.value)} /></label><div className="mt-2 flex gap-2"><button type="button" className="mini-button" disabled={phase6Busy || !phase6CorrectionReason.trim()} onClick={async () => { setPhase6Busy(true); try { await cgm.correctCollectionAttendance(Number(student.recordId), phase6AttendanceMarks[student.studentId], phase6CorrectionReason.trim()); setPhase6AttendanceDetail(await cgm.collectionAttendanceSession(Number(phase6AttendanceDetail.session.id))); setPhase6Report(await cgm.collectionReport(Number(detail.id), Number(phase6AttendanceDetail.session.activityId))); setPhase6Correction(null); setPhase6CorrectionReason(''); setMessage('Attendance corrected with a reason and retained in the audit history.'); } catch (failure) { setError(asMessage(failure)); } finally { setPhase6Busy(false); } }}>Save correction</button><button type="button" className="mini-button" onClick={() => { setPhase6Correction(null); setPhase6CorrectionReason(''); }}>Cancel</button></div></div>}</div>)}</div>{phase6AttendanceDetail.history?.length > 0 && <details className="rounded-lg border border-amber-100 bg-white p-2"><summary className="cursor-pointer text-[10px] font-black text-amber-900">Attendance audit history ({phase6AttendanceDetail.history.length})</summary><ul className="mt-2 max-h-40 space-y-1 overflow-auto">{phase6AttendanceDetail.history.map((event: any) => <li key={event.id} className="text-[10px] text-slate-600">{event.occurredAt} · {event.actor} {event.action} {event.oldStatus ? `${event.oldStatus} → ` : ''}{event.newStatus}{event.reason ? ` · ${event.reason}` : ''}</li>)}</ul></details>}<div className="flex flex-wrap gap-2"><button type="button" className="mini-button" disabled={phase6Busy} onClick={async () => { setPhase6Busy(true); try { await cgm.recordCollectionAttendance(Number(phase6AttendanceDetail.session.id), (phase6AttendanceDetail.students || []).filter((student: any) => phase6AttendanceMarks[student.studentId]).map((student: any) => ({ studentId: Number(student.studentId), status: phase6AttendanceMarks[student.studentId] }))); setPhase6AttendanceDetail(await cgm.collectionAttendanceSession(Number(phase6AttendanceDetail.session.id))); setPhase6Report(await cgm.collectionReport(Number(detail.id), Number(phase6AttendanceDetail.session.activityId))); setMessage('Attendance saved. Existing records are retained; any correction requires a reason and remains in audit history.'); } catch (failure) { setError(asMessage(failure)); } finally { setPhase6Busy(false); } }}>Save attendance</button><button type="button" className="mini-button" disabled={phase6Busy || phase6AttendanceDetail.session?.status !== 'open'} onClick={async () => { setPhase6Busy(true); try { await cgm.closeCollectionAttendance(Number(phase6AttendanceDetail.session.id)); setPhase6AttendanceDetail(await cgm.collectionAttendanceSession(Number(phase6AttendanceDetail.session.id))); } catch (failure) { setError(asMessage(failure)); } finally { setPhase6Busy(false); } }}>Close session</button></div></div>}
                    {phase6Report && <div className="border-t border-amber-200 pt-3 text-xs text-slate-700"><p className="font-black">Consolidated · {phase6Report.eligibleStudents} unique eligible · {phase6Report.participatingStudents} participating</p><p className="mt-1">Attendance: {phase6Report.attendance?.present || 0} present · {phase6Report.attendance?.late || 0} late · {phase6Report.attendance?.absent || 0} absent · {phase6Report.attendance?.excused || 0} excused</p><p className="mt-1 text-[10px] text-slate-500">Per-source rows may overlap; do not sum them as distinct students.</p></div>}
                  </div>
                </div>
              </section>}

              {detail.status === 'draft' || detail.status === 'rejected' ? (
                <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm leading-6 text-amber-950"><strong>Review required.</strong> Submit this collection to PHANTOM before it becomes available as an active shared workspace.</p>
                  <button type="button" onClick={() => void detailMutation(() => cgm.submitCollection(Number(detail.id)), 'Submitted for PHANTOM review.')} disabled={saving} className="cgm-primary-button shrink-0 justify-center">{saving ? 'Submitting…' : 'Submit for review'}</button>
                </div>
              ) : detail.status === 'pending' ? (
                <div className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-4 text-sm font-semibold text-amber-900"><Clock3 className="h-5 w-5 shrink-0" /> Awaiting PHANTOM review.</div>
              ) : null}

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(19rem,.85fr)]">
                <section className={card} aria-labelledby="collection-original-sources-heading">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className={label}>Source breakdown</p>
                      <h2 id="collection-original-sources-heading" className="mt-1 text-lg font-black text-slate-900">Original {detailKind === 'classes' ? 'classes' : 'groups'}</h2>
                      <p className="mt-1 text-xs leading-5 text-slate-500">Each source remains the original CGM space. Removing a link never removes its students, activity, group or history.</p>
                    </div>
                  </div>
                  {optionsError && <p role="alert" className="mt-3 text-xs font-semibold text-rose-700">{optionsError} <button type="button" onClick={() => detailKind && void loadOptions(detailKind, true)} className="underline">Retry</button></p>}
                  {optionsLoading && !detailSourceOptions.length && <p className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-500" aria-live="polite">Loading source choices…</p>}
                  <div className="mt-4 space-y-2">
                    {detailSources.map((source: any) => {
                      const sourceId = Number(detailKind === 'classes' ? source.class_id : source.group_id);
                      const isActive = source.status === 'active';
                      const count = sourceBreakdown.get(sourceId) || 0;
                      return (
                        <div key={source.relationship_id} className={`rounded-2xl border p-3.5 sm:p-4 ${isActive ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-80'}`}>
                          <div className="flex items-start gap-3">
                            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${detailKind === 'classes' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-700'}`}>{detailKind === 'classes' ? <Users className="h-4 w-4" /> : <Layers className="h-4 w-4" />}</span>
                            <div className="min-w-0 flex-1">
                              <p className="text-[9px] font-black uppercase tracking-[.14em] text-slate-400">Original {detailKind === 'classes' ? 'class' : 'group'}{detailKind === 'groups' ? ` · ${source.activity_name || 'Activity'}` : ''}</p>
                              <p className="mt-1 text-sm leading-5"><SourceDescriptor kind={detailKind} source={source} /></p>
                              <p className="mt-1 text-[11px] font-semibold text-slate-500">{count} current student{count === 1 ? '' : 's'} in this source</p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-2">
                              <StatusPill status={isActive ? 'active' : source.status === 'removed' ? 'removed' : String(source.status || 'draft')} />
                              {isActive && detailSources.filter((item: any) => item.status === 'active').length > 1 && detail.status !== 'archived' && (
                                <button type="button" className="rounded-lg px-2 py-1 text-[10px] font-black text-rose-700 hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300" onClick={() => askToConfirm({
                                  title: 'Remove this source link?',
                                  body: `Remove ${detailKind === 'classes' ? source.name : source.group_name || `Group ${source.position}`} from this collection? The original ${detailKind === 'classes' ? 'class and its memberships' : 'group, activity and assignments'} stay exactly as they are. The collection returns to draft and needs approval again.`,
                                  confirmLabel: 'Remove source link',
                                  action: async () => {
                                    await cgm.removeCollectionSource(Number(detail.id), detailKind === 'classes' ? 'class' : 'group', sourceId);
                                    setConfirm(null);
                                    setMessage('Source link removed. Original CGM records remain untouched.');
                                    await Promise.all([loadDetail(Number(detail.id)), loadCollections()]);
                                  },
                                })}>Remove link</button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {!detailSources.length && <div className="rounded-xl border border-dashed border-slate-200 p-5 text-center text-sm text-slate-500">No sources are linked yet.</div>}
                  </div>

                  {detail.status !== 'archived' && detail.status !== 'suspended' && (
                    <div className="mt-4 rounded-2xl border border-dashed border-emerald-200 bg-emerald-50/30 p-3.5">
                      <label htmlFor="collection-add-source" className={label}>Add an existing {detailKind === 'classes' ? 'class' : 'group'}</label>
                      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                        <select id="collection-add-source" className={`${inputClass} min-w-0 flex-1`} value={addSourceId} onChange={(event) => setAddSourceId(event.target.value)} disabled={optionsLoading}>
                          <option value="">Choose a source you can manage…</option>
                          {addableOptions.map((source) => <option key={source.id} value={source.id}>{source.name}{source.code ? ` · ${source.code}` : ''}{detailKind === 'groups' ? ` · ${source.activityName} · ${source.className}` : ''}</option>)}
                        </select>
                        <button type="button" className="mini-button justify-center" disabled={!addSourceId || saving} onClick={() => void addSource()}><Plus className="mr-1 inline h-4 w-4" />Add source</button>
                      </div>
                      {addableOptions.length === 0 && <p className="mt-2 text-[11px] font-medium text-slate-500">No other eligible active sources are currently available to you.</p>}
                    </div>
                  )}
                </section>

                <aside className="space-y-4">
                  <section className={card} aria-labelledby="collection-settings-heading">
                    <p className={label}>Management</p>
                    <h2 id="collection-settings-heading" className="mt-1 text-lg font-black text-slate-900">Collection details</h2>
                    <p className="mt-1 text-xs leading-5 text-slate-500">Edit the collection here. Its approved name, description and live student count are reflected on the My Classes cards. It remains linked to the original spaces—not a duplicate class. Changes to an approved collection return it to draft and require PHANTOM approval again.</p>
                    <div className="mt-4 space-y-3">
                      <div><label className={label} htmlFor="collection-edit-name">Name</label><input id="collection-edit-name" className={`${inputClass} mt-1`} maxLength={120} value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} disabled={detail.status === 'archived' || detail.status === 'suspended'} /></div>
                      <div><label className={label} htmlFor="collection-edit-description">Description</label><textarea id="collection-edit-description" className={`${inputClass} mt-1 min-h-20 resize-y`} maxLength={2000} value={descriptionDraft} onChange={(event) => setDescriptionDraft(event.target.value)} disabled={detail.status === 'archived' || detail.status === 'suspended'} /></div>
                      <button type="button" className="mini-button w-full justify-center" disabled={saving || detail.status === 'archived' || detail.status === 'suspended' || (nameDraft.trim() === detail.name && descriptionDraft === detail.description)} onClick={() => void detailMutation(() => cgm.updateCollection(Number(detail.id), { name: nameDraft, description: descriptionDraft }), 'Saved. Changes to an approved collection return it to draft for review.')}>
                        {saving ? 'Saving…' : 'Save collection details'}
                      </button>
                    </div>
                    {detail.status !== 'archived' ? (
                      <button type="button" className="mt-4 flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-3 text-xs font-black text-rose-700 transition hover:bg-rose-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300" disabled={saving} onClick={() => askToConfirm({
                        title: 'Archive this collection?',
                        body: 'Archiving pauses its effective membership and removes it from the current list. Source classes, groups, activities, assignments and history remain unchanged. You can restore it later, subject to permissions and PHANTOM review.',
                        confirmLabel: 'Archive collection',
                        action: async () => { await cgm.archiveCollection(Number(detail.id)); setConfirm(null); await Promise.all([loadDetail(Number(detail.id)), loadCollections(true)]); setIncludeArchived(true); },
                      })}><Archive className="h-4 w-4" />Archive collection</button>
                    ) : (
                      <button type="button" className="mt-4 flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-black text-emerald-900 transition hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300" disabled={saving} onClick={() => askToConfirm({
                        title: 'Restore this collection?',
                        body: 'The collection will return to pending review; PHANTOM approval is required before it becomes active again. Any invalid or unavailable source must be resolved first.',
                        confirmLabel: 'Restore for review',
                        action: async () => { await cgm.restoreCollection(Number(detail.id)); setConfirm(null); setIncludeArchived(false); await Promise.all([loadDetail(Number(detail.id)), loadCollections(false)]); },
                      })}><RotateCcw className="h-4 w-4" />Restore collection</button>
                    )}
                  </section>

                  <section className={card}>
                    <p className={label}>History</p>
                    <h2 className="mt-1 text-base font-black text-slate-900">Recent collection activity</h2>
                    {(detail.audit || []).length ? <ul className="mt-3 space-y-3">
                      {detail.audit.slice(0, 8).map((entry: any) => <li key={entry.id} className="border-l-2 border-emerald-200 pl-3">
                        <p className="text-xs font-black text-slate-800">{String(entry.action || '').replace(/^cgm\.collection\./, '').replace(/_/g, ' ')}</p>
                        <p className="mt-0.5 text-[10px] font-medium text-slate-500">{entry.actor_label || 'System'} · {entry.created_at ? new Date(String(entry.created_at).replace(' ', 'T') + 'Z').toLocaleString() : 'Recently'}</p>
                      </li>)}
                    </ul> : <p className="mt-3 text-xs font-medium text-slate-400">No history yet.</p>}
                  </section>
                </aside>
              </div>
            </>
          ) : null}
        </>
      )}

      {reviewCreate && view === 'create' && (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-slate-950/55 p-3 backdrop-blur-sm sm:items-center" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setReviewCreate(false); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="collection-review-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-3xl border border-white/70 bg-white p-5 shadow-2xl sm:p-7">
            <div className="flex items-start justify-between gap-3">
              <div><p className={label}>Final review</p><h2 id="collection-review-title" className="mt-1 text-xl font-black text-slate-900">Confirm collection creation</h2></div>
              <button type="button" className="mini-button !p-2" onClick={() => setReviewCreate(false)} aria-label="Close review" disabled={saving}><X className="h-4 w-4" /></button>
            </div>
            <p className="mt-2 text-sm leading-6 text-slate-600">Review the original source spaces and deduplicated count. Creation starts in draft; submission and PHANTOM approval happen separately.</p>
            <div className="mt-4 rounded-2xl bg-emerald-950 p-4 text-white">
              <p className="text-[10px] font-black uppercase tracking-[.16em] text-emerald-200">{sourceLabel(kind)}</p>
              <p className="mt-1 text-lg font-black">{form.name.trim()}</p>
              {form.description.trim() && <p className="mt-1 text-xs leading-5 text-emerald-50/80">{form.description.trim()}</p>}
              <p className="mt-3 text-3xl font-black">{preview?.studentCount ?? 0} <span className="text-sm font-semibold text-emerald-100">unique active students</span></p>
            </div>
            <div className="mt-4 space-y-2">
              {selectedOptions.map((source) => <div key={source.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3 text-xs"><span className="min-w-0"><span className="block truncate font-black text-slate-800">{source.name}</span><span className="block truncate text-slate-500">{kind === 'classes' ? `${source.code || ''} · ${source.institution || ''}` : `${source.activityName || ''} · ${source.className || ''}`}</span></span><span className="shrink-0 font-black text-slate-700">{source.studentCount} source members</span></div>)}
            </div>
            {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</p>}
            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className="mini-button justify-center" onClick={() => setReviewCreate(false)} disabled={saving}>Back to selection</button>
              <button type="button" className="cgm-primary-button justify-center" onClick={() => void submitCreate()} disabled={saving || !preview || previewLoading}>{saving ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}{saving ? 'Creating…' : 'Confirm and create'}</button>
            </div>
          </section>
        </div>
      )}

      {confirm && <ConfirmDialog title={confirm.title} body={confirm.body} confirmLabel={confirm.confirmLabel} busy={saving} onCancel={() => setConfirm(null)} onConfirm={() => void performConfirm()} />}
    </div>
  );
};
