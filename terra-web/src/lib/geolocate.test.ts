import { describe, expect, it } from 'vitest'
import { parseIpLocation } from './geolocate'

describe('IP geolocation parser', () => {
  it('parses numeric coordinates and city/country labels', () => {
    expect(
      parseIpLocation({
        success: true,
        latitude: 3.848,
        longitude: 11.5021,
        city: 'Yaoundé',
        country: 'Cameroon',
      }),
    ).toEqual({ longitude: 11.5021, latitude: 3.848, label: 'Yaoundé, Cameroon' })
  })

  it('accepts string coordinates from alternate providers', () => {
    expect(
      parseIpLocation({ latitude: '48.8566', longitude: '2.3522', city: 'Paris' }),
    ).toEqual({ longitude: 2.3522, latitude: 48.8566, label: 'Paris' })
  })

  it('rejects failures, missing, non-finite and out-of-range coordinates', () => {
    expect(parseIpLocation({ success: false, latitude: 1, longitude: 1 })).toBeNull()
    expect(parseIpLocation(null)).toBeNull()
    expect(parseIpLocation({ latitude: 'x', longitude: 1 })).toBeNull()
    expect(parseIpLocation({ latitude: 91, longitude: 0 })).toBeNull()
    expect(parseIpLocation({ latitude: 0, longitude: 181 })).toBeNull()
  })
})
