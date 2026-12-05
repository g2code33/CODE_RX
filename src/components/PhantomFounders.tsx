import { useEffect, useState } from 'react';
import { ArrowUpRight, Crown, Eye, EyeOff, Loader2, PencilLine, RefreshCw, ShieldCheck, Type } from 'lucide-react';
import { foundersApi, type FounderManaged } from '../lib/founders';

/**
 * PHANTOM's view of the six founding seats.
 *
 * PHANTOM is a founding leader too, but also the platform authority: this is
 * the list of every seat, whether each page is live, and a way into any of
 * them. It exists because the seats are the one part of the site where the
 * people are the content, and a seat that is quietly unreachable — the bug that
 * hid three of six — is invisible from anywhere else.
 *
 * It reads `GET /api/founders/manage/all`, which is PHANTOM-only and includes
 * unpublished seats. That is the point: an unreachable site is not a hidden
 * one.
 */
export const PhantomFounders = ({ onOpenPage }: { onOpenPage?: (seat: string) => void }) => {
  const [seats, setSeats] = useState<FounderManaged[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string>('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setSeats(await foundersApi.manageAll());
    } catch (failure: any) {
      setError(failure?.message || 'The founding seats could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const open = (seat: string) => {
    if (onOpenPage) onOpenPage(seat);
    else window.location.hash = `founders/${seat}`;
  };

  const toggle = async (seat: FounderManaged) => {
    setBusy(seat.seat);
    setError('');
    try {
      await foundersApi.manage(seat.seat, { published: !seat.published });
      await load();
    } catch (failure: any) {
      setError(failure?.message || 'That seat could not be updated.');
    } finally {
      setBusy('');
    }
  };

  const live = seats.filter((seat) => seat.published).length;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-slate-900">Founding seats</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
            All six founding seats, including your own. Each leader manages their page from the member portal;
            this list is how you check that every seat is reachable, and open any of them.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-black text-slate-600 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* PHANTOM holds a seat too, and this is the question that gets asked:
          where do I change my own page? Answer it here, at the top, with the
          two things he can edit and a way straight into each. */}
      <div className="mt-4 overflow-hidden rounded-2xl border border-emerald-200 bg-emerald-50/60">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200/70 px-4 py-3">
          <p className="inline-flex items-center gap-2 text-[0.62rem] font-black uppercase tracking-[0.16em] text-emerald-800">
            <Crown className="h-3.5 w-3.5" /> Your own founding edit
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => open('phantom')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-[0.62rem] font-black uppercase tracking-[0.12em] text-white hover:bg-emerald-800"
            >
              <PencilLine className="h-3 w-3" /> Edit my PHANTOM page
            </button>
            <a
              href="#builder"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-[0.62rem] font-black uppercase tracking-[0.12em] text-emerald-800 hover:bg-emerald-50"
            >
              <Type className="h-3 w-3" /> Site wording
            </a>
          </div>
        </div>
        <dl className="grid gap-3 px-4 py-3 sm:grid-cols-2">
          <div>
            <dt className="text-[0.55rem] font-black uppercase tracking-[0.14em] text-emerald-700">Your founding page</dt>
            <dd className="mt-1 text-xs leading-5 text-slate-700">
              Open the PHANTOM card below, then <strong>Edit my page</strong>: your headline, biography, focus areas,
              portrait, links, and which contact details visitors may see. The same editor sits under
              <em> My founding page</em> in the member portal once you sign in there.
            </dd>
          </div>
          <div>
            <dt className="text-[0.55rem] font-black uppercase tracking-[0.14em] text-emerald-700">The website around it</dt>
            <dd className="mt-1 text-xs leading-5 text-slate-700">
              Headings, the roster grid, the footer and every link are the site's own wording — change those in
              the website builder, where each outlined item on the page is editable.
            </dd>
          </div>
        </dl>
      </div>

      <p className="mt-3 inline-flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-[0.66rem] font-black uppercase tracking-[0.14em] text-emerald-800">
        <ShieldCheck className="h-3.5 w-3.5" /> {live} of {seats.length || 6} seats live to visitors
      </p>

      {error && <p className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">{error}</p>}

      {loading && !seats.length ? (
        <div className="mt-6 flex items-center gap-3 rounded-2xl border border-slate-100 bg-slate-50 p-5 text-sm font-semibold text-slate-600">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-700" /> Loading the seats…
        </div>
      ) : (
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {seats.map((seat) => (
            <div key={seat.seat} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-black tracking-tight text-slate-900">
                    {seat.roleLabel || seat.seat.toUpperCase()}
                    {seat.seat === 'phantom' && <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 align-middle text-[0.5rem] font-black uppercase tracking-[0.1em] text-emerald-800">Yours</span>}
                  </p>
                  <p className="mt-0.5 truncate text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-slate-400">
                    <code>#founders/{seat.seat}</code>
                  </p>
                </div>
                <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[0.55rem] font-black uppercase tracking-[0.12em] ${seat.published ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>
                  {seat.published ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                  {seat.published ? 'Live' : 'Hidden'}
                </span>
              </div>

              <p className="mt-2 line-clamp-2 text-xs leading-5 text-slate-600">{seat.headline || seat.remit || 'No headline yet.'}</p>

              <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
                {[
                  ['Name', seat.codename || '—'],
                  ['Photo', seat.photoUrl ? 'Set' : 'None'],
                  ['Bio', seat.bio ? 'Written' : 'Empty'],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-lg bg-slate-50 px-2 py-1.5">
                    <dt className="text-[0.5rem] font-black uppercase tracking-[0.12em] text-slate-400">{label}</dt>
                    <dd className="mt-0.5 truncate text-[0.62rem] font-black text-slate-700">{value}</dd>
                  </div>
                ))}
              </dl>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => open(seat.seat)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-[0.62rem] font-black uppercase tracking-[0.12em] text-white hover:bg-emerald-800"
                >
                  {seat.seat === 'phantom' ? 'Edit my page' : 'Open page'} <ArrowUpRight className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  onClick={() => void toggle(seat)}
                  disabled={busy === seat.seat}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[0.62rem] font-black uppercase tracking-[0.12em] text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  {busy === seat.seat ? 'Saving…' : seat.published ? 'Hide from visitors' : 'Publish to visitors'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && !seats.length && !error && (
        <p className="mt-6 rounded-2xl border border-slate-100 bg-slate-50 p-5 text-sm font-semibold text-slate-600">
          No founding seats were returned. That should not happen — the six seats are created on first boot.
        </p>
      )}
    </div>
  );
};

export default PhantomFounders;
