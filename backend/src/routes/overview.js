const express = require('express');
const store = require('../services/store');
const live = require('../services/liveState');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

/** All dashboard-overview numbers are computed HERE, never in the frontend. */
router.get('/', async (req, res, next) => {
  try {
    const shipments = await store.listShipments();
    const alerts = await store.listAlerts({ limit: 500 });

    const active = shipments.filter((s) => s.status === 'IN_TRANSIT');
    const completed = shipments.filter((s) => s.status === 'DELIVERED');

    let tempSum = 0, humSum = 0, ethSum = 0, n = 0;
    let critical = 0, attention = 0;
    const liveStatus = [];
    const crateRows = []; // one row per crate with its own latest readings

    for (const s of shipments) {
      const l = live.get(s.shipmentId);
      const latest = l?.latest;
      const risk = l?.prediction?.riskScore ?? null;
      if (latest && s.status === 'IN_TRANSIT') {
        tempSum += latest.temperature; humSum += latest.humidity;
        if (latest.ethylene != null) ethSum += latest.ethylene;
        n++;
      }
      // Per-crate live rows: every crate on the shipment, with its latest
      // reading if one has arrived (readings carry the crateId).
      if (s.status !== 'CANCELLED') {
        for (const crateId of (s.crateIds || [])) {
          const r = l?.crates?.[crateId] || (latest && latest.crateId === crateId ? latest : null);
          crateRows.push({
            shipmentId: s.shipmentId, crateId, foodType: s.foodType, shipmentStatus: s.status,
            temperature: r?.temperature ?? null, humidity: r?.humidity ?? null,
            ethylene: r?.ethylene ?? null, shockMagnitude: r?.shockMagnitude ?? null,
            vibration: r?.vibration ?? null, weight: r?.weight ?? null,
            crateStatus: r?.crateStatus ?? null, alertStatus: r?.alertStatus ?? null,
            lastUpdated: r?.timestamp ?? null,
            setpoint: l?.control?.setpoint ?? null,
            setpointAt: l?.control?.issuedAt ?? null,
            setpointDelivered: l?.control?.delivered ?? null
          });
        }
      }
      if (risk != null && risk >= 80) critical++;
      else if ((risk != null && risk >= 50) || (latest && latest.alertStatus !== 'NORMAL' && latest.alertStatus !== 'TEMPERATURE_RECOVERY')) attention++;
      liveStatus.push({
        shipmentId: s.shipmentId, foodType: s.foodType, status: s.status,
        source: s.source, destination: s.destination,
        alertStatus: latest?.alertStatus || null,
        riskScore: risk, riskCategory: l?.prediction?.riskCategory || null,
        lastSeen: latest?.timestamp || null,
        progressPct: latest?.progressPct ?? null,
        control: l?.control || null
      });
    }

    const unacked = alerts.filter((a) => !a.acknowledged);
    const crates = new Set();
    shipments.forEach((s) => (s.crateIds || []).forEach((c) => crates.add(c)));

    const overallCondition =
      critical > 0 ? 'CRITICAL' : attention > 0 ? 'ATTENTION' : active.length > 0 ? 'HEALTHY' : 'IDLE';

    res.json({
      totalShipments: shipments.length,
      activeShipments: active.length,
      completedShipments: completed.length,
      requiringAttention: attention,
      criticalRisk: critical,
      totalCrates: crates.size,
      avgTemperature: n ? +(tempSum / n).toFixed(1) : null,
      avgHumidity: n ? +(humSum / n).toFixed(1) : null,
      avgEthylene: n ? +(ethSum / n).toFixed(2) : null,
      unacknowledgedAlerts: unacked.length,
      overallCondition,
      liveStatus,
      crates: crateRows
    });
  } catch (err) { next(err); }
});

module.exports = router;
