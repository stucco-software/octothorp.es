import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { GET } from '../routes/debug/orchestra-pit/+server.js'

const feed = readFileSync(fileURLToPath(new URL('./fixtures/rss-2/feed.xml', import.meta.url)), 'utf8')

describe('orchestra-pit GET with a manifest harmonizer', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns { items, harmonizerUsed } for an array result so harmonizerUsed survives JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(feed, { status: 200, headers: { 'content-type': 'text/html' } })))
    const res = await GET({ url: new URL('https://op.test/debug/orchestra-pit?uri=https://example.com/feed.xml&as=rss-2') })
    const body = await res.json()
    expect(Array.isArray(body.items)).toBe(true)
    expect(body.items[0]['@id']).toBe('https://example.com/posts/hello')
    expect(body.harmonizerUsed).toMatchObject({ type: 'manifestHarmonizer', itemHarmonizer: 'rss-item' })
  })
})
