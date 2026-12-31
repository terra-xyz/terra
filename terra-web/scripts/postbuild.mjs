#!/usr/bin/env node
// Static-host SPA fallback post-build step (Vercel rewrites in vercel.json;
// 404.html/.nojekyll keep optional static hosts and GitHub Pages-compatible
// mirrors usable). Copying index.html to 404.html lets deep links load the app
// on hosts without a rewrite rule; BrowserRouter resolves the route from the
// unchanged address bar.

import { copyFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { prerenderShares } from './prerender-shares.mjs'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const index = join(dist, 'index.html')

if (!existsSync(index)) {
  console.error(`FAIL  ${index} missing — run \`vite build\` first`)
  process.exit(1)
}

copyFileSync(index, join(dist, '404.html'))
writeFileSync(join(dist, '.nojekyll'), '')
console.log('postbuild: wrote dist/404.html (SPA fallback) and dist/.nojekyll')

// One prerendered static share page for the pilot parcel (OG/Twitter meta +
// PNG card for WhatsApp/X crawlers that never execute the SPA).
try {
  prerenderShares({ distDir: dist })
} catch (error) {
  console.error(
    `FAIL  prerender share page: ${error instanceof Error ? error.message : String(error)}`,
  )
  process.exit(1)
}
