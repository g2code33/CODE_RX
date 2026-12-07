import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, AtSign, Camera, Check, ExternalLink, Globe, Link2, Loader2, Lock, Mail,
  MessageCircle, Phone, Save, Send, ShieldCheck, Upload,
} from 'lucide-react';
import { FounderDetail, FounderDraft, foundersApi } from '../lib/founders';
import { normaliseLink } from '../lib/founderLinks';
import { FounderShare } from './FounderShare';
import { FounderLinkEditor } from './FounderLinkEditor';
import { PortraitCropper, type PortraitCropResult } from './PortraitCropper';

/**
 * One founding leader's page.
 *
 * The same route serves two audiences and never mixes them: a visitor sees the
 * published profile, and the founder themselves (or PHANTOM) gets the editor
 * over the top of the same view, so what they change is exactly what visitors
 * will see. Nothing private is even present in a visitor's payload.
 */

const LINK_ICONS: Record<string, typeof Mail> = {
  email: Mail,
  phone: Phone,
  whatsapp: MessageCircle,
  x: AtSign,
  linkedin: Link2,
  github: Link2,
  website: Globe,
  facebook: Globe,
  instagram: Globe,
  tiktok: Globe,
  youtube: Globe,
  telegram: Globe,
  other: Link2,
};

const initials = (label: string) => label.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || 'CR';

/**
 * The three things a phone visitor actually does with a founding page: call,
 * message, or open the seat in the Society's own group.
 *
 * They sit beside the name, above the biography, and every one of them is a
 * real `tel:`/`mailto:`/WhatsApp link with a 44px target — no scrolling past a
 * 2,000-character biography to find a way to make contact.
 */
const FounderQuickActions = ({ contact, seat }: { contact: FounderDetail['contact']; seat: string }) => {
  const actions: { kind: string; label: string; href: string; icon: typeof Phone }[] = [];
  const email = contact.find((entry) => entry.kind === 'email');
  const phone = contact.find((entry) => entry.kind === 'phone');
  const whatsapp = contact.find((entry) => entry.kind === 'whatsapp');

  if (phone) actions.push({ kind: 'phone', label: 'Call', href: phone.href, icon: Phone });
  if (whatsapp) actions.push({ kind: 'whatsapp', label: 'WhatsApp', href: whatsapp.href, icon: MessageCircle });
  if (email) actions.push({ kind: 'email', label: 'Email', href: email.href, icon: Mail });

  if (!actions.length) {
    // A seat that has published nothing would otherwise be a dead end: no way
    // to act, and a card telling the visitor to go and find another page. The
    // Society's own funnel is one tap away instead, and it reaches everyone.
    return (
      <div className="mt-4 flex flex-wrap gap-2" data-founder-quick-actions={seat}>
        <a
          href="#join"
          data-founder-action="society"
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-[#16a34a]/35 bg-[#15803d]/8 px-3 text-[0.72rem] font-black uppercase tracking-[0.12em] text-[#15803d] transition-colors hover:bg-[#15803d]/15"
        >
          <Send className="h-4 w-4 shrink-0" /> Reach the Society
        </a>
      </div>
    );
  }

  return (
    <div className="mt-4 flex flex-wrap gap-2" data-founder-quick-actions={seat}>
      {actions.map(({ kind, label, href, icon: Icon }) => (
        <a
          key={kind}
          href={href}
          {...(kind === 'whatsapp' ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          data-founder-action={kind}
          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-[#16a34a]/35 bg-[#15803d]/8 px-3 text-[0.72rem] font-black uppercase tracking-[0.12em] text-[#15803d] transition-colors hover:bg-[#15803d]/15"
        >
          <Icon className="h-4 w-4 shrink-0" /> {label}
        </a>
      ))}
    </div>
  );
};

/**
 * The owner's one always-reachable control.
 *
 * The editor used to live at the very bottom of the right-hand column, which on
 * a phone meant "Edit my page" and "Save my page" were below the biography and
 * every card. A founder on a phone now has the action under their thumb the
 * whole way down, and it says which thing it will do.
 */
const FounderOwnerBar = ({
  editing, saving, uploading, dirty, onEdit, onSave, onCancel, error,
}: {
  editing: boolean;
  saving: boolean;
  uploading: boolean;
  dirty: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCancel: () => void;
  error: string;
}) => (
  <div
    className="fixed inset-x-0 bottom-0 z-40 border-t border-[#16a34a]/25 bg-[#f8faf8]/95 px-5 pb-[max(0.7rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur lg:hidden"
    data-founder-owner-bar
  >
    {error && <p className="mb-2 truncate text-[0.62rem] font-semibold text-[#b91c1c]">{error}</p>}
    {editing ? (
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="brand-button brand-button--ghost min-h-12 flex-1 justify-center"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={saving || uploading}
          className="brand-button min-h-12 flex-[2] justify-center disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {saving ? 'Saving…' : dirty ? 'Save my page' : 'Saved'}
        </button>
      </div>
    ) : (
      <button type="button" onClick={onEdit} className="brand-button min-h-12 w-full justify-center">
        <Camera className="h-4 w-4" /> Edit my page
      </button>
    )}
  </div>
);

const emptyDraft: FounderDraft & { published?: boolean } = {
  headline: '', bio: '', focusAreas: [], achievements: [], photoUrl: '',
  email: '', phone: '', whatsapp: '',
  emailPublic: false, phonePublic: false, whatsappPublic: false,
  links: [],
  published: false,
};


export const FounderPage = ({ seat }: { seat: string }) => {
  const [founder, setFounder] = useState<FounderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);

  // The editor works on a local draft so a half-typed profile is never published
  // by accident, and Cancel really does discard.
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<FounderDraft & { published?: boolean }>(emptyDraft);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState('');
  const [uploading, setUploading] = useState(false);
  // The chosen file waits here while the founder decides the crop. Nothing is
  // uploaded until "Use this crop", so the server only ever receives the square
  // the founder looked at.
  const [cropFile, setCropFile] = useState<File | null>(null);
  // A tick counter, so choosing the same file twice still opens the cropper.
  const [filePick, setFilePick] = useState(0);
  const previewUrls = useRef<string[]>([]);

  const load = async () => {
    setLoading(true);
    setError('');
    setNotFound(false);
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
      if (failure?.status === 404) setNotFound(true);
      else setError(failure?.message || 'Could not load this page.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [seat]);

  const canEdit = Boolean(founder?.canEdit);
  const visible = founder;
  const isDirty = useMemo(() => {
    if (!founder?.draft) return false;
    const strip = (value: any) => JSON.stringify({
      ...value, privateNote: undefined, memberProfileId: undefined, displayOrder: undefined,
    });
    // Publication is part of what the editor is holding, so flipping it and
    // walking away must still count as an unsaved change.
    return strip(draft) !== strip({ ...founder.draft, published: Boolean(founder.published) });
  }, [draft, founder]);

  const patch = (key: keyof FounderDraft | 'published', value: unknown) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const save = async () => {
    setSaving(true);
    setSaveError('');
    try {
      // Send exactly what the editor owns. `privateNote`, `displayOrder` and
      // `memberProfileId` are PHANTOM's and are saved from PHANTOM's own panel,
      // so a founder can never post them from here. `published` is the one
      // switch that is theirs: it puts their own page in front of visitors.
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
        // Normalised the same way the server will: a half-typed address is
        // dropped here rather than silently discarding the whole save.
        links: (draft.links || []).map(normaliseLink).filter((link) => link.url),
        published: Boolean(draft.published),
      });
      setSavedAt(Date.now());
      setEditing(false);
      await load();
    } catch (failure: any) {
      setSaveError(failure?.message || 'Could not save your page.');
    } finally {
      setSaving(false);
    }
  };

  /** Upload the square the founder chose, and hold it as the unsaved portrait. */
  const uploadCropped = async (result: PortraitCropResult) => {
    setUploading(true);
    setSaveError('');
    try {
      const { url } = await foundersApi.uploadPhoto(seat, result.file);
      if (result.previewUrl) previewUrls.current.push(result.previewUrl);
      patch('photoUrl', url);
      // The local preview is what shows immediately; the page reads the saved
      // address once "Save my page" has been pressed, exactly like any edit.
      setCropFile(null);
    } catch (failure: any) {
      if (result.previewUrl) URL.revokeObjectURL(result.previewUrl);
      setSaveError(failure?.message || 'The photo could not be uploaded.');
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => () => { previewUrls.current.forEach((url) => URL.revokeObjectURL(url)); previewUrls.current = []; }, []);

  const back = () => { window.location.hash = 'leadership'; };

  if (loading) {
    return (
      <section className="brand-section min-h-[70vh] py-28">
        <div className="mx-auto flex max-w-[1120px] items-center gap-3 px-5 text-sm font-semibold text-[#475569] sm:px-8">
          <Loader2 className="h-4 w-4 animate-spin text-[#15803d]" /> Opening the page…
        </div>
      </section>
    );
  }

  if (notFound) {
    return (
      <section className="brand-section min-h-[70vh] py-28">
        <div className="mx-auto max-w-[720px] px-5 sm:px-8">
          <div className="brand-eyebrow mb-5"><Lock className="h-3.5 w-3.5" /> Not published</div>
          <h1 className="brand-title text-4xl sm:text-5xl">This profile isn’t public yet.</h1>
          <p className="brand-copy mt-5 max-w-xl text-base">
            Founding-seat pages go live when the leader publishes them. If this seat is yours, sign in and it will open for you.
          </p>
          <button type="button" onClick={back} className="brand-button brand-button--ghost mt-8">
            <ArrowLeft className="h-4 w-4" /> Back to leadership
          </button>
        </div>
      </section>
    );
  }

  if (error || !visible) {
    return (
      <section className="brand-section min-h-[70vh] py-28">
        <div className="mx-auto max-w-[720px] px-5 sm:px-8">
          <h1 className="brand-title text-4xl">This page could not open.</h1>
          <p className="brand-copy mt-4">{error || 'Please try again.'}</p>
          <button type="button" onClick={() => void load()} className="brand-button mt-8">Try again</button>
        </div>
      </section>
    );
  }

  return (
    /* The nav is fixed, so the page starts underneath it. The hero spacing is
       deliberately tighter on a phone: a seat holder's name, portrait and
       remit all have to be on screen before anyone scrolls. */
    <section className={`brand-section min-h-[70vh] pt-[6.25rem] sm:pt-32 ${canEdit ? 'pb-32 lg:pb-28' : 'pb-24 sm:pb-28'}`} data-founder-page={visible.seat}>
      <div className="mx-auto max-w-[1120px] px-4 sm:px-8">
        <button type="button" onClick={back} className="mb-4 inline-flex min-h-11 items-center gap-2 text-[0.68rem] font-black uppercase tracking-[0.18em] text-[#15803d] hover:underline sm:mb-6">
          <ArrowLeft className="h-4 w-4" /> All founding seats
        </button>

        {/* On a phone the portrait and the name sit side by side, and the
            owner's actions come before the biography rather than after it —
            "edit my page" and "call me" must never be 2,000 pixels down. */}
        <div className="flex items-start gap-4 sm:gap-6">
          <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-2xl border border-[#16a34a]/25 bg-[#15803d]/5 sm:h-28 sm:w-28 sm:rounded-3xl">
            {(editing ? draft.photoUrl : visible.photoUrl) ? (
              <img src={editing ? draft.photoUrl : (visible.photoUrl || '')} alt={visible.codename} loading="lazy" decoding="async" className="h-full w-full object-cover" data-founder-portrait />
            ) : (
              <span className="grid h-full w-full place-items-center text-2xl font-black tracking-tight text-[#15803d] sm:text-3xl">{initials(visible.roleLabel)}</span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="founder-eyebrow mb-1.5 sm:mb-3">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" /> Founding seat
            </div>
            <h1 className="brand-title text-[1.65rem] leading-[1.05] sm:text-5xl">{visible.roleLabel}</h1>
            <p className="mt-2 text-[0.82rem] font-semibold leading-[1.45] text-[#475569] sm:mt-3 sm:text-sm sm:leading-6">{visible.remit}</p>
            {visible.published === false && (
              <p className="mt-3 inline-flex items-center gap-2 rounded-full border border-[#d97706]/40 bg-[#fef3c7] px-3 py-1 text-[0.62rem] font-black uppercase tracking-[0.16em] text-[#92400e]">
                <Lock className="h-3 w-3" /> Only you can see this page
              </p>
            )}
          </div>
        </div>

        {/* The whole point of the page: a phone caller taps here. Full width,
            under the name, above everything else. */}
        {!editing && <FounderQuickActions contact={visible.contact} seat={visible.seat} />}

          {/* The story: headline, biography, focus, work. After the cards on a
              phone; in the left column on a desktop. */}

        {/* `minmax(0,1fr)` on the small screen too. A bare `1fr` is `minmax(auto,1fr)`,
            so the column refuses to go below its widest child's intrinsic width —
            and the QR code's own width plus the card padding was wider than a
            phone, which pushed both cards off the right edge. Measuring the
            report: the contact card ran to 390 CSS px on a 364 px screen. */}
        <div className="mt-7 grid grid-cols-[minmax(0,1fr)] gap-5 lg:mt-10 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-8">
          {/* --- what you came for: the owner's controls and the contact card.
                `order-first` puts them under the name on a phone, and the grid
                puts them back in the right-hand column on a desktop. --------- */}
          <aside className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-start-1">
            {/* Their own switch, in their own words: a founder decides when
                their page goes in front of visitors. Nothing about it exposes
                a detail they have not already marked public. */}
            {editing && (
              <div className="brand-card mb-4 border-[#16a34a]/40 p-6 sm:p-7">
                <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Who can see this page</span>
                <label className="mt-4 flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={Boolean(draft.published)}
                    onChange={(event) => patch('published', event.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-[#15803d]"
                  />
                  <span>
                    <span className="block text-sm font-black text-[#0f172a]">Show my page to visitors</span>
                    <span className="mt-1 block text-[0.62rem] font-semibold leading-5 text-[#64748b]">
                      On, this page and its link and QR work for everyone. Off, only you and PHANTOM can open it.
                      Your contact details still follow their own Public switches below.
                    </span>
                  </span>
                </label>
              </div>
            )}

            <div className="brand-card p-6 sm:p-7">
              <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Contact</span>
              {editing ? (
                <div className="mt-4 space-y-5">
                  {([
                    ['email', 'Email', 'email', 'name@example.com'],
                    ['phone', 'Phone', 'phone', '+233 …'],
                    ['whatsapp', 'WhatsApp', 'whatsapp', '+233 …'],
                  ] as const).map(([key, label, flag, placeholder]) => (
                    <div key={key}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[0.62rem] font-black uppercase tracking-[0.16em] text-[#475569]">{label}</span>
                        <label className="flex cursor-pointer items-center gap-2 text-[0.6rem] font-black uppercase tracking-[0.14em] text-[#15803d]">
                          <input
                            type="checkbox"
                            checked={Boolean(draft[flag as keyof FounderDraft])}
                            onChange={(event) => patch(flag as keyof FounderDraft, event.target.checked)}
                            className="h-3.5 w-3.5 accent-[#15803d]"
                          />
                          Public
                        </label>
                      </div>
                      <input
                        value={String(draft[key as keyof FounderDraft] || '')}
                        onChange={(event) => patch(key as keyof FounderDraft, event.target.value)}
                        placeholder={placeholder}
                        inputMode={key === 'email' ? 'email' : 'tel'}
                        className="brand-input mt-1.5 px-3 py-2 text-sm"
                      />
                    </div>
                  ))}
                  <p className="text-[0.62rem] font-semibold leading-5 text-[#64748b]">
                    Unchecked means only you and PHANTOM ever see it. Nothing unmarked leaves the server.
                  </p>
                </div>
              ) : visible.contact.length ? (
                <ul className="mt-4 space-y-2">
                  {visible.contact.map((entry) => {
                    const Icon = LINK_ICONS[entry.kind] || Globe;
                    return (
                      <li key={`${entry.kind}-${entry.value}`}>
                        <a
                          href={entry.href}
                          {...(entry.kind === 'email' || entry.kind === 'phone' ? {} : { target: '_blank', rel: 'noopener noreferrer' })}
                          className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#0f172a] transition-colors hover:bg-[#15803d]/5"
                        >
                          <Icon className="h-4 w-4 shrink-0 text-[#15803d]" />
                          <span className="min-w-0 flex-1 break-words">{entry.value}</span>
                          {entry.kind !== 'email' && entry.kind !== 'phone' && (
                            <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#94a3b8]" />
                          )}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="mt-4">
                  <p className="text-sm leading-6 text-[#475569]">
                    This leader has not published contact details yet — but the Society reaches every founding seat.
                  </p>
                  <a
                    href="#join"
                    data-founder-contact-fallback
                    className="mt-3 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#15803d] px-4 text-[0.72rem] font-black uppercase tracking-[0.12em] text-white transition-colors hover:bg-[#166534]"
                  >
                    <Send className="h-4 w-4" /> Message the Society
                  </a>
                </div>
              )}
            </div>

            {/* The seat's own address, visible to everyone who lands here — a
                visitor can scan or pass it on, and the founder can print it. */}
            <div className="mt-4 min-w-0">
              <FounderShare seat={visible.seat} label={visible.roleLabel} />
            </div>

            {editing && (
              <div className="brand-card mt-4 p-6 sm:p-7">
                <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Links</span>
                <p className="mt-1 text-[0.62rem] font-semibold leading-5 text-[#64748b]">
                  WhatsApp, Facebook, Instagram — or “Other” to name your own.
                </p>
                <div className="mt-4">
                  <FounderLinkEditor
                    links={draft.links || []}
                    onChange={(links) => patch('links', links)}
                    tone="page"
                  />
                </div>
              </div>
            )}

            {canEdit && (
              <div className="mt-4 hidden lg:block">
                {editing ? (
                  <div className="space-y-3">
                    {saveError && <p className="rounded-xl border border-[#b91c1c]/30 bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#b91c1c]">{saveError}</p>}
                    <button type="button" onClick={() => void save()} disabled={saving || uploading} className="brand-button w-full justify-center disabled:opacity-60">
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                      {saving ? 'Saving…' : 'Save my page'}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setEditing(false); setSaveError(''); setDraft({ ...emptyDraft, ...(founder.draft || {}) }); }}
                      className="brand-button brand-button--ghost w-full justify-center"
                    >
                      Cancel
                    </button>
                    {isDirty && <p className="text-center text-[0.62rem] font-semibold text-[#92400e]">Unsaved changes</p>}
                  </div>
                ) : (
                  <button type="button" onClick={() => setEditing(true)} className="brand-button w-full justify-center">
                    <Camera className="h-4 w-4" /> Edit my page
                  </button>
                )}
                {savedAt && !editing && <p className="mt-2 text-center text-[0.62rem] font-semibold text-[#15803d]">Saved.</p>}
                {founder.published === false && (
                  <p className="mt-3 text-[0.62rem] font-semibold leading-5 text-[#64748b]">
                    Only you can see this page right now. Switch on “Show my page to visitors” when you are ready.
                  </p>
                )}
              </div>
            )}
          </aside>

          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
            {editing ? (
              <div className="mt-8 space-y-6 sm:mt-10">
                <label className="block">
                  <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Headline</span>
                  <input
                    value={draft.headline}
                    maxLength={160}
                    onChange={(event) => patch('headline', event.target.value)}
                    placeholder="One line that says what you do"
                    className="brand-input mt-2 px-4 py-3 text-sm"
                  />
                </label>

                <label className="block">
                  <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">About you</span>
                  <textarea
                    value={draft.bio}
                    maxLength={2000}
                    rows={7}
                    onChange={(event) => patch('bio', event.target.value)}
                    placeholder="Your background, what you lead, and how you got here."
                    className="brand-input mt-2 resize-y px-4 py-3 text-sm leading-7"
                  />
                  <span className="mt-1 block text-right text-[0.62rem] font-semibold text-[#64748b]">{draft.bio.length}/2000</span>
                </label>

                <label className="block">
                  <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Focus areas</span>
                  <input
                    value={draft.focusAreas.join(', ')}
                    onChange={(event) => patch('focusAreas', event.target.value.split(',').map((entry) => entry.trim()).filter(Boolean).slice(0, 6))}
                    placeholder="Clinical practice, research, technology"
                    className="brand-input mt-2 px-4 py-3 text-sm"
                  />
                  <span className="mt-1 block text-[0.62rem] font-semibold text-[#64748b]">Separate with commas — up to six.</span>
                </label>

                <label className="block">
                  <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Achievements</span>
                  <textarea
                    value={draft.achievements.join('\n')}
                    rows={4}
                    onChange={(event) => patch('achievements', event.target.value.split('\n').map((entry) => entry.trim()).filter(Boolean).slice(0, 6))}
                    placeholder={'One per line\n…'}
                    className="brand-input mt-2 resize-y px-4 py-3 text-sm leading-7"
                  />
                </label>

                <div>
                  <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Portrait</span>
                  {/* The photo shows the moment it is chosen, at the size visitors
                      see, labelled as not yet saved — so "I uploaded it but
                      nothing happened" cannot happen again. */}
                  <div className="mt-2 flex flex-wrap items-start gap-4">
                    <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-[#16a34a]/25 bg-[#15803d]/5">
                      {draft.photoUrl ? (
                        <img src={draft.photoUrl} alt="Your portrait, as visitors will see it" loading="lazy" decoding="async" className="h-full w-full object-cover" data-founder-portrait-preview />
                      ) : (
                        <span className="grid h-full w-full place-items-center text-[0.58rem] font-black uppercase tracking-[0.1em] text-[#15803d]/70">No photo</span>
                      )}
                      {uploading && (
                        <span className="absolute inset-0 grid place-items-center bg-white/70">
                          <Loader2 className="h-5 w-5 animate-spin text-[#15803d]" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="brand-button brand-button--ghost brand-button--small cursor-pointer">
                          <Upload className="h-4 w-4" />
                          {draft.photoUrl ? 'Change photo' : 'Upload photo'}
                          <input
                            key={filePick}
                            type="file"
                            accept="image/jpeg,image/png,image/webp,image/avif"
                            className="hidden"
                            data-founder-photo-input
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              if (file) setCropFile(file);
                              setFilePick((tick) => tick + 1);
                            }}
                          />
                        </label>
                        {draft.photoUrl && (
                          <button type="button" onClick={() => patch('photoUrl', '')} className="text-[0.68rem] font-black uppercase tracking-[0.16em] text-[#b91c1c] hover:underline">
                            Remove
                          </button>
                        )}
                      </div>
                      <p className="mt-1.5 text-[0.62rem] font-semibold leading-5 text-[#64748b]">
                        JPEG, PNG, WebP or AVIF · up to 4 MB. You choose the crop — drag and zoom — and the square you
                        pick is what every card and the QR card show.
                      </p>
                      {draft.photoUrl && isDirty && (
                        <p className="mt-1 text-[0.6rem] font-black uppercase tracking-[0.12em] text-[#92400e]">
                          Not saved yet — press “Save my page”.
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-10">
                {visible.headline && <p className="text-xl font-black leading-8 tracking-tight text-[#0f172a] sm:text-2xl">{visible.headline}</p>}
                {visible.bio ? (
                  <div className="brand-copy mt-6 space-y-4 text-base leading-8">
                    {visible.bio.split(/\n{2,}/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
                  </div>
                ) : canEdit ? (
                  /* The owner is looking at their own page and it is empty:
                     that is a to-do, not a description of them. */
                  <div className="mt-6 rounded-2xl border border-dashed border-[#16a34a]/40 bg-[#15803d]/5 p-5">
                    <p className="text-sm font-black text-[#0f172a]">Your profile is still empty</p>
                    <p className="mt-1.5 text-sm leading-6 text-[#475569]">
                      Visitors currently see only your seat and remit. Press <strong>Edit my page</strong> to add a
                      headline and a few lines about you — the page shows them the moment you save.
                    </p>
                  </div>
                ) : (
                  <p className="brand-copy mt-6 text-base">
                    {visible.remit
                      ? `${visible.roleLabel} holds this seat: ${visible.remit} The biography is written by the seat holder.`
                      : 'This seat is held, but its page has not been written yet.'}
                  </p>
                )}

                {visible.focusAreas.length > 0 && (
                  <div className="mt-8">
                    <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Focus</span>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {visible.focusAreas.map((area) => (
                        <span key={area} className="rounded-full border border-[#16a34a]/30 bg-[#15803d]/5 px-3 py-1 text-[0.7rem] font-bold text-[#15803d]">{area}</span>
                      ))}
                    </div>
                  </div>
                )}

                {visible.achievements.length > 0 && (
                  <div className="mt-8">
                    <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Work</span>
                    <ul className="mt-3 space-y-3">
                      {visible.achievements.map((entry) => (
                        <li key={entry} className="flex items-start gap-3 text-sm leading-7 text-[#475569]">
                          <Check className="mt-1.5 h-4 w-4 shrink-0 text-[#15803d]" />{entry}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {canEdit && (
        <FounderOwnerBar
          editing={editing}
          saving={saving}
          uploading={uploading}
          dirty={isDirty}
          error={saveError}
          onEdit={() => { setEditing(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
          onSave={() => void save()}
          onCancel={() => { setEditing(false); setSaveError(''); setDraft({ ...emptyDraft, ...(founder.draft || {}) }); }}
        />
      )}

      {/* Chosen file in hand: the founder sets the crop before anything is
          uploaded, so the server never receives an uncropped original. */}
      {cropFile && (
        <PortraitCropper
          file={cropFile}
          seat={seat}
          busy={uploading}
          onCancel={() => setCropFile(null)}
          onConfirm={(result) => void uploadCropped(result)}
          onError={(message) => setSaveError(message)}
        />
      )}
    </section>
  );
};
