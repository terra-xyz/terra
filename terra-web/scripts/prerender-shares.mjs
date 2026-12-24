#!/usr/bin/env node
// Build-time static share page for the pilot parcel (zero npm dependencies).
//
// WhatsApp / X / iMessage crawlers do not run the SPA's JavaScript, so they
// cannot read OG tags injected at runtime. After `vite build`, this script
// writes one static page:
//
//   dist/parcel/<address>/index.html   (built SPA shell + OG/Twitter/canonical)
//   dist/parcel/<address>/card.png     (pre-generated 1200x630 PNG card)
//
// The HTML still boots the SPA (absolute `/terra/assets/...` URLs resolve
// from nested paths too) and its canonical URL points at the public route
// `/parcel/<address>/`. The PNG is encoded with Node's zlib + a small PNG
// chunk writer so the build stays dependency-free.

import { deflateSync } from 'node:zlib'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const DIST_DIR = join(SCRIPT_DIR, '..', 'dist')
const MANIFEST_PATH = join(SCRIPT_DIR, '..', 'public', 'pilot', 'odm', 'manifest.json')

export const DEFAULT_SITE_ORIGIN = 'https://terra-nu-five.vercel.app'
export const PILOT_SHARE_ADDRESS = '5TCC6Ruf6Z9GKWNCQftTEUUzKA2daFFFze7GHMLW8rbK'
export const SHARE_CARD_WIDTH = 1200
export const SHARE_CARD_HEIGHT = 630

// ---------------------------------------------------------------------------
// PNG writer (RGB, 8-bit, filter 0, zlib IDAT) + tiny raster helpers
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([length, typeBuf, data, crc])
}

/** Encode a raw RGB buffer (width * height * 3 bytes) as a PNG. */
export function encodePng(width, height, rgb) {
  if (rgb.length !== width * height * 3) {
    throw new Error(`encodePng: expected ${width * height * 3} bytes, got ${rgb.length}`)
  }
  const stride = width * 3
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0 // filter type: None
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // colour type: truecolour RGB
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function parseColor(value) {
  if (Array.isArray(value)) {
    return [value[0], value[1], value[2], value[3] ?? 255]
  }
  const hex = String(value).replace('#', '')
  if (hex.length === 3) {
    return [
      parseInt(hex[0] + hex[0], 16),
      parseInt(hex[1] + hex[1], 16),
      parseInt(hex[2] + hex[2], 16),
      255,
    ]
  }
  if (hex.length === 6 || hex.length === 8) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
      hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255,
    ]
  }
  return [255, 255, 255, 255]
}

function createImage(width, height) {
  return { width, height, pixels: Buffer.alloc(width * height * 3) }
}

function blendPixel(img, x, y, rgba) {
  const px = Math.round(x)
  const py = Math.round(y)
  if (px < 0 || py < 0 || px >= img.width || py >= img.height) return
  const idx = (py * img.width + px) * 3
  const alpha = (rgba[3] ?? 255) / 255
  if (alpha >= 1) {
    img.pixels[idx] = rgba[0]
    img.pixels[idx + 1] = rgba[1]
    img.pixels[idx + 2] = rgba[2]
    return
  }
  img.pixels[idx] = Math.round(img.pixels[idx] * (1 - alpha) + rgba[0] * alpha)
  img.pixels[idx + 1] = Math.round(img.pixels[idx + 1] * (1 - alpha) + rgba[1] * alpha)
  img.pixels[idx + 2] = Math.round(img.pixels[idx + 2] * (1 - alpha) + rgba[2] * alpha)
}

function fillRect(img, x, y, w, h, value) {
  const rgba = Array.isArray(value) ? value : parseColor(value)
  const x0 = Math.max(0, Math.round(x))
  const y0 = Math.max(0, Math.round(y))
  const x1 = Math.min(img.width, Math.round(x + w))
  const y1 = Math.min(img.height, Math.round(y + h))
  for (let py = y0; py < y1; py += 1) {
    for (let px = x0; px < x1; px += 1) blendPixel(img, px, py, rgba)
  }
}

function strokeRect(img, x, y, w, h, value, thickness = 1) {
  fillRect(img, x, y, w, thickness, value)
  fillRect(img, x, y + h - thickness, w, thickness, value)
  fillRect(img, x, y, thickness, h, value)
  fillRect(img, x + w - thickness, y, thickness, h, value)
}

function fillRoundedRect(img, x, y, w, h, radius, value) {
  const r = Math.min(radius, w / 2, h / 2)
  const rgba = Array.isArray(value) ? value : parseColor(value)
  fillRect(img, x + r, y, w - 2 * r, h, rgba)
  fillRect(img, x, y + r, w, h - 2 * r, rgba)
  for (const [cx, cy] of [
    [x + r, y + r],
    [x + w - r - 1, y + r],
    [x + r, y + h - r - 1],
    [x + w - r - 1, y + h - r - 1],
  ]) {
    for (let py = Math.floor(cy - r); py <= Math.ceil(cy + r); py += 1) {
      for (let px = Math.floor(cx - r); px <= Math.ceil(cx + r); px += 1) {
        if (Math.hypot(px - cx, py - cy) <= r) blendPixel(img, px, py, rgba)
      }
    }
  }
}

function fillCircle(img, cx, cy, radius, value) {
  const rgba = Array.isArray(value) ? value : parseColor(value)
  for (let py = Math.floor(cy - radius); py <= Math.ceil(cy + radius); py += 1) {
    for (let px = Math.floor(cx - radius); px <= Math.ceil(cx + radius); px += 1) {
      if (Math.hypot(px - cx, py - cy) <= radius) blendPixel(img, px, py, rgba)
    }
  }
}

function drawLine(img, x0, y0, x1, y1, value, thickness = 1) {
  const rgba = Array.isArray(value) ? value : parseColor(value)
  let x = Math.round(x0)
  let y = Math.round(y0)
  const ex = Math.round(x1)
  const ey = Math.round(y1)
  const dx = Math.abs(ex - x)
  const dy = Math.abs(ey - y)
  const sx = x < ex ? 1 : -1
  const sy = y < ey ? 1 : -1
  let err = dx - dy
  const offset = Math.floor(thickness / 2)
  for (;;) {
    fillRect(img, x - offset, y - offset, thickness, thickness, rgba)
    if (x === ex && y === ey) break
    const e2 = 2 * err
    if (e2 > -dy) {
      err -= dy
      x += sx
    }
    if (e2 < dx) {
      err += dx
      y += sy
    }
  }
}

function fillPolygon(img, points, value) {
  if (points.length < 3) return
  const rgba = Array.isArray(value) ? value : parseColor(value)
  const ys = points.map(([, y]) => y)
  const minY = Math.max(0, Math.floor(Math.min(...ys)))
  const maxY = Math.min(img.height - 1, Math.ceil(Math.max(...ys)))
  for (let y = minY; y <= maxY; y += 1) {
    const scan = y + 0.5
    const xs = []
    for (let i = 0; i < points.length; i += 1) {
      const [x1, y1] = points[i]
      const [x2, y2] = points[(i + 1) % points.length]
      if ((y1 <= scan && y2 > scan) || (y2 <= scan && y1 > scan)) {
        xs.push(x1 + ((scan - y1) / (y2 - y1)) * (x2 - x1))
      }
    }
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.max(0, Math.ceil(xs[i] - 0.5))
      const x1 = Math.min(img.width - 1, Math.floor(xs[i + 1] - 0.5))
      for (let x = x0; x <= x1; x += 1) blendPixel(img, x, y, rgba)
    }
  }
}

// 5x7 pixel font for card text (uppercase ASCII + punctuation).
const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10011', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00110', '00110'],
  ',': ['00000', '00000', '00000', '00000', '00110', '00110', '01000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00010', '00010', '00100', '01000', '01000', '10000'],
  ':': ['00000', '00110', '00110', '00000', '00110', '00110', '00000'],
  '#': ['01010', '01010', '11111', '01010', '11111', '01010', '01010'],
  '?': ['01110', '10001', '00001', '00010', '00100', '00000', '00100'],
  '!': ['00100', '00100', '00100', '00100', '00100', '00000', '00100'],
  '(': ['00010', '00100', '01000', '01000', '01000', '00100', '00010'],
  ')': ['01000', '00100', '00010', '00010', '00010', '00100', '01000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
}

const GLYPH_SUBSTITUTES = {
  '·': '.',
  '•': '.',
  '—': '-',
  '–': '-',
  '→': '>',
  É: 'E',
  È: 'E',
  Ê: 'E',
  À: 'A',
  Ç: 'C',
}

function normalizeChars(text) {
  return String(text)
    .toUpperCase()
    .split('')
    .map((ch) => GLYPH_SUBSTITUTES[ch] ?? ch)
    .join('')
}

export function measureCardText(text, scale = 2, spacing = 1) {
  const normalized = normalizeChars(text)
  if (normalized.length === 0) return 0
  return normalized.length * (5 + spacing) * scale - spacing * scale
}

function drawText(img, text, x, y, scale, value, spacing = 1) {
  const rgba = Array.isArray(value) ? value : parseColor(value)
  const normalized = normalizeChars(text)
  let cursor = x
  for (const ch of normalized) {
    const glyph = FONT[ch] ?? FONT['?']
    for (let row = 0; row < glyph.length; row += 1) {
      for (let col = 0; col < glyph[row].length; col += 1) {
        if (glyph[row][col] === '1') {
          fillRect(img, cursor + col * scale, y + row * scale, scale, scale, rgba)
        }
      }
    }
    cursor += (5 + spacing) * scale
  }
  return cursor
}

// ---------------------------------------------------------------------------
// Share card composition (1200 x 630)
// ---------------------------------------------------------------------------

function backgroundPixels(width, height) {
  const img = createImage(width, height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const t = (x * 0.25 + y * 0.75) / (width * 0.25 + height * 0.75)
      let r = Math.round(5 + t * 8)
      let g = Math.round(16 + t * 28)
      let b = Math.round(13 + t * 22)
      const dx = x - 990
      const dy = y - 170
      const glow = Math.max(0, 1 - Math.hypot(dx, dy) / 520)
      r += glow * 6
      g += glow * 36
      b += glow * 18
      const dx2 = x - 110
      const dy2 = y - 590
      const warm = Math.max(0, 1 - Math.hypot(dx2, dy2) / 380)
      r += warm * 16
      g += warm * 5
      b += warm * 5
      const idx = (y * width + x) * 3
      img.pixels[idx] = Math.min(255, Math.round(r))
      img.pixels[idx + 1] = Math.min(255, Math.round(g))
      img.pixels[idx + 2] = Math.min(255, Math.round(b))
    }
  }
  return img
}

function polygonPanelPoints(ring, box) {
  const pts = Array.isArray(ring) ? ring.filter((p) => Array.isArray(p) && p.length >= 2) : []
  const fallback = [
    [11.501, 3.847],
    [11.50126, 3.8470248],
    [11.5012392, 3.84731],
    [11.5010208, 3.8472914],
  ]
  const use = pts.length >= 3 ? pts : fallback
  const lons = use.map(([lon]) => lon)
  const lats = use.map(([, lat]) => lat)
  const minLon = Math.min(...lons)
  const maxLon = Math.max(...lons)
  const minLat = Math.min(...lats)
  const maxLat = Math.max(...lats)
  const spanLon = Math.max(1e-9, maxLon - minLon)
  const spanLat = Math.max(1e-9, maxLat - minLat)
  const scale = Math.min(box.w / spanLon, box.h / spanLat) * 0.82
  const cx = box.x + box.w / 2
  const cy = box.y + box.h / 2
  const midLon = (minLon + maxLon) / 2
  const midLat = (minLat + maxLat) / 2
  return use.map(([lon, lat]) => [
    cx + (lon - midLon) * scale,
    cy - (lat - midLat) * scale,
  ])
}

const DEFAULT_PILOT_RING = [
  [11.501, 3.847],
  [11.50126, 3.8470248],
  [11.5012392, 3.84731],
  [11.5010208, 3.8472914],
]

function fitCardText(text, maxWidth, scale, spacing = 1) {
  const normalized = String(text)
  if (measureCardText(normalized, scale, spacing) <= maxWidth) return normalized
  let out = normalized
  while (out.length > 1 && measureCardText(`${out}...`, scale, spacing) > maxWidth) {
    out = out.slice(0, -1)
  }
  return `${out}...`
}

function ringMetrics(ring) {
  const R = 6371008.8
  const rad = Math.PI / 180
  const closed =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
  const points = closed ? ring.slice(0, -1) : ring
  let areaSum = 0
  let perimeter = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [lon1, lat1] = points[j]
    const [lon2, lat2] = points[i]
    areaSum += (lon2 - lon1) * rad * (2 + Math.sin(lat1 * rad) + Math.sin(lat2 * rad))
    const dLat = (lat2 - lat1) * rad
    const dLon = (lon2 - lon1) * rad
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2
    perimeter += 2 * R * Math.asin(Math.min(1, Math.sqrt(a)))
  }
  return {
    areaM2: Math.abs((areaSum * R * R) / 2),
    perimeterM: perimeter,
    vertices: points.length,
  }
}

function formatCardArea(areaM2) {
  if (!Number.isFinite(areaM2)) return '—'
  if (areaM2 >= 1_000_000) return `${(areaM2 / 1_000_000).toFixed(2)} KM2`
  if (areaM2 >= 10_000) return `${Math.round(areaM2).toLocaleString('en-US')} M2`
  return `${areaM2.toFixed(1)} M2`
}

function formatCardPerimeter(perimeterM) {
  if (!Number.isFinite(perimeterM)) return '—'
  if (perimeterM >= 1000) return `${(perimeterM / 1000).toFixed(2)} KM`
  return `${Math.round(perimeterM).toLocaleString('en-US')} M`
}

function drawTerraCube(img, x, y, size) {
  const s = size / 48
  const pt = (px, py) => [x + px * s, y + py * s]
  fillPolygon(img, [pt(24, 4), pt(40.8, 13.6), pt(24, 23.2), pt(7.2, 13.6)], '#ef444438')
  fillPolygon(img, [pt(7.2, 13.6), pt(24, 23.2), pt(24, 43.2), pt(7.2, 33.6)], '#ef444424')
  fillPolygon(img, [pt(40.8, 13.6), pt(24, 23.2), pt(24, 43.2), pt(40.8, 33.6)], '#ef444438')
  const edge = Math.max(2, Math.round(2.4 * s))
  const core = Math.max(2, Math.round(3.2 * s))
  drawLine(img, ...pt(24, 23.2), ...pt(7.2, 13.6), '#ff5a5f', edge)
  drawLine(img, ...pt(24, 23.2), ...pt(40.8, 13.6), '#ff5a5f', edge)
  drawLine(img, ...pt(24, 23.2), ...pt(24, 43.2), '#ff5a5f', edge)
  drawLine(img, ...pt(24, 23.2), ...pt(7.2, 13.6), '#ff3b41', core)
  drawLine(img, ...pt(24, 23.2), ...pt(40.8, 13.6), '#ff3b41', core)
  drawLine(img, ...pt(24, 23.2), ...pt(24, 43.2), '#ff3b41', core)
  const [cx, cy] = pt(24, 23.2)
  fillCircle(img, cx, cy, Math.max(3, 3.5 * s), '#120607')
  fillCircle(img, cx, cy, Math.max(2, 2 * s), '#ff3b41')
}

function drawStatCard(img, x, y, w, h, label, value, valueColor = '#f8fafc') {
  fillRoundedRect(img, x, y, w, h, 12, '#ffffff0e')
  strokeRect(img, x, y, w, h, '#ffffff1a', 1)
  drawText(img, label, x + 12, y + 12, 1, '#ffffff88')
  const text = String(value)
  let scale = 2
  if (measureCardText(text, scale) > w - 24) scale = 1
  drawText(img, fitCardText(text, w - 24, scale), x + 12, y + 30, scale, valueColor)
}

function drawContractless(img, cx, cy) {
  const arcs = [
    [8, -0.7, 0.7],
    [15, -0.65, 0.65],
    [22, -0.6, 0.6],
  ]
  for (const [radius, a0, a1] of arcs) {
    let prev = null
    const steps = 10
    for (let i = 0; i <= steps; i += 1) {
      const angle = a0 + ((a1 - a0) * i) / steps
      const point = [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]
      if (prev) drawLine(img, prev[0], prev[1], point[0], point[1], '#f8fafc99', 2)
      prev = point
    }
  }
}

/**
 * Render the static pilot-parcel share card (debit-card style) and return PNG
 * bytes. Pure Node: no canvas, fonts or image dependencies.
 */
export function renderShareCard(input = {}) {
  const parcelName = input.parcelName ?? 'Soa Pilot Parcel'
  const address = input.address ?? PILOT_SHARE_ADDRESS
  const region = input.region ?? 'Soa / Yaoundé, Cameroon'
  const network = input.network ?? 'Solana devnet'
  const ring = input.ring ?? null
  const ringForMetrics =
    Array.isArray(ring) && ring.length >= 3 ? ring : DEFAULT_PILOT_RING
  const metrics = ringMetrics(ringForMetrics)
  const areaM2 = input.areaM2 ?? metrics.areaM2
  const perimeterM = input.perimeterM ?? metrics.perimeterM
  const vertices = input.vertices ?? metrics.vertices
  const geometryHash = input.geometryHash ?? ''
  const source = String(input.source ?? 'DEMO').toUpperCase()
  const capturedAt = input.capturedAt ? new Date(input.capturedAt) : null
  const capturedLabel =
    capturedAt && !Number.isNaN(capturedAt.getTime())
      ? `${capturedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC`
      : 'DEMO FIXTURE'

  const img = backgroundPixels(SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT)
  const white = '#f8fafc'
  const muted = '#94a3b8'
  const green = '#22c55e'
  const mint = '#86efac'
  const cyan = '#bfe8ff'

  // Outer card edge.
  strokeRect(img, 14, 14, SHARE_CARD_WIDTH - 28, SHARE_CARD_HEIGHT - 28, '#ffffff24', 2)

  // Brand row: Terra cube + wordmark + subtitle.
  drawTerraCube(img, 48, 34, 56)
  drawText(img, 'terra.', 118, 46, 4, white)
  drawText(img, 'PHYSICAL WORLD REGISTRY', 121, 90, 1, '#a7f3d0cc')

  // Public record pill (top right).
  const pillLabel = 'PUBLIC RECORD'
  const pillTextW = measureCardText(pillLabel, 2)
  const pillW = pillTextW + 56
  const pillX = 1152 - pillW
  const pillY = 38
  fillRoundedRect(img, pillX, pillY, pillW, 40, 20, '#86efac55')
  fillRoundedRect(img, pillX + 2, pillY + 2, pillW - 4, 36, 18, '#04110cf2')
  fillCircle(img, pillX + 22, pillY + 20, 5, green)
  drawText(img, pillLabel, pillX + 36, pillY + 13, 2, '#a7f3d0')
  const netLabel = fitCardText(network.toUpperCase(), 260, 1)
  drawText(img, netLabel, 1152 - measureCardText(netLabel, 1), 94, 1, '#cbd5e1aa')

  // Chip + contactless.
  fillRoundedRect(img, 48, 128, 54, 40, 8, '#d4a953')
  drawLine(img, 75, 128, 75, 168, '#3c2c0c', 1)
  drawLine(img, 48, 148, 102, 148, '#3c2c0c', 1)
  strokeRect(img, 60, 138, 30, 20, '#3c2c0c', 1)
  drawContractless(img, 122, 148)
  drawText(img, 'LAND PARCEL', 152, 134, 1, '#a7f3d0dd')
  drawText(img, 'PUBLIC PARCEL RECORD', 152, 150, 1, '#cbd5e199')

  // Parcel name.
  drawText(img, fitCardText(parcelName, 540, 4), 48, 184, 4, white)

  // Parcel id / claim address grouped like a card number.
  drawText(img, 'PARCEL ID / CLAIM ADDRESS', 48, 232, 1, '#ffffff88')
  const groups = (address.match(/.{1,4}/g) ?? [address]).slice(0, 12)
  drawText(img, groups.slice(0, 6).join(' '), 48, 254, 2, '#f8fafccc')
  if (groups.length > 6) {
    drawText(img, groups.slice(6).join(' '), 48, 280, 2, '#f8fafccc')
  }

  // Key stats grid (3 × 2).
  const tileW = 168
  const tileH = 68
  const gap = 12
  const networkTile = /devnet/i.test(network)
    ? 'SOLANA DEVNET'
    : /testnet/i.test(network)
      ? 'TESTNET'
      : /mainnet/i.test(network)
        ? 'MAINNET'
        : network.toUpperCase()
  const tiles = [
    ['AREA', formatCardArea(areaM2)],
    ['PERIMETER', formatCardPerimeter(perimeterM)],
    ['VERTICES', `${vertices}`],
    ['NETWORK', networkTile],
    ['RECORD', 'PUBLIC'],
    ['SOURCE', source === 'OPENDRONEMAP' ? 'ODM' : source],
  ]
  tiles.forEach(([label, value], index) => {
    const col = index % 3
    const row = Math.floor(index / 3)
    drawStatCard(
      img,
      48 + col * (tileW + gap),
      310 + row * (tileH + 12),
      tileW,
      tileH,
      label,
      value,
      label === 'AREA' || label === 'PERIMETER' ? white : '#e2e8f0',
    )
  })

  // Right panel: land geometry window.
  const panel = { x: 616, y: 126, w: 536, h: 404 }
  fillRoundedRect(img, panel.x, panel.y, panel.w, panel.h, 24, '#86efac3d')
  fillRoundedRect(img, panel.x + 2, panel.y + 2, panel.w - 4, panel.h - 4, 22, '#02120ce6')
  drawText(img, 'LAND GEOMETRY', panel.x + 24, panel.y + 24, 1, '#a7f3d0dd')
  const vertexLabel = `${vertices} VERTICES - POLYGON`
  drawText(
    img,
    vertexLabel,
    panel.x + panel.w - 24 - measureCardText(vertexLabel, 1),
    panel.y + 24,
    1,
    '#cbd5e188',
  )

  const geomBox = { x: panel.x + 28, y: panel.y + 54, w: panel.w - 56, h: panel.h - 130 }
  for (let i = 1; i < 4; i += 1) {
    const gx = geomBox.x + (geomBox.w * i) / 4
    const gy = geomBox.y + (geomBox.h * i) / 4
    drawLine(img, gx, geomBox.y, gx, geomBox.y + geomBox.h, '#ffffff12', 1)
    drawLine(img, geomBox.x, gy, geomBox.x + geomBox.w, gy, '#ffffff12', 1)
  }
  const points = polygonPanelPoints(ring, geomBox)
  fillPolygon(img, points, '#22c55e38')
  for (let i = 0; i < points.length; i += 1) {
    const [x1, y1] = points[i]
    const [x2, y2] = points[(i + 1) % points.length]
    drawLine(img, x1, y1, x2, y2, '#d1fae5', 3)
  }
  const centroid = points.reduce(
    (acc, [x, y]) => [acc[0] + x / points.length, acc[1] + y / points.length],
    [0, 0],
  )
  drawLine(img, centroid[0] - 9, centroid[1], centroid[0] + 9, centroid[1], '#d1fae5cc', 2)
  drawLine(img, centroid[0], centroid[1] - 9, centroid[0], centroid[1] + 9, '#d1fae5cc', 2)
  for (const [x, y] of points) {
    fillCircle(img, x, y, 7, '#06130f')
    fillCircle(img, x, y, 5, '#d1fae5')
    fillCircle(img, x, y, 2, '#06130f')
  }

  const hashRaw = String(geometryHash || '')
  const shortHash = hashRaw
    ? hashRaw.length > 22
      ? `${hashRaw.slice(0, 12)}...${hashRaw.slice(-8)}`
      : hashRaw
    : '—'
  drawText(img, `GEOMETRY HASH ${shortHash}`, panel.x + 24, panel.y + panel.h - 34, 1, '#cbd5e188')
  const rightLabel = 'DISPLAY GEOMETRY - NOT SURVEY-GRADE'
  drawText(
    img,
    rightLabel,
    panel.x + panel.w - 24 - measureCardText(rightLabel, 1),
    panel.y + panel.h - 34,
    1,
    '#cbd5e166',
  )

  // Footer: public record link + timestamp + disclosure.
  fillRect(img, 48, 542, 1104, 1, '#ffffff1f')
  drawText(img, 'PUBLIC RECORD LINK', 48, 556, 1, '#a7f3d0cc')
  const linkUrl =
    typeof input.link === 'string' && input.link.trim()
      ? input.link.trim()
      : `https://terra-nu-five.vercel.app/parcel/${address}/`
  const linkScale = measureCardText(linkUrl, 2) <= 780 ? 2 : 1
  drawText(img, linkUrl, 48, 576, linkScale, cyan)
  drawText(img, 'CAPTURED', 1152 - measureCardText('CAPTURED', 1), 556, 1, '#a7f3d0cc')
  drawText(
    img,
    fitCardText(capturedLabel, 260, 1),
    1152 - measureCardText(fitCardText(capturedLabel, 260, 1), 1),
    576,
    1,
    '#cbd5e1cc',
  )
  drawText(img, 'NOT A CADASTRAL SURVEY - DEMO PILOT FIXTURE', 48, 610, 1, '#ffffff88')
  drawText(
    img,
    'TERRA - LAND RECORD CARD',
    1152 - measureCardText('TERRA - LAND RECORD CARD', 1),
    610,
    1,
    '#ffffff70',
  )

  return encodePng(SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT, img.pixels)
}

// ---------------------------------------------------------------------------
// Static page meta injection
// ---------------------------------------------------------------------------

export function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Replace the root document's title/description/OG tags with parcel-specific
 * meta. Asset links are left untouched so the SPA still boots from the
 * nested route.
 */
export function injectShareMeta(html, meta) {
  const title = escapeHtml(meta.title)
  const description = escapeHtml(meta.description)
  const canonicalUrl = escapeHtml(meta.canonicalUrl)
  const imageUrl = escapeHtml(meta.imageUrl)
  const imageAlt = escapeHtml(meta.imageAlt ?? meta.title)
  let out = html
    .replace(/<title>[\s\S]*?<\/title>\s*/gi, '')
    .replace(/<meta\s+name=["']description["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+property=["']og:[^"']*["'][^>]*>\s*/gi, '')
    .replace(/<meta\s+name=["']twitter:[^"']*["'][^>]*>\s*/gi, '')
    .replace(/<link\s+rel=["']canonical["'][^>]*>\s*/gi, '')

  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    `<link rel="canonical" href="${canonicalUrl}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:site_name" content="Terra" />',
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    `<meta property="og:url" content="${canonicalUrl}" />`,
    `<meta property="og:image" content="${imageUrl}" />`,
    '<meta property="og:image:type" content="image/png" />',
    `<meta property="og:image:width" content="${SHARE_CARD_WIDTH}" />`,
    `<meta property="og:image:height" content="${SHARE_CARD_HEIGHT}" />`,
    `<meta property="og:image:alt" content="${imageAlt}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    `<meta name="twitter:image" content="${imageUrl}" />`,
    `<meta name="twitter:image:alt" content="${imageAlt}" />`,
  ].join('\n    ')

  if (!/<\/head>/i.test(out)) throw new Error('index.html has no </head> to inject share meta')
  out = out.replace(/<\/head>/i, `    ${tags}\n  </head>`)

  const noscript =
    `<noscript><main style="font-family:system-ui,sans-serif;padding:24px;max-width:640px">` +
    `<h1>${title}</h1><p>${description}</p>` +
    `<p><a href="${canonicalUrl}">Open the Terra public parcel record</a></p></main></noscript>`
  if (/<\/body>/i.test(out)) {
    out = out.replace(/<\/body>/i, `    ${noscript}\n  </body>`)
  }
  return out
}

function normalizeBasePath(value) {
  if (!value) return null
  let base = String(value).trim()
  if (!base.startsWith('/')) base = `/${base}`
  if (!base.endsWith('/')) base = `${base}/`
  return base
}

function inferBasePath(html) {
  const match = html.match(/(?:href|src)=["']([^"']*?)favicon\.svg["']/i)
  if (!match) return null
  const prefix = match[1]
  if (!prefix.startsWith('/')) return null
  const slash = prefix.lastIndexOf('/')
  return slash >= 0 ? prefix.slice(0, slash + 1) || '/' : null
}

function ensureTrailingSlash(value) {
  return value.endsWith('/') ? value : `${value}/`
}

function loadPilotManifest() {
  try {
    if (!existsSync(MANIFEST_PATH)) return null
    return JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8'))
  } catch {
    return null
  }
}

/**
 * Write the static share page + PNG card into `dist/`.
 * Base path defaults to the built HTML's favicon prefix (or TERRA_BASE_PATH),
 * so nested Pages deployments keep absolute asset and OG URLs correct.
 */
export function prerenderShares(options = {}) {
  const distDir = options.distDir ?? DIST_DIR
  const indexPath = join(distDir, 'index.html')
  if (!existsSync(indexPath)) {
    throw new Error(`${indexPath} missing — run \`vite build\` first`)
  }
  const template = readFileSync(indexPath, 'utf-8')
  const manifest = loadPilotManifest()
  const pilot = options.pilot ?? {}
  const address = pilot.address ?? manifest?.claim_address ?? PILOT_SHARE_ADDRESS
  if (!/^[A-Za-z0-9_-]+$/.test(address)) {
    throw new Error(`Unsafe pilot share address: ${address}`)
  }
  const shortName = pilot.shortName ?? manifest?.short_name ?? 'Soa Pilot Parcel'
  const region = pilot.region ?? manifest?.region ?? 'Soa / Yaoundé, Cameroon'
  const ring = pilot.ring ?? manifest?.geometry?.ring ?? null

  const basePath =
    normalizeBasePath(options.basePath) ??
    normalizeBasePath(process.env.TERRA_BASE_PATH) ??
    inferBasePath(template) ??
    '/'

  let siteBase
  const configuredSite =
    options.siteUrl ?? process.env.TERRA_SITE_URL ?? process.env.TERRA_PUBLIC_URL
  if (configuredSite) {
    siteBase = ensureTrailingSlash(configuredSite)
  } else if (process.env.VERCEL) {
    // Vercel injects these at build time: use the deployment's own origin so
    // canonical/OG/card links stay consistent with where the site is served
    // (production alias for production builds, deployment URL for previews).
    const host =
      process.env.VERCEL_ENV === 'production'
        ? process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL
        : process.env.VERCEL_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL
    const origin = host || process.env.TERRA_PUBLIC_ORIGIN || DEFAULT_SITE_ORIGIN
    siteBase = ensureTrailingSlash(
      host ? `https://${origin}` : origin,
    )
  } else {
    const origin = process.env.TERRA_PUBLIC_ORIGIN || DEFAULT_SITE_ORIGIN
    siteBase = new URL(basePath, ensureTrailingSlash(origin)).href
  }

  const encoded = encodeURIComponent(address)
  const pageUrl = `${siteBase}parcel/${encoded}/`
  const imageUrl = `${pageUrl}card.png`
  const shortAddress =
    address.length > 14 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address
  const title = `${shortName} — Terra public parcel record`
  const description =
    `Public, no-wallet readback of Terra pilot parcel claim ${address} on ` +
    `${pilot.network ?? 'Solana devnet'}: evidence hashes, validator reviews, quorum status and Explorer links.`
  const imageAlt = `Terra pilot parcel claim share card — ${shortName} (${shortAddress})`

  const card = renderShareCard({
    parcelName: shortName,
    address,
    region,
    ring,
    link: pageUrl,
    network: pilot.network ?? 'Solana devnet',
    areaM2: pilot.areaM2 ?? manifest?.geometry?.area_m2 ?? null,
    geometryHash:
      pilot.geometryHash ??
      manifest?.geometry?.geometry_version_hash ??
      manifest?.geometry?.geometry_sha256 ??
      '',
    vertices: pilot.vertices ?? manifest?.geometry?.vertices ?? undefined,
    source: pilot.source ?? manifest?.source ?? 'demo',
    capturedAt: pilot.capturedAt ?? manifest?.anchored_at ?? null,
  })
  const pageHtml = injectShareMeta(template, {
    title,
    description,
    canonicalUrl: pageUrl,
    imageUrl,
    imageAlt,
  })

  const outDir = join(distDir, 'parcel', address)
  mkdirSync(outDir, { recursive: true })
  const cardPath = join(outDir, 'card.png')
  const pagePath = join(outDir, 'index.html')
  writeFileSync(cardPath, card)
  writeFileSync(pagePath, pageHtml)

  if (options.log !== false) {
    console.log(
      `prerender-shares: wrote parcel/${address}/index.html + card.png (${card.length} B, og:image ${imageUrl})`,
    )
  }
  return {
    address,
    shareUrl: pageUrl,
    imageUrl,
    pagePath,
    cardPath,
    cardBytes: card.length,
    basePath,
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    prerenderShares()
  } catch (error) {
    console.error(`FAIL  ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}
