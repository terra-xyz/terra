#!/usr/bin/env node
// Reproducible generator for the committed central-Paris AOI open-data
// fallback snapshot. Fetches IGN Apicarto parcels + OpenStreetMap Overpass
// buildings, normalises them with the same rules as the browser adapters,
// hashes the raw payload and every feature, then writes the artifacts plus
// public/open-data/index.json with exact artifact SHA-256 digests.
//
// Usage: node scripts/generate-open-data-snapshot.mjs
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const outDir = join(root, 'public', 'open-data')
const AOI = { minx: 2.344, miny: 48.85, maxx: 2.361, maxy: 48.863 }
const UA = 'TerraOpenDataDemo/1.0'
const IGN_BASE = 'https://apicarto.ign.fr/api/cadastre/parcelle'
const IGN_ADAPTER_VERSION = 'ign-cadastre-v3'
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
]
const OVERPASS_ADAPTER_VERSION = 'overpass-buildings-v3'

const sha256 = (text) => createHash('sha256').update(text).digest('hex')

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const obj = value
  return `{${Object.keys(obj)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`)
    .join(',')}}`
}

function attributesOf(obj) {
  const out = {}
  for (const [key, value] of Object.entries(obj)) {
    if (value === null || value === undefined) continue
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = String(value)
    }
  }
  return out
}

function parseArea(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const n = Number(value.replace(',', '.').replace(/[^0-9.+-]/g, ''))
    if (Number.isFinite(n)) return n
  }
  return null
}

function parseNumeric(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value !== 'string') return null
  const m = value.replace(',', '.').match(/[-+]?\d*\.?\d+/)
  if (!m) return null
  const n = Number(m[0])
  return Number.isFinite(n) ? n : null
}

function heightProvenance(height, levels) {
  if (height != null && height > 0) return 'mapped'
  if (levels != null && levels > 0) return 'levels'
  return 'estimated'
}

async function fetchText(url, init, label) {
  let lastErr
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'User-Agent': UA, Accept: 'application/json', ...(init?.headers ?? {}) },
      })
      if (!res.ok) throw new Error(`${label}: HTTP ${res.status}`)
      return await res.text()
    } catch (err) {
      lastErr = err
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt))
    }
  }
  throw lastErr
}

async function fetchIgn() {
  const geom = JSON.stringify({
    type: 'Polygon',
    coordinates: [[
      [AOI.minx, AOI.miny],
      [AOI.maxx, AOI.miny],
      [AOI.maxx, AOI.maxy],
      [AOI.minx, AOI.maxy],
      [AOI.minx, AOI.miny],
    ]],
  })
  const url = `${IGN_BASE}?geom=${encodeURIComponent(geom)}&_limit=200`
  const text = await fetchText(url, {}, 'IGN')
  const data = JSON.parse(text)
  const rawFeatures = Array.isArray(data) ? data : (data.features ?? [])
  const retrievedAt = new Date().toISOString()
  const features = []
  const featureMeta = {}
  for (const raw of rawFeatures) {
    const props = raw.properties ?? raw
    const idu = String(props.idu ?? props.parcelle_id ?? raw.id ?? '')
    if (!idu || !raw.geometry) continue
    const id = `ign:${idu}`
    const section = props.section != null ? String(props.section) : ''
    const numero = props.numero != null ? String(props.numero) : ''
    features.push({
      id,
      name: `${section} ${numero}`.trim() || `Parcel ${idu}`,
      holder: '',
      status: 'observed',
      geometry: JSON.stringify(raw.geometry),
      area_m2: parseArea(props.contenance),
      created_at: retrievedAt,
      updated_at: retrievedAt,
    })
    featureMeta[id] = {
      recordId: id,
      featurePayloadSha256: sha256(canonicalJson(raw)),
      attributes: attributesOf(props),
    }
  }
  return {
    schemaVersion: 1,
    artifactId: 'paris-ign-parcels-v20261228',
    provider: 'ign-cadastre',
    kind: 'parcels',
    bbox: AOI,
    retrievedAt,
    license: 'IGN Apicarto open data — BD Parcellaire (Licence Ouverte / Etalab)',
    attribution: 'IGN Apicarto — BD Parcellaire © Etat français',
    sourceUrl: IGN_BASE,
    adapterVersion: IGN_ADAPTER_VERSION,
    rawPayloadSha256: sha256(text),
    features,
    featureMeta,
  }
}

async function fetchOverpass() {
  const { miny, minx, maxy, maxx } = AOI
  const ql =
    `[out:json][timeout:25];` +
    `(way["building"](${miny},${minx},${maxy},${maxx});` +
    `way["building:part"](${miny},${minx},${maxy},${maxx});` +
    `);out geom;`
  let text = ''
  let sourceUrl = ''
  let lastErr
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      text = await fetchText(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(ql)}`,
        },
        'Overpass',
      )
      sourceUrl = endpoint
      break
    } catch (err) {
      lastErr = err
    }
  }
  if (!sourceUrl) throw lastErr ?? new Error('Overpass failed')
  const data = JSON.parse(text)
  const retrievedAt = new Date().toISOString()
  const features = []
  const featureMeta = {}
  const seen = new Set()
  for (const raw of data.elements ?? []) {
    const osmId = Number(raw.id)
    if (!osmId || seen.has(osmId)) continue
    const tags = raw.tags ?? {}
    const geometry = raw.geometry
    if (!geometry || geometry.length < 4) continue
    seen.add(osmId)
    const ring = geometry.map((p) => [p.lon, p.lat])
    if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
      ring.push([ring[0][0], ring[0][1]])
    }
    const height = parseNumeric(tags.height)
    const levels = parseNumeric(tags['building:levels'])
    const roofHeight = parseNumeric(tags['roof:height'])
    features.push({
      osm_id: osmId,
      name: tags.name ?? null,
      building: tags.building ?? 'yes',
      building_part: tags['building:part'] ?? null,
      height_m: height,
      levels,
      roof_shape: tags['roof:shape'] ?? null,
      roof_height_m: roofHeight,
      material: tags.material ?? null,
      colour: tags.colour ?? null,
      roof_material: tags['roof:material'] ?? null,
      roof_colour: tags['roof:colour'] ?? null,
      geometry: { type: 'Polygon', coordinates: [ring] },
    })
    const attributes = attributesOf(tags)
    attributes.osm_id = String(osmId)
    attributes.osm_type = typeof raw.type === 'string' ? raw.type : 'way'
    if (typeof raw.timestamp === 'string') attributes.timestamp = raw.timestamp
    featureMeta[String(osmId)] = {
      recordId: `osm:${String(raw.type ?? 'way')}/${osmId}`,
      featurePayloadSha256: sha256(canonicalJson(raw)),
      attributes,
      heightProvenance: heightProvenance(height, levels),
    }
  }
  return {
    schemaVersion: 1,
    artifactId: 'paris-overpass-buildings-v20261228',
    provider: 'overpass',
    kind: 'buildings',
    bbox: AOI,
    retrievedAt,
    license: 'OpenStreetMap (ODbL) © OpenStreetMap contributors',
    attribution: '© OpenStreetMap contributors',
    sourceUrl,
    adapterVersion: OVERPASS_ADAPTER_VERSION,
    rawPayloadSha256: sha256(text),
    features,
    featureMeta,
  }
}

mkdirSync(outDir, { recursive: true })
const artifacts = []
for (const [artifact, filename] of [
  [await fetchIgn(), 'paris-ign-parcels.json'],
  [await fetchOverpass(), 'paris-overpass-buildings.json'],
]) {
  const path = `open-data/${filename}`
  const text = JSON.stringify(artifact)
  writeFileSync(join(outDir, filename), text)
  const digest = sha256(text)
  artifacts.push({
    id: artifact.artifactId,
    provider: artifact.provider,
    kind: artifact.kind,
    path,
    bbox: artifact.bbox,
    retrievedAt: artifact.retrievedAt,
    license: artifact.license,
    attribution: artifact.attribution,
    adapterVersion: artifact.adapterVersion,
    sha256: digest,
    featureCount: artifact.features.length,
  })
  console.log(`${filename}: ${artifact.features.length} features, ${text.length} bytes, sha256 ${digest}`)
}
const manifest = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  artifacts,
}
writeFileSync(join(outDir, 'index.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log('wrote public/open-data/index.json')
