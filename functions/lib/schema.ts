// Cloudflare D1 schema, safe migrations, and foundational Code Rx Vault seeds.
// Existing website tables are retained. New organization data lives in additive
// tables so a production deployment never deletes site content or members.

import type { Env } from '../env';
import { hashPassword } from './auth';
import { allocateMemberCode, FOUNDING_CODENAMES, VAULT_SECTION_SEEDS } from './vault';
import { DEFAULT_CAL_LEVELS, SCORE_RULE_SEEDS, readCalLevels, resolveCalcitoninLevel } from './score';
import { CGM_INDEXES, CGM_SCHEMA } from './cgm/schema';
import { SAMPLING_INDEXES, SAMPLING_SCHEMA } from './sampling/schema';
import { BUSINESS_SCHEMA } from './business/schema';
import { SAMPLING_SPLASH_INDEXES, SAMPLING_SPLASH_SCHEMA } from './sampling/splash-schema';
import { STORAGE_INDEXES, STORAGE_SCHEMA } from './storage/schema';

/**
 * The business division's tables are appended here, exactly as
 * `SYSTEM_ARCHITECTURE.md` §2 specifies, so that one idempotent `ensureSchema` on
 * every cold start creates the whole platform's schema including `/business`.
 *
 * This was missing until Phase 6. Its absence was not visible through the catalogue
 * (whose own `ensureBusinessCatalogue` applied the same DDL lazily) but it made every
 * other business table invisible to `wrangler d1 execute` and to any handler that
 * touched the database before the catalogue route had run. Phase 6's quotation
 * requests are such a handler, which is how the gap surfaced: the sequence table did
 * not exist at the moment the first reference was allocated.
 *
 * The DDL is deliberately the same constant the catalogue seeds from, so there is one
 * definition of the business schema rather than two that could drift.
 */
// M14 appends two more modules, additively, in the same place: the SAMPLING
// Splash Studio (a game's presentation layer) and the platform-wide storage
// registry that the PHANTOM Storage Management Centre reads. Neither replaces
// an existing definition — every table they add is new.
const SCHEMA = `${CGM_SCHEMA}${SAMPLING_SCHEMA}${SAMPLING_SPLASH_SCHEMA}${STORAGE_SCHEMA}${BUSINESS_SCHEMA}
CREATE TABLE IF NOT EXISTS applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  activation_completed_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  phone TEXT,
  date TEXT NOT NULL,
  source TEXT DEFAULT 'website',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread','read','archived')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS site_content (
  id INTEGER PRIMARY KEY DEFAULT 1,
  data TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT single_row CHECK (id = 1)
);

-- Legacy members remain the website-facing member list. member_profiles below
-- adds the secure identity, member ID, status, roles, and Vault relationship.
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  phone_login_key TEXT,
  role TEXT DEFAULT 'member',
  joined_date TEXT NOT NULL,
  points INTEGER DEFAULT 0,
  level TEXT DEFAULT 'Pharmacy Technologist',
  is_active INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin','phantom')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS member_sequences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_value INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS member_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER UNIQUE,
  member_record_id INTEGER UNIQUE,
  member_code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending_activation' CHECK (status IN ('pending_activation','active','locked','archived')),
  primary_role_id INTEGER,
  codename_path TEXT NOT NULL DEFAULT 'member' CHECK (codename_path IN ('member','custom_founding','direct_founding')),
  locked_reason TEXT,
  locked_at DATETIME,
  archived_at DATETIME,
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(member_record_id) REFERENCES members(id),
  FOREIGN KEY(primary_role_id) REFERENCES roles(id)
);

-- The six founding leaders' public pages. One row per seat (PHANTOM + the five
-- founding codenames). A row is the source of truth for a founder's public
-- profile, so a founder can edit their own page without a deploy. Public and
-- private fields sit side by side with explicit visibility flags, and the
-- server only ever serialises the public ones (see functions/lib/founders.ts).
CREATE TABLE IF NOT EXISTS founder_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  seat TEXT NOT NULL UNIQUE,
  member_profile_id INTEGER UNIQUE,
  headline TEXT,
  bio TEXT,
  focus_json TEXT NOT NULL DEFAULT '[]',
  achievements_json TEXT NOT NULL DEFAULT '[]',
  photo_url TEXT,
  email TEXT,
  email_public INTEGER NOT NULL DEFAULT 0,
  phone TEXT,
  phone_public INTEGER NOT NULL DEFAULT 0,
  whatsapp TEXT,
  whatsapp_public INTEGER NOT NULL DEFAULT 0,
  links_json TEXT NOT NULL DEFAULT '[]',
  private_note TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  display_order INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_by_label TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE INDEX IF NOT EXISTS idx_founder_profiles_order ON founder_profiles(display_order, seat);

-- A single throwaway table for the API self-test (/api/diagnostics). It exists
-- so "can this database be written to?" can be answered without touching a real
-- record, and so the answer is a fact rather than an inference.
CREATE TABLE IF NOT EXISTS diagnostic_heartbeats (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS member_activations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_profile_id INTEGER NOT NULL,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at DATETIME,
  revoked_at DATETIME,
  sent_at DATETIME,
  delivery_status TEXT NOT NULL DEFAULT 'not_sent',
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INTEGER NOT NULL,
  section_slug TEXT NOT NULL,
  can_view INTEGER NOT NULL DEFAULT 0,
  can_create INTEGER NOT NULL DEFAULT 0,
  can_edit INTEGER NOT NULL DEFAULT 0,
  can_delete INTEGER NOT NULL DEFAULT 0,
  can_manage INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(role_id, section_slug),
  FOREIGN KEY(role_id) REFERENCES roles(id)
);

CREATE TABLE IF NOT EXISTS member_permission_overrides (
  member_profile_id INTEGER NOT NULL,
  section_slug TEXT NOT NULL,
  can_view INTEGER,
  can_create INTEGER,
  can_edit INTEGER,
  can_delete INTEGER,
  can_manage INTEGER,
  updated_by_user_id INTEGER,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(member_profile_id, section_slug),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS member_role_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_profile_id INTEGER NOT NULL,
  previous_role_id INTEGER,
  new_role_id INTEGER NOT NULL,
  changed_by_user_id INTEGER,
  reason TEXT,
  changed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS codenames (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  normalized_name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  pool TEXT NOT NULL DEFAULT 'member' CHECK (pool IN ('member','founding')),
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','claimed','retired')),
  reserved_note TEXT,
  reserved_by_user_id INTEGER,
  claimed_by_member_profile_id INTEGER UNIQUE,
  claimed_at DATETIME,
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(claimed_by_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS codename_selection_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_profile_id INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed','expired')),
  pool TEXT NOT NULL DEFAULT 'member' CHECK (pool IN ('member','founding')),
  assignment_source TEXT NOT NULL DEFAULT 'ballot' CHECK (assignment_source IN ('ballot','phantom_direct')),
  passes_used INTEGER NOT NULL DEFAULT 0 CHECK (passes_used BETWEEN 0 AND 2),
  claimed_codename_id INTEGER,
  current_codename_id INTEGER,
  -- The slot order and revealed IDs remain server-side until a card is opened.
  -- They support a three-choice comparison ballot without exposing covered names.
  ballot_slots_json TEXT NOT NULL DEFAULT '[]',
  revealed_codenames_json TEXT NOT NULL DEFAULT '[]',
  review_target_count INTEGER NOT NULL DEFAULT 3,
  started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  completed_at DATETIME,
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY(claimed_codename_id) REFERENCES codenames(id),
  FOREIGN KEY(current_codename_id) REFERENCES codenames(id)
);

CREATE TABLE IF NOT EXISTS codename_selection_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL,
  codename_id INTEGER,
  action TEXT NOT NULL CHECK (action IN ('unavailable_check','available_check','passed','claimed')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(session_id) REFERENCES codename_selection_sessions(id),
  FOREIGN KEY(codename_id) REFERENCES codenames(id)
);

CREATE TABLE IF NOT EXISTS codename_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codename_id INTEGER NOT NULL,
  member_profile_id INTEGER,
  event_type TEXT NOT NULL CHECK (event_type IN ('added','reserved','unreserved','claimed','released','retired')),
  acted_by_user_id INTEGER,
  note TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(codename_id) REFERENCES codenames(id),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS website_admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_profile_id INTEGER NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','removed')),
  assigned_by_user_id INTEGER,
  assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  suspended_at DATETIME,
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS website_admin_permissions (
  website_admin_id INTEGER NOT NULL,
  permission_key TEXT NOT NULL,
  allowed INTEGER NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(website_admin_id, permission_key),
  FOREIGN KEY(website_admin_id) REFERENCES website_admins(id)
);

CREATE TABLE IF NOT EXISTS vault_sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_sensitive INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vault_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_code TEXT UNIQUE,
  section_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  content_json TEXT,
  content_format TEXT NOT NULL DEFAULT 'plain',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','approved','active','archived')),
  tags_json TEXT NOT NULL DEFAULT '[]',
  related_project_id INTEGER,
  word_count INTEGER NOT NULL DEFAULT 0,
  last_saved_at DATETIME,
  visibility TEXT NOT NULL DEFAULT 'section' CHECK (visibility IN ('section','members','restricted')),
  file_key TEXT,
  created_by_member_profile_id INTEGER,
  updated_by_member_profile_id INTEGER,
  is_archived INTEGER NOT NULL DEFAULT 0,
  archived_from_status TEXT,
  archived_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(section_id) REFERENCES vault_sections(id)
);

CREATE TABLE IF NOT EXISTS vault_document_sequences (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_value INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS member_share_permissions (
  member_profile_id INTEGER PRIMARY KEY,
  can_share INTEGER NOT NULL DEFAULT 0,
  can_download INTEGER NOT NULL DEFAULT 0,
  updated_by_user_id INTEGER,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS vault_shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  -- Encrypted with the deployment secret. This lets an authorized creator
  -- recopy a previously-created link without storing the bearer token in
  -- plaintext or exposing it from the public endpoint.
  token_ciphertext TEXT,
  created_by_member_profile_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  allow_download INTEGER NOT NULL DEFAULT 0,
  expires_at DATETIME,
  last_accessed_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(document_id) REFERENCES vault_documents(id),
  FOREIGN KEY(created_by_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS document_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  version_number INTEGER NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  content_json TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  tags_json TEXT NOT NULL DEFAULT '[]',
  related_project_id INTEGER,
  word_count INTEGER NOT NULL DEFAULT 0,
  file_key TEXT,
  changed_by_member_profile_id INTEGER,
  change_note TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(document_id, version_number),
  FOREIGN KEY(document_id) REFERENCES vault_documents(id)
);

CREATE TABLE IF NOT EXISTS vault_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  normalized_name TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS vault_document_tags (
  document_id INTEGER NOT NULL,
  tag_id INTEGER NOT NULL,
  PRIMARY KEY(document_id, tag_id),
  FOREIGN KEY(document_id) REFERENCES vault_documents(id),
  FOREIGN KEY(tag_id) REFERENCES vault_tags(id)
);

CREATE TABLE IF NOT EXISTS vault_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER,
  section_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  file_key TEXT NOT NULL UNIQUE,
  mime_type TEXT,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  uploaded_by_member_profile_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(document_id) REFERENCES vault_documents(id),
  FOREIGN KEY(section_id) REFERENCES vault_sections(id)
);

CREATE TABLE IF NOT EXISTS vault_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_member_profile_id INTEGER,
  action TEXT NOT NULL,
  section_id INTEGER,
  document_id INTEGER,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(actor_member_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY(section_id) REFERENCES vault_sections(id),
  FOREIGN KEY(document_id) REFERENCES vault_documents(id)
);

CREATE TABLE IF NOT EXISTS vault_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  block_id TEXT,
  author_member_profile_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  is_resolved INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(document_id) REFERENCES vault_documents(id),
  FOREIGN KEY(author_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS vault_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planning',
  description TEXT NOT NULL DEFAULT '',
  lead_member_profile_id INTEGER,
  github_url TEXT,
  documentation_url TEXT,
  timeline TEXT,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_by_member_profile_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(lead_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS vault_project_members (
  project_id INTEGER NOT NULL,
  member_profile_id INTEGER NOT NULL,
  responsibility TEXT,
  added_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(project_id, member_profile_id),
  FOREIGN KEY(project_id) REFERENCES vault_projects(id),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS vault_project_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  file_key TEXT NOT NULL,
  uploaded_by_member_profile_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(project_id) REFERENCES vault_projects(id)
);

CREATE TABLE IF NOT EXISTS vault_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo',
  assigned_member_profile_id INTEGER,
  due_at TEXT,
  created_by_member_profile_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(project_id) REFERENCES vault_projects(id),
  FOREIGN KEY(assigned_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  section_id INTEGER,
  project_id INTEGER,
  title TEXT NOT NULL,
  held_at TEXT NOT NULL,
  agenda TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'members' CHECK (visibility IN ('members','restricted')),
  created_by_member_profile_id INTEGER,
  updated_by_member_profile_id INTEGER,
  is_archived INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(section_id) REFERENCES vault_sections(id)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_user_id INTEGER,
  actor_member_profile_id INTEGER,
  action TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS score_rules (
  rule_key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  points INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_by_user_id INTEGER,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cal_level_definitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  level_key TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  min_points INTEGER NOT NULL,
  sort_order INTEGER NOT NULL,
  updated_by_user_id INTEGER,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(min_points),
  UNIQUE(sort_order)
);

CREATE TABLE IF NOT EXISTS member_score_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_profile_id INTEGER NOT NULL,
  member_record_id INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  rule_key TEXT,
  reference_type TEXT,
  reference_id TEXT,
  points_delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(member_profile_id, rule_key, reference_type, reference_id),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY(member_record_id) REFERENCES members(id)
);

CREATE TABLE IF NOT EXISTS notification_delegates (
  member_profile_id INTEGER PRIMARY KEY,
  can_send INTEGER NOT NULL DEFAULT 0,
  assigned_by_user_id INTEGER,
  assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  audience_type TEXT NOT NULL CHECK (audience_type IN ('all','selected','role','system')),
  audience_label TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleted')),
  created_by_member_profile_id INTEGER,
  created_by_user_id INTEGER,
  sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(created_by_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS notification_recipients (
  notification_id INTEGER NOT NULL,
  member_profile_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread','read')),
  delivered_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  read_at DATETIME,
  PRIMARY KEY(notification_id, member_profile_id),
  FOREIGN KEY(notification_id) REFERENCES notifications(id),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

-- Community + messaging system. Public visitors are explicitly separate from
-- authenticated Code Rx members, and all private conversations reference the
-- existing member_profiles table and never use public guest identities.
CREATE TABLE IF NOT EXISTS community_guest_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  email_hash TEXT NOT NULL,
  public_handle TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','restricted','banned')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS public_forum_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_by_guest_id INTEGER,
  created_by_member_profile_id INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','locked','archived','deleted')),
  is_pinned INTEGER NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(created_by_guest_id) REFERENCES community_guest_sessions(id),
  FOREIGN KEY(created_by_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS public_forum_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  parent_post_id INTEGER,
  created_by_guest_id INTEGER,
  created_by_member_profile_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleted','hidden')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(thread_id) REFERENCES public_forum_threads(id),
  FOREIGN KEY(parent_post_id) REFERENCES public_forum_posts(id),
  FOREIGN KEY(created_by_guest_id) REFERENCES community_guest_sessions(id),
  FOREIGN KEY(created_by_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS public_forum_reactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  actor_key TEXT NOT NULL,
  emoji TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(post_id, actor_key, emoji),
  FOREIGN KEY(post_id) REFERENCES public_forum_posts(id)
);

CREATE TABLE IF NOT EXISTS public_forum_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER,
  post_id INTEGER,
  reporter_key TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','resolved','dismissed')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_by_user_id INTEGER,
  reviewed_at DATETIME
);

CREATE TABLE IF NOT EXISTS public_chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  body TEXT NOT NULL,
  created_by_guest_id INTEGER,
  created_by_member_profile_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleted','hidden')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(created_by_guest_id) REFERENCES community_guest_sessions(id),
  FOREIGN KEY(created_by_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS community_conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('dm','group')),
  direct_key TEXT UNIQUE,
  title TEXT,
  description TEXT NOT NULL DEFAULT '',
  image_key TEXT,
  join_mode TEXT NOT NULL DEFAULT 'invite' CHECK (join_mode IN ('invite','open','approval','assigned')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','locked','archived','deleted')),
  owner_member_profile_id INTEGER,
  pinned_message_id INTEGER,
  telegram_sync_enabled INTEGER NOT NULL DEFAULT 0,
  telegram_chat_id TEXT UNIQUE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(owner_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS community_conversation_members (
  conversation_id INTEGER NOT NULL,
  member_profile_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','admin','moderator','member')),
  membership_status TEXT NOT NULL DEFAULT 'active' CHECK (membership_status IN ('active','left','removed')),
  muted_until DATETIME,
  joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  last_read_message_id INTEGER,
  last_read_at DATETIME,
  PRIMARY KEY(conversation_id, member_profile_id),
  FOREIGN KEY(conversation_id) REFERENCES community_conversations(id),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS community_group_join_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL,
  member_profile_id INTEGER NOT NULL,
  message TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_by_member_profile_id INTEGER,
  reviewed_at DATETIME,
  UNIQUE(conversation_id, member_profile_id),
  FOREIGN KEY(conversation_id) REFERENCES community_conversations(id),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS community_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL,
  sender_member_profile_id INTEGER,
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text','image','file','voice','video','system','announcement')),
  body TEXT NOT NULL DEFAULT '',
  reply_to_message_id INTEGER,
  source TEXT NOT NULL DEFAULT 'website' CHECK (source IN ('website','telegram','system')),
  telegram_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleted','hidden')),
  edited_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(conversation_id) REFERENCES community_conversations(id),
  FOREIGN KEY(sender_member_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY(reply_to_message_id) REFERENCES community_messages(id),
  UNIQUE(conversation_id, source, telegram_message_id)
);

CREATE TABLE IF NOT EXISTS community_message_reactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL,
  member_profile_id INTEGER NOT NULL,
  emoji TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(message_id, member_profile_id, emoji),
  FOREIGN KEY(message_id) REFERENCES community_messages(id),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS community_message_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL,
  reporter_member_profile_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','resolved','dismissed')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  reviewed_by_member_profile_id INTEGER,
  reviewed_at DATETIME,
  FOREIGN KEY(message_id) REFERENCES community_messages(id),
  FOREIGN KEY(reporter_member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS community_message_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('image','video','document','pdf','audio','other')),
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleted','moderated')),
  telegram_sync_status TEXT NOT NULL DEFAULT 'not_requested',
  telegram_synced_at DATETIME,
  telegram_sync_error TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(message_id) REFERENCES community_messages(id)
);

CREATE TABLE IF NOT EXISTS community_media_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('global','area','group')),
  scope_key TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('all','image','video','document','pdf','audio','other')),
  enabled INTEGER NOT NULL DEFAULT 0,
  max_bytes INTEGER NOT NULL DEFAULT 0,
  allowed_mimes_json TEXT NOT NULL DEFAULT '[]',
  storage_limit_bytes INTEGER NOT NULL DEFAULT 0,
  telegram_auto_delete_after_sync INTEGER NOT NULL DEFAULT 0,
  updated_by_user_id INTEGER,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(scope_type, scope_key, media_type)
);

CREATE TABLE IF NOT EXISTS community_telegram_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_profile_id INTEGER NOT NULL UNIQUE,
  telegram_chat_id TEXT NOT NULL UNIQUE,
  telegram_user_id TEXT,
  linked_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  disconnected_at DATETIME,
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS community_telegram_link_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_profile_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  used_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS community_telegram_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_update_id TEXT NOT NULL UNIQUE,
  processed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  payload_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS community_telegram_message_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL,
  telegram_chat_id TEXT NOT NULL,
  telegram_message_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('website_to_telegram','telegram_to_website')),
  synced_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(telegram_chat_id, telegram_message_id),
  FOREIGN KEY(message_id) REFERENCES community_messages(id)
);

-- The unified PHANTOM Community inbox: one additive, channel-grouped view over
-- every message that reaches PHANTOM from anywhere on the website, without
-- touching or duplicating the records of record it points at.
CREATE TABLE IF NOT EXISTS phantom_inbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_key TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  actor_profile_id INTEGER,
  actor_label TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(source, source_id),
  FOREIGN KEY(actor_profile_id) REFERENCES member_profiles(id)
);

-- PHANTOM grants the founding members channel-by-channel message receive
-- permission here. Every switch starts off, and the recipient list for a
-- channel is only ever the phantom accounts plus the granted members.
CREATE TABLE IF NOT EXISTS phantom_inbox_channel_permissions (
  member_profile_id INTEGER NOT NULL,
  channel_key TEXT NOT NULL,
  can_receive INTEGER NOT NULL DEFAULT 0 CHECK (can_receive IN (0, 1)),
  assigned_by_user_id INTEGER,
  assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(member_profile_id, channel_key),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id),
  FOREIGN KEY(assigned_by_user_id) REFERENCES users(id)
);

-- PHANTOM's and each granted member's own unread cursor into the shared inbox.
-- One row per channel per reader; the cursor is the newest inbox row id the
-- reader has seen.
CREATE TABLE IF NOT EXISTS phantom_inbox_read_state (
  member_profile_id INTEGER NOT NULL,
  channel_key TEXT NOT NULL,
  last_read_item_id INTEGER NOT NULL DEFAULT 0,
  read_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(member_profile_id, channel_key),
  FOREIGN KEY(member_profile_id) REFERENCES member_profiles(id)
);

CREATE TABLE IF NOT EXISTS recycle_bin_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  deleted_by_user_id INTEGER,
  deleted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(deleted_by_user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_by_user_id INTEGER,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);
CREATE INDEX IF NOT EXISTS idx_contacts_status ON contacts(status);
CREATE INDEX IF NOT EXISTS idx_subscribers_email ON subscribers(email);
CREATE INDEX IF NOT EXISTS idx_members_phone_login_key ON members(phone_login_key);
CREATE INDEX IF NOT EXISTS idx_member_profiles_status ON member_profiles(status);
CREATE INDEX IF NOT EXISTS idx_member_profiles_role ON member_profiles(primary_role_id);
CREATE INDEX IF NOT EXISTS idx_member_activations_profile ON member_activations(member_profile_id, used_at, revoked_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_codenames_status ON codenames(status);
CREATE INDEX IF NOT EXISTS idx_codenames_pool_status ON codenames(pool, status);
CREATE INDEX IF NOT EXISTS idx_codename_events_session ON codename_selection_events(session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_vault_documents_section ON vault_documents(section_id, is_archived, updated_at);
CREATE INDEX IF NOT EXISTS idx_vault_documents_status ON vault_documents(status, is_archived, updated_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_vault_documents_code ON vault_documents(document_code);
CREATE INDEX IF NOT EXISTS idx_vault_shares_document ON vault_shares(document_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_cal_levels_min_points ON cal_level_definitions(min_points, sort_order);
CREATE INDEX IF NOT EXISTS idx_score_events_member ON member_score_events(member_profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notification_recipients_member ON notification_recipients(member_profile_id, status, delivered_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_sent ON notifications(sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_status_sent ON notifications(status, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_recycle_bin_deleted_at ON recycle_bin_items(deleted_at DESC);
CREATE INDEX IF NOT EXISTS idx_public_threads_activity ON public_forum_threads(status, is_pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_public_posts_thread ON public_forum_posts(thread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_public_chat_created ON public_chat_messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_conversations_activity ON community_conversations(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_members_profile ON community_conversation_members(member_profile_id, membership_status, joined_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_messages_conversation ON community_messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_message_reactions ON community_message_reactions(message_id, emoji);
CREATE INDEX IF NOT EXISTS idx_community_join_requests ON community_group_join_requests(conversation_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_community_attachments_message ON community_message_attachments(message_id, status);
CREATE INDEX IF NOT EXISTS idx_community_attachments_telegram_sync ON community_message_attachments(status, telegram_sync_status, created_at);
CREATE INDEX IF NOT EXISTS idx_community_telegram_links_message ON community_telegram_message_links(message_id, synced_at DESC);
CREATE INDEX IF NOT EXISTS idx_phantom_inbox_channel ON phantom_inbox(channel_key, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_phantom_inbox_source ON phantom_inbox(source, source_id);
CREATE INDEX IF NOT EXISTS idx_phantom_inbox_permissions_member ON phantom_inbox_channel_permissions(member_profile_id, can_receive);
CREATE INDEX IF NOT EXISTS idx_phantom_inbox_read_state_member ON phantom_inbox_read_state(member_profile_id, channel_key);
CREATE INDEX IF NOT EXISTS idx_vault_attachments_document ON vault_attachments(document_id, created_at);
CREATE INDEX IF NOT EXISTS idx_vault_activity_created ON vault_activity(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vault_projects_status ON vault_projects(status, is_archived);
CREATE INDEX IF NOT EXISTS idx_vault_tasks_project ON vault_tasks(project_id, status);
CREATE INDEX IF NOT EXISTS idx_meetings_project ON meetings(project_id, held_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_subject ON audit_logs(subject_type, subject_id);

-- =========================================================================
-- CLIENT PROJECT PORTAL (additive foundation)
--
-- Clients are deliberately NOT members: they never appear in users,
-- members, or member_profiles, so they cannot leak into member listings,
-- leaderboards, notification audiences, community membership, or Vault
-- permission checks. No existing table, column, index, or constraint is
-- modified by any statement below.
--
-- Credentials follow the platform's existing Vault-share discipline: only a
-- SHA-256 verifier is persisted, and a raw passkey is returned to an
-- authorized operator exactly once at generation time. Deliberately no
-- ciphertext column exists here (unlike vault_shares.token_ciphertext), so a
-- client passkey can never be recovered from the database.
-- =========================================================================

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  contact_name TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','archived','revoked')),
  notes TEXT NOT NULL DEFAULT '',
  suspended_at DATETIME,
  archived_at DATETIME,
  revoked_at DATETIME,
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(created_by_user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS client_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL,
  reference_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','archived')),
  -- Mirrors vault_projects: a soft archive flag alongside the workflow status,
  -- so archiving never destroys the row or its documents.
  is_archived INTEGER NOT NULL DEFAULT 0,
  archived_at DATETIME,
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(client_id) REFERENCES clients(id)
);

-- A client document is a PUBLICATION record, not a copy of the internal Vault
-- row. When it is linked to the Vault it pins the exact internal version, so a
-- later internal edit cannot silently change what a client sees.
CREATE TABLE IF NOT EXISTS client_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL,
  client_project_id INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT 'document' CHECK (category IN ('document','letter','agreement','report','deliverable','update')),
  reference_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '1.0',
  lifecycle_status TEXT NOT NULL DEFAULT 'draft' CHECK (lifecycle_status IN ('draft','in_review','approved','published','unpublished','archived')),
  client_visible INTEGER NOT NULL DEFAULT 0,
  allow_view INTEGER NOT NULL DEFAULT 1,
  allow_download INTEGER NOT NULL DEFAULT 0,
  is_archived INTEGER NOT NULL DEFAULT 0,
  vault_document_id INTEGER,
  vault_version_number INTEGER,
  content_snapshot TEXT,
  content_snapshot_format TEXT NOT NULL DEFAULT 'blocks',
  -- R2 key of the watermarked client-facing artifact produced by the stamping
  -- pipeline. An internal vault/... key must never be stored or served here.
  storage_reference TEXT,
  -- The presentation PHANTOM saved for this document's client delivery
  -- (custom header/watermark, or raw unformatted delivery), as JSON. NULL
  -- means the default branded, watermarked presentation.
  presentation_customization TEXT,
  published_at DATETIME,
  published_by_user_id INTEGER,
  unpublished_at DATETIME,
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(client_id) REFERENCES clients(id),
  FOREIGN KEY(client_project_id) REFERENCES client_projects(id),
  FOREIGN KEY(vault_document_id) REFERENCES vault_documents(id)
);

CREATE TABLE IF NOT EXISTS client_access_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL,
  client_project_id INTEGER,
  key_hash TEXT NOT NULL UNIQUE,
  -- Last four characters only, for operator recognition in the UI. Never the
  -- full credential and never enough to reconstruct it.
  key_hint TEXT,
  label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  expires_at DATETIME,
  last_used_at DATETIME,
  revoked_at DATETIME,
  revoked_by_user_id INTEGER,
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(client_id) REFERENCES clients(id),
  FOREIGN KEY(client_project_id) REFERENCES client_projects(id)
);

-- ONE session table for both credential types. A session is always bound to a
-- client AND a project; the credential that created it is either an access key
-- or a temporary link, never both.
CREATE TABLE IF NOT EXISTS client_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL,
  client_project_id INTEGER NOT NULL,
  access_key_id INTEGER,
  client_link_id INTEGER,
  session_hash TEXT NOT NULL UNIQUE,
  expires_at DATETIME NOT NULL,
  revoked_at DATETIME,
  last_seen_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  ip_hash TEXT,
  user_agent_hash TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  CHECK (access_key_id IS NOT NULL OR client_link_id IS NOT NULL),
  FOREIGN KEY(client_id) REFERENCES clients(id),
  FOREIGN KEY(client_project_id) REFERENCES client_projects(id),
  FOREIGN KEY(access_key_id) REFERENCES client_access_keys(id),
  FOREIGN KEY(client_link_id) REFERENCES client_links(id)
);

-- Temporary links. MODE 'passkey' still requires a client session. MODE
-- 'direct' mints a scoped, short-lived client_sessions row (client_link_id) and re-validates
-- the link on every request. Direct tokens are high-entropy and stored hashed.
CREATE TABLE IF NOT EXISTS client_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL,
  client_project_id INTEGER NOT NULL,
  client_document_id INTEGER,
  destination_type TEXT NOT NULL CHECK (destination_type IN ('project','overview','documents','letters','agreements','reports','deliverables','updates','document')),
  destination_id TEXT,
  -- Phase 7: 'view' opens the document reader, 'file' delivers the stamped
  -- client file only. A file destination is always a document destination with
  -- view denied and download required, enforced in the server, never in the UI.
  destination_intent TEXT NOT NULL DEFAULT 'view' CHECK (destination_intent IN ('view','file')),
  mode TEXT NOT NULL DEFAULT 'passkey' CHECK (mode IN ('passkey','direct')),
  token_hash TEXT NOT NULL UNIQUE,
  allow_view INTEGER NOT NULL DEFAULT 1,
  allow_download INTEGER NOT NULL DEFAULT 0,
  max_uses INTEGER,
  use_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  expires_at DATETIME,
  last_used_at DATETIME,
  revoked_at DATETIME,
  created_by_user_id INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(client_id) REFERENCES clients(id),
  FOREIGN KEY(client_project_id) REFERENCES client_projects(id),
  FOREIGN KEY(client_document_id) REFERENCES client_documents(id)
);


-- Durable brute-force throttle for the passkey endpoint. The existing
-- in-memory checkRateLimit() is per-isolate, so this gives the same policy a
-- surviving window in D1 without replacing that helper.
CREATE TABLE IF NOT EXISTS client_auth_throttle (
  scope_key TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  locked_until DATETIME
);

-- Per-kind, per-year readable reference sequences (CRX-PROJ-2026-001, ...).
-- Same atomic UPDATE ... RETURNING pattern as member_sequences.
CREATE TABLE IF NOT EXISTS client_reference_sequences (
  kind TEXT NOT NULL,
  year INTEGER NOT NULL,
  next_value INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY(kind, year)
);

CREATE INDEX IF NOT EXISTS idx_clients_status ON clients(status);
CREATE INDEX IF NOT EXISTS idx_client_projects_client ON client_projects(client_id, status, is_archived);
-- The review section a client sees on every document sent to them.
--
-- One row per answer, so a client who changes their mind leaves a trail rather
-- than overwriting what they said before; the newest row is the answer in force.
-- The decision vocabulary is fixed at four answers — approve, decline, pending,
-- and the client's own words — and the database refuses anything else.
CREATE TABLE IF NOT EXISTS client_document_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_document_id INTEGER NOT NULL,
  client_id INTEGER NOT NULL,
  client_project_id INTEGER NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approve','decline','pending','custom')),
  comment TEXT NOT NULL DEFAULT '',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(client_document_id) REFERENCES client_documents(id),
  FOREIGN KEY(client_id) REFERENCES clients(id),
  FOREIGN KEY(client_project_id) REFERENCES client_projects(id)
);

-- The client's signature on a document Code Rx sent them.
--
-- One row per signature: a client who signs again (or after a revision) adds to
-- the record instead of overwriting the earlier signature, and what travels into
-- the Code Rx Vault copy is the document plus a signature block anyone can read.
CREATE TABLE IF NOT EXISTS client_document_signatures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_document_id INTEGER NOT NULL,
  client_id INTEGER NOT NULL,
  client_project_id INTEGER NOT NULL,
  signer_name TEXT NOT NULL,
  signer_title TEXT NOT NULL DEFAULT '',
  document_version TEXT NOT NULL DEFAULT '',
  signed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  -- The drawn signature, when the client signed with the pencil rather than
  -- typing only. It is a pipeline-produced PNG (transparent ink) stored under
  -- client-exports/ or vault/, never a source file.
  signature_image_r2_key TEXT,
  -- Set once the client sends the signed document back to PHANTOM, so the
  -- operator's "Received documents" grouping reads one timestamp per signature.
  received_at DATETIME,
  FOREIGN KEY(client_document_id) REFERENCES client_documents(id),
  FOREIGN KEY(client_id) REFERENCES clients(id),
  FOREIGN KEY(client_project_id) REFERENCES client_projects(id)
);

CREATE INDEX IF NOT EXISTS idx_client_document_signatures_document ON client_document_signatures(client_document_id, signed_at DESC, id DESC);

-- A client's message to PHANTOM, written in their own room.
--
-- The notification inbox carries it to PHANTOM the moment it is sent; this table
-- is what lets the client read back what they said, and what keeps the words
-- themselves rather than only the fact that a message was sent.
CREATE TABLE IF NOT EXISTS client_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL,
  client_project_id INTEGER NOT NULL,
  client_document_id INTEGER,
  body TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(client_id) REFERENCES clients(id),
  FOREIGN KEY(client_project_id) REFERENCES client_projects(id),
  FOREIGN KEY(client_document_id) REFERENCES client_documents(id)
);

CREATE INDEX IF NOT EXISTS idx_client_messages_project ON client_messages(client_project_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_client_document_reviews_document ON client_document_reviews(client_document_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_client_documents_project ON client_documents(client_project_id, is_archived, lifecycle_status, client_visible);
CREATE INDEX IF NOT EXISTS idx_client_documents_client ON client_documents(client_id, is_archived, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_documents_vault ON client_documents(vault_document_id);
CREATE INDEX IF NOT EXISTS idx_client_access_keys_client ON client_access_keys(client_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_client_sessions_client ON client_sessions(client_id, revoked_at, expires_at);
CREATE INDEX IF NOT EXISTS idx_client_sessions_key ON client_sessions(access_key_id, revoked_at);
CREATE INDEX IF NOT EXISTS idx_client_links_scope ON client_links(client_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_client_links_project ON client_links(client_project_id, status, expires_at);
-- Phase 7: the expiry sweep only ever looks at active links inside a closed window.
CREATE INDEX IF NOT EXISTS idx_client_links_expiry ON client_links(status, expires_at);
CREATE INDEX IF NOT EXISTS idx_client_sessions_link ON client_sessions(client_link_id, revoked_at, expires_at);
-- Client activity is written to the existing audit_logs table, so this index
-- supports both the PHANTOM audit view and the client activity view.
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at DESC);
${CGM_INDEXES}
${SAMPLING_INDEXES}
${SAMPLING_SPLASH_INDEXES}
${STORAGE_INDEXES}
`;

// These are intentionally separate from CREATE TABLE so live D1 databases
// created by older versions receive non-destructive columns. Duplicate-column
// errors are safely ignored by runSafeMigrations below.
//
// DISCIPLINE: runSafeMigrations only executes when VAULT_SCHEMA_VERSION
// changes, and a live production database keeps its old stamp forever —
// a fresh deploy alone does NOT apply new entries here. EVERY new entry
// MUST ship with a VAULT_SCHEMA_VERSION bump in the same commit.
const SAFE_MIGRATIONS = [
  { table: 'client_documents', column: 'presentation_customization', sql: 'ALTER TABLE client_documents ADD COLUMN presentation_customization TEXT' },
  { table: 'community_conversations', column: 'telegram_chat_id', sql: 'ALTER TABLE community_conversations ADD COLUMN telegram_chat_id TEXT' },
  { table: 'community_media_settings', column: 'telegram_auto_delete_after_sync', sql: 'ALTER TABLE community_media_settings ADD COLUMN telegram_auto_delete_after_sync INTEGER NOT NULL DEFAULT 0' },
  { table: 'community_message_attachments', column: 'telegram_sync_status', sql: "ALTER TABLE community_message_attachments ADD COLUMN telegram_sync_status TEXT NOT NULL DEFAULT 'not_requested'" },
  { table: 'community_message_attachments', column: 'telegram_synced_at', sql: 'ALTER TABLE community_message_attachments ADD COLUMN telegram_synced_at DATETIME' },
  { table: 'community_message_attachments', column: 'telegram_sync_error', sql: 'ALTER TABLE community_message_attachments ADD COLUMN telegram_sync_error TEXT' },
  // Class & Group Management step 5: announcement attachments (R2) and
  // reminder-notification de-duplication.
  { table: 'cgm_announcements', column: 'attachment_r2_key', sql: 'ALTER TABLE cgm_announcements ADD COLUMN attachment_r2_key TEXT' },
  { table: 'cgm_announcements', column: 'attachment_name', sql: 'ALTER TABLE cgm_announcements ADD COLUMN attachment_name TEXT' },
  { table: 'cgm_announcements', column: 'attachment_type', sql: 'ALTER TABLE cgm_announcements ADD COLUMN attachment_type TEXT' },
  { table: 'cgm_announcements', column: 'attachment_size', sql: 'ALTER TABLE cgm_announcements ADD COLUMN attachment_size INTEGER' },
  { table: 'cgm_student_notifications', column: 'dedupe_key', sql: 'ALTER TABLE cgm_student_notifications ADD COLUMN dedupe_key TEXT' },
  // Class & Group Management: per-class passkey marks. The default keeps
  // every existing passkey exactly as it is (rx30…).
  { table: 'cgm_students', column: 'passkey_prefix', sql: "ALTER TABLE cgm_students ADD COLUMN passkey_prefix TEXT NOT NULL DEFAULT 'rx30'" },
  // Passkey resets can now be started from the STUDENT SIGN-IN PAGE (before any
  // session exists) — the student has forgotten the passkey, so the request
  // proves nothing but the identifier and therefore needs organizer approval
  // plus a one-time claim code that only the requesting browser holds. All four
  // columns are additive; existing rows keep 'profile' and no claim.
  { table: 'cgm_passkey_requests', column: 'source', sql: "ALTER TABLE cgm_passkey_requests ADD COLUMN source TEXT NOT NULL DEFAULT 'profile'" },
  { table: 'cgm_passkey_requests', column: 'requested_identifier', sql: 'ALTER TABLE cgm_passkey_requests ADD COLUMN requested_identifier TEXT' },
  { table: 'cgm_passkey_requests', column: 'claim_token_hash', sql: 'ALTER TABLE cgm_passkey_requests ADD COLUMN claim_token_hash TEXT' },
  { table: 'cgm_passkey_requests', column: 'claim_issued_at', sql: 'ALTER TABLE cgm_passkey_requests ADD COLUMN claim_issued_at DATETIME' },
  { table: 'cgm_classes', column: 'passkey_prefix', sql: "ALTER TABLE cgm_classes ADD COLUMN passkey_prefix TEXT NOT NULL DEFAULT 'rx30'" },
  // Invitations keep their token so organizers can copy, share and
  // re-download the QR any time (replaces the show-once flow).
  { table: 'cgm_invitations', column: 'token_value', sql: 'ALTER TABLE cgm_invitations ADD COLUMN token_value TEXT' },
  // Group workspace: a per-group topic the organizer (and later leaders)
  // set — shown on the group page and to the group's members. The agenda
  // rides along on every printed/downloaded member sheet.
  // Elections: nominator eligibility (ALL members vs a chosen list). Older
  // databases never had these columns, so the ALTERs must ship with the
  // version bump below — the CREATE TABLE only covers brand-new databases.
  { table: 'cgm_elections', column: 'eligible_mode', sql: "ALTER TABLE cgm_elections ADD COLUMN eligible_mode TEXT NOT NULL DEFAULT 'all'" },
  { table: 'cgm_elections', column: 'eligible_student_ids', sql: 'ALTER TABLE cgm_elections ADD COLUMN eligible_student_ids TEXT' },
  // Group workspace: a per-group topic the organizer (and later leaders)
  // set — shown on the group page and to the group's members. The agenda
  // rides along on every printed/downloaded member sheet.
  { table: 'cgm_groups', column: 'topic', sql: 'ALTER TABLE cgm_groups ADD COLUMN topic TEXT' },
  { table: 'cgm_groups', column: 'agenda', sql: 'ALTER TABLE cgm_groups ADD COLUMN agenda TEXT' },
  // Invitation hardening: individual invitation secrets are sealed with
  // AES-256-GCM (token_enc = "v1.<iv>.<ciphertext+tag>") so a database export
  // alone can never re-issue a personal invitation link. token_key_version
  // records which configured key version sealed the blob. The legacy
  // plaintext token_value column stays for compatibility and is emptied by
  // the idempotent seal backfill (migrateInvitationTokenStorage).
  { table: 'cgm_invitations', column: 'token_enc', sql: 'ALTER TABLE cgm_invitations ADD COLUMN token_enc TEXT' },
  { table: 'cgm_invitations', column: 'token_key_version', sql: 'ALTER TABLE cgm_invitations ADD COLUMN token_key_version TEXT' },

  { table: 'members', column: 'phone_login_key', sql: 'ALTER TABLE members ADD COLUMN phone_login_key TEXT' },
  { table: 'member_activations', column: 'revoked_at', sql: 'ALTER TABLE member_activations ADD COLUMN revoked_at DATETIME' },
  { table: 'member_activations', column: 'sent_at', sql: 'ALTER TABLE member_activations ADD COLUMN sent_at DATETIME' },
  { table: 'member_activations', column: 'delivery_status', sql: "ALTER TABLE member_activations ADD COLUMN delivery_status TEXT NOT NULL DEFAULT 'not_sent'" },
  { table: 'applications', column: 'reviewed_by_user_id', sql: 'ALTER TABLE applications ADD COLUMN reviewed_by_user_id INTEGER' },
  { table: 'applications', column: 'reviewed_at', sql: 'ALTER TABLE applications ADD COLUMN reviewed_at TEXT' },
  { table: 'applications', column: 'review_note', sql: 'ALTER TABLE applications ADD COLUMN review_note TEXT' },
  { table: 'applications', column: 'member_profile_id', sql: 'ALTER TABLE applications ADD COLUMN member_profile_id INTEGER' },
  { table: 'applications', column: 'activation_completed_at', sql: 'ALTER TABLE applications ADD COLUMN activation_completed_at DATETIME' },
  { table: 'applications', column: 'updated_at', sql: 'ALTER TABLE applications ADD COLUMN updated_at TEXT' },
  { table: 'meetings', column: 'project_id', sql: 'ALTER TABLE meetings ADD COLUMN project_id INTEGER' },
  { table: 'vault_documents', column: 'document_code', sql: 'ALTER TABLE vault_documents ADD COLUMN document_code TEXT' },
  { table: 'member_share_permissions', column: 'can_download', sql: 'ALTER TABLE member_share_permissions ADD COLUMN can_download INTEGER NOT NULL DEFAULT 0' },
  { table: 'vault_shares', column: 'allow_download', sql: 'ALTER TABLE vault_shares ADD COLUMN allow_download INTEGER NOT NULL DEFAULT 0' },
  { table: 'vault_shares', column: 'token_ciphertext', sql: 'ALTER TABLE vault_shares ADD COLUMN token_ciphertext TEXT' },
  { table: 'notifications', column: 'status', sql: "ALTER TABLE notifications ADD COLUMN status TEXT NOT NULL DEFAULT 'active'" },
  { table: 'vault_documents', column: 'content_json', sql: 'ALTER TABLE vault_documents ADD COLUMN content_json TEXT' },
  { table: 'vault_documents', column: 'content_format', sql: "ALTER TABLE vault_documents ADD COLUMN content_format TEXT NOT NULL DEFAULT 'plain'" },
  { table: 'vault_documents', column: 'status', sql: "ALTER TABLE vault_documents ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'" },
  { table: 'vault_documents', column: 'tags_json', sql: "ALTER TABLE vault_documents ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'" },
  { table: 'vault_documents', column: 'related_project_id', sql: 'ALTER TABLE vault_documents ADD COLUMN related_project_id INTEGER' },
  { table: 'vault_documents', column: 'word_count', sql: 'ALTER TABLE vault_documents ADD COLUMN word_count INTEGER NOT NULL DEFAULT 0' },
  { table: 'vault_documents', column: 'last_saved_at', sql: 'ALTER TABLE vault_documents ADD COLUMN last_saved_at TEXT' },
  { table: 'vault_documents', column: 'archived_from_status', sql: 'ALTER TABLE vault_documents ADD COLUMN archived_from_status TEXT' },
  { table: 'vault_documents', column: 'archived_at', sql: 'ALTER TABLE vault_documents ADD COLUMN archived_at TEXT' },
  { table: 'document_versions', column: 'content_json', sql: 'ALTER TABLE document_versions ADD COLUMN content_json TEXT' },
  { table: 'document_versions', column: 'status', sql: "ALTER TABLE document_versions ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'" },
  { table: 'document_versions', column: 'tags_json', sql: "ALTER TABLE document_versions ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]'" },
  { table: 'document_versions', column: 'related_project_id', sql: 'ALTER TABLE document_versions ADD COLUMN related_project_id INTEGER' },
  { table: 'document_versions', column: 'word_count', sql: 'ALTER TABLE document_versions ADD COLUMN word_count INTEGER NOT NULL DEFAULT 0' },
  { table: 'member_profiles', column: 'codename_path', sql: "ALTER TABLE member_profiles ADD COLUMN codename_path TEXT NOT NULL DEFAULT 'member'" },
  { table: 'codenames', column: 'pool', sql: "ALTER TABLE codenames ADD COLUMN pool TEXT NOT NULL DEFAULT 'member'" },
  { table: 'codename_selection_sessions', column: 'pool', sql: "ALTER TABLE codename_selection_sessions ADD COLUMN pool TEXT NOT NULL DEFAULT 'member'" },
  { table: 'codename_selection_sessions', column: 'assignment_source', sql: "ALTER TABLE codename_selection_sessions ADD COLUMN assignment_source TEXT NOT NULL DEFAULT 'ballot'" },
  { table: 'codename_selection_sessions', column: 'current_codename_id', sql: 'ALTER TABLE codename_selection_sessions ADD COLUMN current_codename_id INTEGER' },
  { table: 'codename_selection_sessions', column: 'ballot_slots_json', sql: "ALTER TABLE codename_selection_sessions ADD COLUMN ballot_slots_json TEXT NOT NULL DEFAULT '[]'" },
  { table: 'codename_selection_sessions', column: 'revealed_codenames_json', sql: "ALTER TABLE codename_selection_sessions ADD COLUMN revealed_codenames_json TEXT NOT NULL DEFAULT '[]'" },
  { table: 'codename_selection_sessions', column: 'review_target_count', sql: 'ALTER TABLE codename_selection_sessions ADD COLUMN review_target_count INTEGER NOT NULL DEFAULT 3' },
  // Phase 7 — temporary project links. The destination intent separates "open
  // the document" from "deliver the client file"; existing links keep the
  // 'view' default, so no stored link changes meaning.
  { table: 'client_links', column: 'destination_intent', sql: "ALTER TABLE client_links ADD COLUMN destination_intent TEXT NOT NULL DEFAULT 'view' CHECK (destination_intent IN ('view','file'))" },
  // Phase 22 — the client's drawn (pencil) signature, plus the moment the
  // signed document came back to PHANTOM. Both are additive; a typed-only
  // legacy signature simply keeps its NULLs and still renders as before.
  { table: 'client_document_signatures', column: 'signature_image_r2_key', sql: 'ALTER TABLE client_document_signatures ADD COLUMN signature_image_r2_key TEXT' },
  { table: 'client_document_signatures', column: 'received_at', sql: 'ALTER TABLE client_document_signatures ADD COLUMN received_at DATETIME' },
  // SAMPLING M1/M2 — lifecycle timestamps, the publication gate's flag and the
  // per-game consignment defaults. The three consignment TABLES are created by
  // SAMPLING_SCHEMA (CREATE TABLE IF NOT EXISTS); these five columns are what an
  // already-live `sampling_games` cannot gain from that statement alone.
  { table: 'sampling_games', column: 'published_at', sql: 'ALTER TABLE sampling_games ADD COLUMN published_at DATETIME' },
  { table: 'sampling_games', column: 'archived_at', sql: 'ALTER TABLE sampling_games ADD COLUMN archived_at DATETIME' },
  { table: 'sampling_games', column: 'require_consignments', sql: 'ALTER TABLE sampling_games ADD COLUMN require_consignments INTEGER NOT NULL DEFAULT 0' },
  { table: 'sampling_games', column: 'default_consignment_visibility', sql: "ALTER TABLE sampling_games ADD COLUMN default_consignment_visibility TEXT NOT NULL DEFAULT 'hidden'" },
  { table: 'sampling_games', column: 'game_mode', sql: "ALTER TABLE sampling_games ADD COLUMN game_mode TEXT NOT NULL DEFAULT 'competitive'" },
  // SAMPLING M3 — optional organiser-controlled access expiry on a team link.
  // The claims TABLE is created by SAMPLING_SCHEMA (CREATE TABLE IF NOT EXISTS).
  { table: 'sampling_teams', column: 'access_expires_at', sql: 'ALTER TABLE sampling_teams ADD COLUMN access_expires_at DATETIME' },
  // SAMPLING M10/M11 — registration policy lives on the game; the participants
  // and invitations TABLES are created by SAMPLING_SCHEMA.
  {
    table: 'sampling_games',
    column: 'guest_identity_policy',
    sql: `ALTER TABLE sampling_games ADD COLUMN guest_identity_policy TEXT NOT NULL DEFAULT '{"version":1,"displayName":"required","phone":"hidden","email":"hidden"}'`,
  },
  {
    table: 'sampling_games',
    column: 'registration_mode',
    sql: "ALTER TABLE sampling_games ADD COLUMN registration_mode TEXT NOT NULL DEFAULT 'invitation'",
  },
  { table: 'sampling_games', column: 'registration_opens_at', sql: 'ALTER TABLE sampling_games ADD COLUMN registration_opens_at DATETIME' },
  { table: 'sampling_games', column: 'registration_closes_at', sql: 'ALTER TABLE sampling_games ADD COLUMN registration_closes_at DATETIME' },
  { table: 'sampling_games', column: 'max_participants', sql: 'ALTER TABLE sampling_games ADD COLUMN max_participants INTEGER' },
  { table: 'sampling_games', column: 'requires_approval', sql: 'ALTER TABLE sampling_games ADD COLUMN requires_approval INTEGER NOT NULL DEFAULT 0' },
  { table: 'sampling_games', column: 'registration_closed', sql: 'ALTER TABLE sampling_games ADD COLUMN registration_closed INTEGER NOT NULL DEFAULT 0' },
  // SAMPLING M13 — flexible team spinning. The default document IS the shipped
  // behaviour, so every existing game keeps turn order, no limit and no
  // conditions without a single row being rewritten. The approvals TABLE is
  // created by SAMPLING_SCHEMA.
  {
    table: 'sampling_games',
    column: 'spin_policy',
    sql: `ALTER TABLE sampling_games ADD COLUMN spin_policy TEXT NOT NULL DEFAULT '{"version":1,"anytime":false,"maxSpins":null,"conditionMode":"all","conditions":[]}'`,
  },
  // SAMPLING M15 follow-up — class students become SAMPLING actors with their
  // own identity reference. Two nullable columns and two indexes; no existing
  // row changes, and every member-owned or Society-owned game keeps its owner.
  { table: 'sampling_games', column: 'owner_student_id', sql: 'ALTER TABLE sampling_games ADD COLUMN owner_student_id INTEGER' },
  { table: 'sampling_participants', column: 'student_id', sql: 'ALTER TABLE sampling_participants ADD COLUMN student_id INTEGER' },
] as const;

// Bumped so the additive client-portal tables, indexes and feature flags above
// are applied once on an existing live database. The migration path only ever
// adds objects; it never alters or drops an existing table, column, or row.
// 2026-10-30: adds the Class & Group Management module (CGM) — student
// identities, classes, roster, invitations, activities, groups, elections,
// leadership, attendance, announcements and audit tables. Additive only.
// 2027-01-02: SAMPLING Phase 2 (M1/M2). Adds the publication-lifecycle and
// consignment columns to `sampling_games`, and the consignment/binding/bulk-plan
// tables via SAMPLING_SCHEMA. Additive only — nothing is altered or dropped.
// 2027-01-03: SAMPLING M3. Adds `sampling_teams.access_expires_at` and the
// `sampling_claims` table (one claim per draw, owned by the drawing team).
// 2027-01-05: SAMPLING M13. Adds `sampling_games.spin_policy` (default = the
// shipped turn order) and the `sampling_spin_approvals` table. Additive only.
// 2027-01-06: SAMPLING M14. Adds the Splash Studio tables
// (`sampling_splash`, its revisions and announcements) and the platform storage
// registry (`storage_objects`, quotas, settings, cleanup, alerts, audit,
// snapshots). Additive only — no existing table, column or row is altered, and
// nothing is deleted by the migration.
// 2027-01-07: SAMPLING M15 follow-up. Adds `sampling_games.owner_student_id` and
// `sampling_participants.student_id` (both nullable) plus their indexes, so a
// class student can own a game and take a place in one without ever being
// written into a member column. Additive only.
const VAULT_SCHEMA_VERSION = '2027-01-07-sampling-student-actors-v1';


// Role codes stay stable for member history and permissions. Their visible
// names are deliberately operational responsibilities, never Founding Names.
const ROLE_SEEDS = [
  ['phantom', 'Founder Administration', 'Protected founder-level platform authority', 1],
  ['nexus', 'Coordination & Operations', 'Operational responsibility for coordination and society operations', 1],
  ['ghost', 'Research & Intelligence', 'Operational responsibility for research, analysis, and intelligence', 1],
  ['falcon', 'Community & Partnerships', 'Operational responsibility for community, outreach, and partnerships', 1],
  ['quantum', 'Technology & Innovation', 'Operational responsibility for technology and innovation work', 1],
  ['matrix', 'Systems & Knowledge', 'Operational responsibility for systems, knowledge, and documentation', 1],
  ['member', 'Member Responsibility', 'Standard Code Rx member responsibility profile', 1],
  ['custom', 'Custom Responsibility', 'PHANTOM-configured responsibility profile with separately managed permissions', 0],
] as const;

const ROLE_DEFAULT_SECTIONS: Record<string, string[]> = {};

const MEMBER_VIEW_SECTIONS = new Set(['society', 'meetings', 'projects', 'technology', 'coding', 'pharmacy-healthcare', 'resources', 'sops', 'research', 'ideas', 'achievements', 'roadmap']);

const g = globalThis as Record<string, unknown>;

const asRows = async <T>(statement: D1PreparedStatement): Promise<T[]> => {
  const result = await statement.all<T>();
  return result.results || [];
};

const runBatchInChunks = async (db: D1Database, statements: D1PreparedStatement[], size = 50) => {
  for (let index = 0; index < statements.length; index += size) {
    await db.batch(statements.slice(index, index + size));
  }
};

/**
 * Run schema statements so that one of them cannot take the whole API down.
 *
 * A D1 batch is a transaction: if any statement in the batch is rejected —
 * a statement the live database cannot apply, a locked table, a statement that
 * is fine on a fresh database and not on an old one — the batch fails as a
 * whole, `ensureSchema` throws, and every `/api/*` request answers
 * "temporarily preparing your secure workspace" until a cold start happens to
 * succeed. That is a total outage caused by one statement.
 *
 * So the schema is applied twice over: one batch (one round trip, the fast and
 * normal path), and only if that fails, statement by statement. The fallback
 * reports which statements were refused instead of hiding them, and it does not
 * throw: the routes have their own error handling, and a database that is
 * missing one optional table is far better served by them than by nothing at
 * all working.
 */
const runSchemaStatements = async (
  db: D1Database,
  statements: D1PreparedStatement[],
  label: string,
): Promise<string[]> => {
  if (!statements.length) return [];
  try {
    await runBatchInChunks(db, statements);
    return [];
  } catch (batchError) {
    console.error(`[code-rx] ${label}: the batch was refused, retrying statement by statement`);
  }
  const refused: string[] = [];
  for (const statement of statements) {
    try {
      await statement.run();
    } catch (error: any) {
      refused.push(String(error?.message || error).slice(0, 200));
    }
  }
  if (refused.length) {
    console.error(`[code-rx] ${label}: ${refused.length} statement(s) refused — first few:`, refused.slice(0, 5));
  }
  return refused;
};

// Phone keys are used only as a login lookup. They remove punctuation and
// normalize common Ghanaian local/00 forms without storing a password or
// creating any additional account identity.
const phoneLoginKey = (value: unknown) => {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (/^0\d{9}$/.test(digits)) digits = `233${digits.slice(1)}`;
  return digits.length >= 7 && digits.length <= 15 ? digits : null;
};

const backfillPhoneLoginKeys = async (db: D1Database) => {
  const rows = await asRows<{ id: number; phone: string | null; phone_login_key: string | null }>(
    db.prepare('SELECT id, phone, phone_login_key FROM members')
  );
  const statements = rows.map((row) => {
    const key = phoneLoginKey(row.phone);
    return key !== row.phone_login_key
      ? db.prepare('UPDATE members SET phone_login_key = ? WHERE id = ?').bind(key, row.id)
      : null;
  }).filter((statement): statement is D1PreparedStatement => Boolean(statement));
  if (statements.length) await runSchemaStatements(db, statements, 'seed');
};

const backfillCalcitoninLevels = async (db: D1Database) => {
  const definitions = await readCalLevels(db);
  const rows = await asRows<{ id: number; points: number; level: string | null }>(db.prepare('SELECT id, points, level FROM members'));
  const statements = rows.map((row) => {
    const level = resolveCalcitoninLevel(definitions, Number(row.points || 0)).label;
    return row.level !== level ? db.prepare('UPDATE members SET level = ? WHERE id = ?').bind(level, row.id) : null;
  }).filter((statement): statement is D1PreparedStatement => Boolean(statement));
  if (statements.length) await runSchemaStatements(db, statements, 'seed');
};

const backfillApprovedApplicationActivations = async (db: D1Database) => {
  await db.prepare(
    `UPDATE applications
     SET activation_completed_at = COALESCE(activation_completed_at, (
       SELECT ma.used_at FROM member_activations ma
       WHERE ma.member_profile_id = applications.member_profile_id AND ma.used_at IS NOT NULL
       ORDER BY ma.used_at DESC LIMIT 1
     ))
     WHERE status = 'approved' AND member_profile_id IS NOT NULL AND activation_completed_at IS NULL`
  ).run();
};

/**
 * ONE logo everywhere.
 *
 * Published branding must use the society's official mark
 * (`public/CODE RX11.png`, served as `/CODE%20RX11.png`). Any site content that
 * still carries an older logo path — including the Home page Hero, which used to
 * keep `/logo.png` on purpose — is moved to the official mark, so a database that
 * predates this change cannot keep showing a different logo.
 */
/** The society's one logo, as the browser asks for it. */
export const OFFICIAL_BRAND_MARK = '/CODE%20RX11.png';

/**
 * A retired mark is recognised by its file name, so it is caught however it was
 * written: `/logo-small.png`, `logo.png`, an absolute URL, or a cache-busted
 * `…/icon-512.png?v=3`.
 */
const RETIRED_BRAND_MARK = /(^|[\/\\])(logo|logo-small|icon-192|icon-512|icon-512-maskable|apple-touch-icon)\.(png|jpe?g|webp|svg)([?#]|$)/i;

const isRetiredBrandMark = (src: unknown): boolean => RETIRED_BRAND_MARK.test(String(src ?? ''));

/** Every published logo slot — the Home page Hero included: one mark, everywhere. */
const PUBLISHED_LOGO_KEYS = ['brand.logo', 'brand.logoSmall', 'hero.logo', 'about.logo', 'footer.logo'];

/**
 * The policy itself, so it can be applied wherever published branding is read
 * or written — the boot migration and the content read path both use this one
 * function, and no reader can be shown a retired logo address. Returns true when
 * something was rewritten, so a caller can persist the healed content.
 */
export const normalizeBrandLogosInContent = (content: any): boolean => {
  if (!content || typeof content !== 'object' || !content.media || typeof content.media !== 'object') return false;
  // The official address is what every published logo slot must answer with, and
  // a slot left empty is filled rather than left to break a header.
  let changed = false;
  for (const key of PUBLISHED_LOGO_KEYS) {
    const asset = content.media[key];
    if (asset && typeof asset === 'object' && isRetiredBrandMark(asset.src)) {
      content.media[key] = { ...asset, src: OFFICIAL_BRAND_MARK };
      changed = true;
    }
  }
  return changed;
};

const normalizePublishedBrandLogos = async (db: D1Database) => {
  const rows = await asRows<{ data: string }>(db.prepare('SELECT data FROM site_content WHERE id = 1'));
  const raw = rows[0]?.data;
  if (!raw) return;
  let content: any;
  try { content = JSON.parse(raw); } catch { return; }
  if (!normalizeBrandLogosInContent(content)) return;
  await db.prepare('UPDATE site_content SET data = ?, updated_at = CURRENT_TIMESTAMP WHERE id = 1').bind(JSON.stringify(content)).run();
};

/**
 * Applies every additive migration that is still missing.
 *
 * Returns the migrations the live database REFUSED. That return value is the
 * whole point: an ALTER that is reported and skipped used to be followed by the
 * schema-version stamp anyway, and the stamp is what stops every later boot
 * from retrying. A database could therefore be frozen half-migrated forever —
 * with `members.phone_login_key` absent, and S3 of them — while every page that
 * only reads still answered perfectly. Sign-in then fails with
 * "no such column: m.phone_login_key" and no deploy ever repairs it.
 */
const runSafeMigrations = async (db: D1Database): Promise<string[]> => {
  const tables = [...new Set(SAFE_MIGRATIONS.map((migration) => migration.table))];
  // Asked one at a time: the batch form was the first thing to throw when a
  // live database refused any part of it, and that threw before a single
  // migration had been considered. A table that cannot be inspected is simply
  // treated as "no known columns" rather than stopping the boot.
  const existing = new Map<string, Set<string>>();
  for (const table of tables) {
    try {
      const info = await db.prepare(`PRAGMA table_info(${table})`).all<{ name?: string }>();
      existing.set(table, new Set((info.results || []).map((row) => row.name).filter((name): name is string => Boolean(name))));
    } catch (error) {
      console.error(`[code-rx] could not inspect ${table} — treating it as un-migrated:`, error);
      existing.set(table, new Set());
    }
  }
  const missing = SAFE_MIGRATIONS.filter((migration) => !existing.get(migration.table)?.has(migration.column));
  // An additive ALTER the live database will not take is reported and skipped —
  // never fatal. This used to run as one strict batch, so a single refused ALTER
  // threw out of the whole boot and every /api/* route answered 500.
  if (!missing.length) return [];
  return runSchemaStatements(db, missing.map((migration) => db.prepare(migration.sql)), 'safe migrations');
};


/**
 * Older Vault builds could set a document's status to `archived` without
 * moving it into the actual archive. Normalize those rows once so archive
 * navigation, restoration, and status counts stay in agreement.
 */
const normalizeDocumentArchiveState = async (db: D1Database) => {
  await db.prepare(
    `UPDATE vault_documents
     SET is_archived = 1,
         archived_from_status = CASE
           WHEN archived_from_status IN ('draft', 'in_review', 'approved', 'active') THEN archived_from_status
           ELSE 'draft'
         END,
         archived_at = COALESCE(archived_at, updated_at, created_at, CURRENT_TIMESTAMP)
     WHERE status = 'archived' AND is_archived = 0`
  ).run();
};

const documentCode = (sequence: number) => `CRX-DOC-${String(sequence).padStart(4, '0')}`;

/** Assign permanent, readable codes to legacy Vault documents without changing their IDs. */
const backfillDocumentCodes = async (db: D1Database) => {
  await db.prepare('INSERT OR IGNORE INTO vault_document_sequences (id, next_value) VALUES (1, 1)').run();
  const existingRows = await asRows<{ document_code: string | null }>(db.prepare('SELECT document_code FROM vault_documents WHERE document_code IS NOT NULL'));
  const used = new Set(existingRows.map((row) => row.document_code).filter((code): code is string => Boolean(code)));
  let highest = 0;
  for (const code of used) {
    const match = /^CRX-DOC-(\d+)$/i.exec(code);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  const missing = await asRows<{ id: number }>(db.prepare("SELECT id FROM vault_documents WHERE document_code IS NULL OR document_code = '' ORDER BY id"));
  const statements: D1PreparedStatement[] = [];
  for (const document of missing) {
    do { highest += 1; } while (used.has(documentCode(highest)));
    const code = documentCode(highest);
    used.add(code);
    statements.push(db.prepare('UPDATE vault_documents SET document_code = ? WHERE id = ?').bind(code, document.id));
  }
  if (statements.length) await runSchemaStatements(db, statements, 'document codes');
  const currentRows = await asRows<{ next_value: number }>(db.prepare('SELECT next_value FROM vault_document_sequences WHERE id = 1'));
  const nextValue = Math.max(Number(currentRows[0]?.next_value || 1), highest + 1);
  await db.prepare('UPDATE vault_document_sequences SET next_value = ? WHERE id = 1').bind(nextValue).run();
};

const seedScoreRules = async (db: D1Database) => {
  const statements = SCORE_RULE_SEEDS.flatMap((rule) => [
    db.prepare(
      `INSERT OR IGNORE INTO score_rules (rule_key, label, description, points, enabled)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(rule.key, rule.label, rule.description, rule.points, rule.enabled),
    // Preserve PHANTOM's configured points/enabled choice while keeping the
    // human-facing labels and eligibility descriptions accurate on upgrades.
    db.prepare('UPDATE score_rules SET label = ?, description = ? WHERE rule_key = ?')
      .bind(rule.label, rule.description, rule.key),
  ]);
  await runSchemaStatements(db, statements, 'seed');
};

const seedCalLevels = async (db: D1Database) => {
  const statements = DEFAULT_CAL_LEVELS.map((level) => db.prepare(
    `INSERT OR IGNORE INTO cal_level_definitions (level_key, label, description, min_points, sort_order)
     VALUES (?, ?, ?, ?, ?)`
  ).bind(level.key, level.label, level.description, level.minPoints, level.sortOrder));
  if (statements.length) await runSchemaStatements(db, statements, 'seed');
};

const seedDefaultCommunityGroups = async (db: D1Database) => {
  const groups = [
    ['Website Talk to PHANTOM', 'All incoming contact form inquiries and public communication with PHANTOM.', 'open'],
    ['Clients Text PHANTOM', 'Direct communications, questions, and responses from Client Project Rooms.', 'open'],
    ['General Community Discussions', 'Open discussions, public notices, and collaboration across the Society.', 'open'],
    ['Code Rx Community Hub', 'Official member announcements, updates, and private society conversations.', 'open'],
  ] as const;

  for (const [title, desc, mode] of groups) {
    const existing = await db.prepare("SELECT id FROM community_conversations WHERE type = 'group' AND title = ?").bind(title).all();
    if (!existing.results || !existing.results.length) {
      await db.prepare("INSERT INTO community_conversations (type, title, description, join_mode, status, updated_at) VALUES ('group', ?, ?, ?, 'active', CURRENT_TIMESTAMP)").bind(title, desc, mode).run();
    }
  }
};

const seedFeatureSettings = async (db: D1Database) => {
  // One refused setting must not stop the boot (see runSchemaStatements).
  await runSchemaStatements(db, [
    db.prepare("INSERT OR IGNORE INTO system_settings (setting_key, setting_value, updated_at) VALUES ('vault_sharing_enabled', '0', CURRENT_TIMESTAMP)"),
    db.prepare("INSERT OR IGNORE INTO system_settings (setting_key, setting_value, updated_at) VALUES ('vault_downloads_enabled', '0', CURRENT_TIMESTAMP)"),
    // The Client Project Portal is disabled until PHANTOM deliberately enables
    // it, and client downloads are blocked even then until separately enabled.
    // These are its own switches: pausing Vault sharing must never pause (or
    // fail to pause) the client portal.
    db.prepare("INSERT OR IGNORE INTO system_settings (setting_key, setting_value, updated_at) VALUES ('client_portal_enabled', '0', CURRENT_TIMESTAMP)"),
    db.prepare("INSERT OR IGNORE INTO system_settings (setting_key, setting_value, updated_at) VALUES ('client_downloads_enabled', '0', CURRENT_TIMESTAMP)"),
    db.prepare("INSERT OR IGNORE INTO system_settings (setting_key, setting_value, updated_at) VALUES ('client_all_links_enabled', '1', CURRENT_TIMESTAMP)"),
    // The Class & Group Management module ships enabled; PHANTOM can pause the
    // whole module from Settings without touching any class record.
    db.prepare("INSERT OR IGNORE INTO system_settings (setting_key, setting_value, updated_at) VALUES ('class_groups_enabled', '1', CURRENT_TIMESTAMP)"),
  ], 'feature settings');
};

const seedCommunityMediaSettings = async (db: D1Database) => {
  const defaults = [
    ['global', 'global', 'all', 0, 0, '[]', 0],
    ['area', 'private', 'all', 0, 0, '[]', 0],
    ['area', 'public_forum', 'all', 0, 0, '[]', 0],
    ['area', 'public_chat', 'all', 0, 0, '[]', 0],
  ] as const;
  await runSchemaStatements(db, defaults.map(([scopeType, scopeKey, mediaType, enabled, maxBytes, mimes, storageLimit]) => db.prepare(
    `INSERT OR IGNORE INTO community_media_settings
     (scope_type, scope_key, media_type, enabled, max_bytes, allowed_mimes_json, storage_limit_bytes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(scopeType, scopeKey, mediaType, enabled, maxBytes, mimes, storageLimit)));
};

const migrateFoundingRoleCodes = async (db: D1Database) => {
  // Earlier development builds used operational labels as role codes. Preserve
  // the same role IDs, memberships, permissions, and history while moving to
  // stable internal codes whose visible labels are responsibilities.
  const replacements = [
    ['kernel', 'ghost', 'Research & Intelligence', 'Operational responsibility for research, analysis, and intelligence'],
    ['signal', 'falcon', 'Community & Partnerships', 'Operational responsibility for community, outreach, and partnerships'],
    ['pulse', 'quantum', 'Technology & Innovation', 'Operational responsibility for technology and innovation work'],
    ['vault', 'matrix', 'Systems & Knowledge', 'Operational responsibility for systems, knowledge, and documentation'],
  ] as const;
  for (const [oldCode, newCode, newName, description] of replacements) {
    const oldRows = await asRows<{ id: number }>(db.prepare('SELECT id FROM roles WHERE code = ?').bind(oldCode));
    const newRows = await asRows<{ id: number }>(db.prepare('SELECT id FROM roles WHERE code = ?').bind(newCode));
    if (oldRows[0] && !newRows[0]) {
      await db.prepare('UPDATE roles SET code = ?, name = ?, description = ? WHERE id = ?')
        .bind(newCode, newName, description, oldRows[0].id).run();
    }
  }
};

/** Convert legacy Founding-Name role labels once. After PHANTOM changes a
 * responsibility label, it is intentionally not overwritten on later boots. */
const normalizeResponsibilityLabels = async (db: D1Database) => {
  const markerKey = 'responsibility_label_identity_split_v1';
  const marker = await asRows<{ setting_value: string }>(db.prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').bind(markerKey));
  if (marker[0]?.setting_value === '1') return;
  const defaults = [
    ['phantom', 'Founder Administration', 'Protected founder-level platform authority', ['PHANTOM']],
    ['nexus', 'Coordination & Operations', 'Operational responsibility for coordination and society operations', ['NEXUS']],
    ['ghost', 'Research & Intelligence', 'Operational responsibility for research, analysis, and intelligence', ['GHOST']],
    ['falcon', 'Community & Partnerships', 'Operational responsibility for community, outreach, and partnerships', ['FALCON']],
    ['quantum', 'Technology & Innovation', 'Operational responsibility for technology and innovation work', ['QUANTUM']],
    ['matrix', 'Systems & Knowledge', 'Operational responsibility for systems, knowledge, and documentation', ['MATRIX']],
    ['member', 'Member Responsibility', 'Standard Code Rx member responsibility profile', ['Member']],
    ['custom', 'Custom Responsibility', 'PHANTOM-configured responsibility profile with separately managed permissions', ['Custom']],
  ] as const;
  for (const [code, name, description, legacyNames] of defaults) {
    await db.prepare(
      `UPDATE roles SET name = ?, description = ?
       WHERE code = ? AND name IN (${legacyNames.map(() => '?').join(',')})`
    ).bind(name, description, code, ...legacyNames).run();
  }
  await db.prepare(
    "INSERT INTO system_settings (setting_key, setting_value, updated_at) VALUES (?, '1', CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = CURRENT_TIMESTAMP"
  ).bind(markerKey).run();
};

const seedRolesAndPermissions = async (db: D1Database) => {
  const roleInserts = ROLE_SEEDS.map(([code, name, description, isSystem]) =>
    db.prepare('INSERT OR IGNORE INTO roles (code, name, description, is_system) VALUES (?, ?, ?, ?)').bind(code, name, description, isSystem)
  );
  await runSchemaStatements(db, roleInserts, 'roles');
  // Preserve PHANTOM-customized visible names/descriptions. System status and
  // stable internal codes remain protected, while labels stay changeable.
  await runSchemaStatements(db, ROLE_SEEDS.map(([code, , , isSystem]) =>
    db.prepare('UPDATE roles SET is_system = ? WHERE code = ?').bind(isSystem, code)
  ));

  const roles = await asRows<{ id: number; code: string }>(db.prepare('SELECT id, code FROM roles'));
  const sections = VAULT_SECTION_SEEDS.map(([slug]) => slug);
  const permissions: D1PreparedStatement[] = [];
  for (const role of roles) {
    for (const section of sections) {
      let values = [0, 0, 0, 0, 0];
      if (role.code === 'phantom') values = [1, 1, 1, 1, 1];
      else if (role.code === 'member' && MEMBER_VIEW_SECTIONS.has(section)) values = [1, 0, 0, 0, 0];
      else if ((ROLE_DEFAULT_SECTIONS[role.code] || []).includes(section)) values = [1, 1, 1, 1, 1];
      else if (section === 'society' || section === 'roadmap') values = [1, 0, 0, 0, 0];
      permissions.push(db.prepare(
        `INSERT OR IGNORE INTO role_permissions
         (role_id, section_slug, can_view, can_create, can_edit, can_delete, can_manage)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).bind(role.id, section, ...values));
    }
  }
  await runSchemaStatements(db, permissions, 'permissions');
};

const seedVaultSections = async (db: D1Database) => {
  await runSchemaStatements(db, VAULT_SECTION_SEEDS.map(([slug, title, description, order]) =>
    db.prepare('INSERT OR IGNORE INTO vault_sections (slug, title, description, is_sensitive, sort_order) VALUES (?, ?, ?, ?, ?)')
      .bind(slug, title, description, slug === 'finance' ? 1 : 0, order)
  ));
};

const ensureFoundingCodenames = async (db: D1Database, phantomProfileId: number) => {
  for (const identity of FOUNDING_CODENAMES) {
    const normalized = identity.toLowerCase();
    const existing = await asRows<any>(db.prepare('SELECT * FROM codenames WHERE normalized_name = ?').bind(normalized));
    if (!existing[0]) {
      const isPhantom = identity === 'PHANTOM';
      const result = await db.prepare(
        `INSERT INTO codenames (normalized_name, display_name, pool, status, reserved_note, claimed_by_member_profile_id, claimed_at)
         VALUES (?, ?, 'founding', ?, ?, ?, CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END)`
      ).bind(normalized, identity, isPhantom ? 'claimed' : 'available', isPhantom ? null : 'Founding identity available for PHANTOM assignment or Custom ballot', isPhantom ? phantomProfileId : null, isPhantom ? 1 : 0).run();
      const codenameId = Number(result.meta.last_row_id);
      await db.prepare('INSERT INTO codename_history (codename_id, member_profile_id, event_type, note) VALUES (?, ?, ?, ?)')
        .bind(codenameId, isPhantom ? phantomProfileId : null, isPhantom ? 'claimed' : 'reserved', isPhantom ? 'PHANTOM founding identity' : 'Founding identity reserved').run();
      continue;
    }
    if (identity === 'PHANTOM' && !existing[0].claimed_by_member_profile_id && ['available', 'reserved'].includes(existing[0].status)) {
      await db.prepare("UPDATE codenames SET pool = 'founding', status = 'claimed', claimed_by_member_profile_id = ?, claimed_at = CURRENT_TIMESTAMP, reserved_note = NULL WHERE id = ?")
        .bind(phantomProfileId, existing[0].id).run();
      await db.prepare('INSERT INTO codename_history (codename_id, member_profile_id, event_type, note) VALUES (?, ?, ?, ?)')
        .bind(existing[0].id, phantomProfileId, 'claimed', 'PHANTOM founding identity').run();
    } else if (identity !== 'PHANTOM' && !existing[0].claimed_by_member_profile_id && existing[0].reserved_note === 'Founding identity reserved') {
      // Earlier builds reserved these names. The corrected flow keeps them in
      // the founding pool but makes them available to PHANTOM/custom users.
      await db.prepare("UPDATE codenames SET pool = 'founding', status = 'available', reserved_note = 'Founding identity available for PHANTOM assignment or Custom ballot' WHERE id = ?")
        .bind(existing[0].id).run();
    } else if (FOUNDING_CODENAMES.includes(identity as typeof FOUNDING_CODENAMES[number])) {
      await db.prepare("UPDATE codenames SET pool = 'founding' WHERE id = ?").bind(existing[0].id).run();
    }
  }
};

/**
 * NEXUS, GHOST, FALCON, QUANTUM and MATRIX are the shared founding ballot
 * choices for Custom members. Older live databases may still mark them as
 * reserved from an earlier model; an unclaimed default founding identity must
 * be selectable by a Custom ballot.
 */
const normalizeCustomFoundingAvailability = async (db: D1Database) => {
  const names = FOUNDING_CODENAMES.filter((name) => name !== 'PHANTOM').map((name) => name.toLowerCase());
  await db.prepare(
    `UPDATE codenames
     SET pool = 'founding', status = 'available', reserved_note = 'Founding identity available for Custom ballot', updated_at = CURRENT_TIMESTAMP
     WHERE normalized_name IN (${names.map(() => '?').join(',')})
       AND claimed_by_member_profile_id IS NULL
       AND status IN ('available', 'reserved')`
  ).bind(...names).run();
};

/** Repair older direct founding assignments so an already PHANTOM-assigned
 * GHOST/NEXUS/FALCON/QUANTUM/MATRIX account never re-enters a ballot because
 * an old browser/session retained its former Custom/member path. */
const normalizeDirectFoundingAssignments = async (db: D1Database) => {
  await runSchemaStatements(db, [
    db.prepare(
      `UPDATE member_profiles
       SET codename_path = 'direct_founding', updated_at = CURRENT_TIMESTAMP
       WHERE id IN (
         SELECT s.member_profile_id
         FROM codename_selection_sessions s
         JOIN codenames c ON c.id = s.claimed_codename_id
         WHERE s.assignment_source = 'phantom_direct'
           AND c.status = 'claimed'
           AND c.claimed_by_member_profile_id = s.member_profile_id
       )`
    ),
    db.prepare(
      `UPDATE codename_selection_sessions
       SET status = 'completed', pool = 'founding', current_codename_id = NULL,
           ballot_slots_json = '[]', revealed_codenames_json = '[]', review_target_count = 0,
           completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP)
       WHERE assignment_source = 'phantom_direct'
         AND EXISTS (
           SELECT 1 FROM codenames c
           WHERE c.id = codename_selection_sessions.claimed_codename_id
             AND c.status = 'claimed'
             AND c.claimed_by_member_profile_id = codename_selection_sessions.member_profile_id
         )`
    ),
  ], 'direct-founding normalization');
};

const ensurePhantom = async (env: Env) => {
  const db = env.DB;
  const email = String(env.PHANTOM_EMAIL || env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (!email) return;
  let userRows = await asRows<any>(db.prepare('SELECT id, email, name FROM users WHERE email = ?').bind(email));
  if (!userRows[0]) {
    const password = String(env.ADMIN_PASSWORD || '').trim();
    if (!password) {
      console.warn('[code-rx] PHANTOM account was not seeded: set ADMIN_PASSWORD as a Cloudflare secret for a fresh database.');
      return;
    }
    const hash = await hashPassword(password);
    const created = await db.prepare('INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, ?)')
      .bind(email, 'PHANTOM', hash, 'admin').run();
    userRows = [{ id: Number(created.meta.last_row_id), email, name: 'PHANTOM' }];
  }

  const user = userRows[0];
  await db.prepare("UPDATE users SET role = 'admin', name = COALESCE(NULLIF(name, ''), 'PHANTOM') WHERE id = ?").bind(user.id).run();

  const phantomRoleRows = await asRows<{ id: number }>(db.prepare("SELECT id FROM roles WHERE code = 'phantom'"));
  const phantomRoleId = phantomRoleRows[0]?.id;
  let memberRows = await asRows<{ id: number }>(db.prepare('SELECT id FROM members WHERE email = ?').bind(email));
  if (!memberRows[0]) {
    const created = await db.prepare(
      'INSERT INTO members (name, email, phone, role, joined_date, points, level, is_active) VALUES (?, ?, NULL, ?, ?, 0, ?, 1)'
    ).bind('PHANTOM', email, 'phantom', new Date().toISOString().slice(0, 10), resolveCalcitoninLevel(DEFAULT_CAL_LEVELS, 0).label).run();
    memberRows = [{ id: Number(created.meta.last_row_id) }];
  }

  const profileRows = await asRows<{ id: number }>(db.prepare('SELECT id FROM member_profiles WHERE user_id = ?').bind(user.id));
  if (!profileRows[0]) {
    const code = await allocateMemberCode(db);
    await db.prepare(
      `INSERT INTO member_profiles (user_id, member_record_id, member_code, status, primary_role_id, codename_path, created_by_user_id)
       VALUES (?, ?, ?, 'active', ?, 'direct_founding', ?)`
    ).bind(user.id, memberRows[0].id, code, phantomRoleId ?? null, user.id).run();
  } else {
    await db.prepare("UPDATE member_profiles SET status = 'active', primary_role_id = ?, codename_path = 'direct_founding' WHERE id = ?")
      .bind(phantomRoleId ?? null, profileRows[0].id).run();
  }
  const currentProfile = await asRows<{ id: number }>(db.prepare('SELECT id FROM member_profiles WHERE user_id = ?').bind(user.id));
  if (currentProfile[0]) await ensureFoundingCodenames(db, currentProfile[0].id);
};

/**
 * Runs once per isolate. All changes are additive: no existing website table,
 * account, membership record, or site-content row is dropped or replaced.
 */
/**
 * The six founding seats. They are seeded here, in the same boot path that
 * creates their table, so a fresh database opens the leadership page with six
 * real seats instead of an empty section.
 */
/**
 * One-time repair for sites seeded before all six seats were public.
 *
 * The original seeder created FALCON, QUANTUM and MATRIX unpublished, so three
 * of the six founding seats were unreachable and the roster showed three cards.
 * Those rows already exist in production, so changing the seeder alone would
 * fix only new databases.
 *
 * This runs once, guarded by a marker in system_settings, and it is deliberately
 * narrow:
 *
 *   - it only touches a seat that has never been edited by anyone — no bio, no
 *     photo, no links, no contact detail, and no account attached. A founder who
 *     has written anything at all is left exactly as they are.
 *   - it never un-publishes anything, so it cannot undo a founder's choice to
 *     hide their page.
 *
 * After it has run, the marker stops it from ever running again, which is what
 * keeps a founder's later decision to hide their page safe across restarts.
 */
async function repairFounderSeatVisibility(db: D1Database): Promise<void> {
  const marker = 'founder_seat_visibility_repaired';
  const done = await db.prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').bind(marker).first<any>();
  if (done) return;

  await db.prepare(
    `UPDATE founder_profiles
        SET published = 1
      WHERE published = 0
        AND member_profile_id IS NULL
        AND (bio IS NULL OR TRIM(bio) = '')
        AND (photo_url IS NULL OR TRIM(photo_url) = '')
        AND (email IS NULL OR TRIM(email) = '')
        AND (phone IS NULL OR TRIM(phone) = '')
        AND (whatsapp IS NULL OR TRIM(whatsapp) = '')
        AND COALESCE(focus_json, '[]') IN ('[]', '')
        AND COALESCE(achievements_json, '[]') IN ('[]', '')
        AND COALESCE(links_json, '[]') IN ('[]', '')`
  ).run();

  await db.prepare(
    'INSERT OR REPLACE INTO system_settings (setting_key, setting_value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)'
  ).bind(marker, '1').run();
}

async function seedFounderSeats(db: D1Database): Promise<void> {
  const seats: Array<[string, string, number]> = [
    ['phantom', 'Founder administration — the platform authority of CODE Rx Society.', 0],
    ['nexus', 'Coordination & Operations.', 1],
    ['ghost', 'Research & Intelligence.', 2],
    ['falcon', 'Community & Partnerships.', 3],
    ['quantum', 'Technology & Innovation.', 4],
    ['matrix', 'Systems & Knowledge.', 5],
  ];
  for (const [seat, remit, order] of seats) {
    // INSERT OR IGNORE: a profile a founder has already written is never
    // overwritten by a later boot.
    //
    // Every seat starts published, because a seat a visitor cannot open is
    // indistinguishable from a seat that does not exist — and the roster is
    // meant to show six. Publishing the seat does not publish a person: the
    // row holds the seat and its remit and nothing else. Names, biographies and
    // contact details are added by the founder, and each contact field stays
    // hidden until that founder marks it public. Any founder can also take
    // their own page down again.
    await db.prepare(
      `INSERT OR IGNORE INTO founder_profiles (seat, headline, focus_json, achievements_json, published, display_order)
       VALUES (?, ?, '[]', '[]', 1, ?)`
    ).bind(seat, remit, order).run();
  }
}

export async function ensureSchema(env: Env): Promise<void> {
  if (g.__codeRxSchemaReady) return;
  const inFlight = g.__codeRxSchemaReadyPromise as Promise<void> | undefined;
  if (inFlight) return inFlight;

  const initialize = (async () => {
    const db = env.DB;
    // Whole-line SQL comments are removed before splitting. Without this, a
    // semicolon inside a comment would split one statement into a comment
    // fragment plus an orphaned remainder and break every cold start.
    const statements = SCHEMA
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .split(';')
      .map((statement) => statement.trim())
      .filter(Boolean);
    // One D1 batch avoids dozens of sequential network round trips on a cold
    // login. Both normal and UNIQUE indexes must wait until ALTER migrations
    // add any referenced columns to an older live D1 database.
    const isIndexStatement = (statement: string) => /^CREATE\s+(?:UNIQUE\s+)?INDEX/i.test(statement);
    const indexStatements = statements.filter(isIndexStatement);
    const schemaStatements = statements.filter((statement) => !isIndexStatement(statement));
    await runSchemaStatements(db, schemaStatements.map((statement) => db.prepare(statement)), 'schema');
    await db.prepare('INSERT OR IGNORE INTO site_content (id, data, updated_at) VALUES (1, ?, CURRENT_TIMESTAMP)').bind('{}').run();
    await db.prepare('INSERT OR IGNORE INTO member_sequences (id, next_value) VALUES (1, 1)').run();
    await db.prepare('INSERT OR IGNORE INTO vault_document_sequences (id, next_value) VALUES (1, 1)').run();

    const versionRows = await asRows<{ setting_value: string }>(db.prepare("SELECT setting_value FROM system_settings WHERE setting_key = 'vault_schema_version'"));
    if (versionRows[0]?.setting_value !== VAULT_SCHEMA_VERSION) {
      // Every step from here to the version stamp is part of "make this
      // database current". One of them failing must not strand the others —
      // the stamp is only written at the end, so a retry re-runs them safely.
      const refusedMigrations = await runSafeMigrations(db);
      // A migration the database refused once is retried immediately, one
      // column at a time, before it is ever reported. Most refusals are
      // transient (a statement racing another isolate's ALTER, a busy table),
      // and a second attempt costs one round trip. Only a column that is
      // STILL missing afterwards counts as not applied.
      if (refusedMigrations.length) {
        for (const migration of SAFE_MIGRATIONS) {
          try {
            const info = await db.prepare(`PRAGMA table_info(${migration.table})`).all<{ name?: string }>();
            if ((info.results || []).some((row) => row.name === migration.column)) continue;
            await db.prepare(migration.sql).run();
          } catch (error: any) {
            console.error(`[code-rx] migration still refused: ${migration.table}.${migration.column}:`, error?.message || error);
          }
        }
      }
      await normalizeDocumentArchiveState(db);
      await backfillDocumentCodes(db);
      await runSchemaStatements(db, indexStatements.map((statement) => db.prepare(statement)), 'indexes');
      await migrateFoundingRoleCodes(db);
      await seedRolesAndPermissions(db);
      await normalizeResponsibilityLabels(db);
      await backfillPhoneLoginKeys(db);
      await backfillApprovedApplicationActivations(db);
      await normalizePublishedBrandLogos(db);
      await seedVaultSections(db);
      await seedScoreRules(db);
      await seedCalLevels(db);
      await backfillCalcitoninLevels(db);
      await seedFeatureSettings(db);
      await seedCommunityMediaSettings(db);
      await seedDefaultCommunityGroups(db);

      await ensurePhantom(env);
      await normalizeCustomFoundingAvailability(db);
      await normalizeDirectFoundingAssignments(db);
      // The stamp means "this database is current" — so it is only written when
      // that is true. A column still missing after the retry above is a
      // half-applied schema, and stamping it would stop every future boot from
      // retrying and freeze the database in exactly that state. Leaving the old
      // stamp costs one re-run on the next boot (every step is idempotent);
      // writing it over a missing column costs whatever route reads that column
      // — sign-in, for `members.phone_login_key` — permanently.
      const stillMissing: string[] = [];
      for (const migration of SAFE_MIGRATIONS) {
        try {
          const info = await db.prepare(`PRAGMA table_info(${migration.table})`).all<{ name?: string }>();
          if (!(info.results || []).some((row) => row.name === migration.column)) {
            stillMissing.push(`${migration.table}.${migration.column}`);
          }
        } catch { /* a table that cannot be inspected is not evidence of a gap */ }
      }
      if (stillMissing.length) {
        console.error(`[code-rx] schema NOT stamped — ${stillMissing.length} column(s) still missing:`, stillMissing.slice(0, 12));
      } else {
        await db.prepare(
          `INSERT INTO system_settings (setting_key, setting_value, updated_at)
         VALUES ('vault_schema_version', ?, CURRENT_TIMESTAMP)
         ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = CURRENT_TIMESTAMP`
        ).bind(VAULT_SCHEMA_VERSION).run();
      }
    }
    // The six founding seats sit outside the version gate: a seat that is
    // added later must appear on the next boot without forcing a full
    // re-migration, and INSERT OR IGNORE means a published profile is never
    // touched. A missing row here must not stop the worker from booting, so a
    // failure is reported and the leadership page simply seeds on first read.
    try {
      await seedFounderSeats(db);
    await repairFounderSeatVisibility(db);
    } catch (error) {
      console.error('[code-rx] founding seat seed skipped:', error);
    }
    g.__codeRxSchemaReady = true;
  })();

  g.__codeRxSchemaReadyPromise = initialize;
  try {
    await initialize;
  } finally {
    delete g.__codeRxSchemaReadyPromise;
  }
}

/**
 * Columns that a released build could have left missing on a live database.
 *
 * This is the repair for a specific, already-shipped defect: the schema step
 * reported a refused ALTER and then wrote the "database is current" stamp
 * anyway, so every later boot skipped the migration it had just failed. A
 * database in that state never repairs itself, no matter how many deploys
 * follow. The columns below are the ones that matter to getting IN — they are
 * on the sign-in path (`members.phone_login_key` is read by the login JOIN
 * itself, `member_profiles.codename_path` by the actor lookup right after it),
 * so a database frozen without them accepts nobody's password while every
 * public page still renders. That is precisely the report this repairs.
 *
 * It is deliberately not gated on VAULT_SCHEMA_VERSION: the whole failure was
 * a version stamp that lied, so trusting the stamp here would repeat it. Each
 * entry is checked on its own and only missing ones are applied, so a healthy
 * database pays two PRAGMA reads and nothing else.
 */
const LOGIN_CRITICAL_COLUMNS = [
  { table: 'members', column: 'phone_login_key', sql: 'ALTER TABLE members ADD COLUMN phone_login_key TEXT' },
  { table: 'member_profiles', column: 'codename_path', sql: "ALTER TABLE member_profiles ADD COLUMN codename_path TEXT NOT NULL DEFAULT 'member'" },
] as const;

export const ensureLoginSchema = async (db: D1Database): Promise<{ repaired: string[]; missing: string[] }> => {
  const repaired: string[] = [];
  const missing: string[] = [];
  for (const column of LOGIN_CRITICAL_COLUMNS) {
    try {
      const info = await db.prepare(`PRAGMA table_info(${column.table})`).all<{ name?: string }>();
      const present = (info.results || []).some((row) => row.name === column.column);
      if (present) continue;
      await db.prepare(column.sql).run();
      repaired.push(`${column.table}.${column.column}`);
      console.error(`[code-rx] sign-in schema repaired: added ${column.table}.${column.column}`);
    } catch (error: any) {
      missing.push(`${column.table}.${column.column}`);
      console.error(`[code-rx] sign-in schema could not be repaired: ${column.table}.${column.column}:`, error?.message || error);
    }
  }
  return { repaired, missing };
};
