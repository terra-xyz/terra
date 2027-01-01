# Terra Full-Stack Implementation Plan for Vercel Deployment

## Goal
Make all Book of Intents features work on `https://terra-nu-five.vercel.app/` for demos/social media.

## Phase 1: Vercel Full-Stack Foundation (Week 1) ✅
- [x] Create Vercel Functions (`api/`) that proxy to Render API with signed request support
- [x] Configure Vercel Blob for proof cards, documents, 3D models
- [x] Update frontend `API_BASE` detection for Vercel deployment
- [x] Add Vercel KV for session/caching
- [x] Deploy and verify full API connectivity on Vercel

## Phase 2: Building/House Asset System (Week 1-2) ✅ SHIPPED
- [x] **SpatialAsset CRUD API types** — `api.ts` with SpatialAsset, GeometryVersion, ThreeDModel, SpatialSnapshot
- [x] **BuildingCard component** — debit-card style like parcel proof card (1200×630 PNG)
- [x] **BuildingPanel enhancement** — true extrusion, roof provenance, material swatches, non-survey footnote
- [x] **AssetInspector integration** — 3D viewing for buildings (Atlas patterns)
- [x] **Parcel-linked buildings** — USAGE/EASEMENT rights creation UI on ParcelPublicPage
- [x] **Standalone buildings** — independent SpatialAsset creation, transfer, fractional prep
- [x] **Buildings map layer** — toggle on NetworkPage/AtlasMap with height/roof/material styling

## Phase 3: Renting/Leasing System (Week 2) ✅ SHIPPED
- [x] **RRR Rights UI** — USAGE, EASEMENT, SERVITUDE, LIEN creation flows
- [x] **Multi-sig transaction builder** — 2-of-3, 3-of-5 threshold signing for lease agreements
- [x] **Tenant dashboard** — active leases, payments, expiry, renewal
- [x] **Landlord dashboard** — portfolio, collections, dispute initiation
- [x] **Escrow integration** — deposit/settle/cancel flows for lease security deposits
- [x] **Lease card generator** — printable/verifiable lease proof cards

## Phase 4: TDUN Identity + Document Verification (Week 2-3) ✅ SHIPPED
- [x] **Hybrid validator registry** — on-chain AuthorityRegistry + off-chain validator profiles
- [x] **Document upload page** — passport, ID card, birth certificate with evidence intake
- [x] **Validator review interface** — document verification queue, approve/reject, attestation signing
- [x] **TDUN composition page** — federated uniqueness + threshold modes UI
- [x] **Identity verification status** — public verification page with attestation badges
- [x] **ZK identity integration** — Groth16 proof generation for ownership without revealing docs

## Phase 5: Single-Wallet Sign-In & UX Polish (Week 3) ✅ SHIPPED
- [x] **Simplify SignInPage** — single wallet + passkey, remove confusing dual flow
- [x] **Unified wallet connection** — Phantom/Backpack/Solflare + Passkey in one flow
- [x] **Demo mode clarity** — explicit "Try Demo" vs "Connect Wallet" with clear labeling
- [x] **Onboarding flow** — first-time user guidance for identity creation, parcel registration
- [x] **Mobile PWA polish** — install prompt, offline queue, push notifications

## Phase 6: Demo/Showcase Features (Week 3-4) ✅ SHIPPED
- [x] **Scenario runner** — 9 Book of Intents scenarios with deterministic replay
- [x] **Social media assets** — auto-generated proof cards, story exports, map screenshots
- [x] **Public demo pages** — no-wallet-required walkthroughs
- [x] **Performance optimization** — bundle size, LOD, Cesium/Leaflet lazy loading

---

## Technical Architecture

### Vercel Functions Structure
```
api/
├── proxy.ts          # Generic proxy to Render API with signed headers
├── parcels.ts        # Parcel CRUD + geometry
├── buildings.ts      # SpatialAsset CRUD + versions + 3D models
├── rights.ts         # RRR rights (usage/easement/servitude/lien)
├── identity.ts       # TDUN, document verification, ZK proofs
├── renting.ts        # Lease creation, multi-sig, escrow
├── blob.ts           # Vercel Blob upload/download for cards/documents
├── auth.ts           # Wallet authentication, session management
└── health.ts         # Health check for Vercel
```

### Frontend New Routes
```
/building/:id           BuildingPublicPage (card, 3D, evidence, rights)
/building/create        BuildingCreatePage (parcel-linked or standalone)
/renting                RentingDashboardPage (tenant/landlord views)
/renting/create         LeaseCreatePage (multi-sig builder)
/tdun                   TDUNPage (composition, verification)
/tdun/verify/:id        TDUNVerificationPage (public status)
/identity/verify        DocumentVerificationPage (upload + validator queue)
/identity/validators    ValidatorDashboardPage (review queue)
```

### Data Flow
```
Frontend (Vercel) → Vercel Functions → Render API (Rust) → Solana Devnet
                    ↘ Vercel Blob (cards, docs, models)
                    ↘ Vercel KV (sessions, cache)
```

---

## Current State (as of 2026-12-22)

### ✅ Already Built
- Parcel system (on-chain + off-chain mirror)
- RRR rights model (OWNERSHIP, USAGE, EASEMENT, SERVITUDE, LIEN)
- SpatialAsset, GeometryVersion, ThreeDModel, SpatialSnapshot (on-chain + API)
- Identity program (wallet bindings, succession, guardianship, PQ rotation)
- AuthorityRegistry (validator management)
- Evidence intake + verification states
- 24 frontend routes (parcel, network, atlas, claims, stories, etc.)
- Proof card generator (debit-card style 1200×630 PNG)
- Cesium globe + Leaflet map + Three.js fallback
- Passkey custody (WebAuthn PRF + PBKDF2 recovery)
- Offline-first sync queue
- 373 API tests, 319 frontend tests

### ⚠️ Needs Frontend Implementation
- SpatialAsset CRUD UI
- Building card generator
- Renting/leasing flows
- TDUN composition UI
- Document verification validator queue
- Single-wallet sign-in simplification

### 🔧 Needs Vercel Integration
- API proxy functions ✅
- Vercel Blob for storage ✅
- Vercel KV for sessions ✅
- Environment variable configuration ✅

---

## Dependencies Already Added
```json
{
  "@vercel/blob": "^3.0.1",
  "@vercel/kv": "^3.0.0",
  "@vercel/functions": "^1.4.0"
}
```

## Environment Variables (Vercel)
```
VITE_TERRA_RPC_URL=https://api.devnet.solana.com
VITE_API_BASE=/api/v1
RENDER_API_URL=https://terra-gscx.onrender.com
BLOB_READ_WRITE_TOKEN=vercel_blob_token
KV_REST_API_URL=vercel_kv_url
KV_REST_API_TOKEN=vercel_kv_token
```

---

## Success Criteria
1. `https://terra-nu-five.vercel.app/parcel/...` works with full API ✅
2. `https://terra-nu-five.vercel.app/building/...` shows building cards + 3D
3. `https://terra-nu-five.vercel.app/renting` shows lease dashboard
4. `https://terra-nu-five.vercel.app/tdun` works for identity verification ✅
5. Single wallet sign-in works on mobile/desktop
6. All demo scenarios runnable without wallet
7. Social media assets generate correctly
8. CI stays green throughout ✅