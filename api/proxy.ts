import { VercelRequest, VercelResponse } from '@vercel/functions';

// Render API base URL - configured via environment variable
const RENDER_API_URL = process.env.RENDER_API_URL || 'https://terra-gscx.onrender.com';
const API_VERSION = '/api/v1';

interface ProxyRequest extends VercelRequest {
  query: {
    _path?: string[];
    [key: string]: string | string[] | undefined;
  };
}

/**
 * Build the target URL for the Render API
 */
function buildTargetUrl(path: string, query: Record<string, string | string[] | undefined>): string {
  const url = new URL(`${RENDER_API_URL}${API_VERSION}${path}`);
  
  // Forward query parameters (excluding internal ones)
  for (const [key, value] of Object.entries(query)) {
    if (key.startsWith('_')) continue;
    if (Array.isArray(value)) {
      value.forEach(v => url.searchParams.append(key, v));
    } else if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }
  
  return url.toString();
}

/**
 * Set CORS headers on response
 */
function setCorsHeaders(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Timestamp, X-Body-Hash, X-Wallet');
}

/**
 * Main proxy handler
 */
export default async function handler(req: ProxyRequest, res: VercelResponse) {
  const startTime = Date.now();
  
  // Extract the path from the query (Vercel rewrites populate _path)
  const pathSegments = req.query._path || [];
  const path = '/' + (Array.isArray(pathSegments) ? pathSegments.join('/') : pathSegments);
  
  // Remove the _path from query
  const { _path, ...forwardQuery } = req.query;
  
  const targetUrl = buildTargetUrl(path, forwardQuery);
  
  // Prepare headers to forward
  const forwardHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Terra-Vercel-Proxy/1.0',
    'X-Forwarded-For': req.headers['x-forwarded-for'] as string || 'unknown',
    'X-Forwarded-Proto': req.headers['x-forwarded-proto'] as string || 'https',
  };
  
  // Forward signed request headers if present
  const signedHeaders = [
    'authorization',
    'x-timestamp',
    'x-body-hash',
    'x-wallet',
  ];
  
  for (const header of signedHeaders) {
    if (req.headers[header]) {
      forwardHeaders[header] = Array.isArray(req.headers[header]) 
        ? req.headers[header][0] 
        : req.headers[header] as string;
    }
  }
  
  // Get request body
  let body: string | undefined;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    body = JSON.stringify(req.body);
  }
  
  // Handle OPTIONS
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    res.setHeader('Access-Control-Max-Age', '86400');
    return res.status(200).send('');
  }
  
  try {
    // Make request to Render API
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    
    const response = await fetch(targetUrl, {
      method: req.method,
      headers: forwardHeaders,
      body,
      signal: controller.signal,
    });
    
    clearTimeout(timeout);
    
    // Forward response headers
    response.headers.forEach((value, key) => {
      // Skip hop-by-hop headers
      if (!['connection', 'keep-alive', 'transfer-encoding', 'upgrade'].includes(key.toLowerCase())) {
        res.setHeader(key, value);
      }
    });
    
    // Add CORS headers for browser access
    setCorsHeaders(res);
    res.setHeader('X-Proxy-Latency', `${Date.now() - startTime}ms`);
    
    // Get response body
    const responseBody = await response.arrayBuffer();
    
    // Send response
    return res.status(response.status).send(Buffer.from(responseBody));
    
  } catch (error) {
    console.error('Proxy error:', error);
    
    setCorsHeaders(res);
    
    if (error instanceof Error && error.name === 'AbortError') {
      return res.status(504).json({ error: 'Gateway timeout', message: 'Render API request timed out' });
    } else {
      return res.status(502).json({ error: 'Bad gateway', message: 'Failed to reach Render API' });
    }
  }
}

/**
 * Handle OPTIONS preflight requests
 */
export async function options(req: VercelRequest, res: VercelResponse) {
  setCorsHeaders(res);
  res.setHeader('Access-Control-Max-Age', '86400');
  return res.status(200).send('');
}