#!/bin/zsh
set -e

BACKEND_PORT=8000

source backend/.venv/bin/activate

# Point the frontend at the backend started below, as run_server.ps1 does.
# A variable already in the environment takes precedence over .env.local.
export BACKEND_URL="http://127.0.0.1:$BACKEND_PORT"

# The backend has no authentication, so bind it to 127.0.0.1 only; fastapi run
# would otherwise listen on 0.0.0.0 and be reachable from the local network.
npm run dev & (cd backend && fastapi run --host 127.0.0.1 --port "$BACKEND_PORT")
