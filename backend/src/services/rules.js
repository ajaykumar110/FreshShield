/**
 * Rule-based alert engine. Evaluates one telemetry reading against the
 * shipment's configured thresholds and returns the alerts to raise plus the
 * record's alertStatus label (matching the dataset vocabulary:
 * NORMAL, HIGH_TEMPERATURE, TEMPERATURE_RECOVERY, SHOCK_DETECTED,
 * WEIGHT_DEVIATION, CRATE_OPENED, CRATE_CLOSED_EVENT, plus the new
 * HIGH_ETHYLENE / RIPENING_RISK and humidity/vibration statuses).
 */

const RECOMMENDATIONS = {
  HIGH_TEMPERATURE: 'Check the cooling system and verify the fruit-specific temperature limit.',
  LOW_TEMPERATURE: 'Raise the set point; chilling injury risk for this fruit type.',
  HIGH_HUMIDITY: 'Inspect ventilation and moisture-control conditions.',
  LOW_HUMIDITY: 'Inspect ventilation and moisture-control conditions; dehydration risk.',
  SHOCK_DETECTED: 'Inspect crate positioning and cushioning.',
  HIGH_VIBRATION: 'Check vehicle suspension and load securing.',
  WEIGHT_DEVIATION: 'Verify crate contents; possible pilferage or load shift.',
  CRATE_OPENED: 'Verify access authorization for this crate immediately.',
  HIGH_ETHYLENE: 'Ventilate the cargo area and verify refrigeration; spoilage risk is high.',
  RIPENING_RISK: 'Ethylene is rising: lower temperature and increase ventilation to slow ripening.',
  MISSING_TELEMETRY: 'Check device connectivity and power.',
  HIGH_RISK_PREDICTION: 'Review recent conditions for this shipment; the prediction model indicates elevated quality risk.'
};

// Remembered per crate to emit *_RECOVERY statuses and avoid duplicate alerts.
const lastState = new Map(); // key crateKey -> { highTemp: bool, open: bool }

function evaluate(reading, shipment) {
  const t = shipment.thresholds || {};
  const alerts = [];
  const crateKey = `${reading.shipmentId}:${reading.crateId}`;
  const prev = lastState.get(crateKey) || { highTemp: false, open: false };
  let status = 'NORMAL';

  const add = (category, severity, value, description) =>
    alerts.push({ category, severity, value, description, recommendation: RECOMMENDATIONS[category] || '' });

  // --- Temperature ---
  const highTemp = t.tempMax != null && reading.temperature > t.tempMax;
  const lowTemp = t.tempMin != null && reading.temperature < t.tempMin;
  if (highTemp) {
    status = 'HIGH_TEMPERATURE';
    add('HIGH_TEMPERATURE', reading.temperature > t.tempMax + 3 ? 'CRITICAL' : 'HIGH',
      reading.temperature, `Temperature ${reading.temperature}°C above limit ${t.tempMax}°C`);
  } else if (lowTemp) {
    status = 'LOW_TEMPERATURE';
    add('LOW_TEMPERATURE', 'HIGH', reading.temperature,
      `Temperature ${reading.temperature}°C below limit ${t.tempMin}°C`);
  } else if (prev.highTemp) {
    status = 'TEMPERATURE_RECOVERY';
  }

  // --- Humidity ---
  if (t.humidityMax != null && reading.humidity > t.humidityMax) {
    if (status === 'NORMAL') status = 'HIGH_HUMIDITY';
    add('HIGH_HUMIDITY', 'MEDIUM', reading.humidity,
      `Humidity ${reading.humidity}% above limit ${t.humidityMax}%`);
  } else if (t.humidityMin != null && reading.humidity < t.humidityMin) {
    if (status === 'NORMAL') status = 'LOW_HUMIDITY';
    add('LOW_HUMIDITY', 'MEDIUM', reading.humidity,
      `Humidity ${reading.humidity}% below limit ${t.humidityMin}%`);
  }

  // --- Shock / vibration ---
  if (t.maxShock != null && reading.shockMagnitude > t.maxShock) {
    status = 'SHOCK_DETECTED';
    add('SHOCK_DETECTED', reading.shockMagnitude > t.maxShock * 1.8 ? 'CRITICAL' : 'HIGH',
      reading.shockMagnitude, `Shock of ${reading.shockMagnitude}g exceeds limit ${t.maxShock}g`);
  } else if (t.maxVibration != null && reading.vibration > t.maxVibration) {
    if (status === 'NORMAL') status = 'HIGH_VIBRATION';
    add('HIGH_VIBRATION', 'MEDIUM', reading.vibration,
      `Sustained vibration ${reading.vibration}g exceeds limit ${t.maxVibration}g`);
  }

  // --- Weight ---
  const baseW = shipment.baseWeightKg;
  if (baseW && t.weightTolerancePct != null && reading.weight != null) {
    const devPct = Math.abs(reading.weight - baseW) / baseW * 100;
    if (devPct > t.weightTolerancePct) {
      status = 'WEIGHT_DEVIATION';
      add('WEIGHT_DEVIATION', 'HIGH', reading.weight,
        `Weight ${reading.weight}kg deviates ${devPct.toFixed(1)}% from expected ${baseW}kg`);
    }
  }

  // --- Ethylene (fruit ripening / spoilage gas) ---
  if (reading.ethylene != null) {
    if (t.ethyleneCritical != null && reading.ethylene >= t.ethyleneCritical) {
      status = 'HIGH_ETHYLENE';
      add('HIGH_ETHYLENE', 'CRITICAL', reading.ethylene,
        `Ethylene ${reading.ethylene}ppm at/above spoilage level ${t.ethyleneCritical}ppm`);
    } else if (t.ethyleneWarn != null && reading.ethylene >= t.ethyleneWarn) {
      if (status === 'NORMAL') status = 'RIPENING_RISK';
      add('RIPENING_RISK', 'MEDIUM', reading.ethylene,
        `Ethylene ${reading.ethylene}ppm above ripening threshold ${t.ethyleneWarn}ppm`);
    }
  }

  // --- Crate security (overrides other statuses: security first) ---
  const open = reading.crateStatus === 'OPEN';
  if (open) {
    status = 'CRATE_OPENED';
    add('CRATE_OPENED', 'CRITICAL', 1, `Crate ${reading.crateId} opened during transit`);
  } else if (prev.open) {
    status = 'CRATE_CLOSED_EVENT';
  }

  lastState.set(crateKey, { highTemp: highTemp, open });
  return { status, alerts };
}

module.exports = { evaluate, RECOMMENDATIONS };
