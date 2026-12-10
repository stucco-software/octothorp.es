import { describe, it, expect } from 'vitest'
import { harmonizeSource, createHarmonizerRegistry, createDefaultHandlerRegistry, validateHarmonizer } from 'octothorpes'
import rssItem from '../../packages/core/harmonizers/rss-item.json' with { type: 'json' }
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/rss-item/${name}.xml`, import.meta.url)), 'utf8')
const INSTANCE = 'https://op.test/'
const registry = createHarmonizerRegistry(INSTANCE)
const handlerRegistry = createDefaultHandlerRegistry({})
const run = (xml) => harmonizeSource(xml, 'rss-item', { handlerRegistry, getHarmonizer: registry.getHarmonizer, instance: INSTANCE })

describe('rss-item harmonizer', () => {
  it('should validate against the harmonizer schema and be registered as xml mode', async () => {
    expect(validateHarmonizer(rssItem)).toEqual([])
    expect((await registry.getHarmonizer('rss-item')).mode).toBe('xml')
  })

  it('should map every field from a full item', async () => {
    const out = await run(fixture('full'))
    expect(out['@id']).toBe('https://example.com/posts/hello')
    expect(out.title).toBe('Hello, world')
    expect(out.description).toBe('A <b>first</b> post.')
    expect(out.postDate).toBe('Tue, 03 Jun 2025 09:30:00 GMT')
    expect(new Date(out.postDate).getTime()).toBe(Date.UTC(2025, 5, 3, 9, 30))
    expect(out.image).toBe('https://example.com/img/hello.jpg')
    expect(out.octothorpes).toEqual(['news', 'tech'])
  })

  it('should leave postDate off when the item has no pubDate', async () => {
    const out = await run(fixture('no-pubdate'))
    expect(out).not.toHaveProperty('postDate')
    expect(out.title).toBe('Undated')
  })

  it('should leave image off when the item has no image', async () => {
    const out = await run(fixture('no-image'))
    expect(out).not.toHaveProperty('image')
  })

  it('should not take an audio enclosure as the image (podcasts)', async () => {
    const out = await run(fixture('podcast'))
    expect(out['@id']).toBe('https://example.com/episodes/1')
    expect(out).not.toHaveProperty('image')
  })

  it('should take an image-looking enclosure as the last image fallback', async () => {
    const out = await run(fixture('enclosure-image'))
    expect(out.image).toBe('https://x/img/pic.jpg')
  })

  it('should accept an image enclosure with an uppercase extension and a query string', async () => {
    const out = await run('<item><link>https://example.com/p</link><enclosure url="https://example.com/a.WEBP?w=600&amp;h=400" type="image/webp" /></item>')
    expect(out.image).toBe('https://example.com/a.WEBP?w=600&h=400')
  })

  it('should not take a non-image enclosure even when its path mentions an image extension', async () => {
    const out = await run('<item><link>https://example.com/p</link><enclosure url="https://example.com/jpg/ep.mp3" type="audio/mpeg" /></item>')
    expect(out).not.toHaveProperty('image')
  })

  it('should prefer media:content over an enclosure', async () => {
    const out = await run('<item><link>https://example.com/p</link><enclosure url="https://example.com/a.jpg" type="image/jpeg" /><media:content url="https://example.com/m.jpg" /></item>')
    expect(out.image).toBe('https://example.com/m.jpg')
  })

  it('should unwrap an attributed category instead of minting [object Object]', async () => {
    const out = await run(fixture('attributed-category'))
    expect(out.octothorpes).toEqual(['tech', 'plain'])
  })

  it('should take the image from media:content when there is no enclosure', async () => {
    const out = await run(fixture('media-content'))
    expect(out.image).toBe('https://example.com/img/media.jpg')
  })

  it('should take the image from media:thumbnail as the last fallback', async () => {
    const out = await run(fixture('media-thumbnail'))
    expect(out.image).toBe('https://example.com/img/thumb.jpg')
  })

  it('should use guid as the subject when there is no link', async () => {
    const out = await run(fixture('guid-only'))
    expect(out['@id']).toBe('https://example.com/posts/by-guid')
  })

  it('should read a guid carrying attributes', async () => {
    const out = await run(fixture('guid-attr'))
    expect(out['@id']).toBe('https://example.com/posts/guid-attr')
  })

  it('should yield the source placeholder when there is neither link nor guid', async () => {
    const out = await run('<item><title>Orphan</title></item>')
    expect(out['@id']).toBe('source')
  })
})
