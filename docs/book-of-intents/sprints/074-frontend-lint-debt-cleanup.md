# Sprint 074 — Frontend lint debt cleared; ESLint CI gate

Date: 2026-12-15. The frontend accumulated 27 ESLint errors and 10 warnings
across 9 files after the React 19 / eslint-plugin-react-hooks v7 upgrade. This
sprint clears every diagnostic through type and lifecycle fixes (no
`eslint-disable` added) and makes ESLint a required CI step so the debt cannot
return. No protocol or backend code changed.

## Fixes by file

- `src/lib/runtime.ts`: replaced `any` with shared types — `JsonValue` for
  arbitrary JSON (`transform`, `global_transform`, `capabilities`,
  `resource_receipt`), `SpatialExtent` for GeoJSON polygon extents, and
  `FetchedAsset` for fetched component bytes + placement.
- `src/lib/globeEnv.ts`: moved pure `parcelFocus` to module scope (was used by
  the `focus` state initializer before its declaration), declared `viewMode`
  state before the `setViewMode` callback, used `FetchedAsset`, and added the
  `refreshOffChain`/`loadStats` effect dependencies.
- `src/lib/lifecycle.ts`: typed the dynamic Anchor account namespace lookup via
  `unknown` instead of `any`.
- `src/lib/wallet.tsx`: wrapped the conditional e2e `activeSignAllTransactions`
  callback in `useMemo` so the `anchorWallet` memo dependencies are stable.
- `src/components/console/ChainLifecyclePanel.tsx`: balance loading effect now
  fetches with a cancellation guard and sets state only in promise callbacks;
  disconnected wallets render no balance via derived `shownBalance` instead of
  synchronous setState in the effect.
- `src/components/map/TerraGlobe.tsx`: typed `fetchedAssets`/`transform` with
  `FetchedAsset`/`JsonValue` and validated that a transform is a 16-number
  matrix (a malformed/object value now falls back to the footprint centroid);
  removed render-time writes to `fetchedNodesRef` (effect builds a local `Set`;
  fixes React Compiler refs error); copied model/primitive/blob-URL refs to
  effect-local variables for cleanup.
- `src/pages/GlobePage.tsx`: used `FetchedAsset` types; replaced the
  `return` inside `finally` with a conditional `setSceneResolving(false)`;
  removed unnecessary imported-function/`t` effect dependencies.
- `src/pages/VerifierPage.tsx`: extracted `verifyBundle` helper; load/verify
  effect is an async IIFE with cancellation guard (no sync setState, no
  use-before-declare); `runVerification` is a plain async handler (no manual
  `useCallback` for React Compiler to preserve).
- `src/pages/WorkerConsolePage.tsx`: added `t` dependencies to the loaders;
  replaced `Date.now()` in component scope with a module `timestamp()` helper;
  initial load effect uses an async IIFE with cancellation and starts in the
  loading state; replaced the `trim() && JSON.parse(...)` expression statement
  with an `if`.

## CI

`.github/workflows/ci.yml` frontend job runs `pnpm lint` after dependency
install and before the TypeScript check.

## Verification (executed locally 2026-12-15)

| Gate | Result |
| --- | --- |
| `cd terra-web && ./node_modules/.bin/eslint .` | **0 errors, 0 warnings** |
| `./node_modules/.bin/tsc -b --noEmit` | clean |
| `./node_modules/.bin/vitest run` | **143/143 passed** (13 files) |
| `./node_modules/.bin/tsc -b && ./node_modules/.bin/vite build && node scripts/postbuild.mjs && node scripts/check-bundle.mjs` | PASS — entry 330.5 KB gz, initial 337.5 KB gz (≤360), Cesium lazy 1072.0 KB gz (≤1200), total 1915.4 KB gz (≤1950) |

## Gaps / next

- CI has not yet run on this commit: workflows trigger on `main` pushes / PRs
  and this work lands on `dev`; the lint step is verified by the local gate.
- `pnpm` is not installed on this dev box; the equivalent local binaries were
  run directly from `terra-web/node_modules/.bin`.
