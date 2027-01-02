/**
 * CODE Rx SOCIETY — Sampling: flexible team spinning.
 *
 * Pure functions only: no database, no clock, no network. Everything here is
 * about ONE question — *may this team spin now, and if not, what exactly has to
 * happen first?* — and it is answered from facts the caller has already read
 * from the authoritative game state.
 *
 * The policy is a versioned document stored on the game row:
 *
 *   {
 *     "version": 1,
 *     "anytime": false,          // false = the shipped turn order, unchanged
 *     "maxSpins": null,          // null = no configured maximum
 *     "conditionMode": "all",    // 'all' | 'any'
 *     "conditions": []           // empty = no extra requirements
 *   }
 *
 * Backward compatibility is the reason for the defaults: a game created before
 * this feature has no policy, reads as this document, and therefore keeps
 * playing exactly as it always did.
 *
 * Only condition types that can be decided from server-side game state are
 * implemented. `previous_task_completed` and `answer_correct` are deliberately
 * absent: SAMPLING has no task or question engine, and a condition that could
 * only be satisfied by the browser claiming it would be a hole, not a feature.
 */

// ---------------------------------------------------------------------------
// The policy document
// ---------------------------------------------------------------------------

export type SpinConditionType =
  | 'previous_outcome_resolved'
  | 'organiser_approval'
  | 'another_team_spun'
  | 'min_wait_seconds';

export type SpinCondition =
  | { type: 'previous_outcome_resolved' }
  | { type: 'organiser_approval' }
  | { type: 'another_team_spun' }
  | { type: 'min_wait_seconds'; seconds: number };

export type ConditionMode = 'all' | 'any';

export interface SpinPolicy {
  version: 1;
  anytime: boolean;
  maxSpins: number | null;
  conditionMode: ConditionMode;
  conditions: SpinCondition[];
}

export const SPIN_CONDITION_TYPES: SpinConditionType[] = [
  'previous_outcome_resolved',
  'organiser_approval',
  'another_team_spun',
  'min_wait_seconds',
];

/** Documented, not implemented — the UI must never offer these. */
export const UNSUPPORTED_CONDITION_TYPES = ['previous_task_completed', 'answer_correct'] as const;

export const SPIN_LIMITS = {
  /** A generous ceiling for a party game; a team cannot draw more than the pool. */
  maxSpins: 500,
  minWaitSeconds: 5,
  maxWaitSeconds: 3600,
  maxConditions: 8,
} as const;

export const DEFAULT_SPIN_POLICY: SpinPolicy = {
  version: 1,
  anytime: false,
  maxSpins: null,
  conditionMode: 'all',
  conditions: [],
};

/** The exact JSON a fresh or legacy game row carries. */
export const DEFAULT_SPIN_POLICY_JSON = JSON.stringify(DEFAULT_SPIN_POLICY);

export const CONDITION_LABEL: Record<SpinConditionType, string> = {
  previous_outcome_resolved: 'Your previous outcome is resolved',
  organiser_approval: 'The organiser approves your next spin',
  another_team_spun: 'Another team has spun since your last spin',
  min_wait_seconds: 'A minimum wait between your spins',
};

// ---------------------------------------------------------------------------
// Parsing and validation
// ---------------------------------------------------------------------------

export type SpinPolicyError = { ok: false; error: string };
export type SpinPolicyResult = { ok: true; policy: SpinPolicy } | SpinPolicyError;

const asBool = (value: unknown): boolean | null => {
  if (value === true || value === 1 || value === '1' || value === 'true') return true;
  if (value === false || value === 0 || value === '0' || value === 'false') return false;
  return null;
};

const collapseCondition = (raw: unknown): SpinCondition | null => {
  if (!raw || typeof raw !== 'object') {
    const single = String(raw ?? '').trim();
    return (SPIN_CONDITION_TYPES as string[]).includes(single) ? { type: single as SpinConditionType } as SpinCondition : null;
  }
  const entry = raw as Record<string, unknown>;
  const type = String(entry.type ?? entry.kind ?? '').trim();
  if (!(SPIN_CONDITION_TYPES as string[]).includes(type)) return null;
  if (type === 'min_wait_seconds') {
    const seconds = Number(entry.seconds ?? entry.value ?? entry.waitSeconds);
    if (!Number.isFinite(seconds)) return null;
    return { type: 'min_wait_seconds', seconds: Math.floor(seconds) };
  }
  return { type: type as Exclude<SpinConditionType, 'min_wait_seconds'> } as SpinCondition;
};

/**
 * Validates what an organiser asked for. Nothing is quietly coerced: a zero, a
 * negative, a fraction or a non-numeric maximum is an error, never "unlimited".
 */
export const parseSpinPolicyInput = (
  raw: unknown,
  options: { totalNumbers?: number } = {},
): SpinPolicyResult => {
  if (raw === undefined) return { ok: false, error: 'Send the spinning rules to save.' };
  if (raw === null) return { ok: true, policy: DEFAULT_SPIN_POLICY };
  if (typeof raw !== 'object') return { ok: false, error: 'The spinning rules must be an object.' };

  const body = raw as Record<string, unknown>;

  const anytimeRaw = body.anytime ?? body.spinAnytime ?? body.anyTeamCanSpin;
  let anytime = false;
  if (anytimeRaw !== undefined) {
    const parsed = asBool(anytimeRaw);
    if (parsed === null) return { ok: false, error: '“Allow any team to spin anytime” must be on or off.' };
    anytime = parsed;
  }

  // A maximum is either absent (no configured maximum) or a positive integer.
  const maxRaw = body.maxSpins ?? body.maximumSpins ?? body.spinLimit;
  let maxSpins: number | null = null;
  if (maxRaw !== undefined && maxRaw !== null && maxRaw !== '') {
    const maxEnabled = body.maxSpinsEnabled ?? body.maximumSpinsEnabled;
    const enabled = maxEnabled === undefined ? true : asBool(maxEnabled);
    if (enabled === null) return { ok: false, error: '“Maximum spins per team” must be on or off.' };
    if (!enabled) {
      if (maxRaw !== undefined && maxRaw !== null && String(maxRaw).trim() !== '') {
        return { ok: false, error: 'Turn the maximum off, or give it a whole number.' };
      }
      maxSpins = null;
    } else {
      const value = Number(maxRaw);
      if (!Number.isFinite(value) || Math.floor(value) !== value) {
        return { ok: false, error: 'The maximum spins per team must be a whole number.' };
      }
      if (value <= 0) {
        return { ok: false, error: 'The maximum spins per team must be at least 1. Leave it off for no maximum.' };
      }
      if (value > SPIN_LIMITS.maxSpins) {
        return { ok: false, error: `The maximum spins per team cannot be more than ${SPIN_LIMITS.maxSpins}.` };
      }
      if (options.totalNumbers && value > options.totalNumbers) {
        return {
          ok: false,
          error: `A team cannot spin more than the ${options.totalNumbers} numbers in this game.`,
        };
      }
      maxSpins = value;
    }
  }

  const modeRaw = String(body.conditionMode ?? body.mode ?? 'all').trim().toLowerCase();
  if (modeRaw !== 'all' && modeRaw !== 'any') {
    return { ok: false, error: 'Choose whether every next-spin condition must be met, or just one.' };
  }
  const conditionMode = modeRaw as ConditionMode;

  const rawConditions = body.conditions ?? body.nextSpinConditions ?? [];
  if (rawConditions !== null && !Array.isArray(rawConditions)) {
    return { ok: false, error: 'Next-spin conditions must be a list.' };
  }
  const list: SpinCondition[] = [];
  for (const entry of (rawConditions as unknown[]) || []) {
    const type = typeof entry === 'object' && entry !== null
      ? String((entry as Record<string, unknown>).type ?? (entry as Record<string, unknown>).kind ?? '').trim()
      : String(entry ?? '').trim();
    if ((UNSUPPORTED_CONDITION_TYPES as readonly string[]).includes(type)) {
      return {
        ok: false,
        error: 'That condition is not supported by this game engine — it needs a task or question system that SAMPLING does not have.',
      };
    }
    const parsed = collapseCondition(entry);
    if (!parsed) {
      return { ok: false, error: `“${type || 'that condition'}” is not a condition this game can check.` };
    }
    if (parsed.type === 'min_wait_seconds') {
      if (!Number.isFinite(parsed.seconds)
        || parsed.seconds < SPIN_LIMITS.minWaitSeconds
        || parsed.seconds > SPIN_LIMITS.maxWaitSeconds) {
        return {
          ok: false,
          error: `A waiting period must be between ${SPIN_LIMITS.minWaitSeconds} and ${SPIN_LIMITS.maxWaitSeconds} seconds.`,
        };
      }
    }
    if (list.some((existing) => existing.type === parsed.type)) {
      return { ok: false, error: `“${CONDITION_LABEL[parsed.type]}” is already in the list.` };
    }
    list.push(parsed);
  }
  if (list.length > SPIN_LIMITS.maxConditions) {
    return { ok: false, error: `Use at most ${SPIN_LIMITS.maxConditions} next-spin conditions.` };
  }

  return {
    ok: true,
    policy: { version: 1, anytime, maxSpins, conditionMode, conditions: list },
  };
};

/**
 * Reads a stored policy. A broken or unknown document falls back to the shipped
 * turn-taking behaviour — never to something more permissive than the organiser
 * asked for, and never to a blocker that would strand a live game.
 */
export const parseStoredSpinPolicy = (raw: string | null | undefined): SpinPolicy => {
  if (!raw) return DEFAULT_SPIN_POLICY;
  let parsed: unknown;
  try { parsed = JSON.parse(String(raw)); } catch { return DEFAULT_SPIN_POLICY; }
  if (!parsed || typeof parsed !== 'object') return DEFAULT_SPIN_POLICY;
  const body = parsed as Record<string, unknown>;

  const anytime = asBool(body.anytime) === true;
  const maxValue = Number(body.maxSpins);
  const maxSpins = Number.isInteger(maxValue) && maxValue > 0 && maxValue <= SPIN_LIMITS.maxSpins ? maxValue : null;
  const conditionMode: ConditionMode = String(body.conditionMode).toLowerCase() === 'any' ? 'any' : 'all';
  const conditions: SpinCondition[] = [];
  for (const entry of Array.isArray(body.conditions) ? body.conditions : []) {
    const parsedCondition = collapseCondition(entry);
    if (!parsedCondition) continue;
    if (parsedCondition.type === 'min_wait_seconds'
      && (!Number.isFinite(parsedCondition.seconds)
        || parsedCondition.seconds < SPIN_LIMITS.minWaitSeconds
        || parsedCondition.seconds > SPIN_LIMITS.maxWaitSeconds)) continue;
    if (conditions.some((existing) => existing.type === parsedCondition.type)) continue;
    conditions.push(parsedCondition);
  }
  return { version: 1, anytime, maxSpins, conditionMode, conditions };
};

// ---------------------------------------------------------------------------
// Condition evaluation
// ---------------------------------------------------------------------------

export interface ConditionFacts {
  /** turn_index of this team's previous draw; null means "no spin yet". */
  lastDrawTurn: number | null;
  /** Server time the previous draw was written (ms), from the game's own row. */
  lastDrawAtMs: number | null;
  /** Server "now" in ms. Never the participant's device clock. */
  nowMs: number;
  /** Claims on this team's previous draw that the TEAM has not settled yet. */
  pendingClaims: number;
  /** Did any OTHER team draw after this team's previous draw? */
  anotherTeamSpunSince: boolean;
  /** An organiser approval granted for the spin after `lastDrawTurn`. */
  approval: { id: number; grantedAtMs: number } | null;
}

export interface ConditionResult {
  type: SpinConditionType;
  label: string;
  satisfied: boolean;
  /** Short, participant-safe explanation. No organiser notes, ever. */
  detail: string;
  /** Seconds still to wait, when the condition is a waiting period. */
  waitSeconds?: number;
}

const seconds = (value: unknown): number => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.ceil(number)) : 0;
};

export const evaluateCondition = (condition: SpinCondition, facts: ConditionFacts): ConditionResult => {
  switch (condition.type) {
    case 'previous_outcome_resolved': {
      const satisfied = facts.pendingClaims <= 0;
      return {
        type: condition.type,
        label: CONDITION_LABEL[condition.type],
        satisfied,
        detail: satisfied
          ? 'Everything from your last number is settled.'
          : `You still have ${facts.pendingClaims === 1 ? 'an unclaimed reward' : `${facts.pendingClaims} unclaimed rewards`} from your last number. Claim it first.`,
      };
    }
    case 'organiser_approval': {
      const satisfied = Boolean(facts.approval);
      return {
        type: condition.type,
        label: CONDITION_LABEL[condition.type],
        satisfied,
        detail: satisfied
          ? 'The organiser has approved your next spin.'
          : 'Ask the organiser to approve your next spin.',
      };
    }
    case 'another_team_spun': {
      return {
        type: condition.type,
        label: CONDITION_LABEL[condition.type],
        satisfied: facts.anotherTeamSpunSince,
        detail: facts.anotherTeamSpunSince
          ? 'Another team has taken its spin.'
          : 'Another team has to spin before you can go again.',
      };
    }
    case 'min_wait_seconds': {
      const last = facts.lastDrawAtMs;
      const elapsed = last === null ? Number.POSITIVE_INFINITY : (facts.nowMs - last) / 1000;
      const remaining = Math.max(0, condition.seconds - elapsed);
      const satisfied = remaining <= 0;
      return {
        type: condition.type,
        label: CONDITION_LABEL[condition.type],
        satisfied,
        detail: satisfied
          ? `At least ${condition.seconds} seconds have passed since your last spin.`
          : `Wait ${seconds(remaining)} more second${seconds(remaining) === 1 ? '' : 's'}.`,
        waitSeconds: satisfied ? 0 : seconds(remaining),
      };
    }
    default:
      return { type: 'min_wait_seconds', label: 'A condition this game cannot check', satisfied: false, detail: '' };
  }
};

export interface ConditionEvaluation {
  /** True when this team may spin, so far as conditions are concerned. */
  satisfied: boolean;
  /** Conditions are about SUBSEQUENT spins: the first spin is never blocked. */
  firstSpin: boolean;
  mode: ConditionMode;
  items: ConditionResult[];
  /** Seconds until the soonest waiting period ends, when one is pending. */
  retryAfterSeconds: number | null;
}

export const evaluateConditions = (policy: SpinPolicy, facts: ConditionFacts): ConditionEvaluation => {
  if (!policy.conditions.length) {
    return { satisfied: true, firstSpin: facts.lastDrawTurn === null, mode: policy.conditionMode, items: [], retryAfterSeconds: null };
  }
  if (facts.lastDrawTurn === null) {
    // Nothing has happened yet: the conditions describe what must happen
    // BETWEEN spins, so the first one is always allowed.
    return {
      satisfied: true,
      firstSpin: true,
      mode: policy.conditionMode,
      items: policy.conditions.map((condition) => ({
        ...evaluateCondition(condition, facts),
        satisfied: true,
        detail: 'First spin — this applies after your next number.',
      })),
      retryAfterSeconds: null,
    };
  }
  const items = policy.conditions.map((condition) => evaluateCondition(condition, facts));
  const satisfied = policy.conditionMode === 'any'
    ? items.some((item) => item.satisfied)
    : items.every((item) => item.satisfied);
  const waits = items
    .filter((item) => !item.satisfied && typeof item.waitSeconds === 'number')
    .map((item) => Number(item.waitSeconds));
  const retryAfterSeconds = !satisfied && waits.length ? Math.max(...waits) : null;
  return { satisfied, firstSpin: false, mode: policy.conditionMode, items, retryAfterSeconds };
};

// ---------------------------------------------------------------------------
// Reason codes
// ---------------------------------------------------------------------------

export type SpinReasonCode =
  | 'GAME_NOT_ACTIVE'
  | 'TEAM_NOT_ELIGIBLE'
  | 'WAITING_FOR_TURN'
  | 'SPIN_LIMIT_REACHED'
  | 'NO_NUMBERS_AVAILABLE'
  | 'PREVIOUS_OUTCOME_PENDING'
  | 'ORGANISER_APPROVAL_REQUIRED'
  | 'ANOTHER_TEAM_SPIN_REQUIRED'
  | 'WAITING_PERIOD_NOT_ELAPSED';

/** A condition's own reason code, so the UI can name the blocker precisely. */
export const conditionReasonCode = (type: SpinConditionType): SpinReasonCode => {
  switch (type) {
    case 'previous_outcome_resolved': return 'PREVIOUS_OUTCOME_PENDING';
    case 'organiser_approval': return 'ORGANISER_APPROVAL_REQUIRED';
    case 'another_team_spun': return 'ANOTHER_TEAM_SPIN_REQUIRED';
    case 'min_wait_seconds': return 'WAITING_PERIOD_NOT_ELAPSED';
    default: return 'TEAM_NOT_ELIGIBLE';
  }
};

export const REASON_LABEL: Record<SpinReasonCode, string> = {
  GAME_NOT_ACTIVE: 'The game is not running',
  TEAM_NOT_ELIGIBLE: 'This team cannot spin',
  WAITING_FOR_TURN: 'Waiting for your turn',
  SPIN_LIMIT_REACHED: 'All spins used',
  NO_NUMBERS_AVAILABLE: 'Every number has been drawn',
  PREVIOUS_OUTCOME_PENDING: 'Your last outcome is still open',
  ORGANISER_APPROVAL_REQUIRED: 'The organiser has to approve',
  ANOTHER_TEAM_SPIN_REQUIRED: 'Another team has to spin first',
  WAITING_PERIOD_NOT_ELAPSED: 'Still in the waiting period',
};

/** The organiser-facing summary of the policy, safe to send to a team. */
export const spinPolicyView = (policy: SpinPolicy) => ({
  anytime: policy.anytime,
  maxSpins: policy.maxSpins,
  conditionMode: policy.conditionMode,
  conditions: policy.conditions.map((condition) => ({
    type: condition.type,
    label: CONDITION_LABEL[condition.type],
    ...(condition.type === 'min_wait_seconds' ? { seconds: condition.seconds } : {}),
  })),
  /** Stated plainly so a participant knows the rules, not the internals. */
  summary: policy.anytime
    ? 'Any team may spin whenever it is eligible.'
    : 'Teams spin in turn order.',
});

export const describeSpinPolicy = (policy: SpinPolicy): string[] => {
  const lines: string[] = [policy.anytime
    ? 'Any team may spin at any time, as long as it is eligible.'
    : 'Teams spin in turn order — the shipped behaviour.'];
  lines.push(policy.maxSpins === null
    ? 'No limit on how many times a team may spin.'
    : `Each team may spin at most ${policy.maxSpins} time${policy.maxSpins === 1 ? '' : 's'}.`);
  if (!policy.conditions.length) {
    lines.push('No extra conditions between spins.');
  } else {
    lines.push(`${policy.conditionMode === 'all' ? 'Every' : 'At least one'} of these must be true before a team spins again:`);
    for (const condition of policy.conditions) {
      lines.push(`· ${CONDITION_LABEL[condition.type]}${condition.type === 'min_wait_seconds' ? ` (${condition.seconds}s)` : ''}`);
    }
  }
  lines.push('The game still ends only when the organiser ends it.');
  return lines;
};
