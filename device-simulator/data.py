"""
FreshShield Python device publisher.

Publishes telemetry readings to the AWS IoT Core topic
freshshield/telemetry/<shipmentId> over MQTT/TLS using the X.509 certs in
deploy/certs — exactly what a Python-based device or gateway would do.
The deployed backend picks each reading off the topic, runs rules + the
ML model, stores it in DynamoDB and pushes it live to the dashboard.

Usage:
    python device-simulator/data.py                       # one normal reading
    python device-simulator/data.py --temp 16.5           # trigger a heat alert
    python device-simulator/data.py --count 10 --interval 3   # stream 10 readings
    python device-simulator/data.py --crate CRATE-A2      # feed the second crate
    python device-simulator/data.py --open                # crate-opened event

Requires:  pip install paho-mqtt
"""
import argparse
import json
import random
import ssl
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import paho.mqtt.client as mqtt

CERT_DIR = Path(__file__).resolve().parent.parent / "deploy" / "certs"

parser = argparse.ArgumentParser(description="Publish FreshShield telemetry to AWS IoT Core")
parser.add_argument("--endpoint", default="YOUR-IOT-ENDPOINT-ats.iot.ap-south-1.amazonaws.com")
parser.add_argument("--shipment", default="SHIP-1001")
parser.add_argument("--crate", default="CRATE-A1")
parser.add_argument("--device", default="ESP32-001")
parser.add_argument("--temp", type=float, default=None, help="temperature in C (default: healthy ~11.5)")
parser.add_argument("--count", type=int, default=1, help="number of readings to send")
parser.add_argument("--interval", type=float, default=3.0, help="seconds between readings")
parser.add_argument("--open", action="store_true", help="send crateStatus=OPEN (tamper event)")
args = parser.parse_args()

TOPIC = f"freshshield/telemetry/{args.shipment}"


def make_reading(i: int) -> dict:
    base_temp = args.temp if args.temp is not None else 11.5
    return {
        "shipmentId": args.shipment,
        "crateId": args.crate,
        "deviceId": args.device,
        "temperature": round(base_temp + random.uniform(-0.4, 0.4), 2),
        "humidity": round(85 + random.uniform(-2, 2), 1),
        "vibration": round(max(0.01, random.uniform(0.06, 0.15)), 3),
        "shockMagnitude": round(max(0.05, random.uniform(0.2, 0.5)), 2),
        "ethylene": round(max(0.1, 2.0 + random.uniform(-0.3, 0.3)), 2),
        "weight": round(18.5 + random.uniform(-0.05, 0.05), 2),
        "crateStatus": "OPEN" if args.open else "CLOSED",
        "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }


client = mqtt.Client(
    mqtt.CallbackAPIVersion.VERSION2,
    client_id=f"freshshield-pydevice-{random.randrange(16**6):06x}",
)
client.tls_set(
    ca_certs=str(CERT_DIR / "AmazonRootCA1.pem"),
    certfile=str(CERT_DIR / "backend.pem.crt"),
    keyfile=str(CERT_DIR / "backend.private.key"),
    tls_version=ssl.PROTOCOL_TLSv1_2,
)

print(f"connecting to {args.endpoint} ...")
client.connect(args.endpoint, 8883, keepalive=60)
client.loop_start()

try:
    for i in range(args.count):
        reading = make_reading(i)
        info = client.publish(TOPIC, json.dumps(reading), qos=1)
        info.wait_for_publish(timeout=10)
        if not info.is_published():
            print("publish failed", file=sys.stderr)
            sys.exit(1)
        print(f"[{i + 1}/{args.count}] published to {TOPIC}: "
              f"temp={reading['temperature']}C hum={reading['humidity']}% "
              f"eth={reading['ethylene']}ppm crate={reading['crateStatus']}")
        if i < args.count - 1:
            time.sleep(args.interval)
finally:
    client.loop_stop()
    client.disconnect()

print("done - check the dashboard, the reading(s) should appear live.")
