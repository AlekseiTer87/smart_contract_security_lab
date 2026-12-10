#!/usr/bin/env sh
set -e

SRC="/data/lab-contracts"
DST="/usr/share/nginx/html/data"

sync_once() {
  if [ -f "$SRC/deployments.json" ]; then
    mkdir -p "$DST/abi"
    find "$DST/abi" -maxdepth 1 -type f -name '*.json' -delete
    cp -f "$SRC/deployments.json" "$DST/deployments.json"
    cp -f "$SRC/abi"/*.json "$DST/abi"/ 2>/dev/null || true
  fi
}

# Initial wait (up to 60s) for first deployment, then keep syncing in background.
for i in $(seq 1 60); do
  if [ -f "$SRC/deployments.json" ]; then
    break
  fi
  sleep 1
done

sync_once

(
  while true; do
    sleep 5
    sync_once
  done
) &

exec nginx -g 'daemon off;'
