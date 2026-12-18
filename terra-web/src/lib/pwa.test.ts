import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const publicDir = fileURLToPath(new URL('../../public', import.meta.url))

describe('installable PWA shell', () => {
  it('ships a valid manifest with 192/512 PNG icons and links it from index.html', () => {
    const manifest = JSON.parse(readFileSync(resolve(publicDir, 'manifest.webmanifest'), 'utf-8'))
    expect(manifest.name).toContain('Terra')
    expect(manifest.display).toBe('standalone')
    expect(manifest.start_url).toBe('./')
    expect(manifest.theme_color).toBe('#0f3d2e')
    const sizes = new Set<string>()
    for (const icon of manifest.icons as Array<{ src: string; sizes: string; type: string }>) {
      expect(icon.type).toBe('image/png')
      sizes.add(icon.sizes)
      const file = resolve(publicDir, icon.src)
      expect(existsSync(file)).toBe(true)
      const bytes = readFileSync(file)
      expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
      const [width, height] = icon.sizes.split('x').map(Number)
      expect(bytes.readUInt32BE(16)).toBe(width)
      expect(bytes.readUInt32BE(20)).toBe(height)
    }
    expect(sizes.has('192x192')).toBe(true)
    expect(sizes.has('512x512')).toBe(true)

    const html = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf-8')
    expect(html).toContain('manifest.webmanifest')
    expect(html).toContain('theme-color')
  })

  it('ships a service worker that caches the shell while bypassing API and cross-origin calls', () => {
    const sw = readFileSync(resolve(publicDir, 'sw.js'), 'utf-8')
    expect(sw).toContain("addEventListener('install'")
    expect(sw).toContain("addEventListener('fetch'")
    expect(sw).toContain("url.pathname.includes('/api/')")
    expect(sw).toContain("url.origin !== self.location.origin")
    expect(sw).toContain('./index.html')
    const main = readFileSync(fileURLToPath(new URL('../main.tsx', import.meta.url)), 'utf-8')
    expect(main).toContain('serviceWorker.register')
  })
})
