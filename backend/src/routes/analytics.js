const express = require('express');
const store = require('../services/store');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

/** Time-series for one shipment (temperature/humidity/ethylene/etc.). */
router.get('/trends/:shipmentId', async (req, res, next) => {
  try {
    const items = await store.queryTelemetry(req.params.shipmentId, {
      limit: parseInt(req.query.limit || '500', 10)
    });
    res.json({
      series: items.map((r) => ({
        t: r.timestamp,
        temperature: r.temperature, humidity: r.humidity,
        vibration: r.vibration, shockMagnitude: r.shockMagnitude,
        weight: r.weight, ethylene: r.ethylene,
        alertStatus: r.alertStatus,
        riskScore: r.prediction?.riskScore ?? null
      }))
    });
  } catch (err) { next(err); }
});

/** Risk score trend from stored ML predictions. */
router.get('/risk/:shipmentId', async (req, res, next) => {
  try {
    const items = await store.queryPredictions(req.params.shipmentId, 300);
    res.json({
      series: items.map((p) => ({
        t: p.timestamp, riskScore: p.riskScore,
        riskCategory: p.riskCategory, predictedClass: p.predictedClass
      }))
    });
  } catch (err) { next(err); }
});

/** Alert frequency grouped by category and severity. */
router.get('/alert-frequency', async (req, res, next) => {
  try {
    const alerts = await store.listAlerts({ limit: 1000 });
    const byCategory = {}, bySeverity = {}, byShipment = {};
    for (const a of alerts) {
      byCategory[a.category] = (byCategory[a.category] || 0) + 1;
      bySeverity[a.severity] = (bySeverity[a.severity] || 0) + 1;
      byShipment[a.shipmentId] = (byShipment[a.shipmentId] || 0) + 1;
    }
    res.json({ byCategory, bySeverity, byShipment, total: alerts.length });
  } catch (err) { next(err); }
});

/** Fruit-wise transport performance: shipments, alerts, avg risk per fruit. */
router.get('/fruit-performance', async (req, res, next) => {
  try {
    const shipments = await store.listShipments();
    const alerts = await store.listAlerts({ limit: 1000 });
    const perFruit = {};
    for (const s of shipments) {
      const f = s.foodType || 'Unknown';
      perFruit[f] = perFruit[f] || { fruit: f, shipments: 0, delivered: 0, alerts: 0 };
      perFruit[f].shipments++;
      if (s.status === 'DELIVERED') perFruit[f].delivered++;
    }
    const fruitOf = Object.fromEntries(shipments.map((s) => [s.shipmentId, s.foodType || 'Unknown']));
    for (const a of alerts) {
      const f = fruitOf[a.shipmentId];
      if (f && perFruit[f]) perFruit[f].alerts++;
    }
    res.json({ fruits: Object.values(perFruit) });
  } catch (err) { next(err); }
});

module.exports = router;
