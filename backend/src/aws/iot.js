/**
 * AWS IoT Core MQTT subscriber.
 * Connects with X.509 device certificates over TLS (port 8883) and subscribes
 * to the telemetry topic (default: freshshield/telemetry/#) — the same topic
 * the ESP32 / device simulator publishes to. Every message is handed to the
 * ingest pipeline.
 */
const fs = require('fs');
const path = require('path');
const mqtt = require('mqtt');
const config = require('../config');
const { processTelemetry } = require('../services/ingest');
const control = require('../services/control');

function startIotSubscriber() {
  const { endpoint, topic, clientId, certPath, keyPath, caPath } = config.iot;
  if (!endpoint) {
    console.warn('[iot] IOT_ENDPOINT not set — IoT Core subscriber disabled. ' +
      'Telemetry can still be ingested via POST /api/ingest.');
    return null;
  }
  const resolve = (p) => path.resolve(process.cwd(), p);
  for (const p of [certPath, keyPath, caPath]) {
    if (!fs.existsSync(resolve(p))) {
      console.error(`[iot] certificate file not found: ${resolve(p)} — subscriber disabled.`);
      return null;
    }
  }

  const client = mqtt.connect({
    host: endpoint,
    port: 8883,
    protocol: 'mqtts',
    clientId: `${clientId}-${Math.random().toString(16).slice(2, 8)}`,
    cert: fs.readFileSync(resolve(certPath)),
    key: fs.readFileSync(resolve(keyPath)),
    ca: fs.readFileSync(resolve(caPath)),
    reconnectPeriod: 5000,
    keepalive: 60
  });

  client.on('connect', () => {
    console.log(`[iot] connected to ${endpoint}`);
    client.subscribe(topic, { qos: 1 }, (err) => {
      if (err) console.error('[iot] subscribe failed:', err.message);
      else console.log(`[iot] subscribed to ${topic}`);
    });
    // Cloud -> device direction: commands go out on <prefix>/<shipmentId>.
    control.setPublisher((shipmentId, command) => new Promise((resolve, reject) => {
      client.publish(`${config.iot.commandPrefix}/${shipmentId}`, JSON.stringify(command), { qos: 1 },
        (err) => (err ? reject(err) : resolve()));
    }));
    console.log(`[iot] command channel ready: ${config.iot.commandPrefix}/<shipmentId>`);
  });
  client.on('offline', () => control.setPublisher(null));

  client.on('message', async (msgTopic, payload) => {
    try {
      const data = JSON.parse(payload.toString());
      await processTelemetry(data, `iot:${msgTopic}`);
    } catch (err) {
      console.error(`[iot] failed to process message on ${msgTopic}:`, err.message);
    }
  });

  client.on('error', (err) => console.error('[iot] mqtt error:', err.message));
  client.on('reconnect', () => console.log('[iot] reconnecting...'));
  return client;
}

module.exports = { startIotSubscriber };
