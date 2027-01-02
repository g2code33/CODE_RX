import { useCallback, useEffect, useRef, useState } from 'react';
import { SplashPublic } from '../SplashStudio/SplashPublic';
import { ArrowLeft, CalendarClock, RefreshCw, ShieldCheck, Trophy } from 'lucide-react';
import { samplingParticipant, type ParticipantBundle } from '../../lib/sampling';

/**
 * A participant's own record (M10 §7.4).
 *
 * The credential in the URL is the whole authorisation: this page asks the API
 * for exactly one participant and the API answers with exactly one participant.
 * There is no id to tamper with, and nothing here can reach an organiser view.
 */

const when = (value: string | null | undefined): string => {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const STATUS_TONE: Record<string, string> = {
  active: 'fulfilled',
  pending: 'pending',
  rejected: 'disputed',
  removed: 'muted',
};

export const SamplingParticipant = ({ token, onExit }: { token: string; onExit: () => void }) => {
  const [bundle, setBundle] = useState<ParticipantBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await samplingParticipant.view(token);
      if (!mounted.current) return;
      setBundle(next);
      setError(null);
    } catch (failure: any) {
      if (!mounted.current) return;
      setError(failure?.message || 'This participant link could not be opened.');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const participant = bundle?.participant;

  return (
    <div className="sampling-shell">
      <main className="sampling-main sampling-stage-body" data-testid="sampling-participant">
        <button type="button" className="sampling-back" onClick={onExit} data-testid="sampling-participant-back">
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </button>

        {/* M14 — a participant's own link (including from the member portal)
            carries the same published Splash as the team link. */}
        <SplashPublic surface={{ kind: 'participant', token }} />

        {loading && <p className="sampling-stage-note" data-testid="sampling-participant-loading">Opening your record…</p>}

        {error && (
          <div className="sampling-stage-card" data-testid="sampling-participant-error">
            <h2>This link cannot be used</h2>
            <p className="sampling-stage-note">{error}</p>
            <p className="sampling-stage-note mt-1">Ask the organiser to issue you a fresh link.</p>
          </div>
        )}

        {bundle && participant && (
          <>
            <header className="sampling-stage-card">
              <p className="sampling-stage-outcome-tag">Your participation</p>
              <h1 className="sampling-stage-title">{bundle.game.title}</h1>
              <p className="sampling-stage-note">
                {participant.displayName}
                {bundle.team ? ` · ${bundle.team.name}` : ''} · organised by {bundle.game.organizerLabel}
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-[0.68rem] font-bold text-emerald-100/80">
                <span className={`sampling-claim-chip is-${STATUS_TONE[participant.status] || 'muted'}`} data-testid="sampling-participant-status">
                  {participant.statusLabel}
                </span>
                {participant.kind === 'guest' ? 'Guest participation' : 'CodeRx member'}
              </p>
              <button type="button" className="sampling-button sampling-button--ghost mt-2" onClick={() => void load()}
                data-testid="sampling-participant-refresh">
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </button>
            </header>

            {!bundle.canParticipate && (
              <p className="sampling-stage-card sampling-stage-note" data-testid="sampling-participant-waiting">
                {participant.status === 'pending'
                  ? 'Your place is waiting for the organiser to confirm it. Your record is already saved.'
                  : participant.status === 'removed'
                    ? 'The organiser removed you from this game. Your past results stay on record.'
                    : participant.status === 'rejected'
                      ? 'The organiser did not admit you to this game.'
                      : 'This link has been pseudonymised by the organiser.'}
              </p>
            )}

            <section className="sampling-stage-card" data-testid="sampling-participant-draws">
              <h2>Your numbers</h2>
              <div className="sampling-stage-stat">
                <span>Numbers drawn</span><b>{bundle.draws.length}</b>
              </div>
              <div className="sampling-stage-stat">
                <span>Game progress</span><b>{bundle.game.drawnCount} / {bundle.game.totalNumbers}</b>
              </div>
              {bundle.draws.length ? (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {bundle.draws.map((draw) => (
                    <span key={`${draw.turn}-${draw.number}`} className="sampling-chip sampling-chip--gold"
                      data-testid={`sampling-participant-draw-${draw.number}`}>
                      {draw.number}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="sampling-stage-note mt-1">No numbers yet. Your team draws in turn.</p>
              )}
            </section>

            <section className="sampling-stage-card" data-testid="sampling-participant-claims">
              <h2>What you have won</h2>
              {bundle.claims.length ? bundle.claims.map((claim) => (
                <div key={claim.id} className="sampling-claim-row" data-testid={`sampling-participant-claim-${claim.id}`}>
                  <span className="sampling-chip sampling-chip--gold">{claim.number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.78rem] font-black text-white">{claim.title}</span>
                    <span className="block text-[0.62rem] font-semibold text-emerald-100/70">
                      {claim.categoryLabel} · awarded {when(claim.awardedAt)}
                      {claim.expiresAt ? ` · collect by ${when(claim.expiresAt)}` : ''}
                    </span>
                  </span>
                  <span className="sampling-claim-chip is-muted">{claim.statusLabel.split(' —')[0]}</span>
                </div>
              )) : (
                <p className="sampling-stage-note">Nothing yet. A win is recorded the moment your number is drawn.</p>
              )}
            </section>

            <p className="sampling-stage-note flex items-start gap-1.5" data-testid="sampling-participant-privacy">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Keep this link private — it is the only key to your record. Ask the organiser if you need it replaced or your
              details removed.
            </p>

            <p className="sampling-stage-note flex items-center gap-1.5">
              <Trophy className="h-3.5 w-3.5" /> Rewards are confirmed by the organiser when you collect them.
              <CalendarClock className="h-3.5 w-3.5" /> {bundle.game.drawnCount} of {bundle.game.totalNumbers} numbers drawn.
            </p>
          </>
        )}
      </main>
    </div>
  );
};
