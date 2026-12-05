<p align="center">
  <img src="frontend/public/logo.png" alt="FreshShield logo" width="220">
</p>

<h1 align="center">FreshShield</h1>
<p align="center"><b>Intelligent Fresh Produce Transit and Quality Retention System</b><br>
Smart Monitoring · Intelligent Cooling · Safer Fruit Transportation</p>

---

FreshShield is an IoT sensor kit plus a cloud platform for fruit transportation companies. A
sensor box in each truck reports temperature, humidity, shock, vibration, weight, ethylene gas and
crate-lid status every few seconds. The cloud checks every reading against the limits for that
fruit, scores the risk of spoilage with a machine-learning model, alerts the right people, and
**automatically sends the truck a new temperature setpoint** when the cargo is too warm or too cold.

## How it works

```
 ESP32 sensor box ──MQTT/TLS──▶ AWS IoT Core ──▶ Backend (Node.js, EC2)
 (per truck / crate)            topic:              ├─ validate & normalise reading
                                freshshield/        ├─ rules engine (per-fruit limits)
        ▲                       telemetry/<id>      ├─ ML risk model (FastAPI) ─ score 0–100
        │                                           ├─ auto temperature control
        │                                           ├─ store ─▶ Amazon DynamoDB
        │                                           └─ push ──▶ live dashboard (Socket.IO)
        │
        └──── command: SET_TEMPERATURE ◀── freshshield/command/<id> ◀── backend
```

1. **Sense:** the device reads all sensors and publishes JSON to `freshshield/telemetry/<shipmentId>`.
2. **Check:** the backend compares the reading with the fruit's safe range (mango 8–13 °C, banana 12–15 °C, …).
3. **Predict:** the ML model scores the *combination* of readings for spoilage risk (0–100).
4. **Act:** alerts with recommended fixes go to the manager, driver and client. For temperature problems, the
   backend publishes a setpoint (the middle of that fruit's safe range) back to the truck.
5. **Show:** every reading, score, alert and command appears live on the dashboard and is stored in DynamoDB.

## Features

| | |
|---|---|
| 🌡️ **Per-fruit thresholds** | 10 produce profiles (mango, banana, apple, grapes, orange, strawberry, avocado, papaya, kiwi, pear) |
| 🤖 **Spoilage-risk model** | RandomForest classifier; classes NORMAL / ENVIRONMENTAL_STRESS / MECHANICAL_STRESS / SECURITY_EVENT / HIGH_RISK |
| ❄️ **Automatic temperature control** | cloud → device `SET_TEMPERATURE` command, fruit-specific setpoint, never chills sensitive produce |
| 📦 **Per-crate live view** | each crate shows its own temperature, humidity, ethylene, shock, vibration, weight and lid status (no averages) |
| 🔐 **Crate security** | lid open/close events logged with time and place; weight drop flags possible theft |
| 📡 **Missing-device watchdog** | an alert if an in-transit truck goes silent for 90 s |
| 🗺️ **Live tracking** | journey cards with highway waypoints ("Near Suryapet") and a live fleet map |
| 👥 **Three roles** | admin (fleet manager), transporter (driver), retailer (receiving client, read-only) |

## Tech stack

- **Backend:** Node.js, Express, Socket.IO, MQTT (AWS IoT Core), AWS SDK v3 (DynamoDB)
- **Frontend:** React 18, Vite, Recharts, React-Leaflet
- **ML service:** Python, FastAPI, scikit-learn, pandas
- **Cloud:** AWS EC2 (nginx + systemd), AWS IoT Core (X.509 certificates), Amazon DynamoDB
- **Device:** ESP32 (DHT11, ADXL345, KY-025 lid switch, MQ-3 ethylene proxy, HX711 load cell, GPS)

## Repository layout

```
backend/            Node.js API, IoT subscriber, rules, alerts, auto-control, Socket.IO
  src/aws/          DynamoDB client (+ local JSON fallback) and IoT MQTT subscriber
  src/services/     ingest pipeline, rules, ML client, control, live state, store
  src/routes/       auth, shipments, overview, fleet, alerts, analytics, users, devices
frontend/           React dashboard
ml-service/         FastAPI risk model, training script, trained model.joblib
device-simulator/   fake devices: data.py, run-demo.js (two-way), replay.py + sample data
deploy/             one-command AWS deployment (deploy.ps1), nginx/systemd configs, IoT policy
video-tools/        scripts that render the explainer videos
REPORT.md           project report
HOW_IT_WORKS.md     plain-language guide to the system
```

## Run it locally (no AWS needed)

Requirements: Node.js 20+, Python 3.11.

```bash
# 1. ML service (optional — the backend works without it, just without risk scores)
cd ml-service
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt      # macOS/Linux: .venv/bin/pip
.venv\Scripts\python train_model.py                 # creates model.joblib (already included)
.venv\Scripts\python -m uvicorn app:app --port 8000

# 2. Backend — uses a local JSON database when USE_LOCAL_DB=1
cd backend
copy .env.example .env        # then set USE_LOCAL_DB=1 in .env
npm install
node src/server.js            # http://localhost:5000

# 3. Frontend
cd frontend
npm install
npm run dev                   # http://localhost:5173
```

Log in with the seeded demo account `admin@freshshield.com` / `admin123`. Also seeded:
`transporter@freshshield.com` / `transport123` and `retailer@freshshield.com` / `retail123`.

Send a test reading to the local backend:

```bash
curl -X POST http://localhost:5000/api/ingest \
  -H "x-api-key: freshshield-dev-key" -H "Content-Type: application/json" \
  -d '{"shipmentId":"SHIP-1001","crateId":"CRATE-A1","temperature":15.5,"humidity":85,"vibration":0.1,"shockMagnitude":0.3,"crateStatus":"CLOSED"}'
```

## Deploy to AWS

```powershell
aws configure                                    # IAM user with DynamoDB, IoT, EC2 and SSM read access
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1 -Region ap-south-1
```

The script creates the DynamoDB tables, the IoT thing, certificates and policy, and an EC2 server.
It then builds and uploads the app, starts everything as auto-restarting services, and prints the
live URL and MQTT endpoint. Re-run the same command to deploy updates. See [deploy/README.md](deploy/README.md).

## Device message format

Publish to `freshshield/telemetry/<shipmentId>` (MQTT over TLS, port 8883, X.509 certificate):

```json
{
  "shipmentId": "SHIP-1001", "crateId": "CRATE-A1", "deviceId": "ESP32-001",
  "temperature": 11.5, "humidity": 85, "vibration": 0.1, "shockMagnitude": 0.3,
  "ethylene": 2.0, "weight": 18.5, "crateStatus": "CLOSED"
}
```

- Required: `shipmentId`, `crateId`, `temperature`, `humidity`, `vibration` and `shockMagnitude`. The shipment must exist on the dashboard.
- Optional: `ethylene`, `weight`, `latitude` and `longitude`. If they're missing, the backend simulates them and marks them as simulated.
- Tolerated: `crateStatus` in any letter case, and numbers sent as strings.

Devices receive control commands on `freshshield/command/<shipmentId>`:

```json
{ "action": "SET_TEMPERATURE", "setpoint": 10.5, "foodType": "Mango",
  "reason": "HIGH_TEMPERATURE", "measured": 15.2, "safeRange": [8, 13] }
```

## Demo tools

```bash
node device-simulator/run-demo.js                      # 2-min story: healthy → cooling failure → auto-cooling → shock → tamper
python device-simulator/data.py --temp 16.5            # one reading (needs: pip install paho-mqtt)
python device-simulator/replay.py --gap 5              # replay sample-data.json (100 readings, 5 shipments)
```

The simulators publish to AWS IoT Core with the certificates in `deploy/certs/`. Those are created by
`deploy.ps1` and are not stored in this repository.

## Security notes

- Certificates, SSH keys, `.env` files and AWS credentials are excluded by `.gitignore` and must never be committed.
- Change the seeded demo passwords before giving anyone access to a deployed system.
- Give each real device its own IoT certificate, attached to the same least-privilege policy (`deploy/iot-policy.json`).
