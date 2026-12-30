/**
 * CODE Rx SOCIETY — Class & Group Management module route registration.
 *
 * Registered additively from `functions/[[path]].ts` exactly like the client
 * portal. No existing route, guard, or helper is modified here.
 *
 *   Student surface     /api/cgm/student/*          (student session credential)
 *   Public surface      /api/cgm/invitations/*      (invitation landing)
 *   Organizer surface   /api/cgm/classes/*          (Society member bearer token)
 *   PHANTOM surface     /api/cgm/phantom/*          (PHANTOM authority, re-checked)
 *   Passkey desk        /api/cgm/classes/:id/passkeys* (organizer) and
 *                       /api/cgm/passkey-links/*    (public one-time links)
 */

import type { Hono } from 'hono';
import { registerCgmStudentRoutes } from './lib/cgm/routes-student';
import { registerCgmOrganizerRoutes } from './lib/cgm/routes-organizer';
import { registerCgmActivityRoutes } from './lib/cgm/routes-activities';
import { registerCgmPasskeyRoutes } from './lib/cgm/routes-passkeys';
import { registerCgmCollectionRoutes } from './lib/cgm/routes-collections';
import { registerCgmCollectionActivityRoutes } from './lib/cgm/routes-collection-activities';
import { registerCgmCollectionOperationRoutes } from './lib/cgm/routes-collection-operations';
import { registerCgmLeaderRoutes } from './lib/cgm/routes-leader';
import { registerSamplingRoutes } from './lib/sampling/routes';

export const registerClassGroupRoutes = (app: Hono<any>) => {
  registerCgmStudentRoutes(app);
  registerCgmOrganizerRoutes(app);
  registerCgmActivityRoutes(app);
  // The group leader's own console: a seat resolved from the student session,
  // capability-gated by the permissions the organizer granted on that seat.
  registerCgmLeaderRoutes(app);
  // The passkey desk (organizer) and the one-time self-service links (public).
  registerCgmPasskeyRoutes(app);
  registerCgmCollectionRoutes(app);
  registerCgmCollectionActivityRoutes(app);
  registerCgmCollectionOperationRoutes(app);
  // Sampling — the multi-team, turn-based number drawing game. Its own module,
  // its own tables, its own routes: it shares the member session and nothing else.
  registerSamplingRoutes(app);
};

// Operational reuse + suite access: the idempotent invitation-seal backfill
// (legacy plaintext secrets → AES-GCM). It runs automatically once per
// isolate on the first CGM request (requireModuleEnabled) and is safe to
// invoke directly at any time.
export { migrateInvitationTokenStorage } from './lib/cgm/invite-crypto';
