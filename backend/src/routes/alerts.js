const express = require('express');
const store = require('../services/store');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    let items = await store.listAlerts({ shipmentId: req.query.shipmentId, limit: 400 });
    if (req.query.acknowledged === 'false') items = items.filter((a) => !a.acknowledged);
    if (req.query.severity) items = items.filter((a) => a.severity === req.query.severity);
    res.json({ alerts: items });
  } catch (err) { next(err); }
});

router.post('/ack', async (req, res, next) => {
  try {
    const { shipmentId, sortKey } = req.body || {};
    if (!shipmentId || !sortKey) return res.status(400).json({ error: 'shipmentId and sortKey required' });
    await store.acknowledgeAlert(shipmentId, sortKey, req.user.email);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
