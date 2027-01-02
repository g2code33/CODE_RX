/**
 * CODE Rx — SAMPLING Splash Studio (M14).
 *
 * The organizer's editor for a game's introduction and its announcements.
 * Everything here is a DRAFT until "Publish" is pressed; publishing appends an
 * immutable revision, so a participant's page never changes under them because
 * somebody typed.
 *
 * Two documents are edited side by side and stored apart — the introduction and
 * the announcements — which is why switching between the four modes cannot
 * destroy either of them.
 *
 * This screen cannot start, pause, end, draw, claim, consign or re-order a
 * game, and it deliberately has no control that could: Splash is presentation.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowUp, CalendarClock, Check, CircleAlert, Clock, Eye, FileImage,
  History, Image as ImageIcon, Layers, Megaphone, Monitor, Plus, Save, Send, Smartphone, Trash2, X,
} from 'lucide-react';
import { SplashPreview } from './SplashPreview';
import {
  BLOCK_LABELS, emptyContent, splash,
  type Announcement, type AnnouncementPayload, type BlockType, type SplashBlock,
  type SplashContent, type SplashMode, type SplashView, type SplashWorkspace,
} from '../../lib/splash';

const field = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500';
const label = 'text-[10px] font-black uppercase tracking-widest text-slate-500';

const emptyBlock = (type: BlockType): SplashBlock => {
  switch (type) {
    case 'heading': return { type, text: '' };
    case 'paragraph': return { type, text: '' };
    case 'image': return { type, objectId: 0, caption: '', alt: '' };
    case 'divider': return { type };
    case 'rules': return { type, items: [''] };
    case 'highlight': return { type, title: '', detail: '' };
    case 'countdown': return { type, label: 'Starts in', until: new Date(Date.now() + 86_400_000).toISOString() };
    default: return { type: 'paragraph', text: '' };
  }
};

/** The draft, projected into the same shape the published view uses. */
const draftView = (
  content: SplashContent,
  mode: SplashMode,
  announcements: Announcement[],
  modeLabel: string,
): SplashView => {
  const showsIntro = mode !== 'announcements_only';
  const showsAnnouncements = mode !== 'intro_only';
  const now = Date.now();
  const visible = showsAnnouncements
    ? announcements
      .filter((entry) => {
        if (entry.status === 'published') return true;
        if (entry.status !== 'scheduled' || !entry.publish_at) return false;
        const due = Date.parse(`${String(entry.publish_at).replace(' ', 'T')}Z`);
        return Number.isFinite(due) && due <= now;
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned))
      .map((entry) => ({
        id: entry.id, title: entry.title, body: entry.body, category: entry.category,
        pinned: Boolean(entry.pinned), publishedAt: entry.publishedAt || entry.publish_at,
      }))
    : [];
  return {
    mode,
    modeLabel,
    revisionNo: 0,
    publishedAt: new Date().toISOString(),
    publishedBy: 'Draft',
    intro: showsIntro ? content.intro : null,
    announcementHeading: content.announcementHeading || 'Announcements',
    announcementIntro: content.announcementIntro,
    announcements: visible,
  };
};

const StatusBadge = ({ status }: { status: Announcement['status'] }) => {
  const style = status === 'published' ? 'bg-emerald-100 text-emerald-800'
    : status === 'scheduled' ? 'bg-sky-100 text-sky-800'
      : status === 'archived' ? 'bg-slate-200 text-slate-600'
        : 'bg-amber-100 text-amber-900';
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${style}`}>{status}</span>;
};

export const SplashStudio = ({ gameId, onBack }: { gameId: number; onBack: () => void }) => {
  const [workspace, setWorkspace] = useState<SplashWorkspace | null>(null);
  const [draft, setDraft] = useState<SplashContent>(emptyContent());
  const [mode, setMode] = useState<SplashMode>('intro_only');
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<'intro' | 'announcements' | 'history'>('intro');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [previewSource, setPreviewSource] = useState<'draft' | 'published'>('draft');
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [announcementForm, setAnnouncementForm] = useState<(AnnouncementPayload & { id: number | null }) | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await splash.workspace(gameId);
      if (!mounted.current) return;
      setWorkspace(next);
      setMode(next.mode);
      setDraft(next.draft.ok ? next.draft.content : emptyContent());
      setDirty(false);
      setError(null);
    } catch (failure: any) {
      if (mounted.current) setError(failure?.message || 'This Splash could not be loaded.');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [gameId]);

  useEffect(() => { void load(); }, [load]);

  const updateIntro = (patch: Partial<SplashContent['intro']>) => {
    setDraft((current) => ({ ...current, intro: { ...current.intro, ...patch } }));
    setDirty(true);
  };

  const setBlock = (index: number, block: SplashBlock) => {
    setDraft((current) => {
      const blocks = [...current.intro.blocks];
      blocks[index] = block;
      return { ...current, intro: { ...current.intro, blocks } };
    });
    setDirty(true);
  };

  const addBlock = (type: BlockType) => {
    setDraft((current) => ({
      ...current,
      intro: { ...current.intro, blocks: [...current.intro.blocks, emptyBlock(type)] },
    }));
    setDirty(true);
  };

  const moveBlock = (index: number, direction: -1 | 1) => {
    setDraft((current) => {
      const blocks = [...current.intro.blocks];
      const target = index + direction;
      if (target < 0 || target >= blocks.length) return current;
      const [moved] = blocks.splice(index, 1);
      blocks.splice(target, 0, moved);
      return { ...current, intro: { ...current.intro, blocks } };
    });
    setDirty(true);
  };

  const removeBlock = (index: number) => {
    setDraft((current) => ({
      ...current,
      intro: { ...current.intro, blocks: current.intro.blocks.filter((_, position) => position !== index) },
    }));
    setDirty(true);
  };

  const saveDraft = async () => {
    if (busy) return;
    setBusy('save');
    setNotice(null);
    try {
      const result = await splash.saveDraft(gameId, { content: draft, mode });
      if (!mounted.current) return;
      setDirty(false);
      setNotice(result.publishedUntouched
        ? 'Draft saved. Participants still see the last published revision.'
        : 'Draft saved.');
      await load();
    } catch (failure: any) {
      if (mounted.current) setError(failure?.message || 'The draft could not be saved.');
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const publish = async () => {
    if (busy) return;
    setBusy('publish');
    setNotice(null);
    setError(null);
    try {
      const result = await splash.publish(gameId, { content: draft, mode });
      if (!mounted.current) return;
      setConfirmPublish(false);
      setNotice(result.revision
        ? `Published revision ${result.revision.revisionNo}. Every surface now shows it.`
        : 'Published.');
      await load();
    } catch (failure: any) {
      if (mounted.current) setError(failure?.message || 'The Splash could not be published.');
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const applyTemplate = async (templateId: string) => {
    if (busy) return;
    setBusy(`template:${templateId}`);
    setNotice(null);
    try {
      const result = await splash.applyTemplate(gameId, templateId);
      if (!mounted.current) return;
      setDraft(result.draft);
      setMode(result.mode);
      setDirty(true);
      setNotice(`Template “${result.template.name}” loaded into the draft. Your announcements were left alone.`);
    } catch (failure: any) {
      if (mounted.current) setError(failure?.message || 'That template could not be applied.');
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const restoreRevision = async (revisionId: number) => {
    if (busy) return;
    setBusy(`restore:${revisionId}`);
    try {
      const result = await splash.restoreRevision(gameId, revisionId);
      if (!mounted.current) return;
      if (result.draft.ok && result.draft.content) setDraft(result.draft.content);
      setDirty(true);
      setNotice(`Revision ${result.revisionNo} is back in the editor. Nothing is published until you publish it.`);
    } catch (failure: any) {
      if (mounted.current) setError(failure?.message || 'That revision could not be restored.');
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const uploadImage = async (index: number, file: File) => {
    setBusy(`upload:${index}`);
    setError(null);
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('That file could not be read.'));
        reader.readAsDataURL(file);
      });
      const result = await splash.uploadImage(gameId, { filename: file.name, mimeType: file.type, data });
      if (!mounted.current) return;
      setBlock(index, { type: 'image', objectId: result.object.id, caption: '', alt: file.name });
      setNotice(`Image stored. ${Math.round(result.usage.remainingBytes / 1024)} KB of this creator's allowance remains.`);
    } catch (failure: any) {
      if (mounted.current) setError(failure?.message || 'That image could not be uploaded.');
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const openAnnouncementForm = (entry: Announcement | null) => {
    setAnnouncementForm(entry ? {
      id: entry.id,
      title: entry.title,
      body: entry.body,
      category: entry.category,
      pinned: Boolean(entry.pinned),
      publishAt: entry.publish_at,
      intent: entry.status === 'published' ? 'publish' : entry.status === 'scheduled' ? 'schedule' : 'draft',
    } : {
      id: null, title: '', body: '', category: 'general', pinned: false, publishAt: null, intent: 'draft',
    });
  };

  const saveAnnouncement = async () => {
    if (!announcementForm || busy) return;
    setBusy('announcement');
    setError(null);
    try {
      const payload: AnnouncementPayload = {
        title: announcementForm.title,
        body: announcementForm.body,
        category: announcementForm.category,
        pinned: announcementForm.pinned,
        publishAt: announcementForm.publishAt,
        intent: announcementForm.intent,
      };
      if (announcementForm.id) await splash.updateAnnouncement(gameId, announcementForm.id, payload);
      else await splash.createAnnouncement(gameId, payload);
      if (!mounted.current) return;
      setAnnouncementForm(null);
      setNotice(payload.intent === 'publish'
        ? 'Announcement published. It is live now.'
        : payload.intent === 'schedule'
          ? 'Announcement scheduled. The server will publish it at that time.'
          : 'Announcement saved as a draft — participants cannot see it yet.');
      await load();
    } catch (failure: any) {
      if (mounted.current) setError(failure?.message || 'That announcement could not be saved.');
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const archiveAnnouncement = async (entry: Announcement, restore = false) => {
    if (busy) return;
    setBusy(`announcement:${entry.id}`);
    try {
      await splash.updateAnnouncement(gameId, entry.id, { intent: restore ? 'restore' : 'archive' });
      if (!mounted.current) return;
      setNotice(restore ? 'Announcement returned to draft.' : 'Announcement archived — participants no longer see it.');
      await load();
    } catch (failure: any) {
      if (mounted.current) setError(failure?.message || 'That announcement could not be updated.');
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const previewView = useMemo(() => {
    if (previewSource === 'published') return workspace?.published ?? null;
    return draftView(draft, mode, workspace?.announcements ?? [], workspace?.modes.find((entry) => entry.id === mode)?.label || mode);
  }, [previewSource, workspace, draft, mode]);

  // Every hook is declared above this line — the early returns below must never
  // change the hook order between renders.
  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10" data-testid="splash-studio-loading">
        <p className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">Opening the Splash Studio…</p>
      </div>
    );
  }

  if (error && !workspace) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10" data-testid="splash-studio-error">
        <div className="rounded-2xl border border-red-100 bg-red-50 p-5">
          <p className="text-sm font-black text-red-800">{error}</p>
          <div className="mt-3 flex gap-2">
            <button type="button" className="rounded-xl bg-white px-4 py-2 text-xs font-black text-red-700" onClick={() => void load()}>Try again</button>
            <button type="button" className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-black text-white" onClick={onBack}>Back to the game</button>
          </div>
        </div>
      </div>
    );
  }

  const announcements = workspace?.announcements ?? [];
  const revisions = workspace?.revisions ?? [];
  const nextRevision = (revisions[0]?.revisionNo ?? 0) + 1;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6" data-testid="splash-studio">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button type="button" onClick={onBack} className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200 bg-white text-slate-600" aria-label="Back to the game">
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-700">Splash Studio</p>
            <h2 className="text-xl font-black text-slate-900" data-testid="splash-game-title">{workspace?.game.title}</h2>
            <p className="text-xs font-semibold text-slate-500">
              Presentation only — this screen cannot change the game, its teams, its draws or its rules.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-wide ${dirty ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800'}`} data-testid="splash-dirty-state">
            {dirty ? 'Unsaved draft' : 'Draft saved'}
          </span>
          <button
            type="button"
            onClick={() => void saveDraft()}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-black text-slate-700 disabled:opacity-50"
            data-testid="splash-save-draft"
          >
            <Save className="h-3.5 w-3.5" /> {busy === 'save' ? 'Saving…' : 'Save draft'}
          </button>
          <button
            type="button"
            onClick={() => setConfirmPublish(true)}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black text-white disabled:opacity-50"
            data-testid="splash-publish"
          >
            <Send className="h-3.5 w-3.5" /> Publish
          </button>
        </div>
      </header>

      {notice ? (
        <p className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-800" data-testid="splash-notice" role="status">{notice}</p>
      ) : null}
      {error ? (
        <p className="mt-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-bold text-red-700" data-testid="splash-error" role="alert">{error}</p>
      ) : null}

      {confirmPublish ? (
        <section className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4" data-testid="splash-publish-confirm">
          <h3 className="flex items-center gap-2 text-sm font-black text-amber-900"><CircleAlert className="h-4 w-4" /> Publish revision {nextRevision}?</h3>
          <p className="mt-1 text-xs font-semibold leading-6 text-amber-900">
            This appends an immutable revision with your current draft and the “{workspace?.modes.find((entry) => entry.id === mode)?.label}” mode.
            The previous revision stays in the history, and every participant surface switches to the new one immediately.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => void publish()} disabled={busy !== null} className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-black text-white disabled:opacity-50" data-testid="splash-publish-confirm-button">
              {busy === 'publish' ? 'Publishing…' : `Publish revision ${nextRevision}`}
            </button>
            <button type="button" onClick={() => setConfirmPublish(false)} className="rounded-xl bg-white px-4 py-2 text-xs font-black text-amber-900">Cancel</button>
          </div>
        </section>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* ---------------------------------------------------------------- */}
        {/* Left: the editor                                                  */}
        {/* ---------------------------------------------------------------- */}
        <div className="space-y-4">
          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-black text-slate-900">Mode</h3>
            <p className="text-xs font-semibold text-slate-500">
              The introduction and the announcements are stored separately, so changing the mode never deletes either.
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2" data-testid="splash-modes">
              {(workspace?.modes || []).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => { setMode(entry.id); setDirty(true); }}
                  data-testid={`splash-mode-${entry.id}`}
                  aria-pressed={mode === entry.id}
                  className={`rounded-xl border px-3 py-2 text-left ${mode === entry.id ? 'border-emerald-500 bg-emerald-50' : 'border-slate-200 bg-white hover:border-slate-300'}`}
                >
                  <p className="text-xs font-black text-slate-900">{entry.label}</p>
                  <p className="mt-0.5 text-[11px] font-semibold leading-5 text-slate-500">{entry.description}</p>
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <h3 className="flex items-center gap-2 text-sm font-black text-slate-900"><Layers className="h-4 w-4" /> Templates</h3>
            <p className="text-xs font-semibold text-slate-500">A template fills the draft. Nothing is published, and announcements are untouched.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {(workspace?.templates || []).map((template) => (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => void applyTemplate(template.id)}
                  disabled={busy !== null}
                  data-testid={`splash-template-${template.id}`}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-left hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-50"
                >
                  <p className="text-xs font-black text-slate-900">{template.name}</p>
                  <p className="mt-0.5 text-[11px] font-semibold text-slate-500">{template.tagline}</p>
                </button>
              ))}
            </div>
          </section>

          <nav className="flex gap-1 rounded-xl bg-slate-100 p-1" data-testid="splash-tabs">
            {([['intro', 'Introduction', FileImage], ['announcements', 'Announcements', Megaphone], ['history', 'Revisions', History]] as const).map(([id, text, Icon]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                data-testid={`splash-tab-${id}`}
                aria-pressed={tab === id}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-[11px] font-black uppercase tracking-wide ${tab === id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
              >
                <Icon className="h-3.5 w-3.5" /> {text}
              </button>
            ))}
          </nav>

          {tab === 'intro' ? (
            <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4" data-testid="splash-intro-editor">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className={label}>Title</span>
                  <input className={field} value={draft.intro.title} maxLength={120} data-testid="splash-field-title" onChange={(event) => updateIntro({ title: event.target.value })} />
                </label>
                <label className="block">
                  <span className={label}>Subtitle</span>
                  <input className={field} value={draft.intro.subtitle} maxLength={200} data-testid="splash-field-subtitle" onChange={(event) => updateIntro({ subtitle: event.target.value })} />
                </label>
              </div>
              <label className="block">
                <span className={label}>Welcome</span>
                <textarea className={`${field} min-h-[70px]`} value={draft.intro.welcome} data-testid="splash-field-welcome" onChange={(event) => updateIntro({ welcome: event.target.value })} />
              </label>
              <label className="block">
                <span className={label}>Description</span>
                <textarea className={`${field} min-h-[70px]`} value={draft.intro.description} data-testid="splash-field-description" onChange={(event) => updateIntro({ description: event.target.value })} />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className={label}>Organiser</span>
                  <input className={field} value={draft.intro.organiserName} maxLength={120} data-testid="splash-field-organiser" onChange={(event) => updateIntro({ organiserName: event.target.value })} />
                </label>
                <label className="block">
                  <span className={label}>Contact</span>
                  <input className={field} value={draft.intro.organiserContact} maxLength={200} data-testid="splash-field-contact" onChange={(event) => updateIntro({ organiserContact: event.target.value })} />
                </label>
              </div>
              <label className="block">
                <span className={label}>Instructions</span>
                <textarea className={`${field} min-h-[60px]`} value={draft.intro.instructions} data-testid="splash-field-instructions" onChange={(event) => updateIntro({ instructions: event.target.value })} />
              </label>

              <div>
                <div className="flex items-center justify-between">
                  <span className={label}>Rules</span>
                  <button type="button" className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-700" data-testid="splash-add-rule" onClick={() => updateIntro({ rules: [...draft.intro.rules, ''] })}>
                    <Plus className="h-3 w-3" /> Add rule
                  </button>
                </div>
                <div className="mt-1 space-y-2">
                  {draft.intro.rules.map((rule, index) => (
                    <div key={index} className="flex gap-2">
                      <input
                        className={field}
                        value={rule}
                        data-testid={`splash-rule-${index}`}
                        onChange={(event) => {
                          const rules = [...draft.intro.rules];
                          rules[index] = event.target.value;
                          updateIntro({ rules });
                        }}
                      />
                      <button type="button" className="rounded-lg border border-slate-200 px-2 text-slate-500" aria-label="Remove rule" onClick={() => updateIntro({ rules: draft.intro.rules.filter((_, position) => position !== index) })}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                  {!draft.intro.rules.length ? <p className="text-[11px] font-semibold text-slate-400">No rules yet.</p> : null}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <span className={label}>Highlights</span>
                  <button type="button" className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-700" data-testid="splash-add-highlight" onClick={() => updateIntro({ highlights: [...draft.intro.highlights, { title: '', detail: '' }] })}>
                    <Plus className="h-3 w-3" /> Add highlight
                  </button>
                </div>
                <div className="mt-1 space-y-2">
                  {draft.intro.highlights.map((highlight, index) => (
                    <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                      <input className={field} placeholder="Title" value={highlight.title} data-testid={`splash-highlight-title-${index}`} onChange={(event) => {
                        const highlights = [...draft.intro.highlights];
                        highlights[index] = { ...highlight, title: event.target.value };
                        updateIntro({ highlights });
                      }} />
                      <input className={field} placeholder="Detail" value={highlight.detail} data-testid={`splash-highlight-detail-${index}`} onChange={(event) => {
                        const highlights = [...draft.intro.highlights];
                        highlights[index] = { ...highlight, detail: event.target.value };
                        updateIntro({ highlights });
                      }} />
                      <button type="button" className="rounded-lg border border-slate-200 px-2 text-slate-500" aria-label="Remove highlight" onClick={() => updateIntro({ highlights: draft.intro.highlights.filter((_, position) => position !== index) })}>
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Blocks ------------------------------------------------- */}
              <div className="rounded-2xl border border-slate-100 bg-slate-50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={label}>Blocks ({draft.intro.blocks.length})</span>
                  <div className="flex flex-wrap gap-1" data-testid="splash-block-palette">
                    {(Object.keys(BLOCK_LABELS) as BlockType[]).map((type) => (
                      <button
                        key={type}
                        type="button"
                        onClick={() => addBlock(type)}
                        data-testid={`splash-block-add-${type}`}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-black uppercase tracking-wide text-slate-600 hover:border-emerald-300 hover:text-emerald-700"
                      >
                        + {BLOCK_LABELS[type]}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="mt-2 space-y-2">
                  {draft.intro.blocks.map((block, index) => (
                    <div key={index} className="rounded-xl border border-slate-200 bg-white p-2" data-testid={`splash-block-${index}`}>
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black uppercase tracking-wide text-slate-400">{BLOCK_LABELS[block.type]}</span>
                        <div className="flex items-center gap-1">
                          <button type="button" className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Move block up" onClick={() => moveBlock(index, -1)}><ArrowUp className="h-3 w-3" /></button>
                          <button type="button" className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Move block down" onClick={() => moveBlock(index, 1)}><ArrowDown className="h-3 w-3" /></button>
                          <button type="button" className="rounded p-1 text-red-500 hover:text-red-700" aria-label="Remove block" onClick={() => removeBlock(index)}><Trash2 className="h-3 w-3" /></button>
                        </div>
                      </div>
                      <div className="mt-1">
                        {block.type === 'heading' || block.type === 'paragraph' ? (
                          <textarea
                            className={`${field} min-h-[52px]`}
                            value={block.text}
                            placeholder={block.type === 'heading' ? 'Heading text' : 'Paragraph text'}
                            data-testid={`splash-block-text-${index}`}
                            onChange={(event) => setBlock(index, { type: block.type, text: event.target.value } as SplashBlock)}
                          />
                        ) : null}

                        {block.type === 'image' ? (
                          <div className="space-y-2">
                            {block.objectId ? (
                              <img src={`/api/storage/media/${block.objectId}`} alt={block.alt || 'Uploaded image'} className="max-h-32 rounded-lg border border-slate-200 object-cover" />
                            ) : (
                              <p className="text-[11px] font-semibold text-slate-500">No image yet.</p>
                            )}
                            <div className="flex flex-wrap items-center gap-2">
                              <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-black uppercase tracking-wide text-slate-600">
                                <ImageIcon className="h-3 w-3" /> {busy === `upload:${index}` ? 'Uploading…' : block.objectId ? 'Replace' : 'Upload'}
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg,image/gif,image/webp"
                                  className="hidden"
                                  data-testid={`splash-block-upload-${index}`}
                                  onChange={(event) => {
                                    const file = event.target.files?.[0];
                                    if (file) void uploadImage(index, file);
                                    event.target.value = '';
                                  }}
                                />
                              </label>
                              <input className={`${field} flex-1`} placeholder="Caption" value={block.caption} onChange={(event) => setBlock(index, { ...block, caption: event.target.value })} />
                            </div>
                          </div>
                        ) : null}

                        {block.type === 'rules' ? (
                          <div className="space-y-1">
                            {block.items.map((item, position) => (
                              <div key={position} className="flex gap-1">
                                <input
                                  className={field}
                                  value={item}
                                  data-testid={`splash-block-item-${index}-${position}`}
                                  onChange={(event) => {
                                    const items = [...block.items];
                                    items[position] = event.target.value;
                                    setBlock(index, { ...block, items });
                                  }}
                                />
                                <button type="button" className="rounded border border-slate-200 px-1 text-slate-400" aria-label="Remove item" onClick={() => setBlock(index, { ...block, items: block.items.filter((_, p) => p !== position) })}>
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                            ))}
                            <button type="button" className="text-[10px] font-black uppercase tracking-wide text-emerald-700" onClick={() => setBlock(index, { ...block, items: [...block.items, ''] })}>+ item</button>
                          </div>
                        ) : null}

                        {block.type === 'highlight' ? (
                          <div className="grid gap-1 sm:grid-cols-2">
                            <input className={field} placeholder="Title" value={block.title} onChange={(event) => setBlock(index, { ...block, title: event.target.value })} />
                            <input className={field} placeholder="Detail" value={block.detail} onChange={(event) => setBlock(index, { ...block, detail: event.target.value })} />
                          </div>
                        ) : null}

                        {block.type === 'countdown' ? (
                          <div className="grid gap-1 sm:grid-cols-2">
                            <input className={field} placeholder="Label" value={block.label} onChange={(event) => setBlock(index, { ...block, label: event.target.value })} />
                            <input
                              className={field}
                              type="datetime-local"
                              value={block.until.slice(0, 16)}
                              data-testid={`splash-block-until-${index}`}
                              onChange={(event) => {
                                const parsed = new Date(event.target.value);
                                if (!Number.isNaN(parsed.getTime())) setBlock(index, { ...block, until: parsed.toISOString() });
                              }}
                            />
                          </div>
                        ) : null}

                        {block.type === 'divider' ? <p className="text-[11px] font-semibold text-slate-400">A horizontal line.</p> : null}
                      </div>
                    </div>
                  ))}
                  {!draft.intro.blocks.length ? (
                    <p className="text-[11px] font-semibold text-slate-400">No blocks. The fields above are enough — blocks are for extra structure.</p>
                  ) : null}
                </div>
              </div>
            </section>
          ) : null}

          {tab === 'announcements' ? (
            <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4" data-testid="splash-announcements">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-black text-slate-900">Announcements</h3>
                  <p className="text-xs font-semibold text-slate-500">A draft is invisible. A scheduled one appears when the server's clock says so.</p>
                </div>
                <button type="button" className="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-[11px] font-black text-white" data-testid="splash-announcement-new" onClick={() => openAnnouncementForm(null)}>
                  <Plus className="h-3 w-3" /> New
                </button>
              </div>

              {announcementForm ? (
                <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3" data-testid="splash-announcement-form">
                  <input className={field} placeholder="Title" value={announcementForm.title} data-testid="splash-announcement-title" onChange={(event) => setAnnouncementForm({ ...announcementForm, title: event.target.value })} />
                  <textarea className={`${field} min-h-[80px]`} placeholder="Message" value={announcementForm.body} data-testid="splash-announcement-body" onChange={(event) => setAnnouncementForm({ ...announcementForm, body: event.target.value })} />
                  <div className="grid gap-2 sm:grid-cols-3">
                    <input className={field} placeholder="Category" value={announcementForm.category} data-testid="splash-announcement-category" onChange={(event) => setAnnouncementForm({ ...announcementForm, category: event.target.value })} />
                    <input
                      className={field}
                      type="datetime-local"
                      value={(announcementForm.publishAt || '').replace(' ', 'T').slice(0, 16)}
                      data-testid="splash-announcement-publishat"
                      onChange={(event) => setAnnouncementForm({ ...announcementForm, publishAt: event.target.value ? `${event.target.value.replace('T', ' ')}` : null })}
                    />
                    <label className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wide text-slate-600">
                      <input type="checkbox" checked={announcementForm.pinned} data-testid="splash-announcement-pinned" onChange={(event) => setAnnouncementForm({ ...announcementForm, pinned: event.target.checked })} /> Pinned
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-[11px] font-black text-slate-700" data-testid="splash-announcement-save-draft" onClick={() => { setAnnouncementForm({ ...announcementForm, intent: 'draft' }); void saveAnnouncement(); }}>Save draft</button>
                    <button type="button" className="rounded-xl border border-sky-300 bg-sky-50 px-3 py-2 text-[11px] font-black text-sky-800" data-testid="splash-announcement-schedule" onClick={() => { setAnnouncementForm({ ...announcementForm, intent: 'schedule' }); void saveAnnouncement(); }}>Schedule</button>
                    <button type="button" className="rounded-xl bg-emerald-600 px-3 py-2 text-[11px] font-black text-white" data-testid="splash-announcement-publish" onClick={() => { setAnnouncementForm({ ...announcementForm, intent: 'publish' }); void saveAnnouncement(); }}>Publish now</button>
                    <button type="button" className="rounded-xl px-3 py-2 text-[11px] font-black text-slate-500" onClick={() => setAnnouncementForm(null)}>Cancel</button>
                  </div>
                  <p className="text-[11px] font-semibold text-slate-500">
                    Scheduling needs a date and time. If you pick a moment that has already passed, it publishes immediately.
                  </p>
                </div>
              ) : null}

              <div className="space-y-2">
                {announcements.map((entry) => (
                  <article key={entry.id} className="rounded-xl border border-slate-200 p-3" data-testid={`splash-announcement-${entry.id}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={entry.status} />
                      {entry.pinned ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black uppercase text-amber-900">Pinned</span> : null}
                      <span className="text-[11px] font-semibold text-slate-400">rev {entry.revision_no} · {entry.category}</span>
                      {entry.publish_at ? <span className="text-[11px] font-semibold text-slate-400"><CalendarClock className="mr-1 inline h-3 w-3" />{entry.publish_at}</span> : null}
                    </div>
                    <p className="mt-1 text-sm font-black text-slate-900">{entry.title}</p>
                    <p className="mt-0.5 whitespace-pre-line text-xs font-semibold leading-6 text-slate-600">{entry.body}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-black uppercase text-slate-600" onClick={() => openAnnouncementForm(entry)} data-testid={`splash-announcement-edit-${entry.id}`}>Edit</button>
                      {entry.status !== 'archived' ? (
                        <button type="button" className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-black uppercase text-slate-600" onClick={() => void archiveAnnouncement(entry)} data-testid={`splash-announcement-archive-${entry.id}`}>Archive</button>
                      ) : (
                        <button type="button" className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-black uppercase text-slate-600" onClick={() => void archiveAnnouncement(entry, true)} data-testid={`splash-announcement-restore-${entry.id}`}>Return to draft</button>
                      )}
                    </div>
                  </article>
                ))}
                {!announcements.length ? (
                  <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs font-semibold text-slate-500">No announcements yet.</p>
                ) : null}
              </div>
            </section>
          ) : null}

          {tab === 'history' ? (
            <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4" data-testid="splash-revisions">
              <h3 className="text-sm font-black text-slate-900">Published revisions</h3>
              <p className="text-xs font-semibold text-slate-500">Immutable. Restoring one puts it back in the editor — it does not publish it.</p>
              {revisions.map((revision) => (
                <div key={revision.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 px-3 py-2" data-testid={`splash-revision-${revision.revisionNo}`}>
                  <div>
                    <p className="text-xs font-black text-slate-900">Revision {revision.revisionNo} · {revision.modeLabel}</p>
                    <p className="text-[11px] font-semibold text-slate-500">{revision.title || 'Untitled'} · {revision.blocks} blocks · {revision.publishedAt} · {revision.publishedBy}</p>
                  </div>
                  <button type="button" className="rounded-lg border border-slate-200 px-2 py-1 text-[10px] font-black uppercase text-slate-600" onClick={() => void restoreRevision(revision.id)} data-testid={`splash-revision-restore-${revision.revisionNo}`}>Load into draft</button>
                </div>
              ))}
              {!revisions.length ? (
                <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs font-semibold text-slate-500">Nothing has been published yet.</p>
              ) : null}
            </section>
          ) : null}
        </div>

        {/* ---------------------------------------------------------------- */}
        {/* Right: the preview                                                */}
        {/* ---------------------------------------------------------------- */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3">
            <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
              <button type="button" onClick={() => setPreviewSource('draft')} data-testid="splash-preview-source-draft" aria-pressed={previewSource === 'draft'} className={`rounded px-2 py-1 text-[10px] font-black uppercase ${previewSource === 'draft' ? 'bg-white shadow-sm' : 'text-slate-500'}`}><Eye className="mr-1 inline h-3 w-3" />Draft</button>
              <button type="button" onClick={() => setPreviewSource('published')} data-testid="splash-preview-source-published" aria-pressed={previewSource === 'published'} className={`rounded px-2 py-1 text-[10px] font-black uppercase ${previewSource === 'published' ? 'bg-white shadow-sm' : 'text-slate-500'}`}><Check className="mr-1 inline h-3 w-3" />Published</button>
            </div>
            <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
              <button type="button" onClick={() => setDevice('desktop')} data-testid="splash-preview-desktop" aria-pressed={device === 'desktop'} className={`rounded px-2 py-1 text-[10px] font-black uppercase ${device === 'desktop' ? 'bg-white shadow-sm' : 'text-slate-500'}`}><Monitor className="mr-1 inline h-3 w-3" />Desktop</button>
              <button type="button" onClick={() => setDevice('mobile')} data-testid="splash-preview-mobile" aria-pressed={device === 'mobile'} className={`rounded px-2 py-1 text-[10px] font-black uppercase ${device === 'mobile' ? 'bg-white shadow-sm' : 'text-slate-500'}`}><Smartphone className="mr-1 inline h-3 w-3" />Mobile</button>
            </div>
          </div>
          <p className="text-[11px] font-semibold text-slate-500">
            {previewSource === 'draft'
              ? 'Preview of the draft, exactly as it would publish. Announcement visibility in this preview uses your browser clock; the server decides for real.'
              : 'What participants see right now.'}
          </p>
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <SplashPreview view={previewView} device={device} />
          </div>
          {workspace?.draftUpdatedAt ? (
            <p className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
              <Clock className="h-3 w-3" /> Draft last saved {workspace.draftUpdatedAt}{workspace.draftUpdatedBy ? ` by ${workspace.draftUpdatedBy}` : ''}.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default SplashStudio;
