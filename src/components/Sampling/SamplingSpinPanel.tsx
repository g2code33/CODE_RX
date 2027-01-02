import { useEffect, useMemo, useState } from 'react';
import { CheckCheck, Clock, Dices, Gauge, Save, ShieldCheck, Undo2 } from 'lucide-react';
import {
  sampling,
  type OrganizerGameBundle,
  type SpinPolicy,
  type TeamSpinState,
} from '../../lib/sampling';
import { DEFAULT_SPIN_POLICY, SpinRulesEditor } from './SpinRulesEditor';

/**
 * CODE Rx — Sampling: the organiser's flexible-spinning panel.
 *
 * Two jobs, both on the existing monitor: save the rules, and answer the one
 * question a limit raises — "who can still spin?". It never offers to end the
 * game; completion stays on the lifecycle controls above it.
 */

const policyFrom = (bundle: OrganizerGameBundle | null): SpinPolicy => {
  const view = bundle?.spinning?.policy ?? bundle?.game?.spinning;
  if (!view) return DEFAULT_SPIN_POLICY;
  return {
    anytime: view.anytime,
    maxSpins: view.maxSpins,
    conditionMode: view.conditionMode,
    conditions: (view.conditions || []).map((condition) => (
      condition.type === 'min_wait_seconds'
        ? { type: 'min_wait_seconds' as const, seconds: Number(condition.seconds ?? 30) }
        : { type: condition.type } as SpinPolicy['conditions'][number]
    )),
  };
};

const samePolicy = (a: SpinPolicy, b: SpinPolicy) => JSON.stringify(a) === JSON.stringify(b);

const spinTone = (state: TeamSpinState | null | undefined): { label: string; tone: string } => {
  if (!state) return { label: 'No rules', tone: 'slate' };
  if (state.eligible) return { label: 'Can spin', tone: 'emerald' };
  switch (state.code) {
    case 'SPIN_LIMIT_REACHED': return { label: 'Out of spins', tone: 'gold' };
    case 'ORGANISER_APPROVAL_REQUIRED': return { label: 'Needs your approval', tone: 'amber' };
    case 'WAITING_PERIOD_NOT_ELAPSED': return { label: 'Waiting period', tone: 'amber' };
    case 'PREVIOUS_OUTCOME_PENDING': return { label: 'Unclaimed reward', tone: 'amber' };
    case 'ANOTHER_TEAM_SPIN_REQUIRED': return { label: 'Needs another team', tone: 'amber' };
    case 'WAITING_FOR_TURN': return { label: 'Waiting for turn', tone: 'slate' };
    case 'GAME_NOT_ACTIVE': return { label: 'Game not running', tone: 'slate' };
    case 'NO_NUMBERS_AVAILABLE': return { label: 'Pool empty', tone: 'slate' };
    default: return { label: state.reasonLabel || 'Blocked', tone: 'slate' };
  }
};

const TONE_CLASS: Record<string, string> = {
  emerald: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  gold: 'bg-amber-100 text-amber-900 border-amber-300',
  slate: 'bg-slate-50 text-slate-600 border-slate-200',
};

export const SamplingSpinPanel = ({
  bundle,
  onFlash,
  onReload,
}: {
  bundle: OrganizerGameBundle;
  onFlash: (message: string) => void;
  onReload: (bundle: OrganizerGameBundle) => void;
}) => {
  const [draft, setDraft] = useState<SpinPolicy>(() => policyFrom(bundle));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState<number | null>(null);

  // A reload from the monitor must not overwrite edits the organiser is making.
  const saved = useMemo(() => policyFrom(bundle), [bundle]);
  useEffect(() => {
    setDraft((current) => (samePolicy(current, saved) ? current : saved));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(saved)]);

  const locked = Boolean(bundle.game.archivedAt) || bundle.game.status === 'completed' || bundle.game.status === 'ended';
  const dirty = !samePolicy(draft, saved);
  const summary = bundle.spinning?.summary;
  const approvalConfigured = saved.conditions.some((condition) => condition.type === 'organiser_approval');

  const save = async () => {
    if (busy || locked) return;
    setBusy(true);
    setError(null);
    try {
      const next = await sampling.setSpinPolicy(bundle.game.id, draft);
      onReload(next);
      onFlash('Spinning rules saved. Every change is recorded in the game history.');
    } catch (failure: any) {
      setError(failure?.message || 'The rules could not be saved.');
    } finally { setBusy(false); }
  };

  const approve = async (teamId: number) => {
    if (approving !== null) return;
    setApproving(teamId);
    setError(null);
    try {
      const result = await sampling.approveSpin(bundle.game.id, teamId);
      onReload(result.bundle);
      onFlash(result.approval.created
        ? `Approved ${result.approval.teamName}’s next spin. It is spent by that one spin.`
        : `${result.approval.teamName} already has a live approval.`);
    } catch (failure: any) {
      setError(failure?.message || 'That approval could not be recorded.');
    } finally { setApproving(null); }
  };

  const revoke = async (teamId: number) => {
    if (approving !== null) return;
    setApproving(teamId);
    setError(null);
    try {
      const result = await sampling.revokeSpinApproval(bundle.game.id, teamId);
      onReload(result.bundle);
      onFlash(result.revoked ? 'Approval withdrawn.' : 'There was no live approval to withdraw.');
    } catch (failure: any) {
      setError(failure?.message || 'That approval could not be withdrawn.');
    } finally { setApproving(null); }
  };

  return (
    <div data-testid="sampling-spin-panel" data-anytime={saved.anytime ? 'on' : 'off'}>
      <div className="grid gap-3 lg:grid-cols-[1.1fr_0.9fr]">
        <div>
          <SpinRulesEditor
            value={draft}
            onChange={setDraft}
            totalNumbers={bundle.game.totalNumbers}
            disabled={busy || locked}
            compact
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="sampling-button sampling-button--gold"
              onClick={() => void save()}
              disabled={busy || !dirty || locked}
              data-testid="sampling-spin-save"
            >
              <Save className="h-3.5 w-3.5" /> {busy ? 'Saving…' : dirty ? 'Save spinning rules' : 'Saved'}
            </button>
            {dirty && (
              <button type="button" className="sampling-button sampling-button--ghost" onClick={() => setDraft(saved)} disabled={busy}
                data-testid="sampling-spin-revert">
                <Undo2 className="h-3.5 w-3.5" /> Undo changes
              </button>
            )}
            {locked && <span className="text-[11px] font-semibold text-slate-500">This game is finished — its rules are history.</span>}
          </div>
          {error && (
            <p className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700" data-testid="sampling-spin-error">{error}</p>
          )}
        </div>

        <section className="sampling-card" data-testid="sampling-spin-teams">
          <div className="sampling-row">
            <p className="flex items-center gap-1.5 text-sm font-black text-slate-900">
              <Gauge className="h-4 w-4 text-emerald-700" /> Who can still spin
            </p>
            <span className="sampling-pill sampling-pill--active">{bundle.teams.length} teams</span>
          </div>

          <p className="mt-1 text-[11px] font-semibold text-slate-500" data-testid="sampling-spin-summary">
            {summary
              ? `${summary.eligible} of ${summary.teams} teams can spin now · ${summary.exhausted} out of spins${summary.awaitingConditions ? ` · ${summary.awaitingConditions} waiting on a condition` : ''}.`
              : 'No team summary yet.'}
          </p>

          <div className="mt-2 grid gap-1.5">
            {bundle.teams.map((team) => {
              const state = team.spin ?? null;
              const tone = spinTone(state);
              const approved = Boolean(state && state.approvalRequired && !state.approvalPending);
              return (
                <div key={team.id} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                  data-testid={`sampling-spin-team-${team.id}`}
                  data-eligible={state?.eligible ? 'true' : 'false'}
                  data-code={state?.code || ''}>
                  <div className="flex items-center gap-2">
                    <span className="truncate text-xs font-black text-slate-800">{team.name}</span>
                    <span className={`rounded-full border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${TONE_CLASS[tone.tone]}`}
                      data-testid={`sampling-spin-team-state-${team.id}`}>
                      {tone.label}
                    </span>
                    <span className="ml-auto shrink-0 text-[10px] font-black text-slate-500" data-testid={`sampling-spin-team-count-${team.id}`}>
                      {state?.maxSpins === null || state?.maxSpins === undefined
                        ? `${state?.count ?? team.drawCount} spins`
                        : `${state?.count ?? 0} of ${state?.maxSpins}`}
                    </span>
                  </div>
                  {state?.code && state.message && (
                    <p className="mt-0.5 text-[10px] font-semibold text-slate-500">{state.message}</p>
                  )}
                  {approvalConfigured && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {approved ? (
                        <>
                          <span className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-emerald-700">
                            <CheckCheck className="h-3 w-3" /> Approved
                          </span>
                          <button type="button" className="sampling-button sampling-button--ghost py-0.5 text-[10px]"
                            onClick={() => void revoke(team.id)} disabled={approving !== null}
                            data-testid={`sampling-spin-revoke-${team.id}`}>
                            Withdraw
                          </button>
                        </>
                      ) : (
                        <button type="button" className="sampling-button py-0.5 text-[10px]"
                          onClick={() => void approve(team.id)} disabled={approving !== null || locked}
                          data-testid={`sampling-spin-approve-${team.id}`}>
                          <ShieldCheck className="h-3 w-3" /> {approving === team.id ? 'Approving…' : 'Approve next spin'}
                        </button>
                      )}
                    </div>
                  )}
                  {state && state.retryAfterSeconds !== null && state.retryAfterSeconds !== undefined && (
                    <p className="mt-0.5 flex items-center gap-1 text-[10px] font-semibold text-amber-700" data-testid={`sampling-spin-team-wait-${team.id}`}>
                      <Clock className="h-3 w-3" /> {state.retryAfterSeconds}s left
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-2 text-[10px] font-semibold text-emerald-800"
            data-testid="sampling-spin-completion-note">
            <Dices className="mt-0.5 h-3 w-3 shrink-0" />
            {summary?.allExhausted
              ? 'Every team has used its spins. The game stays open — end it yourself when you are ready.'
              : String(summary?.completion || 'Only the organiser can end or complete a game.')}
          </p>
        </section>
      </div>
    </div>
  );
};

export default SamplingSpinPanel;
