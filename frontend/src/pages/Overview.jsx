import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api, { errMsg } from '../api';
import socket from '../socket';
import { Badge, Loading, Empty, ErrorBox, fmtShort } from '../components/ui';

/* ---------- risk helpers ---------- */
const riskColor = (v) =>
  v == null ? 'var(--muted)' : v >= 80 ? 'var(--crit)' : v >= 60 ? 'var(--high)' : v >= 40 ? 'var(--warn)' : 'var(--ok)';

function RiskGauge({ value, size = 136 }) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  const stroke = 11;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="gauge-wrap" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border)" strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none"
          stroke={riskColor(value)} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${(c * v) / 100} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dasharray .7s ease, stroke .4s' }}
        />
      </svg>
      <div className="gauge-center">
        <span className="num" style={{ color: riskColor(value) }}>{value != null ? Math.round(v) : '—'}</span>
        <span className="sub">RISK / 100</span>
      </div>
    </div>
  );
}

function FleetRiskHero({ liveStatus }) {
  const scored = liveStatus.filter((s) => s.riskScore != null && s.status === 'IN_TRANSIT');
  const fleetRisk = scored.length ? Math.max(...scored.map((s) => s.riskScore)) : null;
  const avgRisk = scored.length ? Math.round(scored.reduce((a, s) => a + s.riskScore, 0) / scored.length) : null;
  const top = [...scored].sort((a, b) => b.riskScore - a.riskScore).slice(0, 4);
  const label = fleetRisk == null ? 'No risk data yet' : fleetRisk >= 80 ? 'Act now — load at risk' : fleetRisk >= 60 ? 'Elevated — keep watching' : fleetRisk >= 40 ? 'Mild stress detected' : 'Fleet in good shape';
  return (
    <div className="card hero mt">
      <div className="tip" data-tip="The highest spoilage-risk score among trucks on the road right now. The system reads all 7 sensors together and scores every reading 0–100.">
        <RiskGauge value={fleetRisk} />
      </div>
      <div className="hero-side">
        <h3>📊 Fleet spoilage risk — {label}</h3>
        <div className="desc">
          Live score from the prediction model (risk of produce spoiling before arrival).
          {avgRisk != null && <> Fleet average: <b style={{ color: riskColor(avgRisk) }}>{avgRisk}/100</b>.</>}
          {' '}Under 40 is comfortable · 40–79 needs attention · 80+ is critical.
        </div>
        {top.length === 0 ? (
          <div className="muted" style={{ fontSize: '.8rem' }}>Risk scores appear here as soon as telemetry flows from an active truck.</div>
        ) : top.map((s) => (
          <Link key={s.shipmentId} to={`/shipments/${s.shipmentId}`} style={{ color: 'inherit', display: 'block' }}>
            <div className="risk-row">
              <span className="name">{s.shipmentId}</span>
              <div className="risk-meter"><div style={{ width: `${s.riskScore}%`, background: riskColor(s.riskScore) }} /></div>
              <span className="num" style={{ color: riskColor(s.riskScore) }}>{s.riskScore}</span>
              <Badge>{s.riskCategory}</Badge>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

/* ---------- interactive stat tiles (hover any tile for its meaning) ---------- */
function StatCard({ label, value, hint, to, tone, tip }) {
  const card = (
    <div className={`card stat${tone ? ` tone-${tone}` : ''} tip`} data-tip={tip}>
      <div className="label">{label}</div>
      <div className="value">{value ?? '—'}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
  return to ? <Link className="stat-link" to={to}>{card}</Link> : card;
}

/* ---------- click-to-learn sensor guide ---------- */
const SENSORS = [
  {
    ico: '🌡️', name: 'Temperature', what: 'The single biggest spoilage factor.',
    why: 'Every fruit has a safe band — mangoes travel best at 8–13°C. Even one hour outside the band speeds up rotting.',
    alert: 'Fires HIGH_TEMPERATURE / LOW_TEMPERATURE — and automatically sends the truck\'s cooling unit a new setpoint: the middle of that fruit\'s safe range (mango 10.5°C, banana 13.5°C).'
  },
  {
    ico: '💧', name: 'Humidity', what: 'Moisture in the air inside the crate.',
    why: 'Too dry and fruit shrivels and loses weight; too damp and mold grows. Most fruit likes 80–95%.',
    alert: 'Fires HIGH_HUMIDITY / LOW_HUMIDITY alerts.'
  },
  {
    ico: '📳', name: 'Vibration', what: 'Constant shaking of the crate while driving.',
    why: 'Hours of vibration on bad roads bruise soft fruit like strawberries, even if nothing was dropped.',
    alert: 'Fires HIGH_VIBRATION — a hint to slow down or re-pack.'
  },
  {
    ico: '💥', name: 'Shock', what: 'One sudden jolt — a drop, a pothole hit, rough loading.',
    why: 'A single hard shock can split fruit open internally. You cannot see it outside, but FreshShield records it.',
    alert: 'Fires SHOCK_DETECTED with the measured g-force.'
  },
  {
    ico: '⚖️', name: 'Weight', what: 'The live weight of the crate.',
    why: 'A sudden drop means theft in transit; a slow drop means fruit is drying out and losing water.',
    alert: 'Fires WEIGHT_DEVIATION when the weight moves past the allowed tolerance.'
  },
  {
    ico: '🍃', name: 'Ethylene gas', what: 'The "ripening gas" fruit naturally breathes out.',
    why: 'Rising ethylene = fruit ripening faster and faster. Catch it early and you can still sell the load in time.',
    alert: 'Fires HIGH_ETHYLENE / RIPENING_RISK before it is visible to the eye.'
  },
  {
    ico: '🔓', name: 'Crate lid', what: 'A magnetic switch that knows if the crate is open or closed.',
    why: 'A crate opened mid-journey means tampering or pilferage. Every open/close is logged with time and place.',
    alert: 'Fires CRATE_OPENED instantly and records it in Crate Security.'
  },
  {
    ico: '📊', name: 'Risk score', what: 'The prediction model reads all sensors together.',
    why: 'Single readings can look fine while the combination is dangerous. The system scores spoilage risk 0–100 for each reading.',
    alert: 'Score ≥ 70 fires HIGH_RISK_PREDICTION; ≥ 85 is CRITICAL.'
  }
];

function SensorGuide() {
  const [sel, setSel] = useState(null);
  const s = SENSORS[sel];
  return (
    <div className="card mt">
      <h3>🧭 What the truck is sensing — tap any sensor to learn it</h3>
      <div className="sensor-bar">
        {SENSORS.map((x, i) => (
          <button key={x.name} type="button" className={`sensor-chip${sel === i ? ' active' : ''}`}
            onClick={() => setSel(sel === i ? null : i)}>
            <span>{x.ico}</span>{x.name}
          </button>
        ))}
      </div>
      {s && (
        <div className="card sensor-detail">
          <div className="row" style={{ gap: 10 }}>
            <span style={{ fontSize: '1.8rem' }}>{s.ico}</span>
            <h3 style={{ margin: 0 }}>{s.name}</h3>
          </div>
          <p className="what mt" style={{ fontSize: '.86rem', lineHeight: 1.6 }}>
            <b>What it is:</b> {s.what}<br />
            <b>Why it matters:</b> {s.why}<br />
            <b>When it alerts:</b> {s.alert}
          </p>
        </div>
      )}
    </div>
  );
}

/* ---------- live per-crate conditions (no averages: every crate shows its own sensors) ---------- */
const fmtVal = (v, unit) => (v == null ? '—' : `${v}${unit}`);

function CrateConditions({ crates }) {
  if (!crates.length) return null;
  return (
    <div className="card mt">
      <h3 className="tip" data-tip="One row per crate. Each crate's sensor box reports its own temperature, humidity, ethylene, shock, vibration and weight — no averages, so a single bad crate can never hide behind a good fleet-wide number.">
        📦 Live crate conditions ({crates.length} crate{crates.length > 1 ? 's' : ''})
      </h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Shipment</th><th>Crate</th><th>Fruit</th>
              <th>🌡️ Temp</th><th>❄️ Setpoint</th><th>💧 Humidity</th><th>🍃 Ethylene</th>
              <th>💥 Shock</th><th>📳 Vibration</th><th>⚖️ Weight</th>
              <th>🔐 Crate</th><th>Condition</th><th>Last updated</th>
            </tr>
          </thead>
          <tbody>
            {crates.map((c) => (
              <tr key={`${c.shipmentId}-${c.crateId}`}>
                <td><Link to={`/shipments/${c.shipmentId}`}>{c.shipmentId}</Link></td>
                <td className="mono">{c.crateId}</td>
                <td>{FRUIT_ICO[c.foodType] || ''} {c.foodType}</td>
                <td><b>{fmtVal(c.temperature, '°C')}</b></td>
                <td>{c.setpoint != null ? (
                  <span className={`badge ${c.setpointDelivered ? 'info' : 'muted'} tip`}
                    data-tip={`Auto-control ${c.setpointDelivered ? 'sent' : 'tried to send'} ${c.setpoint}°C to the truck at ${fmtShort(c.setpointAt)} — the middle of the ${c.foodType} safe range`}>
                    {c.setpoint}°C
                  </span>
                ) : <span className="muted">—</span>}</td>
                <td>{fmtVal(c.humidity, '%')}</td>
                <td>{fmtVal(c.ethylene, ' ppm')}</td>
                <td>{fmtVal(c.shockMagnitude, 'g')}</td>
                <td>{fmtVal(c.vibration, '')}</td>
                <td>{fmtVal(c.weight, ' kg')}</td>
                <td>{c.crateStatus
                  ? <span className={`badge ${c.crateStatus === 'OPEN' ? 'crit' : 'ok'}`}>{c.crateStatus}</span>
                  : <span className="badge muted">—</span>}</td>
                <td><Badge>{c.alertStatus || 'NO DATA'}</Badge></td>
                <td className="muted">{c.lastUpdated ? fmtShort(c.lastUpdated) : 'awaiting telemetry'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------- shipment journey cards ---------- */
const FRUIT_ICO = { Mango: '🥭', Banana: '🍌', Apple: '🍎', Grapes: '🍇', Orange: '🍊', Strawberry: '🍓' };

/* Main highway landmarks per route (pct = how far along the road each town sits).
   Unknown routes fall back to quarter/half/three-quarter markers. */
const ROUTE_POINTS = {
  'hyderabad>vijayawada': [
    { name: 'Choutuppal', pct: 16 }, { name: 'Suryapet', pct: 50 },
    { name: 'Kodad', pct: 67 }, { name: 'Nandigama', pct: 82 }
  ],
  'bengaluru>chennai': [
    { name: 'Kolar', pct: 20 }, { name: 'Chittoor', pct: 46 },
    { name: 'Ranipet', pct: 66 }, { name: 'Sriperumbudur', pct: 87 }
  ],
  'hyderabad>bengaluru': [
    { name: 'Jadcherla', pct: 13 }, { name: 'Kurnool', pct: 37 },
    { name: 'Anantapur', pct: 65 }, { name: 'Chikkaballapur', pct: 90 }
  ],
  'hyderabad>chennai': [
    { name: 'Suryapet', pct: 22 }, { name: 'Vijayawada', pct: 44 },
    { name: 'Ongole', pct: 62 }, { name: 'Nellore', pct: 78 }
  ],
  'mumbai>pune': [
    { name: 'Panvel', pct: 25 }, { name: 'Lonavala', pct: 55 }, { name: 'Talegaon', pct: 78 }
  ],
  'delhi>jaipur': [
    { name: 'Gurugram', pct: 12 }, { name: 'Behror', pct: 48 }, { name: 'Shahpura', pct: 76 }
  ]
};

function routePoints(source, destination) {
  const k = (s) => String(s || '').toLowerCase().trim();
  const fwd = ROUTE_POINTS[`${k(source)}>${k(destination)}`];
  if (fwd) return fwd;
  const rev = ROUTE_POINTS[`${k(destination)}>${k(source)}`];
  if (rev) return [...rev].map((p) => ({ name: p.name, pct: 100 - p.pct })).reverse();
  return [{ name: 'Quarter way', pct: 25 }, { name: 'Halfway', pct: 50 }, { name: 'Three-quarters', pct: 75 }];
}

/** "At Hyderabad" / "Near Suryapet" / "Between Kodad & Nandigama" from GPS progress. */
function whereIs(points, pct, source, destination) {
  if (pct == null) return null;
  if (pct <= 3) return `At ${source}`;
  if (pct >= 97) return `Arriving at ${destination}`;
  const all = [{ name: source, pct: 0 }, ...points, { name: destination, pct: 100 }];
  let prev = all[0], next = all[all.length - 1];
  for (let i = 0; i < all.length - 1; i++) {
    if (pct >= all[i].pct && pct <= all[i + 1].pct) { prev = all[i]; next = all[i + 1]; break; }
  }
  if (pct - prev.pct <= 6) return `Near ${prev.name}`;
  if (next.pct - pct <= 6) return `Near ${next.name}`;
  return `Between ${prev.name} & ${next.name}`;
}

function ShipmentCard({ s }) {
  const pct = s.status === 'DELIVERED' ? 100 : (s.progressPct ?? 0);
  const points = routePoints(s.source, s.destination);
  const loc = s.status === 'DELIVERED' ? `Delivered at ${s.destination}` : whereIs(points, s.progressPct, s.source, s.destination);
  return (
    <Link className="ship-card" to={`/shipments/${s.shipmentId}`}>
      <div className="card">
        <div className="row between" style={{ flexWrap: 'nowrap' }}>
          <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
            <span className="fruit-ico tip" data-tip={`${s.foodType} shipment — click the card for full detail, charts and map`}>
              {FRUIT_ICO[s.foodType] || '🍏'}
            </span>
            <div>
              <div style={{ fontWeight: 800 }}>{s.shipmentId}</div>
              <div className="muted" style={{ fontSize: '.78rem' }}>{s.foodType}</div>
            </div>
          </div>
          <Badge>{s.status}</Badge>
        </div>

        <div className="journey">
          <span className="jnode">🌾 {s.source}</span>
          <div className="jtrack">
            <div className="jfill" style={{ width: `${pct}%` }} />
            {points.map((p) => (
              <span key={p.name} className={`jpoint tip${pct >= p.pct ? ' passed' : ''}`}
                style={{ left: `${p.pct}%` }}
                data-tip={`${p.name} · ${p.pct}% of the route${pct >= p.pct ? ' — passed ✓' : ' — ahead'}`} />
            ))}
            <span className="jtruck tip" style={{ left: `${Math.min(Math.max(pct, 3), 97)}%` }}
              data-tip={s.progressPct != null ? `${pct}% of the way — ${loc}` : 'Waiting for the first GPS reading'}>🚚</span>
          </div>
          <span className="jnode">🏪 {s.destination}</span>
        </div>
        <div style={{ marginTop: 8 }}>
          <span className="loc-pill tip" data-tip="Live position read from GPS progress and matched to the nearest main town on the planned highway route — the fastest way to know where the truck is.">
            📍 {loc || 'Waiting for GPS signal'}
          </span>
          {s.control && (
            <span className="loc-pill tip" style={{ marginLeft: 6 }}
              data-tip={`Measured ${s.control.measured}°C — outside the ${s.foodType} safe range. The system sent the truck's cooling unit a ${s.control.setpoint}°C setpoint automatically.`}>
              ❄️ Auto-cooling → {s.control.setpoint}°C · {fmtShort(s.control.issuedAt)}
            </span>
          )}
        </div>

        {s.riskScore != null && (
          <div className="risk-row tip" style={{ marginTop: 10 }}
            data-tip="Spoilage risk 0–100 — the model reads all sensors together. 70+ raises an automatic alert.">
            <span className="name" style={{ width: 'auto' }}>📊 Risk</span>
            <div className="risk-meter"><div style={{ width: `${s.riskScore}%`, background: riskColor(s.riskScore) }} /></div>
            <span className="num" style={{ color: riskColor(s.riskScore) }}>{s.riskScore}</span>
            <Badge>{s.riskCategory}</Badge>
          </div>
        )}
        <div className="ship-meta">
          <span className="tip" data-tip="Latest rule check on the newest sensor reading. NORMAL means everything inside safe limits.">
            Condition: <Badge>{s.alertStatus || 'NO DATA'}</Badge>
          </span>
          {s.riskScore == null && (
            <span className="tip" data-tip="Spoilage risk 0–100 from the prediction model. Appears once telemetry flows.">
              Risk: <b>—</b>
            </span>
          )}
          <span className="tip" data-tip="When the sensor box last reported. Silence for 90s on an active trip raises MISSING_TELEMETRY.">
            Last signal: <b>{fmtShort(s.lastSeen)}</b>
          </span>
        </div>
      </div>
    </Link>
  );
}

/* ---------- how it works + roles (collapsible) ---------- */
function HowItWorks() {
  return (
    <details className="help">
      <summary>💡 New here? See how FreshShield works &amp; who does what</summary>
      <div className="help-body">
        <div className="card">
          <h3>The journey of every sensor reading</h3>
          <div className="steps">
            <div className="step"><b>1 · Sense 🌡️</b>The FreshShield box in the truck reads 7 signals every few seconds — tap the sensor chips below to meet each one.</div>
            <div className="step"><b>2 · Send 📡</b>Readings stream to the cloud tagged with the shipment and crate ID.</div>
            <div className="step"><b>3 · Check ⚖️</b>Rules compare each reading with the fruit's safe limits; the system scores spoilage risk 0–100.</div>
            <div className="step"><b>4 · Alert 🔔</b>Problems raise alerts with a recommended fix; crate openings land in Crate Security.</div>
            <div className="step"><b>5 · Act ✅</b>For temperature problems the system acts by itself: it sends the truck a new setpoint for that produce. This page updates live.</div>
          </div>
        </div>
        <div className="grid cols-3 mt">
          <div className="card role-card">
            <h4>🛡️ Admin — the fleet manager</h4>
            <ul>
              <li>Creates shipments &amp; registers sensor boxes</li>
              <li>Manages staff accounts &amp; roles</li>
              <li>Tunes alert limits per shipment</li>
              <li>Acknowledges alerts, sees every truck</li>
            </ul>
          </div>
          <div className="card role-card blue">
            <h4>🚚 Transporter — the driver</h4>
            <ul>
              <li>Sees only trips assigned to them</li>
              <li>Reacts to live alerts on the road</li>
              <li>Marks the trip Delivered on arrival</li>
            </ul>
          </div>
          <div className="card role-card amber">
            <h4>🏪 Retailer — the receiving client</h4>
            <ul>
              <li>Tracks only their incoming delivery</li>
              <li>Checks risk &amp; crate security before accepting</li>
              <li>Read-only — proof, not control</li>
            </ul>
          </div>
        </div>
      </div>
    </details>
  );
}

export default function Overview() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [view, setView] = useState('cards');

  const load = useCallback(async () => {
    try {
      const res = await api.get('/overview');
      setData(res.data); setError('');
    } catch (e) { setError(errMsg(e)); }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    const onLive = () => load();
    socket.on('alert', onLive);
    socket.on('telemetry', onLive);
    socket.on('command', onLive);
    return () => {
      clearInterval(t);
      socket.off('alert', onLive); socket.off('telemetry', onLive); socket.off('command', onLive);
    };
  }, [load]);

  if (error && !data) return <ErrorBox error={error} />;
  if (!data) return <Loading />;

  return (
    <div>
      <div className="page-title">Overview</div>
      <div className="page-sub">
        <span className="live-dot" />
        <span className="tip" data-tip="HEALTHY: all trucks fine · ATTENTION: something needs a look · CRITICAL: high spoilage risk right now · IDLE: nothing on the road">
          Live transport condition: <Badge>{data.overallCondition}</Badge>
        </span>
      </div>
      <HowItWorks />
      <ErrorBox error={error} />

      <FleetRiskHero liveStatus={data.liveStatus} />

      <div className="grid cols-4 mt">
        <StatCard label="Total shipments" value={data.totalShipments} to="/shipments" tone="info"
          tip="Every consignment ever created. Click to open the Shipments page." />
        <StatCard label="On the road" value={data.activeShipments} to="/fleet" tone="ok" hint="click to track live"
          tip="Trucks in transit right now. Click to watch them move on the Live Fleet map." />
        <StatCard label="Delivered" value={data.completedShipments} to="/shipments"
          tip="Trips completed and accepted by the retailer." />
        <StatCard label="Crates monitored" value={data.totalCrates} to="/security"
          tip="Individual crates fitted with sensors. Click to review open/close security events." />
        <StatCard label="Needs attention" value={data.requiringAttention} to="/alerts" tone={data.requiringAttention > 0 ? 'warn' : undefined}
          tip="Shipments with a rule violation or risk score 50+. Click to see their alerts and the recommended fix." />
        <StatCard label="Critical risk" value={data.criticalRisk} to="/alerts" tone={data.criticalRisk > 0 ? 'crit' : undefined}
          tip="Shipments scoring 80+ — act now or the load may be lost. Click for details." />
        <StatCard label="Open alerts" value={data.unacknowledgedAlerts} to="/alerts" tone={data.unacknowledgedAlerts > 0 ? 'warn' : 'ok'}
          tip="Alerts nobody has acknowledged yet. Click to review and clear them." />
      </div>

      <CrateConditions crates={data.crates || []} />

      <SensorGuide />

      <div className="row between mt">
        <h3 style={{ margin: 0 }}>🚛 Live shipments</h3>
        <div className="seg">
          <button type="button" className={view === 'cards' ? 'active' : ''} onClick={() => setView('cards')}>Journey view</button>
          <button type="button" className={view === 'table' ? 'active' : ''} onClick={() => setView('table')}>Table view</button>
        </div>
      </div>

      {data.liveStatus.length === 0 ? (
        <div className="mt"><Empty text="No shipments yet — create one from the Shipments page." /></div>
      ) : view === 'cards' ? (
        <div className="grid cols-2 mt">
          {data.liveStatus.map((s) => <ShipmentCard key={s.shipmentId} s={s} />)}
        </div>
      ) : (
        <div className="card table-wrap mt">
          <table>
            <thead>
              <tr><th>Shipment</th><th>Fruit</th><th>Route</th><th>📍 Location</th><th>Status</th><th>Condition</th><th>Risk</th><th>Progress</th><th>Last update</th></tr>
            </thead>
            <tbody>
              {data.liveStatus.map((s) => (
                <tr key={s.shipmentId}>
                  <td><Link to={`/shipments/${s.shipmentId}`}>{s.shipmentId}</Link></td>
                  <td>{FRUIT_ICO[s.foodType] || ''} {s.foodType}</td>
                  <td className="muted">{s.source} → {s.destination}</td>
                  <td>{s.status === 'DELIVERED' ? `At ${s.destination}` : (whereIs(routePoints(s.source, s.destination), s.progressPct, s.source, s.destination) || '—')}</td>
                  <td><Badge>{s.status}</Badge></td>
                  <td><Badge>{s.alertStatus}</Badge></td>
                  <td>{s.riskScore != null ? <>{s.riskScore} <Badge>{s.riskCategory}</Badge></> : '—'}</td>
                  <td>
                    {s.progressPct != null ? (
                      <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                        <div className="progress"><div style={{ width: `${s.progressPct}%` }} /></div>
                        <span className="muted" style={{ fontSize: '.78rem' }}>{s.progressPct}%</span>
                      </div>
                    ) : '—'}
                  </td>
                  <td className="muted">{fmtShort(s.lastSeen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
