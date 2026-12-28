import { describe, expect, it } from 'vitest'
import {
  buildAtlasShareUrl,
  demoPermalink,
  formatCamera,
  parcelShareUrl,
  parseAtlasUrl,
  parseCamera,
  parseDemoUrl,
  patchAtlasSearch,
} from './urlState'

describe('atlas camera URL parsing', () => {
  it('parses valid lon,lat,height and defaults missing height', () => {
    expect(parseCamera('11.501,3.847,250')).toEqual([11.501, 3.847, 250])
    expect(parseCamera('11.501,3.847')).toEqual([11.501, 3.847, 0])
    expect(parseCamera('11.501,3.847,0')).toEqual([11.501, 3.847, 0])
    expect(parseCamera('11.501,3.847,-5')).toEqual([11.501, 3.847, 0])
    expect(parseCamera('11.501,3.847,0.0001')).toEqual([11.501, 3.847, 0.01])
  })

  it('rejects malformed or out-of-range cameras', () => {
    expect(parseCamera(null)).toBeNull()
    expect(parseCamera('')).toBeNull()
    expect(parseCamera('11.501')).toBeNull()
    expect(parseCamera('abc,3.8,10')).toBeNull()
    expect(parseCamera('11.5,91,10')).toBeNull()
    expect(parseCamera('181,3.8,10')).toBeNull()
    expect(parseCamera('NaN,3.8,10')).toBeNull()
  })

  it('formats cameras with adaptive precision and round-trips', () => {
    expect(formatCamera(11.501123456, 3.847123456, 0.5)).toBe('11.5011235,3.8471235,0.500')
    expect(formatCamera(11.501123456, 3.847123456, 5)).toBe('11.501123,3.847123,5.000')
    expect(formatCamera(11.501123456, 3.847123456, 50)).toBe('11.50112,3.84712,50.000')
    expect(formatCamera(11.501123456, 3.847123456, 250.4)).toBe('11.5011,3.8471,250')
    const formatted = formatCamera(11.5011234, 3.8471234, 250)
    expect(parseCamera(formatted)).toEqual([11.5011, 3.8471, 250])
  })
})

describe('atlas URL state', () => {
  it('parses camera, parcel, LOD, data mode and lite flag', () => {
    expect(
      parseAtlasUrl('?c=11.501,3.847,250&parcel=parcel-1&lod=4&mode=demo&lite=1&unknown=keep'),
    ).toEqual({
      camera: [11.501, 3.847, 250],
      parcel: 'parcel-1',
      lod: 4,
      mode: 'demo',
      lite: true,
    })
  })

  it('ignores invalid LOD/mode and accepts alternate lite and mode params', () => {
    expect(parseAtlasUrl('?lod=9&mode=other')).toEqual({})
    expect(parseAtlasUrl('?lod=-1&mode=live&lite=true')).toEqual({
      mode: 'live',
      lite: true,
    })
    expect(parseAtlasUrl('?dataMode=demo&lod=0')).toEqual({ mode: 'demo', lod: 0 })
    expect(parseAtlasUrl('?mode=demo-open&c=2.3522,48.8566,600')).toEqual({
      mode: 'demo-open',
      camera: [2.3522, 48.8566, 600],
    })
    expect(parseAtlasUrl('?c=bad&parcel=')).toEqual({})
    expect(parseAtlasUrl('')).toEqual({})
  })

  it('patches the query without dropping unrelated params', () => {
    const patched = patchAtlasSearch('?keep=1&parcel=old', {
      parcel: 'new-parcel',
      camera: [11.5, 3.8, 250],
      lod: 5,
      mode: 'demo',
      lite: true,
    })
    const params = new URLSearchParams(patched)
    expect(params.get('keep')).toBe('1')
    expect(params.get('parcel')).toBe('new-parcel')
    expect(params.get('c')).toBe('11.5000,3.8000,250')
    expect(params.get('lod')).toBe('5')
    expect(params.get('mode')).toBe('demo')
    expect(params.get('lite')).toBe('1')

    const cleared = patchAtlasSearch(patched, {
      parcel: null,
      camera: null,
      lod: undefined,
      mode: null,
      lite: false,
    })
    const clearedParams = new URLSearchParams(cleared)
    expect(clearedParams.get('keep')).toBe('1')
    expect(clearedParams.has('parcel')).toBe(false)
    expect(clearedParams.has('c')).toBe(false)
    expect(clearedParams.has('lod')).toBe(false)
    expect(clearedParams.has('mode')).toBe(false)
    expect(clearedParams.has('lite')).toBe(false)
  })

  it('builds canonical share URLs with normalized base paths', () => {
    expect(buildAtlasShareUrl('https://terra.example', '/terra/', { parcel: 'abc' })).toBe(
      'https://terra.example/terra/atlas?parcel=abc',
    )
    expect(
      buildAtlasShareUrl('https://terra.example', '/terra', { camera: '11.5,3.8,250' }),
    ).toBe('https://terra.example/terra/atlas?c=11.5%2C3.8%2C250')
    expect(
      buildAtlasShareUrl('https://terra.example', '/', {
        parcel: 'abc',
        camera: '11.5,3.8,250',
      }),
    ).toBe('https://terra.example/atlas?parcel=abc')
    expect(buildAtlasShareUrl('https://terra.example', '/terra/', {})).toBe(
      'https://terra.example/terra/atlas',
    )
  })
})

describe('demo permalinks', () => {
  it('parses scenario, seed and non-negative stage', () => {
    expect(parseDemoUrl('?scenario=field-observation&seed=seed-9&stage=4')).toEqual({
      scenario: 'field-observation',
      seed: 'seed-9',
      stage: 4,
    })
    expect(parseDemoUrl('?scenario=verification&stage=0')).toEqual({
      scenario: 'verification',
      stage: 0,
    })
    expect(parseDemoUrl('?stage=-1&scenario=')).toEqual({})
    expect(parseDemoUrl('?stage=abc&seed=')).toEqual({})
    expect(parseDemoUrl('')).toEqual({})
  })

  it('builds shareable demo links and omits default seeds', () => {
    expect(
      demoPermalink('https://terra.example', '/terra/', {
        scenario: 'field-observation',
        seed: 'seed-9',
        stage: 2,
      }),
    ).toBe(
      'https://terra.example/terra/demo?scenario=field-observation&seed=seed-9&stage=2',
    )
    expect(
      demoPermalink('https://terra.example', '/', {
        scenario: 'verification',
        seed: 'default',
      }),
    ).toBe('https://terra.example/demo?scenario=verification')
  })

  it('builds encoded canonical parcel share URLs', () => {
    expect(parcelShareUrl('https://terra.example', '/terra/', '5TCC address/1')).toBe(
      'https://terra.example/terra/parcel/5TCC%20address%2F1',
    )
    expect(parcelShareUrl('https://terra.example', '/', 'abc')).toBe(
      'https://terra.example/parcel/abc',
    )
  })
})
