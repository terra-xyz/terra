// Static asset URLs served from `public/`.
//
// Vite's `base` is `/` on Vercel and locally, and may be a subpath on other
// static hosts, so every runtime fetch of a bundled asset must go through
// `import.meta.env.BASE_URL` instead of an absolute root path.
export function assetUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`
}
