// Proof-snapshot export: turn the live Cesium frame (captured inside
// postRender) or a vector fallback into a provenance card PNG, then download
// or share it through the Web Share API. Pure model helpers live at the top
// so they can be unit-tested without a DOM.

import type { VerificationState } from './api'
import { VERIFICATION_STATE_COLORS } from './api'
import { polygonAreaM2, polygonPerimeterM, type LonLat } from './geo'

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
  areaM2?: number | null
  perimeterM?: number | null
  geometryHash?: string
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
  area: string
  perimeter: string
  geometryHash: string
  watermark: string
  link: string
}

function formatAreaM2(area: number | null | undefined): string {
  if (area === null || area === undefined || !Number.isFinite(area)) return '—'
  if (area >= 1_000_000) return `${(area / 1_000_000).toFixed(2)} km²`
  if (area >= 10_000) return `${Math.round(area).toLocaleString('en-US')} m²`
  return `${area.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m²`
}

function formatPerimeterM(perimeter: number | null | undefined): string {
  if (perimeter === null || perimeter === undefined || !Number.isFinite(perimeter)) return '—'
  if (perimeter >= 1000) return `${(perimeter / 1000).toFixed(2)} km`
  return `${Math.round(perimeter).toLocaleString('en-US')} m`
}

export function buildProofCardModel(input: ProofCardInput): ProofCardModel {
  const state = input.state
  const style = VERIFICATION_STATE_COLORS[state] ?? VERIFICATION_STATE_COLORS.estimated
  return {
    title: 'Terra proof snapshot',
    subject: input.parcelName || 'Unnamed parcel',
    parcelId: input.parcelId,
    state,
    // Protocol-internal "superseded version" wording is presented on the card
    // as a neutral historical record instead.
    stateLabel: state === 'superseded' ? 'Historical record' : style.label,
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
    area: formatAreaM2(input.areaM2),
    perimeter: formatPerimeterM(input.perimeterM),
    geometryHash: input.geometryHash ?? '',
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
    `Accuracy class: ${model.accuracyClass}${model.area !== '—' ? ` · Area: ${model.area}` : ''}${model.perimeter !== '—' ? ` · Perimeter: ${model.perimeter}` : ''}`,
    `Geometry version: ${model.geometryVersion}`,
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

type Box = { x: number; y: number; w: number; h: number }
const GEOM_ACCENT = '#86efac'
const CARD_RADIUS = 44

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let out = text
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1)
  return `${out}…`
}

function drawRight(ctx: CanvasRenderingContext2D, text: string, right: number, y: number) {
  ctx.fillText(text, right - ctx.measureText(text).width, y)
}

/** Isometric Terra cube mark drawn directly on canvas (matches favicon). */
function drawTerraMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  const s = size / 48
  const pt = (px: number, py: number): [number, number] => [x + px * s, y + py * s]
  const face = (pts: Array<[number, number]>, fill: string) => {
    ctx.beginPath()
    pts.forEach(([px, py], index) => {
      if (index === 0) ctx.moveTo(px, py)
      else ctx.lineTo(px, py)
    })
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.strokeStyle = '#ff5a5f'
    ctx.lineWidth = Math.max(1.5, 1.9 * s)
    ctx.stroke()
  }
  ctx.save()
  face([pt(24, 4), pt(40.8, 13.6), pt(24, 23.2), pt(7.2, 13.6)], 'rgba(239,68,68,0.20)')
  face([pt(7.2, 13.6), pt(24, 23.2), pt(24, 43.2), pt(7.2, 33.6)], 'rgba(239,68,68,0.12)')
  face([pt(40.8, 13.6), pt(24, 23.2), pt(24, 43.2), pt(40.8, 33.6)], 'rgba(239,68,68,0.20)')
  ctx.strokeStyle = '#ff3b41'
  ctx.lineWidth = Math.max(2, 3.2 * s)
  ctx.lineCap = 'round'
  const lines: Array<[[number, number], [number, number]]> = [
    [pt(24, 23.2), pt(7.2, 13.6)],
    [pt(24, 23.2), pt(40.8, 13.6)],
    [pt(24, 23.2), pt(24, 43.2)],
  ]
  ctx.beginPath()
  lines.forEach(([[x1, y1], [x2, y2]]) => {
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
  })
  ctx.stroke()
  const [cx, cy] = pt(24, 23.2)
  ctx.beginPath()
  ctx.arc(cx, cy, 3.5 * s, 0, Math.PI * 2)
  ctx.fillStyle = '#120607'
  ctx.fill()
  ctx.strokeStyle = '#ff3b41'
  ctx.lineWidth = Math.max(1.5, 2.4 * s)
  ctx.stroke()
  ctx.restore()
}

function drawChip(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const grad = ctx.createLinearGradient(x, y, x + w, y + h)
  grad.addColorStop(0, '#f6e2a8')
  grad.addColorStop(0.5, '#d4a953')
  grad.addColorStop(1, '#f1d18a')
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 8)
  ctx.fillStyle = grad
  ctx.fill()
  ctx.strokeStyle = 'rgba(8,20,14,0.5)'
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.strokeStyle = 'rgba(40,28,8,0.55)'
  ctx.lineWidth = 1.3
  ctx.beginPath()
  ctx.moveTo(x + w / 2, y)
  ctx.lineTo(x + w / 2, y + h)
  ctx.moveTo(x, y + h / 2)
  ctx.lineTo(x + w, y + h / 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.roundRect(x + w * 0.22, y + h * 0.25, w * 0.56, h * 0.5, 4)
  ctx.stroke()
  ctx.restore()
}

function drawContactless(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  ctx.save()
  ctx.strokeStyle = 'rgba(248,250,252,0.55)'
  ctx.lineWidth = 2.4
  ctx.lineCap = 'round'
  for (let i = 1; i <= 3; i += 1) {
    ctx.beginPath()
    ctx.arc(cx, cy, i * 7, -Math.PI / 4, Math.PI / 4)
    ctx.stroke()
  }
  ctx.restore()
}

function drawParcelPolygon(
  ctx: CanvasRenderingContext2D,
  ring: LonLat[],
  box: Box,
) {
  const lons = ring.map(([lon]) => lon)
  const lats = ring.map(([, lat]) => lat)
  const minLon = Math.min(...lons)
  const maxLon = Math.max(...lons)
  const minLat = Math.min(...lats)
  const maxLat = Math.max(...lats)
  const spanLon = Math.max(1e-9, maxLon - minLon)
  const spanLat = Math.max(1e-9, maxLat - minLat)
  const pad = 34
  const scale = Math.min((box.w - pad * 2) / spanLon, (box.h - pad * 2) / spanLat)
  const ox = box.x + (box.w - spanLon * scale) / 2
  const oy = box.y + (box.h - spanLat * scale) / 2
  const closed =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
  const points = closed ? ring.slice(0, -1) : ring
  const projected = points.map(
    ([lon, lat]) => [ox + (lon - minLon) * scale, oy + (maxLat - lat) * scale] as const,
  )

  // Faint survey grid inside the geometry window.
  ctx.save()
  ctx.strokeStyle = 'rgba(255,255,255,0.06)'
  ctx.lineWidth = 1
  for (let i = 1; i < 4; i += 1) {
    const gx = box.x + (box.w * i) / 4
    const gy = box.y + (box.h * i) / 4
    ctx.beginPath()
    ctx.moveTo(gx, box.y)
    ctx.lineTo(gx, box.y + box.h)
    ctx.moveTo(box.x, gy)
    ctx.lineTo(box.x + box.w, gy)
    ctx.stroke()
  }

  // Parcel polygon.
  ctx.beginPath()
  projected.forEach(([px, py], index) => {
    if (index === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  })
  ctx.closePath()
  ctx.fillStyle = 'rgba(34,197,94,0.22)'
  ctx.fill()
  ctx.lineWidth = 4
  ctx.strokeStyle = '#d1fae5'
  ctx.stroke()

  // Centroid crosshair.
  const cx = projected.reduce((sum, [px]) => sum + px, 0) / projected.length
  const cy = projected.reduce((sum, [, py]) => sum + py, 0) / projected.length
  ctx.strokeStyle = 'rgba(209,250,229,0.7)'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.moveTo(cx - 9, cy)
  ctx.lineTo(cx + 9, cy)
  ctx.moveTo(cx, cy - 9)
  ctx.lineTo(cx, cy + 9)
  ctx.stroke()

  // Vertex markers.
  for (const [px, py] of projected) {
    ctx.beginPath()
    ctx.arc(px, py, 5.5, 0, Math.PI * 2)
    ctx.fillStyle = '#06130f'
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = GEOM_ACCENT
    ctx.stroke()
  }
  ctx.restore()
}

function drawStatTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  value: string,
  opts: { color?: string; bar?: number } = {},
) {
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, 14)
  ctx.fillStyle = 'rgba(255,255,255,0.055)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.fillStyle = 'rgba(255,255,255,0.52)'
  ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText(label, x + 14, y + 22)

  const valueColor = opts.color ?? (value === '—' ? 'rgba(255,255,255,0.45)' : '#f8fafc')
  ctx.fillStyle = valueColor
  ctx.font = '700 20px ui-monospace, SFMono-Regular, monospace'
  const fitted = fitText(ctx, value, w - 28)
  ctx.fillText(fitted, x + 14, y + (opts.bar !== undefined ? 46 : 49))

  if (opts.bar !== undefined) {
    const barX = x + 14
    const barY = y + h - 13
    const barW = w - 28
    ctx.beginPath()
    ctx.roundRect(barX, barY, barW, 4, 2)
    ctx.fillStyle = 'rgba(255,255,255,0.12)'
    ctx.fill()
    if (opts.bar > 0) {
      ctx.beginPath()
      ctx.roundRect(barX, barY, Math.max(3, barW * Math.min(1, opts.bar)), 4, 2)
      ctx.fillStyle = opts.color ?? GEOM_ACCENT
      ctx.fill()
    }
  }
  ctx.restore()
}

/**
 * Compose a debit-card style parcel card onto an existing 2D canvas. `frame`
 * (captured map canvas) or `ring` (parcel polygon) is drawn in the land
 * geometry window; when neither is available the metadata still renders.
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
  const W = PROOF_CARD_WIDTH
  const H = PROOF_CARD_HEIGHT
  const ring = opts.ring && opts.ring.length >= 3 ? opts.ring : null
  const areaLabel =
    model.area !== '—'
      ? model.area
      : ring
        ? formatAreaM2(polygonAreaM2(ring))
        : '—'
  const perimeterLabel =
    model.perimeter !== '—'
      ? model.perimeter
      : ring
        ? formatPerimeterM(polygonPerimeterM(ring))
        : '—'

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(0, 0, W, H, CARD_RADIUS)
  ctx.clip()

  // Premium dark-green card face.
  const face = ctx.createLinearGradient(0, 0, W, H)
  face.addColorStop(0, '#04110c')
  face.addColorStop(0.42, '#082018')
  face.addColorStop(0.78, '#0c2e22')
  face.addColorStop(1, '#123e2d')
  ctx.fillStyle = face
  ctx.fillRect(0, 0, W, H)

  // Soft glow + topographic contour rings.
  ctx.beginPath()
  ctx.arc(1010, 140, 300, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(34,197,94,0.10)'
  ctx.fill()
  ctx.beginPath()
  ctx.arc(120, 600, 220, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(255,90,95,0.055)'
  ctx.fill()
  ctx.save()
  ctx.strokeStyle = 'rgba(167,243,208,0.07)'
  ctx.lineWidth = 1.2
  for (let r = 190; r <= 560; r += 40) {
    ctx.beginPath()
    ctx.arc(1030, 320, r, Math.PI * 0.52, Math.PI * 1.52)
    ctx.stroke()
  }
  ctx.restore()

  // Diagonal sheen.
  ctx.beginPath()
  ctx.moveTo(720, 0)
  ctx.lineTo(980, 0)
  ctx.lineTo(760, H)
  ctx.lineTo(500, H)
  ctx.closePath()
  ctx.fillStyle = 'rgba(255,255,255,0.028)'
  ctx.fill()

  // Brand row: Terra cube logo + wordmark.
  drawTerraMark(ctx, 46, 36, 54)
  ctx.fillStyle = '#f8fafc'
  ctx.font = '800 38px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('terra.', 118, 77)
  ctx.fillStyle = 'rgba(167,243,208,0.75)'
  ctx.font = '700 11px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('PHYSICAL WORLD REGISTRY', 121, 97)

  // State pill (top right).
  ctx.font = '700 16px ui-sans-serif, system-ui, sans-serif'
  const pillText = model.stateLabel
  const pillW = Math.min(360, ctx.measureText(pillText).width + 52)
  const pillX = 1154 - pillW
  const pillY = 35
  ctx.beginPath()
  ctx.roundRect(pillX, pillY, pillW, 38, 19)
  ctx.fillStyle = 'rgba(4,16,12,0.72)'
  ctx.fill()
  ctx.strokeStyle = model.stateColor
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(pillX + 19, pillY + 19, 4.5, 0, Math.PI * 2)
  ctx.fillStyle = model.stateColor
  ctx.fill()
  ctx.fillStyle = model.stateColor
  ctx.font = '700 15px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText(fitText(ctx, pillText, pillW - 40), pillX + 32, pillY + 25)
  ctx.fillStyle = 'rgba(226,232,240,0.62)'
  ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace'
  drawRight(ctx, model.network.toUpperCase(), 1154, 98)

  // Chip + contactless + land identity.
  drawChip(ctx, 46, 128, 52, 40)
  drawContactless(ctx, 124, 148)
  ctx.fillStyle = 'rgba(167,243,208,0.85)'
  ctx.font = '700 11px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('LAND PARCEL', 152, 143)
  ctx.fillStyle = 'rgba(226,232,240,0.55)'
  ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace'
  ctx.fillText(model.state === 'superseded' ? 'HISTORICAL GEOMETRY' : 'VERIFIED LAND RECORD', 152, 161)

  ctx.fillStyle = '#f8fafc'
  ctx.font = '800 33px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText(fitText(ctx, model.subject, 545), 46, 210)

  // Parcel id / claim address in debit-card-like groups.
  ctx.fillStyle = 'rgba(255,255,255,0.5)'
  ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('PARCEL ID / CLAIM ADDRESS', 46, 240)
  const groups = (model.parcelId.match(/.{1,4}/g) ?? [model.parcelId]).slice(0, 12)
  const idLine1 = groups.slice(0, 6).join(' ')
  const idLine2 = groups.slice(6).join(' ')
  ctx.fillStyle = 'rgba(248,250,252,0.94)'
  ctx.font = '600 19px ui-monospace, SFMono-Regular, monospace'
  ctx.fillText(idLine1 || '—', 46, 266)
  if (idLine2) ctx.fillText(idLine2, 46, 292)

  // Key stats (3 × 2 tiles).
  const qMatch = model.quorum.match(/(\d+)\s*\/\s*(\d+)/)
  const qFrac = qMatch ? Number(qMatch[1]) / Math.max(1, Number(qMatch[2])) : 0
  const tileW = 175
  const tileH = 68
  const gap = 10
  const tiles: Array<{
    label: string
    value: string
    opts?: { color?: string; bar?: number }
  }> = [
    { label: 'QUORUM', value: model.quorum, opts: { color: model.stateColor, bar: qFrac } },
    { label: 'EVIDENCE', value: model.evidence },
    { label: 'ACCURACY', value: model.accuracyClass },
    { label: 'AREA', value: areaLabel },
    { label: 'PERIMETER', value: perimeterLabel },
    { label: 'NETWORK', value: /demo/i.test(model.network) ? 'DEMO FIXTURE' : model.network },
  ]
  tiles.forEach((tile, index) => {
    const col = index % 3
    const row = Math.floor(index / 3)
    drawStatTile(
      ctx,
      46 + col * (tileW + gap),
      316 + row * (tileH + 10),
      tileW,
      tileH,
      tile.label,
      tile.value,
      tile.opts,
    )
  })

  // Right panel: always-visible land geometry window.
  const panel = { x: 616, y: 126, w: 538, h: 404 }
  ctx.beginPath()
  ctx.roundRect(panel.x, panel.y, panel.w, panel.h, 24)
  ctx.fillStyle = 'rgba(2,14,10,0.66)'
  ctx.fill()
  ctx.strokeStyle = 'rgba(134,239,172,0.25)'
  ctx.lineWidth = 1.5
  ctx.stroke()

  ctx.fillStyle = 'rgba(167,243,208,0.9)'
  ctx.font = '700 11px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('LAND GEOMETRY', panel.x + 24, panel.y + 34)
  ctx.fillStyle = 'rgba(226,232,240,0.55)'
  ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace'
  const ringClosed =
    ring !== null &&
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
  const vertexCount = ring ? ring.length - (ringClosed ? 1 : 0) : 0
  const vertexLabel = ring
    ? `${vertexCount} VERTICES · POLYGON`
    : 'POLYGON · GEOMETRY UNAVAILABLE'
  drawRight(ctx, vertexLabel, panel.x + panel.w - 24, panel.y + 34)

  const geomBox: Box = {
    x: panel.x + 24,
    y: panel.y + 52,
    w: panel.w - 48,
    h: panel.h - 132,
  }
  let drewFrame = false
  if (opts.frame) {
    try {
      const source = opts.frame as HTMLCanvasElement
      const sw = source.width || 1
      const sh = source.height || 1
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(geomBox.x, geomBox.y, geomBox.w, geomBox.h, 16)
      ctx.clip()
      fitContain(ctx, opts.frame, sw, sh, geomBox.x, geomBox.y, geomBox.w, geomBox.h)
      ctx.restore()
      drewFrame = true
    } catch {
      // Tainted cross-origin frame — fall back to the vector ring below.
      drewFrame = false
    }
  }
  if (!drewFrame && ring) {
    drawParcelPolygon(ctx, ring, geomBox)
  } else if (!drewFrame) {
    ctx.save()
    ctx.strokeStyle = 'rgba(255,255,255,0.07)'
    ctx.lineWidth = 1
    for (let i = 1; i < 4; i += 1) {
      const gx = geomBox.x + (geomBox.w * i) / 4
      const gy = geomBox.y + (geomBox.h * i) / 4
      ctx.beginPath()
      ctx.moveTo(gx, geomBox.y)
      ctx.lineTo(gx, geomBox.y + geomBox.h)
      ctx.moveTo(geomBox.x, gy)
      ctx.lineTo(geomBox.x + geomBox.w, gy)
      ctx.stroke()
    }
    ctx.fillStyle = 'rgba(226,232,240,0.55)'
    ctx.font = '600 13px ui-monospace, SFMono-Regular, monospace'
    ctx.fillText('GEOMETRY PREVIEW NOT AVAILABLE', geomBox.x + 20, geomBox.y + geomBox.h / 2)
    ctx.restore()
  }

  const hashRaw = model.geometryHash.trim()
  const shortHash = hashRaw
    ? hashRaw.length > 22
      ? `${hashRaw.slice(0, 12)}…${hashRaw.slice(-8)}`
      : hashRaw
    : '—'
  ctx.fillStyle = 'rgba(226,232,240,0.55)'
  ctx.font = '600 11px ui-monospace, SFMono-Regular, monospace'
  ctx.fillText(`GEOMETRY HASH ${shortHash}`, panel.x + 24, panel.y + panel.h - 26)
  drawRight(ctx, 'DISPLAY GEOMETRY · NOT SURVEY-GRADE', panel.x + panel.w - 24, panel.y + panel.h - 26)

  // Footer: public record link + timestamp + disclosure watermark.
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(46, 542)
  ctx.lineTo(1154, 542)
  ctx.stroke()

  ctx.fillStyle = 'rgba(167,243,208,0.82)'
  ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText('PUBLIC RECORD LINK', 46, 563)
  ctx.fillStyle = '#bfe8ff'
  let linkFont = 17
  const linkValue = model.link || '—'
  while (linkFont > 11) {
    ctx.font = `600 ${linkFont}px ui-monospace, SFMono-Regular, monospace`
    if (ctx.measureText(linkValue).width <= 760) break
    linkFont -= 1
  }
  ctx.font = `600 ${linkFont}px ui-monospace, SFMono-Regular, monospace`
  const linkText = model.link ? fitText(ctx, model.link, 760) : '—'
  ctx.fillText(linkText, 46, 589)

  const captured = new Date(model.capturedAt * 1000).toISOString().replace('T', ' ').slice(0, 19)
  ctx.fillStyle = 'rgba(167,243,208,0.82)'
  ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif'
  drawRight(ctx, 'CAPTURED', 1154, 563)
  ctx.fillStyle = 'rgba(226,232,240,0.78)'
  ctx.font = '600 13px ui-monospace, SFMono-Regular, monospace'
  drawRight(ctx, `${captured} UTC`, 1154, 589)

  ctx.fillStyle = 'rgba(255,255,255,0.55)'
  ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif'
  ctx.fillText(model.watermark, 46, 614)
  ctx.fillStyle = 'rgba(255,255,255,0.42)'
  ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace'
  drawRight(ctx, 'TERRA · LAND RECORD CARD', 1154, 614)

  ctx.restore()

  // Crisp card edge.
  ctx.beginPath()
  ctx.roundRect(1.5, 1.5, W - 3, H - 3, CARD_RADIUS - 2)
  ctx.strokeStyle = 'rgba(255,255,255,0.22)'
  ctx.lineWidth = 2
  ctx.stroke()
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
