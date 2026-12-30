/**
 * CODE Rx SOCIETY — Class & Group Management (CGM) database schema.
 *
 * Every statement here is additive and idempotent. The SQL is appended to the
 * platform schema in `functions/lib/schema.ts`, so the same cold-start boot
 * that has always created the Society's tables also creates these — an
 * existing production database is never dropped, altered destructively, or
 * reset. Relationships use permanent integer ids, never names.
 *
 * Design rule (from the module specification): a permanent student identity is
 * separate from class membership. One identity can hold many memberships, and
 * leaving one class never deletes the identity or its history.
 */

export const CGM_SCHEMA = `
CREATE TABLE IF NOT EXISTS cgm_sequences (
  id TEXT PRIMARY KEY,
  next_value INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS cgm_students (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  full_name TEXT NOT NULL,
  index_number TEXT NOT NULL,
  index_number_key TEXT NOT NULL,
  institution TEXT NOT NULL DEFAULT '',
  institution_key TEXT NOT NULL DEFAULT '',
  university_id TEXT,
  university_id_key TEXT,
  phone TEXT,
  phone_key TEXT,
  email TEXT,
  gender TEXT NOT NULL DEFAULT 'unknown' CHECK (gender IN ('male','female','unknown')),
  photo_r2_key TEXT,
  custom_fields_json TEXT NOT NULL DEFAULT '{}',
  passkey_suffix TEXT,
  passkey_prefix TEXT NOT NULL DEFAULT 'rx30',
  passkey_sequence INTEGER UNIQUE,
  passkey_verifier TEXT,
  passkey_issued_at DATETIME,
  passkey_reset_at DATETIME,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','locked','archived')),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cgm_student_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME,
  ip_hash TEXT,
  user_agent_hash TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_profile_change_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  field TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT NOT NULL,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  review_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME,
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_organizer_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  member_profile_id INTEGER,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  institution TEXT,
  motivation TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','email_verified','approved','rejected','correction','suspended','revoked')),
  verification_token_hash TEXT,
  email_verified_at DATETIME,
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  review_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS cgm_classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  institution TEXT NOT NULL DEFAULT '',
  institution_key TEXT NOT NULL DEFAULT '',
  department TEXT,
  academic_year TEXT,
  level TEXT,
  description TEXT,
  logo_r2_key TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','active','rejected','suspended','archived')),
  settings_json TEXT NOT NULL DEFAULT '{}',
  entry_password_verifier TEXT,
  passkey_prefix TEXT NOT NULL DEFAULT 'rx30',
  entry_password_set_at DATETIME,
  created_by_profile_id INTEGER,
  created_by_label TEXT,
  submitted_at DATETIME,
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  reviewed_at DATETIME,
  review_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cgm_class_approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('submitted','approved','rejected','correction_requested','suspended','reinstated','archived','resubmitted')),
  actor_type TEXT NOT NULL DEFAULT 'phantom',
  actor_label TEXT NOT NULL DEFAULT '',
  reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id)
);

CREATE TABLE IF NOT EXISTS cgm_class_organizers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  member_profile_id INTEGER NOT NULL,
  user_id INTEGER,
  role TEXT NOT NULL CHECK (role IN ('primary','co_organizer','assistant')),
  permissions_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  granted_by_profile_id INTEGER,
  granted_by_label TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  revoked_at DATETIME,
  revoked_by_label TEXT,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id)
);

CREATE TABLE IF NOT EXISTS cgm_class_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed','suspended')),
  added_via TEXT NOT NULL DEFAULT 'organizer',
  added_by_label TEXT,
  joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  removed_at DATETIME,
  removal_reason TEXT,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_roster_imports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  created_by_profile_id INTEGER,
  created_by_label TEXT,
  file_name TEXT,
  format TEXT NOT NULL DEFAULT 'csv' CHECK (format IN ('csv','xlsx','json','manual')),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  invalid_rows INTEGER NOT NULL DEFAULT 0,
  duplicate_rows INTEGER NOT NULL DEFAULT 0,
  created_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  skipped_count INTEGER NOT NULL DEFAULT 0,
  errors_json TEXT NOT NULL DEFAULT '[]',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id)
);

CREATE TABLE IF NOT EXISTS cgm_roster_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  index_number TEXT NOT NULL,
  index_number_key TEXT NOT NULL,
  full_name TEXT NOT NULL,
  university_id TEXT,
  university_id_key TEXT,
  phone TEXT,
  phone_key TEXT,
  gender TEXT NOT NULL DEFAULT 'unknown' CHECK (gender IN ('male','female','unknown')),
  email TEXT,
  custom_fields_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'unregistered' CHECK (status IN ('unregistered','registered')),
  student_id INTEGER,
  import_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_registration_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  roster_entry_id INTEGER NOT NULL,
  student_id INTEGER,
  identifier_hint TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  review_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(roster_entry_id) REFERENCES cgm_roster_entries(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_membership_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  invitation_id INTEGER,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  review_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_invitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('general','individual')),
  code TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  token_value TEXT,
  token_enc TEXT,
  token_key_version TEXT,
  created_by_profile_id INTEGER,
  creator_label TEXT,
  bound_student_id INTEGER,
  bound_roster_entry_id INTEGER,
  bound_identifier_key TEXT,
  expires_at DATETIME,
  max_uses INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0,
  revoked_at DATETIME,
  disabled_at DATETIME,
  last_used_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(bound_student_id) REFERENCES cgm_students(id),
  FOREIGN KEY(bound_roster_entry_id) REFERENCES cgm_roster_entries(id)
);

CREATE TABLE IF NOT EXISTS cgm_activities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  scope_kind TEXT NOT NULL DEFAULT 'class' CHECK (scope_kind IN ('class','collection')),
  collection_id INTEGER REFERENCES cgm_collections(id),
  assignment_strategy TEXT NOT NULL DEFAULT 'balanced' CHECK (assignment_strategy IN ('manual','balanced','randomized','equal_probability')),
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'custom',
  description TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','published','active','completed','archived','paused','cancelled')),
  config_json TEXT NOT NULL DEFAULT '{}',
  created_by_profile_id INTEGER,
  created_by_label TEXT,
  opened_at DATETIME,
  published_at DATETIME,
  completed_at DATETIME,
  archived_at DATETIME,
  cancelled_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id)
);

CREATE TABLE IF NOT EXISTS cgm_activity_eligible (
  activity_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(activity_id, student_id),
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

-- Collection-scoped participants keep each original membership path while
-- the existing activity_eligible key provides one row per identity/activity.
CREATE TABLE IF NOT EXISTS cgm_activity_participant_sources (
  activity_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('class','group')),
  source_id INTEGER NOT NULL,
  source_class_id INTEGER NOT NULL,
  source_group_id INTEGER,
  PRIMARY KEY(activity_id, student_id, source_kind, source_id),
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id),
  FOREIGN KEY(source_class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(source_group_id) REFERENCES cgm_groups(id)
);

CREATE TABLE IF NOT EXISTS cgm_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  name TEXT,
  topic TEXT,
  agenda TEXT,
  capacity INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id)
);

CREATE TABLE IF NOT EXISTS cgm_group_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
  assigned_via TEXT NOT NULL DEFAULT 'organizer' CHECK (assigned_via IN ('automatic','self','organizer','late','waitlist')),
  assigned_by_label TEXT,
  assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  removed_at DATETIME,
  removal_reason TEXT,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(group_id) REFERENCES cgm_groups(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_assignment_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  from_group_id INTEGER,
  to_group_id INTEGER,
  action TEXT NOT NULL CHECK (action IN ('assigned','moved','removed','restored')),
  actor_label TEXT,
  reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_group_change_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  from_group_id INTEGER,
  to_group_id INTEGER NOT NULL,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  review_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

-- Re-choose requests: an organizer can ask that a member start over — pick a
-- group again as if fresh. Nothing happens until PHANTOM approves the request,
-- so an organizer can never silently reshuffle a student on their own.
CREATE TABLE IF NOT EXISTS cgm_rechoose_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  group_id INTEGER,
  student_id INTEGER NOT NULL,
  assignment_id INTEGER,
  from_via TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  requested_by_profile_id INTEGER,
  requester_label TEXT,
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  review_reason TEXT,
  consumed_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

-- MOVES & SWAPS — an organizer moving (or swapping) a member between groups is
-- a request, not an action: PHANTOM approves it, and the approved move is what
-- actually applies. One row per request, whichever kind, so the oversight queue,
-- the attention badge and the audit trail all read the same table.
CREATE TABLE IF NOT EXISTS cgm_move_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  activity_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'move' CHECK (kind IN ('move','swap','remove')),
  student_id INTEGER NOT NULL,
  from_group_id INTEGER,
  to_group_id INTEGER NOT NULL,
  partner_student_id INTEGER,
  partner_from_group_id INTEGER,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  requested_by_profile_id INTEGER,
  requester_label TEXT,
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  review_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME,
  applied_at DATETIME,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

-- FORCE GET — an organizer proposes a destination for named students; PHANTOM
-- approves it; the student still samples with the activity's own method and is
-- then placed in the approved group. Three tables, all additive:
--   requests      one row per submitted batch (versioned, immutable history)
--   request items the exact student→group mapping for THAT version
--   designations  the single live approved destination per student
CREATE TABLE IF NOT EXISTS cgm_force_get_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','superseded','cancelled')),
  explanation TEXT,
  student_count INTEGER NOT NULL DEFAULT 0,
  requested_by_profile_id INTEGER,
  requester_label TEXT,
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  review_reason TEXT,
  superseded_by_request_id INTEGER,
  submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id)
);

CREATE TABLE IF NOT EXISTS cgm_force_get_request_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  student_id INTEGER NOT NULL,
  destination_group_id INTEGER NOT NULL,
  previous_group_id INTEGER,
  sampled_at_submission INTEGER NOT NULL DEFAULT 0,
  rechoose_state TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(request_id) REFERENCES cgm_force_get_requests(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_force_get_request_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  roster_entry_id INTEGER NOT NULL,
  destination_group_id INTEGER NOT NULL,
  previous_group_id INTEGER,
  full_name TEXT NOT NULL DEFAULT '',
  index_number TEXT NOT NULL DEFAULT '',
  gender_at_submission TEXT NOT NULL DEFAULT 'unknown' CHECK (gender_at_submission IN ('male','female','unknown')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  -- The name/index are SNAPSHOT here (not only looked up from the roster): the
  -- organizer may later delete the roster row, and PHANTOM must still be able to
  -- read exactly what was requested of whom.
  FOREIGN KEY(request_id) REFERENCES cgm_force_get_requests(id)
);

-- A seat held for a student who is ON THE CLASS ROSTER but has not registered
-- yet. It behaves exactly like an approved designation (it reserves capacity and
-- a gender pool) and is converted into a real designation the moment that roster
-- row registers, so the student still samples with their activity's own method.
CREATE TABLE IF NOT EXISTS cgm_force_get_reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  roster_entry_id INTEGER NOT NULL,
  student_id INTEGER,
  full_name TEXT NOT NULL,
  index_number TEXT NOT NULL,
  gender TEXT NOT NULL DEFAULT 'unknown' CHECK (gender IN ('male','female','unknown')),
  designated_group_id INTEGER NOT NULL,
  approved_request_id INTEGER,
  request_version INTEGER,
  designated_by_profile_id INTEGER,
  designated_by_label TEXT,
  approved_by_profile_id INTEGER,
  approved_by_label TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','converted','superseded','cleared')),
  converted_designation_id INTEGER,
  designated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  converted_at DATETIME,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id)
);

CREATE TABLE IF NOT EXISTS cgm_force_get_designations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  designated_group_id INTEGER NOT NULL,
  approved_request_id INTEGER,
  request_version INTEGER,
  designated_by_profile_id INTEGER,
  designated_by_label TEXT,
  approved_by_profile_id INTEGER,
  approved_by_label TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','applied','superseded','cleared')),
  applied_assignment_id INTEGER,
  designated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  applied_at DATETIME,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_activity_waitlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','promoted','removed')),
  added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  promoted_at DATETIME,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_leadership_appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('leader','assistant')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  method TEXT NOT NULL DEFAULT 'appointment' CHECK (method IN ('automatic','election','appointment','succession','nomination')),
  permissions_json TEXT NOT NULL DEFAULT '[]',
  appointed_by_label TEXT,
  started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  ended_at DATETIME,
  end_reason TEXT,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(group_id) REFERENCES cgm_groups(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_elections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'leader' CHECK (role IN ('leader','assistant')),
  status TEXT NOT NULL DEFAULT 'nominating' CHECK (status IN ('nominating','voting','closed','cancelled')),
  anonymity TEXT NOT NULL DEFAULT 'anonymous' CHECK (anonymity IN ('anonymous','public')),
  visibility TEXT NOT NULL DEFAULT 'group' CHECK (visibility IN ('private','group','class')),
  allow_vote_change INTEGER NOT NULL DEFAULT 0,
  tie_break_method TEXT NOT NULL DEFAULT 'random' CHECK (tie_break_method IN ('runoff','appointment','random','manual')),
  nomination_open_at DATETIME,
  nomination_close_at DATETIME,
  voting_open_at DATETIME,
  voting_close_at DATETIME,
  salt TEXT NOT NULL DEFAULT '',
  eligible_mode TEXT NOT NULL DEFAULT 'all' CHECK (eligible_mode IN ('all','custom')),
  eligible_student_ids TEXT,
  results_json TEXT,
  cancelled_reason TEXT,
  decided_by_label TEXT,
  created_by_profile_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(group_id) REFERENCES cgm_groups(id)
);

CREATE TABLE IF NOT EXISTS cgm_candidates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  election_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  statement TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','withdrawn')),
  nominated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  withdrawn_at DATETIME,
  FOREIGN KEY(election_id) REFERENCES cgm_elections(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_election_participation (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  election_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  first_vote_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_vote_at DATETIME,
  change_count INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(election_id) REFERENCES cgm_elections(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_election_ballots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  election_id INTEGER NOT NULL,
  candidate_id INTEGER NOT NULL,
  voter_pseudonym TEXT,
  voter_student_id INTEGER,
  cast_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME,
  FOREIGN KEY(election_id) REFERENCES cgm_elections(id),
  FOREIGN KEY(candidate_id) REFERENCES cgm_candidates(id)
);

CREATE TABLE IF NOT EXISTS cgm_tie_breaks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  election_id INTEGER NOT NULL,
  method TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  decided_by_label TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(election_id) REFERENCES cgm_elections(id)
);

CREATE TABLE IF NOT EXISTS cgm_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  activity_id INTEGER,
  group_id INTEGER,
  author_type TEXT NOT NULL DEFAULT 'organizer' CHECK (author_type IN ('organizer','leader','assistant')),
  author_profile_id INTEGER,
  author_student_id INTEGER,
  author_label TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  attachment_r2_key TEXT,
  attachment_name TEXT,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','pending','removed')),
  pinned INTEGER NOT NULL DEFAULT 0,
  review_note TEXT,
  edit_history_json TEXT NOT NULL DEFAULT '[]',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id)
);

CREATE TABLE IF NOT EXISTS cgm_announcement_reads (
  announcement_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  read_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(announcement_id, student_id),
  FOREIGN KEY(announcement_id) REFERENCES cgm_announcements(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

-- PHANTOM's own attention watermark per oversight section (one row per PHANTOM
-- account per tab). It only records WHEN that operator last opened the section:
-- the badge ("new since you last looked") clears, the queue itself never does.
CREATE TABLE IF NOT EXISTS cgm_phantom_attention (
  member_profile_id INTEGER NOT NULL,
  tab_key TEXT NOT NULL,
  last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_id INTEGER NOT NULL DEFAULT 0,
  seen_total INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(member_profile_id, tab_key),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS cgm_recycle (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER,
  activity_id INTEGER,
  group_id INTEGER,
  entity_type TEXT NOT NULL,
  entity_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  detail TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  actor_label TEXT,
  actor_profile_id INTEGER,
  deleted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  restored_at DATETIME,
  restored_by_label TEXT
);

CREATE TABLE IF NOT EXISTS cgm_announcement_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  announcement_id INTEGER NOT NULL,
  reporter_student_id INTEGER,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(announcement_id) REFERENCES cgm_announcements(id)
);

CREATE TABLE IF NOT EXISTS cgm_whatsapp_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','revoked')),
  created_by_label TEXT,
  click_count INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  replaced_at DATETIME,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(group_id) REFERENCES cgm_groups(id)
);

CREATE TABLE IF NOT EXISTS cgm_whatsapp_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  clicked_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(link_id) REFERENCES cgm_whatsapp_links(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_attendance_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  group_id INTEGER,
  title TEXT NOT NULL,
  session_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_by_label TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  closed_at DATETIME,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id)
);

CREATE TABLE IF NOT EXISTS cgm_attendance_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('present','absent','late','excused')),
  note TEXT,
  original_status TEXT,
  recorded_by_label TEXT,
  recorded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  corrected_by_label TEXT,
  corrected_at DATETIME,
  correction_reason TEXT,
  FOREIGN KEY(session_id) REFERENCES cgm_attendance_sessions(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

-- GROUP LEADER CONSOLE ---------------------------------------------------
-- A leader's meetings for their own group. Group-scoped events that need a
-- name, a time and the reason the group exists that week — created from the
-- leader console, shown on every member's calendar and to the organizer.
CREATE TABLE IF NOT EXISTS cgm_group_meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  agenda TEXT,
  starts_at DATETIME NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  location TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','cancelled','done')),
  created_by_appointment_id INTEGER,
  created_by_student_id INTEGER,
  created_by_label TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  cancelled_at DATETIME,
  cancel_reason TEXT,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(group_id) REFERENCES cgm_groups(id),
  FOREIGN KEY(created_by_student_id) REFERENCES cgm_students(id)
);

-- Leader → organizer requests (add / remove a member, report an issue). These
-- NEVER move anybody on their own: a request is a request, reviewed by the
-- organizers holding the matching class permission.
CREATE TABLE IF NOT EXISTS cgm_group_leader_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  activity_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  -- 'access': the leader asks the organizer to OPEN a capability that was
  -- withheld from their seat. Approving it grants the permission on the
  -- appointment and the tool appears for the leader on their next request.
  kind TEXT NOT NULL CHECK (kind IN ('add_member','remove_member','issue','access')),
  requested_by_student_id INTEGER NOT NULL,
  -- The single capability an 'access' request asks for (null for the others).
  requested_permission TEXT,
  requester_label TEXT,
  appointment_id INTEGER,
  target_student_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  reviewed_by_profile_id INTEGER,
  reviewer_label TEXT,
  review_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_at DATETIME,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id),
  FOREIGN KEY(group_id) REFERENCES cgm_groups(id),
  FOREIGN KEY(requested_by_student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_activity_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  activity_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('publication','completion','archive','cancellation')),
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_by_label TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(activity_id) REFERENCES cgm_activities(id)
);

CREATE TABLE IF NOT EXISTS cgm_activity_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER,
  name TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_by_profile_id INTEGER,
  created_by_label TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cgm_passkey_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined','completed')),
  note TEXT,
  handled_member_id INTEGER,
  handled_label TEXT,
  requested_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  handled_at DATETIME,
  -- Where the request came from: 'profile' proves the CURRENT passkey,
  -- 'login' is the forgot-my-passkey path and carries no proof, only the
  -- identifier — so the organizer is warned to verify the student first.
  source TEXT NOT NULL DEFAULT 'profile' CHECK (source IN ('profile','login')),
  -- The identifier the student typed on the sign-in page (shown to the
  -- organizer so they can match it against the roster).
  requested_identifier TEXT,
  -- The one-time collection code, stored only as a SHA-256 hash: the browser
  -- that filed the request must present it to collect the new passkey, so a
  -- third party who merely knows the index number cannot take it.
  claim_token_hash TEXT,
  claim_issued_at DATETIME
);

-- One-time self-service passkey links. An organizer issues a link for ONE
-- member; opening it mints a new system-generated passkey without an approval
-- step, exactly once. The raw code is never stored — only its SHA-256 hash —
-- and the single-use guarantee is the conditional UPDATE in the redeem route.
CREATE TABLE IF NOT EXISTS cgm_passkey_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  class_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  code_hint TEXT,
  expires_at DATETIME NOT NULL,
  note TEXT,
  created_by_profile_id INTEGER,
  created_by_label TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  used_at DATETIME,
  used_ip_hash TEXT,
  revoked_at DATETIME,
  revoked_by_profile_id INTEGER,
  revoked_by_label TEXT,
  revoked_reason TEXT,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE TABLE IF NOT EXISTS cgm_student_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT,
  read_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);


-- COLLECTIONS ---------------------------------------------------------------
-- A shared workspace references its existing classes or activity-specific
-- groups. It never copies students, memberships, assignments or leadership.
CREATE TABLE IF NOT EXISTS cgm_collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('classes','groups')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','active','rejected','suspended','archived')),
  created_by_profile_id INTEGER,
  created_by_label TEXT NOT NULL DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  archived_at DATETIME
);

CREATE TABLE IF NOT EXISTS cgm_collection_classes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
  added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  added_by_profile_id INTEGER,
  removed_at DATETIME,
  removed_by_profile_id INTEGER,
  FOREIGN KEY(collection_id) REFERENCES cgm_collections(id),
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id)
);

CREATE TABLE IF NOT EXISTS cgm_collection_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  source_activity_id INTEGER NOT NULL,
  source_class_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
  added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  added_by_profile_id INTEGER,
  removed_at DATETIME,
  removed_by_profile_id INTEGER,
  FOREIGN KEY(collection_id) REFERENCES cgm_collections(id),
  FOREIGN KEY(group_id) REFERENCES cgm_groups(id),
  FOREIGN KEY(source_class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(group_id, source_activity_id) REFERENCES cgm_groups(id, activity_id),
  FOREIGN KEY(source_activity_id, source_class_id) REFERENCES cgm_activities(id, class_id)
);

CREATE TABLE IF NOT EXISTS cgm_collection_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL,
  actor_type TEXT NOT NULL DEFAULT 'system' CHECK (actor_type IN ('phantom','organizer','system')),
  actor_profile_id INTEGER,
  actor_label TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT 'collection',
  entity_id TEXT,
  source_class_id INTEGER,
  source_group_id INTEGER,
  context_json TEXT NOT NULL DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(collection_id) REFERENCES cgm_collections(id),
  FOREIGN KEY(source_class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(source_group_id) REFERENCES cgm_groups(id)
);

-- PHASE 6: operational records are collection-scoped and retain their own
-- audience/source snapshots. They never create or rewrite class announcements
-- or original class attendance rows.
CREATE TABLE IF NOT EXISTS cgm_collection_announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  audience_kind TEXT NOT NULL CHECK (audience_kind IN ('collection','classes','groups','participants')),
  audience_json TEXT NOT NULL DEFAULT '{}',
  created_by_profile_id INTEGER,
  created_by_label TEXT NOT NULL DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(collection_id) REFERENCES cgm_collections(id)
);
CREATE TABLE IF NOT EXISTS cgm_collection_announcement_recipients (
  announcement_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  source_paths_json TEXT NOT NULL DEFAULT '[]',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(announcement_id, student_id),
  FOREIGN KEY(announcement_id) REFERENCES cgm_collection_announcements(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);
CREATE TABLE IF NOT EXISTS cgm_collection_attendance_sources (
  attendance_session_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('class','group')),
  source_id INTEGER NOT NULL,
  source_class_id INTEGER NOT NULL,
  source_group_id INTEGER,
  PRIMARY KEY(attendance_session_id, student_id, source_kind, source_id),
  FOREIGN KEY(attendance_session_id) REFERENCES cgm_attendance_sessions(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id),
  FOREIGN KEY(source_class_id) REFERENCES cgm_classes(id),
  FOREIGN KEY(source_group_id) REFERENCES cgm_groups(id)
);
CREATE TABLE IF NOT EXISTS cgm_collection_attendance_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attendance_session_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  source_paths_json TEXT NOT NULL DEFAULT '[]',
  action TEXT NOT NULL CHECK (action IN ('recorded','corrected')),
  old_status TEXT,
  new_status TEXT NOT NULL CHECK (new_status IN ('present','absent','late','excused')),
  reason TEXT,
  actor_profile_id INTEGER,
  actor_label TEXT NOT NULL DEFAULT '',
  occurred_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(attendance_session_id) REFERENCES cgm_attendance_sessions(id),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

-- §30: module-wide policy switches. PHANTOM decides per process whether the
-- normal approval flow applies, whether it happens automatically, or whether
-- the process is closed entirely. Defaults always preserve the spec flow.
CREATE TABLE IF NOT EXISTS cgm_module_policies (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by_label TEXT,
  updated_at DATETIME
);


-- §31: per-category notification preferences. Critical categories (security,
-- registration) are enforced server-side and can never be muted.
CREATE TABLE IF NOT EXISTS cgm_notification_prefs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  category TEXT NOT NULL,
  muted INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME,
  UNIQUE (student_id, category),
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);


-- One row per browser/device that agreed to receive system notifications.
-- Only the push endpoint and its own keys are stored; nothing about the student
-- beyond who owns the row, and the endpoint is unique so a re-subscribe updates
-- instead of duplicating. Dead endpoints are deleted on the first 404/410.
CREATE TABLE IF NOT EXISTS cgm_push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(student_id) REFERENCES cgm_students(id)
);

CREATE INDEX IF NOT EXISTS idx_cgm_push_student ON cgm_push_subscriptions(student_id);

CREATE TABLE IF NOT EXISTS cgm_approval_delegations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_profile_id INTEGER NOT NULL,
  class_id INTEGER NOT NULL,
  granted_by_profile_id INTEGER,
  granted_by_label TEXT,
  max_batch INTEGER,
  approvals_used INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  revoked_at DATETIME,
  revoked_by_label TEXT,
  FOREIGN KEY(class_id) REFERENCES cgm_classes(id)
);

CREATE TABLE IF NOT EXISTS cgm_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT NOT NULL DEFAULT 'system' CHECK (actor_type IN ('phantom','organizer','student','system')),
  actor_label TEXT NOT NULL DEFAULT '',
  actor_profile_id INTEGER,
  actor_student_id INTEGER,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id TEXT,
  class_id INTEGER,
  activity_id INTEGER,
  context_json TEXT NOT NULL DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`;

/**
 * Index-only statements. They run inside the version-gated migration block
 * (after every table exists), and every one is IF NOT EXISTS, so a repeated
 * boot never fails.
 */
export const CGM_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_cgm_passkey_requests_student ON cgm_passkey_requests(student_id, status);
CREATE INDEX IF NOT EXISTS idx_cgm_passkey_requests_claim ON cgm_passkey_requests(claim_token_hash);
CREATE INDEX IF NOT EXISTS idx_cgm_passkey_requests_class ON cgm_passkey_requests(class_id, status);
CREATE INDEX IF NOT EXISTS idx_cgm_passkey_links_student ON cgm_passkey_links(student_id, class_id);
CREATE INDEX IF NOT EXISTS idx_cgm_passkey_links_code ON cgm_passkey_links(code_hash);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_students_identity ON cgm_students(institution_key, index_number_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_students_sequence ON cgm_students(passkey_sequence);
CREATE INDEX IF NOT EXISTS idx_cgm_students_status ON cgm_students(status);
CREATE INDEX IF NOT EXISTS idx_cgm_sessions_student ON cgm_student_sessions(student_id);
CREATE INDEX IF NOT EXISTS idx_cgm_sessions_hash ON cgm_student_sessions(token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_sessions_live_token ON cgm_student_sessions(token_hash) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_cgm_class_organizers_member ON cgm_class_organizers(member_profile_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_class_organizers_unique ON cgm_class_organizers(class_id, member_profile_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_cgm_class_organizers_class ON cgm_class_organizers(class_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_class_members_unique ON cgm_class_members(class_id, student_id);
CREATE INDEX IF NOT EXISTS idx_cgm_class_members_student ON cgm_class_members(student_id);
CREATE INDEX IF NOT EXISTS idx_cgm_collections_status ON cgm_collections(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cgm_collections_creator ON cgm_collections(created_by_profile_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_collection_classes_active
  ON cgm_collection_classes(collection_id, class_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_cgm_collection_classes_class
  ON cgm_collection_classes(class_id, status, collection_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_collection_groups_active
  ON cgm_collection_groups(collection_id, group_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_cgm_collection_groups_group
  ON cgm_collection_groups(group_id, status, collection_id);
CREATE INDEX IF NOT EXISTS idx_cgm_collection_groups_source_class
  ON cgm_collection_groups(source_class_id, status, collection_id);
CREATE INDEX IF NOT EXISTS idx_cgm_collection_audit_history
  ON cgm_collection_audit(collection_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_cgm_collection_audit_action
  ON cgm_collection_audit(action, id DESC);
CREATE INDEX IF NOT EXISTS idx_cgm_collection_announcements
  ON cgm_collection_announcements(collection_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_cgm_collection_announcement_recipients_student
  ON cgm_collection_announcement_recipients(student_id, announcement_id);
CREATE INDEX IF NOT EXISTS idx_cgm_collection_attendance_sources_student
  ON cgm_collection_attendance_sources(student_id, attendance_session_id);
CREATE INDEX IF NOT EXISTS idx_cgm_collection_attendance_sources_class
  ON cgm_collection_attendance_sources(source_class_id, attendance_session_id);
CREATE INDEX IF NOT EXISTS idx_cgm_collection_attendance_events_history
  ON cgm_collection_attendance_events(attendance_session_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_cgm_roster_class ON cgm_roster_entries(class_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_roster_unique ON cgm_roster_entries(class_id, index_number_key);
CREATE INDEX IF NOT EXISTS idx_cgm_roster_student ON cgm_roster_entries(student_id);
CREATE INDEX IF NOT EXISTS idx_cgm_regreq_class ON cgm_registration_requests(class_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_regreq_pending ON cgm_registration_requests(roster_entry_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_cgm_memreq_class ON cgm_membership_requests(class_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_memreq_pending ON cgm_membership_requests(class_id, student_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_cgm_invitations_class ON cgm_invitations(class_id);
CREATE INDEX IF NOT EXISTS idx_cgm_activities_class ON cgm_activities(class_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_activities_id_class ON cgm_activities(id, class_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_groups_id_activity ON cgm_groups(id, activity_id);
CREATE INDEX IF NOT EXISTS idx_cgm_eligible_student ON cgm_activity_eligible(student_id);
CREATE INDEX IF NOT EXISTS idx_cgm_groups_activity ON cgm_groups(activity_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_groups_position ON cgm_groups(activity_id, position);
CREATE INDEX IF NOT EXISTS idx_cgm_assignments_group ON cgm_group_assignments(group_id);
CREATE INDEX IF NOT EXISTS idx_cgm_assignments_student ON cgm_group_assignments(student_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_assignments_one_active ON cgm_group_assignments(activity_id, student_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_leadership_one_leader ON cgm_leadership_appointments(group_id, role) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_cgm_leadership_student ON cgm_leadership_appointments(student_id);
CREATE INDEX IF NOT EXISTS idx_cgm_group_meetings_group ON cgm_group_meetings(group_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_cgm_group_meetings_activity ON cgm_group_meetings(activity_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_cgm_group_leader_requests_group ON cgm_group_leader_requests(group_id, status);
CREATE INDEX IF NOT EXISTS idx_cgm_group_leader_requests_activity ON cgm_group_leader_requests(activity_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_group_leader_requests_pending
  ON cgm_group_leader_requests(group_id, kind, target_student_id) WHERE status = 'pending' AND target_student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cgm_elections_group ON cgm_elections(group_id);
CREATE INDEX IF NOT EXISTS idx_cgm_candidates_election ON cgm_candidates(election_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_participation_unique ON cgm_election_participation(election_id, student_id);
CREATE INDEX IF NOT EXISTS idx_cgm_ballots_election ON cgm_election_ballots(election_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_ballots_pseudonym ON cgm_election_ballots(election_id, voter_pseudonym) WHERE voter_pseudonym IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_ballots_public ON cgm_election_ballots(election_id, voter_student_id) WHERE voter_student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cgm_announcements_class ON cgm_announcements(class_id);
CREATE INDEX IF NOT EXISTS idx_cgm_announcements_group ON cgm_announcements(group_id);
CREATE INDEX IF NOT EXISTS idx_cgm_whatsapp_group ON cgm_whatsapp_links(group_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_whatsapp_active ON cgm_whatsapp_links(group_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_cgm_attendance_sessions_activity ON cgm_attendance_sessions(activity_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_attendance_record ON cgm_attendance_records(session_id, student_id);
CREATE INDEX IF NOT EXISTS idx_cgm_notifications_student ON cgm_student_notifications(student_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_notifications_dedupe ON cgm_student_notifications(student_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cgm_audit_class ON cgm_audit(class_id);
CREATE INDEX IF NOT EXISTS idx_cgm_audit_action ON cgm_audit(action);
CREATE INDEX IF NOT EXISTS idx_cgm_snapshots_activity ON cgm_activity_snapshots(activity_id);
CREATE INDEX IF NOT EXISTS idx_cgm_templates_class ON cgm_activity_templates(class_id);
CREATE INDEX IF NOT EXISTS idx_cgm_change_requests_student ON cgm_profile_change_requests(student_id);
CREATE INDEX IF NOT EXISTS idx_cgm_change_requests_status ON cgm_profile_change_requests(status);
CREATE INDEX IF NOT EXISTS idx_cgm_rechoose_status ON cgm_rechoose_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_cgm_move_requests_status ON cgm_move_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_cgm_move_requests_activity ON cgm_move_requests(activity_id, status);
CREATE INDEX IF NOT EXISTS idx_cgm_force_get_requests_activity ON cgm_force_get_requests(activity_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_cgm_force_get_requests_status ON cgm_force_get_requests(status, submitted_at);
CREATE INDEX IF NOT EXISTS idx_cgm_force_get_items_request ON cgm_force_get_request_items(request_id, version);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_force_get_items_unique ON cgm_force_get_request_items(request_id, version, student_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_force_get_entries_unique ON cgm_force_get_request_entries(request_id, version, roster_entry_id);
CREATE INDEX IF NOT EXISTS idx_cgm_force_get_entries_request ON cgm_force_get_request_entries(request_id, version);
CREATE INDEX IF NOT EXISTS idx_cgm_force_get_reservations_activity ON cgm_force_get_reservations(activity_id, status);
CREATE INDEX IF NOT EXISTS idx_cgm_force_get_reservations_entry ON cgm_force_get_reservations(roster_entry_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_force_get_reservations_live ON cgm_force_get_reservations(activity_id, roster_entry_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_cgm_force_get_designations_student ON cgm_force_get_designations(activity_id, student_id, status);
CREATE INDEX IF NOT EXISTS idx_cgm_force_get_designations_group ON cgm_force_get_designations(designated_group_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_force_get_designations_live ON cgm_force_get_designations(activity_id, student_id) WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_cgm_rechoose_student ON cgm_rechoose_requests(activity_id, student_id, status);
CREATE INDEX IF NOT EXISTS idx_cgm_rechoose_activity ON cgm_rechoose_requests(activity_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_cgm_rechoose_pending ON cgm_rechoose_requests(activity_id, student_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_cgm_organizer_apps_status ON cgm_organizer_applications(status);
CREATE INDEX IF NOT EXISTS idx_cgm_organizer_apps_user ON cgm_organizer_applications(user_id);
CREATE INDEX IF NOT EXISTS idx_cgm_delegations_member ON cgm_approval_delegations(member_profile_id);
CREATE INDEX IF NOT EXISTS idx_cgm_delegations_class ON cgm_approval_delegations(class_id);
`;
