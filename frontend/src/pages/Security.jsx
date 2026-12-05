import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api, { errMsg } from '../api';
import socket from '../socket';
import { Stat, Badge, Loading, Empty, ErrorBox, fmtTime } from '../components/ui';

const CRATE_TYPES = ['CRATE_OPENED', 'CRATE_CLOSED_EVENT'];

export default function Security() {
  const [events, setEvents] = useState(null);
  const [error, setError] = useState('');
  const [onlyCrate, setOnlyCrate] = useState(true);

  const load = useCallback(async () => {
    try {
      const s = await api.get('/shipments');
      const lists = await Promise.all(
        s.data.shipments.map((sh) =>
          api.get(`/shipments/${sh.shipmentId}/events`).then((r) => r.data.events).catch(() => [])
        )
      );
      const all = lists.flat().sort((a, b) =>
        (b.timestamp || b.createdAt || '').localeCompare(a.timestamp || a.createdAt || ''));
      setEvents(all);
      setError('');
    } catch (e) { setError(errMsg(e)); setEvents([]); }
  }, []);

  useEffect(() => {
    load();
    // A crate open/close arrives with telemetry — refresh when one comes in.
    const onTelemetry = (r) => {
      if (r?.crateStatus === 'OPEN' || r?.alertStatus?.startsWith('CRATE_')) load();
    };
    socket.on('telemetry', onTelemetry);
    return () => socket.off('telemetry', onTelemetry);
  }, [load]);

  if (events === null) return <Loading />;

  const shown = onlyCrate ? events.filter((e) => CRATE_TYPES.includes(e.type)) : events;
  const opened = events.filter((e) => e.type === 'CRATE_OPENED').length;

  return (
    <div>
      <div className="row between">
        <div>
          <div className="page-title">Crate Security</div>
          <div className="page-sub">Tamper detection: crate open/close events and the shipment audit trail</div>
        </div>
        <div className="row">
          <label className="row" style={{ marginBottom: 0, color: 'var(--text)' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={onlyCrate} onChange={(e) => setOnlyCrate(e.target.checked)} />
            Crate events only
          </label>
          <button className="btn secondary small" onClick={load}>Refresh</button>
        </div>
      </div>
      <ErrorBox error={error} />

      <div className="grid cols-3">
        <Stat label="Crate open events" value={opened} hint="Across all visible shipments" />
        <Stat label="Crate events" value={events.filter((e) => CRATE_TYPES.includes(e.type)).length} />
        <Stat label="All events" value={events.length} />
      </div>

      {shown.length === 0 ? (
        <Empty text={onlyCrate ? 'No crate open/close events — all crates sealed.' : 'No events yet.'} />
      ) : (
        <div className="card table-wrap">
          <table>
            <thead>
              <tr><th>Time</th><th>Shipment</th><th>Event</th><th>Crate</th><th>Detail</th></tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr key={`${e.shipmentId}-${e.sortKey}`}>
                  <td className="muted">{fmtTime(e.timestamp || e.createdAt)}</td>
                  <td><Link to={`/shipments/${e.shipmentId}`}>{e.shipmentId}</Link></td>
                  <td><Badge>{e.type}</Badge></td>
                  <td className="mono">{e.crateId || '—'}</td>
                  <td className="muted">{e.detail || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
