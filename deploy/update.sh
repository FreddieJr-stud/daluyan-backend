#!/usr/bin/env bash
# Daluyan V2 — Quick update script for Raspberry Pi 5
# Usage: bash deploy/update.sh
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Daluyan V2 Update"
echo "    Project: $PROJECT_DIR"
echo ""

# ── 1. Pull latest code ──────────────────────────────────────────
echo "==> Pulling latest code..."
cd "$PROJECT_DIR"
git pull
echo ""

# ── 2. Backend dependencies (only if requirements.txt changed) ───
echo "==> Checking backend dependencies..."
cd "$PROJECT_DIR/backend"
if git diff HEAD~1 --name-only 2>/dev/null | grep -q "backend/requirements.txt"; then
    echo "    requirements.txt changed — installing..."
    venv/bin/pip install --quiet -r requirements.txt
else
    echo "    No changes to requirements.txt — skipping."
fi
echo ""

# ── 3. Frontend dependencies + build ─────────────────────────────
echo "==> Checking frontend dependencies..."
cd "$PROJECT_DIR/frontend"
if git diff HEAD~1 --name-only 2>/dev/null | grep -q "frontend/package-lock.json"; then
    echo "    package-lock.json changed — running npm ci..."
    npm ci --silent
else
    echo "    No changes to package-lock.json — skipping npm ci."
fi

echo "==> Building frontend (this may take a few minutes on Pi)..."
npm run build
echo "    Frontend built."
echo ""

# ── 4. Restart services ──────────────────────────────────────────
echo "==> Restarting services..."
sudo systemctl restart daluyan-backend
sudo systemctl restart daluyan-frontend
echo "    Services restarted."
echo ""

# ── 5. Verify ────────────────────────────────────────────────────
echo "==> Waiting for services to start..."
sleep 5

if curl -sf http://127.0.0.1:8000/api/ >/dev/null 2>&1; then
    echo "    Backend  : OK"
else
    echo "    Backend  : STARTING (check: journalctl -u daluyan-backend -f)"
fi

if curl -sf http://127.0.0.1:3000/ >/dev/null 2>&1; then
    echo "    Frontend : OK"
else
    echo "    Frontend : STARTING (check: journalctl -u daluyan-frontend -f)"
fi

echo ""
echo "==> Update complete!"
