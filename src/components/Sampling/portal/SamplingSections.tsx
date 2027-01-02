import { useMemo, useState } from 'react';
import {
  ArrowRight, Check, Copy, Dices, ExternalLink, Filter, KeyRound, Link2, ListChecks, Loader2, Plus, RefreshCw,
  Search, Settings2, Sparkles, Ticket, Trophy, Users,
} from 'lucide-react';
import {
  sampling, SamplingError,
  type DiscoveredGame, type GameCodeLookup, type JoinOutcome, type MyParticipation,
  type OwnedGameSummary, type SamplingWorkspace,
} from '../../../lib/sampling';
import {
  Callout, EmptyState, FilterChips, SectionCard, StatusPill, formatWhen, ghostButton, inputClass,
  primaryButton, secondaryButton,
} from './PortalKit';

/**
 * M15 — the member-facing SAMPLING sections that sit beside the landing page.
 *
 * Every list, count and label here is produced from a server response. Nothing
 * is estimated in the browser, and no management control is offered on a game
 * this member does not own — the buttons simply do not exist for participants,
 * which is the front-end half of a rule the server already enforces.
 */

export type SamplingSection = 'overview' | 'games' | 'discover' | 'join' | 'invitations' | 'activity';

export interface SectionProps {
  workspace: SamplingWorkspace | null;
  discover: { games: DiscoveredGame[]; participations: MyParticipation[] } | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenSection: (section: SamplingSection) => void;
  onOpenGame: (id: number) => void;
  onOpenInvitation: (token: string) => void;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const asError = (failure: unknown): string =>
  failure instanceof SamplingError || failure instanceof Error
    ? failure.message
    : 'That action could not be completed. Try again.';

const copyText = async (value: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch { /* clipboard blocked — the value is on screen anyway */ }
  return false;
};

const CopyButton = ({
  value,
  label,
  testId,
  onCopied,
}: {
  value: string;
  label: string;
  testId?: string;
  onCopied: (ok: boolean) => void;
}) => (
  <button
    type="button"
    className={ghostButton}
    data-testid={testId}
    onClick={async () => onCopied(await copyText(value))}
  >
    <Copy className="h-3.5 w-3.5" aria-hidden="true" /> {label}
  </button>
);

// ---------------------------------------------------------------------------
// My games
// ---------------------------------------------------------------------------

type GameFilter = 'all' | 'created' | 'participating' | 'active' | 'completed' | 'drafts';

interface PortalGameRow {
  key: string;
  id: number;
  title: string;
  status: string;
  statusLabel: string;
  mode: 'competitive' | 'fair_selection' | null;
  organizerLabel: string;
  participants: number | null;
  drawnCount: number;
  totalNumbers: number;
  teamCount: number | null;
  lastActivity: string | null;
  isOwner: boolean;
  code?: string;
  teamName?: string | null;
  participantStatus?: string;
  participantStatusLabel?: string;
  joinedAt?: string | null;
}

const ownedRow = (game: OwnedGameSummary): PortalGameRow => ({
  key: `owned-${game.id}`,
  id: game.id,
  title: game.title,
  status: game.status,
  statusLabel: game.statusLabel,
  mode: game.gameMode ?? null,
  organizerLabel: game.organizer || 'You',
  participants: typeof game.participants === 'number' ? game.participants : null,
  drawnCount: game.drawnCount,
  totalNumbers: game.totalNumbers,
  teamCount: game.teamCount,
  lastActivity: game.updatedAt || game.createdAt || null,
  isOwner: true,
  code: game.code,
});

const joinedRow = (entry: MyParticipation): PortalGameRow => ({
  key: `joined-${entry.game.id}`,
  id: entry.game.id,
  title: entry.game.title,
  status: entry.game.status,
  statusLabel: entry.participant.statusLabel,
  mode: null,
  organizerLabel: entry.game.organizerLabel,
  participants: null,
  drawnCount: entry.game.drawnCount,
  totalNumbers: entry.game.totalNumbers,
  teamCount: null,
  lastActivity: entry.participant.joinedAt ?? null,
  isOwner: false,
  teamName: entry.participant.teamName,
  participantStatus: entry.participant.status,
  participantStatusLabel: entry.participant.statusLabel,
  joinedAt: entry.participant.joinedAt,
});

const MODE_LABEL: Record<string, string> = {
  competitive: 'Competitive',
  fair_selection: 'Fair selection',
};

const modeChip = (mode: PortalGameRow['mode']) =>
  mode && MODE_LABEL[mode] ? (
    <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-violet-700 ring-1 ring-inset ring-violet-100">
      {MODE_LABEL[mode]}
    </span>
  ) : null;

export const MyGamesSection = ({
  workspace,
  loading,
  onRefresh,
  onOpenSection,
  onOpenGame,
  notify,
}: SectionProps) => {
  const [filter, setFilter] = useState<GameFilter>('all');
  const [expanded, setExpanded] = useState<string | null>(null);

  const owned = workspace?.myGames || [];
  const joined = workspace?.joined || [];

  const rows = useMemo(() => {
    const ownedIds = new Set(owned.map((game) => Number(game.id)));
    return [
      ...owned.map(ownedRow),
      // A game this member organises and also takes part in is one row, not two.
      ...joined.filter((entry) => !ownedIds.has(Number(entry.game.id))).map(joinedRow),
    ].sort((a, b) => String(b.lastActivity || '').localeCompare(String(a.lastActivity || '')));
  }, [joined, owned]);

  const matches = (row: PortalGameRow): boolean => {
    switch (filter) {
      case 'created': return row.isOwner;
      case 'participating': return !row.isOwner;
      case 'active': return ['draft', 'active', 'paused'].includes(row.status);
      case 'completed': return ['completed', 'ended'].includes(row.status);
      case 'drafts': return row.status === 'draft';
      default: return true;
    }
  };

  const visible = rows.filter(matches);
  const countOf = (id: GameFilter) =>
    rows.filter((row) => {
      switch (id) {
        case 'created': return row.isOwner;
        case 'participating': return !row.isOwner;
        case 'active': return ['draft', 'active', 'paused'].includes(row.status);
        case 'completed': return ['completed', 'ended'].includes(row.status);
        case 'drafts': return row.status === 'draft';
        default: return true;
      }
    }).length;

  return (
    <SectionCard
      title="My games"
      subtitle="Everything you have created, and every game you are taking part in. A game you own is managed here; a game you joined shows your own record only."
      icon={ListChecks}
      testId="sampling-mygames"
      action={
        <div className="flex items-center gap-2">
          <button type="button" className={ghostButton} onClick={onRefresh} data-testid="sampling-mygames-refresh">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
          </button>
          <button type="button" className={secondaryButton} onClick={() => onOpenSection('discover')}>
            <Search className="h-4 w-4" aria-hidden="true" /> Discover
          </button>
        </div>
      }
    >
      <FilterChips<GameFilter>
        label="Filter my games"
        testId="sampling-mygames-filter"
        value={filter}
        onChange={setFilter}
        options={[
          { id: 'all', label: 'All', count: countOf('all') },
          { id: 'created', label: 'Created by me', count: countOf('created') },
          { id: 'participating', label: 'Participating', count: countOf('participating') },
          { id: 'active', label: 'Active', count: countOf('active') },
          { id: 'completed', label: 'Completed', count: countOf('completed') },
          { id: 'drafts', label: 'Drafts', count: countOf('drafts') },
        ]}
      />

      {loading && !rows.length && (
        <ul className="mt-4 space-y-2" aria-hidden="true">
          {[0, 1, 2].map((key) => (
            <li key={key} className="h-20 animate-pulse rounded-2xl bg-slate-100" />
          ))}
        </ul>
      )}

      {!loading && !visible.length && (
        <div className="mt-4">
          <EmptyState
            icon={Filter}
            title={rows.length ? 'No games in this filter' : 'No games yet'}
            text={rows.length
              ? 'Nothing matches this filter right now. Choose another filter, or clear it to see every game.'
              : 'Create a game to draw numbers across teams, or discover a game another member has opened up.'}
            action={rows.length ? 'Show all games' : 'Create a game'}
            onAction={() => (rows.length ? setFilter('all') : onOpenSection('overview'))}
            testId="sampling-mygames-empty"
          />
        </div>
      )}

      {!!visible.length && (
        <ul className="mt-4 space-y-2.5" data-testid="sampling-mygames-list">
          {visible.map((row) => {
            const isExpanded = expanded === row.key;
            return (
              <li
                key={row.key}
                className="rounded-2xl border border-slate-100 bg-white px-4 py-3.5 transition hover:border-emerald-200 hover:shadow-sm"
                data-testid={`sampling-game-${row.id}`}
                data-ownership={row.isOwner ? 'owner' : 'participant'}
                data-status={row.status}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="truncate text-sm font-black text-slate-900">{row.title}</h4>
                      <StatusPill status={row.status} label={row.statusLabel} />
                      {modeChip(row.mode)}
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${
                        row.isOwner
                          ? 'bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-100'
                          : 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200'
                      }`}>
                        {row.isOwner ? 'Organiser' : 'Participant'}
                      </span>
                    </div>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <span>{row.organizerLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>{row.drawnCount}/{row.totalNumbers} numbers drawn</span>
                      {typeof row.participants === 'number' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{row.participants} participant{row.participants === 1 ? '' : 's'}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>Last activity {formatWhen(row.lastActivity)}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {row.isOwner ? (
                      <>
                        <button
                          type="button"
                          className={primaryButton}
                          onClick={() => onOpenGame(row.id)}
                          data-testid={`sampling-game-open-${row.id}`}
                        >
                          {row.status === 'draft'
                            ? (<><Settings2 className="h-4 w-4" aria-hidden="true" /> Continue setup</>)
                            : ['completed', 'ended'].includes(row.status)
                              ? (<><Trophy className="h-4 w-4" aria-hidden="true" /> View results</>)
                              : (<><ArrowRight className="h-4 w-4" aria-hidden="true" /> Manage game</>)}
                        </button>
                        {row.code && (
                          <CopyButton
                            value={row.code}
                            label="Code"
                            testId={`sampling-game-code-${row.id}`}
                            onCopied={(ok) => notify(ok ? `Game code ${row.code} copied.` : `Game code: ${row.code}`, ok ? 'success' : 'info')}
                          />
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        className={secondaryButton}
                        onClick={() => setExpanded(isExpanded ? null : row.key)}
                        aria-expanded={isExpanded}
                        data-testid={`sampling-game-record-${row.id}`}
                      >
                        <Users className="h-4 w-4" aria-hidden="true" /> {isExpanded ? 'Hide record' : 'Your record'}
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && !row.isOwner && (
                  <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-3" data-testid={`sampling-game-record-panel-${row.id}`}>
                    <dl className="grid grid-cols-2 gap-3 text-[11px] sm:grid-cols-4">
                      <div>
                        <dt className="font-black uppercase tracking-wider text-slate-400">Team</dt>
                        <dd className="mt-0.5 font-bold text-slate-800">{row.teamName || 'Not placed yet'}</dd>
                      </div>
                      <div>
                        <dt className="font-black uppercase tracking-wider text-slate-400">Your status</dt>
                        <dd className="mt-0.5 font-bold text-slate-800">{row.participantStatusLabel || '—'}</dd>
                      </div>
                      <div>
                        <dt className="font-black uppercase tracking-wider text-slate-400">Joined</dt>
                        <dd className="mt-0.5 font-bold text-slate-800">{formatWhen(row.joinedAt)}</dd>
                      </div>
                      <div>
                        <dt className="font-black uppercase tracking-wider text-slate-400">Progress</dt>
                        <dd className="mt-0.5 font-bold text-slate-800">{row.drawnCount}/{row.totalNumbers} drawn</dd>
                      </div>
                    </dl>
                    <p className="mt-2 text-[11px] font-semibold leading-5 text-slate-500">
                      Your organiser holds the live game. Play happens on the team link they sent you — nothing here can
                      spin, draw or change a team.
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
};

// ---------------------------------------------------------------------------
// Discover
// ---------------------------------------------------------------------------

type ModeFilter = 'all' | 'competitive' | 'fair_selection';
type AccessFilter = 'all' | 'open' | 'approval';

export const DiscoverSection = ({ discover, loading, onRefresh, notify, onOpenSection }: SectionProps) => {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<ModeFilter>('all');
  const [access, setAccess] = useState<AccessFilter>('all');
  const [joining, setJoining] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<{ game: DiscoveredGame; result: JoinOutcome } | null>(null);

  const games = discover?.games || [];
  const needle = query.trim().toLowerCase();
  const visible = games.filter((game) => {
    if (needle) {
      const haystack = `${game.title} ${game.organizerLabel} ${game.instructions || ''}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    if (mode !== 'all' && (game.gameMode || 'competitive') !== mode) return false;
    if (access === 'open' && game.requiresApproval) return false;
    if (access === 'approval' && !game.requiresApproval) return false;
    return true;
  });

  const join = async (game: DiscoveredGame) => {
    setJoining(game.id);
    setOutcome(null);
    try {
      const result = await sampling.joinGame(game.id, {});
      setOutcome({ game, result });
      notify(
        result.approvalRequired
          ? `Request sent to ${game.organizerLabel}. You are in the queue for ${game.title}.`
          : `You joined ${game.title}.`,
        'success',
      );
      await Promise.resolve(onRefresh());
    } catch (failure) {
      notify(asError(failure), 'error');
    } finally {
      setJoining(null);
    }
  };

  return (
    <SectionCard
      title="Discover games"
      subtitle="Games their organisers deliberately opened to members. A private game never appears here — an invitation link is the only way into one."
      icon={Search}
      testId="sampling-discover"
      action={
        <button type="button" className={ghostButton} onClick={onRefresh} data-testid="sampling-discover-refresh">
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh
        </button>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <input
            className={`${inputClass} pl-9`}
            placeholder="Search by game, organiser or instructions"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search discoverable games"
            data-testid="sampling-discover-search"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterChips<ModeFilter>
            label="Filter by game mode"
            testId="sampling-discover-mode"
            value={mode}
            onChange={setMode}
            options={[
              { id: 'all', label: 'All modes' },
              { id: 'competitive', label: 'Competitive' },
              { id: 'fair_selection', label: 'Fair selection' },
            ]}
          />
          <span className="hidden h-5 w-px bg-slate-200 sm:block" aria-hidden="true" />
          <FilterChips<AccessFilter>
            label="Filter by access"
            testId="sampling-discover-access"
            value={access}
            onChange={setAccess}
            options={[
              { id: 'all', label: 'Any access' },
              { id: 'open', label: 'Join instantly' },
              { id: 'approval', label: 'Needs approval' },
            ]}
          />
        </div>
      </div>

      {outcome && (
        <div className="mt-4">
          <Callout tone="success" testId="sampling-discover-joined">
            <p className="font-black">
              {outcome.result.approvalRequired ? 'Request sent' : "You're in"} — {outcome.game.title}
            </p>
            <p className="mt-1">
              {outcome.result.team
                ? `Your team is ${outcome.result.team.name}.`
                : outcome.result.approvalRequired
                  ? 'An organiser approves participants before they are placed in a team.'
                  : 'You are on the participant list.'}
            </p>
            <p className="mt-1 text-[11.5px] font-semibold">
              Keep this private link — it opens your own record and is shown to you once:
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <code className="max-w-full overflow-x-auto rounded-lg bg-white/70 px-2 py-1 text-[11px] font-bold text-emerald-900">
                {outcome.result.participantLink}
              </code>
              <CopyButton
                value={outcome.result.participantLink}
                label="Copy link"
                testId="sampling-discover-copy-link"
                onCopied={(ok) => notify(ok ? 'Participant link copied.' : 'Select the link above to copy it.', ok ? 'success' : 'info')}
              />
            </div>
          </Callout>
        </div>
      )}

      {loading && !games.length && (
        <ul className="mt-4 grid gap-2.5 sm:grid-cols-2" aria-hidden="true">
          {[0, 1, 2, 3].map((key) => <li key={key} className="h-28 animate-pulse rounded-2xl bg-slate-100" />)}
        </ul>
      )}

      {!loading && !visible.length && (
        <div className="mt-4">
          <EmptyState
            icon={Dices}
            title={games.length ? 'No games match that search' : 'Nothing is open to discovery'}
            text={games.length
              ? 'Try a different word, or clear the filters to see every game that is open right now.'
              : 'Games appear here only when an organiser opens one up. If you were sent an invitation link, open it in Join a game — you do not need discovery.'}
            action={games.length ? 'Clear filters' : 'Open an invitation'}
            onAction={() => {
              if (!games.length) { onOpenSection('join'); return; }
              setQuery(''); setMode('all'); setAccess('all');
            }}
            testId="sampling-discover-empty"
          />
        </div>
      )}

      {!!visible.length && (
        <ul className="mt-4 grid gap-2.5 sm:grid-cols-2" data-testid="sampling-discover-list">
          {visible.map((game) => {
            const joined = Boolean(game.joinedStatus);
            return (
              <li
                key={game.id}
                className="flex flex-col rounded-2xl border border-slate-100 bg-white p-4 transition hover:border-emerald-200 hover:shadow-sm"
                data-testid={`sampling-discover-${game.id}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="min-w-0 truncate text-sm font-black text-slate-900">{game.title}</h4>
                  <StatusPill status={game.status} label={game.status} />
                </div>
                <p className="mt-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {game.organizerLabel} · {game.teamCount} team{game.teamCount === 1 ? '' : 's'} · {game.totalNumbers} numbers
                </p>
                {game.instructions && (
                  <p className="mt-2 line-clamp-2 text-[12px] font-semibold leading-5 text-slate-600">{game.instructions}</p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {modeChip((game.gameMode || 'competitive') as PortalGameRow['mode'])}
                  <span className="rounded-full bg-slate-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-slate-600 ring-1 ring-inset ring-slate-200">
                    {game.requiresApproval ? 'Approval needed' : 'Join instantly'}
                  </span>
                  {game.seatsLeft !== null && (
                    <span className="rounded-full bg-slate-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-slate-600 ring-1 ring-inset ring-slate-200">
                      {game.seatsLeft} place{game.seatsLeft === 1 ? '' : 's'} left
                    </span>
                  )}
                  {game.registrationClosesAt && (
                    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-amber-800 ring-1 ring-inset ring-amber-100">
                      Closes {formatWhen(game.registrationClosesAt)}
                    </span>
                  )}
                </div>
                <div className="mt-3 flex items-center justify-end">
                  {joined ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-[11px] font-black uppercase tracking-wider text-emerald-800 ring-1 ring-inset ring-emerald-100">
                      <Check className="h-3.5 w-3.5" aria-hidden="true" /> {game.joinedStatus === 'pending' ? 'Awaiting approval' : 'Joined'}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={primaryButton}
                      disabled={joining !== null}
                      onClick={() => void join(game)}
                      data-testid={`sampling-discover-join-${game.id}`}
                    >
                      {joining === game.id
                        ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        : <Plus className="h-4 w-4" aria-hidden="true" />}
                      {joining === game.id ? 'Joining…' : game.requiresApproval ? 'Request to join' : 'Join game'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
};

// ---------------------------------------------------------------------------
// Join a game — a code, or an invitation link
// ---------------------------------------------------------------------------

/** What a pasted invitation link or bare token should become. */
export const invitationTokenFrom = (value: string): string => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const fromHash = raw.split('#sampling/join/')[1];
  if (fromHash) return fromHash.split(/[/?#]/)[0].trim();
  if (raw.includes('/')) {
    const parts = raw.split('/').filter(Boolean);
    return (parts[parts.length - 1] || '').split(/[?#]/)[0].trim();
  }
  return raw;
};

export const JoinSection = ({
  onOpenInvitation, onOpenSection, onRefresh, notify,
}: SectionProps) => {
  const [code, setCode] = useState('');
  const [resolving, setResolving] = useState(false);
  const [lookup, setLookup] = useState<GameCodeLookup | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [joined, setJoined] = useState<JoinOutcome | null>(null);
  const [inviteLink, setInviteLink] = useState('');

  const resolve = async (event: React.FormEvent) => {
    event.preventDefault();
    const value = code.trim();
    if (!value || resolving) return;
    setResolving(true);
    setLookup(null);
    setCodeError(null);
    setJoined(null);
    try {
      setLookup(await sampling.resolveCode(value));
    } catch (failure) {
      setCodeError(asError(failure));
    } finally {
      setResolving(false);
    }
  };

  const join = async () => {
    if (!lookup || joining) return;
    setJoining(true);
    try {
      const result = await sampling.joinGame(lookup.game.id, {});
      setJoined(result);
      notify(result.approvalRequired ? 'Request sent. An organiser will review it.' : `You joined ${lookup.game.title}.`, 'success');
      await Promise.resolve(onRefresh());
    } catch (failure) {
      notify(asError(failure), 'error');
    } finally {
      setJoining(false);
    }
  };

  const openInvitation = () => {
    const token = invitationTokenFrom(inviteLink);
    if (!token) {
      notify('Paste the invitation link the organiser sent you.', 'error');
      return;
    }
    onOpenInvitation(token);
  };

  return (
    <div className="space-y-4">
      <SectionCard
        title="Join with a game code"
        subtitle="A code is the short value an organiser reads out or pastes. It only opens games that are already open to discovery — a code can never unlock a private game."
        icon={KeyRound}
        testId="sampling-join-code"
      >
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={resolve}>
          <input
            className={inputClass}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="e.g. 8f2c41d9b7 or 12"
            aria-label="Game code"
            data-testid="sampling-join-code-input"
          />
          <button type="submit" className={`${primaryButton} shrink-0`} disabled={resolving} data-testid="sampling-join-code-submit">
            {resolving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
            {resolving ? 'Looking…' : 'Find game'}
          </button>
        </form>

        {codeError && (
          <div className="mt-3">
            <Callout tone="error" testId="sampling-join-code-error">{codeError}</Callout>
          </div>
        )}

        {lookup && (
          <div className="mt-3 rounded-2xl border border-emerald-100 bg-emerald-50/50 p-4" data-testid="sampling-join-code-result">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="truncate text-sm font-black text-slate-900">{lookup.game.title}</h4>
                <p className="mt-1 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  {lookup.game.organizerLabel} · {lookup.game.teamCount} team{lookup.game.teamCount === 1 ? '' : 's'} ·{' '}
                  {lookup.game.drawnCount}/{lookup.game.totalNumbers} drawn
                </p>
              </div>
              <StatusPill status={lookup.game.status} label={lookup.game.status} />
            </div>

            {joined ? (
              <div className="mt-3">
                <Callout tone="success" testId="sampling-join-code-joined">
                  <p className="font-black">
                    {joined.approvalRequired ? 'Request sent — you are in the queue.' : `You joined ${lookup.game.title}.`}
                  </p>
                  {joined.team && <p className="mt-1">Your team is {joined.team.name}.</p>}
                  <p className="mt-1 text-[11.5px]">Your private participant link (shown once):</p>
                  <code className="mt-1 block max-w-full overflow-x-auto rounded-lg bg-white/70 px-2 py-1 text-[11px] font-bold text-emerald-900">
                    {joined.participantLink}
                  </code>
                </Callout>
              </div>
            ) : lookup.alreadyJoined ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Callout tone="info" testId="sampling-join-code-already">
                  You are already in this game — status: {lookup.game.joinedStatus || 'joined'}.
                </Callout>
                <button type="button" className={secondaryButton} onClick={() => onOpenSection('games')}>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" /> Open my games
                </button>
              </div>
            ) : (
              <button type="button" className={`${primaryButton} mt-3`} onClick={() => void join()} disabled={joining} data-testid="sampling-join-code-join">
                {joining ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Plus className="h-4 w-4" aria-hidden="true" />}
                {joining ? 'Joining…' : lookup.game.requiresApproval ? 'Request to join' : 'Join game'}
              </button>
            )}
          </div>
        )}
      </SectionCard>

      <SectionCard
        title="Open an invitation link"
        subtitle="Invitation links carry their own credential — they work for members and for guests, and they respect the audience, expiry and capacity the organiser set."
        icon={Link2}
        testId="sampling-join-invitation"
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            className={inputClass}
            value={inviteLink}
            onChange={(event) => setInviteLink(event.target.value)}
            placeholder="#sampling/join/samp-… or the whole link"
            aria-label="Invitation link or code"
            data-testid="sampling-join-invitation-input"
          />
          <button type="button" className={`${primaryButton} shrink-0`} onClick={openInvitation} data-testid="sampling-join-invitation-open">
            <Ticket className="h-4 w-4" aria-hidden="true" /> Open invitation
          </button>
        </div>
        <ul className="mt-3 grid gap-1.5 text-[11.5px] font-semibold leading-5 text-slate-600">
          <li>• <strong>Expired or revoked link:</strong> the invitation screen says so and asks the organiser for a fresh one.</li>
          <li>• <strong>Full or closed game:</strong> joining is refused by the server, not hidden by this page.</li>
          <li>• <strong>You are already in it:</strong> opening the link shows your own record instead of adding a second participant.</li>
        </ul>
      </SectionCard>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Invitations
// ---------------------------------------------------------------------------

export const InvitationsSection = ({ workspace, onOpenInvitation, onOpenGame, onOpenSection }: SectionProps) => {
  const [link, setLink] = useState('');
  const owned = workspace?.myGames || [];

  return (
    <div className="space-y-4">
      <SectionCard
        title="Invitations"
        subtitle="Invitations are links an organiser gives you. Opening one lands on the invitation screen, which knows whether you are a member or a guest."
        icon={Ticket}
        testId="sampling-invitations"
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            className={inputClass}
            value={link}
            onChange={(event) => setLink(event.target.value)}
            placeholder="Paste an invitation link"
            aria-label="Invitation link"
            data-testid="sampling-invitations-input"
          />
          <button
            type="button"
            className={`${primaryButton} shrink-0`}
            onClick={() => onOpenInvitation(invitationTokenFrom(link))}
            data-testid="sampling-invitations-open"
          >
            <ArrowRight className="h-4 w-4" aria-hidden="true" /> Open
          </button>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          {[
            { title: 'Members only', text: 'The link needs a signed-in member. You already are one.' },
            { title: 'Guests allowed', text: 'Guests join with just a name — no account, no member powers.' },
            { title: 'Expiry and revocation', text: 'An old link is refused with a clear reason. Ask for a new one.' },
          ].map((item) => (
            <div key={item.title} className="rounded-xl border border-slate-100 bg-slate-50/60 px-3.5 py-3">
              <p className="text-[10px] font-black uppercase tracking-wider text-emerald-700">{item.title}</p>
              <p className="mt-1 text-[11.5px] font-semibold leading-5 text-slate-600">{item.text}</p>
            </div>
          ))}
        </div>
        <p className="mt-3 rounded-xl bg-amber-50 px-3.5 py-2.5 text-[11.5px] font-semibold leading-5 text-amber-900">
          There is no "invitations inbox" in Sampling: the backend issues invitation <em>links</em> and never records a
          recipient, so this page will not invent a list of invitations you were supposedly sent. Open the link you
          received — that is the invitation.
        </p>
      </SectionCard>

      <SectionCard
        title="Invitations you have issued"
        subtitle="Games you organise. Invitation links, audience, use limits and revocation live in each game's sharing panel."
        icon={Sparkles}
        testId="sampling-invitations-issued"
      >
        {owned.length ? (
          <ul className="space-y-2">
            {owned.map((game) => (
              <li key={game.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-black text-slate-900">{game.title}</p>
                  <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                    {game.statusLabel} · {typeof game.participants === 'number' ? `${game.participants} participant${game.participants === 1 ? '' : 's'}` : 'participants unavailable'}
                    {game.code ? ` · code ${game.code}` : ''}
                  </p>
                </div>
                <button type="button" className={secondaryButton} onClick={() => onOpenGame(game.id)} data-testid={`sampling-invitations-manage-${game.id}`}>
                  <Ticket className="h-4 w-4" aria-hidden="true" /> Invite &amp; share
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={Ticket}
            title="You have not issued an invitation yet"
            text="Create a game and share it from its sharing panel — you choose whether guests may join, whether approval is needed, how many times a link may be used and when it expires."
            action="Go to my games"
            onAction={() => onOpenSection('games')}
            testId="sampling-invitations-issued-empty"
          />
        )}
      </SectionCard>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Activity and results
// ---------------------------------------------------------------------------

interface ActivityEntry {
  key: string;
  title: string;
  detail: string;
  when: string | null;
  icon: typeof Dices;
  tone: 'emerald' | 'sky' | 'amber' | 'violet';
}

export const ActivitySection = ({ workspace, loading, onOpenGame }: SectionProps) => {
  const owned = workspace?.myGames || [];
  const joined = workspace?.joined || [];

  const entries: ActivityEntry[] = [];
  for (const game of owned) {
    entries.push({
      key: `created-${game.id}`,
      title: game.title,
      detail: `Created by you · ${game.statusLabel} · ${game.drawnCount}/${game.totalNumbers} drawn`,
      when: game.createdAt || null,
      icon: Dices,
      tone: 'emerald',
    });
    if (['completed', 'ended'].includes(game.status)) {
      entries.push({
        key: `completed-${game.id}`,
        title: game.title,
        detail: `Finished · ${game.drawnCount}/${game.totalNumbers} numbers drawn`,
        when: game.completedAt || game.endedAt || game.updatedAt || null,
        icon: Trophy,
        tone: 'amber',
      });
    }
  }
  for (const entry of joined) {
    entries.push({
      key: `joined-${entry.game.id}`,
      title: entry.game.title,
      detail: `You joined as ${entry.participant.teamName ? entry.participant.teamName : 'an unplaced participant'} · ${entry.participant.statusLabel} · ${entry.game.drawnCount}/${entry.game.totalNumbers} drawn`,
      when: entry.participant.joinedAt,
      icon: Users,
      tone: 'sky',
    });
  }
  entries.sort((a, b) => String(b.when || '').localeCompare(String(a.when || '')));
  const top = entries.slice(0, 12);

  const finished = joined.filter((entry) => ['completed', 'ended'].includes(entry.game.status));

  return (
    <div className="space-y-4">
      <SectionCard
        title="Recent activity"
        subtitle="Built from your own game and participant records — there is no separate activity feed to fall out of date."
        icon={Sparkles}
        testId="sampling-activity"
      >
        {loading && !top.length && (
          <ul className="space-y-2" aria-hidden="true">
            {[0, 1, 2].map((key) => <li key={key} className="h-14 animate-pulse rounded-xl bg-slate-100" />)}
          </ul>
        )}
        {!loading && !top.length && (
          <EmptyState
            icon={Sparkles}
            title="Nothing has happened yet"
            text="Create a game or join one, and your real activity appears here — no placeholder rows, no invented history."
            testId="sampling-activity-empty"
          />
        )}
        {!!top.length && (
          <ol className="space-y-2" data-testid="sampling-activity-list">
            {top.map((entry) => (
              <li key={entry.key} className="flex items-start gap-3 rounded-xl border border-slate-100 px-3.5 py-2.5">
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-100">
                  <entry.icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-black text-slate-900">{entry.title}</p>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{entry.detail}</p>
                </div>
                <span className="shrink-0 text-[10.5px] font-black uppercase tracking-wider text-slate-400">{formatWhen(entry.when)}</span>
              </li>
            ))}
          </ol>
        )}
      </SectionCard>

      <SectionCard
        title="Results"
        subtitle="What the server says happened in the games you took part in. Nothing here changes a game."
        icon={Trophy}
        testId="sampling-results"
      >
        {finished.length ? (
          <ul className="space-y-2">
            {finished.map((entry) => (
              <li key={entry.game.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-black text-slate-900">{entry.game.title}</p>
                  <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                    {entry.game.organizerLabel} · {entry.game.drawnCount}/{entry.game.totalNumbers} numbers drawn · {entry.participant.teamName || 'no team'}
                  </p>
                </div>
                <button type="button" className={ghostButton} onClick={() => onOpenGame(entry.game.id)}>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Details
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={Trophy}
            title="No finished games yet"
            text="Results appear once an organiser ends or completes a game you are part of. Drawing progress for games still running is shown in your record."
            testId="sampling-results-empty"
          />
        )}
      </SectionCard>
    </div>
  );
};
