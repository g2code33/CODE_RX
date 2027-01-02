import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Bell, Calendar, CheckCircle2, ChevronRight, ClipboardList, Clock, Compass, Dices, GraduationCap,
  Eye, EyeOff, KeyRound, LayoutDashboard, Layers, Lightbulb, LogOut, Megaphone, ShieldCheck, User as UserIcon, Users, Vote,
} from 'lucide-react';
import { cgmStudent, CgmError, downloadMyRecords, setStudentRemembered, studentSession, type CgmStudentSession } from '../../lib/cgm';
import {
  forgetAllRememberedAccounts, forgetRememberedAccount, lastRememberedAccount,
  listRememberedAccounts, rememberAccount, type RememberedAccount,
} from '../../lib/cgmRemember';
import { readQueryParam, writeQueryParam } from '../../lib/queryParam';
import { RandomGroupReveal } from './RandomGroupReveal';
import { OfflineBanner } from './OfflineBanner';
import { SkipLink } from './SkipLink';
import { InstallAppCard, NotifyCard } from './PwaCards';
import { isPushEnabled, showSystemNotification, subscribeToPush } from '../../lib/cgmNotify';
import { QrBlock } from './ClassGroupsWorkspace';
import { useCgmNoZoom } from './noZoom';
import { useOutsideDismiss } from '../../lib/useOutsideDismiss';
import { downloadGroupSheetPdf, downloadGroupSheetPng, printGroupSheet, type GroupSheet } from '../../lib/groupSheet';
import { RecentItems } from '../RecentItems';
import { LeaderConsole, LeaderSeatList } from './LeaderConsole';
import { SamplingPortal } from '../Sampling/SamplingPortal';

/**
 * CODE Rx — Student Portal.
 *
 * The dedicated student experience of Class & Group Management: registration
 * through a roster identity and the shared class entry password, sign-in that
 * always requires the permanent rx30 passkey, and original class/group,
 * shared-workspace, election, attendance, calendar, profile and notification
 * views. Students never see organizer or PHANTOM controls.
 */

type Section = 'home' | 'classes' | 'groups' | 'class-collections' | 'group-collections' | 'sampling' | 'leader' | 'elections' | 'attendance' | 'calendar' | 'notifications' | 'profile' | 'history';

const SECTIONS: Array<[Section, string, any]> = [
  ['home', 'Overview', LayoutDashboard],
  ['classes', 'Classes', GraduationCap],
  ['groups', 'Original Groups', Users],
  ['class-collections', 'Class Collections', GraduationCap],
  ['group-collections', 'Group Collections', Layers],
  // SAMPLING belongs to My CODE Rx, exactly like it does in the member portal.
  // It is open to every student: no leader seat, class role or passkey needed.
  ['sampling', 'Sampling', Dices],
  // Only rendered when the student actually leads a group — see the sidebar.
  ['leader', 'My group (leader)', ShieldCheck],
  ['elections', 'My Elections', Vote],
  ['attendance', 'My Attendance', ClipboardList],
  ['calendar', 'My Calendar', Calendar],
  ['notifications', 'Notifications', Bell],
  ['profile', 'My Profile', UserIcon],
  ['history', 'Activity History', Clock],
];

const card = 'rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm shadow-emerald-950/5';
const label = 'text-[10px] font-black uppercase tracking-[0.16em] text-slate-400';
const inputClass = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-800 focus:border-emerald-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-100';

const formatDate = (value: unknown) => {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const formatWhen = (value: unknown) => {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

// ---------------------------------------------------------------------------
// Shared print helpers for student-facing member sheets
// ---------------------------------------------------------------------------

const buildClassmatesSheet = (className: string, classmates: any[], classCode = ''): GroupSheet => {
  const dateLabel = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const hasPhone = classmates.some((m: any) => m.phone);
  const hasEmail = classmates.some((m: any) => m.email);
  const columns = ['#', 'Full name'];
  if (hasPhone) columns.push('Phone');
  if (hasEmail) columns.push('Email');
  const rows = classmates.map((m: any, idx: number) => {
    const cells: string[] = [String(idx + 1), String(m.fullName || m.full_name || '')];
    if (hasPhone) cells.push(String(m.phone || '—'));
    if (hasEmail) cells.push(String(m.email || '—'));
    return cells;
  });
  return {
    groupName: `${className} — Classmates`,
    className,
    classCode: classCode || undefined,
    activityName: className,
    dateLabel,
    columns,
    rows,
    footer: `Generated from CODE Rx on ${dateLabel} · ${className} · Classmates (${classmates.length})`,
  };
};

const buildGroupMembersSheet = (groupName: string, className: string, activityName: string, members: any[], classCode = ''): GroupSheet => {
  const dateLabel = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const hasPhone = members.some((m: any) => m.phone);
  const hasEmail = members.some((m: any) => m.email);
  const columns = ['#', 'Full name', 'Role'];
  if (hasPhone) columns.push('Phone');
  if (hasEmail) columns.push('Email');
  const rows = members.map((m: any, idx: number) => {
    const role = String(m.leader_role || m.leaderRole || '').trim() || 'Member';
    const displayRole = role.charAt(0).toUpperCase() + role.slice(1);
    const cells: string[] = [String(idx + 1), String(m.full_name || m.fullName || ''), displayRole];
    if (hasPhone) cells.push(String(m.phone || '—'));
    if (hasEmail) cells.push(String(m.email || '—'));
    return cells;
  });
  return {
    groupName,
    topic: '',
    includeTopic: false,
    className,
    classCode: classCode || undefined,
    activityName,
    dateLabel,
    columns,
    rows,
    footer: `Generated from CODE Rx on ${dateLabel} · ${className} · ${activityName} · ${groupName} (${members.length} members)`,
  };
};

const ClassmatesFullPage = ({ className, classmates, classCode = '', onBack }: { className: string; classmates: any[]; classCode?: string; onBack: () => void }) => {
  const sheet = buildClassmatesSheet(className, classmates, classCode);
  return (
    <div className="space-y-5" data-testid="cgm-classmates-full-page">
      <button type="button" onClick={onBack} className="mini-button" data-testid="cgm-classmates-back">
        <ArrowLeft className="mr-1 inline h-3.5 w-3.5" /> Back to class
      </button>
      <div className={card}>
        <p className={label}>Classmates — full list</p>
        <h2 className="mt-1 text-xl font-black text-slate-900">{className}</h2>
        <p className="mt-1 text-xs font-medium text-slate-500">
          {classmates.length} classmate(s) · Contact details appear only for fields your organiser made visible.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="cgm-primary-button" data-testid="cgm-classmates-download-png" onClick={() => downloadGroupSheetPng(sheet)}>Download PNG</button>
          <button type="button" className="mini-button" data-testid="cgm-classmates-download-pdf" onClick={() => downloadGroupSheetPdf(sheet)}>Download PDF</button>
          <button type="button" className="mini-button" data-testid="cgm-classmates-print" onClick={() => printGroupSheet(sheet)}>Print</button>
        </div>
      </div>
      <div className={card}>
        <p className={label}>All classmates ({classmates.length})</p>
        {classmates.length ? (
          <ul className="mt-3 grid gap-1.5 sm:grid-cols-2" data-testid="cgm-classmates-full-list">
            <RecentItems items={classmates} label="classmates" render={(member: any) => (
              <li key={member.studentId ?? member.id ?? member.fullName} className="rounded-xl bg-slate-50 px-4 py-2.5">
                <p className="text-sm font-bold text-slate-700">{member.fullName || member.full_name}</p>
                {(member.phone || member.email) && (
                  <p className="text-[11px] font-semibold text-slate-400">{[member.phone, member.email].filter(Boolean).join(' · ')}</p>
                )}
              </li>
            )} />
          </ul>
        ) : (
          <p className="mt-3 text-xs font-medium text-slate-400">No classmates yet.</p>
        )}
      </div>
    </div>
  );
};

const GroupMembersFullPage = ({ groupName, className, activityName, members, classCode = '', currentStudentId, onBack }: { groupName: string; className: string; activityName: string; members: any[]; classCode?: string; currentStudentId: number; onBack: () => void }) => {
  const sheet = buildGroupMembersSheet(groupName, className, activityName, members, classCode);
  return (
    <div className="space-y-5" data-testid="cgm-group-members-full-page">
      <button type="button" onClick={onBack} className="mini-button" data-testid="cgm-group-members-back">
        <ArrowLeft className="mr-1 inline h-3.5 w-3.5" /> Back to my group
      </button>
      <div className={card}>
        <p className={label}>Group members — full list</p>
        <h2 className="mt-1 text-xl font-black text-slate-900">{groupName}</h2>
        <p className="mt-1 text-xs font-medium text-slate-500">
          {className} · {activityName} · {members.length} member(s) · Contact details regulated by your organiser.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="cgm-primary-button" data-testid="cgm-group-members-download-png" onClick={() => downloadGroupSheetPng(sheet)}>Download PNG</button>
          <button type="button" className="mini-button" data-testid="cgm-group-members-download-pdf" onClick={() => downloadGroupSheetPdf(sheet)}>Download PDF</button>
          <button type="button" className="mini-button" data-testid="cgm-group-members-print" onClick={() => printGroupSheet(sheet)}>Print</button>
        </div>
      </div>
      <div className={card}>
        <p className={label}>All members ({members.length})</p>
        <ul className="mt-3 space-y-1.5" data-testid="cgm-group-members-full-list">
          <RecentItems items={members} label="members" render={(member: any) => {
            const isYou = Number(member.student_id ?? member.studentId) === Number(currentStudentId);
            const role = String(member.leader_role || member.leaderRole || '').trim();
            return (
              <li key={member.student_id ?? member.studentId ?? member.full_name} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-bold text-slate-700">
                    <span className="truncate">{member.full_name || member.fullName}{isYou ? ' (you)' : ''}</span>
                    {role && (
                      <span className="shrink-0 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-white" data-testid="cgm-group-member-leader">
                        {role}
                      </span>
                    )}
                  </p>
                  {(member.phone || member.email) && (
                    <p className="text-[11px] font-semibold text-slate-400">{[member.phone, member.email].filter(Boolean).join(' · ')}</p>
                  )}
                </div>
                {isYou && <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-black uppercase text-sky-700">You</span>}
              </li>
            );
          }} />
        </ul>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Registration & sign-in
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// FORGOT PASSKEY — the sign-in page path.
//
// The student cannot sign in (that is the problem), so this requests a reset
// from the LOGIN page: the class organizer approves it, and only then can the
// passkey be generated. The new passkey is still system-generated and shown
// once, exactly like every other passkey in the system.
//
// The browser that filed the request keeps a one-time claim code (also shown on
// screen). That code — not the index number — is what collects the new passkey,
// so somebody who only knows an index number cannot take it after approval.
// ---------------------------------------------------------------------------
const PASSKEY_RESET_KEY = 'codeRx_passkeyReset';

interface SavedReset { identifier: string; identifierType: string; claimCode: string; status: string }

const readSavedReset = (): SavedReset | null => {
  try {
    const raw = localStorage.getItem(PASSKEY_RESET_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.claimCode) return null;
    return {
      identifier: String(parsed.identifier || ''),
      identifierType: String(parsed.identifierType || 'index_number'),
      claimCode: String(parsed.claimCode),
      status: String(parsed.status || 'pending'),
    };
  } catch { return null; }
};

const PasskeyResetPanel = ({ onBack, onDone }: { onBack: () => void; onDone: (identifier: string) => void }) => {
  const saved = useRef<SavedReset | null>(readSavedReset()).current;
  const [identifierType, setIdentifierType] = useState(saved?.identifierType || 'index_number');
  const [identifier, setIdentifier] = useState(saved?.identifier || '');
  const [classCode, setClassCode] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [claimCode, setClaimCode] = useState(saved?.claimCode || '');
  const [status, setStatus] = useState(saved?.status || '');
  const [issuedPasskey, setIssuedPasskey] = useState<string | null>(null);

  const remember = (next: SavedReset | null) => {
    try {
      if (!next) localStorage.removeItem(PASSKEY_RESET_KEY);
      else localStorage.setItem(PASSKEY_RESET_KEY, JSON.stringify(next));
    } catch { /* private mode */ }
  };

  const sendRequest = async () => {
    setBusy(true); setError(null); setInfo(null);
    try {
      const result: any = await cgmStudent.resetPasskeyRequest({
        identifier: identifier.trim(),
        identifierType,
        classCode: classCode.trim() || undefined,
        note: note.trim() || undefined,
      });
      const code = String(result?.claimCode || '');
      const nextStatus = String(result?.status || 'pending');
      setClaimCode(code); setStatus(nextStatus);
      remember({ identifier: identifier.trim(), identifierType, claimCode: code, status: nextStatus });
      setInfo(String(result?.message || 'Request sent to your organizer.'));
    } catch (failure: any) {
      setError(failure?.message || 'The reset request could not be sent.');
    } finally { setBusy(false); }
  };

  const generate = async () => {
    setBusy(true); setError(null); setInfo(null);
    try {
      const result: any = await cgmStudent.resetPasskeyGenerate(claimCode);
      setIssuedPasskey(String(result?.passkey || ''));
      setStatus('completed');
      remember(null);
      setInfo(String(result?.message || 'New passkey generated.'));
    } catch (failure: any) {
      const code = String(failure?.code || '');
      if (code === 'reset_pending') setStatus('pending');
      if (code === 'reset_declined') setStatus('declined');
      if (code === 'reset_used' || code === 'reset_code_invalid') { setStatus(''); remember(null); }
      setError(failure?.message || 'The reset could not be completed.');
    } finally { setBusy(false); }
  };

  const identifierLabels: Record<string, string> = { index_number: 'Index number', phone: 'Telephone number' };

  if (issuedPasskey) {
    return (
      <div className="mt-5" data-testid="cgm-passkey-reset-issued">
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50/60 p-4">
          <p className={label}>New passkey — shown only on this page</p>
          <p className="mt-2 select-all rounded-xl border-2 border-amber-400 bg-white px-4 py-4 text-center font-mono text-2xl font-black tracking-[0.16em] text-amber-900 sm:text-3xl">{issuedPasskey}</p>
          <p className="mt-2 text-[11px] font-semibold text-slate-600">Write it down now. Your old passkey no longer works, and every device that was signed in has been signed out.</p>
          <button type="button" className="cgm-primary-button mt-3 w-full" onClick={() => onDone(identifier.trim())} data-testid="cgm-passkey-reset-signin">
            I have saved it — sign in
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-5 space-y-3" data-testid="cgm-passkey-reset">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-emerald-700 hover:text-emerald-800" data-testid="cgm-passkey-reset-back">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
      </button>
      <div>
        <h2 className="flex items-center gap-2 text-lg font-black tracking-tight text-slate-900">
          <KeyRound className="h-4 w-4 text-amber-500" /> Reset your permanent passkey
        </h2>
        <p className="mt-1 text-[11px] font-medium text-slate-500">
          Passkeys are always generated by the system — nobody types their own. Send a request from this page and your
          class organizer approves it. When they do, come back here and press <span className="font-bold">Generate new passkey</span>.
        </p>
      </div>

      {!claimCode && (
        <div className="space-y-3">
          <div>
            <label className={label} htmlFor="cgm-reset-identifier-type">I sign in with</label>
            <select
              id="cgm-reset-identifier-type"
              className={`${inputClass} mt-1`}
              value={identifierType}
              onChange={(event) => setIdentifierType(event.target.value)}
              data-testid="cgm-passkey-reset-identifier-type"
            >
              {Object.entries(identifierLabels).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="cgm-reset-identifier">{identifierLabels[identifierType]}</label>
            <input
              id="cgm-reset-identifier"
              required
              className={`${inputClass} mt-1`}
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder={identifierType === 'index_number' ? 'PH/PHA/24/0292' : '024 000 0001'}
              autoComplete="username"
              data-testid="cgm-passkey-reset-identifier"
            />
          </div>
          <div>
            <label className={label} htmlFor="cgm-reset-class">Class code <span className="font-semibold normal-case tracking-normal text-slate-400">(if you are in more than one class)</span></label>
            <input id="cgm-reset-class" className={`${inputClass} mt-1 font-mono`} value={classCode} onChange={(event) => setClassCode(event.target.value)} placeholder="CRX-CLS-0001" />
          </div>
          <div>
            <label className={label} htmlFor="cgm-reset-note">Why do you need a reset? <span className="font-semibold normal-case tracking-normal text-slate-400">(your organizer reads this)</span></label>
            <input id="cgm-reset-note" className={`${inputClass} mt-1`} value={note} onChange={(event) => setNote(event.target.value)} maxLength={400} placeholder="e.g. I lost the paper with my passkey" />
          </div>
          <button
            type="button"
            disabled={busy || !identifier.trim()}
            onClick={() => void sendRequest()}
            className="cgm-primary-button w-full"
            data-testid="cgm-passkey-reset-send"
          >
            {busy ? 'Sending…' : 'Send reset request to my organizer'}
          </button>
          <p className="text-[10px] font-medium text-slate-400">
            <ShieldCheck className="mr-1 inline h-3 w-3" />
            Nothing changes until your organizer approves. Your current passkey keeps working until then.
          </p>
        </div>
      )}

      {claimCode && (
        <div className="space-y-3" data-testid="cgm-passkey-reset-progress">
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
            <p className={label}>Your reset code</p>
            <p className="mt-1 select-all font-mono text-lg font-black tracking-[0.14em] text-slate-900" data-testid="cgm-passkey-reset-code">{claimCode}</p>
            <p className="mt-1 text-[10px] font-semibold text-slate-500">
              Keep this code — you need it on this page to collect the new passkey. It is the only thing that can collect it.
            </p>
          </div>
          <div className={`rounded-xl px-4 py-3 text-xs font-bold ${
            status === 'approved' ? 'bg-emerald-50 text-emerald-800'
              : status === 'declined' ? 'bg-red-50 text-red-700'
                : 'bg-amber-50 text-amber-800'}`} data-testid={`cgm-passkey-reset-status-${status || 'unknown'}`}>
            {status === 'approved'
              ? 'Your organizer approved this reset. Press Generate new passkey now.'
              : status === 'declined'
                ? 'Your organizer declined this request. Your current passkey still works — send a new request if you still need one.'
                : 'Waiting for your organizer to approve it. Press Generate again after they approve.'}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void generate()}
            className="cgm-primary-button w-full"
            data-testid="cgm-passkey-reset-generate"
          >
            {busy ? 'Checking…' : '🔑 Generate new passkey'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => { setClaimCode(''); setStatus(''); setInfo(null); setError(null); remember(null); }}
            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-black uppercase tracking-wider text-slate-500 hover:bg-slate-50"
            data-testid="cgm-passkey-reset-restart"
          >
            Send a new request instead
          </button>
        </div>
      )}

      {info && <p role="status" aria-live="polite" aria-atomic="true" className="rounded-xl bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700">{info}</p>}
      {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-xs font-semibold text-red-600" data-testid="cgm-passkey-reset-error">{error}</p>}
    </div>
  );
};

const AuthScreen = ({ inviteCode, onAuthenticated }: { inviteCode: string | null; onAuthenticated: (session: CgmStudentSession) => void }) => {
  const [mode, setMode] = useState<'register' | 'login' | 'join'>(inviteCode ? 'join' : 'login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [issuedPasskey, setIssuedPasskey] = useState<string | null>(null);
  // Everything on file for the just-registered student, shown together with
  // the one-time passkey so they can confirm what the school recorded.
  const [revealDetails, setRevealDetails] = useState<any>(null);

  // register fields
  const [classCode, setClassCode] = useState('');
  const [indexNumber, setIndexNumber] = useState('');
  const [entryPassword, setEntryPassword] = useState('');
  // login fields — prefilled from this device's remembered account, so a
  // returning student only ever types the passkey (never the identifier).
  const [identifierType, setIdentifierType] = useState<'index_number' | 'phone'>(
    () => lastRememberedAccount()?.identifierType || 'index_number',
  );
  const [identifier, setIdentifier] = useState(() => lastRememberedAccount()?.identifier || '');
  const [passkey, setPasskey] = useState('');
  // Every account this device signed in as; the last one is pre-selected.
  const [accounts, setAccounts] = useState<RememberedAccount[]>(() => listRememberedAccounts());
  const [activeAccountKey, setActiveAccountKey] = useState<string | null>(() => lastRememberedAccount()?.key || null);
  // The eye button on the passkey field — opt-in, off by default.
  const [showPasskey, setShowPasskey] = useState(false);
  // join fields
  const [joinCode, setJoinCode] = useState(inviteCode || '');
  // Invitation continuation: the class an open invitation points at, and a
  // session awaiting the one-time passkey confirmation.
  const [invite, setInvite] = useState<any>(null);
  const [inviteProblem, setInviteProblem] = useState<string | null>(null);
  const [pendingSession, setPendingSession] = useState<CgmStudentSession | null>(null);
  // "Remember me" — always on: a student stays signed in until Sign out.
  const [rememberMe, setRememberMeState] = useState(true);
  // Forgot-passkey: the reset runs from here, BEFORE any session exists.
  const [resetOpen, setResetOpen] = useState(false);
  const [savedReset, setSavedReset] = useState<SavedReset | null>(null);

  useEffect(() => { setSavedReset(readSavedReset()); }, [resetOpen]);

  useEffect(() => {
    if (!inviteCode) return;
    // An individual invitation token (64 hex chars) has no public landing —
    // it is claimed the moment its student authenticates.
    if (/^[0-9a-f]{64}$/i.test(inviteCode.trim())) { setMode('login'); return; }
    let alive = true;
    cgmStudent.invitationInfo(inviteCode.trim()).then((info: any) => {
      if (!alive) return;
      setInvite(info);
      // Guide the (typically new) invited student straight into registration
      // with the class code prefilled — the entry password is still required.
      setClassCode(String(info?.class?.code || ''));
      setMode('register');
    }).catch((failure: any) => {
      if (!alive) return;
      setInviteProblem(failure?.message || 'This invitation is not available right now.');
      setMode('login');
    });
    return () => { alive = false; };
  }, [inviteCode]);

  const identifierLabels: Record<string, string> = {
    index_number: 'Index number',
    phone: 'Telephone number',
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError(null); setMessage(null);
    try { await work(); }
    catch (failure: any) { setError(failure?.message || 'Something went wrong. Try again.'); }
    finally { setBusy(false); }
  };

  // The passkey reveal is its own page: it replaces the registration form
  // completely, shows the permanent passkey once and lists every detail the
  // school has on file for this student.
  if (issuedPasskey) {
    const details = revealDetails || {};
    const detailRows: Array<[string, string]> = [
      ['Full name', String(details.fullName || '').trim() || '—'],
      ['Index number', String(details.indexNumber || indexNumber || '').trim() || '—'],
      ['Telephone', details.phone ? String(details.phone) : 'Not provided'],
      ['Email', details.email ? String(details.email) : 'Not provided'],
      ['Gender', details.gender && details.gender !== 'unknown' ? String(details.gender) : 'Not set'],
      ['Class', [details.className, details.institution].filter(Boolean).join(' · ') || classCode || '—'],
    ];
    return (
      <div className="cgm-auth-wrap" data-testid="cgm-passkey-reveal">
        <p className="text-center text-[10px] font-black uppercase tracking-[0.24em] text-emerald-700">CODE Rx Student Portal</p>
        <div className={`${card} mt-4 border-2 border-amber-300 bg-amber-50/50`}>
          <p className={label}>Passkey issued — shown only on this page</p>
          <h1 className="mt-2 text-2xl font-black tracking-tight text-slate-900">Your permanent passkey</h1>
          <p className="mt-1 text-sm font-medium text-slate-600">Write it down now. It is never shown again and it cannot be re-issued.</p>
          <p className="mt-4 select-all rounded-2xl border-2 border-amber-400 bg-white px-4 py-5 text-center font-mono text-3xl font-black tracking-[0.16em] text-amber-900 sm:text-4xl">{issuedPasskey}</p>
          <div className="mt-5 rounded-2xl border border-slate-200 bg-white px-4 py-4">
            <p className={label}>Your details on file</p>
            <dl className="mt-2 divide-y divide-slate-100">
              {detailRows.map(([key, value]) => (
                <div key={key} className="flex items-baseline justify-between gap-3 py-1.5">
                  <dt className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{key}</dt>
                  <dd className="text-right text-sm font-bold text-slate-800">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-[11px] font-medium text-slate-400">If anything here is wrong, tell your organizer — index numbers can only be corrected by them.</p>
          </div>
          <p className="mt-3 text-[11px] font-semibold text-slate-500">Sign-in needs this passkey together with your index number{details.phone ? ' or telephone number' : ''}.</p>
          {pendingSession ? (
            <button type="button" className="cgm-primary-button mt-4 w-full" onClick={() => onAuthenticated(pendingSession)}>
              I have saved my passkey — continue
            </button>
          ) : (
            <button type="button" className="cgm-primary-button mt-4 w-full" onClick={() => { setIssuedPasskey(null); setMode('login'); }}>
              Go to sign in
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="cgm-auth-wrap">
      <div className={card}>
        <p className={label}>CODE Rx Society</p>
        <h1 className="mt-2 text-2xl font-black tracking-tight text-slate-900">Class &amp; Group Management</h1>
        <p className="mt-1 text-sm font-medium text-slate-500">
          Students sign in with a permanent passkey that looks like <strong>rx30a</strong>, <strong>rx30b</strong> … issued once your registration is approved.
        </p>

        {inviteCode && (
          <div className={`mt-4 rounded-xl border px-4 py-3 ${inviteProblem ? 'border-amber-300 bg-amber-50' : 'border-emerald-200 bg-emerald-50/70'}`} role="status">
            {inviteProblem ? (
              <p className="text-xs font-bold text-amber-700">{inviteProblem} You can still sign in or register below{inviteProblem.includes('expired') || inviteProblem.includes('available') ? ' — ask your organizer for a fresh invitation.' : '.'}</p>
            ) : (
              <>
                <p className="text-xs font-black uppercase tracking-wider text-emerald-700">You are invited</p>
                <p className="mt-0.5 text-sm font-bold text-slate-800">{invite?.class?.name || 'A class'}{invite?.class?.institution ? ` · ${invite.class.institution}` : ''}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-slate-500">
                  {invite?.class?.code ? `Class code ${invite.class.code} · ` : ''}
                  {invite?.invitation?.remainingUses != null ? `${invite.invitation.remainingUses} places left · ` : ''}
                  New here? Register below — your invitation continues automatically after you sign in.
                </p>
              </>
            )}
          </div>
        )}

        {savedReset && !resetOpen && !issuedPasskey && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3" data-testid="cgm-passkey-reset-saved">
            <p className="text-[11px] font-bold text-amber-800">
              <KeyRound className="mr-1 inline h-3.5 w-3.5" />
              {savedReset.status === 'approved'
                ? 'Your organizer approved your passkey reset — collect your new passkey.'
                : 'Your passkey reset is waiting for your organizer.'}
            </p>
            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-black text-amber-800 hover:bg-amber-100"
              data-testid="cgm-passkey-reset-continue"
            >
              Continue reset
            </button>
          </div>
        )}

        <div className="mt-5 flex flex-wrap gap-2" role="tablist" aria-label="Choose an action">
          {([['login', 'Sign in'], ['register', 'Register'], ['join', 'Join a class']] as const).map(([key, text]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={mode === key}
              onClick={() => { setMode(key); setResetOpen(false); setError(null); setMessage(null); }}
              className={`rounded-full px-4 py-2 text-xs font-black uppercase tracking-wider transition ${mode === key ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}`}
            >
              {text}
            </button>
          ))}
        </div>

        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-600">{error}</p>}
        {message && <p role="status" aria-live="polite" aria-atomic="true" className="mt-4 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{message}</p>}

        {resetOpen && (
          <PasskeyResetPanel
            onBack={() => { setResetOpen(false); setError(null); }}
            onDone={(newIdentifier) => {
              // The reset is done: go straight back to a sign-in form with the
              // identifier filled in and the (now dead) passkey field empty.
              setIdentifier(newIdentifier || identifier);
              setIdentifierType(/^[+0-9][0-9\s-]{5,}$/.test(newIdentifier) ? 'phone' : 'index_number');
              setPasskey('');
              setResetOpen(false);
              setMode('login');
              setError(null);
              setMessage('Your passkey was reset. Sign in with the new passkey — it was shown once.');
            }}
          />
        )}

        {!resetOpen && mode === 'login' && accounts.length > 0 && (
          <div className="mt-5" data-testid="cgm-remembered-accounts">
            <p className={label}>Sign in again on this device</p>
            <p className="mt-0.5 text-[11px] font-medium text-slate-400">
              Tap your name — the {identifierLabels[identifierType].toLowerCase()} fills in and you only type the passkey.
              Nobody's passkey is ever stored.
            </p>
            <ul className="mt-2 space-y-1.5">
              {accounts.map((account) => {
                const active = account.key === activeAccountKey;
                return (
                  <li key={account.key} className="flex items-stretch gap-1.5">
                    <button
                      type="button"
                      data-testid={`cgm-remembered-account-${account.key}`}
                      aria-pressed={active}
                      onClick={() => {
                        setActiveAccountKey(account.key);
                        setIdentifierType(account.identifierType);
                        setIdentifier(account.identifier);
                        setPasskey('');
                        setShowPasskey(false);
                        setMode('login');
                        setError(null);
                        setMessage(null);
                      }}
                      className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                        active ? 'border-emerald-400 bg-emerald-50' : 'border-slate-200 bg-white hover:border-emerald-300'
                      }`}
                    >
                      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[11px] font-black ${active ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                        {account.label.replace(/[^A-Za-z ]/g, '').trim().split(/\s+/).slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join('') || 'S'}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold text-slate-800">{account.label}</span>
                        <span className="block truncate text-[11px] font-semibold text-slate-400">
                          {account.identifierType === 'phone' ? 'Telephone' : 'Index'} {account.identifier}
                          {account.className ? ` · ${account.className}` : ''}
                        </span>
                      </span>
                      {active && <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />}
                    </button>
                    <button
                      type="button"
                      aria-label={`Forget ${account.label} on this device`}
                      title="Forget this account on this device"
                      data-testid={`cgm-remembered-account-forget-${account.key}`}
                      onClick={() => {
                        const left = forgetRememberedAccount(account.key);
                        setAccounts(left);
                        if (active) {
                          setActiveAccountKey(left[0]?.key || null);
                          setIdentifier(left[0]?.identifier || '');
                          setIdentifierType(left[0]?.identifierType || 'index_number');
                          setPasskey('');
                        }
                      }}
                      className="shrink-0 rounded-xl border border-slate-200 bg-white px-2 text-[11px] font-black text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-500"
                    >
                      Forget
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-1.5 text-[10px] font-medium text-slate-400">
              Signing out never forgets you — this list is what brings you straight back.
            </p>
          </div>
        )}

        {!resetOpen && mode === 'login' && (
          <form
            className="mt-5 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                setStudentRemembered(rememberMe);
                const data = await cgmStudent.login({ identifierType, identifier, passkey });
                // Remember AFTER the server accepted the credentials — the
                // account, never the passkey. Turning Remember me off forgets
                // this device instead of adding to it.
                if (rememberMe) {
                  const student = (data as any)?.student || {};
                  const stored = rememberAccount({
                    key: String(student.id || identifier.trim().toLowerCase()),
                    identifierType,
                    identifier: identifier.trim(),
                    label: String(student.fullName || identifier.trim()),
                    className: student.className || null,
                    indexNumber: student.indexNumber || null,
                  });
                  setAccounts(stored);
                  setActiveAccountKey(stored[0]?.key || null);
                } else {
                  forgetAllRememberedAccounts();
                  setAccounts([]);
                  setActiveAccountKey(null);
                }
                onAuthenticated(data.session);
              });
            }}
          >
            <div>
              <label className={label} htmlFor="cgm-identifier-type">Sign in with</label>
              <select id="cgm-identifier-type" className={`${inputClass} mt-1`} value={identifierType} onChange={(event) => setIdentifierType(event.target.value === 'phone' ? 'phone' : 'index_number')}>
                {Object.entries(identifierLabels).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
              </select>
            </div>
            <div>
              <label className={label} htmlFor="cgm-identifier">{identifierLabels[identifierType]}</label>
              <input
                id="cgm-identifier"
                required
                className={`${inputClass} mt-1`}
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                placeholder={identifierType === 'index_number' ? 'PH/PHA/24/0292' : '024 000 0001'}
                autoComplete="username"
              />
              {identifierType === 'index_number' && (
                <p className="mt-1 text-[11px] font-medium text-slate-400">Format trend: <span className="font-mono font-bold text-slate-500">PH/PHA/24/0292</span> — capitals or small letters, with slashes, dashes, dots or spaces all work.</p>
              )}
            </div>
            <div>
              <label className={label} htmlFor="cgm-passkey">Permanent passkey</label>
              <div className="relative mt-1">
                <input
                  id="cgm-passkey"
                  required
                  className={`${inputClass} pr-11 font-mono`}
                  type={showPasskey ? 'text' : 'password'}
                  value={passkey}
                  onChange={(event) => setPasskey(event.target.value)}
                  placeholder="rx30a"
                  autoComplete="current-password"
                  spellCheck={false}
                />
                <button
                  type="button"
                  data-testid="cgm-student-passkey-eye"
                  aria-label={showPasskey ? 'Hide the passkey' : 'Show the passkey'}
                  aria-pressed={showPasskey}
                  title={showPasskey ? 'Hide the passkey' : 'Show the passkey'}
                  onClick={() => setShowPasskey((shown) => !shown)}
                  className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-xl text-slate-400 transition hover:text-emerald-700"
                >
                  {showPasskey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1 text-[11px] font-medium text-slate-400">
                {showPasskey ? 'Showing your passkey — press the eye to hide it again.' : 'Hidden as you type. Press the eye to check what you typed.'}
              </p>
            </div>
            <div
              className="flex items-center justify-between gap-3 rounded-xl border border-emerald-100 bg-emerald-50/60 px-4 py-2.5"
              data-testid="cgm-student-remember-me"
            >
              <div className="min-w-0">
                <label htmlFor="cgm-student-remember-me" className="block text-xs font-black text-emerald-900">Remember me</label>
                <p className="mt-0.5 text-[11px] font-medium leading-snug text-emerald-700">
                  {rememberMe
                    ? 'You stay signed in until you sign out — and after signing out, your account is still here to tap.'
                    : 'You will be signed out when this tab closes, and this device forgets your account.'}
                </p>
              </div>
              <button
                type="button"
                id="cgm-student-remember-me"
                role="switch"
                aria-checked={rememberMe}
                aria-label="Remember me — keep me signed in on this device"
                onClick={() => { setRememberMeState((on) => !on); setStudentRemembered(!rememberMe); }}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 ${rememberMe ? 'bg-emerald-600' : 'bg-slate-300'}`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${rememberMe ? 'translate-x-6' : 'translate-x-1'}`}
                />
              </button>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
              <button type="submit" disabled={busy} className="cgm-primary-button flex-1">
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
              <button
                type="button"
                onClick={() => { setResetOpen(true); setError(null); setMessage(null); }}
                disabled={busy}
                className="rounded-xl border border-emerald-200 bg-white px-4 py-2.5 text-xs font-black uppercase tracking-wider text-emerald-700 transition hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-50"
                data-testid="cgm-student-passkey-reset-open"
                title="Lost or forgot your passkey? Ask your organizer for a reset."
              >
                <KeyRound className="mr-1 inline h-3.5 w-3.5" /> Reset passkey
              </button>
            </div>
            <p className="text-[11px] font-medium text-slate-400">
              Forgot your passkey? Press <span className="font-bold text-slate-500">Reset passkey</span> — your organizer
              approves it, then you generate the new one here.
            </p>
          </form>
        )}

        {!resetOpen && mode === 'register' && (
          <form
            className="mt-5 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const data = await cgmStudent.register({ classCode, indexNumber, entryPassword });
                if ((data as any)?.passkey) {
                  setIssuedPasskey(String((data as any).passkey));
                  setRevealDetails((data as any)?.student || { indexNumber });
                }
                if ((data as any)?.session) {
                  // Automatic approval: authenticated at once. If a passkey was
                  // just issued we stay here until the student confirms they
                  // saved it — it is never shown again.
                  const session = (data as any).session as CgmStudentSession;
                  const registered = (data as any)?.student || {};
                  // Registering IS a sign-in, so the device remembers them too —
                  // that is how the next visit starts from their tile.
                  if (rememberMe) {
                    const stored = rememberAccount({
                      key: String(registered.id || `index:${String(indexNumber).trim().toLowerCase()}`),
                      identifierType: 'index_number',
                      identifier: String(registered.indexNumber || indexNumber).trim(),
                      label: String(registered.fullName || indexNumber),
                      className: registered.className || null,
                      indexNumber: registered.indexNumber || indexNumber,
                    });
                    setAccounts(stored);
                    setActiveAccountKey(stored[0]?.key || null);
                  }
                  if ((data as any)?.passkey) setPendingSession(session);
                  else onAuthenticated(session);
                  setMessage(String((data as any)?.message || 'You are in.'));
                  return;
                }
                setMessage(`${String((data as any)?.message || 'Registration received.')} Once it is approved, sign in and any invitation you opened continues automatically.`);
              });
            }}
          >
            <div>
              <label className={label} htmlFor="cgm-class-code">Class code</label>
              <input id="cgm-class-code" required className={`${inputClass} mt-1 font-mono`} value={classCode} onChange={(event) => setClassCode(event.target.value)} placeholder="CRX-CLS-0001" />
            </div>
            <div>
              <label className={label} htmlFor="cgm-index">Your index number</label>
              <input id="cgm-index" required className={`${inputClass} mt-1`} value={indexNumber} onChange={(event) => setIndexNumber(event.target.value)} placeholder="PH/PHA/24/0292" />
              <p className="mt-1 text-[11px] font-medium text-slate-400">Format trend: <span className="font-mono font-bold text-slate-500">PH/PHA/24/0292</span> — capitals or small letters, with slashes, dashes, dots or spaces all work.</p>
            </div>
            <div>
              <label className={label} htmlFor="cgm-entry">Shared class entry password</label>
              <input id="cgm-entry" required type="password" className={`${inputClass} mt-1`} value={entryPassword} onChange={(event) => setEntryPassword(event.target.value)} />
              <p className="mt-1 text-[11px] font-medium text-slate-400">From your organizer. It is only for registration — never your login.</p>
            </div>
            <button type="submit" disabled={busy} className="cgm-primary-button w-full">
              {busy ? 'Submitting…' : 'Submit registration'}
            </button>
            <p className="text-[11px] font-medium text-slate-400">Depending on the class settings, your organizer reviews registrations or they are approved automatically. Approved students receive a permanent passkey on its own page, shown once.</p>
          </form>
        )}

        {!resetOpen && mode === 'join' && (
          <form
            className="mt-5 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                const session = studentSession.read();
                if (!session) {
                  const info = await cgmStudent.invitationInfo(joinCode.trim()).catch(() => null);
                  if (!info) throw new CgmError('This invitation is not available. Ask your organizer for a fresh one.', 404);
                  setInvite(info);
                  setClassCode(String(info?.class?.code || ''));
                  setMessage(`Invitation for ${info.class?.name || 'a class'} is valid. Register (or sign in) below — the invitation continues automatically.`);
                  setMode('register');
                  return;
                }
                const data = await cgmStudent.claimInvitation(joinCode.trim());
                setMessage(String((data as any)?.message || 'Done.'));
              });
            }}
          >
            <div>
              <label className={label} htmlFor="cgm-join-code">Invitation code</label>
              <input id="cgm-join-code" required className={`${inputClass} mt-1 font-mono`} value={joinCode} onChange={(event) => setJoinCode(event.target.value)} />
            </div>
            <button type="submit" disabled={busy} className="cgm-primary-button w-full">{busy ? 'Checking…' : 'Use invitation'}</button>
          </form>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Student shell + views
// ---------------------------------------------------------------------------

// Short-lived invitation continuation. GENERAL codes (shareable, not secret)
// may ride through sessionStorage so a page refresh or an approval wait keeps
// the context; INDIVIDUAL tokens are identity-bound secrets and live in
// memory only. Cleared on completion, cancellation, sign-out or expiry.
const INVITE_CONTINUATION_KEY = 'codeRx_cgmInviteContinuation';
const INVITE_CONTINUATION_TTL_MS = 10 * 60_000;
type InviteContinuation = { code: string; individual: boolean; expiresAt: number };
const toContinuation = (rawCode: string): InviteContinuation => {
  const code = String(rawCode || '').trim();
  return { code, individual: /^[0-9a-f]{64}$/i.test(code), expiresAt: Date.now() + INVITE_CONTINUATION_TTL_MS };
};
const readContinuation = (): InviteContinuation | null => {
  try {
    const raw = sessionStorage.getItem(INVITE_CONTINUATION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as InviteContinuation;
    if (!parsed?.code || Number(parsed.expiresAt) <= Date.now()) {
      sessionStorage.removeItem(INVITE_CONTINUATION_KEY);
      return null;
    }
    return parsed;
  } catch { return null; }
};
const clearContinuation = () => { try { sessionStorage.removeItem(INVITE_CONTINUATION_KEY); } catch { /* private mode */ } };

/**
 * A notification is only useful if tapping it lands where it happened. These
 * are the addresses the server writes into student notifications:
 *
 *   #class-groups/student/activity/<activityId>
 *   #class-groups/student/leader?group=<groupId>
 *   #class-groups/student/notifications
 *
 * Anything else (or a link written by an older build) is simply ignored — the
 * student lands on the overview, never on a dead page.
 */
type StudentDeepLink =
  | { kind: 'activity'; activityId: number }
  | { kind: 'leader'; groupId: number | null }
  | { kind: 'notifications' }
  | null;

const parseStudentDeepLink = (hash: string): StudentDeepLink => {
  const raw = String(hash || '').replace(/^#/, '');
  if (!raw.startsWith('class-groups/student/')) return null;
  const rest = raw.slice('class-groups/student/'.length);
  const [pathPart, queryPart] = rest.split('?');
  const query = new URLSearchParams(queryPart || '');
  const activity = /^activity\/(\d+)$/.exec(pathPart);
  if (activity) return { kind: 'activity', activityId: Number(activity[1]) };
  if (pathPart === 'leader') {
    const groupId = Number(query.get('group'));
    return { kind: 'leader', groupId: Number.isInteger(groupId) && groupId > 0 ? groupId : null };
  }
  if (pathPart === 'notifications') return { kind: 'notifications' };
  return null;
};

export const StudentPortal = ({ inviteCode, voteTarget, leaderTarget, onExit }: { inviteCode: string | null; voteTarget?: number | null; leaderTarget?: number | null; onExit: () => void }) => {
  useCgmNoZoom();
  const [session, setSession] = useState<CgmStudentSession | null>(() => studentSession.read());
  // M15 follow-up — when the platform ends a session (expired, revoked, or a
  // passkey reset), the student is told in one sentence rather than dropped on a
  // bare form. SAMPLING uses the same session, so this is the message they see
  // when its calls start being refused.
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [me, setMe] = useState<any>(null);
  // M15 — the section the student is reading is remembered in the query string,
  // so a refresh (or a phone that drops the tab) returns them to the SAMPLING
  // tab it was on instead of dropping them back on Overview. The student
  // portal's own hash address is untouched.
  const [section, setSection] = useState<Section>(() => {
    const fromUrl = readQueryParam('student');
    return SECTIONS.some(([key]) => key === fromUrl) ? (fromUrl as Section) : 'home';
  });
  useEffect(() => {
    writeQueryParam('student', section === 'home' ? null : section);
  }, [section]);
  const [openClassId, setOpenClassId] = useState<number | null>(null);
  const [openActivityId, setOpenActivityId] = useState<number | null>(null);
  // A leader's console is opened for ONE of their own groups.
  const [openLeaderGroupId, setOpenLeaderGroupId] = useState<number | null>(null);
  const [leaderSeatCount, setLeaderSeatCount] = useState<number | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  // Tapping/clicking anywhere off the navigation closes it; Escape closes too.
  useOutsideDismiss(navOpen, () => setNavOpen(false), '.cgm-sidenav, .cgm-nav-toggle');
  const [loading, setLoading] = useState(true);
  const [pendingInvite, setPendingInvite] = useState<InviteContinuation | null>(() => (inviteCode ? toContinuation(inviteCode) : readContinuation()));
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);
  const claimedInvites = useRef(new Set<string>());

  // General codes survive a refresh via a short-lived sessionStorage entry;
  // individual tokens never touch storage.
  useEffect(() => {
    if (!pendingInvite) { clearContinuation(); return; }
    if (pendingInvite.individual) return;
    try { sessionStorage.setItem(INVITE_CONTINUATION_KEY, JSON.stringify(pendingInvite)); } catch { /* private mode */ }
  }, [pendingInvite]);



  // A notification tap (or a bookmark) carries the destination in the address.
  // It is consumed once, then cleared from the hash so a refresh does not
  // re-navigate over whatever the student is doing by then.
  const consumeDeepLink = useCallback((hash: string) => {
    const link = parseStudentDeepLink(hash);
    if (!link) return;
    if (link.kind === 'notifications') { setSection('notifications'); }
    if (link.kind === 'activity') { setSection('groups'); setOpenActivityId(link.activityId); }
    if (link.kind === 'leader') { setSection('leader'); setOpenLeaderGroupId(link.groupId); }
    try { window.history.replaceState(null, '', '#class-groups/student'); } catch { /* older browsers */ }
  }, []);

  // System notices for things that happen while the portal is open.
  //
  // The portal already polls the student's own state; when the notice list
  // grows, the newest unseen entries are mirrored to the phone's notification
  // shade (through the service worker, so the app icon and tap-to-open are the
  // real ones). The first read primes the list quietly — nobody gets a burst of
  // old notices the moment they sign in.
  const seenNoticeIds = useRef<Set<number> | null>(null);
  useEffect(() => {
    if (!session) { seenNoticeIds.current = null; return; }
    let alive = true;
    const checkNotices = async () => {
      try {
        const rows: any[] = await cgmStudent.notifications();
        if (!alive || !Array.isArray(rows)) return;
        const ids = new Set<number>(rows.map((row) => Number(row.id)));
        if (seenNoticeIds.current === null) { seenNoticeIds.current = ids; return; }
        const fresh = rows.filter((row) => !seenNoticeIds.current?.has(Number(row.id)) && !row.read_at);
        seenNoticeIds.current = ids;
        if (!isPushEnabled()) return;
        for (const row of fresh.slice(0, 3)) {
          await showSystemNotification(String(row.title || 'CODE Rx'), String(row.body || ''), row.link ? String(row.link) : null);
        }
      } catch { /* a missed ping must never break the portal */ }
    };
    void checkNotices();
    // If this device already agreed to notifications, make sure the server
    // still knows about it (a reinstall, a cleared cache, a new push key).
    if (isPushEnabled() && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      void subscribeToPush(
        () => cgmStudent.pushPublicKey(),
        (subscription) => cgmStudent.pushSubscribe(subscription),
      );
    }
    const timer = window.setInterval(() => { void checkNotices(); }, 60_000);
    const onVisible = () => { if (!document.hidden) void checkNotices(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [session]);

  useEffect(() => {
    consumeDeepLink(window.location.hash);
    const onHash = () => consumeDeepLink(window.location.hash);
    // The service worker tells an open app where a tapped notification points.
    const onWorkerMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data && data.type === 'notification-opened' && typeof data.link === 'string') consumeDeepLink(data.link);
    };
    window.addEventListener('hashchange', onHash);
    navigator.serviceWorker?.addEventListener?.('message', onWorkerMessage);
    return () => {
      window.removeEventListener('hashchange', onHash);
      navigator.serviceWorker?.removeEventListener?.('message', onWorkerMessage);
    };
  }, [consumeDeepLink]);

  const refreshMe = useCallback(async () => {
    try {
      const data = await cgmStudent.me();
      setMe(data);
      // Does this student lead any group? The sidebar entry and the overview
      // tile only exist when the answer is yes.
      cgmStudent.myLeadership()
        .then((result: any) => setLeaderSeatCount(Number(result?.total || 0)))
        .catch(() => setLeaderSeatCount(0));
    } catch (failure: any) {
      if (failure?.status === 401) {
        studentSession.clear();
        setSessionNotice('Your session ended. Sign in again to pick up where you left off — your classes, games and places are still yours.');
        setSession(null);
      }
    } finally { setLoading(false); }
  }, []);

  const continueInvite = useCallback(async (session: CgmStudentSession | null) => {
    if (!session || !pendingInvite || claimedInvites.current.has(pendingInvite.code)) return;
    claimedInvites.current.add(pendingInvite.code);
    try {
      const result: any = await cgmStudent.claimInvitation(pendingInvite.code);
      const state = String((result as any)?.state || '');
      setInviteNotice(
        state === 'joined' ? String((result as any)?.message || 'You joined the class.')
          : state === 'requested' ? String((result as any)?.message || 'Request sent.') + ' You will see the class once the organizer approves it.'
          : String((result as any)?.message || 'Invitation used.'),
      );
    } catch (failure: any) {
      setInviteNotice(failure?.message || 'The invitation could not be used.');
    } finally {
      setPendingInvite(null);
      // Token comparison (object identity would never match a fresh parse):
      // the dashboard must show the joined class without a manual reload.
      if (session?.token && session.token === studentSession.read()?.token) void refreshMe();
    }
  }, [pendingInvite, refreshMe]);

  useEffect(() => { if (session) void refreshMe(); else setLoading(false); }, [session, refreshMe]);
  // An organizer's voting link sends the student straight to the election
  // after sign-in.
  // The focus can be cleared locally without touching the link that opened us.
  const [voteFocus, setVoteFocus] = useState<number | 'cleared' | null>(null);
  const [leaderFocus, setLeaderFocus] = useState<number | 'cleared' | null>(null);
  const effectiveVoteFocus = voteFocus === 'cleared' ? null : (voteFocus ?? voteTarget ?? null);
  const effectiveLeaderFocus = leaderFocus === 'cleared' ? null : (leaderFocus ?? leaderTarget ?? null);
  useEffect(() => { if (voteTarget) setSection('elections'); }, [voteTarget]);
  useEffect(() => { if (leaderTarget) setSection('elections'); }, [leaderTarget]);

  if (!session) {
    return (
      <>
        {sessionNotice && (
          <div
            role="status"
            data-testid="cgm-session-ended"
            className="mx-auto mt-4 w-full max-w-2xl rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-900 shadow-sm"
          >
            {sessionNotice}
          </div>
        )}
        <AuthScreen inviteCode={inviteCode} onAuthenticated={(next) => {
          setSessionNotice(null);
          setSession(next);
          void refreshMe();
          void continueInvite(next);
        }} />
      </>
    );
  }

  const unread = Number(me?.unreadNotifications || 0);

  return (
    <div className="cgm-shell">
      <OfflineBanner />
      <header className="cgm-topbar">
        <div className="flex items-center gap-3">
          <button
            type="button"
            className="cgm-nav-toggle"
            data-testid="cgm-portal-nav-toggle"
            onClick={() => setNavOpen((open) => !open)}
            aria-expanded={navOpen}
            aria-controls="cgm-portal-nav"
            aria-label={navOpen ? 'Hide the portal navigation' : 'Show the portal navigation'}
          >
            <Users className="h-4 w-4" />
          </button>
          <img src="/CGP.jpg" alt="Classes & Groups" className="h-9 w-9 rounded-xl object-cover object-[50%_38%] shadow-sm ring-1 ring-emerald-900/20" loading="lazy" decoding="async" />
          <div>
            <p className="text-sm font-black text-slate-900">CODE Rx Student Portal</p>
            <p className="text-[11px] font-semibold text-slate-400">{me?.student?.fullName || '…'} · {me?.student?.indexNumber || ''}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {/* A way home from inside the portal — Class & Groups is one address,
              the society's website is another, and students should not have to
              edit the address bar to get back to it. */}
          <a
            href="/"
            data-testid="cgm-student-visit-website"
            className="mini-button"
            title="Open the CODE Rx website"
          >
            <Compass className="mr-1 inline h-3.5 w-3.5" /> Visit CODE Rx
          </a>
          <button type="button" className="mini-button" onClick={() => { void cgmStudent.logout(); studentSession.clear(); clearContinuation(); setPendingInvite(null); setSession(null); setMe(null); }}>
            <LogOut className="mr-1 inline h-3.5 w-3.5" /> Sign out
          </button>
          <button type="button" className="mini-button" onClick={onExit}>Exit</button>
        </div>
      </header>
      {inviteNotice && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3">
          <p className="text-sm font-bold text-emerald-800">{inviteNotice}</p>
          <button type="button" className="mini-button" onClick={() => setInviteNotice(null)}>Dismiss</button>
        </div>
      )}


      <SkipLink />
      <div className="cgm-body">
        <nav id="cgm-portal-nav" className={`cgm-sidenav ${navOpen ? 'cgm-sidenav--open' : ''}`} aria-label="Student navigation">
          {SECTIONS.filter(([key]) => key !== 'leader' || Number(leaderSeatCount || 0) > 0).map(([key, text, Icon]) => (
            <div key={key}>
              {key === 'classes' && <p className="px-3 pb-1 pt-3 text-[9px] font-black uppercase tracking-[.18em] text-slate-400">My Classes</p>}
              {key === 'class-collections' && <p className="px-3 pb-1 pt-3 text-[9px] font-black uppercase tracking-[.18em] text-slate-400">Shared Workspaces</p>}
              {key === 'sampling' && <p className="px-3 pb-1 pt-3 text-[9px] font-black uppercase tracking-[.18em] text-slate-400">My CODE Rx</p>}
              {key === 'leader' && Number(leaderSeatCount || 0) <= 0
                && <p className="px-3 pb-1 pt-3 text-[9px] font-black uppercase tracking-[.18em] text-slate-400">My CODE Rx</p>}
              <button
                type="button"
                onClick={() => { setSection(key); setOpenClassId(null); setOpenActivityId(null); setNavOpen(false); }}
                aria-current={section === key ? 'page' : undefined}
                className={`cgm-side-link ${section === key ? 'cgm-side-link--active' : ''} ${key === 'sampling' ? 'cgm-side-link--feature' : ''}`}
                data-testid={`student-nav-${key}`}
                data-feature={key === 'sampling' ? 'sampling' : undefined}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="flex-1 text-left">
                  {text}
                  {key === 'sampling' && (
                    <span className="mt-0.5 block text-[9px] font-black uppercase tracking-[0.14em] opacity-70">
                      Create, join, play
                    </span>
                  )}
                </span>
                {key === 'notifications' && unread > 0 && (
                  <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-black text-white">{unread}</span>
                )}
              </button>
            </div>
          ))}
        </nav>

        <main className="cgm-main" id="cgm-main-content" tabIndex={-1} aria-label="Your Class & Groups portal">
          {loading && <p className="text-sm font-semibold text-slate-400">Loading your portal…</p>}
          {!loading && section === 'home' && (
            <StudentHome
              me={me}
              onOpenClass={(id) => { setOpenClassId(id); setSection('classes'); }}
              onOpenGroups={() => { setOpenActivityId(null); setSection('groups'); }}
              onOpenLeader={Number(leaderSeatCount || 0) > 0 ? () => { setOpenLeaderGroupId(null); setSection('leader'); } : undefined}
            />
          )}
          {!loading && section === 'classes' && (openClassId
            ? <ClassDetailView classId={openClassId} onBack={() => setOpenClassId(null)} onOpenActivity={(id) => { setOpenActivityId(id); setSection('groups'); }} me={me} onGenderSet={refreshMe} />
            : <MyClassesView me={me} onOpen={(id) => setOpenClassId(id)} onRefresh={refreshMe} inviteCode={inviteCode} />)}
          {section === 'sampling' && (
            <div data-testid="student-sampling" className="min-w-0">
              {/*
                M15 follow-up — the Class & Group Management session this student
                already signed in with is the SAMPLING credential. The dashboard
                opens directly (no member login, no passkey re-entry), and if the
                session has ended the student is returned to the CGM sign-in they
                own — never to a member form and never to a silent guest view.
              */}
              <SamplingPortal
                actor="student"
                studentName={me?.student?.full_name || undefined}
                onSessionExpired={() => {
                  studentSession.clear();
                  clearContinuation();
                  setPendingInvite(null);
                  setSession(null);
                  setMe(null);
                }}
              />
            </div>
          )}
          {!loading && section === 'groups' && <MyGroupsView me={me} openActivityId={openActivityId} onOpenActivity={setOpenActivityId} onChanged={refreshMe} />}
          {!loading && (section === 'class-collections' || section === 'group-collections') && (
            <StudentCollectionsView
              kind={section === 'class-collections' ? 'classes' : 'groups'}
              onOpenActivity={(id) => { setOpenActivityId(id); setSection('groups'); }}
              onOpenClass={(id) => { setOpenClassId(id); setSection('classes'); }}
            />
          )}
          {!loading && section === 'leader' && (openLeaderGroupId
            ? <LeaderConsole
                groupId={openLeaderGroupId}
                onBack={() => { setOpenLeaderGroupId(null); void refreshMe(); }}
                onChanged={() => { void refreshMe(); }}
              />
            : <LeaderSeatList onOpen={(groupId) => setOpenLeaderGroupId(groupId)} onChanged={refreshMe} />)}
          {!loading && section === 'elections' && (
            <MyElectionsView
              focusElectionId={effectiveVoteFocus}
              onClearFocus={() => setVoteFocus('cleared')}
              leaderElectionId={effectiveLeaderFocus}
              onClearLeader={() => setLeaderFocus('cleared')}
            />
          )}
          {!loading && section === 'attendance' && <AttendanceView />}
          {!loading && section === 'calendar' && <CalendarView />}
          {!loading && section === 'notifications' && <NotificationsView onChanged={refreshMe} onOpenLink={consumeDeepLink} />}
          {!loading && section === 'profile' && <ProfileView me={me} onChanged={refreshMe} />}
          {!loading && section === 'history' && <HistoryView me={me} />}
        </main>
      </div>
    </div>
  );
};

const StudentCollectionsView = ({ kind, onOpenActivity, onOpenClass }: {
  kind: 'classes' | 'groups';
  onOpenActivity: (activityId: number) => void;
  onOpenClass: (classId: number) => void;
}) => {
  const [collections, setCollections] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [attachmentBusyId, setAttachmentBusyId] = useState<number | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    cgmStudent.collections().then((rows: any[]) => {
      if (live) { setCollections(Array.isArray(rows) ? rows : []); setError(null); }
    }).catch((failure: any) => {
      if (live) setError(failure?.message || 'Shared workspaces could not be loaded. Try again.');
    }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  const visible = collections.filter((collection) => collection.kind === kind);
  const openCollection = async (id: number) => {
    setSelectedId(id); setDetail(null); setDetailLoading(true); setError(null);
    try {
      const workspace: any = await cgmStudent.collection(id);
      let sharedAnnouncements: any[] = [];
      try { sharedAnnouncements = await cgmStudent.collectionAnnouncements(id) as any[]; } catch { /* the workspace remains available if the notice feed is temporarily unavailable */ }
      setDetail({ ...workspace, sharedAnnouncements: Array.isArray(sharedAnnouncements) ? sharedAnnouncements : [] });
    }
    catch (failure: any) {
      setError(failure?.status === 404
        ? 'Your source membership changed, so this workspace is no longer available to your account.'
        : failure?.message || 'This shared workspace could not be opened. Try again.');
    } finally { setDetailLoading(false); }
  };
  const heading = kind === 'classes' ? 'Class Collections' : 'Group Collections';
  const iconStyle = kind === 'classes' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800';

  if (selectedId !== null) {
    const included = detail?.sources || { classes: [], groups: [] };
    const includedSources: any[] = kind === 'classes' ? included.classes : included.groups;
    const accessSources: any[] = detail?.accessSources || [];
    const students: any[] = detail?.students || [];
    const activities: any[] = detail?.activities || [];
    const sharedActivities: any[] = detail?.sharedActivities || [];
    const announcements: any[] = detail?.announcements || [];
    return (
      <div className="space-y-4" data-testid="student-collection-detail">
        <button type="button" onClick={() => { setSelectedId(null); setDetail(null); setError(null); }} className="mini-button" data-testid="student-collection-back"><ArrowLeft className="mr-1 inline h-4 w-4" /> {heading}</button>
        {detailLoading ? <div className={`${card} animate-pulse`} aria-live="polite" aria-busy="true"><div className="h-7 w-1/2 rounded bg-slate-100" /><div className="mt-4 h-24 rounded-xl bg-slate-50" /><span className="sr-only">Checking your active source membership…</span></div> : error ? <div className={card}><p role="alert" className="text-sm font-semibold text-rose-700">{error}</p><button type="button" className="mini-button mt-3" onClick={() => void openCollection(selectedId)}>Check access again</button></div> : detail && (
          <>
            <section className="student-shared-dark-surface relative overflow-hidden rounded-[1.6rem] bg-gradient-to-br from-emerald-950 via-emerald-800 to-teal-700 p-5 text-white shadow-lg sm:p-7" data-testid="student-collection-hero">
              <div aria-hidden="true" className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full border-[1.2rem] border-white/10" />
              <div className="relative flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-3xl">
                  <p className="text-[10px] font-black uppercase tracking-[.2em] text-emerald-100">Shared workspace · {kind === 'classes' ? 'class collection' : 'group collection'}</p>
                  <h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">{detail.name}</h1>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-emerald-50">{detail.description || 'A shared view connected to original CODE Rx spaces.'}</p>
                </div>
                <div className="rounded-2xl border border-white/15 bg-white/10 px-4 py-3 text-right">
                  <p className="text-[9px] font-black uppercase tracking-[.17em] text-emerald-100">Combined students</p>
                  <p className="mt-1 text-3xl font-black">{Number(detail.studentCount || 0)}</p>
                  <p className="text-[10px] text-emerald-100">counted once each</p>
                </div>
              </div>
              <div className="relative mt-5 rounded-xl border border-white/15 bg-white/10 px-4 py-3">
                <p className="text-[10px] font-black uppercase tracking-[.16em] text-emerald-100">Why you can access this</p>
                <p className="mt-1 text-sm font-semibold text-white">Your existing account has an active {kind === 'classes' ? 'class membership' : 'group assignment and class membership'} in {accessSources.length ? accessSources.map((source) => source.kind === 'class' ? `${source.className} (${source.classCode})` : `${source.groupName || `Group ${source.position}`} · ${source.activityName} · ${source.className}`).join('; ') : 'an included original space'}.</p>
                <p className="mt-1 text-xs text-emerald-100">Access is checked against your current source membership whenever the workspace is opened. This does not create a new class, group, leader role, or student account.</p>
              </div>
            </section>

            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(18rem,.9fr)]">
              <div className="space-y-4">
                <section className={card} aria-labelledby="student-collection-sources">
                  <p className={label}>Original spaces · not copied</p>
                  <h2 id="student-collection-sources" className="mt-1 text-lg font-black text-slate-900">Included {kind === 'classes' ? 'classes' : 'groups'}</h2>
                  <p className="mt-1 text-xs leading-5 text-slate-500">These remain the original CGM spaces. Your shared view links to them; it does not move your membership or records.</p>
                  <ul className="mt-4 space-y-2">
                    {includedSources.map((source: any) => {
                      const sourceId = Number(kind === 'classes' ? source.class_id : source.group_id);
                      const labelText = kind === 'classes' ? `${source.name} · ${source.code || 'Class'} · ${source.institution || ''}` : `${source.group_name || `Group ${source.position}`} · ${source.activity_name} · ${source.class_name} (${source.class_code})`;
                      const isAccessSource = accessSources.some((entry: any) => Number(kind === 'classes' ? entry.classId : entry.groupId) === sourceId);
                      return <li key={sourceId} className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <span className="min-w-0"><span className="block text-[9px] font-black uppercase tracking-[.15em] text-slate-400">Original {kind === 'classes' ? 'class' : 'group'}{kind === 'groups' ? ` · ${source.activity_name || 'activity'}` : ''}</span><span className="mt-1 block text-sm font-bold text-slate-800">{labelText}</span></span>
                        <span className={`inline-flex w-fit shrink-0 items-center rounded-full px-2.5 py-1 text-[10px] font-black ${isAccessSource ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>{isAccessSource ? 'Your active source' : 'Included source'}</span>
                      </li>;
                    })}
                  </ul>
                </section>

                <section className={card} aria-labelledby="student-collection-activities">
                  <p className={label}>Original activity feeds</p>
                  <h2 id="student-collection-activities" className="mt-1 text-lg font-black text-slate-900">Available activities</h2>
                  {activities.length || sharedActivities.length ? <div className="mt-3 space-y-2">
                    {sharedActivities.map((activity: any) => <article key={`shared-${activity.id}`} className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 sm:flex-row sm:items-center sm:justify-between" data-testid="student-shared-activity">
                      <div className="min-w-0"><p className="text-[9px] font-black uppercase tracking-[.15em] text-emerald-800">Collection activity · independent groups</p><p className="mt-1 text-sm font-black text-slate-900">{activity.name}</p><p className="mt-1 text-xs font-semibold text-slate-600">{activity.type} · {activity.status} · {activity.strategy.replaceAll('_', ' ')}</p>{activity.description && <p className="mt-1 text-xs leading-5 text-slate-600">{activity.description}</p>}</div>
                      <button type="button" className="mini-button shrink-0 justify-center" onClick={() => onOpenActivity(Number(activity.id))}>Open shared activity <ChevronRight className="ml-1 inline h-3.5 w-3.5" /></button>
                    </article>)}
                    {activities.map((activity: any) => <article key={activity.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0"><p className="text-sm font-black text-slate-900">{activity.name}</p><p className="mt-1 text-xs font-semibold text-slate-500">{activity.sourceLabel} · {activity.type} · {activity.status}</p>{activity.description && <p className="mt-1 text-xs leading-5 text-slate-600">{activity.description}</p>}</div>
                      <button type="button" className="mini-button shrink-0 justify-center" onClick={() => onOpenActivity(Number(activity.id))}>Open original activity <ChevronRight className="ml-1 inline h-3.5 w-3.5" /></button>
                    </article>)}
                  </div> : <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">No activities are currently available through your included original spaces.</p>}
                </section>

                <section className={card} aria-labelledby="student-collection-announcements">
                  <p className={label}>Relevant updates · original authors</p>
                  <h2 id="student-collection-announcements" className="mt-1 flex items-center gap-2 text-lg font-black text-slate-900"><Megaphone className="h-4 w-4 text-emerald-700" /> Announcements</h2>
                  {attachmentError && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">{attachmentError}</p>}
                  {announcements.length || (detail.sharedAnnouncements || []).length ? <div className="mt-3 space-y-3">{(detail.sharedAnnouncements || []).map((notice: any) => <article key={`collection-announcement-${notice.id}`} className="rounded-xl border border-amber-200 bg-amber-50/60 p-4" data-testid="student-collection-announcement">
                    <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-sm font-black text-slate-900">{notice.title}</p><p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-amber-800">Collection announcement · {notice.sourceLabel}</p></div><time className="text-[10px] font-semibold text-slate-400">{formatDate(notice.createdAt)}</time></div>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">{notice.body}</p><p className="mt-2 text-[10px] font-semibold text-slate-500">Posted by {notice.createdBy || 'Organizer'}</p>
                  </article>)}{announcements.map((notice: any) => <article key={notice.id} className="rounded-xl border border-emerald-100 bg-emerald-50/40 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-sm font-black text-slate-900">{notice.title}</p><p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-emerald-800">Original source · {notice.sourceLabel}{notice.activityName ? ` · ${notice.activityName}` : ''}</p></div><time className="text-[10px] font-semibold text-slate-400">{formatDate(notice.createdAt)}</time></div>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">{notice.body}</p><p className="mt-2 text-[10px] font-semibold text-slate-500">Posted by {notice.authorLabel || 'Organizer'}</p>
                    {notice.attachmentUrl && <button type="button" disabled={attachmentBusyId === Number(notice.id)} className="mt-3 inline-flex text-xs font-black text-emerald-800 underline disabled:opacity-50" onClick={async () => { setAttachmentError(null); setAttachmentBusyId(Number(notice.id)); try { await cgmStudent.downloadAnnouncementAttachment(Number(notice.id), notice.attachmentName); } catch (failure: any) { setAttachmentError(failure?.message || 'The announcement attachment could not be downloaded.'); } finally { setAttachmentBusyId(null); } }}>{attachmentBusyId === Number(notice.id) ? 'Downloading…' : `Download attachment${notice.attachmentName ? ` · ${notice.attachmentName}` : ''}`}</button>}
                  </article>)}</div> : <p className="mt-3 rounded-xl bg-slate-50 p-4 text-sm text-slate-500">No announcements are available to your current source memberships.</p>}
                </section>
              </div>

              <aside className="space-y-4">
                <section className={card} aria-labelledby="student-collection-directory">
                  <p className={label}>Deduplicated directory</p>
                  <h2 id="student-collection-directory" className="mt-1 text-lg font-black text-slate-900">People in this workspace <span className="text-sm font-bold text-slate-400">({students.length})</span></h2>
                  <p className="mt-1 text-xs leading-5 text-slate-500">Each student appears once. Their original class or group memberships remain visible here; contact details and account credentials are not shared.</p>
                  <ul className="mt-3 max-h-[34rem] space-y-2 overflow-y-auto pr-1">{students.map((student: any) => <li key={student.studentId} className="rounded-xl border border-slate-100 bg-white p-3" data-testid="student-collection-directory-entry">
                    <p className="text-sm font-bold text-slate-800">{student.fullName}</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">{(student.originalSources || []).map((source: any, index: number) => <span key={`${source.kind}-${source.classId}-${source.groupId || index}`} className="rounded-full bg-slate-100 px-2 py-1 text-[9px] font-bold text-slate-600">{source.kind === 'group' ? `${source.groupName || `Group ${source.position}`} · ${source.activityName}` : source.className}</span>)}</div>
                  </li>)}</ul>
                </section>
                <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
                  <p className="text-[10px] font-black uppercase tracking-[.16em] text-amber-900">Original records stay put</p>
                  <p className="mt-1 text-xs leading-5 text-amber-950">Activities, attendance, reports and leadership remain attached to their original class or group. A class or group leader does not gain collection-wide authority.</p>
                  {accessSources[0]?.classId && <button type="button" className="mt-3 text-xs font-black text-emerald-800 underline" onClick={() => onOpenClass(Number(accessSources[0].classId))}>Open my original class information</button>}
                </section>
              </aside>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5" data-testid={`student-${kind}-collections`}>
      <section className="student-shared-dark-surface relative overflow-hidden rounded-[1.6rem] bg-gradient-to-br from-emerald-950 via-emerald-800 to-teal-700 p-5 text-white shadow-lg sm:p-7">
        <p className="text-[10px] font-black uppercase tracking-[.2em] text-emerald-100">Shared Workspaces · Student access</p>
        <h1 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">{heading}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-emerald-50">Open workspaces connected to original {kind === 'classes' ? 'classes' : 'activity groups'}. Your existing account and active source membership control access.</p>
      </section>
      <section className={card} aria-labelledby="student-collections-heading">
        <p className={label}>Available to your account</p>
        <h2 id="student-collections-heading" className="mt-1 text-lg font-black text-slate-900">{heading}</h2>
        {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{error} <button type="button" className="underline" onClick={() => { setError(null); setLoading(true); cgmStudent.collections().then((rows: any[]) => setCollections(Array.isArray(rows) ? rows : [])).catch((failure: any) => setError(failure?.message || 'Try again.')).finally(() => setLoading(false)); }}>Retry</button></p>}
        {loading ? <div className="mt-4 grid gap-3 sm:grid-cols-2" aria-live="polite" aria-busy="true"><div className="h-36 animate-pulse rounded-xl bg-slate-100" /><div className="h-36 animate-pulse rounded-xl bg-slate-100" /><span className="sr-only">Checking active memberships…</span></div>
          : visible.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">{visible.map((collection: any) => <button key={collection.id} type="button" onClick={() => void openCollection(Number(collection.id))} className="group rounded-2xl border border-slate-200 bg-white p-4 text-left transition hover:-translate-y-0.5 hover:border-emerald-300 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300" data-testid={`student-collection-card-${collection.id}`}>
            <span className={`grid h-10 w-10 place-items-center rounded-xl ${iconStyle}`}><Layers className="h-5 w-5" /></span>
            <span className="mt-3 block text-base font-black text-slate-900">{collection.name}</span>
            <span className="mt-1 block min-h-10 text-xs leading-5 text-slate-500">{collection.description || 'Shared view over original spaces.'}</span>
            <span className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3"><span className="text-[10px] font-black uppercase tracking-wider text-slate-500">{heading}</span><span className="text-xs font-black text-emerald-800">{collection.studentCount} unique students</span></span>
            <span className="mt-2 block text-[10px] font-semibold text-slate-500">Access through {collection.accessSources?.map((source: any) => source.kind === 'class' ? source.name : `${source.group_name || `Group ${source.position}`} · ${source.activity_name}`).join(', ') || 'an active original membership'}</span>
            <span className="mt-3 inline-flex items-center gap-1 text-xs font-black text-emerald-800 group-hover:gap-2">Open shared workspace <ChevronRight className="h-3.5 w-3.5" /></span>
          </button>)}</div> : !error && <div className="mt-4 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 px-5 py-10 text-center"><Layers className={`mx-auto h-8 w-8 ${kind === 'classes' ? 'text-emerald-700' : 'text-amber-700'}`} /><p className="mt-3 text-sm font-black text-slate-800">No {kind === 'classes' ? 'class' : 'group'} collections available yet</p><p className="mx-auto mt-1 max-w-md text-xs leading-5 text-slate-500">Only approved, active workspaces with a current membership path appear here. Ask your organizer if you expected to see one.</p></div>}
      </section>
    </div>
  );
};

const Empty = ({ icon: Icon, title, text }: { icon: any; title: string; text: string }) => (
  <div className={ `${card} text-center` }>
    <Icon className="mx-auto h-6 w-6 text-emerald-500" />
    <p className="mt-3 text-sm font-black text-slate-800">{title}</p>
    <p className="mt-1 text-xs font-medium text-slate-500">{text}</p>
  </div>
);

/** Every class door gets its OWN stable colour + monogram, so students
 * recognise where each button leads at a glance — navigation by sight. */
const CLASS_ACCENTS = [
  { tile: 'bg-emerald-600', bar: 'bg-emerald-500', chip: 'bg-emerald-50 text-emerald-700', ring: 'hover:border-emerald-300' },
  { tile: 'bg-sky-600', bar: 'bg-sky-500', chip: 'bg-sky-50 text-sky-700', ring: 'hover:border-sky-300' },
  { tile: 'bg-violet-600', bar: 'bg-violet-500', chip: 'bg-violet-50 text-violet-700', ring: 'hover:border-violet-300' },
  { tile: 'bg-amber-500', bar: 'bg-amber-400', chip: 'bg-amber-50 text-amber-700', ring: 'hover:border-amber-300' },
  { tile: 'bg-rose-600', bar: 'bg-rose-500', chip: 'bg-rose-50 text-rose-700', ring: 'hover:border-rose-300' },
  { tile: 'bg-teal-600', bar: 'bg-teal-500', chip: 'bg-teal-50 text-teal-700', ring: 'hover:border-teal-300' },
];
const accentForClass = (code: string) => CLASS_ACCENTS[
  [...String(code || '?')].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % CLASS_ACCENTS.length
];
const monogramOf = (name: string) => (
  String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join('').toUpperCase() || '?'
);

const ClassNavCard = ({ entry, onOpen, detail }: { entry: any; onOpen: () => void; detail?: string }) => {
  const accent = accentForClass(entry.code);
  return (
    <button
      type="button"
      data-testid="cgm-class-nav-card"
      onClick={onOpen}
      aria-label={`Open ${entry.name}`}
      className={`${card} group relative overflow-hidden text-left transition hover:-translate-y-0.5 hover:shadow-lg ${accent.ring}`}
    >
      <span className={`absolute inset-y-0 left-0 w-1.5 ${accent.bar}`} aria-hidden="true" />
      <div className="flex items-start gap-3 pl-2.5">
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl text-sm font-black text-white ${accent.tile}`} aria-hidden="true">
          {monogramOf(entry.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <span className="truncate font-black text-slate-900">{entry.name}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-emerald-500" />
          </span>
          <span className="mt-0.5 block truncate text-xs font-semibold text-slate-500">
            {entry.code} · {detail || entry.institution || '—'}
          </span>
          <span className="mt-2 flex items-center justify-between gap-2">
            <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${entry.member_status === 'active' ? accent.chip : 'bg-red-50 text-red-600'}`}>
              {entry.member_status === 'active' ? 'Active member' : 'Suspended'}
            </span>
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600">Open →</span>
          </span>
        </span>
      </div>
    </button>
  );
};

/**
 * SAMPLING, as a student sees it.
 *
 * The capability is open to every member — no leader seat, class role or
 * passkey decides it. What a student portal session does NOT carry is a CodeRx
 * member token, and SAMPLING's organiser API only answers a member token
 * (or nothing at all, for a guest link). So:
 *
 *   - with a member session in this browser: the real portal, inline, exactly
 *     the same component the member portal renders — never a second portal;
 *   - without one: the honest explanation and the two routes that really work,
 *     instead of an error screen that looks like a bug.
 */
const StudentHome = ({ me, onOpenClass, onOpenGroups, onOpenLeader }: { me: any; onOpenClass: (id: number) => void; onOpenGroups: () => void; onOpenLeader?: () => void }) => {
  const classes: any[] = me?.classes || [];
  const pending = [...(me?.pendingMemberships || []), ...(me?.pendingRegistrations || [])];
  return (
    <div className="space-y-5">
      <div className={card}>
        <p className={label}>Welcome back</p>
        <h2 className="mt-1 text-xl font-black text-slate-900">{me?.student?.fullName}</h2>
        <p className="mt-1 text-xs font-medium text-slate-500">
          {classes.length ? `You are an active member of ${classes.length} class${classes.length === 1 ? '' : 'es'}.` : 'You are not in any class yet. Use an invitation code under Join a class.'}
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl bg-emerald-50 p-4"><p className={label}>Active classes</p><p className="mt-1 text-2xl font-black text-emerald-800">{classes.length}</p></div>
          <div className="rounded-xl bg-slate-50 p-4"><p className={label}>Pending requests</p><p className="mt-1 text-2xl font-black text-slate-800">{pending.length}</p></div>
          <div className="rounded-xl bg-amber-50 p-4"><p className={label}>Unread notices</p><p className="mt-1 text-2xl font-black text-amber-800">{Number(me?.unreadNotifications || 0)}</p></div>
        </div>
      </div>

      {onOpenLeader && (
        <button
          type="button"
          data-testid="cgm-continue-leader"
          onClick={onOpenLeader}
          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-left transition hover:border-emerald-300 hover:bg-emerald-100"
        >
          <span>
            <span className="block text-sm font-black uppercase tracking-wider text-emerald-800">Open my leader console</span>
            <span className="mt-0.5 block text-[11px] font-semibold text-emerald-700">Topic, agenda, announcements, meetings, attendance and member requests — for the group you lead.</span>
          </span>
          <ShieldCheck className="h-6 w-6 shrink-0 text-emerald-600" aria-hidden="true" />
        </button>
      )}

      {classes.length > 0 && (
        <button
          type="button"
          data-testid="cgm-continue-groups"
          onClick={onOpenGroups}
          className="flex w-full items-center justify-between gap-3 rounded-2xl bg-gradient-to-r from-emerald-600 via-emerald-500 to-teal-500 px-5 py-4 text-left text-white shadow-lg shadow-emerald-600/25 transition hover:from-emerald-500 hover:to-teal-400"
        >
          <span>
            <span className="block text-sm font-black uppercase tracking-wider">Continue to choose group</span>
            <span className="mt-0.5 block text-[11px] font-semibold text-emerald-50">Pick your group straight away — open My Groups.</span>
          </span>
          <Compass className="h-6 w-6 shrink-0" aria-hidden="true" />
        </button>
      )}

      {classes.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {classes.map((entry) => (
            <ClassNavCard key={entry.class_id} entry={entry} onOpen={() => onOpenClass(Number(entry.class_id))} />
          ))}
        </div>
      )}

      {pending.length > 0 && (
        <div className={card}>
          <p className={label}>Awaiting review</p>
          <ul className="mt-3 space-y-2">
            {pending.map((row: any) => (
              <li key={`${row.id}`} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 text-sm">
                <span className="font-bold text-slate-700">{row.class_name || row.name}</span>
                <span className="inline-flex items-center gap-1 text-xs font-black uppercase tracking-wider text-amber-600"><Clock className="h-3.5 w-3.5" /> Pending</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

const MyClassesView = ({ me, onOpen, onRefresh, inviteCode }: { me: any; onOpen: (id: number) => void; onRefresh: () => void; inviteCode: string | null }) => {
  const [code, setCode] = useState(inviteCode || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const classes: any[] = me?.classes || [];

  return (
    <div className="space-y-5">
      <div className={card}>
        <p className={label}>Join a class</p>
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true); setMessage(null);
            try {
              const data = await cgmStudent.joinClass(code.trim());
              setMessage(String((data as any)?.message || 'Request sent.'));
              onRefresh();
            } catch (failure: any) { setMessage(failure?.message || 'That code did not work.'); }
            finally { setBusy(false); }
          }}
        >
          <input required value={code} onChange={(event) => setCode(event.target.value)} placeholder="Invitation code" className={`${inputClass} max-w-xs flex-1 font-mono`} aria-label="Invitation code" />
          <button type="submit" disabled={busy} className="cgm-primary-button">{busy ? 'Sending…' : 'Request to join'}</button>
        </form>
        {message && <p role="status" className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{message}</p>}
      </div>

      {classes.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {classes.map((entry) => (
            <ClassNavCard
              key={entry.class_id}
              entry={entry}
              onOpen={() => onOpen(Number(entry.class_id))}
              detail={`${entry.department || entry.institution || '—'}${entry.academic_year ? ` · ${entry.academic_year}` : ''}`}
            />
          ))}
        </div>
      ) : (
        <Empty icon={GraduationCap} title="No classes yet" text="Ask your organizer for an invitation code or link." />
      )}
    </div>
  );
};

const ClassDetailView = ({ classId, onBack, onOpenActivity, me, onGenderSet }: { classId: number; onBack: () => void; onOpenActivity: (id: number) => void; me?: any; onGenderSet?: () => void }) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [genderBusy, setGenderBusy] = useState(false);
  const [genderNote, setGenderNote] = useState<string | null>(null);
  const [showClassmatesPage, setShowClassmatesPage] = useState(false);

  const load = useCallback(async () => {
    try { setData(await cgmStudent.classDashboard(classId)); }
    catch (failure: any) { setError(failure?.message || 'This class could not be loaded.'); }
  }, [classId]);

  useEffect(() => { void load(); }, [load]);

  if (error) return <div className={card}><p className="text-sm font-bold text-red-600">{error}</p><button type="button" onClick={onBack} className="mini-button mt-3">Back</button></div>;
  if (!data) return <p className="text-sm font-semibold text-slate-400">Loading class…</p>;

  const attendance = (data.attendanceSummary || []).reduce((acc: any, row: any) => ({ ...acc, [row.status]: Number(row.c) }), {} as Record<string, number>);
  // Gender self-service: gender-balanced activities need it, and only the
  // organizer can set it once a value exists.
  const genderNeeded = (data.activities || []).some((activity: any) => activity.config?.genderRule && activity.config.genderRule !== 'none');
  const genderUnknown = String(me?.student?.gender || 'unknown') === 'unknown';

  const setMyGender = async (gender: string) => {
    setGenderBusy(true); setGenderNote(null);
    try {
      const result = await cgmStudent.setGender(gender);
      setGenderNote(String(result?.message || 'Your gender was saved.'));
      await load();
      onGenderSet?.();
    } catch (failure: any) {
      setGenderNote(failure?.message || 'Could not save your gender.');
    } finally { setGenderBusy(false); }
  };

  if (showClassmatesPage && data) {
    return (
      <ClassmatesFullPage
        className={String(data.class.name || 'Class')}
        classmates={(data.classmates || []) as any[]}
        classCode={String(data.class.code || '')}
        onBack={() => setShowClassmatesPage(false)}
      />
    );
  }

  return (
    <div className="space-y-5">
      <button type="button" onClick={onBack} className="mini-button"><ArrowLeft className="mr-1 inline h-3.5 w-3.5" /> All classes</button>
      <div className={card}>
        <p className={label}>{data.class.code}</p>
        <h2 className="mt-1 text-xl font-black text-slate-900">{data.class.name}</h2>
        <p className="mt-1 text-xs font-medium text-slate-500">
          {[data.class.institution, data.class.department, data.class.academic_year, data.class.level].filter(Boolean).join(' · ')}
        </p>
        {data.class.description && <p className="mt-3 text-sm font-medium text-slate-600">{data.class.description}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {(data.organizers || []).map((row: any, index: number) => (
            <span key={index} className="rounded-full bg-emerald-50 px-3 py-1.5 text-[11px] font-black text-emerald-700">
              {row.role === 'primary' ? 'Primary organizer' : row.role === 'co_organizer' ? 'Co-organizer' : 'Assistant'} · {row.name}
            </span>
          ))}
        </div>
      </div>

      {genderNeeded && genderUnknown && (
        <div className={`${card} border-amber-200 bg-amber-50/40`} data-testid="cgm-gender-prompt">
          <p className={label}>Set your gender</p>
          <p className="mt-1 text-sm font-medium text-slate-600">A grouping activity in this class balances groups by gender, and your organizer has not recorded one for you. Choose below before you pick a group — you cannot change it afterwards.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={genderBusy} className="cgm-primary-button" onClick={() => void setMyGender('male')}>Male</button>
            <button type="button" disabled={genderBusy} className="cgm-primary-button" onClick={() => void setMyGender('female')}>Female</button>
          </div>
          {genderNote && <p role="status" className="mt-3 rounded-xl bg-white px-3 py-2 text-xs font-bold text-emerald-700">{genderNote}</p>}
        </div>
      )}

      {(data.classmates || []).length > 0 && (
        <div className={card} data-testid="cgm-classmates-preview-card">
          <p className={label}>Classmates ({(data.classmates || []).length})</p>
          <p className="mt-1 text-xs font-medium text-slate-500">Contact details appear only for fields your organizer made visible to classmates.</p>
          <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
            {(data.classmates || []).slice(0, 2).map((member: any) => (
              <li key={member.studentId} className="rounded-xl bg-slate-50 px-4 py-2.5">
                <p className="text-sm font-bold text-slate-700">{member.fullName}</p>
                {(member.phone || member.email) && (
                  <p className="text-[11px] font-semibold text-slate-400">{[member.phone, member.email].filter(Boolean).join(' · ')}</p>
                )}
              </li>
            ))}
          </ul>
          {(data.classmates || []).length > 2 && (
            <button type="button" className="cgm-primary-button mt-3" data-testid="cgm-classmates-more" onClick={() => setShowClassmatesPage(true)}>
              More — view all {(data.classmates || []).length} classmates
            </button>
          )}
          {(data.classmates || []).length <= 2 && (data.classmates || []).length > 0 && (
            <button type="button" className="mini-button mt-3" data-testid="cgm-classmates-view-all-small" onClick={() => setShowClassmatesPage(true)}>
              View all classmates — print / download
            </button>
          )}
        </div>
      )}

      {(data.activities || []).length > 0 && (
        <div className={card}>
          <p className={label}>Grouping activities</p>
          <div className="mt-3 space-y-2">
            {data.activities.map((activity: any) => {
              const live = ['open', 'published', 'active'].includes(String(activity.status));
              const forced = activity.config?.method === 'random';
              const mine = (data.myGroups || []).find((row: any) => Number(row.activity_id) === Number(activity.id));
              const hint = mine
                ? `Continue — you are in ${mine.group_name}`
                : !live ? 'Not open right now'
                : forced ? 'Random selection — tap to draw your group'
                : 'Continue — choose your group';
              return (
                <button key={activity.id} type="button" data-testid="cgm-student-activity-card" onClick={() => onOpenActivity(Number(activity.id))} className={`group flex w-full items-center gap-3 rounded-2xl border-2 px-4 py-3.5 text-left transition ${live ? 'border-emerald-300 bg-gradient-to-r from-emerald-50 via-white to-amber-50/70 hover:border-emerald-400 hover:shadow-[0_10px_24px_-12px_rgba(16,185,129,0.5)]' : 'border-slate-100 bg-slate-50/60'}`}>
                  <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg ${live ? 'bg-emerald-600 text-white shadow-[0_6px_14px_-6px_rgba(5,150,105,0.7)]' : 'bg-slate-200 text-slate-500'}`}>{live ? (forced ? '✨' : '👥') : '🗂'}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-black text-slate-900">{activity.name}</span>
                      {live && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-white">Continue</span>}
                      {live && forced && <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-amber-800">Random</span>}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] font-bold text-slate-500">{hint}</span>
                    <span className="mt-0.5 block text-[10px] font-semibold uppercase tracking-wider text-slate-400">{activity.type} · {activity.status}</span>
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-emerald-600 transition group-hover:translate-x-0.5" />
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className={card}>
          <p className={label}>Attendance summary</p>
          <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
            {['present', 'late', 'absent', 'excused'].map((key) => (
              <div key={key} className="rounded-xl bg-slate-50 px-4 py-3">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">{key}</p>
                <p className="mt-0.5 text-lg font-black text-slate-800">{attendance[key] || 0}</p>
              </div>
            ))}
          </div>
        </div>
        <div className={card}>
          <p className={label}>Leadership in my groups</p>
          {(data.leaders || []).length ? (
            <ul className="mt-3 space-y-2">
              <RecentItems items={data.leaders} label="leaders" render={(row: any) => (
                <li key={`${row.group_id}-${row.student_id}`} className="rounded-xl bg-slate-50 px-4 py-2.5 text-sm">
                  <span className="font-bold text-slate-700">{row.full_name}</span>
                  <span className="ml-2 text-[10px] font-black uppercase tracking-wider text-emerald-600">{row.role}</span>
                </li>
              )} />
            </ul>
          ) : <p className="mt-3 text-xs font-medium text-slate-400">No leaders appointed in your groups yet.</p>}
        </div>
      </div>

      <div className={card}>
        <p className={label}>Announcements</p>
        {(data.announcements || []).length ? (
          <ul className="mt-3 space-y-2">
            <RecentItems items={data.announcements} label="announcements" render={(row: any) => (
              <li key={row.id} className={`rounded-xl border px-4 py-3 ${row.pinned ? 'border-amber-200 bg-amber-50/50' : 'border-slate-100'}`}>
                <p className="text-sm font-black text-slate-800">{row.pinned ? '📌 ' : ''}{row.title}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{row.body}</p>
                <p className="mt-2 text-[11px] font-semibold text-slate-400">
                  {row.author_label || row.authorLabel} · {formatWhen(row.created_at || row.createdAt)}
                  {row.attachment_name || row.attachmentName ? (
                    <a
                      href={row.attachment_url || row.attachmentUrl}
                      className="ml-2 font-black text-emerald-700 underline"
                      download
                    >
                      📎 {row.attachment_name || row.attachmentName}
                    </a>
                  ) : null}
                </p>
              </li>
            )} />
          </ul>
        ) : <p className="mt-3 text-xs font-medium text-slate-400">No announcements yet.</p>}
      </div>
    </div>
  );
};

const MyGroupsView = ({ me, openActivityId, onOpenActivity, onChanged }: { me: any; openActivityId: number | null; onOpenActivity: (id: number | null) => void; onChanged: () => void }) => {
  const [activityId, setActivityId] = useState<number | null>(openActivityId);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Random Group Selection: the SERVER draws and persists first, the reveal
  // overlay then plays over the already-final answer.
  const [reveal, setReveal] = useState<null | { groups: Array<{ id: number; name: string }>; winnerId: number; groupName: string }>(null);
  const [drawBusy, setDrawBusy] = useState(false);
  const [drawError, setDrawError] = useState<string | null>(null);
  // The WhatsApp join page: the moment a student HAS a group — chosen,
  // auto-placed, or drawn — a full page offers the QR, copy link, open chat
  // and the one-tap Join WhatsApp group button.
  const [waPage, setWaPage] = useState(false);
  const [showMembersPage, setShowMembersPage] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);

  useEffect(() => { setActivityId(openActivityId); }, [openActivityId]);

  const load = useCallback(async (id: number) => {
    try { setData(await cgmStudent.activity(id)); setError(null); }
    catch (failure: any) { setError(failure?.message || 'This activity could not be loaded.'); setData(null); }
  }, []);

  useEffect(() => { if (activityId) void load(activityId); else setData(null); }, [activityId, load]);

  const classes: any[] = me?.classes || [];
  const [pickerClassId, setPickerClassId] = useState<number | null>(classes[0]?.class_id ? Number(classes[0].class_id) : null);
  const [activities, setActivities] = useState<any[]>([]);
  useEffect(() => {
    const run = async () => {
      if (!pickerClassId) { setActivities([]); return; }
      try {
        const detail = await cgmStudent.classDashboard(Number(pickerClassId));
        setActivities(detail.activities || []);
      } catch { setActivities([]); }
    };
    void run();
  }, [pickerClassId]);

  const runAction = async (work: () => Promise<string | undefined>, after?: () => void) => {
    setBusy(true); setMessage(null);
    try {
      const text = await work();
      if (text) setMessage(text);
      if (activityId) await load(activityId);
      onChanged(); after?.();
    } catch (failure: any) { setMessage(failure?.message || 'That did not work.'); }
    finally { setBusy(false); }
  };

  if (!activityId) {
    return (
      <div className="space-y-5">
        <div className={card}>
          <p className={label}>Open an activity</p>
          {classes.length ? (
            <>
              <select className={`${inputClass} mt-3`} value={pickerClassId ?? ''} onChange={(event) => setPickerClassId(Number(event.target.value) || null)} aria-label="Class">
                {classes.map((entry) => <option key={entry.class_id} value={Number(entry.class_id)}>{entry.name}</option>)}
              </select>
              <div className="mt-3 space-y-2">
                {activities.filter((activity) => ['open', 'published', 'active', 'completed'].includes(activity.status)).map((activity) => (
                  <button key={activity.id} type="button" onClick={() => onOpenActivity(Number(activity.id))} className="flex w-full items-center justify-between rounded-xl border border-slate-100 px-4 py-3 text-left transition hover:border-emerald-200">
                    <div>
                      <p className="text-sm font-black text-slate-800">{activity.name}</p>
                      <p className="text-[11px] font-semibold text-slate-400">{activity.status}</p>
                    </div>
                    <ChevronRight className="h-4 w-4 text-emerald-500" />
                  </button>
                ))}
                {!activities.length && <p className="text-xs font-medium text-slate-400">No activities in this class yet.</p>}
              </div>
            </>
          ) : <p className="mt-2 text-xs font-medium text-slate-400">Join a class first.</p>}
        </div>
      </div>
    );
  }

  if (error) return <div className={card}><p className="text-sm font-bold text-red-600">{error}</p><button type="button" onClick={() => onOpenActivity(null)} className="mini-button mt-3">Back</button></div>;
  if (!data) return <p className="text-sm font-semibold text-slate-400">Loading activity…</p>;

  const myGroup = data.myAssignment;
  // PHANTOM approved a FRESH choice for this student: the organizer's method and
  // the deadline no longer hold, so the normal chooser re-opens as if new.
  const rechooseOpen = Boolean((data as any).rechooseApproved) && !myGroup;
  const canSelfAssign = data.eligible && !myGroup
    && (rechooseOpen || (['open', 'published', 'active'].includes(data.activity.status) && data.activity.config.method !== 'automatic'));
  // Forced random mode: the organizer has set this activity to 'random' —
  // students cannot pick or auto-place; the fair server draw is the only way in.
  const forcedRandom = data.activity.config?.method === 'random';
  const rechooseNotice = rechooseOpen ? (
    <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3" data-testid="cgm-student-rechoose-notice">
      <p className="text-xs font-black uppercase tracking-wider text-emerald-700">Choose again — approved</p>
      <p className="mt-1 text-xs font-medium text-emerald-800">PHANTOM approved your organizer's request. Your previous group is released and you can pick a group again, exactly as if you were choosing for the first time.</p>
    </div>
  ) : null;

  const copyWhatsappLink = async () => {
    const url = String(data.whatsapp?.url || '');
    if (!url) return;
    try { await navigator.clipboard.writeText(url); }
    catch {
      const input = window.document.createElement('textarea');
      input.value = url;
      window.document.body.appendChild(input);
      input.select();
      try { window.document.execCommand('copy'); } catch { /* clipboard blocked */ }
      input.remove();
    }
    setLinkCopied(true);
    window.setTimeout(() => setLinkCopied(false), 2000);
  };

  // The dedicated JOIN page — shown immediately after the student gets the
  // group (choice, auto-placement or the random draw) and from the group card.
  if (myGroup && waPage) {
    const groupName = String(myGroup.group_name || `Group ${myGroup.position}`);
    return (
      <div className="space-y-5">
        <button type="button" className="mini-button" onClick={() => setWaPage(false)}><ArrowLeft className="mr-1 inline h-3.5 w-3.5" /> Back to my group</button>
        <div className={`${card} mx-auto max-w-md border-emerald-200 text-center`} data-testid="cgm-student-whatsapp-page">
          <p className={label}>{data.class.name} · {data.activity.name}</p>
          <h2 className="mt-1 text-xl font-black text-emerald-900">{groupName}</h2>
          <p className="mt-1 text-xs font-bold uppercase tracking-wider text-emerald-600">You’re in — join the group’s WhatsApp</p>
          {/* THE PLAN COMES FIRST: what this group is about and what it will do.
              It is the most useful thing on the page, so it sits above the
              scan, the link and the member list. */}
          <div className="mt-4 border-t border-emerald-100 pt-3 text-left" data-testid="cgm-student-whatsapp-topic-block">
            {topicAgendaBlock(String(myGroup.topic || ''), String(myGroup.agenda || ''), 'cgm-student-whatsapp-topic')}
          </div>
          {data.whatsapp ? (
            <>
              <div className="mt-4 flex justify-center">
                <QrBlock
                  url={String(data.whatsapp.url)}
                  headerText={groupName}
                  footerText="WhatsApp group invite"
                  downloadName={`${groupName.replace(/[^A-Za-z0-9-]+/g, '-').toLowerCase()}-whatsapp-qr.png`}
                  downloadable
                />
              </div>
              <p className="mt-3 break-all rounded-xl bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-500">{String(data.whatsapp.url)}</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <button type="button" className="mini-button" onClick={() => void copyWhatsappLink()}>{linkCopied ? 'Copied ✓' : 'Copy link'}</button>
                <a className="mini-button" href={String(data.whatsapp.url)} target="_blank" rel="noopener noreferrer">Open chat ↗</a>
              </div>
              <button
                type="button"
                data-testid="cgm-student-join-whatsapp"
                disabled={busy}
                onClick={() => void runAction(async () => {
                  const result = await cgmStudent.whatsappClick(Number(data.whatsapp.id));
                  window.open(String((result as any)?.url || data.whatsapp.url), '_blank', 'noopener');
                  return 'Opening WhatsApp…';
                })}
                className="cgm-primary-button mt-4 w-full"
              >
                Join WhatsApp group
              </button>
              <p className="mt-2 text-[10px] font-medium text-slate-400">Opening the link records your click — your organizer can see the count, but only real attendance proves you joined.</p>
            </>
          ) : (
            <div className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-xs font-bold text-amber-700" data-testid="cgm-student-whatsapp-empty">
              Your organizer has not added the WhatsApp link for this group yet. This page will show the QR code and the join button the moment the link is saved.
            </div>
          )}
          <div className="mt-4 border-t border-slate-100 pt-3 text-left">
            <p className={label}>Your group mates</p>
            <div className="mt-2 space-y-1.5">
              {(data.members || []).filter((member: any) => Number(member.group_id) === Number(myGroup.group_id)).map((member: any) => (
                <div key={member.student_id} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-sm">
                  <span className="font-bold text-slate-700">
                    {member.full_name}{Number(member.student_id) === Number(me.student.id) ? ' (you)' : ''}
                  </span>
                  {member.leader_role && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-black uppercase text-white">{member.leader_role}</span>}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (myGroup && showMembersPage) {
    const groupMembers = (data.members || []).filter((m: any) => Number(m.group_id) === Number(myGroup.group_id));
    return (
      <GroupMembersFullPage
        groupName={String(myGroup.group_name || `Group ${myGroup.position}`)}
        className={String(data.class.name || '')}
        classCode={String(data.class.code || '')}
        activityName={String(data.activity.name || '')}
        members={groupMembers}
        currentStudentId={Number(me.student.id)}
        onBack={() => setShowMembersPage(false)}
      />
    );
  }

  return (
    <div className="space-y-5">
      <button type="button" className="mini-button" onClick={() => onOpenActivity(null)}><ArrowLeft className="mr-1 inline h-3.5 w-3.5" /> Activities</button>
      <div className={card}>
        <p className={label}>{data.class.name}</p>
        <h2 className="mt-1 text-xl font-black text-slate-900">{data.activity.name}</h2>
        <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-emerald-600">{data.activity.status} · {data.activity.config.method} assignment</p>
        {data.activity.description && <p className="mt-2 text-sm text-slate-600">{data.activity.description}</p>}
        {message && <p role="status" className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{message}</p>}
      </div>

      {/* THE PLAN FIRST — the group's topic and agenda sit above "My group", so
          the student reads what the group is for before who is in it. */}
      {myGroup && (
        <div className={`${card} border-amber-200 bg-amber-50/30`} data-testid="cgm-student-topic-block">
          {topicAgendaBlock(String(myGroup.topic || ''), String(myGroup.agenda || ''), 'cgm-student-topic')}
        </div>
      )}

      {myGroup ? (
        <div className={`${card} border-emerald-200 bg-emerald-50/40`} data-testid="cgm-student-my-group">
          <p className={label}>My group</p>
          <div className="mt-1 flex items-start justify-between gap-2">
            <h3 className="text-lg font-black text-emerald-900">{myGroup.group_name || `Group ${myGroup.position}`}</h3>
          </div>
          <div className="mt-3 space-y-1.5">
            {(data.members || []).filter((member: any) => Number(member.group_id) === Number(myGroup.group_id)).map((member: any) => (
              <div key={member.student_id} className="flex items-center justify-between rounded-xl bg-white px-4 py-2.5 text-sm">
                <span className="font-bold text-slate-700">
                  {member.full_name}{Number(member.student_id) === Number(me.student.id) ? ' (you)' : ''}
                  {(member.phone || member.email) && Number(member.student_id) !== Number(me.student.id) && (
                    <span className="ml-2 text-[11px] font-semibold text-slate-400">
                      {[member.phone, member.email].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </span>
                {member.leader_role && <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-black uppercase text-white">{member.leader_role}</span>}
              </div>
            ))}
          </div>
          {data.whatsapp && (
            <>
              <button
                type="button"
                data-testid="cgm-student-whatsapp-open-page"
                onClick={() => setWaPage(true)}
                className="cgm-primary-button mt-4"
              >
                Join WhatsApp group
              </button>
              <p className="mt-1 text-[10px] font-medium text-slate-400">Opens your group's WhatsApp page — QR code, copy link and one-tap join.</p>
            </>
          )}
        </div>
      ) : data.waitlisted ? (
        <div className={card}><p className="text-sm font-bold text-amber-700">You are on the waiting list for this activity.</p></div>
      ) : canSelfAssign ? (
        <div className={card}>
          <p className={label}>{forcedRandom ? 'Random selection' : 'Choose your group'}</p>
          {rechooseNotice}
          {forcedRandom ? (
            <p className="mt-1 text-xs font-medium text-slate-500">Your organizer set this activity to random selection — every group has an exactly equal chance. Tap the button and the system fairly picks your group.</p>
          ) : (
            <p className="mt-1 text-xs font-medium text-slate-500">The server places you in a group with room — tap Assign me, or pick one.</p>
          )}
          {!forcedRandom && <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {(data.groups || []).map((group: any) => (
              <button
                key={group.id}
                type="button"
                disabled={busy || group.full}
                onClick={() => void runAction(async () => {
                  await cgmStudent.selfAssign(Number(data.activity.id), Number(group.id));
                  setWaPage(true);
                  return 'You joined the group.';
                })}
                className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left text-sm transition ${group.full ? 'border-slate-100 opacity-50' : 'border-emerald-200 bg-emerald-50/40 hover:border-emerald-300'}`}
              >
                <span className="font-black text-slate-800">{group.name}</span>
                <span className="text-[11px] font-bold text-slate-400">{group.size}{group.capacity ? ` / ${group.capacity}` : ''}{group.full ? ' · full' : ''}</span>
              </button>
            ))}
          </div>}
          <div className="mt-3 flex flex-wrap gap-2">
            {!forcedRandom && <button type="button" disabled={busy} onClick={() => void runAction(async () => { await cgmStudent.selfAssign(Number(data.activity.id)); setWaPage(true); return 'You have been placed in a group.'; })} className="cgm-primary-button">
              Assign me automatically
            </button>}
            <button
              type="button"
              disabled={busy || drawBusy}
              data-testid="cgm-random-open"
              onClick={() => {
                setDrawBusy(true); setDrawError(null);
                cgmStudent.randomDraw(Number(data.activity.id))
                  .then((result: any) => {
                    // The draw is FINAL on the server before the reveal opens.
                    setReveal({
                      groups: (data.groups || []).map((group: any) => ({ id: Number(group.id), name: String(group.name) })),
                      winnerId: Number(result.groupId),
                      groupName: String(result.groupName || ''),
                    });
                  })
                  .catch((failure: any) => setDrawError(failure?.message || 'The random draw failed. Try again.'))
                  .finally(() => setDrawBusy(false));
              }}
              className="rounded-xl border-2 border-amber-300 bg-gradient-to-b from-amber-50 to-white px-5 py-2.5 text-sm font-black text-amber-700 shadow-[0_8px_20px_-6px_rgba(251,191,36,0.55)] transition hover:from-amber-100 disabled:opacity-50"
            >
              {drawBusy ? 'Drawing…' : '✨ Random selection — let the system pick'}
            </button>
          </div>
          {drawError && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-xs font-bold text-red-600">{drawError}</p>}
        </div>
      ) : null}

      {(data.elections || []).length > 0 && (
        <div className={card}>
          <p className={label}>Elections in my groups</p>
          <div className="mt-3 space-y-2">
            {data.elections.map((election: any) => (
              <ElectionRow key={election.id} election={election} candidates={data.candidates.filter((row: any) => Number(row.election_id) === Number(election.id))} voted={data.myVotedElectionIds.includes(Number(election.id))} busy={busy} onContest={(statement) => runAction(async () => { await cgmStudent.contest(Number(data.activity.id), statement); return 'You are contesting.'; })} onVote={(candidateId) => runAction(async () => { const result = await cgmStudent.vote(Number(election.id), candidateId); return String((result as any)?.message || 'Vote recorded.'); })} onRefresh={() => activityId && load(activityId)} />
            ))}
          </div>
        </div>
      )}

      {myGroup && (
        <div className={card} data-testid="cgm-view-group-members-card">
          <button
            type="button"
            data-testid="cgm-view-all-group-members"
            onClick={() => setShowMembersPage(true)}
            className="flex w-full items-center justify-between gap-3 rounded-2xl border-2 border-emerald-200 bg-emerald-50 px-4 py-3 text-left transition hover:border-emerald-300 hover:bg-emerald-100"
          >
            <span>
              <span className="block text-sm font-black text-emerald-900">View all group members</span>
              <span className="mt-0.5 block text-[11px] font-semibold text-emerald-700">
                See everyone in {(String(myGroup.group_name || `Group ${myGroup.position}`))} — names, contacts (as allowed) & leaders indicated
              </span>
            </span>
            <ChevronRight className="h-5 w-5 shrink-0 text-emerald-600" />
          </button>
          <p className="mt-2 text-[11px] font-medium text-slate-400">Your organiser controls which contact fields are visible — names and contacts are shown by default.</p>
        </div>
      )}

      {myGroup && (
        <div className={card}>
          <GroupChangeTip />
          <MoveRequestCard groups={(data.groups || []).filter((group: any) => Number(group.id) !== Number(myGroup.group_id))} busy={busy} onSubmit={(toGroupId, reason) => runAction(async () => { const result = await cgmStudent.requestMove(Number(myGroup.group_id), toGroupId, reason); return String((result as any)?.message || 'Request sent.'); })} />
        </div>
      )}

      {reveal && (
        <RandomGroupReveal
          groups={reveal.groups}
          winnerId={reveal.winnerId}
          groupName={reveal.groupName}
          activityName={data?.activity?.name}
          onClose={() => { setReveal(null); if (activityId) void load(activityId); onChanged(); setWaPage(true); }}
        />
      )}
    </div>
  );
};

/**
 * The organizer's agenda for THIS group, shown to every member of the group.
 *
 * Simple on purpose: the topic is written above it, and this is just the list
 * of steps that was set for the group. No toggle, no idea button, no second
 * copy — the agenda is simply there, and it is the same component everywhere
 * it appears so the pages can never drift apart.
 */
const GroupAgendaPanel = ({ agenda, topic }: { agenda: string; topic?: string }) => {
  const lines = String(agenda || '')
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-*•]\s*/, ''))
    .filter(Boolean);
  return (
    <div
      className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3"
      data-testid="cgm-topic-agenda-panel"
    >
      <p className="text-[10px] font-black uppercase tracking-wider text-emerald-700">Agenda</p>
      {lines.length ? (
        <ol className="mt-2 space-y-1.5" data-testid="cgm-topic-agenda-lines">
          {lines.map((line, index) => (
            <li key={`${index}-${line.slice(0, 12)}`} className="flex gap-2 text-sm font-semibold text-slate-700">
              <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-emerald-600 text-[9px] font-black text-white">{index + 1}</span>
              <span className="whitespace-pre-wrap">{line}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1 text-sm font-semibold text-slate-600" data-testid="cgm-topic-agenda-empty">
          No agenda yet — it appears here the moment {topic ? 'your organizer or group leader' : 'one'} is saved.
        </p>
      )}
    </div>
  );
};

/**
 * The topic and the agenda beneath it — topic FIRST (it is what the group is
 * about), then the numbered plan. Both the group card and the WhatsApp page
 * render through this one function, so the two can never drift apart.
 */
const topicAgendaBlock = (topic: string, agenda: string, topicTestId: string) => (
  <div data-testid={`${topicTestId}-wrap`}>
    <p className="text-[10px] font-black uppercase tracking-wider text-amber-700">Group topic</p>
    <p className="mt-1 text-sm font-bold text-slate-800" data-testid={topicTestId}>
      {topic || 'No topic yet — your organizer or group leader sets it.'}
    </p>
    <GroupAgendaPanel agenda={agenda} topic={topic} />
  </div>
);

/**
 * The small idea icon on the Request-a-group-change card. Pressing it reveals
 * one honest expectation-setting note; pressing the note (anywhere) folds it
 * back to the icon.
 */
const GroupChangeTip = () => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className={label}>Request a group change</p>
        {!open && (
          <button
            type="button"
            data-testid="cgm-group-change-tip-toggle"
            aria-label="An important note about group change requests"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-amber-200 bg-amber-50 text-amber-600 transition hover:bg-amber-100"
            onClick={() => setOpen(true)}
          >
            <Lightbulb className="h-3 w-3" />
          </button>
        )}
      </div>
      {open && (
        <button
          type="button"
          data-testid="cgm-group-change-tip"
          className="mt-2 flex w-full items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-left ring-1 ring-amber-200 transition hover:bg-amber-100"
          onClick={() => setOpen(false)}
        >
          <Lightbulb className="mt-0.5 h-3 w-3 shrink-0 text-amber-500" />
          <span className="text-[11px] font-semibold leading-snug text-amber-800">
            A request does not guarantee a successful change of group — kindly accept your group and work in harmony.
          </span>
        </button>
      )}
    </>
  );
};

const MoveRequestCard = ({ groups, busy, onSubmit }: { groups: any[]; busy: boolean; onSubmit: (toGroupId: number, reason?: string) => Promise<void> }) => {
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  if (!groups.length) return <p className="mt-2 text-xs font-medium text-slate-400">No other group to move to.</p>;
  return (
    <form
      className="mt-3 space-y-2"
      onSubmit={async (event) => { event.preventDefault(); await onSubmit(Number(target), reason || undefined); setReason(''); }}
    >
      <select required value={target} onChange={(event) => setTarget(event.target.value)} className={inputClass} aria-label="Destination group">
        <option value="">Choose a group…</option>
        {groups.map((group: any) => <option key={group.id} value={group.id}>{group.name}{group.full ? ' (full)' : ` · ${group.size}${group.capacity ? `/${group.capacity}` : ''}`}</option>)}
      </select>
      <textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why do you want to move? (optional)" aria-label="Why you want to move (optional)" className={`${inputClass} min-h-16`} />
      <button type="submit" disabled={busy || !target} className="mini-button">Send request</button>
    </form>
  );
};

const ElectionRow = ({ election, candidates, voted, busy, onContest, onVote, onRefresh }: {
  election: any; candidates: any[]; voted: boolean; busy: boolean;
  onContest: (statement?: string) => Promise<void>; onVote: (candidateId: number) => Promise<void>; onRefresh: () => void;
}) => {
  const [statement, setStatement] = useState('');
  const [contesting, setContesting] = useState(false);
  const [detail, setDetail] = useState<any>(null);
  const nominationOpen = election.status === 'nominating';

  useEffect(() => {
    if (election.status === 'closed') {
      void cgmStudent.election(Number(election.id)).then((data) => setDetail(data)).catch(() => setDetail(null));
    }
  }, [election.status, election.id]);

  return (
    <div className="rounded-xl border border-slate-100 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-black text-slate-800">{election.title}</p>
          <p className="text-[11px] font-semibold text-slate-400">
            {election.role} · {election.status} · {election.anonymity === 'anonymous' ? 'anonymous' : 'public'} voting
          </p>
        </div>
        {nominationOpen && !contesting && (
          <button type="button" className="mini-button" onClick={() => setContesting(true)}>Contest for {election.role}</button>
        )}
      </div>

      {contesting && (
        <form className="mt-3 space-y-2" onSubmit={async (event) => { event.preventDefault(); await onContest(statement || undefined); setContesting(false); setStatement(''); onRefresh(); }}>
          <textarea value={statement} onChange={(event) => setStatement(event.target.value)} placeholder="Short candidate statement (optional)" aria-label="Your candidate statement (optional)" className={`${inputClass} min-h-16`} />
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="cgm-primary-button">Submit candidacy</button>
            <button type="button" className="mini-button" onClick={() => setContesting(false)}>Cancel</button>
          </div>
        </form>
      )}

      {election.status === 'voting' && candidates.length > 0 && (
        <div className="mt-3 space-y-2">
          {candidates.map((candidate: any) => (
            <button key={candidate.id} type="button" disabled={busy} onClick={() => void onVote(Number(candidate.id)).then(onRefresh)} className="flex w-full items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/40 px-4 py-2.5 text-left text-sm transition hover:border-emerald-300 disabled:opacity-60">
              <span className="font-bold text-slate-800">{candidate.full_name}</span>
              <Vote className="h-4 w-4 text-emerald-600" />
            </button>
          ))}
          {voted && <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-600">You voted{election.anonymity === 'anonymous' ? ' — your choice stays secret' : ''}.</p>}
        </div>
      )}

      {election.status === 'closed' && detail?.results && (
        <div className="mt-3">
          {(detail.results.tally || []).length ? (
            <ul className="space-y-1">
              {detail.results.tally.map((row: any) => {
                const candidate = (detail.candidates || []).find((entry: any) => Number(entry.id) === Number(row.candidate_id));
                return <li key={row.candidate_id} className="flex justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-600"><span>{candidate?.full_name || 'Candidate'}</span><span>{row.votes} vote(s)</span></li>;
              })}
            </ul>
          ) : <p className="text-xs font-medium text-slate-400">No votes were cast.</p>}
        </div>
      )}
    </div>
  );
};

// Leader self-nomination: a student who opened an organizer's "stand as
// leader" link reads the election and volunteers as a candidate in one step.
const LeaderApplyView = ({ electionId, onClear }: { electionId: number; onClear?: () => void }) => {
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [statement, setStatement] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setDetail(await cgmStudent.election(electionId)); setError(null); }
    catch (failure: any) { setError(failure?.message || 'This leadership link could not be opened.'); }
  }, [electionId]);
  useEffect(() => { void load(); }, [load]);
  if (error) {
    return (
      <div className={card}>
        <p className="text-sm font-bold text-red-600">{error}</p>
        {onClear && <button type="button" className="mini-button mt-3" onClick={onClear}>Back to all my elections</button>}
      </div>
    );
  }
  if (!detail) return <div className={card}><p className="text-sm font-semibold text-slate-400">Opening the leadership form…</p></div>;
  const election = detail.election || {};
  const stand = async () => {
    setBusy(true); setMessage(null);
    try {
      const result = await cgmStudent.contest(Number(election.activityId), statement.trim() || undefined);
      setMessage(String(result?.message || 'You are contesting for group leader.'));
      await load();
    } catch (failure: any) { setMessage(failure?.message || 'Could not record your candidacy.'); }
    finally { setBusy(false); }
  };
  return (
    <div className={`${card} border-emerald-300 ring-2 ring-emerald-100`} data-testid="cgm-leader-apply">
      <p className="mb-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">You opened a stand-as-leader link — volunteer to lead your group here.</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-black text-slate-900">{election.title || 'Group leader election'}</p>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-slate-500">{election.status}</span>
      </div>
      <p className="mt-1 text-[11px] font-semibold text-slate-400">{election.role === 'leader' ? 'Group leader' : election.role} · nominations {election.status === 'nominating' ? 'are open' : `are ${election.status === 'voting' || election.status === 'closed' ? 'closed' : 'not open yet'}`}</p>
      {detail.canContest ? (
        <div className="mt-3">
          <label className={label} htmlFor="cgm-leader-statement">Why you? (optional)</label>
          <textarea id="cgm-leader-statement" rows={2} className={`${inputClass} mt-1`} value={statement} onChange={(event) => setStatement(event.target.value)} placeholder="A short promise to your group…" maxLength={500} />
          <button type="button" disabled={busy} className="cgm-primary-button mt-2" onClick={() => void stand()}>
            {busy ? 'Recording…' : 'Stand for group leader'}
          </button>
          <p className="mt-1 text-[11px] font-medium text-slate-400">Standing twice is safe — your candidacy is recorded once and stays on the ballot.</p>
        </div>
      ) : (
        <p className="mt-3 text-xs font-semibold text-slate-500">
          {election.status !== 'nominating'
            ? 'The nomination window for this election is not open right now. Check back when your organizer opens nominations.'
            : 'Only students already placed in this election’s group can stand. Join the group for this activity first, then open this link again.'}
        </p>
      )}
      {message && <p role="status" className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs font-bold text-slate-600">{message}</p>}
      {onClear && <button type="button" className="mini-button mt-3" onClick={onClear}>Back to all my elections</button>}
    </div>
  );
};

const initialsOf = (value: unknown) => {
  const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
};

/**
 * The student ballot.
 *
 * Mobile first by design: every candidate is a full-width tappable card with
 * the name set large enough to read on a 360px screen, a selection mark that
 * shows exactly what is picked, and a sticky "Cast my vote" bar that stays
 * under the thumb instead of a row of tiny Vote pills at the right edge.
 * Names are read from BOTH `fullName` and `full_name` — a ballot with blank
 * rows is a bug, never a design decision.
 */
const ElectionVoteCard = ({ electionId, focused }: { electionId: number; focused?: boolean }) => {
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [choice, setChoice] = useState<number | null>(null);
  const [votedName, setVotedName] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setDetail(await cgmStudent.election(electionId)); setError(null); }
    catch (failure: any) { setError(failure?.message || 'This election could not be opened.'); }
  }, [electionId]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <div className={card} data-testid="cgm-student-ballot"><p className="text-sm font-bold text-red-600">{error}</p></div>;
  if (!detail) return <div className={card} data-testid="cgm-student-ballot"><p className="text-sm font-semibold text-slate-400">Opening the ballot…</p></div>;

  const election = detail.election || {};
  const rawCandidates: any[] = Array.isArray(detail.candidates) ? detail.candidates : [];
  const candidates = rawCandidates.map((row: any) => ({
    id: Number(row.id),
    name: String(row.fullName || row.full_name || row.name || '').trim() || `Candidate ${row.id}`,
    indexNumber: row.indexNumber || row.index_number || null,
    statement: row.statement || null,
  }));
  const chosen = candidates.find((candidate) => candidate.id === choice) || null;
  const isOpen = election.status === 'voting';
  const canVote = isOpen && Boolean(detail.canVote) && !detail.voted;
  const statusWord = String(election.status || '');

  // Closed elections show the tally the organizer has already published.
  const tally = new Map<number, number>();
  if (election.status === 'closed' && detail.results) {
    for (const row of (detail.results.tally || []) as any[]) tally.set(Number(row.candidate_id), Number(row.votes) || 0);
  }
  const totalVotes = [...tally.values()].reduce((sum, value) => sum + value, 0);
  const leader = Math.max(0, ...tally.values());

  const cast = async () => {
    if (!chosen) return;
    setBusy(true); setMessage(null); setFailed(false);
    try {
      const result: any = await cgmStudent.vote(electionId, chosen.id);
      setVotedName(chosen.name);
      setMessage(String(result?.message || 'Your vote is recorded.'));
      await load();
    } catch (failure: any) {
      setFailed(true);
      setMessage(failure?.message || 'The vote failed. Try again.');
    } finally { setBusy(false); }
  };

  return (
    <div className={`space-y-3 ${canVote ? 'pb-24' : ''}`} data-testid="cgm-student-ballot">
      <div className="cgm-ballot-hero">
        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-100">Your ballot</p>
        <h2 className="mt-1 text-lg font-black leading-tight">{election.title || 'Election'}</h2>
        <p className="mt-1 text-[11px] font-semibold text-emerald-50">
          {[election.role, election.anonymity === 'anonymous' ? 'Anonymous ballot' : 'Public roll', `${candidates.length} candidate${candidates.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-white ring-1 ring-white/25">{statusWord || 'election'}</span>
          {detail.voted && <span className="rounded-full bg-white px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-700">Voted</span>}
          {election.status === 'closed' && <span className="rounded-full bg-white/15 px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-white ring-1 ring-white/25">Results</span>}
        </div>
      </div>

      {focused && (
        <p className="rounded-2xl bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-800 ring-1 ring-emerald-100">
          You opened a voting link — this is the ballot. Pick one candidate below, then confirm.
        </p>
      )}

      {(detail.voted || votedName) && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3" data-testid="cgm-ballot-voted">
          <p className="flex items-center gap-2 text-sm font-black text-emerald-800">
            <CheckCircle2 className="h-4 w-4" /> {votedName ? `Vote recorded for ${votedName}` : 'Your vote is recorded'}
          </p>
          <p className="mt-1 text-[11px] font-semibold text-emerald-700">
            {election.anonymity === 'anonymous'
              ? 'Anonymous ballot — nobody, not even the organizer, can see who you chose.'
              : 'Your choice is on the public roll for this group.'}
            {election.allowVoteChange && isOpen ? ' You may change it until voting closes.' : ' One vote per member.'}
          </p>
        </div>
      )}

      {isOpen && !detail.canVote && (
        <p className="rounded-2xl bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-500">Voting is open, but this ballot is scoped to its group members.</p>
      )}
      {election.status === 'nominating' && (
        <p className="rounded-2xl bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">Nominations are open. The ballot opens for voting once your organizer closes nominations.</p>
      )}

      <ul className="cgm-ballot-list" role={canVote ? 'radiogroup' : undefined} aria-label="Candidates">
        {candidates.map((candidate, index) => {
          const selected = choice === candidate.id;
          const votes = tally.get(candidate.id) ?? 0;
          const percent = election.status === 'closed' && totalVotes > 0 ? Math.round((votes / totalVotes) * 100) : 0;
          return (
            <li key={candidate.id}>
              <button
                type="button"
                role={canVote ? 'radio' : undefined}
                aria-checked={canVote ? selected : undefined}
                aria-disabled={canVote ? undefined : true}
                disabled={!canVote}
                data-testid={`cgm-ballot-candidate-${candidate.id}`}
                onClick={() => { if (canVote) { setChoice(candidate.id); setMessage(null); setFailed(false); } }}
                className={`cgm-ballot-card ${selected ? 'is-selected' : ''} ${canVote ? '' : 'is-static'}`}
              >
                <span className="cgm-ballot-avatar">{initialsOf(candidate.name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-black leading-tight text-slate-900">{candidate.name}</span>
                  <span className="mt-0.5 block text-[11px] font-semibold text-slate-400">
                    {candidate.indexNumber ? String(candidate.indexNumber) : `Candidate ${index + 1}`}
                  </span>
                  {candidate.statement && <span className="mt-1 block text-[11px] font-medium leading-snug text-slate-500">{candidate.statement}</span>}
                  {election.status === 'closed' && (
                    <span className="mt-2 block">
                      <span className="flex items-center justify-between text-[11px] font-black text-slate-500">
                        <span>{votes} vote{votes === 1 ? '' : 's'}</span>
                        <span>{percent}%</span>
                      </span>
                      <span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <span className={`block h-full rounded-full ${votes === leader && leader > 0 ? 'bg-emerald-500' : 'bg-slate-300'}`} style={{ width: `${percent}%` }} />
                      </span>
                    </span>
                  )}
                </span>
                {canVote && (
                  <span className="cgm-ballot-mark" aria-hidden="true">{selected ? <CheckCircle2 className="h-4 w-4" /> : null}</span>
                )}
              </button>
            </li>
          );
        })}
        {!candidates.length && (
          <li className="rounded-2xl border border-dashed border-slate-200 px-4 py-6 text-center text-xs font-semibold text-slate-400">
            No candidates on this ballot yet.
          </li>
        )}
      </ul>

      {election.status === 'closed' && !detail.results && (
        <p className="rounded-2xl bg-slate-50 px-4 py-3 text-xs font-semibold text-slate-500">Voting closed — results appear in your activity once announced.</p>
      )}

      {message && (
        <p role="status" className={`rounded-2xl px-4 py-3 text-xs font-bold ${failed ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>{message}</p>
      )}

      {canVote && (
        <div className="cgm-ballot-bar">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-black text-slate-900">{chosen ? chosen.name : 'No candidate picked yet'}</p>
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{chosen ? 'Tap to confirm your vote' : 'Pick one candidate above'}</p>
          </div>
          <button type="button" className="cgm-primary-button" disabled={!chosen || busy} onClick={() => void cast()}>
            {busy ? 'Sending…' : 'Cast my vote'}
          </button>
        </div>
      )}
    </div>
  );
};

const MyElectionsView = ({ focusElectionId, onClearFocus, leaderElectionId, onClearLeader }: { focusElectionId?: number | null; onClearFocus?: () => void; leaderElectionId?: number | null; onClearLeader?: () => void }) => {
  const [rows, setRows] = useState<any[] | null>(null);
  const [openId, setOpenId] = useState<number | null>(focusElectionId ? Number(focusElectionId) : null);
  useEffect(() => { void cgmStudent.electionsList().then((data: any) => setRows((data.data || data) as any[])).catch(() => setRows([])); }, []);
  const open = openId ? (rows || []).find((row) => Number(row.id) === Number(openId)) || null : null;
  const badge = (status: string) => status === 'voting' ? 'bg-emerald-600 text-white' : status === 'nominating' ? 'bg-amber-100 text-amber-800' : status === 'closed' ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-500';

  // A ballot opens as its own page: the list is a list of elections, never a
  // wall of candidates.
  if (openId) {
    return (
      <div className="space-y-3" data-testid="cgm-student-ballot-page">
        <button type="button" className="mini-button" data-testid="cgm-ballot-back"
          onClick={() => { setOpenId(null); if (onClearFocus) onClearFocus(); }}>
          <ArrowLeft className="mr-1 inline h-3.5 w-3.5" /> All my elections
        </button>
        {leaderElectionId && Number(leaderElectionId) === Number(openId) && (
          <LeaderApplyView electionId={Number(leaderElectionId)} onClear={() => setOpenId(null)} />
        )}
        <ElectionVoteCard electionId={Number(openId)} focused={Boolean(focusElectionId) && Number(focusElectionId) === Number(openId)} />
        {!open && rows && <p className="text-[11px] font-semibold text-slate-400">This ballot is not in your list — it may have been deleted by your organizer.</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="cgm-student-elections">
      {leaderElectionId ? (
        <LeaderApplyView electionId={Number(leaderElectionId)} onClear={onClearLeader} />
      ) : null}
      {focusElectionId && (
        <div className={card}>
          <p className={label}>Ballot opened from a link</p>
          <p className="mt-1 text-xs font-medium text-slate-500">Your voting link points at election #{Number(focusElectionId)}.</p>
          <button type="button" className="cgm-primary-button mt-3" onClick={() => setOpenId(Number(focusElectionId))}>Open that ballot</button>
        </div>
      )}
      <div className={card}>
        <p className={label}>My elections</p>
        <p className="mt-1 text-[11px] font-medium text-slate-500">Tap an election to open its ballot full page.</p>
        {rows === null && <p className="mt-2 text-xs font-semibold text-slate-400">Loading…</p>}
        {rows?.length === 0 && <p className="mt-2 text-xs font-medium text-slate-500">No elections yet — they appear here the moment your organizer opens one.</p>}
        <ul className="mt-3 space-y-2">
          {(rows || []).map((row) => (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => setOpenId(Number(row.id))}
                data-testid={`cgm-student-election-${row.id}`}
                className="cgm-record-row"
              >
                <span className="cgm-record-icon"><Vote className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-black text-slate-900">{row.title || 'Election'}</span>
                  <span className="mt-0.5 block truncate text-[11px] font-semibold text-slate-400">
                    {[row.className, row.activityName, row.role].filter(Boolean).join(' · ')}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-[9px] font-black uppercase tracking-wider ${badge(String(row.status))}`}>{row.status}</span>
                    {row.voted && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[9px] font-black uppercase tracking-wider text-emerald-700">voted</span>}
                  </span>
                </span>
                <span className="flex flex-none flex-col items-end gap-1">
                  <ChevronRight className="h-4 w-4 text-slate-300" />
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700">
                    {row.status === 'voting' && !row.voted ? 'Vote now' : 'Open'}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

const AttendanceView = () => {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { void cgmStudent.attendance().then(setRows).catch(() => setRows([])); }, []);
  return (
    <div className="space-y-4">
      <div className={card}><p className={label}>My attendance</p></div>
      {rows === null && <p className="text-sm font-semibold text-slate-400">Loading…</p>}
      {rows?.length === 0 && <Empty icon={ClipboardList} title="No attendance yet" text="Sessions appear here once your organizer records them." />}
      {rows && rows.length > 0 && (
        <div className={card}>
          <ul className="divide-y divide-slate-100">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <p className="text-sm font-bold text-slate-800">{row.title}</p>
                  <p className="text-[11px] font-semibold text-slate-400">{row.activity_name} · {formatDate(row.session_date)}{row.corrected_at ? ' · corrected' : ''}</p>
                </div>
                <span className={`rounded-full px-3 py-1 text-[10px] font-black uppercase tracking-wider ring-1 ${row.status === 'present' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : row.status === 'late' ? 'bg-amber-50 text-amber-700 ring-amber-200' : row.status === 'excused' ? 'bg-sky-50 text-sky-700 ring-sky-200' : 'bg-red-50 text-red-600 ring-red-200'}`}>{row.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

const CalendarView = () => {
  const [events, setEvents] = useState<any[] | null>(null);
  const [filter, setFilter] = useState<string>('all');
  const [monthCursor, setMonthCursor] = useState(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), 1); });
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  useEffect(() => { void cgmStudent.calendar().then(setEvents).catch(() => setEvents([])); }, []);
  const visible = (events || []).filter((event) => filter === 'all' || event.type === filter);

  const dayKey = (value: unknown) => {
    const date = new Date(String(value).replace(' ', 'T'));
    return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  };
  const monthLabel = monthCursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const firstWeekday = (monthCursor.getDay() + 6) % 7; // Monday-first grid
  const daysInMonth = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 0).getDate();
  const eventsByDay = new Map<string, any[]>();
  for (const event of visible) {
    const key = dayKey(event.at);
    if (!key) continue;
    eventsByDay.set(key, [...(eventsByDay.get(key) || []), event]);
  }
  const todayKey = dayKey(new Date().toISOString());
  const selectedEvents = selectedDay ? (eventsByDay.get(selectedDay) || []) : null;

  return (
    <div className="space-y-4">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className={label}>My calendar</p>
          <div className="flex gap-1.5">
            {['all', 'activity', 'election', 'attendance'].map((key) => (
              <button key={key} type="button" onClick={() => setFilter(key)} className={`rounded-full px-3 py-1.5 text-[10px] font-black uppercase tracking-wider transition ${filter === key ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-700'}`}>{key === 'all' ? 'All' : key}</button>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <div className="flex items-center justify-between">
            <button type="button" className="mini-button" onClick={() => setMonthCursor(new Date(monthCursor.getFullYear(), monthCursor.getMonth() - 1, 1))} aria-label="Previous month">‹</button>
            <p className="text-sm font-black text-slate-800">{monthLabel}</p>
            <button type="button" className="mini-button" onClick={() => setMonthCursor(new Date(monthCursor.getFullYear(), monthCursor.getMonth() + 1, 1))} aria-label="Next month">›</button>
          </div>
          <div className="mt-3 grid grid-cols-7 gap-1 text-center">
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, index) => (
              <p key={`${day}-${index}`} className="text-[10px] font-black uppercase text-slate-400">{day}</p>
            ))}
            {Array.from({ length: firstWeekday }, (_, index) => <span key={`pad-${index}`} />)}
            {Array.from({ length: daysInMonth }, (_, index) => {
              const date = new Date(monthCursor.getFullYear(), monthCursor.getMonth(), index + 1);
              const key = dayKey(date.toISOString());
              const dayEvents = eventsByDay.get(key) || [];
              const isSelected = selectedDay === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedDay(isSelected ? null : key)}
                  aria-label={`${date.toLocaleDateString()} — ${dayEvents.length} event(s)`}
                  aria-pressed={isSelected}
                  className={`relative rounded-lg py-1.5 text-xs font-bold transition ${isSelected ? 'bg-emerald-600 text-white' : key === todayKey ? 'bg-emerald-100 text-emerald-800' : dayEvents.length ? 'bg-slate-100 text-slate-700 hover:bg-emerald-50' : 'text-slate-400 hover:bg-slate-50'}`}
                >
                  {index + 1}
                  {dayEvents.length > 0 && (
                    <span className={`absolute inset-x-0 bottom-0.5 mx-auto h-1 w-1 rounded-full ${isSelected ? 'bg-white' : 'bg-emerald-500'}`} />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {selectedEvents && (
          <div className="mt-4">
            <p className={label}>{selectedDay && new Date(`${selectedDay}T00:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</p>
            <ul className="mt-2 space-y-2">
              {selectedEvents.map((event, index) => (
                <li key={index} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
                  <div>
                    <p className="text-sm font-bold text-slate-800">{event.title}</p>
                    <p className="text-[11px] font-semibold text-slate-400">{event.type}</p>
                  </div>
                  <span className="text-xs font-black text-slate-500">{String(event.at).slice(11, 16) || '—'}</span>
                </li>
              ))}
              {!selectedEvents.length && <li className="py-3 text-center text-xs font-medium text-slate-400">Nothing on this day.</li>}
            </ul>
          </div>
        )}
      </div>

      <div className={card}>
        <p className={label}>All upcoming</p>
        <ul className="mt-3 space-y-2">
          {visible.map((event, index) => (
            <li key={index} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3">
              <div>
                <p className="text-sm font-bold text-slate-800">{event.title}</p>
                <p className="text-[11px] font-semibold text-slate-400">{event.type}</p>
              </div>
              <span className="text-xs font-black text-slate-500">{formatDate(event.at)}</span>
            </li>
          ))}
          {events && !visible.length && <li className="py-6 text-center text-xs font-medium text-slate-400">Nothing scheduled.</li>}
        </ul>
      </div>
    </div>
  );
};

const NotificationsView = ({ onChanged, onOpenLink }: { onChanged: () => void; onOpenLink: (link: string) => void }) => {
  const [rows, setRows] = useState<any[] | null>(null);
  const [prefs, setPrefs] = useState<any | null>(null);
  const [prefBusy, setPrefBusy] = useState<string | null>(null);
  const load = useCallback(async () => { setRows(await cgmStudent.notifications().catch(() => [])); }, []);
  useEffect(() => { void load(); void cgmStudent.notificationPrefs().then((next) => setPrefs(next?.data || null)).catch(() => setPrefs(null)); }, [load]);
  const togglePref = async (category: string, muted: boolean) => {
    setPrefBusy(category);
    try {
      await cgmStudent.saveNotificationPrefs([{ category, muted }]);
      setPrefs((current: any) => current ? ({
        ...current,
        prefs: current.prefs.map((entry: any) => (entry.category === category ? { ...entry, muted } : entry)),
      }) : current);
    } finally { setPrefBusy(null); }
  };
  return (
    <div className="space-y-4">
      <InstallAppCard card={card} label={label} />
      <NotifyCard card={card} label={label} />
      <div className="flex items-center justify-between">
        <div className={card + ' flex-1'}><p className={label}>Notifications</p></div>
        <button type="button" className="mini-button ml-3" onClick={async () => { await cgmStudent.markRead({ all: true }); await load(); onChanged(); }}>Mark all read</button>
      </div>
      {prefs && (
        <div className={card}>
          <p className={label}>Email & notice preferences</p>
          <p className="mt-1 text-xs font-medium text-slate-500">Choose which everyday notices you receive. Security and registration decisions always arrive — they cannot be turned off.</p>
          <ul className="mt-3 space-y-1.5">
            {prefs.prefs.map((entry: any) => (
              <li key={entry.category} className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-2.5">
                <span className="text-sm font-bold capitalize text-slate-700">{entry.category}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={entry.muted}
                  disabled={prefBusy === entry.category}
                  onClick={() => void togglePref(entry.category, !entry.muted)}
                  className={`relative h-5 w-9 rounded-full transition ${entry.muted ? 'bg-slate-300' : 'bg-emerald-600'}`}
                  aria-label={`${entry.muted ? 'Unmute' : 'Mute'} ${entry.category} notifications`}
                >
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${entry.muted ? 'left-0.5' : 'left-[18px]'}`} />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-[11px] font-semibold text-slate-400">Always on: {(prefs.critical || []).join(', ')}.</p>
        </div>
      )}
      <div className={card}>
        <p className={label}>My records</p>
        <p className="mt-1 text-xs font-medium text-slate-500">Download your own attendance, group and leadership history as a spreadsheet-ready CSV. Your records survive leaving a class or an activity being archived.</p>
        <button type="button" className="mini-button mt-3" onClick={() => void downloadMyRecords().catch(() => {})}>Download my records (CSV)</button>
      </div>
      {rows === null && <p className="text-sm font-semibold text-slate-400">Loading…</p>}
      {rows?.length === 0 && <Empty icon={Bell} title="No notifications" text="Approvals, assignments and election news arrive here." />}
      {rows && rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id} className={`${card} ${row.read_at ? 'opacity-70' : 'border-emerald-200'}`} data-testid={`cgm-notification-${row.id}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-black text-slate-800">{row.title}</p>
                  <p className="mt-1 text-sm text-slate-600">{row.body}</p>
                  <p className="mt-2 text-[11px] font-semibold text-slate-400">{formatWhen(row.created_at)}</p>
                  {/* The whole point: a notice about your group opens your
                      group. Tapping it marks it read and takes you there. */}
                  {row.link && (
                    <button
                      type="button"
                      data-testid={`cgm-notification-open-${row.id}`}
                      className="mini-button mt-2"
                      onClick={async () => {
                        if (!row.read_at) { await cgmStudent.markRead({ ids: [Number(row.id)] }).catch(() => undefined); onChanged(); }
                        onOpenLink(String(row.link));
                      }}
                    >
                      Open <ChevronRight className="ml-0.5 inline h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {!row.read_at && (
                  <button type="button" className="mini-button shrink-0" onClick={async () => { await cgmStudent.markRead({ ids: [Number(row.id)] }); await load(); onChanged(); }}>
                    <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" /> Read
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// [change-request field (server vocabulary), label, key on /student/me
// (camelCase — publicStudent projects fullName/indexNumber), changeable]
const PROFILE_FIELDS: Array<[string, string, string, boolean]> = [
  ['full_name', 'Full name', 'fullName', true],
  ['phone', 'Telephone number', 'phone', true],
  ['gender', 'Gender', 'gender', true],
  ['email', 'Email address', 'email', true],
  ['index_number', 'Index number (fixed)', 'indexNumber', false],
];

const ProfileView = ({ me, onChanged }: { me: any; onChanged: () => void }) => {
  const [field, setField] = useState('full_name');
  const [newValue, setNewValue] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Passkey change REQUEST flow — the passkey is always system-generated:
  // prove the current one, the organizer approves, then Generate allocates
  // the next unique passkey (shown once, never chosen by the student).
  const [pkCurrent, setPkCurrent] = useState('');
  const [pkClassId, setPkClassId] = useState<number | null>(null);
  const [passkeyReq, setPasskeyReq] = useState<any>(null);
  const [issuedPasskey, setIssuedPasskey] = useState<string | null>(null);
  const activeClasses: any[] = (me?.classes || []).filter((entry: any) => (entry.member_status || entry.status) === 'active');
  const loadPasskeyRequest = async () => {
    try { const result: any = await cgmStudent.myPasskeyRequest(); setPasskeyReq(result?.data ?? null); }
    catch { setPasskeyReq(null); }
  };
  useEffect(() => { void loadPasskeyRequest(); }, []);

  const student = me?.student || {};
  // Fixed identity fields are SHOWN (read-only) so students always know what
  // is on file — only the change-request form treats them as locked.
  const currentValue = (displayKey: string) => {
    if (displayKey === 'gender') return student.gender && student.gender !== 'unknown' ? student.gender : 'Not set yet';
    const value = (student as any)[displayKey];
    return value ? String(value) : 'Not provided';
  };

  return (
    <div className="space-y-5">
      <div className={card}>
        <p className={label}>My profile</p>
        <h2 className="mt-1 text-xl font-black text-slate-900">{student.fullName}</h2>
        <dl className="mt-4 grid gap-2 sm:grid-cols-2">
          {PROFILE_FIELDS.map(([key, text, displayKey]) => (
            <div key={key} className="rounded-xl bg-slate-50 px-4 py-3">
              <dt className={label}>{text}</dt>
              <dd className="mt-0.5 text-sm font-bold text-slate-800">{currentValue(displayKey)}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-[11px] font-medium text-slate-400">Every change needs organizer approval. Index numbers can only be corrected by your organizer.</p>
      </div>

      <div className={card}>
        <p className={label}>Request a change</p>
        <form
          className="mt-3 space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true); setMessage(null); setError(null);
            try {
              const result = await cgmStudent.requestProfileChange({ field, newValue, reason: reason || undefined });
              setMessage(String((result as any)?.message || 'Request submitted.'));
              setNewValue(''); setReason(''); onChanged();
            } catch (failure: any) { setError(failure?.message || 'The request failed.'); }
            finally { setBusy(false); }
          }}
        >
          <select className={inputClass} value={field} onChange={(event) => setField(event.target.value)} aria-label="Field to change">
            {PROFILE_FIELDS.filter(([key]) => key !== 'index_number').map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          </select>
          {field === 'gender' ? (
            <select className={inputClass} value={newValue} onChange={(event) => setNewValue(event.target.value)} aria-label="New value">
              <option value="">Choose…</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="unknown">Prefer not to say / correct to unknown</option>
            </select>
          ) : (
            <input required className={inputClass} value={newValue} onChange={(event) => setNewValue(event.target.value)} placeholder="New value" aria-label="New value" />
          )}
          <textarea className={`${inputClass} min-h-16`} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why is this change needed? (optional)" aria-label="Reason" />
          <button type="submit" disabled={busy} className="cgm-primary-button">{busy ? 'Sending…' : 'Submit for approval'}</button>
          {message && <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{message}</p>}
          {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-600">{error}</p>}
        </form>
      </div>

      <div className={card} data-testid="cgm-student-passkey-card">
        <p className={label}>Change my passkey — system-generated</p>
        <p className="mt-1 text-[11px] font-medium text-slate-400">
          You never type your own new passkey: the system generates it so it can never clash with another student&rsquo;s key.
          Prove who you are with your <span className="font-bold">current passkey</span> to ask your organizer; when they approve
          (or send you the link), a <span className="font-bold">Generate new passkey</span> button appears here.
          If you cannot sign in at all, send the request from the sign-in page instead — your organizer approves it there too.
        </p>
        {issuedPasskey && (
          <div className="mt-3 rounded-xl bg-emerald-50 px-4 py-3" role="alert">
            <p className="text-[10px] font-black uppercase tracking-wider text-emerald-700">Your new passkey — shown only once, save it now</p>
            <p className="mt-1 font-mono text-lg font-black tracking-wider text-emerald-900">{issuedPasskey}</p>
          </div>
        )}
        {passkeyReq?.status === 'pending' && (
          <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-xs font-bold text-amber-700" data-testid="cgm-passkey-request-pending">
            Request sent {passkeyReq.requestedAt ? `on ${new Date(passkeyReq.requestedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} ` : ''}— waiting for your organizer to approve it.
          </p>
        )}
        {passkeyReq?.status === 'approved' && (
          <div className="mt-3">
            <button
              type="button"
              data-testid="cgm-passkey-generate"
              disabled={busy}
              onClick={async () => {
                setBusy(true); setMessage(null); setError(null);
                try {
                  const result: any = await cgmStudent.generatePasskey();
                  setIssuedPasskey(String(result?.passkey || ''));
                  setPasskeyReq(null);
                  setMessage(String(result?.message || 'New passkey generated.'));
                  onChanged();
                } catch (failure: any) { setError(failure?.message || 'The generation failed.'); }
                finally { setBusy(false); void loadPasskeyRequest(); }
              }}
              className="cgm-primary-button"
            >
              {busy ? 'Generating…' : '🔑 Generate new passkey'}
            </button>
            <p className="mt-1 text-[10px] font-medium text-slate-400">Approved by your organizer — the system picks the next unique passkey.</p>
          </div>
        )}
        {passkeyReq?.status === 'declined' && (
          <p className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-xs font-bold text-red-600">
            {passkeyReq.handledLabel ? `${passkeyReq.handledLabel} declined your request.` : 'Your request was declined.'} You can ask again below.
          </p>
        )}
        {passkeyReq?.status !== 'pending' && passkeyReq?.status !== 'approved' && (
          <form
            className="mt-3 grid gap-2 sm:grid-cols-2"
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true); setMessage(null); setError(null);
              try {
                const result: any = await cgmStudent.requestPasskeyChange(pkClassId, pkCurrent);
                setMessage(String((result as any)?.message || 'Request sent.'));
                setPkCurrent('');
                await loadPasskeyRequest();
                onChanged();
              } catch (failure: any) { setError(failure?.message || 'The request failed.'); }
              finally { setBusy(false); }
            }}
          >
            {activeClasses.length > 1 && (
              <select className={inputClass} value={pkClassId ?? ''} onChange={(event) => setPkClassId(Number(event.target.value) || null)} aria-label="Class for the passkey request">
                <option value="">Choose class…</option>
                {activeClasses.map((entry: any) => <option key={entry.class_id} value={Number(entry.class_id)}>{entry.class_name || entry.name || `Class ${entry.class_id}`}</option>)}
              </select>
            )}
            <input required type="password" className={inputClass} value={pkCurrent} onChange={(event) => setPkCurrent(event.target.value)} placeholder="Current passkey (proves it is you)" autoComplete="current-password" />
            <button type="submit" disabled={busy} className="cgm-primary-button sm:col-span-2" data-testid="cgm-passkey-request-submit">{busy ? 'Sending…' : 'Request passkey change from my organizer'}</button>
          </form>
        )}
        {message && <p role="status" className="mt-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">{message}</p>}
        {error && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-600">{error}</p>}
      </div>
    </div>
  );
};

const HistoryView = ({ me }: { me: any }) => {
  const classes: any[] = me?.classes || [];
  const [archive, setArchive] = useState<any[] | null>(null);
  useEffect(() => {
    const run = async () => {
      try {
        const lists = await Promise.all(classes.map((entry) => cgmStudent.classDashboard(Number(entry.class_id)).catch(() => null)));
        const completed = lists.flatMap((detail) => (detail?.activities || []).filter((activity: any) => ['completed', 'archived'].includes(activity.status)));
        setArchive(completed);
      } catch { setArchive([]); }
    };
    void run();
  }, [classes.length]);
  return (
    <div className="space-y-4">
      <div className={card}><p className={label}>Activity history</p></div>
      {archive === null && <p className="text-sm font-semibold text-slate-400">Loading…</p>}
      {archive?.length === 0 && <Empty icon={Clock} title="Nothing completed yet" text="Completed and archived activities are preserved here." />}
      {archive && archive.length > 0 && (
        <ul className="space-y-2">
          {archive.map((activity: any) => (
            <li key={activity.id} className={`${card} flex items-center justify-between`}>
              <div>
                <p className="text-sm font-black text-slate-800">{activity.name}</p>
                <p className="text-[11px] font-semibold text-slate-400">{activity.type} · {activity.status}</p>
              </div>
              <span className="text-xs font-bold text-slate-400">{formatDate(activity.completedAt || activity.publishedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
