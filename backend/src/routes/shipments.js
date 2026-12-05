const express = require('express');
const store = require('../services/store');
const live = require('../services/liveState');
const { lookupCity } = require('../domain/cities');
const { defaultThresholds, FRUIT_NAMES } = require('../domain/fruits');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const STATUSES = ['CREATED', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED'];

/** Role-based visibility: transporters see assigned, retailers see incoming. */
function visibleTo(user, s) {
  if (user.role === 'admin') return true;
  if (user.role === 'transporter') return s.transporterEmail === user.email;
  if (user.role === 'retailer') return s.retailerEmail === user.email;
  return false;
}

router.get('/meta/fruits', (req, res) => res.json({ fruits: FRUIT_NAMES }));

router.get('/', async (req, res, next) => {
  try {
    const items = (await store.listShipments()).filter((s) => visibleTo(req.user, s));
    // Attach live snapshot (latest reading + risk) per shipment.
    const enriched = items.map((s) => {
      const l = live.get(s.shipmentId);
      return { ...s, live: l ? { latest: l.latest, prediction: l.prediction } : null };
    });
    res.json({ shipments: enriched });
  } catch (err) { next(err); }
});

router.post('/', requireRole('admin'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const required = ['shipmentId', 'foodType', 'source', 'destination', 'deviceId', 'crateIds'];
    for (const f of required) {
      if (!b[f] || (Array.isArray(b[f]) && b[f].length === 0)) {
        return res.status(400).json({ error: `${f} is required` });
      }
    }
    if (await store.getShipment(b.shipmentId, { fresh: true })) {
      return res.status(409).json({ error: `Shipment ${b.shipmentId} already exists` });
    }
    const srcCoords = b.sourceCoords || lookupCity(b.source);
    const dstCoords = b.destCoords || lookupCity(b.destination);
    if (!srcCoords || !dstCoords) {
      return res.status(400).json({ error: 'Unknown source/destination city — provide sourceCoords/destCoords {lat,lng}' });
    }
    const now = new Date().toISOString();
    const item = {
      shipmentId: String(b.shipmentId).trim(),
      foodType: b.foodType,
      crateIds: b.crateIds,
      deviceId: b.deviceId,
      vehicleNumber: b.vehicleNumber || null,
      driverName: b.driverName || null,
      driverPhone: b.driverPhone || null,
      transporterName: b.transporterName || null,
      transporterEmail: (b.transporterEmail || '').toLowerCase() || null,
      retailerEmail: (b.retailerEmail || '').toLowerCase() || null,
      source: b.source, destination: b.destination,
      sourceCoords: srcCoords, destCoords: dstCoords,
      expectedDispatch: b.expectedDispatch || now,
      expectedArrival: b.expectedArrival || new Date(Date.now() + 8 * 3600e3).toISOString(),
      baseWeightKg: Number(b.baseWeightKg) || 18.5,
      thresholds: { ...defaultThresholds(b.foodType), ...(b.thresholds || {}) },
      status: 'CREATED',
      createdAt: now, createdBy: req.user.email, updatedAt: now
    };
    await store.putShipment(item);
    await store.putEvent({ shipmentId: item.shipmentId, type: 'SHIPMENT_CREATED', timestamp: now, detail: `Created by ${req.user.email}` });
    res.status(201).json({ shipment: item });
  } catch (err) { next(err); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const s = await store.getShipment(req.params.id, { fresh: true });
    if (!s || !visibleTo(req.user, s)) return res.status(404).json({ error: 'Shipment not found' });
    const l = live.get(s.shipmentId);
    let latest = l?.latest || null;
    if (!latest) latest = await store.latestTelemetry(s.shipmentId); // rebuild after restart
    res.json({ shipment: s, latest, prediction: l?.prediction || null, control: l?.control || null });
  } catch (err) { next(err); }
});

router.patch('/:id/status', requireRole('admin', 'transporter'), async (req, res, next) => {
  try {
    const { status } = req.body || {};
    if (!STATUSES.includes(status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
    const s = await store.getShipment(req.params.id, { fresh: true });
    if (!s || !visibleTo(req.user, s)) return res.status(404).json({ error: 'Shipment not found' });
    const extra = status === 'DELIVERED' ? { actualArrival: new Date().toISOString() } : {};
    await store.updateShipmentStatus(s.shipmentId, status, extra);
    await store.putEvent({ shipmentId: s.shipmentId, type: 'STATUS_CHANGE', timestamp: new Date().toISOString(), detail: `${s.status} -> ${status} by ${req.user.email}` });
    res.json({ ok: true, status });
  } catch (err) { next(err); }
});

router.patch('/:id/thresholds', requireRole('admin'), async (req, res, next) => {
  try {
    const s = await store.getShipment(req.params.id, { fresh: true });
    if (!s) return res.status(404).json({ error: 'Shipment not found' });
    const thresholds = { ...s.thresholds, ...(req.body?.thresholds || {}) };
    await store.putShipment({ ...s, thresholds, updatedAt: new Date().toISOString() });
    res.json({ ok: true, thresholds });
  } catch (err) { next(err); }
});

router.get('/:id/telemetry', async (req, res, next) => {
  try {
    const s = await store.getShipment(req.params.id);
    if (!s || !visibleTo(req.user, s)) return res.status(404).json({ error: 'Shipment not found' });
    const items = await store.queryTelemetry(req.params.id, {
      limit: parseInt(req.query.limit || '300', 10),
      since: req.query.since
    });
    res.json({ telemetry: items });
  } catch (err) { next(err); }
});

router.get('/:id/predictions', async (req, res, next) => {
  try {
    const items = await store.queryPredictions(req.params.id, parseInt(req.query.limit || '100', 10));
    res.json({ predictions: items });
  } catch (err) { next(err); }
});

router.get('/:id/alerts', async (req, res, next) => {
  try {
    const items = await store.listAlerts({ shipmentId: req.params.id });
    res.json({ alerts: items });
  } catch (err) { next(err); }
});

router.get('/:id/events', async (req, res, next) => {
  try {
    const items = await store.listEvents({ shipmentId: req.params.id });
    res.json({ events: items });
  } catch (err) { next(err); }
});

module.exports = router;
