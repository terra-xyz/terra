import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  TERRAIN_METADATA,
  boundsIntersect,
  decodePilotGrid,
  pilotTileIntersects,
  sampleHeightmap,
  samplePilotTile,
  terrainAttemptOrder,
  type PilotManifest,
  type PilotTile,
} from './terrainProviders'

describe('terrain provider selection and metadata', () => {
  it('keeps zero-budget defaults and documents DSM/source limitations', () => {
    expect(TERRAIN_METADATA.keyless.attribution).toContain('OpenStreetMap')
    expect(TERRAIN_METADATA.keyless.notes).toContain('no SLA')
    expect(TERRAIN_METADATA.pilot.modelType).toBe('DSM')
    expect(TERRAIN_METADATA.pilot.attribution).toContain('Copernicus DEM GLO-30')
    expect(TERRAIN_METADATA.pilot.notes).toContain('not survey')
    expect(TERRAIN_METADATA.flat.modelType).toBe('none')
  })

  it('orders fallbacks without ever requiring an ion token', () => {
    expect(terrainAttemptOrder('flat', { hasIonToken: true, tierTerrain: true })).toEqual([])
    expect(terrainAttemptOrder('pilot', { hasIonToken: true, tierTerrain: true })).toEqual(['pilot'])
    expect(terrainAttemptOrder('auto', { hasIonToken: false, tierTerrain: false })).toEqual([])
    expect(terrainAttemptOrder('auto', { hasIonToken: false, tierTerrain: true })).toEqual([
      'keyless',
      'pilot',
    ])
    expect(terrainAttemptOrder('global', { hasIonToken: true, tierTerrain: false })).toEqual([
      'ion',
      'keyless',
      'pilot',
    ])
  })
})

describe('static Copernicus pilot heightmap sampling', () => {
  const bounds: [number, number, number, number] = [0, 0, 1, 1]
  // row-major north→south, west→east
  const grid = [10, 20, 30, 40]

  it('bilinearly samples corners, centre and rejects out-of-bounds points', () => {
    expect(sampleHeightmap(grid, 2, 2, bounds, 0, 1)).toBeCloseTo(10)
    expect(sampleHeightmap(grid, 2, 2, bounds, 1, 1)).toBeCloseTo(20)
    expect(sampleHeightmap(grid, 2, 2, bounds, 0, 0)).toBeCloseTo(30)
    expect(sampleHeightmap(grid, 2, 2, bounds, 1, 0)).toBeCloseTo(40)
    expect(sampleHeightmap(grid, 2, 2, bounds, 0.5, 0.5)).toBeCloseTo(25)
    expect(sampleHeightmap(grid, 2, 2, bounds, -0.1, 0.5)).toBeNull()
    expect(sampleHeightmap(grid, 2, 2, bounds, 0.5, 1.1)).toBeNull()
  })

  it('samples a pilot tile grid and leaves non-pilot areas flat', () => {
    const tile: PilotTile = {
      id: 'test',
      name: 'Test',
      file: 'test.bin',
      width: 2,
      height: 2,
      bounds: [0, 0, 1, 1],
    }
    const inside = samplePilotTile([{ tile, grid }], [0, 0, 1, 1], 3, 3)
    expect(inside).toHaveLength(9)
    expect(inside[0]).toBeCloseTo(10)
    expect(inside[2]).toBeCloseTo(20)
    expect(inside[8]).toBeCloseTo(40)
    const outside = samplePilotTile([{ tile, grid }], [10, 10, 11, 11], 3, 3)
    expect(Array.from(outside)).toEqual(new Array(9).fill(0))
    expect(boundsIntersect(tile.bounds, [0.5, 0.5, 2, 2])).toBe(true)
    expect(boundsIntersect(tile.bounds, [2, 2, 3, 3])).toBe(false)
    expect(pilotTileIntersects([tile], [2, 2, 3, 3])).toBe(false)
  })

  it('decodes little-endian int16 bytes into height values', () => {
    const buffer = new Int16Array([707, 413]).buffer
    expect(Array.from(decodePilotGrid(buffer))).toEqual([707, 413])
  })

  it('ships the Yaoundé and Zurich pilot grids with valid checksums', () => {
    const manifestPath = fileURLToPath(
      new URL('../../public/terrain/pilot/index.json', import.meta.url),
    )
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as PilotManifest
    expect(manifest.modelType).toBe('DSM')
    expect(manifest.attribution).toContain('Copernicus DEM GLO-30')
    expect(manifest.tiles.map((tile) => tile.id)).toEqual(['yaounde', 'zurich'])
    for (const tile of manifest.tiles) {
      const bytes = readFileSync(
        fileURLToPath(new URL(`../../public/terrain/pilot/${tile.file}`, import.meta.url)),
      )
      expect(bytes.byteLength).toBe(tile.width * tile.height * 2)
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(tile.sha256)
      expect(tile.maxHeightM).toBeGreaterThan(tile.minHeightM ?? 0)
    }
  })
})
