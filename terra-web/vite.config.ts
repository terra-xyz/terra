import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { copyFileSync, mkdirSync, readdirSync, statSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// --- Cesium static asset handling -----------------------------------------
// CesiumJS must be served its Workers/Assets/ThirdParty/Widgets from a base
// URL. We copy them from the installed package into public/cesium (gitignored)
// so both `vite dev` and `vite build` can resolve them via CESIUM_BASE_URL.
const root = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const cesiumPkg = join(dirname(require.resolve('cesium/package.json')), 'Build', 'Cesium')
const publicCesium = join(root, 'public', 'cesium')

function copyDir(src: string, dest: string) {
  if (!existsSync(src)) return
  for (const entry of readdirSync(src)) {
    const s = join(src, entry)
    const d = join(dest, entry)
    if (statSync(s).isDirectory()) copyDir(s, d)
    else {
      mkdirSync(dirname(d), { recursive: true })
      copyFileSync(s, d)
    }
  }
}

function cesiumStaticPlugin(): Plugin {
  return {
    name: 'terra:cesium-static',
    buildStart() {
      for (const dir of ['Workers', 'Assets', 'ThirdParty', 'Widgets']) {
        copyDir(join(cesiumPkg, dir), join(publicCesium, dir))
      }
    },
  }
}

// @coral-xyz/anchor/dist/browser/index.js inlines cross-fetch's browser ponyfill,
// which assigns `this.fetch = false` on an object whose prototype is `window`.
// In strict mode, that throws `TypeError: Cannot set property fetch of #<Window>
// which has only a getter` when Window.fetch is getter-only.
function patchAnchorFetchPonyfill(code: string): string | null {
  if (!code.includes('this.fetch = false')) return null
  return code
    .replace(
      /\bthis\.fetch\s*=\s*false;/g,
      "Object.defineProperty(this, 'fetch', { value: false, writable: true, configurable: true });",
    )
    .replace(
      /\bthis\.DOMException\s*=\s*global\.DOMException;/g,
      "Object.defineProperty(this, 'DOMException', { value: global.DOMException, writable: true, configurable: true });",
    )
}

function anchorFetchFixPlugin(): Plugin {
  return {
    name: 'terra:anchor-fetch-fix',
    transform(code, id) {
      if (!id.includes('@coral-xyz/anchor') && !id.includes('cross-fetch')) return null
      const patched = patchAnchorFetchPonyfill(code)
      return patched === null ? null : { code: patched, map: null }
    },
  }
}

// Optional external Terra API proxy target when TERRA_API_TARGET is configured.
const apiProxyTarget = process.env.TERRA_API_TARGET?.trim()

// Vercel production serves the app at the root (`/`). TERRA_BASE_PATH is kept
// for optional subpath static hosts; local dev and previews stay at `/`.
const base = process.env.TERRA_BASE_PATH || '/'

// https://vite.dev/config/
export default defineConfig({
  base,
  define: {
    // Vite only exposes VITE_* env vars to import.meta.env. Vercel sets
    // VERCEL=1 at build time; expose it so constants.ts can detect the
    // platform and route API calls through /api/v1 Vercel Functions.
    'import.meta.env.VERCEL': JSON.stringify(process.env.VERCEL),
    'import.meta.env.VERCEL_URL': JSON.stringify(process.env.VERCEL_URL),
  },
  plugins: [react(), cesiumStaticPlugin(), anchorFetchFixPlugin()],
  resolve: {
    dedupe: [
      'react',
      'react-dom',
      '@solana/wallet-adapter-react',
      '@solana/wallet-adapter-react-ui',
      '@solana/wallet-adapter-base',
      '@solana/web3.js',
    ],
  },
  optimizeDeps: {
    rolldownOptions: {
      plugins: [
        {
          name: 'terra:anchor-fetch-fix-optimize',
          transform(code: string, id: string) {
            if (!id.includes('@coral-xyz/anchor') && !id.includes('cross-fetch')) return null
            const patched = patchAnchorFetchPonyfill(code)
            return patched === null ? null : { code: patched, map: null }
          },
        },
      ],
    },
  },
  build: {
    target: 'es2022',
    // No chunk size warning limit — Vercel does not enforce a per-chunk
    // size cap for static assets. Chunks are limited only by the overall
    // static file upload quota (100 MB Hobby / 1 GB Pro) and build time.
    rollupOptions: {
      output: {
        // R-012 bundle-discipline tuning: grouping the icon set, verification
        // modules, and a few small lazy route families removes per-chunk gzip
        // overhead without raising the existing budgets. Lazy route and Cesium
        // isolation stay intact because dependencies are not pulled in
        // recursively (includeDependenciesRecursively: false).
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            {
              name: 'icons',
              test: /node_modules[\\/]lucide-react[\\/]/,
              priority: 10,
            },
            {
              name: 'verification',
              test: /src[\\/](?:lib[\\/](?:verificationState|useVerificationStates|proofSnapshot|urlState)|components[\\/](?:verification|claims[\\/]ClaimEvidenceList|ui[\\/]DesignKit))/,
              priority: 9,
            },
            {
              name: 'atlas-panels',
              test: /src[\\/]components[\\/]atlas[\\/](?:AssetInspector|LayersPanel|InvestorTour|ProvenancePanel|WalletPanel)\.tsx$/,
              priority: 8,
            },
            {
              name: 'lab-visuals',
              test: /src[\\/]components[\\/]lab[\\/](?:ElevationCrossSection|IsoLandSkeleton|LandViewer)\.tsx$/,
              priority: 7,
            },
            {
              name: 'lab-core',
              test: /src[\\/]lib[\\/](?:labStore|lifecyclePlan|mvpVerifier|runtime)\.ts$/,
              priority: 7,
            },
            {
              name: 'network',
              test: /src[\\/](?:pages[\\/]NetworkPage\.tsx|components[\\/]network[\\/]|lib[\\/]networkGeo\.ts$)/,
              priority: 8,
            },
            {
              name: 'signin',
              test: /src[\\/]pages[\\/]SignInPage\.tsx$/,
              priority: 8,
            },
            {
              name: 'shared-geo',
              test: /src[\\/]lib[\\/](?:tdun|spatial|terrain|lod|program|activityStore)\.ts$/,
              priority: 8,
            },
            {
              name: 'parcel-claims',
              test: /src[\\/]pages[\\/](?:ClaimsBoardPage|ParcelPublicPage)\.tsx$/,
              priority: 8,
            },
            {
              name: 'secondary-pages',
              test: /src[\\/]pages[\\/](?:DisputeGovernancePage|ParcelsMapPage|WorkerConsolePage|ZKIdentityPage|EscrowFlowPage|LandDetailPage|PqPage|VerifierPage|PasskeyWalletPage|MvpFlowPage)\.tsx$/,
              priority: 6,
            },
          ],
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    proxy: apiProxyTarget
      ? {
          '/api': {
            target: apiProxyTarget,
            changeOrigin: true,
          },
          '/health': {
            target: apiProxyTarget,
            changeOrigin: true,
          },
        }
      : undefined,
  },
})
