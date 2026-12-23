#!/usr/bin/env bash
# Verify hosted production provisioning via the public /health endpoints.
# Exit 0 only when every required production readiness signal is present.
#
# Optional env:
#   TERRA_API_BASE  (default https://terra-gscx.onrender.com)
#   TERRA_VERCEL_BASE (default https://terra-nu-five.vercel.app)
set -uo pipefail

API="${TERRA_API_BASE:-https://terra-gscx.onrender.com}"
VERCEL="${TERRA_VERCEL_BASE:-https://terra-nu-five.vercel.app}"
pass=0; fail=0

green(){ printf '\033[32mPASS\033[0m %s\n' "$1"; pass=$((pass+1)); }
red(){ printf '\033[31mFAIL\033[0m %s\n' "$1"; fail=$((fail+1)); }
warn(){ printf '\033[33mWARN\033[0m %s\n' "$1"; }

body="$(mktemp)"; trap 'rm -f "$body"' EXIT
code=$(curl -sS -o "$body" -w '%{http_code}' --max-time 30 "$API/health" || true)
if [[ "$code" != "200" ]]; then
  red "API /health (got $code)"
else
  green "API /health 200"
  if python3 - "$body" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
checks = [
  ("database up", d.get("database") == "up"),
  ("storage hybrid >=2 replicas", (d.get("storage") or {}).get("backend") == "hybrid" and (d.get("storage") or {}).get("durable") is True),
  ("OSM graph loaded", d.get("osm_loaded") is True),
  ("VRF oracle configured", d.get("vrf_oracle_configured") is True),
]
bad = [name for name, ok in checks if not ok]
if bad:
    print("FAIL: " + ", ".join(bad))
    sys.exit(1)
zk = d.get("zk_mode")
if zk != "production":
    print(f"WARN: zk_mode={zk} (production ceremony keys not loaded)")
PY
  then
    green "readiness fields: database, durable storage, OSM, VRF"
  else
    red "one or more readiness fields missing (see message above)"
  fi
fi

vbody="$(mktemp)"; trap 'rm -f "$body" "$vbody"' EXIT
vcode=$(curl -sS -o "$vbody" -w '%{http_code}' --max-time 30 "$VERCEL/api/health" || true)
if [[ "$vcode" == "200" ]] && grep -q '"status":"healthy"' "$vbody"; then
  green "Vercel /api/health healthy"
else
  red "Vercel /api/health (got $vcode)"
fi

echo
echo "Passed: $pass  Failed: $fail"
[[ "$fail" -eq 0 ]]
