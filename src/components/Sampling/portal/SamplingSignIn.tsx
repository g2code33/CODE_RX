import { useState } from 'react';
import { Dices, KeyRound, Loader2, LogIn, ShieldCheck } from 'lucide-react';
import { auth } from '../../../lib/cloudflare';
import { Callout, inputClass, primaryButton } from './PortalKit';

/**
 * M15 — the only sign-in SAMPLING ever asks for.
 *
 * There is no SAMPLING account. This form signs the member in with the account
 * they already use for the CodeRx member portal — the same `/api/auth/login`
 * call, the same stored token, the same expiry. It exists for two honest cases:
 *
 *   1. a visitor whose member session ended (expiry or sign-out), and
 *   2. a student-portal user whose *student* session is not a member account
 *      (there is no student↔member link in the database — see the M15 doc), so
 *      the member account is signed in once, here, instead of sending them off
 *      to another portal first.
 *
 * Guests never see this: invitation links, team links and participant links
 * carry their own credentials and never require an account.
 */
export const SamplingSignIn = ({
  mode,
  onSignedIn,
}: {
  mode: 'signed-out' | 'expired';
  onSignedIn: () => void;
}) => {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await auth.login(identifier.trim(), password, true);
      setPassword('');
      onSignedIn();
    } catch (failure: any) {
      setError(failure?.message || 'That sign-in did not work. Check your email and password and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4" data-testid="sampling-signin" data-mode={mode}>
      <div className="overflow-hidden rounded-3xl border border-emerald-100 bg-white shadow-sm shadow-emerald-950/5">
        <div className="flex items-center gap-3 border-b border-slate-100 bg-gradient-to-r from-emerald-50 to-white px-5 py-4 sm:px-6">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-emerald-700 text-white shadow-sm">
            <Dices className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-700">Sampling</p>
            <h2 className="text-lg font-black leading-tight text-slate-900">
              {mode === 'expired' ? 'Your member session ended' : 'Use your CodeRx member account'}
            </h2>
          </div>
        </div>

        <div className="space-y-4 px-5 py-5 sm:px-6">
          <p className="text-[12.5px] font-semibold leading-6 text-slate-600">
            {mode === 'expired'
              ? 'You are still on the page — nothing was lost. Sign in again with the same member account and Sampling picks up exactly where it left off.'
              : 'Sampling is part of your CodeRx member account. It is the same sign-in you use for the member portal: one account, no separate Sampling password.'}
          </p>

          {error && (
            <Callout tone="error" testId="sampling-signin-error">
              {error}
            </Callout>
          )}

          <form className="space-y-3" onSubmit={submit}>
            <label className="block">
              <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
                Email or member ID
              </span>
              <input
                className={inputClass}
                value={identifier}
                onChange={(event) => setIdentifier(event.target.value)}
                autoComplete="username"
                required
                data-testid="sampling-signin-identifier"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">
                Password
              </span>
              <input
                className={inputClass}
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                required
                data-testid="sampling-signin-password"
              />
            </label>
            <button type="submit" className={`${primaryButton} w-full`} disabled={busy} data-testid="sampling-signin-submit">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <LogIn className="h-4 w-4" aria-hidden="true" />}
              {busy ? 'Signing in…' : 'Sign in to Sampling'}
            </button>
          </form>

          <p className="flex items-start gap-2 rounded-2xl border border-slate-100 bg-slate-50 px-3.5 py-3 text-[11.5px] font-semibold leading-5 text-slate-600">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            <span>
              This form never creates a second account and stores nothing of its own: the token it receives is the same
              member session the rest of the portal uses, and signing out of your member account ends it.
            </span>
          </p>
        </div>
      </div>

      <div className="rounded-3xl border border-slate-100 bg-white px-5 py-4 shadow-sm" data-testid="sampling-signin-guest">
        <p className="flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.14em] text-slate-500">
          <ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" /> No account needed for guests
        </p>
        <p className="mt-2 text-[12.5px] font-semibold leading-6 text-slate-600">
          If an organiser sent you an invitation link, a team link or a participant link, open it directly — guests join,
          play and check their own record without ever signing in, and a guest credential can only ever reach the guest
          surfaces.
        </p>
      </div>
    </div>
  );
};
