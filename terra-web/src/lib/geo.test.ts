import { describe, expect, it } from 'vitest'
import {
  areaPartsAreaM2,
  areaPartsBbox,
  areaPartsCentroid,
  areaPartsDigest,
  areaPartsVertexCount,
  geometryPartsHash,
  geometryVersionHash,
  largestAreaPart,
  parseAreaParts,
  polygonAreaM2,
  polygonCentroid,
  ringDigest,
  sanitizeRing,
  type AreaPart,
  type LonLat,
} from './geo'

describe('sanitizeRing', () => {
  it('removes closing and duplicate points and rejects invalid coordinates', () => {
    expect(
      sanitizeRing([
        [11.5, 3.8],
        [11.6, 3.8],
        [11.6, 3.9],
        [11.5, 3.8],
      ]),
    ).toEqual([
      [11.5, 3.8],
      [11.6, 3.8],
      [11.6, 3.9],
    ])
    expect(sanitizeRing([[0, 0], [0, 0], [1, 1], [Number.NaN, 1], [2, 95]])).toEqual([])
    expect(sanitizeRing(null)).toEqual([])
  })

  it('keeps valid triangles and drops consecutive duplicates', () => {
    expect(
      sanitizeRing([
        [10, 10],
        [10, 10],
        [11, 10],
        [10, 11],
      ]),
    ).toEqual([
      [10, 10],
      [11, 10],
      [10, 11],
    ])
  })
})

describe('Polygon/MultiPolygon area parts', () => {
  const square = (x: number, y: number, size: number): LonLat[] => [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
  ]

  it('preserves every MultiPolygon part and interior ring', () => {
    const multi = {
      type: 'MultiPolygon',
      coordinates: [
        [square(0, 0, 10), square(2, 2, 2)],
        [square(20, 0, 5)],
      ],
    }
    const parts = parseAreaParts(JSON.stringify(multi))
    expect(parts).toHaveLength(2)
    expect(parts[0].holes).toHaveLength(1)
    expect(parts[1].holes).toHaveLength(0)
    expect(parts[0].outer).toHaveLength(4)
    expect(parts[1].outer[0]).toEqual([20, 0])
  })

  it('rejects malformed or undersized geometries without partial parts', () => {
    expect(parseAreaParts(null)).toEqual([])
    expect(parseAreaParts('not json')).toEqual([])
    expect(parseAreaParts(JSON.stringify({ type: 'Point', coordinates: [1, 2] }))).toEqual([])
    expect(
      parseAreaParts(
        JSON.stringify({
          type: 'MultiPolygon',
          coordinates: [[[[0, 0], [1, 1]]]],
        }),
      ),
    ).toEqual([])
  })

  it('computes bbox, area, centroid and largest part across all parts', () => {
    const parts: AreaPart[] = parseAreaParts(
      JSON.stringify({
        type: 'MultiPolygon',
        coordinates: [
          [square(0, 0, 10), square(2, 2, 2)],
          [square(20, 0, 4)],
        ],
      }),
    )
    expect(areaPartsBbox(parts)).toEqual({ minLon: 0, minLat: 0, maxLon: 24, maxLat: 10 })
    const outer = polygonAreaM2(square(0, 0, 10))
    const hole = polygonAreaM2(square(2, 2, 2))
    const second = polygonAreaM2(square(20, 0, 4))
    expect(areaPartsAreaM2(parts)).toBeCloseTo(outer - hole + second, 6)
    expect(largestAreaPart(parts)?.outer[0]).toEqual([0, 0])

    // Dominant part pulls the combined centroid close to its own centre,
    // while the hole shifts it away from the hole's side.
    const centroid = areaPartsCentroid(parts)!
    const outerC = polygonCentroid(square(0, 0, 10))
    expect(centroid[0]).toBeGreaterThan(outerC[0])
    expect(centroid[0]).toBeLessThan(10)
    expect(centroid[1]).toBeGreaterThan(0)
    expect(centroid[1]).toBeLessThan(10)
  })

  it('counts vertices across outer and hole rings', () => {
    const parts = parseAreaParts(
      JSON.stringify({
        type: 'MultiPolygon',
        coordinates: [
          [square(0, 0, 10), square(2, 2, 2)],
          [square(20, 0, 4)],
        ],
      }),
    )
    expect(areaPartsVertexCount(parts)).toBe(12)
    expect(areaPartsVertexCount([])).toBe(0)
  })

  it('hashes a plain Polygon exactly as before and distinguishes holes/parts', async () => {
    const plain = parseAreaParts(JSON.stringify({ type: 'Polygon', coordinates: [square(0, 0, 10)] }))
    expect(geometryPartsHash(plain)).toBe(geometryVersionHash(sanitizeRing(square(0, 0, 10))))
    expect(await areaPartsDigest(plain)).toBe(await ringDigest(sanitizeRing(square(0, 0, 10))))

    const withHole = parseAreaParts(
      JSON.stringify({ type: 'Polygon', coordinates: [square(0, 0, 10), square(2, 2, 2)] }),
    )
    expect(geometryPartsHash(withHole)).not.toBe(geometryPartsHash(plain))

    const multi = parseAreaParts(
      JSON.stringify({
        type: 'MultiPolygon',
        coordinates: [[square(0, 0, 10)], [square(20, 0, 4)]],
      }),
    )
    expect(geometryPartsHash(multi)).not.toBe(geometryPartsHash(plain))
    expect(await areaPartsDigest(multi)).not.toBe(await areaPartsDigest(plain))
    expect(geometryPartsHash([])).toBeNull()
  })
})
