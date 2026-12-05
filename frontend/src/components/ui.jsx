/** Small shared UI pieces: stat cards, badges, loading/empty/error states. */

export function Stat({ label, value, hint }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className="value">{value ?? '—'}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

const STATUS_TONE = {
  NORMAL: 'ok', TEMPERATURE_RECOVERY: 'info', CRATE_CLOSED_EVENT: 'info',
  HIGH_TEMPERATURE: 'high', LOW_TEMPERATURE: 'high',
  HIGH_HUMIDITY: 'warn', LOW_HUMIDITY: 'warn', HIGH_VIBRATION: 'warn', RIPENING_RISK: 'warn',
  SHOCK_DETECTED: 'high', WEIGHT_DEVIATION: 'high', MISSING_TELEMETRY: 'high',
  CRATE_OPENED: 'crit', HIGH_ETHYLENE: 'crit', HIGH_RISK_PREDICTION: 'crit',
  COOLING_ADJUSTED: 'info',
  // severities
  LOW: 'ok', MEDIUM: 'warn', HIGH: 'high', CRITICAL: 'crit',
  // risk categories
  Normal: 'ok', Low: 'ok', Medium: 'warn', High: 'high', Critical: 'crit',
  // shipment statuses
  CREATED: 'muted', IN_TRANSIT: 'info', DELIVERED: 'ok', CANCELLED: 'muted',
  HEALTHY: 'ok', ATTENTION: 'warn', IDLE: 'muted'
};

export function Badge({ children }) {
  if (children == null) return <span className="badge muted">—</span>;
  const tone = STATUS_TONE[children] || 'muted';
  return <span className={`badge ${tone}`}>{String(children).replace(/_/g, ' ')}</span>;
}

export const Loading = ({ text = 'Loading…' }) => <div className="loading">{text}</div>;
export const Empty = ({ text = 'No data yet' }) => <div className="empty">{text}</div>;
export const ErrorBox = ({ error }) => (error ? <div className="error-box">{error}</div> : null);

export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleString() : '—');
export const fmtShort = (iso) => (iso ? new Date(iso).toLocaleTimeString() : '—');
export const SimTag = ({ fields, name }) =>
  fields?.includes(name) ? <span className="sim-tag" title="Simulated value (sensor not fitted)">SIM</span> : null;
