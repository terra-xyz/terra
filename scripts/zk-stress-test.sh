#!/usr/bin/env bash
# Stress-test the terra-zk-membership crate (and optionally the on-chain
# prover→verifier E2E) by running the suite repeatedly.
#
# Usage:
#   ./scripts/zk-stress-test.sh [iterations] [--e2e] [--background]
#
# Defaults to 5 iterations of `cargo test -p terra-zk-membership --release`.
# --e2e also runs the terra-registry BPF integration test
#       `zk_membership_prover_verifier_e2e` (requires built SBF artifacts in
#       terra-core/target/deploy).
# --background detaches, prints the log path and a tail command.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CORE="$ROOT/terra-core"
ITERATIONS=5
RUN_E2E=0
BACKGROUND=0
for arg in "$@"; do
  case "$arg" in
    --e2e) RUN_E2E=1 ;;
    --background) BACKGROUND=1 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *[!0-9]*) echo "invalid argument: $arg" >&2; exit 2 ;;
    *) ITERATIONS="$arg" ;;
  esac
done

LOG="${ZK_STRESS_LOG:-/tmp/zk-membership-stress-$(date -u +%Y%m%d-%H%M%S).log}"

run_loop() {
  cd "$CORE" || exit 2
  echo "== terra-zk-membership stress test: $ITERATIONS iteration(s), $(date -u +%FT%TZ) =="
  failures=0
  for i in $(seq 1 "$ITERATIONS"); do
    echo
    echo "=== iteration $i/$ITERATIONS: cargo test -p terra-zk-membership --release ==="
    if ! cargo test -p terra-zk-membership --release; then
      failures=$((failures + 1))
      echo "ITERATION $i FAILED"
    fi
  done
  if [[ "$RUN_E2E" -eq 1 ]]; then
    for i in $(seq 1 "$ITERATIONS"); do
      echo
      echo "=== iteration $i/$ITERATIONS: on-chain prover/verifier E2E ==="
      if ! cargo test -p terra-registry --test integration zk_membership_prover_verifier_e2e -- --test-threads=1; then
        failures=$((failures + 1))
        echo "E2E ITERATION $i FAILED"
      fi
    done
  fi
  echo
  if [[ "$failures" -eq 0 ]]; then
    echo "ALL ITERATIONS PASSED"
    return 0
  fi
  echo "$failures FAILURE(S)"
  return 1
}

if [[ "$BACKGROUND" -eq 1 ]]; then
  (run_loop > "$LOG" 2>&1) &
  pid=$!
  echo "started PID $pid; log: $LOG"
  echo "tail -f $LOG"
  exit 0
fi

run_loop 2>&1 | tee "$LOG"
