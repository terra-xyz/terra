# Sprint 082 — Explicit Live/Demo data mode, map render-on-demand performance, docs/workspace truth sync

Date: 2026-12-16. Code commits `6082ca9` + `773c977`; docs sync commit `75ad296` (plus final evidence update).
No on-chain program or database migration changed in this sprint.

## Request

Founder requested: keep working toward the MVP; report map performance; allow
enabling demo mode or real data mode on the website; sync all project docs to be
truthful; remove `.kilo` files/folders and any artifacts/references pointing
outside the standard Book of Intents.

## Explicit website data mode (two-state Live/Demo toggle)

- New pure helpers `terra-web/src/lib/dataMode.ts`: `DataMode = 'live' | 'demo'`,
  persisted default `live`, `parseDataMode`, `mergeParcels`, `parcelsForMode`.
  Unit tests `dataMode.test.ts` cover default parsing, live-never-falls-back,
  demo merge order/local precedence and duplicate handling (+4 vitest tests).
- `store/appStore.ts` replaces the old implicit `demoMode` flag with persisted
  `dataMode` + `setDataMode`. `refreshOffChain` and `loadStats` are mode-aware:
  - **Live data:** calls the API; empty results stay empty; fetch failure leaves
    empty rows + error (no demo substitution). Switching modes clears stale
    off-chain selection.
  - **Demo data:** uses bundled `DEMO_PARCELS` + local demo parcels and
    `DEMO_GEO_STATS`/`DEMO_FUSION_STATS`; no API call/writes.
- Header (`components/layout/Navbar.tsx`) gains a persisted two-button
  `Live data` / `Demo data` switch with localized labels/titles in en/fr/ru/zh;
  CSS in `index.css`.
- Mode-aware surfaces:
  - `GlobePage.tsx`: live roads/POIs fetch only in live mode (empty on failure);
    demo derives `DEMO_ROADS`/`DEMO_POIS`/`DEMO_BUILDINGS`; `visibleBuildings`
    and sidebar building list honor mode/layer; `TerraGlobe` receives
    `demoMode`; map status bar shows the demo-data banner when active.
  - `TerraGlobe.tsx`: bundled demo GLB houses load only in demo mode + within
    4 km; Leaflet/Three fallbacks use demo buildings only in demo mode.
  - `ParcelsMapPage.tsx`: uses `DEMO_PARCELS` in demo mode (centers on the
    sample area), API only in live mode; empty live state offers a
    `Switch to Demo data` action; canvas rendering (`preferCanvas: true`).
  - `ParcelListPanel.tsx`: shows live loading/errors honestly; live empty state
    offers `Switch to Demo data`; demo badge only in demo mode.
  - `RegisterParcelPanel.tsx`: live mode requires a wallet and registers
    on-chain; demo mode stores the drawn parcel locally only (removed the old
    best-effort API write from demo registration); UI explains the difference.
  - `PortfolioPage.tsx` / `WelcomePage.tsx`: demo labels/notes only in demo
    mode; welcome activity merges demo-engine events only in demo mode.
- `GlobeEnv` (`lib/globeEnv.ts`) updated for the new store field and layer
  gating.

## Map performance: Cesium render-on-demand

Diagnosis in the browser dev scene (`window.__terraViewer`):

- `scene.requestRenderMode` was `true` on Auto/Medium (detected Intel HD 510,
  4 cores, 8 GB RAM) but `scene.maximumRenderTimeChange` remained `0.0`, so the
  advancing Cesium clock requested a render every frame.
- Setting `scene.maximumRenderTimeChange = Number.POSITIVE_INFINITY` when
  requestRenderMode is enabled reduced idle work: non-map `/welcome` baseline rAF
  ≈ **59 fps**; map idle sample before fix ≈ **15–18 fps** (median ~50 ms); after
  fix ≈ **48–60 fps** (median ~17 ms; one spike in the sample), with
  `tilesLoaded=true`. Keyboard `W` moved camera height ~112 m in a 350 ms hold
  under request-on-demand.

Changes in `components/map/TerraGlobe.tsx`:

- Set `maximumRenderTimeChange = Infinity` for requestRenderMode tiers (`0.0`
  otherwise).
- Camera readout/state updates in `GlobePage.tsx` throttled to 100 ms with a
  trailing flush, reducing full-page React renders during camera movement.
- Keyboard WASD/QE camera movement now runs in its own `requestAnimationFrame`
  loop with `scene.requestRender()` (postRender no longer drives movement while
  idle) and cancels on unmount.
- Flat tiers keep `globe.enableLighting = false`; manual render requests added
  for highlight/draw state changes and cleanup; viewer-destroyed guards added to
  cleanup paths (`isDestroyed()`) so route teardown cannot touch a destroyed
  scene.
- Demo GLB house effect now triggers on `nearGround` state (previously only
  `graphicsTier`), gated to demo mode only.
- `LeafletMap.tsx`: memoized parcel rings and `preferCanvas: true`.

Measured bundle after changes (check-bundle): entry **332.3 KB gz**, initial
**339.4 KB gz**, lazy Cesium **1072.0 KB gz**, total **1930.7 KB gz** — all
within budget. IDL JSON snapshots in `terra-web/src/idl/` were re-synced from
`terra-core/idl/` (registry 181/84/169/278; identity 20/5/18/43).

## Validation

- Frontend: `tsc -b --noEmit` clean, `eslint .` clean, `vitest run`
  **154/154** (15 files), production `vite build` + `postbuild.mjs` +
  `check-bundle.mjs` PASS.
- Browser verification on local preview (`:4173`), dev server (`:5173`), and
  live Pages (`773c977`, run `49676568804`): live mode shows empty/error state
  with hint + switch (no demo banner); demo mode shows 12 parcels/buildings
  with banner; `/parcels-map` demo shows 12 parcels and canvas map; mode
  persists across routes via localStorage. After `773c977`, the live status
  readout shows `idle` when Cesium request-on-demand is asleep instead of a
  false low FPS / tier downgrade.
- Follow-up `773c977`: `FpsWatchdog` now treats sparse on-demand frames (<6
  recent samples or >500 ms since last render) as `idle`, avoiding false fps
  readouts and unnecessary auto-tier downgrade observed on live Pages before
  the fix; frontend tsc/eslint/tests/build rerun clean. CI run `49676568589`
  completed green across all jobs for `773c977` (Frontend, API build/tests,
  On-chain Program Tests, Secret Scan, Localnet Lifecycle E2E); Pages run
  `49676568804` deployed `773c977` and live mode/demo banner were verified.
- No backend/on-chain changes; prior hosted smoke 14/14 applies unchanged.

## Workspace/documentation truth sync

- Removed stray untracked agent-workspace metadata (config + old plan) and
  external tool/agent references: dead ignore patterns in `.gitignore`, editor
  chat auto-approve block in `.vscode/settings.json`, tool-named auditor lines
  in `DEEP_AUDIT_REPORT.md`/`terra-core/SECURITY.md`, and external temp paths
  in historical Book notes.
- Synced active docs to real code/operations: root `README.md`,
  `terra-web/README.md`, `terra-core/README.md`, `docs/VISION.md`,
  `docs/deployment-runbook.md`, `docs/devnet-smoke-test.md`,
  `terra-core/SECURITY.md`, `DEEP_AUDIT_REPORT.md`,
  `docs/book-of-intents/{OPEN_QUESTIONS,ROADMAP,RISK_REGISTER,REQUIREMENTS_TRACEABILITY,IMPLEMENTATION_STATUS,SUMMARY,BOOK_OF_INTENTS,AGENT_GUIDE,CHANGELOG}.md`,
  and `work/CURRENT.md`. Historical sprint records keep their dates but no
  longer claim uncommitted/not-deployed states without the Sprint 080/081
  deployment context.
