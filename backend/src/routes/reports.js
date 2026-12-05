const express = require('express');
const store = require('../services/store');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const CSV_COLS = ['shipmentId', 'crateId', 'deviceId', 'foodType', 'timestamp', 'temperature',
  'humidity', 'vibration', 'shockMagnitude', 'weight', 'ethylene',
  'latitude', 'longitude', 'speedKmph', 'crateStatus', 'alertStatus'];

/** Downloadable CSV report of a shipment's full telemetry. */
router.get('/:shipmentId/telemetry.csv', async (req, res, next) => {
  try {
    const items = await store.queryTelemetry(req.params.shipmentId, { limit: 1000 });
    const esc = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const rows = [CSV_COLS.join(',')];
    for (const r of items) {
      rows.push(CSV_COLS.map((c) => {
        if (c === 'riskScore') return esc(r.prediction?.riskScore);
        return esc(r[c]);
      }).join(','));
    }
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.shipmentId}-telemetry.csv"`);
    res.send(rows.join('\n'));
  } catch (err) { next(err); }
});

/** Downloadable CSV of a shipment's alerts. */
router.get('/:shipmentId/alerts.csv', async (req, res, next) => {
  try {
    const items = await store.listAlerts({ shipmentId: req.params.shipmentId });
    const cols = ['alertId', 'shipmentId', 'crateId', 'category', 'severity', 'timestamp', 'value', 'description', 'recommendation', 'acknowledged'];
    const esc = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const rows = [cols.join(','), ...items.map((a) => cols.map((c) => esc(a[c])).join(','))];
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="${req.params.shipmentId}-alerts.csv"`);
    res.send(rows.join('\n'));
  } catch (err) { next(err); }
});

module.exports = router;
