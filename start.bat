@echo off
title Daluyan V2 Launcher
echo.
echo  ========================================
echo   Daluyan V2 - Digital Shadow Pipeline
echo  ========================================
echo.

:: ── 1. Pull latest code ─────────────────────────────────────
echo  [1/5] Pulling latest code...
cd /d %~dp0
git pull
echo.

:: ── 2. Kill any running instances ───────────────────────────
echo  [2/5] Stopping old instances...
taskkill /FI "WINDOWTITLE eq Daluyan Backend*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq Daluyan Frontend*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq Daluyan Tunnel*" /F >nul 2>&1
timeout /t 2 /nobreak >nul
echo         Done.
echo.

:: ── 3. Start backend in a new window ────────────────────────
echo  [3/5] Starting backend (FastAPI)...
start "Daluyan Backend" cmd /k "cd /d %~dp0backend && venv\Scripts\activate && uvicorn app.main:app --reload --host 127.0.0.1 --port 8000"

:: ── 4. Start frontend in a new window ───────────────────────
echo  [4/5] Starting frontend (Next.js)...
start "Daluyan Frontend" cmd /k "cd /d %~dp0frontend && npm run dev"

:: ── 5. Start Cloudflare tunnel ──────────────────────────────
echo  [5/5] Starting Cloudflare tunnel...
start "Daluyan Tunnel" cmd /k "cloudflared tunnel run"

:: Wait for servers to initialize, then open browser
echo.
echo  Waiting for servers to start...
timeout /t 8 /nobreak >nul
start http://localhost:3000

echo.
echo  ==========================================
echo   Backend:  http://localhost:8000
echo   Frontend: http://localhost:3000
echo   Public:   https://daloydalaray.info
echo  ==========================================
echo.
echo  Close this window anytime - the servers
echo  will keep running in their own windows.
echo.
pause
