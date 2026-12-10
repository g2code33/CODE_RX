/**
 * Staff and permissions.
 *
 * The screen exists to make one thing legible: **what each person can actually do**.
 * It therefore renders the resolved grant list, not just the roles people hold. A
 * person can hold a role *and* a stray grant, and hiding the latter would make the
 * screen a comfortable lie.
 *
 * Everything here is gated server-side on `business.grants.manage`. A non-holder gets
 * `404 Not found` from the API and this panel shows "Not available to you" — it does
 * not pretend the screen is empty, because those are different facts.
 */
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Loader2, ShieldCheck, UserPlus } from 'lucide-react';
import { businessAdminApi, type PermissionsPayload } from '../../../lib/business/admin-api';
import { PanelState } from './BusinessCentre';

const CAPABILITY_NOTE: Record<string, string> = {
  'business.costs.view': 'See supplier cost. Deliberately not bundled with catalogue editing.',
  'business.grants.manage': 'Change anybody’s permissions, including their own.',
  'business.catalogue.publish': 'Put a product or a price on the public site.',
  'business.invoices.create': 'Raise an invoice. Arrives with the invoicing work.',
  'business.payments.record': 'Record money received. Arrives with the payments work.',
};

export const PermissionsPanel = () => {
  const [data, setData] = useState<PermissionsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [userId, setUserId] = useState('');
  const [capability, setCapability] = useState('');
  const [roleKey, setRoleKey] = useState('');

  const load = useCallback(async () => {
    const result = await businessAdminApi.permissions();
    if (result.ok) { setData(result.data); setError(null); setStatus(undefined); }
    else { setError(result.error); setStatus(result.status); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const act = async (label: string, run: () => Promise<{ ok: boolean; error?: string }>): Promise<void> => {
    setBusy(true); setMessage(null);
    const result = await run();
    setMessage(result.ok ? label : (result.error || 'That did not work.'));
    if (result.ok) await load();
    setBusy(false);
  };

  if (error && status === 404) {
    return (
      <PanelState tone="empty" title="Not available to you"
        detail="Managing permissions needs the grants capability. Ask whoever administers PHANTOM if you need it." />
    );
  }
  if (error) return <PanelState tone="error" title="Permissions could not be loaded" detail={error} onRetry={() => void load()} />;
  if (!data) return <PanelState tone="loading" title="Loading permissions…" />;

  const live = data.grants.filter((grant) => !grant.revokedAt);
  const byUser = new Map<number, string[]>();
  for (const grant of live) {
    byUser.set(grant.userId, [...(byUser.get(grant.userId) || []), grant.capability]);
  }

  const rolesFor = (id: number): string[] =>
    data.assignments.filter((a) => a.userId === id && !a.revokedAt).map((a) => a.roleKey);

  return (
    <div className="space-y-4">
      {message && (
        <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">{message}</div>
      )}

      <section className="rounded-xl border border-slate-200 p-3">
        <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" /> Roles
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
          A role is a bundle of capabilities. Applying one writes grants; the grants are what the
          server actually checks. Removing a role revokes the capabilities it granted.
        </p>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {data.roles.map((role) => (
            <li key={role.key} className="rounded-lg border border-slate-200 p-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-xs font-bold text-slate-800">{role.name}</p>
                {role.custom && <span className="text-[9px] font-black uppercase tracking-wide text-violet-700">custom</span>}
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{role.description}</p>
              <p className="mt-1 text-[10px] text-slate-400">{role.capabilities.length} capabilities</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-xl border border-slate-200 p-3">
        <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">Assign</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <label className="text-[11px] font-bold text-slate-600">
            Member ID
            <input value={userId} onChange={(event) => setUserId(event.target.value)} inputMode="numeric" placeholder="e.g. 12"
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums focus:border-emerald-500 focus:outline-none" />
          </label>
          <label className="text-[11px] font-bold text-slate-600">
            Role
            <select value={roleKey} onChange={(event) => setRoleKey(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none">
              <option value="">Choose a role…</option>
              {data.roles.map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}
            </select>
          </label>
          <label className="text-[11px] font-bold text-slate-600">
            Single capability
            <select value={capability} onChange={(event) => setCapability(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none">
              <option value="">Choose…</option>
              {data.capabilities.map((entry) => (
                <option key={entry} value={entry}>
                  {entry}{data.sensitive.includes(entry) ? ' ⚠' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button type="button" disabled={busy || !userId || !roleKey}
            onClick={() => void act('Role applied.', () => businessAdminApi.setRole(Number(userId), roleKey))}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
            {busy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <UserPlus className="h-3 w-3" aria-hidden="true" />}
            Apply role
          </button>
          <button type="button" disabled={busy || !userId || !roleKey}
            onClick={() => void act('Role removed.', () => businessAdminApi.setRole(Number(userId), roleKey, true))}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            Remove role
          </button>
          <button type="button" disabled={busy || !userId || !capability}
            onClick={() => void act('Capability granted.', () => businessAdminApi.grant(Number(userId), capability))}
            className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50">
            Grant one
          </button>
          <button type="button" disabled={busy || !userId || !capability}
            onClick={() => void act('Capability revoked.', () => businessAdminApi.revoke(Number(userId), capability))}
            className="rounded-lg border border-rose-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-50">
            Revoke one
          </button>
        </div>
        {capability && CAPABILITY_NOTE[capability] && (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-900">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            {CAPABILITY_NOTE[capability]}
          </p>
        )}
      </section>

      <section className="rounded-xl border border-slate-200 p-3">
        <p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
          What each person can do ({byUser.size})
        </p>
        {byUser.size === 0
          ? <p className="mt-1 text-xs text-slate-500">No capabilities have been granted. PHANTOM holds every capability by virtue of being PHANTOM.</p>
          : (
            <ul className="mt-2 space-y-2">
              {[...byUser.entries()].map(([id, capabilities]) => (
                <li key={id} className="rounded-lg border border-slate-200 p-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-1">
                    <p className="text-xs font-bold text-slate-800">Member {id}</p>
                    <p className="text-[10px] text-slate-500">
                      {rolesFor(id).length > 0
                        ? `Roles: ${rolesFor(id).join(', ')}`
                        : 'No role — individual grants'}
                    </p>
                  </div>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {capabilities.sort().map((entry) => (
                      <li key={entry}
                        className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-bold ${
                          data.sensitive.includes(entry)
                            ? 'border-amber-300 bg-amber-50 text-amber-900'
                            : 'border-slate-200 bg-slate-50 text-slate-600'
                        }`}>
                        {data.sensitive.includes(entry)
                          ? <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                          : <Check className="h-2.5 w-2.5" aria-hidden="true" />}
                        {entry}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
      </section>

      <p className="text-[11px] leading-relaxed text-slate-500">
        Revoking records a timestamp; it never deletes the row. “She could edit prices between March and
        June” is a question that needs the history to still be there.
      </p>
    </div>
  );
};
