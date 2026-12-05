import { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend
} from 'recharts';
import api, { errMsg } from '../api';
import socket from '../socket';
import { useAuth } from '../auth';
import TruckMap from '../components/TruckMap';
import { Stat, Badge, Loading, Empty, ErrorBox, fmtTime, fmtShort, SimTag } from '../components/ui';

const CHART = { temp: '#f87171', hum: '#22b8cf', eth: '#fbbf24', vib: '#a78bfa', shock: '#fb923c', weight: '#34d399', risk: '#f87171' };

function SensorChart({ data, lines, unit }) {
  if (!data.length) return <Empty text="No telemetry yet" />;
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ top: 5, right: 10, bottom: 0, left: -15 }}>
        <CartesianGrid stroke="#e2e9e4" strokeDasharray="3 3" />
        <XAxis dataKey="time" stroke="#6b7f8a" fontSize={11} minTickGap={40} />
        <YAxis stroke="#6b7f8a" fontSize={11} unit={unit} />
        <Tooltip contentStyle={{ background: '#ffffff', border: '1px solid #e2e9e4', borderRadius: 8, boxShadow: '0 4px 14px rgba(33,49,58,.1)' }} />
        <Legend />
        {lines.map((l) => (
          <Line key={l.key} dataKey={l.key} name={l.name} stroke={l.color} dot={false} strokeWidth={2} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export default function ShipmentDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const [shipment, setShipment] = useState(null);
  const [latest, setLatest] = useState(null);
  const [prediction, setPrediction] = useState(null);
  const [control, setControl] = useState(null);
  const [series, setSeries] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [track, setTrack] = useState([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [d, t, a, tr, p] = await Promise.all([
        api.get(`/shipments/${id}`),
        api.get(`/analytics/trends/${id}?limit=300`),
        api.get(`/shipments/${id}/alerts`),
        api.get(`/fleet/${id}/track`),
        api.get(`/shipments/${id}/predictions?limit=1`)
      ]);
      setShipment(d.data.shipment);
      setLatest(d.data.latest);
      setPrediction(d.data.prediction || d.data.latestPrediction || p.data.predictions.at(-1) || null);
      setControl(d.data.control || null);
      setSeries(t.data.series.map((r) => ({ ...r, time: fmtShort(r.t) })));
      setAlerts(a.data.alerts);
      setTrack(tr.data.track);
      setError('');
    } catch (e) { setError(errMsg(e)); }
  }, [id]);

  useEffect(() => {
    load();
    const onTelemetry = (r) => {
      if (r.shipmentId !== id) return;
      setLatest(r);
      setSeries((prev) => [...prev.slice(-299), {
        t: r.timestamp, time: fmtShort(r.timestamp),
        temperature: r.temperature, humidity: r.humidity, ethylene: r.ethylene,
        vibration: r.vibration, shockMagnitude: r.shockMagnitude, weight: r.weight,
        riskScore: r.prediction?.riskScore ?? null
      }]);
      if (r.latitude != null) setTrack((prev) => [...prev.slice(-499), { lat: r.latitude, lng: r.longitude }]);
    };
    const onPrediction = (p) => { if (p.shipmentId === id) setPrediction(p); };
    const onAlert = (a) => { if (a.shipmentId === id) setAlerts((prev) => [a, ...prev]); };
    const onCommand = (c) => { if (c.shipmentId === id) setControl(c); };
    socket.on('telemetry', onTelemetry);
    socket.on('prediction', onPrediction);
    socket.on('alert', onAlert);
    socket.on('command', onCommand);
    return () => {
      socket.off('telemetry', onTelemetry);
      socket.off('prediction', onPrediction);
      socket.off('alert', onAlert);
      socket.off('command', onCommand);
    };
  }, [id, load]);

  async function setStatus(status) {
    try { await api.patch(`/shipments/${id}/status`, { status }); await load(); }
    catch (e) { setError(errMsg(e)); }
  }

  if (error && !shipment) return <ErrorBox error={error} />;
  if (!shipment) return <Loading />;

  const sf = latest?.simulatedFields || [];
  const truck = latest && latest.latitude != null ? [{
    shipmentId: id, vehicleNumber: shipment.vehicleNumber, foodType: shipment.foodType,
    source: shipment.source, destination: shipment.destination,
    sourceCoords: shipment.sourceCoords, destCoords: shipment.destCoords,
    latitude: latest.latitude, longitude: latest.longitude,
    speedKmph: latest.speedKmph, progressPct: latest.progressPct,
    riskScore: prediction?.riskScore, riskCategory: prediction?.riskCategory
  }] : [];

  return (
    <div>
      <div className="row between">
        <div>
          <div className="page-title">{shipment.shipmentId} — {shipment.foodType}</div>
          <div className="page-sub">
            {shipment.source} → {shipment.destination} · <Badge>{shipment.status}</Badge> ·
            vehicle {shipment.vehicleNumber || '—'} · driver {shipment.driverName || '—'} ({shipment.driverPhone || '—'}) ·
            device <span className="mono">{shipment.deviceId}</span>
          </div>
        </div>
        <div className="row">
          <a className="btn secondary small" href={`/api/reports/${id}/telemetry.csv`} onClick={(e) => {
            e.preventDefault();
            api.get(`/reports/${id}/telemetry.csv`, { responseType: 'blob' }).then((res) => {
              const url = URL.createObjectURL(res.data);
              const a = document.createElement('a');
              a.href = url; a.download = `${id}-telemetry.csv`; a.click();
              URL.revokeObjectURL(url);
            });
          }}>Download CSV</a>
          {(user.role === 'admin' || user.role === 'transporter') && shipment.status === 'IN_TRANSIT' && (
            <button className="btn small" onClick={() => setStatus('DELIVERED')}>Mark delivered</button>
          )}
          {user.role === 'admin' && shipment.status === 'CREATED' && (
            <button className="btn small" onClick={() => setStatus('IN_TRANSIT')}>Start transit</button>
          )}
        </div>
      </div>
      <ErrorBox error={error} />

      {/* Live readings */}
      <div className="grid cols-4">
        <Stat label="Temperature" value={latest ? `${latest.temperature}°C` : '—'} hint={`limit ${shipment.thresholds?.tempMin}–${shipment.thresholds?.tempMax}°C`} />
        <Stat label="❄️ Auto-control setpoint"
          value={control ? `${control.setpoint}°C` : '—'}
          hint={control
            ? `${control.delivered ? 'sent to truck' : 'not delivered'} ${fmtShort(control.issuedAt)} · measured ${control.measured}°C`
            : `target if needed: ${Math.round(((Number(shipment.thresholds?.tempMin) + Number(shipment.thresholds?.tempMax)) / 2) * 10) / 10}°C`} />
        <Stat label="Humidity" value={latest ? `${latest.humidity}%` : '—'} hint={`limit ${shipment.thresholds?.humidityMin}–${shipment.thresholds?.humidityMax}%`} />
        <Stat label={<span>Ethylene<SimTag fields={sf} name="ethylene" /></span>} value={latest?.ethylene != null ? `${latest.ethylene} ppm` : '—'} hint={`warn ≥${shipment.thresholds?.ethyleneWarn} / critical ≥${shipment.thresholds?.ethyleneCritical}`} />
        <Stat label="Shock" value={latest ? `${latest.shockMagnitude}g` : '—'} hint={`limit ${shipment.thresholds?.maxShock}g`} />
        <Stat label="Vibration" value={latest ? `${latest.vibration}g` : '—'} hint={`limit ${shipment.thresholds?.maxVibration}g`} />
        <Stat label={<span>Weight<SimTag fields={sf} name="weight" /></span>} value={latest?.weight != null ? `${latest.weight} kg` : '—'} hint={`expected ${shipment.baseWeightKg} kg`} />
        <Stat label="Crate status" value={<Badge>{latest?.crateStatus}</Badge>} />
        <Stat label="Last update" value={latest ? fmtShort(latest.timestamp) : '—'} hint={latest ? <Badge>{latest.alertStatus}</Badge> : 'waiting for telemetry'} />
      </div>

      <div className="grid cols-2 mt">
        {/* AI risk panel */}
        <div className="card">
          <h3>Risk prediction</h3>
          {!prediction ? <Empty text="No prediction yet — one is produced per reading." /> : (
            <div>
              <div className="row" style={{ gap: 24 }}>
                <div className="stat">
                  <div className="label">Risk score</div>
                  <div className="value" style={{ color: prediction.riskScore >= 60 ? 'var(--crit)' : prediction.riskScore >= 40 ? 'var(--warn)' : 'var(--ok)' }}>
                    {prediction.riskScore}<span className="muted" style={{ fontSize: '1rem' }}>/100</span>
                  </div>
                </div>
                <div className="stat">
                  <div className="label">Category</div>
                  <div className="value" style={{ fontSize: '1.1rem' }}><Badge>{prediction.riskCategory}</Badge></div>
                </div>
                <div className="stat">
                  <div className="label">Predicted class</div>
                  <div className="value" style={{ fontSize: '1.1rem' }}><Badge>{prediction.predictedClass}</Badge></div>
                </div>
                <div className="stat">
                  <div className="label">Confidence</div>
                  <div className="value" style={{ fontSize: '1.1rem' }}>{prediction.confidence != null ? `${Math.round(prediction.confidence * 100)}%` : '—'}</div>
                </div>
              </div>
              {prediction.contributingFactors?.length > 0 && (
                <div className="mt">
                  <div className="label muted" style={{ fontSize: '.75rem', textTransform: 'uppercase' }}>Contributing factors</div>
                  <ul style={{ paddingLeft: 18, marginTop: 6, fontSize: '.85rem' }}>
                    {prediction.contributingFactors.map((f, i) => <li key={i}>{f.factor}</li>)}
                  </ul>
                </div>
              )}
              {prediction.recommendations?.length > 0 && (
                <div className="mt">
                  <div className="label muted" style={{ fontSize: '.75rem', textTransform: 'uppercase' }}>Recommended actions</div>
                  <ul style={{ paddingLeft: 18, marginTop: 6, fontSize: '.85rem' }}>
                    {prediction.recommendations.map((r, i) => <li key={i}>{r}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* GPS map */}
        <div className="card">
          <h3>Location <SimTag fields={sf} name="latitude" /></h3>
          {truck.length ? <TruckMap trucks={truck} track={track} height={300} /> : <Empty text="No GPS fix yet" />}
          {latest?.progressPct != null && (
            <div className="muted mt" style={{ fontSize: '.85rem' }}>
              Route progress {latest.progressPct}% · speed {latest.speedKmph ?? 0} km/h
            </div>
          )}
        </div>
      </div>

      {/* Charts */}
      <div className="grid cols-2 mt">
        <div className="card">
          <h3>Temperature & humidity</h3>
          <SensorChart data={series} lines={[
            { key: 'temperature', name: 'Temp °C', color: CHART.temp },
            { key: 'humidity', name: 'Humidity %', color: CHART.hum }
          ]} />
        </div>
        <div className="card">
          <h3>Ethylene (ripening gas)</h3>
          <SensorChart data={series} unit=" ppm" lines={[{ key: 'ethylene', name: 'Ethylene ppm', color: CHART.eth }]} />
        </div>
        <div className="card">
          <h3>Shock & vibration</h3>
          <SensorChart data={series} lines={[
            { key: 'shockMagnitude', name: 'Shock g', color: CHART.shock },
            { key: 'vibration', name: 'Vibration g', color: CHART.vib }
          ]} />
        </div>
        <div className="card">
          <h3>Weight & risk score</h3>
          <SensorChart data={series} lines={[
            { key: 'weight', name: 'Weight kg', color: CHART.weight },
            { key: 'riskScore', name: 'Risk /100', color: CHART.risk }
          ]} />
        </div>
      </div>

      {/* Alerts for this shipment */}
      <div className="card mt">
        <h3>Alerts ({alerts.length})</h3>
        {alerts.length === 0 ? <Empty text="No alerts for this shipment." /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Time</th><th>Category</th><th>Severity</th><th>Value</th><th>Description</th><th>Recommendation</th></tr></thead>
              <tbody>
                {alerts.slice(0, 25).map((a) => (
                  <tr key={a.sortKey || a.alertId}>
                    <td className="muted">{fmtTime(a.timestamp)}</td>
                    <td><Badge>{a.category}</Badge></td>
                    <td><Badge>{a.severity}</Badge></td>
                    <td>{a.value}</td>
                    <td>{a.description}</td>
                    <td className="muted">{a.recommendation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt"><Link to="/alerts">Manage all alerts →</Link></div>
      </div>
    </div>
  );
}
