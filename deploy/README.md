# FreshShield — AWS deployment

One command deploys everything: DynamoDB tables, IoT Core (MQTT topic
subscription), and an EC2 server running the backend, the ML service and
the frontend behind nginx.

## Architecture on AWS

```
ESP32 / device ──MQTT──> AWS IoT Core topic: freshshield/telemetry/<shipmentId>
                              │ (X.509 cert subscription)
                              v
                 EC2 instance (Ubuntu, one box)
                 ├─ Node backend :5000  ── rules + alerts ──> DynamoDB (7 tables)
                 │        └── calls ML :8000 (FastAPI risk model)
                 ├─ nginx :80 ── serves frontend + proxies /api, /socket.io
                 └─ Socket.IO pushes every reading live to the browser
```

## 1. One-time setup (you)

1. Create an IAM user in your AWS account (Console → IAM → Users → Create):
   - Attach policies: `AmazonDynamoDBFullAccess`, `AWSIoTFullAccess`,
     `AmazonEC2FullAccess`, `AmazonSSMReadOnlyAccess`
   - Create an **access key** (CLI type) and copy the key ID + secret.
2. On this machine run:
   ```
   aws configure
   ```
   Paste the key ID, secret, region `ap-south-1`, output `json`.

## 2. Deploy

```
powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1
```

Options: `-Region ap-south-1` (default), `-InstanceType t3.small`
(default, ~$15/mo; `t3.micro` is free-tier but tight on RAM).

The script prints the live URL at the end: `http://<public-ip>`
Login: `admin@freshshield.com / admin123` — change it from the Users page.

Safe to re-run: existing tables/certs/instance are reused, code is
re-uploaded (so it doubles as the update/redeploy command).

## 3. Test the IoT pipeline end to end

Publish a fake device reading to the IoT topic:

```
cd backend
node ..\deploy\test-publish.js <iot-endpoint-printed-by-deploy> SHIP-1001 11.5
```

Within ~2 seconds the reading appears on the live dashboard, is stored in
DynamoDB (`FreshShield-Telemetry`), gets an ML risk score
(`FreshShield-Predictions`) and fires alerts if limits are crossed.
Real ESP32 devices do exactly the same: connect to the printed MQTT
endpoint on port 8883 with their certificate and publish the JSON payload
to `freshshield/telemetry/<shipmentId>`.

## Files in this folder

| File | Purpose |
|---|---|
| `deploy.ps1` | the whole deployment, run from Windows |
| `remote-setup.sh` | runs on the EC2 box (installs deps, services, nginx) |
| `ec2-user-data.sh` | first-boot package install |
| `nginx-freshshield.conf` | web server config |
| `freshshield-*.service` | systemd units (auto-restart on crash/reboot) |
| `iot-policy.json` | least-privilege IoT certificate policy |
| `test-publish.js` | fake ESP32 — publishes one reading to the topic |
| `certs/` (created) | X.509 device certificates — **keep private** |
| `freshshield-key.pem` (created) | SSH key — **keep private** |

## Costs (ap-south-1, approx)

- EC2 t3.small: ~$15/month (t3.micro free tier year 1)
- DynamoDB pay-per-request: pennies at demo volume
- IoT Core: first 500k messages/month ≈ free tier, then ~$1 per million

## Notes

- Each real ESP32 should ideally get its **own** certificate (IoT Core →
  Security → Certificates → Create) attached to the same policy.
- To update the app after code changes: just run `deploy.ps1` again.
- Logs on the server: `journalctl -u freshshield-backend -f`
