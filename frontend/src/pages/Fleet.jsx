import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api, { errMsg } from '../api';
import socket from '../socket';
import TruckMap from '../components/TruckMap';
import { Stat, Badge, Loading, Empty, ErrorBox, fmtShort } from '../components/ui';

export default function Fleet() {
  const [data, setData] = useState(null);
  const [selected, setSelected] = useState(null);
  const [track, setTrack] = useState([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/fleet');
      setData(res.data); setError('');
    } catch (e) { setError(errMsg(e)); }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 12000);
    const onTelemetry = () => {}; // positions refresh on the poll; avoids map churn
    socket.on('telemetry', onTelemetry);
    return () => { clearInterval(t); socket.off('telemetry', onTelemetry); };
  }, [load]);

  async function select(truck) {
    setSelected(truck);
    try {
      const res = await api.get(`/fleet/${truck.shipmentId}/track`);
      setTrack(res.data.track);
    } catch { setTrack([]); }
  }

  if (error && !data) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const { summary, trucks } = data;

  return (
    <div>
      <div className="page-title">Live Fleet Tracking</div>
      <div className="page-sub"><span className="live-dot" />Vehicle positions update as telemetry arrives</div>
      <ErrorBox error={error} />

      <div className="grid cols-4">
        <Stat label="Total trucks" value={summary.totalTrucks} />
        <Stat label="In transit" value={summary.inTransit} />
        <Stat label="Online" value={summary.online} hint="sending telemetry" />
        <Stat label="Offline" value={summary.offline} hint="no recent data" />
        <Stat label="Delivered" value={summary.delivered} />
      </div>

      <div className="card mt">
        <h3>Fleet map {selected && <span className="muted">— trail: {selected.vehicleNumber || selected.shipmentId}</span>}</h3>
        <TruckMap trucks={trucks.filter((t) => t.status === 'IN_TRANSIT')} track={track} onSelect={select} height={440} />
      </div>

      <div className="card mt table-wrap">
        <h3>Truck details</h3>
        {trucks.length === 0 ? <Empty text="No trucks yet — create a shipment first." /> : (
          <table>
            <thead>
              <tr><th>Vehicle</th><th>Driver</th><th>Shipment</th><th>Cargo</th><th>Route</th><th>Status</th><th>Link</th><th>Speed</th><th>Progress</th><th>Risk</th><th>Last seen</th></tr>
            </thead>
            <tbody>
              {trucks.map((t) => (
                <tr key={t.shipmentId} onClick={() => select(t)} style={{ cursor: 'pointer' }}>
                  <td><b>{t.vehicleNumber}</b></td>
                  <td>{t.driverName || '—'}<div className="muted" style={{ fontSize: '.75rem' }}>{t.driverPhone}</div></td>
                  <td><Link to={`/shipments/${t.shipmentId}`}>{t.shipmentId}</Link></td>
                  <td>{t.foodType} · {t.crateCount} crates</td>
                  <td className="muted">{t.source} → {t.destination}</td>
                  <td><Badge>{t.status}</Badge></td>
                  <td>{t.status !== 'IN_TRANSIT' ? <Badge>—</Badge> : t.online ? <Badge>NORMAL</Badge> : <Badge>MISSING_TELEMETRY</Badge>}</td>
                  <td>{t.speedKmph ?? 0} km/h</td>
                  <td>{t.progressPct ?? 0}%</td>
                  <td>{t.riskScore != null ? <>{t.riskScore} <Badge>{t.riskCategory}</Badge></> : '—'}</td>
                  <td className="muted">{fmtShort(t.lastSeen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
