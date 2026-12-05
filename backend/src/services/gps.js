/**
 * GPS simulation.
 * When a telemetry packet arrives without latitude/longitude (no physical GPS
 * module), the backend computes a plausible position by interpolating between
 * the shipment's source and destination coordinates according to how far the
 * shipment is through its expected transit window, plus small jitter so the
 * truck does not move in a perfectly straight line.
 */

function haversineKm(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * @returns {{latitude:number, longitude:number, speedKmph:number, progressPct:number}}
 */
function simulatePosition(shipment, nowMs = Date.now()) {
  const src = shipment.sourceCoords;
  const dst = shipment.destCoords;
  if (!src || !dst) return null;

  const dispatch = Date.parse(shipment.expectedDispatch || shipment.createdAt);
  const arrival = Date.parse(shipment.expectedArrival || '') || dispatch + 6 * 3600 * 1000;
  const span = Math.max(arrival - dispatch, 60 * 1000);

  let progress = (nowMs - dispatch) / span;
  // Hold near-complete until the shipment is actually marked DELIVERED.
  progress = Math.max(0, Math.min(progress, 0.985));
  if (shipment.status === 'DELIVERED') progress = 1;
  if (shipment.status === 'CREATED') progress = 0;

  // Deterministic per-shipment jitter so the path looks like a road, not a ruler.
  const seed = [...String(shipment.shipmentId)].reduce((s, c) => s + c.charCodeAt(0), 0);
  const wiggle = 0.03 * Math.sin(progress * Math.PI * 4 + seed); // ~3km lateral
  const latitude = src.lat + (dst.lat - src.lat) * progress + wiggle * 0.3;
  const longitude = src.lng + (dst.lng - src.lng) * progress + wiggle;

  const totalKm = haversineKm(src, dst);
  const avgSpeed = (totalKm / (span / 3600000));
  const speedKmph = progress > 0 && progress < 0.985
    ? Math.max(0, +(avgSpeed * (0.85 + 0.3 * Math.abs(Math.sin(nowMs / 60000 + seed)))).toFixed(1))
    : 0;

  return {
    latitude: +latitude.toFixed(5),
    longitude: +longitude.toFixed(5),
    speedKmph,
    progressPct: +(progress * 100).toFixed(1)
  };
}

module.exports = { simulatePosition, haversineKm };
