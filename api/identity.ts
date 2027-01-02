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
    console.error('Identity proxy error:', error);
    
    setCorsHeaders(res);
    
    if (error instanceof Error && error.name === 'AbortError') {
      return res.status(504).json({ error: 'Gateway timeout' });
    } else {
      return res.status(502).json({ error: 'Bad gateway' });
    }
  }
}

/**
 * Identity & TDUN API
 * 
 * Identity Management:
 * POST   /api/identities                      - Bind new identity (wallet-signed)
 * GET    /api/identities/:wallet              - Get identity by wallet (signed read)
 * POST   /api/identities/:wallet/pq-rotation  - Record PQ rotation (wallet-signed)
 * 
 * Succession & Guardianship:
 * POST   /api/identities/:hash/successions    - Request succession
 * POST   /api/identities/:hash/successions/:succ/cancel    - Cancel succession
 * POST   /api/identities/:hash/successions/:succ/claim     - Claim succession
 * POST   /api/identities/:hash/successions/:succ/endorsement - Endorse succession
 * POST   /api/identities/:hash/revoke-guardianship         - Revoke guardianship
 * 
 * TDUN (Terra Decentralized Unique Name):
 * GET    /api/tdun/status                     - TDUN system status
 * POST   /api/tdun/compose                    - Compose federated uniqueness
 * GET    /api/tdun/verify/:id                 - Verify TDUN
 * 
 * Document Verification:
 * POST   /api/verification/documents          - Submit document for verification
 * GET    /api/verification/documents/:id      - Get verification status
 * POST   /api/verification/documents/:id/review - Validator review (approve/reject)
 * GET    /api/verification/queue              - Validator review queue
 * 
 * ZK Proofs:
 * GET    /api/zk/status                       - ZK service status
 * POST   /api/zk/:zoneId/proofs               - Verify ownership proof
 * POST   /api/zk/:zoneId/dev/prepare          - Prepare dev proof
 * POST   /api/zk/:zoneId/dev/generate         - Generate dev proof
 * 
 * Cross-border Identity:
 * GET    /api/cross-border/jurisdictions      - List jurisdictions
 * POST   /api/cross-border/jurisdictions      - Register jurisdiction
 * GET    /api/cross-border/bindings           - List cross-border bindings
 * POST   /api/cross-border/bindings           - Bind cross-border identity
 * POST   /api/cross-border/bindings/:id/verify - Verify membership
 * POST   /api/cross-border/bindings/:id/revoke - Revoke binding
 * POST   /api/cross-border/bindings/:id/rebind - Rebind identity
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
  if (subPath.startsWith('tdun')) {
    const rest = subPath.slice(4)
    path = `/tdun${rest ? '/' + rest.replace(/^\//, '') : ''}`
  } else if (subPath.startsWith('verification')) {
    const rest = subPath.slice(12)
    path = `/verification${rest ? '/' + rest.replace(/^\//, '') : ''}`
  } else if (subPath.startsWith('zk')) {
    const rest = subPath.slice(2)
    path = `/zk${rest ? '/' + rest.replace(/^\//, '') : ''}`
  } else if (subPath.startsWith('cross-border')) {
    const rest = subPath.slice(12)
    path = `/cross-border${rest ? '/' + rest.replace(/^\//, '') : ''}`
  } else if (subPath.startsWith('identities')) {
    const rest = subPath.slice(10)
    path = `/identities${rest ? '/' + rest.replace(/^\//, '') : ''}`
  } else {
    path = `/identities${subPath ? '/' + subPath.replace(/^\//, '') : ''}`
  }
  
  return proxyToRender(req, res, path);
}