/**
 * The media library.
 *
 * Uploads go through the server's sniffing validator, so this component deliberately
 * performs **no** client-side type check beyond a convenience `accept` attribute. The
 * `accept` attribute is a file-picker hint, not a control: a person can choose "All
 * files" in most dialogs, and a script does not use the picker at all. The server reads
 * the bytes and decides.
 *
 * When the server refuses a file it says what the file actually was ("that file is a
 * PDF"), and this panel shows that sentence verbatim rather than a generic failure —
 * because "invalid file" makes people rename the file and try again.
 */
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ImageIcon, Loader2, Upload } from 'lucide-react';
import { businessAdminApi, type AdminProduct } from '../../../lib/business/admin-api';
import { PanelState } from './BusinessCentre';

const prettyBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export const MediaLibraryPanel = ({ onChanged }: { onChanged: () => void }) => {
  const [products, setProducts] = useState<AdminProduct[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ownerId, setOwnerId] = useState('');
  const [altText, setAltText] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [bad, setBad] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await businessAdminApi.products({ limit: 200 });
    if (result.ok) {
      setProducts(result.data);
      if (!ownerId && result.data.length > 0) setOwnerId(result.data[0].publicId);
    } else setError(result.error);
  }, [ownerId]);

  useEffect(() => { void load(); }, [load]);

  const upload = async (file: File): Promise<void> => {
    setBusy(true); setMessage(null); setBad(null);
    const form = new FormData();
    form.set('file', file);
    form.set('ownerType', 'product');
    form.set('ownerId', ownerId);
    form.set('altText', altText);
    setUploadProgress(0);
    const result = await businessAdminApi.uploadMedia(form, setUploadProgress);
    if (result.ok) {
      setMessage(`Uploaded ${result.data.mime} · ${prettyBytes(result.data.byteSize)}. It stays private until published.`);
      setAltText('');
      onChanged();
    } else {
      // The server's own sentence, which names what the file really was.
      setBad(result.error);
    }
    setBusy(false);
  };

  if (error) return <PanelState tone="error" title="The media library could not be loaded" detail={error} onRetry={() => void load()} />;
  if (!products) return <PanelState tone="loading" title="Loading the media library…" />;

  const selected = products.find((product) => product.publicId === ownerId);

  return (
    <div className="space-y-4">
      {message && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
      )}
      {bad && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
          {bad}
        </div>
      )}

      <section className="rounded-xl border border-slate-200 p-3">
        <label className="block text-xs font-bold text-slate-700">
          Product
          <select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none">
            {products.map((product) => (
              <option key={product.publicId} value={product.publicId}>
                {product.name} — {product.mediaCount} image{product.mediaCount === 1 ? '' : 's'}
              </option>
            ))}
          </select>
        </label>

        <label className="mt-2 block text-xs font-bold text-slate-700">
          Describe the image (alt text)
          <input value={altText} onChange={(event) => setAltText(event.target.value)}
            placeholder="A black receipt printer beside a touch screen till"
            className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none" />
          <span className="mt-0.5 block text-[10px] font-normal text-slate-500">
            Read aloud by screen readers and used when the image fails to load.
          </span>
        </label>

        <div className="mt-3">
          <label className={`inline-flex cursor-pointer items-center gap-2 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800 ${busy || !ownerId ? 'pointer-events-none opacity-60' : ''}`}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Upload className="h-3.5 w-3.5" aria-hidden="true" />}
            {busy ? `Uploading… ${uploadProgress}%` : 'Choose an image'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/avif"
              className="sr-only"
              disabled={busy || !ownerId}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
                event.target.value = '';
              }}
            />
          </label>
          {busy && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-emerald-100" role="progressbar" aria-label="Image upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress}>
              <div className="h-full rounded-full bg-emerald-700 transition-[width]" style={{ width: `${uploadProgress}%` }} />
            </div>
          )}
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            PNG, JPEG, WebP or AVIF, up to 8 MB. The server reads the file’s own bytes to decide what it
            is — the name and the extension are not trusted, and an SVG is refused because it can carry
            a script.
          </p>
        </div>
      </section>

      {selected && (
        <section className="rounded-xl border border-slate-200 p-3">
          <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
            <ImageIcon className="h-3 w-3" aria-hidden="true" /> {selected.name} — {selected.mediaCount} images
          </p>
          {selected.mediaCount === 0 ? (
            <p className="mt-1 flex items-start gap-1.5 text-[11px] text-amber-800">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
              None yet. A product cannot be published without at least one image.
            </p>
          ) : (
            <p className="mt-1 text-[11px] text-slate-500">
              Open the product in the catalogue to see, publish or archive its images.
            </p>
          )}
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-slate-50 p-3">
        <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">How uploads are protected</p>
        <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-slate-600">
          <li>· The file type is decided from its first bytes, never from its name.</li>
          <li>· The storage key is built from a random id, never from the uploaded filename.</li>
          <li>· A SHA-256 of the bytes is recorded, so the stored file can be proven to be the one validated.</li>
          <li>· New uploads are private. Nothing appears on the public site until it is published.</li>
        </ul>
      </section>
    </div>
  );
};
