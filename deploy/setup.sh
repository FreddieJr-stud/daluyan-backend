#!/usr/bin/env bash
# Daluyan V2 — Raspberry Pi 5 setup script
# Idempotent: safe to run multiple times.
# Usage: sudo bash deploy/setup.sh
set -euo pipefail

DEPLOY_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$DEPLOY_DIR")"
DATA_DIR="${DALUYAN_DATA_DIR:-/mnt/ssd/daluyan-data}"
SWAP_SIZE_MB=2048

echo "==> Daluyan V2 Pi Setup"
echo "    Project : $PROJECT_DIR"
echo "    Data dir: $DATA_DIR"
echo ""

# ── 1. System dependencies ──────────────────────────────────────────

echo "==> Installing system packages..."
apt-get update -qq
apt-get install -y -qq python3 python3-venv python3-pip nginx curl

# Node.js 20 via NodeSource (skip if already installed)
if ! command -v node &>/dev/null || [[ "$(node -v)" != v20* ]]; then
    echo "==> Installing Node.js 20..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y -qq nodejs
fi

echo "    Node $(node -v) | npm $(npm -v) | Python $(python3 --version | cut -d' ' -f2)"

# ── 2. Data directory ───────────────────────────────────────────────

echo "==> Ensuring data directory exists: $DATA_DIR"
mkdir -p "$DATA_DIR"/{raw,processed,parquet}
chown -R sam:sam "$DATA_DIR"

# ── 3. Python venv + backend deps ───────────────────────────────────

echo "==> Setting up Python venv..."
if [ ! -d "$PROJECT_DIR/backend/venv" ]; then
    python3 -m venv "$PROJECT_DIR/backend/venv"
fi
"$PROJECT_DIR/backend/venv/bin/pip" install --quiet --upgrade pip
"$PROJECT_DIR/backend/venv/bin/pip" install --quiet -r "$PROJECT_DIR/backend/requirements.txt"
echo "    Backend dependencies installed."

# ── 4. Frontend build ───────────────────────────────────────────────

echo "==> Building frontend (this may take a few minutes on Pi)..."
cd "$PROJECT_DIR/frontend"
npm ci --silent
NEXT_PUBLIC_API_URL="" npm run build
echo "    Frontend built."

# ── 5. Swap (for large CSV ingestion) ──────────────────────────────

SWAPFILE="$DATA_DIR/.swapfile"
if [ ! -f "$SWAPFILE" ]; then
    echo "==> Creating ${SWAP_SIZE_MB}MB swap on SSD..."
    dd if=/dev/zero of="$SWAPFILE" bs=1M count=$SWAP_SIZE_MB status=none
    chmod 600 "$SWAPFILE"
    mkswap "$SWAPFILE" >/dev/null
    echo "    Swap file created."
fi

if ! swapon --show | grep -q "$SWAPFILE"; then
    swapon "$SWAPFILE"
    echo "    Swap enabled."
fi

# Persist swap across reboots
if ! grep -q "$SWAPFILE" /etc/fstab; then
    echo "$SWAPFILE none swap sw 0 0" >> /etc/fstab
    echo "    Swap added to /etc/fstab."
fi

# ── 6. Nginx config ─────────────────────────────────────────────────

echo "==> Configuring Nginx..."
ln -sf "$DEPLOY_DIR/nginx/daluyan.conf" /etc/nginx/sites-available/daluyan
ln -sf /etc/nginx/sites-available/daluyan /etc/nginx/sites-enabled/daluyan

# Remove default site if it exists
rm -f /etc/nginx/sites-enabled/default

nginx -t
systemctl enable nginx
systemctl reload nginx
echo "    Nginx configured."

# ── 7. Systemd services ─────────────────────────────────────────────

echo "==> Installing systemd services..."
ln -sf "$DEPLOY_DIR/systemd/daluyan-backend.service" /etc/systemd/system/
ln -sf "$DEPLOY_DIR/systemd/daluyan-frontend.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable daluyan-backend daluyan-frontend
systemctl restart daluyan-backend
systemctl restart daluyan-frontend
echo "    Services installed and started."

# ── 8. Verify ────────────────────────────────────────────────────────

echo ""
echo "==> Waiting for services to start..."
sleep 5

BACKEND_OK=false
FRONTEND_OK=false

if curl -sf http://127.0.0.1:8000/api/ >/dev/null 2>&1; then
    BACKEND_OK=true
    echo "    Backend  : OK (port 8000)"
else
    echo "    Backend  : STARTING (check: journalctl -u daluyan-backend -f)"
fi

if curl -sf http://127.0.0.1:3000/ >/dev/null 2>&1; then
    FRONTEND_OK=true
    echo "    Frontend : OK (port 3000)"
else
    echo "    Frontend : STARTING (check: journalctl -u daluyan-frontend -f)"
fi

if curl -sf http://127.0.0.1:80/ >/dev/null 2>&1; then
    echo "    Nginx    : OK (port 80)"
else
    echo "    Nginx    : CHECK (systemctl status nginx)"
fi

# ── Done ─────────────────────────────────────────────────────────────

PI_IP=$(hostname -I | awk '{print $1}')
echo ""
echo "============================================"
echo "  Daluyan V2 deployed!"
echo "============================================"
echo ""
echo "  LAN access:  http://$PI_IP/"
echo "  Logs:        journalctl -u daluyan-backend -f"
echo "               journalctl -u daluyan-frontend -f"
echo ""
echo "  Next steps:"
echo "  1. Copy raw CSVs to $DATA_DIR/raw/"
echo "  2. Open the UI and process files"
echo "  3. For public access, set up Cloudflare Tunnel:"
echo "     curl -L https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-archive-keyring.gpg"
echo "     echo 'deb [signed-by=/usr/share/keyrings/cloudflare-archive-keyring.gpg] https://pkg.cloudflare.com/cloudflared bookworm main' | sudo tee /etc/apt/sources.list.d/cloudflared.list"
echo "     sudo apt-get update && sudo apt-get install cloudflared"
echo "     cloudflared tunnel login"
echo "     cloudflared tunnel create daluyan"
echo "     cloudflared tunnel route dns daluyan daluyan.yourdomain.com"
echo "     cloudflared tunnel run daluyan"
echo ""
