/**
 * CODE Rx SOCIETY — Sampling claim rules (M3).
 *
 * Pure functions only: no database, no network, no clock.
 *
 * The product principle this module encodes:
 *
 *   "A successful draw must not automatically mean a physical reward has been
 *    delivered."
 *
 * So a draw does not "complete" a reward. It creates ONE claim record whose
 * owner is the team that validly drew the number, and whose status starts at
 * `pending`. Everything after that — collection, verification, fulfilment,
 * expiry, disputes — is a state transition that must be recorded, and the
 * transitions a participant may perform are deliberately tiny:
 *
 *   pending → claimed     only the owning team, only when the consignment's
 *                         claim policy does not demand organiser verification.
 *
 * `claimed → fulfilled` and every dispute/cancel/expire path belong to the
 * claims workspace (M4); they are refused here rather than half-implemented.
 */

// ---------------------------------------------------------------------------
// Statuses (spec §2.3)
// ---------------------------------------------------------------------------

export type ClaimStatus = 'pending' | 'claimed' | 'fulfilled' | 'expired' | 'disputed' | 'cancelled';

export const CLAIM_STATUSES: ClaimStatus[] = [
  'pending', 'claimed', 'fulfilled', 'expired', 'disputed', 'cancelled',
];

export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = {
  pending: 'Awarded — claim pending',
  claimed: 'Claimed — waiting for the organiser',
  fulfilled: 'Fulfilled',
  expired: 'Expired',
  disputed: 'Disputed',
  cancelled: 'Cancelled',
};

/** Short labels for a chip on a phone. */
export const CLAIM_STATUS_SHORT: Record<ClaimStatus, string> = {
  pending: 'Pending',
  claimed: 'Claimed',
  fulfilled: 'Fulfilled',
  expired: 'Expired',
  disputed: 'Disputed',
  cancelled: 'Cancelled',
};

export const CLAIM_STATUS_TONE: Record<ClaimStatus, string> = {
  pending: 'pending',
  claimed: 'claimed',
  fulfilled: 'fulfilled',
  expired: 'muted',
  disputed: 'disputed',
  cancelled: 'muted',
};

export const isClaimStatus = (value: unknown): value is ClaimStatus =>
  CLAIM_STATUSES.includes(String(value) as ClaimStatus);

/**
 * What this milestone can move. The map is the authority: any transition not
 * listed is refused by the service, so a client cannot invent one.
 */
export const CLAIM_TRANSITIONS: Record<ClaimStatus, ClaimStatus[]> = {
  pending: ['claimed'],
  claimed: [],
  fulfilled: [],
  expired: [],
  disputed: [],
  cancelled: [],
};

export const canTransitionClaim = (from: ClaimStatus, to: ClaimStatus): boolean =>
  CLAIM_TRANSITIONS[from]?.includes(to) ?? false;

/**
 * May the owning team press "Claim"? Not while the organiser has to verify the
 * entitlement first, not once it has already been claimed, and not after the
 * consignment's expiry date has passed.
 */
export const participantCanClaim = (claim: {
  status: ClaimStatus;
  verificationRequired: boolean;
  expired: boolean;
}): boolean =>
  claim.status === 'pending' && !claim.verificationRequired && !claim.expired;

/** A date-only or ISO datetime string, normalised, or null. */
export const parseAccessExpiry = (value: unknown): { ok: true; value: string | null } | { ok: false; error: string } => {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: true, value: null };
  if (raw.length > 40) return { ok: false, error: 'That expiry date is not readable.' };
  // Accept YYYY-MM-DD (stored as end of that day, UTC) or a full ISO timestamp.
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = Date.parse(`${raw}T23:59:59Z`);
    if (Number.isNaN(parsed)) return { ok: false, error: 'Give the expiry as a real date, for example 2027-02-01.' };
    return { ok: true, value: new Date(parsed).toISOString().slice(0, 19).replace('T', ' ') };
  }
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return { ok: false, error: 'Give the expiry as a real date, for example 2027-02-01.' };
  return { ok: true, value: new Date(parsed).toISOString().slice(0, 19).replace('T', ' ') };
};

/** True when a stored expiry is in the past. `now` is injectable for tests. */
export const isExpired = (expiresAt: string | null | undefined, now: number = Date.now()): boolean => {
  if (!expiresAt) return false;
  const normalised = String(expiresAt).includes('T') ? String(expiresAt) : String(expiresAt).replace(' ', 'T');
  const parsed = Date.parse(normalised.endsWith('Z') ? normalised : `${normalised}Z`);
  return Number.isFinite(parsed) ? parsed < now : false;
};

// ---------------------------------------------------------------------------
// The participant's view of a claim
// ---------------------------------------------------------------------------

export interface ClaimOutcome {
  title: string;
  category: string;
  categoryLabel: string;
  description: string | null;
  instructions: string | null;
  rewardValue: string | null;
  rewardPoints: number;
}

export interface ParticipantClaim {
  id: number;
  number: number;
  status: ClaimStatus;
  statusLabel: string;
  statusShort: string;
  tone: string;
  awardedAt: string;
  claimedAt: string | null;
  expiresAt: string | null;
  expired: boolean;
  verificationRequired: boolean;
  canClaim: boolean;
  /** Null when the consignment is not revealed to this team (e.g. organiser-only). */
  outcome: ClaimOutcome | null;
  /** True when a consignment exists but this team is not allowed to see it. */
  sealed: boolean;
}

/**
 * Builds the participant's claim. `outcome` is passed in already filtered by the
 * consignment resolver, so this function cannot leak a hidden consignment: it
 * only chooses how to describe what it was given.
 */
export const participantClaimView = (
  row: {
    id: number;
    number: number;
    status: string;
    verification_required: number | boolean;
    awarded_at: string;
    claimed_at: string | null;
    expires_at: string | null;
  },
  options: { outcome: ClaimOutcome | null; now?: number },
): ParticipantClaim => {
  const status: ClaimStatus = isClaimStatus(row.status) ? row.status : 'pending';
  const expired = isExpired(row.expires_at, options.now);
  const verificationRequired = Boolean(Number(row.verification_required));
  return {
    id: Number(row.id),
    number: Number(row.number),
    status,
    statusLabel: CLAIM_STATUS_LABEL[status],
    statusShort: CLAIM_STATUS_SHORT[status],
    tone: CLAIM_STATUS_TONE[status],
    awardedAt: row.awarded_at,
    claimedAt: row.claimed_at,
    expiresAt: row.expires_at,
    expired,
    verificationRequired,
    canClaim: participantCanClaim({ status, verificationRequired, expired }),
    outcome: options.outcome,
    sealed: options.outcome === null,
  };
};

/** Organiser-facing claim shape (the claims workspace proper is M4). */
export interface OrganizerClaimView {
  id: number;
  number: number;
  teamId: number;
  teamName: string;
  title: string;
  category: string;
  categoryLabel: string;
  status: ClaimStatus;
  statusLabel: string;
  verificationRequired: boolean;
  awardedAt: string;
  claimedAt: string | null;
  expiresAt: string | null;
  expired: boolean;
}
