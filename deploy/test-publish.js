/**
 * Publishes one test telemetry reading to the AWS IoT Core topic, acting
 * like an ESP32 device. The deployed backend (subscribed to
 * freshshield/telemetry/#) should pick it up, run rules + ML, store it in
 * DynamoDB and push it live to the dashboard.
 *
 * Run from the backend folder (it has the mqtt dependency):
 *   cd backend
 *   node ..\deploy\test-publish.js <IOT_ENDPOINT> [shipmentId] [temperature]
 */
const fs = require('fs');
const path = require('path');
const mqtt = require('mqtt');

const [endpoint, shipmentId = 'SHIP-1001', temp = '11.5'] = process.argv.slice(2);
if (!endpoint) {
  console.error('usage: node test-publish.js <iot-endpoint> [shipmentId] [temperature]');
  process.exit(1);
}
const certDir = path.resolve(__dirname, 'certs');

const client = mqtt.connect({
  host: endpoint, port: 8883, protocol: 'mqtts',
  clientId: `freshshield-testdevice-${Math.random().toString(16).slice(2, 8)}`,
  cert: fs.readFileSync(path.join(certDir, 'backend.pem.crt')),
  key: fs.readFileSync(path.join(certDir, 'backend.private.key')),
  ca: fs.readFileSync(path.join(certDir, 'AmazonRootCA1.pem')),
  reconnectPeriod: 0
});

const payload = {
  shipmentId, crateId: 'CRATE-A1', deviceId: 'ESP32-001',
  temperature: parseFloat(temp), humidity: 85.0,
  vibration: 0.1, shockMagnitude: 0.3, crateStatus: 'CLOSED',
  timestamp: new Date().toISOString()
};

client.on('connect', () => {
  const topic = `freshshield/telemetry/${shipmentId}`;
  client.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) => {
    if (err) { console.error('publish failed:', err.message); process.exit(1); }
    console.log(`published to ${topic}:`, payload);
    console.log('check the dashboard — the reading should appear live.');
    client.end();
  });
});
client.on('error', (e) => { console.error('mqtt error:', e.message); process.exit(1); });
