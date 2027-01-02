import { MemberSamplingDashboard } from './portal/MemberSamplingDashboard';

/**
 * SAMPLING inside the CodeRx member portal (M12) — redesigned in M15.
 *
 * This is an entry point, not a second platform. It is a thin wrapper so that
 * both doors into SAMPLING (the member portal and the student portal's tab)
 * mount exactly the same dashboard, with the same member session, the same
 * endpoints and the same game records the standalone workspace uses.
 *
 * The real screen lives in `./portal/`:
 *   MemberSamplingDashboard — session states, sections, create panel
 *   SamplingSections        — My games, Discover, Join, Invitations, Activity
 *   SamplingSignIn          — the member sign-in, for an ended session only
 *   PortalKit               — the shared visual vocabulary
 *
 * Nothing about the engine, ownership, invitations or access rules lives here.
 */
export const SamplingPortal = ({
  memberName,
  actor = 'member',
  studentName,
  onSessionExpired,
}: {
  memberName?: string;
  actor?: 'member' | 'student';
  studentName?: string;
  onSessionExpired?: () => void;
} = {}) => (
  <MemberSamplingDashboard
    memberName={memberName}
    actor={actor}
    studentName={studentName}
    onSessionExpired={onSessionExpired}
  />
);
