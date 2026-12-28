import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  bboxContains,
  findSnapshotEntry,
  loadBundledSnapshot,
  resetSnapshotCache,
  snapshotDigestMatches,
} from './snapshot'
import { sha256Hex } from '../claims'
import type { OpenDataSnapshotArtifact, OpenDataSnapshotManifest } from './types'

const here = dirname(fileURLToPath(import.meta.url))
const publicDir = resolve(here, '../../../public')

const parisBbox = { minx: 2.345, miny: 48.852, maxx: 2.358, maxy: 48.86 }

function manifestFor(artifactId: string, sha256: string): OpenDataSnapshotManifest {
  return {
    schemaVersion: 1,
    generatedAt: '2026-12-28T00:00:00.000Z',
    artifacts: [
      {
        id: artifactId,
        provider: 'ign-cadastre',
        kind: 'parcels',
        path: 'open-data/test-parcels.json',
        bbox: { minx: 2.34, miny: 48.85, maxx: 2.36, maxy: 48.86 },
        retrievedAt: '2026-12-28T00:00:00.000Z',
        license: 'IGN test licence',
        attribution: 'IGN test',
        adapterVersion: 'ign-cadastre-v3',
        sha256,
        featureCount: 1,
      },
    ],
  }
}

function artifactFor(artifactId: string): OpenDataSnapshotArtifact<Record<string, unknown>> {
  return {
    schemaVersion: 1,
    artifactId,
    provider: 'ign-cadastre',
    kind: 'parcels',
    bbox: { minx: 2.34, miny: 48.85, maxx: 2.36, maxy: 48.86 },
    retrievedAt: '2026-12-28T00:00:00.000Z',
    license: 'IGN test licence',
    attribution: 'IGN test',
    sourceUrl: 'https://apicarto.ign.fr/api/cadastre/parcelle',
    adapterVersion: 'ign-cadastre-v3',
    features: [{ id: 'ign:TEST', name: 'TEST' }],
    featureMeta: {
      'ign:TEST': { recordId: 'ign:TEST', attributes: { idu: 'TEST' } },
    },
  }
}

describe('bundled snapshot manifest helpers', () => {
  it('bboxContains only accepts queries fully inside the artifact AOI', () => {
    const outer = { minx: 2.34, miny: 48.85, maxx: 2.36, maxy: 48.86 }
    expect(bboxContains(outer, parisBbox)).toBe(true)
    expect(bboxContains(outer, outer)).toBe(true)
    expect(bboxContains(outer, { ...parisBbox, maxx: 2.4 })).toBe(false)
    expect(bboxContains(outer, { ...parisBbox, miny: 48.8 })).toBe(false)
  })

  it('findSnapshotEntry matches provider, kind and bbox containment', () => {
    const manifest = manifestFor('a1', '0'.repeat(64))
    expect(findSnapshotEntry(manifest, 'ign-cadastre', 'parcels', parisBbox)?.id).toBe('a1')
    expect(findSnapshotEntry(manifest, 'overpass', 'parcels', parisBbox)).toBeNull()
    expect(findSnapshotEntry(manifest, 'ign-cadastre', 'buildings', parisBbox)).toBeNull()
    expect(
      findSnapshotEntry(manifest, 'ign-cadastre', 'parcels', {
        minx: 2.3,
        miny: 48.8,
        maxx: 2.4,
        maxy: 48.9,
      }),
    ).toBeNull()
  })

  it('snapshotDigestMatches compares lowercased hex digests', async () => {
    const digest = await sha256Hex('hello')
    expect(await snapshotDigestMatches('hello', digest)).toBe(true)
    expect(await snapshotDigestMatches('hello', digest.toUpperCase())).toBe(true)
    expect(await snapshotDigestMatches('goodbye', digest)).toBe(false)
  })
})

describe('loadBundledSnapshot', () => {
  beforeEach(() => {
    resetSnapshotCache()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    resetSnapshotCache()
  })

  it('verifies artifact SHA-256 and schema, and labels results bundled-fallback', async () => {
    const artifact = artifactFor('a1')
    const artifactText = JSON.stringify(artifact)
    const digest = await sha256Hex(artifactText)
    const manifestText = JSON.stringify(manifestFor('a1', digest))
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/open-data/index.json')) {
        return new Response(manifestText, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.endsWith('/open-data/test-parcels.json')) {
        return new Response(artifactText, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('not found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const loaded = await loadBundledSnapshot<Record<string, unknown>>(
      'ign-cadastre',
      'parcels',
      parisBbox,
    )
    expect(loaded).not.toBeNull()
    expect(loaded!.meta).toMatchObject({
      manifestArtifactId: 'a1',
      artifactSha256: digest,
      verified: true,
      path: 'open-data/test-parcels.json',
    })
    expect(loaded!.meta.manifestSha256).toBe(await sha256Hex(manifestText))
    expect(loaded!.result.cacheStatus).toBe('bundled-fallback')
    expect(loaded!.result.features).toHaveLength(1)
    expect(loaded!.result.featureMeta?.['ign:TEST'].attributes).toEqual({ idu: 'TEST' })
    expect(loaded!.result.adapterVersion).toBe('ign-cadastre-v3')
  })

  it('rejects an artifact whose SHA-256 does not match the manifest', async () => {
    const artifactText = JSON.stringify(artifactFor('a1'))
    const manifestText = JSON.stringify(manifestFor('a1', 'f'.repeat(64)))
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/open-data/index.json')) {
        return new Response(manifestText, { status: 200 })
      }
      return new Response(artifactText, { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    await expect(
      loadBundledSnapshot('ign-cadastre', 'parcels', parisBbox),
    ).rejects.toThrow(/digest mismatch/)
  })

  it('rejects a schema-invalid manifest and a schema-invalid artifact', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ schemaVersion: 2 }), { status: 200 })),
    )
    await expect(loadBundledSnapshot('ign-cadastre', 'parcels', parisBbox)).rejects.toThrow(
      /manifest schema is invalid/,
    )

    resetSnapshotCache()
    const artifactText = JSON.stringify({ schemaVersion: 1, artifactId: 'other', features: [] })
    const digest = await sha256Hex(artifactText)
    const manifestText = JSON.stringify(manifestFor('a1', digest))
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = String(input)
        if (url.endsWith('/open-data/index.json')) {
          return new Response(manifestText, { status: 200 })
        }
        return new Response(artifactText, { status: 200 })
      }),
    )
    await expect(loadBundledSnapshot('ign-cadastre', 'parcels', parisBbox)).rejects.toThrow(
      /schema mismatch/,
    )
  })

  it('returns null when the manifest is absent (404) or the bbox is not covered', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response('missing', { status: 404 })),
    )
    await expect(
      loadBundledSnapshot('ign-cadastre', 'parcels', parisBbox),
    ).resolves.toBeNull()

    resetSnapshotCache()
    const manifestText = JSON.stringify(manifestFor('a1', '0'.repeat(64)))
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response(manifestText, { status: 200 })),
    )
    const outside = { minx: 11.5, miny: 3.84, maxx: 11.51, maxy: 3.85 }
    await expect(loadBundledSnapshot('ign-cadastre', 'parcels', outside)).resolves.toBeNull()
  })
})

describe('committed public smoke snapshot artifacts', () => {
  it('manifest schema, entries and SHA-256 digests match the committed files', async () => {
    const manifestPath = resolve(publicDir, 'open-data/index.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as OpenDataSnapshotManifest
    expect(manifest.schemaVersion).toBe(1)
    expect(Array.isArray(manifest.artifacts)).toBe(true)
    expect(manifest.artifacts.length).toBeGreaterThanOrEqual(2)

    const providers = manifest.artifacts.map((a) => `${a.provider}:${a.kind}`)
    expect(providers).toContain('ign-cadastre:parcels')
    expect(providers).toContain('overpass:buildings')

    for (const entry of manifest.artifacts) {
      expect(entry.path.startsWith('open-data/')).toBe(true)
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(entry.bbox.minx).toBeLessThan(entry.bbox.maxx)
      expect(entry.bbox.miny).toBeLessThan(entry.bbox.maxy)
      expect(entry.license.length).toBeGreaterThan(0)
      expect(entry.adapterVersion.length).toBeGreaterThan(0)
      const text = readFileSync(resolve(publicDir, entry.path), 'utf8')
      expect(await sha256Hex(text)).toBe(entry.sha256)
      const artifact = JSON.parse(text) as OpenDataSnapshotArtifact<unknown>
      expect(artifact.schemaVersion).toBe(1)
      expect(artifact.artifactId).toBe(entry.id)
      expect(artifact.provider).toBe(entry.provider)
      expect(artifact.kind).toBe(entry.kind)
      expect(artifact.features).toHaveLength(entry.featureCount)
    }
  })
})
