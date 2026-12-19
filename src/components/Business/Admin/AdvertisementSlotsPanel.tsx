import { useRef, useState } from 'react';
import { Check, ExternalLink, ImagePlus, Save, Trash2 } from 'lucide-react';
import { db, uploadFile } from '../../../lib/cloudflare';
import type { SiteContent } from '../../../data/siteState';
import type { BusinessAdPlacement } from '../BusinessAdSlot';
import { appDialog } from '../../AppDialog';

const MAX_IMAGES_PER_AD = 5;
type AdId = `${BusinessAdPlacement}-${1 | 2}`;
const PLACEMENTS: Array<{ id: AdId; page: BusinessAdPlacement; label: string; where: string }> = [
  { id: 'home-1', page: 'home', label: 'Business home · Ad 1', where: 'After the opening hero' },
  { id: 'home-2', page: 'home', label: 'Business home · Ad 2', where: 'After the opening hero' },
  { id: 'discover-1', page: 'discover', label: 'Discover · Ad 1', where: 'After the Discover introduction' },
  { id: 'discover-2', page: 'discover', label: 'Discover · Ad 2', where: 'After the Discover introduction' },
  { id: 'products-1', page: 'products', label: 'Products · Ad 1', where: 'Above the product grid' },
  { id: 'products-2', page: 'products', label: 'Products · Ad 2', where: 'Above the product grid' },
  { id: 'quotations-1', page: 'quotations', label: 'Price enquiries · Ad 1', where: 'Before the enquiry form' },
  { id: 'quotations-2', page: 'quotations', label: 'Price enquiries · Ad 2', where: 'Before the enquiry form' },
];
const LATER_POSITION: Record<BusinessAdPlacement, string> = {
  home: 'After the featured hardware section',
  discover: 'After the Discover destination sections',
  products: 'Below the product list or product details',
  quotations: 'After the enquiry and support sections',
};
const copyKey = (id: AdId, field: string) => `businessAds.${id}.${field}`;
const imageKey = (id: AdId, index: number) => `businessAds.${id}.image-${index}`;
const logoKey = (id: AdId) => `businessAds.${id}.logo`;
const imageCount = (copy: Record<string, string>, id: AdId) => Math.min(MAX_IMAGES_PER_AD, Math.max(0, Number.parseInt(copy[copyKey(id, 'imageCount')] || '0', 10) || 0));
const validWebsite = (value: string) => {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password;
  } catch { return false; }
};
const toLocalDateTime = (value: string) => {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const toUtcDateTime = (value: string) => value ? new Date(value).toISOString() : '';

type Notice = { tone: 'ok' | 'error'; text: string };

export const AdvertisementSlotsPanel = ({
  siteContent,
  setSiteContent,
  onSaved,
}: {
  siteContent: SiteContent;
  setSiteContent: (next: SiteContent) => void;
  onSaved?: (message: string) => void;
}) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [altDrafts, setAltDrafts] = useState<Record<string, string>>({});
  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const media = siteContent.media || {};
  const copy = siteContent.copy || {};

  const persist = async (next: SiteContent, success: string) => {
    setBusy('save');
    setNotice(null);
    try {
      setSiteContent(next);
      await db.siteContent.update(next);
      setNotice({ tone: 'ok', text: success });
      onSaved?.(success);
    } catch (error: any) {
      setNotice({ tone: 'error', text: error?.message || 'The advertisement settings could not be saved.' });
    } finally {
      setBusy(null);
    }
  };

  const embeddedBusinessMedia = Object.entries(media).filter(([key, asset]) => /^(businessDiscover|businessSetupStudio)\./.test(key) && Boolean(asset?.src));

  const saveEmbeddedAlt = async (key: string) => {
    if (!(key in altDrafts)) return;
    const nextMedia = { ...media, [key]: { ...media[key], alt: altDrafts[key] } };
    await persist({ ...siteContent, media: nextMedia }, 'Embedded image details updated.');
    setAltDrafts((previous) => { const next = { ...previous }; delete next[key]; return next; });
  };

  const recycleEmbeddedImage = async (key: string) => {
    const confirmed = await appDialog.confirm({
      title: 'Move image to Recycle Bin?',
      message: 'This embedded Business image can be restored from PHANTOM Recycle Bin until it is permanently deleted.',
      confirmLabel: 'Move to Recycle Bin',
      tone: 'danger',
    });
    if (!confirmed) return;
    setBusy(`embedded:${key}`);
    setNotice(null);
    try {
      await db.siteContent.recycleEmbeddedBusinessImage(key);
      const nextMedia = { ...media };
      delete nextMedia[key];
      setSiteContent({ ...siteContent, media: nextMedia });
      setNotice({ tone: 'ok', text: 'Business image moved to PHANTOM Recycle Bin. Restore it from Recycle Bin before permanent deletion.' });
      onSaved?.('Business image moved to PHANTOM Recycle Bin.');
    } catch (error: any) {
      setNotice({ tone: 'error', text: error?.message || 'The embedded image could not be deleted.' });
    } finally { setBusy(null); }
  };

  const updateCopy = (id: AdId, field: string, value: string) => {
    setSiteContent({ ...siteContent, copy: { ...copy, [copyKey(id, field)]: value } });
  };

  const upload = async (id: AdId, files: FileList) => {
    const start = imageCount(copy, id);
    const selected = Array.from(files).slice(0, MAX_IMAGES_PER_AD - start);
    if (!selected.length) {
      setNotice({ tone: 'error', text: `Each ad supports up to ${MAX_IMAGES_PER_AD} images. Remove an image before adding more.` });
      return;
    }
    setBusy(id);
    setNotice(null);
    try {
      const uploaded = await Promise.all(selected.map((file) => uploadFile(file, 'business-advertisements')));
      const nextMedia = { ...media };
      uploaded.forEach((asset, offset) => {
        nextMedia[imageKey(id, start + offset)] = { src: asset.url, alt: `${copy[copyKey(id, 'advertiser')] || 'Advertiser'} campaign image ${start + offset + 1}` };
      });
      const nextCopy = { ...copy, [copyKey(id, 'imageCount')]: String(start + uploaded.length) };
      await persist({ ...siteContent, media: nextMedia, copy: nextCopy }, `${id} image gallery updated (${start + uploaded.length} of ${MAX_IMAGES_PER_AD}).`);
    } catch (error: any) {
      setNotice({ tone: 'error', text: error?.message || 'The images could not be uploaded. Try PNG, JPG or WEBP images under 10 MB each.' });
    } finally {
      setBusy(null);
      const input = inputs.current[id];
      if (input) input.value = '';
    }
  };

  const uploadLogo = async (id: AdId, file?: File) => {
    if (!file) return;
    setBusy(id);
    setNotice(null);
    try {
      const asset = await uploadFile(file, 'business-advertisements/logos');
      const nextMedia = { ...media, [logoKey(id)]: { src: asset.url, alt: `${copy[copyKey(id, 'advertiser')] || 'Advertiser'} logo` } };
      await persist({ ...siteContent, media: nextMedia }, 'Advertiser logo updated.');
    } catch (error: any) {
      setNotice({ tone: 'error', text: error?.message || 'The advertiser logo could not be uploaded.' });
    } finally { setBusy(null); }
  };

  const removeImage = async (id: AdId, removeAt: number) => {
    const count = imageCount(copy, id);
    const nextMedia = { ...media };
    for (let index = removeAt; index < count - 1; index += 1) {
      nextMedia[imageKey(id, index)] = media[imageKey(id, index + 1)] || { src: '', alt: '' };
    }
    nextMedia[imageKey(id, count - 1)] = { src: '', alt: '' };
    const nextCopy = { ...copy, [copyKey(id, 'imageCount')]: String(Math.max(0, count - 1)) };
    if (count <= 1) nextCopy[copyKey(id, 'enabled')] = 'false';
    await persist({ ...siteContent, media: nextMedia, copy: nextCopy }, 'Image removed from the gallery. The ad was hidden if its gallery became empty.');
  };

  const save = async (id: AdId) => {
    const enabled = copy[copyKey(id, 'enabled')] === 'true';
    const website = copy[copyKey(id, 'website')] || '';
    const count = imageCount(copy, id);
    if (enabled && count === 0) {
      setNotice({ tone: 'error', text: 'Add at least one image before enabling this ad.' });
      return;
    }
    if (enabled && !validWebsite(website)) {
      setNotice({ tone: 'error', text: 'Enter the advertiser’s HTTPS website before enabling this ad. The Visit advertiser button opens this address.' });
      return;
    }
    const startsAt = copy[copyKey(id, 'startsAt')] || '';
    const endsAt = copy[copyKey(id, 'endsAt')] || '';
    if (startsAt && endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      setNotice({ tone: 'error', text: 'The end time must be later than the start time.' });
      return;
    }
    await persist(siteContent, `${PLACEMENTS.find((entry) => entry.id === id)?.label} saved.`);
  };

  return (
    <section className="space-y-5" aria-labelledby="phantom-ads-title">
      <header className="rounded-2xl border border-emerald-100 bg-gradient-to-br from-emerald-50 to-white p-5">
        <p className="text-[10px] font-black uppercase tracking-[.2em] text-emerald-700">PHANTOM · Business Solutions</p>
        <h2 id="phantom-ads-title" className="mt-1 text-xl font-black text-slate-900">Advertisement placements</h2>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600">Manage two ad cards on each Business page. Each ad can hold up to {MAX_IMAGES_PER_AD} images, rotate them periodically, follow a PHANTOM start/end schedule and link to the advertiser’s HTTPS website. Eight starter cards are visible now; add each advertiser’s website to activate its Visit button. No third-party scripts are accepted.</p>
      </header>
      <section className="rounded-2xl border border-violet-100 bg-violet-50/50 p-4 sm:p-5" aria-labelledby="business-embedded-media-title">
        <div className="flex flex-wrap items-end justify-between gap-2"><div><p className="text-[10px] font-black uppercase tracking-[.16em] text-violet-700">Business page assets</p><h3 id="business-embedded-media-title" className="mt-1 text-lg font-black text-slate-900">Embedded images</h3><p className="mt-1 text-sm text-slate-600">Edit alt text or move a Discover / Business Setup image to the shared PHANTOM Recycle Bin.</p></div><span className="text-xs font-bold text-violet-800">{embeddedBusinessMedia.length} images</span></div>
        {embeddedBusinessMedia.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{embeddedBusinessMedia.map(([key, asset]) => <article key={key} className="overflow-hidden rounded-xl border border-violet-100 bg-white"><img src={asset.src} alt={asset.alt || ''} className="h-36 w-full bg-slate-100 object-cover" loading="lazy" /><div className="p-3"><p className="break-all text-[10px] font-black uppercase tracking-wide text-violet-700">{key}</p><label className="mt-2 block text-xs font-bold text-slate-600">Alt text<input className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" maxLength={240} value={altDrafts[key] ?? asset.alt ?? ''} onChange={(event) => setAltDrafts((previous) => ({ ...previous, [key]: event.target.value }))} placeholder="Describe this image" /></label><div className="mt-2 flex gap-2"><button type="button" disabled={busy === 'save' || !(key in altDrafts)} onClick={() => void saveEmbeddedAlt(key)} className="rounded-lg bg-violet-700 px-3 py-2 text-xs font-black text-white disabled:opacity-40">Save edit</button><button type="button" disabled={busy === `embedded:${key}`} onClick={() => void recycleEmbeddedImage(key)} className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-black text-rose-700 disabled:opacity-50">{busy === `embedded:${key}` ? 'Moving…' : 'Delete to Recycle Bin'}</button></div></div></article>)}</div> : <p className="mt-4 rounded-xl border border-dashed border-violet-200 bg-white p-5 text-center text-sm text-slate-500">No uploaded embedded Business images are currently saved.</p>}
      </section>
      {notice && <p role="status" className={`rounded-xl px-4 py-3 text-sm font-bold ${notice.tone === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>{notice.text}</p>}
      <div className="grid gap-4 xl:grid-cols-2">
        {PLACEMENTS.map((entry) => {
          const enabled = copy[copyKey(entry.id, 'enabled')] === 'true';
          const count = imageCount(copy, entry.id);
          const website = copy[copyKey(entry.id, 'website')] || '';
          const websiteValid = validWebsite(website);
          const busyThis = busy === entry.id || busy === 'save';
          const gallery = Array.from({ length: count }, (_, index) => media[imageKey(entry.id, index)]).filter((asset) => asset?.src);
          return (
            <article key={entry.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><p className="text-[10px] font-black uppercase tracking-[.16em] text-emerald-700">{entry.where}</p><h3 className="mt-1 text-lg font-black text-slate-900">{entry.label}</h3></div>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700">
                  <input type="checkbox" checked={enabled} onChange={(event) => updateCopy(entry.id, 'enabled', event.target.checked ? 'true' : 'false')} />
                  {enabled ? 'Live' : 'Hidden'}
                </label>
              </div>
              <div className="mt-4 grid gap-3">
                <label className="block text-xs font-bold text-slate-600">Display position<select className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" value={copy[copyKey(entry.id, 'position')] || (entry.id.endsWith('-1') ? 'upper' : 'lower')} onChange={(event) => updateCopy(entry.id, 'position', event.target.value)}><option value="upper">Earlier · {entry.where}</option><option value="lower">Later · {LATER_POSITION[entry.page]}</option></select><span className="mt-1 block text-[11px] font-medium text-slate-500">The two placements use separate page locations. Set one ad to each position to keep them apart.</span></label>
                <label className="block text-xs font-bold text-slate-600">Advertiser name<input className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" maxLength={60} value={copy[copyKey(entry.id, 'advertiser')] || ''} onChange={(event) => updateCopy(entry.id, 'advertiser', event.target.value)} placeholder="Business or advertiser name" /></label>
                <label className="block text-xs font-bold text-slate-600">Headline<input className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" maxLength={90} value={copy[copyKey(entry.id, 'title')] || ''} onChange={(event) => updateCopy(entry.id, 'title', event.target.value)} placeholder="A short campaign headline" /></label>
                <label className="block text-xs font-bold text-slate-600">Message<input className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" maxLength={180} value={copy[copyKey(entry.id, 'body')] || ''} onChange={(event) => updateCopy(entry.id, 'body', event.target.value)} placeholder="Optional supporting line" /></label>
                <label className="block text-xs font-bold text-slate-600">Advertiser website · HTTPS required<input type="url" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={website} onChange={(event) => updateCopy(entry.id, 'website', event.target.value)} placeholder="https://advertiser.example" /></label>
                {!websiteValid && enabled && <p className="-mt-2 text-xs font-semibold text-amber-700">Enter a valid HTTPS website before saving this live placement.</p>}
                <label className="block text-xs font-bold text-slate-600">Button label<input className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" maxLength={30} value={copy[copyKey(entry.id, 'action')] || 'Visit advertiser website'} onChange={(event) => updateCopy(entry.id, 'action', event.target.value)} placeholder="Visit advertiser website" /></label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block text-xs font-bold text-slate-600">Start showing · optional<input type="datetime-local" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={toLocalDateTime(copy[copyKey(entry.id, 'startsAt')] || '')} onChange={(event) => updateCopy(entry.id, 'startsAt', toUtcDateTime(event.target.value))} /></label>
                  <label className="block text-xs font-bold text-slate-600">Stop showing · optional<input type="datetime-local" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={toLocalDateTime(copy[copyKey(entry.id, 'endsAt')] || '')} onChange={(event) => updateCopy(entry.id, 'endsAt', toUtcDateTime(event.target.value))} /></label>
                </div>
                <label className="block text-xs font-bold text-slate-600">Rotate image every (seconds)<input type="number" min={3} max={120} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={copy[copyKey(entry.id, 'rotationSeconds')] || '8'} onChange={(event) => updateCopy(entry.id, 'rotationSeconds', event.target.value)} /></label>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {gallery.map((asset, index) => (
                  <div key={`${asset.src}-${index}`} className="relative overflow-hidden rounded-xl border border-slate-100">
                    <img src={asset.src} alt={asset.alt || `${entry.label} image ${index + 1}`} className="aspect-[4/3] w-full object-cover" />
                    <button type="button" disabled={busyThis} onClick={() => void removeImage(entry.id, index)} aria-label={`Remove image ${index + 1}`} className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-full bg-white/95 text-rose-700 shadow"><Trash2 className="h-4 w-4" /></button>
                    <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">Image {index + 1}</span>
                  </div>
                ))}
                {gallery.length === 0 && <div className="grid aspect-[4/3] place-items-center rounded-xl border border-dashed border-slate-300 bg-slate-50 text-center text-xs font-semibold text-slate-400"><ImagePlus className="mb-1 h-5 w-5" />No images yet</div>}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
                {media[logoKey(entry.id)]?.src && <img src={media[logoKey(entry.id)]!.src} alt="Advertiser logo preview" className="h-10 w-10 rounded-lg bg-white object-contain p-1" />}
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700">{media[logoKey(entry.id)]?.src ? 'Replace advertiser logo' : 'Add advertiser logo'}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busyThis} onChange={(event) => { void uploadLogo(entry.id, event.target.files?.[0]); event.currentTarget.value = ''; }} /></label>
                <span className="text-[11px] text-slate-500">Used beside the advertiser link after visitors close the full ad.</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2.5 text-xs font-black text-white hover:bg-emerald-700">
                  <ImagePlus className="h-3.5 w-3.5" />{busy === entry.id ? 'Uploading…' : `Add images (${count}/${MAX_IMAGES_PER_AD})`}
                  <input ref={(node) => { inputs.current[entry.id] = node; }} type="file" accept="image/png,image/jpeg,image/webp" multiple className="sr-only" disabled={busyThis || count >= MAX_IMAGES_PER_AD} onChange={(event) => { const files = event.target.files; if (files?.length) void upload(entry.id, files); }} />
                </label>
                <button type="button" disabled={busyThis} onClick={() => void save(entry.id)} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-black text-white disabled:opacity-50"><Save className="h-3.5 w-3.5" />Save ad</button>
                {websiteValid && <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-600"><ExternalLink className="h-3.5 w-3.5" />Website ready</span>}
                {enabled && count > 0 && websiteValid && <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700"><Check className="h-3.5 w-3.5" />Scheduled</span>}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
};
