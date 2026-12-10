#!/usr/bin/env bash
set -euo pipefail

CONTAINER=${1:-new_geth-geth-1}
ROOT_DIR=$(cd "$(dirname "$0")" && pwd)

mkdir -p "$ROOT_DIR/data/abi"
rm -f "$ROOT_DIR/data/abi/"*.json

docker cp "$CONTAINER:/data/lab-contracts/deployments.json" "$ROOT_DIR/data/deployments.json"
docker cp "$CONTAINER:/data/lab-contracts/abi/." "$ROOT_DIR/data/abi"

echo "Synced lab-contracts data from $CONTAINER to $ROOT_DIR/data"
