import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, AtSign, Camera, Check, ExternalLink, Globe, Link2, Loader2, Lock, Mail,
  MessageCircle, Phone, Save, ShieldCheck, Upload,
} from 'lucide-react';
import { FounderDetail, FounderDraft, foundersApi } from '../lib/founders';
import { FounderShare } from './FounderShare';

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
};

const LINK_KINDS = ['website', 'linkedin', 'github', 'x'] as const;
const LINK_LABELS: Record<string, string> = { website: 'Website', linkedin: 'LinkedIn', github: 'GitHub', x: 'X' };

const initials = (label: string) => label.replace(/[^A-Za-z]/g, '').slice(0, 2).toUpperCase() || 'CR';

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
        links: draft.links,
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

  const uploadPhoto = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setSaveError('');
    try {
      const { url } = await foundersApi.uploadPhoto(seat, file);
      patch('photoUrl', url);
    } catch (failure: any) {
      setSaveError(failure?.message || 'The photo could not be uploaded.');
    } finally {
      setUploading(false);
    }
  };

  const addLink = () => patch('links', [...(draft.links || []), { kind: 'website', label: 'Website', handle: '', url: '' }]);
  const updateLink = (index: number, key: 'kind' | 'label' | 'handle' | 'url', value: string) => {
    const next = [...(draft.links || [])];
    next[index] = { ...next[index], [key]: value };
    if (key === 'kind') next[index].label = LINK_LABELS[value] || value;
    patch('links', next);
  };
  const removeLink = (index: number) => patch('links', (draft.links || []).filter((_, position) => position !== index));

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
    <section className="brand-section min-h-[70vh] py-24 sm:py-32">
      <div className="mx-auto max-w-[1120px] px-5 sm:px-8">
        <button type="button" onClick={back} className="mb-10 inline-flex items-center gap-2 text-[0.68rem] font-black uppercase tracking-[0.18em] text-[#15803d] hover:underline">
          <ArrowLeft className="h-4 w-4" /> All founding seats
        </button>

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
          {/* --- the profile ------------------------------------------------ */}
          <div>
            <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
              <div className="relative h-28 w-28 shrink-0 overflow-hidden rounded-3xl border border-[#16a34a]/25 bg-[#15803d]/5">
                {(editing ? draft.photoUrl : visible.photoUrl) ? (
                  <img src={editing ? draft.photoUrl : (visible.photoUrl || '')} alt={visible.codename} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                ) : (
                  <span className="grid h-full w-full place-items-center text-3xl font-black tracking-tight text-[#15803d]">{initials(visible.roleLabel)}</span>
                )}
              </div>
              <div className="min-w-0">
                <div className="brand-eyebrow mb-3"><ShieldCheck className="h-3.5 w-3.5" /> Founding seat</div>
                <h1 className="brand-title text-4xl sm:text-5xl">{visible.roleLabel}</h1>
                <p className="mt-3 text-sm font-semibold leading-6 text-[#475569]">{visible.remit}</p>
                {visible.published === false && (
                  <p className="mt-4 inline-flex items-center gap-2 rounded-full border border-[#d97706]/40 bg-[#fef3c7] px-3 py-1 text-[0.62rem] font-black uppercase tracking-[0.16em] text-[#92400e]">
                    <Lock className="h-3 w-3" /> Only you can see this page
                  </p>
                )}
              </div>
            </div>

            {editing ? (
              <div className="mt-10 space-y-6">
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
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <label className="brand-button brand-button--ghost cursor-pointer">
                      {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                      {uploading ? 'Uploading…' : 'Upload photo'}
                      <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="hidden" onChange={(event) => void uploadPhoto(event.target.files?.[0])} />
                    </label>
                    {draft.photoUrl && (
                      <button type="button" onClick={() => patch('photoUrl', '')} className="text-[0.68rem] font-black uppercase tracking-[0.16em] text-[#b91c1c] hover:underline">
                        Remove
                      </button>
                    )}
                    <span className="text-[0.62rem] font-semibold text-[#64748b]">JPEG, PNG, WebP or AVIF · up to 4 MB</span>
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
                ) : (
                  <p className="brand-copy mt-6 text-base">This leader has not written their profile yet.</p>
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

          {/* --- contact, exactly as the founder chose to publish ------------- */}
          <aside>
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
                          <span className="min-w-0 flex-1 truncate">{entry.value}</span>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#94a3b8]" />
                        </a>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-4 text-sm leading-6 text-[#475569]">
                  This leader has not published contact details. Use the Society’s main contact page to reach the founding seats.
                </p>
              )}
            </div>

            {/* The seat's own address, visible to everyone who lands here — a
                visitor can scan or pass it on, and the founder can print it. */}
            <div className="mt-4">
              <FounderShare seat={visible.seat} label={visible.roleLabel} />
            </div>

            {editing && (
              <div className="brand-card mt-4 p-6 sm:p-7">
                <span className="text-[0.65rem] font-black uppercase tracking-[0.18em] text-[#15803d]">Links</span>
                <div className="mt-4 space-y-3">
                  {(draft.links || []).map((link, index) => (
                    <div key={index} className="space-y-2 rounded-xl border border-[#16a34a]/20 p-3">
                      <div className="flex gap-2">
                        <select
                          value={link.kind}
                          onChange={(event) => updateLink(index, 'kind', event.target.value)}
                          className="brand-input px-2 py-1.5 text-xs"
                        >
                          {LINK_KINDS.map((kind) => <option key={kind} value={kind}>{LINK_LABELS[kind]}</option>)}
                        </select>
                        <button type="button" onClick={() => removeLink(index)} className="ml-auto text-[0.62rem] font-black uppercase tracking-[0.14em] text-[#b91c1c] hover:underline">
                          Remove
                        </button>
                      </div>
                      <input
                        value={link.url}
                        onChange={(event) => updateLink(index, 'url', event.target.value)}
                        placeholder="https://…"
                        inputMode="url"
                        className="brand-input px-3 py-2 text-xs"
                      />
                      <input
                        value={link.handle}
                        onChange={(event) => updateLink(index, 'handle', event.target.value)}
                        placeholder="Shown text (optional)"
                        className="brand-input px-3 py-2 text-xs"
                      />
                    </div>
                  ))}
                  {(draft.links || []).length < 4 && (
                    <button type="button" onClick={addLink} className="text-[0.66rem] font-black uppercase tracking-[0.16em] text-[#15803d] hover:underline">
                      + Add a link
                    </button>
                  )}
                </div>
              </div>
            )}

            {canEdit && (
              <div className="mt-4">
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
        </div>
      </div>
    </section>
  );
};
