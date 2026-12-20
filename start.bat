@echo off
REM Lance le terminal financier : serveur Python (port 8000) + interface (port 3000).
setlocal
cd /d "%~dp0"

where py >nul 2>nul && (set PY=py -3) || (set PY=python)
%PY% --version >nul 2>nul || (echo [ERREUR] Python 3.11+ introuvable. Installe-le depuis https://www.python.org/downloads/ en cochant "Add to PATH". & pause & exit /b 1)
where npm >nul 2>nul || (echo [ERREUR] Node.js introuvable. Installe la version LTS depuis https://nodejs.org & pause & exit /b 1)

if not exist backend\.env (
  copy backend\.env.example backend\.env >nul
  echo [INFO] backend\.env cree. Ouvre-le pour y coller tes cles API ^(FRED, Twelve Data...^).
)

if not exist backend\.venv (
  echo [INFO] Creation de l'environnement Python...
  %PY% -m venv backend\.venv || (pause & exit /b 1)
)
echo [INFO] Installation des dependances Python...
backend\.venv\Scripts\python -m pip install -q --upgrade pip
backend\.venv\Scripts\python -m pip install -q -r backend\requirements.txt || (pause & exit /b 1)

if not exist frontend\node_modules (
  echo [INFO] Installation des dependances de l'interface ^(premiere fois, quelques minutes^)...
  pushd frontend & call npm install --no-audit --no-fund & popd
)

start "TT - Serveur Python" cmd /k "cd /d %~dp0backend && .venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
echo [INFO] Demarrage du serveur Python (fenetre "TT - Serveur Python")...
set /a TRIES=0
:wait_backend
curl -s -o nul http://127.0.0.1:8000/api/status && goto backend_ok
set /a TRIES+=1
if %TRIES% geq 45 goto backend_ko
timeout /t 2 /nobreak >nul
goto wait_backend
:backend_ko
echo.
echo [ERREUR] Le serveur Python ne repond pas apres 90 secondes.
echo          Regarde la fenetre "TT - Serveur Python" : la cause est affichee dans ses dernieres lignes.
echo          L'interface va quand meme s'ouvrir, mais sans donnees.
echo.
goto start_front
:backend_ok
echo [OK] Serveur Python pret.
:start_front
start "TT - Interface" cmd /k "cd /d %~dp0frontend && npm run dev"
echo [INFO] Ouverture de http://localhost:3000 dans quelques secondes...
timeout /t 8 /nobreak >nul
start "" http://localhost:3000
endlocal
