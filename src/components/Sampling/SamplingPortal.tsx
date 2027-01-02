import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Dices, Plus, RefreshCw, Sparkles, Trophy, Users } from 'lucide-react';
import {
  goToSampling, sampling, type DiscoveredGame, type MyParticipation, type OwnedGameSummary,
} from '../../lib/sampling';
import { SamplingSetup } from './SamplingSetup';

/**
 * SAMPLING inside the member portal (M12).
 *
 * This is an entry point, not a second platform: every action calls the same
 * central API the standalone workspace calls, and every link lands on the same
 * game screens. Nothing about the engine, ownership or access rules lives here.
 */

const STATUS_TONE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600',
  active: 'bg-emerald-100 text-emerald-800',
  paused: 'bg-amber-100 text-amber-800',
  completed: 'bg-emerald-50 text-emerald-700',
  ended: 'bg-slate-100 text-slate-600',
};

const StatusPill = ({ status, label }: { status: string; label: string }) => (
  <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${STATUS_TONE[status] || 'bg-slate-100 text-slate-600'}`}>
    {label}
  </span>
);

const dateOf = (value: string | null | undefined): string => {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

export const SamplingPortal = () => {
  const [games, setGames] = useState<OwnedGameSummary[]>([]);
  const [joined, setJoined] = useState<MyParticipation[]>([]);
  const [discover, setDiscover] = useState<DiscoveredGame[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const [workspace, found] = await Promise.allSettled([sampling.workspace(), sampling.discover()]);
    if (!mounted.current) return;
    if (workspace.status === 'fulfilled') {
      setGames(workspace.value.myGames || []);
      setJoined(workspace.value.joined || []);
      setError(null);
    } else setError((workspace.reason as any)?.message || 'Sampling could not be loaded.');
    if (found.status === 'fulfilled') setDiscover(found.value.games || []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const join = async (game: DiscoveredGame) => {
    if (busy !== null) return;
    setBusy(game.id);
    setNotice(null);
    try {
      const result = await sampling.joinGame(game.id, {});
      if (!mounted.current) return;
      setNotice(result.approvalRequired
        ? `Your place in ${game.title} is waiting for the organiser to confirm it.`
        : `You joined ${game.title}. Your own link is on this page.`);
      await load();
    } catch (failure: any) {
      if (mounted.current) setNotice(failure?.message || 'That join could not be completed.');
    } finally { if (mounted.current) setBusy(null); }
  };

  return (
    <div className="space-y-6" data-testid="sampling-portal">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[10px] font-black uppercase tracking-[0.16em] text-emerald-700">SAMPLING</p>
          <h2 className="mt-1 text-3xl font-black text-slate-800">Games, draws and rewards</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-500">
            Every CodeRx member can create a game, draw from the same trusted engine and join games they are invited to.
            Your record stays here, whether you play as a member or as a guest.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-black text-emerald-800 hover:bg-emerald-100"
            onClick={() => void load()} data-testid="sampling-portal-refresh">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button type="button" className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-black text-white hover:bg-emerald-800"
            onClick={() => setCreating((current) => !current)} data-testid="sampling-portal-create">
            <Plus className="h-3.5 w-3.5" /> {creating ? 'Close' : 'Create a game'}
          </button>
        </div>
      </header>

      {error && <p className="rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700" data-testid="sampling-portal-error">{error}</p>}
      {notice && <p className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800" role="status" data-testid="sampling-portal-notice">{notice}</p>}

      {creating && (
        <section className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm" data-testid="sampling-portal-setup">
          <SamplingSetup
            onCancel={() => setCreating(false)}
            onCreated={(bundle) => {
              setCreating(false);
              setNotice(`${bundle.game.title} is ready. Configure it, then publish when you are happy.`);
              void load();
              goToSampling({ page: 'game', id: bundle.game.id });
            }}
          />
        </section>
      )}

      {loading && <p className="text-sm font-semibold text-slate-500" data-testid="sampling-portal-loading">Loading your games…</p>}

      {/* My games ----------------------------------------------------------- */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm" data-testid="sampling-portal-mygames">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-800">My games</h3>
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">{games.length} owned</span>
        </div>
        {games.length ? (
          <div className="mt-3 grid gap-2">
            {games.map((game) => (
              <button key={game.id} type="button" onClick={() => goToSampling({ page: 'game', id: game.id })}
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3 py-2 text-left hover:border-emerald-200 hover:bg-emerald-50/50"
                data-testid={`sampling-portal-game-${game.id}`} data-ownership={game.ownership}>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-black text-slate-900">{game.title}</span>
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {game.ownership === 'member' ? 'My game' : 'Society game'} · {dateOf(game.createdAt)} · {game.drawnCount}/{game.totalNumbers} drawn
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <StatusPill status={game.status} label={game.statusLabel} />
                  <ArrowUpRight className="h-4 w-4 text-emerald-700" />
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="mt-3 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 px-3 py-4 text-sm font-semibold text-slate-600" data-testid="sampling-portal-mygames-empty">
            You have not created a game yet. Any CodeRx member can create one — press <strong>Create a game</strong>, choose
            the numbers and teams, then share the links when you are ready.
          </p>
        )}
      </section>

      {/* Discovery ---------------------------------------------------------- */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm" data-testid="sampling-portal-discover">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-800">Games you can join</h3>
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">{discover.length} open</span>
        </div>
        {discover.length ? (
          <div className="mt-3 grid gap-2">
            {discover.map((game) => (
              <div key={game.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3 py-2"
                data-testid={`sampling-portal-discover-${game.id}`}>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-black text-slate-900">{game.title}</span>
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {game.organizerLabel} · {game.teamCount} team{game.teamCount === 1 ? '' : 's'}
                    {game.seatsLeft !== null ? ` · ${game.seatsLeft} places left` : ''}
                    {game.registrationClosesAt ? ` · closes ${dateOf(game.registrationClosesAt)}` : ''}
                  </span>
                </span>
                {game.joinedStatus ? (
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-emerald-800">
                    {game.joinedStatus}
                  </span>
                ) : (
                  <button type="button" className="rounded-xl bg-emerald-700 px-3 py-1.5 text-[11px] font-black text-white hover:bg-emerald-800 disabled:opacity-60"
                    disabled={busy !== null} onClick={() => void join(game)}
                    data-testid={`sampling-portal-join-${game.id}`}>
                    {busy === game.id ? 'Joining…' : game.requiresApproval ? 'Request to join' : 'Join'}
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 rounded-xl border border-dashed border-slate-200 px-3 py-4 text-sm font-semibold text-slate-500" data-testid="sampling-portal-discover-empty">
            No games are open to discovery right now. When an organiser opens one up, it appears here.
          </p>
        )}
      </section>

      {/* My participation --------------------------------------------------- */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm" data-testid="sampling-portal-joined">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-black text-slate-800"><Trophy className="h-3.5 w-3.5 text-amber-500" /> Games you are in</h3>
          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">{joined.length}</span>
        </div>
        {joined.length ? (
          <div className="mt-3 grid gap-2">
            {joined.map((entry) => (
              <div key={entry.game.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3 py-2"
                data-testid={`sampling-portal-participation-${entry.game.id}`}>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-black text-slate-900">{entry.game.title}</span>
                  <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {entry.participant.teamName || 'no team'} · {entry.participant.statusLabel} · {entry.game.drawnCount}/{entry.game.totalNumbers} drawn
                  </span>
                </span>
                <Users className="h-4 w-4 shrink-0 text-slate-400" />
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 rounded-xl border border-dashed border-slate-200 px-3 py-4 text-sm font-semibold text-slate-500" data-testid="sampling-portal-joined-empty">
            You have not joined a game yet. Games you join — or are invited to — show up here with your own record.
          </p>
        )}
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-100 bg-[#f2fbf5] px-4 py-3">
        <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-900">
          <Sparkles className="h-3.5 w-3.5" /> One engine: the same draws, consignments and claims as the standalone workspace.
        </p>
        <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-xs font-black text-emerald-800 hover:bg-emerald-50"
          onClick={() => goToSampling({ page: 'home' })} data-testid="sampling-portal-open-workspace">
          <Dices className="h-3.5 w-3.5" /> Open the full Sampling workspace
        </button>
      </footer>
    </div>
  );
};
