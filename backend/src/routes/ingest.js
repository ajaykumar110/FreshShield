/**
 * HTTP ingest fallback. The primary path is the IoT Core MQTT subscription;
 * this endpoint lets you test the full pipeline (or demo without certs) by
 * POSTing the same JSON payload. Protected by a shared API key, not JWT,
 * because devices are not users.
 */
const express = require('express');
const config = require('../config');
const { processTelemetry } = require('../services/ingest');

const router = express.Router();

router.post('/', async (req, res, next) => {
  try {
    if ((req.headers['x-api-key'] || '') !== config.ingestApiKey) {
      return res.status(401).json({ error: 'Invalid API key' });
    }
    const payloads = Array.isArray(req.body) ? req.body : [req.body];
    const results = [];
    for (const p of payloads) results.push(await processTelemetry(p, 'http'));
    const failed = results.filter((r) => !r.ok);
    res.status(failed.length === results.length ? 400 : 200).json({
      accepted: results.length - failed.length,
      rejected: failed.length,
      errors: failed.flatMap((r) => r.errors || [])
    });
  } catch (err) { next(err); }
});

module.exports = router;
