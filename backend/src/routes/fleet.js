const express = require('express');
const store = require('../services/store');
const live = require('../services/liveState');
const config = require('../config');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

/**
 * Live fleet view: one "truck" per non-cancelled shipment, with current
 * position, speed, route progress, risk and connectivity status.
 */
router.get('/', async (req, res, next) => {
  try {
    const shipments = await store.listShipments();
    const trucks = [];
    for (const s of shipments) {
      if (s.status === 'CANCELLED') continue;
      let l = live.get(s.shipmentId);
      let latest = l?.latest;
      if (!latest && s.status === 'IN_TRANSIT') {
        latest = await store.latestTelemetry(s.shipmentId); // after backend restart
      }
      const lastSeenMs = latest ? Date.parse(latest.timestamp) : null;
      const online = lastSeenMs != null && Date.now() - lastSeenMs < config.staleAfterSeconds * 1000;
      trucks.push({
        shipmentId: s.shipmentId,
        vehicleNumber: s.vehicleNumber || `TRK-${s.shipmentId}`,
        driverName: s.driverName, driverPhone: s.driverPhone,
        transporterName: s.transporterName,
        foodType: s.foodType, crateCount: (s.crateIds || []).length,
        source: s.source, destination: s.destination,
        sourceCoords: s.sourceCoords, destCoords: s.destCoords,
        status: s.status,
        online,
        latitude: latest?.latitude ?? s.sourceCoords?.lat ?? null,
        longitude: latest?.longitude ?? s.sourceCoords?.lng ?? null,
        speedKmph: latest?.speedKmph ?? 0,
        progressPct: latest?.progressPct ?? (s.status === 'DELIVERED' ? 100 : 0),
        alertStatus: latest?.alertStatus || null,
        riskScore: l?.prediction?.riskScore ?? null,
        riskCategory: l?.prediction?.riskCategory ?? null,
        lastSeen: latest?.timestamp || null,
        latest: latest ? {
          temperature: latest.temperature, humidity: latest.humidity,
          ethylene: latest.ethylene, vibration: latest.vibration,
          shockMagnitude: latest.shockMagnitude, weight: latest.weight,
          crateStatus: latest.crateStatus
        } : null
      });
    }
    const inTransit = trucks.filter((t) => t.status === 'IN_TRANSIT');
    res.json({
      summary: {
        totalTrucks: trucks.length,
        inTransit: inTransit.length,
        online: inTransit.filter((t) => t.online).length,
        offline: inTransit.filter((t) => !t.online).length,
        delivered: trucks.filter((t) => t.status === 'DELIVERED').length
      },
      trucks
    });
  } catch (err) { next(err); }
});

/** Movement history of one truck (for the route trail on the map). */
router.get('/:shipmentId/track', async (req, res, next) => {
  try {
    const items = await store.queryTelemetry(req.params.shipmentId, { limit: 500 });
    const track = items
      .filter((r) => r.latitude != null && r.longitude != null)
      .map((r) => ({ lat: r.latitude, lng: r.longitude, t: r.timestamp, speed: r.speedKmph }));
    res.json({ track });
  } catch (err) { next(err); }
});

module.exports = router;
