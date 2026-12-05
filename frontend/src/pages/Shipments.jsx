import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api, { errMsg } from '../api';
import { useAuth } from '../auth';
import { Badge, Loading, Empty, ErrorBox } from '../components/ui';

const BLANK = {
  shipmentId: '', foodType: 'Avocado', crateIds: '', deviceId: '',
  source: 'Hyderabad', destination: 'Bangalore',
  vehicleNumber: '', driverName: '', driverPhone: '',
  transporterName: '', transporterEmail: '', retailerEmail: '',
  expectedDispatch: '', expectedArrival: '', baseWeightKg: '18.5'
};

export default function Shipments() {
  const { user } = useAuth();
  const [shipments, setShipments] = useState(null);
  const [fruits, setFruits] = useState([]);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(BLANK);
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const [s, f] = await Promise.all([api.get('/shipments'), api.get('/shipments/meta/fruits')]);
      setShipments(s.data.shipments); setFruits(f.data.fruits); setError('');
    } catch (e) { setError(errMsg(e)); setShipments([]); }
  }
  useEffect(() => { load(); }, []);

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function create(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await api.post('/shipments', {
        ...form,
        crateIds: form.crateIds.split(',').map((c) => c.trim()).filter(Boolean),
        baseWeightKg: parseFloat(form.baseWeightKg) || 18.5,
        expectedDispatch: form.expectedDispatch ? new Date(form.expectedDispatch).toISOString() : undefined,
        expectedArrival: form.expectedArrival ? new Date(form.expectedArrival).toISOString() : undefined
      });
      setShowForm(false); setForm(BLANK);
      await load();
    } catch (e2) { setError(errMsg(e2)); }
    finally { setBusy(false); }
  }

  if (shipments === null) return <Loading />;

  return (
    <div>
      <div className="row between">
        <div>
          <div className="page-title">Shipments</div>
          <div className="page-sub">Register and track produce shipments</div>
        </div>
        {user.role === 'admin' && (
          <button className="btn" onClick={() => setShowForm(!showForm)}>
            {showForm ? 'Cancel' : '+ New shipment'}
          </button>
        )}
      </div>
      <ErrorBox error={error} />

      {showForm && (
        <form className="card" style={{ marginBottom: 18 }} onSubmit={create}>
          <h3>Create shipment</h3>
          <div className="grid cols-4">
            <div className="field"><label>Shipment ID *</label><input value={form.shipmentId} onChange={set('shipmentId')} placeholder="FS-006" required /></div>
            <div className="field"><label>Fruit type *</label>
              <select value={form.foodType} onChange={set('foodType')}>
                {fruits.map((f) => <option key={f}>{f}</option>)}
              </select>
            </div>
            <div className="field"><label>Crate IDs (comma separated) *</label><input value={form.crateIds} onChange={set('crateIds')} placeholder="CRATE-011, CRATE-012" required /></div>
            <div className="field"><label>Device serial *</label><input value={form.deviceId} onChange={set('deviceId')} placeholder="ESP32-006" required /></div>
            <div className="field"><label>Source city *</label><input value={form.source} onChange={set('source')} required /></div>
            <div className="field"><label>Destination city *</label><input value={form.destination} onChange={set('destination')} required /></div>
            <div className="field"><label>Expected dispatch</label><input type="datetime-local" value={form.expectedDispatch} onChange={set('expectedDispatch')} /></div>
            <div className="field"><label>Expected arrival</label><input type="datetime-local" value={form.expectedArrival} onChange={set('expectedArrival')} /></div>
            <div className="field"><label>Vehicle number</label><input value={form.vehicleNumber} onChange={set('vehicleNumber')} placeholder="TS09UB1234" /></div>
            <div className="field"><label>Driver name</label><input value={form.driverName} onChange={set('driverName')} /></div>
            <div className="field"><label>Driver phone</label><input value={form.driverPhone} onChange={set('driverPhone')} /></div>
            <div className="field"><label>Crate base weight (kg)</label><input type="number" step="0.1" value={form.baseWeightKg} onChange={set('baseWeightKg')} /></div>
            <div className="field"><label>Transporter name</label><input value={form.transporterName} onChange={set('transporterName')} /></div>
            <div className="field"><label>Transporter email</label><input type="email" value={form.transporterEmail} onChange={set('transporterEmail')} /></div>
            <div className="field"><label>Retailer email</label><input type="email" value={form.retailerEmail} onChange={set('retailerEmail')} /></div>
          </div>
          <p className="muted" style={{ fontSize: '.78rem', marginBottom: 10 }}>
            Fruit-specific thresholds (temperature, humidity, shock, vibration, ethylene) are applied automatically and can be edited on the shipment page.
          </p>
          <button className="btn" disabled={busy}>{busy ? 'Creating…' : 'Create shipment'}</button>
        </form>
      )}

      {shipments.length === 0 ? <Empty text="No shipments visible for your role yet." /> : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr><th>Shipment</th><th>Fruit</th><th>Crates</th><th>Device</th><th>Route</th><th>Vehicle</th><th>Status</th><th>Condition</th><th>Risk</th></tr>
            </thead>
            <tbody>
              {shipments.map((s) => (
                <tr key={s.shipmentId}>
                  <td><Link to={`/shipments/${s.shipmentId}`}>{s.shipmentId}</Link></td>
                  <td>{s.foodType}</td>
                  <td>{(s.crateIds || []).length}</td>
                  <td className="mono">{s.deviceId}</td>
                  <td className="muted">{s.source} → {s.destination}</td>
                  <td>{s.vehicleNumber || '—'}</td>
                  <td><Badge>{s.status}</Badge></td>
                  <td><Badge>{s.live?.latest?.alertStatus}</Badge></td>
                  <td>{s.live?.prediction?.riskScore ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
