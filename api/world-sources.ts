import type { VercelRequest, VercelResponse } from '@vercel/functions'
import {
  bboxCovers,
  fetchWorldBuildings,
  getWorldSourceCatalog,
  parseBbox,
  type Bbox,
} from '../server/worldSources'

function setCors(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
}

function activeTilesets(catalog: ReturnType<typeof getWorldSourceCatalog>, bbox: Bbox) {
  return catalog
    .filter((s) => s.kind === 'tileset' && s.enabledByDefault && bboxCovers(s.coverage, bbox))
    .map((s) => ({
      id: s.id,
      displayName: s.displayName,
      tilesetUrl: s.tilesetUrl,
      license: s.license,
      attribution: s.attribution,
      priority: s.priority,
    }))
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  setCors(res)
  if (req.method === 'OPTIONS') {
    res.status(204).end()
    return
  }
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'method not allowed' })
    return
  }

  const q = req.query ?? {}
  const path = typeof q._path === 'string' ? q._path : Array.isArray(q._path) ? q._path.join('/') : ''
  const catalog = getWorldSourceCatalog()

  if (!path || path === 'catalog') {
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
    res.status(200).json({
      schemaVersion: 1,
      sources: catalog,
      atlasDefaultBbox: { minx: 2.345, miny: 48.853, maxx: 2.36, maxy: 48.86 },
      endpoints: {
        buildings: '/api/world-sources/buildings?bbox=minx,miny,maxx,maxy',
        tilesets: '/api/world-sources/tilesets?bbox=minx,miny,maxx,maxy',
      },
    })
    return
  }

  if (path === 'tilesets') {
    const bbox = parseBbox(q.bbox)
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600')
    res.status(200).json({ tilesets: bbox ? activeTilesets(catalog, bbox) : [] })
    return
  }

  if (path === 'buildings') {
    const bbox = parseBbox(q.bbox)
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
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=1800')
      res.setHeader('X-World-Sources-Cache', result.cacheStatus)
      res.setHeader('X-World-Sources-Attribution', result.attribution)
      res.status(200).json(result)
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'world building source failed',
      })
    } finally {
      res.off?.('close', onClose)
    }
    return
  }

  res.status(404).json({ error: `Unknown world-sources path: ${path}` })
}
