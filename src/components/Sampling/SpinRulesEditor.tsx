import { useMemo } from 'react';
import { AlertTriangle, Check, Clock, Dices, Gauge, Info, Users } from 'lucide-react';
import type { SpinCondition, SpinConditionType, SpinPolicy } from '../../lib/sampling';

/**
 * CODE Rx — Sampling: the flexible team spinning editor.
 *
 * One controlled component, used twice: in the creation screen and on the live
 * game monitor. It only shapes the document — the server validates every field
 * again, so nothing here is a security boundary, and no condition type is
 * offered that the engine cannot actually check.
 */

export const SUPPORTED_CONDITIONS: Array<{
  type: SpinConditionType;
  label: string;
  detail: string;
  icon: typeof Clock;
}> = [
  {
    type: 'previous_outcome_resolved',
    label: 'Previous outcome resolved',
    detail: 'The team must claim any reward it drew before it can spin again.',
    icon: Check,
  },
  {
    type: 'organiser_approval',
    label: 'Organiser approval',
    detail: 'You approve each next spin yourself, one at a time, from the monitor.',
    icon: Gauge,
  },
  {
    type: 'another_team_spun',
    label: 'Another team has spun',
    detail: 'No team gets two spins in a row while somebody else is waiting.',
    icon: Users,
  },
  {
    type: 'min_wait_seconds',
    label: 'Minimum wait between spins',
    detail: 'A pause measured on the server clock, not on the player’s phone.',
    icon: Clock,
  },
];

export const DEFAULT_SPIN_POLICY: SpinPolicy = {
  anytime: false,
  maxSpins: null,
  conditionMode: 'all',
  conditions: [],
};

const has = (policy: SpinPolicy, type: SpinConditionType) =>
  policy.conditions.some((condition) => condition.type === type);

const toggleCondition = (policy: SpinPolicy, type: SpinConditionType): SpinPolicy => {
  if (has(policy, type)) {
    return { ...policy, conditions: policy.conditions.filter((condition) => condition.type !== type) };
  }
  const next: SpinCondition = type === 'min_wait_seconds' ? { type, seconds: 30 } : { type } as SpinCondition;
  return { ...policy, conditions: [...policy.conditions, next] };
};

/** The plain-language preview, so the organiser saves what they meant. */
export const describePolicy = (policy: SpinPolicy): string[] => {
  const lines: string[] = [policy.anytime
    ? 'Any team may spin whenever it is eligible — the turn order is off.'
    : 'Teams spin in turn order, exactly as before.'];
  lines.push(policy.maxSpins === null
    ? 'No limit on how many times a team may spin.'
    : `Each team may spin at most ${policy.maxSpins} time${policy.maxSpins === 1 ? '' : 's'}.`);
  if (!policy.conditions.length) {
    lines.push('No extra conditions between spins.');
  } else {
    const list = policy.conditions
      .map((condition) => SUPPORTED_CONDITIONS.find((entry) => entry.type === condition.type)?.label || condition.type)
      .join(policy.conditionMode === 'all' ? ' AND ' : ' OR ');
    lines.push(`${policy.conditionMode === 'all' ? 'All' : 'At least one'} of: ${list}.`);
  }
  lines.push('The first spin is never blocked, and only you can end the game.');
  return lines;
};

export const SpinRulesEditor = ({
  value,
  onChange,
  totalNumbers,
  disabled = false,
  compact = false,
}: {
  value: SpinPolicy;
  onChange: (next: SpinPolicy) => void;
  /** The pool size, so the maximum cannot promise more spins than numbers. */
  totalNumbers?: number;
  disabled?: boolean;
  compact?: boolean;
}) => {
  const cap = Math.min(500, Math.max(1, Math.floor(Number(totalNumbers) || 500)));
  const waitCondition = value.conditions.find((condition) => condition.type === 'min_wait_seconds');
  const waitSeconds = waitCondition && waitCondition.type === 'min_wait_seconds' ? waitCondition.seconds : 30;
  const limitEnabled = value.maxSpins !== null;
  const summary = useMemo(() => describePolicy(value), [value]);

  const patch = (next: Partial<SpinPolicy>) => onChange({ ...value, ...next });

  return (
    <section
      className={compact ? 'sampling-card sampling-rules' : 'sampling-card sampling-rules mt-3'}
      data-testid="sampling-rules"
      data-anytime={value.anytime ? 'on' : 'off'}
      data-max-spins={value.maxSpins === null ? 'none' : String(value.maxSpins)}
    >
      <div className="sampling-row">
        <p className="text-sm font-black text-slate-900">Flexible team spinning</p>
        <span className="sampling-pill sampling-pill--active">{value.anytime ? 'Any team, anytime' : 'Turn order'}</span>
      </div>
      <p className="mt-1 text-[11px] font-semibold text-slate-500">
        Optional rules on top of the draw engine. Leave everything off and the game plays exactly as it always has.
      </p>

      {/* A. spin anytime --------------------------------------------------- */}
      <div className="mt-3 grid gap-2">
        <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-emerald-700"
            checked={value.anytime}
            disabled={disabled}
            onChange={(event) => patch({ anytime: event.target.checked })}
            data-testid="sampling-rules-anytime"
          />
          <span>
            <span className="block text-xs font-black text-slate-800">Allow any team to spin anytime</span>
            <span className="block text-[11px] font-semibold text-slate-500">
              On: every team may spin when it is eligible, without waiting its turn. Off: the normal turn order, unchanged.
            </span>
          </span>
        </label>

        {/* B. maximum spins per team -------------------------------------- */}
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-emerald-700"
              checked={limitEnabled}
              disabled={disabled}
              onChange={(event) => patch({ maxSpins: event.target.checked ? Math.min(3, cap) : null })}
              data-testid="sampling-rules-limit-toggle"
            />
            <span>
              <span className="block text-xs font-black text-slate-800">Limit how many times a team may spin</span>
              <span className="block text-[11px] font-semibold text-slate-500">
                Off means no configured maximum. A limit never ends the game — it only closes that team’s turns.
              </span>
            </span>
          </label>
          {limitEnabled && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label className="sampling-label mb-0" htmlFor="sampling-rules-limit">Maximum spins per team</label>
              <input
                id="sampling-rules-limit"
                type="number"
                min={1}
                max={cap}
                step={1}
                className="sampling-input w-24"
                value={value.maxSpins ?? 1}
                disabled={disabled}
                onChange={(event) => {
                  const raw = Number(event.target.value);
                  const next = Number.isFinite(raw) ? Math.floor(raw) : 1;
                  patch({ maxSpins: Math.max(1, Math.min(cap, next)) });
                }}
                data-testid="sampling-rules-limit"
              />
              <span className="text-[11px] font-semibold text-slate-500">between 1 and {cap}</span>
            </div>
          )}
        </div>
      </div>

      {/* C. next-spin conditions ------------------------------------------- */}
      <div className="mt-3">
        <p className="sampling-label">Before a team spins again</p>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {SUPPORTED_CONDITIONS.map((condition) => {
            const Icon = condition.icon;
            const on = has(value, condition.type);
            return (
              <label
                key={condition.type}
                className={`flex items-start gap-2 rounded-xl border px-3 py-2 ${
                  on ? 'border-emerald-300 bg-emerald-50/70' : 'border-slate-200 bg-white'
                }`}
                data-testid={`sampling-rules-condition-${condition.type}`}
                data-active={on ? 'true' : 'false'}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-emerald-700"
                  checked={on}
                  disabled={disabled}
                  onChange={() => onChange(toggleCondition(value, condition.type))}
                />
                <span>
                  <span className="flex items-center gap-1 text-[11px] font-black text-slate-800">
                    <Icon className="h-3 w-3 text-emerald-700" /> {condition.label}
                  </span>
                  <span className="block text-[10px] font-semibold leading-snug text-slate-500">{condition.detail}</span>
                </span>
              </label>
            );
          })}
        </div>

        {!value.conditions.length && (
          <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-slate-50 px-2.5 py-2 text-[11px] font-semibold text-slate-600"
            data-testid="sampling-rules-empty">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            No conditions — a team may spin again as soon as the other rules allow it.
          </p>
        )}

        {has(value, 'min_wait_seconds') && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <label className="sampling-label mb-0" htmlFor="sampling-rules-wait">Wait after a team’s own spin</label>
            <input
              id="sampling-rules-wait"
              type="number"
              min={5}
              max={3600}
              step={5}
              className="sampling-input w-24"
              value={waitSeconds}
              disabled={disabled}
              onChange={(event) => {
                const raw = Number(event.target.value);
                const next = Number.isFinite(raw) ? Math.floor(raw) : 30;
                onChange({
                  ...value,
                  conditions: value.conditions.map((condition) => (
                    condition.type === 'min_wait_seconds'
                      ? { type: 'min_wait_seconds' as const, seconds: Math.max(5, Math.min(3600, next)) }
                      : condition
                  )),
                });
              }}
              data-testid="sampling-rules-wait-seconds"
            />
            <span className="text-[11px] font-semibold text-slate-500">seconds (server clock)</span>
          </div>
        )}

        {value.conditions.length > 1 && (
          <div className="mt-2 rounded-xl border border-slate-200 bg-white px-3 py-2" data-testid="sampling-rules-mode">
            <span className="sampling-label mb-1">How many of them must be met?</span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                className={`sampling-button ${value.conditionMode === 'all' ? 'sampling-button--gold' : 'sampling-button--ghost'}`}
                disabled={disabled}
                onClick={() => patch({ conditionMode: 'all' })}
                data-testid="sampling-rules-mode-all"
                aria-pressed={value.conditionMode === 'all'}
              >
                All of them
              </button>
              <button
                type="button"
                className={`sampling-button ${value.conditionMode === 'any' ? 'sampling-button--gold' : 'sampling-button--ghost'}`}
                disabled={disabled}
                onClick={() => patch({ conditionMode: 'any' })}
                data-testid="sampling-rules-mode-any"
                aria-pressed={value.conditionMode === 'any'}
              >
                Any one of them
              </button>
            </div>
          </div>
        )}
      </div>

      {/* The summary the organiser reads before saving. */}
      <div className="mt-3 rounded-xl bg-emerald-50/80 px-3 py-2" data-testid="sampling-rules-summary">
        <p className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-emerald-800">
          <Dices className="h-3 w-3" /> In this game
        </p>
        <ul className="mt-1 grid gap-0.5">
          {summary.map((line, index) => (
            <li key={index} className="text-[11px] font-semibold text-emerald-900">· {line}</li>
          ))}
        </ul>
      </div>

      {value.maxSpins !== null && totalNumbers !== undefined && value.maxSpins * 1 > totalNumbers && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-2 text-[11px] font-bold text-amber-800">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          A team cannot spin more than the {totalNumbers} numbers in this game.
        </p>
      )}
    </section>
  );
};

export default SpinRulesEditor;
