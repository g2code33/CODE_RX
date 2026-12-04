import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight, Check, Eye, EyeOff, Loader2, Save, ShieldCheck, Upload,
} from 'lucide-react';
import { FounderDetail, FounderDraft, foundersApi } from '../lib/founders';
import { FounderShare } from './FounderShare';

/**
 * A founding leader's own page, inside the member portal.
 *
 * This is the answer to "where do I make the changes?" — the same editor the
 * public page carries, in the place a member already goes when they sign in,
 * so a founder does not have to know that `#/founders/<seat>` exists to find
 * their own controls.
 *
 * It edits the same server fields as the public editor, through the same
 * endpoint (`PUT /api/founders/:seat/me`), so the two can never disagree. What
 * a founder sees here is their own draft, including contact details they have
 * not published; the public page only ever renders what the flags allow.
 */

const LINK_KINDS = ['website', 'linkedin', 'github', 'x'] as const;
const LINK_LABELS: Record<string, string> = { website: 'Website', linkedin: 'LinkedIn', github: 'GitHub', x: 'X' };

const emptyDraft: FounderDraft & { published?: boolean } = {
  headline: '', bio: '', focusAreas: [], achievements: [], photoUrl: '',
  email: '', phone: '', whatsapp: '',
  emailPublic: false, phonePublic: false, whatsappPublic: false,
  links: [],
  published: false,
};

const Field = ({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) => (
  <label className="block">
    <span className="text-[0.62rem] font-black uppercase tracking-[0.16em] text-emerald-800">{label}</span>
    {children}
    {hint && <span className="mt-1 block text-[0.62rem] font-semibold text-slate-500">{hint}</span>}
  </label>
);

const inputClass = 'mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100';

export const FounderWorkspace = ({
  seat,
  onOpenPublicPage,
}: {
  /** The seat resolved for this session; `null` means "not a founder". */
  seat: string | null;
  onOpenPublicPage?: (seat: string) => void;
}) => {
  const [founder, setFounder] = useState<FounderDetail | null>(null);
  const [draft, setDraft] = useState<FounderDraft & { published?: boolean }>(emptyDraft);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [savedAt, setSavedAt] = useState<number | null>(null);

  const load = async () => {
    if (!seat) { setLoading(false); return; }
    setLoading(true);
    setError('');
    try {
      const data = await foundersApi.get(seat);
      setFounder(data);
      setDraft({
        ...emptyDraft,
        ...(data.draft || {}),
        headline: data.draft?.headline ?? data.headline,
        bio: data.draft?.bio ?? data.bio,
        published: Boolean(data.published),
      });
    } catch (failure: any) {
      setError(failure?.message || 'Your founding page could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [seat]);

  const patch = (key: keyof FounderDraft | 'published', value: unknown) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const dirty = useMemo(() => {
    if (!founder?.draft) return false;
    const strip = (value: any) => JSON.stringify({
      ...value, privateNote: undefined, memberProfileId: undefined, displayOrder: undefined,
    });
    return strip(draft) !== strip({ ...founder.draft, published: Boolean(founder.published) });
  }, [draft, founder]);

  const save = async () => {
    if (!seat) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      await foundersApi.saveOwn(seat, {
        headline: draft.headline,
        bio: draft.bio,
        focusAreas: draft.focusAreas,
        achievements: draft.achievements,
        photoUrl: draft.photoUrl,
        email: draft.email,
        phone: draft.phone,
        whatsapp: draft.whatsapp,
        emailPublic: draft.emailPublic,
        phonePublic: draft.phonePublic,
        whatsappPublic: draft.whatsappPublic,
        links: draft.links,
        published: Boolean(draft.published),
      });
      setSavedAt(Date.now());
      setMessage('Saved. Your public page already shows this.');
      await load();
    } catch (failure: any) {
      setError(failure?.message || 'Your page could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const uploadPhoto = async (file: File | undefined) => {
    if (!file || !seat) return;
    setUploading(true);
    setError('');
    try {
      const { url } = await foundersApi.uploadPhoto(seat, file);
      patch('photoUrl', url);
    } catch (failure: any) {
      setError(failure?.message || 'The photo could not be uploaded.');
    } finally {
      setUploading(false);
    }
  };

  if (!seat) {
    return (
      <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-black text-slate-900">Founding seats</h2>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
          This account does not hold one of the six founding seats, so there is no page to edit here. The seats are
          public — you can read them on the website — and each leader edits their own through this space once their
          seat is assigned to their account.
        </p>
        <a href="#leadership" className="mt-4 inline-flex items-center gap-2 text-[0.66rem] font-black uppercase tracking-[0.16em] text-emerald-700 hover:underline">
          See the founding seats <ArrowUpRight className="h-3.5 w-3.5" />
        </a>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-emerald-100 bg-white p-6 text-sm font-semibold text-slate-600 shadow-sm">
        <Loader2 className="h-4 w-4 animate-spin text-emerald-700" /> Opening your founding page…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[0.62rem] font-black uppercase tracking-[0.18em] text-emerald-700">My founding page</p>
            <h2 className="mt-1 text-2xl font-black tracking-tight text-slate-900">
              {founder?.roleLabel || seat.toUpperCase()}
            </h2>
            <p className="mt-1 text-sm text-slate-600">{founder?.remit || 'Your founding seat.'}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenPublicPage && (
              <button
                type="button"
                onClick={() => onOpenPublicPage(seat)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-600 hover:bg-slate-50"
              >
                <ArrowUpRight className="h-3.5 w-3.5" /> View public page
              </button>
            )}
            <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.6rem] font-black uppercase tracking-[0.14em] ${draft.published ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
              {draft.published ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              {draft.published ? 'Live to visitors' : 'Hidden from visitors'}
            </span>
          </div>
        </div>

        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-emerald-100 bg-emerald-50/40 p-4">
          <input
            type="checkbox"
            checked={Boolean(draft.published)}
            onChange={(event) => patch('published', event.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-700"
          />
          <span>
            <span className="block text-sm font-black text-slate-900">Show my page to visitors</span>
            <span className="mt-1 block text-[0.62rem] font-semibold leading-5 text-slate-600">
              On, your page, its link and its QR work for everyone. Off, only you and PHANTOM can open it. Your contact
              details still follow their own Public switches below.
            </span>
          </span>
        </label>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        {/* ---- what visitors read ---------------------------------------- */}
        <div className="space-y-5">
          <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
            <h3 className="text-sm font-black uppercase tracking-[0.14em] text-slate-800">About you</h3>
            <div className="mt-4 space-y-4">
              <Field label="Headline">
                <input
                  value={draft.headline}
                  maxLength={160}
                  onChange={(event) => patch('headline', event.target.value)}
                  placeholder="One line that says what you do"
                  className={inputClass}
                />
              </Field>
              <Field label="About you" hint={`${draft.bio.length}/2000`}>
                <textarea
                  value={draft.bio}
                  maxLength={2000}
                  rows={7}
                  onChange={(event) => patch('bio', event.target.value)}
                  placeholder="Your background, what you lead, and how you got here."
                  className={`${inputClass} resize-y leading-7`}
                />
              </Field>
              <Field label="Focus areas" hint="Separate with commas — up to six.">
                <input
                  value={draft.focusAreas.join(', ')}
                  onChange={(event) => patch('focusAreas', event.target.value.split(',').map((entry) => entry.trim()).filter(Boolean).slice(0, 6))}
                  placeholder="Clinical practice, research, technology"
                  className={inputClass}
                />
              </Field>
              <Field label="Achievements" hint="One per line — up to six.">
                <textarea
                  value={draft.achievements.join('\n')}
                  rows={4}
                  onChange={(event) => patch('achievements', event.target.value.split('\n').map((entry) => entry.trim()).filter(Boolean).slice(0, 6))}
                  placeholder={'Led the first cohort\n…'}
                  className={`${inputClass} resize-y leading-7`}
                />
              </Field>
              <div>
                <span className="text-[0.62rem] font-black uppercase tracking-[0.16em] text-emerald-800">Portrait</span>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {draft.photoUrl && (
                    <img src={draft.photoUrl} alt="Your portrait, as visitors will see it" loading="lazy" decoding="async" className="h-14 w-14 rounded-xl border border-slate-200 object-cover" />
                  )}
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-600 hover:bg-slate-50">
                    {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    {uploading ? 'Uploading…' : 'Upload photo'}
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="hidden" onChange={(event) => void uploadPhoto(event.target.files?.[0])} />
                  </label>
                  {draft.photoUrl && (
                    <button type="button" onClick={() => patch('photoUrl', '')} className="text-[0.62rem] font-black uppercase tracking-[0.14em] text-red-700 hover:underline">
                      Remove
                    </button>
                  )}
                  <span className="text-[0.62rem] font-semibold text-slate-500">JPEG, PNG, WebP or AVIF · up to 4 MB</span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
            <h3 className="text-sm font-black uppercase tracking-[0.14em] text-slate-800">Links</h3>
            <div className="mt-4 space-y-3">
              {(draft.links || []).map((link, index) => (
                <div key={index} className="space-y-2 rounded-xl border border-slate-200 p-3">
                  <div className="flex gap-2">
                    <select
                      value={link.kind}
                      onChange={(event) => {
                        const next = [...(draft.links || [])];
                        next[index] = { ...next[index], kind: event.target.value, label: LINK_LABELS[event.target.value] || event.target.value };
                        patch('links', next);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700"
                    >
                      {LINK_KINDS.map((kind) => <option key={kind} value={kind}>{LINK_LABELS[kind]}</option>)}
                    </select>
                    <button
                      type="button"
                      onClick={() => patch('links', (draft.links || []).filter((_, position) => position !== index))}
                      className="ml-auto text-[0.62rem] font-black uppercase tracking-[0.14em] text-red-700 hover:underline"
                    >
                      Remove
                    </button>
                  </div>
                  <input
                    value={link.url}
                    onChange={(event) => {
                      const next = [...(draft.links || [])];
                      next[index] = { ...next[index], url: event.target.value };
                      patch('links', next);
                    }}
                    placeholder="https://…"
                    inputMode="url"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
                  />
                  <input
                    value={link.handle}
                    onChange={(event) => {
                      const next = [...(draft.links || [])];
                      next[index] = { ...next[index], handle: event.target.value };
                      patch('links', next);
                    }}
                    placeholder="Shown text (optional)"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              ))}
              {(draft.links || []).length < 4 && (
                <button
                  type="button"
                  onClick={() => patch('links', [...(draft.links || []), { kind: 'website', label: 'Website', handle: '', url: '' }])}
                  className="text-[0.66rem] font-black uppercase tracking-[0.16em] text-emerald-700 hover:underline"
                >
                  + Add a link
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ---- contact, and the seat's own address ---------------------- */}
        <div className="space-y-5">
          <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-sm">
            <h3 className="text-sm font-black uppercase tracking-[0.14em] text-slate-800">Contact</h3>
            <div className="mt-4 space-y-4">
              {([
                ['email', 'Email', 'emailPublic', 'name@example.com'],
                ['phone', 'Phone', 'phonePublic', '+233 …'],
                ['whatsapp', 'WhatsApp', 'whatsappPublic', '+233 …'],
              ] as const).map(([key, label, flag, placeholder]) => (
                <div key={key}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[0.6rem] font-black uppercase tracking-[0.14em] text-slate-600">{label}</span>
                    <label className="flex cursor-pointer items-center gap-1.5 text-[0.58rem] font-black uppercase tracking-[0.12em] text-emerald-800">
                      <input
                        type="checkbox"
                        checked={Boolean(draft[flag as keyof FounderDraft])}
                        onChange={(event) => patch(flag as keyof FounderDraft, event.target.checked)}
                        className="h-3.5 w-3.5 accent-emerald-700"
                      />
                      Public
                    </label>
                  </div>
                  <input
                    value={String(draft[key as keyof FounderDraft] || '')}
                    onChange={(event) => patch(key as keyof FounderDraft, event.target.value)}
                    placeholder={placeholder}
                    inputMode={key === 'email' ? 'email' : 'tel'}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              ))}
              <p className="text-[0.62rem] font-semibold leading-5 text-slate-500">
                Unchecked means only you and PHANTOM ever see it. Nothing unmarked leaves the server.
              </p>
            </div>
          </div>

          {/* The same link and QR the public page shows, so a founder can hand
              their page out without going to find it. */}
          <FounderShare seat={seat} label={founder?.roleLabel || seat.toUpperCase()} />
        </div>
      </div>

      <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-100 bg-white/95 p-4 shadow-lg backdrop-blur">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || uploading || !dirty}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-black text-white transition hover:bg-emerald-800 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {saving ? 'Saving…' : 'Save my page'}
        </button>
        <button
          type="button"
          onClick={() => { void load(); setMessage(''); setError(''); }}
          disabled={saving}
          className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-black text-slate-600 hover:bg-slate-50 disabled:opacity-50"
        >
          Reset
        </button>
        {dirty && <span className="text-[0.62rem] font-black uppercase tracking-[0.14em] text-amber-700">Unsaved changes</span>}
        {!dirty && savedAt && (
          <span className="inline-flex items-center gap-1.5 text-[0.62rem] font-black uppercase tracking-[0.14em] text-emerald-700">
            <Check className="h-3.5 w-3.5" /> Saved
          </span>
        )}
        {message && <span className="text-[0.66rem] font-semibold text-emerald-800">{message}</span>}
        {error && <span className="text-[0.66rem] font-semibold text-red-700">{error}</span>}
        <span className="ml-auto inline-flex items-center gap-1.5 text-[0.58rem] font-black uppercase tracking-[0.12em] text-slate-400">
          <ShieldCheck className="h-3.5 w-3.5" /> Only you can edit this seat
        </span>
      </div>
    </div>
  );
};

export default FounderWorkspace;
