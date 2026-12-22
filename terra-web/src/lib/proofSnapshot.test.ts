import { describe, expect, it } from 'vitest'
import type { LonLat } from './geo'
import {
  PROOF_CARD_HEIGHT,
  PROOF_CARD_WIDTH,
  PROOF_WATERMARK,
  buildProofCardModel,
  drawProofCard,
  proofCardFilename,
  proofCardText,
} from './proofSnapshot'

function fakeContext(opts: { throwOnImage?: boolean } = {}) {
  const calls: string[] = []
  const texts: string[] = []
  const noop = (name: string) => () => {
    calls.push(name)
  }
  const ctx = {
    save: noop('save'),
    restore: noop('restore'),
    beginPath: noop('beginPath'),
    closePath: noop('closePath'),
    fill: noop('fill'),
    stroke: noop('stroke'),
    moveTo: noop('moveTo'),
    lineTo: noop('lineTo'),
    arc: noop('arc'),
    rect: noop('rect'),
    clip: noop('clip'),
    fillRect: noop('fillRect'),
    strokeRect: noop('strokeRect'),
    roundRect: noop('roundRect'),
    drawImage: () => {
      if (opts.throwOnImage) throw new Error('tainted canvas')
      calls.push('drawImage')
    },
    createLinearGradient: () => ({ addColorStop: () => {} }),
    measureText: (text: string) => ({ width: text.length * 9 }),
    fillText: (text: string) => {
      texts.push(text)
    },
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, texts }
}

describe('proof card model', () => {
  const input = {
    parcelName: 'Soa Pilot Parcel',
    parcelId: '5TCC6Ruf6Z9GKWNCQftTEUUzKA2daFFFze7GHMLW8rbK',
    state: 'validator-verified' as const,
    network: 'Solana devnet',
    quorum: '3/3',
    evidenceCount: 4,
    geometryVersion: 1,
    accuracyClass: 'A3',
    capturedAt: 1_700_000_000,
    link: 'https://terra-xyz.github.io/terra/parcel/5TCC6Ruf6Z9GKWNCQftTEUUzKA2daFFFze7GHMLW8rbK',
  }

  it('binds the card to the verification state colour and disclosure', () => {
    const model = buildProofCardModel(input)
    expect(model.title).toBe('Terra proof snapshot')
    expect(model.subject).toBe('Soa Pilot Parcel')
    expect(model.state).toBe('validator-verified')
    expect(model.stateLabel).toBe('Validator-verified')
    expect(model.stateColor).toBe('#22c55e')
    expect(model.quorum).toBe('3/3')
    expect(model.evidence).toBe('4 item(s)')
    expect(model.geometryVersion).toBe('1')
    expect(model.accuracyClass).toBe('A3')
    expect(model.area).toBe('—')
    expect(model.perimeter).toBe('—')
    expect(model.capturedAt).toBe(1_700_000_000)
    expect(model.watermark).toBe(PROOF_WATERMARK)
    expect(model.link).toBe(input.link)
    expect(PROOF_CARD_WIDTH).toBe(1200)
    expect(PROOF_CARD_HEIGHT).toBe(630)
  })

  it('formats land metrics, geometry hash and hides the superseded-version wording', () => {
    const model = buildProofCardModel({
      ...input,
      state: 'superseded',
      areaM2: 1234.56,
      perimeterM: 148.2,
      geometryHash: 'abcdef0123456789abcdef',
    })
    expect(model.stateLabel).toBe('Historical record')
    expect(model.area).toBe('1,234.6 m²')
    expect(model.perimeter).toBe('148 m')
    expect(model.geometryHash).toBe('abcdef0123456789abcdef')
    expect(buildProofCardModel({ ...input, areaM2: 2_500_000 }).area).toBe('2.50 km²')
    expect(buildProofCardModel({ ...input, perimeterM: 2400 }).perimeter).toBe('2.40 km')
  })

  it('uses honest defaults when optional metadata is omitted', () => {
    const model = buildProofCardModel({
      parcelName: '',
      parcelId: 'parcel-1',
      state: 'estimated',
      capturedAt: 0,
    })
    expect(model.subject).toBe('Unnamed parcel')
    expect(model.stateLabel).toBe('Estimated')
    expect(model.network).toBe('Solana devnet')
    expect(model.quorum).toBe('—')
    expect(model.evidence).toBe('—')
    expect(model.geometryVersion).toBe('—')
    expect(model.accuracyClass).toBe('—')
    expect(model.area).toBe('—')
    expect(model.perimeter).toBe('—')
    expect(model.geometryHash).toBe('')
    expect(model.link).toBe('')
    expect(model.capturedAt).toBe(0)
    expect(buildProofCardModel({ ...input, evidenceCount: 0 }).evidence).toBe('0 item(s)')
    expect(buildProofCardModel({ ...input, geometryVersion: 0 }).geometryVersion).toBe('0')
  })

  it('sanitises filenames and stamps capture time deterministically', () => {
    expect(proofCardFilename('a/b:c d?', 0)).toBe(
      'terra-proof-abcd-1970-01-01T00-00-00-000Z.png',
    )
    expect(proofCardFilename('', 1_700_000_000)).toBe(
      'terra-proof-parcel-2023-11-14T22-13-20-000Z.png',
    )
    expect(proofCardFilename('ABCDEFGHIJKLMNOPQRST', 0)).toBe(
      'terra-proof-ABCDEFGHIJKLMNOP-1970-01-01T00-00-00-000Z.png',
    )
  })

  it('renders card text including the watermark and optional link', () => {
    const model = buildProofCardModel(input)
    const text = proofCardText(model)
    expect(text.split('\n')).toEqual([
      'Terra proof snapshot',
      `Soa Pilot Parcel (${input.parcelId})`,
      'Verification state: Validator-verified',
      'Quorum: 3/3 · Evidence: 4 item(s)',
      'Accuracy class: A3',
      'Geometry version: 1',
      'Captured: 2023-11-14T22:13:20.000Z · Solana devnet',
      input.link,
      PROOF_WATERMARK,
    ])
    const withMetrics = proofCardText(buildProofCardModel({ ...input, areaM2: 1234, perimeterM: 140 }))
    expect(withMetrics).toContain('Accuracy class: A3 · Area: 1,234.0 m² · Perimeter: 140 m')
    const withoutLink = proofCardText(buildProofCardModel({ ...input, link: '' }))
    expect(withoutLink).not.toContain('\n\n')
    expect(withoutLink.endsWith(PROOF_WATERMARK)).toBe(true)
  })
})

describe('proof card drawing and taint fallback', () => {
  const model = buildProofCardModel({
    parcelName: 'Soa Pilot Parcel',
    parcelId: 'parcel-1',
    state: 'observed',
    capturedAt: 0,
    link: 'https://example.org/parcel/1',
  })
  const ring: LonLat[] = [
    [11.501, 3.847],
    [11.50126, 3.8470248],
    [11.5012392, 3.84731],
    [11.5010208, 3.8472914],
  ]

  it('draws the captured frame when available', () => {
    const { ctx, calls, texts } = fakeContext()
    const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement
    drawProofCard(canvas, model, {
      frame: { width: 800, height: 600 } as unknown as CanvasImageSource,
      ring,
    })
    expect(canvas.width).toBe(PROOF_CARD_WIDTH)
    expect(canvas.height).toBe(PROOF_CARD_HEIGHT)
    expect(calls).toContain('drawImage')
    expect(texts).toContain('terra.')
    expect(texts).toContain('LAND GEOMETRY')
    expect(texts).toContain(PROOF_WATERMARK)
    expect(texts.some((text) => text.includes('https://example.org/parcel/1'))).toBe(true)
  })

  it('falls back to the vector ring when drawing the frame throws (tainted canvas)', () => {
    const { ctx, calls, texts } = fakeContext({ throwOnImage: true })
    const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement
    drawProofCard(canvas, model, {
      frame: { width: 800, height: 600 } as unknown as HTMLCanvasElement,
      ring,
    })
    expect(calls).toContain('moveTo')
    expect(calls).toContain('lineTo')
    expect(calls).toContain('closePath')
    expect(calls.filter((name) => name === 'fill').length).toBeGreaterThanOrEqual(1)
    expect(texts.some((text) => text.includes('Observed'))).toBe(true)
    expect(texts).toContain(PROOF_WATERMARK)
    expect(texts.some((text) => text.includes('VERTICES'))).toBe(true)
  })

  it('still renders metadata and an explicit empty geometry state without frame or ring', () => {
    const { ctx, calls, texts } = fakeContext()
    const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement
    drawProofCard(canvas, model)
    expect(calls).not.toContain('drawImage')
    expect(texts).toContain('GEOMETRY PREVIEW NOT AVAILABLE')
    expect(texts).toContain('terra.')
    expect(texts).toContain(PROOF_WATERMARK)
  })
})
