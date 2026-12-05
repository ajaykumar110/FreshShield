const express = require('express');
const { ddb, T, PutCommand, ScanCommand } = require('../aws/dynamo');
const live = require('../services/liveState');
const store = require('../services/store');
const config = require('../config');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const out = await ddb.send(new ScanCommand({ TableName: T('Devices') }));
    const shipments = await store.listShipments();
    const devices = (out.Items || []).map((d) => {
      const s = shipments.find((x) => x.deviceId === d.deviceId && x.status === 'IN_TRANSIT');
      const l = s ? live.get(s.shipmentId) : null;
      const lastSeen = l?.latest?.timestamp || null;
      return {
        ...d,
        assignedShipment: s?.shipmentId || null,
        lastSeen,
        online: lastSeen ? Date.now() - Date.parse(lastSeen) < config.staleAfterSeconds * 1000 : false
      };
    });
    res.json({ devices });
  } catch (err) { next(err); }
});

router.post('/', requireRole('admin'), async (req, res, next) => {
  try {
    const { deviceId, model, sensors } = req.body || {};
    if (!deviceId) return res.status(400).json({ error: 'deviceId required' });
    await ddb.send(new PutCommand({
      TableName: T('Devices'),
      Item: {
        deviceId, model: model || 'ESP32',
        sensors: sensors || ['DHT11', 'ADXL345', 'KY-025', 'MQ-3 (ethylene proxy)'],
        registeredAt: new Date().toISOString(), registeredBy: req.user.email
      }
    }));
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
