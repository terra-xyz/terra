import express, { type NextFunction, type Request, type Response } from 'express'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  AuthError,
  type RawBodyRequest,
  callerOwns,
  checkStoryRateLimit,
  decodeWalletPubkey,
  getAuthStatus,
  getHeaderWallet,
  isValidHex32,
  isValidHexString,
  optionalCallerAuth,
  parseSignedRequest,
  redactUrlForLog,
  sendAuthError,
  signedPathFor,
  verifyAuthority,
  verifyAuthorityOrAnyWallet,
  verifyAuthorityOrWallet,
  verifyWallet,
} from './server/auth.ts'
import { DEMO_SCENARIOS, runDemoScenario } from './server/demoScenarios.ts'
import { estimateGeoJsonAreaM2, newId, sha256Hex, store } from './server/store.ts'
import {
  bboxCovers,
  fetchWorldBuildings,
  getWorldSourceCatalog,
  parseBbox,
} from './server/worldSources.ts'

const PORT = Number(process.env.PORT || 3000)
const HOST = '0.0.0.0'
const IS_PROD = process.env.NODE_ENV === 'production'
const WEB_ROOT = resolve(process.cwd(), 'terra-web')
const DIST_DIR = join(WEB_ROOT, 'dist')
const EXTERNAL_API_TARGET = process.env.TERRA_API_TARGET?.trim()

function asString(value: unknown, fallback = '', maxLen = 4096): string {
  if (typeof value !== 'string') return fallback
  return value.trim().slice(0, maxLen)
}

function asNumber(value: unknown, fallback = 0): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Math.floor(asNumber(value, fallback))
  return Math.min(max, Math.max(min, n))
}

function parsePolygonBbox(geometry: string | null): {
  minx: number | null
  miny: number | null
  maxx: number | null
  maxy: number | null
  centroid: string | null
} {
  if (!geometry) return { minx: null, miny: null, maxx: null, maxy: null, centroid: null }
  try {
    const parsed = JSON.parse(geometry) as { type?: string; coordinates?: number[][][] }
    const ring = parsed?.type === 'Polygon' ? parsed.coordinates?.[0] : null
    if (!ring || ring.length === 0) return { minx: null, miny: null, maxx: null, maxy: null, centroid: null }
    let minx = Infinity
    let miny = Infinity
    let maxx = -Infinity
    let maxy = -Infinity
    let sx = 0
    let sy = 0
    for (const [x, y] of ring) {
      if (x < minx) minx = x
      if (y < miny) miny = y
      if (x > maxx) maxx = x
      if (y > maxy) maxy = y
      sx += x
      sy += y
    }
    const cx = sx / ring.length
    const cy = sy / ring.length
    return {
      minx,
      miny,
      maxx,
      maxy,
      centroid: JSON.stringify({ type: 'Point', coordinates: [cx, cy] }),
    }
  } catch {
    return { minx: null, miny: null, maxx: null, maxy: null, centroid: null }
  }
}

function haversineMeters(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const R = 6_371_000
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function withAuth(res: Response, fn: () => void): void {
  try {
    fn()
  } catch (err) {
    if (!sendAuthError(res, err)) throw err
  }
}

function mountLocalApi(app: express.Express): void {
  const api = express.Router()
  api.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        ;(req as RawBodyRequest).rawBody = Buffer.from(buf)
      },
    }),
  )
  api.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
      res.status(413).json({ error: 'request body too large' })
      return
    }
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'invalid JSON body' })
      return
    }
    next(err)
  })
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store')
    next()
  })

  // Auth status & signature self-check
  api.get('/auth/status', (_req, res) => {
    res.json(getAuthStatus())
  })
  api.get('/auth/whoami', (req, res) => {
    const authHeader = req.get('authorization')?.trim()
    if (!authHeader) {
      res.json({ authenticated: false, authority: false, wallet: null })
      return
    }
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const path = signedPathFor(req)
      const headerWallet = getHeaderWallet(req)
      const result = verifyAuthorityOrWallet(signed, headerWallet, req.method, path)
      res.json({
        authenticated: true,
        authority: result.authority,
        wallet: result.wallet,
      })
    })
  })

  // Health (root + /api/v1/health)
  app.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({
      status: 'ok',
      database: 'up',
      osm_loaded: false,
      storage: 'local-preview',
    })
  })
  api.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      database: 'up',
      osm_loaded: false,
      storage: 'local-preview',
    })
  })

  // Deterministic demo scenario engine (all 8 Book of Intents scenarios)
  api.get('/demo/scenarios', (_req, res) => {
    res.json({
      demo: true,
      deterministic: true,
      seed_default: 'default',
      scenarios: DEMO_SCENARIOS,
    })
  })
  api.post('/demo/scenarios/:name', (req, res) => {
    const name = asString(req.params.name, '', 64)
    const seed = asString(req.body?.seed, 'default', 128) || 'default'
    const result = runDemoScenario(name, seed)
    if (!result) {
      res.status(404).json({
        error: `unknown scenario '${name}' — GET /demo/scenarios for the catalogue`,
      })
      return
    }
    res.json(result)
  })

  // Activity feed
  api.get('/activity', (req, res) => {
    const limit = clampInt(req.query.limit, 50, 1, 200)
    res.json({
      items: store.data.activity.slice(0, limit),
      source: 'local-preview',
      note: 'local preview records — no external database or on-chain indexer required',
    })
  })

  // Parcels CRUD
  api.get('/parcels', (req, res) => {
    const caller = optionalCallerAuth(req as RawBodyRequest)
    const minx = req.query.minx !== undefined ? asNumber(req.query.minx, NaN) : NaN
    const miny = req.query.miny !== undefined ? asNumber(req.query.miny, NaN) : NaN
    const maxx = req.query.maxx !== undefined ? asNumber(req.query.maxx, NaN) : NaN
    const maxy = req.query.maxy !== undefined ? asNumber(req.query.maxy, NaN) : NaN
    const filterBbox = [minx, miny, maxx, maxy].every(Number.isFinite)
    const list = filterBbox
      ? store.data.parcels.filter((p) => {
          const b = parsePolygonBbox(p.geometry)
          if (b.minx === null || b.miny === null || b.maxx === null || b.maxy === null) return false
          return b.maxx >= minx && b.minx <= maxx && b.maxy >= miny && b.miny <= maxy
        })
      : store.data.parcels
    res.json(
      list.map((p) => ({
        ...p,
        holder: callerOwns(caller, p.holder) ? p.holder : null,
      })),
    )
  })

  api.get('/parcels/:id', (req, res) => {
    const parcel = store.data.parcels.find((p) => p.id === req.params.id)
    if (!parcel) {
      res.status(404).json({ error: 'Parcel not found' })
      return
    }
    const caller = optionalCallerAuth(req as RawBodyRequest)
    res.json({
      ...parcel,
      holder: callerOwns(caller, parcel.holder) ? parcel.holder : null,
    })
  })

  api.post('/parcels', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const holder = asString(req.body?.holder, '', 128)
      const name = asString(req.body?.name, '', 200)
      if (!name || !holder) {
        res.status(400).json({ error: 'name and holder are required' })
        return
      }
      verifyAuthorityOrWallet(signed, holder, req.method, signedPathFor(req))
      const rawGeom = req.body?.geometry
      const geometryStr =
        typeof rawGeom === 'string'
          ? rawGeom
          : rawGeom && typeof rawGeom === 'object'
            ? JSON.stringify(rawGeom)
            : null
      const parsedGeom =
        typeof rawGeom === 'string'
          ? (() => {
              try {
                return JSON.parse(rawGeom)
              } catch {
                return null
              }
            })()
          : rawGeom
      const requestedStatus = asString(req.body?.status, 'registered', 32).toLowerCase()
      const allowedInitialStatuses = new Set(['registered', 'pending', 'draft', 'active'])
      const status = allowedInitialStatuses.has(requestedStatus) ? requestedStatus : 'registered'
      const now = new Date().toISOString()
      const parcel = {
        id: newId(),
        name,
        holder,
        status,
        geometry: geometryStr,
        area_m2: estimateGeoJsonAreaM2(parsedGeom),
        created_at: now,
        updated_at: now,
        onchain_id: asString(req.body?.onchain_id, '', 128) || null,
      }
      store.data.parcels.unshift(parcel)
      store.recordActivity('parcel.created', `Parcel "${parcel.name}" registered`, 'parcel')
      store.save()
      res.status(201).json(parcel)
    })
  })

  api.delete('/parcels/:id', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const idx = store.data.parcels.findIndex((p) => p.id === req.params.id)
      if (idx === -1) {
        res.status(404).json({ error: 'Parcel not found' })
        return
      }
      verifyAuthorityOrWallet(signed, store.data.parcels[idx].holder, req.method, signedPathFor(req))
      store.data.parcels.splice(idx, 1)
      store.save()
      res.status(204).end()
    })
  })

  // Geo & fusion (honest empty OSM state until a PBF is loaded externally)
  api.get('/geo/stats', (_req, res) => {
    res.json({ nodes: 0, roads: 0, road_segments: 0, road_length_km: 0, pois: 0, building_footprints: 0, loaded: false })
  })
  api.get('/geo/nearest-roads', (_req, res) => res.json([]))
  api.get('/geo/pois', (_req, res) => res.json([]))
  api.get('/geo/buildings', (_req, res) => res.json([]))

  api.get('/fusion/stats', (_req, res) => {
    res.json({
      roads: 0,
      pois: 0,
      pilot_zones: store.data.pilotZones.length,
      photogrammetry_assets: store.data.assets.length,
    })
  })
  api.get('/fusion/roads', (_req, res) => res.json([]))
  api.get('/fusion/pois', (_req, res) => res.json([]))
  api.post('/fusion/reachability', (req, res) => {
    const seed = asString(req.body?.parcel_id, 'default', 128)
    res.json({
      nearest_road_m: 0,
      boundary_accesses: 0,
      component_km: 0,
      sealed_reachable: false,
      sealed_network_m: null,
      flags: 0,
      access_hash: sha256Hex(`local-preview:${seed}`),
    })
  })

  // Spatial stats derived from locally stored parcels
  api.get('/spatial/parcels/near', (req, res) => {
    const caller = optionalCallerAuth(req as RawBodyRequest)
    const lon = asNumber(req.query.lon, NaN)
    const lat = asNumber(req.query.lat, NaN)
    const radius = asNumber(req.query.radius_m, 1000)
    const limit = clampInt(req.query.limit, 20, 1, 200)
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      res.status(400).json({ error: 'lon and lat query params required' })
      return
    }
    const items = store.data.parcels
      .map((p) => {
        const b = parsePolygonBbox(p.geometry)
        if (!b.centroid) return null
        const c = JSON.parse(b.centroid) as { coordinates: [number, number] }
        const dist = haversineMeters(lon, lat, c.coordinates[0], c.coordinates[1])
        return dist <= radius
          ? {
              id: p.id,
              name: p.name,
              holder: callerOwns(caller, p.holder) ? p.holder : null,
              status: p.status,
              area_m2: p.area_m2,
              distance_m: Math.round(dist),
              centroid: b.centroid,
            }
          : null
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.distance_m - b.distance_m)
      .slice(0, limit)
    res.json(items)
  })

  api.get('/spatial/parcels/:id/stats', (req, res) => {
    const p = store.data.parcels.find((item) => item.id === req.params.id)
    if (!p) {
      res.status(404).json({ error: 'Parcel not found' })
      return
    }
    const caller = optionalCallerAuth(req as RawBodyRequest)
    const b = parsePolygonBbox(p.geometry)
    res.json({
      id: p.id,
      name: p.name,
      holder: callerOwns(caller, p.holder) ? p.holder : null,
      status: p.status,
      onchain_id: p.onchain_id ?? null,
      area_m2: p.area_m2,
      geometry: p.geometry,
      ...b,
    })
  })

  api.get('/spatial/zones/stats', (_req, res) => {
    res.json(
      store.data.pilotZones.map((z) => ({
        zone_id: z.id,
        zone_name: z.name,
        parcel_count: 0,
        total_area_m2: 0,
      })),
    )
  })
  api.get('/spatial/zones/:zoneId/parcels', (_req, res) => res.json([]))

  // Pilot zones & assets
  api.get('/pilot-zones', (_req, res) => res.json(store.data.pilotZones))
  api.get('/pilot-zones/:id', (req, res) => {
    const z = store.data.pilotZones.find((item) => item.id === req.params.id)
    if (!z) {
      res.status(404).json({ error: 'Pilot zone not found' })
      return
    }
    res.json(z)
  })
  api.post('/pilot-zones', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      verifyAuthority(signed, req.method, signedPathFor(req))
      const name = asString(req.body?.name, '', 200)
      if (!name) {
        res.status(400).json({ error: 'name is required' })
        return
      }
      const zone = {
        id: newId(),
        name,
        description: asString(req.body?.description, '', 1000) || null,
        geometry: req.body?.geometry ? JSON.stringify(req.body.geometry) : null,
        created_at: new Date().toISOString(),
      }
      store.data.pilotZones.unshift(zone)
      store.save()
      res.status(201).json(zone)
    })
  })
  api.get('/pilot-zones/:id/assets', (req, res) => {
    res.json(store.data.assets.filter((a) => a.pilot_zone_id === req.params.id))
  })
  api.post('/pilot-zones/:id/assets', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      verifyAuthority(signed, req.method, signedPathFor(req))
      const asset = {
        id: newId(),
        pilot_zone_id: req.params.id,
        asset_type: asString(req.body?.asset_type, 'mesh', 64),
        name: asString(req.body?.name, 'Untitled asset', 200),
        format: asString(req.body?.format, '', 64) || null,
        file_path: asString(req.body?.file_path, '', 512) || null,
        resolution_m: req.body?.resolution_m ?? null,
        point_count: req.body?.point_count ?? null,
        metadata: req.body?.metadata ?? {},
        geometry: req.body?.geometry ? JSON.stringify(req.body.geometry) : null,
        created_at: new Date().toISOString(),
      }
      store.data.assets.unshift(asset)
      store.save()
      res.status(201).json(asset)
    })
  })

  // Stories & exports
  api.get('/stories', (req, res) => {
    const caller = optionalCallerAuth(req as RawBodyRequest)
    const storyType = asString(req.query.story_type, '', 64)
    const list = store.data.stories
      .filter((s) => (!storyType ? true : s.story_type === storyType))
      .map(({ definition: _def, ...row }) => ({
        ...row,
        author_wallet: callerOwns(caller, row.author_wallet) ? row.author_wallet ?? null : null,
      }))
    res.json(list)
  })
  api.get('/stories/:id', (req, res) => {
    const s = store.data.stories.find((item) => item.id === req.params.id)
    if (!s) {
      res.status(404).json({ error: 'Story not found' })
      return
    }
    const caller = optionalCallerAuth(req as RawBodyRequest)
    res.json({
      ...s,
      author_wallet: callerOwns(caller, s.author_wallet) ? s.author_wallet ?? null : null,
    })
  })
  api.post('/stories', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const wallet = getHeaderWallet(req)
      if (!wallet) throw new AuthError(401, 'x-wallet required to create a story')
      verifyWallet(signed, wallet, req.method, signedPathFor(req))
      checkStoryRateLimit(wallet)
      const id = asString(req.body?.id, newId(), 128) || newId()
      const existing = store.data.stories.find((s) => s.id === id)
      if (existing) {
        res.status(409).json({ error: 'story id already exists' })
        return
      }
      const now = new Date().toISOString()
      const record = {
        id,
        story_type: asString(req.body?.story_type, 'journey', 64),
        title: asString(req.body?.title, 'Untitled story', 200),
        description: asString(req.body?.description, '', 2000),
        author_wallet: wallet,
        duration_s: asNumber(req.body?.duration_s, 10),
        created_at: now,
        updated_at: now,
        definition: req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {},
      }
      store.data.stories.unshift(record)
      store.recordActivity('story.saved', `Story "${record.title}" saved`, 'story')
      store.save()
      res.status(201).json(record)
    })
  })
  api.put('/stories/:id', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const wallet = getHeaderWallet(req)
      if (!wallet) throw new AuthError(401, 'x-wallet required to update a story')
      verifyWallet(signed, wallet, req.method, signedPathFor(req))
      checkStoryRateLimit(wallet)
      const idx = store.data.stories.findIndex((s) => s.id === req.params.id)
      const now = new Date().toISOString()
      const existing = idx >= 0 ? store.data.stories[idx] : null
      if (existing && (!existing.author_wallet || existing.author_wallet !== wallet)) {
        throw new AuthError(401, 'only the story author may modify it')
      }
      const record = {
        id: req.params.id,
        story_type: asString(req.body?.story_type, existing?.story_type ?? 'journey', 64),
        title: asString(req.body?.title, existing?.title ?? 'Untitled story', 200),
        description: asString(req.body?.description, existing?.description ?? '', 2000),
        author_wallet: existing?.author_wallet ?? wallet,
        duration_s: asNumber(req.body?.duration_s, existing?.duration_s ?? 10),
        created_at: existing?.created_at ?? now,
        updated_at: now,
        definition: req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {},
      }
      if (idx >= 0) store.data.stories[idx] = record
      else store.data.stories.unshift(record)
      store.save()
      res.json(record)
    })
  })
  api.delete('/stories/:id', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const wallet = getHeaderWallet(req)
      if (!wallet) throw new AuthError(401, 'x-wallet required to delete a story')
      verifyWallet(signed, wallet, req.method, signedPathFor(req))
      checkStoryRateLimit(wallet)
      const idx = store.data.stories.findIndex((s) => s.id === req.params.id)
      if (idx === -1) {
        res.status(404).json({ error: 'Story not found' })
        return
      }
      const existing = store.data.stories[idx]
      if (!existing.author_wallet || existing.author_wallet !== wallet) {
        throw new AuthError(401, 'only the story author may modify it')
      }
      store.data.stories.splice(idx, 1)
      store.save()
      res.status(204).end()
    })
  })
  api.get('/stories/:id/exports', (req, res) => {
    res.json(store.data.storyExports.filter((e) => e.story_id === req.params.id))
  })
  api.post('/stories/:id/exports', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const wallet = getHeaderWallet(req)
      if (!wallet) throw new AuthError(401, 'x-wallet required to create an export')
      verifyWallet(signed, wallet, req.method, signedPathFor(req))
      checkStoryRateLimit(wallet)
      const story = store.data.stories.find((s) => s.id === req.params.id)
      if (!story) {
        res.status(404).json({ error: 'Story not found' })
        return
      }
      if (!story.author_wallet) {
        throw new AuthError(401, 'unattributed stories cannot receive exports')
      }
      if (story.author_wallet !== wallet) {
        throw new AuthError(401, 'only the story author may create exports')
      }
      const now = new Date().toISOString()
      const row = {
        id: newId(),
        story_id: req.params.id,
        aspect: asString(req.body?.aspect, '16:9', 16),
        width: clampInt(req.body?.width, 1280, 128, 7680),
        height: clampInt(req.body?.height, 720, 128, 4320),
        fps: clampInt(req.body?.fps, 30, 1, 120),
        duration_s: asNumber(req.body?.duration_s, 10),
        status: 'pending',
        progress: 0,
        error: null,
        created_at: now,
        updated_at: now,
      }
      store.data.storyExports.unshift(row)
      store.save()
      res.status(201).json(row)
    })
  })
  api.put('/exports/:exportId', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const wallet = getHeaderWallet(req)
      if (!wallet) throw new AuthError(401, 'x-wallet required to update an export')
      verifyWallet(signed, wallet, req.method, signedPathFor(req))
      checkStoryRateLimit(wallet)
      const row = store.data.storyExports.find((e) => e.id === req.params.exportId)
      if (!row) {
        res.status(404).json({ error: 'Export not found' })
        return
      }
      const story = store.data.stories.find((s) => s.id === row.story_id)
      if (!story?.author_wallet || story.author_wallet !== wallet) {
        throw new AuthError(401, 'only the story author may update exports')
      }
      row.status = asString(req.body?.status, row.status, 32)
      if (req.body?.progress !== undefined) row.progress = asNumber(req.body.progress, row.progress)
      if (req.body?.error !== undefined) row.error = asString(req.body.error, '', 500) || null
      row.updated_at = new Date().toISOString()
      store.save()
      res.json(row)
    })
  })

  // Disputes (authority-only validator list; party wallets redacted for anonymous callers)
  const redactDispute = (
    d: (typeof store.data.disputes)[number],
    caller: ReturnType<typeof optionalCallerAuth>,
  ) => {
    const isParty = caller.authority || callerOwns(caller, d.filed_by)
    return {
      ...d,
      filed_by: isParty ? d.filed_by : null,
      new_owner: isParty ? d.new_owner : null,
      validators: caller.authority ? d.validators : [],
    }
  }
  api.get('/disputes', (req, res) => {
    const caller = optionalCallerAuth(req as RawBodyRequest)
    res.json(store.data.disputes.map((d) => redactDispute(d, caller)))
  })
  api.get('/disputes/:id', (req, res) => {
    const d = store.data.disputes.find((item) => item.id === req.params.id)
    if (!d) {
      res.status(404).json({ error: 'Dispute not found' })
      return
    }
    const caller = optionalCallerAuth(req as RawBodyRequest)
    res.json(redactDispute(d, caller))
  })
  api.post('/parcels/:parcelId/disputes', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const filer = asString(req.body?.filer, '', 128)
      if (filer) decodeWalletPubkey(filer)
      const auth = verifyAuthorityOrWallet(signed, filer || null, req.method, signedPathFor(req))
      const rawValidators = Array.isArray(req.body?.validators)
        ? req.body.validators.filter((v: unknown): v is string => typeof v === 'string' && v.trim().length > 0)
        : []
      if (rawValidators.length > 20) {
        res.status(400).json({ error: 'at most 20 validators allowed' })
        return
      }
      const validators = rawValidators.map((v) => v.trim())
      for (const v of validators) {
        decodeWalletPubkey(v)
      }
      const now = new Date().toISOString()
      const requestedCaseHash = asString(req.body?.case_hash, '', 128).toLowerCase()
      if (requestedCaseHash && !isValidHexString(requestedCaseHash, 8, 128)) {
        res.status(400).json({ error: 'case_hash must be hexadecimal' })
        return
      }
      const dispute = {
        id: newId(),
        parcel_id: req.params.parcelId,
        filed_by: filer || (auth.authority ? 'authority' : auth.wallet ?? ''),
        case_hash: requestedCaseHash || sha256Hex(`${req.params.parcelId}:${now}`),
        status: 'filed',
        required: clampInt(req.body?.required, 2, 1, 20),
        count: 0,
        validators,
        filed_at: now,
        frozen_at: null,
        adjudicated_at: null,
        outcome: null,
        new_owner: null,
        created_at: now,
        updated_at: now,
      }
      store.data.disputes.unshift(dispute)
      store.recordActivity('dispute.filed', `Dispute filed on parcel ${dispute.parcel_id.slice(0, 8)}`, 'dispute')
      store.save()
      res.status(201).json(auth.authority ? dispute : { ...dispute, validators: [] })
    })
  })
  api.post('/disputes/:id/freeze', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      verifyAuthority(signed, req.method, signedPathFor(req))
      const d = store.data.disputes.find((item) => item.id === req.params.id)
      if (!d) {
        res.status(404).json({ error: 'Dispute not found' })
        return
      }
      if (d.status !== 'filed') {
        res.status(409).json({ error: `cannot freeze dispute in status '${d.status}'` })
        return
      }
      const now = new Date().toISOString()
      d.status = 'frozen'
      d.frozen_at = now
      d.updated_at = now
      store.save()
      res.json(d)
    })
  })
  api.post('/disputes/:id/adjudicate', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      verifyAuthority(signed, req.method, signedPathFor(req))
      const d = store.data.disputes.find((item) => item.id === req.params.id)
      if (!d) {
        res.status(404).json({ error: 'Dispute not found' })
        return
      }
      if (d.status !== 'filed' && d.status !== 'frozen') {
        res.status(409).json({ error: `cannot adjudicate dispute in status '${d.status}'` })
        return
      }
      const outcome = asString(req.body?.outcome, 'owner_wins', 32)
      const allowedOutcomes = new Set(['owner_wins', 'owner_loses', 'challenger_wins', 'dismissed'])
      if (!allowedOutcomes.has(outcome)) {
        res.status(400).json({ error: 'invalid dispute outcome' })
        return
      }
      const newOwner = asString(req.body?.new_owner, '', 128)
      if (newOwner) decodeWalletPubkey(newOwner)
      const now = new Date().toISOString()
      d.status = 'adjudicated'
      d.adjudicated_at = now
      d.outcome = outcome
      d.new_owner = newOwner || null
      d.updated_at = now
      store.save()
      res.json(d)
    })
  })
  api.post('/disputes/:id/execute', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const d = store.data.disputes.find((item) => item.id === req.params.id)
      if (!d) {
        res.status(404).json({ error: 'Dispute not found' })
        return
      }
      verifyAuthorityOrWallet(signed, d.filed_by, req.method, signedPathFor(req))
      if (d.status !== 'adjudicated') {
        res.status(409).json({ error: `cannot execute dispute in status '${d.status}' — must be adjudicated first` })
        return
      }
      d.status = 'executed'
      d.updated_at = new Date().toISOString()
      store.save()
      res.json({ dispute_id: d.id, parcel_id: d.parcel_id, outcome: d.outcome ?? 'owner_wins', status: d.status })
    })
  })
  api.delete('/disputes/:id', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      verifyAuthority(signed, req.method, signedPathFor(req))
      const idx = store.data.disputes.findIndex((item) => item.id === req.params.id)
      if (idx === -1) {
        res.status(404).json({ error: 'Dispute not found' })
        return
      }
      store.data.disputes.splice(idx, 1)
      store.save()
      res.status(204).end()
    })
  })

  // Escrows (party wallets and vault disclosed only to buyer, seller, or authority)
  const redactEscrow = (
    e: (typeof store.data.escrows)[number],
    caller: ReturnType<typeof optionalCallerAuth>,
  ) => {
    const isParty = caller.authority || callerOwns(caller, e.buyer) || callerOwns(caller, e.seller)
    if (isParty) return e
    return {
      ...e,
      buyer: null,
      seller: null,
      vault: null,
    }
  }
  api.get('/escrows', (req, res) => {
    const caller = optionalCallerAuth(req as RawBodyRequest)
    res.json(store.data.escrows.map((e) => redactEscrow(e, caller)))
  })
  api.get('/escrows/:id', (req, res) => {
    const e = store.data.escrows.find((item) => item.id === req.params.id)
    if (!e) {
      res.status(404).json({ error: 'Escrow not found' })
      return
    }
    const caller = optionalCallerAuth(req as RawBodyRequest)
    res.json(redactEscrow(e, caller))
  })
  api.post('/escrows', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const buyer = asString(req.body?.buyer, '', 128)
      const seller = asString(req.body?.seller, '', 128)
      if (buyer) decodeWalletPubkey(buyer)
      if (seller) decodeWalletPubkey(seller)
      verifyAuthorityOrAnyWallet(signed, [buyer, seller], req.method, signedPathFor(req))
      const amount = Number(req.body?.amount)
      if (!Number.isFinite(amount) || amount <= 0) {
        res.status(400).json({ error: 'amount must be a positive finite number' })
        return
      }
      const now = new Date()
      const escrow = {
        id: newId(),
        parcel_id: asString(req.body?.parcel_id, '', 128),
        seller,
        buyer,
        amount,
        deposit_amount: 0,
        vault: `local-vault-${newId().slice(0, 8)}`,
        status: 'created' as const,
        created_at: now.toISOString(),
        deposited_at: null,
        accepted_at: null,
        settle_deadline: null,
        cancel_deadline: new Date(now.getTime() + 7 * 86_400_000).toISOString(),
        dispute_case_hash: null,
      }
      store.data.escrows.unshift(escrow)
      store.recordActivity('escrow.created', `Escrow created (${escrow.status})`, 'escrow')
      store.save()
      res.status(201).json(escrow)
    })
  })
  api.post('/escrows/:id/deposit', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const e = store.data.escrows.find((item) => item.id === req.params.id)
      if (!e) return void res.status(404).json({ error: 'Escrow not found' })
      verifyAuthorityOrWallet(signed, e.buyer, req.method, signedPathFor(req))
      if (e.status !== 'created') {
        res.status(409).json({ error: `cannot deposit escrow in status '${e.status}'` })
        return
      }
      const depositAmount = req.body?.deposit_amount !== undefined ? Number(req.body.deposit_amount) : e.amount
      if (!Number.isFinite(depositAmount) || depositAmount <= 0) {
        res.status(400).json({ error: 'deposit_amount must be a positive finite number' })
        return
      }
      e.deposit_amount = depositAmount
      e.deposited_at = new Date().toISOString()
      e.status = 'deposited'
      store.save()
      res.json(e)
    })
  })
  api.post('/escrows/:id/accept', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const e = store.data.escrows.find((item) => item.id === req.params.id)
      if (!e) return void res.status(404).json({ error: 'Escrow not found' })
      verifyAuthorityOrWallet(signed, e.seller, req.method, signedPathFor(req))
      if (e.status !== 'deposited') {
        res.status(409).json({ error: `cannot accept escrow in status '${e.status}'` })
        return
      }
      e.accepted_at = new Date().toISOString()
      e.settle_deadline = new Date(Date.now() + 3 * 86_400_000).toISOString()
      e.status = 'accepted'
      store.save()
      res.json(e)
    })
  })
  api.post('/escrows/:id/settle', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const e = store.data.escrows.find((item) => item.id === req.params.id)
      if (!e) return void res.status(404).json({ error: 'Escrow not found' })
      verifyAuthorityOrAnyWallet(signed, [e.buyer, e.seller], req.method, signedPathFor(req))
      if (e.status !== 'accepted') {
        res.status(409).json({ error: `cannot settle escrow in status '${e.status}' — must be accepted first` })
        return
      }
      e.status = 'settled'
      store.save()
      res.json(e)
    })
  })
  api.post('/escrows/:id/cancel', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const e = store.data.escrows.find((item) => item.id === req.params.id)
      if (!e) return void res.status(404).json({ error: 'Escrow not found' })
      verifyAuthorityOrAnyWallet(signed, [e.buyer, e.seller], req.method, signedPathFor(req))
      if (e.status === 'settled' || e.status === 'cancelled') {
        res.status(409).json({ error: `cannot cancel escrow in status '${e.status}'` })
        return
      }
      e.status = 'cancelled'
      store.save()
      res.json(e)
    })
  })
  api.post('/escrows/:id/dispute', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const e = store.data.escrows.find((item) => item.id === req.params.id)
      if (!e) return void res.status(404).json({ error: 'Escrow not found' })
      verifyAuthorityOrAnyWallet(signed, [e.buyer, e.seller], req.method, signedPathFor(req))
      if (e.status !== 'deposited' && e.status !== 'accepted') {
        res.status(409).json({ error: `cannot dispute escrow in status '${e.status}'` })
        return
      }
      e.status = 'disputed'
      e.dispute_case_hash = asString(req.body?.case_hash, sha256Hex(e.id), 128)
      store.save()
      res.json(e)
    })
  })
  api.post('/escrows/:id/expire', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const e = store.data.escrows.find((item) => item.id === req.params.id)
      if (!e) return void res.status(404).json({ error: 'Escrow not found' })
      verifyAuthorityOrAnyWallet(signed, [e.buyer, e.seller], req.method, signedPathFor(req))
      if (e.status === 'settled' || e.status === 'cancelled') {
        res.status(409).json({ error: `cannot expire escrow in status '${e.status}'` })
        return
      }
      e.status = 'cancelled'
      store.save()
      res.json(e)
    })
  })

  // Identities & offline sync queue
  api.post('/identities', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const identityHash = asString(req.body?.identity_hash, '', 128).toLowerCase()
      const primaryAdmin = asString(req.body?.primary_admin, '', 128)
      const recovery = asString(req.body?.recovery, primaryAdmin, 128)
      if (!identityHash || !primaryAdmin) {
        res.status(400).json({ error: 'identity_hash and primary_admin are required' })
        return
      }
      if (!isValidHex32(identityHash)) {
        res.status(400).json({ error: 'identity_hash must be 64 hex characters' })
        return
      }
      decodeWalletPubkey(primaryAdmin)
      decodeWalletPubkey(recovery)
      verifyWallet(signed, primaryAdmin, req.method, signedPathFor(req))

      const existingByHash = store.data.identities.find((i) => i.identity_hash === identityHash)
      if (existingByHash && existingByHash.primary_admin !== primaryAdmin) {
        res.status(400).json({
          error: 'identity already exists with a different primary admin; transfer authority on-chain first',
        })
        return
      }

      const now = new Date().toISOString()
      const row = {
        id: existingByHash?.id ?? newId(),
        identity_hash: identityHash,
        primary_admin: primaryAdmin,
        recovery,
        parcel_count: existingByHash?.parcel_count ?? 0,
        wallet_count: existingByHash?.wallet_count ?? 1,
        created_at: existingByHash?.created_at ?? now,
        pq_keyset_root: existingByHash?.pq_keyset_root ?? '',
        pq_keyset_epoch: existingByHash?.pq_keyset_epoch ?? 0,
        display_name: asString(req.body?.display_name, '', 120) || null,
        national_id: asString(req.body?.national_id, '', 64) || null,
        phone: asString(req.body?.phone, '', 40) || null,
      }
      const existingByAdmin = store.data.identities.find((i) => i.primary_admin === primaryAdmin)
      if (existingByAdmin && existingByAdmin.identity_hash !== identityHash) {
        res.status(409).json({
          error: 'primary_admin is already bound to a different identity hash',
        })
        return
      }
      const idx = store.data.identities.findIndex((i) => i.identity_hash === identityHash)
      if (idx >= 0) store.data.identities[idx] = row
      else store.data.identities.unshift(row)
      store.save()
      res.status(201).json(row)
    })
  })
  api.get('/identities/:wallet', (req, res) => {
    const row = store.data.identities.find(
      (i) =>
        i.primary_admin === req.params.wallet ||
        i.recovery === req.params.wallet ||
        i.identity_hash === req.params.wallet,
    )
    if (!row) {
      res.status(404).json({ error: 'Identity not found' })
      return
    }
    const caller = optionalCallerAuth(req as RawBodyRequest)
    // Match terra-core/api/src/routes/identities.rs: disclose primary_admin,
    // recovery, and PII only to the API authority or the primary admin wallet.
    const disclose = callerOwns(caller, row.primary_admin)
    if (disclose) {
      res.json(row)
      return
    }
    res.json({
      ...row,
      primary_admin: '',
      recovery: '',
      display_name: null,
      national_id: null,
      phone: null,
    })
  })
  api.post('/identities/:wallet/pq-rotation', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const wallet = req.params.wallet
      decodeWalletPubkey(wallet)
      const newRoot = asString(req.body?.new_root, '', 128).toLowerCase()
      if (!isValidHex32(newRoot) || /^0+$/.test(newRoot)) {
        res.status(400).json({ error: 'pq keyset root must be non-zero 64 hex characters' })
        return
      }
      const newEpoch = Math.floor(asNumber(req.body?.new_epoch, 0))
      if (newEpoch < 1) {
        res.status(400).json({ error: 'pq keyset epoch must be >= 1' })
        return
      }
      verifyWallet(signed, wallet, req.method, signedPathFor(req))
      const row = store.data.identities.find((i) => i.primary_admin === wallet)
      if (!row) {
        res.status(404).json({ error: 'Identity not found' })
        return
      }
      if (newEpoch <= row.pq_keyset_epoch) {
        res.status(409).json({
          error: `pq epoch ${row.pq_keyset_epoch} already recorded; rotations must increase`,
        })
        return
      }
      row.pq_keyset_root = newRoot
      row.pq_keyset_epoch = newEpoch
      store.save()
      res.json(row)
    })
  })
  api.get('/offline/sync/:wallet', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const wallet = req.params.wallet
      decodeWalletPubkey(wallet)
      verifyAuthorityOrWallet(signed, wallet, req.method, signedPathFor(req))
      res.json(store.data.offlineSync.filter((item) => item.wallet === wallet))
    })
  })
  api.post('/offline/sync', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const wallet = asString(req.body?.wallet, '', 128)
      const items = Array.isArray(req.body?.items) ? req.body.items : []
      if (!wallet) {
        res.status(400).json({ error: 'wallet is required' })
        return
      }
      verifyWallet(signed, wallet, req.method, signedPathFor(req))
      if (items.length === 0 || items.length > 100) {
        res.status(400).json({ error: 'sync batch must contain 1-100 items' })
        return
      }
      const accepted: Record<string, unknown>[] = []
      const conflicts: Record<string, unknown>[] = []
      for (const raw of items) {
        const nonceHex = asString(raw?.nonceHex, '', 128).toLowerCase()
        const kind = asString(raw?.kind, 'evidence', 32)
        if (!['personhood', 'evidence', 'endorsement'].includes(kind)) {
          res.status(400).json({ error: 'unsupported offline sync kind' })
          return
        }
        if (!isValidHexString(nonceHex, 8, 128)) {
          res.status(400).json({ error: 'invalid offline nonce (must be 8-128 hex chars)' })
          return
        }
        const deviceCounter = clampInt(raw?.deviceCounter, 0, 0, Number.MAX_SAFE_INTEGER)
        const timestamp = clampInt(raw?.timestamp, Math.floor(Date.now() / 1000), 0, Number.MAX_SAFE_INTEGER)
        const payload = raw?.payload && typeof raw.payload === 'object' ? (raw.payload as Record<string, unknown>) : {}
        const bundleHash = sha256Hex(JSON.stringify({ wallet, kind, nonceHex, deviceCounter, timestamp, payload }))
        const existing = store.data.offlineSync.find((r) => r.nonceHex === nonceHex && nonceHex.length > 0)
        if (existing) {
          const conflictReason = existing.wallet !== wallet ? 'double_enrollment' : 'nonce_already_seen'
          conflicts.push({ nonceHex, kind, status: 'conflict', conflictReason, bundleHash })
        } else {
          const row = {
            id: newId(),
            wallet,
            kind,
            nonceHex,
            deviceCounter,
            timestamp,
            payload,
            status: 'accepted',
            conflictReason: null,
            bundleHash,
          }
          store.data.offlineSync.unshift(row)
          accepted.push({ nonceHex, kind, status: 'accepted', conflictReason: null, bundleHash })
        }
      }
      store.save()
      res.json({ accepted, conflicts })
    })
  })

  // PQ / Privacy / ZK / Mirror status (honest local-preview responses)
  api.get('/pq/root/status', (_req, res) => {
    res.json({
      configured: false,
      algorithm: 'SLH-DSA-SHA2-256s',
      algorithm_id: 7,
      nist_level: 5,
      public_key_bytes: null,
      signature_bytes: null,
      checkpoint_count: 0,
      latest: null,
      note: 'Local preview mode — no PQ root authority key is configured in this environment.',
    })
  })
  api.get('/pq/root/checkpoints', (_req, res) => res.json([]))
  api.get('/pq/root/checkpoints/latest', (_req, res) => res.json(null))
  api.post('/pq/root/keyset', (req, res) => {
    const entries = Array.isArray(req.body) ? req.body : []
    if (entries.length > 1024) {
      res.status(400).json({ error: 'at most 1024 keyset entries allowed' })
      return
    }
    res.json({
      keyset_root: sha256Hex(JSON.stringify(entries)),
      leaf_count: entries.length,
      algorithms: entries.map((e) => String((e as { algorithm_id?: unknown })?.algorithm_id ?? 'unknown')),
    })
  })
  api.get('/manifests/signed/pq', (_req, res) => res.json([]))
  api.post('/manifests/signed/pq', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      verifyAuthority(signed, req.method, signedPathFor(req))
      res.status(501).json({
        error: 'PQ manifest storage is not enabled in local preview mode',
      })
    })
  })

  api.get('/privacy/status', (_req, res) => {
    res.json({
      mirrored_subjects: 0,
      restricted_subjects: 0,
      active_local_measures: 0,
      audit_events: 0,
      slh_dsa_root_checkpoints: 0,
      max_local_measure_secs: 604_800,
    })
  })
  api.get('/privacy/states', (_req, res) => res.json([]))
  api.get('/privacy/states/:subject', (req, res) => {
    res.json({
      effective: {
        subject: req.params.subject,
        state: 'PUBLIC',
        state_code: 0,
        version: 0,
        allowed: true,
        redacted: false,
        protocol_backed: false,
        chain_verified: false,
        expires_at: null,
        local_measure_id: null,
        reason: 'local-preview default (no protocol restriction mirrored)',
      },
      versions: [],
      protocol_backed: false,
    })
  })

  api.get('/zk/status', (_req, res) => {
    res.json({
      mode: 'disabled',
      verification_enabled: false,
      development_proving_enabled: false,
      circuit: 'terra-zk-membership',
      tree_depth: 16,
      verification_key_hash: null,
      note: 'ZK proving is disabled in local preview mode.',
    })
  })
  api.get('/zk', (_req, res) => res.json(store.data.zoneSets))
  api.post('/zk', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      verifyAuthority(signed, req.method, signedPathFor(req))
      const now = new Date().toISOString()
      const row = {
        id: newId(),
        zone_set_address: asString(req.body?.zone_set_address, `demo-${newId().slice(0, 8)}`, 128),
        zone_id: asString(req.body?.zone_id, 'default', 64),
        authority: asString(req.body?.authority, '', 128),
        parcel_count: 0,
        current_root_version: 1,
        created_at: now,
        updated_at: now,
      }
      store.data.zoneSets.unshift(row)
      store.save()
      res.status(201).json(row)
    })
  })
  api.get('/zk/:id/roots', (req, res) => {
    res.json(store.data.ownershipRoots.filter((r) => r.zone_set_id === req.params.id))
  })
  api.get('/zk/:id/proofs', (req, res) => {
    res.json(store.data.nullifiers.filter((n) => n.zone_set_id === req.params.id))
  })

  // Additional mirror list endpoints used by console / status pages
  api.get('/vaults', (_req, res) => res.json(store.data.vaults))
  api.get('/authority-registry', (_req, res) => res.json(store.data.registries))
  api.get('/cross-border/jurisdictions', (_req, res) => res.json(store.data.jurisdictions))
  api.get('/cross-border/bindings', (_req, res) => res.json(store.data.bindings))
  api.get('/subdivision/subdivisions', (_req, res) => res.json(store.data.subdivisions))
  api.get('/subdivision/amalgamations', (_req, res) => res.json(store.data.amalgamations))
  api.get('/staking/pools', (_req, res) => res.json(store.data.stakePools))
  api.get('/staking/stakes', (_req, res) => res.json(store.data.validatorStakes))
  api.get('/staking/reports', (_req, res) => res.json(store.data.slashingReports))
  api.get('/evidence', (_req, res) => res.json([]))
  api.get('/providers', (_req, res) => res.json([]))
  api.get('/workers', (_req, res) => res.json([]))
  api.post('/workers', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      const wallet = asString(req.body?.wallet_address, '', 128)
      if (!wallet) {
        res.status(400).json({ error: 'wallet_address is required' })
        return
      }
      verifyWallet(signed, wallet, req.method, signedPathFor(req))
      res.status(501).json({ error: 'worker registration requires the external Rust API backend' })
    })
  })
  api.post('/workers/reap-stale', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      verifyAuthority(signed, req.method, signedPathFor(req))
      res.json({ reaped: 0 })
    })
  })
  api.post('/assignments/:jobId/complete', (req, res) => {
    withAuth(res, () => {
      const signed = parseSignedRequest(req as RawBodyRequest)
      verifyAuthority(signed, req.method, signedPathFor(req))
      res.status(404).json({ error: 'Assignment not found' })
    })
  })
  api.get('/mirror/audit', (_req, res) => {
    res.json({
      mode: 'local-preview',
      tables: [],
      note: 'Local preview JSON store — connect an external terra-core/api backend via TERRA_API_TARGET for on-chain mirror audits.',
    })
  })

  // World Sources: catalog + server-side cached federated open-data proxy.
  api.get('/world-sources', (_req, res) => {
    res.json({
      schemaVersion: 1,
      sources: getWorldSourceCatalog(),
      endpoints: {
        buildings: '/api/v1/world-sources/buildings?bbox=minx,miny,maxx,maxy',
        tilesets: '/api/v1/world-sources/tilesets?bbox=minx,miny,maxx,maxy',
      },
    })
  })
  api.get('/world-sources/tilesets', (req, res) => {
    const bbox = parseBbox(typeof req.query.bbox === 'string' ? req.query.bbox : undefined)
    const tilesets = bbox
      ? getWorldSourceCatalog()
          .filter((s) => s.kind === 'tileset' && s.enabledByDefault && bboxCovers(s.coverage, bbox))
          .map((s) => ({
            id: s.id,
            displayName: s.displayName,
            tilesetUrl: s.tilesetUrl,
            license: s.license,
            attribution: s.attribution,
            priority: s.priority,
          }))
      : []
    res.json({ tilesets })
  })
  api.get('/world-sources/buildings', async (req, res) => {
    const bbox = parseBbox(typeof req.query.bbox === 'string' ? req.query.bbox : undefined)
    if (!bbox) {
      res.status(400).json({
        error: 'invalid bbox',
        hint: 'bbox=minx,miny,maxx,maxy with span <= 0.25 degrees',
      })
      return
    }
    const controller = new AbortController()
    const onClose = () => controller.abort()
    res.on('close', onClose)
    try {
      const result = await fetchWorldBuildings(bbox, controller.signal)
      res.setHeader('X-World-Sources-Cache', result.cacheStatus)
      res.setHeader('X-World-Sources-Attribution', result.attribution)
      res.json(result)
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'world source failed' })
    } finally {
      res.off('close', onClose)
    }
  })

  api.use((req, res) => {
    res.status(404).json({
      error: `Route ${req.method} ${req.path} is not implemented in local preview mode`,
      hint: 'Switch to Demo mode or set TERRA_API_TARGET to connect an external terra-core/api server.',
    })
  })

  api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (sendAuthError(res, err)) return
    console.error('Local API error:', err instanceof Error ? err.message : 'unknown error')
    res.status(500).json({ error: 'Internal server error' })
  })

  app.use('/api/v1', api)
}

async function start(): Promise<void> {
  const app = express()
  app.disable('x-powered-by')

  // Baseline security headers (keep iframe embeddable for AI Studio preview)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)')
    if (req.secure || req.get('x-forwarded-proto')?.split(',')[0].trim() === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
    }
    next()
  })

  if (!EXTERNAL_API_TARGET) {
    mountLocalApi(app)
  }

  if (!IS_PROD) {
    const webRequire = createRequire(join(WEB_ROOT, 'package.json'))
    const viteEntry = webRequire.resolve('vite')
    const { createServer: createViteServer } = (await import(
      pathToFileURL(viteEntry).href
    )) as typeof import('vite')
    const vite = await createViteServer({
      root: WEB_ROOT,
      configFile: join(WEB_ROOT, 'vite.config.ts'),
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'custom',
    })
    app.use(vite.middlewares)
    app.use(async (req: Request, res: Response, next) => {
      if (req.method !== 'GET' || req.originalUrl.startsWith('/api/')) {
        next()
        return
      }
      try {
        const indexPath = join(WEB_ROOT, 'index.html')
        const raw = readFileSync(indexPath, 'utf8')
        const html = await vite.transformIndexHtml(req.originalUrl, raw)
        res.status(200).set({ 'Content-Type': 'text/html' }).end(html)
      } catch (err) {
        vite.ssrFixStacktrace(err as Error)
        next(err)
      }
    })
  } else {
    if (existsSync(DIST_DIR)) {
      app.use(express.static(DIST_DIR))
      app.use((req, res, next) => {
        if (req.method !== 'GET' || req.originalUrl.startsWith('/api/')) {
          next()
          return
        }
        res.sendFile(join(DIST_DIR, 'index.html'))
      })
    }
  }

  app.listen(PORT, HOST, () => {
    const mode = EXTERNAL_API_TARGET
      ? `proxying API to ${redactUrlForLog(EXTERNAL_API_TARGET)}`
      : 'local-preview API enabled'
    console.log(`Terra server listening on http://${HOST}:${PORT} (${mode})`)
  })
}

start().catch((err) => {
  console.error('Failed to start Terra server:', err)
  process.exit(1)
})
