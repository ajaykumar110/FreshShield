#!/bin/bash
# Runs ON the EC2 instance (piped over ssh by deploy.ps1).
set -e

echo "--- extracting release ---"
sudo mkdir -p /opt/freshshield
sudo chown ubuntu:ubuntu /opt/freshshield
rm -rf /opt/freshshield/backend /opt/freshshield/ml-service /opt/freshshield/frontend /opt/freshshield/deploy
tar -xzf /tmp/freshshield.tar.gz -C /opt/freshshield
rm /tmp/freshshield.tar.gz

echo "--- backend dependencies ---"
cd /opt/freshshield/backend
npm install --omit=dev --no-audit --no-fund

echo "--- ml-service dependencies ---"
cd /opt/freshshield/ml-service
python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q -r requirements.txt

echo "--- seeding admin user (idempotent overwrite) ---"
cd /opt/freshshield/backend
node scripts/seed.js || echo "seed skipped"

echo "--- systemd services ---"
sudo cp /opt/freshshield/deploy/freshshield-backend.service /etc/systemd/system/
sudo cp /opt/freshshield/deploy/freshshield-ml.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now freshshield-ml
sudo systemctl enable --now freshshield-backend
sudo systemctl restart freshshield-ml freshshield-backend

echo "--- nginx ---"
sudo cp /opt/freshshield/deploy/nginx-freshshield.conf /etc/nginx/sites-available/freshshield
sudo ln -sf /etc/nginx/sites-available/freshshield /etc/nginx/sites-enabled/freshshield
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx

echo "--- status ---"
systemctl is-active freshshield-backend freshshield-ml nginx
echo "REMOTE SETUP DONE"
