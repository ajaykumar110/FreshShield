import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { errMsg } from '../api';
import { ErrorBox } from '../components/ui';

const DEMO = [
  { label: '🛡️ Admin', email: 'admin@freshshield.com', password: 'admin123' },
  { label: '🚚 Transporter', email: 'transporter@freshshield.com', password: 'transport123' },
  { label: '🏪 Retailer', email: 'retailer@freshshield.com', password: 'retail123' }
];

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await login(email, password);
      nav('/');
    } catch (err) {
      setError(errMsg(err));
    } finally { setBusy(false); }
  }

  return (
    <div className="login-wrap">
      <form className="card login-card" onSubmit={submit}>
        <img className="login-logo" src="/logo.png" alt="FreshShield" />
        <div className="logo" style={{ fontSize: '1.5rem', marginBottom: 6, justifyContent: 'center' }}>
          Fresh<span>Shield</span>
        </div>
        <p className="muted" style={{ marginBottom: 20, fontSize: '.85rem', textAlign: 'center' }}>
          Intelligent fresh produce transit monitoring
        </p>
        <ErrorBox error={error} />
        <div className="field">
          <label>Email</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </div>
        <div className="field">
          <label>Password</label>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <button className="btn" style={{ width: '100%' }} disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <div className="demo-creds">
          <b>Demo accounts</b> — click to fill:
          {DEMO.map((d) => (
            <div key={d.email} className="cred" onClick={() => { setEmail(d.email); setPassword(d.password); }}>
              {d.label}: <span className="mono">{d.email}</span>
            </div>
          ))}
        </div>
      </form>
    </div>
  );
}
