/**
 * Product models — the 3D asset surface of the Business Centre.
 *
 * The workflow this panel implements, in the founder's terms: a model is generated
 * *outside* this system (Meshy, Tripo, Blender), uploaded here, attached to an
 * existing catalogue product, previewed, and then published so the showroom shows
 * it. Nothing here generates a model, and no AI key is involved anywhere.
 *
 * Two rules are visible in the layout rather than hidden in a comment:
 *
 *   · **Publication is explicit.** An upload lands as a draft and says so. The
 *     published model is marked, and publishing a different one is described as
 *     what it is — a replacement — before the button is pressed.
 *   · **The server's sentence is shown verbatim.** A file that is really a `.gltf`,
 *     or one that references external textures, is refused with a sentence that
 *     says which. Replacing it with "invalid file" would send the operator back to
 *     rename the file and try again.
 *
 * The preview is the existing Three.js dependency, loaded lazily: this panel is on
 * the main site's bundle, so it imports the viewer through a dynamic `import()`
 * that only resolves when a model is actually previewed. A tab nobody opens costs
 * nothing, and the main bundle stays as it is.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle, Boxes, CheckCircle2, Eye, FileBox, Loader2, RotateCcw, Upload, X,
} from 'lucide-react';
import { appDialog } from '../../AppDialog';
import { businessAdminApi, type AdminProduct, type AdminProductModel } from '../../../lib/business/admin-api';
import { getToken } from '../../../lib/cloudflare';
import { PanelState } from './BusinessCentre';

const prettyBytes = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

const prettyCount = (value: number | null): string =>
  value === null ? '—' : value.toLocaleString('en-GH');

/**
 * The preview viewer.
 *
 * Separate, tiny, and disposable: it builds a scene from the *stored bytes* (fetched
 * with the session token, so drafts preview too), gives drag-to-rotate, wheel and
 * pinch zoom, an auto-rotate toggle and a reset, and frees every geometry, material
 * and texture when it closes. That last part is the one people forget: a preview
 * opened and closed twenty times would otherwise hold twenty models on the GPU.
 */
/**
 * The preview loader.
 *
 * A URL dynamic import, not a bare specifier, and that is load-bearing. The main
 * site is built with `inlineDynamicImports`, so any module this file imports —
 * even behind `import()` — is folded into `index.html`. Importing `three` from here
 * therefore put 500 kB gzipped of engine into the public page for every visitor,
 * whether or not they ever open the admin panel.
 *
 * So the viewer lives in the showroom's own build (see `showroom/src/preview.ts`)
 * and is fetched by URL, exactly the way `BusinessShowroom` fetches
 * `/showroom/showroom.js`. `@vite-ignore` is what stops the bundler resolving it.
 */
const PREVIEW_URL = '/showroom/preview.js';

interface PreviewHandle {
  dispose: () => void;
  reset: () => void;
  setSpin: (on: boolean) => void;
}

const loadPreviewModule = async (): Promise<{
  mount: (element: HTMLElement, url: string, options?: {
    onReady?: (triangles: number) => void;
    onError?: (reason: string) => void;
    token?: string | null;
  }) => PreviewHandle;
} | null> => {
  try {
    return await import(/* @vite-ignore */ PREVIEW_URL as string);
  } catch {
    return null;
  }
};

/**
 * The preview viewer.
 *
 * Builds a scene from the *stored bytes* — fetched with the session token, so a
 * draft previews too — and gives drag-to-rotate, wheel/pinch zoom, an auto-rotate
 * toggle and a reset. Every geometry, material and texture is released on close:
 * a preview opened and closed twenty times would otherwise hold twenty models on
 * the GPU.
 */
const ModelPreview = ({
  publicId, model, onClose,
}: {
  publicId: string;
  model: AdminProductModel;
  onClose: () => void;
}) => {
  const mount = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<PreviewHandle | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [spin, setSpin] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [triangles, setTriangles] = useState<number | null>(null);

  useEffect(() => {
    let disposed = false;

    (async () => {
      const element = mount.current;
      if (!element) return;
      const module = await loadPreviewModule();
      if (disposed) return;
      if (!module) {
        setState('error');
        setError('The 3D preview could not be loaded. Check your connection and try again.');
        return;
      }
      /*
       * The bytes come from a same-origin, token-bearing URL — not a blob.
       *
       * `connect-src 'self'` in our own CSP refuses `blob:`, so the blob route produced
       * a permanent "Failed to fetch". The loading scope belongs to the preview chunk,
       * so it is passed in and it appends the token to the request itself.
       */
      try {
        handleRef.current = module.mount(
          element,
          businessAdminApi.productModelFileUrl(publicId, model.id),
          {
            onReady: (count) => { if (!disposed) { setTriangles(count); setState('ready'); } },
            onError: (reason) => { if (!disposed) { setError(reason); setState('error'); } },
            // The chunk fetches the bytes itself, so it needs the session it must present.
            token: getToken(),
          },
        );
      } catch (mountError) {
        if (!disposed) {
          setError(`The 3D preview could not start: ${String(mountError).slice(0, 120)}`);
          setState('error');
        }
      }
    })();

    return () => {
      disposed = true;
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, [publicId, model.id]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4" role="dialog" aria-modal="true" aria-label={`Preview of ${model.filename}`}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">{model.filename}</p>
            <p className="text-[11px] text-slate-500">
              {prettyBytes(model.byteSize)} · {prettyCount(model.triangles)} triangles · glTF {model.gltfVersion}
              {model.textures ? ` · ${model.textures} texture${model.textures === 1 ? '' : 's'}` : ''}
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close preview">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="relative bg-gradient-to-b from-slate-50 to-slate-100">
          <div ref={mount} className="h-[320px] w-full" />
          {state === 'loading' && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs font-bold text-slate-500">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              Reading the model…
            </div>
          )}
          {state === 'error' && (
            <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-50/90 px-6 text-center text-xs font-bold text-rose-700">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              {error || 'That model could not be read.'}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-4 py-3">
          <button
            type="button"
            onClick={() => { const next = !spin; setSpin(next); handleRef.current?.setSpin(next); }}
            disabled={state !== 'ready'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {spin ? 'Pause spin' : 'Spin'}
          </button>
          <button
            type="button"
            onClick={() => handleRef.current?.reset()}
            disabled={state !== 'ready'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Reset view
          </button>
          <span className="text-[11px] text-slate-500">
            Drag to rotate · right-drag or Shift-drag to pan · scroll to zoom
            {triangles !== null ? ` · ${prettyCount(triangles)} triangles drawn` : ''}
          </span>
        </div>
      </div>
    </div>
  );
};

const STATUS_STYLE: Record<string, string> = {
  published: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  draft: 'border-amber-200 bg-amber-50 text-amber-800',
  archived: 'border-slate-200 bg-slate-100 text-slate-600',
};

export const ProductModelsPanel = ({ onChanged }: { onChanged: () => void }) => {
  const [products, setProducts] = useState<AdminProduct[] | null>(null);
  const [productId, setProductId] = useState('');
  const [models, setModels] = useState<AdminProductModel[] | null>(null);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [published, setPublished] = useState<string | null>(null);
  const [limitBytes, setLimitBytes] = useState<number>(24 * 1024 * 1024);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ name: string; fraction: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<AdminProductModel | null>(null);
  const operationLock = useRef(false);

  const loadProducts = useCallback(async () => {
    const result = await businessAdminApi.products({ limit: 200 });
    if (result.ok) {
      setProducts(result.data);
      setProductId((current) => current || result.data[0]?.publicId || '');
    } else setError(result.error);
  }, []);

  const loadModels = useCallback(async (publicId: string) => {
    if (!publicId) return;
    setModelsError(null);
    setModels(null);
    const result = await businessAdminApi.productModels(publicId);
    if (result.ok) {
      setModels(result.data.models);
      setPublished(result.data.published);
      setLimitBytes(result.data.limitBytes);
    } else {
      setModelsError(result.error);
    }
  }, []);

  useEffect(() => { void loadProducts(); }, [loadProducts]);
  useEffect(() => { if (productId) void loadModels(productId); }, [productId, loadModels]);

  const upload = async (files: File[]) => {
    if (!files.length || !productId || operationLock.current) return;
    operationLock.current = true;
    setBad(null); setMessage(null);
    let uploaded = 0;
    try {
      // Sequential: each model row is ordered by creation time in the editor, and two
      // parallel uploads of 20 MB each on a shop connection help nobody.
      for (const file of files) {
        setBusy(`Uploading ${file.name}`);
        setProgress({ name: file.name, fraction: 0 });
        const result = await businessAdminApi.uploadProductModel(productId, file, (fraction) => {
          setProgress({ name: file.name, fraction });
        });
        setProgress(null);
        if (!result.ok) setBad((current) => [current, `${file.name}: ${result.error}`].filter(Boolean).join(' · '));
        else uploaded += 1;
      }
      if (uploaded) {
        setMessage(`${uploaded} model${uploaded === 1 ? '' : 's'} uploaded as draft. Nothing appears in the showroom until you publish one.`);
        await loadModels(productId);
        onChanged();
      }
    } finally {
      setProgress(null);
      setBusy(null);
      operationLock.current = false;
    }
  };

  const publish = async (model: AdminProductModel) => {
    if (operationLock.current) return;
    operationLock.current = true;
    setBad(null); setMessage(null);
    setBusy('Publishing');
    try {
      if (publishedModel && publishedModel.id !== model.id) {
        const confirmed = await appDialog.confirm({
          title: `Replace the published model for “${selected?.name || 'this product'}”?`,
          message: `“${publishedModel.filename}” stays live unless this new model publishes successfully. The old model is retained in history.`,
          confirmLabel: 'Publish replacement',
          tone: 'warning',
        });
        if (!confirmed) return;
      }
      const result = await businessAdminApi.publishProductModel(productId, model.id);
      if (!result.ok) { setBad(result.error); return; }
      setMessage(`${model.filename} is now the published model for this product, and the showroom shows it.`);
      await loadModels(productId);
      onChanged();
    } finally {
      setBusy(null);
      operationLock.current = false;
    }
  };

  const setStatus = async (model: AdminProductModel, status: 'draft' | 'archived') => {
    if (operationLock.current) return;
    operationLock.current = true;
    setBad(null); setMessage(null);
    setBusy(status === 'archived' ? 'Archiving' : 'Returning to draft');
    try {
      if (status === 'archived' || model.isPublic) {
        const action = status === 'archived' ? 'Archive' : 'Unpublish';
        const confirmed = await appDialog.confirm({
          title: `${action} “${model.filename}”?`,
          message: status === 'archived'
            ? 'The model will be kept in history but will no longer be served publicly.'
            : 'The model will become private. If it is the current version, the product will use its published photographs instead.',
          confirmLabel: `${action} model`,
          tone: 'warning',
        });
        if (!confirmed) return;
      }
      const result = await businessAdminApi.setProductModelStatus(productId, model.id, status);
      if (!result.ok) { setBad(result.error); return; }
      setMessage(status === 'archived'
        ? `${model.filename} is archived. It is no longer served publicly, and the product falls back to its photograph.`
        : `${model.filename} is back to draft. It is private to staff until published.`);
      await loadModels(productId);
      onChanged();
    } finally {
      setBusy(null);
      operationLock.current = false;
    }
  };

  if (error) return <PanelState tone="error" title="The product list could not be loaded" detail={error} onRetry={() => void loadProducts()} />;
  if (!products) return <PanelState tone="loading" title="Opening the 3D model library…" />;
  if (products.length === 0) return <PanelState tone="empty" title="No catalogue products yet" detail="Create a product in the catalogue before adding a 3D model." />;

  const selected = products.find((product) => product.publicId === productId);
  const publishedModel = models?.find((model) => model.id === published) ?? null;

  return (
    <div className="space-y-4">
      {preview && <ModelPreview publicId={productId} model={preview} onClose={() => setPreview(null)} />}

      <section className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2.5">
        <p className="text-xs font-bold text-emerald-900">How a model gets here</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-emerald-800">
          Generate the model outside CodeRx — Meshy, Tripo, Blender, anything that exports
          glTF 2.0 binary — then upload the <span className="font-bold">.glb</span> here.
          It must be self-contained (textures embedded), not a <span className="font-bold">.gltf</span> with
          separate files. Nothing is generated or altered by this system, and no AI key is involved.
        </p>
      </section>

      {message && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
      )}
      {bad && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{bad}</div>
      )}

      <section className="rounded-xl border border-slate-200 p-3">
        <label className="block text-xs font-bold text-slate-700" htmlFor="model-product">
          Which product is this model for?
        </label>
        <select
          id="model-product"
          value={productId}
          onChange={(event) => setProductId(event.target.value)}
          disabled={Boolean(busy)}
          className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-semibold text-slate-800 disabled:bg-slate-100"
        >
          {products.map((product) => (
            <option key={product.publicId} value={product.publicId}>
              {product.name} · {product.categoryId}
            </option>
          ))}
        </select>
        {selected && (
          <p className="mt-1.5 text-[11px] text-slate-500">
            {selected.status !== 'published'
              ? `${selected.name} is not published, so neither its model nor photographs are public.`
              : publishedModel
                ? `${selected.name} shows the published model “${publishedModel.filename}”.`
                : `${selected.name} has no published model, so the showroom uses its published photograph.`}
          </p>
        )}

        <div
          onDragOver={(event) => { event.preventDefault(); if (!busy) setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault(); setDragging(false);
            if (!busy) void upload([...(event.dataTransfer.files || [])]);
          }}
          className={`mt-3 rounded-xl border-2 border-dashed px-4 py-5 text-center transition-colors ${
            dragging ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 bg-slate-50'
          }`}
        >
          <FileBox className="mx-auto h-5 w-5 text-slate-400" aria-hidden="true" />
          <p className="mt-1.5 text-xs font-bold text-slate-700">Drop a .glb here, or choose one</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Up to {(limitBytes / 1024 / 1024).toFixed(0)} MB · self-contained glTF 2.0 binary</p>
          <label className={`mt-2 inline-flex cursor-pointer items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 ${busy ? 'pointer-events-none opacity-60' : ''}`}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Upload className="h-3.5 w-3.5" aria-hidden="true" />}
            {busy ?? 'Choose a model'}
            <input
              type="file"
              accept=".glb,model/gltf-binary"
              multiple
              className="sr-only"
              disabled={Boolean(busy)}
              onChange={(event) => {
                const files = [...(event.target.files || [])];
                event.target.value = '';
                void upload(files);
              }}
            />
          </label>
        </div>

        {progress && (
          <div className="mt-2">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
              <span className="truncate">{progress.name}</span>
              <span>{Math.round(progress.fraction * 100)}%</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full rounded-full bg-emerald-600 transition-[width]" style={{ width: `${Math.round(progress.fraction * 100)}%` }} />
            </div>
          </div>
        )}
      </section>

      {models === null && !modelsError && <PanelState tone="loading" title="Reading this product's models…" />}
      {modelsError && <PanelState tone="error" title="This product's models could not be loaded" detail={modelsError} onRetry={() => void loadModels(productId)} />}

      {models !== null && models.length === 0 && (
        <PanelState
          tone="empty"
          title="No models uploaded for this product"
          detail="The showroom shows the product's published photographs until a model is uploaded and published. Uploads are not required."
        />
      )}

      {models !== null && models.length > 0 && (
        <section className="space-y-2">
          {models.map((model) => {
            const isPublished = model.isPublic && model.status === 'published';
            return (
              <article key={model.id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Boxes className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                      <p className="truncate text-xs font-bold text-slate-900">{model.filename}</p>
                      <span className={`rounded-full border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${STATUS_STYLE[model.status] || STATUS_STYLE.draft}`}>
                        {isPublished ? 'published' : model.status}
                      </span>
                      {isPublished && selected?.status === 'published' && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          live in the showroom
                        </span>
                      )}
                      {isPublished && selected?.status !== 'published' && (
                        <span className="text-[10px] font-semibold text-amber-700">Model published · product itself is not public</span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {prettyBytes(model.byteSize)} · {prettyCount(model.triangles)} triangles ·
                      {' '}{prettyCount(model.meshes)} mesh{model.meshes === 1 ? '' : 'es'} ·
                      {' '}{prettyCount(model.materials)} material{model.materials === 1 ? '' : 's'} ·
                      {' '}{prettyCount(model.textures)} texture{model.textures === 1 ? '' : 's'}
                    </p>
                    {model.extent && (
                      <p className="text-[11px] text-slate-500">
                        Declared size {model.extent.x.toFixed(2)} × {model.extent.y.toFixed(2)} × {model.extent.z.toFixed(2)} m
                        <span className="text-slate-400"> — the room normalises every model to counter scale</span>
                      </p>
                    )}
                    {model.replacesId && (
                      <p className="text-[11px] text-slate-400">Replaced an earlier model ({model.replacesId.slice(0, 12)}…)</p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPreview(model)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                    >
                      <Eye className="h-3 w-3" aria-hidden="true" />
                      Preview
                    </button>
                    {!isPublished && model.status !== 'archived' && (
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => void publish(model)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:opacity-60"
                      >
                        {publishedModel && publishedModel.id !== model.id ? 'Publish (replaces current)' : 'Publish'}
                      </button>
                    )}
                    {isPublished && (
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => void setStatus(model, 'draft')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                      >
                        Unpublish
                      </button>
                    )}
                    {model.status !== 'archived' && (
                      <button
                        type="button"
                        disabled={Boolean(busy)}
                        onClick={() => void setStatus(model, 'archived')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
                      >
                        Archive
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
};
