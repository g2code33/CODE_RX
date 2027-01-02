/**
 * CODE Rx SOCIETY — Sampling (Phase 1) database schema.
 *
 * Sampling is the multi-team, turn-based random-number drawing game. It is
 * deliberately its own module: every statement here is additive and idempotent,
 * prefixed `sampling_`, and appended to the platform schema next to the Class &
 * Group tables. Nothing existing is altered or dropped.
 *
 * The shape of the data is what makes the game fair:
 *   - one shared pool of numbers per game, enforced by
 *     `UNIQUE(game_id, number)` — the database itself refuses a repeat;
 *   - one draw per turn, enforced by `UNIQUE(game_id, turn_index)`;
 *   - the turn position lives on the game row (`current_turn`,
 *     `current_team_id`), never on a client;
 *   - team credentials are stored as a SHA-256 lookup hash plus an AES-GCM
 *     sealed copy, so the organizer can still re-display a link later while the
 *     database never holds a usable bearer token.
 */

export const SAMPLING_SCHEMA = `
CREATE TABLE IF NOT EXISTS sampling_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  instructions TEXT,
  total_numbers INTEGER NOT NULL CHECK (total_numbers BETWEEN 1 AND 2000),
  team_count INTEGER NOT NULL CHECK (team_count BETWEEN 1 AND 40),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','active','paused','completed','ended')),
  current_turn INTEGER NOT NULL DEFAULT 0,
  current_team_id INTEGER,
  drawn_count INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0,
  owner_user_id INTEGER,
  owner_profile_id INTEGER,
  -- M15 follow-up — a class student (CGM) may own a game. Student ownership is
  -- its own reference and NEVER a member one: a game has at most one owner, and
  -- the actor type is decided by which of these columns is set.
  owner_student_id INTEGER,
  organizer_label TEXT NOT NULL DEFAULT '',
  started_at DATETIME,
  paused_at DATETIME,
  completed_at DATETIME,
  ended_at DATETIME,
  -- M1 lifecycle (spec section 15). The play state lives in the status column
  -- and keeps its shipped meaning; these timestamps derive the publication
  -- lifecycle without rebuilding a table whose CHECK is already live.
  published_at DATETIME,
  archived_at DATETIME,
  require_consignments INTEGER NOT NULL DEFAULT 0,
  default_consignment_visibility TEXT NOT NULL DEFAULT 'hidden'
    CHECK (default_consignment_visibility IN ('public','hidden','organizer')),
  game_mode TEXT NOT NULL DEFAULT 'competitive'
    CHECK (game_mode IN ('competitive','fair_selection')),
  -- M10/M11 — who may join, and what identity the organiser asks for. The
  -- policy is a JSON document validated in participants.ts; the defaults are the
  -- safest ones that still let a guest join a link the owner deliberately made.
  guest_identity_policy TEXT NOT NULL DEFAULT '{"version":1,"displayName":"required","phone":"hidden","email":"hidden"}',
  registration_mode TEXT NOT NULL DEFAULT 'invitation'
    CHECK (registration_mode IN ('closed','invitation','open','discovery')),
  registration_opens_at DATETIME,
  registration_closes_at DATETIME,
  max_participants INTEGER,
  requires_approval INTEGER NOT NULL DEFAULT 0,
  registration_closed INTEGER NOT NULL DEFAULT 0,
  -- M13 — flexible team spinning. A versioned document, validated in spin.ts.
  -- The default is the shipped behaviour: turn order, no limit, no conditions.
  spin_policy TEXT NOT NULL DEFAULT '{"version":1,"anytime":false,"maxSpins":null,"conditionMode":"all","conditions":[]}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sampling_teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 1),
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc TEXT,
  token_key_version TEXT,
  token_hint TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  -- M3: optional organiser-controlled access expiry (spec section 6.2). NULL
  -- means the link works until it is revoked; a past value blocks the link.
  access_expires_at DATETIME,
  draw_count INTEGER NOT NULL DEFAULT 0,
  last_draw_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id)
);

CREATE TABLE IF NOT EXISTS sampling_draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  turn_index INTEGER NOT NULL,
  idempotency_key TEXT,
  drawn_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id),
  FOREIGN KEY(team_id) REFERENCES sampling_teams(id)
);

CREATE TABLE IF NOT EXISTS sampling_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('organizer','team','phantom','system')),
  actor_label TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id)
);

-- ---------------------------------------------------------------------------
-- M2 — consignment engine
-- ---------------------------------------------------------------------------
-- One row per ASSIGNMENT, not per shared definition: bulk generation creates an
-- instance per number (tagged with the run's batch_id), so editing one number
-- afterwards can never rewrite another number's outcome. See
-- docs/sampling/M0-DISCOVERY-AND-ARCHITECTURE.md §3.3 for the reasoning.
CREATE TABLE IF NOT EXISTS sampling_consignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  batch_id TEXT,
  title TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL DEFAULT 'custom',
  category_label TEXT,
  instructions TEXT,
  reward_value TEXT,
  reward_points INTEGER NOT NULL DEFAULT 0,
  image_url TEXT,
  document_url TEXT,
  claim_policy TEXT NOT NULL DEFAULT 'claim'
    CHECK (claim_policy IN ('none','claim','verify')),
  fulfilment_requirements TEXT,
  expires_at DATETIME,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  organizer_notes TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id)
);

-- The binding owns visibility: spec §2.2 requires it per NUMBER, and the unique
-- index is what makes "at most one active consignment per number" (spec §13.1)
-- a database rule rather than a convention.
CREATE TABLE IF NOT EXISTS sampling_number_consignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  number INTEGER NOT NULL CHECK (number >= 1),
  consignment_id INTEGER NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'hidden'
    CHECK (visibility IN ('public','hidden','organizer')),
  reveal_audience TEXT NOT NULL DEFAULT 'everyone'
    CHECK (reveal_audience IN ('everyone','team','organizer')),
  assignment_method TEXT NOT NULL DEFAULT 'manual'
    CHECK (assignment_method IN ('manual','bulk_random','bulk_controlled')),
  batch_id TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id),
  FOREIGN KEY(consignment_id) REFERENCES sampling_consignments(id)
);

-- Bulk distribution is previewed before it is applied. The stored allocation is
-- the one the organizer approved, so the browser can never influence it, and a
-- plan can only be applied once.
-- M3 — claims. ONE row per draw (UNIQUE draw_id), owned by the team that drew
-- the number. A draw creates the claim; it never marks a reward delivered.
CREATE TABLE IF NOT EXISTS sampling_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  draw_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  number INTEGER NOT NULL,
  consignment_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','claimed','fulfilled','expired','disputed','cancelled')),
  verification_required INTEGER NOT NULL DEFAULT 0,
  awarded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  claimed_at DATETIME,
  fulfilled_at DATETIME,
  expires_at DATETIME,
  fulfilment_method TEXT,
  evidence TEXT,
  organizer_notes TEXT,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id),
  FOREIGN KEY(draw_id) REFERENCES sampling_draws(id),
  FOREIGN KEY(team_id) REFERENCES sampling_teams(id),
  FOREIGN KEY(consignment_id) REFERENCES sampling_consignments(id)
);

CREATE TABLE IF NOT EXISTS sampling_bulk_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  plan_token TEXT NOT NULL UNIQUE,
  spec_json TEXT NOT NULL,
  allocation_json TEXT NOT NULL,
  seed TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'preview' CHECK (status IN ('preview','applied','superseded')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  applied_at DATETIME,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id)
);

-- M10 — a participant is a PERSON in a GAME, not a team and not an account.
-- A team is a slot; a participant occupies it. kind keeps the two identity
-- classes apart (a CodeRx member vs an external guest), policy_snapshot
-- records the identity policy that was in force when they joined, and the
-- credential is stored only as a SHA-256 hash — the raw token is shown to the
-- participant once, exactly like a team link.
CREATE TABLE IF NOT EXISTS sampling_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  team_id INTEGER,
  kind TEXT NOT NULL DEFAULT 'guest' CHECK (kind IN ('member','guest')),
  user_id INTEGER,
  profile_id INTEGER,
  -- M15 follow-up — the class student behind this place, when a student (not a
  -- Society member, not a guest) joined. The kind column keeps its shipped
  -- CHECK, so the stored value stays 'guest'; read projections derive 'student'
  -- from this column instead of rebuilding a live table to widen a CHECK.
  student_id INTEGER,
  display_name TEXT NOT NULL,
  contact_email TEXT,
  contact_phone TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('pending','active','rejected','removed')),
  policy_snapshot TEXT NOT NULL DEFAULT '{}',
  credential_hash TEXT UNIQUE,
  credential_hint TEXT,
  invitation_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  approved_at DATETIME,
  joined_at DATETIME,
  last_seen_at DATETIME,
  removed_at DATETIME,
  erased_at DATETIME,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id),
  FOREIGN KEY(team_id) REFERENCES sampling_teams(id)
);

-- M11 — invitations are the "may this person join?" credential. They are
-- deliberately separate from a participant credential ("is this the same
-- person returning?"), stored as hashes, scoped to one game, expirable and
-- revocable without touching anybody who already joined.
CREATE TABLE IF NOT EXISTS sampling_invitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'private' CHECK (kind IN ('private','restricted','open')),
  label TEXT,
  audience TEXT NOT NULL DEFAULT 'anyone' CHECK (audience IN ('anyone','members','guests')),
  max_uses INTEGER,
  uses INTEGER NOT NULL DEFAULT 0,
  requires_approval INTEGER NOT NULL DEFAULT 0,
  expires_at DATETIME,
  revoked_at DATETIME,
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id)
);

-- M13 — an organiser approval is a decision about ONE specific next spin, so it
-- is keyed to the team's last spin (granted_after_turn) and consumed by the
-- draw it authorised (consumed_draw_id). An approval can therefore never drift
-- forward onto an unrelated later spin.
CREATE TABLE IF NOT EXISTS sampling_spin_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  team_id INTEGER NOT NULL,
  granted_after_turn INTEGER NOT NULL DEFAULT -1,
  granted_by_user_id INTEGER,
  granted_by_label TEXT NOT NULL DEFAULT '',
  granted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  consumed_draw_id INTEGER,
  consumed_at DATETIME,
  revoked_at DATETIME,
  FOREIGN KEY(game_id) REFERENCES sampling_games(id),
  FOREIGN KEY(team_id) REFERENCES sampling_teams(id)
);
`;

export const SAMPLING_INDEXES = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_team_position ON sampling_teams(game_id, position);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_team_name ON sampling_teams(game_id, name);
CREATE INDEX IF NOT EXISTS idx_sampling_team_game ON sampling_teams(game_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_draw_number ON sampling_draws(game_id, number);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_draw_turn ON sampling_draws(game_id, turn_index);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_draw_request ON sampling_draws(game_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sampling_draw_team ON sampling_draws(game_id, team_id);
CREATE INDEX IF NOT EXISTS idx_sampling_event_game ON sampling_events(game_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_sampling_game_owner ON sampling_games(owner_user_id, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_number_consignment ON sampling_number_consignments(game_id, number);
CREATE INDEX IF NOT EXISTS idx_sampling_binding_consignment ON sampling_number_consignments(consignment_id);
CREATE INDEX IF NOT EXISTS idx_sampling_consignment_game ON sampling_consignments(game_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_sampling_consignment_batch ON sampling_consignments(game_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_sampling_bulk_plan_game ON sampling_bulk_plans(game_id, status, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_claim_draw ON sampling_claims(draw_id);
CREATE INDEX IF NOT EXISTS idx_sampling_claim_game ON sampling_claims(game_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_sampling_claim_team ON sampling_claims(game_id, team_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_sampling_claim_consignment ON sampling_claims(consignment_id);
CREATE INDEX IF NOT EXISTS idx_sampling_participant_game ON sampling_participants(game_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_sampling_participant_team ON sampling_participants(game_id, team_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_participant_member
  ON sampling_participants(game_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sampling_participant_student
  ON sampling_participants(game_id, student_id) WHERE student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sampling_game_owner_student
  ON sampling_games(owner_student_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_sampling_invitation_game ON sampling_invitations(game_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_sampling_game_registration ON sampling_games(registration_mode, id DESC);
CREATE INDEX IF NOT EXISTS idx_sampling_spin_approval_team
  ON sampling_spin_approvals(game_id, team_id, granted_after_turn, id DESC);
`;
