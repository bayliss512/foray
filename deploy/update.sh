#!/usr/bin/env bash
# Pull the latest code and rebuild.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
DOCKER="docker"
docker info >/dev/null 2>&1 || DOCKER="sudo docker"
git -C .. pull --ff-only
services=(web)
grep -q '^TUNNEL_TOKEN=.' .env && services+=(tunnel)
$DOCKER compose up -d --build "${services[@]}"
echo "Updated. Logs: $DOCKER compose logs -f web"
