#!/bin/sh
# Starts the Vite dev server for the project mounted at /workspace.
# Reuses the image's pre-installed node_modules when package.json still
# matches the template; otherwise installs (through the npm proxy).
set -e
cd /workspace

if [ ! -d node_modules ]; then
  if cmp -s package.json /opt/template/package.json; then
    ln -s /opt/template/node_modules node_modules
  else
    cp -r /opt/template/node_modules node_modules 2>/dev/null || true
    npm install --no-audit --no-fund --prefer-offline
  fi
fi

pkill -f "vite" 2>/dev/null || true
nohup npx vite --host 0.0.0.0 --port "${DEV_PORT:-5173}" --strictPort > /tmp/dev.log 2>&1 &

# Wait until the dev server answers (max ~30s).
i=0
while [ $i -lt 60 ]; do
  if wget -q -O /dev/null "http://127.0.0.1:${DEV_PORT:-5173}/" 2>/dev/null; then
    echo "dev server ready"
    exit 0
  fi
  i=$((i + 1))
  sleep 0.5
done
echo "dev server did not become ready in time"
tail -n 50 /tmp/dev.log
exit 1
