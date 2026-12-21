// Proof-snapshot export: turn the live Cesium frame (captured inside
// postRender) or a vector fallback into a provenance card PNG, then download
// or share it through the Web Share API. Pure model helpers live at the top
// so they can be unit-tested without a DOM.

import type { VerificationState } from './api'
import { VERIFICATION_STATE_COLORS } from './api'
import type { LonLat } from './geo'

export const PROOF_CARD_WIDTH = 1200
export const PROOF_CARD_HEIGHT = 630
export const PROOF_WATERMARK = 'Captured in-browser · not a cadastral survey'

export interface ProofCardInput {
  parcelName: string
  parcelId: string
  state: VerificationState
  network?: string
  quorum?: string
  evidenceCount?: number
  geometryVersion?: number | string | null
  accuracyClass?: string
  capturedAt?: number
  link?: string
}

export interface ProofCardModel {
  title: string
  subject: string
  parcelId: string
  state: VerificationState
  stateLabel: string
  stateColor: string
  capturedAt: number
  network: string
  quorum: string
  evidence: string
  geometryVersion: string
  accuracyClass: string
  watermark: string
  link: string
}

export function buildProofCardModel(input: ProofCardInput): ProofCardModel {
  const state = input.state
  const style = VERIFICATION_STATE_COLORS[state] ?? VERIFICATION_STATE_COLORS.estimated
  return {
    title: 'Terra proof snapshot',
    subject: input.parcelName || 'Unnamed parcel',
    parcelId: input.parcelId,
    state,
    stateLabel: style.label,
    stateColor: style.fill,
    capturedAt: input.capturedAt ?? Math.floor(Date.now() / 1000),
    network: input.network ?? 'Solana devnet',
    quorum: input.quorum ?? '—',
    evidence: input.evidenceCount !== undefined ? `${input.evidenceCount} item(s)` : '—',
    geometryVersion:
      input.geometryVersion !== undefined && input.geometryVersion !== null
        ? String(input.geometryVersion)
        : '—',
    accuracyClass: input.accuracyClass ?? '—',
    watermark: PROOF_WATERMARK,
    link: input.link ?? '',
  }
}

export function proofCardFilename(parcelId: string, capturedAt: number): string {
  const safe = parcelId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'parcel'
  const stamp = new Date(capturedAt * 1000).toISOString().replace(/[:.]/g, '-')
  return `terra-proof-${safe}-${stamp}.png`
}

export function proofCardText(model: ProofCardModel): string {
  return [
    model.title,
    `${model.subject} (${model.parcelId})`,
    `Verification state: ${model.stateLabel}`,
    `Quorum: ${model.quorum} · Evidence: ${model.evidence}`,
    `Geometry version: ${model.geometryVersion} · Accuracy class: ${model.accuracyClass}`,
    `Captured: ${new Date(model.capturedAt * 1000).toISOString()} · ${model.network}`,
    model.link,
    model.watermark,
  ]
    .filter(Boolean)
    .join('\n')
}

// ---------------------------------------------------------------------------
// Browser rendering (Canvas 2D; no dependencies)
// ---------------------------------------------------------------------------

function fitContain(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
) {
  const scale = Math.min(dw / sw, dh / sh)
  const w = sw * scale
  const h = sh * scale
  ctx.drawImage(source, dx + (dw - w) / 2, dy + (dh - h) / 2, w, h)
}

function drawFallbackPolygon(
  ctx: CanvasRenderingContext2D,
  ring: LonLat[],
  x: number,
  y: number,
  w: number,
  h: number,
  stateColor: string,
) {
  const lons = ring.map(([lon]) => lon)
  const lats = ring.map(([, lat]) => lat)
  const minLon = Math.min(...lons)
  const maxLon = Math.max(...lons)
  const minLat = Math.min(...lats)
  const maxLat = Math.max(...lats)
  const spanLon = Math.max(1e-9, maxLon - minLon)
  const spanLat = Math.max(1e-9, maxLat - minLat)
  const pad = 28
  const scale = Math.min((w - pad * 2) / spanLon, (h - pad * 2) / spanLat)
  const ox = x + (w - spanLon * scale) / 2
  const oy = y + (h - spanLat * scale) / 2
  const closed =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
  const points = closed ? ring.slice(0, -1) : ring
  ctx.save()
  ctx.beginPath()
  points.forEach(([lon, lat], index) => {
    const px = ox + (lon - minLon) * scale
    const py = oy + (maxLat - lat) * scale
    if (index === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  })
  ctx.closePath()
  ctx.fillStyle = `${stateColor}55`
  ctx.fill()
  ctx.lineWidth = 4
  ctx.strokeStyle = stateColor
  ctx.stroke()
  // Vertex markers + grid hint.
  for (const [lon, lat] of points) {
    ctx.beginPath()
    ctx.arc(ox + (lon - minLon) * scale, oy + (maxLat - lat) * scale, 5, 0, Math.PI * 2)
    ctx.fillStyle = '#ffffff'
    ctx.fill()
  }
  ctx.restore()
}

/**
 * Compose a proof card onto an existing 2D canvas. `frame` is the map canvas
 * captured synchronously inside Cesium's postRender (or any drawable); when
 * absent/tainted we fall back to drawing the parcel ring vector.
 */
export function drawProofCard(
  canvas: HTMLCanvasElement,
  model: ProofCardModel,
  opts: { frame?: CanvasImageSource | null; ring?: LonLat[] | null } = {},
): void {
  canvas.width = PROOF_CARD_WIDTH
  canvas.height = PROOF_CARD_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  // Backdrop (used when there is no map frame).
  const grad = ctx.createLinearGradient(0, 0, PROOF_CARD_WIDTH, PROOF_CARD_HEIGHT)
  grad.addColorStop(0, '#0b1220')
  grad.addColorStop(1, '#132a22')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, PROOF_CARD_WIDTH, PROOF_CARD_HEIGHT)

  const mapBox = { x: 40, y: 128, w: PROOF_CARD_WIDTH - 80, h: 330 }
  let drewFrame = false
  if (opts.frame) {
    try {
      const source = opts.frame as HTMLCanvasElement
      const sw = source.width || 1
      const sh = source.height || 1
      ctx.save()
      ctx.beginPath()
      ctx.rect(mapBox.x, mapBox.y, mapBox.w, mapBox.h)
      ctx.clip()
      // Cover-fit the map frame.
      const scale = Math.max(mapBox.w / sw, mapBox.h / sh)
      const w = sw * scale
      const h = sh * scale
      ctx.drawImage(
        source,
        mapBox.x + (mapBox.w - w) / 2,
        mapBox.y + (mapBox.h - h) / 2,
        w,
        h,
      )
      ctx.restore()
      drewFrame = true
    } catch {
      // Canvas tainted by cross-origin imagery without CORS headers — fall
      // back to the vector card below; never throw.
      drewFrame = false
    }
  }
  if (!drewFrame && opts.ring && opts.ring.length >= 3) {
    ctx.save()
    ctx.fillStyle = 'rgba(8, 17, 25, 0.92)'
    ctx.fillRect(mapBox.x, mapBox.y, mapBox.w, mapBox.h)
    drawFallbackPolygon(
      ctx,
      opts.ring,
      mapBox.x,
      mapBox.y,
      mapBox.w,
      mapBox.h,
      model.stateColor,
    )
    ctx.restore()
  }

  // Card border + map frame.
  ctx.strokeStyle = 'rgba(255,255,255,0.16)'
  ctx.lineWidth = 1
  ctx.strokeRect(mapBox.x, mapBox.y, mapBox.w, mapBox.h)

  // Header text.
  ctx.fillStyle = '#ffffff'
  ctx.font = 'bold 34px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText(model.title, 40, 62)
  ctx.font = '20px ui-monospace, SFMono-Regular, monospace'
  ctx.fillStyle = 'rgba(255,255,255,0.78)'
  const subject = model.subject.length > 54 ? `${model.subject.slice(0, 51)}…` : model.subject
  ctx.fillText(subject, 40, 96)

  // State pill.
  ctx.font = 'bold 18px ui-sans-serif, system-ui, sans-serif'
  const pillText = `● ${model.stateLabel}`
  const pillWidth = ctx.measureText(pillText).width + 32
  const pillX = PROOF_CARD_WIDTH - 40 - pillWidth
  ctx.fillStyle = 'rgba(0,0,0,0.62)'
  ctx.beginPath()
  ctx.roundRect(pillX, 34, pillWidth, 40, 20)
  ctx.fill()
  ctx.strokeStyle = model.stateColor
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.fillStyle = model.stateColor
  ctx.fillText(pillText, pillX + 16, 61)

  // Meta strip.
  const captured = new Date(model.capturedAt * 1000).toISOString().replace('T', ' ').slice(0, 19)
  ctx.font = '17px ui-monospace, SFMono-Regular, monospace'
  ctx.fillStyle = 'rgba(255,255,255,0.86)'
  ctx.fillText(
    `quorum ${model.quorum}   evidence ${model.evidence}   geometry v${model.geometryVersion}   class ${model.accuracyClass}`,
    40,
    490,
  )
  ctx.fillStyle = 'rgba(255,255,255,0.6)'
  ctx.font = '15px ui-monospace, SFMono-Regular, monospace'
  const id = model.parcelId.length > 58 ? `${model.parcelId.slice(0, 26)}…${model.parcelId.slice(-26)}` : model.parcelId
  ctx.fillText(`${model.network} · ${captured} UTC · ${id}`, 40, 520)
  if (model.link) {
    const link = model.link.length > 78 ? `${model.link.slice(0, 75)}…` : model.link
    ctx.fillStyle = 'rgba(160, 220, 255, 0.85)'
    ctx.fillText(link, 40, 548)
  }

  // Watermark strip.
  ctx.fillStyle = 'rgba(0,0,0,0.5)'
  ctx.fillRect(0, PROOF_CARD_HEIGHT - 40, PROOF_CARD_WIDTH, 40)
  ctx.fillStyle = 'rgba(255,255,255,0.82)'
  ctx.font = 'bold 15px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText(model.watermark, 40, PROOF_CARD_HEIGHT - 15)
}

function encodeProofCard(
  model: ProofCardModel,
  opts: { frame?: CanvasImageSource | null; ring?: LonLat[] | null },
): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      const canvas = document.createElement('canvas')
      drawProofCard(canvas, model, opts)
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    } catch {
      resolve(null)
    }
  })
}

/** Render to a PNG Blob; rejects only when the canvas itself is unavailable. */
export async function proofCardBlob(
  model: ProofCardModel,
  opts: { frame?: CanvasImageSource | null; ring?: LonLat[] | null } = {},
): Promise<Blob> {
  let blob = await encodeProofCard(model, opts)
  if (!blob && opts.frame) {
    // Cross-origin map imagery can taint the captured frame canvas; retry
    // with the vector ring fallback so the share card still exports.
    blob = await encodeProofCard(model, { ring: opts.ring, frame: null })
  }
  if (!blob) throw new Error('Could not encode proof card PNG')
  return blob
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export type ProofShareOutcome = 'shared' | 'downloaded' | 'copied' | 'cancelled'

/**
 * Share via the Web Share API when files/URLs are supported, otherwise
 * download the PNG and copy the link. User cancellation is not an error.
 */
export async function shareProofCard(
  blob: Blob,
  filename: string,
  text: string,
  url: string,
): Promise<ProofShareOutcome> {
  const file = typeof File !== 'undefined' ? new File([blob], filename, { type: 'image/png' }) : null
  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[]; text?: string; url?: string }) => boolean
    share?: (data: { files?: File[]; title?: string; text?: string; url?: string }) => Promise<void>
  }
  if (file && nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: 'Terra proof snapshot', text, url })
      return 'shared'
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
      // fall through to download
    }
  }
  downloadBlob(blob, filename)
  return 'downloaded'
}

export async function copyShareLink(url: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url)
      return true
    }
  } catch {
    // ignore and fall through
  }
  return false
}

export { fitContain }
