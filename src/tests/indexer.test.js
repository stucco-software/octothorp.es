import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createIndexer, resolveIndexPolicy } from '../../packages/core/indexer.js'
import { createHandlerRegistry } from '../../packages/core/handlerRegistry.js'
import { mintReifierIri } from '../../packages/core/reifier.js'

const mockInsert = vi.fn()
const mockQuery = vi.fn()
const mockQueryBoolean = vi.fn()
// #310: the indexer now ASKs for an octo:banned tombstone on every request.
// These suites stub "verified" as a blanket true, so answer ban ASKs "no".
const queryBooleanDep = async (q) => (String(q).includes("octo:banned") ? false : mockQueryBoolean(q))
const mockQueryArray = vi.fn()

const instance = 'http://localhost:5173/'

const makeIndexer = () => createIndexer({
  insert: mockInsert,
  query: mockQuery,
  queryBoolean: queryBooleanDep,
  queryArray: mockQueryArray,
  instance,
})

describe('createIndexer', () => {
  beforeEach(() => vi.clearAllMocks())

  it('should return handler and helper functions', () => {
    const indexer = makeIndexer()
    expect(typeof indexer.handler).toBe('function')
    expect(typeof indexer.handleThorpe).toBe('function')
    expect(typeof indexer.checkIndexingRateLimit).toBe('function')
    expect(typeof indexer.resolveSubtype).toBe('function')
  })

  it('should enforce rate limiting per origin', () => {
    const indexer = makeIndexer()
    expect(indexer.checkIndexingRateLimit('https://example-ratelimit-test.com')).toBe(true)
  })

  it('should allow local harmonizer IDs', () => {
    const indexer = makeIndexer()
    expect(indexer.isHarmonizerAllowed('default', 'https://example.com', { instance })).toBe(true)
  })
})

// #270: a typed relationship is the base triple annotated with a named
// RDF 1.2 reifier, minted deterministically from (s, p, o, subtype).
const P_IRI = 'https://vocab.octothorp.es#octothorpes'
const mintFor = (s, o, subtype) => mintReifierIri({ subject: s, predicate: P_IRI, object: o, subtype: `https://vocab.octothorp.es#${subtype}` })

describe('createBacklink - source-anchored reifier storage (#270)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('should assert the source -> target base triple annotated with its named reifier', async () => {
    const indexer = makeIndexer()
    mockInsert.mockResolvedValue(true)

    await indexer.createBacklink(
      'https://source.com/page',
      'https://target.com/page',
      'Bookmark',
      [],
      { instance: 'http://localhost:5173/' }
    )

    const insertCall = mockInsert.mock.calls[0][0]
    const r = await mintFor('https://source.com/page', 'https://target.com/page', 'Bookmark')
    // Base triple is source -> target, annotated with the minted reifier
    expect(insertCall).toContain(`<https://source.com/page> <${P_IRI}> <https://target.com/page> ~ <${r}> {|`)
    // Never target-anchored, never a blank node, never octo:url
    expect(insertCall).not.toContain(`<https://target.com/page> <${P_IRI}> <https://source.com/page>`)
    expect(insertCall).not.toContain('_:')
    expect(insertCall).not.toContain('octo:url')
  })

  it('should include relationship terms and the full subtype IRI on the reifier', async () => {
    const indexer = makeIndexer()
    mockInsert.mockResolvedValue(true)

    await indexer.createBacklink(
      'https://source.com/page',
      'https://target.com/page',
      'Bookmark',
      ['gadgets', 'bikes'],
      { instance: 'http://localhost:5173/' }
    )

    const insertCall = mockInsert.mock.calls[0][0]
    expect(insertCall).toContain('{| rdf:type <https://vocab.octothorp.es#Bookmark> ; octo:octothorpes <http://localhost:5173/~/gadgets> ; octo:octothorpes <http://localhost:5173/~/bikes> |}')
    expect(insertCall).not.toContain('<octo:Bookmark>')
  })
})

describe('deterministic reifier IRI is the duplicate guard (#270, replaces extantBacklink)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('has no extantBacklink ASK; writing the same relationship twice emits the same reifier', async () => {
    const indexer = makeIndexer()
    mockInsert.mockResolvedValue(true)
    expect(indexer.extantBacklink).toBeUndefined()

    await indexer.createBacklink('https://source.com/page', 'https://target.com/page', 'Cite')
    // Same relationship under other spellings of both ends (canonical())
    await indexer.createBacklink('https://WWW.source.com/page/', 'https://target.com/page/', 'Cite')

    expect(mockQueryBoolean).not.toHaveBeenCalled()
    const [first, second] = mockInsert.mock.calls.map((c) => c[0])
    const r = await mintFor('https://source.com/page', 'https://target.com/page', 'Cite')
    expect(first).toContain(`~ <${r}>`)
    // Byte-identical re-insert: a set-semantics no-op in the store
    expect(second).toBe(first)
    // Same (s, o, subtype) -> same reifier IRI; a different subtype -> a different one
    expect(await mintFor('https://source.com/page', 'https://target.com/page', 'Cite')).toBe(r)
    expect(await mintFor('https://source.com/page', 'https://target.com/page', 'Bookmark')).not.toBe(r)
  })
})

describe('ingestBlobject', () => {
  beforeEach(() => vi.clearAllMocks())

  it('should be returned by createIndexer', () => {
    const indexer = makeIndexer()
    expect(typeof indexer.ingestBlobject).toBe('function')
  })

  it('should store a blobject with hashtag and link octothorpes', async () => {
    const indexer = makeIndexer()
    mockQueryBoolean.mockResolvedValue(false)
    mockInsert.mockResolvedValue(true)

    await indexer.ingestBlobject({
      '@id': 'https://example.com/page',
      title: 'Test Page',
      description: 'A test page',
      image: null,
      postDate: null,
      octothorpes: [
        { type: 'hashtag', uri: 'https://example.com/~/cats' },
        { type: 'link', uri: 'https://other.com/page', terms: [] },
      ],
    })

    // Should have created the page (extantPage returned false)
    expect(mockQueryBoolean).toHaveBeenCalled()
    // Should have called insert for thorpe + mention + page creation + metadata
    expect(mockInsert).toHaveBeenCalled()
  })

  it('should handle endorsement octothorpes without creating mentions', async () => {
    const indexer = makeIndexer()
    mockQueryBoolean.mockResolvedValue(false)
    mockInsert.mockResolvedValue(true)

    await indexer.ingestBlobject({
      '@id': 'https://example.com/page',
      title: 'Endorsement Page',
      description: null,
      image: null,
      postDate: null,
      octothorpes: [
        { type: 'endorse', uri: 'https://friend.com/' },
      ],
    })

    // Endorsements don't call handleMention — they just get collected into friends.endorsed
    // No backlink insert for endorsements (only for links/bookmarks)
    const insertCalls = mockInsert.mock.calls.map(c => c[0])
    const backlinkInserts = insertCalls.filter(q => q.includes('octo:url'))
    expect(backlinkInserts).toHaveLength(0)
  })

  it('should handle webring type blobjects', async () => {
    const indexer = makeIndexer()
    mockQueryBoolean.mockResolvedValue(false)
    mockInsert.mockResolvedValue(true)
    mockQueryArray.mockResolvedValue({ results: { bindings: [] } })

    await indexer.ingestBlobject({
      '@id': 'https://example.com/webring',
      type: 'Webring',
      title: 'My Webring',
      description: null,
      image: null,
      postDate: null,
      octothorpes: [
        { type: 'link', uri: 'https://member1.com/', terms: [] },
        { type: 'endorse', uri: 'https://member2.com/' },
      ],
    })

    // Should have called queryArray for webring member lookup
    expect(mockQueryArray).toHaveBeenCalled()
  })

  it('should handle blobjects with no octothorpes gracefully', async () => {
    const indexer = makeIndexer()
    mockQueryBoolean.mockResolvedValue(false)
    mockInsert.mockResolvedValue(true)

    // No octothorpes key at all
    await indexer.ingestBlobject({
      '@id': 'https://example.com/page',
      title: 'Empty Page',
      description: null,
      image: null,
      postDate: null,
    })

    // Should still create the page and record metadata without throwing
    expect(mockInsert).toHaveBeenCalled()
  })

  it('should record postDate when present', async () => {
    const indexer = makeIndexer()
    mockQueryBoolean.mockResolvedValue(false)
    mockInsert.mockResolvedValue(true)
    mockQuery.mockResolvedValue(true)

    await indexer.ingestBlobject({
      '@id': 'https://example.com/page',
      title: 'Dated Page',
      description: null,
      image: null,
      postDate: '2025-01-15',
      octothorpes: [],
    })

    const updateCalls = mockQuery.mock.calls.map(c => c[0])
    const expectedTimestamp = new Date('2025-01-15').getTime()
    const postDateUpdate = updateCalls.find(q => q.includes(`octo:postDate ${expectedTimestamp}`))
    expect(postDateUpdate).toBeDefined()
  })

  it('should apply deslash to octothorpe URIs', async () => {
    const indexer = makeIndexer()
    mockQueryBoolean.mockResolvedValue(false)
    mockInsert.mockResolvedValue(true)

    await indexer.ingestBlobject({
      '@id': 'https://example.com/page',
      title: 'Test',
      description: null,
      image: null,
      postDate: null,
      octothorpes: [
        { type: 'hashtag', uri: 'https://example.com/~/cats/' },
      ],
    })

    // deslash removes trailing slash — check the insert doesn't have trailing slash on the URI
    const insertCalls = mockInsert.mock.calls.map(c => c[0])
    const thorpeInsert = insertCalls.find(q => q.includes('cats'))
    if (thorpeInsert) {
      expect(thorpeInsert).not.toContain('cats/>')
    }
  })

  it('should throw if harmed is null', async () => {
    const indexer = makeIndexer()
    await expect(indexer.ingestBlobject(null)).rejects.toThrow('Harmonization failed')
  })
})

describe('handler dispatch', () => {
  beforeEach(() => vi.clearAllMocks())

  const mockHarmonize = vi.fn(() => ({
    '@id': 'https://example.com/page',
    title: 'Test',
    octothorpes: ['demo']
  }))

  const createMockRegistry = () => {
    const reg = createHandlerRegistry()
    reg.register('html', {
      mode: 'html',
      contentTypes: ['text/html', 'application/xhtml+xml'],
      harmonize: mockHarmonize
    })
    reg.register('json', {
      mode: 'json',
      contentTypes: ['application/json', 'application/ld+json'],
      harmonize: mockHarmonize
    })
    reg.markBuiltins()
    return reg
  }

  it('should select handler by harmonizer mode when mode is set', () => {
    const reg = createMockRegistry()
    const jsonHandler = reg.getHandler('json')
    const resolvedHarmonizer = { mode: 'json', schema: { subject: { s: '$.url' } } }
    const selectedHandler = resolvedHarmonizer.mode
      ? reg.getHandler(resolvedHarmonizer.mode)
      : reg.getHandlerForContentType('text/html')
    expect(selectedHandler).toBe(jsonHandler)
  })

  it('should fall back to content-type when no harmonizer mode is set', () => {
    const reg = createMockRegistry()
    const resolvedHarmonizer = { schema: { subject: { s: { selector: 'title' } } } }
    let selectedHandler = resolvedHarmonizer.mode
      ? reg.getHandler(resolvedHarmonizer.mode)
      : null
    if (!selectedHandler) {
      selectedHandler = reg.getHandlerForContentType('application/json')
    }
    expect(selectedHandler.mode).toBe('json')
  })

  it('should fall back to html handler when no match found', () => {
    const reg = createMockRegistry()
    const resolvedHarmonizer = { mode: 'ical' }
    let selectedHandler = reg.getHandler(resolvedHarmonizer.mode)
    if (!selectedHandler) {
      selectedHandler = reg.getHandlerForContentType('text/calendar')
    }
    if (!selectedHandler) {
      selectedHandler = reg.getHandler('html')
    }
    expect(selectedHandler.mode).toBe('html')
  })
})

describe('resolveIndexPolicy', () => {
  it('returns opted-in when callerContext.policyMode is active', () => {
    const result = resolveIndexPolicy({ blobject: {}, callerContext: { policyMode: 'active' } })
    expect(result.optedIn).toBe(true)
    expect(result.harmonizer).toBeNull()
  })

  it('respects policyCheck override even when policyMode is active', () => {
    const result = resolveIndexPolicy({
      blobject: {},
      callerContext: { policyMode: 'active', policyCheck: true }
    })
    expect(result.optedIn).toBe(false)
  })

  it('returns opted-in when callerContext.feedApproved is true', () => {
    const result = resolveIndexPolicy({ blobject: {}, callerContext: { feedApproved: true } })
    expect(result.optedIn).toBe(true)
  })

  it('falls back to blobject indexPolicy when no caller override', () => {
    const result = resolveIndexPolicy({
      blobject: { indexPolicy: 'index' },
      callerContext: {}
    })
    expect(result.optedIn).toBe(true)
  })

  it('treats blobject.indexPolicy === "no-index" as opted-out', () => {
    const result = resolveIndexPolicy({
      blobject: { indexPolicy: 'no-index' },
      callerContext: {}
    })
    expect(result.optedIn).toBe(false)
  })

  it('falls back to octothorpes presence when no indexPolicy', () => {
    const result = resolveIndexPolicy({
      blobject: { octothorpes: ['foo'] },
      callerContext: {}
    })
    expect(result.optedIn).toBe(true)
  })

  it('surfaces blobject.indexHarmonizer in the result', () => {
    const result = resolveIndexPolicy({
      blobject: { indexPolicy: 'index', indexHarmonizer: 'custom' },
      callerContext: {}
    })
    expect(result.harmonizer).toBe('custom')
  })
})

describe('createIndexer dispatch', () => {
  beforeEach(() => vi.clearAllMocks())

  const makeRegistry = (handlers = {}, defaultMode = null) => ({
    getHandler: (mode) => handlers[mode] ?? null,
    getHandlerForContentType: (ct) => {
      for (const h of Object.values(handlers)) {
        if (h.contentTypes?.includes(ct)) return h
      }
      return null
    },
    getDefault: () => defaultMode ? (handlers[defaultMode] ?? null) : null,
  })

  it('routes content through the handler resolved by harmonizer.mode', async () => {
    const harmonize = vi.fn().mockResolvedValue({ '@id': 'source', title: 't' })
    const registry = makeRegistry({
      json: { mode: 'json', contentTypes: ['application/json'], harmonize },
    })
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })

    const blobject = await indexer.dispatch({ content: '{"x":1}', contentType: 'text/html', document: null }, { mode: 'json' }, 'https://e.com/p')
    expect(harmonize).toHaveBeenCalled()
    expect(blobject['@id']).toBe('https://e.com/p')
  })

  it('refuses a manifest harmonizer with the deliberate indexing contract message', async () => {
    const harmonize = vi.fn()
    const registry = makeRegistry({ xml: { mode: 'xml', contentTypes: ['application/rss+xml'], harmonize } })
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })
    await expect(indexer.dispatch(
      { content: '<rss/>', contentType: 'application/rss+xml', document: null },
      { type: 'manifestHarmonizer', mode: 'xml', items: 'rss.channel.item', itemHarmonizer: 'rss-item' },
      'https://e.com/feed'
    )).rejects.toThrow('manifest harmonizers are not yet supported for indexing')
    expect(harmonize).not.toHaveBeenCalled()
  })

  it('falls back to content-type when harmonizer has no mode', async () => {
    const harmonize = vi.fn().mockResolvedValue({ '@id': 'source' })
    const registry = makeRegistry({
      html: { mode: 'html', contentTypes: ['text/html'], harmonize },
    })
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })

    await indexer.dispatch({ content: '<html></html>', contentType: 'text/html', document: null }, 'default', 'https://e.com/p')
    expect(harmonize).toHaveBeenCalled()
  })

  it('falls back to configured default when content-type has no match', async () => {
    const harmonize = vi.fn().mockResolvedValue({ '@id': 'source' })
    const registry = makeRegistry(
      { html: { mode: 'html', contentTypes: ['text/html'], harmonize } },
      'html',
    )
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })

    await indexer.dispatch({ content: '<weird/>', contentType: 'application/unknown', document: null }, 'default', 'https://e.com/p')
    expect(harmonize).toHaveBeenCalled()
  })

  it('throws if no handler can be resolved', async () => {
    const registry = makeRegistry({})
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })

    await expect(
      indexer.dispatch({ content: 'x', contentType: 'application/unknown', document: null }, 'default', 'https://e.com/p')
    ).rejects.toThrow(/no handler/i)
  })

  it('patches blobject @id when handler returns "source"', async () => {
    const harmonize = vi.fn().mockResolvedValue({ '@id': 'source', x: 1 })
    const registry = makeRegistry({
      html: { mode: 'html', contentTypes: ['text/html'], harmonize },
    })
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })

    const blob = await indexer.dispatch({ content: '<x/>', contentType: 'text/html', document: null }, 'default', 'https://e.com/p')
    expect(blob['@id']).toBe('https://e.com/p')
  })

  it('preserves blobject @id when handler sets a real URI', async () => {
    const harmonize = vi.fn().mockResolvedValue({ '@id': 'https://other.com/x' })
    const registry = makeRegistry({
      html: { mode: 'html', contentTypes: ['text/html'], harmonize },
    })
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })

    const blob = await indexer.dispatch({ content: '<x/>', contentType: 'text/html', document: null }, 'default', 'https://e.com/p')
    expect(blob['@id']).toBe('https://other.com/x')
  })
})

describe('dispatch parse cache is keyed on the parsing handler', () => {
  beforeEach(() => vi.clearAllMocks())

  const makeRegistry = (handlers = {}) => ({
    getHandler: (mode) => handlers[mode] ?? null,
    getHandlerForContentType: () => null,
    getDefault: () => null,
  })

  const makeParsingHandler = (mode) => {
    const parse = vi.fn(async (content) => ({ tree: mode, content }))
    const harmonize = vi.fn(async (source) => ({ '@id': 'source', seen: source.document }))
    return { mode, parse, harmonize }
  }

  const makeIndexerWith = (registry) => createIndexer({
    insert: mockInsert, query: mockQuery,
    queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
    instance, handlerRegistry: registry,
  })

  it('re-parses when a second dispatch selects a different parsing handler', async () => {
    const a = makeParsingHandler('a')
    const b = makeParsingHandler('b')
    const indexer = makeIndexerWith(makeRegistry({ a, b }))
    const source = { content: '<doc/>', contentType: 'text/html', document: null }

    await indexer.dispatch(source, { mode: 'a' }, 'https://e.com/p')
    await indexer.dispatch(source, { mode: 'b' }, 'https://e.com/p')

    expect(a.parse).toHaveBeenCalledTimes(1)
    expect(b.parse).toHaveBeenCalledTimes(1)
    // B must harmonize B's own tree, never A's.
    expect(b.harmonize.mock.calls[0][0].document).toEqual({ tree: 'b', content: '<doc/>' })
    expect(source.parsedBy).toBe('b')
  })

  it('parses exactly once when the same handler is dispatched twice', async () => {
    const a = makeParsingHandler('a')
    const indexer = makeIndexerWith(makeRegistry({ a }))
    const source = { content: '<doc/>', contentType: 'text/html', document: null }

    await indexer.dispatch(source, { mode: 'a' }, 'https://e.com/p')
    await indexer.dispatch(source, { mode: 'a' }, 'https://e.com/p')

    expect(a.parse).toHaveBeenCalledTimes(1)
    expect(a.harmonize).toHaveBeenCalledTimes(2)
  })
})

describe('dispatch default handler', () => {
  const makeRegistry = (handlers = {}, defaultMode = null) => {
    const r = {
      handlers,
      getHandler: (mode) => handlers[mode] ?? null,
      getHandlerForContentType: () => null,
      getDefault: () => defaultMode ? (handlers[defaultMode] ?? null) : null,
    }
    return r
  }

  it('uses the configured default when content-type has no match', async () => {
    const harmonize = vi.fn().mockResolvedValue({ '@id': 'source' })
    const registry = makeRegistry({ json: { mode: 'json', contentTypes: [], harmonize } }, 'json')
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })
    await indexer.dispatch({ content: '{}', contentType: 'application/unknown', document: null }, 'default', 'https://e.com/p')
    expect(harmonize).toHaveBeenCalled()
  })

  it('falls through to null handler when no default is set', async () => {
    const nullHarmonize = vi.fn().mockResolvedValue({ '@id': 'source', octothorpes: [] })
    const registry = makeRegistry({ null: { mode: 'null', contentTypes: [], harmonize: nullHarmonize } }, null)
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })
    const result = await indexer.dispatch({ content: 'anything', contentType: 'application/unknown', document: null }, 'default', 'https://e.com/p')
    expect(nullHarmonize).toHaveBeenCalled()
    expect(result.octothorpes).toEqual([])
  })

  it('rejects a bare string source', async () => {
    const registry = makeRegistry({ null: { mode: 'null', contentTypes: [], harmonize: vi.fn() } }, null)
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })
    await expect(
      indexer.dispatch('<html>hi</html>', 'default', 'https://e.com/p')
    ).rejects.toThrow(/source object/i)
  })

  it('throws when neither default nor null handler is registered', async () => {
    const registry = makeRegistry({}, null)
    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: registry,
    })
    await expect(
      indexer.dispatch({ content: 'x', contentType: 'application/unknown', document: null }, 'default', 'https://e.com/p')
    ).rejects.toThrow(/no handler/i)
  })
})

describe('handler() routes policy and dispatch through the registry', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    globalThis.fetch = vi.fn()
  })

  const setupRegistry = (harmonizeImpl) => ({
    getHandler: (mode) => mode === 'html'
      ? { mode: 'html', contentTypes: ['text/html'], harmonize: harmonizeImpl }
      : null,
    getHandlerForContentType: (ct) =>
      ct?.startsWith('text/html')
        ? { mode: 'html', contentTypes: ['text/html'], harmonize: harmonizeImpl }
        : null,
  })

  it('skips on-page policy when callerContext.policyMode is active', async () => {
    const harmonize = vi.fn().mockResolvedValue({
      '@id': 'source',
      // NOTE: no indexPolicy, no octothorpes — would fail page-level gate.
    })
    globalThis.fetch = vi.fn().mockResolvedValue({
      text: async () => '<html></html>',
      headers: { get: () => 'text/html; charset=utf-8' },
    })

    mockQueryBoolean.mockResolvedValue(true) // origin verified, no cooldown collisions
    mockQueryArray.mockResolvedValue({ results: { bindings: [] } })

    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: setupRegistry(harmonize),
    })

    // Should NOT throw "Page has not opted in to indexing"
    await indexer.handler(
      'https://example.com/page',
      'default',
      null,
      {
        instance,
        serverName: instance,
        queryBoolean: queryBooleanDep,
        verifyOrigin: async () => true,
        policyMode: 'active',
      }
    )
    expect(harmonize).toHaveBeenCalled()
  })

  it('still enforces on-page policy when callerContext is plain registered', async () => {
    const harmonize = vi.fn().mockResolvedValue({
      '@id': 'source',
      // no policy markers
    })
    globalThis.fetch = vi.fn().mockResolvedValue({
      text: async () => '<html></html>',
      headers: { get: () => 'text/html' },
    })
    // The page is NOT previously indexed (#248): a withdrawn-permission page the
    // store has never seen is a plain rejection, not a deletion.
    mockQueryBoolean.mockImplementation(async (q) => !String(q).includes('octo:indexed'))
    mockQueryArray.mockResolvedValue({ results: { bindings: [] } })

    const indexer = createIndexer({
      insert: mockInsert, query: mockQuery,
      queryBoolean: queryBooleanDep, queryArray: mockQueryArray,
      instance, handlerRegistry: setupRegistry(harmonize),
    })

    await expect(indexer.handler(
      'https://example.com/page2',
      'default',
      null,
      {
        instance,
        serverName: instance,
        queryBoolean: queryBooleanDep,
        verifyOrigin: async () => true,
      }
    )).rejects.toThrow(/not opted in/i)
  })
})

// B3 / #262, ported from main's ed0019c: handleWebring is the other direction
// of the handshake (the indexed page IS the ring, friends.linked are candidate
// members). Rings can hold hundreds, so membership writes must not be
// per-member.
describe('handleWebring - batched membership writes', () => {
  beforeEach(() => vi.clearAllMocks())

  it('writes ring membership in one insert regardless of member count', async () => {
    const indexer = makeIndexer()
    const members = Array.from({ length: 200 }, (_, i) => `https://member-${i}.com`)

    mockQueryArray.mockImplementation(async (q) => {
      if (q.includes('octo:hasMember')) return { results: { bindings: [] } }
      // getAllMentioningUrls: every member links back
      return { results: { bindings: members.map((m) => ({ s: { value: m } })) } }
    })

    await indexer.handleWebring('https://ring.com', { linked: members, endorsed: [] }, true)

    expect(mockInsert).toHaveBeenCalledTimes(1)
    const written = mockInsert.mock.calls[0][0]
    for (const m of members) {
      expect(written).toContain(`<https://ring.com> octo:hasMember <${m}>`)
    }
  })

  it('folds a new ring\'s type triple into the same insert', async () => {
    const indexer = makeIndexer()
    mockQueryArray.mockImplementation(async (q) => {
      if (q.includes('octo:hasMember')) return { results: { bindings: [] } }
      return { results: { bindings: [{ s: { value: 'https://a.com' } }] } }
    })

    await indexer.handleWebring('https://ring.com', { linked: ['https://a.com'], endorsed: [] }, false)

    expect(mockInsert).toHaveBeenCalledTimes(1)
    const written = mockInsert.mock.calls[0][0]
    expect(written).toContain('<https://ring.com> rdf:type <octo:Webring>')
    expect(written).toContain('<https://ring.com> octo:hasMember <https://a.com>')
  })

  it('recognises existing members instead of reprocessing them every index', async () => {
    const indexer = makeIndexer()
    mockQueryArray.mockImplementation(async (q) => {
      if (q.includes('octo:hasMember')) {
        return { results: { bindings: [{ o: { value: 'https://old.com' } }] } }
      }
      return {
        results: {
          bindings: [{ s: { value: 'https://old.com' } }, { s: { value: 'https://new.com' } }],
        },
      }
    })

    await indexer.handleWebring(
      'https://ring.com',
      { linked: ['https://old.com', 'https://new.com'], endorsed: [] },
      true
    )

    const written = mockInsert.mock.calls.map((c) => c[0]).join('\n')
    expect(written).toContain('<https://new.com>')
    expect(written).not.toContain('<https://old.com>')
  })
})
