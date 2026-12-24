import { VercelRequest, VercelResponse } from '@vercel/functions';

const RENDER_API_URL = process.env.RENDER_API_URL || 'https://terra-gscx.onrender.com';
const API_BASE = `${RENDER_API_URL}/api/v1`;

function setCorsHeaders(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Timestamp, X-Body-Hash, X-Wallet, X-Pq-Signature, X-Pq-Algorithm');
}

/**
 * Assets proxy (buildings / houses / structures ownership).
 *
 * GET    /api/assets                    - list assets (+ owners)
 * POST   /api/assets                    - create asset (+ initial owners)
 * GET    /api/assets/by-osm/:osm_id     - asset registered for an OSM footprint
 * GET    /api/assets/:id                - asset details
 * PATCH  /api/assets/:id                - update asset
 * DELETE /api/assets/:id                - delete asset
 * POST   /api/assets/:id/owners         - add/update an owner
 * DELETE /api/assets/:id/owners/:owner  - remove an owner
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    return res.status(200).send('');
  }

  // Derive the subpath after `/assets` from the incoming URL. Vercel rewrites
  // do not consistently populate req.query._path for nested routes, so parse
  // the original pathname when available and fall back to _path.
  const rawUrl = req.url || '';
  const pathname = rawUrl.split('?')[0];
  const match = pathname.match(/\/assets(?:\/(.*))?$/);
  let subPath = match && match[1] ? match[1].replace(/\/+$/, '') : '';
  if (!subPath) {
    const segments = req.query._path;
    if (Array.isArray(segments)) subPath = segments.join('/');
    else if (typeof segments === 'string') subPath = segments;
  }

  const targetUrl = new URL(`${API_BASE}/assets${subPath ? `/${subPath}` : ''}`);
  for (const [key, value] of Object.entries(req.query)) {
    if (key.startsWith('_')) continue;
    if (Array.isArray(value)) {
      value.forEach((v) => targetUrl.searchParams.append(key, v));
    } else if (value !== undefined) {
      targetUrl.searchParams.set(key, value);
    }
  }

  const forwardHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Terra-Vercel-Proxy/1.0',
  };
  const signedHeaders = ['authorization', 'x-timestamp', 'x-body-hash', 'x-wallet', 'x-pq-signature', 'x-pq-algorithm'];
  for (const header of signedHeaders) {
    const value = req.headers[header];
    if (value) {
      forwardHeaders[header] = Array.isArray(value) ? value[0] : (value as string);
    }
  }

  // Preserve the exact raw body bytes so x-body-hash verification on the
  // backend matches what the client signed.
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  let body: string | undefined;
  if (hasBody) {
    body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(targetUrl.toString(), {
      method: req.method,
      headers: forwardHeaders,
      body,
      signal: controller.signal,
    });
    clearTimeout(timeout);
    response.headers.forEach((value, key) => {
      if (!['connection', 'keep-alive', 'transfer-encoding', 'upgrade'].includes(key.toLowerCase())) {
        res.setHeader(key, value);
      }
    });
    setCorsHeaders(res);
    const responseBody = await response.arrayBuffer();
    return res.status(response.status).send(Buffer.from(responseBody));
  } catch (error) {
    clearTimeout(timeout);
    console.error('Assets proxy error:', error);
    setCorsHeaders(res);
    if (error instanceof Error && error.name === 'AbortError') {
      return res.status(504).json({ error: 'Gateway timeout' });
    }
    return res.status(502).json({ error: 'Bad gateway' });
  }
}
