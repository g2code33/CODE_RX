import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, Link2, RefreshCw, ShieldCheck, Trash2, Users, X } from 'lucide-react';
import {
  copyText, sampling, type IdentityField, type InvitationView, type RegistrationMode,
  type RegistrationPanel, type RegistrationSettings,
} from '../../lib/sampling';

/**
 * Sharing and access (M11), plus the organiser's side of guest identity (M10).
 *
 * Everything here is a policy the *server* enforces: this panel writes settings
 * and issues credentials, it never decides who may join. An invitation link and
 * a participant link are visibly different things, because they authorise
 * different questions.
 */

const MODE_OPTIONS: Array<{ value: RegistrationMode; label: string }> = [
  { value: 'invitation', label: 'Invitation only' },
  { value: 'open', label: 'Open link' },
  { value: 'discovery', label: 'Discoverable by members' },
  { value: 'closed', label: 'Closed — nobody new' },
];

const FIELD_OPTIONS: Array<{ value: IdentityField; label: string }> = [
  { value: 'hidden', label: 'Not asked' },
  { value: 'optional', label: 'Optional' },
  { value: 'required', label: 'Required' },
];

const when = (value: string | null | undefined): string => {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

const stateTone: Record<string, string> = {
  active: 'fulfilled', revoked: 'muted', expired: 'muted', exhausted: 'disputed',
};
const participantTone: Record<string, string> = {
  active: 'fulfilled', pending: 'pending', rejected: 'disputed', removed: 'muted',
};

export const SamplingSharing = ({ gameId, onFlash }: { gameId: number; onFlash: (message: string) => void }) => {
  const [panel, setPanel] = useState<RegistrationPanel | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [draft, setDraft] = useState<RegistrationSettings | null>(null);
  const [kind, setKind] = useState<'private' | 'restricted' | 'open'>('restricted');
  const [label, setLabel] = useState('');
  const [maxUses, setMaxUses] = useState('10');
  const [expiry, setExpiry] = useState('');
  const [audience, setAudience] = useState<'anyone' | 'members' | 'guests'>('anyone');
  const [needsApproval, setNeedsApproval] = useState(false);
  const [issuedLink, setIssuedLink] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await sampling.registration(gameId);
      if (!mounted.current) return;
      setPanel(next);
      setDraft(next.settings);
      setError(null);
    } catch (failure: any) {
      if (!mounted.current) return;
      setError(failure?.message || 'Sharing settings could not be loaded.');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [gameId]);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!draft || busy) return;
    setBusy('save');
    try {
      const result = await sampling.setRegistration(gameId, {
        mode: draft.mode,
        opensAt: draft.opensAt,
        closesAt: draft.closesAt,
        maxParticipants: draft.maxParticipants,
        requiresApproval: draft.requiresApproval,
        closed: draft.closed,
        identityPolicy: draft.identityPolicy,
      });
      if (!mounted.current) return;
      setDraft(result.settings);
      setPanel((current) => (current ? { ...current, settings: result.settings, window: result.window } : current));
      onFlash('Sharing settings saved.');
    } catch (failure: any) {
      onFlash(failure?.message || 'Those settings could not be saved.');
    } finally { if (mounted.current) setBusy(null); }
  };

  const createInvite = async () => {
    if (busy) return;
    setBusy('invite');
    setIssuedLink(null);
    try {
      const result = await sampling.createInvitation(gameId, {
        kind,
        label: label || undefined,
        audience,
        maxUses: kind === 'open' ? null : kind === 'private' ? 1 : Number(maxUses) || null,
        expiresAt: expiry || null,
        requiresApproval: needsApproval,
      });
      if (!mounted.current) return;
      setPanel((current) => (current ? { ...current, invitations: result.invitations } : current));
      setIssuedLink(result.invitation.link);
      setLabel('');
      onFlash('Invitation created — copy the link now.');
    } catch (failure: any) {
      onFlash(failure?.message || 'That invitation could not be created.');
    } finally { if (mounted.current) setBusy(null); }
  };

  const revoke = async (invitation: InvitationView) => {
    setBusy(`revoke-${invitation.id}`);
    try {
      const result = await sampling.revokeInvitation(gameId, invitation.id);
      if (!mounted.current) return;
      setPanel((current) => (current ? { ...current, invitations: result.invitations } : current));
      onFlash('Invitation revoked. Anyone who already joined keeps their place.');
    } catch (failure: any) {
      onFlash(failure?.message || 'That invitation could not be revoked.');
    } finally { if (mounted.current) setBusy(null); }
  };

  const setStatus = async (participantId: number, status: 'active' | 'pending' | 'rejected' | 'removed') => {
    setBusy(`p-${participantId}`);
    try {
      const result = await sampling.setParticipantStatus(gameId, participantId, status);
      if (!mounted.current) return;
      setPanel((current) => (current ? { ...current, participants: result.participants } : current));
      onFlash(status === 'active' ? 'Participant confirmed.' : `Participant marked ${status}.`);
    } catch (failure: any) {
      onFlash(failure?.message || 'That change could not be saved.');
    } finally { if (mounted.current) setBusy(null); }
  };

  const erase = async (participantId: number) => {
    setBusy(`p-${participantId}`);
    try {
      const result = await sampling.eraseParticipant(gameId, participantId);
      if (!mounted.current) return;
      setPanel((current) => (current ? { ...current, participants: result.participants } : current));
      onFlash('Identity removed. Their draws and claims stay on the record.');
    } catch (failure: any) {
      onFlash(failure?.message || 'That identity could not be removed.');
    } finally { if (mounted.current) setBusy(null); }
  };

  const rotate = async (participantId: number) => {
    setBusy(`p-${participantId}`);
    try {
      const result = await sampling.rotateParticipantCredential(gameId, participantId);
      if (!mounted.current) return;
      setIssuedLink(result.link);
      onFlash('New participant link issued. The old one no longer works.');
    } catch (failure: any) {
      onFlash(failure?.message || 'A new link could not be issued.');
    } finally { if (mounted.current) setBusy(null); }
  };

  const copy = async (value: string) => {
    const ok = await copyText(value);
    onFlash(ok ? 'Link copied.' : 'Copy failed — select the link and copy it by hand.');
  };

  if (loading) return <p className="text-xs font-semibold text-slate-500" data-testid="sampling-sharing-loading">Loading sharing settings…</p>;
  if (error) return <p className="text-xs font-semibold text-rose-600" data-testid="sampling-sharing-error">{error}</p>;
  if (!panel || !draft) return null;

  return (
    <div className="grid gap-3" data-testid="sampling-sharing">
      {/* Registration policy ------------------------------------------------ */}
      <div className="sampling-row">
        <p className="text-sm font-black text-slate-900">Who can join</p>
        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400" data-testid="sampling-sharing-window">
          {panel.window.open ? 'Registration open' : panel.window.reason}
        </span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="sampling-field">
          <span className="sampling-label">Joining</span>
          <select className="sampling-input" value={draft.mode} disabled={busy !== null}
            onChange={(event) => setDraft({ ...draft, mode: event.target.value as RegistrationMode })}
            data-testid="sampling-sharing-mode">
            {MODE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <label className="sampling-field">
          <span className="sampling-label">Participant limit</span>
          <input className="sampling-input" type="number" min={1} max={500} placeholder="No limit"
            value={draft.maxParticipants ?? ''} disabled={busy !== null}
            onChange={(event) => setDraft({
              ...draft,
              maxParticipants: event.target.value === '' ? null : Number(event.target.value),
            })} data-testid="sampling-sharing-max" />
        </label>
        <label className="sampling-field">
          <span className="sampling-label">Opens</span>
          <input className="sampling-input" type="date" value={(draft.opensAt || '').slice(0, 10)}
            onChange={(event) => setDraft({ ...draft, opensAt: event.target.value || null })}
            data-testid="sampling-sharing-opens" />
        </label>
        <label className="sampling-field">
          <span className="sampling-label">Closes</span>
          <input className="sampling-input" type="date" value={(draft.closesAt || '').slice(0, 10)}
            onChange={(event) => setDraft({ ...draft, closesAt: event.target.value || null })}
            data-testid="sampling-sharing-closes" />
        </label>
      </div>

      <div className="flex flex-wrap gap-3">
        <label className="sampling-choice">
          <input type="checkbox" checked={draft.requiresApproval}
            onChange={(event) => setDraft({ ...draft, requiresApproval: event.target.checked })}
            data-testid="sampling-sharing-approval" />
          <span><span className="block text-xs font-black text-slate-800">I approve each join</span>
            <span className="block text-[10px] font-semibold text-slate-500">New participants wait until you confirm them.</span></span>
        </label>
        <label className="sampling-choice">
          <input type="checkbox" checked={draft.closed}
            onChange={(event) => setDraft({ ...draft, closed: event.target.checked })}
            data-testid="sampling-sharing-closed" />
          <span><span className="block text-xs font-black text-slate-800">Registration closed</span>
            <span className="block text-[10px] font-semibold text-slate-500">Existing participants keep their places.</span></span>
        </label>
      </div>

      <div className="sampling-row">
        <p className="text-sm font-black text-slate-900">What a guest is asked for</p>
        <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Display name is always required</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {(['phone', 'email'] as const).map((fieldName) => (
          <label key={fieldName} className="sampling-field">
            <span className="sampling-label">{fieldName === 'phone' ? 'Phone number' : 'Email address'}</span>
            <select className="sampling-input" value={draft.identityPolicy[fieldName]} disabled={busy !== null}
              onChange={(event) => setDraft({
                ...draft,
                identityPolicy: { ...draft.identityPolicy, [fieldName]: event.target.value as IdentityField },
              })} data-testid={`sampling-sharing-identity-${fieldName}`}>
              {FIELD_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        ))}
      </div>
      <p className="text-[10px] font-semibold text-slate-500">
        Collect only what the game needs. The policy is enforced on the server when somebody joins, and the version in
        force is recorded against their participation.
      </p>

      <div>
        <button type="button" className="sampling-button sampling-button--gold" onClick={() => void save()}
          disabled={busy !== null} data-testid="sampling-sharing-save">
          <ShieldCheck className="h-3.5 w-3.5" /> {busy === 'save' ? 'Saving…' : 'Save sharing settings'}
        </button>
      </div>

      {/* Invitations --------------------------------------------------------- */}
      <div className="sampling-section-title"><Link2 className="h-3.5 w-3.5" /> Invitations</div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="sampling-field">
          <span className="sampling-label">Kind</span>
          <select className="sampling-input" value={kind} onChange={(event) => setKind(event.target.value as any)}
            data-testid="sampling-invite-kind">
            <option value="private">Private — one person</option>
            <option value="restricted">Restricted — limited uses</option>
            <option value="open">Open — anyone with the link</option>
          </select>
        </label>
        <label className="sampling-field">
          <span className="sampling-label">Audience</span>
          <select className="sampling-input" value={audience} onChange={(event) => setAudience(event.target.value as any)}
            data-testid="sampling-invite-audience">
            <option value="anyone">Anyone with the link</option>
            <option value="members">CodeRx members only</option>
            <option value="guests">External guests only</option>
          </select>
        </label>
        <label className="sampling-field">
          <span className="sampling-label">Label (only you see it)</span>
          <input className="sampling-input" value={label} maxLength={80} placeholder="Chidi's friends"
            onChange={(event) => setLabel(event.target.value)} data-testid="sampling-invite-label" />
        </label>
        {kind === 'restricted' && (
          <label className="sampling-field">
            <span className="sampling-label">Use limit</span>
            <input className="sampling-input" type="number" min={1} value={maxUses}
              onChange={(event) => setMaxUses(event.target.value)} data-testid="sampling-invite-max" />
          </label>
        )}
        <label className="sampling-field">
          <span className="sampling-label">Expires</span>
          <input className="sampling-input" type="date" value={expiry}
            onChange={(event) => setExpiry(event.target.value)} data-testid="sampling-invite-expiry" />
        </label>
        <label className="sampling-choice sm:mt-5">
          <input type="checkbox" checked={needsApproval} onChange={(event) => setNeedsApproval(event.target.checked)}
            data-testid="sampling-invite-approval" />
          <span className="text-xs font-black text-slate-800">Approve each join from this link</span>
        </label>
      </div>
      <div>
        <button type="button" className="sampling-button" onClick={() => void createInvite()} disabled={busy !== null}
          data-testid="sampling-invite-create">
          <Link2 className="h-3.5 w-3.5" /> {busy === 'invite' ? 'Creating…' : 'Create invitation'}
        </button>
      </div>

      {issuedLink && (
        <div className="sampling-link-row" data-testid="sampling-invite-issued">
          <span className="sampling-link-url">{issuedLink}</span>
          <button type="button" className="sampling-button" onClick={() => void copy(issuedLink)} data-testid="sampling-invite-copy">
            <Copy className="h-3.5 w-3.5" /> Copy
          </button>
        </div>
      )}

      <div className="grid gap-1.5">
        {panel.invitations.length ? panel.invitations.map((invitation) => (
          <div key={invitation.id} className="sampling-link-row" data-testid={`sampling-invitation-${invitation.id}`}
            data-state={invitation.state}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-black text-slate-900">
                {invitation.label || (invitation.kind === 'private' ? 'Private invitation' : invitation.kind === 'open' ? 'Open link' : 'Restricted link')}
              </span>
              <span className="block text-[10px] font-semibold text-slate-500">
                {invitation.kind} · {invitation.uses}{invitation.maxUses ? `/${invitation.maxUses}` : ''} used
                {invitation.expiresAt ? ` · expires ${when(invitation.expiresAt)}` : ''}
                {invitation.requiresApproval ? ' · approval' : ''} · {invitation.hint}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              <span className={`sampling-claim-chip is-${stateTone[invitation.state] || 'muted'}`}>{invitation.state}</span>
              {invitation.state === 'active' && (
                <button type="button" className="sampling-button sampling-button--ghost"
                  onClick={() => void revoke(invitation)} disabled={busy !== null}
                  data-testid={`sampling-invitation-revoke-${invitation.id}`}>
                  <X className="h-3.5 w-3.5" /> Revoke
                </button>
              )}
            </span>
          </div>
        )) : (
          <p className="text-[11px] font-semibold text-slate-500" data-testid="sampling-invitations-empty">
            No invitations yet. A private invitation is one link for one person; an open link lets anyone with it join while
            registration is open.
          </p>
        )}
      </div>

      {/* Participants -------------------------------------------------------- */}
      <div className="sampling-section-title"><Users className="h-3.5 w-3.5" /> Participants</div>
      {panel.participants.length ? (
        <div className="grid gap-1.5">
          {panel.participants.map((participant) => (
            <div key={participant.id} className="sampling-link-row" data-testid={`sampling-participant-row-${participant.id}`}
              data-status={participant.status}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-black text-slate-900">
                  {participant.displayName} {participant.erased && <em className="font-semibold text-slate-400">(identity removed)</em>}
                </span>
                <span className="block text-[10px] font-semibold text-slate-500">
                  {participant.kind === 'guest' ? 'Guest' : 'Member'} · {participant.teamName || 'no team'}
                  {participant.phone ? ` · ${participant.phone}` : ''}{participant.email ? ` · ${participant.email}` : ''}
                </span>
              </span>
              <span className="flex shrink-0 flex-wrap items-center gap-1.5">
                <span className={`sampling-claim-chip is-${participantTone[participant.status] || 'muted'}`}>
                  {participant.status}
                </span>
                {participant.status === 'pending' && (
                  <button type="button" className="sampling-button" onClick={() => void setStatus(participant.id, 'active')}
                    disabled={busy !== null} data-testid={`sampling-participant-approve-${participant.id}`}>
                    <Check className="h-3.5 w-3.5" /> Approve
                  </button>
                )}
                {participant.status === 'pending' && (
                  <button type="button" className="sampling-button sampling-button--ghost"
                    onClick={() => void setStatus(participant.id, 'rejected')} disabled={busy !== null}
                    data-testid={`sampling-participant-reject-${participant.id}`}>
                    <X className="h-3.5 w-3.5" /> Reject
                  </button>
                )}
                {!participant.erased && participant.status !== 'removed' && (
                  <button type="button" className="sampling-button sampling-button--ghost"
                    onClick={() => void rotate(participant.id)} disabled={busy !== null}
                    data-testid={`sampling-participant-rotate-${participant.id}`}>
                    <KeyRound className="h-3.5 w-3.5" /> New link
                  </button>
                )}
                {!participant.erased && (
                  <button type="button" className="sampling-button sampling-button--ghost"
                    onClick={() => void erase(participant.id)} disabled={busy !== null}
                    data-testid={`sampling-participant-erase-${participant.id}`}>
                    <Trash2 className="h-3.5 w-3.5" /> Remove identity
                  </button>
                )}
                {participant.status === 'active' && (
                  <button type="button" className="sampling-button sampling-button--ghost"
                    onClick={() => void setStatus(participant.id, 'removed')} disabled={busy !== null}
                    data-testid={`sampling-participant-remove-${participant.id}`}>
                    Remove
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-[11px] font-semibold text-slate-500" data-testid="sampling-participants-empty">
          Nobody has joined yet. Share an invitation link — the organiser keeps control of who comes in.
        </p>
      )}

      <p className="flex items-start gap-1.5 text-[10px] font-semibold text-slate-500">
        <RefreshCw className="mt-0.5 h-3 w-3 shrink-0" />
        Revoking a link stops future joins. It never erases a participant, and removing an identity never erases the draws
        and claims that belong to the game.
      </p>
    </div>
  );
};
