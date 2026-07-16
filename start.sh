#!/bin/bash
set -e

git config --global user.name "vb-builder"
git config --global user.email "vb-builder@cavebeatindia.com"
git config --global credential.helper store
echo "https://x-access-token:${GITHUB_PAT}@github.com" > ~/.git-credentials

[ ! -d "repos/vb-web" ] && \
  git clone https://github.com/cavebeatindia-ux/vb-web.git repos/vb-web
[ ! -d "repos/vb-backend" ] && \
  git clone https://github.com/cavebeatindia-ux/vb-backend.git repos/vb-backend

[ ! -d "vault" ] && \
  git clone https://github.com/sheersh03/obsidian-brain.git vault

cd repos/vb-web/admin-dashboard && npm install --omit=dev 2>/dev/null || true
cd /app

opencode serve --port 4096 --hostname 127.0.0.1 &
OPENCODE_PID=$!

echo "Waiting for OpenCode..."
for i in $(seq 1 60); do
  if curl -s http://127.0.0.1:4096/global/health > /dev/null 2>&1; then
    echo "OpenCode ready"
    break
  fi
  sleep 2
done

exec node server.js
