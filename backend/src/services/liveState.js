/**
 * In-memory snapshot of the latest telemetry + prediction per shipment.
 * Used by /overview and /fleet so dashboard polls don't hammer DynamoDB.
 * Rebuilt lazily from DynamoDB after a restart.
 */
const state = new Map(); // shipmentId -> { latest, prediction, lastSeenMs, missingAlerted, crates }

function update(shipmentId, latest, prediction) {
  const cur = state.get(shipmentId) || {};
  // Per-crate latest reading, so the dashboard can show each crate's own
  // conditions instead of a single shipment-wide value.
  const crates = cur.crates || {};
  if (latest && latest.crateId) crates[latest.crateId] = latest;
  state.set(shipmentId, {
    ...cur,
    latest: latest || cur.latest,
    prediction: prediction || cur.prediction,
    lastSeenMs: Date.now(),
    missingAlerted: false,
    crates
  });
}

/** Last cloud -> device command issued for this shipment (auto setpoint). */
function setControl(shipmentId, control) {
  const cur = state.get(shipmentId) || {};
  state.set(shipmentId, { ...cur, control });
}

function get(shipmentId) { return state.get(shipmentId); }
function all() { return state; }
function markMissingAlerted(shipmentId) {
  const cur = state.get(shipmentId);
  if (cur) cur.missingAlerted = true;
}

module.exports = { update, get, all, markMissingAlerted, setControl };
