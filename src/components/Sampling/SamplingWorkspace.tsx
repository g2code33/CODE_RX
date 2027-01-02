import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Crown, Dices, FileDown, Flag, Link2, Megaphone, Pause, Pencil, Play, Plus, RefreshCw, RotateCcw, Save, Share2, ShieldOff, Sparkles, Trophy, Users, Gauge, X } from 'lucide-react';
import { appDialog } from '../AppDialog';
import {
  copyText, downloadText, goToSampling, sampling, shareLink,
  type ClaimStatus, type ClaimsSummary, type OrganizerClaimView, type OrganizerGameBundle,
  type OwnedGameSummary, type SamplingTeamSummary,
  type SamplingWorkspace as WorkspaceData,
} from '../../lib/sampling';
import { SamplingSetup } from './SamplingSetup';
import { SamplingConsignments } from './SamplingConsignments';
import { SamplingSharing } from './SamplingSharing';
import { SamplingSpinPanel } from './SamplingSpinPanel';
import { SplashStudio } from '../SplashStudio/SplashStudio';

/**
 * CODE Rx — SAMPLING workspace.
 *
 * A workspace of its own, not a tab inside Class & Groups: its own header, its
 * own home, its own game monitoring and its own link desk. The organizer lands
 * here from the Sampling button on the Class & Groups console and goes back
 * the same way; the game they were watching stays where it was.
 */

const dateTime = (value: string | null | undefined): string => {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const STATUS_TONE: Record<string, string> = {
  draft: 'sampling-pill--draft',
  active: 'sampling-pill--active',
  paused: 'sampling-pill--paused',
  completed: 'sampling-pill--completed',
  ended: 'sampling-pill--ended',
};

// Two characters that actually tell teams apart on the board: "Red Team"
// reads RE, while the default pair reads TA / TB rather than two "T"s.
const initials = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'T';
  const generic = new Set(['team', 'teams', 'group', 'squad', 'side']);
  if (words.length > 1 && generic.has(words[1].toLowerCase())) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return words.slice(0, 2).map((part) => part[0] || '').join('').toUpperCase();
};

const ProgressBar = ({ value, label }: { value: number; label: string }) => (
  <div className="sampling-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label}>
    <i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
  </div>
);

const StatusPill = ({ status, label }: { status: string; label: string }) => (
  <span className={`sampling-pill ${STATUS_TONE[status] || ''}`} data-status={status}>{label}</span>
);

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

const SamplingHeader = ({ organizer, onExit, right }: {
  organizer?: string;
  onExit: () => void;
  right?: React.ReactNode;
}) => (
  <header className="sampling-topbar" data-testid="sampling-topbar">
    <div className="sampling-brand">
      <span className="sampling-brand-mark" aria-hidden="true"><Dices className="h-5 w-5" /></span>
      <span className="sampling-brand-text">
        <strong>Sampling</strong>
        <span>Turn-based number drawing{organizer ? ` · ${organizer}` : ''}</span>
      </span>
    </div>
    <div className="ml-auto flex flex-wrap items-center gap-1.5">
      {right}
      <button type="button" className="sampling-button sampling-button--ghost" onClick={onExit} data-testid="sampling-back-to-classes">
        <ArrowLeft className="h-3.5 w-3.5" /> Class &amp; Groups
      </button>
    </div>
  </header>
);

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

const OwnershipBadge = ({ game }: { game: OwnedGameSummary }) => (
  <span
    className={`sampling-ownership ${game.ownership === 'society' ? 'sampling-ownership--society' : 'sampling-ownership--member'}`}
    data-testid={`sampling-ownership-${game.id}`}
    data-ownership={game.ownership}
  >
    {game.ownership === 'society' ? 'Society game' : game.isMine ? 'My game' : 'Member game'}
  </span>
);

const GameCard = ({ game, onOpen }: { game: OwnedGameSummary; onOpen: () => void }) => (
  <button type="button" className="sampling-game-card" onClick={onOpen} data-testid={`sampling-game-${game.id}`}
    data-status={game.status} data-ownership={game.ownership}>
    <div className="sampling-row">
      <span className="min-w-0">
        <OwnershipBadge game={game} />
        <span className="block truncate text-sm font-black text-slate-900">{game.title}</span>
        <span className="block text-[11px] font-semibold text-slate-500">
          {game.totalNumbers} numbers · {game.teamCount} team{game.teamCount === 1 ? '' : 's'}
          {game.status === 'completed' || game.status === 'ended'
            ? ` · ${game.drawnCount} drawn`
            : game.currentTeamName ? ` · ${game.currentTeamName} up` : ''}
        </span>
      </span>
      <StatusPill status={game.status} label={game.statusLabel} />
    </div>
    <div className="mt-2.5">
      <ProgressBar value={game.progress} label={`${game.drawnCount} of ${game.totalNumbers} numbers drawn`} />
      <div className="mt-1.5 flex items-center justify-between text-[10px] font-black uppercase tracking-wider text-slate-400">
        <span>{game.drawnCount} drawn · {game.remaining} left</span>
        <span>{game.updatedAt ? dateTime(game.updatedAt) : ''}</span>
      </div>
    </div>
  </button>
);

const HomeView = ({ data, loading, error, onCreate, onOpen, onRetry }: {
  data: WorkspaceData | null;
  loading: boolean;
  error: string | null;
  onCreate: () => void;
  onOpen: (id: number) => void;
  onRetry: () => void;
}) => (
  <>
    <section className="sampling-hero">
      <span className="sampling-kicker"><Sparkles className="h-3 w-3" /> CODE Rx Sampling</span>
      <h1>One pool. One turn at a time.</h1>
      <p>
        Every team gets its own link, draws from the same shared numbers and waits for its turn.
        The first team plays, then the next — automatically — until every number is gone.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="sampling-button sampling-button--gold" onClick={onCreate} data-testid="sampling-create-new">
          <Plus className="h-4 w-4" /> Create new game
        </button>
        <button type="button" className="sampling-button sampling-button--ghost text-emerald-50 hover:bg-white/10" onClick={onRetry}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </div>
    </section>

    {error && (
      <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800" data-testid="sampling-error">
        {error}
      </div>
    )}

    <div className="sampling-section-title"><Play className="h-3.5 w-3.5" /> My games</div>
    {loading && !data ? (
      <div className="sampling-card text-sm font-semibold text-slate-500">Loading your games…</div>
    ) : (data?.active?.length ? (
      <div className="sampling-grid sampling-grid--two">
        {data.active.map((game) => <GameCard key={game.id} game={game} onOpen={() => onOpen(game.id)} />)}
      </div>
    ) : (
      <div className="sampling-card" data-testid="sampling-empty-active">
        <p className="text-sm font-black text-slate-800">You have not created a game yet.</p>
        <p className="mt-1 text-xs font-semibold text-slate-500">
          Any CodeRx member can create one — no executive or class role needed. Pick the numbers and the teams, then
          share each team&apos;s link. Society games stay with the Society; this list is yours.
        </p>
        <button type="button" className="sampling-button sampling-button--gold mt-2" onClick={onCreate} data-testid="sampling-empty-create">
          <Plus className="h-3.5 w-3.5" /> Create my first game
        </button>
      </div>
    ))}

    <div className="sampling-section-title"><Trophy className="h-3.5 w-3.5" /> Previous games</div>
    {data?.previous?.length ? (
      <div className="sampling-grid sampling-grid--two">
        {data.previous.map((game) => <GameCard key={game.id} game={game} onOpen={() => onOpen(game.id)} />)}
      </div>
    ) : (
      <div className="sampling-card" data-testid="sampling-empty-previous">
        <p className="text-sm font-semibold text-slate-500">Finished games will be filed here, with their results kept.</p>
      </div>
    )}

    <div className="sampling-section-title"><Users className="h-3.5 w-3.5" /> Games you are in</div>
    {data?.joined?.length ? (
      <div className="sampling-card" data-testid="sampling-joined">
        {data.joined.map((entry) => (
          <div key={entry.game.id} className="sampling-stage-stat" data-testid={`sampling-joined-${entry.game.id}`}>
            <span className="truncate">
              <strong>{entry.game.title}</strong>
              <span className="ml-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {entry.participant.teamName || 'no team'} · {entry.participant.statusLabel}
              </span>
            </span>
            <b>{entry.game.drawnCount}/{entry.game.totalNumbers}</b>
          </div>
        ))}
      </div>
    ) : (
      <div className="sampling-card" data-testid="sampling-empty-joined">
        <p className="text-sm font-semibold text-slate-500">
          When you join someone else&apos;s game, your own record appears here — the same one your personal link opens.
        </p>
      </div>
    )}
  </>
);

// ---------------------------------------------------------------------------
// Link desk
// ---------------------------------------------------------------------------

const LinkRow = ({ team, gameId, onFlash, onReload }: {
  team: SamplingTeamSummary;
  gameId: number;
  onFlash: (message: string) => void;
  onReload: (bundle?: OrganizerGameBundle) => void;
}) => {
  const [working, setWorking] = useState(false);
  const link = team.link || '';

  const copy = async () => {
    if (!link) return;
    const copied = await copyText(link);
    onFlash(copied ? `${team.name}'s link copied.` : 'Copy failed — long-press the link to copy it.');
  };

  const share = async () => {
    if (!link) return;
    const result = await shareLink(`Sampling — ${team.name}`, `Your team link for the number draw (${team.name}):`, link);
    if (result === 'unsupported') {
      const copied = await copyText(link);
      onFlash(copied ? 'Sharing is not available here — the link is copied instead.' : 'Sharing is not available in this browser.');
    }
  };

  const regenerate = async () => {
    const confirmed = await appDialog.confirm({
      title: `New link for ${team.name}?`,
      message: 'The current link stops working immediately. Share the new one with the team.',
      confirmLabel: 'Issue a new link',
      tone: 'warning',
    });
    if (!confirmed) return;
    setWorking(true);
    try {
      const result = await sampling.regenerate(gameId, team.id);
      onReload(result.bundle);
      onFlash(`New link issued for ${team.name}.`);
    } catch (failure: any) {
      onFlash(failure?.message || 'The link could not be regenerated.');
    } finally { setWorking(false); }
  };

  const revoke = async () => {
    const confirmed = await appDialog.confirm({
      title: `Revoke ${team.name}'s link?`,
      message: 'That team will not be able to open its interface until you issue a new link.',
      confirmLabel: 'Revoke link',
      tone: 'danger',
    });
    if (!confirmed) return;
    setWorking(true);
    try {
      const bundle = await sampling.revoke(gameId, team.id);
      onReload(bundle);
      onFlash(`${team.name}'s link revoked.`);
    } catch (failure: any) {
      onFlash(failure?.message || 'The link could not be revoked.');
    } finally { setWorking(false); }
  };

  const restore = async () => {
    setWorking(true);
    try {
      const result = await sampling.restore(gameId, team.id);
      onReload(result.bundle);
      onFlash(`New link issued for ${team.name}.`);
    } catch (failure: any) {
      onFlash(failure?.message || 'The link could not be restored.');
    } finally { setWorking(false); }
  };

  return (
    <div className={`sampling-link-row ${team.status === 'revoked' ? 'opacity-60' : ''}`} data-testid={`sampling-team-link-${team.id}`}>
      <div className="sampling-row">
        <span className="flex min-w-0 items-center gap-2">
          <span className="sampling-avatar">{team.position}</span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-black text-slate-900">{team.name}</span>
            <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {team.status === 'revoked' ? 'Link revoked' : `${team.drawCount} drawn`}
              {team.tokenHint ? ` · ${team.tokenHint}` : ''}
            </span>
          </span>
        </span>
        <span className="sampling-link-actions flex flex-wrap gap-1.5">
          {link ? (
            <>
              <button type="button" className="sampling-button" onClick={copy} data-testid={`sampling-copy-${team.id}`}>
                <Copy className="h-3.5 w-3.5" /> Copy
              </button>
              <button type="button" className="sampling-button" onClick={share} data-testid={`sampling-share-${team.id}`}>
                <Share2 className="h-3.5 w-3.5" /> Share
              </button>
            </>
          ) : null}
          <button type="button" className="sampling-button sampling-button--ghost" onClick={regenerate} disabled={working} data-testid={`sampling-regenerate-${team.id}`} title="Issue a new link for this team" aria-label={`Regenerate link for ${team.name}`}>
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          {team.status === 'revoked' ? (
            <button type="button" className="sampling-button" onClick={restore} disabled={working} data-testid={`sampling-restore-${team.id}`}>
              <Check className="h-3.5 w-3.5" /> Restore
            </button>
          ) : (
            <button type="button" className="sampling-button sampling-button--danger" onClick={revoke} disabled={working} data-testid={`sampling-revoke-${team.id}`} title="Revoke this team's link" aria-label={`Revoke link for ${team.name}`}>
              <ShieldOff className="h-3.5 w-3.5" />
            </button>
          )}
        </span>
      </div>
      {link ? (
        <p className="sampling-link-url mt-2">{link}</p>
      ) : (
        <p className="mt-2 text-[11px] font-bold text-amber-700">
          This link cannot be re-displayed. Issue a new one — the team's draws are never lost.
        </p>
      )}
    </div>
  );
};

const LinkDesk = ({ bundle, onFlash, onReload }: {
  bundle: OrganizerGameBundle;
  onFlash: (message: string) => void;
  onReload: (bundle?: OrganizerGameBundle) => void;
}) => {
  const copyAll = async () => {
    const text = bundle.teams
      .map((team) => `${team.name}: ${team.link || '(no link — issue a new one)'}`)
      .join('\n');
    const copied = await copyText(`${bundle.game.title}\n\n${text}`);
    onFlash(copied ? 'All team links copied.' : 'Copy failed — copy each link below.');
  };

  const shareAll = async () => {
    const text = bundle.teams.map((team) => `${team.name}: ${team.link || ''}`).join('\n');
    const result = await shareLink(bundle.game.title, text, bundle.teams[0]?.link || window.location.href);
    if (result === 'unsupported') onFlash('Sharing is not available here — use Copy all links instead.');
  };

  return (
    <section className="sampling-card" data-testid="sampling-link-desk">
      <div className="sampling-row">
        <div>
          <p className="text-sm font-black text-slate-900">Team links</p>
          <p className="text-[11px] font-semibold text-slate-500">
            Each link opens that team's own screen. Send them anywhere — they work on any network.
          </p>
          <p className="sampling-link-safety text-[11px] font-bold text-emerald-800">
            Treat each link like a private pass; share it only with that team.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className="sampling-button" onClick={copyAll} data-testid="sampling-copy-all">
            <Link2 className="h-3.5 w-3.5" /> Copy all
          </button>
          <button type="button" className="sampling-button sampling-button--ghost" onClick={shareAll}>
            <Share2 className="h-3.5 w-3.5" /> Share
          </button>
        </div>
      </div>
      <div className="mt-3 grid gap-2">
        {bundle.teams.map((team) => (
          <LinkRow key={team.id} team={team} gameId={bundle.game.id} onFlash={onFlash} onReload={onReload} />
        ))}
      </div>
    </section>
  );
};

// ---------------------------------------------------------------------------
// Game monitor
// ---------------------------------------------------------------------------

const claimTone = (status: ClaimStatus): string => (
  status === 'pending' ? 'pending'
    : status === 'claimed' ? 'claimed'
      : status === 'fulfilled' ? 'fulfilled'
        : status === 'disputed' ? 'disputed'
          : 'muted'
);

const AccessExpiryControl = ({ gameId, team, disabled, onFlash, onReload }: {
  gameId: number;
  team: SamplingTeamSummary;
  disabled: boolean;
  onFlash: (message: string) => void;
  onReload: (bundle: OrganizerGameBundle) => void;
}) => {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setValue(team.accessExpiresAt ? String(team.accessExpiresAt).slice(0, 10) : '');
  }, [team.accessExpiresAt]);

  const save = async (next: string) => {
    setBusy(true);
    try {
      const result = await sampling.setTeamAccessExpiry(gameId, team.id, next);
      onReload(result.bundle);
      onFlash(next ? `${team.name}'s link expires ${next}.` : `${team.name}'s link no longer expires.`);
    } catch (failure: any) {
      onFlash(failure?.message || 'The access expiry could not be saved.');
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-1.5 grid gap-1" data-testid={`sampling-access-control-${team.id}`}>
      {team.accessExpired ? (
        <p className="text-[10px] font-black uppercase tracking-wider text-rose-600" data-testid={`sampling-access-state-${team.id}`}>
          Link expired{team.accessExpiresAt ? ` · ${dateTime(team.accessExpiresAt)}` : ''} — issue a new link or clear the expiry
        </p>
      ) : team.accessExpiresAt ? (
        <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700" data-testid={`sampling-access-state-${team.id}`}>
          Link expires {dateTime(team.accessExpiresAt)}
        </p>
      ) : (
        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400" data-testid={`sampling-access-state-${team.id}`}>
          Link never expires
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="date"
          className="sampling-input sampling-input--date"
          value={value}
          disabled={disabled || busy}
          onChange={(event) => setValue(event.target.value)}
          data-testid={`sampling-access-date-${team.id}`}
          aria-label={`Access expiry for ${team.name}`}
        />
        <button type="button" className="sampling-button sampling-button--ghost" disabled={disabled || busy || !value}
          onClick={() => void save(value)} data-testid={`sampling-access-save-${team.id}`}>
          Save expiry
        </button>
        {team.accessExpiresAt && (
          <button type="button" className="sampling-button sampling-button--ghost" disabled={disabled || busy}
            onClick={() => void save('')} data-testid={`sampling-access-clear-${team.id}`}>
            Clear
          </button>
        )}
      </div>
    </div>
  );
};

/**
 * M16 — edit one team that already exists.
 *
 * Renaming is a label change, so it is safe while the game is in play: the id,
 * the link, the cursor, the draws and the participations do not move. The same
 * form carries the link's expiry, so "the name and the rest" is one save.
 */
const TeamEditControl = ({ gameId, team, disabled, onFlash, onReload }: {
  gameId: number;
  team: SamplingTeamSummary;
  disabled: boolean;
  onFlash: (message: string) => void;
  onReload: (bundle: OrganizerGameBundle) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(team.name);
  const [expiry, setExpiry] = useState(team.accessExpiresAt ? String(team.accessExpiresAt).slice(0, 10) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(team.name);
    setExpiry(team.accessExpiresAt ? String(team.accessExpiresAt).slice(0, 10) : '');
    setError(null);
  }, [open, team.name, team.accessExpiresAt]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const edit: { name?: string; accessExpiresAt?: string } = {};
      if (name.trim() !== team.name) edit.name = name;
      const currentExpiry = team.accessExpiresAt ? String(team.accessExpiresAt).slice(0, 10) : '';
      if (expiry !== currentExpiry) edit.accessExpiresAt = expiry;
      if (!edit.name && edit.accessExpiresAt === undefined) {
        setOpen(false);
        return;
      }
      const result = await sampling.updateTeam(gameId, team.id, edit);
      onReload(result.bundle);
      const renamed = result.changed.find((change) => change.previousName !== change.name);
      onFlash(renamed ? `Team renamed to “${renamed.name}”.` : `${team.name}’s link expiry updated.`);
      setOpen(false);
    } catch (failure: any) {
      setError(failure?.message || 'That change could not be saved.');
    } finally { setBusy(false); }
  };

  if (!open) {
    return (
      <button
        type="button"
        className="sampling-button sampling-button--ghost mt-1"
        disabled={disabled}
        onClick={() => setOpen(true)}
        data-testid={`sampling-team-edit-${team.id}`}
        aria-label={`Edit ${team.name}`}
      >
        <Pencil className="h-3 w-3" /> Edit team
      </button>
    );
  }

  return (
    <div className="mt-2 rounded-lg border border-emerald-100 bg-emerald-50/50 p-2" data-testid={`sampling-team-editor-${team.id}`}>
      <label className="block text-[10px] font-black uppercase tracking-wider text-emerald-800" htmlFor={`sampling-team-name-${team.id}`}>
        Team name
      </label>
      <input
        id={`sampling-team-name-${team.id}`}
        className="sampling-input mt-1 w-full"
        value={name}
        maxLength={40}
        disabled={busy}
        onChange={(event) => setName(event.target.value)}
        data-testid={`sampling-team-name-${team.id}`}
      />
      <label className="mt-2 block text-[10px] font-black uppercase tracking-wider text-emerald-800" htmlFor={`sampling-team-expiry-${team.id}`}>
        Link expiry (optional)
      </label>
      <input
        id={`sampling-team-expiry-${team.id}`}
        type="date"
        className="sampling-input sampling-input--date mt-1"
        value={expiry}
        disabled={busy}
        onChange={(event) => setExpiry(event.target.value)}
        data-testid={`sampling-team-expiry-${team.id}`}
      />
      {error && <p className="mt-1 text-[11px] font-bold text-rose-700" data-testid={`sampling-team-error-${team.id}`}>{error}</p>}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" className="sampling-button" disabled={busy} onClick={() => void save()} data-testid={`sampling-team-save-${team.id}`}>
          {busy ? 'Saving…' : 'Save team'}
        </button>
        <button type="button" className="sampling-button sampling-button--ghost" disabled={busy} onClick={() => setOpen(false)} data-testid={`sampling-team-cancel-${team.id}`}>
          Cancel
        </button>
      </div>
    </div>
  );
};

/**
 * M16 — edit the whole team list at once.
 *
 * The organiser fixes every name (and every link expiry) in one form and saves
 * once. The server validates the names together against the game's final state
 * and applies them in one transaction, so a bulk save either lands completely or
 * not at all — it can never leave two teams sharing a name.
 */
const TeamsEditor = ({ bundle, archived, onFlash, onReload }: {
  bundle: OrganizerGameBundle;
  archived?: boolean;
  onFlash: (message: string) => void;
  onReload: (bundle: OrganizerGameBundle) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Array<{ id: number; name: string; expiry: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = useCallback(() => {
    setRows(bundle.teams.map((team) => ({
      id: team.id,
      name: team.name,
      expiry: team.accessExpiresAt ? String(team.accessExpiresAt).slice(0, 10) : '',
    })));
    setError(null);
  }, [bundle.teams]);

  useEffect(() => { if (open) reset(); }, [open, reset]);

  const dirty = rows.filter((row) => {
    const team = bundle.teams.find((entry) => entry.id === row.id);
    if (!team) return false;
    const currentExpiry = team.accessExpiresAt ? String(team.accessExpiresAt).slice(0, 10) : '';
    return row.name !== team.name || row.expiry !== currentExpiry;
  });

  const save = async () => {
    if (!dirty.length) { setOpen(false); return; }
    setBusy(true);
    setError(null);
    try {
      const payload = dirty.map((row) => {
        const team = bundle.teams.find((entry) => entry.id === row.id) as SamplingTeamSummary;
        const currentExpiry = team.accessExpiresAt ? String(team.accessExpiresAt).slice(0, 10) : '';
        return {
          id: row.id,
          ...(row.name !== team.name ? { name: row.name } : {}),
          ...(row.expiry !== currentExpiry ? { accessExpiresAt: row.expiry } : {}),
        };
      });
      const result = await sampling.updateTeams(bundle.game.id, payload);
      onReload(result.bundle);
      onFlash(`${result.changed.length} team${result.changed.length === 1 ? '' : 's'} updated.`);
      setOpen(false);
    } catch (failure: any) {
      setError(failure?.message || 'Those changes could not be saved.');
    } finally { setBusy(false); }
  };

  return (
    <section className="sampling-card" data-testid="sampling-teams-editor">
      <div className="sampling-row">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-black text-slate-900">
            <Pencil className="h-3.5 w-3.5 text-emerald-700" /> Edit teams
          </p>
          <p className="text-[11px] font-semibold text-slate-500">
            Change the names of teams you already created — one at a time below, or the whole list at once. A rename
            keeps every team's link, its place in the turn order and every number it has drawn.
          </p>
        </div>
        <button
          type="button"
          className="sampling-button sampling-button--ghost"
          onClick={() => setOpen((current) => !current)}
          disabled={Boolean(archived)}
          data-testid="sampling-teams-edit-toggle"
        >
          {open ? <X className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}
          {open ? 'Close' : 'Edit all teams'}
        </button>
      </div>

      {open && (
        <div className="mt-3 grid gap-2" data-testid="sampling-teams-editor-form">
          {rows.map((row, index) => (
            <div key={row.id} className="grid gap-1.5 rounded-lg bg-slate-50 p-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <div className="min-w-0">
                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500" htmlFor={`sampling-bulk-name-${row.id}`}>
                  Team {index + 1}
                </label>
                <input
                  id={`sampling-bulk-name-${row.id}`}
                  className="sampling-input mt-1 w-full"
                  value={row.name}
                  maxLength={40}
                  disabled={busy}
                  onChange={(event) => setRows((current) => current.map((entry) => (
                    entry.id === row.id ? { ...entry, name: event.target.value } : entry
                  )))}
                  data-testid={`sampling-bulk-name-${row.id}`}
                />
              </div>
              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-500" htmlFor={`sampling-bulk-expiry-${row.id}`}>
                  Link expiry
                </label>
                <input
                  id={`sampling-bulk-expiry-${row.id}`}
                  type="date"
                  className="sampling-input sampling-input--date mt-1"
                  value={row.expiry}
                  disabled={busy}
                  onChange={(event) => setRows((current) => current.map((entry) => (
                    entry.id === row.id ? { ...entry, expiry: event.target.value } : entry
                  )))}
                  data-testid={`sampling-bulk-expiry-${row.id}`}
                />
              </div>
            </div>
          ))}
          {error && <p className="text-[11px] font-bold text-rose-700" data-testid="sampling-teams-error">{error}</p>}
          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className="sampling-button" disabled={busy || !dirty.length} onClick={() => void save()} data-testid="sampling-teams-save">
              <Save className="h-3.5 w-3.5" /> {busy ? 'Saving…' : `Save ${dirty.length || ''} change${dirty.length === 1 ? '' : 's'}`}
            </button>
            <button type="button" className="sampling-button sampling-button--ghost" disabled={busy || !dirty.length} onClick={reset} data-testid="sampling-teams-reset">
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </button>
            <span className="text-[11px] font-semibold text-slate-500">
              {dirty.length ? `${dirty.length} unsaved change${dirty.length === 1 ? '' : 's'}` : 'No changes yet.'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
};

const TeamProgress = ({ team, active, gameId, archived, onFlash, onReload }: {
  team: SamplingTeamSummary;
  active: boolean;
  gameId?: number;
  archived?: boolean;
  onFlash?: (message: string) => void;
  onReload?: (bundle: OrganizerGameBundle) => void;
}) => (
  <div className={`sampling-team-row ${active ? 'sampling-team-row--active' : ''} ${team.status === 'revoked' ? 'sampling-team-row--revoked' : ''}`}
    data-testid={`sampling-progress-${team.id}`}>
    <span className={`sampling-avatar ${active ? 'sampling-avatar--gold' : ''}`}>{active ? <Crown className="h-4 w-4" /> : initials(team.name)}</span>
    <div className="min-w-0 flex-1">
      <div className="sampling-row">
        <span className="truncate text-sm font-black text-slate-900">{team.name}</span>
        <span className="text-[11px] font-black text-emerald-700">{team.drawCount} drawn</span>
      </div>
      <div className="sampling-row">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400" data-testid={`sampling-spin-count-${team.id}`}>
          {team.spin?.maxSpins === null || team.spin?.maxSpins === undefined
            ? `${team.spin?.count ?? team.drawCount} spins`
            : `${team.spin?.count ?? 0} of ${team.spin.maxSpins} spins`}
        </span>
        {team.spin?.eligible && <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700">Can spin</span>}
        {team.spin?.exhausted && <span className="text-[10px] font-black uppercase tracking-wider text-amber-700">Out of spins</span>}
      </div>
      <div className="mt-1 flex flex-wrap gap-1">
        {team.numbers.length ? team.numbers.slice(-12).map((number) => (
          <span key={number} className={`sampling-chip ${active ? 'sampling-chip--gold' : ''}`}>{number}</span>
        )) : <span className="text-[11px] font-semibold text-slate-400">No numbers yet</span>}
      </div>
      <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
        {active ? 'Playing now' : team.lastDrawAt ? `Last draw ${dateTime(team.lastDrawAt)}` : 'Waiting'}
      </p>
      {gameId && onFlash && onReload && (
        <>
          <AccessExpiryControl
            gameId={gameId}
            team={team}
            disabled={Boolean(archived) || team.status === 'revoked'}
            onFlash={onFlash}
            onReload={onReload}
          />
          <TeamEditControl
            gameId={gameId}
            team={team}
            disabled={Boolean(archived)}
            onFlash={onFlash}
            onReload={onReload}
          />
        </>
      )}
    </div>
  </div>
);

const ClaimRow = ({ claim }: { claim: OrganizerClaimView }) => (
  <div className="flex items-start gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5" data-testid={`sampling-organizer-claim-${claim.id}`}
    data-status={claim.status}>
    <span className="sampling-chip sampling-chip--gold">{claim.number}</span>
    <span className="min-w-0 flex-1">
      <span className="block truncate text-xs font-black text-slate-900">{claim.title}</span>
      <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">
        {claim.teamName} · {claim.categoryLabel}
      </span>
      <span className="block text-[10px] font-semibold text-slate-400">
        {claim.status === 'pending' ? 'Awarded' : claim.status === 'claimed' ? 'Claimed' : claim.statusLabel} {dateTime(claim.claimedAt || claim.awardedAt)}
        {claim.expiresAt ? ` · collect by ${dateTime(claim.expiresAt)}` : ''}
        {claim.verificationRequired ? ' · verify in person' : ''}
      </span>
    </span>
    <span className={`sampling-claim-chip is-${claimTone(claim.status)}`} data-testid={`sampling-organizer-claim-chip-${claim.id}`}>
      {claim.expired && claim.status === 'pending' ? 'Lapsed' : claim.statusLabel.split(' —')[0]}
    </span>
  </div>
);

/**
 * The organizer's claim board (M3).
 *
 * It shows what was awarded and what each team has done about it. Fulfilment,
 * disputes, cancellation and expiry sweeps belong to the claims workspace (M4),
 * so this board reports state and says so rather than offering half a workflow.
 */
const ClaimsBoard = ({ claims }: {
  claims: { summary: ClaimsSummary; latest: OrganizerClaimView[] };
}) => {
  const summary = claims.summary;
  return (
    <section className="sampling-card mt-3" data-testid="sampling-claims-board">
      <div className="sampling-row">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-black text-slate-900">
            <Trophy className="h-3.5 w-3.5 text-amber-500" /> Claims
          </p>
          <p className="text-[11px] font-semibold text-slate-500" data-testid="sampling-claim-summary">
            {summary.total === 0
              ? 'Nothing awarded yet — a claim is created the moment a number with a reward is drawn.'
              : `${summary.total} awarded · ${summary.pending} waiting for the team · ${summary.byStatus.claimed} claimed · ${summary.byStatus.fulfilled} fulfilled`}
          </p>
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {(['pending', 'claimed', 'fulfilled', 'expired', 'disputed', 'cancelled'] as ClaimStatus[])
          .filter((status) => summary.byStatus[status] > 0)
          .map((status) => (
            <div key={status} className="rounded-lg bg-slate-50 px-2.5 py-1.5" data-testid={`sampling-claim-count-${status}`}>
              <span className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">{status}</span>
                <b className="text-sm font-black text-slate-900">{summary.byStatus[status]}</b>
              </span>
            </div>
          ))}
      </div>
      {claims.latest.length > 0 ? (
        <div className="mt-2 grid gap-1.5">
          {claims.latest.slice(0, 8).map((claim) => <ClaimRow key={claim.id} claim={claim} />)}
        </div>
      ) : null}
      <p className="mt-2 text-[10px] font-semibold text-slate-500" data-testid="sampling-claims-note">
        A claim records what a team won. Marking it fulfilled, disputing it, or letting it expire is done in the claims
        workspace, not by the draw itself.
      </p>
    </section>
  );
};

const GameView = ({ gameId, onBack, onOpenNew }: { gameId: number; onBack: () => void; onOpenNew: () => void }) => {
  const [bundle, setBundle] = useState<OrganizerGameBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);

  const flash = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4200);
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const next = await sampling.game(gameId);
      setBundle(next);
      setError(null);
    } catch (failure: any) {
      if (!quiet) setError(failure?.message || 'The game could not be loaded.');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [gameId]);

  useEffect(() => { void load(); }, [load]);

  // Live board: a slow poll keeps the organizer's screen true to the teams'
  // without touching the game state itself.
  const status = bundle?.game.status;
  useEffect(() => {
    if (!status || !['active', 'paused', 'draft'].includes(status)) return undefined;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void load(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [status, load]);

  const run = async (name: string, action: () => Promise<OrganizerGameBundle>, success: string) => {
    setBusy(name);
    try {
      const next = await action();
      setBundle(next);
      flash(success);
    } catch (failure: any) {
      flash(failure?.message || 'That action could not be completed.');
    } finally { setBusy(null); }
  };

  const skipTurn = async () => {
    if (!bundle) return;
    const team = bundle.game.currentTeamName || 'the current team';
    const confirmed = await appDialog.confirm({
      title: `Skip ${team}'s turn?`,
      message: 'The turn moves to the next team immediately. No number is drawn, and the skip is recorded in the game history.',
      confirmLabel: 'Skip this turn',
      tone: 'warning',
    });
    if (!confirmed) return;
    const reason = await appDialog.prompt({
      title: `Why is ${team} being skipped?`,
      message: 'This reason is kept in the audit record.',
      label: 'Reason',
      placeholder: 'Team is offline',
      requiredMessage: 'Give a reason — a skip is never silent.',
      confirmLabel: 'Skip turn',
    });
    if (reason === null) return;
    await run('skip', () => sampling.skip(bundle.game.id, bundle.game.turn, reason), `${team}'s turn was skipped and recorded.`);
  };

  const archiveGame = async () => {
    if (!bundle) return;
    const confirmed = await appDialog.confirm({
      title: 'Archive this game?',
      message: 'The results and the full history are kept exactly as they are, and the game moves to your archive. Nothing is deleted.',
      confirmLabel: 'Archive game',
    });
    if (!confirmed) return;
    await run('archive', () => sampling.archive(bundle.game.id), 'The game was archived with its results intact.');
  };

  const endGame = async () => {
    if (!bundle) return;
    const confirmed = await appDialog.confirm({
      title: 'End this game?',
      message: 'The game closes with the numbers drawn so far. Everything is kept for the record, and nothing can be un-ended.',
      confirmLabel: 'End the game',
      tone: 'danger',
    });
    if (!confirmed) return;
    await run('end', () => sampling.end(bundle.game.id), 'The game was ended and the results kept.');
  };

  const exportResults = async () => {
    if (!bundle) return;
    setBusy('export');
    try {
      const csv = await sampling.exportCsv(bundle.game.id);
      const safe = bundle.game.title.replace(/[^A-Za-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'sampling-game';
      downloadText(`${safe}-results.csv`, csv);
      flash('Results exported.');
    } catch (failure: any) {
      flash(failure?.message || 'The results could not be exported.');
    } finally { setBusy(null); }
  };

  const shareResults = async () => {
    if (!bundle) return;
    const lines = bundle.teams
      .map((team) => `${team.name}: ${team.numbers.join(', ') || 'no numbers'}`)
      .join('\n');
    const result = await shareLink(
      `${bundle.game.title} — results`,
      `${bundle.game.drawnCount} of ${bundle.game.totalNumbers} numbers drawn\n${lines}`,
      window.location.href,
    );
    if (result === 'unsupported') {
      const copied = await copyText(`${bundle.game.title}\n${lines}`);
      flash(copied ? 'Sharing is not available — the results are copied instead.' : 'Copy failed.');
    }
  };

  if (loading && !bundle) {
    return (
      <div className="sampling-card mt-4 text-sm font-semibold text-slate-500" data-testid="sampling-game-loading">
        Loading the game…
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="mt-4">
        <div className="sampling-card" data-testid="sampling-game-error">
          <p className="text-sm font-black text-slate-900">{error || 'That game could not be opened.'}</p>
          <button type="button" className="sampling-button mt-3" onClick={onBack}><ArrowLeft className="h-3.5 w-3.5" /> Back to Sampling</button>
        </div>
      </div>
    );
  }

  const game = bundle.game;
  const finished = game.status === 'completed' || game.status === 'ended';
  const archived = Boolean(game.archivedAt);
  const canSkip = game.status === 'active' && Boolean(game.currentTeamName);

  return (
    <div data-testid="sampling-game" data-status={game.status} data-game-id={game.id}
      data-lifecycle={game.lifecycle || game.status}>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="sampling-button sampling-button--ghost" onClick={onBack} data-testid="sampling-game-back">
          <ArrowLeft className="h-3.5 w-3.5" /> All games
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusPill status={game.status} label={game.statusLabel} />
          {game.status === 'draft' && (
            <button type="button" className="sampling-button sampling-button--primary" disabled={busy === 'start'}
              onClick={() => void run('start', () => sampling.start(game.id), 'The game has started. Team links are live.')}
              data-testid="sampling-start">
              <Play className="h-3.5 w-3.5" /> {busy === 'start' ? 'Starting…' : 'Start game'}
            </button>
          )}
          {game.status === 'active' && (
            <button type="button" className="sampling-button" disabled={busy === 'pause'}
              onClick={() => void run('pause', () => sampling.pause(game.id), 'Game paused — teams are told to hold tight.')}
              data-testid="sampling-pause">
              <Pause className="h-3.5 w-3.5" /> Pause
            </button>
          )}
          {game.status === 'paused' && (
            <button type="button" className="sampling-button sampling-button--primary" disabled={busy === 'resume'}
              onClick={() => void run('resume', () => sampling.resume(game.id), 'Game resumed.')}
              data-testid="sampling-resume">
              <Play className="h-3.5 w-3.5" /> Resume
            </button>
          )}
          {canSkip && (
            <button type="button" className="sampling-button sampling-button--gold" disabled={busy === 'skip'} onClick={skipTurn} data-testid="sampling-skip">
              <Flag className="h-3.5 w-3.5" /> Skip turn
            </button>
          )}
          {!finished && !archived && (
            <button type="button" className="sampling-button sampling-button--danger" disabled={busy === 'end'} onClick={endGame} data-testid="sampling-end">
              End game
            </button>
          )}
          {finished && !archived && (
            <button type="button" className="sampling-button" disabled={busy === 'archive'} onClick={archiveGame} data-testid="sampling-archive">
              {busy === 'archive' ? 'Archiving…' : 'Archive'}
            </button>
          )}
          <button type="button" className="sampling-button" disabled={busy === 'export'} onClick={exportResults} data-testid="sampling-export">
            <FileDown className="h-3.5 w-3.5" /> Export
          </button>
          <button type="button" className="sampling-button sampling-button--ghost" onClick={() => void load()} aria-label="Refresh this game" data-testid="sampling-game-refresh">
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <section className={`sampling-hero mt-3 ${finished ? 'sampling-hero--done' : ''}`}>
        <span className="sampling-kicker"><Dices className="h-3 w-3" /> {game.teamCount} team{game.teamCount === 1 ? '' : 's'} · 1–{game.totalNumbers}</span>
        <h1>{game.title}</h1>
        <p>{game.instructions || 'One number per turn, in order, until the pool is empty.'}</p>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl bg-white/10 px-3 py-2">
            <span className="block text-[9px] font-black uppercase tracking-widest text-emerald-100/80">Drawn</span>
            <strong className="block text-xl font-black text-white">{game.drawnCount}</strong>
          </div>
          <div className="rounded-xl bg-white/10 px-3 py-2">
            <span className="block text-[9px] font-black uppercase tracking-widest text-emerald-100/80">Remaining</span>
            <strong className="block text-xl font-black text-white">{game.remaining}</strong>
          </div>
          <div className="rounded-xl bg-white/10 px-3 py-2">
            <span className="block text-[9px] font-black uppercase tracking-widest text-emerald-100/80">Turn</span>
            <strong className="block text-xl font-black text-white" data-testid="sampling-turn">{game.status === 'draft' ? '—' : finished ? 'Final' : game.turnNumber}</strong>
          </div>
          <div className="rounded-xl bg-white/10 px-3 py-2">
            <span className="block text-[9px] font-black uppercase tracking-widest text-emerald-100/80">Up now</span>
            <strong className="block truncate text-base font-black text-amber-200" data-testid="sampling-up-now">
              {finished ? (game.status === 'completed' ? 'Complete' : 'Ended') : (game.currentTeamName || '—')}
            </strong>
          </div>
        </div>
        <div className="mt-3">
          <ProgressBar value={game.progress} label={`${game.drawnCount} of ${game.totalNumbers} numbers drawn`} />
        </div>
      </section>

      {toast && <div className="sampling-toast" role="status" data-testid="sampling-toast">{toast}</div>}

      {archived && (
        <p className="mt-3 rounded-xl bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700" data-testid="sampling-archived-note">
          Archived. This board is a historical record — its numbers, consignments and history can no longer change.
        </p>
      )}

      <section className="sampling-card mt-3" data-testid="sampling-consignment-entry">
        <div className="sampling-row">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-black text-slate-900">
              <Sparkles className="h-3.5 w-3.5 text-amber-500" /> Consignments
            </p>
            <p className="text-[11px] font-semibold text-slate-500" data-testid="sampling-consignment-summary">
              {bundle.consignments
                ? `${bundle.consignments.coverage.assigned} of ${bundle.consignments.coverage.total} numbers have a purpose${bundle.consignments.coverage.required ? ' · every number is required' : ''}`
                : 'Attach rewards, tasks and questions to numbers.'}
            </p>
            {bundle.consignments?.locked && (
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-700">Locked — the game has started</p>
            )}
          </div>
          <button type="button" className="sampling-button sampling-button--gold"
            onClick={() => goToSampling({ page: 'game', id: game.id, view: 'consignments' })}
            data-testid="sampling-open-consignments">
            <Sparkles className="h-3.5 w-3.5" /> {game.status === 'draft' ? 'Assign consignments' : 'View consignments'}
          </button>
        </div>
      </section>

      <section className="sampling-card mt-3" data-testid="sampling-splash-entry">
        <div className="sampling-row">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-black text-slate-900">
              <Megaphone className="h-3.5 w-3.5 text-emerald-500" /> Splash
            </p>
            <p className="text-[11px] font-semibold text-slate-500" data-testid="sampling-splash-summary">
              The introduction and announcements every team, guest and member sees.
            </p>
          </div>
          <button type="button" className="sampling-button"
            onClick={() => goToSampling({ page: 'game', id: game.id, view: 'splash' })}
            data-testid="sampling-open-splash">
            <Megaphone className="h-3.5 w-3.5" /> Open Splash Studio
          </button>
        </div>
      </section>

      {bundle.claims && <ClaimsBoard claims={bundle.claims} />}

      {game.status === 'draft' && (
        <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800" data-testid="sampling-draft-note">
          Ready. Share the links below, then press Start game — the first team can draw the moment you do.
        </p>
      )}
      {game.status === 'paused' && (
        <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">
          Paused. Teams see “hold tight”; no draws are accepted until you resume.
        </p>
      )}

      {finished && (
        <section className="sampling-complete mt-3" data-testid="sampling-complete">
          <span className="sampling-kicker bg-white/40 text-amber-900"><Trophy className="h-3 w-3" /> {game.status === 'completed' ? 'Game completed' : 'Game ended early'}</span>
          <h2>GAME COMPLETED!</h2>
          <p>
            {game.drawnCount} of {game.totalNumbers} numbers drawn by {game.teamCount} team{game.teamCount === 1 ? '' : 's'}
            {game.completedAt ? ` · ${dateTime(game.completedAt)}` : game.endedAt ? ` · ended ${dateTime(game.endedAt)}` : ''}
          </p>
          <div className="mt-3 grid gap-1.5 text-left">
            {[...bundle.teams].sort((a, b) => b.drawCount - a.drawCount).map((team) => (
              <div key={team.id} className="rounded-lg bg-white/55 px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-amber-950">{team.name}</span>
                  <span className="text-xs font-black text-amber-900">{team.drawCount} number{team.drawCount === 1 ? '' : 's'}</span>
                </div>
                {team.numbers.length > 0 && (
                  <p className="mt-0.5 text-[11px] font-semibold text-amber-900/80">{team.numbers.join(', ')}</p>
                )}
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button type="button" className="sampling-button bg-white/80 text-amber-900" onClick={exportResults} disabled={busy === 'export'}>
              <FileDown className="h-3.5 w-3.5" /> Export results
            </button>
            <button type="button" className="sampling-button bg-white/80 text-amber-900" onClick={shareResults}>
              <Share2 className="h-3.5 w-3.5" /> Share results
            </button>
            <button type="button" className="sampling-button bg-amber-900 text-amber-50" onClick={onOpenNew}>
              <Plus className="h-3.5 w-3.5" /> New game
            </button>
          </div>
        </section>
      )}

      <div className="sampling-section-title"><Users className="h-3.5 w-3.5" /> Team progress</div>
      <TeamsEditor bundle={bundle} archived={archived} onFlash={flash} onReload={setBundle} />
      <div className="sampling-grid sampling-grid--two">
        <div className="grid gap-2">
          {bundle.teams.map((team) => (
            <TeamProgress
              key={team.id}
              team={team}
              active={!finished && team.id === game.currentTeamId}
              gameId={game.id}
              archived={archived}
              onFlash={flash}
              onReload={setBundle}
            />
          ))}
        </div>
        <div className="sampling-card">
          <div className="sampling-row">
            <p className="text-sm font-black text-slate-900">Latest numbers</p>
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">{bundle.draws.length} so far</span>
          </div>
          {bundle.draws.length ? (
            <div className="mt-2 grid gap-1.5">
              {[...bundle.draws].reverse().slice(0, 10).map((draw) => (
                <div key={`${draw.turn}-${draw.number}`} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5">
                  <span className="truncate text-xs font-bold text-slate-700">{draw.teamName}</span>
                  <span className="flex items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">turn {draw.turn}</span>
                    <span className="sampling-chip sampling-chip--gold">{draw.number}</span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-xs font-semibold text-slate-500">No numbers drawn yet.</p>
          )}
        </div>
      </div>

      <div className="sampling-section-title"><Gauge className="h-3.5 w-3.5" /> Flexible team spinning</div>
      <SamplingSpinPanel
        bundle={bundle}
        onFlash={flash}
        onReload={(next) => { if (next) setBundle(next); else void load(true); }}
      />

      <div className="sampling-section-title"><Users className="h-3.5 w-3.5" /> Sharing &amp; participants</div>
      <section className="sampling-card" data-testid="sampling-sharing-entry">
        <SamplingSharing gameId={game.id} onFlash={flash} />
      </section>

      <div className="sampling-section-title"><Link2 className="h-3.5 w-3.5" /> Team links</div>
      <LinkDesk bundle={bundle} onFlash={flash} onReload={(next) => { if (next) setBundle(next); else void load(true); }} />

      <div className="sampling-section-title"><Sparkles className="h-3.5 w-3.5" /> Game history</div>
      <section className="sampling-card" data-testid="sampling-history">
        {bundle.events.length ? bundle.events.slice(0, 40).map((event) => (
          <div key={event.id} className="sampling-event">
            <span className="min-w-0 flex-1">
              <strong>{event.action.replace(/_/g, ' ')}</strong>
              <span> · {event.actor}</span>
              {typeof event.detail?.reason === 'string' && event.detail.reason ? <span> · “{String(event.detail.reason)}”</span> : null}
              {typeof event.detail?.teamName === 'string' && event.detail.teamName ? <span> · {String(event.detail.teamName)}</span> : null}
            </span>
            <span className="shrink-0 text-slate-400">{dateTime(event.at)}</span>
          </div>
        )) : <p className="text-xs font-semibold text-slate-500">Nothing has happened yet.</p>}
      </section>
    </div>
  );
};

// ---------------------------------------------------------------------------
// The workspace
// ---------------------------------------------------------------------------

export const SamplingWorkspace = ({ route, onExit }: {
  route: { page: 'home' } | { page: 'game'; id: number; view?: 'monitor' | 'consignments' | 'splash' };
  onExit: () => void;
}) => {
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [signedOut, setSignedOut] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const next = await sampling.workspace();
      setData(next);
      setError(null);
      setSignedOut(false);
    } catch (failure: any) {
      if (failure?.status === 401) setSignedOut(true);
      else setError(failure?.message || 'Sampling could not be loaded.');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void loadWorkspace(); }, [loadWorkspace]);

  // Returning to the workspace (or to a game) refreshes the list behind it.
  useEffect(() => {
    if (route.page === 'game') setSettingUp(false);
  }, [route]);

  const openGame = useCallback((id: number) => { goToSampling({ page: 'game', id }); }, []);

  const header = (
    <SamplingHeader organizer={data?.organizer} onExit={onExit} right={
      <button type="button" className="sampling-button" onClick={() => void loadWorkspace()} aria-label="Refresh the game list">
        <RefreshCw className="h-3.5 w-3.5" />
      </button>
    } />
  );

  if (signedOut) {
    return (
      <div className="sampling-shell" data-testid="sampling-workspace">
        {header}
        <main className="sampling-main">
          <div className="sampling-card" data-testid="sampling-signin">
            <p className="text-sm font-black text-slate-900">Sampling is for organizers.</p>
            <p className="mt-1 text-xs font-semibold text-slate-500">
              Open Class &amp; Groups and sign in, then press Sampling again. Teams do not need an account — their link is enough.
            </p>
            <button type="button" className="sampling-button sampling-button--primary mt-3" onClick={onExit}>
              <ArrowLeft className="h-3.5 w-3.5" /> Go to Class &amp; Groups
            </button>
          </div>
        </main>
      </div>
    );
  }

  if (settingUp) {
    return (
      <div className="sampling-shell" data-testid="sampling-workspace">
        {header}
        <main className="sampling-main">
          <SamplingSetup
            onCancel={() => setSettingUp(false)}
            onCreated={(bundle) => {
              setSettingUp(false);
              void loadWorkspace();
              goToSampling({ page: 'game', id: bundle.game.id });
            }}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="sampling-shell" data-testid="sampling-workspace">
      {header}
      <main className="sampling-main">
        {route.page === 'game' ? (
          route.view === 'splash' ? (
            <SplashStudio
              gameId={route.id}
              onBack={() => goToSampling({ page: 'game', id: route.id })}
            />
          ) : route.view === 'consignments' ? (
            <SamplingConsignments
              gameId={route.id}
              onBack={() => goToSampling({ page: 'game', id: route.id })}
              onOpenMonitor={() => goToSampling({ page: 'game', id: route.id })}
            />
          ) : (
            <GameView
              gameId={route.id}
              onBack={() => goToSampling({ page: 'home' })}
              onOpenNew={() => { goToSampling({ page: 'home' }); setSettingUp(true); }}
            />
          )
        ) : (
          <HomeView
            data={data}
            loading={loading}
            error={error}
            onCreate={() => setSettingUp(true)}
            onOpen={openGame}
            onRetry={() => void loadWorkspace()}
          />
        )}
      </main>
    </div>
  );
};

export default SamplingWorkspace;
