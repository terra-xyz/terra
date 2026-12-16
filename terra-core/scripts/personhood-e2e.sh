#!/usr/bin/env bash
# One-command personhood/nullifier credential E2E.
# Requires: funded admin keypair + target RPC (devnet/localnet).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ ! -d node_modules/@solana/web3.js || ! -d node_modules/@coral-xyz/anchor || ! -x node_modules/.bin/ts-node ]]; then
  echo "Installing terra-core test dependencies (npm install)..."
  npm install --no-audit --no-fund
fi
exec ./node_modules/.bin/ts-node --transpile-only tests/personhood_e2e.ts
