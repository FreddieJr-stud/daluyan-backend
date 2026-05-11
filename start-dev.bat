@echo off
setlocal

set DALUYAN_DIR=%~dp0
set LOG=%DALUYAN_DIR%start-dev.log

echo [DEBUG] Script started > "%LOG%"

echo.
echo  ========================================
echo   Daluyan V2 - Local Development
echo  ========================================
echo.

echo  [1/4] Checking prerequisites...
where python >> "%LOG%" 2>&1
where node >> "%LOG%" 2>&1
echo         Done.
echo.

echo  [2/4] Stopping old instances...
taskkill /FI "WINDOWTITLE eq Daluyan Backend*" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq Daluyan Frontend*" /F >nul 2>&1
echo         Done.
echo.

echo  [3/4] Checking frontend dependencies...
echo [DEBUG] npm check >> "%LOG%"
if not exist "%DALUYAN_DIR%frontend\node_modules" cmd /c "cd /d "%DALUYAN_DIR%frontend" && npm install" >> "%LOG%" 2>&1
echo         Done.
echo.

echo  [4/4] Starting servers...
echo [DEBUG] starting servers >> "%LOG%"
start "Daluyan Backend" cmd /k "cd /d %DALUYAN_DIR%backend && venv\Scripts\activate && uvicorn app.main:app --reload --host 127.0.0.1 --port 8000"
start "Daluyan Frontend" cmd /k "cd /d %DALUYAN_DIR%frontend && npm run dev"

echo.
echo  Waiting for servers to start...
timeout /t 8 /nobreak >nul
start http://localhost:3000

echo [DEBUG] Script completed >> "%LOG%"
echo.
echo  ==========================================
echo   Backend:  http://localhost:8000
echo   Frontend: http://localhost:3000
echo  ==========================================
echo.
endlocal
pause
