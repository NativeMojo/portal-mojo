// The showcase has no auth pages, so it has no FreshAuthHost. A demo with a
// fresh-auth gated call registers this small stand-in while it is mounted (locked
// email + password, mock password `mojo`): prompt over the screen → re-login → the
// call retries once. Real apps mount apps/portal's FreshAuthHost instead.
import { useEffect, useId, useState, type FormEvent } from 'react';
import { getAuthSnapshot, login, sessionIsPersistent, setFreshAuthHandler } from 'portal-mojo/client/runtime';
import { modal } from 'portal-mojo/ui';

/** "Prove you are still you". */
function StepUpDialog({ close }: { close: (ok: boolean) => void }) {
    const email = getAuthSnapshot().email ?? '';
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const pwId = useId();
    const submit = async (e: FormEvent) => {
        e.preventDefault();
        if (!password) { setError('Please enter your password.'); return; }
        setBusy(true);
        setError('');
        try {
            const result = await login(email, password, { remember: sessionIsPersistent() });
            if (result.kind === 'mfa') { setError('This demo stand-in has no MFA step — use the operator account.'); setBusy(false); return; }
            close(true);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Sign in failed');
            setBusy(false);
        }
    };
    return (
        <form className="modal-pad acct-dialog" onSubmit={submit}>
            <span className="eyebrow">Step-up · demo stand-in for FreshAuthHost</span>
            <h2 className="modal-title">Confirm it&rsquo;s you</h2>
            <p className="acct-muted">For your security, sign in again to make this change. Signed in as <b>{email}</b>.</p>
            {error && <div className="form-alert" role="alert">{error}</div>}
            <label className="field" htmlFor={pwId}>
                <span className="field-label">Password</span>
                <input id={pwId} className="input" type="password" autoComplete="current-password" value={password} autoFocus onChange={(e) => setPassword(e.target.value)} />
                <span className="field-help">Mock password: <code>mojo</code></span>
            </label>
            <div className="modal-actions">
                <button type="button" className="btn" disabled={busy} onClick={() => close(false)}>Cancel</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                    {busy && <i className="bi bi-arrow-repeat spin" aria-hidden="true" />} Continue
                </button>
            </div>
        </form>
    );
}

export function useDemoStepUp() {
    useEffect(() => {
        setFreshAuthHandler(() => modal.open<boolean>((close) => <StepUpDialog close={close} />, { size: 'sm' }).then((ok) => ok === true));
        return () => setFreshAuthHandler(null);
    }, []);
}
