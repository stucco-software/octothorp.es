// packages/core/indexer.js
//
// Framework-agnostic indexing pipeline.
// All SPARQL functions are injected. Content parsing is
// delegated to handlers resolved from the injected handlerRegistry.

import { createDeleter, aliasClaimRecordIri } from './deleter.js'
import { deslash, harmonizerId, termIri, termName, userAgent } from './utils.js'
import { normalizeAccess, checkAccessGate, termWritable, subjectSchemeMode } from './access.js'
import { resolveDocumentRecordIri, annotatedRelationshipStatement, RELATIONSHIP_PREDICATE, unavailableFilter } from './queryBuilders.js'
import { termLabelTriples } from './termLabels.js'
import { parseUri, validateSameOrigin, canonicalOrigin, getScheme } from './uri.js'
import { verifiedOrigin, isExcluded, mintSiteNum } from './origin.js'
import { verifyAnchorSubmission } from './anchorAuth.js'
import { scopeIri } from './scopedIri.js'
import { CLASS, typeRef, classIri, SUBTYPE_ALIASES, OCTO_NS } from './vocabulary.js'
import { canonical, mintReifierIri } from './reifier.js'
import normalizeUrl from 'normalize-url'
import { isManifestHarmonizer } from './harmonizerUtils.js'

////////// module-level constants (not instance-dependent) //////////

// XML Schema datatype namespace for typed documentRecord literals (full IRIs;
// SPARQL updates here carry no xsd: prefix).
const XSD = 'http://www.w3.org/2001/XMLSchema#'

const harmonizerWhitelist = [
  'octothorp.es',
  'localhost',
  'next.octothorp.es'
]

// Shared across indexers so one anchor has one cache entry (keys are lowercase).
const anchorAuthCache = new Map()
// Bare lowercase host[:port]; anything else could break out of a SPARQL IRI.
// Requires a dotted public-style name: no IP literals, no single-label hosts
// (localhost), no port, so a submission cannot aim the relay's fetch inward.
const ANCHOR_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/

const indexingRateLimitMap = new Map()
const MAX_INDEXING_REQUESTS = 10
const INDEXING_RATE_LIMIT_WINDOW = 60 * 1000
// #180: default cap on items (urls + blobjects) per indexBatch call; the relay
// sets it from policies.indexing.maxBatchSize.
export const DEFAULT_MAX_BATCH_SIZE = 100

// A refusal that is "not now" rather than "no": rate limit or cooldown. Message
// unchanged, so the single /index route still maps it to 429; indexBatch reads
// the flag to report the item as skipped instead of failed.
const skippable = (message) => {
  const e = new Error(message)
  e.skippable = true
  return e
}

const subtypeMap = SUBTYPE_ALIASES

const SAFE_SUBTYPE = /^[A-Za-z][A-Za-z0-9_-]*$/
export const resolveSubtype = (type) => {
  const out = typeof type === 'string' ? (subtypeMap[type] || (type.charAt(0).toUpperCase() + type.slice(1))) : null
  // The result lands inside `rdf:type <octo:${subtype}>`; anything that is not a plain class name is an injection vector.
  if (!out || !SAFE_SUBTYPE.test(out)) throw new Error('Invalid relationship type.')
  return out
}
// Relationship types a no-auth submission may use (built-ins only).
const SUBMISSION_TYPES = new Set([...Object.keys(subtypeMap), 'link', 'Link', 'backlink', 'Backlink'])

////////// stateless exports (no deps, safe to export directly) //////////

// The fresh side of the #322 diff, in readPageState's dialect: what the
// write path stores for these octothorpes. A Link may have been promoted,
// so it also vouches for a Backlink carrying the same terms. Pure; exported
// for scripts/cleanup-sweep.js (#364), which diffs without re-indexing.
export const freshPageState = (octothorpes) => {
  const terms = new Set()
  const mentions = new Map()
  for (const o of octothorpes) {
    if (typeof o === 'string') { terms.add(o); continue }
    if (!o?.uri) continue
    if (o.type === 'hashtag') { terms.add(deslash(o.uri)); continue }
    if (o.type === 'endorse') continue
    let obj
    try { obj = canonical(deslash(o.uri)) } catch { continue }
    const entry = mentions.get(obj) ?? { subtypes: new Set(), terms: new Set(), reifiers: new Map() }
    const subtype = resolveSubtype(o.type)
    for (const t of subtype === 'Link' ? ['Link', 'Backlink'] : [subtype]) {
      entry.subtypes.add(t)
      if (!entry.reifiers.has(t)) entry.reifiers.set(t, new Set())
      for (const x of o.terms || []) { entry.reifiers.get(t).add(x); entry.terms.add(x) }
    }
    mentions.set(obj, entry)
  }
  return { terms, mentions }
}

export const isHarmonizerAllowed = (harmonizerUrl, requestingOrigin, { instance }) => {
  if (!harmonizerUrl.startsWith('http')) {
    return true
  }

  try {
    const harmonizerParsed = new URL(harmonizerUrl)
    const requestingParsed = new URL(requestingOrigin)
    const instanceParsed = new URL(instance)

    if (harmonizerParsed.origin === instanceParsed.origin) {
      return true
    }

    if (harmonizerParsed.origin === requestingParsed.origin) {
      console.log(`Allowing same-origin harmonizer: ${harmonizerParsed.origin}`)
      return true
    }

    const isAllowed = harmonizerWhitelist.some(domain =>
      harmonizerParsed.hostname === domain || harmonizerParsed.hostname.endsWith(`.${domain}`)
    )

    if (!isAllowed) {
      console.warn(`Harmonizer domain ${harmonizerParsed.hostname} not allowed for origin ${requestingOrigin}`)
    }

    return isAllowed
  } catch (e) {
    console.error('Error validating harmonizer URL:', e.message)
    return false
  }
}

export const checkIndexingRateLimit = (origin) => {
  const now = Date.now()
  // Bucket by canonical origin (#275) so www.foo.com and foo.com share one
  // quota rather than getting a separate allowance each.
  let key
  try {
    key = canonicalOrigin(origin)
  } catch (e) {
    key = origin
  }
  const limit = indexingRateLimitMap.get(key)

  if (!limit || now > limit.resetTime) {
    indexingRateLimitMap.set(key, {
      count: 1,
      resetTime: now + INDEXING_RATE_LIMIT_WINDOW
    })
    return true
  }

  if (limit.count >= MAX_INDEXING_REQUESTS) {
    console.warn(`Indexing rate limit exceeded for origin: ${origin}`)
    return false
  }

  limit.count++
  return true
}

export const parseRequestBody = async (request) => {
  const contentType = request.headers.get('content-type') || ''

  if (contentType.includes('application/json')) {
    return await request.json()
  } else {
    const formData = await request.formData()
    return {
      uri: formData.get('uri'),
      harmonizer: formData.get('harmonizer')
    }
  }
}

export const isURL = (term) => {
  try {
    new URL(term)
    return true
  } catch (e) {
    return false
  }
}

/**
 * Recognise a fetch that did not return the page we asked for.
 *
 * An anti-bot interstitial is valid HTML with a title and no Octothorpes
 * markup, so it harmonizes into a perfectly well-formed blobject with no
 * opt-in signals. Without this check the caller cannot tell "the origin
 * refused to show us the page" from "the page never opted in", and reports
 * the second — which sends whoever is debugging it to look at markup that is
 * in fact present and correct.
 *
 * Only fires on an EXPLICIT failure signal. A response object with no `ok`
 * and no numeric `status` is left alone, so partial test doubles and any
 * non-standard fetch implementation keep working.
 *
 * @param {Response} response
 * @param {string} content - the already-read body
 * @returns {string|null} a message to throw, or null if the response looks real
 */
export const detectBlockedFetch = (response, content = '', ua = userAgent()) => {
  const status = typeof response?.status === 'number' ? response.status : null
  const explicitlyFailed = response?.ok === false || (status !== null && status >= 400)

  if (explicitlyFailed) {
    const code = status === null ? 'an error' : `HTTP ${status}`
    return `Could not read the page: the origin returned ${code}. ` +
      `Indexing fetches the page server-side, so the origin may be blocking automated requests.`
  }

  // A challenge can also arrive with a 200. Match on markers that do not occur
  // in ordinary pages — Cloudflare's own mitigation header, and the challenge
  // script path it injects — rather than on wording, which would catch any
  // page that happens to discuss bot challenges.
  // Match the mitigation ACTION, not merely a present header: a partial test
  // double whose get() returns the same string for every header must not be
  // mistaken for a challenge.
  const mitigated = response?.headers?.get?.('cf-mitigated')
  const isMitigated = typeof mitigated === 'string' && /challenge/i.test(mitigated)
  const hasChallengeMarker =
    content.includes('/cdn-cgi/challenge-platform') ||
    content.includes('cf-browser-verification') ||
    content.includes('__cf_chl')

  if (isMitigated || hasChallengeMarker) {
    return `Could not read the page: the origin served an anti-bot challenge instead of the page. ` +
      `Allow this relay's requests (User-Agent: ${ua}) at the origin to index it.`
  }

  return null
}

/**
 * Resolve whether a source is opted in to indexing.
 * Precedence: caller-context overrides (Client policy mode, feed approval) >
 * per-blobject markers (indexPolicy, octothorpes).
 *
 * @param {Object} args
 * @param {Object} [args.blobject] - The harmonized blobject (may be null if caller short-circuits).
 * @param {Object} [args.callerContext] - { policyMode, policyCheck, feedApproved }
 * @returns {{ optedIn: boolean, harmonizer: string|null, refused: string|null }}
 */
const REFUSING_ROBOTS_TOKENS = new Set(['noindex', 'nofollow', 'none'])

export const resolveIndexPolicy = ({ blobject, callerContext = {} } = {}) => {
  const b = blobject || {}

  // A crawler-initiated request: this relay went looking for the page, rather
  // than the page's owner asking for it. Both the robots refusal and the
  // active-mode opt-in override key off it.
  const crawlerInitiated = callerContext.policyMode === 'active' && !callerContext.policyCheck

  // 1. The page's own refusal, evaluated before anything else.
  // Robots directives only bind CRAWLER-initiated requests — the active policy
  // mode without a policy check. An owner-initiated request (a site asking this
  // relay to index its own page) is not crawling, so its robots meta, which
  // addresses search engines, is ignored entirely.
  if (crawlerInitiated) {
    const metas = Array.isArray(b.robots) ? b.robots : (typeof b.robots === 'string' ? [b.robots] : [])
    for (const meta of metas) {
      if (typeof meta !== 'string') continue
      const tokens = meta.split(/[\s,]+/).map(t => t.trim().toLowerCase()).filter(Boolean)
      const hit = tokens.find(t => REFUSING_ROBOTS_TOKENS.has(t))
      if (hit) {
        return { optedIn: false, harmonizer: null, refused: `robots ${hit}` }
      }
    }
  }

  // 2. The explicit opt-out, ahead of every caller-context override.
  // An automatic opt-in (crawling under active mode, feed approval) fills in a
  // MISSING opt-in; it never overrides an explicit opt-out. Not a refusal —
  // the page is simply not opted in.
  if (b.indexPolicy === 'no-index') return { optedIn: false, harmonizer: null, refused: null }

  // 3. Caller-context overrides
  if (crawlerInitiated) {
    return { optedIn: true, harmonizer: null, refused: null }
  }
  if (callerContext.feedApproved === true) {
    return { optedIn: true, harmonizer: null, refused: null }
  }

  // Per-blobject fallback (current behavior)
  // indexPolicy is populated by any opt-in signal the harmonizer finds:
  //   - <meta name="octo-policy" content="index">
  //   - <link rel="octo:index" href="..."> pointing at this instance
  //   - <link rel="preload" href="..."> pointing at this instance
  // Any truthy value means the page has opted in, unless explicitly "no-index".
  // Implicit opt-in: page contains <octo-thorpe> elements or other OP markup.
  const hasPolicy = !!(b.indexPolicy) && b.indexPolicy !== 'no-index'
  const hasOctothorpes = Array.isArray(b.octothorpes) && b.octothorpes.length > 0
  const optedIn = hasPolicy || hasOctothorpes
  const harmonizer = b.indexHarmonizer || null
  return { optedIn: !!optedIn, harmonizer, refused: null }
}

export const checkIndexingPolicy = (harmed, instance) => {
  // Backward-compat wrapper: no caller context, blobject-only.
  return resolveIndexPolicy({ blobject: harmed, callerContext: {} })
}

/**
 * Creates an indexer with injected SPARQL and harmonization dependencies.
 * @param {Object} deps
 * @param {Function} deps.insert
 * @param {Function} deps.query
 * @param {Function} deps.queryBoolean
 * @param {Function} deps.queryArray
 * @param {string} deps.instance
 * @param {Object} [deps.handlerRegistry] - Handler registry for content-type dispatch
 * @param {Function} [deps.getHarmonizer] - Harmonizer lookup function
 * @param {number} [deps.cooldown=300] - Re-index cooldown in seconds; 0 disables it
 * @param {{name:string, endorse:Function}[]} [deps.endorsers] - #217 stage 4:
 *   the endorsers injected via createClient({ endorsers }). Which of them run
 *   (and in what order) is decided by access.endorsement.sources, not by this
 *   array; an empty sources list leaves the stage off.
 * @returns {Object} Indexer with handler() and all helper functions
 */
export const createIndexer = (deps) => {
  const { insert, query, queryBoolean, queryArray, instance, handlerRegistry, getHarmonizer, documentRecordSchema, access: accessConfig, cooldown, endorsers, indexingMode, submissions: submissionsConfig, maxBatchSize: maxBatchSizeConfig } = deps

  // #248 Phase 3: the indexer never hand-writes statement-deletion SPARQL; it
  // calls the deleter. Injected when given, else built from the same deps.
  const deleter = deps.deleter ?? createDeleter({ query, queryBoolean, queryArray, instance })

  // #336: what TRIGGERS indexing ('request' | 'active'). Mirrors
  // createClient.indexSource: under 'active' the crawler's own fetch stands in
  // for origin registration. Opt-outs, bans, blocklists and the rate bucket
  // are unaffected. A per-call config.policyMode still wins.
  const defaultPolicyMode = (indexingMode && typeof indexingMode === 'object') ? indexingMode.mode : indexingMode

  // #217: re-index cooldown in SECONDS, injected from
  // profile.policies.indexing.cooldown. 0 disables the wait.
  const cooldownSeconds = Number.isFinite(cooldown) ? cooldown : 300

  // #217: the injected access block. Normalized once here so every enforcement
  // point below sees a filled shape. Core never reads a profile — the mode and
  // the lists arrive as config.
  const access = normalizeAccess(accessConfig)

  // #217 stage 4: injected endorsers, held as-is. They are inert until an
  // access block's endorsement.sources names them (see checkAccessGate).
  const injectedEndorsers = endorsers ?? []

  const p = 'octo:octothorpes'

  ////////// helpers //////////

  const getAllMentioningUrls = async (url) => {
    const result = await queryArray(`
      SELECT DISTINCT ?s WHERE {
        ?s octo:octothorpes <${url}> .
      }
    `)
    if (result.results && result.results.bindings.length > 0) {
      return result.results.bindings.map(binding => binding.s.value)
    }
    return []
  }

  const getDomainForUrl = async (url) => {
    const result = await queryArray(`
      SELECT ?domain WHERE {
        ?domain octo:hasPart <${url}> .
      } LIMIT 1
    `)
    if (result.results && result.results.bindings.length > 0) {
      return result.results.bindings[0].domain.value
    }
    try {
      return new URL(url).origin
    } catch (e) {
      return url
    }
  }

  const webringMembers = async (s) => {
    return await queryArray(`
      select distinct ?o {
        <${s}> octo:hasMember ?o .
        ${unavailableFilter('?o')}
      }
    `)
  }

  ////////// cooldown //////////

  const recentlyIndexed = async (s) => {
    if (cooldownSeconds === 0) return false
    let now = Date.now()
    let r = await queryArray(`
      select distinct ?t {
        <${s}> octo:indexed ?t .
      }
    `)
    let indexed = r.results.bindings
      .map(binding => binding.t.value)
      .map(t => Number(t))
    let mostRecent = Math.max(...indexed)
    if (mostRecent === 0) {
      return false
    }
    return now - cooldownSeconds * 1000 < mostRecent
  }

  ////////// existence checks //////////

  const extantTerm = async (o, { instance: inst } = {}) => {
    const base = inst || instance
    return await queryBoolean(`
      ask {
        <${termIri(base, o)}> rdf:type ${typeRef(CLASS.Term)} .
      }
    `)
  }

  const extantPage = async (o, type = "Page") => {
    return await queryBoolean(`
      ask {
        <${o}> rdf:type ${typeRef(type)} .
      }
    `)
  }

  const extantMember = async (s, o) => {
    return await queryBoolean(`
      ask {
        <${s}> octo:hasMember <${o}> .
      }
    `)
  }

  const extantThorpe = async (s, o, { instance: inst } = {}) => {
    const base = inst || instance
    return await queryBoolean(`
      ask {
        <${s}> ${p} <${termIri(base, o)}> .
      }
    `)
  }

  const extantMention = async (s, o) => {
    return await queryBoolean(`
      ask {
        <${s}> ${p} <${o}> .
      }
    `)
  }

  ////////// creation //////////

  // Origin-registration triples. Skipped for an endorsement-only admission
  // (#217 stage 4): endorsement is evaluated per request and must not leave
  // the origin looking registered to later verifiedOrigin checks.
  const originTriples = (origin, endorsed) => endorsed ? '' : `
      <${origin}> octo:verified "true" .
      <${origin}> rdf:type ${typeRef(CLASS.Origin)} .
    `

  // The origin node a page files under. Canonical spelling (#275) so it is the
  // one registration verifies against, whatever spelling the subject carries.
  // Non-HTTP subjects keep URL#origin exactly as before.
  const storedOrigin = (s) => {
    const url = new URL(s)
    return url.protocol === 'http:' || url.protocol === 'https:'
      ? canonicalOrigin(url.origin)
      : url.origin
  }

  // #241: classify a subject's scheme against this client's declared
  // allows.schemes. 'origin' (http/https) writes origin side-effects as
  // always; 'declared' writes relationship triples only; an undeclared
  // non-http scheme throws. Never call storedOrigin on a non-'origin'
  // subject — `new URL(s).origin` is the string "null" there, which Oxigraph
  // base-resolves into a junk origin node.
  const subjectOriginMode = (s, schemes) =>
    subjectSchemeMode(s, schemes ?? access.allows.schemes)

  // The origin side-effect cluster for a subject: its origin's hasPart edge
  // plus (unless endorsement-only) the origin-registration triples. Empty for
  // a declared non-http scheme (#241) — relationships only, no origin node.
  const subjectOriginBlock = (s, { endorsed = false, schemes, claimed = false } = {}) => {
    // claimed: a no-auth submission's scoped IRI hangs off its anchor via
    // octo:claims, never octo:hasPart or origin registration.
    if (claimed || subjectOriginMode(s, schemes) !== 'origin') return ''
    const origin = storedOrigin(s)
    return `
      <${origin}> octo:hasPart <${s}> .
      ${originTriples(origin, endorsed)}
    `
  }

  const createOctothorpe = async (s, o, { instance: inst, endorsed = false, schemes, claimed = false } = {}) => {
    const base = inst || instance
    let now = Date.now()
    return await insert(`
      <${s}> ${p} <${termIri(base, o)}> .
      <${s}> <${termIri(base, o)}> ${now} .
      ${subjectOriginBlock(s, { endorsed, schemes, claimed })}
      <${s}> rdf:type ${typeRef(CLASS.Page)} .
    `)
  }

  const createTerm = async (o, { instance: inst } = {}) => {
    const base = inst || instance
    let now = Date.now()
    return await insert(`
      <${termIri(base, o)}> octo:created ${now} .
      <${termIri(base, o)}> rdf:type ${typeRef(CLASS.Term)} .
      ${termLabelTriples(termIri(base, o), o)}
    `)
  }

  const createPage = async (o) => {
    console.log('create page')
    let now = Date.now()
    return await insert(`
      <${o}> octo:created ${now} .
      <${o}> rdf:type ${typeRef(CLASS.Page)} .
    `)
  }

  // Triple-builder helpers: produce raw triple strings (no INSERT DATA wrapper)
  // so handleMention can batch multiple writes into a single SPARQL update.
  const mentionTriples = (s, o, now, { endorsed = false, schemes, claimed = false } = {}) => {
    // #241 read-path fix: TYPE THE SUBJECT too. /get's query shape requires
    // `?s rdf:type ?pageType`, and a subject written only through the mention
    // path (op link, no full page index) never got a type triple — which is
    // why non-http subjects silently vanished from /get output.
    return `
      <${s}> ${p} <${o}> .
      <${s}> rdf:type ${typeRef(CLASS.Page)} .
      ${subjectOriginBlock(s, { endorsed, schemes, claimed })}
      <${o}> rdf:type ${typeRef(CLASS.Page)}.
    `
  }

  const termTriples = (o, base, now) => `
      <${termIri(base, o)}> octo:created ${now} .
      <${termIri(base, o)}> rdf:type ${typeRef(CLASS.Term)} .
      ${termLabelTriples(termIri(base, o), o)}
    `

  const usageTriples = (o, base, now) => `
      <${termIri(base, o)}> octo:used ${now} .
    `

  // #270: a typed relationship is the base triple plus a named RDF 1.2
  // reifier, written in annotation form:
  //
  //   <s> <octo#octothorpes> <o> ~ <R> {| rdf:type <subtypeIri> ; octo:octothorpes <term> |} .
  //
  // which asserts the base triple AND `<R> rdf:reifies <<( s p o )>>`. Never
  // write the `<< s p o >>`-SUBJECT spelling: Oxigraph accepts it (204) and
  // never asserts the base triple (reifier-minting spec, core test 10).
  //
  // <R> is minted deterministically from (s, p, o, subtype), so it is the
  // duplicate guard: re-inserting the same annotation is a set-semantics
  // no-op. Only time-invariant facts go here. octo:created (time-varying) is
  // written first-wins by reifierCreatedUpdate, or re-indexing would accrete
  // one timestamp per run.
  //
  // `s` and `o` MUST already be the canonical spellings (handleMention applies
  // canonical() once at its top); the same strings are written into the base
  // triple, the triple term, and the hash. The predicate is written as the
  // full IRI it is hashed as, so no prologue expansion sits between them.
  const P_IRI = RELATIONSHIP_PREDICATE

  const mintRelationship = async (s, o, subtype) => {
    const subtypeIri = classIri(subtype)
    const reifier = await mintReifierIri({ subject: s, predicate: P_IRI, object: o, subtype: subtypeIri })
    return { reifier, subtypeIri }
  }

  const backlinkTriples = ({ reifier, subtypeIri }, s, o, terms, base) => {
    const annotations = [
      `rdf:type <${subtypeIri}>`,
      ...terms.map((term) => `${p} <${termIri(base, term)}>`),
    ]
    return annotatedRelationshipStatement({ subject: s, object: o, reifier, annotations })
  }

  // First-wins time-varying metadata for one reifier, as a standalone SPARQL
  // update (not INSERT DATA). `extra` carries other per-relationship
  // timestamps that must also land only once (term usage). Fires only when the
  // reifier has no octo:created yet, so re-indexing writes nothing.
  const reifierCreatedUpdate = (reifier, now, extra = []) => `
    INSERT {
      <${reifier}> octo:created ${now} .
      ${extra.join('\n      ')}
    } WHERE {
      FILTER NOT EXISTS { <${reifier}> octo:created ?created }
    }
  `

  const createMention = async (s, o) => {
    console.log(`create mention…`)
    return await insert(mentionTriples(s, o, Date.now()))
  }

  const createBacklink = async (s, o, subtype = 'Backlink', terms = [], { instance: inst } = {}) => {
    const base = inst || instance
    console.log(`create backlink… (${subtype})${terms.length ? ` with terms: ${terms.join(', ')}` : ''}`)
    const subj = canonical(s)
    const obj = canonical(o)
    const rel = await mintRelationship(subj, obj, subtype)
    const result = await insert(backlinkTriples(rel, subj, obj, terms, base))
    await query(reifierCreatedUpdate(rel.reifier, Date.now()))
    return result
  }

  // Triples for a webring: optionally its type triple, plus one hasMember per
  // member. Built once so a ring and all its members land in a single insert
  // (#262) instead of one round trip per member.
  const webringTriples = (s, members = [], { newRing = false } = {}) => [
    ...(newRing ? [`<${s}> rdf:type ${typeRef(CLASS.Webring)} .`] : []),
    ...members.map((m) => `<${s}> octo:hasMember <${m}> .`),
  ].join('\n')

  const createWebring = async (s) => {
    return await insert(webringTriples(s, [], { newRing: true }))
  }

  const createWebringMember = async (s, o) => {
    console.log(`member added for domain ${o}`)
    return await insert(`
      <${s}> octo:hasMember <${o}> .
    `)
  }

  const deleteWebringMember = async (s, o) => {
    return await insert(`
      delete {
        <${s}> octo:hasMember <${o}> .
      } where {
        <${s}> octo:hasMember <${o}> .
      }
    `)
  }

  ////////// recording //////////

  const recordIndexing = async (s) => {
    let now = Date.now()
    await query(`
      delete {
        <${s}> octo:indexed ?o .
      } where {
        <${s}> octo:indexed ?o .
      }
    `)
    return await insert(`
      <${s}> octo:indexed ${now} .
    `)
  }

  const escapeLiteral = (s) => s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')

  // Characters that cannot appear in a SPARQL IRIREF token, plus a parse check.
  // Returns the safe IRI string, or null if the value is not a usable IRI.
  const safeIri = (value) => {
    const text = String(value).trim()
    if (!text) return null
    if (/[<>"{}|\^`\\\s]/.test(text)) return null
    try {
      new URL(text)
    } catch {
      return null
    }
    return text
  }

  // #267: true when S's stored state (readPageState meta) holds exactly one
  // value for the predicate IRI and `same` accepts it, so the write can be
  // skipped. Without stored state nothing is skipped.
  const storedIs = (meta, iri, same) => {
    const vals = meta?.get(iri)
    return Boolean(vals && vals.length === 1 && same(vals[0]))
  }
  const plainLiteral = (text) => (b) =>
    b.type === 'literal' && !b['xml:lang'] && (!b.datatype || b.datatype === `${XSD}string`) && b.value === text

  const recordProperty = async (s, predicate, value, meta) => {
    if (!value) {
      return
    }
    const text = String(value).trim()
    if (!text) {
      return
    }
    if (storedIs(meta, predicate.replace(/^octo:/, OCTO_NS), plainLiteral(text))) return
    return await query(`
      delete { <${s}> ${predicate} ?o . }
      insert { <${s}> ${predicate} "${escapeLiteral(text)}" . }
      where { optional { <${s}> ${predicate} ?o . } }
    `)
  }

  const recordTitle = (s, title, meta) => recordProperty(s, 'octo:title', title, meta)
  const recordDescription = (s, description, meta) => recordProperty(s, 'octo:description', description, meta)
  const recordImage = (s, image, meta) => recordProperty(s, 'octo:image', image, meta)

  const recordPostDate = async (s, value, meta) => {
    if (!value) {
      return
    }
    const timestamp = new Date(value).getTime()
    if (isNaN(timestamp)) {
      return
    }
    if (storedIs(meta, `${OCTO_NS}postDate`, (b) => b.datatype === `${XSD}integer` && Number(b.value) === timestamp)) return
    return await query(`
      delete { <${s}> octo:postDate ?o . }
      insert { <${s}> octo:postDate ${timestamp} . }
      where { optional { <${s}> octo:postDate ?o . } }
    `)
  }

  // Persist declared documentRecord leaf predicates (#237, write side).
  // The read path (getBlobjectFromResponse) projects these back by querying the
  // SAME predicate IRIs; here we write them from a harmonized blobject's
  // `documentRecord` sub-object. Declaration-driven: only predicates present in
  // `schema` are written (admission allowlist — undeclared keys are dropped,
  // mirroring the read guard). Values are typed by range so SPARQL comparisons
  // are numeric/temporal, not lexical: `uri` -> IRI, `number` -> xsd:decimal,
  // `timestamp` -> xsd:dateTime (ISO), `literal` -> plain string literal.
  // Unparseable number/timestamp values are skipped with a warning. The read
  // side (coerceDocumentRecordValue) still tolerates old plain literals.
  // Every predicate is written under the octo namespace (octo:<predicate>);
  // documentRecord is not a route into foreign vocabularies.
  // Idempotent per predicate (delete-then-insert). Leaf triples only — never the
  // blank-node relationship machinery (RDF-star insulation).
  const recordDocumentRecord = async (s, documentRecord, schema = documentRecordSchema, meta) => {
    if (!documentRecord || typeof documentRecord !== 'object') return
    if (!Array.isArray(schema) || schema.length === 0) return
    for (const entry of schema) {
      const value = documentRecord[entry.predicate]
      if (value === undefined || value === null || value === '') continue
      const iri = resolveDocumentRecordIri(entry)
      if (!iri) continue
      // `same` recognises the stored binding of this exact value. Numbers and
      // dates compare by value: the store may hand back another lexical form.
      let object, same
      if (entry.range === 'uri') {
        const safe = safeIri(value)
        if (!safe) {
          console.warn(`recordDocumentRecord: skipping ${entry.predicate}; not a valid IRI:`, value)
          continue
        }
        object = `<${safe}>`
        same = (b) => b.type === 'uri' && b.value === safe
      } else if (entry.range === 'number') {
        const n = Number(value)
        if (typeof value === 'boolean' || String(value).trim() === '' || !Number.isFinite(n) || /e/i.test(String(n))) {
          console.warn(`recordDocumentRecord: skipping ${entry.predicate}; not a finite number:`, value)
          continue
        }
        object = `"${n}"^^<${XSD}decimal>`
        same = (b) => b.datatype === `${XSD}decimal` && Number(b.value) === n
      } else if (entry.range === 'timestamp') {
        const d = new Date(value)
        if (Number.isNaN(d.getTime())) {
          console.warn(`recordDocumentRecord: skipping ${entry.predicate}; not a valid timestamp:`, value)
          continue
        }
        object = `"${d.toISOString()}"^^<${XSD}dateTime>`
        same = (b) => b.datatype === `${XSD}dateTime` && new Date(b.value).getTime() === d.getTime()
      } else {
        object = `"${escapeLiteral(String(value))}"`
        same = plainLiteral(String(value))
      }
      if (storedIs(meta, iri, same)) continue
      // `?o` is unconstrained, so the delete matches the old value whatever its
      // datatype. This is the migration story: plain (untyped) literals written
      // before typed-by-range storage are replaced by typed ones on reindex.
      await query(`
        delete { <${s}> <${iri}> ?o . }
        insert { <${s}> <${iri}> ${object} . }
        where { optional { <${s}> <${iri}> ?o . } }
      `)
    }
  }

  const recordUsage = async (s, o, { instance: inst } = {}) => {
    const base = inst || instance
    let now = Date.now()
    return await insert(`
      <${termIri(base, o)}> octo:used ${now} .
    `)
  }

  const recordCreation = async (o, { instance: inst } = {}) => {
    const base = inst || instance
    let now = Date.now()
    if (o.includes(base)) {
      return await insert(`
        <${termIri(base, o)}> octo:created ${now} .
        <${termIri(base, o)}> rdf:type ${typeRef(CLASS.Term)} .
      `)
    } else {
      return await insert(`
        <${termIri(base, o)}> octo:created ${now} .
        <${o}> rdf:type ${typeRef(CLASS.Page)} .
      `)
    }
  }

  ////////// endorsement //////////

  const originEndorsesOrigin = async (s, o) => {
    return await queryBoolean(`
      ask {
        <${o}> octo:endorses <${s}> .
      }
    `)
  }

  const checkReciprocalMention = async (s, o, p) => {
    return await queryBoolean(`
      ask {
        <${o}> ${p} <${s}> .
      }
    `)
  }

  // #213: the Backlink gate. True when the two pages share an origin, when the
  // target origin has endorsed the linking origin (octo:endorses, written by
  // recordEndorsements with canonical origins), or when a reciprocal mention
  // exists. Reciprocal mentions never mint octo:endorses triples — they are a
  // backlink signal only, consumed here at read time.
  const checkEndorsement = async (s, o, flag) => {
    let oOrigin = storedOrigin(o)
    let sOrigin = storedOrigin(s)
    if (flag === "Webring") {
      sOrigin = new URL(s)
      console.log(`webring mode: ${sOrigin}`)
    }

    if (oOrigin === sOrigin) {
      return true
    }
    let originEndorsed = await originEndorsesOrigin(sOrigin, oOrigin)
    if (originEndorsed) {
      return true
    }
    if (flag && flag !== "Webring") {
      // Reciprocal check uses the real predicate, not the subtype flag.
      let isMentioned = await checkReciprocalMention(s, o, p)
      if (isMentioned) {
        return true
      }
    }
    return false
  }

  // #345: who consented to subj claiming to be an alias of obj?
  //   'allowed'    same origin, the reverse alias already exists, or obj's
  //                origin endorses subj's origin (octo:endorses)
  //   'reciprocal' obj has a pending octo:aliasClaim toward subj
  //   'pending'    nobody: record a claim, publish nothing
  // Non-http (declared-scheme) subjects have no origin to compare or endorse,
  // so only reciprocity can admit them.
  //
  // Scope: consent here is inferred from indexable public URLs (same origin,
  // a reciprocal claim, an endorsement). Sources that cannot be fetched
  // (no-auth, local, private) cannot reciprocate this way; token-based
  // consent and revocation for them is a later extension that plugs in here.
  const checkAliasConsent = async (subj, obj, originMode = 'origin') => {
    const httpObj = /^https?:/.test(obj)
    if (originMode === 'origin' && httpObj && storedOrigin(subj) === storedOrigin(obj)) return 'allowed'
    // #270: the reverse Alias is a deterministic reifier; ask for it by IRI.
    const reverse = await mintRelationship(obj, subj, 'Alias')
    const [claimed, reverseAlias, endorsed] = await Promise.all([
      queryBoolean(`ask { <${obj}> octo:aliasClaim <${subj}> . }`),
      queryBoolean(`ask { <${reverse.reifier}> rdf:type <${reverse.subtypeIri}> . }`),
      originMode === 'origin' && httpObj
        ? originEndorsesOrigin(storedOrigin(subj), storedOrigin(obj))
        : false,
    ])
    if (claimed) return 'reciprocal'
    if (reverseAlias || endorsed) return 'allowed'
    return 'pending'
  }

  // #213: consume friends.endorsed — the <link rel="octo:endorses"> declarations
  // collected during HTML handling — by recording
  // <sourceOrigin> octo:endorses <targetOrigin>, per-origin, deduped on re-index.
  const recordEndorsements = async (s, targets = []) => {
    const source = storedOrigin(s)
    const targetOrigins = [...new Set(targets.map((t) => storedOrigin(t)))]
      .filter((t) => t !== source)
    const triples = []
    for (const target of targetOrigins) {
      const extant = await queryBoolean(`
        ask {
          <${source}> octo:endorses <${target}> .
        }
      `)
      if (!extant) {
        triples.push(`<${source}> octo:endorses <${target}> .`)
      }
    }
    if (triples.length > 0) {
      await insert(triples.join('\n'))
    }
  }

  ////////// dispatch //////////

  /**
   * Resolve a handler for the given harmonizer/source contentType and produce a blobject.
   * Resolution order: declared mode > contentType > default > null.
   * A DECLARED mode with no registered handler is an error — content-type and
   * default fallback apply only when no mode was declared.
   * Patches @id === 'source' to the source URI before returning.
   */
  const dispatch = async (source, harmonizer, uri, ua) => {
    // `source` is the single fetched-content object `{ content, contentType,
    // document }`. There is no string form: the object is the parse cache, and
    // a bare string would silently defeat it.
    if (!source || typeof source !== 'object' || typeof source.content !== 'string') {
      throw new Error('dispatch() requires a source object { content, contentType, document }, not a string')
    }
    const { content, contentType } = source

    // Resolve the harmonizer schema if it's a string name and a lookup is wired in.
    const resolvedHarmonizer = (getHarmonizer && typeof harmonizer === 'string')
      ? await getHarmonizer(harmonizer).catch(() => null) || harmonizer
      : harmonizer

    // Manifest harmonizers (one source -> many blobjects) have no indexing
    // path yet; refuse here rather than leak a handler's internal plumbing error.
    if (isManifestHarmonizer(resolvedHarmonizer)) {
      throw new Error('manifest harmonizers are not yet supported for indexing')
    }

    const mode = resolvedHarmonizer?.mode

    let selected = mode ? handlerRegistry?.getHandler(mode) : null
    if (mode && !selected) {
      const id = harmonizerId(harmonizer, resolvedHarmonizer)
      throw new Error(
        `No handler registered for mode "${mode}"` + (id ? ` (declared by harmonizer "${id}")` : '')
      )
    }
    if (!selected) selected = handlerRegistry?.getHandlerForContentType(contentType)
    if (!selected) selected = handlerRegistry?.getDefault()
    if (!selected) selected = handlerRegistry?.getHandler('null')
    if (!selected) {
      throw new Error(`No handler available for contentType="${contentType}" mode="${mode || ''}"`)
    }

    // Handlers that declare `parse` work on a parsed tree: parse once, cache it
    // on the source object, and hand them the source. Everything else keeps
    // receiving the raw string exactly as before.
    //
    // The cache is keyed on WHICH handler produced the tree (`source.parsedBy`),
    // not merely on a document being present: two handlers that both declare
    // `parse` produce incompatible trees, so a second dispatch through a
    // different parsing handler must re-parse rather than inherit the first
    // handler's tree. Repeat dispatches through the same handler still parse once.
    let payload = content
    if (typeof selected.parse === 'function') {
      const parsedBy = selected.mode || selected
      const cached = source.document !== null && source.document !== undefined
      if (!cached || source.parsedBy !== parsedBy) {
        source.document = await selected.parse(content, contentType, { url: uri })
        source.parsedBy = parsedBy
      }
      payload = source
    }

    const blobject = await selected.harmonize(payload, resolvedHarmonizer, { instance, url: uri, ...(ua ? { userAgent: ua } : {}) })
    if (blobject && blobject['@id'] === 'source') blobject['@id'] = uri
    return blobject
  }

  ////////// handlers //////////

  const handleThorpe = async (s, o, { instance: inst, endorsed = false, schemes, claimed = false } = {}) => {
    const base = inst || instance
    // #241: reject an undeclared non-http subject BEFORE any write.
    if (!claimed) subjectOriginMode(s, schemes)
    console.log(`#`, s, o)
    let isExtantTerm = await extantTerm(o, { instance: base })
    if (!isExtantTerm) {
      await createTerm(o, { instance: base })
    }
    let isExtantThorpe = await extantThorpe(s, o, { instance: base })
    if (!isExtantThorpe) {
      await createOctothorpe(s, o, { instance: base, endorsed, schemes, claimed })
      await recordUsage(s, o, { instance: base })
    }
  }

  // A page linking to a webring joins it once the ring links back to the
  // page's domain.
  const joinWebring = async (subj, obj) => {
    const domain = await getDomainForUrl(subj)
    const hasLinked = await queryBoolean(`
      ask {
        <${obj}> octo:octothorpes <${domain}> .
      }
    `)
    if (hasLinked && !(await extantMember(obj, domain))) {
      await createWebringMember(obj, domain)
    }
    console.log(`Webring ${obj} has linked to the domain for this page`, hasLinked)
  }

  const pendingAliasWarning = (subj, obj, revoked) => revoked
    ? `Alias from ${subj} to ${obj} revoked pending renewed consent: ${obj} no longer reciprocates or endorses ${storedOrigin(subj)}. Claim recorded, not published.`
    : `Alias claim from ${subj} to ${obj} recorded but not published: ${obj} has not reciprocated or endorsed ${storedOrigin(subj)}.`

  // handleMention writes two things for each page-to-page relationship:
  // 1. mentionTriples: the flat fact <source> octo:octothorpes <target> plus
  //    its first-seen timestamp and page/origin side-effects.
  // 2. backlinkTriples (#270): the same base triple annotated with a named
  //    RDF 1.2 reifier carrying the subtype and relationship terms; the
  //    reifier's octo:created is written first-wins in a second update.
  const handleMention = async (s, o, subtype = 'Backlink', terms = [], { instance: inst, endorsed = false, schemes, claimed = false } = {}) => {
    const base = inst || instance
    // #270 ONE SPELLING: canonicalize subject and object exactly once, here.
    // Every downstream write and read (mention, webring checks, endorsement
    // gate, base triple, triple term, reifier hash) uses these two strings.
    //
    // Param gate (spec "Upstream of canonical()") is NOT wired: no existing
    // helper answers "is this origin registered" without a SPARQL round trip
    // per link. Unwired equals the unregistered tier (all params kept), which
    // is today's object behavior; subjects arrive param-free from parseUri.
    const subj = canonical(s)
    let obj
    try {
      obj = canonical(o)
    } catch (e) {
      // Statement-level drop, like the term blocklist: one unusable link
      // target (no scheme, unparseable, at:// handle) must not abort the page.
      // #358: surface the drop through the existing warning channel, not only
      // the console, so the indexing client learns which target was refused.
      console.warn(`[index] link target "${o}" cannot be canonicalized; statement dropped: ${e.message}`)
      return { warning: `Link target "${o}" is not a usable IRI; statement dropped. ${e.message}` }
    }
    // #241: 'origin' (http/https) or 'declared' (profile-declared non-http
    // scheme — relationship triples only, no origin side-effects). An
    // undeclared non-http scheme throws HERE, before any read or write.
    const originMode = claimed ? 'declared' : subjectOriginMode(subj, schemes)

    // Phase 1: parallel reads. All existence checks are independent.
    // On production each SPARQL ASK is ~1–2s; running them sequentially with
    // typed-relationship terms used to push handleMention past the 15s ceiling.
    // No relationship-existence ASK (#270): the deterministic reifier IRI is
    // the duplicate guard.
    const [isObjWebring, isExtantMention, ...termExists] = await Promise.all([
      extantPage(obj, "Webring"),
      extantMention(subj, obj),
      ...terms.map(term => extantTerm(term, { instance: base })),
    ])

    // Webring membership is an ORIGIN concept (the member is the subject's
    // domain), so it is an origin side-effect and skipped for declared
    // non-http subjects (#241).
    if (isObjWebring && originMode === 'origin') {
      await joinWebring(subj, obj)
    }

    // Phase 2: batch all time-invariant writes into a single INSERT DATA
    // update, then the first-wins timestamps in one conditional update.
    const now = Date.now()
    const blocks = []
    const firstWins = []

    if (!isExtantMention) {
      blocks.push(mentionTriples(subj, obj, now, { endorsed, schemes, claimed }))
    } else {
      // #241 backfill: subjects written before mentionTriples typed them (op
      // link wrote mention + backlink only) are invisible to /get, whose query
      // requires `?s rdf:type ?pageType`. Idempotent, so re-linking heals
      // pre-#241 data without rewriting the mention.
      blocks.push(`<${subj}> rdf:type ${typeRef(CLASS.Page)} .`)
    }

    // #213: Backlink is the ONLY subtype gated by endorsement. A Backlink node
    // is minted only when a reciprocal mention exists or the target origin has
    // endorsed the linking origin (same-origin always passes). Bookmark, Cite,
    // Link and the rest are not gated. The flat mention triple above is always
    // written either way.
    //
    // 2026-10-19 ruling: generic Links are PROMOTED — when the same gate passes
    // for a cross-origin Link, a Backlink node is minted alongside the Link
    // node. Same-origin is excluded here (checkEndorsement passes it for the
    // Backlink subtype, but a site linking to itself is not a backlink), and
    // Bookmark/Cite/harmonizer subtypes are never promoted.
    //
    // #270: with no extantBacklink guard the gate is evaluated on every index,
    // not only the first. A withheld write never removes an existing reifier,
    // so the observable semantics are unchanged; under subtype-keyed IRIs the
    // promotion writes two distinct reifiers (Link and Backlink) (#331).
    let mintBacklink = true
    let promoteLink = false
    if (subtype === 'Backlink') {
      mintBacklink = Boolean(await checkEndorsement(subj, obj, subtype))
      if (!mintBacklink) {
        console.log(`backlink withheld: ${obj} has not reciprocated or endorsed ${subj}`)
      }
    } else if (subtype === 'Link' && originMode === 'origin' && storedOrigin(subj) !== storedOrigin(obj)) {
      promoteLink = Boolean(await checkEndorsement(subj, obj, subtype))
      if (promoteLink) {
        console.log(`link promoted to backlink: ${obj} has reciprocated or endorsed ${subj}`)
      }
    }

    // #345: the Alias consent gate. An alias is never unilateral. The gate is a
    // write-policy decision (who consented), independent of how the
    // relationship is stored, so it survives the #270 storage rewrite.
    let aliasReciprocal = false
    let claimTerms = []
    let aliasWarning = null
    if (mintBacklink && subtype === 'Alias') {
      const consent = await checkAliasConsent(subj, obj, originMode)
      if (consent === 'reciprocal') {
        aliasReciprocal = true
        // #357: the other side's claim record holds the terms it attached to
        // its alias; they go on the reverse Alias minted below.
        const record = await aliasClaimRecordIri(obj, subj)
        claimTerms = (await queryArray(`SELECT ?x WHERE { <${record}> octo:claimTerm ?x }`)).results.bindings
          .map((b) => b.x?.value)
          .filter((x) => x && termIri(base, termName(x)) === x)
          .map(termName)
        // Clear the other side's pending claim and its record; it is now a
        // full alias.
        await query(`
          delete { <${obj}> octo:aliasClaim <${subj}> . }
          where { <${obj}> octo:aliasClaim <${subj}> . } ;
          DELETE WHERE { <${record}> ?rp ?ro }
        `)
      } else if (consent === 'pending') {
        mintBacklink = false
        // A plain triple, never a reifier: no /get query builder matches
        // octo:aliasClaim, so a pending claim publishes nothing.
        // Withdrawn consent: an s -> o Alias that is live but no longer
        // admitted (endorsement dropped, or a pre-#345 unilateral alias) is
        // revoked in both directions before the pending claim is recorded.
        const fwd = await mintRelationship(subj, obj, 'Alias')
        const wasLive = await queryBoolean(`ask { <${fwd.reifier}> rdf:type <${fwd.subtypeIri}> . }`)
        if (wasLive) await deleter.revokeAlias(subj, obj)
        // #357: terms ride on a claim record (annotation form, octo:claimTerm)
        // so reciprocity can mint the completed alias with them. The previous
        // record is cleared first; a term-less claim stays a plain triple.
        const record = await aliasClaimRecordIri(subj, obj)
        await query(`DELETE WHERE { <${record}> ?rp ?ro }`)
        blocks.push(terms.length
          ? `<${subj}> octo:aliasClaim <${obj}> ~ <${record}> {| ${terms.map((t) => `octo:claimTerm <${termIri(base, t)}>`).join(' ; ')} |} .`
          : `<${subj}> octo:aliasClaim <${obj}> .`)
        aliasWarning = pendingAliasWarning(subj, obj, wasLive)
        console.log(`alias withheld: ${aliasWarning}`)
      }
    }

    if (mintBacklink) {
      terms.forEach((term, i) => {
        if (!termExists[i]) {
          blocks.push(termTriples(term, base, now))
        }
      })
      const rel = await mintRelationship(subj, obj, subtype)
      blocks.push(backlinkTriples(rel, subj, obj, terms, base))
      // Term usage is a per-relationship event: recorded once, when the
      // relationship's reifier is first created, never again on re-index.
      firstWins.push(reifierCreatedUpdate(rel.reifier, now, terms.map((term) => usageTriples(term, base, now).trim())))
      if (promoteLink) {
        const promoted = await mintRelationship(subj, obj, 'Backlink')
        blocks.push(backlinkTriples(promoted, subj, obj, terms, base))
        firstWins.push(reifierCreatedUpdate(promoted.reifier, now))
      }
      if (aliasReciprocal) {
        // Reciprocity completes the alias both ways. The reverse reifier's
        // deterministic IRI is the duplicate guard: re-minting is a no-op.
        // #357: it carries the terms from the other side's claim record, and
        // those terms become Terms now (a pending claim never minted them).
        const reverse = await mintRelationship(obj, subj, 'Alias')
        const fresh = claimTerms.filter((t) => !terms.includes(t))
        const freshExists = await Promise.all(fresh.map((t) => extantTerm(t, { instance: base })))
        fresh.forEach((t, i) => { if (!freshExists[i]) blocks.push(termTriples(t, base, now)) })
        blocks.push(backlinkTriples(reverse, obj, subj, claimTerms, base))
        firstWins.push(reifierCreatedUpdate(reverse.reifier, now, claimTerms.map((t) => usageTriples(t, base, now).trim())))
      }
    }

    if (blocks.length > 0) {
      await insert(blocks.join('\n'))
    }
    if (firstWins.length > 0) {
      await query(firstWins.join(' ;\n'))
    }
    return aliasWarning ? { warning: aliasWarning } : {}
  }

  // #267: decide whether handleMention would store anything new for
  // (subj, obj, subtype, terms), given S's stored state (readPageState of the
  // canonical subject). Writes that hang on a gate are re-derived with the
  // gate's own reads, so skipping never hides a newly passed Backlink gate, a
  // newly promotable Link, or a change in alias consent (#345). Returns null
  // when handleMention must run, else { warning } (a still-pending alias
  // warns the same way handleMention does).
  // #357: does the pending claim record hold exactly these terms?
  const claimTermsMatch = async (subj, obj, terms, base) => {
    const record = await aliasClaimRecordIri(subj, obj)
    const held = new Set((await queryArray(`SELECT ?x WHERE { <${record}> octo:claimTerm ?x }`)).results.bindings.map((b) => b.x?.value))
    const want = new Set(terms.map((t) => termIri(base, t)))
    return held.size === want.size && [...want].every((x) => held.has(x))
  }

  const unchangedMention = async (subj, obj, subtype, terms, stored, originMode, base = instance) => {
    const st = stored.mentions.get(obj)
    if (!st || !stored.typed) return null
    const holds = (t) => st.reifiers.has(t) && terms.every((x) => st.reifiers.get(t).has(x))
    let warning
    let skip
    if (subtype === 'Alias') {
      const consent = await checkAliasConsent(subj, obj, originMode)
      skip = st.reifiers.has('Alias')
        ? consent === 'allowed' && holds('Alias')
        : consent === 'pending' && stored.aliasClaims.has(obj) && await claimTermsMatch(subj, obj, terms, base)
      if (skip && consent === 'pending') warning = pendingAliasWarning(subj, obj, false)
    } else if (subtype === 'Backlink') {
      skip = holds('Backlink') || !(await checkEndorsement(subj, obj, subtype))
    } else if (subtype === 'Link' && originMode === 'origin' && storedOrigin(subj) !== storedOrigin(obj)) {
      skip = holds('Link') && (holds('Backlink') || !(await checkEndorsement(subj, obj, subtype)))
    } else {
      skip = holds(subtype)
    }
    if (!skip) return null
    if (st.ring && originMode === 'origin') await joinWebring(subj, obj)
    return warning ? { warning } : {}
  }

  const handleWebring = async (s, friends, alreadyRing) => {
    // #358: membership is written straight into `<${m}>`, and friends.linked is
    // raw harmonizer output. The handshake below is a gate, not a validator, so
    // validate here. canonical()'s RETURN is deliberately unused: normalizing
    // member spellings would change stored octo:hasMember values and the
    // substring handshake. This only drops what canonical() refuses.
    const domainsOnPage = friends.linked
      .map(member => deslash(member))
      .filter((member) => {
        try { canonical(member); return true } catch (e) {
          console.warn(`[index] webring member "${member}" is not a usable IRI; not added: ${e.message}`)
          return false
        }
      })
    const membersResult = await webringMembers(s)
    const extantMembers = (membersResult?.results?.bindings || [])
      .map(b => deslash(b.o?.value))
      .filter(Boolean)
    const newDomains = domainsOnPage.filter(domain => !extantMembers.includes(domain))
    console.log(`Webring ${s}: ${extantMembers.length} extant members, ${newDomains.length} new`)

    // A candidate joins only if it links back to the ring (the handshake).
    let joining = []
    if (newDomains.length > 0) {
      const mentioningUrls = await getAllMentioningUrls(s)
      joining = newDomains.filter(domain => mentioningUrls.some(url => url.includes(domain)))
      const refused = newDomains.filter(domain => !joining.includes(domain))
      if (refused.length) console.log(`Not mentioned by the ring, not added: ${refused.join(', ')}`)
    }

    // The ring's type triple and every new member go out in ONE insert, so
    // round trips stay flat however large the ring is (#262).
    if (!alreadyRing || joining.length > 0) {
      if (!alreadyRing) console.log(`Create new Webring for ${s}`)
      await insert(webringTriples(s, joining, { newRing: !alreadyRing }))
    }
  }

  const ingestBlobject = async (harmed, { instance: inst, documentRecordSchema: schemaOverride, access: accessOverride, endorsed = false, claimed = false, reconcile = true } = {}) => {
    if (!harmed) {
      throw new Error('Harmonization failed — harmonizer returned no data.')
    }
    const base = inst || instance
    const s = harmed['@id']

    // #241: the subject's scheme decides nothing here beyond admission — an
    // undeclared non-http scheme is rejected before ANY triple is written.
    // The per-call access override (already normalized on the handler path)
    // carries its own schemes list; otherwise the client-level one applies.
    const schemes = (accessOverride ?? access).allows?.schemes ?? []
    if (!claimed) subjectOriginMode(s, schemes)

    // #311: key the exists-check on octo:created, not rdf:type. Pages first
    // seen as link targets get only `rdf:type octo:Page` from mentionTriples;
    // an rdf:type check would skip createPage forever and the page would never
    // gain octo:created, dropping it from posted queries. createPage
    // re-asserts the (idempotent) type triple alongside the backfilled date.
    const hasCreated = await queryBoolean(`
      ask {
        <${s}> octo:created ?t .
      }
    `)
    if (!hasCreated) {
      await createPage(s)
    }

    // #267/#322: S's stored state, read once. It drives skip-unchanged writes
    // below and the reconcile diff after them. Metadata and term attachments
    // are written under `s` as given, relationships under canonical(s); read
    // each spelling. If the read fails, everything is written as before and
    // reconcile reads for itself.
    let subj = s
    try { subj = canonical(s) } catch {}
    let stored = null
    let storedCanon = null
    try {
      stored = await deleter.readPageState(s, { instance: base })
      storedCanon = subj === s ? stored : await deleter.readPageState(subj, { instance: base })
    } catch (e) {
      console.error('[index] stored-state read failed; writing every statement:', e)
      stored = storedCanon = null
    }

    await recordTitle(s, harmed.title, stored?.meta)
    await recordDescription(s, harmed.description, stored?.meta)
    await recordImage(s, harmed.image, stored?.meta)
    await recordPostDate(s, harmed.postDate, stored?.meta)
    await recordDocumentRecord(s, harmed.documentRecord, schemaOverride ?? documentRecordSchema, stored?.meta)

    let friends = { endorsed: [], linked: [] }
    // #345: non-fatal per-statement warnings surfaced in the index response.
    const warnings = []
    const seen = new Set()
    const uniqueOctothorpes = (harmed.octothorpes || []).filter(o => {
      const key = typeof o === 'string'
        ? `tag:${o}`
        : `${o.type}:${o.uri}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    // Term blocklist (#217). SECOND enforcement point, and deliberately NOT
    // gated on the registration mode: a relay refuses a blocked term under
    // 'registered', 'open' and 'closed' alike — as does allows.terms.
    //
    // Statement-level, not page-level: the offending octothorpe is dropped and
    // the rest of the page indexes normally. The page is never rejected
    // wholesale and the submitter gets no error for it.
    //
    // NOT retroactive — statements already written about a newly-blocked term
    // stay in the graph; removing them is epic #271. There is no read-time
    // counterpart either; this is write-time only.
    // Both TERM lists, one decision (`termWritable`): blocks refuses, a
    // non-empty allows.terms restricts to a curated vocabulary, and blocks
    // wins over allows. An empty allows.terms is unrestricted.
    const termAccess = accessOverride ?? access
    const termNameOf = (o) => (typeof o === 'string' ? o : (o?.type === 'hashtag' ? o.uri : null))
    const admittedOctothorpes = uniqueOctothorpes.filter((o) => {
      const name = termNameOf(o)
      if (name === null || termWritable(name, termAccess)) return true
      console.warn(`[index] term "${name}" is not writable on this server; statement dropped`)
      return false
    })

    const originMode = claimed ? 'declared' : subjectOriginMode(subj, schemes)
    for (const octothorpe of admittedOctothorpes) {
      if (typeof octothorpe === 'string') {
        if (!stored?.terms.has(octothorpe)) await handleThorpe(s, octothorpe, { instance: base, endorsed, schemes, claimed })
        continue
      }
      if (!octothorpe.uri) continue
      let octoURI = deslash(octothorpe.uri)
      if (octothorpe.type === 'hashtag') {
        if (!stored?.terms.has(octoURI)) await handleThorpe(s, octoURI, { instance: base, endorsed, schemes, claimed })
      } else if (octothorpe.type === 'endorse') {
        friends.endorsed.push(octoURI)
      } else {
        friends.linked.push(octoURI)
        const terms = (octothorpe.terms || []).filter((t) => {
          if (termWritable(t, termAccess)) return true
          console.warn(`[index] term "${t}" is not writable on this server; statement dropped`)
          return false
        })
        const subtype = resolveSubtype(octothorpe.type)
        let obj = null
        try { obj = canonical(octoURI) } catch {}
        const result = (storedCanon && obj && await unchangedMention(subj, obj, subtype, terms, storedCanon, originMode, base))
          || await handleMention(s, octoURI, subtype, terms, { instance: base, endorsed, schemes, claimed })
        if (result?.warning) warnings.push(result.warning)
      }
    }

    // #322: retract what S asserted before but this harvest no longer has.
    // Built from the pre-blocklist set, so a newly-blocked term already in the
    // graph is not retracted here (that stays epic #271's job). Runs only after
    // every write above succeeded; a failure is logged, never fails the index.
    if (reconcile) try {
      await deleter.reconcilePage(s, freshPageState(uniqueOctothorpes), { instance: base, stored: storedCanon ?? undefined })
    } catch (e) {
      console.error('[index] re-index reconciliation failed:', e)
    }

    // #213: record this page's octo:endorses declarations (per-origin, deduped).
    if (!claimed && friends.endorsed.length > 0 && /^https?:/.test(s)) {
      await recordEndorsements(s, friends.endorsed)
    }

    // #191: give a newly registered origin its numeric alias. No-op unless the
    // origin node is a verified octo:Origin without a number. Never for an
    // endorsement-only admission (no origin triples are written then).
    if (!claimed && !endorsed && /^https?:/.test(s)) {
      try {
        const origin = storedOrigin(s)
        if (!(await queryBoolean(`ask { <${origin}> octo:siteNum ?n . }`))) await mintSiteNum(origin, { query })
      } catch (e) {
        console.error('siteNum mint failed:', e)
      }
    }

    if (!claimed && harmed.type === 'Webring') {
      const isExtantWebring = await extantPage(s, 'Webring')
      try {
        await handleWebring(s, friends, isExtantWebring)
      } catch (e) {
        console.error('handleWebring failed; metadata already recorded:', e)
      }
    }

    return { warnings }
  }


  // No-auth client tier: a client harmonizes locally and submits blobject
  // JSON. Gates, in order: (1) submissions knob, (2) anchor auth, (3) subject
  // restriction. Opaque URIs are then scoped under the anchor and the anchor
  // `octo:claims` each scoped IRI. Raw opaque IRIs never reach the store.
  //
  // opts: { anchor, token, instance?, fetchImpl? }
  const submissionCooldowns = new Map()
  // `rateCheck` is internal: indexBatch passes a per-batch memoized check so a
  // batch spends one rate token per anchor, not one per item. Not reachable
  // through the exported submitBlobject.
  const runSubmitBlobject = async (blobject, opts = {}, rateCheck = checkIndexingRateLimit) => {
    // Config comes from createIndexer deps ONLY: no per-call submissions/access
    // override, so a route forwarding request values cannot weaken the gates.
    // `reconcile` is not a gate: false upserts a partial blobject without
    // deleting the subject's other stored edges (#180).
    const { anchor: rawAnchor, token, instance: inst, fetchImpl, reconcile } = opts
    const mode = submissionsConfig ?? 'never'
    const effectiveAccess = access

    // Gate 1: the knob. Nothing is fetched or written when it is "never".
    if (mode !== 'registered' && mode !== 'open') {
      throw new Error('This server does not accept blobject submissions (policies.access.submissions).')
    }
    if (!blobject || typeof blobject['@id'] !== 'string') {
      throw new Error('Blobject submission needs an @id subject.')
    }
    const anchor = typeof rawAnchor === 'string' ? rawAnchor.trim().toLowerCase() : ''
    if (!ANCHOR_RE.test(anchor)) {
      throw new Error('Blobject submission needs a valid anchor host.')
    }
    const anchorOrigin = `https://${anchor}`
    const exclusion = await isExcluded(anchorOrigin, {
      blockedDomains: effectiveAccess.blocks?.domains ?? [],
      queryBoolean,
    })
    if (exclusion.excluded) {
      throw new Error('Anchor is blocked or banned on this server.')
    }
    if (mode === 'registered' && !(await verifiedOrigin(anchorOrigin, { queryBoolean }))) {
      throw new Error('Anchor is not registered on this server (submissions: "registered").')
    }

    // Gate 2: anchor auth (stateless well-known token).
    const auth = await verifyAnchorSubmission({
      anchor, token, fetchImpl, cache: anchorAuthCache, cooldown: cooldownSeconds,
    })
    if (!auth.ok) {
      throw new Error(`Anchor auth failed: ${auth.reason}`)
    }

    // Rate bucket, per anchor, after auth so strangers cannot burn it.
    if (!rateCheck(anchorOrigin)) {
      throw skippable('Rate limit exceeded. Please try again later.')
    }

    // Gate 3: subject restriction. Only declared, non-http(s) subjects; a
    // fetchable http(s) subject rejects the whole submission.
    const subject = blobject['@id']
    let subjectMode
    try {
      subjectMode = subjectSchemeMode(subject, effectiveAccess.allows.schemes)
    } catch (e) {
      throw new Error(`Submission subject rejected: ${e.message}`)
    }
    if (subjectMode === 'origin') {
      throw new Error('Submission subject rejected: http(s) subjects are fetchable and must be indexed, not submitted.')
    }

    // Scope every opaque URI; http(s) objects pass through. Anything that
    // cannot be scoped rejects the whole submission before a write.
    const scoped = new Set()
    const declared = effectiveAccess.allows.schemes
    const scope = (rawUri) => {
      // One canonical form for claim and data: the ingest paths deslash, so deslash first.
      const uri = deslash(rawUri)
      let scheme
      try { scheme = getScheme(uri) } catch { scheme = null }
      if (scheme === 'http' || scheme === 'https') {
        // Normalize through URL so nothing hostile reaches a SPARQL <IRI>.
        let href
        try { href = new URL(uri).href } catch { href = null }
        if (!href || /[<>"{}|\\^`\s]/.test(href)) {
          throw new Error(`Submission rejected: invalid URI ${JSON.stringify(uri)}`)
        }
        return href
      }
      if (!declared.includes(scheme)) {
        throw new Error(`Submission rejected: URI scheme "${scheme}:" is not declared in policies.access.allows.schemes on this server.`)
      }
      try {
        const out = scopeIri(anchor, uri)
        scoped.add(out)
        return out
      } catch (e) {
        throw new Error(`Submission rejected: cannot scope ${JSON.stringify(uri)}: ${e.message}`)
      }
    }
    const scopedSubject = scope(subject)
    const octothorpes = (blobject.octothorpes ?? []).flatMap((o) => {
      if (typeof o === 'string') return [o]
      if (!o?.uri) return []
      if (o.type === 'hashtag') return [o]
      // endorse declarations are an origin concept; not accepted from submissions
      if (o.type === 'endorse') return []
      if (!SUBMISSION_TYPES.has(o.type)) {
        throw new Error('Submission rejected: invalid relationship type.')
      }
      return [{ ...o, uri: scope(o.uri) }]
    })
    // uri-range documentRecord values are written as IRIs: opaque ones must be scoped too.
    let documentRecord = blobject.documentRecord
    if (documentRecord && typeof documentRecord === 'object' && Array.isArray(documentRecordSchema)) {
      documentRecord = { ...documentRecord }
      for (const entry of documentRecordSchema) {
        const v = documentRecord[entry.predicate]
        if (entry.range !== 'uri' || v === undefined || v === null || v === '') continue
        // recordDocumentRecord String()-coerces values, so a non-string would dodge scoping.
        if (typeof v !== 'string') {
          throw new Error(`Submission rejected: documentRecord.${entry.predicate} must be a string URI.`)
        }
        documentRecord[entry.predicate] = scope(v)
      }
    }
    const { type: _type, ...rest } = blobject
    const submitted = { ...rest, '@id': scopedSubject, octothorpes, ...(documentRecord ? { documentRecord } : {}) }

    // Claims first: a claim with no data is harmless, but data with no claim
    // would be unattributed if the ingest failed midway.
    // Per-(anchor, subject) cooldown (indexing.cooldown), after all validation
    // so a rejected payload does not start the clock.
    if (cooldownSeconds > 0) {
      const nowMs = Date.now()
      if (submissionCooldowns.size > 5000) {
        for (const [k, t] of submissionCooldowns) if (t <= nowMs) submissionCooldowns.delete(k)
      }
      const key = `${anchor}|${scopedSubject}`
      if ((submissionCooldowns.get(key) ?? 0) > nowMs) {
        throw skippable('This subject was recently submitted. Please try again later.')
      }
      submissionCooldowns.set(key, nowMs + cooldownSeconds * 1000)
    }

    await insert([...scoped].map((iri) => `<${anchorOrigin}> octo:claims <${iri}> .`).join('\n'))
    await ingestBlobject(submitted, { instance: inst, access: effectiveAccess, claimed: true, ...(reconcile !== undefined ? { reconcile } : {}) })
  }
  const submitBlobject = (blobject, opts = {}) => runSubmitBlobject(blobject, opts)

  // `rateCheck` is internal, as on runSubmitBlobject: indexBatch's memoized
  // check spends one rate token per origin per batch.
  const runHandler = async (uri, harmonizer, requestingOrigin, config, rateCheck = checkIndexingRateLimit) => {
    const {
      instance: inst,
      // serverName identifies this relay (from config.js). No longer consumed by
      // verifiedOrigin (the old per-service content check was removed; robots
      // directives are resolved by resolveIndexPolicy below); threaded
      // through for the future index-policy work — see #221.
      serverName,
      queryBoolean: configQueryBoolean,
      verifyOrigin: verifyOriginOverride,
      policyMode: policyModeOverride,
      policyCheck,
      feedApproved,
      // Per-call override of the client-level access block, mirroring how
      // verifyOrigin is overridden today.
      access: accessOverride,
      reconcile = true,
      documentRecordSchema: schemaOverride,
    } = config
    const effectiveAccess = accessOverride ? normalizeAccess(accessOverride) : access
    const base = inst || instance
    const policyMode = policyModeOverride ?? defaultPolicyMode
    const active = policyMode === 'active'
    // Active mode: registration is skipped (the gate's other stages still run)
    // and, unless this is a policy check, the requesting origin is the URI's own.
    const verifyOrigin = verifyOriginOverride ?? (active ? async () => true : undefined)
    if (active && !policyCheck) {
      requestingOrigin = new URL(uri).origin
    }
    const callerContext = { policyMode, policyCheck, feedApproved }

    // 1. Parse and normalize URI
    const parsed = parseUri(uri)
    // The ONE origin spelling used for verification, the access gate, rate
    // limiting and storage (#275): no www, no trailing slash. parsed.origin
    // keeps www while parsed.normalized (and so every stored subject) strips
    // it, so verifying against parsed.origin rejected www.foo.com pages of a
    // site registered as foo.com. Lookups still match every spelling — see
    // originVariants in verifyApprovedDomain. The same-origin check below
    // deliberately keeps using the raw parsed.origin.
    const origin = canonicalOrigin(parsed.origin)

    // 2. Same-origin check (when headers are present)
    // Requests from the OP instance itself (e.g. debug tools) skip this check.
    if (requestingOrigin) {
      try {
        if (new URL(requestingOrigin).origin !== new URL(base).origin) {
          validateSameOrigin(parsed, requestingOrigin)
        }
      } catch (_) {
        validateSameOrigin(parsed, requestingOrigin)
      }
    }

    // 3. Single fetch — capture content AND content-type
    const ua = userAgent({ mode: policyMode, instance: base })
    const deletionMode = config.deletionMode ?? deps.deletionMode ?? 'soft'
    // Index-driven deletion triggers (#248 ruling 3). Only pages the store
    // already knows are affected; deleter.handleDeadPage enforces that.
    let response
    try {
      response = await fetch(parsed.normalized, {
        headers: { 'User-Agent': ua }
      })
    } catch (e) {
      // Network error / timeout: an outage must never erase a record.
      await deleter.handleDeadPage(parsed.normalized, { reason: 'unreachable' })
      throw e
    }
    if (response?.status === 404 || response?.status === 410) {
      const res = await deleter.handleDeadPage(parsed.normalized, { reason: 'gone', mode: deletionMode })
      if (res.outcome === 'ignored') {
        throw new Error(`Page not found (HTTP ${response.status}).`)
      }
      return { deleted: true, mode: res.outcome, reason: 'gone' }
    }
    // Withdrawn permission on a known page: delete the same way as 'gone'.
    const withdrawn = async (message) => {
      const res = await deleter.handleDeadPage(parsed.normalized, { reason: 'withdrawn', mode: deletionMode })
      if (res.outcome === 'ignored') throw new Error(message)
      return { deleted: true, mode: res.outcome, reason: 'withdrawn' }
    }
    const content = await response.text()

    // Fail loudly when the origin did not actually give us the page. Must come
    // before harmonization: an interstitial parses cleanly and would otherwise
    // be reported as "Page has not opted in to indexing."
    const blocked = detectBlockedFetch(response, content, ua)
    if (blocked) {
      // 5xx, 403/429 bot-blocks, interstitials: failure counter only, never a delete.
      await deleter.handleDeadPage(parsed.normalized, { reason: 'unreachable' })
      throw new Error(blocked)
    }

    const contentType = response.headers.get('content-type') || 'text/html'
    // One object carries the fetched page through every harmonization in this
    // request; the handler's parsed document is cached on it.
    const source = { content, contentType, document: null }

    // 4. Policy resolution.
    // The probe now runs on EVERY path, including the caller-context opted-in
    // ones (active mode, feed approval): the page's own directives can only be
    // read from a harmonized blobject, so they have to be extracted before any
    // decision. It costs no extra parse — the document is cached on `source`.
    //
    // For remote (URL) harmonizers, probe as 'default' — an attacker-supplied
    // schema must not influence opt-in. Local harmonizer IDs are run as-is so
    // their extracted octothorpes can satisfy implicit opt-in.
    const policyHarmonizer = (typeof harmonizer === 'string' && harmonizer.startsWith('http'))
      ? 'default'
      : harmonizer
    // Kept in the outer scope so the access gate below can hand it to the
    // endorsers, and so step 9 can ingest it directly.
    const policyBlobject = await dispatch(source, policyHarmonizer, parsed.normalized, ua)
    if (!policyBlobject) {
      throw new Error('Harmonization failed — could not extract page metadata.')
    }

    let harmonizerDeclaredOnPage = false
    const policy = resolveIndexPolicy({ blobject: policyBlobject, callerContext })

    // The page's own refusal. It sits ahead of the opt-in check, the access
    // gate and endorsement on purpose: it is not a policy this relay applies
    // but the page's own statement, so no opt-in, registration or endorsement
    // may override it. A denial, never a warning.
    if (policy.refused) {
      return await withdrawn(`Page forbids indexing (${policy.refused}).`)
    }

    if (!policy.optedIn) {
      return await withdrawn('Page has not opted in to indexing.')
    }
    harmonizerDeclaredOnPage = !!policy.harmonizer
    if (policy.harmonizer) {
      harmonizer = policy.harmonizer
    }

    // 5. Access gate (#217). registration decides WHICH check runs:
    //    'registered' -> datastore verification (verifyOrigin dep, injectable)
    //    'open'       -> no verification; blocks.domains applies
    //    'closed'     -> allows.domains only
    // Independent of policyMode/indexingMode, which decides what TRIGGERS
    // indexing rather than what gate it must pass. An injected verifyOrigin
    // (the badge route's `async () => true`) still wins inside 'registered' —
    // it IS the verification function, not a bypass of the gate.
    // 5a. Runtime ban (#310): refused in EVERY registration mode, and not
    // bypassable by an injected verifyOrigin. The profile blocklist keeps its
    // pre-#310 scoping (open mode only, inside checkAccessGate) for compat.
    const exclusion = await isExcluded(origin, {
      blockedDomains: effectiveAccess.blocks?.domains ?? [],
      queryBoolean: configQueryBoolean || queryBoolean,
    })
    if (exclusion.sources.includes('ban')) {
      throw new Error('Origin is banned from this server.')
    }

    const verifyRegistered = () =>
      (verifyOrigin || ((o) => verifiedOrigin(o, {
        queryBoolean: configQueryBoolean || queryBoolean
      })))(origin)

    // Stage 4 input: the endorsers this client injected, plus the page we
    // already fetched. The gate itself decides whether any of it is consulted
    // — a per-call config.access override's endorsement.sources applies here
    // because effectiveAccess is what is passed in.
    // Set only when stage 4 (not registration) admitted this request; threaded
    // to ingestBlobject so recording skips the origin-registration triples.
    let endorsed = false
    const denial = await checkAccessGate(origin, effectiveAccess, verifyRegistered, {
      onEndorsed: () => { endorsed = true },
      endorsers: injectedEndorsers,
      blobject: policyBlobject ?? null,
      content,
      contentType,
      document: source.document ?? null,
    })
    if (denial) return await withdrawn(denial)

    // 6. Rate limiting
    if (!rateCheck(origin)) {
      throw skippable('Rate limit exceeded. Please try again later.')
    }

    // 7. Harmonizer validation
    // Page-declared harmonizers are always trusted (page owner controls their markup).
    // For request-supplied harmonizers:
    //   - With confirmed external origin header: run isHarmonizerAllowed (same-origin or whitelisted)
    //   - Without headers (or instance-origin): only allow local IDs and instance-hosted
    if (!harmonizerDeclaredOnPage) {
      let hasExternalOrigin = false
      if (requestingOrigin) {
        try {
          hasExternalOrigin = new URL(requestingOrigin).origin !== new URL(base).origin
        } catch (_) {
          hasExternalOrigin = true
        }
      }

      if (hasExternalOrigin) {
        if (!isHarmonizerAllowed(harmonizer, requestingOrigin, { instance: base })) {
          throw new Error('Harmonizer not allowed for this origin.')
        }
      } else if (typeof harmonizer === 'string' && harmonizer.startsWith('http')) {
        try {
          if (new URL(harmonizer).origin !== new URL(base).origin) {
            throw new Error('Remote harmonizers require a confirmed origin header.')
          }
        } catch (e) {
          if (e.message === 'Remote harmonizers require a confirmed origin header.') throw e
          throw new Error('Remote harmonizers require a confirmed origin header.')
        }
      }
    }

    // 8. Cooldown
    let isRecentlyIndexed = await recentlyIndexed(parsed.normalized)
    if (isRecentlyIndexed) {
      const w = new Error('This page has been recently indexed.')
      w.isWarning = true
      throw w
    }

    // 9. Final dispatch and ingest
    await recordIndexing(parsed.normalized)
    // Reuse the probe's blobject when the effective harmonizer is identical to
    // the one the probe ran — true unless the page declared its own harmonizer
    // or a remote URL harmonizer was swapped for 'default' in the probe. In the
    // common case this removes the second harmonize entirely; otherwise we
    // re-harmonize against the same cached document, so still no re-parse.
    const blobject = harmonizer === policyHarmonizer
      ? policyBlobject
      : await dispatch(source, harmonizer, parsed.normalized, ua)
    // Active mode (crawler-initiated) never mints octo:verified origins: it skips
    // registration, so it must not manufacture it either (treated like an
    // endorsement-only admission).
    const result = await ingestBlobject(blobject, { instance: base, access: effectiveAccess, endorsed: endorsed || active, reconcile, documentRecordSchema: schemaOverride })
    // A successful index clears unavailable/failure markers (restore).
    if (await queryBoolean(`ASK { { <${parsed.normalized}> octo:unavailable ?x } UNION { <${parsed.normalized}> octo:failCount ?x } }`)) {
      await deleter.restorePage(parsed.normalized)
    }
    return result
  }
  const handler = (uri, harmonizer, requestingOrigin, config) =>
    runHandler(uri, harmonizer, requestingOrigin, config)

  // #180: relay batch. URLs go through the full handler (every gate per item);
  // blobjects through the submission tier. Sequential, never throws per item.
  // Whole-set throws (caller maps to a status): over the cap, and blobjects-only
  // when submissions are off. Item statuses: 'indexed' | 'deleted' | 'warning'
  // (isWarning or skippable: cooldown / rate) | 'error'.
  // Rate limiting counts the batch as one action: each origin/anchor bucket is
  // charged at most once, and a refusal is remembered for the rest of the batch.
  // The one batch engine (#180). `entries` is an ordered list of
  // { kind: 'url', url, harmonizer } | { kind: 'blobject', blobject }; the
  // caller supplies how a blobject is written (submission tier for the relay
  // route, trusted ingest for the programmatic client). Every url goes through
  // runHandler with the per-batch memoized rate check.
  const runBatch = async (entries, { listHarmonizer = 'default', requestingOrigin = null, config = {}, writeBlobject }) => {
    const buckets = new Map()
    const rateCheck = (key) => {
      let k
      try { k = canonicalOrigin(key) } catch { k = key }
      if (!buckets.has(k)) buckets.set(k, checkIndexingRateLimit(k))
      return buckets.get(k)
    }
    const failure = (e) => ({
      status: e?.isWarning || e?.skippable ? 'warning' : 'error',
      error: e?.message ?? String(e),
    })

    const results = []
    for (const entry of entries) {
      if (entry.kind === 'blobject') {
        const url = entry.blobject?.['@id']
        try {
          await writeBlobject(entry.blobject, rateCheck)
          results.push({ url, kind: 'blobject', status: 'indexed' })
        } catch (e) {
          results.push({ url, kind: 'blobject', ...failure(e) })
        }
        continue
      }
      const url = entry.url
      try {
        if (typeof url !== 'string' || !url) throw new Error('Batch url item needs a url string.')
        const res = await runHandler(url, entry.harmonizer ?? listHarmonizer, requestingOrigin, config, rateCheck)
        if (res?.deleted) {
          results.push({ url, kind: 'url', status: 'deleted', mode: res.mode, reason: res.reason })
        } else {
          const warnings = res?.warnings ?? []
          results.push({ url, kind: 'url', status: 'indexed', ...(warnings.length ? { warnings } : {}) })
        }
      } catch (e) {
        results.push({ url, kind: 'url', ...failure(e) })
      }
    }
    return results
  }

  const indexBatch = async ({ urls = [], blobjects = [], harmonizer: listHarmonizer = 'default', reconcile, anchor, token, requestingOrigin = null, fetchImpl } = {}, config = {}) => {
    const cap = maxBatchSizeConfig ?? DEFAULT_MAX_BATCH_SIZE
    const total = urls.length + blobjects.length
    if (total > cap) {
      const e = new Error(`Batch too large: ${total} items exceeds maxBatchSize ${cap}.`)
      e.batchTooLarge = true
      throw e
    }
    const submissionsOn = (submissionsConfig ?? 'never') !== 'never'
    if (blobjects.length && !urls.length && !submissionsOn) {
      throw new Error('This server does not accept blobject submissions (policies.access.submissions).')
    }
    const entries = [
      ...urls.map((raw) => {
        const item = typeof raw === 'string' ? { url: raw } : (raw ?? {})
        return { kind: 'url', url: item.url, harmonizer: item.harmonizer }
      }),
      ...blobjects.map((blobject) => ({ kind: 'blobject', blobject })),
    ]
    return runBatch(entries, {
      listHarmonizer,
      requestingOrigin,
      config,
      writeBlobject: (blobject, rateCheck) =>
        runSubmitBlobject(blobject, { anchor, token, instance: config.instance, fetchImpl, reconcile }, rateCheck),
    })
  }

  // Programmatic (owner-trusted) batch for createClient.batchHarmonize write
  // mode. Core-internal (#359): createClient does not re-expose it, so its only
  // caller is batchHarmonize; it stays on this object only because the indexer
  // is the engine seam (demoted to internal in #359 phase 2). The relay
  // reaches indexBatch through client.indexBatch instead.
  // Same engine as indexBatch; differences: items keep their given
  // order, blobjects go straight to ingestBlobject (no anchor auth, matching
  // indexSource's content path), and no maxBatchSize cap.
  // items: url string | { url, harmonizer? } | { blobject }.
  const indexBatchTrusted = async (items = [], { harmonizer: listHarmonizer = 'default', requestingOrigin = null, reconcile, documentRecordSchema } = {}, config = {}) => {
    const entries = items.map((raw) => {
      const item = typeof raw === 'string' ? { url: raw } : (raw ?? {})
      if (item.blobject) return { kind: 'blobject', blobject: item.blobject }
      return { kind: 'url', url: item.url, harmonizer: item.harmonizer }
    })
    return runBatch(entries, {
      listHarmonizer,
      requestingOrigin,
      config,
      writeBlobject: (blobject) => ingestBlobject(blobject, {
        instance: config.instance,
        ...(reconcile !== undefined ? { reconcile } : {}),
        ...(documentRecordSchema ? { documentRecordSchema } : {}),
      }),
    })
  }

  return {
    handler,
    indexBatch,
    indexBatchTrusted,
    dispatch,
    ingestBlobject,
    submitBlobject,
    handleThorpe,
    handleMention,
    handleWebring,
    isHarmonizerAllowed,
    checkIndexingRateLimit,
    parseRequestBody,
    isURL,
    getAllMentioningUrls,
    getDomainForUrl,
    recentlyIndexed,
    extantTerm,
    extantPage,
    extantMember,
    extantThorpe,
    extantMention,
    createBacklink,
    createOctothorpe,
    createTerm,
    createPage,
    createWebring,
    createWebringMember,
    deleteWebringMember,
    deleter,
    createMention,
    recordIndexing,
    recordProperty,
    recordTitle,
    recordDescription,
    recordImage,
    recordPostDate,
    recordDocumentRecord,
    recordUsage,
    recordCreation,
    resolveSubtype,
    checkIndexingPolicy,
    originEndorsesOrigin,
    checkReciprocalMention,
    checkEndorsement,
    recordEndorsements,
    webringMembers,
  }
}
