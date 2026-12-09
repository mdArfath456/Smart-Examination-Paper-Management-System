import { useCallback, useEffect, useState } from 'react';
import api from '../api.js';
import { useAuth, R } from '../auth.jsx';
import { Chip, Pager, fmt, human, useAct } from '../ui.jsx';

export function Users() {
  const { user } = useAuth(); const act = useAct();
  const [items, setItems] = useState([]);
  const load = useCallback(() => api.get('/users').then((r) => setItems(r.data.items)), []);
  useEffect(() => { load(); }, [load]);
  const create = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    if (await act(() => api.post('/users', { name: f.get('name'), email: f.get('email'), password: f.get('password'), roles: [f.get('role')] }), 'User created')) { e.target.reset(); load(); }
  };
  const toggle = async (u) => { if (await act(() => api.patch(`/users/${u.id}`, { active: !u.active }), u.active ? 'Account disabled' : 'Account enabled')) load(); };
  const reset = async (u) => { const pw = window.prompt(`New password for ${u.name} (8+ characters, letters and a digit)`); if (pw && (await act(() => api.patch(`/users/${u.id}`, { password: pw }), 'Password changed; user is signed out'))) load(); };
  return (<>
    <h1>Users</h1><p className="sub">Roles decide what each person can do. The server checks them on every request.</p>
    <div className="panel"><form className="row" onSubmit={create}>
      <label>Name<input name="name" required /></label><label>Email<input name="email" type="email" required /></label>
      <label>Temporary password<input name="password" type="password" minLength={8} required autoComplete="new-password" /></label>
      <label>Role<select name="role">{Object.values(R).map((r) => <option key={r} value={r}>{human(r)}</option>)}</select></label><button>Create user</button></form></div>
    <div className="panel tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Status</th><th /></tr></thead>
      <tbody>{items.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.email}</td><td>{u.roles.map(human).join(', ')}</td><td><Chip v={u.active ? 'ACTIVE' : 'REVOKED'} /></td>
        <td className="noflex"><div className="row noflex"><button className="ghost sm" onClick={() => reset(u)}>Reset password</button>{u.id !== user.id && <button className="ghost sm" onClick={() => toggle(u)}>{u.active ? 'Disable' : 'Enable'}</button>}</div></td></tr>)}</tbody></table></div>
  </>);
}

export function Audit() {
  const [page, setPage] = useState(1); const [data, setData] = useState({ items: [], total: 0 }); const [action, setAction] = useState(''); const [result, setResult] = useState('');
  const load = useCallback(() => api.get('/audit-logs', { params: { page, size: 30, ...(action && { action }), ...(result && { result }) } }).then((r) => setData(r.data)), [page, action, result]);
  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);
  return (<>
    <h1>Audit log</h1><p className="sub">Append-only. Nothing in this system can edit or delete these records.</p>
    <div className="panel"><div className="row"><label>Action<input value={action} onChange={(e) => { setAction(e.target.value.toUpperCase()); setPage(1); }} placeholder="e.g. COLLECT, APPROVAL_APPROVED" /></label>
      <label>Result<select value={result} onChange={(e) => { setResult(e.target.value); setPage(1); }}><option value="">Any</option><option value="SUCCESS">Success</option><option value="FAILURE">Failure</option></select></label></div></div>
    <div className="panel tablewrap"><table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Change</th><th>Result</th><th>Reason</th></tr></thead>
      <tbody>{data.items.map((l) => <tr key={l._id}><td>{fmt(l.createdAt)}</td><td>{l.actor?.name || l.actorEmail || <span className="muted">anonymous</span>}</td><td className="mono">{l.action}</td>
        <td>{l.from || l.to ? `${human(l.from)} → ${human(l.to)}` : ''}</td><td><Chip v={l.result === 'FAILURE' ? 'REJECTED' : 'COMPLETED'} /></td><td className="muted">{l.reason}</td></tr>)}</tbody></table>
      {!data.items.length && <div className="empty">No entries.</div>}<Pager page={page} size={30} total={data.total} onPage={setPage} /></div>
  </>);
}
