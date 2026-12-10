import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const insertSpy = vi.fn().mockResolvedValue(true)
vi.mock('../../packages/core/sparqlClient.js', () => ({
  createSparqlClient: () => ({
    insert: insertSpy,
    query: vi.fn().mockResolvedValue(true),
    queryBoolean: vi.fn().mockResolvedValue(false),
    queryArray: vi.fn().mockResolvedValue({ results: { bindings: [] } }),
  }),
}))

const trustedSpy = vi.fn()
vi.mock('../../packages/core/indexer.js', async (orig) => {
  const mod = await orig()
  return {
    ...mod,
    createIndexer: (deps) => {
      const real = mod.createIndexer(deps)
      trustedSpy.mockImplementation(real.indexBatchTrusted)
      return { ...real, ingestBlobject: vi.fn().mockResolvedValue({}), indexBatchTrusted: trustedSpy }
    },
  }
})

const {
  harmonizeSource,
  createHarmonizerRegistry,
  createDefaultHandlerRegistry,
  validateHarmonizer,
  createClient,
} = await import('../../packages/core/client.js')
const rss2 = JSON.parse(readFileSync(fileURLToPath(new URL('../../packages/core/harmonizers/rss-2.json', import.meta.url)), 'utf8'))

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/rss-2/${name}.xml`, import.meta.url)), 'utf8')
const INSTANCE = 'https://op.test/'
const handlerRegistry = createDefaultHandlerRegistry({})
const run = (xml, name = 'rss-2', registry = createHarmonizerRegistry(INSTANCE)) =>
  harmonizeSource(xml, name, { handlerRegistry, getHarmonizer: registry.getHarmonizer, instance: INSTANCE })

describe('rss-2 manifest harmonizer', () => {
  it('validates against the harmonizer schema and is registered as an xml manifest', async () => {
    expect(validateHarmonizer(rss2)).toEqual([])
    const h = await createHarmonizerRegistry(INSTANCE).getHarmonizer('rss-2')
    expect(h).toMatchObject({ type: 'manifestHarmonizer', mode: 'xml', items: 'rss.channel.item', itemHarmonizer: 'rss-item' })
  })

  it('rejects a manifest missing items or itemHarmonizer', () => {
    const { items, ...noItems } = rss2
    const { itemHarmonizer, ...noItemHarmonizer } = rss2
    expect(validateHarmonizer(noItems)).toContain('missing items')
    expect(validateHarmonizer(noItemHarmonizer)).toContain('missing itemHarmonizer')
  })

  it('rejects a manifest that also carries a schema', () => {
    expect(validateHarmonizer({ ...rss2, schema: { subject: {} } })).not.toEqual([])
  })

  it('rejects a plain harmonizer that carries items or itemHarmonizer', () => {
    const plain = { id: 'x', title: 'x', mode: 'xml', schema: { subject: {} } }
    expect(validateHarmonizer(plain)).toEqual([])
    expect(validateHarmonizer({ ...plain, items: 'a.b' })).not.toEqual([])
    expect(validateHarmonizer({ ...plain, itemHarmonizer: 'rss-item' })).not.toEqual([])
  })

  it('still requires schema.subject for a plain harmonizer', () => {
    expect(validateHarmonizer({ id: 'x', title: 'x', mode: 'xml' })).toContain('missing schema.subject')
  })

  it('harmonizes a full feed into one blobject per item, dropping items with no @id', async () => {
    const out = await run(fixture('feed'))
    expect(Array.isArray(out)).toBe(true)
    expect(out.map((b) => b['@id'])).toEqual([
      'https://example.com/posts/hello',
      'https://example.com/posts/by-guid',
      'https://example.com/posts/guid-attr',
      'https://example.com/posts/undated',
      'https://example.com/posts/media',
      'https://example.com/posts/thumb',
      'https://example.com/posts/plain',
    ])
    const [full, , , undated, media, thumb, plain] = out
    expect(full.title).toBe('Hello, world')
    expect(full.description).toBe('A <b>first</b> post.')
    expect(full.postDate).toBe('Tue, 03 Jun 2025 09:30:00 GMT')
    expect(full.image).toBe('https://example.com/img/hello.jpg')
    expect(full.octothorpes).toEqual(['news', 'tech'])
    expect(undated).not.toHaveProperty('postDate')
    expect(undated.octothorpes).toEqual(['misc', 'tagged'])
    expect(media.image).toBe('https://example.com/img/media.jpg')
    expect(thumb.image).toBe('https://example.com/img/thumb.jpg')
    expect(plain).not.toHaveProperty('image')
    for (const b of out) expect(b.indexPolicy).toBe('index')
  })

  it('takes image-looking enclosures as the image fallback and skips audio enclosures', async () => {
    const feed = `<rss version="2.0"><channel><title>f</title>
<item><link>https://example.com/posts/pic</link><enclosure url="https://example.com/img/pic.png" type="image/png" /></item>
<item><link>https://example.com/posts/ep</link><enclosure url="https://example.com/audio/ep.mp3" type="audio/mpeg" /></item>
</channel></rss>`
    const [pic, ep] = await run(feed)
    expect(pic.image).toBe('https://example.com/img/pic.png')
    expect(ep).not.toHaveProperty('image')
  })

  it('falls back to the first absolute http(s) <img> src in the description (Tumblr-style feed)', async () => {
    const [photo, textOnly] = await run(fixture('tumblr'))
    // src is used, not the first url inside srcset (which is the s100x200 variant)
    expect(photo.image).toBe('https://64.media.tumblr.com/abc123/def456-aa/s640x960/x.jpg')
    expect(textOnly).not.toHaveProperty('image')
  })

  it('lets media:content, media:thumbnail and image enclosures win over the description image', async () => {
    const img = '&lt;img src="https://example.com/img/desc.jpg"/&gt;'
    const feed = `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>f</title>
<item><link>https://example.com/posts/m</link><description>${img}</description><media:content url="https://example.com/img/media.jpg" /></item>
<item><link>https://example.com/posts/t</link><description>${img}</description><media:thumbnail url="https://example.com/img/thumb.jpg" /></item>
<item><link>https://example.com/posts/e</link><description>${img}</description><enclosure url="https://example.com/img/enc.png" type="image/png" /></item>
<item><link>https://example.com/posts/a</link><description>${img}</description><enclosure url="https://example.com/audio/ep.mp3" type="audio/mpeg" /></item>
</channel></rss>`
    const [m, t, e, a] = await run(feed)
    expect(m.image).toBe('https://example.com/img/media.jpg')
    expect(t.image).toBe('https://example.com/img/thumb.jpg')
    expect(e.image).toBe('https://example.com/img/enc.png')
    expect(a.image).toBe('https://example.com/img/desc.jpg')
  })

  it('ignores description images whose src is relative or a data: URI', async () => {
    const feed = `<rss version="2.0"><channel><title>f</title>
<item><link>https://example.com/posts/rel</link><description>&lt;img src="/img/a.jpg"/&gt;</description></item>
<item><link>https://example.com/posts/data</link><description>&lt;img src="data:image/gif;base64,R0lGOD"/&gt;</description></item>
</channel></rss>`
    const [rel, data] = await run(feed)
    expect(rel).not.toHaveProperty('image')
    expect(data).not.toHaveProperty('image')
  })

  it('does not leak channel-level fields into items', async () => {
    const out = await run(fixture('feed'))
    for (const b of out) expect(b.description ?? '').not.toMatch(/Feed-level/)
  })

  it('harmonizes a single-item feed into a one-element array', async () => {
    const out = await run(fixture('single'))
    expect(out).toHaveLength(1)
    expect(out[0]['@id']).toBe('https://example.com/posts/hello')
    expect(out[0].octothorpes).toEqual(['news', 'tech'])
  })

  it('harmonizes an empty feed into an empty array', async () => {
    expect(await run(fixture('empty'))).toEqual([])
  })

  it('errors clearly when the itemHarmonizer mode does not match the manifest mode', async () => {
    const registry = createHarmonizerRegistry(INSTANCE)
    registry.register('bad-mode', { ...rss2, itemHarmonizer: 'default' })
    await expect(run(fixture('feed'), 'bad-mode', registry)).rejects.toThrow(/mode "html".*mode "xml"/)
  })

  it('errors clearly when a manifest references another manifest', async () => {
    const registry = createHarmonizerRegistry(INSTANCE)
    registry.register('nested', { ...rss2, itemHarmonizer: 'rss-2' })
    await expect(run(fixture('feed'), 'nested', registry)).rejects.toThrow(/itself a manifest/)
  })

  it('errors clearly when the itemHarmonizer is unknown', async () => {
    const registry = createHarmonizerRegistry(INSTANCE)
    registry.register('dangling', { ...rss2, itemHarmonizer: 'nope' })
    // The registry THROWS 'Harmonizer not found'; that cause is preserved.
    await expect(run(fixture('feed'), 'dangling', registry)).rejects.toThrow(/itemHarmonizer "nope" could not be resolved: Harmonizer not found/)
    // A lookup that returns nothing reports the reference as unknown.
    const getHarmonizer = async (id) => (id === 'nope' ? null : registry.getHarmonizer(id))
    await expect(harmonizeSource(fixture('feed'), 'dangling', { handlerRegistry, getHarmonizer, instance: INSTANCE }))
      .rejects.toThrow(/unknown itemHarmonizer "nope"/)
  })

  it('errors when the itemHarmonizer lookup throws, preserving the cause', async () => {
    const registry = createHarmonizerRegistry(INSTANCE)
    const getHarmonizer = async (id) => {
      if (id === 'rss-item') throw new Error('boom: remote unreachable')
      return registry.getHarmonizer(id)
    }
    await expect(harmonizeSource(fixture('feed'), 'rss-2', { handlerRegistry, getHarmonizer, instance: INSTANCE }))
      .rejects.toThrow(/itemHarmonizer "rss-item" could not be resolved: boom: remote unreachable/)
  })

  it('refuses a manifest whose handler does not declare manifest support', async () => {
    const registry = createHarmonizerRegistry(INSTANCE)
    registry.register('json-item', { id: 'json-item', title: 'j', mode: 'json', schema: { subject: { s: 'url' } } })
    registry.register('json-feed', { id: 'json-feed', type: 'manifestHarmonizer', title: 'jf', mode: 'json', items: 'items', itemHarmonizer: 'json-item' })
    await expect(run('{"items":[{"url":"https://example.com/a"}]}', 'json-feed', registry))
      .rejects.toThrow('handler "json" does not support manifest harmonizers')
  })

  it('leaves non-manifest harmonizers returning a single blobject', async () => {
    const out = await run(readFileSync(fileURLToPath(new URL('./fixtures/rss-item/full.xml', import.meta.url)), 'utf8'), 'rss-item')
    expect(Array.isArray(out)).toBe(false)
    expect(out['@id']).toBe('https://example.com/posts/hello')
  })
})

describe('batchHarmonize with a manifest harmonizer', () => {
  const FEED = 'https://example.com/feed.xml'
  const PAGE = 'https://a.example/one'
  const bodies = {
    [FEED]: [fixture('feed'), 'application/rss+xml'],
    'https://example.com/empty.xml': [fixture('empty'), 'application/rss+xml'],
    [PAGE]: ['<html><head><title>One</title></head><body><octo-thorpe>alpha</octo-thorpe></body></html>', 'text/html'],
  }
  const makeClient = (extra = {}) => createClient({ instance: 'https://relay.example/', sparql: { endpoint: 'http://sparql.invalid' }, ...extra })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      const hit = bodies[url]
      if (!hit) return new Response('nope', { status: 404 })
      return new Response(hit[0], { status: 200, headers: { 'content-type': hit[1] } })
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('return-only expands a feed item in place into one ok row per blobject', async () => {
    const res = await makeClient().batchHarmonize([PAGE, { url: FEED, harmonizer: 'rss-2' }, PAGE])
    expect(res).toHaveLength(9)
    expect(res[0].blobject.title).toBe('One')
    expect(res[8].blobject.title).toBe('One')
    const feedRows = res.slice(1, 8)
    for (const r of feedRows) {
      expect(r.status).toBe('ok')
      expect(r.url).toBe(r.blobject['@id'])
    }
    expect(feedRows[0].url).toBe('https://example.com/posts/hello')
    expect(insertSpy).not.toHaveBeenCalled()
  })

  it('return-only surfaces an empty feed as a warning row instead of vanishing', async () => {
    const res = await makeClient().batchHarmonize([{ url: 'https://example.com/empty.xml', harmonizer: 'rss-2' }])
    expect(res).toEqual([{ url: 'https://example.com/empty.xml', status: 'warning', error: expect.stringMatching(/no items/) }])
  })

  it('write mode errors per item for a manifest harmonizer and never writes it', async () => {
    const op = makeClient({ indexingMode: 'active' })
    const res = await op.batchHarmonize([{ url: FEED, harmonizer: 'rss-2' }, PAGE], { mode: 'write' })
    expect(res).toHaveLength(2)
    expect(res[0]).toMatchObject({ url: FEED, status: 'error' })
    expect(res[0].error).toMatch(/manifest.*not yet supported/i)
    expect(res[1]).toEqual({ url: PAGE, status: 'indexed' })
    const [passedItems] = trustedSpy.mock.calls[0]
    expect(passedItems).toEqual([PAGE])
  })

  it('write mode errors for a list-level manifest harmonizer too', async () => {
    const op = makeClient({ indexingMode: 'active' })
    const res = await op.batchHarmonize([FEED], { mode: 'write', harmonizer: 'rss-2' })
    expect(res).toEqual([{ url: FEED, status: 'error', error: expect.stringMatching(/not yet supported/) }])
    expect(trustedSpy).not.toHaveBeenCalled()
  })
})
