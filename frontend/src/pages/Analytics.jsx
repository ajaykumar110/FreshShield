import { useEffect, useState, useCallback } from 'react';
import {
  LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend
} from 'recharts';
import api, { errMsg } from '../api';
import { Stat, Badge, Loading, Empty, ErrorBox, fmtShort } from '../components/ui';

const CHART = { temp: '#e06a1b', hum: '#1f58c3', eth: '#d99a06', risk: '#d64545', bar: '#23a63f' };
const TOOLTIP_STYLE = { background: '#ffffff', border: '1px solid #e2e9e4', borderRadius: 8, boxShadow: '0 4px 14px rgba(33,49,58,.1)' };
const GRID = '#e2e9e4';
const AXIS = '#6b7f8a';

function TrendChart({ data, lines, unit }) {
  if (!data.length) return <Empty text="No telemetry for this shipment yet" />;
  return (
    <ResponsiveContainer width="100%" height={240}>
      <LineChart data={data} margin={{ top: 5, right: 10, bottom: 0, left: -15 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
        <XAxis dataKey="time" stroke={AXIS} fontSize={11} minTickGap={40} />
        <YAxis stroke={AXIS} fontSize={11} unit={unit} />
        <Tooltip contentStyle={TOOLTIP_STYLE} />
        <Legend />
        {lines.map((l) => (
          <Line key={l.key} dataKey={l.key} name={l.name} stroke={l.color} dot={false} strokeWidth={2} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

function FrequencyChart({ entries }) {
  if (!entries.length) return <Empty text="No alerts recorded yet" />;
  const data = entries.map(([name, count]) => ({ name: name.replace(/_/g, ' '), count }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, data.length * 36)}>
      <BarChart data={data} layout="vertical" margin={{ top: 5, right: 20, bottom: 0, left: 40 }}>
        <CartesianGrid stroke={GRID} strokeDasharray="3 3" />
        <XAxis type="number" stroke={AXIS} fontSize={11} allowDecimals={false} />
        <YAxis type="category" dataKey="name" stroke={AXIS} fontSize={11} width={140} />
        <Tooltip contentStyle={TOOLTIP_STYLE} />
        <Bar dataKey="count" name="Alerts" fill={CHART.bar} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

export default function Analytics() {
  const [shipments, setShipments] = useState(null);
  const [selected, setSelected] = useState('');
  const [trends, setTrends] = useState([]);
  const [risk, setRisk] = useState([]);
  const [freq, setFreq] = useState(null);
  const [fruits, setFruits] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const [s, f, fp] = await Promise.all([
          api.get('/shipments'),
          api.get('/analytics/alert-frequency'),
          api.get('/analytics/fruit-performance')
        ]);
        setShipments(s.data.shipments);
        setFreq(f.data);
        setFruits(fp.data.fruits);
        if (s.data.shipments.length && !selected) setSelected(s.data.shipments[0].shipmentId);
        setError('');
      } catch (e) { setError(errMsg(e)); setShipments([]); }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const loadShipment = useCallback(async (id) => {
    if (!id) return;
    try {
      const [t, r] = await Promise.all([
        api.get(`/analytics/trends/${id}?limit=500`),
        api.get(`/analytics/risk/${id}`)
      ]);
      setTrends(t.data.series.map((p) => ({ ...p, time: fmtShort(p.t) })));
      setRisk(r.data.series.map((p) => ({ ...p, time: fmtShort(p.t) })));
      setError('');
    } catch (e) { setError(errMsg(e)); }
  }, []);

  useEffect(() => { loadShipment(selected); }, [selected, loadShipment]);

  if (shipments === null) return <Loading />;

  return (
    <div>
      <div className="row between">
        <div>
          <div className="page-title">Analytics</div>
          <div className="page-sub">Sensor trends, risk history and alert statistics</div>
        </div>
        <select value={selected} onChange={(e) => setSelected(e.target.value)} style={{ width: 220 }}>
          {shipments.length === 0 && <option value="">No shipments</option>}
          {shipments.map((s) => (
            <option key={s.shipmentId} value={s.shipmentId}>{s.shipmentId} — {s.foodType}</option>
          ))}
        </select>
      </div>
      <ErrorBox error={error} />

      <div className="grid cols-4">
        <Stat label="Total alerts" value={freq?.total ?? '—'} />
        <Stat label="Critical alerts" value={freq?.bySeverity?.CRITICAL ?? 0} />
        <Stat label="High alerts" value={freq?.bySeverity?.HIGH ?? 0} />
        <Stat label="Shipments tracked" value={shipments.length} />
      </div>

      <div className="card">
        <h3>Temperature, humidity & ethylene — {selected || '—'}</h3>
        <TrendChart data={trends} lines={[
          { key: 'temperature', name: 'Temp (°C)', color: CHART.temp },
          { key: 'humidity', name: 'Humidity (%)', color: CHART.hum },
          { key: 'ethylene', name: 'Ethylene (ppm)', color: CHART.eth }
        ]} />
      </div>

      <div className="card">
        <h3>Risk score history — {selected || '—'}</h3>
        {risk.length === 0 ? <Empty text="No risk predictions yet (prediction service may be offline)" /> : (
          <TrendChart data={risk} lines={[{ key: 'riskScore', name: 'Risk score', color: CHART.risk }]} />
        )}
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>Alerts by category</h3>
          <FrequencyChart entries={Object.entries(freq?.byCategory || {})} />
        </div>
        <div className="card">
          <h3>Alerts by shipment</h3>
          <FrequencyChart entries={Object.entries(freq?.byShipment || {})} />
        </div>
      </div>

      <div className="card table-wrap">
        <h3>Fruit transport performance</h3>
        {fruits.length === 0 ? <Empty /> : (
          <table>
            <thead>
              <tr><th>Fruit</th><th>Shipments</th><th>Delivered</th><th>Alerts</th><th>Alerts / shipment</th></tr>
            </thead>
            <tbody>
              {fruits.map((f) => (
                <tr key={f.fruit}>
                  <td><Badge>{f.fruit}</Badge></td>
                  <td>{f.shipments}</td>
                  <td>{f.delivered}</td>
                  <td>{f.alerts}</td>
                  <td>{f.shipments ? (f.alerts / f.shipments).toFixed(1) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
