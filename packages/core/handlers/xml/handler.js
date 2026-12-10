import { XMLParser } from 'fast-xml-parser'
import { extractValues, resolvePath } from '../json/handler.js'
import { isManifestHarmonizer } from '../../harmonizerUtils.js'

const parserOptions = {
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  // fast-xml-parser collapses single-occurrence tags into objects and
  // multi-occurrence tags into arrays. That matches the JSON engine's
  // auto-expand semantics in extractValues().
}

/**
 * Run one harmonizer schema over a parsed tree and build ONE blobject.
 */
const extractBlobject = (data, s) => {
  const output = {}
  const typedOutput = {}

  for (const key in s) {
    if (key === 'subject') {
      // Subject fields map to top-level blobject properties
      const subjectSchema = s[key]
      const sValues = extractValues(data, subjectSchema.s)
      output['@id'] = sValues[0] || 'source'

      for (const [prop, rules] of Object.entries(subjectSchema)) {
        if (prop === 's') continue
        const values = extractValues(data, rules)
        if (values.length > 0) {
          output[prop] = values.join(', ')
        }
      }
    } else {
      // Other keys (hashtag, link, bookmark, etc.) become octothorpes
      const values = extractValues(data, s[key].o || s[key])
      typedOutput[key] = values
    }
  }

  output.octothorpes = [
    ...(typedOutput.hashtag || []),
    ...Object.entries(typedOutput)
      .filter(([key, value]) => key !== 'hashtag' && value.length > 0)
      .flatMap(([key, items]) =>
        items.map(item => ({ type: key, uri: item }))
      )
  ]

  // Feed sources are implicitly opted in. Caller-context can still override
  // (e.g. a feed-approval flag), but a successfully-parsed feed from a
  // verified origin should not require per-item markers.
  output.indexPolicy = 'index'

  return output
}

/**
 * Harmonize XML content (RSS, Atom, generic XML) into a blobject.
 *
 * Parses the source with fast-xml-parser into a JSON-shaped tree, then runs the
 * JSON handler's dot-notation extraction engine over it. Async so a missing
 * schema surfaces as a rejected promise (the indexing pipeline awaits handlers).
 *
 * Manifest mode: when the harmonizer is a `manifestHarmonizer`, the tree is
 * parsed once, the elements at its `items` path are collected (one element ->
 * one item, missing -> none), and each is extracted with the schema of
 * `options.itemHarmonizer` (resolved by harmonizeSource). Each item subtree is
 * wrapped under the last segment of `items` (`rss.channel.item` -> `{ item }`)
 * so item schemas read `item.*`, exactly as they do on a bare `<item>` fragment.
 * Returns an ARRAY of blobjects; items with no resolvable @id are dropped.
 */
const harmonize = async (content, harmonizerSchema, options = {}) => {
  const manifest = isManifestHarmonizer(harmonizerSchema)
  const s = manifest
    ? options.itemHarmonizer?.schema
    : harmonizerSchema?.schema || harmonizerSchema
  if (manifest && !s) {
    throw new Error('XML handler: manifest harmonizer needs a resolved itemHarmonizer (harmonize through harmonizeSource)')
  }
  if (!s) throw new Error('XML handler requires a schema')

  const parser = new XMLParser(parserOptions)
  const data = parser.parse(typeof content === 'string' ? content : String(content))

  if (!manifest) return extractBlobject(data, s)

  const raw = resolvePath(data, harmonizerSchema.items)
  const items = raw == null ? [] : Array.isArray(raw) ? raw : [raw]
  const wrapKey = harmonizerSchema.items.split('.').pop()
  return items
    .map((item) => extractBlobject({ [wrapKey]: item }, s))
    .filter((blobject) => blobject['@id'] !== 'source')
}

export default {
  mode: 'xml',
  contentTypes: ['application/xml', 'text/xml', 'application/rss+xml', 'application/atom+xml'],
  // Reads options.itemHarmonizer for manifestHarmonizers (see harmonize above).
  // harmonizeSource refuses manifests on handlers without this flag.
  supportsManifests: true,
  meta: {
    name: 'XML Handler',
    description: 'Extracts metadata from XML using dot-notation paths over a fast-xml-parser tree',
  },
  harmonize,
}
