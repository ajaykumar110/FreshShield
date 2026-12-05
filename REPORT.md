# FreshShield — Project Report

**Date:** 10 November 2026
**Project:** FreshShield — IoT-based fresh produce transport monitoring (hardware kit + cloud dashboard, sold B2B to fruit transportation companies)

---

## 1. What FreshShield is

FreshShield is a product consisting of:

1. **A sensor kit** (ESP32 with DHT11 temperature/humidity, ADXL345 accelerometer for shock/vibration, KY-025 crate-lid switch, MQ-3 as ethylene proxy, optional HX711 weight and GPS) mounted in a truck/crate.
2. **A cloud platform** — AWS IoT Core ingestion, a Node.js backend with a rule engine and alerting, a Python machine-learning risk model, DynamoDB storage, and a live React dashboard.

It is sold to fruit transportation companies. Their **fleet manager** gets the admin account, their **drivers** get transporter accounts, and their **clients** (shops receiving the produce) get read-only retailer accounts as a value-added selling point (tamper-proof delivery tracking, fewer disputes).

---

## 2. Current live deployment (production)

| Item | Value |
|---|---|
| Dashboard URL | http://<your-ec2-ip> |
| Admin login | admin@freshshield.com / admin123 *(change this)* |
| AWS account | <aws-account-id>, region ap-south-1 (Mumbai) |
| EC2 | t3.small, Ubuntu 24.04, nginx + 2 systemd services (auto-restart) |
| IoT MQTT endpoint | YOUR-IOT-ENDPOINT-ats.iot.ap-south-1.amazonaws.com : 8883 (TLS, X.509 certs) |
| IoT topic | `freshshield/telemetry/<shipmentId>` (backend subscribes to `freshshield/telemetry/#`) |
| DynamoDB tables | FreshShield-{Users, Shipments, Devices, Telemetry, Predictions, Alerts, Events} — pay-per-request |
| SSH | `ssh -i deploy\freshshield-key.pem ubuntu@<your-ec2-ip>` |
| Redeploy command | `powershell -File deploy\deploy.ps1 -Region ap-south-1` (idempotent; also the update command) |

**A legacy deployment in Sydney (http://<old-ec2-ip>, AWS account <aws-account-id>) is still running and billing (~US$15/month).** That account is locked by an organization policy to ap-southeast-2 only. Its keys/certs are backed up in `deploy/backup-sydney/`. Decide whether to tear it down.

### End-to-end verification performed
A reading published to the IoT topic was confirmed to: arrive via the topic subscription → pass rule checks → receive an ML risk score → be stored in DynamoDB (Telemetry + Predictions) → appear on the dashboard live → auto-flip the shipment from CREATED to IN_TRANSIT. Alert generation (HIGH_TEMPERATURE, SHOCK_DETECTED, CRATE_OPENED, WEIGHT_DEVIATION, HIGH_RISK_PREDICTION) and crate-security event logging were all exercised with test data, including a 100-reading recorded dataset replayed across 5 shipments / 10 crates / 10 fruit types.

---

## 3. Work completed in this engagement

### 3.1 Local development environment
- Added a **local JSON database** (`backend/src/aws/localdb.js`) that mimics the DynamoDB client, so the whole stack runs on a laptop with zero AWS setup (`USE_LOCAL_DB=1` in `backend/.env`). Auto-seeds demo users, devices and shipments on first run.
- Created the missing `backend/scripts/createTables.js` and `seed.js`.
- Fixed a Windows Application Control block on Vite's native Rollup binary by overriding `rollup` with `@rollup/wasm-node` in `frontend/package.json`.
- Created the three missing frontend pages (`Analytics`, `Security`, `Users`) that App.jsx imported — the frontend could not start without them.

### 3.2 Dashboard redesign
- **Light theme** derived from the FreshShield logo (leaf green #23a63f + shield blue #1f58c3); logo added to sidebar, login page and favicon.
- **Fleet spoilage-risk hero**: animated circular gauge (0–100, color-coded) + ranked list of riskiest trucks.
- **Journey cards**: each shipment drawn as a route line with the truck emoji at its live GPS progress, highway waypoint dots (e.g. Hyderabad → Choutuppal → Suryapet → Kodad → Nandigama → Vijayawada) and a plain-language location pill ("Near Suryapet").
- **Live crate conditions table** — one row **per crate** (no averages): temperature, humidity, ethylene, shock, vibration, weight, crate OPEN/CLOSED, condition, last updated. Scales to any number of crates/shipments; crates without data show "awaiting telemetry".
- **Interactive education built in**: hover tooltips on every stat tile, sidebar item and badge; a click-to-learn sensor guide (8 chips: what each sensor is, why it matters, when it alerts); a collapsible "How FreshShield works" panel with the 5-step pipeline and the three role cards.
- One-click demo credentials on the login page.

### 3.3 Machine-learning service
- Trained and deployed the **risk model** (`ml-service/`): RandomForest trained on 30,000 synthetic readings generated from the physics of fruit spoilage using the same per-fruit thresholds as the rule engine. Classifies each reading into NORMAL / ENVIRONMENTAL_STRESS / MECHANICAL_STRESS / SECURITY_EVENT / HIGH_RISK and blends class probabilities into a 0–100 risk score with contributing factors and recommendations. Deviation-based features mean one model serves every fruit type.
- FastAPI service on port 8000; backend calls it per reading and tolerates its absence.

### 3.4 AWS deployment automation
- Built a one-command deployment kit (`deploy/`): `deploy.ps1` creates DynamoDB tables, IoT Core thing + X.509 certs + least-privilege policy, launches and provisions EC2 (nginx, Node, Python, systemd), builds and uploads the app, seeds the admin, and verifies health. Re-running it redeploys updates.
- Deployed first to Sydney (forced by the first account's region lock), then to Mumbai on the second account.

### 3.5 Test & demo tooling (`device-simulator/`)
- `run-demo.js` — 2-minute scripted story (healthy → cooling failure → shock → crate tamper → recovery), Node, publishes to IoT topic every 3 s.
- `data.py` — Python device publisher (paho-mqtt): single readings, streams, `--temp` to force alerts, `--open` for tamper events.
- `replay.py` — replays any recorded JSON dataset to the topic at a chosen gap (used with `sample-data.json`, 100 readings).
- `deploy/test-publish.js` — one-shot Node publisher.

### 3.6 Notable issues found and fixed
| Issue | Fix |
|---|---|
| Windows Application Control blocked Rollup's native .node module | `@rollup/wasm-node` override |
| First AWS account region-locked by an Organization SCP (only ap-southeast-2 allowed) | probed regions, deployed to the allowed one; later moved to an unrestricted account for Mumbai |
| `dotenv` treats unquoted `#` as a comment — IoT topic `freshshield/telemetry/#` was truncated, breaking the subscription | quote the value: `IOT_TOPIC="freshshield/telemetry/#"` (fixed in deploy.ps1 and on the server) |
| Backend tracked only one latest reading per shipment | per-crate live state (`liveState.js`) + per-crate rows in `/api/overview` |

---

## 4. Security & housekeeping (action items)

1. **Change the admin password** (Users page) — the default is in this report.
2. **Rotate both AWS access keys** — they were shared in chat. Create new keys in IAM, then update `aws configure` locally and the server's `/opt/freshshield/backend/.env` before deactivating the old ones.
3. **Decide on the Sydney deployment** — still billing in the other account.
4. The zip produced alongside this report **excludes all secrets** (certs, SSH key, .env files). Keep `deploy/certs/` and `deploy/freshshield-key.pem` private and backed up — the SSH key cannot be re-downloaded from AWS.
5. Each real ESP32 should get its own IoT certificate (same policy) rather than sharing the backend's.

## 5. Approximate monthly cost (per deployment)

- EC2 t3.small: ~US$15 (t3.micro is free-tier year 1)
- DynamoDB (pay-per-request) and IoT Core: near-zero at demo volume
- Mumbai + Sydney both running ≈ double until Sydney is torn down.

---

*Report written by Claude (AI assistant) summarizing work performed with the project owner on 10 November 2026.*
