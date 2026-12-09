import { useState } from 'react';
import { useAuth } from '../auth.jsx';
import { errMsg } from '../api.js';

export default function Login() {
  const { login } = useAuth();
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    const f = new FormData(e.target);
    try { await login(f.get('email'), f.get('password')); } catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  };
  return (
    <div className="login">
      <form onSubmit={submit}>
        <div><h1>Exam Paper Desk</h1><p className="muted" style={{ margin: 0 }}>Sign in to continue</p></div>
        <label>Email<input name="email" type="email" autoComplete="username" required autoFocus /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {err && <div className="err" role="alert">{err}</div>}
        <button disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
