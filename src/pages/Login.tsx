import { useState, type FormEvent } from 'react';
import { supabase } from '../lib/supabase';

/** Sign-in only. Accounts are created by the admin; there is no sign-up, so a stranger can't make one. */
export function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setError(error.message === 'Invalid login credentials' ? 'That email and password do not match an account.' : error.message);
  }

  return (
    <main className="frame">
      <div className="signin sheet">
        <div className="head">
          <h1>Koya Talent proposals</h1>
          <span className="label">Sign in</span>
        </div>
        <form onSubmit={submit} noValidate>
          <label className="field">
            <span className="label">Email</span>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className={`field${error ? ' has-error' : ''}`}>
            <span className="label">Password</span>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            {error && <span className="err" role="alert">{error}</span>}
          </label>
          <div className="actions">
            <button className="btn primary" disabled={busy || !email || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
            <p className="small muted" style={{ marginTop: '0.75rem' }}>Accounts are set up by the admin. There is no public sign-up.</p>
          </div>
        </form>
      </div>
    </main>
  );
}
