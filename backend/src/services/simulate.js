/**
 * Server-side fill-in for sensor values missing from a telemetry packet
 * (hardware not present on the team kit: HX711 weight, GPS, ethylene sensor).
 * Every value generated here is listed in `simulatedFields` on the stored
 * record so simulated data is always clearly identified.
 */
const { simulatePosition } = require('./gps');
const { profileFor } = require('../domain/fruits');

// Per-crate ethylene state so the simulated curve rises smoothly with
// temperature abuse instead of jumping randomly.
const ethyleneState = new Map();

function simulateEthylene(shipment, reading) {
  const key = `${reading.shipmentId}:${reading.crateId}`;
  const p = profileFor(shipment.foodType || reading.foodType);
  const base = p.producer === 'high' ? 1.2 : p.producer === 'low' ? 0.3 : 0.7;
  let v = ethyleneState.get(key) ?? base;

  const t = shipment.thresholds || {};
  const overTemp = t.tempMax != null && reading.temperature > t.tempMax;
  // Warm fruit respires faster -> ethylene climbs; cooled fruit decays back.
  v += overTemp ? 0.25 + Math.random() * 0.2 : (base - v) * 0.1 + (Math.random() - 0.5) * 0.08;
  v = Math.max(0.05, Math.min(v, 25));
  ethyleneState.set(key, v);
  return +v.toFixed(2);
}

function simulateWeight(shipment) {
  const base = shipment.baseWeightKg || 18.5;
  return +(base + (Math.random() - 0.5) * 0.12).toFixed(2);
}

/** Mutates `reading` in place, returns the list of fields it filled in. */
function fillMissing(reading, shipment) {
  const simulated = Array.isArray(reading.simulatedFields) ? [...reading.simulatedFields] : [];

  if (reading.latitude == null || reading.longitude == null) {
    const pos = simulatePosition(shipment);
    if (pos) {
      reading.latitude = pos.latitude;
      reading.longitude = pos.longitude;
      reading.speedKmph = pos.speedKmph;
      reading.progressPct = pos.progressPct;
      simulated.push('latitude', 'longitude', 'speedKmph');
    }
  }
  if (reading.ethylene == null) {
    reading.ethylene = simulateEthylene(shipment, reading);
    simulated.push('ethylene');
  }
  if (reading.weight == null) {
    reading.weight = simulateWeight(shipment);
    simulated.push('weight');
  }
  reading.simulatedFields = [...new Set(simulated)];
  return reading;
}

module.exports = { fillMissing };
