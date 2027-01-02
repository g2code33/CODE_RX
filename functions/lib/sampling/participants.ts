/**
 * CODE Rx SOCIETY — Sampling participant rules (M10/M11).
 *
 * Pure functions only: no database, no clock, no network. The join service and
 * the routes both call these, so the browser and the server cannot disagree
 * about what an identity policy means or when registration is open.
 *
 * The two questions this module keeps apart, because conflating them is how
 * share links leak:
 *
 *   invitation token   →  "may this person join?"
 *   participant token  →  "is this the same person coming back?"
 */

// ---------------------------------------------------------------------------
// Identity policy (M10 §7.2)
// ---------------------------------------------------------------------------

export type IdentityField = 'hidden' | 'optional' | 'required';

export interface IdentityPolicy {
  version: 1;
  /** Always required — a participant with no name is not a participant. */
  displayName: 'required';
  phone: IdentityField;
  email: IdentityField;
}

export const DEFAULT_IDENTITY_POLICY: IdentityPolicy = {
  version: 1,
  displayName: 'required',
  phone: 'hidden',
  email: 'hidden',
};

export const IDENTITY_FIELD_VALUES: IdentityField[] = ['hidden', 'optional', 'required'];

const field = (raw: unknown, fallback: IdentityField): IdentityField => {
  const value = String(raw ?? '').trim().toLowerCase();
  return (IDENTITY_FIELD_VALUES as string[]).includes(value) ? (value as IdentityField) : fallback;
};

/** Parse a stored policy document defensively; a broken row falls back safely. */
export const parseStoredIdentityPolicy = (raw: string | null | undefined): IdentityPolicy => {
  if (!raw) return DEFAULT_IDENTITY_POLICY;
  try {
    const parsed = JSON.parse(String(raw));
    return {
      version: 1,
      displayName: 'required',
      phone: field(parsed?.phone, 'hidden'),
      email: field(parsed?.email, 'hidden'),
    };
  } catch {
    return DEFAULT_IDENTITY_POLICY;
  }
};

export const parseIdentityPolicyInput = (raw: unknown): { ok: true; policy: IdentityPolicy } | { ok: false; error: string } => {
  if (raw === undefined || raw === null) return { ok: true, policy: DEFAULT_IDENTITY_POLICY };
  if (typeof raw !== 'object') return { ok: false, error: 'The identity policy must be an object.' };
  const source = raw as Record<string, unknown>;
  const name = String(source.displayName ?? source.display_name ?? 'required').trim().toLowerCase();
  if (name !== 'required') {
    return { ok: false, error: 'A display name is the minimum identity for any participant.' };
  }
  return {
    ok: true,
    policy: {
      version: 1,
      displayName: 'required',
      phone: field(source.phone, 'hidden'),
      email: field(source.email, 'hidden'),
    },
  };
};

/** What the organiser is asking for, in words the UI can show verbatim. */
export const identityPolicySummary = (policy: IdentityPolicy): string => {
  const parts = ['Display name (required)'];
  if (policy.phone === 'required') parts.push('phone (required)');
  else if (policy.phone === 'optional') parts.push('phone (optional)');
  if (policy.email === 'required') parts.push('email (required)');
  else if (policy.email === 'optional') parts.push('email (optional)');
  return parts.join(' · ');
};

export interface IdentityInput {
  displayName?: unknown;
  phone?: unknown;
  email?: unknown;
}

export interface CleanIdentity {
  displayName: string;
  phone: string | null;
  email: string | null;
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_SHAPE = /^[+()\-\s\d]{7,24}$/;

/**
 * Validate a submitted identity against the policy that is in force *now*.
 * The policy is not negotiable from the client: it comes from the game row.
 */
export const validateIdentity = (
  policy: IdentityPolicy,
  input: IdentityInput,
): { ok: true; identity: CleanIdentity } | { ok: false; error: string } => {
  const displayName = String(input.displayName ?? '').replace(/\s+/g, ' ').trim();
  if (!displayName) return { ok: false, error: 'Please enter the name you want on the board.' };
  if (displayName.length > 60) return { ok: false, error: 'That name is too long — 60 characters at most.' };

  const rawPhone = String(input.phone ?? '').trim();
  if (policy.phone === 'required' && !rawPhone) return { ok: false, error: 'This game asks for a phone number.' };
  if (rawPhone && !PHONE_SHAPE.test(rawPhone)) return { ok: false, error: 'That phone number does not look right.' };
  if (policy.phone === 'hidden' && rawPhone) {
    return { ok: false, error: 'This game does not ask for a phone number; leave it blank.' };
  }

  const rawEmail = String(input.email ?? '').trim();
  if (policy.email === 'required' && !rawEmail) return { ok: false, error: 'This game asks for an email address.' };
  if (rawEmail && !EMAIL_SHAPE.test(rawEmail)) return { ok: false, error: 'That email address does not look right.' };
  if (policy.email === 'hidden' && rawEmail) {
    return { ok: false, error: 'This game does not ask for an email address; leave it blank.' };
  }

  return {
    ok: true,
    identity: {
      displayName,
      phone: rawPhone ? rawPhone.slice(0, 24) : null,
      email: rawEmail ? rawEmail.toLowerCase().slice(0, 120) : null,
    },
  };
};

/** Shape a request body into the identity fields, defaulting the name to the
 *  member's own name when they are signed in. */
export const validateIdentityInput = (
  policy: IdentityPolicy,
  body: Record<string, unknown>,
  fallbackName = '',
) => validateIdentity(policy, {
  displayName: body.displayName ?? body.display_name ?? body.name ?? fallbackName,
  phone: body.phone,
  email: body.email,
});

/** The minimum identity kept after an erasure request. */
export const pseudonymDisplayName = (participantId: number): string => `Participant ${Number(participantId)}`;

// ---------------------------------------------------------------------------
// Registration settings (M11 §8.3)
// ---------------------------------------------------------------------------

export type RegistrationMode = 'closed' | 'invitation' | 'open' | 'discovery';

export const REGISTRATION_MODES: RegistrationMode[] = ['closed', 'invitation', 'open', 'discovery'];

export const REGISTRATION_MODE_LABEL: Record<RegistrationMode, string> = {
  closed: 'Closed — nobody new can join',
  invitation: 'Invitation only — a link the organiser created',
  open: 'Open link — anyone with the link',
  discovery: 'Discoverable — open link, and listed for members to find',
};

export const normaliseRegistrationMode = (raw: unknown): RegistrationMode => {
  const value = String(raw ?? '').trim().toLowerCase();
  return (REGISTRATION_MODES as string[]).includes(value) ? (value as RegistrationMode) : 'invitation';
};

export interface RegistrationSettings {
  mode: RegistrationMode;
  opensAt: string | null;
  closesAt: string | null;
  maxParticipants: number | null;
  requiresApproval: boolean;
  closed: boolean;
  identityPolicy: IdentityPolicy;
}

export const MAX_PARTICIPANTS_CEILING = 500;

const readDate = (raw: unknown): { value: string | null; error?: string } => {
  const text = String(raw ?? '').trim();
  if (!text) return { value: null };
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T23:59:59Z` : text;
  const parsed = new Date(dateOnly);
  if (Number.isNaN(parsed.getTime())) return { value: null, error: 'That date could not be read.' };
  return { value: parsed.toISOString().slice(0, 19).replace('T', ' ') };
};

export const parseRegistrationInput = (
  body: Record<string, unknown>,
  current?: RegistrationSettings,
): { ok: true; settings: RegistrationSettings } | { ok: false; error: string } => {
  const mode = body.mode === undefined ? (current?.mode ?? 'invitation') : normaliseRegistrationMode(body.mode);

  const opensRaw = body.opensAt ?? body.opens_at;
  const closesRaw = body.closesAt ?? body.closes_at;
  const opens = opensRaw === undefined ? { value: current?.opensAt ?? null } : readDate(opensRaw);
  if (opens.error) return { ok: false, error: opens.error };
  const closes = closesRaw === undefined ? { value: current?.closesAt ?? null } : readDate(closesRaw);
  if (closes.error) return { ok: false, error: closes.error };
  if (opens.value && closes.value && opens.value > closes.value) {
    return { ok: false, error: 'Registration should close after it opens.' };
  }

  let maxParticipants = current?.maxParticipants ?? null;
  if (body.maxParticipants !== undefined || body.max_participants !== undefined) {
    const raw = body.maxParticipants ?? body.max_participants;
    if (raw === null || raw === '') maxParticipants = null;
    else {
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 1) return { ok: false, error: 'The participant limit must be a positive number.' };
      if (value > MAX_PARTICIPANTS_CEILING) {
        return { ok: false, error: `That limit is above the ceiling of ${MAX_PARTICIPANTS_CEILING}.` };
      }
      maxParticipants = Math.floor(value);
    }
  }

  const requiresApproval = body.requiresApproval === undefined && body.requires_approval === undefined
    ? Boolean(current?.requiresApproval)
    : Boolean(body.requiresApproval ?? body.requires_approval);
  const closed = body.closed === undefined && body.registrationClosed === undefined
    ? Boolean(current?.closed)
    : Boolean(body.closed ?? body.registrationClosed);

  let identityPolicy = current?.identityPolicy ?? DEFAULT_IDENTITY_POLICY;
  const policyRaw = body.identityPolicy ?? body.identity_policy ?? body.guestIdentityPolicy ?? body.guest_identity_policy;
  if (policyRaw !== undefined) {
    const parsed = parseIdentityPolicyInput(policyRaw);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    identityPolicy = parsed.policy;
  }

  return {
    ok: true,
    settings: {
      mode,
      opensAt: opens.value,
      closesAt: closes.value,
      maxParticipants,
      requiresApproval,
      closed,
      identityPolicy,
    },
  };
};

export interface RegistrationWindowState {
  open: boolean;
  reason: string;
}

/** Is registration open right now? Server clock, never the browser's. */
export const registrationWindowState = (
  settings: Pick<RegistrationSettings, 'mode' | 'opensAt' | 'closesAt' | 'closed'>,
  now: Date = new Date(),
): RegistrationWindowState => {
  if (settings.mode === 'closed') return { open: false, reason: 'This game is not accepting participants.' };
  if (settings.closed) return { open: false, reason: 'Registration for this game has been closed.' };
  const stamp = now.toISOString().slice(0, 19).replace('T', ' ');
  if (settings.opensAt && stamp < settings.opensAt) {
    return { open: false, reason: 'Registration has not opened yet.' };
  }
  if (settings.closesAt && stamp > settings.closesAt) {
    return { open: false, reason: 'Registration for this game has ended.' };
  }
  return { open: true, reason: 'Registration is open.' };
};

// ---------------------------------------------------------------------------
// Invitations (M11 §8.1–8.4)
// ---------------------------------------------------------------------------

export type InvitationKind = 'private' | 'restricted' | 'open';
export type InvitationAudience = 'anyone' | 'members' | 'guests';

export const INVITATION_KINDS: InvitationKind[] = ['private', 'restricted', 'open'];
export const INVITATION_AUDIENCES: InvitationAudience[] = ['anyone', 'members', 'guests'];

export const INVITATION_KIND_LABEL: Record<InvitationKind, string> = {
  private: 'Private invitation',
  restricted: 'Restricted link',
  open: 'Open link',
};

export const INVITATION_KIND_BLURB: Record<InvitationKind, string> = {
  private: 'One link for one person you name. Revoke it when they have joined.',
  restricted: 'A link with a use limit, an optional approval step and an expiry.',
  open: 'Anyone holding the link can join, while registration is open.',
};

export const normaliseInvitationKind = (raw: unknown): InvitationKind => {
  const value = String(raw ?? '').trim().toLowerCase();
  return (INVITATION_KINDS as string[]).includes(value) ? (value as InvitationKind) : 'private';
};

export const normaliseInvitationAudience = (raw: unknown): InvitationAudience => {
  const value = String(raw ?? '').trim().toLowerCase();
  return (INVITATION_AUDIENCES as string[]).includes(value) ? (value as InvitationAudience) : 'anyone';
};

export interface InvitationInput {
  kind: InvitationKind;
  label: string | null;
  audience: InvitationAudience;
  maxUses: number | null;
  expiresAt: string | null;
  requiresApproval: boolean;
}

export const parseInvitationInput = (
  body: Record<string, unknown>,
): { ok: true; invitation: InvitationInput } | { ok: false; error: string } => {
  const kind = normaliseInvitationKind(body.kind);
  const audience = normaliseInvitationAudience(body.audience);
  const label = String(body.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;

  let maxUses: number | null;
  if (kind === 'open') maxUses = null;
  else if (kind === 'private') maxUses = 1;
  else {
    const raw = body.maxUses ?? body.max_uses;
    if (raw === null || raw === '' || raw === undefined) maxUses = null;
    else {
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 1) return { ok: false, error: 'The use limit must be a positive number.' };
      maxUses = Math.floor(value);
    }
  }

  const expires = readDate(body.expiresAt ?? body.expires_at);
  if (expires.error) return { ok: false, error: expires.error };

  return {
    ok: true,
    invitation: {
      kind,
      label,
      audience,
      maxUses,
      expiresAt: expires.value,
      requiresApproval: Boolean(body.requiresApproval ?? body.requires_approval),
    },
  };
};

export type InvitationState = 'active' | 'revoked' | 'expired' | 'exhausted';

export const invitationState = (
  row: { revoked_at?: string | null; expires_at?: string | null; max_uses?: number | null; uses?: number },
  now: Date = new Date(),
): InvitationState => {
  if (row.revoked_at) return 'revoked';
  if (row.max_uses !== null && row.max_uses !== undefined && Number(row.uses || 0) >= Number(row.max_uses)) return 'exhausted';
  if (row.expires_at) {
    const stamp = now.toISOString().slice(0, 19).replace('T', ' ');
    if (stamp > String(row.expires_at)) return 'expired';
  }
  return 'active';
};

// ---------------------------------------------------------------------------
// Participant projection (M10 §7.4–7.5)
// ---------------------------------------------------------------------------

export type ParticipantStatus = 'pending' | 'active' | 'rejected' | 'removed';

export const PARTICIPANT_STATUS_LABEL: Record<ParticipantStatus, string> = {
  pending: 'Waiting for the organiser',
  active: 'In the game',
  rejected: 'Not admitted',
  removed: 'Removed',
};

export interface ParticipantRowLike {
  id: number;
  game_id: number;
  team_id: number | null;
  kind: 'member' | 'guest';
  user_id: number | null;
  /** M15 follow-up — the class student behind this place, when there is one. */
  student_id?: number | null;
  display_name: string;
  contact_email: string | null;
  contact_phone: string | null;
  status: ParticipantStatus;
  invitation_id?: number | null;
  created_at?: string | null;
  approved_at?: string | null;
  joined_at?: string | null;
  last_seen_at?: string | null;
  erased_at?: string | null;
}

/**
 * The actor a participant row really represents.
 *
 * The stored `kind` keeps its shipped CHECK values ('member' | 'guest'); a
 * signed-in class student is stored as a guest row carrying `student_id`, so the
 * distinction is derived here — never by widening a live table's constraint.
 */
export type ParticipantActorKind = 'member' | 'student' | 'guest';
export const participantActorKind = (row: Pick<ParticipantRowLike, 'kind' | 'student_id'>): ParticipantActorKind =>
  row.student_id ? 'student' : row.kind;

/** What an organiser may see: identity state and contact only when it was asked for. */
export const organizerParticipantView = (row: ParticipantRowLike, teamName: string | null) => ({
  id: Number(row.id),
  kind: participantActorKind(row),
  displayName: row.display_name,
  teamId: row.team_id === null ? null : Number(row.team_id),
  teamName,
  status: row.status,
  statusLabel: PARTICIPANT_STATUS_LABEL[row.status] || row.status,
  email: row.erased_at ? null : row.contact_email,
  phone: row.erased_at ? null : row.contact_phone,
  invited: row.invitation_id ?? null,
  erased: Boolean(row.erased_at),
  joinedAt: row.joined_at || row.created_at || null,
  approvedAt: row.approved_at || null,
});

/** What a participant may see about themselves. Never another participant. */
export const participantSelfView = (row: ParticipantRowLike, teamName: string | null) => ({
  id: Number(row.id),
  kind: participantActorKind(row),
  displayName: row.display_name,
  teamId: row.team_id === null ? null : Number(row.team_id),
  teamName,
  status: row.status,
  statusLabel: PARTICIPANT_STATUS_LABEL[row.status] || row.status,
  email: row.erased_at ? null : row.contact_email,
  phone: row.erased_at ? null : row.contact_phone,
  erased: Boolean(row.erased_at),
  joinedAt: row.joined_at || row.created_at || null,
});

/** Every visible action a participant could take, decided from the row. */
export const participantMayParticipate = (row: Pick<ParticipantRowLike, 'status' | 'erased_at'>): boolean =>
  row.status === 'active' && !row.erased_at;
