/**
 * FreshShield 2-minute live demo — a simulated truck that talks BOTH ways.
 *
 *   device -> cloud : publishes a reading every 3 s to
 *                     freshshield/telemetry/<shipmentId>
 *   cloud -> device : listens on freshshield/command/<shipmentId> and,
 *                     when the backend sends SET_TEMPERATURE, drives its
 *                     (simulated) cooling unit to that setpoint.
 *
 * Story:
 *   0:00-0:30  healthy transport (mango ~11.5 °C)
 *   0:30-      cooling failure: temperature climbs...
 *              ...until the cloud notices the limit (13 °C) is crossed and
 *              sends a mango setpoint (10.5 °C) — the truck cools back down
 *   1:06-1:10  pothole hit         -> SHOCK_DETECTED
 *   1:12-1:16  crate opened/closed -> CRATE_OPENED + security event
 *   to 2:00    steady at the setpoint
 *
 * Usage (project root):
 *   node device-simulator\run-demo.js
 *   node device-simulator\run-demo.js <endpoint> <shipmentId> <seconds>
 */
const fs = require('fs');
const path = require('path');
const mqtt = require(path.join(__dirname, '..', 'backend', 'node_modules', 'mqtt'));

const endpoint = process.argv[2] || 'YOUR-IOT-ENDPOINT-ats.iot.ap-south-1.amazonaws.com';
const shipmentId = process.argv[3] || 'SHIP-1001';
const durationSec = parseInt(process.argv[4] || '120', 10);
const INTERVAL_MS = 3000;
const certDir = path.join(__dirname, '..', 'deploy', 'certs');
const telemetryTopic = `freshshield/telemetry/${shipmentId}`;
const commandTopic = `freshshield/command/${shipmentId}`;

const client = mqtt.connect({
  host: endpoint, port: 8883, protocol: 'mqtts',
  clientId: `freshshield-demo-${Math.random().toString(16).slice(2, 8)}`,
  cert: fs.readFileSync(path.join(certDir, 'backend.pem.crt')),
  key: fs.readFileSync(path.join(certDir, 'backend.private.key')),
  ca: fs.readFileSync(path.join(certDir, 'AmazonRootCA1.pem')),
  reconnectPeriod: 2000
});

const jitter = (v, j) => +(v + (Math.random() - 0.5) * j).toFixed(2);

// ---- simulated truck state ----
let temp = 11.5;          // crate air temperature
let ethylene = 2.0;
let coolingFailed = false;
let setpoint = null;      // last setpoint received from the cloud
let t = 0;                // seconds since start

function step() {
  const frac = t / durationSec;
  let phase;
  let shock = jitter(0.3, 0.2), vib = jitter(0.10, 0.04), crate = 'CLOSED';

  if (!coolingFailed && frac >= 0.25 && setpoint == null) coolingFailed = true;

  if (setpoint != null) {
    // cooling unit running at the cloud's setpoint: close the gap each tick
    temp += (setpoint - temp) * 0.3;
    phase = `❄️ auto-cooling -> ${setpoint}°C`;
  } else if (coolingFailed) {
    temp = Math.min(18.5, temp + 0.7);
    phase = '🔥 cooling failure';
  } else {
    temp += (11.5 - temp) * 0.5;
    phase = '✅ healthy';
  }

  // warm fruit breathes out more ethylene; cool fruit settles back
  ethylene = temp > 13 ? ethylene + 0.5 : ethylene + (2.0 - ethylene) * 0.15;

  if (frac >= 0.55 && frac < 0.59) { phase = '💥 pothole shock'; shock = jitter(6.5, 1.0); vib = jitter(0.45, 0.1); }
  else if (frac >= 0.60 && frac < 0.64) { phase = '🔓 crate OPENED'; crate = 'OPEN'; }
  else if (frac >= 0.64 && frac < 0.67) { phase = '🔒 crate closed'; }

  return {
    phase,
    payload: {
      shipmentId, crateId: 'CRATE-A1', deviceId: 'ESP32-001',
      temperature: jitter(temp, 0.2), humidity: jitter(85, 2),
      vibration: Math.max(0.01, vib), shockMagnitude: Math.max(0.05, shock),
      ethylene: +Math.max(0.1, ethylene).toFixed(2),
      crateStatus: crate, timestamp: new Date().toISOString()
    }
  };
}

client.on('message', (topic, buf) => {
  if (topic !== commandTopic) return;
  try {
    const cmd = JSON.parse(buf.toString());
    if (cmd.action === 'SET_TEMPERATURE' && typeof cmd.setpoint === 'number') {
      setpoint = cmd.setpoint;
      coolingFailed = false;
      console.log(`\n  ⬇ COMMAND FROM CLOUD: SET_TEMPERATURE ${cmd.setpoint}°C ` +
        `(${cmd.foodType}, measured ${cmd.measured}°C, reason ${cmd.reason})`);
      console.log(`  ✔ cooling unit switched to ${cmd.setpoint}°C\n`);
    }
  } catch (e) {
    console.error('bad command payload:', e.message);
  }
});

client.on('connect', () => {
  console.log(`connected to ${endpoint}`);
  client.subscribe(commandTopic, { qos: 1 }, (err) => {
    if (err) console.error('could not subscribe to commands:', err.message);
    else console.log(`listening for cloud commands on ${commandTopic}`);
  });
  console.log(`publishing to ${telemetryTopic} every ${INTERVAL_MS / 1000}s for ${durationSec}s`);
  console.log('open the dashboard now and watch Overview, Alerts and the shipment detail page\n');

  const timer = setInterval(() => {
    const { phase, payload } = step();
    client.publish(telemetryTopic, JSON.stringify(payload), { qos: 1 });
    const mm = Math.floor(t / 60);
    const ss = String(t % 60).padStart(2, '0');
    console.log(`[${mm}:${ss}] ${phase.padEnd(24)} temp=${payload.temperature}°C eth=${payload.ethylene}ppm ` +
      `shock=${payload.shockMagnitude}g crate=${payload.crateStatus}`);
    t += INTERVAL_MS / 1000;
    if (t >= durationSec) {
      clearInterval(timer);
      console.log('\ndemo finished — check Alerts, the ❄️ setpoint on the dashboard and the risk curve under Analytics.');
      setTimeout(() => client.end(), 1500);
    }
  }, INTERVAL_MS);
});
client.on('error', (e) => console.error('mqtt error:', e.message));
