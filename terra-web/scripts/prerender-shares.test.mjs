import { inflateSync } from 'node:zlib'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PILOT_SHARE_ADDRESS,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
  encodePng,
  escapeHtml,
  injectShareMeta,
  measureCardText,
  prerenderShares,
  renderShareCard,
} from './prerender-shares.mjs'

function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i]
    for (let k = 0; k < 8; k += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

function readPngChunks(buffer) {
  expect(buffer.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  let offset = 8
  const chunks = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii')
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    const storedCrc = buffer.readUInt32BE(offset + 8 + length)
    const typeBytes = Buffer.from(type, 'ascii')
    expect(storedCrc).toBe(crc32(Buffer.concat([typeBytes, data])))
    chunks.push({ type, data, length })
    offset += 12 + length
  }
  expect(offset).toBe(buffer.length)
  return chunks
}

function writeDistIndex(dir, faviconHref = '/terra/favicon.svg') {
  writeFileSync(
    join(dir, 'index.html'),
    [
      '<!doctype html>',
      '<html lang="en">',
      '<head>',
      '<meta charset="UTF-8" />',
      `<link rel="icon" type="image/svg+xml" href="${faviconHref}" />`,
      '<title>Old title</title>',
      '<meta name="description" content="old description" />',
      '<meta property="og:title" content="old og title" />',
      '<meta name="twitter:card" content="summary" />',
      '<link rel="canonical" href="https://old.example/" />',
      '</head>',
      '<body>',
      '<div id="root"></div>',
      '<script type="module" src="/terra/assets/index-abc.js"></script>',
      '</body>',
      '</html>',
    ].join('\n'),
  )
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('zero-dependency PNG encoder', () => {
  it('writes valid RGB PNG chunks with CRCs and filter-0 scanlines', () => {
    const rgb = Buffer.from([
      255, 0, 0, 0, 255, 0,
      0, 0, 255, 255, 255, 255,
    ])
    const png = encodePng(2, 2, rgb)
    const chunks = readPngChunks(png)
    expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'IDAT', 'IEND'])
    const ihdr = chunks[0].data
    expect(ihdr.readUInt32BE(0)).toBe(2)
    expect(ihdr.readUInt32BE(4)).toBe(2)
    expect(ihdr[8]).toBe(8)
    expect(ihdr[9]).toBe(2)
    expect(chunks[2].length).toBe(0)

    const raw = inflateSync(chunks[1].data)
    expect(raw.length).toBe((2 * 3 + 1) * 2)
    expect(raw[0]).toBe(0)
    expect([...raw.subarray(1, 7)]).toEqual([255, 0, 0, 0, 255, 0])
    expect(raw[7]).toBe(0)
    expect([...raw.subarray(8, 14)]).toEqual([0, 0, 255, 255, 255, 255])
  })

  it('rejects raw buffers whose length does not match the dimensions', () => {
    expect(() => encodePng(2, 2, Buffer.alloc(5))).toThrow(/expected 12 bytes/)
  })
})

describe('static share card rendering', () => {
  it('renders a deterministic 1200x630 pilot card PNG', () => {
    const card = renderShareCard()
    expect(card).toBeInstanceOf(Buffer)
    const chunks = readPngChunks(card)
    expect(chunks[0].type).toBe('IHDR')
    expect(chunks[0].data.readUInt32BE(0)).toBe(SHARE_CARD_WIDTH)
    expect(chunks[0].data.readUInt32BE(4)).toBe(SHARE_CARD_HEIGHT)
    expect(card.length).toBeGreaterThan(10000)
    expect(card.length).toBeLessThan(300000)
    expect(renderShareCard().equals(card)).toBe(true)
    expect(
      renderShareCard({
        address: 'another-address',
        parcelName: 'Another Parcel',
        network: 'Testnet',
      }).equals(card),
    ).toBe(false)
  })

  it('embeds a custom public record link when supplied', () => {
    const link = 'https://terra.example/parcel/abc/'
    const withLink = renderShareCard({ link })
    expect(renderShareCard({ link }).equals(withLink)).toBe(true)
    expect(withLink.equals(renderShareCard())).toBe(false)
  })

  it('draws a supplied parcel ring and measures text deterministically', () => {
    const ring = [
      [11.5, 3.8],
      [11.52, 3.8],
      [11.51, 3.82],
    ]
    const withRing = renderShareCard({ ring, shortName: 'Test', address: 'abc' })
    expect(readPngChunks(withRing)[0].data.readUInt32BE(0)).toBe(1200)
    expect(renderShareCard({ ring, shortName: 'Test', address: 'abc' }).equals(withRing)).toBe(true)
    expect(measureCardText('ABC', 2)).toBe(3 * 6 * 2 - 2)
    expect(measureCardText('É—·', 1)).toBe(3 * 6 - 1)
    expect(measureCardText('')).toBe(0)
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;',
    )
  })
})

describe('share meta injection', () => {
  const meta = {
    title: 'Soa & <Pilot>',
    description: 'Public "parcel" record',
    canonicalUrl: 'https://terra.example/terra/parcel/abc/',
    imageUrl: 'https://terra.example/terra/parcel/abc/card.png',
    imageAlt: 'Share card <alt>',
  }

  it('replaces existing title/description/OG/Twitter/canonical tags once', () => {
    const template = [
      '<html><head>',
      '<title>Old</title>',
      '<meta name="description" content="old" />',
      '<meta property="og:title" content="old" />',
      '<meta property="og:image" content="old" />',
      '<meta name="twitter:card" content="summary" />',
      '<link rel="canonical" href="https://old/" />',
      '</head><body>',
      '<div id="root"></div>',
      '<script type="module" src="/terra/assets/app.js"></script>',
      '</body></html>',
    ].join('\n')
    const html = injectShareMeta(template, meta)
    expect(html.match(/<title>/g)).toHaveLength(1)
    expect(html).not.toContain('Old')
    expect(html).not.toContain('old')
    expect(html).toContain('<title>Soa &amp; &lt;Pilot&gt;</title>')
    expect(html).toContain(
      '<meta name="description" content="Public &quot;parcel&quot; record" />',
    )
    expect(html).toContain(`<link rel="canonical" href="${meta.canonicalUrl}" />`)
    expect(html.match(/property="og:title"/g)).toHaveLength(1)
    expect(html.match(/property="og:image"/g)).toHaveLength(1)
    expect(html.match(/name="twitter:card"/g)).toHaveLength(1)
    expect(html).toContain('<meta property="og:image:width" content="1200" />')
    expect(html).toContain('<meta property="og:image:height" content="630" />')
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />')
    expect(html).toContain(
      '<meta property="og:image:alt" content="Share card &lt;alt&gt;" />',
    )
    expect(html).toContain('<script type="module" src="/terra/assets/app.js"></script>')
    expect(html).toContain('<noscript>')
    expect(html).toContain(`<a href="${meta.canonicalUrl}">Open the Terra public parcel record</a>`)
    expect(html.indexOf('<noscript>')).toBeLessThan(html.indexOf('</body>'))
  })

  it('defaults image alt to the title and fails if the document has no head', () => {
    const html = injectShareMeta('<html><head></head><body></body></html>', {
      ...meta,
      imageAlt: undefined,
    })
    expect(html).toContain('<meta property="og:image:alt" content="Soa &amp; &lt;Pilot&gt;" />')
    expect(() =>
      injectShareMeta('<html><body></body></html>', meta),
    ).toThrow(/no <\/head> to inject share meta/)
  })
})

describe('prerenderShares build step', () => {
  it('writes the pilot share page and PNG card with inferred /terra/ base path', () => {
    vi.stubEnv('TERRA_BASE_PATH', '')
    vi.stubEnv('TERRA_SITE_URL', '')
    vi.stubEnv('TERRA_PUBLIC_URL', '')
    vi.stubEnv('TERRA_PUBLIC_ORIGIN', '')
    const distDir = mkdtempSync(join(tmpdir(), 'terra-prerender-'))
    writeDistIndex(distDir, '/favicon.svg')
    const result = prerenderShares({ distDir, log: false })
    expect(result.address).toBe(PILOT_SHARE_ADDRESS)
    expect(result.basePath).toBe('/')
    expect(result.shareUrl).toBe(
      `https://terra-nu-five.vercel.app/parcel/${PILOT_SHARE_ADDRESS}/`,
    )
    expect(result.imageUrl).toBe(
      `https://terra-nu-five.vercel.app/parcel/${PILOT_SHARE_ADDRESS}/card.png`,
    )
    expect(existsSync(result.pagePath)).toBe(true)
    expect(existsSync(result.cardPath)).toBe(true)

    const html = readFileSync(result.pagePath, 'utf-8')
    expect(html.match(/<title>/g)).toHaveLength(1)
    expect(html).toContain('<title>Soa Pilot Parcel — Terra public parcel record</title>')
    expect(html).toContain(`<link rel="canonical" href="${result.shareUrl}" />`)
    expect(html).toContain(`<meta property="og:url" content="${result.shareUrl}" />`)
    expect(html).toContain(`<meta property="og:image" content="${result.imageUrl}" />`)
    expect(html.match(/property="og:title"/g)).toHaveLength(1)
    expect(html.match(/property="og:description"/g)).toHaveLength(1)
    expect(html).toContain(PILOT_SHARE_ADDRESS)
    expect(html).toContain('Solana devnet')
    expect(html).toContain('Solana devnet: evidence hashes, validator reviews, quorum status')
    expect(html).toContain('<script type="module" src="/terra/assets/index-abc.js"></script>')
    expect(html).toContain('<noscript>')
    expect(html).not.toContain('old description')
    expect(html).not.toContain('https://old.example/')

    const card = readFileSync(result.cardPath)
    expect(card.length).toBe(result.cardBytes)
    expect(card.length).toBeGreaterThan(10000)
    const chunks = readPngChunks(card)
    expect(chunks[0].data.readUInt32BE(0)).toBe(1200)
    expect(chunks[0].data.readUInt32BE(4)).toBe(630)
  })

  it('supports overrides for a parcel, base path and site URL', () => {
    const distDir = mkdtempSync(join(tmpdir(), 'terra-prerender-override-'))
    writeDistIndex(distDir, '/favicon.svg')
    const ring = [
      [11.5, 3.8],
      [11.51, 3.8],
      [11.51, 3.81],
      [11.5, 3.8],
    ]
    const result = prerenderShares({
      distDir,
      log: false,
      basePath: '/',
      siteUrl: 'https://example.org/terra',
      pilot: {
        address: 'pilot-parcel-1',
        shortName: 'Custom Parcel',
        region: 'Test Region',
        network: 'Testnet',
        ring,
      },
    })
    expect(result.basePath).toBe('/')
    expect(result.shareUrl).toBe('https://example.org/terra/parcel/pilot-parcel-1/')
    expect(result.imageUrl).toBe('https://example.org/terra/parcel/pilot-parcel-1/card.png')
    const html = readFileSync(result.pagePath, 'utf-8')
    expect(html).toContain('<title>Custom Parcel — Terra public parcel record</title>')
    expect(html).toContain('Public, no-wallet readback of Terra pilot parcel claim pilot-parcel-1 on Testnet')
    expect(html).toContain('Custom Parcel (pilot-parcel-1)')
    const card = readFileSync(result.cardPath)
    expect(card.equals(renderShareCard())).toBe(false)
  })

  it('uses the Vercel deployment origin for canonical, OG and card links', () => {
    vi.stubEnv('TERRA_BASE_PATH', '')
    vi.stubEnv('TERRA_SITE_URL', '')
    vi.stubEnv('TERRA_PUBLIC_URL', '')
    vi.stubEnv('TERRA_PUBLIC_ORIGIN', '')
    vi.stubEnv('VERCEL', '1')
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'terra-nu-five.vercel.app')
    vi.stubEnv('VERCEL_URL', 'terra-abc123-ej-816d.vercel.app')
    const distDir = mkdtempSync(join(tmpdir(), 'terra-prerender-vercel-'))
    writeDistIndex(distDir, '/favicon.svg')
    const result = prerenderShares({ distDir, log: false })
    expect(result.basePath).toBe('/')
    expect(result.shareUrl).toBe(
      `https://terra-nu-five.vercel.app/parcel/${PILOT_SHARE_ADDRESS}/`,
    )
    expect(result.imageUrl).toBe(
      `https://terra-nu-five.vercel.app/parcel/${PILOT_SHARE_ADDRESS}/card.png`,
    )
    const html = readFileSync(result.pagePath, 'utf-8')
    expect(html).toContain(`<link rel="canonical" href="${result.shareUrl}" />`)
    expect(html).toContain(`<meta property="og:image" content="${result.imageUrl}" />`)
    expect(html).not.toContain('terra-xyz.github.io')
    expect(html).toContain('<script type="module" src="/terra/assets/index-abc.js"></script>')
  })

  it('refuses unsafe addresses and missing build output', () => {
    const distDir = mkdtempSync(join(tmpdir(), 'terra-prerender-errors-'))
    writeDistIndex(distDir)
    expect(() =>
      prerenderShares({ distDir, log: false, pilot: { address: '../evil' } }),
    ).toThrow(/Unsafe pilot share address/)
    const emptyDir = mkdtempSync(join(tmpdir(), 'terra-prerender-empty-'))
    expect(() => prerenderShares({ distDir: emptyDir, log: false })).toThrow(/missing/)
  })
})
