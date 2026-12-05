#!/bin/bash
# EC2 first-boot bootstrap for FreshShield (Ubuntu 24.04).
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y nginx python3-venv python3-pip curl
# Node.js 20 LTS from NodeSource
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs
mkdir -p /opt/freshshield
chown ubuntu:ubuntu /opt/freshshield
touch /opt/freshshield/.bootstrapped
