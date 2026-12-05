"""
Replays a recorded telemetry dataset (JSON array) to the AWS IoT Core topic,
one reading at a time with a fixed gap — like a fleet of devices reporting.

By default each reading's timestamp is replaced with "now" so the dashboard
shows it as live data; pass --keep-timestamps to send the originals.

Usage:
    python device-simulator/replay.py                          # sample-data.json, 5s gap
    python device-simulator/replay.py --file my.json --gap 2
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

HERE = Path(__file__).resolve().parent
CERT_DIR = HERE.parent / "deploy" / "certs"

parser = argparse.ArgumentParser(description="Replay recorded telemetry to AWS IoT Core")
parser.add_argument("--endpoint", default="YOUR-IOT-ENDPOINT-ats.iot.ap-south-1.amazonaws.com")
parser.add_argument("--file", default=str(HERE / "sample-data.json"))
parser.add_argument("--gap", type=float, default=5.0, help="seconds between readings")
parser.add_argument("--keep-timestamps", action="store_true", help="send original timestamps instead of now")
args = parser.parse_args()

readings = json.loads(Path(args.file).read_text(encoding="utf-8-sig"))
print(f"loaded {len(readings)} readings from {args.file}")

client = mqtt.Client(
    mqtt.CallbackAPIVersion.VERSION2,
    client_id=f"freshshield-replay-{random.randrange(16**6):06x}",
)
client.tls_set(
    ca_certs=str(CERT_DIR / "AmazonRootCA1.pem"),
    certfile=str(CERT_DIR / "backend.pem.crt"),
    keyfile=str(CERT_DIR / "backend.private.key"),
    tls_version=ssl.PROTOCOL_TLSv1_2,
)
print(f"connecting to {args.endpoint} ...")
client.connect(args.endpoint, 8883, keepalive=120)
client.loop_start()

sent = failed = 0
try:
    for i, r in enumerate(readings):
        if not args.keep_timestamps:
            r = {**r, "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")}
        topic = f"freshshield/telemetry/{r['shipmentId']}"
        info = client.publish(topic, json.dumps(r), qos=1)
        info.wait_for_publish(timeout=10)
        if info.is_published():
            sent += 1
            print(f"[{i + 1:>3}/{len(readings)}] {r['shipmentId']}/{r['crateId']} {r['foodType']:<11} "
                  f"temp={r['temperature']:<5} shock={r['shockMagnitude']:<5} "
                  f"crate={r['crateStatus']:<6} ({r.get('alertStatus', '')})")
        else:
            failed += 1
            print(f"[{i + 1:>3}/{len(readings)}] PUBLISH FAILED", file=sys.stderr)
        if i < len(readings) - 1:
            time.sleep(args.gap)
except KeyboardInterrupt:
    print("\ninterrupted by user")
finally:
    client.loop_stop()
    client.disconnect()

print(f"\nreplay finished: {sent} sent, {failed} failed")
