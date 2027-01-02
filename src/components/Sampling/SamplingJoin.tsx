import { useCallback, useEffect, useRef, useState } from 'react';
import { SplashPublic } from '../SplashStudio/SplashPublic';
import { ArrowLeft, Check, Copy, ShieldCheck, Ticket, Users } from 'lucide-react';
import {
  copyText, samplingShare, type IdentityField, type JoinOutcome, type ShareDescriptor,
} from '../../lib/sampling';

/**
 * A share link's landing page (M10/M11).
 *
 * It answers three questions in order: which game is this, what does the
 * organiser need to know about me, and am I in. The identity fields come from
 * the game's own policy — the page never invents a field, and the server
 * re-validates everything the form submits.
 */

const fieldLabel = (field: IdentityField): string => (field === 'required' ? 'Required' : 'Optional');

export const SamplingJoin = ({ token, onExit }: { token: string; onExit: () => void }) => {
  const [share, setShare] = useState<ShareDescriptor | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [joined, setJoined] = useState<JoinOutcome | null>(null);
  const [copied, setCopied] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const next = await samplingShare.view(token);
      if (!mounted.current) return;
      setShare(next);
      if (next.viewer.kind === 'member' && next.viewer.name) setDisplayName(next.viewer.name);
      setError(null);
    } catch (failure: any) {
      if (!mounted.current) return;
      setError(failure?.message || 'This link could not be opened.');
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const join = async () => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await samplingShare.join(token, {
        displayName,
        phone: phone || undefined,
        email: email || undefined,
      });
      if (!mounted.current) return;
      setJoined(result);
      setShare((current) => (current ? { ...current, alreadyJoined: true } : current));
    } catch (failure: any) {
      if (!mounted.current) return;
      setNotice(failure?.message || 'That join could not be completed.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const copyLink = async () => {
    const link = joined?.participantLink || `${window.location.origin}/#sampling/me/${joined?.token || ''}`;
    const ok = await copyText(link);
    setCopied(ok);
    if (!ok) setNotice('Copy failed — select the link and copy it by hand.');
  };

  const policy = share?.identityPolicy;

  return (
    <div className="sampling-shell">
      <main className="sampling-main sampling-stage-body" data-testid="sampling-join">
        <button type="button" className="sampling-back" onClick={onExit} data-testid="sampling-join-back">
          <ArrowLeft className="h-3.5 w-3.5" /> Back
        </button>

        {/* M14 — a share or invitation link shows the game's published Splash
            above the form, so a guest knows what they are joining. */}
        <SplashPublic surface={{ kind: 'share', token }} />

        {loading && <p className="sampling-stage-note" data-testid="sampling-join-loading">Opening the invitation…</p>}

        {error && (
          <div className="sampling-stage-card" data-testid="sampling-join-error">
            <h2>This link cannot be used</h2>
            <p className="sampling-stage-note">{error}</p>
            <p className="sampling-stage-note mt-1">Ask the organiser for a fresh link — nothing about your account is at risk.</p>
          </div>
        )}

        {share && !joined && (
          <>
            <header className="sampling-stage-card">
              <p className="sampling-stage-outcome-tag">Invitation</p>
              <h1 className="sampling-stage-title">{share.game.title}</h1>
              <p className="sampling-stage-note">
                Organised by {share.organizerLabel} · {share.game.teamCount} team{share.game.teamCount === 1 ? '' : 's'} ·{' '}
                {share.game.totalNumbers} numbers
              </p>
              {share.game.instructions && <p className="sampling-stage-note mt-1">{share.game.instructions}</p>}
              <p className="sampling-stage-note mt-2" data-testid="sampling-join-window">
                {share.registration.open ? share.registration.reason : share.registration.reason}
                {share.registration.seatsLeft !== null ? ` · ${share.registration.seatsLeft} place${share.registration.seatsLeft === 1 ? '' : 's'} left` : ''}
              </p>
            </header>

            <section className="sampling-stage-card" data-testid="sampling-join-form">
              <h2>Who is joining?</h2>
              <p className="sampling-stage-note">
                {share.viewer.kind === 'member'
                  ? 'You are signed in, so this game will be linked to your CodeRx account.'
                  : 'No CodeRx account needed — the organiser only asks for what the game needs.'}
              </p>

              <label className="sampling-field mt-2">
                <span className="sampling-label">Display name · {fieldLabel('required')}</span>
                <input className="sampling-input" value={displayName} maxLength={60} disabled={busy}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="The name on the board" data-testid="sampling-join-name" />
              </label>

              {policy && policy.phone !== 'hidden' && (
                <label className="sampling-field">
                  <span className="sampling-label">Phone · {fieldLabel(policy.phone)}</span>
                  <input className="sampling-input" value={phone} inputMode="tel" disabled={busy}
                    onChange={(event) => setPhone(event.target.value)} data-testid="sampling-join-phone" />
                </label>
              )}

              {policy && policy.email !== 'hidden' && (
                <label className="sampling-field">
                  <span className="sampling-label">Email · {fieldLabel(policy.email)}</span>
                  <input className="sampling-input" value={email} inputMode="email" disabled={busy}
                    onChange={(event) => setEmail(event.target.value)} data-testid="sampling-join-email" />
                </label>
              )}

              <p className="sampling-stage-note mt-2">
                The organiser uses this to run the game. Ask them to remove it when the game is over.
              </p>

              {share.registration.requiresApproval && (
                <p className="sampling-stage-note mt-1" data-testid="sampling-join-approval-note">
                  The organiser reviews joins, so you may wait a moment before your place is confirmed.
                </p>
              )}

              {notice && (
                <p className="sampling-claim-notice" role="alert" data-testid="sampling-join-notice">{notice}</p>
              )}

              <button type="button" className="sampling-spin mt-3" disabled={busy || !share.registration.open}
                onClick={() => void join()} data-testid="sampling-join-submit">
                {busy ? 'Joining…' : share.registration.open ? 'Join this game' : 'Registration is closed'}
              </button>
              {!share.registration.open && (
                <p className="sampling-stage-note mt-1" data-testid="sampling-join-closed">
                  {share.registration.reason} You can still ask the organiser for a new invitation.
                </p>
              )}
            </section>
          </>
        )}

        {joined && (
          <section className="sampling-stage-card" data-testid="sampling-join-success">
            <p className="sampling-stage-outcome-tag"><Check className="mr-1 inline h-3 w-3" /> {joined.approvalRequired ? 'Waiting for approval' : 'You are in'}</p>
            <h2>{joined.bundle.participant.displayName}</h2>
            <p className="sampling-stage-note">
              {joined.approvalRequired
                ? 'The organiser still has to confirm your place. Keep this link — it is how you come back.'
                : `You are in ${joined.team?.name || joined.bundle.team?.name || 'the game'}. Keep this link — it is how you come back.`}
            </p>

            <div className="sampling-link-row mt-2" data-testid="sampling-join-credential">
              <span className="sampling-link-url">{joined.participantLink}</span>
              <button type="button" className="sampling-button" onClick={() => void copyLink()} data-testid="sampling-join-copy">
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy my link'}
              </button>
            </div>
            <p className="sampling-stage-note mt-1">
              <ShieldCheck className="mr-1 inline h-3 w-3" /> This link is yours alone. Anyone with it can see your results.
            </p>

            <button type="button" className="sampling-button sampling-button--gold mt-2"
              onClick={() => { window.location.hash = `#sampling/me/${joined.token}`; }} data-testid="sampling-join-open-mine">
              <Ticket className="h-3.5 w-3.5" /> Open my participation
            </button>
          </section>
        )}

        {share?.alreadyJoined && !joined && (
          <p className="sampling-stage-card sampling-stage-note" data-testid="sampling-join-already">
            <Users className="mr-1 inline h-3 w-3" /> This game already has a place for you. Use your own link to return to it.
          </p>
        )}
      </main>
    </div>
  );
};
