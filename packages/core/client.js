import { createSparqlClient } from './sparqlClient.js'
import { createApi } from './api.js'
import { createHarmonizerRegistry } from './harmonizers.js'
import { createIndexer, resolveSubtype } from './indexer.js'
import { createDeleter } from './deleter.js'
import { harmonizerId, userAgent } from './utils.js'
import { isManifestHarmonizer, resolveItemHarmonizer } from './harmonizerUtils.js'
import { createPublisherRegistry, resolveEnvelope, assertRequires } from './publishers.js'
import { QueryError } from './errors.js'
import { createHandlerRegistry, nullHandler } from './handlerRegistry.js'
import htmlHandler from './handlers/html/handler.js'
import jsonHandler from './handlers/json/handler.js'
import blobjectHandler from './handlers/blobject/handler.js'
import xmlHandler from './handlers/xml/handler.js'
import calendarHandler from './handlers/calendar/handler.js'
import markdownHandler from './handlers/markdown/handler.js'
import { publish } from './publish.js'
import { resolveProfile, normalizeRoutes } from './resolveProfile.js'
import { normalizeAccess } from './access.js'
import { mergeLinkTypes } from './linkTypes.js'

// Re-export individual modules for direct use
export { createSparqlClient } from './sparqlClient.js'
export { createRemoteClient } from './remoteClient.js'
export { createQueryBuilders, unavailableFilter, resolveDocumentRecordIri, documentRecordVar, buildDocumentRecordClauses, BUILTIN_NAMESPACES, mergeNamespaces, namespaceMap, OCTO_NAMESPACE, DOCUMENT_RECORD_PREDICATE_PATTERN } from './queryBuilders.js'
export { createApi } from './api.js'
export { WHAT_GROUPS, WHAT_VALUES, WHAT_GROUP_BY_VALUE, GET_PARAMS, MATCH_VALUES } from './apiGrammar.js'
export { buildMultiPass, capLimit, LIMIT_CAP } from './multipass.js'
export { BUILTIN_LINK_TYPES, OBJECT_TYPES, DECLARED_OBJECT_TYPES, mergeLinkTypes, findLinkType } from './linkTypes.js'
export { getBlobjectFromResponse, coerceDocumentRecordValue } from './blobject.js'
export { createHarmonizerRegistry, interpolateInstance, BUILTIN_HARMONIZERS } from './harmonizers.js'
export { parseUri, validateSameOrigin, getScheme, canonicalOrigin, originVariants, uriVariants } from './uri.js'
import { canonical as canonicalUrl } from './reifier.js'
export { canonical, applyParamGate, mintReifierIri, IRI_ILLEGAL } from './reifier.js'
export { verifyApprovedDomain, verifyWebOfTrust, verifiedOrigin, isExcluded, originBanned, banOrigin, unbanOrigin, approveOrigin, createVerifiedOrigin, mintSiteNum, siteNumMintQuery, originBySiteNum } from './origin.js'
export { SKOS_PREF_LABEL, termLabelTriples, backfillTermLabels, escapeSparqlLiteral } from './termLabels.js'
export { userAgent, parseBindings, deslash, termIri, termName, caseInsensitiveTermClause, getFuzzyTags, isSparqlSafe, getUnixDateFromString, parseDateStrings, cleanInputs, areUrlsFuzzy, isValidMultipass, parseMultipass, multipassToParams, extractWhatBy, getTitle, getUrl, formatDisplayDate, extractMultipassFromGif, injectMultipassIntoGif, getWebrings, countWebrings } from './utils.js'
export { rss } from './rssify.js'
export { arrayify } from './arrayify.js'
export { normalizeEnvelope } from './envelope.js'
export { createIndexer, freshPageState, resolveSubtype, isHarmonizerAllowed, checkIndexingRateLimit, checkIndexingPolicy, resolveIndexPolicy, parseRequestBody, isURL } from './indexer.js'
export { badgeVariant, determineBadgeUri } from './badge.js'
export { remoteHarmonizer, mergeSchemas, processValue, filterValues, validators, isManifestHarmonizer, resolveItemHarmonizer, MANIFEST_HARMONIZER } from './harmonizerUtils.js'
export { sanitizeHtml } from './sanitizeHtml.js'
export { createEnrichBlobjectTargets } from './blobject.js'
export { publish, resolve, validateResolver, loadResolver, resolveFrom, resolvePath, applyPostProcess, formatDate, encodeValue, extractTags } from './publish.js'
export { createPublisherRegistry, resolveEnvelope, assertRequires, BUILTIN_PUBLISHERS } from './publishers.js'
export { QueryError, isQueryError } from './errors.js'
export { createHandlerRegistry, nullHandler } from './handlerRegistry.js'
export { default as calendarHandler } from './handlers/calendar/handler.js'
export { createDeleter, diffPageState } from './deleter.js'
export { createProfile, PROFILE_DEFAULTS, OCTO_VOCABULARY_IRI } from './profile.js'
export { scaffoldProfile } from './scaffold.js'
export { resolveProfile, expandTermUri, absolutize, normalizeInstance, normalizeRoutes, DEFAULT_ROUTES } from './resolveProfile.js'
export { buildVocabulary, vocabularyToJsonLd, vocabularyToTurtle, RANGE_TO_RDFS, BUILTIN_CLASSES, BUILTIN_PROPERTIES } from './vocabulary.js'
export { discoverPublishers, discoverHandlers, discoverHarmonizers, validateHarmonizer, validatePublisher } from './discover.js'
export { ACCESS_DEFAULTS, REGISTRATION_MODES, normalizeAccess, originBlocked, originAllowed, termBlocked, termAllowed, termWritable, checkAccessGate, resolveEndorsers, subjectSchemeMode } from './access.js'

// Canonical envelope vocabulary (matches the publisher envelope work). The route
// and other callers may overlay these via pubDefs; everything else in pubDefs is
// a publisher `requires` input or a capability under pubDefs.utils.
// `feedDate` (not `date`) is the feed-level wrapper date, kept distinct from the
// per-record `date` that blobjects/items carry (which the resolver maps to item pubDate).
const CANONICAL_ENVELOPE_KEYS = ['title', 'link', 'description', 'feedDate']
const pickEnvelope = (bag = {}) =>
  Object.fromEntries(CANONICAL_ENVELOPE_KEYS.filter((k) => k in bag).map((k) => [k, bag[k]]))

export const createDefaultHandlerRegistry = ({ defaultHandler = 'html' } = {}) => {
  const registry = createHandlerRegistry()
  registry.register('html', htmlHandler)
  registry.register('json', jsonHandler)
  registry.register('xml', xmlHandler)
  registry.register('calendar', calendarHandler)
  registry.register('markdown', markdownHandler)
  registry.register('blobject', blobjectHandler)
  registry.markBuiltins()
  registry.register('null', nullHandler)
  registry.setDefault(defaultHandler)
  return registry
}

// Harmonization entry point: dispatch a source to the right handler and return a
// blobject. Defaults to the HTML handler; pass `options.mode` (e.g. 'json',
// 'blobject') or `options.contentType` to select another — mirroring the
// indexer's dispatch precedence (mode → content-type → default → null). A
// DECLARED mode with no registered handler throws; content-type/default
// fallback applies only when no mode was declared. Callers
// may supply their own `options.handlerRegistry`; otherwise a shared default
// registry (html/json/blobject/null, default 'html') is created lazily.
//
// Return shape: a single blobject, EXCEPT when the resolved harmonizer is a
// manifest (type 'manifestHarmonizer', e.g. 'rss-2'): then an ARRAY of
// blobjects, one per item, items with no resolvable @id dropped. The manifest's
// itemHarmonizer is resolved here by name through the same getHarmonizer and
// handed to the handler as options.itemHarmonizer.
let defaultHandlerRegistry
/**
 * @param {string|Object} content
 * @param {string|Object} harmonizer - Name/URL or a resolved definition
 * @param {Object} [options]
 * @returns {Promise<Object|Object[]>} A blobject, or an array of blobjects for a manifest harmonizer
 */
export const harmonizeSource = async (content, harmonizer, options = {}) => {
  const registry = options.handlerRegistry ?? (defaultHandlerRegistry ??= createDefaultHandlerRegistry())

  // Resolve a named/URL harmonizer to a schema object up front, so every handler
  // receives a resolved schema — the same thing the indexer's dispatch does on
  // the fetch-path. Without this, only the HTML handler self-resolves string ids;
  // json/xml would get the raw string. Falls back to a registry built from
  // options.instance when no getHarmonizer is injected.
  const getHarmonizer =
    options.getHarmonizer ?? createHarmonizerRegistry(options.instance ?? '').getHarmonizer
  const resolvedHarmonizer =
    typeof harmonizer === 'string'
      ? (await getHarmonizer(harmonizer).catch(() => null)) ?? harmonizer
      : harmonizer

  // Mode precedence mirrors dispatch: explicit option > the resolved
  // harmonizer's declared mode (e.g. the rss harmonizer declares mode 'xml').
  const declaredMode = options.mode ?? resolvedHarmonizer?.mode

  // A DECLARED mode with no registered handler is an error, not a silent
  // fallback to the default handler. Fallback (content-type, then default)
  // applies only when no mode was declared.
  let handler = declaredMode ? registry.getHandler(declaredMode) : null
  if (declaredMode && !handler) {
    const id = options.mode ? null : harmonizerId(harmonizer, resolvedHarmonizer)
    throw new Error(
      `No handler registered for mode "${declaredMode}"` +
        (id ? ` (declared by harmonizer "${id}")` : '')
    )
  }
  handler =
    handler ??
    (options.contentType ? registry.getHandlerForContentType(options.contentType) : null) ??
    registry.getDefault() ??
    registry.getHandler('null')

  if (isManifestHarmonizer(resolvedHarmonizer)) {
    // Only handlers that declare manifest capability read options.itemHarmonizer;
    // any other handler would extract from the manifest definition itself.
    if (!handler.supportsManifests) {
      throw new Error(`handler "${handler.mode ?? resolvedHarmonizer.mode}" does not support manifest harmonizers`)
    }
    const itemHarmonizer = await resolveItemHarmonizer(
      resolvedHarmonizer,
      getHarmonizer,
      harmonizerId(harmonizer, resolvedHarmonizer) ?? 'manifest'
    )
    return handler.harmonize(content, resolvedHarmonizer, { ...options, getHarmonizer, itemHarmonizer })
  }
  return handler.harmonize(content, resolvedHarmonizer, { ...options, getHarmonizer })
}

const normalizeSparqlConfig = (sparql) => {
  if (!sparql) return {}
  // If it already has 'endpoint', treat as explicit config
  if (sparql.endpoint) return sparql
  // Treat as env object — extract known keys
  return {
    endpoint: sparql.sparql_endpoint,
    user: sparql.sparql_user,
    password: sparql.sparql_password,
  }
}

/**
 * Normalize the client-level INDEXING MODE — what TRIGGERS indexing.
 *   'request' (default): index only when asked via /index
 *   'active':            this client crawls/re-indexes on its own schedule
 * A custom object is passed through untouched (escape hatch for stubs/experiments).
 *
 * These are the same two spellings as the profile's policies.indexing.mode, so
 * the profile -> core hop is the identity function (#217).
 *
 * Renamed from `indexPolicy` because that name collided with
 * `blobject.indexPolicy`, the per-page opt-in marker harmonizers extract from
 * markup — an unrelated thing that is NOT affected by this rename.
 *
 * Two former values are gone:
 *   'pull'       — audited dead in #217; no code path ever read mode: 'pull'.
 *   'registered' — that concept is the ACCESS GATE now
 *                  (policies.access.registration, see access.js). It is a
 *                  different axis: gate vs trigger. All six combinations of
 *                  the two are valid.
 *
 * @param {'request'|'active'|Object} [mode]
 * @returns {{mode: string}|Object}
 */
export const normalizeIndexingMode = (mode) => {
  if (!mode || mode === 'request') return { mode: 'request' }
  if (mode === 'active') return { mode: 'active' }
  if (typeof mode === 'object') return mode // custom/stubbed
  throw new Error(`Unknown indexingMode: ${mode} (expected 'request', 'active', or a custom object)`)
}

/**
 * Creates a fully configured OP client.
 * @param {Object} config
 * @param {string} config.instance - OP instance URL (with trailing slash)
 * @param {Object} config.sparql - Explicit sparql config ({ endpoint, user, password })
 *   or a flat env object ({ sparql_endpoint, sparql_user, sparql_password })
 * @param {'request'|'active'|Object} [config.indexingMode] - What TRIGGERS indexing:
 *   'request' (default) or 'active'. Orthogonal to config.access, which is the GATE.
 * @param {'soft'|'hard'} [config.deletionMode='soft'] - Default for deleteSource. Mirrors profile.policies.indexing.deletion.
 * @param {number} [config.cooldown=300] - Re-index cooldown in SECONDS, forwarded to the
 *   internal indexer's `recentlyIndexed` check. Applies under every indexing mode; 0 disables
 *   the wait so every request re-indexes. Mirrors profile.policies.indexing.cooldown.
 * @param {Array<{predicate: string, range: string}>} [config.documentRecordSchema] -
 *   The #216 documentRecord schema. Forwarded to the internal indexer for persistence and used as the
 *   default for `get()` reads (a per-call `documentRecordSchema` option still wins). Undefined by default,
 *   which is a no-op identical to prior behavior.
 * @param {{registration?:string, blocks?:{domains?:string[],terms?:string[]}, allows?:{domains?:string[],terms?:string[]}}} [config.access] -
 *   The #217 access block. `registration` is the gate an index request must pass
 *   ('registered' | 'open' | 'closed'); `blocks.domains`/`allows.domains` modify it.
 *   `blocks.terms` is a separate, mode-independent write-time filter. Orthogonal to
 *   `config.indexingMode`, which says what TRIGGERS indexing rather than what gate it passes.
 * @param {{name:string, endorse:Function}[]} [config.endorsers] - Endorsement sources
 *   available to this client, injected by the consumer. Each needs a string `name`
 *   (referenced by `policies.access.endorsement.sources`, which filters and orders
 *   them) and an `endorse` function. Stored only — nothing consumes them yet; the
 *   gate that does lands separately.
 * @param {Record<string,string>} [config.routes] - This adapter's mount table:
 *   { get, index, profile, ... } -> URL template, e.g. { get: '/get/{what}/{by}/{as}' }.
 *   Core cannot introspect an HTTP framework, so only the adapter knows where it
 *   served things; this is what turns the query grammar into advertisable URLs in
 *   `resolvedProfile().api.routes`. Passed in code, never authored in
 *   octothorpes.json. Defaults to DEFAULT_ROUTES (the SvelteKit relay's shape).
 * @param {Object} [config.profile] - A resolved profile (result of `getProfile()`). When supplied,
 *   `resolvedProfile()` projects it against what actually registered (publishers/handlers/harmonizers).
 * @param {'never'|string} [config.submissions='never'] - Blobject submission tier for
 *   `submitBlobject` / `indexBatch` blobjects. Mirrors profile.policies.access.submissions.
 * @param {number} [config.maxBatchSize=100] - Item cap for `indexBatch` (urls + blobjects).
 *   Mirrors profile.policies.indexing.maxBatchSize.
 * @returns {{ indexSource, indexRequest, indexBatch, submitBlobject, get, getfast, harmonize, batchHarmonize, harmonizer, sparql, api, resolvedProfile }}
 */
/**
 * Validate the injected endorsement sources. Construction-time and strict, unlike
 * the survivable handler/harmonizer registration loops below: an endorser is a
 * gate input, so a malformed or ambiguous one must not be quietly skipped into a
 * relay that then silently never admits anyone. Duplicate names are rejected for
 * the same reason — `endorsement.sources` addresses endorsers BY NAME, so two
 * endorsers sharing one name makes the profile's ordered list unreadable.
 *
 * @param {{name:string, endorse:Function}[]} [endorsers]
 * @returns {{name:string, endorse:Function}[]}
 */
const normalizeEndorsers = (endorsers) => {
  if (endorsers == null) return []
  if (!Array.isArray(endorsers)) {
    throw new Error('createClient({ endorsers }) must be an array of { name, endorse } objects')
  }
  const seen = new Set()
  return endorsers.map((endorser, i) => {
    if (!endorser || typeof endorser !== 'object' || typeof endorser.name !== 'string' || !endorser.name) {
      throw new Error(`createClient({ endorsers }): entry ${i} needs a non-empty string \`name\``)
    }
    if (typeof endorser.endorse !== 'function') {
      throw new Error(`createClient({ endorsers }): endorser "${endorser.name}" needs an \`endorse\` function`)
    }
    if (seen.has(endorser.name)) {
      throw new Error(
        `createClient({ endorsers }): duplicate endorser name "${endorser.name}" — policies.access.endorsement.sources addresses endorsers by name, so names must be unique`
      )
    }
    seen.add(endorser.name)
    return endorser
  })
}

/**
 * #293: harmonizer/profile coherence, checked once at client init.
 *
 * Link types and documentRecord predicates are DATA in the profile; the markup
 * that produces them lives in a harmonizer. They meet on a name and nothing
 * enforces that they meet at all. A declared link type no harmonizer writes is
 * a valid query that always returns nothing; a declared documentRecord
 * predicate no harmonizer extracts is never written. Both are silent today.
 *
 * This is a GENTLE check: it warns, never throws, one line per kind, and only
 * when there is something to say. It is advisory — a blobject POSTed directly
 * to /index can carry a documentRecord no harmonizer ever extracted, so an
 * unmatched predicate is a smell, not an error.
 *
 * Section keys of a harmonizer schema are its top-level keys other than:
 *   - `subject`        - subject metadata, not a relationship
 *   - `documentRecord` - the other axis, checked separately below
 *   - `hashtag`        - writes TERMS, not typed relationships
 *
 * @param {Object} args
 * @param {import('./linkTypes.js').LinkType[]} args.linkTypes - the MERGED table.
 * @param {Array<{predicate:string}>} [args.documentRecord] - api.documentRecord.
 * @param {Record<string,Object>} args.harmonizers - every REGISTERED harmonizer, by name.
 * @param {Set<string>} args.builtinHarmonizerNames - names core shipped.
 * @param {Function} args.warn
 * @returns {{uncapturedLinkTypes:Array, uncapturedDocumentRecord:string[], unqueriedSubtypes:Array, undeclaredDocumentRecord:Array}}
 */
export const checkCoherence = ({
  linkTypes = [],
  documentRecord = [],
  harmonizers = {},
  builtinHarmonizerNames = new Set(),
  warn = console.warn,
} = {}) => {
  const SKIP_SECTIONS = new Set(['subject', 'documentRecord', 'hashtag'])

  // Section keys whose subtype is core's business rather than a link type's.
  // `link` is the UNTYPED-link storage type (octo:Link) — `/get/.../linked` is
  // the untyped superset and carries no subtype filter, so nothing declares it.
  // `button` and `endorse` are the webring/endorsement paths, handled outside
  // the `by` table entirely. `hashtag` writes terms and is skipped above.
  const REVERSE_EXEMPT = new Set(['link', 'button', 'endorse', 'hashtag'])

  const sectionKeys = (harmonizer) =>
    Object.keys(harmonizer?.schema ?? {}).filter((k) => !SKIP_SECTIONS.has(k))

  const entries = Object.entries(harmonizers)

  // Every subtype ANY registered harmonizer can write, builtins included.
  const writtenSubtypes = new Set()
  for (const [, h] of entries) {
    for (const key of sectionKeys(h)) writtenSubtypes.add(resolveSubtype(key))
  }

  // Every documentRecord key ANY registered harmonizer extracts.
  const extractedDocumentRecord = new Set()
  for (const [, h] of entries) {
    for (const k of Object.keys(h?.schema?.documentRecord ?? {})) extractedDocumentRecord.add(k)
  }

  // (a) declared link types with no harmonizer section that writes their subtype.
  // Builtins are exempt: core's own `by` words are not an author's mistake.
  const uncapturedLinkTypes = linkTypes.filter(
    (lt) => lt.source === 'declared' && lt.subtype && !writtenSubtypes.has(resolveSubtype(lt.subtype))
  )
  if (uncapturedLinkTypes.length) {
    warn(
      `[profile] custom link types found (${uncapturedLinkTypes
        .map((lt) => `${lt.by} -> octo:${resolveSubtype(lt.subtype)}`)
        .join(', ')}); these must be captured by a custom harmonizer before OP will record them`
    )
  }

  // (b) declared documentRecord predicates no harmonizer extracts.
  const uncapturedDocumentRecord = (documentRecord ?? [])
    .map((d) => d?.predicate)
    .filter((p) => typeof p === 'string' && !extractedDocumentRecord.has(p))
  if (uncapturedDocumentRecord.length) {
    warn(
      `[profile] custom documentRecord predicates found (${uncapturedDocumentRecord.join(', ')}); these must be extracted by a custom harmonizer before OP will record them`
    )
  }

  // Reverse directions are scoped to SITE harmonizers. A builtin writing a
  // subtype or documentRecord key the local profile does not declare is core's
  // own shape, not a local misconfiguration — warning about it on every boot is
  // exactly the noise this check exists to avoid.
  const declaredSubtypes = new Set(
    linkTypes.filter((lt) => lt.subtype).map((lt) => resolveSubtype(lt.subtype))
  )
  const declaredDocumentRecord = new Set((documentRecord ?? []).map((d) => d?.predicate))
  const siteEntries = entries.filter(([name]) => !builtinHarmonizerNames.has(name))

  const unqueriedSubtypes = []
  const undeclaredDocumentRecord = []

  for (const [name, h] of siteEntries) {
    // (a') writes a subtype no link type queries.
    const orphanSubtypes = sectionKeys(h)
      .filter((k) => !REVERSE_EXEMPT.has(k))
      .map((k) => resolveSubtype(k))
      .filter((st) => !declaredSubtypes.has(st))
    for (const subtype of [...new Set(orphanSubtypes)]) {
      unqueriedSubtypes.push({ harmonizer: name, subtype })
      warn(
        `[profile] harmonizer "${name}" writes relationship subtype octo:${subtype} that no link type queries; declare it in api.linkTypes to make it reachable`
      )
    }

    // (b') extracts documentRecord keys the profile never declared, so the
    // indexer drops them at write time.
    const orphanKeys = Object.keys(h?.schema?.documentRecord ?? {}).filter(
      (k) => !declaredDocumentRecord.has(k)
    )
    if (orphanKeys.length) {
      undeclaredDocumentRecord.push({ harmonizer: name, keys: orphanKeys })
      warn(
        `[profile] harmonizer "${name}" extracts documentRecord keys (${orphanKeys.join(', ')}) not declared in api.documentRecord; they are dropped at write time`
      )
    }
  }

  return {
    uncapturedLinkTypes,
    uncapturedDocumentRecord,
    unqueriedSubtypes,
    undeclaredDocumentRecord,
  }
}

export const createClient = (config) => {
  const sparqlConfig = normalizeSparqlConfig(config.sparql)
  const sparql = createSparqlClient(sparqlConfig)
  const registry = createHarmonizerRegistry(config.instance, { warn: config.warn ?? console.warn })
  const policy = normalizeIndexingMode(config.indexingMode)
  // #217: the access gate is orthogonal to indexingMode. `access` says what gate
  // an index request must pass; `indexingMode` says what triggers indexing.
  const access = normalizeAccess(config.access)
  const endorsers = normalizeEndorsers(config.endorsers)

  // Builtins (html/json/xml/blobject, frozen) + null + default come from the
  // shared builder, so there is one place to register a new core format.
  // Consumer-supplied handlers layer on top as non-builtins.
  const handlerRegistry = createDefaultHandlerRegistry({ defaultHandler: config.defaultHandler })

  // #217 wave 5: bulk registration is survivable, mirroring the publishers
  // loop below — a site handler declaring a builtin mode (html/json/xml/...)
  // must not crash createClient at construction time. warn and skip it so
  // every other handler still registers.
  if (config.handlers) {
    for (const [mode, handler] of Object.entries(config.handlers)) {
      try {
        handlerRegistry.register(mode, handler)
      } catch (e) {
        const warn = config.warn ?? console.warn
        warn(`[handlers] "${mode}" failed to register and was skipped: ${e.message}`)
      }
    }
  }

  // #217 wave 5: bulk registration is survivable, mirroring config.handlers
  // above. A site harmonizer with a builtin's name REPLACES the builtin (#296;
  // the registry warns once); any other failure must not crash createClient at
  // construction time. warn and skip it.
  if (config.harmonizers) {
    for (const [name, harmonizer] of Object.entries(config.harmonizers)) {
      try {
        registry.register(name, harmonizer)
      } catch (e) {
        const warn = config.warn ?? console.warn
        warn(`[harmonizers] "${name}" failed to register and was skipped: ${e.message}`)
      }
    }
  }

  // Convenience harmonizer bound to THIS client's registry, so the configured
  // default handler and any custom config.handlers are honored on the
  // content-path (client.harmonize and indexSource({ content })) — the same
  // registry the indexer uses on the fetch-path. Callers may still override
  // via options.handlerRegistry / options.getHarmonizer.
  // Returns an array of blobjects when harmonizerName resolves to a manifest
  // harmonizer (see harmonizeSource); a single blobject otherwise.
  const harmonize = async (html, harmonizerName, options = {}) => {
    return harmonizeSource(html, harmonizerName, {
      ...options,
      handlerRegistry: options.handlerRegistry ?? handlerRegistry,
      getHarmonizer: options.getHarmonizer ?? registry.getHarmonizer,
    })
  }

  const indexer = createIndexer({
    insert: sparql.insert,
    query: sparql.query,
    queryBoolean: sparql.queryBoolean,
    queryArray: sparql.queryArray,
    instance: config.instance,
    handlerRegistry,
    getHarmonizer: registry.getHarmonizer,
    documentRecordSchema: config.documentRecordSchema,
    access,
    cooldown: config.cooldown ?? 300,
    deletionMode: config.deletionMode,
    // #217 stage 4: the gate consumes these only where
    // access.endorsement.sources names them.
    endorsers,
    // #359: the indexer's DEFAULT policy mode, read by indexRequest (the
    // relay's /index path). indexSource and batchHarmonize always pass
    // policyMode per call, so this changes nothing for them.
    indexingMode: policy,
    // #359: relay-only gates, consumed by submitBlobject and indexBatch.
    // Unset = submissions 'never', cap DEFAULT_MAX_BATCH_SIZE.
    submissions: config.submissions,
    maxBatchSize: config.maxBatchSize,
  })

  // #217: the `by` axis is a table, not a switch. Merge the profile's declared
  // link types over the builtins ONCE at init — a collision with a builtin is a
  // load-time error here, not a surprise at query time.
  const linkTypes = mergeLinkTypes(config.profile?.api?.linkTypes ?? config.linkTypes)

  // #293: gentle coherence check, once, after harmonizer discovery and the
  // link-type merge. Advisory only — see checkCoherence. Internal: exposed on
  // the client object, never in the resolved profile (#325).
  const coherence = checkCoherence({
    linkTypes,
    documentRecord: config.profile?.api?.documentRecord ?? config.documentRecordSchema,
    harmonizers: registry.list(),
    // #296 follow-up ruling: ask the registry AFTER config.harmonizers
    // registered. A site file that replaced a builtin by name now carries
    // source 'declared', so #293's reverse checks treat it as a site
    // harmonizer — a replacement's dropped sections warn like any site file.
    builtinHarmonizerNames: new Set(
      registry
        .listHarmonizerEntries()
        .filter((e) => e.source === 'builtin')
        .map((e) => e.name)
    ),
    warn: config.warn ?? console.warn,
  })

  // The adapter's mount table. Validated at construction time (strict, like
  // endorsers) because a bad template is a lie told to every consumer that
  // reads this client's profile, not a locally-recoverable registration miss.
  const routes = normalizeRoutes(config.routes)

  const api = createApi({
    instance: config.instance,
    linkTypes,
    queryArray: sparql.queryArray,
    queryBoolean: sparql.queryBoolean,
    insert: sparql.insert,
    query: sparql.query,
  })

  const indexSource = async (uri, options = {}) => {
    const { origin, content, harmonizer = 'default', policyCheck, reconcile, documentRecordSchema } = options

    let requestingOrigin = origin ?? null
    if (policy.mode === 'active' && !policyCheck) {
      requestingOrigin = new URL(uri).origin
    }

    const handlerConfig = {
      instance: config.instance,
      queryBoolean: sparql.queryBoolean,
      verifyOrigin: policy.mode === 'active'
        ? async () => true
        : undefined,
      policyMode: policy.mode,
      policyCheck,
      ...(reconcile !== undefined ? { reconcile } : {}),
      ...(documentRecordSchema ? { documentRecordSchema } : {}),
    }

    if (content !== undefined) {
      const blobject = await harmonize(content, harmonizer)
      if (Array.isArray(blobject)) throw new Error('indexSource: manifest harmonizers are not yet supported for indexing')
      if (blobject['@id'] === 'source') blobject['@id'] = uri
      await indexer.ingestBlobject(blobject, { instance: config.instance, reconcile, documentRecordSchema })
      return { uri, indexed_at: Date.now() }
    }

    await indexer.handler(uri, harmonizer, requestingOrigin, handlerConfig)
    return { uri, indexed_at: Date.now() }
  }

  // Fetch-only: no policy, rate-limit, or store reads. Mirrors the
  // orchestra-pit debug route. Returns an array of blobjects for a manifest
  // harmonizer (each already carries its own item @id).
  const fetchAndHarmonize = async (url, harmonizerName) => {
    const response = await fetch(url, { headers: { 'User-Agent': userAgent({ instance: config.instance }) } })
    if (!response.ok) throw new Error(`Fetch failed (HTTP ${response.status}).`)
    const content = await response.text()
    const contentType = response.headers.get('content-type') || 'text/html'
    const blobject = await harmonize(content, harmonizerName, { contentType, instance: config.instance, url })
    if (!blobject) throw new Error('Harmonization failed — harmonizer returned no data.')
    if (Array.isArray(blobject)) return blobject
    if (blobject['@id'] === 'source') blobject['@id'] = url
    return blobject
  }

  /**
   * items: url strings, { url, harmonizer? }, or { blobject } (skips fetch+harmonize).
   * mode 'return-only' (default) never touches the store; 'write' delegates to
   * indexer.indexBatchTrusted (the shared #180 batch engine): URLs through the
   * full handler gates, one rate charge per origin per batch, supplied
   * blobjects through ingestBlobject, matching indexSource's content path.
   * Sequential on purpose: be gentle on remote hosts. Never throws per item.
   *
   * Manifest harmonizers (e.g. 'rss-2'): in return-only mode a url item expands
   * IN PLACE into one `{ url: blobject['@id'], status: 'ok', blobject }` row per
   * harmonized item (a manifest yielding no items leaves one 'warning' row for
   * the source url). In write mode a manifest item gets a per-item 'error' row
   * and is never handed to the write engine.
   */
  const batchHarmonize = async (items = [], opts = {}) => {
    const { harmonizer: listHarmonizer = 'default', mode = 'return-only', reconcile, documentRecordSchema, origin, policyCheck } = opts
    if (mode !== 'write' && mode !== 'return-only') throw new Error(`batchHarmonize: unsupported mode "${mode}"`)
    if (mode === 'write') {
      // Manifest write-through is not built yet: answer those items with a
      // per-item error and send only the rest to the engine, stitched back in order.
      const resolveItemHarmonizerDef = async (name) =>
        typeof name === 'string' ? await registry.getHarmonizer(name).catch(() => null) : name
      const manifestAt = new Set()
      for (const [i, raw] of items.entries()) {
        const item = typeof raw === 'string' ? { url: raw } : (raw ?? {})
        if (item.blobject) continue
        if (isManifestHarmonizer(await resolveItemHarmonizerDef(item.harmonizer ?? listHarmonizer))) manifestAt.add(i)
      }
      const engineItems = manifestAt.size ? items.filter((_, i) => !manifestAt.has(i)) : items
      // One batch engine (#180): delegate to the indexer's shared loop so
      // rate charging and status mapping cannot drift from /index/batch.
      const handlerConfig = {
        instance: config.instance,
        queryBoolean: sparql.queryBoolean,
        verifyOrigin: policy.mode === 'active' ? async () => true : undefined,
        policyMode: policy.mode,
        policyCheck,
        ...(reconcile !== undefined ? { reconcile } : {}),
        ...(documentRecordSchema ? { documentRecordSchema } : {}),
      }
      const raw = engineItems.length
        ? await indexer.indexBatchTrusted(engineItems, {
          harmonizer: listHarmonizer, requestingOrigin: origin ?? null, reconcile, documentRecordSchema,
        }, handlerConfig)
        : []
      // Engine statuses -> batchHarmonize contract: indexed -> 'indexed',
      // deleted -> 'warning' (page gone; not indexed, not an error),
      // warning (cooldown / rate) -> 'warning', error -> 'error'.
      const mapped = raw.map((r, i) => {
        const item = typeof engineItems[i] === 'string' ? { url: engineItems[i] } : (engineItems[i] ?? {})
        if (r.status === 'indexed') return { url: r.url, status: 'indexed', ...(item.blobject ? { blobject: item.blobject } : {}) }
        if (r.status === 'deleted') return { url: r.url, status: 'warning', error: `Page was unavailable (${r.mode}).` }
        return { url: r.url, status: r.status, error: r.error }
      })
      if (!manifestAt.size) return mapped
      let next = 0
      return items.map((raw, i) => {
        if (!manifestAt.has(i)) return mapped[next++]
        const url = typeof raw === 'string' ? raw : raw?.url
        return { url, status: 'error', error: 'Manifest harmonizer write-through is not yet supported; use return-only mode.' }
      })
    }
    const results = []
    for (const raw of items) {
      const item = typeof raw === 'string' ? { url: raw } : (raw ?? {})
      const url = item.url ?? item.blobject?.['@id']
      try {
        if (item.blobject) {
          results.push({ url, status: 'ok', blobject: item.blobject })
          continue
        }
        if (typeof item.url !== 'string') throw new Error('item needs a url or a blobject')
        const harmonized = await fetchAndHarmonize(item.url, item.harmonizer ?? listHarmonizer)
        if (!Array.isArray(harmonized)) {
          results.push({ url, status: 'ok', blobject: harmonized })
          continue
        }
        // Manifest harmonizer: expand in place, one row per item.
        if (!harmonized.length) {
          results.push({ url, status: 'warning', error: 'Manifest harmonizer found no items with a resolvable URL.' })
          continue
        }
        for (const blobject of harmonized) results.push({ url: blobject['@id'], status: 'ok', blobject })
      } catch (e) {
        results.push({ url, status: e?.isWarning ? 'warning' : 'error', error: e?.message ?? String(e) })
      }
    }
    return results
  }

  const publisherRegistry = createPublisherRegistry({ warn: config.warn ?? console.warn })

  // #217 wave 3: bulk registration is survivable. register() stays strict for
  // direct programmatic use, but a single bad entry here (a builtin name
  // collision, a malformed module) must not take down the whole client — warn
  // and skip it so every other publisher still registers.
  if (config.publishers) {
    for (const [name, publisher] of Object.entries(config.publishers)) {
      try {
        publisherRegistry.register(name, publisher)
      } catch (e) {
        const warn = config.warn ?? console.warn
        warn(`[publishers] "${name}" failed to register and was skipped: ${e.message}`)
      }
    }
  }

  // #217: the resolved profile is computed once at init from what actually
  // registered, then handed back by a pure getter. Publishing it is the client
  // owner's choice — mounting at /profile is convention, not requirement.
  const resolved = config.profile
    ? resolveProfile({
        profile: config.profile,
        publisherNames: publisherRegistry.listPublishers(),
        publisherEntries: publisherRegistry.listPublisherEntries?.() ?? [],
        handlerNames: handlerRegistry.listHandlers(),
        harmonizerNames: registry.listHarmonizerEntries?.() ?? registry.listHarmonizers?.() ?? [],
        linkTypes,
        routes,
      })
    : null

  const resolvedProfile = () => {
    if (!resolved) {
      throw new Error('resolvedProfile() requires createClient({ profile }) — no profile was supplied')
    }
    return resolved
  }

  const get = async ({ what, by, as: asFormat, debug: debugFlag, pubDefs = {}, ...rest } = {}) => {
    // Client-level config.documentRecordSchema is the default for reads;
    // an explicit per-call value (already in `rest`) wins.
    const options = {
      ...rest,
      documentRecordSchema: rest.documentRecordSchema ?? config.documentRecordSchema,
    }

    if (asFormat === 'debug' || asFormat === 'multipass') {
      return api.get(what, by, { ...options, as: asFormat })
    }

    const publisher = asFormat ? publisherRegistry.getPublisher(asFormat) : null

    // An `as` that names no registered publisher is a caller error, not a cue to
    // fall back to the plain envelope — silently ignoring it made a typo'd feed
    // URL look like a working (JSON) endpoint. `as` absent is still the envelope.
    if (asFormat && !publisher) {
      throw new QueryError(`unknown publisher: ${asFormat}`, { status: 404 })
    }

    const raw = await api.get(what, by, options)

    if (!publisher) {
      return { results: raw.results }
    }

    assertRequires(publisher, pubDefs)
    const items = publish(raw.results || [], publisher.resolver)
    // Canonical keys supplied by the caller in pubDefs (e.g. the route's link)
    // win over the query-derived defaults below — pickEnvelope is spread last.
    const envelope = resolveEnvelope(publisher, {
      title: raw.multiPass?.meta?.title,
      description: raw.multiPass?.meta?.description,
      feedDate: new Date().toUTCString(),
      ...pickEnvelope(pubDefs),
    })
    const rendered = await publisher.render(items, envelope, pubDefs)

    // Programmatic-only debug bundle (op.get({ debug: true })); the HTTP route
    // never sets this — it reaches debug output via the `/debug` path segment → api.get.
    if (debugFlag) {
      return {
        output: rendered,
        contentType: publisher.contentType,
        publisher: asFormat,
        multiPass: raw.multiPass,
        query: raw.query,
        results: raw.results,
      }
    }

    return rendered
  }

  const deleter = createDeleter({
    query: sparql.query,
    queryBoolean: sparql.queryBoolean,
    queryArray: sparql.queryArray,
    instance: config.instance,
    deletableTargets: config.deletableTargets,
  })

  return {
    indexSource,
    // #359: the HTTP relay's request-path entry points. Unlike indexSource
    // and batchHarmonize (owner-trusted, programmatic), these enforce the
    // request gates: same-origin, registration/access, rate limit, cooldown,
    // and for blobjects the submissions tier with anchor-token auth.
    // indexRequest(uri, harmonizer, requestingOrigin, handlerConfig) is the
    // gate-enforcing single index (the indexer's handler()).
    indexRequest: indexer.handler,
    // indexBatch({ urls, blobjects, harmonizer, reconcile, anchor, token,
    // requestingOrigin }, handlerConfig): config.maxBatchSize cap, then urls
    // through indexRequest's gates and blobjects through submitBlobject.
    indexBatch: indexer.indexBatch,
    // submitBlobject(blobject, { anchor, token }): the no-auth submission tier,
    // gated by config.submissions.
    submitBlobject: indexer.submitBlobject,
    deleter,
    /**
     * Delete a source page. `mode` defaults to config.deletionMode ('soft' if unset):
     * 'soft' marks the page octo:unavailable (data kept), 'hard' reduces it to a link target.
     * @param {string} url
     * @param {{mode?: 'soft'|'hard'}} [opts]
     * @returns {Promise<{mode: 'soft'|'hard', target: string}>} target is the canonical page URL
     */
    deleteSource: async (url, { mode = config.deletionMode ?? 'soft' } = {}) => {
      if (mode !== 'soft' && mode !== 'hard') throw new Error(`deleteSource: unsupported mode "${mode}"`)
      await (mode === 'soft' ? deleter.softDeletePage(url) : deleter.hardDeletePage(url))
      return { mode, target: canonicalUrl(url) }
    },
    get,
    getfast: api.fast,
    harmonize,
    batchHarmonize,
    publish: async (data, publisherOrName, pubDefs = {}) => {
      const pub = typeof publisherOrName === 'string'
        ? publisherRegistry.getPublisher(publisherOrName)
        : publisherOrName
      if (!pub) throw new Error(`Unknown publisher: ${publisherOrName}`)
      assertRequires(pub, pubDefs)
      const items = publish(data, pub.resolver)
      // Default feedDate to now (same as client.get); an explicit pubDefs.feedDate
      // still wins since pickEnvelope is spread last. There is no MultiPass here —
      // a programmatic caller supplies title/description/link via pubDefs.
      const envelope = resolveEnvelope(pub, {
        feedDate: new Date().toUTCString(),
        ...pickEnvelope(pubDefs),
      })
      return await pub.render(items, envelope, pubDefs)
    },
    // Whole-set by default: one render over the array, as client.publish.
    // perItem renders each blobject alone so one bad record is isolated.
    batchPublish: async (blobjects = [], publisherOrName, opts = {}) => {
      const { perItem = false, ...pubDefs } = opts
      const pub = typeof publisherOrName === 'string'
        ? publisherRegistry.getPublisher(publisherOrName)
        : publisherOrName
      if (!pub) throw new Error(`Unknown publisher: ${publisherOrName}`)
      assertRequires(pub, pubDefs)
      const envelope = resolveEnvelope(pub, { feedDate: new Date().toUTCString(), ...pickEnvelope(pubDefs) })
      if (!perItem) {
        const output = await pub.render(publish(blobjects, pub.resolver), envelope, pubDefs)
        return { status: 'ok', output, contentType: pub.contentType, count: blobjects.length }
      }
      const results = []
      for (const b of blobjects) {
        try {
          const output = await pub.render(publish([b], pub.resolver), envelope, pubDefs)
          results.push({ url: b?.['@id'], status: 'ok', output })
        } catch (e) {
          results.push({ url: b?.['@id'], status: 'error', error: e?.message ?? String(e) })
        }
      }
      return { status: 'ok', results, contentType: pub.contentType }
    },
    prepare: (data, publisherName) => {
      const pub = typeof publisherName === 'string'
        ? publisherRegistry.getPublisher(publisherName)
        : publisherName
      if (!pub) throw new Error(`Unknown publisher: ${publisherName}`)

      const name = typeof publisherName === 'string' ? publisherName : pub.meta?.name ?? 'custom'
      const normalized = Array.isArray(data) ? data : (data.results || [])
      const items = publish(normalized, pub.resolver)
      const records = pub.render(items, pub.meta)
      return {
        records,
        meta: pub.meta ?? {},
        contentType: pub.contentType,
        publisher: name,
      }
    },
    harmonizer: registry,
    handler: handlerRegistry,
    // Stored, not consumed: the endorsement gate stage lands separately.
    endorsers,
    publisher: publisherRegistry,
    sparql,
    api,
    resolvedProfile,
    // #325: the #293 coherence report is INTERNAL — operator-debugging output
    // about this relay's own misconfiguration, deliberately not projected into
    // the public profile. Boot warnings already fired; this is the reader.
    coherence,
  }
}
