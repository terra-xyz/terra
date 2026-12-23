#!/usr/bin/env bash
# Provision and verify durable evidence storage for production (Q-032 / Q-008).
#
# Creates/validates a PRIVATE S3-compatible bucket (AWS S3, Cloudflare R2,
# Filebase, MinIO), writes a round-trip canary object, verifies an IPFS HTTP
# API when configured, and emits the env file to load into Render.
#
# Usage:
#   S3_BUCKET=terra-evidence \
#   S3_ENDPOINT=https://s3.us-east-1.amazonaws.com \
#   S3_REGION=us-east-1 \
#   S3_ACCESS_KEY=... S3_SECRET_KEY=... \
#   IPFS_API_URL=http://127.0.0.1:5001 \
#   ./scripts/provision-evidence-storage.sh [--check] [--env-out PATH]
#
# --check   only validate the existing bucket + IPFS; do not create anything
# --env-out write the Render env exports to PATH (default .env.production.storage)
set -euo pipefail

CHECK_ONLY=0
ENV_OUT="${ENV_OUT:-$PWD/.env.production.storage}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --check) CHECK_ONLY=1 ;;
    --env-out) ENV_OUT="$2"; shift ;;
    -h|--help) sed -n '2,18p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

fail(){ echo "ERROR: $*" >&2; exit 1; }
ok(){ echo "OK    $*"; }
warn(){ echo "WARN  $*"; }

missing=0
for v in S3_BUCKET S3_ENDPOINT S3_ACCESS_KEY S3_SECRET_KEY; do
  if [[ -z "${!v:-}" ]]; then echo "MISSING $v" >&2; missing=1; fi
done
[[ "$missing" -eq 0 ]] || fail "set S3_BUCKET, S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY"
S3_REGION="${S3_REGION:-us-east-1}"
ok "S3 configuration present (bucket=$S3_BUCKET endpoint=$S3_ENDPOINT region=$S3_REGION)"

command -v aws >/dev/null 2>&1 || fail "awscli not found (install awscli v2 to provision/check S3-compatible buckets)"
export AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY"
export AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY"
export AWS_DEFAULT_REGION="$S3_REGION"
AWS=(aws --endpoint-url "$S3_ENDPOINT")

if "${AWS[@]}" s3api head-bucket --bucket "$S3_BUCKET" >/dev/null 2>&1; then
  ok "bucket exists and credentials work"
else
  if [[ "$CHECK_ONLY" -eq 1 ]]; then
    fail "bucket $S3_BUCKET not accessible (run without --check to create it)"
  fi
  if [[ "$S3_REGION" == "us-east-1" ]]; then
    "${AWS[@]}" s3api create-bucket --bucket "$S3_BUCKET" >/dev/null
  else
    "${AWS[@]}" s3api create-bucket --bucket "$S3_BUCKET" \
      --create-bucket-configuration "LocationConstraint=$S3_REGION" >/dev/null
  fi
  ok "bucket created"
fi

# Evidence may contain quarantined files: enforce private bucket access.
"${AWS[@]}" s3api put-public-access-block --bucket "$S3_BUCKET" \
  --public-access-block-configuration \
  'BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true' \
  >/dev/null 2>&1 && ok "public access blocked" || warn "provider rejected public-access-block (verify bucket is private manually)"

# Round-trip canary.
tmp_in="$(mktemp)"; tmp_out="$(mktemp)"
trap 'rm -f "$tmp_in" "$tmp_out"' EXIT
printf 'terra-provision-probe:%s' "$(date -u +%s%N)" > "$tmp_in"
key="terra-probe/$(date -u +%Y%m%dT%H%M%SZ).txt"
"${AWS[@]}" s3api put-object --bucket "$S3_BUCKET" --key "$key" --body "$tmp_in" >/dev/null
"${AWS[@]}" s3api get-object --bucket "$S3_BUCKET" --key "$key" "$tmp_out" >/dev/null
cmp -s "$tmp_in" "$tmp_out" || fail "S3 round-trip read-back mismatch"
"${AWS[@]}" s3api delete-object --bucket "$S3_BUCKET" --key "$key" >/dev/null
ok "S3 write/read/delete round-trip passed"

if [[ -n "${IPFS_API_URL:-}" ]]; then
  if curl -fsS --max-time 10 -X POST "$IPFS_API_URL/api/v0/version" >/dev/null 2>&1; then
    ok "IPFS API reachable ($IPFS_API_URL)"
    ipfs_set=1
  else
    fail "IPFS_API_URL is set but not reachable ($IPFS_API_URL)"
  fi
else
  ipfs_set=0
  if [[ "$CHECK_ONLY" -eq 0 ]]; then
    warn "IPFS_API_URL not set — production durability requires Hybrid (IPFS + S3 >=2 replicas)"
  fi
fi

cat > "$ENV_OUT" <<EOF
# Generated $(date -u +%Y-%m-%dT%H:%M:%SZ). Load these into Render env (never commit).
export TERRA_ENV=production
export S3_BUCKET=$S3_BUCKET
export S3_ENDPOINT=$S3_ENDPOINT
export S3_REGION=$S3_REGION
export S3_ACCESS_KEY=$S3_ACCESS_KEY
export S3_SECRET_KEY=$S3_SECRET_KEY
EOF
if [[ "$ipfs_set" -eq 1 ]]; then
  {
    echo "export IPFS_API_URL=$IPFS_API_URL"
    [[ -n "${IPFS_GATEWAY_URL:-}" ]] && echo "export IPFS_GATEWAY_URL=$IPFS_GATEWAY_URL"
  } >> "$ENV_OUT"
fi
chmod 600 "$ENV_OUT"
ok "wrote env exports to $ENV_OUT (gitignored)"

echo
echo "Next: load $ENV_OUT into the Render API environment, redeploy, then run:"
echo "  ./scripts/verify-production-provisioning.sh"
