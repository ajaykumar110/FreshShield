/**
 * Cloud -> device control (the "other direction" of the IoT link).
 *
 * When a reading leaves the produce's safe temperature band, the backend
 * picks a setpoint for THAT produce (the middle of its safe band — e.g.
 * mango 8–13 °C -> 10.5 °C, banana 12–15 °C -> 13.5 °C) and publishes a
 * command to the truck on freshshield/command/<shipmentId>. The device
 * (ESP32 + relay / reefer controller) subscribes to that topic and applies
 * the setpoint to the cooling unit.
 */
const store = require('./store');
const live = require('./liveState');

let publisher = null; // set by aws/iot.js once the MQTT link is up
let emitFn = null;    // set by ingest.js (Socket.IO broadcast)

function setPublisher(fn) { publisher = fn; }
function setEmitter(fn) { emitFn = fn; }

// Don't re-send the same correction on every reading while the truck
// is still cooling down.
const COMMAND_COOLDOWN_MS = 60 * 1000;
const lastCommand = new Map(); // shipmentId -> ms

/** Target temperature for a shipment: middle of its fruit's safe band. */
function setpointFor(shipment) {
  const t = shipment.thresholds || {};
  if (t.tempMin == null || t.tempMax == null) return null;
  return Math.round(((Number(t.tempMin) + Number(t.tempMax)) / 2) * 10) / 10;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out after ${ms}ms`)), ms))
  ]);
}

/**
 * Called for every accepted reading. Returns the command it issued, or null.
 */
async function maybeAdjustTemperature(shipment, reading) {
  const t = shipment.thresholds || {};
  const tooHot = t.tempMax != null && reading.temperature > t.tempMax;
  const tooCold = t.tempMin != null && reading.temperature < t.tempMin;
  if (!tooHot && !tooCold) return null;

  const last = lastCommand.get(shipment.shipmentId) || 0;
  if (Date.now() - last < COMMAND_COOLDOWN_MS) return null;

  const setpoint = setpointFor(shipment);
  if (setpoint == null) return null;
  lastCommand.set(shipment.shipmentId, Date.now());

  const command = {
    action: 'SET_TEMPERATURE',
    shipmentId: shipment.shipmentId,
    crateId: reading.crateId || null,
    foodType: shipment.foodType,
    setpoint,
    reason: tooHot ? 'HIGH_TEMPERATURE' : 'LOW_TEMPERATURE',
    measured: reading.temperature,
    safeRange: [t.tempMin, t.tempMax],
    issuedAt: new Date().toISOString()
  };

  let delivered = false;
  if (publisher) {
    try {
      await withTimeout(publisher(shipment.shipmentId, command), 5000);
      delivered = true;
    } catch (err) {
      console.error(`[control] publish failed: ${err.message}`);
    }
  }

  console.log(`[control] ${delivered ? 'sent' : 'NOT sent (device link offline)'} SET_TEMPERATURE ` +
    `${setpoint}°C to ${shipment.shipmentId} (${shipment.foodType}, measured ${reading.temperature}°C, ` +
    `safe ${t.tempMin}–${t.tempMax}°C)`);

  await store.putEvent({
    shipmentId: shipment.shipmentId,
    type: 'COOLING_ADJUSTED',
    crateId: reading.crateId || null,
    timestamp: command.issuedAt,
    detail: `${command.reason === 'HIGH_TEMPERATURE' ? 'Too warm' : 'Too cold'} at ${reading.temperature}°C — ` +
      `setpoint ${setpoint}°C ${delivered ? 'sent to the truck' : 'not delivered (device link offline)'} ` +
      `(${shipment.foodType} safe range ${t.tempMin}–${t.tempMax}°C)`
  });

  const result = { ...command, delivered };
  live.setControl(shipment.shipmentId, result);
  if (emitFn) emitFn('command', result);
  return result;
}

module.exports = { setPublisher, setEmitter, setpointFor, maybeAdjustTemperature };
