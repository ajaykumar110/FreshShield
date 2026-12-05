import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api, { errMsg } from '../api';
import socket from '../socket';
import { Badge, Loading, Empty, ErrorBox, fmtTime } from '../components/ui';

export default function Alerts() {
  const [alerts, setAlerts] = useState(null);
  const [error, setError] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [severity, setSeverity] = useState('');

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (onlyOpen) params.set('acknowledged', 'false');
      if (severity) params.set('severity', severity);
      const res = await api.get(`/alerts?${params}`);
      setAlerts(res.data.alerts); setError('');
    } catch (e) { setError(errMsg(e)); setAlerts([]); }
  }, [onlyOpen, severity]);

  useEffect(() => {
    load();
    const onAlert = () => load();
    socket.on('alert', onAlert);
    return () => socket.off('alert', onAlert);
  }, [load]);

  async function ack(a) {
    try {
      await api.post('/alerts/ack', { shipmentId: a.shipmentId, sortKey: a.sortKey });
      load();
    } catch (e) { setError(errMsg(e)); }
  }

  if (alerts === null) return <Loading />;

  return (
    <div>
      <div className="row between">
        <div>
          <div className="page-title">Alert Management</div>
          <div className="page-sub">Rule-based and prediction alerts across all shipments</div>
        </div>
        <div className="row">
          <select value={severity} onChange={(e) => setSeverity(e.target.value)} style={{ width: 150 }}>
            <option value="">All severities</option>
            <option>MEDIUM</option><option>HIGH</option><option>CRITICAL</option>
          </select>
          <label className="row" style={{ marginBottom: 0, color: 'var(--text)' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
            Unacknowledged only
          </label>
        </div>
      </div>
      <ErrorBox error={error} />

      {alerts.length === 0 ? <Empty text="No alerts match the current filter." /> : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr><th>Time</th><th>Shipment</th><th>Crate</th><th>Category</th><th>Severity</th><th>Value</th><th>Description</th><th>Recommended action</th><th></th></tr>
            </thead>
            <tbody>
              {alerts.map((a) => (
                <tr key={`${a.shipmentId}-${a.sortKey}`}>
                  <td className="muted">{fmtTime(a.timestamp)}</td>
                  <td><Link to={`/shipments/${a.shipmentId}`}>{a.shipmentId}</Link></td>
                  <td className="mono">{a.crateId || '—'}</td>
                  <td><Badge>{a.category}</Badge></td>
                  <td><Badge>{a.severity}</Badge></td>
                  <td>{a.value}</td>
                  <td>{a.description}</td>
                  <td className="muted">{a.recommendation}</td>
                  <td>
                    {a.acknowledged
                      ? <span className="muted" style={{ fontSize: '.75rem' }}>ack by {a.acknowledgedBy}</span>
                      : <button className="btn secondary small" onClick={() => ack(a)}>Acknowledge</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
