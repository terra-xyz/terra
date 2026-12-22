import { VercelRequest, VercelResponse } from '@vercel/functions';
import { put, del, list, head } from '@vercel/blob';

/**
 * Vercel Blob Storage API
 * 
 * Used for:
 * - Proof cards (parcel, building, lease cards as PNG/SVG)
 * - Document uploads (passport, ID, birth certificate for verification)
 * - 3D models (GLB files for buildings)
 * - Evidence files (images, PDFs for claims)
 * - Spatial snapshots
 * 
 * All uploads are content-addressed (SHA-256) for immutability.
 */

interface BlobUploadRequest {
  pathname: string;        // e.g., 'cards/parcel/5TCC6Ruf6Z9GKWNCQftTEUUzKA2daFFFze7GHMLW8rbK.png'
  contentType: string;     // e.g., 'image/png'
  cacheControl?: string;   // e.g., 'public, max-age=31536000, immutable'
}

/**
 * Set CORS headers on response
 */
function setCorsHeaders(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const pathSegments = req.query._path || [];
  const subPath = Array.isArray(pathSegments) ? pathSegments.join('/') : pathSegments;
  
  // Handle OPTIONS
  if (req.method === 'OPTIONS') {
    setCorsHeaders(res);
    return res.status(200).send('');
  }
  
  try {
    // GET /api/blob/list - List blobs with prefix
    if (req.method === 'GET' && (!subPath || subPath === 'list')) {
      const prefix = req.query.prefix as string || '';
      const limit = parseInt(req.query.limit as string || '100', 10);
      const cursor = req.query.cursor as string | undefined;
      
      const result = await list({ prefix, limit, cursor });
      setCorsHeaders(res);
      return res.status(200).json(result);
    }
    
    // GET /api/blob/:pathname - Get blob metadata
    if (req.method === 'GET' && subPath && subPath !== 'list') {
      const pathname = subPath.startsWith('/') ? subPath.slice(1) : subPath;
      const blob = await head(pathname);
      if (!blob) {
        setCorsHeaders(res);
        return res.status(404).json({ error: 'Not found' });
      }
      setCorsHeaders(res);
      return res.status(200).json(blob);
    }
    
    // POST /api/blob - Upload blob (multipart/form-data or JSON with base64)
    if (req.method === 'POST') {
      // Check content type
      const contentType = req.headers['content-type'] as string || '';
      
      let pathname: string;
      let fileBuffer: Buffer;
      let contentTypeHeader: string;
      let cacheControl: string = 'public, max-age=31536000, immutable';
      
      if (contentType.includes('multipart/form-data')) {
        // Handle multipart form data
        // Note: Vercel Functions don't have built-in multipart parsing
        // Client should use base64 JSON or direct Vercel Blob client SDK
        setCorsHeaders(res);
        return res.status(400).json({ 
          error: 'Use direct Vercel Blob client SDK for multipart uploads',
          hint: 'Import @vercel/blob on client and use put() directly'
        });
      } else {
        // JSON with base64
        const body = req.body as { 
          pathname: string; 
          data: string;        // base64 encoded
          contentType: string;
          cacheControl?: string;
        };
        
        if (!body.pathname || !body.data || !body.contentType) {
          setCorsHeaders(res);
          return res.status(400).json({ error: 'Missing required fields: pathname, data (base64), contentType' });
        }
        
        pathname = body.pathname.startsWith('/') ? body.pathname.slice(1) : body.pathname;
        fileBuffer = Buffer.from(body.data, 'base64');
        contentTypeHeader = body.contentType;
        cacheControl = body.cacheControl || cacheControl;
      }
      
      // Upload to Vercel Blob
      const blob = await put(pathname, fileBuffer, {
        access: 'public',
        contentType: contentTypeHeader,
        cacheControl,
        addRandomSuffix: false, // We use content-addressed paths
      });
      
      setCorsHeaders(res);
      return res.status(201).json({
        url: blob.url,
        pathname: blob.pathname,
        contentType: blob.contentType,
        size: blob.size,
        uploadedAt: blob.uploadedAt,
      });
    }
    
    // DELETE /api/blob/:pathname - Delete blob
    if (req.method === 'DELETE' && subPath) {
      const pathname = subPath.startsWith('/') ? subPath.slice(1) : subPath;
      await del(pathname);
      setCorsHeaders(res);
      return res.status(204).send('');
    }
    
    setCorsHeaders(res);
    return res.status(405).json({ error: 'Method not allowed' });
    
  } catch (error) {
    console.error('Blob API error:', error);
    setCorsHeaders(res);
    return res.status(500).json({ error: 'Internal server error', message: error instanceof Error ? error.message : 'Unknown error' });
  }
}