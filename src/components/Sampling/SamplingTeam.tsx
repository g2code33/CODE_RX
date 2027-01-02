import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SplashPublic } from '../SplashStudio/SplashPublic';
import { ArrowLeft, Check, Dices, Hourglass, Sparkles, Trophy, Users, Volume2, VolumeX, Zap } from 'lucide-react';
import {
  newRequestId, readSpinKey, samplingTeam, writeSpinKey,
  type ParticipantClaim, type SpinResult, type TeamGameBundle,
} from '../../lib/sampling';

/**
 * CODE Rx — Sampling: the team stage.
 *
 * One phone, one team, one turn. The link in the address is the whole
 * credential: no sign-in, no token in storage, nothing organizer-shaped on the
 * screen.
 *
 * The number is never chosen here. SPIN asks the server, the server draws and
 * persists, and the carousel is only the reveal of an answer that already
 * exists — so a dropped connection can never change what a team drew.
 */

const POLL_WAIT_MS = 2500;
const POLL_IDLE_MS = 6000;
const REVEAL_HOLD_MS = 2600;
/** How long the number holds the stage before its outcome flips in. */
const OUTCOME_DELAY_MS = 900;

const when = (value: string | null | undefined): string => {
  if (!value) return '';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

const ClaimChip = ({ claim }: { claim: ParticipantClaim }) => (
  <span className={`sampling-claim-chip is-${claim.tone}`} data-testid={`sampling-claim-chip-${claim.id}`} data-status={claim.status}>
    {claim.statusShort}
  </span>
);

type Phase = 'loading' | 'error' | 'waiting' | 'mine' | 'spinning' | 'revealed' | 'paused' | 'completed' | 'ended';

const reducedMotion = (): boolean => {
  try {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
  } catch { return false; }
};

// ---------------------------------------------------------------------------
// Sound (off by default, only ever after a tap)
// ---------------------------------------------------------------------------
const useChime = () => {
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem('codeRx_samplingSound') === 'on'; } catch { return false; }
  });
  const context = useRef<AudioContext | null>(null);

  const tone = useCallback((frequencies: number[], duration = 0.16, force = false) => {
    if (!enabled && !force) return;
    try {
      const AudioCtor = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtor) return;
      context.current ||= new AudioCtor();
      const audio = context.current;
      if (!audio) return;
      frequencies.forEach((frequency, index) => {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        const start = audio.currentTime + index * 0.09;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        oscillator.connect(gain).connect(audio.destination);
        oscillator.start(start);
        oscillator.stop(start + duration + 0.02);
      });
    } catch { /* sound is a bonus, never a failure */ }
  }, [enabled]);

  const toggle = useCallback(() => {
    setEnabled((current) => {
      const next = !current;
      try { localStorage.setItem('codeRx_samplingSound', next ? 'on' : 'off'); } catch { /* private mode */ }
      if (next) {
        // A tap is the gesture browsers require before audio may start.
        window.setTimeout(() => tone([660, 880], 0.16, true), 30);
      }
      return next;
    });
  }, [tone]);

  return { enabled, toggle, tone };
};

// ---------------------------------------------------------------------------
// Confetti
// ---------------------------------------------------------------------------
const CONFETTI_COLORS = ['#fbbf24', '#f59e0b', '#34d399', '#10b981', '#fde68a', '#ffffff'];
const Confetti = ({ burst }: { burst: number }) => {
  const pieces = useMemo(
    () => Array.from({ length: 26 }, (_, index) => ({
      key: index,
      left: `${(index * 37 + 11) % 100}%`,
      delay: `${(index % 9) * 0.075}s`,
      drift: `${((index % 7) - 3) * 26}px`,
      color: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
      height: index % 3 === 0 ? '18px' : '12px',
    })),
    [],
  );
  if (!burst) return null;
  return (
    <div className="sampling-confetti" aria-hidden="true" key={burst}>
      {pieces.map((piece) => (
        <i
          key={`${burst}-${piece.key}`}
          style={{
            left: piece.left,
            animationDelay: piece.delay,
            background: piece.color,
            height: piece.height,
            transform: `translate3d(${piece.drift}, 0, 0)`,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ['--drift' as any]: piece.drift,
          }}
        />
      ))}
    </div>
  );
};

// ---------------------------------------------------------------------------
// The team page
// ---------------------------------------------------------------------------

export const SamplingTeam = ({ token, onExit }: { token: string; onExit: () => void }) => {
  const [bundle, setBundle] = useState<TeamGameBundle | null>(null);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState<string | null>(null);
  const [display, setDisplay] = useState<string>('?');
  const [rolling, setRolling] = useState(false);
  const [won, setWon] = useState(false);
  const [burst, setBurst] = useState(0);
  const [lastDraw, setLastDraw] = useState<SpinResult['draw'] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The reveal has two beats: the number, then what the number means. The
  // server has already decided both, so this is presentation only.
  const [outcomeStage, setOutcomeStage] = useState<'number' | 'outcome'>('number');
  const [claimBusy, setClaimBusy] = useState<number | null>(null);
  const [claimNotice, setClaimNotice] = useState<string | null>(null);
  const [skipAnimation, setSkipAnimation] = useState(() => {
    try { return localStorage.getItem('codeRx_samplingSkipAnimation') === 'on'; } catch { return false; }
  });

  const { enabled: soundOn, toggle: toggleSound, tone } = useChime();
  const frame = useRef<number | null>(null);
  const revealTimer = useRef<number | null>(null);
  const outcomeTimer = useRef<number | null>(null);
  const spinning = useRef(false);
  const mounted = useRef(true);
  const previousTurn = useRef<boolean | null>(null);

  useEffect(() => () => {
    mounted.current = false;
    if (frame.current) cancelAnimationFrame(frame.current);
    if (revealTimer.current) window.clearTimeout(revealTimer.current);
    if (outcomeTimer.current) window.clearTimeout(outcomeTimer.current);
  }, []);

  const applyBundle = useCallback((next: TeamGameBundle) => {
    setBundle(next);
    setError(null);
    if (spinning.current) {
      setPhase('spinning');
      return;
    }
    const status = next.game.status;
    if (status === 'completed') setPhase('completed');
    else if (status === 'ended') setPhase('ended');
    else if (status === 'paused') setPhase('paused');
    else if (status === 'draft') setPhase('waiting');
    // M13 — with spin-anytime on, every team "has the floor": the screen must
    // not tell a team to wait for a turn that no longer exists. A team blocked
    // by the rules still sees its own screen, with the blocker explained.
    else setPhase(next.isMyTurn || next.spin?.anytime ? 'mine' : 'waiting');
    // A team that has just become active gets a soft chime (if sound is on).
    const canSpinNow = next.spin ? next.spin.eligible : next.isMyTurn;
    if (previousTurn.current === false && canSpinNow) tone([784, 1046]);
    previousTurn.current = canSpinNow;
  }, [tone]);

  // Keep the current bundle reachable from the poll without re-creating it.
  const bundleRef = useRef<TeamGameBundle | null>(null);

  const load = useCallback(async (quiet = true) => {
    try {
      const next = await samplingTeam.view(token);
      if (!mounted.current) return;
      applyBundle(next);
    } catch (failure: any) {
      if (!mounted.current) return;
      if (!quiet || !bundleRef.current) {
        setError(failure?.message || 'This team link could not be opened.');
        setPhase('error');
      }
    }
  }, [token, applyBundle]);

  bundleRef.current = bundle;

  useEffect(() => { void load(false); }, [load]);

  // Live updates: the phone learns about its turn without being refreshed.
  const isMyTurn = bundle?.isMyTurn || Boolean(bundle?.spin?.anytime);
  const status = bundle?.game.status;
  useEffect(() => {
    if (spinning.current) return undefined;
    const delay = isMyTurn ? POLL_IDLE_MS : POLL_WAIT_MS;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (spinning.current) return;
      void load(true);
    }, delay);
    return () => window.clearInterval(timer);
  }, [isMyTurn, status, load]);

  // Re-check the moment the phone comes back to the app.
  useEffect(() => {
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible' && !spinning.current) void load(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  // M13 — how long a team must wait is decided on the server; the countdown here
  // is only the reader's clock. These hooks sit above the early returns on
  // purpose: a hook may never depend on which screen is showing.
  const [waitLeft, setWaitLeft] = useState<number | null>(bundle?.spin?.retryAfterSeconds ?? null);
  useEffect(() => {
    setWaitLeft(bundle?.spin?.retryAfterSeconds ?? null);
  }, [bundle?.spin?.retryAfterSeconds]);
  useEffect(() => {
    if (waitLeft === null || waitLeft <= 0) return undefined;
    const timer = window.setInterval(() => {
      setWaitLeft((current) => (current === null ? null : Math.max(0, current - 1)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [waitLeft]);
  useEffect(() => {
    if (waitLeft === 0 && !spinning.current) void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitLeft]);

  const available = useMemo(() => {
    if (!bundle) return [] as number[];
    const taken = new Set<number>();
    for (const team of bundle.teams) for (const number of team.draws) taken.add(Number(number));
    return Array.from({ length: bundle.game.totalNumbers }, (_, index) => index + 1).filter((number) => !taken.has(number));
  }, [bundle]);

  /** The visual reveal only: the server has already chosen and stored this. */
  const rollTo = useCallback((target: number) => new Promise<void>((resolve) => {
    const instant = skipAnimation || reducedMotion();
    if (instant || !mounted.current) {
      setDisplay(String(target));
      setRolling(false);
      setWon(true);
      setBurst((value) => value + 1);
      resolve();
      return;
    }
    setRolling(true);
    setWon(false);
    const duration = 1750;
    const start = performance.now();
    let lastStep = -1;
    // A stride through the pool: it looks like a reel tumbling, without any
    // randomness in the browser (the number is already decided server-side).
    const pool = available.length ? available : [target];
    const stride = Math.max(1, Math.floor(pool.length / 7));
    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / duration);
      // Frames get further apart as the reel slows — no flicker, no jank.
      const interval = 42 + Math.pow(progress, 2.4) * 220;
      const step = Math.floor(elapsed / interval);
      if (step !== lastStep) {
        lastStep = step;
        const pick = pool[(step * stride + 3) % pool.length] ?? target;
        setDisplay(String(pick));
      }
      if (progress < 1) {
        frame.current = requestAnimationFrame(tick);
      } else {
        setDisplay(String(target));
        setRolling(false);
        setWon(true);
        setBurst((value) => value + 1);
        resolve();
      }
    };
    frame.current = requestAnimationFrame(tick);
  }), [available, skipAnimation]);

  const spin = async () => {
    // M13 — the server decides. A team that is out of spins, waiting on a
    // condition or waiting out a period cannot even start the animation.
    const allowed = bundle ? (bundle.spin ? bundle.spin.eligible : bundle.isMyTurn) : false;
    if (!bundle || spinning.current || !allowed) return;
    spinning.current = true;
    setNotice(null);
    setLastDraw(null);
    setClaimNotice(null);
    setOutcomeStage('number');
    setWon(false);
    setPhase('spinning');
    setRolling(true);
    tone([392, 523, 659]);

    // One key per attempt: a retry after a dropped connection asks the server
    // for the SAME draw, never a second one.
    const key = readSpinKey(token) || newRequestId();
    writeSpinKey(token, key);

    try {
      const result = await samplingTeam.spin(token, key);
      writeSpinKey(token, null);
      if (!mounted.current) return;
      setBundle(result);
      setLastDraw(result.draw);
      await rollTo(Number(result.draw.number));
      tone([523, 659, 784, 1046]);
      if (!mounted.current) return;
      setPhase('revealed');
      // Beat two, unless the reader asked for less motion.
      const instant = skipAnimation || reducedMotion();
      if (outcomeTimer.current) window.clearTimeout(outcomeTimer.current);
      if (instant) {
        setOutcomeStage('outcome');
      } else {
        outcomeTimer.current = window.setTimeout(() => {
          if (!mounted.current) return;
          setOutcomeStage('outcome');
          tone([880, 1046]);
        }, OUTCOME_DELAY_MS);
      }
      if (revealTimer.current) window.clearTimeout(revealTimer.current);
      revealTimer.current = window.setTimeout(() => {
        if (!mounted.current) return;
        spinning.current = false;
        void load(true);
      }, REVEAL_HOLD_MS + (instant ? 0 : OUTCOME_DELAY_MS));
    } catch (failure: any) {
      if (!mounted.current) return;
      const code = failure?.code;
      const network = !failure?.status || code === 'offline' || code === 'timeout';
      // Keep the key ONLY for a transport failure — that is the retry case.
      if (!network) writeSpinKey(token, null);
      setRolling(false);
      spinning.current = false;
      setPhase('mine');
      setNotice(
        network
          ? 'The connection dropped. Tap SPIN again — you will get the same number, never two.'
          : (failure?.message || 'That draw did not go through. Try again.'),
      );
      void load(true);
    }
  };

  /** Claiming is the only thing a team may do to a claim, and only its own. */
  const claimMine = async (claimId: number) => {
    if (claimBusy !== null) return;
    setClaimBusy(claimId);
    setClaimNotice(null);
    try {
      const result = await samplingTeam.claim(token, claimId);
      if (!mounted.current) return;
      setBundle(result.bundle);
      setClaimNotice(result.replayed
        ? 'That reward was already claimed by your team.'
        : 'Claimed. Show your number at the desk — the organiser marks it fulfilled when you collect.');
      tone([659, 880]);
    } catch (failure: any) {
      if (!mounted.current) return;
      setClaimNotice(failure?.message || 'That claim could not be sent.');
    } finally {
      if (mounted.current) setClaimBusy(null);
    }
  };

  const toggleSkipAnimation = () => {
    setSkipAnimation((current) => {
      const next = !current;
      try { localStorage.setItem('codeRx_samplingSkipAnimation', next ? 'on' : 'off'); } catch { /* private mode */ }
      return next;
    });
  };

  // -------------------------------------------------------------------------
  // Screen
  // -------------------------------------------------------------------------

  if (phase === 'loading') {
    return (
      <div className="sampling-stage" data-testid="sampling-team-page" data-phase="loading">
        <main className="sampling-stage-body justify-center">
          <div className="sampling-stage-card text-center">
            <Dices className="mx-auto h-8 w-8 animate-pulse text-emerald-300" />
            <p className="mt-3 text-sm font-black">Opening your team link…</p>
          </div>
        </main>
      </div>
    );
  }

  if (phase === 'error' || !bundle) {
    return (
      <div className="sampling-stage" data-testid="sampling-team-page" data-phase="error">
        <main className="sampling-stage-body justify-center">
          <div className="sampling-stage-card text-center" data-testid="sampling-team-error">
            <p className="sampling-reveal-title">This link cannot be used</p>
            <p className="sampling-stage-note mt-1">
              {error || 'Ask the organizer for a fresh team link.'}
            </p>
            <button type="button" className="sampling-button sampling-button--on-dark mt-4" onClick={onExit}>
              <ArrowLeft className="h-3.5 w-3.5" /> Leave this page
            </button>
          </div>
        </main>
      </div>
    );
  }

  const game = bundle.game;
  const team = bundle.team;
  const finished = phase === 'completed' || phase === 'ended';
  // M13 — what the server says about this team right now.
  const spinState = bundle.spin ?? null;
  const canSpin = spinState ? spinState.eligible : Boolean(bundle.isMyTurn);
  // Bare turn-waiting keeps the shipped banner; anything else is a rule blocker.
  const blockedReasons = (spinState?.reasons || []).filter((reason) => reason.code !== 'WAITING_FOR_TURN');
  const unmet = (spinState?.conditions || []).filter((condition) => !condition.satisfied);
  const paused = phase === 'paused';
  // After a draw the server already points at the team that is up next, so the
  // reveal and the "next up" line always name the same team.
  const upNext = game.currentTeamName || null;
  const idleReel = !rolling && !won && display === '?';
  // The consignment engine, as this team is allowed to see it. The server has
  // already removed anything hidden, so there is nothing here to filter.
  const revealed = bundle.consignments?.revealed || [];
  const upcoming = bundle.consignments?.upcoming || [];
  const claims = bundle.claims || [];
  const lastOutcome = lastDraw ? revealed.find((entry) => entry.number === Number(lastDraw.number)) || null : null;
  const lastClaim = lastDraw ? claims.find((claim) => claim.number === Number(lastDraw.number)) || null : null;
  const pendingClaims = claims.filter((claim) => claim.status === 'pending');
  const claimedCount = claims.filter((claim) => claim.status === 'claimed' || claim.status === 'fulfilled').length;
  const myDrawHistory = (bundle.draws || [])
    .filter((draw) => Number(draw.teamId) === Number(team.id))
    .sort((a, b) => b.turn - a.turn);
  const outcomeForNumber = (number: number) => {
    const claim = claims.find((entry) => entry.number === number);
    if (claim?.outcome) return claim.outcome.title;
    const view = revealed.find((entry) => entry.number === number);
    return view?.title || null;
  };
  const showOutcome = phase === 'revealed' && outcomeStage === 'outcome';

  return (
    <div className="sampling-stage" data-testid="sampling-team-page" data-phase={phase} data-team={team.name}>
      <Confetti burst={burst} />
      <div className="sampling-stage-top">
        <button type="button" className="sampling-sound" onClick={toggleSound} aria-pressed={soundOn} data-testid="sampling-sound">
          {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          Sound {soundOn ? 'on' : 'off'}
        </button>
        <button type="button" className="sampling-sound" onClick={toggleSkipAnimation} aria-pressed={skipAnimation} data-testid="sampling-skip-animation">
          <Zap className="h-3.5 w-3.5" />
          {skipAnimation ? 'Animation off' : 'Skip animation'}
        </button>
      </div>

      <main className="sampling-stage-body">
        <div>
          <span className="sampling-stage-team" data-testid="sampling-team-name">{team.name}</span>
          <h1 className="sampling-stage-title" data-testid="sampling-game-title">{game.title}</h1>
          {game.instructions && <p className="sampling-stage-instructions">{game.instructions}</p>}
        </div>

        {/* M14 — the game's own Splash, read with this team's link. It renders
            nothing at all when the organiser has not published one, so the stage
            below is unchanged for every game that never uses it. */}
        <SplashPublic surface={{ kind: 'team', token }} />

        {/* Turn state — the one thing a team looks at. */}
        {finished ? (
          <div className="sampling-turn-banner sampling-turn-banner--mine" data-testid="sampling-team-status" data-status={phase}>
            <strong>{phase === 'completed' ? 'Game completed' : 'Game ended'}</strong>
            {phase === 'completed'
              ? `Every number has been drawn. ${team.drawCount} of them are yours.`
              : 'The organizer ended this game. Your numbers are safe.'}
          </div>
        ) : paused ? (
          <div className="sampling-turn-banner" data-testid="sampling-team-status" data-status="paused">
            <strong>Paused</strong>
            The organizer paused the game. Hold tight — this screen updates by itself.
          </div>
        ) : canSpin ? (
          <div className="sampling-turn-banner sampling-turn-banner--mine" data-testid="sampling-team-status"
            data-status={spinState?.anytime ? 'anytime' : 'mine'} aria-live="polite">
            <strong>{spinState?.anytime ? 'You can spin now' : 'It’s your turn!'}</strong>
            {phase === 'spinning'
              ? 'Drawing your number…'
              : spinState?.anytime ? 'Any team may spin — this one is yours to take.' : 'Tap SPIN to draw your number.'}
          </div>
        ) : blockedReasons.length ? (
          <div className="sampling-turn-banner sampling-turn-banner--waiting" data-testid="sampling-team-status"
            data-status="blocked" data-code={spinState?.code || ''} aria-live="polite">
            <strong>{spinState?.reasonLabel || 'Not just yet'}</strong>
            {spinState?.message || 'This screen updates by itself when you can spin.'}
          </div>
        ) : (
          <div className="sampling-turn-banner sampling-turn-banner--waiting" data-testid="sampling-team-status" data-status="waiting" aria-live="polite">
            <strong>Wait for your turn</strong>
            {game.currentTeamName ? `${game.currentTeamName} is playing now.` : 'The game has not started yet.'}
          </div>
        )}

        {/* M13 — the rules this game plays by, and exactly what is left. */}
        {spinState && (
          <div className="sampling-stage-card" data-testid="sampling-team-spins"
            data-eligible={canSpin ? 'true' : 'false'} data-code={spinState.code || ''}>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">Your spins</p>
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700"
                data-testid="sampling-team-spin-count">
                {spinState.maxSpins === null
                  ? `${spinState.spinCount} so far · no limit`
                  : `${spinState.spinCount} of ${spinState.maxSpins}`}
              </span>
            </div>
            {spinState.maxSpins !== null && (
              <p className="mt-0.5 text-[11px] font-semibold text-slate-600" data-testid="sampling-team-spin-remaining">
                {spinState.remaining && spinState.remaining > 0
                  ? `${spinState.remaining} spin${spinState.remaining === 1 ? '' : 's'} left`
                  : 'All spins used — the organiser still runs the game.'}
              </p>
            )}

            {unmet.length > 0 && (
              <div className="mt-2" data-testid="sampling-team-conditions">
                <p className="text-[10px] font-black uppercase tracking-wider text-amber-700">
                  {spinState.conditionMode === 'all' ? 'Waiting for all of these' : 'Waiting for one of these'}
                </p>
                <ul className="mt-1 grid gap-0.5">
                  {unmet.map((condition) => (
                    <li key={condition.type} className="text-[11px] font-semibold text-slate-700"
                      data-testid={`sampling-team-condition-${condition.type}`} data-satisfied="false">
                      · {condition.label} — {condition.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {spinState.approvalPending && (
              <p className="mt-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] font-bold text-amber-800"
                data-testid="sampling-team-approval">
                Waiting for the organiser to approve your next spin.
              </p>
            )}

            {waitLeft !== null && waitLeft > 0 && (
              <p className="mt-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-[11px] font-bold text-amber-800"
                data-testid="sampling-team-wait" data-seconds={waitLeft}>
                You can spin again in {waitLeft} second{waitLeft === 1 ? '' : 's'}.
              </p>
            )}

            {!canSpin && blockedReasons.length > 0 && !waitLeft && (
              <p className="mt-1.5 text-[11px] font-semibold text-slate-600" data-testid="sampling-team-blocked">
                {blockedReasons[0].message}
              </p>
            )}

            <p className="mt-1.5 text-[10px] font-semibold text-slate-400">
              {spinState.policy.anytime
                ? 'Any team may spin when eligible.'
                : 'Teams spin in turn order.'}
              {spinState.maxSpins === null ? '' : ` Each team gets ${spinState.maxSpins}.`}
              {' '}Only the organiser ends the game.
            </p>
          </div>
        )}

        <div className="sampling-reel" data-testid="sampling-reel">
          <span className="sampling-reel-label">
            {phase === 'spinning' ? 'Drawing…' : won ? 'Your number' : finished ? 'Your last number' : 'Number'}
          </span>
          <span
            className={`sampling-reel-number ${rolling ? 'sampling-reel-number--rolling' : ''} ${won ? 'sampling-reel-number--won' : ''} ${idleReel ? 'sampling-reel-number--idle' : ''}`}
            data-testid="sampling-reel-number"
            aria-live="polite"
          >
            {display}
          </span>
          <span className="sampling-reel-hint" data-testid="sampling-reel-hint">
            {finished
              ? `${game.drawnCount} of ${game.totalNumbers} numbers drawn in all`
              : `${game.drawnCount} drawn · ${game.remaining} still in the pool`}
          </span>
        </div>

        {notice && (
          <p className="rounded-xl bg-amber-400/15 px-3 py-2 text-center text-xs font-bold text-amber-100" role="status" data-testid="sampling-notice">
            {notice}
          </p>
        )}

        {phase === 'revealed' && lastDraw && (
          <div className="sampling-stage-card text-center" data-testid="sampling-reveal" data-stage={outcomeStage}>
            <p className="sampling-reveal-title">You drew {lastDraw.number}</p>
            <p className="sampling-stage-note mt-0.5" data-testid="sampling-next">
              {upNext ? `Next up: ${upNext}` : 'That was the last number.'}
            </p>

            {showOutcome && (lastOutcome || lastClaim) && (
              <div className="sampling-stage-outcome sampling-outcome-in" data-testid="sampling-reveal-consignment"
                data-category={lastClaim?.outcome?.category || lastOutcome?.category || 'custom'}
                data-claim-status={lastClaim?.status || ''}>
                {lastClaim?.outcome ? (
                  <>
                    <span className="sampling-stage-outcome-tag">{lastClaim.outcome.categoryLabel}</span>
                    <p className="sampling-stage-outcome-title">{lastClaim.outcome.title}</p>
                    {lastClaim.outcome.rewardValue && (
                      <p className="sampling-stage-outcome-reward">{lastClaim.outcome.rewardValue}</p>
                    )}
                    {lastClaim.outcome.description && <p className="sampling-stage-note">{lastClaim.outcome.description}</p>}
                    {lastClaim.outcome.instructions && (
                      <p className="sampling-stage-outcome-task">{lastClaim.outcome.instructions}</p>
                    )}
                    <div className="sampling-claim-line">
                      <ClaimChip claim={lastClaim} />
                      {lastClaim.canClaim && (
                        <button type="button" className="sampling-claim-button" disabled={claimBusy !== null}
                          onClick={() => void claimMine(lastClaim.id)} data-testid="sampling-claim-reveal">
                          {claimBusy === lastClaim.id ? 'Claiming…' : 'Claim this reward'}
                        </button>
                      )}
                      {lastClaim.verificationRequired && (
                        <span className="sampling-stage-note">The organizer confirms this one at the desk.</span>
                      )}
                    </div>
                  </>
                ) : lastClaim?.sealed ? (
                  <>
                    <span className="sampling-stage-outcome-tag">Awarded</span>
                    <p className="sampling-stage-outcome-title">A reward is attached to this number</p>
                    <p className="sampling-stage-note">
                      It is held privately by the organizer — show them number {lastClaim.number} to collect it.
                    </p>
                    <div className="sampling-claim-line"><ClaimChip claim={lastClaim} /></div>
                  </>
                ) : lastOutcome ? (
                  <>
                    <span className="sampling-stage-outcome-tag">{lastOutcome.categoryLabel}</span>
                    <p className="sampling-stage-outcome-title">{lastOutcome.title}</p>
                    {lastOutcome.rewardValue && (
                      <p className="sampling-stage-outcome-reward">{lastOutcome.rewardValue}</p>
                    )}
                    {lastOutcome.description && <p className="sampling-stage-note">{lastOutcome.description}</p>}
                    {lastOutcome.instructions && (
                      <p className="sampling-stage-outcome-task">{lastOutcome.instructions}</p>
                    )}
                  </>
                ) : null}
              </div>
            )}

            {claimNotice && (
              <p className="sampling-claim-notice" role="status" data-testid="sampling-claim-notice">{claimNotice}</p>
            )}
          </div>
        )}

        {canSpin && !finished ? (
          <button
            type="button"
            className="sampling-spin"
            onClick={() => void spin()}
            disabled={phase === 'spinning'}
            data-testid="sampling-spin"
            aria-disabled={phase === 'spinning'}
          >
            {phase === 'spinning' ? 'Drawing…' : 'SPIN'}
          </button>
        ) : finished ? (
          <button type="button" className="sampling-spin sampling-spin--quiet" onClick={onExit} data-testid="sampling-team-done">
            <Check className="mr-1 inline h-4 w-4" /> All done — leave this page
          </button>
        ) : (
          <div className="sampling-stage-card text-center" data-testid="sampling-waiting">
            <Hourglass className="mx-auto h-5 w-5 text-amber-200" />
            <p className="sampling-waiting-title">You are in the queue</p>
            <p className="sampling-stage-note mt-0.5">
              This page switches to yours on its own — keep it open.
            </p>
          </div>
        )}

        {team.accessExpiresAt && (
          <p className="sampling-stage-note text-center" data-testid="sampling-access-expiry">
            This link is valid until {when(team.accessExpiresAt)}. After that, ask the organizer for a new one.
          </p>
        )}

        <div className="sampling-stage-card">
          <h2>Your numbers</h2>
          <div className="sampling-mine" data-testid="sampling-mine">
            {team.numbers.length ? team.numbers.map((number) => (
              <span key={number} className="sampling-chip sampling-chip--gold">{number}</span>
            )) : <span className="sampling-stage-empty">Nothing yet — your first draw is coming.</span>}
          </div>
        </div>

        {claims.length > 0 && (
          <div className="sampling-stage-card" data-testid="sampling-team-claims">
            <h2>Your claims</h2>
            <div className="sampling-stage-stat">
              <span>Open</span><b data-testid="sampling-claims-pending">{pendingClaims.length}</b>
            </div>
            <div className="sampling-stage-stat">
              <span>Claimed or fulfilled</span><b>{claimedCount}</b>
            </div>
            <div className="mt-1 grid gap-1.5">
              {claims.map((claim) => (
                <div key={claim.id} className="sampling-claim-row" data-testid={`sampling-claim-${claim.id}`} data-status={claim.status}>
                  <span className="sampling-chip sampling-chip--gold">{claim.number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.78rem] font-black text-white">
                      {claim.outcome?.title || (claim.sealed ? 'Reward held by the organiser' : 'Awarded outcome')}
                    </span>
                    {claim.outcome?.rewardValue && (
                      <span className="block text-[0.7rem] font-bold text-amber-200">{claim.outcome.rewardValue}</span>
                    )}
                    <span className="block text-[0.62rem] font-semibold text-emerald-100/70">
                      {claim.expiresAt ? `Collect by ${when(claim.expiresAt)}` : `Awarded ${when(claim.awardedAt)}`}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-1">
                    <ClaimChip claim={claim} />
                    {claim.canClaim && (
                      <button type="button" className="sampling-claim-button" disabled={claimBusy !== null}
                        onClick={() => void claimMine(claim.id)} data-testid={`sampling-claim-button-${claim.id}`}>
                        {claimBusy === claim.id ? 'Claiming…' : 'Claim'}
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
            {claimNotice && <p className="sampling-claim-notice" role="status" data-testid="sampling-claims-notice">{claimNotice}</p>}
            <p className="sampling-stage-note mt-1">
              A drawn number is recorded, not a delivered prize. Collecting a physical reward is confirmed by the organizer,
              who marks the claim fulfilled once you have it.
            </p>
          </div>
        )}

        {myDrawHistory.length > 0 && (
          <div className="sampling-stage-card" data-testid="sampling-draw-history">
            <h2>Your draws</h2>
            {myDrawHistory.map((draw) => {
              const claim = claims.find((entry) => entry.number === Number(draw.number));
              return (
                <div key={`${draw.turn}-${draw.number}`} className="sampling-stage-stat">
                  <span className="truncate">
                    Turn {draw.turn} · <strong>{outcomeForNumber(Number(draw.number)) || 'no consignment'}</strong>
                  </span>
                  <b className="flex items-center gap-1.5">
                    {claim ? <ClaimChip claim={claim} /> : null}
                    <span className="sampling-chip sampling-chip--gold">{draw.number}</span>
                  </b>
                </div>
              );
            })}
            <p className="sampling-stage-note mt-1">Newest first. Every number here is recorded on the organiser's board.</p>
          </div>
        )}

        {upcoming.length > 0 && (
          <div className="sampling-stage-card" data-testid="sampling-team-upcoming">
            <h2>Visible before drawing</h2>
            {upcoming.slice(0, 8).map((entry) => (
              <div key={entry.number} className="sampling-stage-stat">
                <span className="truncate">{entry.title}</span>
                <b>{entry.number}</b>
              </div>
            ))}
            <p className="sampling-stage-note mt-1">
              These are public. Hidden consignments appear only after their number is drawn.
            </p>
          </div>
        )}

        <div className="sampling-stage-card">
          <h2>Board</h2>
          <div className="sampling-stage-stat"><span>Numbers drawn</span><b>{game.drawnCount} / {game.totalNumbers}</b></div>
          <div className="sampling-stage-stat"><span>Still in the pool</span><b>{game.remaining}</b></div>
          <div className="sampling-stage-stat"><span>Teams</span><b>{game.teamCount}</b></div>
          <div className="sampling-stage-stat"><span>Turn</span><b>{game.status === 'draft' ? '—' : game.turnNumber}</b></div>
          {finished && (
            <div className="mt-2 border-t border-white/10 pt-2">
              {[...bundle.teams].sort((a, b) => b.drawCount - a.drawCount).map((entry) => (
                <div key={entry.id} className="sampling-stage-stat">
                  <span className="truncate">{entry.id === team.id ? `${entry.name} (you)` : entry.name}</span>
                  <b>{entry.drawCount}</b>
                </div>
              ))}
            </div>
          )}
        </div>

        {!finished && bundle.teams.length > 1 && (
          <div className="sampling-stage-card">
            <h2><Users className="mr-1 inline h-3 w-3" /> Teams in this game</h2>
            {bundle.teams.map((entry) => (
              <div key={entry.id} className="sampling-stage-stat">
                <span className={`truncate ${entry.id === game.currentTeamId ? 'sampling-stage-active-team' : ''}`}>
                  {entry.id === team.id ? `${entry.name} (you)` : entry.name}
                </span>
                <b>{entry.drawCount}</b>
              </div>
            ))}
          </div>
        )}

        {finished && (
          <div className="sampling-complete" data-testid="sampling-team-complete">
            <span className="sampling-kicker bg-white/40 text-amber-900"><Trophy className="h-3 w-3" /> Finished</span>
            <h2>GAME COMPLETED!</h2>
            <p>{game.drawnCount} numbers drawn by {game.teamCount} team{game.teamCount === 1 ? '' : 's'}</p>
          </div>
        )}

        <p className="text-center text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-200/40">
          <Sparkles className="mr-1 inline h-3 w-3" /> CODE Rx Sampling
        </p>
      </main>
    </div>
  );
};

export default SamplingTeam;
