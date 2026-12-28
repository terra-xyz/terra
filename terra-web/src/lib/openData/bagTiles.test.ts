import { describe, expect, it } from 'vitest'
import {
  BAG_ATTRIBUTION,
  BAG_COVERAGE_BBOX,
  BAG_LICENSE,
  BAG_LICENSE_URL,
  BAG_SHOWCASE_FOCUS,
  BAG_TILESET_URL,
  BAG_TILESET_VERSION,
  bagAttributionLine,
  bagTilesCoverage,
  bagTilesetUrlForBbox,
  extractTilesetMetadata,
} from './bagTiles'

describe('3DBAG pinned tileset configuration', () => {
  it('pins a released tileset URL and required attribution', () => {
    expect(BAG_TILESET_VERSION).toBe('v20261215')
    expect(BAG_TILESET_URL).toBe(
      'https://data.3dbag.nl/v20261215/cesium3dtiles/lod22/tileset.json',
    )
    expect(BAG_LICENSE).toBe('CC BY 4.0')
    expect(BAG_LICENSE_URL).toContain('creativecommons.org/licenses/by/4.0')
    expect(BAG_ATTRIBUTION).toContain('3DBAG')
    expect(BAG_ATTRIBUTION).toContain('TU Delft')
    expect(BAG_ATTRIBUTION).toContain('3DGI')
    expect(bagAttributionLine()).toContain('CC BY 4.0')
  })

  it('targets central Amsterdam inside the conservative Netherlands coverage box', () => {
    expect(BAG_COVERAGE_BBOX.minx).toBeLessThan(BAG_SHOWCASE_FOCUS.longitude)
    expect(BAG_COVERAGE_BBOX.maxx).toBeGreaterThan(BAG_SHOWCASE_FOCUS.longitude)
    expect(BAG_COVERAGE_BBOX.miny).toBeLessThan(BAG_SHOWCASE_FOCUS.latitude)
    expect(BAG_COVERAGE_BBOX.maxy).toBeGreaterThan(BAG_SHOWCASE_FOCUS.latitude)
  })
})

describe('3DBAG coverage gating', () => {
  const amsterdam = { minx: 4.89, miny: 52.36, maxx: 4.92, maxy: 52.38 }
  const paris = { minx: 2.34, miny: 48.85, maxx: 2.36, maxy: 48.86 }
  const yaounde = { minx: 11.49, miny: 3.84, maxx: 11.51, maxy: 3.86 }

  it('covers the Netherlands and returns the pinned URL only inside it', () => {
    expect(bagTilesCoverage(amsterdam)).toEqual({ covered: true, reason: 'inside-nl' })
    expect(bagTilesetUrlForBbox(amsterdam)).toBe(BAG_TILESET_URL)
  })

  it('rejects viewports outside the Netherlands', () => {
    expect(bagTilesCoverage(paris)).toEqual({ covered: false, reason: 'outside-nl' })
    expect(bagTilesCoverage(yaounde)).toEqual({ covered: false, reason: 'outside-nl' })
    expect(bagTilesetUrlForBbox(paris)).toBeNull()
    expect(bagTilesetUrlForBbox(yaounde)).toBeNull()
  })

  it('uses the viewport centre for partial-overlap decisions', () => {
    // Mostly France with a small overlap of the NL box: centre (2.7, 50.5) is outside.
    const straddling = { minx: 2.0, miny: 50.0, maxx: 3.4, maxy: 51.0 }
    expect(bagTilesCoverage(straddling).covered).toBe(false)
    // A viewport centred inside NL stays covered even when its edges cross borders.
    const centredInNl = { minx: 2.0, miny: 50.0, maxx: 7.6, maxy: 53.0 }
    expect(bagTilesCoverage(centredInNl).covered).toBe(true)
  })
})

describe('extractTilesetMetadata', () => {
  it('returns provider properties from a Cesium feature without synthesising identity', () => {
    const props: Record<string, unknown> = {
      identificatie: 'NL.IMBAG.Pand.0363100012061164',
      height: 21.4,
      roof_height: null,
    }
    const feature = {
      getPropertyIds: () => Object.keys(props),
      getProperty: (id: string) => props[id],
    }
    const result = extractTilesetMetadata(feature)
    expect(result).not.toBeNull()
    expect(result!.source).toBe('3dbag')
    expect(Object.keys(result!.properties).sort()).toEqual(['height', 'identificatie'])
    expect(result!.properties.height).toBe('21.4')
    expect(result!.properties.identificatie).toBe('NL.IMBAG.Pand.0363100012061164')
    // No fabricated parcel/owner/verification fields.
    expect(result!.properties.parcel_id).toBeUndefined()
    expect(result!.properties.owner).toBeUndefined()
    expect(result!.properties.verification).toBeUndefined()
  })

  it('truncates very long values and skips prototype-polluting keys', () => {
    const long = 'x'.repeat(500)
    const feature = {
      getPropertyIds: () => ['description', '__proto__', 'constructor', 'prototype'],
      getProperty: (id: string) => (id === 'description' ? long : 'bad'),
    }
    const result = extractTilesetMetadata(feature)
    expect(result).not.toBeNull()
    expect(Object.keys(result!.properties)).toEqual(['description'])
    expect(result!.properties.description.length).toBeLessThanOrEqual(300)
    expect(result!.properties.description.endsWith('…')).toBe(true)
  })

  it('accepts simple wrapper objects with a properties map', () => {
    const result = extractTilesetMetadata({
      properties: { b3_h_dak_max: 14.2, function: 'residential' },
    })
    expect(result?.properties).toEqual({ b3_h_dak_max: '14.2', function: 'residential' })
  })

  it('returns null when nothing metadata-like is present', () => {
    expect(extractTilesetMetadata(null)).toBeNull()
    expect(extractTilesetMetadata(undefined)).toBeNull()
    expect(extractTilesetMetadata('primitive')).toBeNull()
    expect(extractTilesetMetadata({ getPropertyIds: () => [], id: 'only-id' })).toBeNull()
    expect(extractTilesetMetadata({ getPropertyIds: () => ['a'], getProperty: () => null })).toBeNull()
  })
})
