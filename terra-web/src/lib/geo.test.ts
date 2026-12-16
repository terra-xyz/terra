import { describe, expect, it } from 'vitest'
import { sanitizeRing } from './geo'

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
