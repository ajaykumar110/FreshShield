/**
 * FreshShield device simulator.
 * Plays the role of the ESP32 crates: publishes telemetry JSON to AWS IoT
 * Core on freshshield/telemetry/{shipmentId} every INTERVAL seconds, in the
 * exact format of the project dataset, plus the ethylene (MQ) sensor value.
 *
 * It deliberately injects realistic anomaly episodes (heat spells, shocks,
 * crate openings, weight drops, ethylene build-up) so the alert engine and
 * ML model have something to detect.
 *
 * GPS is NOT sent — the backend simulates the route, exactly as it would when
 * the physical kit (which has no GPS module) is used.
 *
 * Modes:
 *   node simulator.js          -> MQTT to AWS IoT Core (certs required)
 *   node simulator.js --http   -> POST to backend /api/ingest (no certs needed)
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const axios = require('axios');

const HTTP_MODE = process.argv.includes('--http');
const INTERVAL = (parseInt(process.env.INTERVAL || '10', 10)) * 1000;
const shipments = JSON.parse(fs.readFileSync(path.join(__dirname, 'shipments.json'), 'utf8'));

// ---------- per-crate simulation state ----------
const crates = [];
for (const s of shipments) {
  for (const crateId of s.crateIds) {
    crates.push({
      shipment: s, crateId,
      temp: 8 + Math.random(), hum: 83 + Math.random() * 3,
      weight: 18.5, ethylene: 0.8 + Math.random() * 0.6,
      episode: null, episodeTicks: 0
    });
  }
}

const EPISODES = ['HEAT', 'SHOCK', 'OPEN', 'WEIGHT', 'ETHYLENE'];

function maybeStartEpisode(c) {
  if (c.episode || Math.random() > 0.06) return; // ~6% chance per tick
  c.episode = EPISODES[Math.floor(Math.random() * EPISODES.length)];
  c.episodeTicks = c.episode === 'OPEN' ? 1 : 3 + Math.floor(Math.random() * 4);
}

function nextReading(c) {
  maybeStartEpisode(c);
  const r = (a, b) => a + Math.random() * (b - a);
  const round = (v, d = 2) => +v.toFixed(d);

  // Baseline drift back toward reefer set point
  c.temp += (8 - c.temp) * 0.15 + r(-0.3, 0.3);
  c.hum += (84 - c.hum) * 0.1 + r(-1.5, 1.5);
  c.ethylene += (0.9 - c.ethylene) * 0.08 + r(-0.08, 0.08);

  let vibration = r(0.02, 0.09);
  let shock = r(0.2, 1.1);
  let weight = c.weight + r(-0.06, 0.06);
  let crateStatus = 'CLOSED';

  switch (c.episode) {
    case 'HEAT': c.temp = r(11.5, 14.5); break;                       // cooling failure
    case 'SHOCK': vibration = r(0.24, 0.35); shock = r(2.5, 4.5); break; // pothole / drop
    case 'OPEN': crateStatus = 'OPEN'; break;                          // lid opened
    case 'WEIGHT': weight = c.weight - r(1.4, 2.0); break;             // pilferage
    case 'ETHYLENE': c.ethylene = Math.min(c.ethylene + r(1.5, 3), 18); break; // ripening runaway
  }
  if (c.episode && --c.episodeTicks <= 0) c.episode = null;

  c.ethylene = Math.max(0.1, c.ethylene);
  return {
    shipmentId: c.shipment.shipmentId,
    crateId: c.crateId,
    deviceId: c.shipment.deviceId,
    foodType: c.shipment.foodType,
    timestamp: new Date().toISOString(),
    temperature: round(Math.max(2, Math.min(c.temp, 40)), 1),
    humidity: round(Math.max(40, Math.min(c.hum, 98)), 1),
    vibration: round(vibration, 3),
    shockMagnitude: round(shock, 2),
    weight: round(weight, 2),
    ethylene: round(c.ethylene, 2),
    crateStatus,
    simulatedFields: ['weight', 'ethylene'] // honest labelling: no HX711/MQ on the kit
  };
}

// ---------- transports ----------
let publish;

if (HTTP_MODE) {
  const url = `${process.env.BACKEND_URL || 'http://localhost:5000'}/api/ingest`;
  const key = process.env.INGEST_API_KEY || 'change-this-ingest-key';
  publish = async (reading) => {
    try {
      await axios.post(url, reading, { headers: { 'x-api-key': key }, timeout: 5000 });
      console.log(`[http] ${reading.shipmentId}/${reading.crateId} t=${reading.temperature}°C eth=${reading.ethylene}ppm ${reading.crateStatus}`);
    } catch (e) {
      console.error(`[http] publish failed: ${e.response?.data?.error || e.message}`);
    }
  };
  console.log(`HTTP mode -> ${url}`);
  start();
} else {
  const mqtt = require('mqtt');
  const endpoint = process.env.IOT_ENDPOINT;
  if (!endpoint) {
    console.error('IOT_ENDPOINT not set. Copy .env.example to .env and fill it, or run with --http.');
    process.exit(1);
  }
  const read = (p) => fs.readFileSync(path.resolve(__dirname, p));
  const client = mqtt.connect({
    host: endpoint, port: 8883, protocol: 'mqtts',
    clientId: `freshshield-sim-${Math.random().toString(16).slice(2, 8)}`,
    cert: read(process.env.IOT_CERT || './certs/device.pem.crt'),
    key: read(process.env.IOT_KEY || './certs/device.private.key'),
    ca: read(process.env.IOT_CA || './certs/AmazonRootCA1.pem'),
    reconnectPeriod: 5000
  });
  const topicFor = (shipmentId) =>
    (process.env.IOT_TOPIC || 'freshshield/telemetry/{shipmentId}').replace('{shipmentId}', shipmentId);
  publish = (reading) => new Promise((resolve) => {
    client.publish(topicFor(reading.shipmentId), JSON.stringify(reading), { qos: 1 }, (err) => {
      if (err) console.error(`[mqtt] publish failed: ${err.message}`);
      else console.log(`[mqtt] ${topicFor(reading.shipmentId)} ${reading.crateId} t=${reading.temperature}°C eth=${reading.ethylene}ppm ${reading.crateStatus}`);
      resolve();
    });
  });
  client.on('connect', () => { console.log(`[mqtt] connected to ${endpoint}`); start(); });
  client.on('error', (e) => console.error('[mqtt] error:', e.message));
}

let started = false;
function start() {
  if (started) return;
  started = true;
  console.log(`Simulating ${crates.length} crates across ${shipments.length} shipments, every ${INTERVAL / 1000}s`);
  // Round-robin: one crate per shipment per tick (mirrors the sample dataset cadence)
  let i = 0;
  setInterval(async () => {
    const c = crates[i % crates.length];
    i++;
    await publish(nextReading(c));
  }, Math.max(INTERVAL / crates.length, 1000));
}
