# How FreshShield Works

A plain-language guide to the system, for anyone new to the project.

---

## 1. The problem it solves

Fruit spoils in transit — heat, humidity swings, rough roads, theft, and ripening gas (ethylene) all destroy cargo value, and nobody finds out until the truck doors open at the destination. FreshShield puts a sensor box in the truck and tells everyone — the transport company's manager, the driver, and the receiving shop — what is happening **while it is happening**, and predicts spoilage **before** it is visible.

## 2. The journey of one sensor reading

```
ESP32 sensor box (in the truck, one per crate group)
   │  reads every few seconds: temperature, humidity, vibration,
   │  shock, ethylene, weight, crate open/closed, (GPS)
   ▼  publishes JSON over MQTT/TLS (X.509 certificate)
AWS IoT Core  —  topic: freshshield/telemetry/<shipmentId>
   ▼  the backend holds a standing subscription to freshshield/telemetry/#
Node.js backend (EC2)
   ├─ 1. VALIDATE   — sane ranges, known shipment
   ├─ 2. FILL       — simulates GPS position / ethylene / weight when the
   │                  kit lacks that sensor (marked as simulated)
   ├─ 3. RULES      — compares against the fruit's thresholds
   │                  (e.g. mango 8–13 °C) → status + alerts
   ├─ 4. ML PREDICT — calls the FastAPI model → risk score 0–100,
   │                  class, contributing factors, recommendations
   ├─ 5. STORE      — DynamoDB: Telemetry, Predictions, Alerts, Events
   └─ 6. BROADCAST  — Socket.IO pushes the reading/alert to every open
                      dashboard instantly (no refresh)
React dashboard (served by nginx)
```

A reading that crosses a limit raises an **alert with a recommended action** ("check the refrigeration unit"); a crate opened mid-journey is logged as a tamper event in **Crate Security**; the first reading of a shipment auto-moves it CREATED → IN_TRANSIT; 90 seconds of silence on an active trip raises MISSING_TELEMETRY.

## 3. The sensors (and the alerts they drive)

| Sensor | Why it matters | Alert |
|---|---|---|
| 🌡️ Temperature | #1 spoilage factor; each fruit has a safe band | HIGH/LOW_TEMPERATURE, TEMPERATURE_RECOVERY |
| 💧 Humidity | too dry = shrivel, too damp = mold | HIGH/LOW_HUMIDITY |
| 📳 Vibration | hours of shaking bruises soft fruit | HIGH_VIBRATION |
| 💥 Shock | one hard jolt splits fruit internally | SHOCK_DETECTED |
| ⚖️ Weight | sudden drop = theft; slow drop = drying out | WEIGHT_DEVIATION |
| 🍃 Ethylene | ripening gas; rising = spoiling soon | HIGH_ETHYLENE, RIPENING_RISK |
| 🔓 Crate lid | opened mid-journey = tampering/pilferage | CRATE_OPENED (+ audit event) |
| 🤖 AI model | reads all of the above **together** | HIGH_RISK_PREDICTION at score ≥ 70 |

Thresholds are per fruit (10 profiles: Mango, Banana, Apple, Grapes, Orange, Strawberry, Avocado, Papaya, Kiwi, Pear) and are copied onto each shipment, where the admin can tune them.

## 4. The machine-learning model

- **What it does:** every reading gets a spoilage-risk score 0–100 and a class: NORMAL, ENVIRONMENTAL_STRESS, MECHANICAL_STRESS, SECURITY_EVENT, or HIGH_RISK.
- **Why it adds value over rules:** rules catch one limit being crossed; the model scores the *combination* (warm + rising ethylene + vibration together is far worse than any one alone), which is how real spoilage happens.
- **How it was trained:** RandomForest on 30,000 synthetic readings generated from the physics of each class relative to the fruit thresholds. Features are deviation-based ("how far outside the safe window"), so one model serves every fruit and new fruits need no retraining.
- **Where it runs:** FastAPI service on port 8000 (`ml-service/app.py`); the backend calls it per reading and works fine (without scores) if it is down.

## 5. The three roles

| | 🛡️ Admin (fleet manager) | 🚚 Transporter (driver) | 🏪 Retailer (receiving client) |
|---|---|---|---|
| Sees | everything | only trips assigned to them | only their incoming deliveries |
| Can | create shipments, manage users & devices, tune thresholds, acknowledge alerts | update trip status (e.g. DELIVERED), act on alerts | watch only (proof, not control) |
| Demo login | admin@freshshield.com / admin123 | transporter@freshshield.com / transport123 | retailer@freshshield.com / retail123 |

Visibility is driven by the transporter/retailer **emails stored on each shipment** when the admin creates it.

## 6. The dashboard pages

- **Overview** — fleet risk gauge, clickable stat tiles, per-crate live table, journey cards with waypoints ("Near Suryapet"), sensor learning guide, how-it-works panel.
- **Shipments** — list + admin's create form; detail page has charts, map, alerts, events.
- **Live Fleet** — map with live truck positions.
- **Alerts** — every alert with severity, value and recommended action; acknowledge workflow.
- **Analytics** — sensor trend charts, AI risk history, alert frequency, fruit performance.
- **Crate Security** — tamper trail: every crate open/close with time and shipment.
- **Users** — admin-only account management.

## 7. How to run and test

### Against the live AWS system (nothing to start — it is always on)
```bash
# one reading (Python; use any python with: pip install paho-mqtt)
ml-service\.venv\Scripts\python.exe device-simulator\data.py
# force a heat alert / a tamper event
ml-service\.venv\Scripts\python.exe device-simulator\data.py --temp 16.5
ml-service\.venv\Scripts\python.exe device-simulator\data.py --open
# 2-minute scripted story (Node)
node device-simulator\run-demo.js
# replay a recorded dataset at 5-second gaps
ml-service\.venv\Scripts\python.exe device-simulator\replay.py --gap 5
```
Watch http://<your-ec2-ip> while any of these run.

Device payload (publish to `freshshield/telemetry/<shipmentId>`, MQTT/TLS :8883 with certs):
```json
{"shipmentId":"SHIP-1001","crateId":"CRATE-A1","deviceId":"ESP32-001",
 "temperature":11.5,"humidity":85,"vibration":0.1,"shockMagnitude":0.3,
 "crateStatus":"CLOSED"}
```
(ethylene/weight/GPS optional — simulated server-side if missing; the shipmentId must exist on the dashboard.)

### Fully local (no AWS)
```bash
cd backend   && npm install && node src/server.js      # uses local JSON DB (USE_LOCAL_DB=1)
cd frontend  && npm install && npm run dev             # http://localhost:5173
cd ml-service && .venv\Scripts\python -m uvicorn app:app --port 8000   # optional
# feed data without MQTT:
POST http://localhost:5000/api/ingest  (header x-api-key: freshshield-dev-key)
```

### Redeploy / update AWS
```bash
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -Region ap-south-1
```

## 8. Project layout

```
backend/            Node.js API, IoT subscriber, rules, alerts, Socket.IO
  src/aws/          DynamoDB client + local JSON fallback, IoT MQTT subscriber
  src/services/     ingest pipeline, rules, ML client, live state, GPS sim, store
  src/routes/       auth, shipments, overview, fleet, alerts, analytics, users...
frontend/           React + Vite dashboard (light theme, live via Socket.IO)
ml-service/         FastAPI risk model + training script (model.joblib)
device-simulator/   run-demo.js, data.py, replay.py, sample-data.json
deploy/             one-command AWS deployment + server configs + certs (secret)
```
