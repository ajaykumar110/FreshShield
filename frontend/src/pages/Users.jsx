import { useEffect, useState, useCallback } from 'react';
import api, { errMsg } from '../api';
import { useAuth } from '../auth';
import { Loading, Empty, ErrorBox, fmtTime } from '../components/ui';

const ROLES = ['admin', 'transporter', 'retailer'];
const EMPTY_FORM = { email: '', name: '', password: '', role: 'transporter' };

export default function Users() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const load = useCallback(async () => {
    try {
      const res = await api.get('/users');
      setUsers(res.data.users.sort((a, b) => (a.email || '').localeCompare(b.email || '')));
      setError('');
    } catch (e) { setError(errMsg(e)); setUsers([]); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function createUser(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await api.post('/users', form);
      setForm(EMPTY_FORM);
      await load();
    } catch (err) { setError(errMsg(err)); }
    setSaving(false);
  }

  async function changeRole(u, role) {
    try { await api.patch(`/users/${encodeURIComponent(u.email)}`, { role }); await load(); }
    catch (e) { setError(errMsg(e)); }
  }

  async function toggleActive(u) {
    try { await api.patch(`/users/${encodeURIComponent(u.email)}`, { active: u.active === false }); await load(); }
    catch (e) { setError(errMsg(e)); }
  }

  async function remove(u) {
    if (!window.confirm(`Delete user ${u.email}? This cannot be undone.`)) return;
    try { await api.delete(`/users/${encodeURIComponent(u.email)}`); await load(); }
    catch (e) { setError(errMsg(e)); }
  }

  if (users === null) return <Loading />;

  return (
    <div>
      <div className="page-title">User Management</div>
      <div className="page-sub">Accounts for admins, transporters and retailers</div>
      <ErrorBox error={error} />

      <div className="card">
        <h3>Add user</h3>
        <form onSubmit={createUser}>
          <div className="grid cols-4">
            <div className="field"><label>Email *</label>
              <input type="email" value={form.email} onChange={set('email')} placeholder="person@company.com" required /></div>
            <div className="field"><label>Name *</label>
              <input value={form.name} onChange={set('name')} required /></div>
            <div className="field"><label>Password *</label>
              <input type="password" value={form.password} onChange={set('password')} minLength={6} required /></div>
            <div className="field"><label>Role *</label>
              <select value={form.role} onChange={set('role')}>
                {ROLES.map((r) => <option key={r}>{r}</option>)}
              </select></div>
          </div>
          <button className="btn" disabled={saving}>{saving ? 'Creating…' : 'Create user'}</button>
        </form>
      </div>

      {users.length === 0 ? <Empty text="No users found." /> : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr><th>Email</th><th>Name</th><th>Role</th><th>Status</th><th>Created</th><th></th></tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isMe = u.email === me?.email;
                return (
                  <tr key={u.email}>
                    <td className="mono">{u.email}{isMe && <span className="muted"> (you)</span>}</td>
                    <td>{u.name}</td>
                    <td>
                      <select value={u.role} disabled={isMe} onChange={(e) => changeRole(u, e.target.value)} style={{ width: 140 }}>
                        {ROLES.map((r) => <option key={r}>{r}</option>)}
                      </select>
                    </td>
                    <td><span className={`badge ${u.active === false ? 'muted' : 'ok'}`}>{u.active === false ? 'Disabled' : 'Active'}</span></td>
                    <td className="muted">{fmtTime(u.createdAt)}</td>
                    <td>
                      {!isMe && (
                        <span className="row">
                          <button className="btn secondary small" onClick={() => toggleActive(u)}>
                            {u.active === false ? 'Enable' : 'Disable'}
                          </button>
                          <button className="btn secondary small" onClick={() => remove(u)}>Delete</button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
