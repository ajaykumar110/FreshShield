/**
 * Telemetry ingest pipeline. Every reading — whether it arrives from AWS IoT
 * Core (ESP32 / device simulator) or the HTTP /api/ingest fallback — flows
 * through here:
 *   validate -> fill simulated fields -> store -> ML predict -> rules ->
 *   alerts -> broadcast to dashboard via Socket.IO.
 */
const { v4: uuid } = require('uuid');
const store = require('./store');
const rules = require('./rules');
const ml = require('./ml');
const live = require('./liveState');
const { fillMissing } = require('./simulate');
const control = require('./control');

let io = null;
function setSocket(server) { io = server; }
const emit = (event, payload) => { if (io) io.emit(event, payload); };
control.setEmitter(emit);

const NUMERIC = ['temperature', 'humidity', 'vibration', 'shockMagnitude'];
const RANGES = {
  temperature: [-30, 60], humidity: [0, 100], vibration: [0, 20],
  shockMagnitude: [0, 50], weight: [0, 2000], ethylene: [0, 500],
  latitude: [-90, 90], longitude: [-180, 180]
};

/** Tolerate real-device quirks: numeric values sent as strings ("18.5")
 *  and crateStatus in any letter case ("Closed" -> "CLOSED"). */
function normalize(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  for (const f of [...NUMERIC, 'weight', 'ethylene', 'latitude', 'longitude']) {
    if (typeof raw[f] === 'string' && raw[f].trim() !== '' && !Number.isNaN(Number(raw[f]))) {
      raw[f] = Number(raw[f]);
    }
  }
  if (typeof raw.crateStatus === 'string') raw.crateStatus = raw.crateStatus.trim().toUpperCase();
  return raw;
}

function validate(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object') return { ok: false, errors: ['payload is not an object'] };
  if (!raw.shipmentId) errors.push('shipmentId missing');
  if (!raw.crateId) errors.push('crateId missing');
  for (const f of NUMERIC) {
    if (typeof raw[f] !== 'number' || Number.isNaN(raw[f])) errors.push(`${f} missing or not a number`);
  }
  for (const [f, [lo, hi]] of Object.entries(RANGES)) {
    if (raw[f] != null && (raw[f] < lo || raw[f] > hi)) errors.push(`${f}=${raw[f]} out of range [${lo},${hi}]`);
  }
  if (raw.crateStatus && !['OPEN', 'CLOSED'].includes(raw.crateStatus)) errors.push('crateStatus must be OPEN or CLOSED');
  return { ok: errors.length === 0, errors };
}

// Dedupe noisy repeat alerts: same shipment+category within this window -> skip.
const recentAlerts = new Map(); // `${shipmentId}:${category}` -> lastMs
const ALERT_COOLDOWN_MS = 60 * 1000;

function shouldRaise(shipmentId, category) {
  const key = `${shipmentId}:${category}`;
  const last = recentAlerts.get(key) || 0;
  if (Date.now() - last < ALERT_COOLDOWN_MS) return false;
  recentAlerts.set(key, Date.now());
  return true;
}

async function raiseAlert(shipment, reading, a) {
  const alert = await store.putAlert({
    shipmentId: shipment.shipmentId,
    sortKey: `${new Date().toISOString()}#${uuid().slice(0, 8)}`,
    crateId: reading.crateId || null,
    deviceId: reading.deviceId || null,
    category: a.category,
    severity: a.severity,
    value: a.value,
    description: a.description,
    recommendation: a.recommendation,
    timestamp: reading.timestamp || new Date().toISOString()
  });
  emit('alert', alert);
  return alert;
}

async function processTelemetry(raw, source = 'iot-core') {
  normalize(raw);
  const { ok, errors } = validate(raw);
  if (!ok) {
    console.warn(`[ingest] rejected packet from ${source}:`, errors.join('; '));
    emit('ingest-error', { source, errors, at: new Date().toISOString() });
    return { ok: false, errors };
  }

  const shipment = await store.getShipment(raw.shipmentId);
  if (!shipment) {
    console.warn(`[ingest] telemetry for unknown shipment ${raw.shipmentId} — ignored`);
    return { ok: false, errors: [`unknown shipment ${raw.shipmentId}`] };
  }

  const reading = { ...raw };
  reading.timestamp = reading.timestamp || new Date().toISOString();
  reading.deviceId = reading.deviceId || shipment.deviceId || 'UNKNOWN';
  reading.foodType = shipment.foodType;
  reading.source = source;
  fillMissing(reading, shipment);

  // --- Rules first (fast, deterministic) ---
  const { status, alerts } = rules.evaluate(reading, shipment);
  reading.alertStatus = status;

  // --- Cloud -> device: auto temperature setpoint for this produce ---
  let command = null;
  try { command = await control.maybeAdjustTemperature(shipment, reading); }
  catch (err) { console.warn(`[control] failed: ${err.message}`); }

  // --- ML prediction (non-fatal if the service is down) ---
  let prediction = null;
  try {
    const p = await ml.predict(reading, shipment);
    prediction = {
      shipmentId: shipment.shipmentId,
      timestamp: reading.timestamp,
      crateId: reading.crateId,
      ...p
    };
    await store.putPrediction(prediction);
  } catch (err) {
    console.warn(`[ingest] ML service unavailable: ${err.message}`);
  }
  reading.prediction = prediction ? {
    predictedClass: prediction.predictedClass,
    riskScore: prediction.riskScore,
    riskCategory: prediction.riskCategory
  } : null;

  // --- Persist telemetry ---
  await store.putTelemetry(reading);

  // --- Raise rule-based alerts ---
  for (const a of alerts) {
    if (command && (a.category === 'HIGH_TEMPERATURE' || a.category === 'LOW_TEMPERATURE')) {
      a.recommendation = `${a.recommendation} Auto-control: setpoint ${command.setpoint}°C ` +
        `${command.delivered ? 'sent to the truck automatically' : 'could not be delivered (device link offline)'}.`;
    }
    if (shouldRaise(shipment.shipmentId, a.category)) await raiseAlert(shipment, reading, a);
  }

  // --- Raise ML-based alert on high predicted risk ---
  if (prediction && prediction.riskScore >= 70 && shouldRaise(shipment.shipmentId, 'HIGH_RISK_PREDICTION')) {
    await raiseAlert(shipment, reading, {
      category: 'HIGH_RISK_PREDICTION',
      severity: prediction.riskScore >= 85 ? 'CRITICAL' : 'HIGH',
      value: prediction.riskScore,
      description: `Prediction model indicates ${prediction.riskCategory} risk (${prediction.riskScore}/100, class ${prediction.predictedClass})`,
      recommendation: (prediction.recommendations || [])[0] || rules.RECOMMENDATIONS.HIGH_RISK_PREDICTION
    });
  }

  // --- Crate security events ---
  if (status === 'CRATE_OPENED' || status === 'CRATE_CLOSED_EVENT') {
    await store.putEvent({
      shipmentId: shipment.shipmentId,
      type: status,
      crateId: reading.crateId,
      timestamp: reading.timestamp,
      detail: status === 'CRATE_OPENED' ? 'Crate opened during transit' : 'Crate closed again'
    });
  }

  // --- Auto-progress shipment: first telemetry moves CREATED -> IN_TRANSIT ---
  if (shipment.status === 'CREATED') {
    await store.updateShipmentStatus(shipment.shipmentId, 'IN_TRANSIT', { actualDispatch: reading.timestamp });
  }

  console.log(`[ingest] accepted ${source}: ${shipment.shipmentId}/${reading.crateId} ` +
    `temp=${reading.temperature} hum=${reading.humidity} crate=${reading.crateStatus || '-'} ` +
    `status=${reading.alertStatus}${prediction ? ` risk=${prediction.riskScore}` : ''}` +
    `${command ? ` -> command SET_TEMPERATURE ${command.setpoint}°C` : ''}`);
  live.update(shipment.shipmentId, reading, prediction);
  emit('telemetry', reading);
  if (prediction) emit('prediction', prediction);
  return { ok: true, reading, prediction, alerts };
}

/**
 * Watchdog: raises MISSING_TELEMETRY for in-transit shipments that have gone
 * quiet. Runs on an interval from server.js.
 */
async function checkMissingTelemetry(staleAfterSeconds) {
  const now = Date.now();
  for (const [shipmentId, s] of live.all()) {
    if (!s.lastSeenMs || s.missingAlerted) continue;
    if (now - s.lastSeenMs > staleAfterSeconds * 1000) {
      const shipment = await store.getShipment(shipmentId);
      if (!shipment || shipment.status !== 'IN_TRANSIT') continue;
      live.markMissingAlerted(shipmentId);
      const alert = await store.putAlert({
        shipmentId,
        sortKey: `${new Date().toISOString()}#wd`,
        category: 'MISSING_TELEMETRY',
        severity: 'HIGH',
        value: Math.round((now - s.lastSeenMs) / 1000),
        description: `No telemetry received for ${Math.round((now - s.lastSeenMs) / 1000)}s`,
        recommendation: rules.RECOMMENDATIONS.MISSING_TELEMETRY,
        timestamp: new Date().toISOString()
      });
      emit('alert', alert);
    }
  }
}

module.exports = { processTelemetry, validate, setSocket, checkMissingTelemetry };
