#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu cloud VM (22.04 or 24.04) for the Bus Booking stack.
# Run it ON THE VM as a user with sudo rights:
#
#   bash infrastructure/scripts/setup-vm.sh
#
# What it does:
#   1. installs Docker Engine and the Compose plugin (Docker's official apt repository)
#   2. lets the current user run docker without sudo (log out and back in afterwards)
#   3. turns on the firewall and allows only SSH (22), HTTP (80) and Grafana (3000)
#
# Also open the same ports in your cloud provider's firewall / security group.
# Note: Docker bypasses ufw for published ports. That's why docker-compose.yml
# publishes only the gateway and Grafana: never publish database or service ports.

set -euo pipefail

if ! grep -qi '^ID=ubuntu' /etc/os-release; then
  echo "This script supports Ubuntu only." >&2
  exit 1
fi

echo "==> Installing Docker Engine and the Compose plugin"
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

echo "==> Allowing $USER to run docker without sudo"
sudo usermod -aG docker "$USER"

echo "==> Firewall: allow only SSH, HTTP and Grafana"
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 3000/tcp
sudo ufw --force enable

echo
echo "Done. Log out and back in (so the docker group applies), then follow"
echo "infrastructure/README.md from step 3."
