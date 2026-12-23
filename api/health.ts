import { VercelRequest, VercelResponse } from '@vercel/functions';

/**
 * Health Check Endpoint
 * 
 * Used by:
 * - Vercel health checks
 * - Frontend to verify API connectivity
 * - Monitoring/alerting
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const startTime = Date.now();
  
  // Handle OPTIONS
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    return res.status(200).send('');
  }
  
  if (req.method !== 'GET') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  
  // Check Render API connectivity
  let renderStatus = 'unknown';
  let renderLatency = 0;
  let renderHealth: Record<string, unknown> | null = null;
  try {
    const renderStart = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    
    const renderUrl = `${process.env.RENDER_API_URL || 'https://terra-gscx.onrender.com'}/health`;
    const response = await fetch(renderUrl, { signal: controller.signal });
    clearTimeout(timeout);
    
    renderLatency = Date.now() - renderStart;
    renderStatus = response.ok ? 'healthy' : 'degraded';
    try {
      renderHealth = await response.json();
    } catch {
      renderHealth = null;
    }
  } catch {
    renderStatus = 'unreachable';
  }
  
  const health = {
    status: renderStatus === 'healthy' ? 'healthy' : 'degraded',
    timestamp: new Date().toISOString(),
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || 'local',
    environment: process.env.VERCEL_ENV || 'development',
    services: {
      render_api: {
        status: renderStatus,
        latency_ms: renderLatency,
        url: process.env.RENDER_API_URL || 'https://terra-gscx.onrender.com',
      },
      vercel_blob: {
        status: process.env.BLOB_READ_WRITE_TOKEN ? 'configured' : 'not_configured',
      },
      vercel_kv: {
        status: process.env.KV_REST_API_URL ? 'configured' : 'not_configured',
      },
      render_storage: renderHealth && typeof renderHealth === 'object'
        ? (renderHealth as Record<string, unknown>).storage || { status: 'unknown' }
        : { status: 'unknown' },
      render_osm: renderHealth && typeof renderHealth === 'object'
        ? { osm_loaded: Boolean((renderHealth as Record<string, unknown>).osm_loaded) }
        : { osm_loaded: false },
      render_vrf: renderHealth && typeof renderHealth === 'object'
        ? { configured: Boolean((renderHealth as Record<string, unknown>).vrf_oracle_configured) }
        : { configured: false },
      render_zk: renderHealth && typeof renderHealth === 'object'
        ? { mode: (renderHealth as Record<string, unknown>).zk_mode || 'unknown' }
        : { mode: 'unknown' },

      solana_rpc: {
        status: 'configured',
        url: process.env.VITE_TERRA_RPC_URL || 'https://api.devnet.solana.com',
      },
    },
    latency_ms: Date.now() - startTime,
  };
  
  const statusCode = health.status === 'healthy' ? 200 : 503;
  
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Access-Control-Allow-Origin', '*');
  return res.status(statusCode).json(health);
}