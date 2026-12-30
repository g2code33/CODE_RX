/**
 * CODE Rx SOCIETY — CGM student surface.
 *
 *   POST /api/cgm/student/register     index number + shared class entry password
 *   POST /api/cgm/student/login        identifier + PERMANENT passkey
 *   POST /api/cgm/student/logout
 *   GET  /api/cgm/student/me
 *   GET  /api/cgm/student/classes
 *   GET  /api/cgm/student/classes/:id
 *   GET  /api/cgm/student/activities/:id
 *   POST /api/cgm/student/activities/:id/assign      self / hybrid assignment
 *   POST /api/cgm/student/activities/:id/contest     contest for group leader
 *   POST /api/cgm/student/elections/:id/vote
 *   GET  /api/cgm/student/elections/:id
 *   POST /api/cgm/student/groups/:id/request-move
 *   GET  /api/cgm/student/attendance
 *   GET  /api/cgm/student/calendar
 *   GET  /api/cgm/student/notifications
 *   POST /api/cgm/student/notifications/read
 *   POST /api/cgm/student/profile/change
 *   POST /api/cgm/student/passkey/request   proves the current passkey, asks the organizer
 *   POST /api/cgm/student/passkey/generate  after approval — system-issued unique passkey
 *   GET  /api/cgm/invitations/:code                  public invitation landing
 *   POST /api/cgm/student/join                       membership request by code
 *   POST /api/cgm/student/invitations/:code/claim    individual invitation claim
 *   POST /api/cgm/whatsapp/:linkId/click
 *
 * Authorization: a student session header that is never a member JWT. Every
 * handler re-reads liveness and scope from the database. Login always requires
 * the permanent passkey; the identifier is the confirming half.
 */

import type { Hono } from 'hono';
import {
  LOGIN_IDENTIFIER_KEYS,
  allocateStudentPasskey,
  secureUniformIndex,
  sequenceForSuffix,
  lookupKey,
  indexKeyVariants,
  phoneKey,
  STUDENT_PROFILE_FIELDS,
  sanitizeActivityConfig,
  sanitizeClassSettings,
  type LoginIdentifierKey,
} from './core';
import {
  asRows,
  auditCgm,
  bad,
  clean,
  cleanOrNull,
  insertAssignmentGuarded,
  modulePolicy,
  createStudentSession, sweepStudentHousekeeping,
  notifyStudent,
  readBody,
  requireModuleEnabled,
  ensureLeaderSchema,
  ensurePasskeyResetSchema,
  requireStudent,
  revokeStudentSessions,
  STUDENT_LOCK_MINUTES,
  STUDENT_MAX_FAILED_ATTEMPTS,
  studentFromRequest,
  studentLockInfo,
  throttle,
  verifyEntryPassword,
  verifyPassword,
  hashPassword,
  type CgmStudentRow,
} from './service';
import { ensureSharedActivitySchema } from './sharedActivities';
import {
  claimDesignatedSeat, convertReservationsForEntry, groupGenderPools, groupHoldsOtherPool,
  insertAssignmentRespectingDesignations, reservedSeatsFor, studentGenders,
} from './forceGet';
import { ensurePasskeyLinkSchema, linkCodeHash, normaliseLinkCode } from './routes-passkeys';
import { sha256Hex } from '../vault';
import { createNotification } from '../notifications';
import { recordPhantomInboxItem } from '../phantom-inbox';

// §31 — categories a student may mute. Security- and registration-relevant
// notices are always delivered regardless of preferences.
const MUTABLE_NOTIFICATION_CATEGORIES = ['activity', 'groups', 'leadership', 'election', 'attendance', 'profile'] as const;


type CgmApp = Hono<any>;

const GENERIC_REGISTER_FAILURE = 'Registration could not be accepted. Check your index number and the class entry password.';
const GENERIC_LOGIN_FAILURE = 'Those details do not match a student account.';

const publicStudent = (student: CgmStudentRow) => ({
  id: student.id,
  fullName: student.full_name,
  indexNumber: student.index_number,
  // The class this passkey registers into — used by the device's "sign in
  // again" list so two index numbers from different classes stay distinct.
  className: (student as any).class_name || null,
  institution: student.institution,
  phone: student.phone,
  email: student.email,
  gender: student.gender,
  passkeyHint: student.passkey_suffix ? `${String(student.passkey_prefix || 'rx30')}${student.passkey_suffix.slice(0, 1)}…` : null,
  customFields: (() => { try { return JSON.parse(student.custom_fields_json || '{}'); } catch { return {}; } })(),
});

const sessionCookieFree = { credentials: 'omit' as const };

export const registerCgmStudentRoutes = (app: CgmApp) => {

  // -------------------------------------------------------------------------
  // Registration: roster identity + shared class entry password
  // -------------------------------------------------------------------------
  app.post('/api/cgm/student/register', async (c: any) => {
    const dark = await requireModuleEnabled(c);
    if (dark) return dark;
    if (!throttle(c, 10, 3600)) return bad(c, 'Too many registration attempts. Try again later.', 429);
    if (await modulePolicy(c.env.DB, 'student_registration_mode') === 'closed') {
      return bad(c, 'Student registration is closed right now. Your organizer adds students directly.', 403);
    }
    const body = await readBody(c);
    const classCode = clean(body.classCode, 40);
    const indexNumber = clean(body.indexNumber, 80);
    const entryPassword = String(body.entryPassword ?? '');
    if (!classCode || !indexNumber || !entryPassword) return bad(c, GENERIC_REGISTER_FAILURE, 400);

    const classRows = await asRows<any>(c.env.DB.prepare(
      `SELECT id, name, code, institution, institution_key, passkey_prefix, entry_password_verifier, settings_json FROM cgm_classes WHERE code = ? AND status = 'active'`
    ).bind(classCode));
    const klass = classRows[0];
    // Anti-enumeration: unknown class, unknown index and wrong password all
    // return the same neutral response.
    if (!klass) return c.json({ success: false, error: GENERIC_REGISTER_FAILURE }, 400);
    if (!await verifyEntryPassword(entryPassword, klass.entry_password_verifier)) {
      return c.json({ success: false, error: GENERIC_REGISTER_FAILURE }, 400);
    }

    // Typed index numbers vary wildly in case and separators; every variant
    // of what the student typed must find the roster row.
    const indexVariants = indexKeyVariants(indexNumber);
    const rosterRows = await asRows<any>(c.env.DB.prepare(
      `SELECT id, full_name, index_number, status, student_id FROM cgm_roster_entries
       WHERE class_id = ? AND index_number_key IN (${indexVariants.map(() => '?').join(', ')})`
    ).bind(klass.id, ...indexVariants));
    const entry = rosterRows[0];
    if (!entry) return c.json({ success: false, error: GENERIC_REGISTER_FAILURE }, 400);

    // A student identity that already exists (registered in another class)
    // does not need a new identity: the request links the existing student.
    let existingStudentId: number | null = entry.student_id ? Number(entry.student_id) : null;
    if (!existingStudentId) {
      const found = await asRows<{ id: number }>(c.env.DB.prepare(
        `SELECT id FROM cgm_students WHERE institution_key = ? AND index_number_key IN (${indexVariants.map(() => '?').join(', ')})`
      ).bind(String(klass.institution_key || ''), ...indexVariants));
      existingStudentId = found[0] ? Number(found[0].id) : null;
    }

    const pending = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT id FROM cgm_registration_requests WHERE roster_entry_id = ? AND status = 'pending'`
    ).bind(entry.id));
    if (pending[0]) {
      return c.json({ success: true, data: { state: 'received', message: 'Your registration was already received and is awaiting review.' } });
    }

    await c.env.DB.prepare(
      `INSERT INTO cgm_registration_requests (class_id, roster_entry_id, student_id, identifier_hint)
       VALUES (?, ?, ?, ?)`
    ).bind(klass.id, entry.id, existingStudentId, `${String(indexNumber).slice(0, 3)}…`).run();

    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: `Roster ${entry.index_number}`, actorStudentId: existingStudentId,
      action: 'cgm.registration.requested', entityType: 'class', entityId: klass.id, classId: klass.id,
      context: { classCode: klass.code },
    });

    // Policy override: automatic registration approves on the spot — the
    // identity, passkey and membership are created exactly as the organizer
    // approval path would, and the passkey is shown once here. Two switches:
    // PHANTOM's module-wide 'auto' applies to every class; otherwise the
    // CLASS decides through its own registration mode (Settings).
    const classRegistrationMode = (() => {
      try { return sanitizeClassSettings(JSON.parse(klass.settings_json || '{}')).registrationMode; }
      catch { return 'approval' as const; }
    })();
    if (await modulePolicy(c.env.DB, 'student_registration_mode') === 'auto' || classRegistrationMode === 'auto') {
      const fullEntry = (await asRows<any>(c.env.DB.prepare('SELECT * FROM cgm_roster_entries WHERE id = ?').bind(entry.id)))[0];
      const fullClass = (await asRows<any>(c.env.DB.prepare('SELECT institution, institution_key, name FROM cgm_classes WHERE id = ?').bind(klass.id)))[0];
      const requestId = Number(((await asRows<{ id: number }>(c.env.DB.prepare(
        'SELECT id FROM cgm_registration_requests WHERE roster_entry_id = ? AND status = \'pending\' ORDER BY id DESC LIMIT 1'
      ).bind(entry.id)))[0] || {}).id || 0);
      let studentId = existingStudentId;
      let issuedPasskey: string | null = null;
      const classPrefix = String(klass.passkey_prefix || 'rx30');
      if (studentId) {
        const row = (await asRows<{ passkey_sequence: number | null; status: string }>(c.env.DB.prepare(
          'SELECT passkey_sequence, status FROM cgm_students WHERE id = ?'
        ).bind(studentId)))[0];
        if (row && row.passkey_sequence === null) {
          const allocation = await allocateStudentPasskey(c.env.DB);
          issuedPasskey = `${classPrefix}${allocation.suffix}`;
          await c.env.DB.prepare(
            `UPDATE cgm_students SET passkey_suffix = ?, passkey_prefix = ?, passkey_sequence = ?, passkey_verifier = ?,
             passkey_issued_at = CURRENT_TIMESTAMP, status = 'active', full_name = COALESCE(NULLIF(?, ''), full_name),
             updated_at = CURRENT_TIMESTAMP WHERE id = ?`
          ).bind(allocation.suffix, classPrefix, allocation.sequence, await hashPassword(issuedPasskey), fullEntry.full_name, studentId).run();
        } else if (row && row.status === 'pending') {
          await c.env.DB.prepare(`UPDATE cgm_students SET status = 'active', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(studentId).run();
        }
      } else {
        const allocation = await allocateStudentPasskey(c.env.DB);
        issuedPasskey = `${classPrefix}${allocation.suffix}`;
        const indexKey = String(fullEntry.index_number).trim().replace(/\s+/g, ' ').toLowerCase();
        const inserted = await c.env.DB.prepare(
          `INSERT INTO cgm_students
           (full_name, index_number, index_number_key, institution, institution_key,
            phone, phone_key, email, gender, custom_fields_json, passkey_suffix, passkey_prefix, passkey_sequence,
            passkey_verifier, passkey_issued_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, 'active')`
        ).bind(
          fullEntry.full_name, fullEntry.index_number, indexKey,
          fullClass.institution, fullClass.institution_key,
          fullEntry.phone, fullEntry.phone_key || (fullEntry.phone ? phoneKey(fullEntry.phone) : null),
          fullEntry.email, fullEntry.gender || 'unknown', fullEntry.custom_fields_json || '{}',
          allocation.suffix, classPrefix, allocation.sequence, await hashPassword(issuedPasskey),
        ).run();
        studentId = Number(inserted.meta.last_row_id);
      }
      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO cgm_class_members (class_id, student_id, added_via, added_by_label)
         VALUES (?, ?, 'registration', 'Policy (automatic)')`
      ).bind(klass.id, studentId).run();
      await c.env.DB.prepare(
        'UPDATE cgm_roster_entries SET status = ?, student_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
      ).bind('registered', studentId, entry.id).run();
      await c.env.DB.prepare(
        `UPDATE cgm_registration_requests SET status = 'approved', student_id = ?,
         reviewer_label = 'Policy (automatic)', reviewed_at = CURRENT_TIMESTAMP WHERE id = ?`
      ).bind(studentId, requestId).run();
      // An approved Force Get seat may already be held for this roster row. Now
      // that the row has an identity it becomes that student's own designation —
      // they still sample with the activity's own method.
      const converted = await convertReservationsForEntry(c.env.DB, {
        rosterEntryId: Number(entry.id), studentId, classId: Number(klass.id), label: 'Policy (automatic)',
      });
      for (const placed of converted) {
        await notifyStudent(c.env.DB, studentId, 'groups', 'Your group is already decided',
          `Your organizer had an approved group for you in ${placed.activityName}: ${placed.groupName}. `
          + `Keep using your normal group selection — you will be placed there when you do.`);
      }
      if (issuedPasskey) {
        // One-time disclosure rule: the passkey itself lives only in the
        // registration response, never in persistent notification history.
        await notifyStudent(c.env.DB, studentId, 'registration', 'Your permanent student passkey',
          `Your registration for ${fullClass.name} was approved automatically. Your permanent passkey was shown once on your registration screen — save it now; sign-in also needs your index number.`);
      }
      await auditCgm(c.env.DB, {
        actorType: 'system', actorLabel: 'Policy (automatic)', actorStudentId: studentId,
        action: 'cgm.registration.auto_approved', entityType: 'class', entityId: klass.id, classId: klass.id,
        context: { classCode: klass.code },
      });
      const session = await createStudentSession(c.env.DB, studentId, {
        ip: c.req.header('cf-connecting-ip'),
        userAgent: c.req.header('user-agent'),
      });
      const shown = (await asRows<any>(c.env.DB.prepare(
        'SELECT full_name, index_number, phone, email, gender FROM cgm_students WHERE id = ?'
      ).bind(studentId)))[0];
      return c.json({
        success: true,
        data: {
          state: 'active',
          session,
          passkey: issuedPasskey,
          student: {
            id: studentId,
            fullName: shown?.full_name ?? '',
            indexNumber: shown?.index_number ?? fullEntry.index_number,
            phone: shown?.phone ?? null,
            email: shown?.email ?? null,
            gender: shown?.gender ?? 'unknown',
            className: fullClass.name,
            institution: fullClass.institution,
          },
          message: issuedPasskey
            ? 'Automatic registration is on — you are approved. Your permanent passkey is shown once: save it now.'
            : 'Automatic registration is on — you are approved and already have your passkey from your first class.',
        },
      }, 200, sessionCookieFree);
    }

    // Tell the organizers who may approve registrations through the existing
    // member notification infrastructure.
    const approvers = await asRows<{ member_profile_id: number }>(c.env.DB.prepare(
      `SELECT member_profile_id FROM cgm_class_organizers
       WHERE class_id = ? AND status = 'active' AND (role = 'primary'
         OR (permissions_json LIKE '%approve_registrations%'))`
    ).bind(klass.id));
    if (approvers.length) {
      await createNotification(c.env.DB, {
        title: 'Class registration request',
        message: `${entry.full_name} (${entry.index_number}) requested registration for ${klass.name} (${klass.code}).`,
        audience: 'system',
        audienceLabel: 'Class & Groups',
        recipientProfileIds: approvers.map((row) => Number(row.member_profile_id)),
      });
    }

    return c.json({ success: true, data: { state: 'received', message: 'Your registration was received and is awaiting review. You will be able to sign in once it is approved.' } }, 200, sessionCookieFree);
  });

  // -------------------------------------------------------------------------
  // Login: identifier + permanent passkey (never an identifier alone)
  // -------------------------------------------------------------------------
  app.post('/api/cgm/student/login', async (c: any) => {
    const dark = await requireModuleEnabled(c);
    if (dark) return dark;
    if (!throttle(c, 15, 300)) return bad(c, 'Too many sign-in attempts. Try again later.', 429);
    const body = await readBody(c);
    const identifierType = String(body.identifierType || 'index_number') as LoginIdentifierKey;
    if (!(LOGIN_IDENTIFIER_KEYS as readonly string[]).includes(identifierType)) return bad(c, GENERIC_LOGIN_FAILURE, 400);
    const identifier = clean(body.identifier, 120);
    const passkey = clean(body.passkey, 40);
    if (!identifier || !passkey) return bad(c, GENERIC_LOGIN_FAILURE, 400);

    // The passkey is the lookup key: each class may put its own mark in
    // front (default rx30), and the stored prefix + suffix pair is unique,
    // so one exact match resolves the identity — any other input is the
    // same anonymous failure.
    const presented = passkey.trim().toLowerCase();
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT s.*, (SELECT cl.name FROM cgm_class_members cm
                    JOIN cgm_classes cl ON cl.id = cm.class_id
                    WHERE cm.student_id = s.id AND cm.status = 'active'
                    ORDER BY cm.id LIMIT 1) AS class_name
       FROM cgm_students s
       WHERE s.passkey_sequence IS NOT NULL AND s.passkey_prefix || s.passkey_suffix = ?`
    ).bind(presented));
    const student = rows[0];
    // Unknown passkey and wrong identifier behave identically.
    if (!student) return c.json({ success: false, error: GENERIC_LOGIN_FAILURE }, 400);

    const lock = studentLockInfo(student);
    if (lock) return c.json({ success: false, error: `This account is temporarily locked. Try again after ${lock.toISOString().slice(11, 16)} UTC.` }, 423);
    if (student.status === 'pending') return c.json({ success: false, error: 'Your registration has not been approved yet.' }, 403);
    if (student.status !== 'active') return c.json({ success: false, error: GENERIC_LOGIN_FAILURE }, 403);

    const normalizedIdentifier = identifierType === 'phone'
      ? phoneKey(identifier)
      : String(identifier).trim().replace(/\s+/g, ' ').toLowerCase();
    const storedIdentifier = identifierType === 'phone'
      ? student.phone_key
      : student.index_number_key;
    // Every failed attempt on a known identity counts toward the same lockout,
    // whichever half was wrong — brute-forcing the passkey against a known
    // identifier is locked exactly like identifier guessing.
    const registerFailedAttempt = async () => {
      await c.env.DB.prepare('UPDATE cgm_students SET failed_attempts = failed_attempts + 1 WHERE id = ?').bind(student.id).run();
      const fresh = await asRows<{ failed_attempts: number }>(c.env.DB.prepare('SELECT failed_attempts FROM cgm_students WHERE id = ?').bind(student.id));
      if (Number(fresh[0]?.failed_attempts || 0) >= STUDENT_MAX_FAILED_ATTEMPTS) {
        await c.env.DB.prepare(
          `UPDATE cgm_students SET locked_until = datetime('now', '+${STUDENT_LOCK_MINUTES} minutes'), failed_attempts = 0 WHERE id = ?`
        ).bind(student.id).run();
        await auditCgm(c.env.DB, {
          actorType: 'system', actorLabel: 'Lockout', actorStudentId: student.id,
          action: 'cgm.student.locked', entityType: 'student', entityId: student.id,
        });
      }
    };

    const presentedIdentifiers = identifierType === 'index_number'
      ? indexKeyVariants(normalizedIdentifier)
      : [normalizedIdentifier];
    if (!storedIdentifier || !presentedIdentifiers.includes(storedIdentifier)) {
      await registerFailedAttempt();
      return c.json({ success: false, error: GENERIC_LOGIN_FAILURE }, 400);
    }

    if (!student.passkey_verifier || !await verifyPassword(passkey, student.passkey_verifier)) {
      await registerFailedAttempt();
      return c.json({ success: false, error: GENERIC_LOGIN_FAILURE }, 400);
    }

    await c.env.DB.prepare(
      'UPDATE cgm_students SET failed_attempts = 0, locked_until = NULL WHERE id = ?'
    ).bind(student.id).run();
    const session = await createStudentSession(c.env.DB, student.id, {
      ip: c.req.header('cf-connecting-ip'),
      userAgent: c.req.header('user-agent'),
    });
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.student.login', entityType: 'student', entityId: student.id,
      context: { identifierType },
    });
    // Dead sessions and stale notices are cleared where the traffic already is,
    // rather than by a job nobody remembered to schedule.
    await sweepStudentHousekeeping(c.env.DB);
    return c.json({
      success: true,
      data: { session, student: publicStudent(student) },
    }, 200, sessionCookieFree);
  });

  // -------------------------------------------------------------------------
  // System notifications on the phone (Web Push)
  // -------------------------------------------------------------------------
  // The browser hands us its push endpoint and keys; we keep one row per
  // device. The public VAPID key is served here so the client never hard-codes
  // it, and push is simply "not configured" when the deployment has no keys —
  // the in-app notices keep working exactly as before.
  app.get('/api/cgm/student/push/public-key', async (c: any) => {
    const publicKey = String((c.env as any).VAPID_PUBLIC_KEY || '').trim();
    return c.json({
      success: true,
      data: { publicKey: publicKey || null, enabled: Boolean(publicKey && (c.env as any).VAPID_PRIVATE_KEY) },
    });
  });

  app.post('/api/cgm/student/push/subscribe', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    if (!throttle(c, 20, 3600)) return bad(c, 'Too many attempts. Try again later.', 429);
    const body = await readBody(c);
    const subscription = body?.subscription || body || {};
    const endpoint = String(subscription.endpoint || '').trim();
    const p256dh = String(subscription.keys?.p256dh || subscription.p256dh || '').trim();
    const auth = String(subscription.keys?.auth || subscription.auth || '').trim();
    // The endpoint must be a real push service address; anything else is junk.
    if (!/^https:\/\//i.test(endpoint) || endpoint.length > 900 || !p256dh || !auth) {
      return bad(c, 'That notification subscription is not valid.');
    }
    await ensureLeaderSchema(c.env.DB).catch(() => undefined);
    // One row per endpoint: re-subscribing on the same device updates it, and a
    // different student signing in on that device takes ownership of it.
    await c.env.DB.prepare(
      `INSERT INTO cgm_push_subscriptions (student_id, endpoint, p256dh, auth, user_agent)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         student_id = excluded.student_id, p256dh = excluded.p256dh,
         auth = excluded.auth, user_agent = excluded.user_agent,
         last_seen_at = CURRENT_TIMESTAMP`
    ).bind(
      Number(student.id), endpoint, p256dh.slice(0, 200), auth.slice(0, 200),
      String(c.req.header('user-agent') || '').slice(0, 300) || null,
    ).run();
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: Number(student.id),
      action: 'cgm.student.push_subscribed', entityType: 'student', entityId: Number(student.id),
    });
    return c.json({ success: true, data: { subscribed: true } });
  });

  app.post('/api/cgm/student/push/unsubscribe', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const body = await readBody(c);
    const endpoint = String(body?.endpoint || '').trim();
    if (endpoint) {
      await c.env.DB.prepare(
        'DELETE FROM cgm_push_subscriptions WHERE endpoint = ? AND student_id = ?'
      ).bind(endpoint, Number(student.id)).run();
    } else {
      await c.env.DB.prepare('DELETE FROM cgm_push_subscriptions WHERE student_id = ?')
        .bind(Number(student.id)).run();
    }
    return c.json({ success: true, data: { subscribed: false } });
  });

  app.post('/api/cgm/student/logout', async (c: any) => {
    const student = await requireStudent(c);
    if (student) {
      await revokeStudentSessions(c.env.DB, student.id);
      await auditCgm(c.env.DB, {
        actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
        action: 'cgm.student.logout', entityType: 'student', entityId: student.id,
      });
    }
    return c.json({ success: true });
  });

  // -------------------------------------------------------------------------
  // Session surface
  // -------------------------------------------------------------------------
  app.get('/api/cgm/student/me', async (c: any) => {
    const dark = await requireModuleEnabled(c);
    if (dark) return dark;
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const memberships = await asRows<any>(c.env.DB.prepare(
      `SELECT m.id AS member_id, m.status AS member_status, cl.id AS class_id, cl.code, cl.name,
              cl.institution, cl.academic_year, cl.level, cl.department
       FROM cgm_class_members m
       JOIN cgm_classes cl ON cl.id = m.class_id
       WHERE m.student_id = ? AND m.status IN ('active','suspended')
       ORDER BY cl.name`
    ).bind(student.id));
    const pendingMemberships = await asRows<any>(c.env.DB.prepare(
      `SELECT r.id, r.status, cl.name AS class_name, cl.code, r.created_at
       FROM cgm_membership_requests r JOIN cgm_classes cl ON cl.id = r.class_id
       WHERE r.student_id = ? AND r.status = 'pending'`
    ).bind(student.id));
    const registrations = await asRows<any>(c.env.DB.prepare(
      `SELECT r.id, r.status, cl.name AS class_name, cl.code, r.created_at
       FROM cgm_registration_requests r JOIN cgm_classes cl ON cl.id = r.class_id
       WHERE r.student_id = ? AND r.status = 'pending'`
    ).bind(student.id));
    const unread = await asRows<{ c: number }>(c.env.DB.prepare(
      'SELECT COUNT(*) AS c FROM cgm_student_notifications WHERE student_id = ? AND read_at IS NULL'
    ).bind(student.id));
    return c.json({
      success: true,
      data: {
        student: publicStudent(student),
        classes: memberships,
        pendingMemberships,
        pendingRegistrations: registrations,
        unreadNotifications: Number(unread[0]?.c || 0),
      },
    });
  });

  // -------------------------------------------------------------------------
  // Class dashboards
  // -------------------------------------------------------------------------
  const activeMembership = async (ctx: any, studentId: number, classId: number) => {
    const rows = await asRows<any>(ctx.env.DB.prepare(
      `SELECT m.id, m.status, cl.id AS class_id, cl.code, cl.name, cl.institution, cl.department,
              cl.academic_year, cl.level, cl.description, cl.settings_json
       FROM cgm_class_members m JOIN cgm_classes cl ON cl.id = m.class_id
       WHERE m.student_id = ? AND m.class_id = ? AND m.status = 'active'`
    ).bind(studentId, classId));
    return rows[0] || null;
  };

  app.get('/api/cgm/student/classes', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT cl.id, cl.code, cl.name, cl.institution, cl.department, cl.academic_year, cl.level, cl.description,
              m.joined_at,
              (SELECT COUNT(*) FROM cgm_class_members cm2 WHERE cm2.class_id = cl.id AND cm2.status = 'active') AS member_count,
              (SELECT COUNT(*) FROM cgm_activities a WHERE a.class_id = cl.id AND a.status IN ('open','published','active')) AS active_activities
       FROM cgm_class_members m JOIN cgm_classes cl ON cl.id = m.class_id
       WHERE m.student_id = ? AND m.status = 'active'
       ORDER BY cl.name`
    ).bind(student.id));
    return c.json({ success: true, data: rows });
  });

  app.get('/api/cgm/student/classes/:classId', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const classId = Number(c.req.param('classId'));
    const membership = await activeMembership(c, student.id, classId);
    if (!membership) return bad(c, 'You are not a member of this class.', 403);
    // A PHANTOM suspension freezes the class for students; the organizer and
    // PHANTOM keep full management access through the member routes.
    const classStatus = await asRows<{ status: string }>(c.env.DB.prepare(
      'SELECT status FROM cgm_classes WHERE id = ?'
    ).bind(classId));
    if (classStatus[0]?.status === 'suspended') return bad(c, 'This class is currently suspended. Ask your organizer.', 403);

    const organizers = await asRows<any>(c.env.DB.prepare(
      `SELECT o.role, COALESCE(u.name, mu.name, 'Member') AS name FROM cgm_class_organizers o
       LEFT JOIN member_profiles mp ON mp.id = o.member_profile_id
       LEFT JOIN users u ON u.id = mp.user_id
       LEFT JOIN members mu ON mu.id = mp.member_record_id
       WHERE o.class_id = ? AND o.status = 'active' ORDER BY CASE o.role WHEN 'primary' THEN 0 WHEN 'co_organizer' THEN 1 ELSE 2 END`
    ).bind(classId));

    const activities = await asRows<any>(c.env.DB.prepare(
      `SELECT id, name, type, description, status, config_json, opened_at, published_at, completed_at
       FROM cgm_activities WHERE class_id = ? AND status IN ('open','published','active','completed')
       ORDER BY created_at DESC LIMIT 50`
    ).bind(classId));

    const myGroups = await asRows<any>(c.env.DB.prepare(
      `SELECT ga.id AS assignment_id, ga.activity_id, g.id AS group_id, g.name AS group_name, g.position, a.name AS activity_name
       FROM cgm_group_assignments ga
       JOIN cgm_groups g ON g.id = ga.group_id
       JOIN cgm_activities a ON a.id = ga.activity_id
       WHERE ga.student_id = ? AND ga.status = 'active' AND a.class_id = ? AND a.status IN ('published','active','completed')
       ORDER BY a.created_at DESC`
    ).bind(student.id, classId));

    const groupIds = myGroups.map((row) => Number(row.group_id));
    const announcements = groupIds.length
      ? await asRows<any>(c.env.DB.prepare(
        `SELECT id, title, body, author_label, pinned, created_at, activity_id, group_id, attachment_name, attachment_size FROM cgm_announcements
         WHERE class_id = ? AND status = 'published'
           AND (group_id IS NULL OR group_id IN (${groupIds.map(() => '?').join(',')}))
         ORDER BY pinned DESC, created_at DESC LIMIT 30`
      ).bind(classId, ...groupIds))
      : await asRows<any>(c.env.DB.prepare(
        `SELECT id, title, body, author_label, pinned, created_at, activity_id, group_id, attachment_name, attachment_size FROM cgm_announcements
         WHERE class_id = ? AND status = 'published' AND group_id IS NULL
         ORDER BY pinned DESC, created_at DESC LIMIT 30`
      ).bind(classId));

    const leaders = groupIds.length ? await asRows<any>(c.env.DB.prepare(
      `SELECT l.group_id, l.role, l.student_id, s.full_name, l.status, l.started_at
       FROM cgm_leadership_appointments l JOIN cgm_students s ON s.id = l.student_id
       WHERE l.activity_id IN (SELECT id FROM cgm_activities WHERE class_id = ?)
         AND l.status = 'active' AND l.group_id IN (${(groupIds.length ? groupIds : [0]).map(() => '?').join(',')})`
    ).bind(classId, ...groupIds)) : [];

    const attendance = await asRows<any>(c.env.DB.prepare(
      `SELECT r.status, COUNT(*) AS c FROM cgm_attendance_records r
       JOIN cgm_attendance_sessions sess ON sess.id = r.session_id
       JOIN cgm_activities a ON a.id = sess.activity_id
       WHERE r.student_id = ? AND a.class_id = ? AND a.scope_kind = 'class' GROUP BY r.status`
    ).bind(student.id, classId));

    // Classmates: the roster lives here too. Names are always visible;
    // phone and email appear ONLY when the organizer set them visible for
    // classmates in Settings ("allow viewing when set") — index numbers and
    // gender are identity/sign-in data and never leave with the list.
    const classSettingsRow = await asRows<{ settings_json: string | null }>(c.env.DB.prepare(
      'SELECT settings_json FROM cgm_classes WHERE id = ?'
    ).bind(classId));
    const visibleFields = sanitizeClassSettings((() => {
      try { return JSON.parse(classSettingsRow[0]?.settings_json || '{}'); } catch { return {}; }
    })()).studentVisibleFields;
    const classmates = await asRows<any>(c.env.DB.prepare(
      `SELECT s.id, s.full_name, s.phone, s.email FROM cgm_class_members m
       JOIN cgm_students s ON s.id = m.student_id
       WHERE m.class_id = ? AND m.status = 'active'
       ORDER BY s.full_name LIMIT 1000`
    ).bind(classId));

    // §12 read tracking: opening the class dashboard counts as reading the
    // announcements it shows. One row per student per announcement, ever.
    if (announcements.length) {
      await c.env.DB.batch(announcements.map((row) => c.env.DB.prepare(
        'INSERT OR IGNORE INTO cgm_announcement_reads (announcement_id, student_id) VALUES (?, ?)'
      ).bind(Number(row.id), student.id)));
    }

    return c.json({
      success: true,
      data: {
        membership: {
          id: membership.id, joinedAt: membership.joined_at,
        },
        class: {
          id: membership.class_id, code: membership.code, name: membership.name,
          institution: membership.institution, department: membership.department,
          academicYear: membership.academic_year, level: membership.level, description: membership.description,
        },
        organizers: organizers.map((row) => ({ role: row.role, name: row.name || 'Organizer' })),
        activities: activities.map((row) => ({
          id: Number(row.id), name: row.name, type: row.type, description: row.description,
          status: row.status, config: sanitizeActivityConfig(JSON.parse(row.config_json || '{}')),
          openedAt: row.opened_at, publishedAt: row.published_at, completedAt: row.completed_at,
        })),
        myGroups,
        announcements: announcements.map((row) => ({
          id: Number(row.id), title: row.title, body: row.body, authorLabel: row.author_label,
          pinned: Number(row.pinned) === 1, createdAt: row.created_at,
          attachmentName: row.attachment_name || null,
          attachmentSize: row.attachment_size === null || row.attachment_size === undefined ? null : Number(row.attachment_size),
          attachmentUrl: row.attachment_name ? `/api/cgm/announcements/${Number(row.id)}/attachment` : null,
        })),
        leaders,
        attendanceSummary: attendance,
        classmates: classmates.map((row) => ({
          studentId: Number(row.id), fullName: row.full_name,
          phone: visibleFields.includes('phone') ? row.phone : undefined,
          email: visibleFields.includes('email') ? row.email : undefined,
        })),
      },
    });
  });

  // -------------------------------------------------------------------------
  // Activity view + self-assignment + contests + elections (student side)
  // -------------------------------------------------------------------------
  const studentActivityContext = async (ctx: any, student: CgmStudentRow, activityId: number) => {
    await ensureSharedActivitySchema(ctx.env.DB);
    const rows = await asRows<any>(ctx.env.DB.prepare(
      `SELECT a.*, cl.settings_json AS class_settings, cl.name AS class_name, cl.code AS class_code,
              co.name AS collection_name
       FROM cgm_activities a JOIN cgm_classes cl ON cl.id = a.class_id
       LEFT JOIN cgm_collections co ON co.id = a.collection_id WHERE a.id = ?`
    ).bind(activityId));
    const activity = rows[0];
    if (!activity) return { ok: false as const, error: 'Activity not found.' };
    if (activity.scope_kind === 'collection' && activity.collection_id) {
      const eligible = await asRows<{ student_id: number }>(ctx.env.DB.prepare(
        `SELECT e.student_id FROM cgm_activity_eligible e
         JOIN cgm_activities a ON a.id = e.activity_id
         JOIN cgm_collections co ON co.id = a.collection_id AND co.status = 'active'
         WHERE e.activity_id = ? AND e.student_id = ? AND a.status IN ('open','published','active','completed')`
      ).bind(activityId, student.id));
      if (!eligible.length) return { ok: false as const, error: 'You are not eligible for this shared activity.' };
      const source = await asRows<any>(ctx.env.DB.prepare(
        `SELECT cl.id, cl.name, cl.code FROM cgm_activity_participant_sources ps
         JOIN cgm_classes cl ON cl.id = ps.source_class_id AND cl.status = 'active'
         JOIN cgm_class_members cm ON cm.class_id = cl.id AND cm.student_id = ps.student_id AND cm.status = 'active'
         JOIN cgm_collections co ON co.id = ? AND co.status = 'active'
         WHERE ps.activity_id = ? AND ps.student_id = ? AND (
           (ps.source_kind = 'class' AND EXISTS (SELECT 1 FROM cgm_collection_classes cc WHERE cc.collection_id = co.id AND cc.class_id = ps.source_class_id AND cc.status = 'active'))
           OR (ps.source_kind = 'group' AND EXISTS (
             SELECT 1 FROM cgm_collection_groups cg
             JOIN cgm_groups source_group ON source_group.id = cg.group_id AND source_group.status = 'active'
             JOIN cgm_activities source_activity ON source_activity.id = cg.source_activity_id
               AND source_activity.status IN ('open','published','active','completed')
             JOIN cgm_group_assignments source_assignment ON source_assignment.group_id = cg.group_id
               AND source_assignment.activity_id = cg.source_activity_id
               AND source_assignment.student_id = ps.student_id AND source_assignment.status = 'active'
             WHERE cg.collection_id = co.id AND cg.group_id = ps.source_group_id
               AND cg.source_class_id = ps.source_class_id AND cg.status = 'active'
           ))
         ) ORDER BY cl.name LIMIT 1`
      ).bind(Number(activity.collection_id), activityId, student.id));
      if (!source.length) return { ok: false as const, error: 'Your source membership is no longer active.' };
      activity.class_name = activity.collection_name || 'Shared collection';
      activity.class_code = 'Shared activity';
      return { ok: true as const, activity, membership: { class_id: Number(source[0].id), student_id: Number(student.id), status: 'active' } };
    }
    const membership = await activeMembership(ctx, student.id, Number(activity.class_id));
    if (!membership) return { ok: false as const, error: 'You are not a member of this class.' };
    return { ok: true as const, activity, membership };
  };

  const isEligible = async (db: D1Database, activityId: number, studentId: number, eligibility: string) => {
    if (eligibility !== 'selected') return true;
    const rows = await asRows<{ student_id: number }>(db.prepare(
      `SELECT e.student_id FROM cgm_activity_eligible e JOIN cgm_activities a ON a.id = e.activity_id
       WHERE e.activity_id = ? AND e.student_id = ? AND (
         a.scope_kind <> 'collection' OR EXISTS (
           SELECT 1 FROM cgm_activity_participant_sources ps
           JOIN cgm_classes cl ON cl.id = ps.source_class_id AND cl.status = 'active'
           JOIN cgm_class_members cm ON cm.class_id = ps.source_class_id AND cm.student_id = ps.student_id AND cm.status = 'active'
           JOIN cgm_collections co ON co.id = a.collection_id AND co.status = 'active'
           WHERE ps.activity_id = e.activity_id AND ps.student_id = e.student_id AND (
             (ps.source_kind = 'class' AND EXISTS (SELECT 1 FROM cgm_collection_classes cc WHERE cc.collection_id = co.id AND cc.class_id = ps.source_class_id AND cc.status = 'active'))
             OR (ps.source_kind = 'group' AND EXISTS (
               SELECT 1 FROM cgm_collection_groups cg
               JOIN cgm_groups source_group ON source_group.id = cg.group_id AND source_group.status = 'active'
               JOIN cgm_activities source_activity ON source_activity.id = cg.source_activity_id
                 AND source_activity.status IN ('open','published','active','completed')
               JOIN cgm_group_assignments source_assignment ON source_assignment.group_id = cg.group_id
                 AND source_assignment.activity_id = cg.source_activity_id
                 AND source_assignment.student_id = ps.student_id AND source_assignment.status = 'active'
               WHERE cg.collection_id = co.id AND cg.group_id = ps.source_group_id
                 AND cg.source_class_id = ps.source_class_id AND cg.status = 'active'
             ))
           )
         )
       )`
    ).bind(activityId, studentId));
    return Boolean(rows[0]);
  };

  /**
   * A RE-CHOOSE grant is the only way a student may pick a group after the
   * window has closed, after the organizer locked assignments, or when the
   * organizer has already placed everyone. It exists only once PHANTOM has
   * approved the organizer's request, and it is spent the moment the student
   * lands in a group.
   */
  const rechooseGrantFor = async (db: D1Database, activityId: number, studentId: number): Promise<number | null> => {
    try {
      const rows = await asRows<{ id: number }>(db.prepare(
        `SELECT id FROM cgm_rechoose_requests
         WHERE activity_id = ? AND student_id = ? AND status = 'approved' AND consumed_at IS NULL
         ORDER BY id DESC LIMIT 1`
      ).bind(activityId, studentId));
      return rows[0] ? Number(rows[0].id) : null;
    } catch { return null; }
  };

  const consumeRechooseGrant = async (db: D1Database, grantId: number | null) => {
    if (!grantId) return;
    try {
      await db.prepare('UPDATE cgm_rechoose_requests SET consumed_at = CURRENT_TIMESTAMP WHERE id = ?').bind(grantId).run();
    } catch { /* pre-migration database */ }
  };

  app.get('/api/cgm/student/activities/:id', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const context = await studentActivityContext(c, student, Number(c.req.param('id')));
    if (!context.ok) return bad(c, context.error, 404);
    const { activity } = context;
    const config = sanitizeActivityConfig(JSON.parse(activity.config_json || '{}'));
    const visibleStatuses = ['open', 'published', 'active', 'completed'];
    if (!visibleStatuses.includes(activity.status)) return bad(c, 'Activity not found.', 404);

    const eligible = await isEligible(c.env.DB, activity.id, student.id, config.eligibility);
    const rechooseGrantId = await rechooseGrantFor(c.env.DB, activity.id, student.id);
    const myAssignment = await asRows<any>(c.env.DB.prepare(
      `SELECT ga.id AS assignment_id, g.id AS group_id, g.name AS group_name, g.position, g.capacity, g.topic, g.agenda
       FROM cgm_group_assignments ga JOIN cgm_groups g ON g.id = ga.group_id
       WHERE ga.activity_id = ? AND ga.student_id = ? AND ga.status = 'active'`
    ).bind(activity.id, student.id));
    const waitlisted = await asRows<any>(c.env.DB.prepare(
      'SELECT id, status FROM cgm_activity_waitlist WHERE activity_id = ? AND student_id = ? AND status = ?'
    ).bind(activity.id, student.id, 'waiting'));

    const groups = await asRows<any>(c.env.DB.prepare(
      `SELECT g.id, g.name, g.position, g.capacity,
              (SELECT COUNT(*) FROM cgm_group_assignments ga WHERE ga.group_id = g.id AND ga.status = 'active') AS size
       FROM cgm_groups g WHERE g.activity_id = ? AND g.status = 'active' ORDER BY g.position`
    ).bind(activity.id));

    const groupIds = groups.map((row) => Number(row.id));
    // Privacy-first (§35): classmates see each other's names only. Contact
    // fields (phone, email) are appended per row ONLY when the activity's
    // contact visibility allows it — 'class' for everyone here, 'group' for
    // the viewer's own group, 'none' for nobody. Index numbers and gender
    // never reach a classmate, whatever the setting says.
    const members = groupIds.length ? await asRows<any>(c.env.DB.prepare(
      `SELECT ga.group_id, s.id AS student_id, s.full_name,
              CASE WHEN l.role = 'leader' THEN 'leader' WHEN l.role = 'assistant' THEN 'assistant' ELSE NULL END AS leader_role
       FROM cgm_group_assignments ga
       JOIN cgm_students s ON s.id = ga.student_id
       LEFT JOIN cgm_leadership_appointments l ON l.group_id = ga.group_id AND l.student_id = ga.student_id AND l.status = 'active'
       WHERE ga.activity_id = ? AND ga.status = 'active'
       ORDER BY g_position_index, s.full_name`.replace('g_position_index', '(SELECT position FROM cgm_groups WHERE id = ga.group_id)')
    ).bind(activity.id)) : [];
    // §35 — per-class field visibility decides WHICH fields classmates may see
    // at all (privacy-first default: names only); the activity's contact
    // visibility then scopes those fields to the group or the class. Identity
    // fields (index number, gender) never reach classmates:
    // the index number is half of a sign-in credential.
    const classSettings = sanitizeClassSettings(JSON.parse(activity.class_settings || '{}'));
    const showPhone = classSettings.studentVisibleFields.includes('phone')
      && (config.contactVisibility === 'class' || (config.contactVisibility === 'group' && myAssignment[0]));
    const showEmail = classSettings.studentVisibleFields.includes('email')
      && (config.contactVisibility === 'class' || (config.contactVisibility === 'group' && myAssignment[0]));
    if (members.length && (showPhone || showEmail)) {
      const visibleScope: number[] = config.contactVisibility === 'class'
        ? members.map((row) => Number(row.student_id))
        : members.filter((row) => Number(row.group_id) === Number(myAssignment[0].group_id)).map((row) => Number(row.student_id));
      const contacts = visibleScope.length ? await asRows<{ id: number; phone: string | null; email: string | null }>(c.env.DB.prepare(
        `SELECT id, phone, email FROM cgm_students WHERE id IN (${visibleScope.map(() => '?').join(',')})`
      ).bind(...visibleScope)) : [];
      const byId = new Map(contacts.map((row) => [Number(row.id), row]));
      for (const row of members) {
        const contact = byId.get(Number(row.student_id));
        if (contact && Number(row.student_id) !== Number(student.id)) {
          if (showPhone && contact.phone) row.phone = contact.phone;
          if (showEmail && contact.email) row.email = contact.email;
        }
      }
    }

    const leadership = groupIds.length ? await asRows<any>(c.env.DB.prepare(
      `SELECT l.group_id, l.role, l.student_id, s.full_name, l.started_at
       FROM cgm_leadership_appointments l JOIN cgm_students s ON s.id = l.student_id
       WHERE l.activity_id = ? AND l.status = 'active'`
    ).bind(activity.id)) : [];

    const myElections = groupIds.length ? await asRows<any>(c.env.DB.prepare(
      `SELECT * FROM cgm_elections WHERE activity_id = ? AND status IN ('nominating','voting','closed')
       ${groupIds.length ? `AND group_id IN (${groupIds.map(() => '?').join(',')})` : ''}
       ORDER BY created_at DESC`
    ).bind(activity.id, ...groupIds)) : [];

    const electionIds = myElections.map((row) => Number(row.id));
    const candidates = electionIds.length ? await asRows<any>(c.env.DB.prepare(
      `SELECT c.id, c.election_id, c.student_id, s.full_name, c.statement, c.status
       FROM cgm_candidates c JOIN cgm_students s ON s.id = c.student_id
       WHERE c.election_id IN (${electionIds.map(() => '?').join(',')}) AND c.status = 'active' ORDER BY c.nominated_at`
    ).bind(...electionIds)) : [];

    const myVotes = electionIds.length ? await asRows<any>(c.env.DB.prepare(
      `SELECT election_id FROM cgm_election_participation WHERE election_id IN (${electionIds.map(() => '?').join(',')}) AND student_id = ?`
    ).bind(...electionIds, student.id)) : [];

    const whatsapp = myAssignment[0] && config.whatsappEnabled ? await asRows<any>(c.env.DB.prepare(
      `SELECT id, url FROM cgm_whatsapp_links WHERE group_id = ? AND status = 'active'`
    ).bind(Number(myAssignment[0].group_id))) : [];

    return c.json({
      success: true,
      data: {
        activity: {
          id: Number(activity.id), name: activity.name, type: activity.type, description: activity.description,
          status: activity.status, openedAt: activity.opened_at, publishedAt: activity.published_at,
          config: {
            method: config.method, capacity: config.capacity, selfDeadline: config.selfDeadline,
            contactVisibility: config.contactVisibility, whatsappEnabled: config.whatsappEnabled,
            announcementMode: config.announcementMode, attendanceEnabled: config.attendanceEnabled,
            leaderMethod: config.leaderMethod,
          },
        },
        class: { name: activity.class_name, code: activity.class_code },
        eligible,
        myAssignment: myAssignment[0] || null,
        // True only after PHANTOM approved a fresh choice for this student.
        rechooseApproved: Boolean(rechooseGrantId),
        waitlisted: Boolean(waitlisted[0]),
        groups: groups.map((row) => ({
          id: Number(row.id), name: row.name || `Group ${row.position}`, position: Number(row.position),
          capacity: row.capacity === null ? null : Number(row.capacity), size: Number(row.size),
          full: row.capacity !== null && Number(row.size) >= Number(row.capacity),
        })),
        members,
        leadership,
        elections: myElections.map((row) => ({
          id: Number(row.id), groupId: Number(row.group_id), title: row.title, role: row.role, status: row.status,
          anonymity: row.anonymity, visibility: row.visibility,
          nominationOpenAt: row.nomination_open_at, nominationCloseAt: row.nomination_close_at,
          votingOpenAt: row.voting_open_at, votingCloseAt: row.voting_close_at,
        })),
        candidates,
        myVotedElectionIds: myVotes.map((row) => Number(row.election_id)),
        whatsapp: whatsapp[0] ? { id: Number(whatsapp[0].id), url: whatsapp[0].url } : null,
      },
    });
  });

  /**
   * FORCE GET hook — shared by `assign` and `random-draw`.
   *
   * A student with a PHANTOM-approved designation still samples with the
   * activity's own method; the sample simply lands on the approved group. The
   * seat claim is the same guarded INSERT as every other assignment, so a
   * designation can never break capacity. Returns null when the student has no
   * live designation (callers then run the ordinary path untouched).
   */
  const placeByDesignation = async (c: any, activity: any, student: any, config: any) => {
    const separated = config?.genderRule === 'separate';
    const seat = await claimDesignatedSeat(c.env.DB, {
      activityId: Number(activity.id), studentId: Number(student.id),
      via: 'self', label: student.full_name,
      enforceGenderPools: separated, studentGender: student.gender,
    });
    if (!seat) return null;
    if (!seat.claimed) {
      // The seat could not be taken. If the reason is the gender-separated
      // policy (a member or reservation of another pool arrived in the
      // meantime), the designation is NOT applied: it stays active, the
      // student samples normally and the organizer is told. The gender rule is
      // never violated to honour a designation.
      if (separated && await groupHoldsOtherPool(c.env.DB, Number(activity.id), seat.designation.groupId, student.gender)) {
        await auditCgm(c.env.DB, {
          actorType: 'system', actorLabel: 'gender policy',
          action: 'cgm.force_get.apply_blocked', entityType: 'force_get_designation', entityId: seat.designation.id,
          activityId: Number(activity.id), classId: Number(activity.class_id),
          context: {
            studentId: Number(student.id), groupId: seat.designation.groupId,
            reason: 'gender_rule_separate', studentGender: String(student.gender || 'unknown'),
            requestId: seat.designation.requestId, version: seat.designation.version,
          },
        });
        return { ok: false as const, kind: 'gender' as const, error: '' };
      }
      return {
        ok: false as const,
        kind: 'capacity' as const,
        error: 'Your organizer-approved group has no free seat right now. Your approved placement is saved — try again in a moment or contact your organizer.',
      };
    }
    const groupRow = await asRows<any>(c.env.DB.prepare(
      'SELECT id, name, position FROM cgm_groups WHERE id = ?'
    ).bind(seat.designation.groupId));
    const groupName = groupRow[0]?.name || `Group ${groupRow[0]?.position}`;
    await c.env.DB.prepare(
      `INSERT INTO cgm_assignment_events (activity_id, student_id, to_group_id, action, actor_label, reason)
       VALUES (?, ?, ?, 'assigned', ?, 'force get designation')`
    ).bind(Number(activity.id), Number(student.id), seat.designation.groupId, student.full_name).run();
    await notifyStudent(c.env.DB, Number(student.id), 'groups', 'Placed in your approved group',
      `You joined ${groupName} in ${activity.name} — the group approved for you by PHANTOM.`);
    const leaders = await asRows<{ student_id: number }>(c.env.DB.prepare(
      `SELECT student_id FROM cgm_leadership_appointments WHERE group_id = ? AND status = 'active' AND role = 'leader'`
    ).bind(seat.designation.groupId));
    for (const leader of leaders) {
      if (Number(leader.student_id) !== Number(student.id)) {
        await notifyStudent(c.env.DB, Number(leader.student_id), 'groups', 'New group member',
          `${student.full_name} joined your group in ${activity.name}.`);
      }
    }
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: Number(student.id),
      action: 'cgm.force_get.applied', entityType: 'force_get_designation', entityId: seat.designation.id,
      activityId: Number(activity.id), classId: Number(activity.class_id),
      context: {
        groupId: seat.designation.groupId, assignmentId: seat.assignmentId,
        requestId: seat.designation.requestId, version: seat.designation.version,
        appliedExactlyOnce: seat.applied, via: 'sampling',
      },
    });
    return {
      ok: true as const, groupId: seat.designation.groupId, groupName,
      designationId: seat.designation.id, applied: seat.applied,
    };
  };

  app.post('/api/cgm/student/activities/:id/assign', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    if (!throttle(c, 30, 300)) return bad(c, 'Too many requests. Slow down and try again.', 429);
    const activityId = Number(c.req.param('id'));
    const context = await studentActivityContext(c, student, activityId);
    if (!context.ok) return bad(c, context.error, 404);
    const { activity } = context;
    const config = sanitizeActivityConfig(JSON.parse(activity.config_json || '{}'));
    if (!['open', 'published', 'active'].includes(activity.status)) return bad(c, 'This activity is not open for assignment.', 409);
    // A PHANTOM-approved re-choose re-opens the choice exactly as if the
    // student had never been placed: lock method and deadline no longer apply.
    const rechooseGrantId = await rechooseGrantFor(c.env.DB, activity.id, student.id);
    if (!rechooseGrantId) {
      if (config.method === 'automatic') return bad(c, 'Assignments for this activity are made by your organizer.', 409);
      if (config.method === 'random') return bad(c, 'This activity is set to RANDOM selection — tap the Random selection button and the system will pick your group.', 409);
      if (config.method === 'hybrid' && config.selfDeadline && new Date(config.selfDeadline).getTime() < Date.now()) {
        return bad(c, 'The self-assignment deadline for this activity has passed.', 409);
      }
    }
    if (!await isEligible(c.env.DB, activity.id, student.id, config.eligibility)) return bad(c, 'You are not eligible for this activity.', 403);
    // Gender-balanced sampling needs the student's gender. If the organizer
    // has not set one (default 'unknown'), the student must set it before
    // choosing a group — organizer-set values are never overwritten here.
    if (config.genderRule && config.genderRule !== 'none' && (student as any).gender === 'unknown') {
      return bad(c, 'This activity balances groups by gender. Set your gender in your class page first, then choose a group.', 428);
    }

    const existing = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT id FROM cgm_group_assignments WHERE activity_id = ? AND student_id = ? AND status = 'active'`
    ).bind(activity.id, student.id));
    if (existing[0]) return bad(c, 'You are already in a group for this activity.', 409);

    // FORCE GET — an approved designation decides the group, whatever the
    // client asked for. The student still goes through the normal method.
    const designated = await placeByDesignation(c, activity, student, config);
    if (designated && !designated.ok && designated.kind === 'capacity') return bad(c, designated.error, 409);
    if (designated?.ok) {
      await consumeRechooseGrant(c.env.DB, rechooseGrantId);
      return c.json({
        success: true,
        data: {
          groupId: designated.groupId, groupName: designated.groupName,
          designated: true,
          message: `You are in ${designated.groupName} — your organizer's approved placement for you.`,
        },
      });
    }

    const body = await readBody(c);
    const requestedGroupId = body.groupId ? Number(body.groupId) : null;

    const candidateGroups = await asRows<any>(c.env.DB.prepare(
      `SELECT g.id, g.capacity,
              (SELECT COUNT(*) FROM cgm_group_assignments ga WHERE ga.group_id = g.id AND ga.status = 'active') AS size
       FROM cgm_groups g WHERE g.activity_id = ? AND g.status = 'active' ${requestedGroupId ? 'AND g.id = ?' : ''}
       ORDER BY g.position`
    ).bind(...(requestedGroupId ? [activity.id, requestedGroupId] : [activity.id])));
    // Seats reserved by approved Force Get designations are NOT free seats for
    // anybody else — they are subtracted here and again inside the INSERT.
    const reservedSeats = await reservedSeatsFor(c.env.DB, Number(activity.id));

    // genderRule = 'separate': a student may only join an EMPTY group or one
    // that already holds their own pool. This is the same rule the guarded
    // INSERT enforces, surfaced here so the student gets a clear answer.
    const separated = config.genderRule === 'separate';
    const pools = separated ? await groupGenderPools(c.env.DB, Number(activity.id)) : new Map<number, string>();
    const myGender = separated
      ? (await studentGenders(c.env.DB, Number(activity.id), [Number(student.id)])).get(Number(student.id)) || 'unknown'
      : undefined;
    const poolBlocks = (groupId: number) => {
      if (!separated) return false;
      const pool = pools.get(groupId);
      return Boolean(pool) && (pool === 'mixed' || pool !== myGender);
    };

    // Load-balance: the server chooses the emptiest eligible group unless the
    // student explicitly asked for one that still has room.
    const open = candidateGroups
      .filter((group) => group.capacity === null
        || Number(group.size) + (reservedSeats.get(Number(group.id)) || 0) < Number(group.capacity))
      .filter((group) => !poolBlocks(Number(group.id)))
      .sort((a, b) => Number(a.size) - Number(b.size));
    let target = requestedGroupId ? open[0] : open[0] || null;
    if (!target) {
      if (separated) {
        const anySeat = candidateGroups.some((group) => group.capacity === null
          || Number(group.size) + (reservedSeats.get(Number(group.id)) || 0) < Number(group.capacity));
        if (anySeat) {
          return bad(c, 'This activity keeps gender pools separate: the groups with free seats already hold a different one. Ask your organizer to add a group or reshuffle.', 409);
        }
      }
      if (config.overflow === 'waitlist') {
        await c.env.DB.prepare(
          `INSERT OR IGNORE INTO cgm_activity_waitlist (activity_id, student_id) VALUES (?, ?)`
        ).bind(activity.id, student.id).run();
        await notifyStudent(c.env.DB, student.id, 'groups', 'Added to the waiting list',
          `All groups in ${activity.name} are full. You are on the waiting list and will be placed when a seat opens.`);
        return c.json({ success: true, data: { waitlisted: true, message: 'All groups are full. You have been added to the waiting list.' } });
      }
      return bad(c, 'Every group is full.', 409);
    }

    // §37 — the seat is claimed by one atomic statement that re-checks capacity
    // and "not already assigned" inside the INSERT, so concurrent students can
    // never both squeeze into the last seat.
    let placed = await insertAssignmentRespectingDesignations(c.env.DB, {
      activityId: Number(activity.id), groupId: Number(target.id), studentId: student.id,
      via: 'self', label: student.full_name,
      enforceGenderPools: separated, studentGender: myGender,
    });
    if (!placed) {
      // Lost the race for that seat. If the student slipped in through another
      // request, say so; otherwise re-balance once before giving up.
      const nowAssigned = await asRows<{ id: number }>(c.env.DB.prepare(
        `SELECT id FROM cgm_group_assignments WHERE activity_id = ? AND student_id = ? AND status = 'active'`
      ).bind(activity.id, student.id));
      if (nowAssigned[0]) return bad(c, 'You are already in a group for this activity.', 409);
      const retryGroups = await asRows<any>(c.env.DB.prepare(
        `SELECT g.id, g.capacity,
                (SELECT COUNT(*) FROM cgm_group_assignments ga WHERE ga.group_id = g.id AND ga.status = 'active') AS size
         FROM cgm_groups g WHERE g.activity_id = ? AND g.status = 'active'
         ORDER BY (SELECT COUNT(*) FROM cgm_group_assignments ga WHERE ga.group_id = g.id AND ga.status = 'active'), g.position`
      ).bind(activity.id));
      const retryReserved = await reservedSeatsFor(c.env.DB, Number(activity.id));
      const retryPools = separated ? await groupGenderPools(c.env.DB, Number(activity.id)) : pools;
      const retryTarget = retryGroups.find((group) => (group.capacity === null
        || Number(group.size) + (retryReserved.get(Number(group.id)) || 0) < Number(group.capacity))
        && (!separated || !retryPools.get(Number(group.id))
          || (retryPools.get(Number(group.id)) !== 'mixed' && retryPools.get(Number(group.id)) === myGender)));
      if (retryTarget && !requestedGroupId) {
        placed = await insertAssignmentRespectingDesignations(c.env.DB, {
          activityId: Number(activity.id), groupId: Number(retryTarget.id), studentId: student.id,
          via: 'self', label: student.full_name,
          enforceGenderPools: separated, studentGender: myGender,
        });
        target = retryTarget;
      }
      if (!placed) {
        if (config.overflow === 'waitlist') {
          await c.env.DB.prepare(
            `INSERT OR IGNORE INTO cgm_activity_waitlist (activity_id, student_id) VALUES (?, ?)`
          ).bind(activity.id, student.id).run();
          await notifyStudent(c.env.DB, student.id, 'groups', 'Added to the waiting list',
            `All groups in ${activity.name} are full. You are on the waiting list and will be placed when a seat opens.`);
          return c.json({ success: true, data: { waitlisted: true, message: 'All groups are full. You have been added to the waiting list.' } });
        }
        return bad(c, 'That group just filled up. Pick another group or ask your organizer.', 409);
      }
    }
    await c.env.DB.prepare(
      `INSERT INTO cgm_assignment_events (activity_id, student_id, to_group_id, action, actor_label, reason)
       VALUES (?, ?, ?, 'assigned', ?, 'self-assignment')`
    ).bind(activity.id, student.id, Number(target.id), student.full_name).run();

    const groupRow = await asRows<{ name: string; position: number }>(c.env.DB.prepare(
      'SELECT name, position FROM cgm_groups WHERE id = ?'
    ).bind(Number(target.id)));
    const groupLabel = groupRow[0]?.name || `Group ${groupRow[0]?.position}`;
    await notifyStudent(c.env.DB, student.id, 'groups', 'Group assignment confirmed', `You joined ${groupLabel} in ${activity.name}.`);

    const leaders = await asRows<{ student_id: number }>(c.env.DB.prepare(
      `SELECT student_id FROM cgm_leadership_appointments WHERE group_id = ? AND status = 'active' AND role = 'leader'`
    ).bind(Number(target.id)));
    for (const leader of leaders) {
      if (Number(leader.student_id) !== student.id) {
        await notifyStudent(c.env.DB, Number(leader.student_id), 'groups', 'New group member',
          `${student.full_name} joined your group in ${activity.name}.`);
      }
    }

    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: rechooseGrantId ? 'cgm.assignment.rechosen' : 'cgm.assignment.self',
      entityType: 'activity', entityId: activity.id, activityId: activity.id,
      classId: Number(activity.class_id), context: { groupId: Number(target.id), rechoose: Boolean(rechooseGrantId) },
    });
    await consumeRechooseGrant(c.env.DB, rechooseGrantId);

    return c.json({ success: true, data: { groupId: Number(target.id), groupName: groupLabel } });
  });

  /**
   * Random draw: the student taps one button and the SERVER chooses their
   * group with cryptographically secure, exactly-equal probability among the
   * groups that still have room (never modulo bias). The result is computed
   * and PERSISTED here — before any client animation plays — through the
   * same guarded atomic INSERT as every other assignment. The reveal screen
   * is pure theatre over an already-final answer.
   */
  app.post('/api/cgm/student/activities/:id/random-draw', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    if (!throttle(c, 30, 300)) return bad(c, 'Too many requests. Slow down and try again.', 429);
    const activityId = Number(c.req.param('id'));
    const context = await studentActivityContext(c, student, activityId);
    if (!context.ok) return bad(c, context.error, 404);
    const { activity } = context;
    const config = sanitizeActivityConfig(JSON.parse(activity.config_json || '{}'));
    if (!['open', 'published', 'active'].includes(activity.status)) return bad(c, 'This activity is not open for assignment.', 409);
    const rechooseGrantId = await rechooseGrantFor(c.env.DB, activity.id, student.id);
    if (!rechooseGrantId) {
      if (config.method === 'automatic') return bad(c, 'Assignments for this activity are made by your organizer.', 409);
      if (config.method === 'hybrid' && config.selfDeadline && new Date(config.selfDeadline).getTime() < Date.now()) {
        return bad(c, 'The self-assignment deadline for this activity has passed.', 409);
      }
    }
    if (!await isEligible(c.env.DB, activity.id, student.id, config.eligibility)) return bad(c, 'You are not eligible for this activity.', 403);
    if (config.genderRule && config.genderRule !== 'none' && (student as any).gender === 'unknown') {
      return bad(c, 'This activity balances groups by gender. Set your gender in your class page first, then take your draw.', 428);
    }

    const existing = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT id FROM cgm_group_assignments WHERE activity_id = ? AND student_id = ? AND status = 'active'`
    ).bind(activity.id, student.id));
    if (existing[0]) return bad(c, 'You are already in a group for this activity.', 409);

    // FORCE GET — the draw happens, but a live designation wins the outcome.
    const designated = await placeByDesignation(c, activity, student, config);
    if (designated && !designated.ok && designated.kind === 'capacity') return bad(c, designated.error, 409);
    if (designated?.ok) {
      await consumeRechooseGrant(c.env.DB, rechooseGrantId);
      return c.json({
        success: true,
        data: {
          groupId: designated.groupId, groupName: designated.groupName,
          draw: true, designated: true,
          message: `Your draw placed you in ${designated.groupName}.`,
        },
      });
    }

    const separated = config.genderRule === 'separate';
    const myGender = separated
      ? (await studentGenders(c.env.DB, Number(activity.id), [Number(student.id)])).get(Number(student.id)) || 'unknown'
      : undefined;

    const openGroups = async () => {
      const rows = await asRows<any>(c.env.DB.prepare(
        `SELECT g.id, g.name, g.position, g.capacity,
                (SELECT COUNT(*) FROM cgm_group_assignments ga WHERE ga.group_id = g.id AND ga.status = 'active') AS size
         FROM cgm_groups g WHERE g.activity_id = ? AND g.status = 'active'
         ORDER BY g.position`
      ).bind(activity.id));
      // Approved designations reserve their seats: a group is only a candidate
      // for somebody else while free capacity remains beyond those reservations.
      const reservedSeats = await reservedSeatsFor(c.env.DB, Number(activity.id));
      // genderRule = 'separate': the draw only ever picks a group the student's
      // own pool may join (empty, or already that pool).
      const drawPools = separated ? await groupGenderPools(c.env.DB, Number(activity.id)) : new Map<number, string>();
      return rows.filter((group) => (group.capacity === null
        || Number(group.size) + (reservedSeats.get(Number(group.id)) || 0) < Number(group.capacity))
        && (!separated || !drawPools.get(Number(group.id))
          || (drawPools.get(Number(group.id)) !== 'mixed' && drawPools.get(Number(group.id)) === myGender)));
    };

    // Exactly-equal chance for every eligible group, then the guarded atomic
    // seat claim (capacity races lose and re-draw once among what remains).
    let candidates = await openGroups();
    if (!candidates.length) {
      if (config.overflow === 'waitlist') {
        await c.env.DB.prepare(
          `INSERT OR IGNORE INTO cgm_activity_waitlist (activity_id, student_id) VALUES (?, ?)`
        ).bind(activity.id, student.id).run();
        await notifyStudent(c.env.DB, student.id, 'groups', 'Added to the waiting list',
          `All groups in ${activity.name} are full. You are on the waiting list and will be placed when a seat opens.`);
        return c.json({ success: true, data: { waitlisted: true, message: 'All groups are full. You have been added to the waiting list.' } });
      }
      return bad(c, 'Every group is full.', 409);
    }
    let winner = candidates[secureUniformIndex(candidates.length)];
    // `assigned_via` is CHECK-constrained to the legacy set; the draw marks
    // itself through the history reason ("random draw") and the dedicated
    // audit action below instead of a new enum value (no table rebuild).
    let placed = await insertAssignmentRespectingDesignations(c.env.DB, {
      activityId: Number(activity.id), groupId: Number(winner.id), studentId: student.id,
      via: 'self', label: student.full_name,
      enforceGenderPools: separated, studentGender: myGender,
    });
    if (!placed) {
      const nowAssigned = await asRows<{ id: number }>(c.env.DB.prepare(
        `SELECT id FROM cgm_group_assignments WHERE activity_id = ? AND student_id = ? AND status = 'active'`
      ).bind(activity.id, student.id));
      if (nowAssigned[0]) return bad(c, 'You are already in a group for this activity.', 409);
      candidates = await openGroups();
      if (candidates.length) {
        winner = candidates[secureUniformIndex(candidates.length)];
        placed = await insertAssignmentRespectingDesignations(c.env.DB, {
          activityId: Number(activity.id), groupId: Number(winner.id), studentId: student.id,
          via: 'self', label: student.full_name,
          enforceGenderPools: separated, studentGender: myGender,
        });
      }
      if (!placed) {
        if (config.overflow === 'waitlist') {
          await c.env.DB.prepare(
            `INSERT OR IGNORE INTO cgm_activity_waitlist (activity_id, student_id) VALUES (?, ?)`
          ).bind(activity.id, student.id).run();
          await notifyStudent(c.env.DB, student.id, 'groups', 'Added to the waiting list',
            `All groups in ${activity.name} are full. You are on the waiting list and will be placed when a seat opens.`);
          return c.json({ success: true, data: { waitlisted: true, message: 'All groups are full. You have been added to the waiting list.' } });
        }
        return bad(c, 'That seat just filled up. Take another draw in a moment.', 409);
      }
    }

    await c.env.DB.prepare(
      `INSERT INTO cgm_assignment_events (activity_id, student_id, to_group_id, action, actor_label, reason)
       VALUES (?, ?, ?, 'assigned', ?, 'random draw')`
    ).bind(activity.id, student.id, Number(winner.id), student.full_name).run();

    const groupLabel = winner.name || `Group ${winner.position}`;
    await notifyStudent(c.env.DB, student.id, 'groups', 'Your group was drawn',
      `The random draw placed you in ${groupLabel} for ${activity.name}.`);
    const leaders = await asRows<{ student_id: number }>(c.env.DB.prepare(
      `SELECT student_id FROM cgm_leadership_appointments WHERE group_id = ? AND status = 'active' AND role = 'leader'`
    ).bind(Number(winner.id)));
    for (const leader of leaders) {
      if (Number(leader.student_id) !== student.id) {
        await notifyStudent(c.env.DB, Number(leader.student_id), 'groups', 'New group member',
          `${student.full_name} was drawn into your group in ${activity.name}.`);
      }
    }
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.assignment.random_draw', entityType: 'activity', entityId: activity.id, activityId: activity.id,
      classId: Number(activity.class_id), context: { groupId: Number(winner.id), method: 'secure_uniform', rechoose: Boolean(rechooseGrantId) },
    });
    await consumeRechooseGrant(c.env.DB, rechooseGrantId);

    return c.json({ success: true, data: { groupId: Number(winner.id), groupName: groupLabel, draw: true } });
  });

  app.post('/api/cgm/student/activities/:id/contest', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const activityId = Number(c.req.param('id'));
    const context = await studentActivityContext(c, student, activityId);
    if (!context.ok) return bad(c, context.error, 404);
    const { activity } = context;
    const body = await readBody(c);
    const statement = cleanOrNull(body.statement, 500);
    const myAssignment = await asRows<{ group_id: number }>(c.env.DB.prepare(
      `SELECT group_id FROM cgm_group_assignments WHERE activity_id = ? AND student_id = ? AND status = 'active'`
    ).bind(activityId, student.id));
    if (!myAssignment[0]) return bad(c, 'Join a group before contesting for group leader.', 409);
    const groupId = Number(myAssignment[0].group_id);

    const now = new Date();
    const elections = await asRows<any>(c.env.DB.prepare(
      `SELECT * FROM cgm_elections WHERE activity_id = ? AND group_id = ? AND status = 'nominating' AND role = 'leader'
       ORDER BY created_at DESC`
    ).bind(activityId, groupId));
    let election = elections[0];
    if (election && election.nomination_open_at && new Date(String(election.nomination_open_at).replace(' ', 'T')) > now) {
      election = null;
    }
    if (election && election.nomination_close_at && new Date(String(election.nomination_close_at).replace(' ', 'T')) < now) {
      election = null;
    }
    if (!election) return bad(c, 'There is no open nomination window for your group right now.', 409);
    // Enforce nominator eligibility: if custom, only listed members may stand
    try {
      const mode = String((election as any).eligible_mode || 'all');
      const idsRaw = (election as any).eligible_student_ids;
      if (mode === 'custom' && idsRaw) {
        const allowed: number[] = JSON.parse(String(idsRaw));
        if (Array.isArray(allowed) && !allowed.map(Number).includes(Number(student.id))) {
          return bad(c, 'You are not eligible to stand as a candidate in this election.', 403);
        }
      }
    } catch {}

    const already = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT id FROM cgm_candidates WHERE election_id = ? AND student_id = ?`
    ).bind(election.id, student.id));
    if (already[0]) {
      await c.env.DB.prepare(
        `UPDATE cgm_candidates SET status = 'active', withdrawn_at = NULL, statement = COALESCE(?, statement) WHERE id = ?`
      ).bind(statement, Number(already[0].id)).run();
      return c.json({ success: true, data: { candidateId: Number(already[0].id), message: 'Your candidacy is active.' } });
    }
    const result = await c.env.DB.prepare(
      `INSERT INTO cgm_candidates (election_id, student_id, statement) VALUES (?, ?, ?)`
    ).bind(election.id, student.id, statement).run();
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.candidate.nominated', entityType: 'election', entityId: election.id,
      activityId, classId: Number(activity.class_id), context: { groupId },
    });
    return c.json({ success: true, data: { candidateId: Number(result.meta.last_row_id), message: 'You are contesting for group leader.' } });
  });

  app.post('/api/cgm/student/candidates/:id/withdraw', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const candidateId = Number(c.req.param('id'));
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT c.*, e.status AS election_status, e.nomination_close_at FROM cgm_candidates c
       JOIN cgm_elections e ON e.id = c.election_id WHERE c.id = ? AND c.student_id = ?`
    ).bind(candidateId, student.id));
    const candidate = rows[0];
    if (!candidate) return bad(c, 'Candidacy not found.', 404);
    if (candidate.election_status !== 'nominating') return bad(c, 'The nomination window has closed.', 409);
    if (candidate.nomination_close_at && new Date(String(candidate.nomination_close_at).replace(' ', 'T')).getTime() < Date.now()) {
      return bad(c, 'The withdrawal deadline has passed.', 409);
    }
    await c.env.DB.prepare(
      `UPDATE cgm_candidates SET status = 'withdrawn', withdrawn_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).bind(candidateId).run();
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.candidate.withdrawn', entityType: 'election', entityId: candidate.election_id,
    });
    return c.json({ success: true });
  });

  // Every election across the student's classes and groups — the "My
  // Elections" view and the target of the organizer's voting link.
  app.get('/api/cgm/student/elections', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const memberships = await asRows<{ class_id: number; code: string; name: string }>(c.env.DB.prepare(
      `SELECT m.class_id, cl.code, cl.name FROM cgm_class_members m
       JOIN cgm_classes cl ON cl.id = m.class_id
       WHERE m.student_id = ? AND m.status = 'active' AND cl.status = 'active'`
    ).bind(student.id));
    if (!memberships.length) return c.json({ success: true, data: [] });
    const classIds = memberships.map((row) => Number(row.class_id));
    const elections = await asRows<any>(c.env.DB.prepare(
      `SELECT e.id, e.activity_id, e.group_id, e.title, e.role, e.status, e.anonymity, e.visibility,
              a.name AS activity_name, a.class_id
       FROM cgm_elections e
       JOIN cgm_activities a ON a.id = e.activity_id
       WHERE a.class_id IN (${classIds.map(() => '?').join(',')})
         AND e.status IN ('nominating','voting','closed')
         AND (e.visibility != 'group' OR e.group_id IN (
           SELECT ga.group_id FROM cgm_group_assignments ga
           WHERE ga.student_id = ? AND ga.activity_id = e.activity_id AND ga.status = 'active'
         ))
       ORDER BY CASE e.status WHEN 'voting' THEN 0 WHEN 'nominating' THEN 1 ELSE 2 END, e.created_at DESC
       LIMIT 100`
    ).bind(...classIds, student.id));
    const electionIds = elections.map((row) => Number(row.id));
    const participation = electionIds.length ? await asRows<{ election_id: number }>(c.env.DB.prepare(
      `SELECT election_id FROM cgm_election_participation
       WHERE student_id = ? AND election_id IN (${electionIds.map(() => '?').join(',')})`
    ).bind(student.id, ...electionIds)) : [];
    const votedIds = new Set(participation.map((row) => Number(row.election_id)));
    const classByid = new Map(memberships.map((row) => [Number(row.class_id), row]));
    return c.json({
      success: true,
      data: elections.map((row) => ({
        id: Number(row.id), activityId: Number(row.activity_id), groupId: Number(row.group_id),
        title: row.title, role: row.role, status: row.status, anonymity: row.anonymity,
        visibility: row.visibility, activityName: row.activity_name,
        className: classByid.get(Number(row.class_id))?.name || '', classCode: classByid.get(Number(row.class_id))?.code || '',
        voted: votedIds.has(Number(row.id)),
      })),
    });
  });

  app.get('/api/cgm/student/elections/:id', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const electionId = Number(c.req.param('id'));
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT e.*, a.class_id FROM cgm_elections e JOIN cgm_activities a ON a.id = e.activity_id WHERE e.id = ?`
    ).bind(electionId));
    const election = rows[0];
    if (!election) return bad(c, 'Election not found.', 404);
    const membership = await activeMembership(c, student.id, Number(election.class_id));
    if (!membership) return bad(c, 'You are not a member of this class.', 403);
    const inGroup = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT ga.id FROM cgm_group_assignments ga WHERE ga.activity_id = ? AND ga.student_id = ? AND ga.group_id = ? AND ga.status = 'active'`
    ).bind(election.activity_id, student.id, election.group_id));
    const visibility = String(election.visibility);
    const groupScoped = visibility === 'group';
    if (groupScoped && !inGroup[0]) return bad(c, 'This election is visible to its group only.', 403);

    const candidates = await asRows<any>(c.env.DB.prepare(
      `SELECT c.id, s.full_name, s.index_number, c.statement, c.status, c.nominated_at
       FROM cgm_candidates c JOIN cgm_students s ON s.id = c.student_id
       WHERE c.election_id = ? AND c.status = 'active' ORDER BY s.full_name`
    ).bind(electionId));
    const participation = await asRows<{ id: number }>(c.env.DB.prepare(
      'SELECT id FROM cgm_election_participation WHERE election_id = ? AND student_id = ?'
    ).bind(electionId, student.id));

    let results = null;
    if (election.status === 'closed' && (visibility !== 'private' || inGroup[0])) {
      const tally = await asRows<any>(c.env.DB.prepare(
        `SELECT candidate_id, COUNT(*) AS votes FROM cgm_election_ballots WHERE election_id = ? GROUP BY candidate_id`
      ).bind(electionId));
      results = { tally, candidates: candidates.map((row) => ({ id: Number(row.id), fullName: String(row.full_name || 'Candidate') })) };
    }

    return c.json({
      success: true,
      data: {
        election: {
          id: electionId, groupId: Number(election.group_id), title: election.title, role: election.role,
          status: election.status, anonymity: election.anonymity, visibility: election.visibility,
          allowVoteChange: Number(election.allow_vote_change) === 1,
          nominationOpenAt: election.nomination_open_at, nominationCloseAt: election.nomination_close_at,
          votingOpenAt: election.voting_open_at, votingCloseAt: election.voting_close_at,
        },
        // The ballot names every candidate with BOTH shapes: the row as stored
        // (`full_name`) and the camelCase the client renders (`fullName`).
        // A ballot that shows thirteen blank rows is not a ballot.
        candidates: candidates.map((row) => ({
          id: Number(row.id),
          studentId: null,
          fullName: String(row.full_name || 'Candidate'),
          full_name: String(row.full_name || 'Candidate'),
          indexNumber: row.index_number ? String(row.index_number) : null,
          index_number: row.index_number ? String(row.index_number) : null,
          statement: row.statement || null,
          status: row.status,
          nominatedAt: row.nominated_at || null,
        })),
        voted: Boolean(participation[0]),
        canVote: Boolean(inGroup[0]) && election.status === 'voting',
        activityId: Number(election.activity_id),
        canContest: Boolean(inGroup[0]) && election.status === 'nominating'
          && (!election.nomination_open_at || new Date(String(election.nomination_open_at).replace(' ', 'T')).getTime() <= Date.now())
          && (!election.nomination_close_at || new Date(String(election.nomination_close_at).replace(' ', 'T')).getTime() >= Date.now()),
        results,
      },
    });
  });

  app.post('/api/cgm/student/elections/:id/vote', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    if (!throttle(c, 20, 300)) return bad(c, 'Too many vote attempts. Try again shortly.', 429);
    const electionId = Number(c.req.param('id'));
    const body = await readBody(c);
    const candidateId = Number(body.candidateId);
    if (!candidateId) return bad(c, 'Choose a candidate to vote for.');

    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT * FROM cgm_elections WHERE id = ?`
    ).bind(electionId));
    const election = rows[0];
    if (!election) return bad(c, 'Election not found.', 404);
    if (election.status !== 'voting') return bad(c, 'Voting is not open for this election.', 409);
    const now = Date.now();
    if (election.voting_open_at && new Date(String(election.voting_open_at).replace(' ', 'T')).getTime() > now) {
      return bad(c, 'Voting has not opened yet.', 409);
    }
    if (election.voting_close_at && new Date(String(election.voting_close_at).replace(' ', 'T')).getTime() < now) {
      return bad(c, 'Voting has closed.', 409);
    }

    // Eligibility: the voter must be an active member of THIS group.
    const inGroup = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT ga.id FROM cgm_group_assignments ga WHERE ga.activity_id = ? AND ga.student_id = ? AND ga.group_id = ? AND ga.status = 'active'`
    ).bind(election.activity_id, student.id, election.group_id));
    if (!inGroup[0]) return bad(c, 'Only members of this group can vote in its election.', 403);

    const candidate = await asRows<any>(c.env.DB.prepare(
      `SELECT id FROM cgm_candidates WHERE id = ? AND election_id = ? AND status = 'active'`
    ).bind(candidateId, electionId));
    if (!candidate[0]) return bad(c, 'That candidate is not on the ballot.', 400);

    const participation = await asRows<any>(c.env.DB.prepare(
      'SELECT id, change_count FROM cgm_election_participation WHERE election_id = ? AND student_id = ?'
    ).bind(electionId, student.id));
    const allowChange = Number(election.allow_vote_change) === 1;
    if (participation[0] && !allowChange) return bad(c, 'You have already voted in this election.', 409);

    const salt = String(election.salt || '');
    const pseudonym = String(election.anonymity) === 'anonymous'
      ? (await sha256Hex(`cgm-ballot:${salt}:${electionId}:${student.id}`)).slice(0, 40)
      : null;

    if (participation[0] && allowChange) {
      await c.env.DB.prepare(
        `UPDATE cgm_election_ballots SET candidate_id = ?, updated_at = CURRENT_TIMESTAMP
         WHERE election_id = ? AND (voter_pseudonym = ? OR voter_student_id = ?)`
      ).bind(candidateId, electionId, pseudonym, pseudonym ? null : student.id).run();
      await c.env.DB.prepare(
        `UPDATE cgm_election_participation SET last_vote_at = CURRENT_TIMESTAMP, change_count = change_count + 1 WHERE id = ?`
      ).bind(Number(participation[0].id)).run();
      return c.json({ success: true, data: { message: 'Your vote was updated. Only your latest vote counts.' } });
    }

    // §37 — the participation row is claimed atomically: the unique index on
    // (election, voter) settles a simultaneous double vote, and the loser gets
    // a clean 409 instead of a raw constraint error. Participation and ballot
    // commit together, so a voter can never be locked out ballot-less and a
    // ballot can never exist without its voter ledger row.
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT INTO cgm_election_participation (election_id, student_id) VALUES (?, ?)`
        ).bind(electionId, student.id),
        c.env.DB.prepare(
          `INSERT INTO cgm_election_ballots (election_id, candidate_id, voter_pseudonym, voter_student_id)
           VALUES (?, ?, ?, ?)`
        ).bind(electionId, candidateId, pseudonym, pseudonym ? null : student.id),
      ]);
    } catch (error) {
      if (String((error as any)?.errcode || '') === '2067' || /UNIQUE/i.test(String((error as any)?.message || error))) {
        return bad(c, 'You have already voted in this election.', 409);
      }
      throw error;
    }

    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.election.vote', entityType: 'election', entityId: electionId,
      activityId: Number(election.activity_id), classId: Number(election.class_id) || null,
      context: { anonymous: String(election.anonymity) === 'anonymous' },
    });
    return c.json({ success: true, data: { message: 'Your vote was recorded.' } });
  });

  // -------------------------------------------------------------------------
  // Move requests, attendance, calendar, notifications, profile
  // -------------------------------------------------------------------------
  app.post('/api/cgm/student/groups/:id/request-move', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const groupId = Number(c.req.param('id'));
    const body = await readBody(c);
    const toGroupId = Number(body.toGroupId);
    const reason = cleanOrNull(body.reason, 500);
    if (!toGroupId) return bad(c, 'Choose the group you want to move to.');

    const mine = await asRows<any>(c.env.DB.prepare(
      `SELECT ga.*, a.status AS activity_status FROM cgm_group_assignments ga
       JOIN cgm_activities a ON a.id = ga.activity_id
       WHERE ga.group_id = ? AND ga.student_id = ? AND ga.status = 'active'`
    ).bind(groupId, student.id));
    if (!mine[0]) return bad(c, 'You are not a member of this group.', 403);
    if (!['open', 'published', 'active'].includes(mine[0].activity_status)) return bad(c, 'This activity no longer accepts group changes.', 409);
    const destination = await asRows<any>(c.env.DB.prepare(
      `SELECT g.id, g.capacity, g.activity_id,
              (SELECT COUNT(*) FROM cgm_group_assignments ga WHERE ga.group_id = g.id AND ga.status = 'active') AS size
       FROM cgm_groups g WHERE g.id = ? AND g.activity_id = ?`
    ).bind(toGroupId, Number(mine[0].activity_id)));
    if (!destination[0]) return bad(c, 'That group is not part of this activity.', 400);
    if (Number(destination[0].id) === groupId) return bad(c, 'You are already in that group.', 400);
    if (destination[0].capacity !== null && Number(destination[0].size) >= Number(destination[0].capacity)) {
      return bad(c, 'That group is full.', 409);
    }
    const pending = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT id FROM cgm_group_change_requests WHERE activity_id = ? AND student_id = ? AND status = 'pending'`
    ).bind(Number(mine[0].activity_id), student.id));
    if (pending[0]) return bad(c, 'You already have a pending group change request.', 409);

    await c.env.DB.prepare(
      `INSERT INTO cgm_group_change_requests (activity_id, student_id, from_group_id, to_group_id, reason)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(Number(mine[0].activity_id), student.id, groupId, toGroupId, reason).run();
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.group_move.requested', entityType: 'activity', entityId: Number(mine[0].activity_id),
      activityId: Number(mine[0].activity_id), context: { from: groupId, to: toGroupId },
    });
    return c.json({ success: true, data: { message: 'Your group change request was sent to your organizer.' } });
  });

  app.get('/api/cgm/student/attendance', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT r.id, r.status, r.note, r.recorded_at, r.corrected_at, sess.title, sess.session_date,
              a.name AS activity_name, cl.name AS class_name
       FROM cgm_attendance_records r
       JOIN cgm_attendance_sessions sess ON sess.id = r.session_id
       JOIN cgm_activities a ON a.id = sess.activity_id
       JOIN cgm_classes cl ON cl.id = a.class_id
       WHERE r.student_id = ? AND a.scope_kind = 'class' ORDER BY sess.session_date DESC, r.id DESC LIMIT 200`
    ).bind(student.id));
    return c.json({ success: true, data: rows });
  });

  app.get('/api/cgm/student/calendar', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const events: any[] = [];
    const classes = await asRows<any>(c.env.DB.prepare(
      `SELECT cl.id, cl.name FROM cgm_class_members m JOIN cgm_classes cl ON cl.id = m.class_id
       WHERE m.student_id = ? AND m.status = 'active'`
    ).bind(student.id));
    const classIds = classes.map((row) => Number(row.id));
    if (!classIds.length) return c.json({ success: true, data: [] });

    const activities = await asRows<any>(c.env.DB.prepare(
      `SELECT a.id, a.name, a.status, a.config_json, a.opened_at, a.published_at, a.completed_at, a.class_id
       FROM cgm_activities a WHERE a.class_id IN (${classIds.map(() => '?').join(',')})
         AND a.status IN ('open','published','active','completed')`
    ).bind(...classIds));
    for (const activity of activities) {
      const config = sanitizeActivityConfig(JSON.parse(activity.config_json || '{}'));
      const base = { classId: Number(activity.class_id), type: 'activity', activityId: Number(activity.id) };
      if (activity.opened_at) events.push({ ...base, kind: 'activity_open', title: `${activity.name} opened`, at: activity.opened_at });
      if (config.assignmentDeadline) events.push({ ...base, kind: 'deadline', title: `${activity.name} assignment deadline`, at: config.assignmentDeadline });
      if (config.selfDeadline) events.push({ ...base, kind: 'self_deadline', title: `${activity.name} self-assignment deadline`, at: config.selfDeadline });
      const activityConfig = (() => { try { return JSON.parse(activity.config_json || '{}'); } catch { return {}; } })();
      if (activityConfig.selfDeadline) events.push({ ...base, kind: 'deadline', title: `${activity.name} — self-assignment deadline`, at: activityConfig.selfDeadline });
    }
    const elections = await asRows<any>(c.env.DB.prepare(
      `SELECT e.id, e.title, e.voting_open_at, e.voting_close_at, e.activity_id, a.class_id
       FROM cgm_elections e JOIN cgm_activities a ON a.id = e.activity_id
       WHERE a.class_id IN (${classIds.map(() => '?').join(',')}) AND e.status IN ('nominating','voting')`
    ).bind(...classIds));
    for (const election of elections) {
      const base = { classId: Number(election.class_id), type: 'election', activityId: Number(election.activity_id), electionId: Number(election.id) };
      if (election.voting_open_at) events.push({ ...base, kind: 'election_open', title: `Voting opens — ${election.title}`, at: election.voting_open_at });
      if (election.voting_close_at) events.push({ ...base, kind: 'election_close', title: `Voting closes — ${election.title}`, at: election.voting_close_at });
    }
    // Group meetings booked by a group's own leader (or organizer) belong on the
    // calendar of every member of that group — that is the promise the leader
    // console makes when it books one.
    await ensureLeaderSchema(c.env.DB);
    const meetings = await asRows<any>(c.env.DB.prepare(
      `SELECT m.id, m.title, m.starts_at, m.location, m.activity_id, m.class_id, m.group_id,
              COALESCE(g.name, 'Group ' || g.position) AS group_name
       FROM cgm_group_meetings m
       JOIN cgm_groups g ON g.id = m.group_id
       JOIN cgm_group_assignments ga ON ga.group_id = m.group_id AND ga.student_id = ? AND ga.status = 'active'
       WHERE m.class_id IN (${classIds.map(() => '?').join(',')}) AND m.status = 'scheduled'`
    ).bind(student.id, ...classIds));
    for (const meeting of meetings) {
      events.push({
        classId: Number(meeting.class_id), type: 'meeting', activityId: Number(meeting.activity_id),
        meetingId: Number(meeting.id), groupId: Number(meeting.group_id), kind: 'group_meeting',
        title: `${meeting.group_name}: ${meeting.title}`, at: meeting.starts_at,
        location: meeting.location || null,
      });
    }
    const sessions = await asRows<any>(c.env.DB.prepare(
      `SELECT sess.id, sess.title, sess.session_date, sess.activity_id, a.class_id
       FROM cgm_attendance_sessions sess JOIN cgm_activities a ON a.id = sess.activity_id
       WHERE a.class_id IN (${classIds.map(() => '?').join(',')}) AND a.scope_kind = 'class' AND sess.status = 'open'`
    ).bind(...classIds));
    for (const session of sessions) {
      events.push({
        classId: Number(session.class_id), type: 'attendance', activityId: Number(session.activity_id),
        attendanceSessionId: Number(session.id), kind: 'attendance_session',
        title: `Attendance — ${session.title}`, at: `${session.session_date} 00:00:00`,
      });
    }
    events.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return c.json({ success: true, data: events });
  });

  app.get('/api/cgm/student/notifications', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT id, category, title, body, link, read_at, created_at FROM cgm_student_notifications
       WHERE student_id = ? ORDER BY id DESC LIMIT 100`
    ).bind(student.id));
    return c.json({ success: true, data: rows });
  });

  app.post('/api/cgm/student/notifications/read', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const body = await readBody(c);
    if (body.all) {
      await c.env.DB.prepare(
        'UPDATE cgm_student_notifications SET read_at = CURRENT_TIMESTAMP WHERE student_id = ? AND read_at IS NULL'
      ).bind(student.id).run();
    } else {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map((value: any) => Number(value)).filter((value: number) => Number.isInteger(value) && value > 0).slice(0, 100);
      if (ids.length) {
        await c.env.DB.prepare(
          `UPDATE cgm_student_notifications SET read_at = CURRENT_TIMESTAMP WHERE student_id = ? AND id IN (${ids.map(() => '?').join(',')})`
        ).bind(student.id, ...ids).run();
      }
    }
    return c.json({ success: true });
  });

  // -------------------------------------------------------------------------
  // §31 — Per-category notification preferences (security categories pinned)
  // -------------------------------------------------------------------------
  app.get('/api/cgm/student/notification-prefs', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const rows = await asRows<{ category: string; muted: number }>(c.env.DB.prepare(
      'SELECT category, muted FROM cgm_notification_prefs WHERE student_id = ?'
    ).bind(student.id));
    const muted = new Map(rows.map((row) => [row.category, Number(row.muted) === 1]));
    return c.json({
      success: true,
      data: {
        // Everyday categories can be muted; the critical set is decided here,
        // on the server, and is never accepted from the client.
        mutable: MUTABLE_NOTIFICATION_CATEGORIES,
        critical: ['security', 'registration'],
        prefs: MUTABLE_NOTIFICATION_CATEGORIES.map((category) => ({ category, muted: Boolean(muted.get(category)) })),
      },
    });
  });

  app.put('/api/cgm/student/notification-prefs', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const body = await readBody(c);
    const updates = (Array.isArray(body.prefs) ? body.prefs : [body]).map((entry: any) => ({
      category: String(entry?.category || ''),
      muted: entry?.muted === true || entry?.muted === 1,
    })).filter((entry: { category: string }) => (MUTABLE_NOTIFICATION_CATEGORIES as readonly string[]).includes(entry.category));
    if (!updates.length) return bad(c, 'That category cannot be changed.');
    for (const entry of updates) {
      await c.env.DB.prepare(
        `INSERT INTO cgm_notification_prefs (student_id, category, muted, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(student_id, category) DO UPDATE SET muted = excluded.muted, updated_at = CURRENT_TIMESTAMP`
      ).bind(student.id, entry.category, entry.muted ? 1 : 0).run();
      await auditCgm(c.env.DB, {
        actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
        action: 'cgm.notification.pref', entityType: 'student', entityId: student.id,
        context: { category: entry.category, muted: entry.muted },
      });
    }
    return c.json({ success: true, data: { updated: updates.length } });
  });

  // -------------------------------------------------------------------------
  // §16 — A student downloads their OWN permitted records (CSV)
  // -------------------------------------------------------------------------
  app.get('/api/cgm/student/records/export', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const attendance = await asRows<any>(c.env.DB.prepare(
      `SELECT a.name AS activity, sess.title AS session, sess.session_date, r.status,
              r.original_status, r.correction_reason
       FROM cgm_attendance_records r
       JOIN cgm_attendance_sessions sess ON sess.id = r.session_id
       JOIN cgm_activities a ON a.id = sess.activity_id
       WHERE r.student_id = ? AND a.scope_kind = 'class' ORDER BY sess.session_date DESC LIMIT 1000`
    ).bind(student.id));
    const assignments = await asRows<any>(c.env.DB.prepare(
      `SELECT a.name AS activity, g.name AS group_name, ga.status, ga.assigned_at, ga.removed_at
       FROM cgm_group_assignments ga
       JOIN cgm_activities a ON a.id = ga.activity_id
       JOIN cgm_groups g ON g.id = ga.group_id
       WHERE ga.student_id = ? ORDER BY ga.id DESC LIMIT 1000`
    ).bind(student.id));
    const leadership = await asRows<any>(c.env.DB.prepare(
      `SELECT a.name AS activity, g.name AS group_name, l.role, l.status, l.method, l.started_at, l.ended_at, l.end_reason
       FROM cgm_leadership_appointments l
       JOIN cgm_activities a ON a.id = l.activity_id
       JOIN cgm_groups g ON g.id = l.group_id
       WHERE l.student_id = ? ORDER BY l.id DESC LIMIT 1000`
    ).bind(student.id));
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.student.records_export', entityType: 'student', entityId: student.id,
    });
    const esc = (value: unknown) => {
      const text = value === null || value === undefined ? '' : String(value);
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const block = (title: string, header: string[], rows: unknown[][]) =>
      rows.length ? [title, header.join(','), ...rows.map((row) => row.map(esc).join(',')), ''].join('\n') : `${title}\n(no records)\n`;
    const csv = [
      `Code Rx Society — my records (${student.full_name})`,
      `exported,,`,
      '',
      block('ATTENDANCE', ['activity', 'session', 'date', 'status', 'original_status', 'correction_reason'],
        attendance.map((row) => [row.activity, row.session, row.session_date, row.status, row.original_status, row.correction_reason])),
      block('GROUPS', ['activity', 'group', 'status', 'assigned_at', 'released_at'],
        assignments.map((row) => [row.activity, row.group_name, row.status, row.assigned_at, row.removed_at])),
      block('LEADERSHIP', ['activity', 'group', 'role', 'status', 'method', 'started_at', 'ended_at', 'end_reason'],
        leadership.map((row) => [row.activity, row.group_name, row.role, row.status, row.method, row.started_at, row.ended_at, row.end_reason])),
    ].join('\n');
    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="code-rx-my-records.csv"`,
      },
    });
  });

  // -------------------------------------------------------------------------
  // Profile change requests (approval required before anything official)
  // -------------------------------------------------------------------------
  // Gender self-service: some activities balance groups by gender. If the
  // organizer has not recorded a gender for this student (default 'unknown'),
  // the student may set it themselves before choosing a group. An organizer
  // value is never overwritten through this endpoint.
  app.post('/api/cgm/student/profile/gender', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    if (!throttle(c, 10, 3600)) return bad(c, 'Too many requests. Try again later.', 429);
    const body = await readBody(c);
    const gender = String(body.gender || '');
    if (!['male', 'female'].includes(gender)) return bad(c, 'Choose male or female.');
    if (student.gender !== 'unknown') {
      return bad(c, 'Your gender is already on file. Ask your organizer to correct it.', 409);
    }
    await c.env.DB.prepare(
      "UPDATE cgm_students SET gender = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND gender = 'unknown'"
    ).bind(gender, student.id).run();
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.student.gender_set', entityType: 'student', entityId: student.id,
      context: { gender, source: 'self_service' },
    });
    return c.json({ success: true, data: { gender, message: 'Your gender was saved. You can now choose your group.' } });
  });

  app.post('/api/cgm/student/profile/change', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    if (!throttle(c, 10, 3600)) return bad(c, 'Too many change requests. Try again later.', 429);
    const body = await readBody(c);
    const field = String(body.field || '');
    if (!STUDENT_PROFILE_FIELDS.includes(field as any)) return bad(c, 'That field cannot be changed.', 400);
    if (field === 'index_number') return bad(c, 'Index numbers can only be corrected through your organizer.', 400);
    const newValue = clean(body.newValue, 200);
    const reason = cleanOrNull(body.reason, 500);
    if (!newValue) return bad(c, 'Enter the new value.');

    if (field === 'gender' && !['male', 'female', 'unknown'].includes(newValue)) return bad(c, 'Choose male, female or unknown.');
    if (field === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newValue)) return bad(c, 'Enter a valid email address.');
    if (field === 'phone' && !/^\+?[\d\s()-]{7,20}$/.test(newValue)) return bad(c, 'Enter a valid telephone number.');

    const current = (student as any)[field];
    if (field === 'email' || field === 'phone') {
      if ((current || '') === newValue) return bad(c, 'That is already your current value.');
    } else if (current === newValue) {
      return bad(c, 'That is already your current value.');
    }

    // §30 — with profile_change_mode = 'auto' the change applies immediately
    // (keys normalized exactly as the organizer approval would) and the trail
    // records the automatic decision. Identity index numbers stay locked.
    if (await modulePolicy(c.env.DB, 'profile_change_mode') === 'auto') {
      if (field === 'phone') {
        await c.env.DB.prepare(
          'UPDATE cgm_students SET phone = ?, phone_key = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
        ).bind(newValue, phoneKey(newValue), student.id).run();
      } else {
        await c.env.DB.prepare(
          `UPDATE cgm_students SET ${field === 'full_name' ? 'full_name' : field} = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
        ).bind(newValue, student.id).run();
      }
      await auditCgm(c.env.DB, {
        actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
        action: 'cgm.profile_change.auto_applied', entityType: 'student', entityId: student.id,
        context: { field },
      });
      await notifyStudent(c.env.DB, student.id, 'profile', 'Your profile was updated',
        `Automatic mode is on — your ${field.replace('_', ' ')} was updated immediately.`);
      return c.json({ success: true, data: { message: 'Automatic mode is on — your change was applied immediately.' } });
    }

    const pending = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT id FROM cgm_profile_change_requests WHERE student_id = ? AND field = ? AND status = 'pending'`
    ).bind(student.id, field));
    if (pending[0]) return bad(c, 'You already have a pending change request for this field.', 409);

    const insertedChange = await c.env.DB.prepare(
      `INSERT INTO cgm_profile_change_requests (student_id, field, old_value, new_value, reason)
       VALUES (?, ?, ?, ?, ?)`
    ).bind(student.id, field, current === null || current === undefined ? null : String(current), newValue, reason).run();
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.profile_change.requested', entityType: 'student', entityId: student.id,
      context: { field },
    });
    // Gender, index number and phone are PHANTOM decisions, so PHANTOM is told
    // the moment the request arrives instead of only finding it by opening the
    // Sensitive changes tab.
    if (['gender', 'index_number', 'phone'].includes(field)) {
      await recordPhantomInboxItem(c.env.DB, {
        channel: 'class_groups',
        title: `Sensitive change awaiting PHANTOM: ${field.replace('_', ' ')}`,
        summary: `${student.full_name} asked to change their ${field.replace('_', ' ')}.`,
        source: 'cgm_profile_change', sourceId: String(Number(insertedChange.meta.last_row_id)),
        actorProfileId: null, actorLabel: student.full_name,
        link: '#class-groups/phantom', body: reason || '',
      });
    }
    return c.json({ success: true, data: { message: 'Your change request was submitted for review.' } });
  });

  // -------------------------------------------------------------------------
  // Passkey change (only when a class allows it) + reset by organizer
  // -------------------------------------------------------------------------
  // ---------------------------------------------------------------------------
  // Passkey change requests — passkeys are ALWAYS system-generated. A student
  // proves who they are with the CURRENT passkey and asks the organizer; the
  // organizer approves (or declines) and only then does the student get a
  // Generate button that allocates the next unique passkey from the same
  // atomic global sequence registration uses — users never invent their own,
  // so a chosen passkey can never collide with another student's.
  // ---------------------------------------------------------------------------
  app.get('/api/cgm/student/passkey/request', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT id, class_id, status, requested_at, handled_at, handled_label FROM cgm_passkey_requests
       WHERE student_id = ? ORDER BY id DESC LIMIT 1`
    ).bind(student.id));
    const row = rows[0] || null;
    return c.json({ success: true, data: row ? {
      id: Number(row.id), classId: Number(row.class_id), status: String(row.status),
      requestedAt: row.requested_at, handledAt: row.handled_at, handledLabel: row.handled_label || null,
    } : null });
  });

  app.post('/api/cgm/student/passkey/request', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    if (!throttle(c, 5, 3600)) return bad(c, 'Too many attempts. Try again later.', 429);
    const body = await readBody(c);
    const currentPasskey = clean(body.currentPasskey, 40);
    // Which class the request lands in: the organizer of THAT class approves it.
    const classId = Number(body.classId) || Number((await asRows<{ class_id: number }>(c.env.DB.prepare(
      `SELECT m.class_id AS class_id FROM cgm_class_members m JOIN cgm_classes cl ON cl.id = m.class_id
       WHERE m.student_id = ? AND m.status = 'active' AND cl.status = 'active' ORDER BY cl.id LIMIT 1`
    ).bind(student.id))[0] || {}).class_id || 0);
    if (!classId) return bad(c, 'Join a class before requesting a passkey change.', 400);
    const ownRows = await asRows<{ passkey_verifier: string | null }>(c.env.DB.prepare(
      'SELECT passkey_verifier FROM cgm_students WHERE id = ?'
    ).bind(student.id));
    const storedVerifier = ownRows[0]?.passkey_verifier;
    if (!storedVerifier || !await verifyPassword(currentPasskey, storedVerifier)) {
      return bad(c, 'Your current passkey did not match.', 400);
    }
    const open = await asRows<{ id: number; status: string }>(c.env.DB.prepare(
      `SELECT id, status FROM cgm_passkey_requests WHERE student_id = ? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1`
    ).bind(student.id));
    if (open[0]) {
      return bad(c, open[0].status === 'pending'
        ? 'You already have a request waiting for your organizer.'
        : 'Your request was approved — tap Generate new passkey.', 409);
    }
    await c.env.DB.prepare(
      `INSERT INTO cgm_passkey_requests (class_id, student_id, status) VALUES (?, ?, 'pending')`
    ).bind(classId, student.id).run();
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.passkey.change_requested', entityType: 'student', entityId: student.id, classId,
    });
    await notifyStudent(c.env.DB, student.id, 'security', 'Passkey change requested',
      'Your request was sent to your organizer. When they approve it, a Generate new passkey button appears here and the system creates your new unique passkey.');
    return c.json({ success: true, data: { message: 'Request sent. Your organizer can now approve it for you.' } });
  });

  app.post('/api/cgm/student/passkey/generate', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    if (!throttle(c, 5, 3600)) return bad(c, 'Too many attempts. Try again later.', 429);
    const approved = (await asRows<{ id: number; class_id: number }>(c.env.DB.prepare(
      `SELECT id, class_id FROM cgm_passkey_requests WHERE student_id = ? AND status = 'approved' ORDER BY id DESC LIMIT 1`
    ).bind(student.id)))[0];
    if (!approved) {
      return bad(c, 'No approved passkey change waiting. Send a request to your organizer first.', 403);
    }
    const prefixRows = await asRows<{ passkey_prefix: string | null }>(c.env.DB.prepare(
      'SELECT passkey_prefix FROM cgm_classes WHERE id = ?'
    ).bind(Number(approved.class_id)));
    const classPrefix = String(prefixRows[0]?.passkey_prefix || 'rx30');
    // The system issues the next free position from the SAME atomic global
    // sequence registration uses — unique by construction, never user-chosen.
    const allocation = await allocateStudentPasskey(c.env.DB);
    const issuedPasskey = `${classPrefix}${allocation.suffix}`;
    await c.env.DB.prepare(
      `UPDATE cgm_students SET passkey_verifier = ?, passkey_sequence = ?, passkey_suffix = ?,
         passkey_prefix = ?, passkey_reset_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).bind(await hashPassword(issuedPasskey), allocation.sequence, allocation.suffix, classPrefix, student.id).run();
    await c.env.DB.prepare(
      `UPDATE cgm_passkey_requests SET status = 'completed', handled_at = COALESCE(handled_at, CURRENT_TIMESTAMP) WHERE id = ?`
    ).bind(Number(approved.id)).run();
    await revokeStudentSessions(c.env.DB, student.id);
    const session = await createStudentSession(c.env.DB, student.id, {
      ip: c.req.header('cf-connecting-ip'), userAgent: c.req.header('user-agent'),
    });
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.passkey.generated', entityType: 'student', entityId: student.id,
      classId: Number(approved.class_id),
    });
    await notifyStudent(c.env.DB, student.id, 'security', 'Your passkey was changed',
      'A new system-generated passkey was issued and shown once on your screen. If this was not you, contact your organizer immediately.');
    return c.json({ success: true, data: { passkey: issuedPasskey, session, message: 'New passkey generated. It is shown only now — save it.' } });
  });

  // -------------------------------------------------------------------------
  // FORGOT-PASSKEY RESETS FROM THE SIGN-IN PAGE
  //
  // A student who cannot sign in has no session and no working passkey, so this
  // path proves nothing but the identifier. Two things make that safe:
  //
  //   1. nothing happens on the request itself — the class organizer must
  //      approve it, and the queue marks it as "no passkey proof" so they can
  //      verify the student out of band first;
  //   2. the request mints a one-time CLAIM CODE (stored only as a SHA-256
  //      hash). Collecting the new passkey needs that code, so somebody who
  //      merely knows an index number cannot take the reset after approval.
  //
  // The response is deliberately identical whether or not the identifier
  // exists, so the endpoint cannot be used to enumerate the roster.
  // -------------------------------------------------------------------------
  const CLAIM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no O/0/I/1
  const newClaimCode = () => {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    let out = '';
    for (let index = 0; index < 16; index += 1) {
      // 32 divides 256 exactly, so the modulo introduces no bias.
      out += CLAIM_ALPHABET[bytes[index] % CLAIM_ALPHABET.length];
      if (index % 4 === 3 && index < 15) out += '-';
    }
    return out; // K7QM-3XTD-9B2F-H8YR
  };
  const normaliseClaim = (raw: unknown) => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const claimHash = (raw: unknown) => sha256Hex(`cgm-passkey-reset:${normaliseClaim(raw)}`);

  /** The student behind an identifier, using the same matching as sign-in. */
  const studentByIdentifier = async (
    db: D1Database, identifier: string, identifierType: LoginIdentifierKey,
  ) => {
    if (identifierType === 'phone') {
      const key = phoneKey(identifier);
      if (!key) return null;
      return (await asRows<any>(db.prepare(
        `SELECT * FROM cgm_students WHERE phone_key = ? AND status IN ('active','pending') ORDER BY id LIMIT 5`
      ).bind(key)))[0] || null;
    }
    const variants = indexKeyVariants(String(identifier || '').trim().replace(/\s+/g, ' ').toLowerCase());
    if (!variants.length) return null;
    return (await asRows<any>(db.prepare(
      `SELECT * FROM cgm_students WHERE index_number_key IN (${variants.map(() => '?').join(', ')})
         AND status IN ('active','pending') ORDER BY CASE status WHEN 'active' THEN 0 ELSE 1 END, id LIMIT 1`
    ).bind(...variants)))[0] || null;
  };

  /** The class whose organizer should decide: an explicit code, else the first live membership. */
  const classForPasskeyReset = async (db: D1Database, studentId: number, classCode: string | null) => {
    const code = String(classCode || '').trim().toLowerCase();
    const rows = await asRows<any>(db.prepare(
      `SELECT cl.id AS class_id, cl.name, cl.code
       FROM cgm_class_members m JOIN cgm_classes cl ON cl.id = m.class_id
       WHERE m.student_id = ? AND m.status = 'active' AND cl.status = 'active'
         ${code ? 'AND LOWER(cl.code) = ?' : ''}
       ORDER BY cl.id LIMIT 1`
    ).bind(...(code ? [studentId, code] : [studentId])));
    return rows[0] || null;
  };

  app.post('/api/cgm/student/passkey/reset/request', async (c: any) => {
    const dark = await requireModuleEnabled(c);
    if (dark) return dark;
    if (!throttle(c, 5, 3600)) return bad(c, 'Too many reset requests from this connection. Try again later.', 429);
    await ensurePasskeyResetSchema(c.env.DB);
    const body = await readBody(c);
    const identifierType = String(body.identifierType || 'index_number') as LoginIdentifierKey;
    if (!(LOGIN_IDENTIFIER_KEYS as readonly string[]).includes(identifierType)) {
      return bad(c, 'Choose how you sign in.', 400);
    }
    const identifier = clean(body.identifier, 120);
    if (!identifier) return bad(c, 'Enter your index number or telephone number.', 400);
    const note = cleanOrNull(body.note, 400);

    // Every response below is the same shape and wording, so an unknown
    // identifier cannot be told apart from a real one.
    const genericMessage = 'If that identifier belongs to a registered student, your request is now with your class organizer. '
      + 'Keep the reset code below — when they approve it, come back here and press “Generate new passkey”.';
    const claimCode = newClaimCode();

    const student = await studentByIdentifier(c.env.DB, identifier, identifierType);
    if (!student) return c.json({ success: true, data: { accepted: true, status: 'pending', claimCode, message: genericMessage } });

    const membership = await classForPasskeyReset(c.env.DB, Number(student.id), cleanOrNull(body.classCode, 40));
    if (!membership) return c.json({ success: true, data: { accepted: true, status: 'pending', claimCode, message: genericMessage } });

    const classId = Number(membership.class_id);
    const open = await asRows<any>(c.env.DB.prepare(
      `SELECT id, status, claim_token_hash FROM cgm_passkey_requests
       WHERE student_id = ? AND status IN ('pending','approved') ORDER BY id DESC LIMIT 1`
    ).bind(Number(student.id)));
    const claimDigest = await claimHash(claimCode);

    if (open[0]) {
      // Never stack a second request. A new claim code is issued so a student
      // who lost the first one (closed tab, different device) can still collect
      // — the organizer's approval is unchanged, and the old code stops working.
      await c.env.DB.prepare(
        `UPDATE cgm_passkey_requests SET claim_token_hash = ?, claim_issued_at = CURRENT_TIMESTAMP,
           requested_identifier = COALESCE(requested_identifier, ?), note = COALESCE(?, note) WHERE id = ?`
      ).bind(claimDigest, identifier, note, Number(open[0].id)).run();
      return c.json({ success: true, data: {
        accepted: true, status: String(open[0].status), claimCode, requestId: Number(open[0].id),
        message: String(open[0].status) === 'approved'
          ? 'Your organizer already approved this reset — press “Generate new passkey” now and the system will show your new passkey once.'
          : genericMessage,
      } });
    }

    const inserted = await c.env.DB.prepare(
      `INSERT INTO cgm_passkey_requests
         (class_id, student_id, status, source, requested_identifier, note, claim_token_hash, claim_issued_at)
       VALUES (?, ?, 'pending', 'login', ?, ?, ?, CURRENT_TIMESTAMP)`
    ).bind(classId, Number(student.id), identifier, note, claimDigest).run();
    const requestId = Number(inserted.meta.last_row_id);

    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: String(student.full_name || 'Student'), actorStudentId: Number(student.id),
      action: 'cgm.passkey.reset_requested', entityType: 'student', entityId: Number(student.id), classId,
      context: { requestId, source: 'login', identifierType },
    });
    await notifyStudent(c.env.DB, Number(student.id), 'security', 'Passkey reset sent to your organizer',
      'You asked for a new passkey from the sign-in page. When your organizer approves it, return to the sign-in page and press “Generate new passkey”.');
    // The organizer has to know a reset is waiting — and that this one carries
    // no passkey proof, so they should verify the student before approving.
    const organizers = await asRows<{ member_profile_id: number }>(c.env.DB.prepare(
      `SELECT member_profile_id FROM cgm_class_organizers WHERE class_id = ? AND status = 'active'`
    ).bind(classId));
    if (organizers.length) {
      await createNotification(c.env.DB, {
        title: 'Passkey reset waiting for approval',
        message: `${student.full_name} (${student.index_number}) asked to reset their passkey from the sign-in page. `
          + `They could not prove their current passkey — verify this student before approving. `
          + `Approve it under Class & Groups → ${membership.name || 'your class'} → Passkey requests.`,
        audience: 'system', audienceLabel: 'Class & Groups',
        recipientProfileIds: organizers.map((row) => Number(row.member_profile_id)),
      });
    }
    return c.json({ success: true, data: { accepted: true, status: 'pending', claimCode, requestId, message: genericMessage } });
  });

  app.post('/api/cgm/student/passkey/reset/generate', async (c: any) => {
    const dark = await requireModuleEnabled(c);
    if (dark) return dark;
    if (!throttle(c, 10, 3600)) return bad(c, 'Too many attempts. Try again later.', 429);
    await ensurePasskeyResetSchema(c.env.DB);
    const body = await readBody(c);
    const claimCode = normaliseClaim(body.claimCode);
    if (claimCode.length < 12) return bad(c, 'Enter the reset code you were given when you sent the request.', 400);
    const digest = await claimHash(claimCode);
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT r.id, r.status, r.class_id, r.student_id, r.handled_label, r.handled_at,
              s.full_name, s.index_number, cl.name AS class_name
       FROM cgm_passkey_requests r
       JOIN cgm_students s ON s.id = r.student_id
       LEFT JOIN cgm_classes cl ON cl.id = r.class_id
       WHERE r.claim_token_hash = ? ORDER BY r.id DESC LIMIT 1`
    ).bind(digest));
    const request = rows[0];
    if (!request) {
      return c.json({ success: false, code: 'reset_code_invalid', error: 'That reset code is not valid. Send a new reset request from the sign-in page.' }, 403);
    }
    if (request.status === 'pending') {
      return c.json({ success: false, code: 'reset_pending', error: 'Your organizer has not approved this reset yet. Press “Generate new passkey” again once they do.' }, 409);
    }
    if (request.status === 'declined') {
      return c.json({ success: false, code: 'reset_declined', error: `${request.handled_label || 'Your organizer'} declined this reset${request.handled_label ? '' : ''}. Your current passkey still works — send a new request if you still need one.` }, 403);
    }
    if (request.status !== 'approved') {
      return c.json({ success: false, code: 'reset_used', error: 'This reset code was already used. If your new passkey is lost, send a new reset request.' }, 409);
    }

    // Consume the approval FIRST: only the request that wins this CAS may issue
    // a passkey, so a double-tap (or two tabs) can never mint two passkeys.
    const consumed = await c.env.DB.prepare(
      `UPDATE cgm_passkey_requests SET status = 'completed', handled_at = COALESCE(handled_at, CURRENT_TIMESTAMP),
         claim_token_hash = NULL WHERE id = ? AND status = 'approved'`
    ).bind(Number(request.id)).run();
    if (!(Number((consumed as any)?.meta?.changes || 0) > 0)) {
      return c.json({ success: false, code: 'reset_used', error: 'This reset was already completed. Send a new request if you need another passkey.' }, 409);
    }

    const prefixRows = await asRows<{ passkey_prefix: string | null }>(c.env.DB.prepare(
      'SELECT passkey_prefix FROM cgm_classes WHERE id = ?'
    ).bind(Number(request.class_id)));
    const classPrefix = String(prefixRows[0]?.passkey_prefix || 'rx30');
    const allocation = await allocateStudentPasskey(c.env.DB);
    const issuedPasskey = `${classPrefix}${allocation.suffix}`;
    await c.env.DB.prepare(
      `UPDATE cgm_students SET passkey_verifier = ?, passkey_sequence = ?, passkey_suffix = ?,
         passkey_prefix = ?, passkey_reset_at = CURRENT_TIMESTAMP, failed_attempts = 0, locked_until = NULL,
         updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).bind(await hashPassword(issuedPasskey), allocation.sequence, allocation.suffix, classPrefix, Number(request.student_id)).run();
    // The old passkey is dead from this moment: every device signed in with it
    // is signed out, exactly like a profile-side reset.
    await revokeStudentSessions(c.env.DB, Number(request.student_id));
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: String(request.full_name || 'Student'), actorStudentId: Number(request.student_id),
      action: 'cgm.passkey.generated', entityType: 'student', entityId: Number(request.student_id),
      classId: Number(request.class_id), context: { requestId: Number(request.id), source: 'login' },
    });
    await notifyStudent(c.env.DB, Number(request.student_id), 'security', 'Your passkey was reset',
      'A new system-generated passkey was issued from the sign-in page and shown once. If this was not you, contact your organizer immediately.');
    return c.json({ success: true, data: {
      passkey: issuedPasskey,
      fullName: request.full_name,
      classLabel: request.class_name || null,
      message: 'New passkey generated — it is shown only now. Sign in with it immediately.',
    } });
  });

  // -------------------------------------------------------------------------
  // ONE-TIME PASSKEY LINKS (organizer-issued, no approval, used exactly once)
  //
  // An organizer generates a link for ONE member. Whoever opens it can mint a
  // new, system-generated passkey for that member — no approval step, because
  // the organizer already decided. The guarantees live in the SQL, not in the
  // UI:
  //
  //   * the code is stored only as a SHA-256 hash, so the database cannot leak
  //     a working link;
  //   * collecting it is a conditional UPDATE (used_at IS NULL, not revoked,
  //     not expired). Two tabs, two people, a double tap — exactly one wins,
  //     and the losers are told the link was already used;
  //   * collecting it revokes every open session for that member, because a
  //     new passkey must not leave the old one alive on another device.
  // -------------------------------------------------------------------------
  const linkLookupSql = `
    SELECT l.id, l.class_id, l.student_id, l.code_hint, l.expires_at, l.used_at, l.revoked_at,
           l.created_by_label,
           s.full_name, s.index_number, s.status AS student_status,
           cl.name AS class_name, cl.code AS class_code, cl.passkey_prefix
    FROM cgm_passkey_links l
    JOIN cgm_students s ON s.id = l.student_id
    JOIN cgm_classes cl ON cl.id = l.class_id
    WHERE l.code_hash = ?`;

  app.get('/api/cgm/passkey-links/:code', async (c: any) => {
    const dark = await requireModuleEnabled(c);
    if (dark) return dark;
    if (!throttle(c, 30, 3600)) return bad(c, 'Too many attempts. Try again shortly.', 429);
    await ensurePasskeyLinkSchema(c.env.DB);
    const code = normaliseLinkCode(c.req.param('code'));
    if (code.length < 12) return bad(c, 'That passkey link is not valid.', 404);
    const rows = await asRows<any>(c.env.DB.prepare(linkLookupSql).bind(await linkCodeHash(code)));
    const link = rows[0];
    if (!link) return bad(c, 'That passkey link is not valid. Ask your organizer for a new one.', 404);
    const expired = new Date(String(link.expires_at).replace(' ', 'T') + 'Z').getTime() < Date.now();
    const state = link.used_at ? 'used' : link.revoked_at ? 'revoked' : expired ? 'expired' : 'live';
    return c.json({
      success: true,
      data: {
        state,
        // The name is shown so the student can confirm the link is really
        // theirs — never the passkey itself, which does not exist yet.
        student: {
          fullName: link.full_name,
          indexNumber: link.index_number,
          passkeyHint: String(link.passkey_prefix || 'rx30') + '…',
        },
        className: link.class_name || null,
        classCode: link.class_code || null,
        expiresAt: link.expires_at,
        createdBy: link.created_by_label || null,
        usedAt: link.used_at || null,
        revokedAt: link.revoked_at || null,
      },
    });
  });

  app.post('/api/cgm/passkey-links/:code/redeem', async (c: any) => {
    const dark = await requireModuleEnabled(c);
    if (dark) return dark;
    if (!throttle(c, 12, 3600)) return bad(c, 'Too many attempts. Try again shortly.', 429);
    await ensurePasskeyLinkSchema(c.env.DB);
    const code = normaliseLinkCode(c.req.param('code'));
    if (code.length < 12) return bad(c, 'That passkey link is not valid.', 404);
    const digest = await linkCodeHash(code);
    const rows = await asRows<any>(c.env.DB.prepare(linkLookupSql).bind(digest));
    const link = rows[0];
    if (!link) return bad(c, 'That passkey link is not valid. Ask your organizer for a new one.', 404);
    if (link.used_at) {
      return c.json({ success: false, code: 'link_used',
        error: 'This link was already used — it can only ever issue one passkey. Ask your organizer for a new one.' }, 409);
    }
    if (link.revoked_at) {
      return c.json({ success: false, code: 'link_revoked',
        error: 'Your organizer revoked this link. Ask them for a new one.' }, 410);
    }

    // THE single-use gate. Whoever's UPDATE changes the row wins; everyone
    // else is refused by the same statement that expired/revoked links fail.
    const claimed = await c.env.DB.prepare(
      `UPDATE cgm_passkey_links SET used_at = CURRENT_TIMESTAMP, used_ip_hash = ?
       WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL
         AND expires_at > strftime('%Y-%m-%d %H:%M:%S', 'now')`
    ).bind(await sha256Hex(`ip:${String(c.req.header('cf-connecting-ip') || '')}`), Number(link.id)).run();
    if (!(Number((claimed as any)?.meta?.changes || 0) > 0)) {
      return c.json({ success: false, code: 'link_used',
        error: 'This link can no longer be used — it expired, was revoked, or was already used once.' }, 409);
    }

    const classPrefix = String(link.passkey_prefix || 'rx30');
    const allocation = await allocateStudentPasskey(c.env.DB);
    const issued = `${classPrefix}${allocation.suffix}`;
    await c.env.DB.prepare(
      `UPDATE cgm_students SET passkey_verifier = ?, passkey_sequence = ?, passkey_suffix = ?, passkey_prefix = ?,
         passkey_issued_at = CURRENT_TIMESTAMP, passkey_reset_at = CURRENT_TIMESTAMP,
         failed_attempts = 0, locked_until = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).bind(await hashPassword(issued), allocation.sequence, allocation.suffix, classPrefix, Number(link.student_id)).run();
    // The previous passkey is dead from this moment.
    await revokeStudentSessions(c.env.DB, Number(link.student_id));
    // Any request this replaced is finished too, so nothing can mint a second.
    await c.env.DB.prepare(
      `UPDATE cgm_passkey_requests SET status = 'completed', handled_at = COALESCE(handled_at, CURRENT_TIMESTAMP)
       WHERE student_id = ? AND class_id = ? AND status IN ('pending','approved')`
    ).bind(Number(link.student_id), Number(link.class_id)).run();

    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: String(link.full_name || 'Student'), actorStudentId: Number(link.student_id),
      action: 'cgm.passkey.link_redeemed', entityType: 'student', entityId: Number(link.student_id),
      classId: Number(link.class_id), context: { linkId: Number(link.id) },
    });
    await notifyStudent(c.env.DB, Number(link.student_id), 'security', 'Your passkey was reset from a one-time link',
      'A new system-generated passkey was issued from the one-time link your organizer gave you, and shown once. '
      + 'If this was not you, contact your organizer immediately.');

    return c.json({ success: true, data: {
      passkey: issued,
      fullName: link.full_name,
      indexNumber: link.index_number,
      classLabel: link.class_name || null,
      message: 'New passkey generated — it is shown only now, and this link can never be used again. Save it, then sign in.',
    } });
  });

  // -------------------------------------------------------------------------
  // Invitations: landing, join, claim
  // -------------------------------------------------------------------------
  app.get('/api/cgm/invitations/:code', async (c: any) => {
    const dark = await requireModuleEnabled(c);
    if (dark) return dark;
    const code = clean(c.req.param('code'), 40);
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT i.kind, i.code, i.expires_at, i.max_uses, i.use_count, i.revoked_at, i.disabled_at,
              cl.id AS class_id, cl.name, cl.code AS class_code, cl.institution, cl.department,
              cl.academic_year, cl.level, cl.status AS class_status
       FROM cgm_invitations i JOIN cgm_classes cl ON cl.id = i.class_id
       WHERE i.code = ? AND i.kind = 'general'`
    ).bind(code));
    const invitation = rows[0];
    if (!invitation || invitation.revoked_at || invitation.disabled_at) {
      return bad(c, 'This invitation is no longer available.', 404);
    }
    if (invitation.expires_at && new Date(String(invitation.expires_at).replace(' ', 'T')).getTime() < Date.now()) {
      return bad(c, 'This invitation has expired.', 410);
    }
    if (invitation.max_uses !== null && Number(invitation.use_count) >= Number(invitation.max_uses)) {
      return bad(c, 'This invitation has reached its usage limit.', 410);
    }
    if (invitation.class_status !== 'active') return bad(c, 'This class is not accepting invitations yet.', 409);
    return c.json({
      success: true,
      data: {
        invitation: {
          kind: invitation.kind, code: invitation.code, expiresAt: invitation.expires_at,
          remainingUses: invitation.max_uses === null ? null : Math.max(0, Number(invitation.max_uses) - Number(invitation.use_count)),
        },
        class: {
          id: Number(invitation.class_id), name: invitation.name, code: invitation.class_code,
          institution: invitation.institution, department: invitation.department,
          academicYear: invitation.academic_year, level: invitation.level,
        },
      },
    });
  });

  /**
   * Atomic consumption of one invitation use — the FINAL concurrency guard,
   * not the preceding SELECTs. A single conditional UPDATE decides: the row
   * must be live (not revoked/disabled), unexpired, under its maximum, and an
   * individual invitation must still be unconsumed. Whoever's UPDATE changes
   * exactly one row wins the seat; everyone else gets a precise refusal.
   */
  const consumeInvitationUse = async (db: D1Database, invitationId: number): Promise<boolean> => {
    const result = await db.prepare(
      `UPDATE cgm_invitations SET use_count = use_count + 1, last_used_at = CURRENT_TIMESTAMP
       WHERE id = ? AND revoked_at IS NULL AND disabled_at IS NULL
         AND (expires_at IS NULL OR expires_at > strftime('%Y-%m-%d %H:%M:%S', 'now'))
         AND (max_uses IS NULL OR use_count < max_uses)
         AND (kind = 'general' OR use_count < 1)`
    ).bind(invitationId).run();
    return Number(result.meta?.changes || 0) === 1;
  };

  /** After a lost consumption race, re-read the row for the precise reason. */
  const invitationRefusal = async (db: D1Database, invitationId: number): Promise<string> => {
    const rows = await asRows<any>(db.prepare(
      'SELECT kind, revoked_at, disabled_at, expires_at, max_uses, use_count FROM cgm_invitations WHERE id = ?'
    ).bind(invitationId));
    const row = rows[0];
    if (!row || row.revoked_at || row.disabled_at) return 'This invitation is no longer available.';
    if (row.expires_at && new Date(String(row.expires_at).replace(' ', 'T')).getTime() < Date.now()) return 'This invitation has expired.';
    if (row.kind === 'individual' && Number(row.use_count) >= 1) return 'This invitation has already been used.';
    if (row.max_uses !== null && Number(row.use_count) >= Number(row.max_uses)) return 'This invitation has reached its usage limit.';
    return 'This invitation is no longer available.';
  };

  const membershipFromInvitation = async (c: any, code: string) => {
    const student = await requireStudent(c);
    if (!student) return { status: 401 as const, response: c.json({ success: false, error: 'Sign in first to use this invitation.' }, 401) };
    // A general invitation is claimed by its public code; an individual one is
    // claimed by the raw token that was shown exactly once at creation.
    const tokenHash = await sha256Hex(`cgm-invite:${code}`);
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT i.*, cl.status AS class_status, cl.settings_json FROM cgm_invitations i
       JOIN cgm_classes cl ON cl.id = i.class_id WHERE i.code = ? OR i.token_hash = ?`
    ).bind(code, tokenHash));
    const invitation = rows[0];
    if (!invitation || invitation.revoked_at || invitation.disabled_at) {
      return { status: 404 as const, response: bad(c, 'This invitation is no longer available.', 404) };
    }
    if (invitation.class_status !== 'active') return { status: 409 as const, response: bad(c, 'This class is not accepting invitations yet.', 409) };
    if (invitation.expires_at && new Date(String(invitation.expires_at).replace(' ', 'T')).getTime() < Date.now()) {
      return { status: 410 as const, response: bad(c, 'This invitation has expired.', 410) };
    }
    if (invitation.max_uses !== null && Number(invitation.use_count) >= Number(invitation.max_uses)) {
      return { status: 410 as const, response: bad(c, 'This invitation has reached its usage limit.', 410) };
    }
    // An individual invitation is single-use by definition.
    if (invitation.kind === 'individual' && Number(invitation.use_count) >= 1) {
      return { status: 410 as const, response: bad(c, 'This invitation has already been used.', 410) };
    }

    if (invitation.kind === 'individual') {
      // Identity-bound: another student can never claim it. A phone-first
      // student (no index number on file yet) matches through the bound
      // roster entry's own keys — that is exactly the organizer flow of
      // adding a phone to the roster and sending the personal invitation.
      const boundStudent = invitation.bound_student_id ? Number(invitation.bound_student_id) : null;
      const boundKey = invitation.bound_identifier_key ? String(invitation.bound_identifier_key) : null;
      const boundEntry = invitation.bound_roster_entry_id ? (await asRows<any>(c.env.DB.prepare(
        'SELECT id, class_id, student_id, full_name, index_number, index_number_key, phone_key FROM cgm_roster_entries WHERE id = ?'
      ).bind(Number(invitation.bound_roster_entry_id))))[0] : null;
      const boundIdentityKeys = [boundKey, boundEntry?.index_number_key, boundEntry?.phone_key]
        .filter(Boolean).map(String);
      const studentKeys = [student.index_number_key, student.phone_key].filter(Boolean).map(String);
      const matches = boundStudent === student.id
        || studentKeys.some((key) => boundIdentityKeys.includes(key));
      if (!matches) return { status: 403 as const, response: bad(c, 'This invitation was issued to a different student.', 403) };
      // Roster-bound invitations carry the registration with them.
      if (invitation.bound_roster_entry_id) {
        const entry = [boundEntry];
        if (entry[0]) {
          const pendingReq = await asRows<{ id: number }>(c.env.DB.prepare(
            `SELECT id FROM cgm_registration_requests WHERE roster_entry_id = ? AND status = 'pending'`
          ).bind(entry[0].id));
          // The atomic consume is the gate: only a claim that wins it may
          // write the registration request (one use, one outcome).
          if (!await consumeInvitationUse(c.env.DB, Number(invitation.id))) {
            return { status: 409 as const, response: bad(c, await invitationRefusal(c.env.DB, Number(invitation.id)), 409) };
          }
          if (!pendingReq[0] && !entry[0].student_id) {
            await c.env.DB.prepare(
              `INSERT INTO cgm_registration_requests (class_id, roster_entry_id, student_id, identifier_hint)
               VALUES (?, ?, ?, ?)`
            ).bind(Number(entry[0].class_id), Number(entry[0].id), student.id,
              (String(student.index_number || '').trim() || String((entry[0] as any).index_number || '')).slice(0, 3) + '…').run();
          }
          // The claim may have matched by phone alone: fill in the roster
          // identity (name, index number) so the student's profile, reveal
          // page and passkey display carry the full record.
          const wantsName = !String(student.full_name || '').trim();
          const wantsIndex = !String(student.index_number || '').trim();
          const rosterName = wantsName ? String((entry[0] as any).full_name || '').trim() : '';
          const rosterIndex = wantsIndex ? String((entry[0] as any).index_number || '').trim() : '';
          if (rosterName || rosterIndex) {
            await c.env.DB.prepare(
              `UPDATE cgm_students SET
                 full_name = CASE WHEN ? != '' THEN ? ELSE full_name END,
                 index_number = COALESCE(NULLIF(index_number, ''), CASE WHEN ? != '' THEN ? ELSE index_number END),
                 index_number_key = COALESCE(NULLIF(index_number_key, ''), CASE WHEN ? != '' THEN ? ELSE index_number_key END),
                 updated_at = CURRENT_TIMESTAMP
               WHERE id = ?`
            ).bind(rosterName, rosterName, rosterIndex, rosterIndex,
              rosterIndex, rosterIndex.toLowerCase(), student.id).run();
          }
          return {
            status: 200 as const,
            response: c.json({ success: true, data: { message: 'Your registration was submitted through your personal invitation and awaits approval.' } }),
          };
        }
      } else {
        // Student-bound (non-roster) individual invitations consume their
        // single use at claim time — replay gets the single-use refusal even
        // when the bound student already holds the membership.
        if (!await consumeInvitationUse(c.env.DB, Number(invitation.id))) {
          return { status: 409 as const, response: bad(c, await invitationRefusal(c.env.DB, Number(invitation.id)), 409) };
        }
      }
    }

    const classId = Number(invitation.class_id);
    const settings = (() => { try { return JSON.parse(invitation.settings_json || '{}'); } catch { return {}; } })();
    const existingMember = await asRows<{ id: number }>(c.env.DB.prepare(
      'SELECT id FROM cgm_class_members WHERE class_id = ? AND student_id = ?'
    ).bind(classId, student.id));
    if (existingMember[0]) return { status: 200 as const, response: c.json({ success: true, data: { state: 'member', message: 'You are already a member of this class.' } }) };

    // §30 — the module-wide switch wins over the per-class default: 'closed'
    // refuses the request, 'auto' walks straight through to the approval-free
    // join below.
    const membershipMode = await modulePolicy(c.env.DB, 'membership_request_mode');
    if (membershipMode === 'closed') {
      return { status: 403 as const, response: bad(c, 'Membership requests are closed right now. Ask your organizer to add you.', 403) };
    }
    if (settings.membershipApprovalRequired !== false && membershipMode !== 'auto') {
      const pending = await asRows<{ id: number }>(c.env.DB.prepare(
        `SELECT id FROM cgm_membership_requests WHERE class_id = ? AND student_id = ? AND status = 'pending'`
      ).bind(classId, student.id));
      if (pending[0]) return { status: 200 as const, response: c.json({ success: true, data: { state: 'requested', message: 'Your membership request is already awaiting review.' } }) };
      // Consume before writing: concurrent claims can never push past
      // max_uses. ONLY general invitations consume here — an individual's
      // single use was already consumed once in the identity-verified branch
      // above (never increment before membership handling AND after it).
      if (invitation.kind === 'general') {
        if (!await consumeInvitationUse(c.env.DB, Number(invitation.id))) {
          return { status: 409 as const, response: bad(c, await invitationRefusal(c.env.DB, Number(invitation.id)), 409) };
        }
      }
      await c.env.DB.prepare(
        `INSERT INTO cgm_membership_requests (class_id, student_id, invitation_id) VALUES (?, ?, ?)`
      ).bind(classId, student.id, Number(invitation.id)).run();
      await auditCgm(c.env.DB, {
        actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
        action: 'cgm.membership.requested', entityType: 'class', entityId: classId, classId,
      });
      return { status: 200 as const, response: c.json({ success: true, data: { state: 'requested', message: 'Your membership request was sent for approval.' } }) };
    }

    // Approval-free join (organizer configured it that way). Individuals
    // already consumed their single use above.
    if (invitation.kind === 'general') {
      if (!await consumeInvitationUse(c.env.DB, Number(invitation.id))) {
        return { status: 409 as const, response: bad(c, await invitationRefusal(c.env.DB, Number(invitation.id)), 409) };
      }
    }
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO cgm_class_members (class_id, student_id, added_via, added_by_label) VALUES (?, ?, 'invitation', ?)`
    ).bind(classId, student.id, `Invitation ${invitation.code || ''}`.trim()).run();
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.membership.joined', entityType: 'class', entityId: classId, classId,
    });
    return { status: 200 as const, response: c.json({ success: true, data: { state: 'joined', message: 'Welcome — you have joined the class.' } }) };
  };

  app.post('/api/cgm/student/join', async (c: any) => {
    if (!throttle(c, 20, 600)) return bad(c, 'Too many attempts. Try again later.', 429);
    const body = await readBody(c);
    const code = clean(body.code, 40);
    if (!code) return bad(c, 'Enter an invitation code.');
    const result = await membershipFromInvitation(c, code);
    return result.response;
  });

  app.post('/api/cgm/student/invitations/:code/claim', async (c: any) => {
    if (!throttle(c, 20, 600)) return bad(c, 'Too many attempts. Try again later.', 429);
    // The raw invitation token is 64 hex characters — keep it whole.
    const result = await membershipFromInvitation(c, clean(c.req.param('code'), 80));
    return result.response;
  });

  // -------------------------------------------------------------------------
  // Reporting an announcement (moderation starts with the class organizer)
  // -------------------------------------------------------------------------
  app.post('/api/cgm/announcements/:id/report', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    if (!throttle(c, 10, 3600)) return bad(c, 'Too many reports. Try again later.', 429);
    const announcementId = Number(c.req.param('id'));
    const body = await readBody(c);
    const reason = cleanOrNull(body.reason, 400);
    if (!reason) return bad(c, 'Tell the organizer what is wrong with this announcement.', 400);
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT a.id, a.class_id FROM cgm_announcements a
       WHERE a.id = ? AND a.status IN ('published','pending')
         AND EXISTS (SELECT 1 FROM cgm_class_members cm WHERE cm.class_id = a.class_id AND cm.student_id = ? AND cm.status = 'active')`
    ).bind(announcementId, student.id));
    if (!rows[0]) return bad(c, 'Announcement not found in your classes.', 404);
    const open = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT id FROM cgm_announcement_reports WHERE announcement_id = ? AND reporter_student_id = ? AND status = 'open'`
    ).bind(announcementId, student.id));
    if (open[0]) return bad(c, 'You already reported this announcement.', 409);
    const report = await c.env.DB.prepare(
      'INSERT INTO cgm_announcement_reports (announcement_id, reporter_student_id, reason) VALUES (?, ?, ?)'
    ).bind(announcementId, student.id, reason).run();
    await auditCgm(c.env.DB, {
      actorType: 'student', actorLabel: student.full_name, actorStudentId: student.id,
      action: 'cgm.announcement.reported', entityType: 'announcement', entityId: announcementId,
      classId: Number(rows[0].class_id), context: { reason },
    });
    // A dispute lands in PHANTOM's queue, so PHANTOM is told when it opens.
    await recordPhantomInboxItem(c.env.DB, {
      channel: 'class_groups',
      title: 'Announcement reported (dispute)',
      summary: `${student.full_name} reported an announcement: ${reason.slice(0, 160)}`,
      source: 'cgm_report', sourceId: String(Number(report.meta.last_row_id)),
      actorProfileId: null, actorLabel: student.full_name,
      link: '#class-groups/phantom', body: reason,
    });
    return c.json({ success: true, message: 'Thank you — the organizers will review this announcement.' });
  });

  // -------------------------------------------------------------------------
  // WhatsApp click tracking (members of the group only; never proof of joining)
  // -------------------------------------------------------------------------
  app.post('/api/cgm/whatsapp/:linkId/click', async (c: any) => {
    const student = await requireStudent(c);
    if (!student) return c.json({ success: false, error: 'Student session required' }, 401);
    const linkId = Number(c.req.param('linkId'));
    const rows = await asRows<any>(c.env.DB.prepare(
      `SELECT w.id, w.url, w.group_id, w.status FROM cgm_whatsapp_links w WHERE w.id = ?`
    ).bind(linkId));
    const link = rows[0];
    if (!link || link.status !== 'active') return bad(c, 'This WhatsApp link is not available.', 404);
    const membership = await asRows<{ id: number }>(c.env.DB.prepare(
      `SELECT ga.id FROM cgm_group_assignments ga WHERE ga.group_id = ? AND ga.student_id = ? AND ga.status = 'active'`
    ).bind(Number(link.group_id), student.id));
    if (!membership[0]) return bad(c, 'Only members of this group can open its WhatsApp link.', 403);
    await c.env.DB.prepare(
      'INSERT INTO cgm_whatsapp_clicks (link_id, student_id) VALUES (?, ?)'
    ).bind(linkId, student.id).run();
    await c.env.DB.prepare(
      'UPDATE cgm_whatsapp_links SET click_count = click_count + 1 WHERE id = ?'
    ).bind(linkId).run();
    return c.json({ success: true, data: { url: link.url } });
  });

};
