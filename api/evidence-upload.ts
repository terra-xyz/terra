import { VercelRequest, VercelResponse } from '@vercel/functions';
import { createHash, createHmac } from 'node:crypto';

/**
 * Public evidence upload endpoint for the Claims Board.
 *
 * Stores the browser-hashed artifact bytes in a Filebase S3 bucket
 * (IPFS-native object storage). Filebase returns the IPFS CID in the
 * `x-amz-meta-cid` response header, which is returned as `ipfs://<cid>` plus
 * a public gateway URL (`IPFS_GATEWAY_URL`, default https://ipfs.filebase.io).
 *
 * Env (server-side, never exposed to the browser):
 *   S3_BUCKET, S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY, S3_SECRET_KEY
 *   IPFS_GATEWAY_URL (optional; default https://ipfs.filebase.io)
 */

const MAX_DECODED_BYTES = 3 * 1024 * 1024; // stays under Vercel's 4.5 MB body limit with base64
const SAFE_NAME_RE = /[^A-Za-z0-9._-]/g;

function setCorsHeaders(res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-File-Name');
}

function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

function amzDate(now = new Date()): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function encodeRfc3986(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

function signS3Put(params: {
  endpoint: string;
  bucket: string;
  key: string;
  region: string;
  accessKey: string;
  secretKey: string;
  contentType: string;
  payload: Buffer;
}): Record<string, string> {
  const { endpoint, bucket, key, region, accessKey, secretKey, contentType, payload } = params;
  const endpointUrl = new URL(endpoint);
  const host = endpointUrl.host;
  const canonicalUri = `/${bucket}/${key.split('/').map(encodeRfc3986).join('/')}`;
  const { amzDate: dateTime, dateStamp } = amzDate();
  const payloadHash = sha256Hex(payload);

  const headers: Record<string, string> = {
    'content-type': contentType,
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': dateTime,
  };
  const signedHeaderNames = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderNames.map((h) => `${h}:${headers[h]}\n`).join('');
  const signedHeaders = signedHeaderNames.join(';');
  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    dateTime,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function parseBody(req: VercelRequest): { name: string; contentType: string; dataBase64: string } | null {
  const raw = req.body;
  if (raw && typeof raw === 'object' && !Buffer.isBuffer(raw)) {
    const body = raw as Record<string, unknown>;
    if (typeof body.dataBase64 === 'string') {
      return {
        name: typeof body.name === 'string' ? body.name : 'evidence.bin',
        contentType:
          typeof body.contentType === 'string' ? body.contentType : 'application/octet-stream',
        dataBase64: body.dataBase64,
      };
    }
    return null;
  }
  try {
    const text = typeof raw === 'string' ? raw : Buffer.from(raw as Buffer).toString('utf8');
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (typeof parsed.dataBase64 !== 'string') return null;
    return {
      name: typeof parsed.name === 'string' ? parsed.name : 'evidence.bin',
      contentType:
        typeof parsed.contentType === 'string' ? parsed.contentType : 'application/octet-stream',
      dataBase64: parsed.dataBase64,
    };
  } catch {
    return null;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(200).send('');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const bucket = process.env.S3_BUCKET;
  const endpoint = process.env.S3_ENDPOINT;
  const region = process.env.S3_REGION || 'us-east-1';
  const accessKey = process.env.S3_ACCESS_KEY;
  const secretKey = process.env.S3_SECRET_KEY;
  if (!bucket || !endpoint || !accessKey || !secretKey) {
    return res.status(503).json({ error: 'Evidence storage is not configured' });
  }

  const parsed = parseBody(req);
  if (!parsed) {
    return res.status(400).json({
      error: 'Expected JSON body { name, contentType, dataBase64 }',
    });
  }

  let payload: Buffer;
  try {
    payload = Buffer.from(parsed.dataBase64, 'base64');
  } catch {
    return res.status(400).json({ error: 'Invalid base64 payload' });
  }
  if (payload.length === 0) return res.status(400).json({ error: 'Empty file' });
  if (payload.length > MAX_DECODED_BYTES) {
    return res.status(413).json({ error: 'File too large (max 3 MB)' });
  }

  const contentType = parsed.contentType.trim() || 'application/octet-stream';
  if (!/^[\w.+-]+\/[\w.+-]+$/.test(contentType)) {
    return res.status(400).json({ error: 'Invalid contentType' });
  }
  const safeName = (parsed.name || 'evidence.bin').replace(SAFE_NAME_RE, '_').slice(0, 80) || 'evidence.bin';
  const hash = sha256Hex(payload);
  const key = `evidence/${hash.slice(0, 2)}/${hash.slice(2, 4)}/${hash}/${safeName}`;

  try {
    const headers = signS3Put({
      endpoint,
      bucket,
      key,
      region,
      accessKey,
      secretKey,
      contentType,
      payload,
    });
    const url = `${endpoint.replace(/\/+$/, '')}/${bucket}/${key.split('/').map(encodeRfc3986).join('/')}`;
    const put = await fetch(url, { method: 'PUT', headers, body: new Uint8Array(payload) });
    if (!put.ok) {
      const detail = await put.text().catch(() => '');
      console.error('evidence-upload S3 PUT failed', put.status, detail.slice(0, 300));
      return res.status(502).json({ error: `Storage upload failed (${put.status})` });
    }
    const cid = (put.headers.get('x-amz-meta-cid') || '').trim();
    if (!cid || !/^[A-Za-z0-9]+$/.test(cid)) {
      return res.status(502).json({ error: 'Storage provider did not return an IPFS CID' });
    }
    const gateway = (process.env.IPFS_GATEWAY_URL || 'https://ipfs.filebase.io')
      .replace(/\/+$/, '');
    return res.status(201).json({
      storage_ref: `ipfs://${cid}`,
      url: `${gateway}/ipfs/${cid}`,
      cid,
      content_hash: hash,
      name: safeName,
      size_bytes: payload.length,
    });
  } catch (error) {
    console.error('evidence-upload failed', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
