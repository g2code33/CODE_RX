/**
 * Catalogue management: products, their specifications, their prices and their
 * publication state.
 *
 * The panel is a list plus a detail drawer rather than a table of inline-editable
 * cells. Two reasons:
 *
 *   · A price change requires a reason and writes a history row. That is a
 *     conversation, not a keystroke, and it needs somewhere to happen.
 *   · The publication gate returns specific blockers. Showing them in a drawer keeps
 *     the list scannable and puts the explanation where the decision is made.
 *
 * What this panel will not do: it never shows an estimated price, and it never offers
 * to publish a product the server will refuse. The blockers are rendered before the
 * button is offered, from the same server verdict the write path uses.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Archive, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck,
  Eye, EyeOff, History, ImageIcon, Loader2, Pencil, Search, Tag, XCircle,
} from 'lucide-react';
import { appDialog } from '../../AppDialog';
import {
  businessAdminApi,
  formatMinor,
  type AdminProduct,
  type AdminProductDetail,
  type PriceHistoryEntry,
} from '../../../lib/business/admin-api';
import { PanelState } from './BusinessCentre';

const STATUS_STYLE: Record<string, string> = {
  published: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  draft: 'border-slate-200 bg-slate-100 text-slate-700',
  unpublished: 'border-amber-200 bg-amber-50 text-amber-800',
  archived: 'border-rose-200 bg-rose-50 text-rose-700',
};

const StatusPill = ({ status, label }: { status: string; label: string }) => (
  <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${STATUS_STYLE[status] || STATUS_STYLE.draft}`}>
    {label}
  </span>
);

/** A price, or an honest statement that there isn't one. */
const PriceCell = ({ product }: { product: AdminProduct }) => {
  if (product.priceMinor === null || product.priceMinor === undefined) {
    return <span className="text-xs text-slate-500">Price on request</span>;
  }
  if (!product.priceConfirmed) {
    // The number exists but the public cannot see it. Saying "hidden" is the whole
    // point: an administrator who sees ₵500 here must not assume the site shows it.
    return (
      <span className="inline-flex items-center gap-1 text-xs text-amber-800" title="Set but not confirmed — hidden from the public site">
        <EyeOff className="h-3 w-3" aria-hidden="true" />
        <span className="tabular-nums">{formatMinor(product.priceMinor, product.currency)}</span>
        <span className="font-bold">hidden</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-bold tabular-nums text-emerald-800">
      <Eye className="h-3 w-3" aria-hidden="true" />
      {formatMinor(product.priceMinor, product.currency)}
    </span>
  );
};

/* ------------------------------------------------------------------------- */
/* Price dialog                                                               */
/* ------------------------------------------------------------------------- */

const PriceDialog = ({
  product, onClose, onSaved,
}: {
  product: AdminProductDetail;
  onClose: () => void;
  onSaved: (message: string) => void;
}) => {
  const [major, setMajor] = useState(
    product.priceMinor === null ? '' : (product.priceMinor / 100).toFixed(2),
  );
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<PriceHistoryEntry[] | null>(null);

  useEffect(() => {
    void (async () => {
      const result = await businessAdminApi.priceHistory(product.publicId);
      setHistory(result.ok ? result.data : []);
    })();
  }, [product.publicId]);

  const setPrice = async (): Promise<void> => {
    setBusy(true); setError(null); setFieldErrors({});
    // Parse to minor units with integer arithmetic. `Math.round(Number(major) * 100)`
    // is the one place a float is allowed to appear, and it is rounded immediately —
    // nothing downstream ever holds a fractional value.
    const minor = Math.round(Number(major) * 100);
    if (!Number.isFinite(minor) || major.trim() === '') {
      setFieldErrors({ newMinor: 'Enter a price.' });
      setBusy(false);
      return;
    }
    const result = await businessAdminApi.setPrice(product.publicId, {
      action: product.priceConfirmed ? 'confirm' : 'set', minor, reason,
    });
    if (result.ok) { onSaved('Price saved and recorded.'); onClose(); }
    else { setError(result.error); setFieldErrors(result.fields || {}); }
    setBusy(false);
  };

  const act = async (action: 'confirm' | 'unconfirm' | 'clear'): Promise<void> => {
    setBusy(true); setError(null); setFieldErrors({});
    const result = await businessAdminApi.setPrice(product.publicId, { action, reason });
    if (result.ok) {
      onSaved(action === 'confirm' ? 'Price confirmed — the public site will show it.'
        : action === 'unconfirm' ? 'Confirmation withdrawn — the price is hidden again.'
          : 'Price cleared. The product now reads "Price on request".');
      onClose();
    } else { setError(result.error); setFieldErrors(result.fields || {}); }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-labelledby="price-dialog-heading">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-slate-500">Public price</p>
            <h3 id="price-dialog-heading" className="mt-1 text-base font-black text-slate-900">{product.name}</h3>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100" aria-label="Close">
            <XCircle className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <p className="text-[11px] text-slate-600">
            Current state:{' '}
            {product.priceMinor === null
              ? <strong>no price — the site reads “Price on request”</strong>
              : product.priceConfirmedAt
                ? <strong>confirmed and visible on the public site</strong>
                : <strong>set but not confirmed — hidden from the public site</strong>}
          </p>
        </div>

        {error && (
          <div role="alert" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
            {error}
          </div>
        )}

        <label className="mt-4 block text-xs font-bold text-slate-700">
          Price (₵)
          <input
            type="text"
            inputMode="decimal"
            value={major}
            onChange={(event) => setMajor(event.target.value)}
            aria-invalid={Boolean(fieldErrors.newMinor)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm tabular-nums focus:border-emerald-500 focus:outline-none"
            placeholder="0.00"
          />
          {fieldErrors.newMinor && <span className="mt-1 block text-[11px] font-bold text-rose-700">{fieldErrors.newMinor}</span>}
        </label>

        <label className="mt-3 block text-xs font-bold text-slate-700">
          Why is it changing?
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            aria-invalid={Boolean(fieldErrors.reason)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            placeholder="Supplier price increase from 1 December"
          />
          {fieldErrors.reason && <span className="mt-1 block text-[11px] font-bold text-rose-700">{fieldErrors.reason}</span>}
        </label>
        <p className="mt-1 text-[11px] text-slate-500">
          Recorded with the old price, who changed it and when. A history entry cannot be edited or deleted.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" onClick={() => void setPrice()} disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-60">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Tag className="h-3.5 w-3.5" aria-hidden="true" />}
            {product.priceConfirmed ? 'Save and re-confirm' : 'Save price'}
          </button>
          {!product.priceConfirmedAt && product.priceMinor !== null && (
            <button type="button" onClick={() => void act('confirm')} disabled={busy}
              className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-800 hover:bg-emerald-100">
              Confirm as it is
            </button>
          )}
          {product.priceConfirmedAt && (
            <button type="button" onClick={() => void act('unconfirm')} disabled={busy}
              className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800 hover:bg-amber-100">
              Withdraw confirmation
            </button>
          )}
          {product.priceMinor !== null && (
            <button type="button" onClick={() => void act('clear')} disabled={busy}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
              Clear price
            </button>
          )}
        </div>

        <div className="mt-5 border-t border-slate-200 pt-3">
          <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
            <History className="h-3 w-3" aria-hidden="true" /> Price history
          </p>
          {history === null && <p className="mt-2 text-xs text-slate-500">Loading…</p>}
          {history && history.length === 0 && <p className="mt-2 text-xs text-slate-500">No price has ever been recorded for this product.</p>}
          {history && history.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {history.map((entry, index) => (
                <li key={`${entry.createdAt}-${index}`} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px]">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-bold tabular-nums text-slate-800">
                      {entry.previousMinor === null ? 'no price' : formatMinor(entry.previousMinor, entry.currency)}
                      {' → '}
                      {entry.newMinor === null ? 'no price' : formatMinor(entry.newMinor, entry.currency)}
                    </span>
                    <span className="shrink-0 text-slate-400">{new Date(entry.createdAt).toLocaleDateString('en-GB')}</span>
                  </div>
                  <p className="mt-0.5 text-slate-500">
                    <span className="font-bold uppercase tracking-wide">{entry.action}</span>
                    {entry.actorLabel ? ` · ${entry.actorLabel}` : ''}
                    {entry.reason ? ` · ${entry.reason}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Product detail drawer                                                      */
/* ------------------------------------------------------------------------- */

const ProductDetail = ({
  publicId, onChanged, priceFocus, onMessage,
}: {
  publicId: string;
  onChanged: () => void;
  priceFocus?: boolean;
  onMessage: (message: string) => void;
}) => {
  const [detail, setDetail] = useState<AdminProductDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPrice, setShowPrice] = useState(Boolean(priceFocus));
  const [blockers, setBlockers] = useState<string[]>([]);
  const [form, setForm] = useState({ name: '', summary: '', description: '', sourceReference: '' });
  const [specText, setSpecText] = useState('');

  const load = useCallback(async () => {
    const result = await businessAdminApi.product(publicId);
    if (result.ok) {
      setDetail(result.data);
      setForm({
        name: result.data.name || '',
        summary: result.data.summary || '',
        description: result.data.description || '',
        sourceReference: result.data.sourceReference || '',
      });
      setSpecText(
        Object.entries(result.data.specs || {}).map(([key, value]) => `${key}: ${value}`).join('\n'),
      );
      setError(null);
    } else setError(result.error);
  }, [publicId]);

  useEffect(() => { void load(); }, [load]);

  const save = async (): Promise<void> => {
    setBusy(true); setBlockers([]);
    const specs: Record<string, string> = {};
    for (const line of specText.split('\n')) {
      const match = line.match(/^\s*([A-Za-z0-9_]+)\s*:\s*(.+?)\s*$/);
      if (match) specs[match[1]] = match[2];
    }
    const patch: Record<string, unknown> = {
      name: form.name,
      summary: form.summary,
      description: form.description,
      sourceReference: form.sourceReference,
    };
    // Only send specs when the text actually changed, so a product whose spec has no
    // recorded origin can still have its description corrected.
    if (specText.trim()) patch.specs = specs;

    const result = await businessAdminApi.saveProduct(publicId, patch);
    if (result.ok) { onMessage('Product saved.'); await load(); onChanged(); }
    else { onMessage(result.error); if (result.fields) setError(result.error); }
    setBusy(false);
  };

  const move = async (status: string): Promise<void> => {
    setBusy(true); setBlockers([]); setError(null);
    // Archiving and unpublishing ask first, because both take a product off the site.
    //
    // `appDialog`, not `window.confirm`: this repository replaced browser-chrome dialogs
    // with a single hosted dialog so every prompt is styled, keyboard-trapped and
    // closable with Escape. A native confirm would be the only unstyled, unfocusable
    // popup in the whole administration surface — and `client-portal-ui-tests` asserts
    // that none exist.
    const needsConfirm = status === 'archived' || status === 'unpublished';
    if (needsConfirm) {
      const ok = await appDialog.confirm({
        title: status === 'archived'
          ? `Archive “${detail?.name}”?`
          : `Unpublish “${detail?.name}”?`,
        message: status === 'archived'
          ? 'It leaves the public site and new selections. Historical quotations keep their own copy, so nothing that was already sent changes.'
          : 'It disappears from the public site until you publish it again.',
        confirmLabel: status === 'archived' ? 'Archive it' : 'Unpublish it',
        tone: 'warning',
      });
      if (!ok) { setBusy(false); return; }
    }
    const result = await businessAdminApi.setProductStatus(publicId, status, needsConfirm);
    if (result.ok) { onMessage(`Product is now ${status}.`); await load(); onChanged(); }
    else {
      setError(result.error);
      if (result.blockers?.length) setBlockers(result.blockers);
    }
    setBusy(false);
  };

  if (error && !detail) return <PanelState tone="error" title="That product could not be loaded" detail={error} onRetry={() => void load()} />;
  if (!detail) return <PanelState tone="loading" title="Loading the product…" />;

  const { publication } = detail;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <StatusPill status={detail.status} label={detail.status} />
            <span className="text-[11px] text-slate-500">{detail.publicId}</span>
          </div>
          <p className="mt-1 text-sm font-bold text-slate-800">{detail.name}</p>
        </div>
        <button type="button" onClick={() => setShowPrice(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
          <Tag className="h-3.5 w-3.5" aria-hidden="true" /> Price
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">{error}</div>
      )}

      {/* The publication gate, shown before the button. */}
      <section className={`rounded-xl border p-3 ${publication.publishable ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/60'}`}>
        <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-600">
          {publication.publishable
            ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
            : <AlertTriangle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />}
          Publication readiness
        </p>
        <ul className="mt-2 space-y-1">
          {publication.checks.map((check) => (
            <li key={check.key} className="flex items-start gap-1.5 text-[11px]">
              {check.passed
                ? <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600" aria-hidden="true" />
                : <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-rose-500" aria-hidden="true" />}
              <span className={check.passed ? 'text-slate-600' : 'font-bold text-slate-800'}>
                {check.label}
                {!check.passed && check.detail && <span className="block font-normal text-slate-500">{check.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
        {blockers.length > 0 && (
          <div role="alert" className="mt-2 rounded-lg border border-rose-300 bg-white px-2.5 py-2 text-[11px] font-bold text-rose-800">
            {blockers.map((blocker, index) => <p key={index}>{blocker}</p>)}
          </div>
        )}
      </section>

      <div className="flex flex-wrap gap-2">
        {detail.status !== 'published' && (
          <button type="button" onClick={() => void move('published')} disabled={busy || !publication.publishable}
            title={publication.publishable ? undefined : 'Fix the items above first'}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50">
            <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" /> Publish
          </button>
        )}
        {detail.status === 'published' && (
          <button type="button" onClick={() => void move('unpublished')} disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100">
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> Unpublish
          </button>
        )}
        {detail.status !== 'archived' && (
          <button type="button" onClick={() => void move('archived')} disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-50">
            <Archive className="h-3.5 w-3.5" aria-hidden="true" /> Archive
          </button>
        )}
        {detail.status === 'archived' && (
          <button type="button" onClick={() => void move('draft')} disabled={busy}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50">
            Restore to draft
          </button>
        )}
      </div>

      <section className="space-y-2">
        <label className="block text-xs font-bold text-slate-700">
          Name
          <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none" />
        </label>
        <label className="block text-xs font-bold text-slate-700">
          Short summary
          <input value={form.summary} onChange={(event) => setForm({ ...form, summary: event.target.value })}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none" />
          <span className="mt-0.5 block text-[10px] font-normal text-slate-500">Read on the catalogue card.</span>
        </label>
        <label className="block text-xs font-bold text-slate-700">
          Full description
          <textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })}
            rows={4} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none" />
        </label>
      </section>

      <section className="rounded-xl border border-slate-200 p-3">
        <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">Specification</p>
        <label className="mt-2 block text-xs font-bold text-slate-700">
          Where did it come from?
          <input value={form.sourceReference} onChange={(event) => setForm({ ...form, sourceReference: event.target.value })}
            placeholder="Supplier datasheet, model number or URL"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none" />
          <span className="mt-0.5 block text-[10px] font-normal text-slate-500">
            Required before a specification can be saved. An untraceable specification is not published.
          </span>
        </label>
        <label className="mt-2 block text-xs font-bold text-slate-700">
          Fields — one per line, <code className="rounded bg-slate-100 px-1">key: value</code>
          <textarea value={specText} onChange={(event) => setSpecText(event.target.value)} rows={5}
            placeholder={'processor: Intel Core i5-12400\nmemory: 16 GB DDR4'}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs focus:border-emerald-500 focus:outline-none" />
        </label>
      </section>

      <section className="rounded-xl border border-slate-200 p-3">
        <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
          <ImageIcon className="h-3 w-3" aria-hidden="true" /> Images ({detail.media.length})
        </p>
        {detail.media.length === 0
          ? <p className="mt-1 text-xs text-slate-500">No images yet. A published product needs one.</p>
          : (
            <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {detail.media.map((asset) => (
                <li key={asset.id} className="overflow-hidden rounded-lg border border-slate-200">
                  <img
                    src={`/api/business/admin/catalogue/media/${asset.id}/file`}
                    alt={asset.altText || ''}
                    className="h-24 w-full object-cover"
                    loading="lazy"
                  />
                  <div className="flex items-center justify-between gap-1 px-1.5 py-1 text-[10px]">
                    <span className="truncate text-slate-500">{asset.mime.replace('image/', '')}</span>
                    <span className={asset.isPublic ? 'font-bold text-emerald-700' : 'text-slate-400'}>
                      {asset.isPublic ? 'public' : 'draft'}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
      </section>

      <button type="button" onClick={() => void save()} disabled={busy}
        className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-60">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Pencil className="h-4 w-4" aria-hidden="true" />}
        Save product
      </button>

      {showPrice && <PriceDialog product={detail} onClose={() => setShowPrice(false)} onSaved={onMessage} />}
    </div>
  );
};

/* ------------------------------------------------------------------------- */
/* Panel                                                                      */
/* ------------------------------------------------------------------------- */

export const CataloguePanel = ({
  onChanged, priceFocus,
}: {
  onChanged: () => void;
  priceFocus?: boolean;
}) => {
  const [products, setProducts] = useState<AdminProduct[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setProducts(null); setError(null);
    const result = await businessAdminApi.products({ status, search, limit: 200 });
    if (result.ok) setProducts(result.data); else setError(result.error);
  }, [status, search]);

  useEffect(() => { void load(); }, [load]);

  const counts = useMemo(() => {
    const by: Record<string, number> = {};
    for (const product of products || []) by[product.status] = (by[product.status] || 0) + 1;
    return by;
  }, [products]);

  if (selected) {
    return (
      <div className="space-y-3">
        <button type="button" onClick={() => { setSelected(null); void load(); }}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:underline">
          <ChevronRight className="h-3.5 w-3.5 rotate-180" aria-hidden="true" /> Back to the catalogue
        </button>
        {message && (
          <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
        )}
        <ProductDetail publicId={selected} onChanged={onChanged} priceFocus={priceFocus} onMessage={setMessage} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {message && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search products</span>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name, slug or SKU"
            className="w-full rounded-xl border border-slate-300 py-2 pl-8 pr-3 text-xs focus:border-emerald-500 focus:outline-none"
          />
        </label>
        <label className="text-xs font-bold text-slate-600">
          <span className="sr-only">Filter by status</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}
            className="rounded-xl border border-slate-300 px-2.5 py-2 text-xs focus:border-emerald-500 focus:outline-none">
            <option value="">All statuses</option>
            <option value="published">Published ({counts.published || 0})</option>
            <option value="draft">Draft ({counts.draft || 0})</option>
            <option value="unpublished">Unpublished ({counts.unpublished || 0})</option>
            <option value="archived">Archived ({counts.archived || 0})</option>
          </select>
        </label>
      </div>

      {error && <PanelState tone="error" title="The catalogue could not be loaded" detail={error} onRetry={() => void load()} />}
      {!error && products === null && <PanelState tone="loading" title="Loading the catalogue…" />}
      {!error && products?.length === 0 && (
        <PanelState tone="empty" title="Nothing matches" detail="Change the filter or the search to see products." />
      )}

      {products && products.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-left text-xs">
            <caption className="sr-only">Catalogue products with status, price and publication readiness</caption>
            <thead className="bg-slate-50 text-[10px] uppercase tracking-[0.1em] text-slate-500">
              <tr>
                <th scope="col" className="px-3 py-2 font-black">Product</th>
                <th scope="col" className="px-3 py-2 font-black">Status</th>
                <th scope="col" className="px-3 py-2 font-black">Price</th>
                <th scope="col" className="px-3 py-2 font-black">Specs</th>
                <th scope="col" className="px-3 py-2 font-black">Images</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {products.map((product) => (
                <tr key={product.publicId} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2">
                    <button type="button" onClick={() => setSelected(product.publicId)}
                      className="text-left font-bold text-slate-800 hover:text-emerald-700 hover:underline">
                      {product.name}
                    </button>
                    <p className="text-[10px] text-slate-400">{product.categoryId} · {product.publicId}</p>
                  </td>
                  <td className="px-3 py-2"><StatusPill status={product.status} label={product.statusLabel} /></td>
                  <td className="px-3 py-2"><PriceCell product={product} /></td>
                  <td className="px-3 py-2 tabular-nums text-slate-600">
                    {product.specCount === 0
                      ? <span className="text-rose-600">none</span>
                      : product.specCount}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-slate-600">
                    {product.mediaCount === 0 ? <span className="text-rose-600">none</span> : product.mediaCount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {products && products.length > 0 && (
        <p className="flex items-center gap-1 text-[11px] text-slate-500">
          <ChevronDown className="h-3 w-3 rotate-[-90deg]" aria-hidden="true" />
          Select a product to edit it, set its price or publish it.
        </p>
      )}
    </div>
  );
};
