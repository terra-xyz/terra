# Offline Attestation & Provenance Verification Recipe

This guide lets an independent third party (Safe Edges, UN-GGIM, FIG, or a land registry auditor) verify a Terra attestation **without trusting the Terra API or running a Solana validator**.

## 1. Fetch the public record

```bash
# Parcel + claim + geometry + attestations from the OGC / REST API:
curl -s "https://terra-gscx.onrender.com/api/v1/ogc/collections/parcels/items?limit=5" | jq .
curl -s "https://terra-gscx.onrender.com/api/v1/spatial-accounts/assets?limit=1" | jq .

# Institutional keyset & archived PQ/Ed25519 keys (archived keys are never deleted):
curl -s "https://terra-gscx.onrender.com/api/v1/institutional" | jq .
curl -s "https://terra-gscx.onrender.com/api/v1/mirror/audit?limit=25" | jq '{ok, total_drifted}'
```

## 2. Verify on-chain PDA ownership (Solana devnet)

Derive the canonical PDAs locally using the `terra_registry` program ID (`[b"parcel", parcel_id]`, `[b"ownership", parcel_pda]`, `[b"spatial_asset", parcel_pda]`, `[b"geometry_version", asset_pda, version_le_bytes]`):

1. Confirm `AccountInfo.owner == terra_registry::ID`.
2. Confirm `ownership.holder` matches the expected public key and `geometry_version.verified == true` with `attest_count >= required`.
3. Confirm every attestor in `geometry_version.attestors[..attest_count]` is a member of `validator_registry.validators` (`[b"validator_registry"]`), holds `ValidatorProfile.tier >= ESTABLISHED`, and is distinct from `geometry_version.submitted_by`.

## 3. Verify institutional / PQ signatures offline

1. Fetch the archived public key for the signing epoch from `member_pq_key_rotations` / `institutional_identities` (keys are append-only and never deleted).
2. Recompute the domain-separated payload hash (`SHA-256`) of the attestation or geometry digest.
3. Verify the Ed25519 / ML-DSA-65 signature against the archived public key from step 1.
4. For Groth16 ownership proofs (`TG16` 901-byte frame), verify `vk_hash == OwnershipRoot.verification_key_hash`, verify the Ed25519 precompile self-attestation, and run BN254 pairing verification over the 248-bit reduced SHA-256 statement.

## 4. Security Invariant — Access Control & Capability Restrictions

`capability_restriction` PDAs in `terra_registry` bind `(wallet, capability_code)` and are consumed **only** by `route_task` to govern **validator task eligibility** (with report → review → vote → appeal → rehabilitation due process). They **never** flag, gate, or restrict end-user access to land records or public verification endpoints; access control lives strictly at user/institution boundaries.
