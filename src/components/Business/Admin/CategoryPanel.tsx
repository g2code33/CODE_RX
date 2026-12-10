/**
 * Categories: how the catalogue is organised.
 *
 * A category is small — a name, an introduction and what it covers — so the panel is a
 * list with inline editing rather than a drawer. The publication rules for a category
 * are genuinely lighter than a product's (there is no price and no specification), and
 * the panel says so rather than pretending every entity has the same gate.
 */
import { useCallback, useEffect, useState } from 'react';
import { FolderTree, Loader2, Pencil } from 'lucide-react';
import { businessAdminApi, type AdminCategory } from '../../../lib/business/admin-api';
import { PanelState } from './BusinessCentre';

export const CategoryPanel = ({ onChanged }: { onChanged: () => void }) => {
  const [rows, setRows] = useState<AdminCategory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', intro: '' });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await businessAdminApi.categories();
    if (result.ok) setRows(result.data); else setError(result.error);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const save = async (id: string): Promise<void> => {
    setBusy(true); setMessage(null);
    const result = await businessAdminApi.saveCategory(id, form);
    if (result.ok) { setMessage('Category saved.'); setEditing(null); await load(); onChanged(); }
    else setMessage(result.error);
    setBusy(false);
  };

  if (error) return <PanelState tone="error" title="Categories could not be loaded" detail={error} onRetry={() => void load()} />;
  if (!rows) return <PanelState tone="loading" title="Loading categories…" />;

  return (
    <div className="space-y-3">
      {message && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
      )}

      <ul className="space-y-2">
        {rows.map((category) => (
          <li key={category.id} className="rounded-xl border border-slate-200 p-3">
            {editing === category.id ? (
              <div className="space-y-2">
                <label className="block text-xs font-bold text-slate-700">
                  Name
                  <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-emerald-500 focus:outline-none" />
                </label>
                <label className="block text-xs font-bold text-slate-700">
                  Introduction
                  <textarea value={form.intro} onChange={(event) => setForm({ ...form, intro: event.target.value })}
                    rows={3} className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-emerald-500 focus:outline-none" />
                </label>
                <div className="flex gap-1.5">
                  <button type="button" onClick={() => void save(category.id)} disabled={busy}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-60">
                    {busy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Pencil className="h-3 w-3" aria-hidden="true" />}
                    Save
                  </button>
                  <button type="button" onClick={() => setEditing(null)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <FolderTree className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                    {category.name}
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">{category.intro}</p>
                  <p className="mt-1 text-[10px] text-slate-400">
                    {category.productCount} {category.productCount === 1 ? 'product' : 'products'}
                    {category.covers.length > 0 ? ` · covers ${category.covers.length} topics` : ''}
                  </p>
                </div>
                <button type="button"
                  onClick={() => { setEditing(category.id); setForm({ name: category.name, intro: category.intro || '' }); }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50">
                  <Pencil className="h-3 w-3" aria-hidden="true" /> Edit
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <p className="text-[11px] leading-relaxed text-slate-500">
        Categories are created by the seed and edited here. A category is published when it has a name,
        a web address, an introduction and at least one covered topic — there is no price or
        specification to verify, so its gate is genuinely lighter than a product’s.
      </p>
    </div>
  );
};
