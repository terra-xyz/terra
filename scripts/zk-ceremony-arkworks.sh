#!/usr/bin/env bash
# Multi-party Groth16 ceremony wrapper for terra-zk-membership (arkworks).
#
# Commands:
#   ./scripts/zk-ceremony-arkworks.sh init       --dir .zk-ceremony --label coordinator
#   ./scripts/zk-ceremony-arkworks.sh contribute --dir .zk-ceremony --label alice
#   ./scripts/zk-ceremony-arkworks.sh contribute --dir .zk-ceremony --label bob
#   ./scripts/zk-ceremony-arkworks.sh verify     --dir .zk-ceremony
#   ./scripts/zk-ceremony-arkworks.sh finalize   --dir .zk-ceremony
#
# Each `contribute` step must be run by an independent participant on an
# isolated machine with fresh OS entropy. The transcript chains every
# contribution with SHA-256 and the finalize command prints the VK frame hash
# to pin on-chain via `update_verification_key_hash`.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CORE="$ROOT/terra-core"
BIN="$CORE/target/release/ceremony"

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" || $# -eq 0 ]]; then
  sed -n '2,16p' "$0"
  exit 0
fi

if [[ ! -x "$BIN" ]]; then
  echo "==> building release ceremony binary" >&2
  (cd "$CORE" && cargo build --release -p terra-zk-membership --bins)
fi

exec "$BIN" "$@"
