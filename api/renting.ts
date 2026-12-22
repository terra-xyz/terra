import { VercelRequest, VercelResponse } from '@vercel/functions';

const RENDER_API_URL = process.env.RENDER_API_URL || 'https://terra-gscx.onrender.com';
const API_BASE = `${RENDER_API_URL}/api/v1`;

/**
 * Set CORS headers on response
 */
function setCorsHeaders(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Timestamp, X-Body-Hash, X-Wallet');
}

/**
 * Proxy request to Render API with signed header forwarding
 */
async function proxyToRender(
  req: VercelRequest,
  res: VercelResponse,
  path: string
) {
  const targetUrl = `${API_BASE}${path}`;
  
  const forwardHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Terra-Vercel-Proxy/1.0',
  };
  
  // Forward signed request headers
  const signedHeaders = ['authorization', 'x-timestamp', 'x-body-hash', 'x-wallet'];
  for (const header of signedHeaders) {
    if (req.headers[header]) {
      forwardHeaders[header] = Array.isArray(req.headers[header]) 
        ? req.headers[header][0] 
        : req.headers[header] as string;
    }
  }
  
  // Forward query parameters
  const { _path, ...query } = req.query;
  const url = new URL(targetUrl);
  for (const [key, value] of Object.entries(query)) {
    if (Array.isArray(value)) {
      value.forEach(v => url.searchParams.append(key, v));
    } else if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }
  
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  
  try {
    const response = await fetch(url.toString(), {
      method: req.method,
      headers: forwardHeaders,
      body: req.method !== 'GET' && req.method !== 'HEAD' ? JSON.stringify(req.body) : undefined,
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
    console.error('Renting proxy error:', error);
    
    setCorsHeaders(res);
    
    if (error instanceof Error && error.name === 'AbortError') {
      return res.status(504).json({ error: 'Gateway timeout' });
    } else {
      return res.status(502).json({ error: 'Bad gateway' });
    }
  }
}

/**
 * Renting/Leasing API
 * 
 * Combines RRR Rights (USAGE/EASEMENT) + Escrow for security deposits
 * 
 * Lease Management:
 * GET    /api/renting/leases                  - List user's leases (tenant/landlord)
 * POST   /api/renting/leases                  - Create new lease (multi-sig)
 * GET    /api/renting/leases/:id              - Get lease details
 * PATCH  /api/renting/leases/:id              - Update lease (renew, terminate)
 * POST   /api/renting/leases/:id/pay          - Record payment
 * POST   /api/renting/leases/:id/dispute      - Initiate dispute
 * 
 * Multi-sig Lease Creation:
 * POST   /api/renting/leases/multisig/create  - Create multi-sig lease proposal
 * POST   /api/renting/leases/multisig/:id/sign - Sign lease proposal
 * POST   /api/renting/leases/multisig/:id/execute - Execute signed lease
 * 
 * Escrow Integration (security deposits):
 * POST   /api/escrows                         - Create escrow for deposit
 * POST   /api/escrows/:id/deposit             - Deposit funds
 * POST   /api/escrows/:id/settle              - Settle escrow (return deposit)
 * POST   /api/escrows/:id/dispute             - Dispute escrow
 * 
 * Lease Cards (printable proofs):
 * GET    /api/renting/leases/:id/card         - Generate lease proof card (PNG)
 * GET    /api/renting/leases/:id/card.svg     - Generate lease proof card (SVG)
 * 
 * Tenant Dashboard:
 * GET    /api/renting/tenant/active           - Active leases for tenant
 * GET    /api/renting/tenant/history          - Lease history for tenant
 * GET    /api/renting/tenant/payments         - Payment schedule
 * 
 * Landlord Dashboard:
 * GET    /api/renting/landlord/portfolio      - All leased properties
 * GET    /api/renting/landlord/collections    - Rent collections
 * GET    /api/renting/landlord/expiring       - Leases expiring soon
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const pathSegments = req.query._path || [];
  const subPath = Array.isArray(pathSegments) ? pathSegments.join('/') : pathSegments;
  
  // Handle OPTIONS
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    return res.status(200).send('');
  }
  
  // Route to appropriate namespace
  let path: string;
  if (subPath.startsWith('escrows')) {
    path = `/escrows${subPath.slice(7) ? '/' + subPath.slice(7) : ''}`;
  } else if (subPath.startsWith('rights')) {
    path = `/rights${subPath.slice(6) ? '/' + subPath.slice(6) : ''}`;
  } else if (subPath.startsWith('leases')) {
    path = `/renting/leases${subPath.slice(6) ? '/' + subPath.slice(6) : ''}`;
  } else {
    path = `/renting${subPath ? '/' + subPath : ''}`;
  }
  
  return proxyToRender(req, res, path);
}