// Bundled AOI snapshot manifest loader + digest verification.
// Snapshots are fallbacks for a small committed AOI (central Paris) when the
// live provider fails or returns an empty result. Every artifact is checked
// against its manifest SHA-256 before use and always labelled
// `bundled-fallback` so stale/offline data is never mistaken for a live query.

import type { BboxQuery } from '../api'
import { assetUrl } from '../assets'
import { sha256Hex } from '../claims'
import { fetchJson } from './cache'
import type {
  OpenDataSnapshotArtifact,
  OpenDataSnapshotEntry,
  OpenDataSnapshotManifest,
  OpenDataSnapshotMeta,
  OpenDataSourceResult,
} from './types'

export const SNAPSHOT_MANIFEST_PATH = 'open-data/index.json'

interface CachedManifest {
  manifest: OpenDataSnapshotManifest
  sha256: string
}

let manifestCache: CachedManifest | null = null
const artifactCache = new Map<string, { artifact: OpenDataSnapshotArtifact<unknown>; sha256: string }>()

/** Test helper: clear module-level snapshot caches. */
export function resetSnapshotCache(): void {
  manifestCache = null
  artifactCache.clear()
}

export function snapshotDigestMatches(text: string, expectedSha256: string): Promise<boolean> {
  return sha256Hex(text).then((actual) => actual === expectedSha256.toLowerCase())
}

export function bboxContains(outer: BboxQuery, inner: BboxQuery, eps = 1e-9): boolean {
  return (
    inner.minx >= outer.minx - eps &&
    inner.maxx <= outer.maxx + eps &&
    inner.miny >= outer.miny - eps &&
    inner.maxy <= outer.maxy + eps
  )
}

async function loadManifest(signal?: AbortSignal): Promise<CachedManifest | null> {
  if (manifestCache) return manifestCache
  const url = assetUrl(SNAPSHOT_MANIFEST_PATH)
  try {
    const { data, text } = await fetchJson<OpenDataSnapshotManifest>(url, {
      signal,
      timeoutMs: 10000,
      retries: 1,
      retryBaseMs: 150,
    })
    if (!data || data.schemaVersion !== 1 || !Array.isArray(data.artifacts)) {
      throw new Error('Snapshot manifest schema is invalid')
    }
    const sha256 = await sha256Hex(text)
    manifestCache = { manifest: data, sha256 }
    return manifestCache
  } catch (err) {
    // A missing manifest simply means no bundled snapshots are deployed.
    if (err instanceof Error && /HTTP 404/.test(err.message)) return null
    throw err
  }
}

export function findSnapshotEntry(
  manifest: OpenDataSnapshotManifest,
  provider: string,
  kind: 'parcels' | 'buildings',
  bbox: BboxQuery,
): OpenDataSnapshotEntry | null {
  return (
    manifest.artifacts.find(
      (entry) =>
        entry.provider === provider &&
        entry.kind === kind &&
        bboxContains(entry.bbox, bbox),
    ) ?? null
  )
}

/**
 * Load and verify a bundled snapshot result for the requested provider/kind
 * and bbox. Returns null when no manifest or no artifact covers the query.
 * Throws when an artifact fails its SHA-256/schema verification.
 */
export async function loadBundledSnapshot<T>(
  provider: string,
  kind: 'parcels' | 'buildings',
  bbox: BboxQuery,
  signal?: AbortSignal,
): Promise<{ result: OpenDataSourceResult<T>; meta: OpenDataSnapshotMeta } | null> {
  const cachedManifest = await loadManifest(signal)
  if (!cachedManifest) return null
  const entry = findSnapshotEntry(cachedManifest.manifest, provider, kind, bbox)
  if (!entry) return null

  let cached = artifactCache.get(entry.id)
  if (!cached || cached.sha256 !== entry.sha256) {
    const url = assetUrl(entry.path)
    const { data, text } = await fetchJson<OpenDataSnapshotArtifact<T>>(url, {
      signal,
      timeoutMs: 15000,
      retries: 1,
      retryBaseMs: 150,
    })
    const digest = await sha256Hex(text)
    if (digest !== entry.sha256.toLowerCase()) {
      throw new Error(
        `Bundled snapshot digest mismatch for ${entry.id}: expected ${entry.sha256}, got ${digest}`,
      )
    }
    if (
      !data ||
      data.schemaVersion !== 1 ||
      data.artifactId !== entry.id ||
      !Array.isArray(data.features)
    ) {
      throw new Error(`Bundled snapshot schema mismatch for ${entry.id}`)
    }
    cached = { artifact: data as OpenDataSnapshotArtifact<unknown>, sha256: digest }
    artifactCache.set(entry.id, cached)
  }

  const artifact = cached.artifact as OpenDataSnapshotArtifact<T>
  const meta: OpenDataSnapshotMeta = {
    manifestArtifactId: entry.id,
    manifestSha256: cachedManifest.sha256,
    artifactSha256: entry.sha256,
    verified: true,
    path: entry.path,
  }
  const result: OpenDataSourceResult<T> = {
    features: artifact.features,
    retrievedAt: artifact.retrievedAt,
    sourceId: artifact.provider,
    sourceUrl: artifact.sourceUrl,
    license: artifact.license,
    attribution: artifact.attribution,
    rawPayloadSha256: artifact.rawPayloadSha256,
    adapterVersion: artifact.adapterVersion,
    cacheStatus: 'bundled-fallback',
    featureMeta: artifact.featureMeta,
    snapshot: meta,
  }
  return { result, meta }
}
