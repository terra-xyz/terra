#!/usr/bin/env bash
# One-command P0 claims end-to-end smoke.
# Requires: funded payer keypair + target RPC (devnet or localnet).
# Generates fresh owner/validator keypairs, creates a claim, anchors evidence,
# exercises owner self-review rejection, approve/reject review reasons, and
# 2-approval quorum verification. Prints addresses, signatures and explorer
# links. Never prints secret key material.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
if [[ ! -d node_modules/@solana/web3.js || ! -d node_modules/@coral-xyz/anchor || ! -x node_modules/.bin/ts-node ]]; then
  echo "Installing terra-core test dependencies (npm install)..."
  npm install --no-audit --no-fund
fi
exec ./node_modules/.bin/ts-node --transpile-only tests/claims_e2e.ts
