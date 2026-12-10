/**
 * CodeRx Business Solutions — the compatibility engine.
 *
 * Pure. No database, no Hono, no React, no clock of its own. `now` is passed in.
 * That is deliberate: this is the one piece of the division whose correctness is
 * a *decision procedure*, so it must be testable against a table of cases rather
 * than inferred from what a page happens to render.
 *
 * The three states
 * ----------------
 *   confirmed           an unexpired rule says so, and says why
 *   recommended         an unexpired rule recommends it (works, but not asserted)
 *   needs_verification  no rule, or a rule that has lapsed
 *
 * What this engine will NEVER do, because the brief forbids it and because each
 * one would be a false statement to a customer:
 *
 *   · **No default-positive.** Absence of a rule is `needs_verification`, never
 *     `confirmed`. There is no "probably fine" state.
 *   · **No inference from matching categories.** Two products being "POS
 *     Devices" says nothing about whether they work together. Categories are
 *     display metadata, not evidence.
 *   · **No transitive inference.** A↔B and B↔C say nothing about A↔C. Union
 *     logic over a graph is how a catalogue starts lying at scale.
 *   · **No negative inference.** The absence of a rule never produces
 *     "incompatible". There is no such state: the third state exists precisely
 *     to avoid a false binary. We say "we have not confirmed this", never
 *     "this does not work".
 *
 * Resolution order (first match wins, and it is *narrowest first*):
 *   1. the exact pair, in either direction (a rule is not directional for
 *      compatibility purposes — "the scanner works with the till" is the same
 *      fact as "the till works with the scanner")
 *   2. descended: a subject/target pair where one side is the product and the
 *      other is one of its options/variants — the rule was written about the
 *      option, so it still answers for the product
 *   3. nothing → needs_verification with reason `no_rule`
 *
 * Expiry is evaluated **on read**, against the `now` passed in. A rule that has
 * lapsed yields `needs_verification` with `reason: 'expired_rule'` and keeps its
 * caveat, so the UI can say the honest thing: we confirmed this once, the
 * confirmation has lapsed.
 */

export type CompatibilityState = 'confirmed' | 'recommended' | 'needs_verification';

export type CompatibilityBasis =
  | 'manufacturer_document'
  | 'supplier_statement'
  | 'internal_test'
  | 'observed';

export type CompatibilityReason = 'exact_rule' | 'descended_rule' | 'expired_rule' | 'no_rule';

/** One row of `business_compatibility_rules`, as the evaluator needs it. */
export interface CompatibilityRule {
  ruleId: string;
  subjectType: 'product' | 'variant' | 'option';
  subjectId: string;
  targetType: 'product' | 'variant' | 'option';
  targetId: string;
  state: CompatibilityState;
  caveatText?: string | null;
  basis: CompatibilityBasis;
  expiresAt?: string | null;
}

/** What the customer is asking about. */
export interface CompatibilitySubject {
  type: 'product' | 'variant' | 'option';
  id: string;
}

export interface CompatibilityResult {
  state: CompatibilityState;
  /** Shown to the customer verbatim. Never a generic string. */
  caveat?: string;
  basis?: CompatibilityBasis;
  ruleId?: string;
  reason: CompatibilityReason;
  /** True when a rule existed but had lapsed — the UI says so differently. */
  lapsed?: boolean;
}

/**
 * Basis in the words a customer can act on.
 *
 * Internal vocabulary (`supplier_statement`) is not shown raw: it is accurate
 * but meaningless to a shopkeeper. The wording states *who* confirmed it, which
 * is what makes "confirmed" a claim rather than a colour.
 */
export const BASIS_LABEL: Record<CompatibilityBasis, string> = {
  manufacturer_document: 'Confirmed against the manufacturer’s documentation',
  supplier_statement: 'Confirmed by our supplier',
  internal_test: 'Confirmed by testing the pair ourselves',
  observed: 'Confirmed in a working installation',
};

export const STATE_LABEL: Record<CompatibilityState, string> = {
  confirmed: 'Confirmed compatible',
  recommended: 'Recommended',
  needs_verification: 'Requires verification',
};

/**
 * What each state means, in plain sentences. `needs_verification` deliberately
 * does not say "incompatible" — we do not know that, and saying it would cost
 * the business a sale it could have served.
 */
export const STATE_EXPLANATION: Record<CompatibilityState, string> = {
  confirmed:
    'We have confirmed these work together. The basis for that confirmation is shown with it.',
  recommended:
    'This combination is one we recommend, but it is a recommendation rather than a tested confirmation.',
  needs_verification:
    'We have not confirmed these work together. Ask us and we will check before anything is quoted.',
};

const samePair = (rule: CompatibilityRule, a: CompatibilitySubject, b: CompatibilitySubject): boolean => {
  const forward = rule.subjectType === a.type && rule.subjectId === a.id
    && rule.targetType === b.type && rule.targetId === b.id;
  // Compatibility is symmetric as a fact. Storing it once and matching both ways
  // is what lets the unique index stay one-rule-per-pair.
  const reverse = rule.subjectType === b.type && rule.subjectId === b.id
    && rule.targetType === a.type && rule.targetId === a.id;
  return forward || reverse;
};

/**
 * A descended match: the rule names an option/variant on one side, and that
 * option belongs to the product the customer is asking about.
 *
 * `ownerOf` resolves an option/variant id to the product it belongs to. It is
 * passed in rather than queried, so the engine stays pure and the caller decides
 * where ownership comes from. When it returns null the descent simply does not
 * apply — no guessing.
 */
const descendedPair = (
  rule: CompatibilityRule,
  a: CompatibilitySubject,
  b: CompatibilitySubject,
  ownerOf: (type: 'variant' | 'option', id: string) => string | null,
): boolean => {
  const ruleMatchesSubject = (subject: CompatibilitySubject, rType: string, rId: string): boolean => {
    if (subject.type === rType && subject.id === rId) return true;
    // The customer asked about a *product*; the rule is about its *option*.
    if (rType === 'product' || subject.type !== 'product') return false;
    const owner = ownerOf(rType as 'variant' | 'option', rId);
    return owner !== null && owner === subject.id;
  };

  return ruleMatchesSubject(a, rule.subjectType, rule.subjectId)
    && ruleMatchesSubject(b, rule.targetType, rule.targetId);
};

const isExpired = (rule: CompatibilityRule, now: Date): boolean => {
  if (!rule.expiresAt) return false;
  const expiry = new Date(rule.expiresAt);
  if (Number.isNaN(expiry.getTime())) return false; // unparseable is treated as "no expiry" only because it is admin data; it never *grants* a state on its own
  return expiry.getTime() <= now.getTime();
};

export interface EvaluateOptions {
  /** Ownership lookup for descended matches. Omit to disable descent entirely. */
  ownerOf?: (type: 'variant' | 'option', id: string) => string | null;
}

/**
 * Evaluate one pair.
 *
 * Precedence among *matching* rules: a live `confirmed` beats a live
 * `recommended`, which beats a lapsed rule of any state. A lapsed `confirmed`
 * does not become `recommended` — it becomes `needs_verification`, because the
 * confirmation is the thing that lapsed.
 */
export const evaluatePair = (
  a: CompatibilitySubject,
  b: CompatibilitySubject,
  rules: CompatibilityRule[],
  now: Date,
  options: EvaluateOptions = {},
): CompatibilityResult => {
  // A pair with itself is not a compatibility question.
  if (a.type === b.type && a.id === b.id) {
    return { state: 'needs_verification', reason: 'no_rule' };
  }

  const ownerOf = options.ownerOf;
  // A caller that could not load rules must not be turned into a positive
  // answer by a crash, and must not be turned into one by a default either.
  // No rules means no evidence, which is `needs_verification`.
  const allRules = Array.isArray(rules) ? rules : [];

  // 1. Exact pairs, narrowest scope first.
  const exact = allRules.filter((rule) => samePair(rule, a, b));

  // 2. Descended matches, only when an ownership lookup was supplied.
  const descended = ownerOf
    ? allRules.filter((rule) => !samePair(rule, a, b) && descendedPair(rule, a, b, ownerOf))
    : [];

  const live = (list: CompatibilityRule[]) => list.filter((rule) => !isExpired(rule, now));

  const asResult = (rule: CompatibilityRule, reason: CompatibilityReason): CompatibilityResult => ({
    state: rule.state,
    caveat: rule.caveatText || undefined,
    basis: rule.basis,
    ruleId: rule.ruleId,
    reason,
  });

  const exactLive = live(exact);
  const confirmedLive = exactLive.find((rule) => rule.state === 'confirmed');
  if (confirmedLive) return asResult(confirmedLive, 'exact_rule');
  const recommendedLive = exactLive.find((rule) => rule.state === 'recommended');
  if (recommendedLive) return asResult(recommendedLive, 'exact_rule');

  const descendedLive = live(descended);
  const confirmedDescended = descendedLive.find((rule) => rule.state === 'confirmed');
  if (confirmedDescended) return asResult(confirmedDescended, 'descended_rule');
  const recommendedDescended = descendedLive.find((rule) => rule.state === 'recommended');
  if (recommendedDescended) return asResult(recommendedDescended, 'descended_rule');

  // 3. A rule existed but every candidate has lapsed. Say so — it is different
  //    from never having confirmed it, and the difference is the customer's to
  //    know before they assume we are being careless either way.
  const lapsed = exact[0] || descended[0];
  if (lapsed) {
    return {
      state: 'needs_verification',
      reason: 'expired_rule',
      lapsed: true,
      caveat: lapsed.caveatText || undefined,
      basis: lapsed.basis,
      ruleId: lapsed.ruleId,
    };
  }

  return { state: 'needs_verification', reason: 'no_rule' };
};

/**
 * Evaluate a set of pairs — what `/api/business/compatibility/check` answers.
 *
 * A pair that repeats or reverses an earlier one is answered from the same
 * computation. There is no union logic across pairs: each pair stands alone, so
 * three items that pairwise work do not combine into a fourth claim.
 */
export const evaluatePairs = (
  pairs: Array<{ a: CompatibilitySubject; b: CompatibilitySubject }>,
  rules: CompatibilityRule[],
  now: Date,
  options: EvaluateOptions = {},
): CompatibilityResult[] => pairs.map((pair) => evaluatePair(pair.a, pair.b, rules, now, options));
