/**
 * Audit history for the division.
 *
 * Two streams, shown as two tabs because they answer two different questions:
 *
 *   · **Actions** — the platform ledger (`audit_logs`): who did what, to which thing.
 *   · **Changes** — the diffs (`business_change_log`): what the value was before.
 *
 * Read-only by construction: there is no endpoint anywhere in this system that updates
 * or deletes either table, so there is no button here that could try.
 */
import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, History, ScrollText } from 'lucide-react';
import { businessAdminApi, type AuditPayload } from '../../../lib/business/admin-api';
import { PanelState } from './BusinessCentre';

/** Render a diff value without leaking a wall of JSON into the page. */
const Value = ({ value }: { value: unknown }) => {
  if (value === null || value === undefined) return <span className="italic text-slate-400">nothing</span>;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return <span className="tabular-nums">{String(value)}</span>;
  }
  const text = JSON.stringify(value);
  return <span className="text-slate-500">{text.length > 120 ? `${text.slice(0, 120)}…` : text}</span>;
};

export const AuditPanel = () => {
  const [data, setData] = useState<AuditPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'actions' | 'changes'>('actions');

  const load = useCallback(async () => {
    const result = await businessAdminApi.audit(100);
    if (result.ok) setData(result.data); else setError(result.error);
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (error) return <PanelState tone="error" title="The audit history could not be loaded" detail={error} onRetry={() => void load()} />;
  if (!data) return <PanelState tone="loading" title="Loading the audit history…" />;

  return (
    <div className="space-y-3">
      <div className="flex gap-1.5" role="tablist" aria-label="Audit views">
        <button type="button" role="tab" aria-selected={tab === 'actions'}
          onClick={() => setTab('actions')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold ${
            tab === 'actions' ? 'border border-emerald-200 bg-emerald-50 text-emerald-800' : 'border border-transparent text-slate-600 hover:bg-slate-50'
          }`}>
          <ScrollText className="h-3.5 w-3.5" aria-hidden="true" /> Actions ({data.ledger.length})
        </button>
        <button type="button" role="tab" aria-selected={tab === 'changes'}
          onClick={() => setTab('changes')}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold ${
            tab === 'changes' ? 'border border-emerald-200 bg-emerald-50 text-emerald-800' : 'border border-transparent text-slate-600 hover:bg-slate-50'
          }`}>
          <History className="h-3.5 w-3.5" aria-hidden="true" /> Changes ({data.changes.length})
        </button>
      </div>

      {tab === 'actions' && (
        <>
          {data.ledger.length === 0
            ? <PanelState tone="empty" title="Nothing recorded yet" detail="Every business action appears here from the moment it happens." />
            : (
              <ul className="space-y-1">
                {data.ledger.map((entry, index) => (
                  <li key={`${entry.createdAt}-${index}`} className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px]">
                    <div className="flex flex-wrap items-baseline justify-between gap-1">
                      <span className="font-bold text-slate-800">{entry.action}</span>
                      <span className="text-[10px] tabular-nums text-slate-400">
                        {new Date(entry.createdAt).toLocaleString('en-GB')}
                      </span>
                    </div>
                    <p className="mt-0.5 text-slate-500">
                      {entry.subjectType}{entry.subjectId !== null ? ` #${entry.subjectId}` : ''}
                      {entry.actorUserId !== null ? ` · member ${entry.actorUserId}` : ' · system'}
                      {Object.keys(entry.details || {}).length > 0 && (
                        <span className="block text-[10px] text-slate-400">
                          {Object.entries(entry.details).slice(0, 4).map(([key, value]) => (
                            <span key={key} className="mr-2">{key}: <Value value={value} /></span>
                          ))}
                        </span>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            )}
        </>
      )}

      {tab === 'changes' && (
        <>
          {data.changes.length === 0
            ? <PanelState tone="empty" title="No edits recorded yet"
                detail="Catalogue and price edits appear here with their before and after values." />
            : (
              <ul className="space-y-1.5">
                {data.changes.map((entry, index) => (
                  <li key={`${entry.createdAt}-${index}`} className="rounded-lg border border-slate-200 p-2.5 text-[11px]">
                    <div className="flex flex-wrap items-baseline justify-between gap-1">
                      <span className="font-bold text-slate-800">
                        {entry.entityLabel || entry.entityId}
                        <span className="ml-1.5 rounded bg-slate-100 px-1 text-[10px] font-bold uppercase tracking-wide text-slate-600">
                          {entry.action}
                        </span>
                      </span>
                      <span className="text-[10px] tabular-nums text-slate-400">
                        {new Date(entry.createdAt).toLocaleString('en-GB')}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-500">
                      {entry.entityType} · {entry.entityId}
                      {entry.actorLabel ? ` · ${entry.actorLabel}` : ''}
                      {entry.capability ? ` · via ${entry.capability}` : ''}
                    </p>

                    {/* Only the keys that actually differ, so a diff reads as a diff. */}
                    {entry.before && entry.after && (
                      <table className="mt-1.5 w-full text-left text-[10px]">
                        <thead>
                          <tr className="text-slate-400">
                            <th scope="col" className="font-bold">Field</th>
                            <th scope="col" className="font-bold">Before</th>
                            <th scope="col" className="w-4"><span className="sr-only">to</span></th>
                            <th scope="col" className="font-bold">After</th>
                          </tr>
                        </thead>
                        <tbody>
                          {Object.keys(entry.before)
                            .filter((key) => JSON.stringify(entry.before?.[key]) !== JSON.stringify(entry.after?.[key]))
                            .slice(0, 8)
                            .map((key) => (
                              <tr key={key} className="border-t border-slate-100">
                                <td className="py-0.5 font-bold text-slate-600">{key}</td>
                                <td className="py-0.5 text-rose-700"><Value value={entry.before?.[key]} /></td>
                                <td className="py-0.5 text-slate-300"><ArrowRight className="h-2.5 w-2.5" aria-hidden="true" /></td>
                                <td className="py-0.5 text-emerald-700"><Value value={entry.after?.[key]} /></td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    )}
                  </li>
                ))}
              </ul>
            )}
        </>
      )}

      <p className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-500">
        {data.note}
      </p>
    </div>
  );
};
