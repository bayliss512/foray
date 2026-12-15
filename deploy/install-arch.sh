#!/usr/bin/env bash
# Foray installer for Arch Linux. Run as your normal user:  bash install-arch.sh
#
#   1. Installs Docker, Docker Compose, Git and the GitHub CLI if they're missing.
#   2. Clones (or updates) the repository into /opt/foray.
#   3. Asks for the Cloudflare Tunnel token and writes deploy/.env.
#   4. Builds and starts the app and its tunnel.

set -euo pipefail

REPO="bayliss512/foray"
APP_DIR="${FORAY_DIR:-/opt/foray}"
ENV_FILE="$APP_DIR/deploy/.env"

say()  { printf '\n\033[1;32m==>\033[0m %s\n' "$*"; }
warn() { printf '\n\033[1;33m!!\033[0m %s\n' "$*"; }
die()  { printf '\n\033[1;31mxx\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] && die "Run this as your normal user. It asks for sudo when needed."
command -v pacman >/dev/null || die "This installer is for Arch Linux (pacman not found)."

say "Checking Docker, Git and the GitHub CLI"
sudo pacman -S --needed --noconfirm docker docker-compose docker-buildx git github-cli
sudo systemctl enable --now docker.service
DOCKER="docker"
docker info >/dev/null 2>&1 || DOCKER="sudo docker"

say "Getting the code"
if [[ -d "$APP_DIR/.git" ]]; then
  git -C "$APP_DIR" pull --ff-only
else
  gh auth status >/dev/null 2>&1 || gh auth login --hostname github.com --git-protocol https --web
  sudo mkdir -p "$APP_DIR"
  sudo chown "$USER" "$APP_DIR"
  gh repo clone "$REPO" "$APP_DIR"
fi

if [[ ! -f "$ENV_FILE" ]]; then
  echo
  echo "Cloudflare Tunnel token:"
  echo "  Cloudflare dashboard > Zero Trust > Networks > Tunnels > Create a tunnel (Cloudflared)."
  echo "  Add a public hostname: foray.ashleybayliss.com  ->  HTTP  ->  localhost:8080"
  echo "  Then copy the token from the install command (the long string after --token)."
  read -r -s -p "Paste the token, or press Enter to start without the tunnel (input hidden): " token; echo
  (umask 077; printf 'TUNNEL_TOKEN=%s\nWEB_PORT=8082\n' "$token" > "$ENV_FILE")
fi
# shellcheck disable=SC1090
source "$ENV_FILE"

say "Building and starting Foray (the first build takes a few minutes)"
cd "$APP_DIR/deploy"
if [[ -n "${TUNNEL_TOKEN:-}" ]]; then
  $DOCKER compose up -d --build
else
  warn "No tunnel token, so starting the app only. Add TUNNEL_TOKEN to $ENV_FILE, then run: docker compose up -d"
  $DOCKER compose up -d --build web
fi

say "Waiting for the app"
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:${WEB_PORT:-8082}/healthz" >/dev/null 2>&1; then
    say "Foray is running at http://127.0.0.1:${WEB_PORT:-8082}"
    exit 0
  fi
  sleep 3
done
die "The app isn't answering. Check: cd $APP_DIR/deploy && $DOCKER compose logs web"
