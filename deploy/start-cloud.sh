#!/bin/sh
# Démarre le serveur Python (interne) puis l'interface sur le port fourni par l'hébergeur.
set -e
if [ -z "$APP_PASSWORD" ]; then
  echo "[ERREUR] APP_PASSWORD n'est pas défini : refus de démarrer sans mot de passe." >&2
  exit 1
fi
cd /app/backend
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 &
cd /app/frontend
HOSTNAME=0.0.0.0 exec node server.js
