# Release Notes: `development` branch

**59 files changed, ~5,660 additions, ~300 deletions** across 6 tracked issues and several untracked improvements.

## Profile consumption: `octothorpes.json` becomes the source of truth -- #217

An instance's identity, policies, and API surface now live in one declarative file, `octothorpes.json`, instead of being split across `.env` and ad hoc config. Every route that used to read `server_name`, `badge_image`, `admin_email`, or `default_handler` from `src/lib/config.js` now reads the equivalent field off `getProfile()`. `.env` is down to secrets (`sparql_*`, `smtp_*`, `robot_email`) plus the `instance` deploy-level override.

**Authored vs. resolved.** `octothorpes.json` is what a site operator writes -- inline arrays, or paths to JSON files for blocklists. `getProfile()` returns the *resolved* profile: paths expanded to arrays, defaults filled in, schema-validated. Nothing downstream of `getProfile()` should ever see a path where an array is expected.

**Shape change.** The old flat shape (`relay`, `name`, `vocabulary.*`, `externalAccounts`, `defaultHarmonizer`, `namedPublishers`, `registrationPolicy`, `indexingMode`) is replaced by a nested `identity` / `policies` / `api` shape:

| old | new |
|---|---|
| `relay` | `identity.instance` |
| `name` | `identity.name` |
| `vocabulary.relationshipSubtypes` | `api.linkTypes` |
| `vocabulary.documentRecord` | `api.documentRecord` |
| `externalAccounts` | `identity.contact` |
| `defaultHarmonizer` | `api.handlers.default` |
| `namedPublishers` | derived (`api.publishers.available`) |
| `registrationPolicy` | `policies.access.registration` (**redefined**: the indexing gate, not a signup policy) |
| `indexingMode` | `policies.indexing.mode` |

**Breaking semantics** -- these are not mechanical renames:
- `policies.access.registration` enum is now `registered` (default) | `open` | `closed`. **`invite` is removed** -- use `closed` + `whitelist.domains`.
- `policies.access.blocks` is no longer a flat array. It is `{ domains, terms }`, and `policies.access.whitelist` is `{ domains }`. Each sub-key accepts either an inline array of strings or a **path to a JSON file** containing one, expanded at load time; the resolved profile always shows the expanded array. `blocks.domains` is the origin gate list (`open` mode only); **`blocks.terms` is a write-time statement filter that applies in every mode**, is not retroactive (#271), and has no read-time counterpart.
- `policies.indexing.mode` enum is now `request` | `active`. **`on-request` is spelled `request`.**
- `createClient({ indexPolicy })` is now `createClient({ indexingMode })`, values `request` | `active`. **`pull` and `registered` are removed** from that enum. `blobject.indexPolicy` (page markup opt-in) is unaffected.
- `api.handlers` is a new sibling of `api.harmonizers`; `api.harmonizers.defaultHandler` moved to `api.handlers.default`.
- The `foaf` prefix is removed; nothing in the shipped vocabulary used it.

**`.env` migration:** delete `server_name`, `badge_image`, `admin_email`, `default_handler` from any deployed `.env` -- they're read from `octothorpes.json` now and are ignored if still set. `.env.example` documents the remaining secrets-plus-`instance` shape.

Affected files: `src/lib/config.js`, `src/lib/profile.js`, `src/lib/emails/alertAdmin.js`, `src/routes/load.js`, `src/routes/index/+server.js`, `src/routes/indexwrapper/+server.js`, `src/routes/badge/+server.js`, `src/routes/register/+page.server.js`, `src/routes/report/+page.server.js`, `src/routes/debug/identity/+server.js`, `src/routes/debug/rolodex/+server.js`, `.env.example`, `octothorpes.json`, `packages/core/profile.js`, `packages/core/resolveProfile.js`, `packages/core/profile.schema.json`.

**Superseded 2026-09-17.** The 2026-09-15 profile review changed several fields described above, and this entry is left as written rather than rewritten. `policies.indexing.frequency` is gone, replaced by `policies.indexing.cooldown` (integer seconds). `api.publishers.named`, `api.handlers.named` and `api.harmonizers.named` are gone; the dirs plus the resolved `available` lists are the whole surface. `api.linkTypes` entries are `{ by, subtype, objects?, label? }` -- the `type` and `path` keys are validation errors, and `path` took the `/get/<path>/<by>` subtype routes with it. `api.documentRecord` entries are `{ predicate, range }` and octo-only. The mapping table's `vocabulary.documentRecord` -> `api.documentRecord` and `vocabulary.relationshipSubtypes` -> `api.linkTypes` rows still hold as renames, but the target shapes have moved. See "Profile review 2026-09-15" below for the current state.

## lewk CSS foundation pilot

Adopted the local **lewk** editorial CSS framework as OP's styling foundation while preserving OP's visual identity. This is a foundation swap, not a redesign: only the visible "frame" of the site (Header, Nav, Footer, layout shell) gets refactored to use lewk primitives; per-component and per-route styles inherit the new tokens via a compatibility shim.

**What changed:**
- **`static/lewk.css`** (new): Copy of `~/dev/lewk/lewk.css` — tokens, layout primitives (`.page`, `.section`, `.split`, `.rails-*`), and components (`.nav`, `.footer`, `.card`, `.cluster`).
- **`static/op-theme.css`** (new, replaces `static/var.css`): Defines `[data-theme="op"]` (maps OP's brand colors — `#011C27`/`#f2f2f2`/`#3c7efb` — to lewk's `--fg`/`--bg`/`--accent`, pins fonts to Instrument Serif / Inter / OCRA) plus a ~30-line compatibility shim aliasing legacy OP tokens (`--txt-color`, `--baseline`, `--sans-stack`, `--txt-*`, `--lead-*`, etc.) to lewk equivalents. Removed `static/var.css`.
- **`src/app.html`**: Added `data-theme="op"` to `<html>`. Stylesheet load order is now `reset → lewk → fonts → op-theme → global`.
- **`src/lib/components/Header.svelte`**: Trimmed inline padding (lewk's body padding handles page gutters); uses `--rule-strong` for the dividing hairline.
- **`src/lib/components/Nav.svelte`**: Replaced the custom grid/list with lewk's `.nav` class on a flat `<nav>`; extends via `.op-nav` to center the row.
- **`src/lib/components/Footer.svelte`**: Applies lewk's `.footer` class; uses `.cluster` for the link row; `.op-footer` overrides ui-typography to keep the existing body-text feel.
- **`src/lib/components/LayoutSidebar.svelte`**: Replaced the ad-hoc flex `.layout` with lewk's `.split split--wide`.
- **`src/routes/+layout.svelte`**: Page container now uses lewk's `.page`; trimmed redundant inline padding.

**Spec:** `docs/superpowers/specs/2026-05-13-lewk-pilot-design.md` (includes the deferred-work checklist for follow-up component/route migrations and token cleanup).

Affected files: `static/lewk.css` (new), `static/op-theme.css` (new), `static/var.css` (deleted), `src/app.html`, `src/lib/components/Header.svelte`, `src/lib/components/Nav.svelte`, `src/lib/components/Footer.svelte`, `src/lib/components/LayoutSidebar.svelte`, `src/routes/+layout.svelte`, `docs/superpowers/specs/2026-05-13-lewk-pilot-design.md` (new).

## Indexing timeout on typed relationships with terms (backport from `main`)

Mirrored the `handleMention` parallelization + write-batching fix shipped on `main` into `packages/core/indexer.js`. `handleMention` now runs all existence checks (`extantPage` for webring, `extantMention`, `extantBacklink`, and one `extantTerm` per term) in parallel via `Promise.all`, then concatenates every conditional write (mention triples, missing term creations, per-term usage timestamps, and the backlink blank node) into a single `INSERT DATA` call. Cuts a 2-term mention from ~7 sequential SPARQL round trips down to 2, keeping production indexing inside the 15s ceiling. Triple-builder helpers (`mentionTriples`, `termTriples`, `usageTriples`, `backlinkTriples`) extracted so the existing `createMention` / `createBacklink` factory exports keep their behavior. Dropped a dead `checkEndorsement` call whose result was never read.

Affected files: `packages/core/indexer.js`, `src/tests/indexing.test.js` (call-count assertions updated to reflect batching, new "should run existence checks in parallel and batch writes into a single insert" test added). All 125 indexing/indexer unit tests pass.

## Backport of main bugfixes into `packages/core`

Forward-ported the bugfix series shipped on `main` today (commits `9712fb8`, `a4838a4`, `1083bb0`, `48e192f`) into the extracted core. On `main` the fixes lived in `src/lib/indexing.js`, `src/lib/harmonizeSource.js`, and `src/lib/queryBuilders.js`; on `development` the equivalent logic lives in `packages/core/`, so the same fixes were applied there.

**What changed:**
- **`packages/core/queryBuilders.js`**: `buildEverythingQuery`'s `OPTIONAL` block now correlates the blank node to the current `?o` via `?blankNode octo:url ?o`, fixing the bug where `data-octothorpes` terms on one relationship were attached to every page-typed octothorpe in the response.
- **`packages/core/indexer.js`**: `extantTerm` now mirrors `extantPage`'s pattern (`<term> rdf:type <octo:Term>`) instead of asking "does any triple have this term URI as object?". Eliminates redundant `createTerm` calls and the post-`bb7144d` infinite-retry on orphaned terms.
- **`packages/core/indexer.js`**: `recordProperty` and `recordPostDate` now use a single atomic `DELETE/INSERT WHERE` SPARQL update with literal escaping (backslash, double-quote, newline, CR, tab). Pre-fix, an INSERT failure after a successful DELETE would wipe the existing value with no replacement.
- **`packages/core/indexer.js`**: `handleWebring` now awaits `createWebring(s)` and correctly extracts `extantMembers` from `bindings[].o.value` (was wrapping the result object in an array, so `newDomains` always re-processed every linked URL).
- **`packages/core/indexer.js`**: `ingestBlobject` hoists `recordTitle/Description/Image/PostDate` above the octothorpes loop, dedupes `harmed.octothorpes` before iterating, and wraps `handleWebring` in a try/catch so webring processing errors can't drop page metadata.
- **`packages/core/harmonizeSource.js`**: Subject scalar handling picks the first non-empty match instead of comma-joining all matches. The schema lists multiple selectors as ordered fallbacks, so pages with multiple distinct sources for the same scalar were getting `image: "url1,url2"` stored as garbage.

Affected files: `packages/core/queryBuilders.js`, `packages/core/indexer.js`, `packages/core/harmonizeSource.js`.

## OP Core alpha extraction -- #178

Extracted OP's framework-agnostic business logic into `packages/core/` as `@octothorpes/core`. The SvelteKit app is unchanged; route handlers now delegate to the extracted modules through thin adapter files.

**What changed:**
- **`src/lib/sparqlClient.js`** (new): Framework-agnostic SPARQL client factory (`createSparqlClient`)
- **`src/lib/queryBuilders.js`** (new): All SPARQL query builders extracted from `sparql.js` (`createQueryBuilders`)
- **`src/lib/multipass.js`** (new): Plain-JS MultiPass builder (`buildMultiPass`), replaces `getMultiPassFromParams` for non-SvelteKit use
- **`src/lib/blobject.js`** (new): `getBlobjectFromResponse` extracted from `converters.js`
- **`src/lib/harmonizers.js`** (new): All local harmonizer schemas extracted from `getHarmonizer.js` (`createHarmonizerRegistry`)
- **`src/lib/api.js`** (new): Full API service layer (`createApi`) with `get()` and `fast.*` methods
- **`packages/core/index.js`** (new): Package entry point with `createClient` factory
- **`packages/core/package.json`** (new): `@octothorpes/core` v0.1.0-alpha.1
- **`scripts/core-test.js`** (new): Standalone proof script; run with `node --env-file=.env scripts/core-test.js`
- **`src/lib/sparql.js`**: Thinned to adapter; delegates to `sparqlClient.js` and `queryBuilders.js`
- **`src/lib/converters.js`**: Thinned to adapter; delegates to `multipass.js` and `blobject.js`
- **`src/lib/getHarmonizer.js`**: Thinned to adapter; delegates to `harmonizers.js`
- **`src/lib/harmonizeSource.js`**: Changed static `getHarmonizer` import to lazy dynamic import so non-Vite environments don't pull in the SvelteKit adapter
- **`src/lib/utils.js`**: Fixed missing `.js` extension on `arrayify` import (broke Node resolution outside Vite)
- **`src/tests/sparqlClient.test.js`** (new): 7 tests
- **`src/tests/api.test.js`** (new): 11 tests
- **`docs/core-api-guide.md`** (new): Developer guide and quick reference

### OP Core alpha — client API extension -- #178 (continued)

Extended `@octothorpes/core` with a unified client API and extracted indexing pipeline.

**What changed:**
- **`packages/core/index.js`**: `createClient` now accepts flat env object for `sparql` config (via `normalizeSparqlConfig`); returns `{ indexSource(), get(), getfast, harmonize(), harmonizer }` with `indexPolicy` support; `get()` takes a flat `{ what, by, ...rest }` params object
- **`packages/core/indexer.js`** (new): Full indexing pipeline extracted as `createIndexer(deps)` factory — all business logic from `src/lib/indexing.js` with injected `insert`, `query`, `queryBoolean`, `queryArray`, `harmonizeSource`, `instance`
- **`src/lib/harmonizers.js`**: Added `list()` to `createHarmonizerRegistry` return value
- **`src/tests/core.test.js`** (new): Tests for `createClient`, `harmonizer.list()`, `op.get()`, `op.indexSource()`
- **`src/tests/indexer.test.js`** (new): Tests for `createIndexer` factory
- **`scripts/core-test.js`**: Updated to use new API (`getfast`, flat `get()`, `harmonizer.list()`)
- **`docs/core-api-guide.md`**: Added route adapter cutover requirements section

## 0. PostDate: User-Defined Page Dates -- #170

Added `octo:postDate` to the OP vocabulary so pages can carry their publication date. The default harmonizer extracts dates from `article:published_time`, `<time datetime>`, `meta[property='octo:postDate']`, and `[data-octodate]`. The `?when` API filter now targets `postDate` instead of the relationship timestamp. New `?created` and `?indexed` API params provide expert access to index timestamps. Blobjects include a new `postDate` field alongside the existing `date`.

**What changed:**
- **`getHarmonizer.js`**: Added postDate selectors to default harmonizer subject schema
- **`harmonizeSource.js`**: Added `getAttribute` fallback in `extractValues` for HTML attributes not exposed as DOM properties
- **`indexing.js`**: Added `recordPostDate` function, called from `handleHTML`
- **`converters.js`**: Parse `?created`/`?indexed` params into MultiPass filters, add `postDate` to blobject output shape
- **`sparql.js`**: Add `?postDate` OPTIONAL to queries, repoint `createDateFilter` to use variable names, add created/indexed filter support
- **Tests**: 26 new tests across harmonizer, indexing, converters, and SPARQL test files

## 0a. Sort on PostDate by Default -- #171

API results now sort by `postDate` first, falling back to the relationship timestamp when `postDate` is null. Uses `ORDER BY DESC(COALESCE(?postDate, ?date))` in `buildSimpleQuery` and `buildEverythingQuery`. The thorpe query (`buildThorpeQuery`) is unchanged since it lists terms, not pages.

**What changed:**
- **`sparql.js`**: Updated ORDER BY in `buildSimpleQuery` and `buildEverythingQuery`
- **Tests**: 1 new test in `sparql.test.js`

## 0b. Display PostDate in UI -- #172

Dates now appear on `/explore`, `/domains/[uri]`, and `/~/[thorpe]` pages. Shows the author's published date (`postDate`) when available, otherwise falls back to indexed date with an "Indexed" prefix. Subtle styling below the URL line.

**What changed:**
- **`src/routes/explore/+page.svelte`**: Date line in blobject and pages results
- **`src/routes/domains/[uri]/+page.server.js`**: Added `postDate` to SPARQL query and data shape
- **`src/routes/domains/[uri]/+page.svelte`**: Date line in page items
- **`src/routes/~/[thorpe]/load.js`**: Added `postDate` and indexed date to SPARQL queries
- **`src/routes/~/[thorpe]/+page.svelte`**: Date line in thorpe and bookmark lists
- **`src/lib/components/ResultCard.svelte`**: New shared component extracted from `/explore` and `/domains/[uri]` pages, encapsulating result card rendering with OCRA font and tightened date spacing

## 1. Terms on Link-Type Octothorpes (Feature) -- #118, PR #187

The biggest feature in this release. Page-to-page relationships (bookmarks, citations, links) can now carry their own hashtag terms, stored as data on the RDF blank node.

**What changed:**
- **Harmonizer** (`harmonizeSource.js`): Extracts terms from a `data-octothorpes` attribute on link-type elements (e.g., `<a rel="octo:bookmarks" data-octothorpes="gadgets,bikes" href="...">`)
- **Indexing** (`indexing.js`): Attaches extracted terms to blank nodes during `handleMention`
- **Converters** (`converters.js`): Parses a new `+thorped` modifier on `[by]` segments, enabling queries like `/get/everything/bookmarked+thorped?o=gadgets` to filter relationships by their attached terms
- **SPARQL** (`sparql.js`): New relation terms filtering in query builder
- **Response formatting**: Blobject output now includes a `terms` array on relationship objects
- **Tests**: New `terms-on-relationships.test.js` plus additions to `converters.test.js`

## 2. Extensible Octothorpe Subtypes (Bugfix + Feature) -- #183, #127

Previously, unrecognized octothorpe subtypes (e.g., `cite`) crashed the server with a SPARQL parse error. The indexer's switch statement hardcoded every subtype.

**What changed:**
- Unrecognized typed octothorpes now fall through safely as mentions instead of crashing
- Guard added for typed octothorpes with missing `uri`
- Octothorpe subtype is now threaded through `handleMention` -> `createBacklink`, so the actual type (`Cite`, `Bookmark`, custom types) is recorded in RDF rather than everything being labeled `Backlink` (fixes #127)
- Applied to both `indexing.js` and the route handler

## 3. Core Extraction / Indexing Refactor -- #178

Significant architectural work toward making OP's business logic framework-agnostic and extractable into `@octothorpes/core`.

**What changed:**
- **`origin.js`**: Decoupled from `$env/static/private`, now accepts `{ serverName, queryBoolean }` as params
- **`uri.js`**: New modular URI validation module supporting HTTP and AT Protocol schemes
- **`indexing.js` / `handler()`**: Consolidated the full validation pipeline (URI parsing, origin verification, rate limiting, harmonizer check, cooldown) into a single `handler()` function
- **`indexwrapper/+server.js`**: Slimmed to a thin HTTP adapter -- parses request, injects config, calls `handler()`, maps errors to HTTP responses
- **Badge route** (`badge/+server.js`): Same treatment -- slimmed, fixed double-counted rate limits and missing handler config
- **`validateSameOrigin`**: Fixed to compare origins (`new URL().origin`) instead of full URLs
- **POST handling**: Normalized URI in response, proper 500 for unexpected errors

## 4. RSS Webring Links Fix -- #153

The Explore page was generating incorrect RSS feed URLs for webring searches (e.g., `/get/everything/thorped/rss?by=in-webring&s=...` instead of `/get/everything/in-webring/rss?s=...`).

**What changed:**
- `RSSFeed.svelte` component fixed to construct correct webring RSS URLs

## 5. JSDOM Selector Case Sensitivity Fix -- #162

JSDOM's CSS selectors were case-sensitive for HTML tag names, causing harmonizers with lowercase selectors like `h2` to throw `SyntaxError` while uppercase `H2` worked.

**What changed:**
- `harmonizeSource.js`: Fixed JSDOM parsing to handle case-insensitive HTML tag selectors
- Test fixtures added (`static/debug/162/`) with lowercase, uppercase, and mixed-case HTML pages plus corresponding harmonizer configs for manual testing

## 6. `recordProperty` and Image Indexing

**What changed:**
- `indexing.js`: `recordTitle` and `recordDescription` abstracted into a generic `recordProperty` function
- Image metadata (`octo:image`) is now actually recorded during indexing (previously extracted by harmonizers but not stored)
- Domain pages (`domains/[uri]/+page.svelte`) updated to display images

## 7. Badge Web Component

New `<octo-badge>` web component added.

**What changed:**
- New `OctoBadge.svelte` component in `src/lib/web-components/octo-badge/`
- New `/badge` API endpoint (`src/routes/badge/+server.js`)
- Compiled component at `static/components/octo-badge.js`
- Badge image assets (`badge_fail.png`, `badge_unregistered.png`)
- Tests in `badge.test.js`

## 8. Domain Pages Overhaul

**What changed:**
- New `+page.server.js` for `domains/[uri]/` -- moves data loading server-side
- Page template simplified, now displays richer domain information including images

## 9. Match-All Object Filtering -- #146

New `match=all` mode for multi-value object queries. Previously, multiple `?o` values were matched with `VALUES` (OR logic). `match=all` instead generates one `octo:octothorpes` triple pattern per object, requiring a page to match every object -- AND logic.

Example: `/get/pages/thorped?o=cats,tacos&match=all` returns only pages tagged with both `#cats` and `#tacos`.

**What changed:**
- **`converters.js`**: `getMultiPassFromParams()` recognizes `match=all` and sets `objects.mode` to `"all"`
- **`sparql.js`**: `buildObjectStatement()` handles `"all"` mode by emitting chained triple patterns instead of a `VALUES` block
- **Tests**: Failing tests then passing tests added in `converters.test.js` and SPARQL integration tests

## 10. Phase 3 Blobject Enrichment -- PR #188

Blobject output previously showed page-type octothorpe relationships only as `{ type: "link", uri: "..." }`, losing the richer subtype and terms data stored in blank nodes. Phase 3 enrichment fetches that metadata in a follow-up SPARQL query and merges it onto the blobject.

**What changed:**
- **`sparql.js`**: New `enrichBlobjectTargets()` function -- a Phase 3 SPARQL query that looks up backlink blank node metadata (subtype + terms) for a set of target URIs, returning merged objects with `type` (`Bookmark`, `Cite`, etc.) and a `terms` array
- **`src/routes/get/[what]/[by]/[[as]]/load.js`**: Calls `enrichBlobjectTargets()` after `getBlobjectFromResponse()`
- **`src/routes/query/+page.server.js`**: Same treatment
- **Tests**: `enrich.test.js` with 7 unit tests covering empty arrays, term-only blobjects, subtype merging, terms merging, mixed blobjects, subtype precedence, and no-terms case

## 12. Button Vocabulary -- #179

Added `octo:button` as a first-class relationship type. Pages can now declare buttons they display using `<a rel="octo:button" href="...">` markup. Buttons are indexed as typed page-to-page relationships (subtype `Button`) and support `data-octothorpes` terms like other relationship types.

**What changed:**
- **`src/lib/getHarmonizer.js`**: Added `button` schema entry to default harmonizer
- **`src/lib/indexing.js`**: Added `button`/`Button` to `subtypeMap`
- **`src/tests/harmonizer.test.js`**: 3 new tests for button extraction
- **`src/tests/indexing.test.js`**: New test for `resolveSubtype('button')`

## 13. On-Page Indexing Policy -- #157

Added on-page indexing consent declarations. Pages can now opt in to indexing without requiring browser Origin headers by embedding `<meta name="octo-policy" content="index">` or `<link rel="octo:index" href="https://octothorp.es/">` in their HTML. This enables indexing from server-side scripts, CLI tools, and platforms that don't send origin headers.

When no Origin header is present, the server fetches the page, runs it through the harmonizer to extract policy fields, and checks for opt-in before proceeding. On-page harmonizer declarations (`octo-harmonizer` meta/link) override the request's `?as=` parameter. Domain registration is still required.

**What changed:**
- **`src/lib/getHarmonizer.js`**: Added `indexPolicy`, `indexServer`, and `indexHarmonizer` selectors to default harmonizer subject schema
- **`src/lib/indexing.js`**: Added `checkIndexingPolicy()` function; updated `handler()` to branch on null `requestingOrigin` -- fetches and harmonizes the page to check policy, skips harmonizer allowlist when no origin header
- **`src/tests/indexing.test.js`**: 14 new tests covering `checkIndexingPolicy` (10 tests) and handler no-origin path (4 tests)

## 14. OP Core Alpha Extraction -- #178

Extracted the framework-agnostic OP business logic into a standalone `@octothorpes/core` package (`packages/core/`). A codeveloper can now install it via git and build feeds or routes in any JS app without SvelteKit. All existing SvelteKit routes are unchanged -- they use thin adapter wrappers that inject config from `$env` and delegate to core.

**What changed:**
- **`src/lib/sparqlClient.js`** (new): `createSparqlClient(config)` factory -- framework-agnostic SPARQL client with no `$env` dependency
- **`src/lib/queryBuilders.js`** (new): `createQueryBuilders(instance, queryArray)` factory -- all SPARQL query builders parameterized on `instance`
- **`src/lib/multipass.js`** (new): `buildMultiPass(what, by, options, instance)` -- plain-JS equivalent of `getMultiPassFromParams`
- **`src/lib/blobject.js`** (new): `getBlobjectFromResponse()` extracted as a pure function
- **`src/lib/harmonizers.js`** (new): `createHarmonizerRegistry(instance)` factory -- all local harmonizer schemas parameterized on `instance`
- **`src/lib/api.js`** (new): `createApi(config)` service layer with `get(what, by, options)` (full MultiPass pipeline) and `fast.*` (direct SPARQL queries)
- **`packages/core/index.js`** (new): `createClient(config)` convenience factory wiring SPARQL + API + harmonizers together
- **`src/lib/sparql.js`**: Refactored to thin adapter -- delegates to `createSparqlClient` and `createQueryBuilders`
- **`src/lib/converters.js`**: Refactored to thin adapter -- delegates to `buildMultiPass` and `getBlobjectFromResponse`
- **`src/lib/getHarmonizer.js`**: Refactored to thin adapter -- delegates to `createHarmonizerRegistry`
- **`src/lib/harmonizeSource.js`**: Removed dead `@sveltejs/kit` import; `getHarmonizer` now lazily loaded so it doesn't break non-Vite consumers
- **`scripts/core-test.js`** (new): Standalone Node.js script proving the full API works outside SvelteKit
- **Tests**: 18 new tests across `sparqlClient.test.js`, `api.test.js`, and additions to `sparql.test.js` and `converters.test.js`

## 11. Debug / Developer Tooling

- **Rolodex** (`debug/rolodex/+server.js`): New debug endpoint for testing indexing speeds across URI pages (renamed from `test-index`)
- **Endpoint selector**: Added to the debug test-index page before rename
- **Umami analytics**: Added tracking script to `app.html`
- **`vercel.json`**: New Vercel configuration file
- **`.worktrees`** added to `.gitignore`

## Relationship Term Storage Migration

**Issue:** Structural fix for terms on relationships
**What changed:** Relationship blank nodes (bookmarks, citations, links with terms) are now anchored on the source page instead of the target page. `createBacklink` inserts `<source> octo:octothorpes _:bn . _:bn octo:url <target>` instead of the reverse. Query builders, subtype filters, relation term filters, and the enrichment pipeline updated to match.
**Files affected:** `packages/core/indexer.js`, `packages/core/queryBuilders.js`, `src/lib/indexing.js`, `src/lib/queryBuilders.js`, `src/lib/sparql.js`
**Breaking:** Existing data in the triplestore with target-anchored blank nodes will not be queryable via the new filters. Pages must be re-indexed.

## #118 — Dedicated `?rt` parameter for relationship term filtering

Replaced the `+thorped` URL modifier with a dedicated `?rt` query parameter. Relationship terms are now filtered via `?rt=term1,term2` on link-type queries (`bookmarked`, `backlinked`, `cited`, `linked`, `mentioned`). The `?o` parameter always means target page/term, and `?rt` can be used without `?s` or `?o`. When both a subtype and relationship terms are present, the SPARQL filter constrains a single blank node (ensuring "bookmarks with this term" rather than "bookmarks on a page with this term somewhere").

**Files changed:**
- `packages/core/multipass.js` / `src/lib/multipass.js` — Parse `?rt`, remove `+thorped`
- `packages/core/queryBuilders.js` / `src/lib/queryBuilders.js` — Merge filters, relax guard
- `src/lib/converters.js` — Pass `rt` from URL params
- `src/lib/web-components/shared/octo-store.js` — Accept `rt` in web components
- `src/routes/debug/api-check/+server.js` — Add `rt` test coverage
- `docs/testing/terms-on-relationships-guide.md` — Updated examples

---

Everything above is part of v0.6, and below will be released with 0.7
## Core Package Cutover

- Added missing exports to `octothorpes`: `badgeVariant`, `determineBadgeUri`, `remoteHarmonizer`, `verifyApprovedDomain`, `createEnrichBlobjectTargets`, plus additional utils and origin functions
- Ported publisher system to core: `publish.js`, `publishers.js`, `createPublisherRegistry`
- Wired publisher system into `createClient` (`op.get()` now supports `as` parameter for publishers)
- Rewired all `src/routes/` and `src/tests/` imports from `$lib/` to `octothorpes`
- Converted `src/lib/sparql.js`, `src/lib/converters.js`, `src/lib/getHarmonizer.js`, `src/lib/indexing.js` to thin adapters
- Kept `src/lib/utils.js` and `src/lib/arrayify.js` as client-safe shims for Svelte components
- Deleted 19 duplicate `src/lib/` files (including `assert.js` dead code)
- Deleted `docs/core-package-gaps.md` (replaced by `src/tests/exports.test.js`)
- Bumped package version to 0.2.0

**Files affected:** `packages/core/index.js`, `packages/core/blobject.js`, `packages/core/publish.js` (new), `packages/core/publishers.js` (new), `packages/core/package.json`, `src/lib/sparql.js`, `src/lib/converters.js`, `src/lib/getHarmonizer.js`, `src/lib/indexing.js`, all `src/routes/` files, all `src/tests/` files, 19 files deleted from `src/lib/`

## Custom Publisher Registration

- `createClient()` now accepts a `publishers` config to register custom publishers at client creation time
- Publishers follow a standard format: a `resolver.json` (manifest with `@context`, `@id`, `contentType`, `meta`, and `schema`) and a `renderer.js` that imports its resolver and exports a single default object with a `render` function
- Core's `register()` auto-detects flat shape (resolver fields at top level) vs explicit shape and normalizes accordingly
- Added `src/lib/publishers/index.js` — a Vite `import.meta.glob` adapter that auto-discovers publishers from `src/lib/publishers/*/renderer.js`
- Added semble publisher (`network.cosmik.card` format) as the first custom publisher example
- Updated `debug/core` route to load all custom publishers via the adapter — new publishers slot in by adding a directory

**Files affected:** `packages/core/index.js`, `packages/core/publishers.js`, `src/lib/publishers/index.js` (new), `src/lib/publishers/semble/resolver.json` (new), `src/lib/publishers/semble/renderer.js` (new), `src/routes/debug/core/+server.js`, `src/tests/core.test.js`, `src/tests/publish-core.test.js`

## AT Protocol Publish PoC

### `prepare()` method on Core client
- Added `prepare()` method to OP Core client — protocol-agnostic publisher formatting with optional protocol assertion (`packages/core/index.js`)
- Tests added to `src/tests/publish-core.test.js`

## Pluggable Handler System

- Extracted `ingestBlobject` from `handleHTML` — generic storage pipeline for any content type
- Added `createHandlerRegistry` with mode-keyed lookup and content-type dispatch
- Created HTML handler (`packages/core/handlers/html/`) wrapping `harmonizeSource`
- Handler registry wired into `createClient({ handlers })` for custom handler registration
- Added `register()` and `getHarmonizersForMode()` to harmonizer registry
- Handler dispatch in indexer selects handler by harmonizer mode, content-type fallback, html default
- Added SvelteKit glob adapter for custom handlers (`src/lib/handlers/index.js`)

**Files affected:** `packages/core/indexer.js`, `packages/core/handlerRegistry.js` (new), `packages/core/handlers/html/` (new), `packages/core/harmonizers.js`, `packages/core/index.js`, `src/lib/handlers/index.js` (new)

## JSON Handler

- Added `packages/core/handlers/json/` — first non-HTML handler, registered as a built-in alongside HTML
- Extracts metadata from JSON content using dot-notation paths (e.g. `data.attributes.title`)
- Three rule forms: bare string (`"title"`), fallback array (`["title", "og_title"]`), object with transforms (`{ path: "tags_csv", postProcess: { method: "split", params: "," } }`)
- Auto-expands arrays: a path resolving to `["a", "b", "c"]` produces three values
- Same schema shape as HTML harmonizers (`subject`, `hashtag`, `link`, `bookmark`, etc.) — only the extraction mechanism differs
- Supports `postProcess` (regex, split, trim, substring) and `filterResults` (regex, contains, exclude, startsWith, endsWith)
- Content types: `application/json`, `application/ld+json`, `application/feed+json`

**Files affected:** `packages/core/handlers/json/schema.json` (new), `packages/core/handlers/json/handler.js` (new), `packages/core/index.js`

## On-page indexing policy fix (untracked)

Fixed two bugs in the indexing pipeline related to the on-page policy check (the path where a page opts in to indexing via `<meta name="octo-policy" content="index">` or `<link rel="octo:index">`).

- **GET handler now reads the actual `Origin` HTTP header** instead of manufacturing one from the URI. Previously, `indexwrapper/+server.js` passed `parsed.origin` (the URI's own origin) as `requestingOrigin`, so the on-page policy check path in `handler()` was unreachable via GET requests.
- **Eliminated double fetch in `handler()`.** When no origin header is present, the page was fetched once for the policy check and then fetched again for indexing. Now the HTML from the policy fetch is saved and reused.

**Files affected:** `src/routes/indexwrapper/+server.js`, `packages/core/indexer.js`
**Port instructions:** `docs/plans/on-page-policy-fix-for-main.md`

## On-page policy enforcement — port from main (untracked)

Ported the on-page policy security model from `main` into the development branch's core package and tightened it further. The on-page policy check now always runs as the primary gate for indexing; default harmonizer policy cannot be overridden by a remote harmonizer; origin/referer headers provide two additional guards (same-origin check and harmonizer allowance).

- **Consolidated opt-in signals** into a single `indexPolicy` harmonizer field. `<meta name="octo-policy">`, `<link rel="octo:index">`, `<link rel="preload">` pointing at the instance, and `<img src="...badge">` pointing at the instance all feed one field. Removed the separate `indexServer` property.
- **`checkIndexingPolicy` accepts octothorpes as implicit opt-in.** Any non-empty `octothorpes` array (from `<octo-thorpe>` or related markup) counts as opt-in even without an explicit `indexPolicy` value.
- **Restructured `handler()` pipeline** in `packages/core/indexer.js`:
  - Same-origin check runs only when the request carries an external origin header (instance-origin treated as headerless).
  - Policy check always runs, using the default harmonizer for remote-URL harmonizers so attacker-controlled harmonizers cannot disable the gate.
  - New harmonizer validation branches: page-declared > external-origin allowance list > remote harmonizer rejected without confirmed external origin.
  - HTML prefetched for the policy check is reused by the handler dispatch (no double fetch).
- **Badge route** no longer passes the page URL as `requestingOrigin`. Badge requests are treated as headerless; the on-page policy check handles authorization.
- **Tests:** new coverage for consolidated `indexPolicy` selectors, octothorpes-as-opt-in, headerless remote-harmonizer rejection, instance-origin-as-headerless, and a malicious-harmonizer defense suite.

**Files affected:** `packages/core/harmonizers.js`, `packages/core/indexer.js`, `src/routes/badge/+server.js`, `src/routes/indexwrapper/+server.js`, `src/tests/indexing.test.js`, `src/tests/badge-route.test.js`
**Plan:** `docs/plans/on-page-policy-fix-for-development.md`

## Web components default `server` to the script's source origin (untracked)

Web components no longer require an explicit `server` attribute. The default for `server` now uses `new URL(import.meta.url).origin`, so a component loaded from `https://myserver.example/components/octo-thorpe.js` will query `https://myserver.example` automatically. The attribute is still accepted as an override for cross-server usage. Applies to `<octo-thorpe>`, `<octo-backlinks>`, `<octo-badge>`, and the shared component template/store.

**Files affected:** `src/lib/web-components/octo-thorpe/OctoThorpe.svelte`, `src/lib/web-components/octo-backlinks/OctoBacklinks.svelte`, `src/lib/web-components/octo-badge/OctoBadge.svelte`, `src/lib/web-components/shared/COMPONENT_TEMPLATE.svelte`, `src/lib/web-components/shared/octo-store.js`

**Docs/demo updates:** `doctothorpes/button-indexing.md`, `doctothorpes/component-reference.md`, `octodemo/needswork/web-components.md` (also updated to document `<octo-thorpe>` text-content syntax + `nopreload` attribute parity with `tags.js`).

## `prepare()` made protocol-agnostic (Wave 0b)

- **`prepare()` no longer takes a `protocol` option and no longer returns a `collection` field.** It now returns `meta` (the full publisher meta object) instead, so any bridge or consumer can pull what it needs (e.g. `result.meta.lexicon` for ATProto, `result.meta.name` for display). Removes the ATProto-shaped assumption baked into the previous signature.

**Files affected:** `packages/core/index.js`, `src/tests/publish-core.test.js`
**Plan:** `docs/plans/point7/2026-05-19-generic-prepare.md`

## Generic Handler Pipeline

The indexer pipeline is now fully generic over content type. `handler()` orchestrates
the same fetch / policy / verify / rate-limit / cooldown / ingest sequence regardless
of source format; all parsing happens through a handler resolved from the registry.

- `resolveIndexPolicy({ blobject, callerContext })` replaces inline policy logic and
  honors caller-context overrides: `policyMode: 'active'` and `feedApproved: true`
  short-circuit the per-page check. `checkIndexingPolicy` is kept as a thin
  blobject-only alias for existing callers.
- `handler()` now does a single fetch (capturing content-type) and routes both the
  policy probe and the final ingest through a new `dispatch` helper on the indexer
  instance (`dispatch(content, contentType, harmonizer, uri)`). Resolution order is
  harmonizer `mode` > content-type > `html` fallback.
- `createClient({ indexPolicy: 'active' })` now bypasses the on-page opt-in gate as
  well as origin verification — the two pieces of the `'active'` mode are wired
  together end to end.
- `harmonizeSource` now accepts a pre-resolved harmonizer schema object in addition to
  a string ID/URL (additive — string callers unchanged). This fixes a latent crash on
  the real `createClient` HTML path, where `dispatch` resolves the harmonizer before
  calling the handler.
- `handleHTML` is removed from `packages/core/indexer.js`, the `createClient`
  `harmonizeSource` injection, and the `src/lib/indexing.js` re-export. `dispatch` is
  the single entry point for content → blobject.

**Follow-up (not in this change):** `src/lib/indexing.js` still builds its indexer
without a `handlerRegistry`, so the three SvelteKit routes importing `handler` from it
(`indexwrapper`, `badge`, `debug/rolodex`) need migration to call core (`createClient`)
or to wire a registry. Tracked in `docs/plans/point7/halfbaked/sveltekit-handler-dispatch-wiring.md`.

**Files affected:** `packages/core/indexer.js`, `packages/core/index.js`, `packages/core/harmonizeSource.js`, `src/lib/indexing.js`, `src/tests/indexer.test.js`, `src/tests/indexing.test.js`, `src/tests/client-policy.test.js` (new)
**Plan:** `docs/plans/point7/2026-05-27-generic-handler-pipeline.md`
## Removed obsolete `verifiyContent` origin check (#220, follow-up #221)

Stripped the obsolete `verifiyContent` function from `packages/core/origin.js`. It performed two hardcoded checks (a `serverName === "Bear Blog"` opt-in meta marker and a robots `nofollow`+`noindex` refusal) and required a `serverName` config var that is no longer threaded through the pipeline — `verifiedOrigin` threw at the destructure when called without it.

- **`verifiedOrigin`** no longer takes `serverName`; it delegates directly to `verifyApprovedDomain`. Signature defaults to `{}` so a bare `verifiedOrigin(origin)` call no longer throws.
- **Dropped `serverName`** from all call sites and config threading: `indexer.js` handler, `createClient`'s `handlerConfig` in `index.js`, and the badge / indexwrapper / rolodex routes (including the now-unused `server_name` config imports).
- **Removed `verifiyContent`** from the package export barrel and the exports test; removed the Bear Blog content-verification test.
- **Filed #221** to re-implement the two dropped behaviors properly: the Bear Blog marker as a custom index-policy harmonizer, and robots nofollow/noindex as part of the active indexing policy definition (stubbed, needs design).

**Files affected:** `packages/core/origin.js`, `packages/core/index.js`, `packages/core/indexer.js`, `src/routes/badge/+server.js`, `src/routes/indexwrapper/+server.js`, `src/routes/debug/rolodex/+server.js`, `src/tests/indexing.test.js`, `src/tests/exports.test.js`

## XML handler with RSS/Atom support

New XML handler (`packages/core/handlers/xml/handler.js`) harmonizes RSS, Atom, and generic XML into blobjects via `fast-xml-parser` plus the JSON handler's `extractValues` extraction engine. Feed sources are marked implicitly opted-in (`indexPolicy: 'index'`), so origin-verified feeds index without per-item markers. No `indexer.js` changes were needed — the handler is purely additive on top of the generic handler pipeline (the proof the pipeline refactor was complete).

- **Registered as built-in `'xml'`** in both `createDefaultHandlerRegistry` (standalone `harmonizeSource`) and `createClient`'s registry, with content types `application/xml`, `text/xml`, `application/rss+xml`, `application/atom+xml`.
- **Generalized `resolvePath`** (json handler) to map a key across mid-path arrays, so repeated XML tags (`rss.channel.item.link`) — and JSON arrays-of-objects — auto-expand. A numeric path segment still indexes the array directly. This also fixes schema-org's `image.url` fallback against image arrays.
- **`harmonize` is async** so a missing schema surfaces as a rejected promise (the indexing pipeline awaits handlers).
- **Built-in `rss` harmonizer** ships in `packages/core/harmonizers.js` (`mode: 'xml'`), usable via `client.harmonizer.getHarmonizer('rss')` without callers passing a schema.
- Added `fast-xml-parser` dependency.

**Files affected:** `packages/core/handlers/xml/handler.js` (new), `packages/core/handlers/json/handler.js`, `packages/core/index.js`, `packages/core/harmonizers.js`, `package.json`, `package-lock.json`, `src/tests/xmlHandler.test.js` (new), `src/tests/rss-e2e.test.js` (new), `src/tests/handlerRegistry.test.js`, `src/tests/core.test.js`
**Plan:** `docs/plans/point7/2026-05-27-xml-handler.md`

## Unify handler registry across the whole indexing path

Closed a gap where custom and default handlers were only honored on the fetch-path. `createClient`'s `harmonize` now forwards the client's `handlerRegistry` to `harmonizeSource`, so a client's configured `defaultHandler` and any `config.handlers` are used on the content-path too (`client.harmonize()` and `indexSource({ content })`) — previously these fell through to a process-wide html-default singleton, making custom handlers invisible to content-path harmonization.

- **`createClient.harmonize`** binds the client registry (override via `options.handlerRegistry`); `handlerRegistry` is now built before `harmonize` so the convenience helper and the indexer share one registry.
- **`src/lib/indexing.js`** brought up to date: builds a single `handlerRegistry` with a configurable default (new optional `default_handler` env), injects an instance-bound `getHarmonizer` into the indexer (it injected none before, so json/xml harmonizers couldn't resolve on the fetch-path), and exports a content-path `harmonize` bound to the same registry/lookup.
- **`default_handler`** added to `src/lib/config.js` (optional; falls back to `'html'`).

**Follow-up (not in this change):** the transitional live `/index` route (`src/routes/index/+server.js`) still calls the standalone `harmonizeSource` singleton at its content-path. It can adopt `harmonize` from `$lib/indexing.js` to fully unify the relay's content extraction with the shared registry. Left untouched to avoid disturbing the in-progress handler-pipeline work on that route.

**Files affected:** `packages/core/index.js`, `src/lib/indexing.js`, `src/lib/config.js`, `src/tests/core.test.js`

## Named harmonizers work with all handlers on the content-path

`harmonizeSource` now resolves a named/URL harmonizer id to its schema object up
front and derives the handler mode from the resolved harmonizer's `mode` —
mirroring what the indexer's `dispatch` already does on the fetch-path.
Previously only the HTML handler self-resolved a string id; passing a string like
`rss` to `harmonizeSource` (or `client.harmonize` / `indexSource({ content })`)
would reach the JSON/XML handlers unresolved and fail. The content-path and
fetch-path now behave identically for named harmonizers, and the HTML handler's
internal resolution becomes a redundant fallback rather than a special case.

**Files affected:** `packages/core/index.js`, `src/tests/core.test.js`

## iCalendar handler + calendar demo pipeline

Adds a production-ready `calendar` handler (`@octothorpes/core`) that harmonizes a
single iCalendar VEVENT into a blobject: subject `@id` is a dereferenceable
`feedUrl#UID` fragment URL, `SUMMARY/DESCRIPTION/DTSTART/DTEND/LOCATION` map to
blobject fields (dates normalized to ISO 8601), `CATEGORIES` become hashtag
octothorpes, and a single `{ type: 'link', uri: feedUrl }` octothorpe wires each
event to its calendar (surfaced via OP's bidirectional `backlinked` side — no
separate container record). The handler parses the iCalendar grammar and
delegates field extraction to the JSON engine, mirroring the XML handler, and
marks events `indexPolicy: 'index'` (feed items are implicitly opted in). Ships a
default `vevent` harmonizer.

A demo extension to `debug/orchestra-pit/paste` resolves a public Google Calendar
`?cid=` URL (or a direct `.ics` URL) to its feed, splits VEVENTs, harmonizes each,
and accumulates results client-side into one flat, provenance-tagged JSON feed
across multiple calendars. Preview only — nothing is written to the triplestore.

**Files affected:** `packages/core/handlers/calendar/{parse,handler}.js`,
`packages/core/harmonizers.js`, `packages/core/index.js`,
`src/routes/debug/orchestra-pit/paste/{+page.server.js,+page.svelte,calendarPipeline.js}`,
tests under `src/tests/calendar*.test.js`.

## ICS publisher + relaxed calendar-URL validation

Added a built-in **`ics`** publisher and loosened the calendar paste demo so it accepts any URL that actually serves iCalendar.

**What changed:**
- **`packages/core/publishers.js`**: New `ics` built-in in `createPublisherRegistry()` — the inverse of the calendar handler. Resolver maps blobjects → VEVENT items (`uid`←`@id`, `summary`←`title`, `start`←`startDate`‖`date`, optional `end`/`description`/`location`/`url`, `categories`←`octothorpes` via `extractTags`); `render` emits a spec-correct `VCALENDAR` with ISO→iCalendar date formatting (datetime `…Z` and date-only `VALUE=DATE` shapes), TEXT escaping (inverse of the parser's unescape), 75-octet line folding with leading-space continuation, and CRLF endings. Items with no date fail `required` and drop out. `contentType: text/calendar`; flows through the existing generic `[[as]]` path with no route changes. Live: `GET /get/everything/thorped/ics?o=demo`.
- **`src/routes/debug/orchestra-pit/paste/calendarPipeline.js`**: `resolveCalendarUrl` no longer gates on a `.ics` path extension — any valid URL passes through unchanged (the Google `?cid=` rewrite still applies); it only throws on an unparseable URL. `runCalendarUrl` now validates the fetched *body* (`BEGIN:VCALENDAR`) and throws `Fetched content is not an iCalendar feed (no BEGIN:VCALENDAR): <url>` otherwise, so non-calendar URLs fail on content rather than on their name.
- **`.claude/skills/octothorpes/publishers.md`**: Rewrote the stale publishers sub-skill (it still described the removed `/src/lib/publish/` layout) into an accurate publisher-authoring guide — the core engine/registry split, the `{schema, contentType, meta, render}` contract, the resolver-maps-fields / render-owns-syntax boundary, built-in vs site-defined paths, route flow, and a testing recipe, using the new `ics` publisher as the worked example.

**Follow-ups filed:** #226 (site-defined event-only ICS publisher filtering `octo:type=event`, using `postDate`) and #227 (site-defined `readable` publisher via Readability.js).

**Files affected:** `packages/core/publishers.js`, `src/tests/publish-core.test.js` (15 new ICS tests), `src/routes/debug/orchestra-pit/paste/calendarPipeline.js`, `src/tests/calendarPipeline.test.js`, `.claude/skills/octothorpes/publishers.md`. Suites green: `publish-core.test.js` 63, `calendarPipeline.test.js` 7.

## `readable` publisher (Readability.js) — first async, network-backed publisher (#227)

A site-defined publisher exposed as `?as=readable` that runs Mozilla Readability over each result URI and returns reader-mode content as JSON. This is the first publisher that does per-item network I/O, so it also established the **async-render convention** for the system.

**What changed:**
- **`src/lib/publishers/readable/{resolver.json,renderer.js}`** (new): resolver maps `@id`→`url` (required) plus `title`/`description`; `render` is `async (items, meta, { fetch }) => …`, fetches each URL with the injected fetch, parses with `linkedom`, and runs `Readability` to emit `{ url, title, byline, excerpt, content, textContent, length, siteName }` per item. Concurrency capped at 5, item count at 20; each item is wrapped in try/catch and degrades a failed fetch/parse to a `{ url, error }` stub rather than failing the whole feed.
- **`src/routes/get/[what]/[by]/[[as]]/load.js`**: the generic publisher dispatch now `await`s render and passes SvelteKit's request-scoped `fetch` as a third arg — `await publisher.render(items, channel, { fetch })`. Backward-compatible: the existing synchronous publishers (rss2/ics/bluesky/standardSiteDocument) are unaffected (awaiting a non-promise is a no-op; the extra arg is ignored).
- **Dependencies**: added `@mozilla/readability` and `linkedom`. linkedom (not jsdom) because jsdom 24's nwsapi rejects Readability 0.6.0's comma-joined selectors (`h1,h2`).
- **`.claude/skills/octothorpes/publishers.md`**: documented the async-render + injected-`fetch` convention and the flat-vs-registered resolver-schema footgun, both surfaced by authoring this publisher from the skill alone.

Built by a fresh agent working only from the publishers sub-skill, as a live test of that skill; the friction it hit drove the two skill clarifications above.

**Files affected:** `src/lib/publishers/readable/resolver.json` (new), `src/lib/publishers/readable/renderer.js` (new), `src/routes/get/[what]/[by]/[[as]]/load.js`, `src/tests/readable-publisher.test.js` (new, 13 tests), `package.json`, `package-lock.json`, `.claude/skills/octothorpes/publishers.md`. Live: `curl "http://localhost:5173/get/everything/thorped/readable?o=demo"`.

## Publisher key rename: `.schema` → `.resolver` (footgun removal)

Renamed the publisher-object field that holds the resolver from `schema` to `resolver`, eliminating the name collision flagged in the publishers sub-skill. Previously a publisher's `.schema` *was* the resolver while a resolver's `.schema` was the field map, so reaching the field map meant `pub.schema.schema` and it was easy to pass the wrong level to `publish()`. Now `.schema` means exactly one thing — the field map inside a resolver — and the publisher stores the resolver under `.resolver`. The two-level structure is unchanged (resolvers and renderers each keep their own `meta`); only the key name changed. The transform engine (`publish.js` / `resolve`) is untouched — it still destructures `const { schema } = resolver`.

**What changed:**
- **`packages/core/publishers.js`**: the four built-in publisher objects (`rss2`, `standardSiteDocument`, `bluesky`, `ics`) now use `resolver:` instead of `schema:`; `register()` re-wraps the flat shape into `{ resolver, contentType, meta, render }`, validates `normalized.resolver`, and throws `Publisher must have resolver, contentType, and render`. (Also fixed `rss2`'s `@context`, which was the RSS 1.0 namespace `http://purl.org/rss/1.0/` on a publisher that renders `version="2.0"` — now `https://www.rssboard.org/rss-specification`.)
- **`packages/core/index.js`**: `get`, the `publish` client helper, and `prepare` now read `pub.resolver`.
- **`src/routes/get/[what]/[by]/[[as]]/load.js`**: dispatch reads `publisher.resolver`.
- **`.claude/skills/octothorpes/publishers.md`**: contract block, footgun section, route-flow line, and testing recipe updated to `.resolver`; added a one-line note that `.schema` is now unambiguously the field map.
- **Tests**: `publish-core.test.js`, `publish.test.js`, `readable-publisher.test.js`, and `core.test.js` updated to read `pub.resolver` and register with the `resolver:` key.

**Files affected:** `packages/core/publishers.js`, `packages/core/index.js`, `src/routes/get/[what]/[by]/[[as]]/load.js`, `.claude/skills/octothorpes/publishers.md`, `src/tests/publish-core.test.js`, `src/tests/publish.test.js`, `src/tests/readable-publisher.test.js`, `src/tests/core.test.js`. Full suite green: 852 passed, 11 skipped.

## Fix: rss2 channel defaults were unreachable on the get/publish/prepare paths

`rss2.meta` stores its channel defaults nested (`{ name, channel: { title, description, link } }`), but `rss2Render` read them flat (`channel.title`). Only the HTTP route worked, because it builds a flat per-request channel object; the core client methods (`get`, `publish`, `prepare`) pass the nested `pub.meta` straight through, so `channel.title` resolved to `undefined` and the feed rendered with a blank `<channel>` (no title/link/description). In particular `op.publish(data, 'rss')` with no meta override produced an unusable feed.

**Fix (RSS-specific, defaults stay on the publisher):** `rss2Render` now normalizes its second arg to accept either shape — `const channel = feedMeta?.channel ?? feedMeta ?? {}`. The static defaults remain stored on `rss2.meta.channel` and are now reachable on every path; the route is unaffected (it passes a flat object with no `.channel` key, which falls through to the flat branch), and the route's `publisher.meta?.channel` discriminator still works since the nested meta shape is unchanged.

**Files affected:** `packages/core/publishers.js` (`rss2Render`), `src/tests/publish-core.test.js` (+1 test: nested-`pub.meta` fallback renders the static channel defaults). Full suite green: 853 passed, 11 skipped.

## Publisher output envelope — first-class feed-level wrapper with declared defaults

Generalized the ad-hoc per-publisher feed-metadata handling (RSS `meta.channel`, ICS `feedMeta.calendar.name`) into a single **envelope** concept. A publisher may declare an optional `envelope` of default wrapper values in the canonical vocabulary `{ title, link, description, date }`; a shared `resolveEnvelope(publisher, overrides)` merges per-request overrides over those defaults (and returns `undefined` for per-record publishers). The HTTP route and the feed-producing client methods `client.get`/`publish` call this one helper, so `render` always receives a resolved envelope and no longer normalizes shapes. `client.prepare` is deliberately excluded — it serves per-record publishers (no envelope) and stays a pure per-record composer. This un-overloads `meta` (now publisher identity only) and removes the earlier `rss2Render` shape band-aid. Publishers are not public yet, so this is a deliberate breaking change to the publisher object shape.

**What changed:**
- **`packages/core/publishers.js`**: new top-level `resolveEnvelope` export; `rss2` moves its channel defaults from `meta.channel` to `envelope` and `rss2Render` reads the resolved envelope; `ics` gains a default `envelope.title` (`Octothorpes Calendar`) rendered as `X-WR-CALNAME`; `register()` carries `envelope` through flat-shape normalization.
- **`packages/core/index.js`**: re-exports `resolveEnvelope`; `get`/`publish` resolve envelopes. `publish`'s third arg is now per-request overrides. `prepare` is unchanged.
- **`src/routes/get/[what]/[by]/[[as]]/load.js`**: the default publisher case builds canonical overrides and calls `resolveEnvelope` (replacing the `publisher.meta?.channel` discriminator). ICS feeds now carry a calendar name via the route, which they never did before.
- **`.claude/skills/octothorpes/publishers.md`**: documented the envelope concept.

**Files affected:** `packages/core/publishers.js`, `packages/core/index.js`, `src/routes/get/[what]/[by]/[[as]]/load.js`, `.claude/skills/octothorpes/publishers.md`, `src/tests/publish-core.test.js`, `src/tests/publish.test.js`, `src/tests/core.test.js`.

## /get endpoint modernized over core; pubDefs/requires render contract

The SvelteKit `/get/[what]/[by]/[[as]]` route is now a thin adapter over core's `client.get`. The duplicated inline `$lib/sparql.js` query path and the legacy `?as=rss` rssify branch are deleted; `?as=rss` now flows to the `rss2` publisher (valid RSS, envelope-driven). Core owns all querying + publishing; the route owns only HTTP transport (Response, `Content-Type` from the publisher registry, CORS).

`client.get` and `client.publish` are unified on a single render contract: `assertRequires(pub, pubDefs)` → `resolveEnvelope` → `await render(items, envelope, pubDefs)`. The per-invocation **`pubDefs`** bag carries capabilities under `pubDefs.utils` (e.g. the request-scoped `fetch`) and request data at top level (e.g. `link`); publishers may declare **`requires`** (extra input keys), validated by the new `assertRequires`. The canonical envelope vocab is `{ title, link, description, feedDate }` — the feed-level date key was renamed `date` → **`feedDate`** to disambiguate it from the per-record `date` that blobjects/items carry (the resolver maps the latter to each item's `pubDate`); `requires` is the extension point for anything beyond the canonical set. `feedDate` defaults to now in **both** `client.get` and `client.publish` when the caller doesn't supply it (an explicit `pubDefs.feedDate` still wins). `client.publish`'s third arg is renamed `overrides` → `pubDefs` and it is now async — closing a latent gap where `publish` could not feed `fetch` to async publishers like `readable`, and previously emitted a date-less feed. `prepare()` is unchanged (per-record, no envelope).

**What changed:**
- **`packages/core/publishers.js`**: new `assertRequires` export.
- **`packages/core/api.js`**: `api.get` surfaces `multiPass` on its normal return.
- **`packages/core/index.js`**: re-exports `assertRequires`; `client.get`/`client.publish` rewritten to the single render contract (pubDefs, requires, canonical-key envelope overlay, awaited 3-arg render); `client.get` returns payload only; `prepare` untouched.
- **`src/lib/converters.js`**: new `getQueryOptions(url)`.
- **`src/lib/op.js`**: new shared `createClient` instance (env + site publishers) for the read path.
- **`src/routes/get/[what]/[by]/[[as]]/{load.js,+server.js}`**: collapsed to a thin adapter + pure transport; inline query path and legacy rss branch removed.
- **`src/lib/publishers/readable/renderer.js`**: reads `pubDefs.utils.fetch`.
- **`.claude/skills/octothorpes/publishers.md`**: documented the pubDefs/requires/utils contract.

**Files affected:** `packages/core/publishers.js`, `packages/core/api.js`, `packages/core/index.js`, `src/lib/converters.js`, `src/lib/op.js`, `src/routes/get/[what]/[by]/[[as]]/load.js`, `src/routes/get/[what]/[by]/[[as]]/+server.js`, `src/lib/publishers/readable/renderer.js`, `.claude/skills/octothorpes/publishers.md`, `src/tests/publish-core.test.js`, `src/tests/api.test.js`, `src/tests/core.test.js`, `src/tests/readable-publisher.test.js`.
## `/index` route cut over to core handler pipeline

Replaced the inline `src/routes/index/+server.js` implementation with a thin
SvelteKit adapter that delegates to the framework-agnostic `handler()` from
`$lib/indexing.js` (which in turn wraps `packages/core/indexer.js`).

**Root cause of link-type bug on staging:** The legacy route stored blank nodes
in the *target → blank → source* direction (`createBacklink` used `<${o}>` as the
blank node subject). `enrichBlobjectTargets` in `packages/core/blobject.js` reads
them in the *source → blank → target* direction. On production this mismatch was
masked — registered external sites (aftermath.site, nora.zone) self-index there,
and their own `createBacklink` calls accidentally produced forward-direction blank
nodes as a side effect. On staging those sites don't self-index, so only reversed
blank nodes existed and all link types fell back to `"link"`. The core indexer has
always used the correct (forward) direction; routing through it fixes the bug
permanently rather than patching the legacy code.

**Key pattern — routing a core handler to a SvelteKit Request:** The core
`handler()` is pure business logic: it throws `Error` on failure (with
`e.isWarning = true` for non-fatal conditions like cooldowns) and returns
`undefined` on success. A SvelteKit route must own the `Response`; the adapter
pattern is:

```js
try {
  await handler(uri, harmonizer, requestOrigin, config())
  return json({ status: 'success', ... }, { status: 200 })
} catch (e) {
  if (e.isWarning) return json({ status: 'warning', message: e.message }, { status: 200 })
  return error(mapErrorToStatus(e.message), e.message)
}
```

`return await handler(...)` is wrong — it hands SvelteKit `undefined` and raises
"handler should return a Response object". Always `await` the core call, then
construct the Response independently.

**Files affected:** `src/routes/index/+server.js`.

## devdemo golden-state smoke test

Adds an end-to-end smoke test that validates a feature branch before merge: it
dumps the triplestore, wipes the demo records (origin `nimdaghlian.github.io`)
off a target relay, re-indexes the canonical [devdemo](https://nimdaghlian.github.io/devdemo/)
pages, runs a fixed query set, and diffs the responses against committed golden
files. Runs against local or staging (same harness, target read from `.env`),
gated by a fail-closed whitelist so the destructive wipe can never touch
production. Lays groundwork for the future delete feature (#26): `deletePage`
(unguarded reconciliation primitive) and `deleteOrigin` (guarded bulk wipe) are
new framework-agnostic core functions.

Determinism was the hard part. Golden files are made reproducible and
target-independent by a normalization pass: the instance origin is canonicalized
to `{INSTANCE}`, volatile index-time dates (`octo:created`) are dropped (stability
rests on source-declared `octo:postDate`), and arrays are sorted. Critically,
`/index` returns before async backlink/harmonization propagation finishes, so the
orchestrator waits for query quiescence (`settle()`) before capturing — otherwise
captures race ahead of propagation and golden flakes. Proven by a full
wipe+reindex reproducing the golden byte-for-byte. Run with `npm run smoketest`
then `npx vitest run src/tests/integration/smoketest.test.js`; re-bless with
`npm run smoketest:update`. README documents the workflow.

**Files affected:** `packages/core/delete.js`, `packages/core/index.js`,
`scripts/smoketest.js`, `src/tests/integration/{manifest,queries,normalize,smoketest.test}.js`
(+ unit tests), `src/tests/delete.test.js`, `src/routes/debug/index-check/test-urls.yaml`,
`src/tests/integration/golden/*`, `package.json`, `.gitignore`, `README.md`.

## #211 — `not-s` exclusion params restored

Exclusion params were broken two ways: `not-s` was silently ignored on `pages/thorped` queries, and `pages/posted?not-s=...` returned a 500. Root cause was upstream of `buildSubjectStatement` (the function the original plan suspected):

**What changed:**
- **`packages/core/multipass.js`**: In the default (`match=unset`) branch, the fuzzy check read the still-empty `notS` accumulator instead of the parsed `notSubjects`, and the `exact` else-branch never assigned `notS` at all — so an exclude-only request (or any exact-mode request with `not-s`) dropped the exclusion before it reached the query builder. Now the fuzzy check looks at `notSubjects`, and the exact branch assigns `notS = cleanInputs(notSubjects, "exact")`.
- **`packages/core/queryBuilders.js`**: `getStatements` only permitted a query when `subjects.include`/`objects.include` were non-empty, so an exclude-only query (`pages/posted?not-s=...`, where `?s` is bound via `?s octo:created ?date`) threw "Must provide at least subjects, objects, or relationship terms" → 500. The guard now also accepts non-empty `subjects.exclude`/`objects.exclude`. Removed two leftover debug `console.log`s in `buildSubjectStatement` and the guard.

Verified against local SPARQL: `pages/thorped?o=relationships&not-s=demo.ideastore.dev` drops from 7→6 subjects (demo removed), the `everything` two-phase path excludes identically (Phase 1 `buildSimpleQuery` carries the filter), and `pages/posted?not-s=...` no longer throws. Unit coverage added in `src/tests/sparql.test.js` ("exclusion params (not-s) — issue #211").

**Files affected:** `packages/core/multipass.js`, `packages/core/queryBuilders.js`, `src/tests/sparql.test.js`.

## #233 / #212 — `pages/*/rss` empty feed (and the "broken date filter")

`/get/pages/posted/rss` (and `pages/thorped/rss`, `links/*/rss`, etc.) returned an empty `<channel>` after the finish-publishers merge, while the `everything/*/rss` feeds worked. This also masqueraded as #212 ("recent/date filters broken"): the demo's `pages/thorped/rss?...&when=recent` feed came back empty, but the date filter itself was fine.

**Root cause:** the built-in `rss2` resolver read `link`/`guid`/`title` from the blobject `@id` field only. Blobject-shaped results (from `everything`/`blobjects`) have `@id`; `parseBindings`-shaped rows (from `pages`/`links`/`backlinks`/`thorpes`/`domains`) are keyed by `uri`. With `link` marked `required`, every page row failed `resolve()` and was dropped (`publish()` filters falsy results) → empty feed. Object/term rows drop naturally because they have no `date` for the required `pubDate`.

**What changed:**
- **`packages/core/publishers.js`**: `rss2` resolver `from` clauses now use ordered fallbacks so one resolver consumes both shapes — `title: ['title','@id','uri']`, `link: ['@id','uri']`, `guid: ['@id','uri']`. Blobjects still resolve via `@id` (first); page rows resolve via `uri`.

**#212 is not a date bug.** Date filtering works on the JSON/debug paths (`everything/thorped?...&when=recent` filters 7→2; SPARQL emits `FILTER (COALESCE(?postDate, ?date) >= …)`). The empty *feed* was the RSS-shape bug above; fixing it restored `pages/thorped/rss?...&when=recent` (now returns the recent subset). Regression coverage added to `src/tests/sparql.test.js`.

Verified live: `pages/posted/rss` 0→18 items; `everything/*/rss` unchanged. Smoketest reblessed (`npm run smoketest:update`) — the golden churn is benign: instance origin normalized to `{INSTANCE}` (target-independent), the new publisher's tighter item whitespace, and devdemo content growth + relationship-terms enrichment that predated the old goldens. Suite green (23/23).

**Out-of-band dependency fix:** `@mozilla/readability` and `linkedom` were declared in `package.json` but absent from `node_modules`. `src/lib/publishers/index.js` eagerly globs every renderer, so the `readable` publisher's import of the missing package crashed the import graph and 500'd the entire `/get/` read path (and `readable-publisher.test.js`). `npm install` resolved it; this was the actual cause of the earlier wholesale integration-test failures, not a code regression.

**Files affected:** `packages/core/publishers.js`, `src/tests/publish-core.test.js`, `src/tests/sparql.test.js`, `src/tests/integration/golden/smoke/*` (reblessed), `package-lock.json`.

## #150 — octothorpes returned as pages in `pages` queries

`get/pages/thorped?o=<term>` returned the matched term itself as a result row, so consumers (e.g. `/explore`) listed octothorpes as if they were pages.

**Root cause:** for a thorped/tagged query the object `?o` is bound to the term (`rdf:type octo:Term`). `parseBindings` (pages mode) emits both the subject page and the object as flat rows tagged with `role`, so the term surfaced as a `role:object` row.

**What changed:**
- **`packages/core/api.js`**: after `parseBindings`, the `pages`/`links`/`backlinks` branch now drops `role:object` rows when `multiPass.objects.type === 'termsOnly'`. Other object types (`notTerms`/`pagesOnly`, used by linked/cited/bookmarked) have page objects and are left intact, so `pages/linked?s=X` still returns the linked pages.

Verified live (`pages/thorped?o=demo` now returns only subject pages) and unit-covered in `src/tests/api.test.js` (plus a guard test that `pages/linked` keeps page objects). Smoketest golden `matrix-pages-thorped` reblessed to drop the term row.

## #115 — fuzzy tags with separators didn't match

Humans expect `blue-slurpee` to match `blue slurpee`, `blueSlurpee`, and `Blue Slurpee` on a fuzzy search; it didn't.

**Root cause:** `getFuzzyTags` (`packages/core/utils.js`) had its separator-normalization step commented out with a "TKTK fix this -- errors when run" note, so `blue-slurpee` was treated as a single opaque word and never expanded into space/camel/snake variants. The original crash it was hiding was `words[0]`/`singleWord[0]` indexing into an empty array when a tag reduced to zero words (separator-only input like `---`).

**What changed:**
- **`packages/core/utils.js`**: restored the normalization (`[-_]` → space, camelCase split via `([a-z])([A-Z])`) and added an `if (words.length === 0) continue` guard so separator-only/empty tags are skipped instead of crashing the variation builders.

Verified live via very-fuzzy object matching: `web-components`, `webComponents`, and `webcomponents` all match the stored `webcomponents` term. Unit coverage in `src/tests/fuzzytags.test.js` (variant expansion + no-throw on separator-only/empty input).

**Files affected:** `packages/core/api.js`, `packages/core/utils.js`, `src/tests/api.test.js`, `src/tests/fuzzytags.test.js`, `src/tests/integration/golden/smoke/matrix-pages-thorped.json` (reblessed).

## #238 (C12) — deferred whole-instance wikilink resolution

Markdown `[[wikilinks]]` are extracted per document (C11) but can only become real link edges once the whole document set is known — this pass turns staged basenames into resolved URL targets (Obsidian's model, reimplemented, never reading Obsidian's cache).

**What changed:**
- **`packages/core/wikilinkResolution.js`** (new): `buildResolutionIndex(documents)` builds `basename → entry[]` over the indexed set; `resolveWikilinks(documents)` resolves each doc's `wikilinks[]`, producing per source document `resolvedLinks` (every occurrence, un-deduped for ref-counting), `unresolvedLinks` (recorded with a `reason`, never dropped), and deduped `{ type: 'link', uri }` `octothorpes` edges (self-edges excluded). Collisions disambiguate via authored path qualifier (`[[subfolder/name]]`) then a deterministic nearest-in-folder heuristic; mutual links `A↔B` both resolve; a renamed target surfaces stale `[[old]]` links as `unresolvedLinks`. `applyResolution(blobject, result)` merges resolved edges onto a blobject and attaches the report — edges reach the graph only via the shared `ingestBlobject` path (RDF-star guardrail).
- **`packages/core/index.js`**: re-exports `buildResolutionIndex`, `resolveWikilinks`, `applyResolution`.

Pure module, no SPARQL. Unit-covered in `src/tests/markdownWikilinkResolution.test.js` (14 tests: index build, basic/mutual/unresolved resolution, occurrence dedupe, self-links, path-qualifier + nearest-folder collisions, rename scenario, `applyResolution` merge).

**Files affected:** `packages/core/wikilinkResolution.js` (new), `packages/core/index.js`, `src/tests/markdownWikilinkResolution.test.js` (new).

## #216 (C3) — /profile + /profile.json endpoints

The OP Client Profile is now discoverable over HTTP.

**What changed:**
- **`src/routes/profile.json/+server.js`** (new): serves `getProfile()` as `application/json`. Thin pass-through — no secret-stripping (the profile carries no secrets by construction).
- **`src/routes/profile/+page.server.js`** + **`+page.svelte`** (new): renders the profile as an HTML page (relay, harmonizers/publishers, vocabulary subtypes + documentRecord, external accounts, contacts) using the site's `.container` convention.

Handlers import `getProfile` from `$lib/profile.js` (the relay-resolved, validated, secret-free accessor). Covered by `src/tests/profileEndpoints.test.js` (JSON shape + no secret-shaped keys; page load returns the profile).

**Files affected:** `src/routes/profile.json/+server.js` (new), `src/routes/profile/+page.server.js` (new), `src/routes/profile/+page.svelte` (new), `src/tests/profileEndpoints.test.js` (new).

## #236 (C9) — profile-declared relationship subtypes get first-class /get paths

A `what` matching a declared `vocabulary.relationshipSubtypes[].path` (e.g. `items` → `Item`, `aliasesOf` → `AliasOf`) now resolves at `/get/<path>/<by>` to a subtype-filtered blobject query. The profile drives the API surface.

**What changed:**
- **`src/routes/get/[what]/[by]/[[as]]/load.js`**: reads `getProfile()`, and when `what` matches a declared subtype path, rewrites `what → everything` and injects the declared `subtype`. Undeclared `what` values pass through unchanged (unknown ones still error in core exactly as before; ad-hoc `?st=` remains #200).
- **`packages/core/multipass.js`**: `buildMultiPass` honors an injected `subtype` option — it overrides the by-derived subtype (Backlink/Cite/…) and promotes `objectType` from `none → all` (for `posted`/`all`) so the everything query filters by the subtype relationship instead of unioning in relationship-less pages.
- **`packages/core/queryBuilders.js`**: `getStatements` now admits a subtype-only query as bounded (like relationTerms), so a subject/object-less declared path is not rejected.

Verified end-to-end against the live store: a seeded Memex-shaped `Item` relationship resolves at `/get/items/posted`; `/get/aliasesOf/thorped` is recognized; an undeclared path falls through to the pre-C9 error. Covered by `src/tests/subtypePaths.test.js`; `src/tests/sparql.test.js` guard test updated for the new subtype-as-constraint behavior.

**Files affected:** `src/routes/get/[what]/[by]/[[as]]/load.js`, `packages/core/multipass.js`, `packages/core/queryBuilders.js`, `src/tests/subtypePaths.test.js` (new), `src/tests/sparql.test.js`.

## #237 (C7) — documentRecord projection wired to the profile

The C5/C6 param-driven documentRecord projection is now fed by the profile through the live `/get` blobject pipeline.

**What changed:**
- **`packages/core/api.js`**: the `everything`/`blobjects` case threads `options.documentRecordSchema` into `buildEverythingQuery` and `getBlobjectFromResponse`, so declared predicates project into `blobject.documentRecord` (typed by range) and undeclared ones drop. Undefined schema → no-op (identical to prior behavior).
- **`src/routes/get/[what]/[by]/[[as]]/load.js`**: injects `profile.vocabulary.documentRecord` as the schema (landed with the C9 route edit). Core never reads the profile itself — it arrives as an injected value, keeping core framework-agnostic.

Verified against the live store: a page with stored `schema.encodingFormat`/`schema.contentSize`/`memex.addedBy` returns a typed `documentRecord` (`contentSize` as a number) through the real pipeline; a page without declared predicates omits the key. Covered by `src/tests/documentRecordProjection.test.js`.

**Files affected:** `packages/core/api.js`, `src/routes/get/[what]/[by]/[[as]]/load.js`, `src/tests/documentRecordProjection.test.js` (new).

## #238 (C13/C14) — Memex Markdown round-trip integration + end-to-end gate

The end-to-end gate for the Memex core epic (#240): a Memex-shaped Markdown Record round-trips through every landed component — markdown handler → `resolveWikilinks`/`applyResolution` → `ingestBlobject` → the public `/get` HTTP surface.

**Minimal fix landed (write side of #237):** `ingestBlobject` previously persisted title/description/image/postDate but silently dropped `blobject.documentRecord`, so the read projection (#237, C5–C7) had nothing to read back after ingest. Added `recordDocumentRecord(s, documentRecord, schema)` to `packages/core/indexer.js`, called from `ingestBlobject`. It is declaration-driven (writes only predicates present in the injected `documentRecordSchema`, dropping undeclared keys — the same admission allowlist as the read guard), resolves each predicate to the same IRI the read path queries (`resolveDocumentRecordIri`), stores `uri`-range values as IRIs and everything else as string literals (the read side coerces number/timestamp/boolean), and is idempotent per predicate (delete-then-insert). Leaf triples only — never the blank-node relationship machinery (RDF-star insulation). The schema is injected via `createIndexer({ documentRecordSchema })` or per-call `ingestBlobject(blob, { documentRecordSchema })`; undefined → no-op (zero behavior change for existing callers). No live route rewired — the SvelteKit `/index` path can adopt the schema injection alongside the C7/C8 profile wiring.

**Fixtures:** the memex2 Wave-1 CLI does not yet emit `.md` fixtures (its `library/` holds image assets + `manifest.json` only), so representative Memex-shaped Records were authored here under `src/tests/fixtures/memex/` per the spec (`docs/specs/2026-07-07-memex2-client-design.md` §4/§5): five Records across `notes/`, `projects/`, `archive/` with frontmatter carrying all six declared `documentRecord` predicates (encodingFormat, contentUrl, contentSize, dateCreated, sha256, addedBy) plus undeclared keys (layout, permalink), and wikilinks covering a mutual pair (Alpha↔Beta), an alias+heading link (`[[Gamma#Introduction|see Gamma notes]]`), an unresolved target (`[[Ghost]]`), and a basename collision resolved by path qualifier (`[[archive/Delta]]` vs `projects/Delta.md`).

**Gate verdict — PASS (all three C14 criteria):**
1. `documentRecord` populated and typed on the `/get/everything/posted/debug?s=…&match=exact` read surface: `contentSize` is a JS number (482913), `dateCreated` is an ISO-8601 string, literal/uri predicates present, undeclared `layout`/`permalink` absent.
2. Wikilinks resolved (whole-instance pass): mutual pair resolves both directions; `[[Ghost]]` recorded in `unresolvedLinks` (not dropped, not an edge); alias+heading variant resolves to Gamma with `heading`/`alias` preserved; collision disambiguated to `archive/Delta`. The Alpha→Beta resolved edge is verified persisted as an `octo:Link` blank node in the store.
3. The `Item` subtype path (`/get/items/posted/debug`) returns the Record whose generated `Item` edge (to a `ni:///sha-256;…` hub) was written via the real `ingestBlobject`→`handleMention` path.

At least one assertion (criteria 1 and 3) goes through the real HTTP route; the pure resolution assertions run against `resolveWikilinks` directly. The test self-cleans all fixtures it inserts (verified: zero residue).

**Files affected:** `packages/core/indexer.js` (added `recordDocumentRecord`, wired into `ingestBlobject`, exported; `documentRecordSchema` added to the factory config), `src/tests/c14MemexRoundtrip.test.js` (new, 7 tests), `src/tests/fixtures/memex/{notes,projects,archive}/*.md` (new, 5 fixtures).

## #243 (item 1) — Markdown frontmatter `tags[]` → hashtag octothorpes

Frontmatter `tags` previously fell through to the `documentRecord` passthrough, so they never became graph edges. The Memex spec (§4) expects them as hashtag octothorpes.

**What changed:**
- **`packages/core/handlers/markdown/handler.js`**: the frontmatter `tags` key is now intercepted before the canonical/passthrough loop and mapped onto `output.octothorpes` as bare tag strings — the same shape the HTML/JSON handlers emit for `hashtag` schema entries (`typedOutput.hashtag` spread as plain strings, consumed by `indexer.ingestBlobject`'s `typeof octothorpe === 'string'` branch → `handleThorpe`). Accepts a YAML list (`tags: [a, b]`), a single scalar (`tags: foo`), or a comma-separated string (`tags: foo, bar`), matching the `split` postProcess convention other harmonizers use for hashtags (e.g. the `keywords` HTML harmonizer). Each tag is trimmed; empty/whitespace-only entries are dropped; missing/empty `tags` is a no-op. `tags` is no longer mirrored into `documentRecord`.
- No changes to `wikilinkResolution.js`, indexing/profile files, or the case-sensitivity/unresolved-link-persistence decisions in issue #243 items 2–3 (both explicitly out of scope, left as-is).

Verified: `src/tests/markdownHandler.test.js` extended with 8 new cases (list, single string, comma-separated, whitespace/empty trimming, absent, empty list, no documentRecord leak, coexistence with body wikilinks). Full regression across the markdown suite (`markdownHandler.test.js`, `markdownWikilinks.test.js`, `markdownWikilinkResolution.test.js`, `c14MemexRoundtrip.test.js`) — 60/60 passing. The C14 Memex fixtures under `src/tests/fixtures/memex/` carry no `tags` frontmatter key, so the round-trip gate is an unaffected-regression check, not new coverage.

**Files affected:** `packages/core/handlers/markdown/handler.js`, `src/tests/markdownHandler.test.js`.

## #242 — profile documentRecord schema wired into the live /index write path

The C14 gate (#240) added `recordDocumentRecord(s, documentRecord, schema)` to `packages/core/indexer.js`, but no live route injected a schema, so HTTP-indexed content never persisted `documentRecord` (the write path was a silent no-op). This lands the missing wiring, mirroring the C7 read-side pattern: the profile is injected at the adapter layer, core stays framework-agnostic.

**What changed:**
- **`src/lib/indexing.js`** (the SvelteKit indexing adapter): injects `getProfile().vocabulary.documentRecord` as `documentRecordSchema` into `createIndexer` — the same profile vocab the read side injects in `src/routes/get/[what]/[by]/[[as]]/load.js`. One-line wiring plus the `$lib/profile.js` import; no logic added to the adapter.
- **No route file changes were needed.** Both the live `/index` route (`src/routes/index/+server.js`) and the modern `/indexwrapper` route (`src/routes/indexwrapper/+server.js`) already delegate to the shared `handler` exported from `$lib/indexing.js` — the transitional "inline handler" in `routes/index` turned out to be a thin HTTP wrapper (error mapping + warning handling) around the same adapter, not a separate ingest path. Wiring the adapter covers both routes. The two routes remain near-duplicates of each other (only `isWarning` handling and the `recently indexed` error mapping differ); consolidation is left for the handler-pipeline work.

Verified end-to-end against the live dev server: a markdown probe served from `static/` (frontmatter carrying all six declared predicates plus an undeclared key) indexed through the real `GET /index?uri=…` route comes back on `/get/everything/posted/debug` with a typed `documentRecord` (`contentSize` as a number, `dateCreated` ISO-8601, `layout` dropped). Both new tests fail without the one-line wiring and pass with it.

**Files affected:** `src/lib/indexing.js`, `src/tests/indexingAdapterDocumentRecord.test.js` (new — asserts the adapter passes the profile schema into `createIndexer`), `src/tests/indexRouteDocumentRecord.test.js` (new — live round-trip through the real `/index` HTTP route, self-cleaning).

## #240 — `createClient` documentRecordSchema gap

`createClient` (`packages/core/index.js`, the public entry point) built its internal `createIndexer({...})` without forwarding a documentRecord schema, so consumers of the public API had no way to persist `documentRecord` without per-call injection on every `ingestBlobject` — the epic's pattern everywhere else (route/`src/lib/indexing.js`, C7 reads, C9 subtype paths) is config-driven injection at construction time.

**What changed:**
- **`packages/core/index.js`**: `createClient` now accepts `config.documentRecordSchema` (the #216 array-of-`{predicate, namespace, range}` contract) and forwards it into the internal `createIndexer({...})` call. Undefined by default — identical behavior to before.
- **Read path**: `client.get(...)` threads `config.documentRecordSchema` as the default for `api.get`'s `options.documentRecordSchema` (mirroring the C7 route pattern), with an explicit per-call `documentRecordSchema` in the `get()` call still taking priority. This was a small, obviously-consistent addition since `api.js` (C7) already reads `options.documentRecordSchema` off whatever `createClient` passes through — no change needed in `api.js` itself.

Verified with mocked `createIndexer`/`createApi` (no live SPARQL endpoint needed): config schema reaches the indexer constructor call; omitting it leaves the indexer construction unchanged; `client.get()` reads default to the client-level schema; a per-call `documentRecordSchema` overrides the default; omitting the client-level config leaves reads with no default (unchanged prior behavior).

**Files affected:** `packages/core/index.js`, `src/tests/client-documentRecordSchema.test.js` (new, 5 tests).

## #246 — declared-URI wikilink resolution replaces the whole-instance module

Design revision from review of #238/#240, decided before `octothorpes@0.3.5` publishes so the old API never ships. The whole-instance resolution model minted target URLs from file paths and carried an invented nearest-in-folder collision heuristic — machinery that existed only because targets did not declare their own identity. Resolution is now anchored on **URIs declared in frontmatter** and lives **with the markdown handler** (ingest-side, format-specific), not in a separate core module.

**What changed:**
- **`packages/core/wikilinkResolution.js` REMOVED** (superseded, not deprecated — nothing external consumes it yet), along with its three `packages/core/index.js` exports (`buildResolutionIndex`/`resolveWikilinks`/`applyResolution`) and the `src/tests/markdownWikilinkResolution.test.js` unit suite. The path→URL minting and nearest-in-folder heuristic are deleted, not relocated.
- **`packages/core/handlers/markdown/handler.js`**: new `options.uriField` (default `uri`) sets the document's own `@id` from frontmatter (replacing the `'source'` placeholder) and is kept out of `documentRecord`. New `options.wikilinkTargets` (a `name → uri` Map/plain object, or resolver function) resolves each extracted `[[wikilink]]` against declared URIs and emits deduped `{ type: 'link', uri }` edges on `octothorpes` (no self-edges). No-match and ambiguous-basename links produce **no edge** and surface as `{ target, reason: 'no-match'|'ambiguous' }` entries on `output.warnings`; a dead link never fails the document. With no lookup the handler is extraction-only (links stay on `output.wikilinks`) so it remains usable standalone. New exported helper `buildTargetMap(entries, { uriField })` builds the lookup from one pass over the vault's frontmatter — basename keys plus slash-qualified path tails for disambiguation; a basename mapping to two distinct URIs becomes the exported `AMBIGUOUS` sentinel. The RDF-star guardrail is unchanged: edges become triples only through the shared `ingestBlobject` → `handleMention` path.
- **C14 round-trip rewritten** (`src/tests/c14MemexRoundtrip.test.js`) and fixtures updated (`src/tests/fixtures/memex/*.md` each gain a `uri:` frontmatter field carrying an RFC 6920 `ni:///sha-256;…` hash). All prior gate assertions are preserved under the new model — typed documentRecord over HTTP, mutual A↔B links, alias+heading resolution, qualified-key disambiguation, the Item subtype path — plus a new negative assertion that the dead `[[Ghost]]` link leaves provably no stored edge (SPARQL `ASK` false).
- **Skill docs updated**: `.claude/skills/octothorpes/handlers.md` (new resolution model + `buildTargetMap`/`AMBIGUOUS`) and `package.md` (dropped the removed core-file row).

Verified live: full markdown suite (52 tests) and the rewritten C14 (9 tests, incl. the live round-trip and negative-edge assertion) pass against the dev server + Oxigraph.

**Files affected:** `packages/core/handlers/markdown/handler.js`, `packages/core/index.js`, `packages/core/wikilinkResolution.js` (deleted), `src/tests/markdownWikilinkResolution.test.js` (deleted), `src/tests/markdownWikilinks.test.js`, `src/tests/c14MemexRoundtrip.test.js`, `src/tests/fixtures/memex/{notes/Alpha,notes/Beta,notes/Gamma,projects/Delta,archive/Delta}.md`, `.claude/skills/octothorpes/handlers.md`, `.claude/skills/octothorpes/package.md`.

## #249 — harmonizer/publisher definition envelopes drop JSON-LD `@`-keys

Definition documents (harmonizers, publisher resolvers) aren't linked data, so their envelope keys move to plain `id`/`type` instead of JSON-LD `@id`/`@type`/`@context`. Local harmonizer built-ins dropped `@context` entirely (nothing read it); publisher resolvers rename `@context` to `context` (definition metadata naming the external spec a mapping targets, kept distinct from `pubDefs`, which is unrelated per-invocation data). Blobject `@id` — the linked-data identifier on harmonized output and everywhere else in the indexing/query pipeline — is unchanged; this issue is scoped to definition envelopes only.

**What changed:**
- **`packages/core/envelope.js`** (new): `normalizeEnvelope(def)`, a single-boundary normalizer. Folds legacy `@id`/`@type`/`@context` to `id`/`type`/`context` on a top-level object, leaving nested keys (e.g. resolver `schema` entries like `from: '@id'`, which reference blobject properties) untouched.
- **`packages/core/harmonizers.js`**: local built-in harmonizer definitions rewritten to plain `id`/`type` keys, `@context` dropped.
- **`packages/core/harmonizerUtils.js`**: `remoteHarmonizer()` runs fetched documents through `normalizeEnvelope` at the fetch boundary, so both new-form and legacy `@`-form remote harmonizer JSON work. **Behavior change:** a fetched harmonizer document must now declare `type: "harmonizer"` (or legacy `@type`); a missing or mismatched type is rejected (previously unchecked).
- **`packages/core/publish.js`**: `loadResolver()` normalizes resolvers at load time via `normalizeEnvelope`.
- **`packages/core/publishers.js`**: `register()`'s flat-vs-explicit publisher shape detection now runs on the normalized object and checks for a top-level `id` (was `@context`/`@id`), so legacy `@`-form site publishers still register correctly.
- **`packages/core/index.js`**: wires the boundary normalization through `createClient`'s publisher/harmonizer registration paths.
- **`src/lib/publishers/*/resolver.json`**: rewritten to plain `context`/`id`/`type` keys.
- **`GET /harmonizer/[id]`** (`src/routes/harmonizer/[id]/+server.js`) is a passthrough of the local harmonizer definition, so its public JSON response shape changed accordingly: `id`/`type` present, no `@context`.

Suite green: 1109 passed / 11 skipped / 0 failures.

**Files affected:** `packages/core/envelope.js` (new), `packages/core/harmonizers.js`, `packages/core/harmonizerUtils.js`, `packages/core/publish.js`, `packages/core/publishers.js`, `packages/core/index.js`, `src/lib/publishers/*/resolver.json`, `src/tests/envelope.test.js` (new), `src/tests/publish.test.js`, `src/tests/publish-core.test.js`, `src/tests/core.test.js`.
## #261 / #258 step 2 / matrix-domains-posted — golden regeneration prerequisites (Phase 0)

Phase 0 of the epic #264 sequence (plan: `docs/plans/point7/2026-08-05-golden-regeneration-prereqs.md`). All three changes are local-only — they alter the query set, normalization and the capture harness, and take effect on checkout with no deploy. No API behaviour changed.

**#261 — `scripts/smoketest.js` fails loudly instead of writing wrong fixtures.** Three silent-failure modes are now aborts:
- **Unset/non-absolute `instance`.** An empty value made every fetch hit a relative path *and* disabled normalization entirely (`normalize.js` guards on truthiness), with no error either way.
- **Target mismatch.** Nothing previously asserted the invariant golden comparison depends on: that the origin the server embeds into generated content is the origin being queried. When `next.` was misconfigured to report itself as production, `normalizeRss` found nothing to replace and wrote fixtures containing a literal production origin — silently, for about a week. Preflight resolves the server's self-reported origin from the new `/debug/identity` endpoint, falling back to scraping the MultiPass feed description so the guard also works against deployments predating that endpoint, and aborts on any disagreement.
- **`settle()` quiescence timeout.** Previously a `console.warn` followed by capturing a mid-propagation snapshot; now an abort.

New route **`src/routes/debug/identity/+server.js`** reports `{ instance, serverName }` (non-secret values only). Verified against the local dev server: happy path passes; empty, non-absolute, unreachable and mismatched targets each abort with exit 1 (mismatch reproduced by querying `127.0.0.1:5173` against a server configured as `localhost:5173`).

**#258 step 2 — normalization guard for out-of-scope object enrichment.** `buildSimpleQuery` enriches object rows through `OPTIONAL` clauses, so `title`/`description`/`image` bind only if that link target has independently been indexed on the instance under test — database state the smoketest neither seeds nor controls, and the reason `matrix-pages-linked` was environment-dependent. `normalize()` takes a new `scopeHost` option and nulls those three keys on `role: "object"` rows whose host differs; subject rows and in-scope object rows are untouched, and omitting `scopeHost` is a no-op. `scripts/smoketest.js` passes the manifest origin's host for every capture and probe. Step 1 (regenerate) is the pass itself and remains pending.

**`matrix-domains-posted` removed** *(decided 2026-08-06)*. `/get/domains/posted` ignores `s=`, so the fixture enumerated 100 third-party domains and broke whenever anyone indexed a new site — fragile by construction, so regenerating only reset the clock. Removed as `thorpes/thorped` was: `excludeWhats: ['domains']` on the `posted` entry in `matrix.js`, plus deletion of the golden fixture. Since `queries.js` already skips `domains` for every other `by`, this drops the only domains query in the set — and, because the matrix is shared, the combination from the debug api-check page too. The underlying `s=` filtering gap is unfixed and tracked separately.

Smoketest failures are now the expected five (`matrix-pages-linked`, `matrix-thorpes-posted`, and the three RSS trailing-slash fixtures) — the previously-known six minus `matrix-domains-posted`. All resolve in Phase 2 or by the Phase 1 API fixes; none are new.

**Files affected:** `scripts/smoketest.js`, `src/routes/debug/identity/+server.js` (new), `src/tests/integration/normalize.js`, `src/tests/integration/normalize.test.js` (6 new tests), `src/routes/debug/api-check/matrix.js`, `src/tests/integration/golden/smoke/matrix-domains-posted.json` (deleted).

## #260 / #256 / #257 / #259 — golden regeneration blockers (Phase 1)

Phase 1 of epic #264. All four change `/get/` output, so they must be deployed to `next` before the golden regeneration pass — regenerating first would enshrine each bug as expected behaviour. Landed on one branch at the user's direction; the plan's incremental-deploy caveat about diff attribution applies.

**#260 — `parseBindings` dropped object rows for any URI that is also a subject.** `packages/core/utils.js` used a single `seenUris` set across both roles, so a URI appeared at most once in the whole result, with whichever role it was encountered in first. Since all 19 devdemo pages are subjects, *no* devdemo page could ever appear as an object — every internal link was invisible in `pages/linked`. It also made output order-dependent: role assignment followed row order from `ORDER BY DESC(COALESCE(?postDate, ?date))`, so a `postDate` edit could flip a URI's role and therefore which predicates supplied its enrichment. Roles now dedupe independently. Verified live: `tags-only` returns in both roles where it previously returned as subject only.

Landed *after* the component fix, per the issue's ordering. **`OctoBacklinks.svelte`** now filters to `role === 'subject'` before rendering — the component queries `pages/linked` with `o` = the current page, so the object row *is* the page being asked about, and nothing on screen distinguished roles. Without this, the `parseBindings` fix would have surfaced two near-identical entries differing only by a missing date and a null image (a broken-looking card in `cards` mode). Filtering flows through all four render modes and the count, so `count` and the `N backlinks` label report backlinks rather than raw rows.

**#259 — object `image` was unconditionally null.** `parseBindings` read `b.omg`; `queryBuilders.js` binds `?oimg` in all three places. Nothing binds `?omg`, so the lookup never matched — 0 of 12 golden object rows carried an image, against 92 of 192 subject rows. One-word fix. Verified live: object rows now populate.

**#256 — `thorpes/posted` returned one row per posting page.** A term thorped by 16 pages came back 16 times. The terms branch of `parseBindings` now collapses to one row per term, keeping the first (most recent, since the query orders by descending date). Verified live: 35 rows → 18, no duplicates. Note the dedupe happens *after* SPARQL applies `limit`, so a limited query can return fewer rows than requested — documented in the code.

**#257 — pages emitted an empty `""` octothorpe.** Root cause confirmed: the default `hashtag` harmonizer reads `octo-thorpe` via `textContent`, but the rendered form `<octo-thorpe o="demo"></octo-thorpe>` carries its term in an attribute and is **empty in source HTML**. Every such element minted a bare `{instance}~/` term URI. Exactly the 5 devdemo pages containing `<octo-thorpe>` elements carried the empty term; the 14 without did not. The HTML handler now drops blank object values at extraction. Named rules are unaffected, since those feed `documentRecord` where an empty extracted field may be legitimate, and the `<octo-thorpe>demo</octo-thorpe>` textContent form still works.

Note the stale empty-term triples survive re-indexing — the indexer adds relationships rather than replacing them — so the fixture effect only appears after the wipe+reindex that `npm run smoketest` already performs. Verified by harmonizing the real `devdemo/rss-feeds` page through the fixed handler: no blank value among the 7 extracted octothorpes.

Each fix was confirmed to fail without the change: reverting `utils.js` fails 6 of the 11 new `parseBindings` tests, reverting `handler.js` fails 3 of the 5 new harmonizer tests. Full suite: 1115 passed, 1 failure — `matrix-pages-linked`, which is #258 step 1 and resolves in the regeneration pass itself.

**Files affected:** `packages/core/utils.js`, `packages/core/handlers/html/handler.js`, `src/lib/web-components/octo-backlinks/OctoBacklinks.svelte`, `src/tests/parseBindings.test.js` (new, 11 tests), `src/tests/harmonizer.test.js` (5 new tests).

## RSS link feeds were empty — `parseBindings` dropped object dates

Reported against production (`main`): `/get/everything/linked/rss?s=…/blogroll/` looked empty. Two separate things, only one of which is a bug.

**Not a bug — `everything` is subject-grouped.** `getBlobjectFromResponse` keys on `binding.s.value`, so a subject-scoped `everything` query yields exactly one blobject, and every publisher emits one item per top-level result. The 110 links live inside that blobject's `octothorpes` array. A one-item feed is what that route is built to produce; whether it *should* project its targets as items is a semantics question, still open. Ruled out the reported race: `+server.js` awaits `load()` fully, the SPARQL client throws rather than returning partial results, and five production runs returned byte-identical output.

**The bug — the new resolver-based publisher discards dateless records.** `rss2Schema` declares `pubDate: { from: 'date', required: true }` with no fallback, and `resolve()` returns `null` for a missing required field, which `publish()` then filters out. The legacy `rssify.js` converters both defaulted to `new Date()`, so this only bites on `development`. Verified on `next`: `pages/linked` for a devdemo page returned 3 rows, 2 dateless, and rendered 1 item. The same query on production returns 101 rows, **100 of them dateless** — so shipping as-is would have collapsed that feed from 101 items to 1.

Root cause of the datelessness is upstream: only the page *being indexed* gets `octo:created` (`createPage`, called on `harmed['@id']`). Link targets are written by `mentionTriples`, which emits `rdf:type octo:Page` and nothing else. Sampled 10 of the blogroll's targets against `everything/posted` (whose query requires `?s octo:created ?date`): 0 of 10 have one. There is no created/indexed date to backfill *from* for exactly the records that need it.

The fix uses the date that does exist. `mentionTriples` writes `<s> <o> now`, and the query already SELECTs it as `?date` on every relationship row — the timestamp of when that link was first indexed. `parseBindings` was throwing it away for object rows (the `// tktk think about object dates more` marker). Object rows now carry it. Because the binding is per subject-object pair, a target's date is scoped to *its relationship with the querying subject*: in a feed of links from page B, target C carries the moment B linked C, not whenever some other page did. Null rather than NaN when genuinely absent, so `formatDate`'s guard drops the item cleanly instead of emitting an invalid date.

No golden churn expected: `normalize.js` drops `date` as a volatile index-time key, so the three fixtures containing object rows (`matrix-pages-linked`, `matrix-pages-bookmarked`, `matrix-pages-cited`) compare unchanged, and all three RSS goldens are `posted`/`thorped` queries with no object rows. Confirmed the tests fail without the change (3 of 4 new cases). Unit suite: 1067 passed, 0 failed.

Still open: link targets arguably *should* get their own `octo:created` at index time, which would fix new data at the source rather than deriving chronology from the relationship. Not done here — it only helps records indexed after the change, and leaves every existing target dateless until a reindex.

**Files affected:** `packages/core/utils.js`, `src/tests/parseBindings.test.js` (4 new tests).

## Registration spam guards on `/register`

Production has been collecting spam domain registrations. Two guards now run in the `/register` form action, both before `alertAdmin`, so a rejected submission never sends the admin email.

**Blocked hosts.** `hostBlocked` rejects `example.com` and any subdomain of it, along with any submission whose value doesn't parse as a URL. Local and cheap, so it runs first — ahead of the existing `domainBanned` SPARQL check.

**Unreachable check.** `domainUnreachable` fetches the submitted URL (GET, follows redirects, 10s timeout, identifying user-agent) and rejects when the response status is 404.

The first pass rejected *only* an explicit 404 and let every fetch error through. That missed the case that prompted this: `https://www.harbor14.com/` registered successfully because it fails DNS resolution (`ENOTFOUND`) rather than returning a status — the browser's error page reads as a 404 but no request ever completed. The guard now also rejects `ENOTFOUND`, `EAI_AGAIN`, and `ECONNREFUSED`, since a domain that doesn't resolve or refuses connections can't pass the verification fetch either. Timeouts and all other errors still fall through to admin review, since those also describe slow hosts and ones that block unknown user agents.

Both return `fail(400, …)` with a distinct flag (`blocked`, `notFound`), rendered as messages in `+page.svelte` alongside the existing `banned` block.

**Files affected:** `src/routes/register/+page.server.js`, `src/routes/register/+page.svelte`.

## Cleanup: core rename, #245-review fixes, profile rename (#235, #279, #269, #216)

Four small changes merged as one branch (`cleanup-235-279-269`), all endpoint-invisible — smoketest goldens confirmed unchanged after deploy.

**#235 — `packages/core/index.js` → `client.js`.** Kills the visual collision with `indexer.js`; the file's primary export is `createClient`. `package.json` `main`/`exports` updated. Grep found 8 relative-path importers rather than the 6 the issue measured (`markdownHandler.test.js` and `client-documentRecordSchema.test.js` were missed); all updated.

**#279 — post-merge fixes from the PR #245 review.** `recordDocumentRecord` now validates uri-range values through a `safeIri` helper (rejects IRI-illegal characters, requires `new URL()` to parse, skips-and-warns on failure) instead of interpolating raw values into the SPARQL IRI token. Timestamp coercion in `blobject.js` treats ≤10-digit numeric strings as seconds and 11+ as milliseconds, so 12-digit ms values are no longer inflated 1000x. The hardcoded `memex:` namespace is gone from `queryBuilders.js` — external consumers declare their own via the per-entry `iri` override, and the tests now exercise exactly that path.

**#216 follow-up — Relay profile pollution.** The committed profile declared a memex-namespaced `addedBy` documentRecord entry; removed. That was the only memex reference in the profile.

**#269 — `profile.json` → `octothorpes.json`.** Repo-root filename only; the `/profile` and `/profile.json` endpoints are unchanged.

**Files affected:** `packages/core/client.js` (renamed), `packages/core/indexer.js`, `packages/core/blobject.js`, `packages/core/queryBuilders.js`, `packages/core/profile.js`, `octothorpes.json` (renamed), `src/lib/profile.js`, `scripts/core-test.js`, 15 test files.

## #217 wave 5 — discovered handlers and harmonizers reach the resolved profile, plus demos

Closes #273's "add an example demo handler/harmonizer" item. Tasks 19–23 built the extension points (`api.handlers.dir` / `api.harmonizers.dir` discovery, `static/handlers/` + `static/harmonizers/` as the built-path adapters, the `csv` handler, and the `csv` / `anchors` demo harmonizers); this task is the coverage pass confirming the wiring reaches `op.resolvedProfile()` and `/profile.json` end to end, and that a failed discovery is skip-and-warn rather than fatal.

`src/lib/op.js` already passed `handlers: siteHandlers` and `harmonizers: siteHarmonizers` into `createClient` (Task 19/20 wiring) — verified as a no-op for this task rather than re-added. `createClient` registers both registries before computing the resolved projection (Task 12), so `packages/core/resolveProfile.js`'s existing `handlerNames`/`harmonizerNames` → `api.handlers.available` / `api.harmonizers.available` projection needed no changes either; this task is test coverage confirming that wiring, not new plumbing.

New assertions: `src/tests/profileEndpoints.test.js` gained a describe block confirming `/profile.json` lists the `csv` demo handler and both `csv`/`anchors` demo harmonizers among `available`, that none of those names leak into the authored `octothorpes.json` (which only ever declares `api.handlers.dir` / `api.harmonizers.dir`), and that a handler present in `skippedHandlers` (from `$lib/handlers/index.js`'s discovery-time skip list) never appears in the projection. `src/tests/resolveProfile.test.js` gained a direct unit assertion that `handlerNames`/`harmonizerNames` reach `api.handlers.available` / `api.harmonizers.available` unmodified apart from de-duplication (Set-based, insertion order preserved).

**Deferred to deploy (per Task 13/24 ruling):** the smoketest targets the deployed instance, which does not run this branch, so no fixtures or golden recapture happened here. TODO at deploy time:
- add the CSV demo fixture (`octothorpes`/`bookmarks` columns plus one deliberately unrecognized column) and the small curated anchors-harmonizer HTML fixture to the smoketest corpus, indexed via `/index`;
- run `npm run smoketest` and review the diff deliberately — expected churn is `api.handlers`/`api.harmonizers` gaining `csv`/`anchors`/`html` in the `/profile.json` golden, plus the two new demo-capture goldens;
- this closes the remaining half of #273 (smoketest coverage for the demos).

Full suite: 1356 passed, 6 pre-existing failures (confirmed unrelated via `git stash` re-run) — all four failing files (`c14MemexRoundtrip`, `documentRecordProjection`, `indexRouteDocumentRecord`, `integration`) require a live local dev server and fail identically with this branch's changes reverted; see `project_integration_test_cycle_staging` / `project_integration_tests_live_server_hmr` memory notes.

**Files affected:** `src/tests/profileEndpoints.test.js`, `src/tests/resolveProfile.test.js`.

## #217 task 25 — the CSV handler reads its column map from the harmonizer

Closes the loop that Tasks 21–24 deliberately left open: `static/handlers/csv.js` now reads its column-to-field map from the discovered harmonizer's `schema.subject` instead of hardcoding it, so editing `static/harmonizers/csv.json` changes what gets extracted with no code change. `harmonize(content, schema)`'s second argument is now load-bearing for this handler; a null/absent definition still falls back to the built-in `DEFAULT_SUBJECT` map (identical to the shipped `csv.json`), so content-type dispatch (`text/csv` with no harmonizer named) is unaffected. Field classification (which OP fields are lists vs. scalars) stays the handler's; the harmonizer only says which column feeds which field. Smoketest recapture skipped per standing ruling — the deployed target does not carry this branch.

**Files affected:** `static/handlers/csv.js`, `static/harmonizers/csv.json`, `src/tests/csvHandler.test.js`.

## identity.instance is normalized at the loader; identity.terms absolutizes against it

A bare-origin `instance` (`https://next.octothorp.es`, no trailing slash) silently produced malformed URIs everywhere core interpolates it — `createQueryBuilders`' `` `${instance}~/` `` thorpePath most consequentially, but also the harmonizer registry and the indexer's base. The results are syntactically valid IRIs, so SPARQL returns zero rows instead of erroring, and the misconfiguration presents as missing data. Found while testing op-test-site against next's datastore: `everything/thorped?o=octothorpes` returned `[]` where the live route returned a result.

`normalizeInstance()` (new, `packages/core/resolveProfile.js`) appends the trailing slash. It is applied in the LOADER, at `packages/core/profile.js`'s single choke point immediately after the `env.instance` deploy override — that is what feeds `createClient`, so one call covers queryBuilders, the registry and the indexer alike. `resolveProfile` normalizes as well, since it is pure and may be handed a profile no loader touched; normalizing only there would have made `/profile.json` correct while the graph stayed wrong.

`identity.terms` now joins `feeds` and `images` in the absolutize pass, so a relative prefix follows a deploy-level instance override. This required a schema change: `terms` was `format: "uri"`, which rejected `"~/"` at load time and made the absolutize path unreachable in practice — it is `uri-reference` now. `instance` stays `format: "uri"`; it must be absolute. An ABSOLUTE `terms` passes through untouched even when its origin differs from `instance` — deliberate, leaving room for a federation case that points terms elsewhere, and the reason a profile can still publish a terms prefix that disagrees with its instance. Absent `terms` stays absent rather than becoming `null`, so consumers rendering the identity card keep skipping it.

An undeclared `identity.terms` now defaults to `instance + '~/'` at the loader — absolute, matching the convention and the derivation `octothorpes new` already scaffolded via `deriveTerms()`. `PROFILE_DEFAULTS` left it `null`, so hand-authored profiles never picked up the convention that the scaffolder applied. It derives from the NORMALIZED instance and after the env override, so a bare-origin deploy override yields one slash and the right host. An authored value always wins, including a divergent origin.

`resolveProfile` derives the same default rather than assuming a loader ran, which makes `feeds.thorpes` expansion unconditional: the emitted profile always assembles full thorpe URLs from instance + terms + the declared names (`https://x.test/~/cats`). `expandFeeds`' old "no prefix declared, pass the names through" branch is gone — there is no longer a reachable case with no prefix. An empty `thorpes` array drops the slot instead of publishing `[]`, and an undeclared `feeds` still emits `{}`.

Full suite: 1410 passed, 0 failed.

**Files affected:** `packages/core/resolveProfile.js`, `packages/core/profile.js`, `packages/core/client.js` (re-export), `packages/core/profile.schema.json`, `src/tests/resolveProfile.test.js`.

## A declared handler mode with no registered handler is an error

Dispatch precedence stays explicit mode → content-type → default → null, but the fallback steps now apply ONLY when no mode was declared. If a harmonizer definition (or an explicit `mode`/`as` option) names a mode and `getHandler(mode)` returns null, dispatch throws `No handler registered for mode "<mode>" (declared by harmonizer "<id>")` instead of quietly handing the content to the HTML handler. The HTML handler is not a universal decoder: silently decoding CSV or markdown as HTML produced empty blobjects that read as missing data rather than misconfiguration. Both dispatch sites are covered — `harmonizeSource` (`packages/core/client.js`) and the indexer's `dispatch` (`packages/core/indexer.js`) — sharing a new `harmonizerId()` label helper in `packages/core/utils.js` (utils, not client, because client imports indexer and the reverse would be circular). The harmonizer-clause is omitted when the mode came from an option rather than a definition. Behaviour with no declared mode is unchanged, including `as=default` (the default harmonizer declares `mode: html`, always registered) and unknown harmonizer ids, which fail resolution, declare nothing, and still fall through by content-type.

Relatedly, the HTML handler's required-`attribute` check is unconditional again — the `elements.length > 0` hedge added earlier today existed to let CSV-shaped rules fall through this handler harmlessly, which is exactly the silent behaviour being removed.

Verified: `csvHandler`, `harmonizer`, `handlerRegistry`, `indexer`, `indexing`, `handlerDiscovery`, `harmonizerDiscovery`, `anchorHarmonizer`, `calendarHandler`, `calendarHarmonizer`, `markdownHandler`, `xmlHandler`, `core`, `exports` — 374 passed, 0 failed.

**Files affected:** `packages/core/client.js`, `packages/core/indexer.js`, `packages/core/utils.js`, `packages/core/handlers/html/handler.js`, `src/tests/csvHandler.test.js`, `.claude/skills/octothorpes/handlers.md`.

## C14 Memex round-trip test removed

Memex is at a stopping point, so `src/tests/c14MemexRoundtrip.test.js` and its fixture vault `src/tests/fixtures/memex/` are deleted. Nothing in `src/` or `packages/` referenced them; `buildTargetMap` in the markdown handler and `src/tests/markdownWikilinks.test.js` (35 tests, passing) are untouched and remain the coverage for wikilink resolution. Two forward-looking docs that cited the test in the present tense — the batch-indexing R5 recipe and the documentation-recommendations verified-artifacts note — now say it was removed 2026-09-14. Historical release-note entries are left as written.

**Files affected:** `src/tests/c14MemexRoundtrip.test.js` (deleted), `src/tests/fixtures/memex/**` (deleted, 5 fixtures), `docs/plans/point7/180-batch-indexing-mvp.md`, `docs/plans/point7/release notes/documentation-recommendations.md`.

## Profile review 2026-09-15, seven breaking profile changes before the merge (#217)

A last pass over the profile contract before `profile-consumption` merges. All seven are breaking and were taken deliberately now rather than in a patch release, since the profile is the public v0.7 contract.

**1. `policies.indexing.cooldown` replaces `frequency`.** The old string `frequency` is gone. `cooldown` is an integer of seconds (minimum 0, default 300, `0` disables) and applies under every indexing mode: the floor on re-indexing a page under `request`, the crawler's re-check interval under `active`. It is wired into core's `recentlyIndexed`, replacing the hardcoded five minutes, and reaches it as `createClient({ cooldown })`.

**2. `api.linkTypes[]` is `{ by, subtype, objects?, label?, path? }`.** Was `{ type, path, label }`. Declared link types now EXTEND core's builtin `by` table rather than living beside it: new `packages/core/linkTypes.js` holds `BUILTIN_LINK_TYPES` and `mergeLinkTypes`, and a declared `by` colliding with a builtin is a load-time error. MultiPass reads the merged table, so a declared type takes the identical code path to `cited` or `bookmarked`. The resolved `api.linkTypes` is the merged list with each entry tagged `source: builtin | declared`. Both URL forms resolve: `/get/<what>/<declared-by>` is canonical and the optional `path` alias answers in the `what` slot.

**3. `api.documentRecord[].type` is an input alias for `range`.** The loader normalises `type` to `range` before validation; exactly one of the two is required, and the resolved profile always carries `range`.

**4. `api.{publishers,handlers,harmonizers}.named` removed.** The `dir` pointer plus the resolved `available` list is the whole surface.

**5. `policies.labels[]` is `{ id, name, description? }`.** `id` is a bare local name, pattern `^[A-Za-z][A-Za-z0-9_]*$`, the same pattern `api.linkTypes[].subtype` and `api.documentRecord[].predicate` use. This is the minimum shape another client can match on.

**6. Builtin namespaces are `octo`, `rdf`, `rdfs`.** `schema` is demoted to declare-if-wanted, following `foaf`. `rdfs` earns its place because the vocabulary document uses `rdfs:subClassOf` / `rdfs:label`, so `PREFIX rdfs:` joins the SPARQL prologue. The generated vocabulary document with RDFS descriptions is follow-up **#291**.

**7. New `api.routes` projection.** New `packages/core/apiGrammar.js` holds the query grammar (`WHAT_GROUPS`, `WHAT_VALUES`, `WHAT_GROUP_BY_VALUE`, `GET_PARAMS`, `MATCH_VALUES`); `DEFAULT_ROUTES` and `normalizeRoutes` live in `resolveProfile.js`. An adapter passes its mount table as `createClient({ routes })`, defaulting to the SvelteKit relay's shape. The resolved profile publishes a mount-name to URL-template map whose `get` entry also carries `what`/`by`/`as`/`params`/`match`, so a consumer can form queries against a relay it has never talked to. Authoring `api.routes` is a schema error, core cannot introspect an HTTP framework. `api.js`'s `what` switch is now driven by `WHAT_GROUP_BY_VALUE`.

**Files affected:** `packages/core/linkTypes.js` (new), `packages/core/apiGrammar.js` (new), `packages/core/profile.schema.json`, `packages/core/profile.js`, `packages/core/resolveProfile.js`, `packages/core/queryBuilders.js`, `packages/core/api.js`, `packages/core/indexer.js`, `packages/core/client.js`, `packages/core/CHANGELOG.md`, `octothorpes.json`, `src/lib/op.js`, plus the profile test files.

## Profile documentation drafts brought in line with the review (#217)

`docs/drafts/profile/profile.md` and `docs/drafts/profile/profile-reference.md` were edited piecemeal by several passes during the review; this is the consistency sweep. The reference's merged-link-type note had been dropped into the middle of the `api` table, splitting it in two, and the same table's closing line still listed `linkTypes` among the fields passed through to the resolved profile unchanged, it is merged with the builtins, which the note two paragraphs above says. `api.linkTypes` also advertised ad-hoc `?st=` as working (it is #200, unbuilt) and described `label` as feeding the generated vocabulary document (#291, unbuilt). The worked example in `profile.md` was run through `createProfile` against the real schema with an injected `neighbours` endorser and a stubbed `./blocklists/terms.json`: it validates and loads with zero coherence warnings.

**Files affected:** `docs/drafts/profile/profile-reference.md`.

## `mentioned` becomes `octo:Mention` (#292) and `path` is dropped from link types

Two changes to `api.linkTypes`, both breaking, both taken now for the same reason as the 2026-09-15 review batch: the profile is the v0.7 public contract.

**`mentioned` is its own subtype.** It used to be the same table row as `linked` (`objects: notTerms`, no subtype), so the two words returned identical result sets. It is now `{ objects: 'notTerms', subtype: 'Mention', relationTerms: true }`, and `linked` stays the untyped superset. Existing `by=mentioned` queries narrow.

The write side had to exist or the query would return nothing, so the default harmonizer gains a `mention` section selecting `[rel~='octo:mentions']` with `data-octothorpes` terms, exactly parallel to `bookmark` and `cite`, and the indexer's `subtypeMap` maps `mention`/`Mention` to `Mention`. The relationship blank node is then written `rdf:type octo:Mention` by `handleMention`. A mention is an explicit author choice of `rel`, never inferred from link position. The HTML handler needed nothing: sections become `{ type: key, uri }` generically. Known wart, still out of scope: the plain-link section is keyed `link`, so untyped links store as `octo:Link`; `linked` deliberately does not filter on it.

**`path` is removed.** It minted a `[what]`-slot route alias (`/get/items/posted`), no profile ever declared one, and `/get/<what>/<by>` is now the only route form. Declaring `path` is a validation error. The route-layer alias rewrite in `src/routes/get/[what]/[by]/[[as]]/load.js` is gone, and with it the `options.subtype` override in `buildMultiPass` — that block existed solely to serve the route's injection and had no other caller, so a `by` word is now the only thing that sets a subtype filter. The `getStatements` guard that admits subtype-only queries stays: it is what makes `/get/everything/<declared-by>` valid with no `s` or `o`.

**Files affected:** `packages/core/linkTypes.js`, `packages/core/harmonizers.js`, `packages/core/indexer.js`, `packages/core/multipass.js`, `packages/core/profile.schema.json`, `packages/core/CHANGELOG.md`, `src/routes/get/[what]/[by]/[[as]]/load.js`, `docs/drafts/profile/profile.md`, `docs/drafts/profile/profile-reference.md`, `.claude/skills/octothorpes/api-reference.md`, `src/tests/integration/golden/smoke/profile-resolved.json`, plus `linkTypes`, `subtypePaths`, `profile-schema`, `harmonizer`, `indexing` and `converters` tests and the `multipass-parity` fixture.

## Coherence warnings between the profile and its harmonizers (#293)

`api.linkTypes` and `api.documentRecord` are declarations; a harmonizer is the thing that actually writes the subtype or extracts the key. They meet on a bare name and, until now, nothing checked that they met at all -- a declared link type nobody writes is a valid query that always returns zero rows, and a declared documentRecord predicate nobody extracts is simply never stored. Both were silent.

`createClient` now runs one pass at init, after harmonizer discovery and `mergeLinkTypes`, and warns in four directions:

- **declared -> harmonizer.** A declared link type whose `subtype` no registered harmonizer section key resolves to, using the indexer's own `resolveSubtype` (imported, not reimplemented, so the capitalisation rule and the alias map cannot drift). Section keys are a schema's top-level keys other than `subject`, `documentRecord` and `hashtag` -- `hashtag` writes terms, not relationships.
- **declared -> harmonizer, documentRecord.** An `api.documentRecord[].predicate` no harmonizer's `schema.documentRecord` has a key for.
- **harmonizer -> declared.** A site harmonizer writing a subtype no link type queries, pointing at `api.linkTypes` as the fix. `link`, `button`, `endorse` and `hashtag` are exempt by name: `link` is the untyped-link storage type behind the unfiltered `linked`, and the other two are handled outside the `by` table.
- **harmonizer -> declared, documentRecord.** A site harmonizer extracting `documentRecord` keys the profile never declared, which the indexer drops at write time.

Builtin link types are exempt in the first direction and builtin harmonizers in the last two: core's own `by` words and core's own `standardSite` documentRecord keys are not a site's misconfiguration, and warning about them on every boot is exactly the noise this check exists to avoid. The whole check is advisory -- it warns, never throws, emits one line per kind and only when the list is non-empty. A blobject POSTed straight to `/index` can legitimately carry a documentRecord no harmonizer ever touched, so an unmatched predicate is a smell rather than an error.

The four lists are also projected onto the resolved profile as `api.coherence` (`{ uncapturedLinkTypes, uncapturedDocumentRecord, unqueriedSubtypes, undeclaredDocumentRecord }`), for a `/profile` page that wants to render them. Like `api.routes` it is projection-only: `api` is a closed schema, so an authored `api.coherence` is a validation error, and `resolveProfile()` called without a client omits the key entirely.

Note for this repo: `octothorpes.json` declares `richContent` and no harmonizer extracts it (it arrives by direct blobject POST), so a relay boot now prints one documentRecord advisory. That warning is correct.

**Files affected:** `packages/core/client.js` (new `checkCoherence`), `packages/core/resolveProfile.js`, `packages/core/CHANGELOG.md`, `src/tests/harmonizerCoherence.test.js` (new), `docs/drafts/profile/profile.md`, `docs/drafts/profile/profile-reference.md`, plus `smoke.js` and `op.js` in the companion `op-test-site` repo.

## `npm run api-smoketest`: assert the API surface, not the indexed content (#295)

The existing smoke test is an indexing test: wipe, re-index devdemo, capture `/get` results, diff against goldens. It exercises the read path only as a side effect, compares `actualResults` only, and covers four `what`s by seven `by`s. It says nothing about error paths, match modes, pagination, publishers other than rss, or whether the grammar the relay advertises in `/profile.json` is the grammar it actually accepts.

`scripts/api-smoketest.js` is the read-only sibling. It never wipes, re-indexes or writes to the target — the only thing it writes is a local JSON report — so it is safe to point at production. Every request yields a row `{ section, name, url, status, contentType, envelope, ms, result, note }` classified `ok` / `empty` / `error` / `slow`, the classification ported from the `/debug/api-check` page's client script with `slow` added on top: the `/get` planner blowup is a known regression class, so a 200 over the latency budget is a finding rather than a pass. Five sections:

- **shared** — the exact URL set `buildQueries(manifest, { tier: 'smoke' })` produces, asserted for status and envelope only.
- **grammar** — every `what` x `by` and every `as` the target advertises in `api.routes`, so the advertised and the accepted grammar cannot disagree silently, plus a drift guard asserting every `by` in `matrix.js` appears in `api.routes.get.by`. A target predating the projection (pre-merge staging) has no `api.routes`; the sweep falls back to the local matrix and prints one line saying so rather than failing.
- **negative** — unknown `by`, unknown `what`, bad `match`, `everything/posted` with no `s`/`o`/`rt`, unknown `as`. Each must be a 4xx with a non-empty body.
- **match** — all seven match modes on `pages/thorped`, plus `limit=5` against `limit=5&offset=5` asserted disjoint by `@id`.
- **publishers** — one request per `api.publishers.available` entry, asserting content-type per format and that the body parses.

Flags: `--instance=`, `--report=`, `--budget=` (default 2000ms), `--section=`, `--diff=<saved report>`. A bare run exits non-zero on any error or 5xx; `--diff` exits non-zero only on **new** errors, so a target already known-broken does not make every comparison red. The runner is exported, so `src/tests/integration/api-smoketest.test.js` runs the same sweep in-process against the `.env` instance and auto-skips when the target is down, mirroring `smoketest.test.js`.

The self-identity preflight — the check that keeps a run from silently targeting the wrong instance — was extracted from `scripts/smoketest.js` to `src/tests/integration/preflight.js` and is now imported by both. It takes an `abort` callback rather than calling `process.exit` itself, and `requireSparql: false` for the read-only path. `/debug/api-check` is unchanged and kept as the interactive view.

**Findings from the first local run** (server behaviour, not script bugs; not fixed here):

1. Every negative case returns **500 `{"message":"Internal Error"}`**, not a 4xx. `src/routes/get/[what]/[by]/[[as]]/+server.js` calls `load()` with no try/catch, so any core validation error becomes a SvelteKit 500 with the message swallowed. Unknown `by`, unknown `what`, bad `match` and the unbounded `everything/posted` all land here.
2. **Unknown `as` returns 200.** `/get/everything/posted/nosuchpublisher` silently falls through to the default JSON envelope instead of rejecting the publisher name.
3. **Every match mode on `pages/thorped` takes ~10–11s**, including `exact`. This is the known planner blowup, now measured per-mode rather than anecdotally.
4. The plain (non-`debug`) `/get` envelope is `{ results: [...] }`, not a bare array, and its rows key on `uri`, not `@id`; only `/debug`'s `actualResults` rows carry `@id`. The script accepts both shapes and records which one it saw.

**Staging baseline** (`next.octothorp.es`, pre-merge, `tmp/api-smoketest/baseline-next-pre-merge.json`): 67 requests, 48 ok, 14 empty, 0 slow, 5 error, 4 5xx. The same five negative cases fail the same way, confirming findings 1 and 2 are not local. Two differences worth recording: staging advertises no `api.routes` (the projection is unmerged), so the grammar sweep fell back to the local matrix and covered 28 combinations instead of 154 — `mentioned` is therefore untested there, and the first post-merge run is what will exercise it. And **staging shows no planner blowup at all**: its worst request was 1437ms against ~11s locally for the same query, so finding 3 is either local-store-specific or dataset-size-specific rather than a property of the query.

**Files affected:** `scripts/api-smoketest.js` (new), `src/tests/integration/preflight.js` (new), `src/tests/integration/api-smoketest.test.js` (new), `scripts/smoketest.js`, `package.json`, `README.md`.

## `/get` validation errors are 4xx with a short message (#295 findings 1 and 2)

The api-smoketest's first two findings are fixed. Both came from the same place: core threw plain `Error`s that nothing mapped, so every malformed query was a SvelteKit 500 `{"message":"Internal Error"}` with the actual reason swallowed.

Core now throws a typed error. `packages/core/errors.js` adds `QueryError extends Error` — a caller error carrying an HTTP `status` (default 400) — plus `isQueryError`, which also admits any error with a numeric `status`. Both are re-exported from the package root. The four throw sites are retyped and their messages shortened to the whole of the response body, with the old hint text dropped:

- `Invalid route.` → `unknown what: <what>` (`api.js`, both switch defaults)
- `Invalid "match by" route. You must specify a valid link, parent, or term type"` → `unknown by: <by>` (`multipass.js`)
- `Invalid match type. Either omit or use one of the following: ...` → `unknown match: <match>` (`multipass.js`)
- `Must provide at least subjects, objects, or relationship terms` → `query needs s, o, or rt` (`queryBuilders.js`)

The `getStatements` guard itself is untouched — a subtype-only query (`pages/cited` with no `s`/`o`) is still admitted.

Finding 2, unknown `as`: `client.get()` looked up the publisher, got `null`, and fell through to the plain JSON envelope, so a typo'd feed URL looked like a working endpoint. It now throws `unknown publisher: <as>` with status 404 when `as` is present and names nothing registered. `as` absent is unchanged, and `debug`/`multipass` still short-circuit before the lookup.

Transport mapping lives in one place: `src/lib/queryErrorResponse.js` turns a `QueryError` into `{"error": "<message>"}` at its status with JSON + CORS headers, and **rethrows anything else** so a genuine bug is still a 500. `/get/[what]/[by]/[[as]]/+server.js` wraps its `load()` in it. The legacy `/debug/[what]/[by]` route (a pre-core, non-executing duplicate of `/get/.../debug`) was deleted 2026-09-17 rather than retyped.

Verified locally: all five negative smoketest cases now pass (400 / 400 / 400 / 400 / 404) and the publisher sweep is still 5/5 200s with correct content types.

**Files affected:** `packages/core/errors.js` (new), `packages/core/api.js`, `packages/core/multipass.js`, `packages/core/queryBuilders.js`, `packages/core/client.js`, `packages/core/CHANGELOG.md`, `src/lib/queryErrorResponse.js` (new), `src/routes/get/[what]/[by]/[[as]]/+server.js` (removed: `src/routes/debug/[what]/[by]/`), `src/tests/getRouteErrors.test.js` (new), `src/tests/apiRoutes.test.js`, `src/tests/linkTypes.test.js`, `src/tests/converters.test.js`.

## api-smoketest reports become durable, body-capturing snapshots (#295)

The api-smoketest's report stopped being scratch output. The URL set only moves when OP moves, so what every URL returned *before* an API change is worth keeping in version control.

**Bodies are captured.** Each row now carries `body`, normalized by exactly the same code path the indexing smoketest normalizes its goldens with — `normalize` / `normalizeRss` plus a new shared `normOptsFor(instanceOrigin, scopeHost)` in `src/tests/integration/normalize.js`, which `scripts/smoketest.js` now also calls instead of building the options object inline. Volatile dates drop, the instance origin becomes `{INSTANCE}`, arrays sort stably. JSON bodies are stored parsed; xml/ics as strings (ICS `DTSTAMP` and publisher-generated `createdAt` are stamped `{DATE}`, since they churn every run). For `/debug` rows `multiPass` and `actualResults` are kept but the `query` string is **dropped**: SPARQL text churns with every builder tweak and is not API surface.

**Tracked location.** Reports land in `src/tests/integration/api-snapshots/<host>/<ISO timestamp>.json` with a per-host `latest.json` copy; `tmp/` is gone from the defaults. A partial `--section` run never claims `latest.json`. `--report=<path>` still overrides. `src/tests/integration/captured/` stays gitignored; the new snapshot directory is not.

**Diff compares bodies.** `--diff` adds a compact per-row body comparison on top of status/envelope/result/latency: added, removed and changed top-level keys for objects; count delta plus the first differing `@id`/`uri` for result arrays; changed/unchanged for strings. Body differences are **information, never failure** — the run still exits non-zero only on new errors, because the indexing smoketest is the golden gate. `npm run api-smoketest:diff` now defaults to the target host's own `latest.json` instead of a hardcoded `tmp/` path.

**Meta.** `--label=<text>`, plus target, timestamp, this repo's short git HEAD, whether the target advertised `api.routes`, and the `--cap` value (result arrays can be capped per row).

**Baselines captured.** The earlier status-only run is preserved as `api-snapshots/next.octothorp.es/2026-09-16-pre-merge-baseline-status-only.json` (`meta.bodies: false`; the diff tolerates a side with no bodies). A full pre-merge baseline **with** bodies was captured against staging on 2026-09-17 — 67 rows, 332 KB, well under the cap threshold — and a second read-only run diffed against it with **0 changes**, confirming the normalization is run-to-run stable. Staging's 4 negative-sweep 5xx rows are expected: it is still pre-merge and does not yet carry the 4xx query-error work.

The vitest wrapper is unaffected and writes nothing: it calls `runApiSmoketest()` in-process; only the CLI writes reports.

**Files affected:** `scripts/api-smoketest.js`, `scripts/smoketest.js`, `src/tests/integration/normalize.js`, `package.json`, `README.md`, `src/tests/integration/api-snapshots/` (new, tracked).
## `/get` phase-1 query: required pattern stranded below the OPTIONAL stack (#282)

The long-standing ~10-12s `/get` slowdown was a single misplaced line in `buildSimpleQuery`. `?s rdf:type ?pageType .` — a **required** triple pattern — was emitted after four `OPTIONAL` blocks. Oxigraph 0.4+ will not hoist a required pattern above a `LeftJoin`, so it left-joined the whole OPTIONAL stack against an unconstrained intermediate. Moved into the required block: after `?s ?o ?date .` in the objects branch, after `?s octo:created ?date .` in the `objects: none` branch.

Measured against the 68,648-triple dev store on Oxigraph 0.4.11, comparing the generated query before and after, with result sets compared by sorted binding fingerprint (not row count):

| case | before | after |
|---|---|---|
| termsOnly exact, 1 term | 10,303ms / 282r | 26ms |
| termsOnly exact, 3 terms | 10,220ms / 472r | 20ms |
| very-fuzzy | 10,650ms / 282r | 80ms |
| nonexistent term | 10,046ms / 0r | 4ms |
| dateRange filter | 10,248ms / 282r | 15ms |
| createdRange filter | 10,221ms / 282r | 26ms |
| subtype filter | 10,529ms / 0r | 10ms |
| pagesOnly objects | 891ms / 27r | 2ms |
| no objects (subject) | 17ms / 2r | 1ms |

All nine identical before and after.

**Why it wasn't reproducible on production.** The regression is Oxigraph 0.4's. Same dump, same query text, fresh containers: v0.3.22 36ms, 0.4.0 11.0s, 0.4.11 10.2s, 0.5.0 9.8s. On 0.4 the cost is roughly *store size × result rows*; on 0.3 it tracks result rows alone. Production shows the 0.3 signature (a nonexistent term costs nothing above the network floor, where on 0.4 an empty result costs the same as a full one), so prod is running an older engine than local dev and is currently fast by accident. The fix is neutral-to-faster on 0.3.22, so it is safe to ship ahead of any engine upgrade.

This corrects the diagnosis in the #282 issue body, which attributed the slowdown to `VALUES ?o` in predicate position. That framing made `fuzzy`/`very-fuzzy` and multi-object `VALUES` look like blockers requiring separate handling; both are fixed by the reorder, and there was only one defect site rather than the three the issue listed. `buildEverythingQuery` already ordered its required patterns correctly, which is why only phase-1 was slow.

**Correctness constraint**, recorded at the site: the reassociation `Join(LeftJoin(P, B), C)` → `LeftJoin(Join(P, C), B)` is valid only when `C` shares no variables with `B` beyond those `P` already binds. `?pageType` appears in no OPTIONAL and `?s`/`?o` are bound by preceding required patterns, so it holds here.

`queryPatternOrdering.test.js` asserts the invariant structurally across all four builders — no required triple pattern may follow an `OPTIONAL` within a group. It is a shape assertion, so it needs no populated store and no timing.

**Not addressed here:** `prepEverything` still runs a full second query and discards everything but `?s`; phase-1 remains unbounded for `resultMode: 'blobjects'` (`getStatements` suppresses LIMIT/OFFSET there); a stray `console.log(subjectResults)` at `queryBuilders.js:434` serialises the whole phase-1 binding array to stdout on every `everything` request; and `ghcr.io/oxigraph/oxigraph:latest` is unpinned in `octothorpes-suite/docker-compose.yml` and `docs/railway-deploy.md`, which is what let prod and local diverge silently.

**Files affected:** `packages/core/queryBuilders.js`, `src/tests/queryPatternOrdering.test.js` (new, 12 tests).

## profile-consumption merged to development; first post-merge api-smoketest (2026-09-17)

PR #297 merged the `profile-consumption` branch into `development` (`5c8a952`), landing the profile review, the `octo:mentions` retyping, the `api.routes` projection, coherence warnings, 4xx query errors and the api-smoketest in one cutover.

**First post-merge staging run.** `next.octothorp.es`, read-only, bodies captured: **201 requests, 148 ok, 53 empty, 0 error, 0 5xx, 0 slow.** The grammar sweep is now driven by the target's own `api.routes` rather than the local `matrix.js` fallback, covering 159 rows against the 28 the pre-merge run managed, so `mentioned` and the rest of the advertised `by` axis are exercised for the first time.

Diffed against the pre-merge baseline (`api-snapshots/next.octothorp.es/`):

- **134 rows appeared** -- almost entirely the grammar sweep expanding once `api.routes` was there to drive it.
- **5 negatives flipped from failure to correct rejection**: the four validation cases 500 -> 400, and unknown `as` 200 -> 404.
- **The profile body reshaped**, as expected: `api.routes` and `api.coherence` appear, `named` lists are gone, `linkTypes` is the merged table with `source`.
- **Zero body changes on any `/get` row.** The retyping, the error work and the projection changed the API's *surface*, not its *answers*, which is the result the snapshot was captured to prove.

The legacy `/debug/[what]/[by]` route deletion is already recorded in the 4xx entry above and is not repeated here.

**Also in this merge window.** The draft profile docs were patched (`d3ef1ac`) to document the `Mention` subtype, the builtin link-type table and `policies.labels`, and to drop the stale `path` key. Issue **#298** was filed for the unpinned `ghcr.io/oxigraph/oxigraph:latest` image that let production and local dev diverge silently (the root of the #282 diagnosis). Sections 0 and 1 of the week plan were ticked (`afafe67`).

**Files affected:** `docs/plans/weeks/2026-09-14-week.md`, `docs/drafts/profile/profile.md`, `docs/drafts/profile/profile-reference.md`, `src/tests/integration/api-snapshots/next.octothorp.es/` (post-merge snapshot + `latest.json`).

## lewk restyle reverted; homepage server name comes from the profile (2026-09-17)

The lewk restyling was Wave 6 work started ahead of its wave and is not shippable as part of the cutover, so it has been reverted wholesale. `src/app.html`, the Header, Footer, Nav and LayoutSidebar components, `src/routes/+layout.svelte`, `src/routes/+page.svelte` and `static/var.css` are restored byte for byte from `main`, and `static/lewk.css` and `static/op-theme.css` are deleted. `global.css`, `reset.css` and `fonts.css` were already identical across the two branches, and no theme-switcher JS existed, so nothing else had to move. The restyle will be redone standalone when Wave 6 comes up.

The homepage sentence that used to read "This STAGING Server (v0.7rc1) is a network of..." now renders the instance name instead. `src/routes/load.js` already returned `server_name` from `getProfile().identity.name`, so the template just consumes it, with a plain `This Server` fallback for an instance whose profile has no name. There is no environment variable read and no staging flag: the profile name is the label, which is how `next.octothorp.es` announces itself through its own `octothorpes.json`. The hardcoded `STAGING` string is gone from `src/`.

**Files affected:** `src/app.html`, `src/lib/components/Header.svelte`, `src/lib/components/Footer.svelte`, `src/lib/components/Nav.svelte`, `src/lib/components/LayoutSidebar.svelte`, `src/routes/+layout.svelte`, `src/routes/+page.svelte`, `static/var.css`, `static/lewk.css` (deleted), `static/op-theme.css` (deleted), `docs/plans/weeks/2026-09-14-week.md`

## Endorsement gate stage 4 and the client-endorsed endorser (merge audit B5) (2026-09-17)

`checkAccessGate` (`packages/core/access.js`) gains a fourth, admit-only stage: when the datastore's `registered` check fails, and only under `registration: 'registered'` (`closed` stays strictly whitelist-only), the gate tries the endorsers named by `policies.access.endorsement.sources`, in that order, and admits on the first `true`. The contract is `endorse({ origin, blobject, content, contentType }) -> boolean` -- strictly `true` admits, anything else (including a thrown error) declines. This runs per request; nothing is stored, and admission does not persist at the origin level. `createClient({ endorsers })` threads the injected array down to the gate; core does no discovery of its own, it only resolves and orders the names already given to it.

One semantic change from `main`, called out in the code comment: `main` checks the marker on the origin's root page via a second fetch, while this gate checks the page that requested indexing, which was already fetched and harmonized before the gate runs. Bear puts its marker on every page, so the outcome is unchanged for Bear, but the check is no longer origin-root.

The `client-endorsed` endorser (`src/lib/endorsers/clientEndorsed.js`) -- the adapter's own custom endorse function, here a private meta-marker check -- is the first and only source implemented this week. It admits a page carrying a bare `<meta content="...">` whose value equals the marker read from `.env`'s `endorsement_marker` (via `src/lib/config.js`, never committed), with `main`'s robots veto ported verbatim: `nofollow` and `noindex` together decline, either alone is fine. `src/lib/op.js` injects it unconditionally -- an endorser not named in a profile's `sources` is inert -- and only wires the missing-marker boot warning when the resolved profile actually names `client-endorsed`, so octothorp.es' own boot stays quiet. The new `profiles/bearblog/octothorpes.json` turns the source on with `registration: 'registered'` and `endorsement.sources: ['client-endorsed']`; octothorp.es' own profile is unchanged.

Not included, all tracked in #288: the `graph` source, `depth`, `record`, `autoRegister`, and the missing `octo:endorses` INSERT.

**Files affected:** `.env.example`, `packages/core/access.js`, `packages/core/client.js`, `packages/core/indexer.js`, `profiles/bearblog/octothorpes.json`, `src/lib/config.js`, `src/lib/endorsers/clientEndorsed.js`, `src/lib/op.js`, `src/tests/accessGate.test.js`, `src/tests/clientEndorsed.test.js`, `src/tests/indexerEndorsement.test.js`.

**Robots veto moved into core (2026-09-18; SUPERSEDED the same day by the single-parse pipeline -- see below).** The `noindex` + `nofollow` check no longer lives in the `client-endorsed` endorser. It is now a pure helper, `robotsForbidsIndexing(content, contentType)` in `packages/core/robots.js` (exported from the `client.js` barrel), called by `indexer.js`'s `handler()` as step 4 -- immediately after the single fetch and *before* policy resolution, the access gate and endorsement. It is the page's own refusal, not a relay policy, so no opt-in, registration or endorsement can override it; the request is denied with `Page forbids indexing (robots noindex, nofollow).`, never downgraded to a warning. Semantics are unchanged: both directives together veto, either alone is fine (Bear blogs commonly set `nofollow` alone), matching is case-insensitive, every `<meta name="robots">` on the page is considered together, per-agent metas such as `googlebot` are ignored, and non-HTML content types are skipped. The effect is that the veto now applies to every index request regardless of mode or gate, rather than only to requests that happen to route through an endorser. Stale comments in `packages/core/origin.js` and `indexer.js` that said the robots check had been removed now point at `robots.js`. This entry was superseded the same day by the single-parse indexing pipeline entry below, which deletes `robots.js` again and folds its check into index policy.

**Files affected:** `packages/core/robots.js` (new), `packages/core/indexer.js`, `packages/core/client.js`, `packages/core/origin.js`, `src/lib/endorsers/clientEndorsed.js`, `src/tests/robots.test.js` (new), `src/tests/clientEndorsed.test.js`.

**Robots directives folded into `resolveIndexPolicy` (2026-09-18).** `packages/core/robots.js`, its `robotsForbidsIndexing` helper, its barrel export and `src/tests/robots.test.js` are deleted. The page's robots directives now come off the harmonized blobject's `robots` field -- extracted by the always-on policy probe, so they cost no extra parse -- and are resolved by `resolveIndexPolicy` in `packages/core/indexer.js`. Two behaviour changes come with it. First, the both-flags rule is gone: any one of `noindex`, `nofollow` or `none` refuses, with the refusal naming the offending token (`Page forbids indexing (robots noindex).`). Second, robots bind CRAWLER-initiated requests only -- policy mode `active` without a `policyCheck`. An owner-initiated request is not crawling, so a page whose owner asks this relay to index it is indexed despite a `noindex, nofollow` meta; `<meta name="octo-policy" content="no-index">` is the owner's opt-out and now binds the crawler path too. Per-agent metas such as `googlebot` and non-HTML bodies are still ignored, now because the harmonizer never extracts a `robots` field for them rather than because of a content-type test.

**Files affected:** `packages/core/robots.js` (deleted), `packages/core/indexer.js`, `packages/core/client.js`, `packages/core/origin.js`, `src/tests/robots.test.js` (deleted), `src/tests/indexPolicy.test.js`, `src/tests/indexPolicyIndexer.test.js`, `src/tests/clientEndorsed.test.js`, `src/tests/indexing.test.js`.

## Single-parse indexing pipeline; robots directives move into index policy (2026-09-18)

The HTML handler built a fresh jsdom for every selector rule it evaluated, and the default schema has 27 such rules. A single `harmonize` call cost 27 parses, and the request path ran harmonize twice (a policy probe plus the final ingest) plus a separate robots parse plus a parse inside the client-endorsed endorser: up to 56 parses of the same document per index request, 28 on the active (crawler) path. It is now exactly one parse per request.

The HTML handler gains an exported `parse(content)`, and `extractValues` takes the parsed document instead of raw content. Right after the fetch, the indexer builds a `{ content, contentType, document }` source object once; `dispatch(source, harmonizer, uri)` resolves the handler, parses lazily on first use, and caches the document on the source object so every later dispatch with that object reuses it. This is a breaking change to `dispatch`: the string-accepting form is gone, and the nine test call sites that built strings were updated to build a source object instead.

The policy probe now always runs, including on the active (crawler) path, so a page's own directives are readable regardless of mode. When the final harmonizer is unchanged from the one the probe used, the probe's blobject is reused for ingest and no second `harmonize` runs. Endorsers now receive the in-hand `document` alongside `content`; the client-endorsed endorser reads it directly and only builds its own JSDOM when no document is available, so it adds no parse on the HTML path.

`packages/core/robots.js` is deleted again (superseding the entry above). `blobject.robots` is now extracted by a policy schema block that is re-applied after `mergeSchemas`, so it can no longer be dropped by a caller harmonizer that replaces `subject` wholesale -- the shipped `openGraph` harmonizer did exactly this, which was a real hole. `resolveIndexPolicy` now returns `{ optedIn, harmonizer, refused }`. Crawler-initiated requests (active mode without a `policyCheck`) are refused on any of robots `noindex`, `nofollow` or `none`, with `Page forbids indexing (robots <token>).`; owner-initiated requests ignore robots entirely, so a site can keep those tags and still be indexed on request. `<meta name="octo-policy" content="no-index">` remains the OP-specific opt-out, and now binds the crawler path and feed-approved automatic opt-ins too -- both previously ignored it.

One observable change for active (crawler) clients: because the probe now always runs before the gate, a page that fails to harmonize now surfaces "Harmonization failed: could not extract page metadata" at the probe step rather than later at ingest.

**Files affected:** `packages/core/access.js`, `packages/core/client.js`, `packages/core/handlerRegistry.js`, `packages/core/handlers/html/handler.js`, `packages/core/harmonizers.js`, `packages/core/indexer.js`, `packages/core/origin.js`, `packages/core/robots.js` (deleted), `src/lib/endorsers/clientEndorsed.js`, `src/tests/accessGate.test.js`, `src/tests/clientEndorsed.test.js`, `src/tests/htmlHandlerParse.test.js` (new), `src/tests/indexPolicy.test.js` (new), `src/tests/indexPolicyIndexer.test.js` (new), `src/tests/indexer.test.js`, `src/tests/indexerEndorsement.test.js`, `src/tests/indexing.test.js`, `src/tests/robots.test.js` (deleted).

## octo-thorpe learns index-date filters and emits its results; a standalone WWO feed (2026-09-28)

`<octo-thorpe>` could not express "pages this relay first saw in this window". Its only date attribute was `when`, which filters the page's *own declared* `postDate` -- a value that is absent or unreliable on older records. The API has had `created` (`octo:created`) and `indexed` (`octo:indexed`) as query params all along; the component simply never forwarded them. Both are now attributes, and `shared/octo-store.js` passes them through. The three dates are documented as three different questions in the component README, because picking the wrong one silently returns a plausible-looking wrong answer.

Two other component changes came out of building against it:

- **`role: "object"` rows are filtered out.** A `pages` query returns one row per side of the relationship, so every result set included the term URI itself (`.../~/weirdweboctober`) as a row. The component rendered those as ordinary entries, in every render mode, including the `count`. They are now dropped before rendering.
- **New `octo:results` event.** Fired on the host element after each load with `detail.results` and `detail.params`. A plain HTML page can build its own rollups -- unique domains, counts -- off the same request the component already made, instead of issuing a second one. Also added an explicit empty state, so an autoloaded component with no results stops showing a stale "Load pages tagged…" button.

**`static/wwo.html`** is the consumer: a standalone, near-unstyled feed over `#weirdweboctober`, no build step and no dependency beyond the component module. Year tabs (2026 default, then 2025, 2024) scoped by index date, 31 daily-tag filters per year taken verbatim from weirdweboctober.website, hash-routed (`#2025/Transition`) so views are linkable, and a domain listing derived from the event. The component is loaded from `next.octothorp.es` while every query targets production via `server` -- production sends `access-control-allow-origin: *`, so that split works.

**2024 is defined by subtraction, and that is a data problem, not a design choice.** `octo:created` postdates the 2024 cohort entirely: of 984 pages tagged `weirdweboctober`, 739 carry a created date and `created=before-2025-01-01` returns zero. Their declared `postDate` is no better -- sampled 2024 pages report dates in mid-2026, re-index artifacts. No date filter can select that year. The page therefore fetches all-time and `created=after-2025-01-01` and differences them client-side, which yields exactly the 245-page pre-2025 remainder. If anyone ever backfills `octo:created`, the 2024 tab silently empties. This is commented in the file.

Note for anyone extending the daily tags: terms are matched exactly and are case- and hyphen-sensitive (`Sub-optimal` works, `suboptimal` returns nothing), and `Spooky` is day 31 in all three years, which is what makes the year window load-bearing rather than cosmetic. 2026 day 29 is the literal string `The End`, with a space -- **that query 500s on both production and `next`**, because `processTermObjects` (`packages/core/queryBuilders.js`) builds the term IRI as `thorpePath + item` with no escaping and a space is not a valid SPARQL IRI character. Tracked elsewhere; it will matter by 2026-10-29.

**Files affected:** `src/lib/web-components/octo-thorpe/OctoThorpe.svelte`, `src/lib/web-components/shared/octo-store.js`, `src/lib/web-components/README.md`, `static/wwo.html` (new), `static/components/` (rebuilt).

## The Vercel deploy builds on Node 24 (2026-09-28)

Vercel moved the project to Node 24.x and every `development` deploy began failing with `Unsupported Node.js version: v24.x. Please use Node 18 or Node 20`. Two independent causes, the second hidden behind the first.

**The adapter was never a committed decision.** `svelte.config.js` used `adapter-auto`, which does not adapt anything itself -- on Vercel it resolves a real adapter *during the build* and pins the major version in its own `adapters.js`. It pinned `adapter-vercel@4`, whose `get_node_version()` accepts the strings `'18'` and `'20'` and throws on anything else. Because that resolution happens at build time, the deployed runtime never appeared in `package-lock.json`; adapter-auto even writes the version it chose back into `package.json` as a side effect of building, which is how `"@sveltejs/adapter-vercel": "^4.0.5"` had appeared there unreviewed. The fix depends on `@sveltejs/adapter-vercel@^6.3.4` directly and passes `runtime: 'nodejs24.x'` explicitly, so the serverless runtime stops being derived from whichever Node the builder happens to run. `adapter-auto` is removed; the `ADAPTER=node` / Railway gate to `adapter-node` is untouched.

**`/index` collided with the site root.** `adapter-vercel` 5 and later create a per-route symlink for observability and name the root route's function `index` -- which is also the route id of our literal `/index` route, the indexing endpoint. Both claimed `functions/index.func` and the build died with `EEXIST: file already exists, symlink '![-]/catchall.func' -> '.vercel/output/functions/index.func'`. Instrumenting the adapter and enumerating all 28 routes showed this was the *only* collision. `adapter-vercel@4` never created these symlinks, which is why it had never surfaced.

The route moved from `src/routes/index/` to `src/routes/(endpoints)/index/`. A SvelteKit route group does not appear in the URL, so the route *id* changes while the URL, the handler and its behaviour do not: `/index` now resolves via `dest: /(endpoints)/index`. This was chosen over a `reroute` hook because it needs no hook and leaves nothing unverified -- the generated `config.json` demonstrably routes `/index`, where the hook approach rested on an assumption about the catchall. A comment in the route file explains why the file cannot move back.

Also adds `engines: { node: ">=20" }` and `.nvmrc` so local, CI and Vercel agree.

**Verified:** clean build on Node 24.21.0 *and* Node 22.19.0, so the change does not strand anyone still on 22. `/index` returns 400 with no `uri` and 403 "not opted in" with one, matching its previous behaviour; `/` and `/indexwrapper` unaffected. Unit suite unchanged at 1558 passing (the 3 live-pipeline failures reproduce identically on untouched `development`, on both Node versions, with a dev server running -- they are the known local-seeding failures). Post-deploy `api-smoketest` on `next`: 201 requests, 148 ok, 53 empty, 0 error, 0 5xx, and a row-by-row diff against the 2026-09-17 baseline shows **zero** differences in status or classification.

**Known regression, filed as #300.** The devdemo smoketest's `profile-resolved` capture lost two entries: site harmonizers `anchors` and `csv` are no longer discovered on the deployed instance. `src/lib/harmonizers/index.js` finds them with a runtime `readdir` of `static/harmonizers/` resolved against `process.cwd()`; `@vercel/nft` cannot trace a dynamic directory read, so whether those files land inside the function bundle is decided entirely by the adapter, and v6 excludes what v4 included. The files deploy correctly as static assets (both return 200 on `next`) and all 10 harmonizers resolve locally on Node 24 -- the loader is fine, the bundle is not. `src/lib/handlers/index.js` and `src/lib/publishers/index.js` share the same walk and the same exposure. The `profile-resolved` golden was deliberately left unchanged, since it encodes the correct pre-regression state. The other 23 captures match golden.

**Files affected:** `svelte.config.js`, `package.json`, `package-lock.json`, `.nvmrc` (new), `src/routes/(endpoints)/index/+server.js` (moved from `src/routes/index/`), `.claude/skills/octothorpes/SKILL.md`.

## A blocked fetch no longer reports itself as "not opted in" (2026-09-29)

A production report of `Page has not opted in to indexing.` on `https://uv.itsnero.com/comic/115/` turned out not to be an opt-in problem at all. The page carries a valid opt-in marker (`<link rel="preload" as="fetch" href="https://octothorp.es/?uri=…">`), the relay's harmonizer has the matching selector, and the relay's `instance` is correct. What the relay actually received was Cloudflare's managed-challenge interstitial — `<title>Just a moment...</title>` — confirmed by running the origin through the deployed `/debug/orchestra-pit`.

An interstitial is valid HTML with a title and no Octothorpes markup, so it harmonizes into a well-formed blobject with no opt-in signals, which is indistinguishable from a page that genuinely never opted in. The indexer reported the second, and the message sent the investigation to look at markup that was present and correct the whole time.

`packages/core/indexer.js` now exports `detectBlockedFetch(response, content)` and calls it immediately after the single fetch, before any harmonization. It fires on an explicit non-OK status (reporting the code), on Cloudflare's `cf-mitigated` header when the value names a challenge, and on challenge markers in the body (`/cdn-cgi/challenge-platform`, `cf-browser-verification`, `__cf_chl`). Matching is on those markers rather than on wording, so an ordinary page discussing bot challenges is not flagged.

It only fires on an **explicit** failure signal: a response with neither `ok` nor a numeric `status` is left alone, so partial test doubles and non-standard fetch implementations keep working. Both `/index` routes map the new message to **502** — an upstream refusal, kept distinct from the 403 a genuine opt-out returns.

**Files affected:** `packages/core/indexer.js`, `src/routes/(endpoints)/index/+server.js`, `src/routes/indexwrapper/+server.js`, `src/tests/fetchBlocked.test.js` (new, 9 tests).

## Endorsement pre-merge testing: two fixes (2026-09-29)

**Injected endorsers reach the /index route (2026-09-29).** `createIndexer` in `$lib/indexing.js` never received the endorsers built for `createClient` in `op.js`, so the route ran the gate's endorsement stage with nothing to consult and denied every unregistered origin — the marker never worked over HTTP. Endorser construction moved to `src/lib/endorsers/index.js`, shared by both entry points; a regression test asserts both receive the same array. Found by the manual admit/deny test; all unit suites were green throughout because nothing tested the adapter seam.

**Files affected:** `src/lib/endorsers/index.js` (new), `src/lib/op.js`, `src/lib/indexing.js`, `src/tests/indexingAdapterEndorsers.test.js` (new).

**Endorsed admissions no longer register the origin (2026-09-29).** `createOctothorpe` and `mentionTriples` wrote `octo:verified "true"` + `rdf:type <octo:Origin>` for every recorded page, so one endorsed index permanently registered its origin and every later request bypassed the marker check. The gate signals endorsed admissions via an optional `endorsement.onEndorsed` callback (string|null contract and 3-arg callers unchanged); recording skips the two origin-registration triples on that path, keeping `hasPart` and the page triples. Endorsement is per-request again: pull the marker, the next index attempt is denied. Scope ruling: applies only to endorsement-stage admissions — `open`-mode and registered admissions write exactly what they did before.

**Files affected:** `packages/core/access.js`, `packages/core/indexer.js`, `src/tests/accessGate.test.js`, `src/tests/indexerEndorsement.test.js`.

## documentRecord literals are typed by range (2026-10-01, profile-testing)

`recordDocumentRecord` now writes `number` as `^^xsd:decimal` and `timestamp` as `^^xsd:dateTime` (full datatype IRIs); `literal` and `uri` are unchanged, and unparseable values are skipped with a warning. Previously every non-uri value was stored as a plain string literal, so any future SPARQL filter or sort on a number/timestamp field would have compared lexically, and the type lived in the reading profile rather than the data. Old untyped literals are tolerated on read and replaced on reindex (the delete clause matches any datatype). The range enum is unchanged and closed at `literal | uri | number | timestamp`; the `boolean` branch in `coerceDocumentRecordValue` is unreachable from a validated profile and now says so.

**Files affected:** `packages/core/indexer.js`, `packages/core/blobject.js`, `packages/core/CHANGELOG.md`, `src/tests/indexing.test.js`. End-to-end typed-literal checks live in op-test-site's smoke roundtrip (175 passing).

## /badge no longer 500s on Vercel (2026-10-01)

Every `/badge` request on next.octothorp.es returned 500. The route read the three badge PNGs with module-scope `readFileSync(resolve('static/...'))`; under adapter-vercel 6, @vercel/nft cannot trace that template-string path, so `static/` is absent from the function bundle and the import threw ENOENT at `/var/task/static/`. Fourth symptom of #300's pattern; fixed here badge-only. Each variant is now fetched lazily from the deployment's own static assets via `event.fetch('/<file>')` and cached after first success. A failed load returns a plain-text 404/502 for that request instead of crashing the route.

**Files affected:** `src/routes/badge/+server.js`, `src/tests/badge-route.test.js`.

## Mode-differentiated User-Agent (2026-10-01)

Page and remote-harmonizer fetches no longer send a hardcoded `Octothorpes/1.0`. A new core export `userAgent({ mode, instance, version })` builds `Octothorpes/<core version> (+<instance>)` for request mode and `Octothorpes/<core version> (active; +<instance>)` for active mode (instance part omitted when there is none). Active mode bypasses page-level opt-in, so sites need a handle to refuse it specifically (`(active;`) and a way to tell which instance fetched them; `Octothorpes/` still leads in both modes, so an existing block on "Octothorpes" also catches active traffic. The indexer derives the mode from the handler's `policyMode`, passes the UA through dispatch to the HTML handler's `remoteHarmonizer` call, and the anti-bot-challenge message now quotes the actual UA.

**Files affected:** `packages/core/utils.js`, `packages/core/client.js`, `packages/core/indexer.js`, `packages/core/harmonizerUtils.js`, `packages/core/handlers/html/handler.js`, `src/tests/indexing.test.js`.

## Site extensions ship in the Vercel bundle (#300, 2026-10-05)

Site harmonizers, handlers and publishers were silently missing on next.octothorp.es. The adapters found them with a runtime `readdir` of `static/`, which @vercel/nft never traces, so the function bundle had no `static/` and discovery returned nothing. The adapters now pass core's `discover*` functions a lazy `import.meta.glob` source, so each extension is compiled into its own server chunk. Lazy, not eager: each module is imported inside core's per-entry try/catch, so one broken extension is skipped with a warning and the rest still load. A profile `api.*.dir` that points outside the globbed `static/<kind>` folder falls back to the old fs walk, which still won't work on Vercel. Core is unchanged.

**Files affected:** `src/lib/extensions.js` (new), `src/lib/harmonizers/index.js`, `src/lib/handlers/index.js`, `src/lib/publishers/index.js`, `src/tests/extensionDiscovery.test.js` (new).

## Terms containing spaces no longer crash indexing (#285, 2026-10-05)

Term names were interpolated raw into SPARQL IRIs (`<${instance}~/${o}>`), so a term with a space failed to parse and indexing returned 500. A new core export, `termIri(instance, name)`, builds every term IRI. It percent-encodes only characters that are illegal in an IRI (control characters, space, `<>"{}|\^` and backtick, and a `%` that doesn't start a valid `%HH`). Plain and non-ASCII terms are unchanged, so no migration is needed. Existing `%HH` escapes are kept, so a term taken from an href (`site%20changes`) and the same term as text (`site changes`) give the same IRI. The trade-off is that a literal `a%20b` and `a b` are the same term; accepted. `/~/[thorpe]` no longer runs a second `decodeURIComponent` on a param SvelteKit already decoded, which threw on `/~/100%25`.

**Files affected:** `packages/core/utils.js`, `packages/core/client.js`, `packages/core/indexer.js`, `packages/core/queryBuilders.js`, `packages/core/api.js`, `packages/core/ld/rdfa2triples.js`, `src/routes/~/[thorpe]/load.js`, `src/routes/~/[thorpe]/rss/+server.js`, `src/tests/termIri.test.js` (new).

## richContent is captured by the default harmonizer (2026-10-05)

The repo profile declared `documentRecord.richContent`, but no harmonizer extracted it, so it could only arrive by a direct blobject POST and boot logged a coherence advisory. The default harmonizer now reads the `innerHTML` of the first element matching `[data-octo-content='rich']`, `[data-octo-content='rich-content']` or `.octo-content`. `data-octo-content` requires one of those two values, so the attribute can name other content types later.

The HTML is cleaned by a new `postProcess` method, `sanitizeHtml`, which is also exported on its own. It removes executable elements (`script`, `style`, `iframe`, `object`, `embed` and similar), comments, `on*` attributes, and `javascript:`/`vbscript:`/non-image `data:` URLs. `maxLength` caps the result, set to 100 KB for `richContent`. Over the limit it drops whole trailing nodes, or shrinks the one node that is too long from the inside, so markup is never cut, and it logs one warning. Trimming builds the result as a string because removing many nodes from a jsdom tree is quadratic, which stalled a 20k-node page for minutes.

The HTML handler changed in two ways. `documentRecord` fields now take the first non-blank match instead of an array of every match, which the schema's ordered fallback selectors (e.g. `standardSite`'s article/main/body) already assumed. An empty `documentRecord` is now left out of the output. `innerHTML`/`outerHTML` values also skip the trailing-slash strip.

**Files affected:** `packages/core/sanitizeHtml.js` (new), `packages/core/harmonizerUtils.js`, `packages/core/harmonizers.js`, `packages/core/handlers/html/handler.js`, `packages/core/client.js`, `packages/core/CHANGELOG.md`, `.claude/skills/octothorpes/harmonizers.md`, `src/tests/sanitizeHtml.test.js` (new), `src/tests/richContentHarmonizer.test.js` (new), `src/tests/harmonizerCoherence.test.js`.

## Canonical origins across www spellings (#275, 2026-10-05)

A site registered as `foo.com` that indexed `https://www.foo.com/page` was refused as unregistered: the indexer verified against `parsed.origin` (keeps www) but stored pages under the www-stripped origin. Two new core exports, `canonicalOrigin(uri)` (scheme + host, no `www.`, no trailing slash; scheme and port preserved, non-HTTP untouched) and `originVariants(uri)` (canonical, trailing-slash and www spellings, canonical first), fix this. The indexer now uses one canonical origin for verification, the access gate, rate limiting and the stored `octo:hasPart`/`octo:verified` node. `verifyApprovedDomain` asks over every variant, so registration and endorsement-gate checks accept either spelling and legacy non-canonical rows still verify. An endorsement-only admission still writes no registration triples. `originWhitelisted` compares canonical origins; `originBlocked` treats `www.foo.com` and `foo.com` as one host (a `www.` entry does not reach sibling subdomains). Rate-limit buckets are keyed by canonical origin, so www and bare share a quota. `/register` stores the canonical spelling, rejects non-http(s) input, checks reachability against the spelling submitted, matches bans across variants, and `domainVerified` delegates to core (fixing the trailing-slash lookup miss). `validateSameOrigin` compares canonical origins, matching production since main's `3672bbc`: a www page may be indexed by a request from the bare origin and the other way round, while scheme, port, other subdomains and lookalike hosts (`wwwfoo.com`) are still refused. `scripts/canonicalize-origins.js` is restored from main for the production data migration (#305).

**Files affected:** `packages/core/uri.js`, `packages/core/origin.js`, `packages/core/access.js`, `packages/core/indexer.js`, `packages/core/client.js`, `src/routes/register/+page.server.js`, `src/tests/canonicalOrigin.test.js` (new), `src/tests/registerCanonicalOrigin.test.js` (new), `src/tests/exports.test.js`.

## Webring membership written in one insert (B3, #262, 2026-10-05)

`handleWebring` wrote one INSERT per new ring member, so a ring with hundreds of members made hundreds of round trips while indexing, the same timeout-mid-write pattern #262 fixed for mentions on `main` (`ed0019c`). A new `webringTriples(s, members, { newRing })` builder puts the ring's type triple, when the ring is new, and every member that passes the handshake into a single INSERT. `createWebring` delegates to it. Dev already had `ed0019c`'s member-dedupe fix; its two tests are ported, plus one that checks a new ring's type triple goes out in the same insert. The single-member path in `handleMention` is unchanged.

**Files affected:** `packages/core/indexer.js`, `src/tests/indexer.test.js`.

## `secret_knock` replaces `endorsement_marker` (2026-10-07, merge-prep)

The `client-endorsed` endorser reads its rule from a new env key, `secret_knock`. `endorsement_marker` and the short-lived `endorsement_selector` (added and removed the same day, never released) are gone. Neither was ever in production. The value takes two forms. A plain string behaves like the old marker: a page is endorsed when some `<meta>` has `content` exactly equal to it. A JSON object with a `type` is a rule. The only type today is `{"type":"selector","selector":"<css>"}`, which endorses a page when any element matches, so a relay can require any element, not just a `<meta>`. The object form leaves room for other kinds of knock, such as API keys, but those would also need the gate to pass request details to endorsers, which it doesn't today. Malformed JSON, a non-object, an unknown type, a missing `selector`, or an invalid selector each log one warning at boot, and every request is then declined, the same as an unset knock. A pre-parsed page document is read directly without parsing again.

**Deploy note:** rename `endorsement_marker` to `secret_knock` in any `.env` or Vercel project that sets it.

**Files affected:** `src/lib/endorsers/clientEndorsed.js`, `src/lib/endorsers/index.js`, `src/lib/config.js`, `.env.example`, `src/tests/clientEndorsed.test.js`, `src/tests/endorsementLive.test.js`.

## Term names are decoded on output (#285 read side, 2026-10-07, merge-prep)

After #285, a term with a space was stored as `~/site%20changes`, but blobjects listed it as `"site%20changes"`. They took the name by slicing the IRI after `~/` without decoding it. #285 defines the term's identity as its decoded name, with the IRI only spelling it. A new core export, `termName(iri)`, inverts `termIri`: it decodes everything after the first `/~/`, and returns the raw tail if that isn't valid percent-encoding. Blobject term octothorpes, relationship terms and the term lists on relationships now use it, so the API returns `"site changes"`. Queries already matched by decoded name. RDFa-path terms stored percent-encoded (`caf%C3%A9`) now read back as `café` as well. The `/domains/[uri]` and `/~` pages use it for display. Term lists (`what=thorpes`, `parseBindings` terms mode) and the orchestra-pit debug blobject sliced after the last `/` instead; the next smoketest caught `"site%20changes"` in `matrix-thorpes-posted`, and both now use `termName` too (2026-10-08). `/bookmarks` still slices raw, and fuzzy search still compares against the encoded IRI (#306).

**Files affected:** `packages/core/utils.js`, `packages/core/client.js`, `packages/core/blobject.js`, `src/routes/domains/[uri]/+page.server.js`, `src/routes/~/load.js`, `src/routes/~/+page.svelte`, `src/tests/termIri.test.js`, `src/tests/exports.test.js`, `src/routes/debug/orchestra-pit/getBlobject.js`.

## Live documentRecord tests use the app's instance (2026-10-08)

`documentRecordProjection.test.js` and `indexRouteDocumentRecord.test.js` read `process.env.instance`, which vitest doesn't load, so they fell back to `http://localhost:5173/`. A local server configured for another instance then looked for the fixtures under the wrong IRIs, and the tests failed. With no server running they had skipped silently, so the problem stayed hidden. A shared guard, `src/tests/helpers/liveTarget.js`, takes the instance from `$lib/config.js`, as the app does. It runs the tests only against a local server whose `/debug/identity` reports that same instance, and otherwise skips them with the reason. A test run therefore never writes fixtures into a deployed relay's store. Checked three ways: `.env` pointing at next (skips), a local server reporting a different instance (skips), and a local server plus local Oxigraph on matching settings (both tests run and pass).

**Files affected:** `src/tests/helpers/liveTarget.js` (new), `src/tests/documentRecordProjection.test.js`, `src/tests/indexRouteDocumentRecord.test.js`.

## CORS centralized in a server hook; /indexwrapper deleted (B2, 2026-10-08)

The duplicated per-route CORS blocks move into a single `handle` hook in `src/hooks.server.js`, preserving each route's prior header set exactly and adding the one that was missing: `/index` now sends `Access-Control-Allow-Origin: *`, `Allow-Methods` and `Allow-Headers` on every response and answers OPTIONS preflight with 204, matching `main`. `/get/*`, `/domains`, `/~/[thorpe]` and `/badge` keep bare `Allow-Origin: *`; `/domains/[uri]` keeps its three-header set; debug routes are untouched. Framework-generated error responses on covered routes now also carry CORS headers (they previously didn't).

`src/routes/indexwrapper/+server.js` is deleted; `/index` is the only indexing route. Its cooldown mapping ("recently indexed" → 200 with a warning) survives, matching `main` and current browser clients; indexwrapper's cooldown→429 mapping dies with it. Rate limiting still maps to 429. References repointed in `scripts/index-check.js`, the index-check and rolodex debug routes, and the indexing skill doc.

**Files affected:** `src/hooks.server.js` (new), `src/routes/indexwrapper/+server.js` (deleted), `src/routes/get/[what]/[by]/[[as]]/+server.js`, `src/lib/queryErrorResponse.js`, `src/routes/domains/+server.js`, `src/routes/domains/[uri]/+server.js`, `src/routes/~/[thorpe]/+server.js`, `src/routes/badge/+server.js`, `src/routes/debug/index-check/+server.js`, `src/routes/debug/rolodex/+server.js`, `scripts/index-check.js`, `src/tests/indexRouteErrorMapping.test.js`, `src/tests/badge-route.test.js`, `src/tests/getRouteErrors.test.js`.

## Runtime bans and /admin routes (#310, 2026-10-08)

Core `packages/core/origin.js` adds `isExcluded`, `originBanned`, `banOrigin`, `unbanOrigin`, `approveOrigin` and `createVerifiedOrigin`. `isExcluded(origin)` returns `{ excluded, sources }`, where `sources` holds `'profile'` (`policies.access.blocks.domains`) and/or `'ban'` (an `octo:banned` tombstone), both matched on every spelling of the origin. The indexer refuses banned origins in every registration mode (403 on `/index`). The profile blocklist still applies only in open mode. `/register` uses `isExcluded`. `banOrigin` purges the origin's pages, their blank nodes and any terms left unreferenced, then writes the tombstone. `unbanOrigin` deletes only the tombstone and leaves verification state alone.

`/admin` (form) and `POST /admin/{approve,ban,unban}` (JSON `{ type: 'origin', value }`) are thin adapters over `src/lib/admin.js`. Auth matches main: `admin_secret` from env only, compared in constant time, sent as a Bearer token or a form field. Responses are 503 when it is unset, 401 for a bad secret, and 400 for a bad type or domain. Domains are canonicalized with core `canonicalOrigin`. Approve returns 409 when the origin is banned. Under `registration: 'closed'` it returns 409 `registration-closed`, and the form disables the button and shows a notice, because the gate reads only the whitelist. When the profile still blocks the origin after an unban, the endpoint returns `stillBlocked: true` with the note "still blocked by profile — edit octothorpes.json", and the form shows the same text. The registration email now links to `{instance}admin` instead of administration.octothorp.es.

**Deploy note:** set `admin_secret` to enable `/admin`.

**Files affected:** `packages/core/origin.js`, `packages/core/client.js`, `packages/core/indexer.js`, `src/routes/(endpoints)/index/+server.js`, `src/routes/register/+page.server.js`, `src/lib/admin.js` (new), `src/lib/config.js`, `.env.example`, `src/routes/admin/+page.server.js`, `src/routes/admin/+page.svelte`, `src/routes/admin/{approve,ban,unban}/+server.js` (new), `src/tests/runtimeBans.test.js`, `src/tests/admin.test.js` (new), `src/tests/exports.test.js`, `src/tests/indexer.test.js`, `src/tests/indexing.test.js`.

## SvelteKit side reads instance from the resolved profile (#309, 2026-10-08)

Every SvelteKit reader of `instance` now uses `getProfile().identity.instance` (octothorpes.json plus the `.env` `instance` override) instead of the raw env value, so IRIs match what core builds even when the override is unset. `$lib/config.js` no longer exports `instance`. `/debug/identity` reports the resolved value, the live-test guard uses it, and `/domains/[uri]` derives its thorpe path from it instead of hardcoding octothorp.es. The inline-SPARQL routes were not migrated to `createClient`.

**Files affected:** `src/lib/config.js`, `src/lib/{sparql,converters,getHarmonizer}.js`, `src/lib/ld/rdfa2triples.js`, `src/lib/emails/alertAdmin.js`, `src/routes/{+layout.server,index,load}.js`, `src/routes/(endpoints)/index/+server.js`, `src/routes/rss/+server.js`, `src/routes/~/**`, `src/routes/{backlinks,bookmarks}/load.js`, `src/routes/domains/[uri]/+page.server.js`, `src/routes/debug/**` (6 files), `src/tests/helpers/liveTarget.js`, `src/tests/indexRouteErrorMapping.test.js`.

## /domains/[uri] lists only pages the domain posted (#202, epic #218 step 1, 2026-10-09)

`/domains/[uri]` and its JSON endpoint now call `op.get` (`everything/posted` for pages, `thorpes/thorped` for terms) instead of inline SPARQL and a hand-built blobject. Bug fixed: the page matched `?s rdf:type octo:Page` by substring, so pages that were only link targets on the domain appeared as if the domain had posted them. Core adds `match=origin`, a subject mode that requires `<origin> octo:hasPart ?s` across all origin spellings. Under `match=origin`, `posted` treats `octo:created` as optional, because a page first written as a link target never gets `octo:created`. On next, 4 of 27 owned pages are in this state. `[uri]/+server.js` used to return empty arrays from the old `octo:asserts` vocabulary and now returns `{ domain, pages, thorpes }`. `/domains` reads from `op.getfast.domains()`. Results sort by `COALESCE(postDate, date)` desc.

**Files affected:** `packages/core/{apiGrammar,multipass,queryBuilders}.js`, `src/routes/domains/[uri]/{+page.server.js,+server.js,+page.svelte}`, `src/routes/domains/[uri]/domain.js` (new), `src/routes/domains/load.js`, `src/tests/sparql.test.js`.

## /domains/[uri] paginates posted pages (#185, epic #218 step 2, 2026-10-09)

The pages list shows 100 per page (core's default limit), with Newer/Older links driven by `?offset=`. Other params such as `?o=` are kept. The sidebar term query keeps a 1000 cap and is not paginated. The route asks for 101 results to work out whether there is a next page, so no count query is needed. The JSON endpoint also takes `?offset=` and returns `offset`, `pageSize` and `hasNext`. Core bug fixed: `getBlobjectFromResponse` sliced with `slice(offset, limit)` instead of `slice(offset, offset + limit)`, so every `everything/*` query with offset ≥ limit returned nothing. `limit=0`/`no-limit` now return all results instead of none.

**Files affected:** `packages/core/blobject.js`, `src/routes/domains/[uri]/{domain.js,+page.server.js,+server.js,+page.svelte}`, `src/tests/blobject.test.js`.

## Numeric domain aliases: /domains/<n> (#191, epic #218 step 3, 2026-10-09)

Verified origins get `octo:siteNum` (string, MAX+1, never reused, idempotent), minted by core `mintSiteNum` at the end of `ingestBlobject` (skipped for endorsement-only admissions) and in `createVerifiedOrigin`/`approveOrigin` (admin approve). `/domains/<digits>` 307-redirects to `/domains/<encoded-origin>` via `originBySiteNum`, 404 if unknown. The `/domains` list shows `#n` links. Existing origins get a number on their next index; there is no backfill. Concurrent mints can collide (accepted).

**Files affected:** `packages/core/{origin.js,indexer.js,client.js,api.js}`, `src/lib/admin.js`, `src/routes/domains/{load.js,+page.svelte}`, `src/routes/domains/[uri]/{domain.js,+page.server.js,+server.js}`, `src/tests/{siteNum,exports,indexerEndorsement}.test.js`.

## HTML parsing is isomorphic: lazy jsdom import (#203, 2026-10-19)

The HTML handler's `parse` is now `parseHTML`: it uses the native `DOMParser` when one exists (browser) and only dynamically imports `jsdom` in Node, so bundlers can exclude jsdom from client builds and `octothorpes` is browser-importable. `parse` remains as an alias; jsdom stays a dependency for server use. A new test asserts the Node and DOMParser paths work and that no file in `packages/core/` statically imports jsdom.

**Files affected:** `packages/core/handlers/html/handler.js`, `src/tests/parseHTML.test.js` (new).

## Limit cap on subject/object-less queries; unbounded error reworded (#313, 2026-10-19)

Query shapes with no subject and no object now cap `limit` at 400: `limit=no-limit`, `limit=0`, or anything over the cap throws a 400 `QueryError` naming the cap, while shapes bounded by an `s` or `o` keep `no-limit` working. The cap lives in core as `capLimit(limit, cap = LIMIT_CAP)` exported from `multipass.js` for reuse by #266. The `getStatements` unbounded error is reworded from `query needs s, o, or rt` to `valid query refused as unbounded: add s, o, or rt to bound it`.

**Files affected:** `packages/core/{multipass,queryBuilders,client.js,CHANGELOG.md}`, `src/tests/limitCap.test.js` (new), `src/tests/getRouteErrors.test.js`.

## Internal links use the instance, not hardcoded octothorp.es (#228, 2026-10-19)

Self-links across the SvelteKit pages are now relative, so they stay on whatever instance serves them (next.octothorp.es/~ previously linked back to octothorp.es). The /~ tag grid links by term name instead of the stored term IRI, and [thorpe] tag chips do the same. The register page's copyable badge embed (which must stay absolute, since it lives on other sites) is built from `profile.identity.instance`, threaded through `load()`. External links (docs.octothorp.es, GitHub, mailto, vocab) and debug fixtures were left as-is.

**Files affected:** `src/routes/~/+page.svelte`, `src/routes/~/[thorpe]/+page.svelte`, `src/routes/register/{+page.server.js,+page.svelte}`, `src/routes/{about,ratbike,flyer}/+page.svelte`, `src/lib/components/Footer.svelte`.

## Markdown handler: wikilink resolution removed, alias precedence fixed (#289, 2026-10-19)

The declared-URI wikilink-resolution machinery (`buildTargetMap`, `AMBIGUOUS`, the `wikilinkTargets` option, resolution warnings) is deleted from the markdown handler — resolution belongs to the Memex client, not core. The handler is extraction-only: wikilinks stay on `output.wikilinks`, never become edges. Frontmatter `uri` → `@id` identity (#246) is kept. Bug fixed: an alias (`date`/`published`) appearing before an explicit canonical key (`postDate`) used to win on insertion order; explicit keys now always beat aliases.

**Files affected:** `packages/core/handlers/markdown/{handler,wikilinks}.js`, `src/tests/{markdownHandler,markdownWikilinks}.test.js`.

## Web components import core, shared duplicates deleted (#205, 2026-10-19)

`shared/multipass-utils.js` and `shared/display-helpers.js` are deleted; their logic moved into `packages/core/utils.js` (`parseMultipass`, `multipassToParams`, `extractWhatBy`, `getTitle`, `getUrl`, `formatDisplayDate` — renamed to avoid the publisher `formatDate`) and all components import from `octothorpes`. `parseMultipass` now uses core's stricter `isValidMultipass` (requires `meta.title`, returns `{valid, error}`). `shared/octo-store.js` stays: it is Svelte-store fetch wiring with no core equivalent. Component build verified jsdom-free.

**Files affected:** `packages/core/{utils,client}.js`, `src/lib/web-components/{octo-backlinks,octo-multipass,octo-multipass-loader,octo-thorpe}/*.svelte`, `src/lib/web-components/shared/` (two files deleted), `src/tests/web-components.test.js`, `static/components/*`.

## Built web components untracked; stale chunk accumulation fixed (#254, 2026-10-19)

`static/components/*.js` and `*.js.map` are no longer committed — they're gitignored and regenerated by `build:components`, which both deploy paths (Vercel and the Railway Dockerfile) run via `npm run build`. The components Vite config now deletes previous JS/map output before each build (scoped so hand-written demo HTML survives; `emptyOutDir` stays off), ending the content-hash chunk pileup. Sourcemaps are disabled: `static/` is served publicly and the maps exposed full component source.

**Files affected:** `vite.config.components.js`, `.gitignore`, `static/components/*` (40 built files untracked/removed).

## Profile schema errors hand-written; harmonizer/publisher boot validation (#287, 2026-10-19)

Profile schema failures now name the bad value, the allowed set, and a one-line why — hand-written for `policies.access.registration`, `policies.indexing.mode` and `identity.terms`; generic enum/required/unknown-key/pattern messages pull the schema `description` elsewhere, with ajv text as the fallback (ajv 6's `dataPath` was also being read as `instancePath`, so every error previously said `(root)`). Site harmonizers validate against a new `harmonizer.schema.json` (shipped and exported from core, usable as `$schema` for editor autocomplete); malformed extraction rules now fail at load with the field named. Publishers get a boot-time shape check (`validatePublisher`): `render` required, flat/explicit resolvers need `{ id, schema }`.

**Files affected:** `packages/core/{profile.js,discover.js,client.js,package.json}`, `packages/core/harmonizer.schema.json` (new), `src/tests/profileValidationMessages.test.js` (new), `src/tests/{harmonizerDiscovery,publisherDiscovery}.test.js`.

## Builtin harmonizers extracted to flat JSON; site files override by name (#296, 2026-10-19)

The eight builtin harmonizers are now JSON files under `packages/core/harmonizers/`, the same shape as site files (validated against `harmonizer.schema.json`, `$schema`-annotated), with a `{{instance}}` token resolved at registry build — in site files too. A site file in `api.harmonizers.dir` named after a builtin now replaces it, with a one-time boot warning (``site harmonizer `default` replaces builtin``); other collisions still throw. The resolved profile's `api.harmonizers.available` entries are now `{ name, source: builtin | declared }`. Parity with the old inline objects is pinned by fixtures captured pre-change (registry shape + extraction output). The schema's rule definition was broadened to cover JSON-mode shapes (`schema-org`'s string arrays and nested rule objects).

**Files affected:** `packages/core/harmonizers/*.json` (new), `packages/core/{harmonizers.js,resolveProfile.js,client.js,harmonizer.schema.json,package.json}`, `src/lib/indexing.js`, `src/tests/builtinHarmonizers.test.js` (new), `src/tests/fixtures/builtin-harmonizers*` (new), `src/tests/{resolveProfile,profileEndpoints}.test.js`.

## Relay profile page: how to block this relay (#320, 2026-10-19)

`/profile` gains a "Blocking this relay" section: the `<meta name="octo-policy" content="no-index">` snippet, plus plain notes on what else is honored. The robots meta binds only active-mode crawls, a User-Agent block (`Octothorpes/... (+instance)`) targets one relay, and robots.txt is not read. No markup names a single relay; the page says so.

**Files affected:** `src/routes/profile/+page.svelte`.

## Generated vocabulary document (#291, 2026-10-19)

`/vocabulary` serves a generated RDFS description of the instance's terms — core protocol classes/predicates (incl. `octo:Term rdfs:subClassOf skos:Concept`), declared `api.documentRecord` predicates (`rdf:Property`, `rdfs:label`, `rdfs:range` from the profile range enum, `rdfs:isDefinedBy <instance>`), and declared link-type subtypes (`rdfs:subClassOf octo:Link`). Content-negotiated Turtle / JSON-LD / HTML, generated on request from the resolved profile, canonical full IRIs only with a legacy-spelling note. The stale hand-written `/vocab` page is replaced by a 301 to `/vocabulary`; the mount is advertised in `api.routes`.

**Files affected:** `packages/core/vocabulary.js` (new), `packages/core/{client,resolveProfile}.js`, `src/routes/vocabulary/+server.js` (new), `src/routes/vocab/` (+page.svelte deleted, redirect +server.js), `src/lib/op.js`, `src/tests/vocabulary.test.js` (new).

## domains/posted rejects s=; domains restored to the matrix as clean-db-only (#266, 2026-10-19)

`/get/domains/posted` now rejects `s=`/`not-s=` with a 400 QueryError naming the fix (`use pages/posted to filter by subject`) instead of silently returning the full list; subject-less, it falls under #313's limit cap. `matrix-domains-posted` is back in the smoketest matrix — subject-less and tagged `cleanDbOnly`, so capture and compare skip it unless the run wiped (or `--clean-db` asserts a clean store), killing the old ~100-domain fixture brittleness. Golden lands with the batch-wide regen.

**Files affected:** `packages/core/{multipass.js,CHANGELOG.md}`, `src/routes/debug/api-check/{matrix.js,+server.js}`, `src/tests/integration/{queries.js,queries.test.js,smoketest.test.js}`, `src/tests/getRouteErrors.test.js`, `scripts/smoketest.js`.

## Case-insensitive term matching on search/fuzzy reads (#253, 2026-10-19)

Term matching now folds case on read: the `/~/[term]` search page compares `LCASE`'d term IRIs (via the new core `caseInsensitiveTermClause`), so `mytag` finds pages thorped `MyTag` in any stored casing. The fuzzy query modes do the same — `fuzzy` termsOnly include/exclude compare `LCASE(STR(?o))` against a lowercased IRI list instead of enumerating cased variants, and `very-fuzzy` `CONTAINS` folds both sides. Storage keeps the author's casing; `exact` mode stays case-sensitive (pinned by test). Stale-tags-after-rename and deleted-post persistence moved to #322.

**Files affected:** `packages/core/{utils.js,queryBuilders.js,client.js}`, `src/routes/~/[thorpe]/load.js`, `src/tests/caseInsensitiveTerms.test.js` (new).

## Mention-first pages gain octo:created at real-index time (#311)

Pages first seen as link targets got only `rdf:type octo:Page` from `mentionTriples`; the later real index skipped `createPage` because the node existed, so `octo:created` was never written and the page vanished from `everything/posted` outside `match=origin`. `ingestBlobject` now keys its exists-check on `octo:created` (ASK) instead of `rdf:type`, so `createPage` backfills the date on first real index. Write-side only; query patterns untouched (#282). Pages already in prod stores stay dateless until re-indexed — a possible cutover-chore migration, flagged in the report.

**Files affected:** `packages/core/indexer.js`, `src/tests/indexing.test.js`.

## Very-fuzzy matching finds percent-encoded terms; one write-side term encoding (#306, 2026-10-19)

`very-fuzzy` `CONTAINS` ran raw query text against stored IRIs, so `site changes` could never match `~/site%20changes`. Read-side variants are now percent-encoded with termIri's rules (new `termIriSegment` helper), stacking with #253's case-folding; `fuzzy` and `very-fuzzy` lists also include the legacy `new URL()`-style non-ASCII spelling (`caf%c3%a9`) so pre-#306 RDFa-written data still matches. Write side unified: the RDFa path returns `termIri` directly instead of round-tripping through `new URL().href`, so both paths store non-ASCII raw (`café`). Legacy %-encoded non-ASCII terms stay readable but are a candidate cutover-chore migration.

**Files affected:** `packages/core/{utils.js,queryBuilders.js,ld/rdfa2triples.js}`, `src/tests/{caseInsensitiveTerms,termIri}.test.js`.

## ?st= queries arbitrary relationship subtypes (#200, 2026-10-19)

`?st=` sets `filters.subtype` directly, so harmonizer-written subtypes (`octo:Sameas`, `octo:Reply`, ...) are queryable without a declared `[by]` alias: `/get/pages/linked?s=...&st=Sameas`. It applies only to generic link `[by]` values — term/posted/webring queries and a conflicting typed alias (`cited?st=Sameas`) get a 400 QueryError; a redundant matching st is allowed. Values are validated as bare local names and case-normalized like write-side `resolveSubtype`. `st` is advertised in `GET_PARAMS`.

**Files affected:** `packages/core/{multipass.js,apiGrammar.js}`, `src/lib/converters.js`, `src/tests/stParam.test.js` (new).

## Link targets normalized on read: www / trailing-slash spellings are one URL (#276, 2026-10-19)

Exact URL matching now widens each queried URI into its 4-variant equivalence class — `www.` and trailing slash toggled, nothing else (no other subdomain, no path/query normalization; hand-rolled, not `normalize-url`). New core helper `uriVariants(uri)` in `uri.js`; `formatUris` expands and dedupes, so exact subject AND object includes, exclusions, and `mode=all` (variants OR'd per input, inputs still AND'd) all inherit it. Term IRIs are exempt (`expand: false`). Exclusions also moved from a `VALUES`+`NOT IN` join (which leaked and duplicated rows with multi-row lists) to inline `NOT IN` lists, and exact object exclusion routes by type instead of term-ifying URLs. Stored triples keep the author's spelling; no migration.

**Files affected:** `packages/core/{uri.js,queryBuilders.js,client.js}`, `src/tests/urlVariants.test.js` (new).

## Endorsement gating wired into handleMention (#213, 2026-10-19)

The dead wiring is live: a Backlink node is now minted only when a reciprocal mention exists or the target origin has endorsed the linking origin (same-origin always passes) — Bookmark/Cite/Link are not gated, and the flat mention triple is always written. `friends.endorsed` is consumed: `<link rel="octo:endorses">` declarations become `<sourceOrigin> octo:endorses <targetOrigin>` triples, per-origin, deduped on re-index (new `recordEndorsements`). Reciprocal mentions never mint `octo:endorses`. Also fixed: `checkEndorsement` passed the subtype as the reciprocal-ASK predicate (invalid SPARQL) and compared raw origins; it now uses `octo:octothorpes` and canonical origins. Behavior change: unreciprocated, unendorsed cross-origin Backlink-subtype mentions no longer produce a Backlink node (accepted consequence; smoketest backlinked goldens are empty, so no golden impact).

**Files affected:** `packages/core/indexer.js`, `src/tests/indexing.test.js`.

## Endorsed/reciprocal generic Links are promoted to Backlinks (#213, 2026-10-19)

Per the 2026-10-19 ruling: when a cross-origin generic `Link` passes the same `checkEndorsement` gate (target-endorses-source or reciprocal mention), a `Backlink` node is now minted alongside the normal Link node, in the same batched insert. Same-origin links are never promoted (origin equality is checked before the gate, since `checkEndorsement` passes same-origin for the Backlink subtype); Bookmark/Cite and harmonizer subtypes are untouched; the existing `extantBacklink` check dedupes re-indexes. Golden impact: both smoketest backlinked goldens stay empty — devdemo cross-links are same-origin and its external link targets are neither reciprocal nor endorsing.

**Files affected:** `packages/core/indexer.js`, `src/tests/indexing.test.js`.

## Term RSS feed matches the search page (#253 follow-up, 2026-10-19)

`/~/[thorpe]/rss` now builds its query through `termFeedQuery`, which uses the same `caseInsensitiveTermClause` as the term search page, so the feed and the page render the same result set; full-URL params keep exact matching. The timestamp triple reads off the bound term IRI, following stored casing.

**Files affected:** `src/routes/~/[thorpe]/rss/{+server.js,query.js (new)}`, `src/tests/termRssCaseInsensitive.test.js` (new).

## Profile page shows the relay's literal User-Agent (#320 follow-up, 2026-10-19)

The "Blocking this relay" section now displays the exact UA string the relay sends (computed server-side via core `userAgent()` with the profile's indexing mode + instance — e.g. `Octothorpes/0.5.5 (+https://octothorp.es/)`, with `(active; ` in active mode), plus nginx and Cloudflare one-liner block examples keyed on `+<instance>`.

**Files affected:** `src/routes/profile/{+page.server.js,+page.svelte}`.

## Builtin replacements lose the coherence exemption; creation-time warning pinned (#296 follow-up, 2026-10-19)

Per the 2026-10-19 ruling: a site harmonizer that replaces a builtin by name is now treated as a site harmonizer by `checkCoherence`'s reverse checks — createClient derives the builtin-exempt set from `listHarmonizerEntries()` after registration (a replacement carries `source: 'declared'`), so e.g. a replacement `default` with unqueried subtypes or undeclared documentRecord keys warns like any site file. The existing register-time "site harmonizer `default` replaces builtin" warning was verified to fire during `createClient` boot and is now pinned by tests.

**Files affected:** `packages/core/client.js`, `src/tests/harmonizerCoherence.test.js`.

## Production-safe indexing smoketest (2026-10-20)

`npm run production-smoke -- --instance=<url>` runs the indexing smoketest cycle against a live relay: reindex the devdemo URL set, settle, capture, diff. Every database-touching phase is gone, so it reads no credentials — no wipe (`deleteOrigin` is not imported, `--wipe` aborts), no registration insert, no dump. Three guards: the target must be passed explicitly (the `instance` env var is ignored), `--wipe`/`--dump` abort, and a run with no goldens aborts before any network call. Fixtures live in `golden-prod/` and `captured-prod/` because production's store holds data the dev target does not. Aborts when every `/index` POST returns 401/403, which means the origin is not registered rather than that the deploy regressed.

**Files affected:** `scripts/production-smoke.js` (new), `src/tests/integration/productionSmoke.test.js` (new), `src/tests/integration/golden-prod/`, `package.json`.

## v0.6.7 cutover: main replaced by development (2026-10-20)

`main` was replaced by `development` at `2262cb6` and tagged `v0.6.7`; the previous production code is archived at `archive/v0.6` (`151a3cb`), the only ref from which its 68 unique commits are reachable. The temporary tinylittleoffice demo was reverted first — it had become ungated when `877d633` dropped the `tlo_demo` flag, making the revert the only thing keeping it out of production. The TLO publisher spike was removed by deletion rather than by reverting merge `164d59e`, which also carries unrelated tracker and vocabulary-spec updates. The full demo is preserved on the pushed branch `tlo-demo-archive`. Two tests that stubbed `queryBoolean` with a blanket `true` were fixed: the #310 ban gate reads that as "origin is banned", so both threw before reaching what they test.

**Files affected:** reverts of `34ab134`, `877d633`, `0fcc888`, `741de14`, `5b1f9b1`, `849ee2b`, `f9fd55c`, `8faa329`; `static/publishers/{_tlo,tlo-cal,tlo-doc}` and `src/tests/tloPublishers.test.js` deleted; `src/tests/{rss-e2e,client-policy}.test.js`; `scripts/ban-purge-check.js` recovered from main.
## Builtin publishers extracted to flat files; site files override builtins by name (#323, 2026-10-21)

The four builtin publishers are now two-file modules under `packages/core/publishers/<name>/` — `resolver.json` (data) plus a plain-ESM `renderer.js` (code) — the same layout a site publisher uses under `api.publishers.dir`. `rss` stays an alias of `rss2`, so the registry still lists five names.

Builtins are loaded with STATIC imports and assembled into `BUILTIN_PUBLISHERS`, never discovered by a loader walk. That is the load-bearing constraint: core keeps zero filesystem imports, and routing builtins through the adapter's walk would reintroduce the failure where site extensions vanished on Vercel because `@vercel/nft` cannot trace a runtime `readdir` of `static/`.

A site publisher named after a builtin now replaces it with a one-time boot warning (``site publisher `rss2` replaces builtin``), mirroring #296 for harmonizers; the alias is untouched unless named directly. `api.publishers.available` entries carry `source: builtin | declared`, and `register()`'s flat/explicit wrapping moved into a shared `wrapPublisher`.

Parity is exact: registry shape and resolve+render output were captured from the pre-change inline registry and the flat-file build reproduces both byte for byte (volatile `lastBuildDate`/`DTSTAMP` stamped). Regenerate with `node src/tests/fixtures/capture-builtin-publishers.mjs`.

Live-verified on localhost: `/profile.json` marks the four builtins `builtin` and the four site publishers `declared`; `rss`, `ics`, `bluesky` and `standardSiteDocument` all return 200 with the right content type.

Also fixed in passing: the profile page rendered `api.harmonizers.available` with `.join(', ')`, which printed `[object Object]` for every entry after #296 changed them to objects.

**Files affected:** `packages/core/publishers/{rss2,standardSiteDocument,bluesky,ics}/{resolver.json,renderer.js}` (new), `packages/core/{publishers.js,client.js,resolveProfile.js,package.json,CHANGELOG.md}`, `src/routes/profile/+page.svelte`, `scripts/api-smoketest.js`, `src/tests/builtinPublishers.test.js` (new), `src/tests/fixtures/{capture-builtin-publishers.mjs,builtin-publishers.json,builtin-publishers-render.json}` (new), `src/tests/{resolveProfile,core,publisherDiscovery,publish-core}.test.js`.

## Integration/smoketest fixtures stop sending s= to domains/posted (#266 follow-up, 2026-10-21)

Six live-server rows failed after #266 made `domains/posted` reject `s=`: the generic matrix in `integration.test.js` and the grammar sweep in `api-smoketest.js` both set `s` for every what/by pair. Both now omit it when `what === 'domains'`, and the integration matrix skips the `limit=1000` variation there since the shape is subject-less and falls under the #313 cap of 400. Suite: 2078 passed, 12 skipped, 0 failed with the dev server up.

**Files affected:** `src/tests/integration.test.js`, `scripts/api-smoketest.js`.

## /vocabulary gains format paths; the HTML links work again (#324, 2026-10-22)

The HTML view's "Turtle" and "JSON-LD" links pointed at `/vocabulary` itself with only a `type` attribute, which browsers ignore when deciding what to request, so clicking either one reloaded the HTML page. Content negotiation by `Accept` header was working the whole time; there was simply no way for a link to ask.

Per the 2026-10-22 ruling (separate paths, not a query parameter), the two serializations now have their own routes — `/vocabulary.ttl` and `/vocabulary.jsonld` — and the visible links plus both `<link rel="alternate">` tags point at them. `/vocabulary` keeps negotiating on `Accept` exactly as before. Rendering and both response helpers moved to `src/routes/vocabulary/render.js`, shared by all three routes, so the negotiated and direct paths cannot drift.

`api.routes.vocabulary` still advertises the single canonical `/vocabulary`: the serializations are discoverable from the document's own `rel="alternate"` tags, which is the standard mechanism, and expanding the profile shape for them would buy nothing.

Verified live: `/vocabulary` -> `200 text/html`, `/vocabulary.ttl` -> `200 text/turtle`, `/vocabulary.jsonld` -> `200 application/ld+json`.

**Files affected:** `src/routes/vocabulary/{+server.js,render.js (new)}`, `src/routes/vocabulary.ttl/+server.js` (new), `src/routes/vocabulary.jsonld/+server.js` (new), `src/tests/vocabularyRoutes.test.js` (new).

## /profile leads with a server identity card; api.coherence goes internal (#325, 2026-10-22)

`/profile` now opens with an identity card — instance, contact, who can index here, indexing trigger, term prefix, rules — and everything machine-facing moved under one `Advanced` heading: policies in full, the API surface, the vocabulary, and the "Blocking this relay" section (moved there per the 2026-10-22 ruling). The former top-level sections are demoted one heading level inside Advanced, so the page is one `h1`, a card, and one `h2` a stranger can skip. Content is unchanged apart from the arrangement; the card's grid collapses to one column under 30rem.

`api.coherence` no longer appears in the resolved profile. The #293 check still runs once at client init and still warns, but the four lists (`uncapturedLinkTypes`, `uncapturedDocumentRecord`, `unqueriedSubtypes`, `undeclaredDocumentRecord`) are operator-debugging output about the relay's own misconfiguration — publishing them tells the world which declared link types return nothing. The report is now reachable as `client.coherence` for internal use, and authoring `api.coherence` remains a schema error.

Verified live: `/profile` renders `h1` -> identity card -> `Advanced` -> Policies/API/Vocabulary/Blocking, and `/profile.json` no longer carries `api.coherence`. Suite: 2082 passed, 12 skipped, 0 failed with the dev server up. The `profile-resolved` smoketest golden drops the `coherence` key in the batch-wide regen.

**Files affected:** `src/routes/profile/+page.svelte`, `packages/core/{resolveProfile.js,client.js,CHANGELOG.md}`, `src/tests/harmonizerCoherence.test.js`.

## access.whitelist renamed to access.allows, and allows gains terms (2026-10-22)

Profile consistency cleanup: `policies.access.whitelist` is now `policies.access.allows`, so the two list objects read as a pair — `blocks` and `allows`, each carrying `domains` and `terms`. The old `whitelist` key is a schema error rather than a silent fallback, which is the point: a profile that still says `whitelist` fails loudly instead of quietly dropping its allowlist. `originWhitelisted` is renamed `originAllowed`, and the closed-mode refusal reads `Origin is not on this server's allowlist.`

`allows.terms` is new, and mirrors `blocks.terms` in every respect but one. Semantics as implemented:

- It is ORTHOGONAL to the registration mode, applying under `registered`, `open` and `closed` alike, exactly like `blocks.terms`.
- Enforcement is at statement-write time during indexing: a term the list does not name has its octothorpe dropped while the rest of the page indexes normally.
- An EMPTY list means UNRESTRICTED, never "allow nothing" — the asymmetry with the blocklist, since a relay with no allowlist must keep minting every term it is sent.
- `blocks` WINS over `allows`: a term named by both is refused.
- It is NOT retroactive and has no read-time counterpart, same as `blocks.terms`; existing terms stay (deletion is epic #271).

Both lists share one normalizer (`normalizeTerm`), so casing and stray slashes cannot evade either, and the two decisions are composed in a single `termWritable(term, access)` that the indexer calls in place of `termBlocked`. `allows.terms` takes the same array-or-path form as every other list slot and is never warned on, because an empty list has no inert-configuration case. The schema test that previously asserted a terms allowlist was REJECTED now asserts the opposite, plus a new case pinning that `whitelist` is refused.

The profile page's "Blocked terms" section became "Term gates", listing both lists with the blocks-wins rule stated.

Suite: 2090 passed, 13 skipped, 0 failed. The 13 skipped are the live-server integration tests: the running dev server caches `profile.schema.json` as a JSON module, so it was still validating against the pre-rename schema and 500ing on every route until restarted — live verification of this change is still outstanding.

**Files affected:** `packages/core/{profile.schema.json,access.js,profile.js,indexer.js,client.js,scaffold.js,origin.js,CHANGELOG.md}`, `octothorpes.json`, `profiles/bearblog/octothorpes.json`, `src/routes/profile/+page.svelte`, `src/tests/fixtures/profiles/document-record.json`, and the access/profile test files.

## Schema documents are served at their $id (2026-10-22)

`profile.schema.json` declares `"$id": "https://octothorp.es/profile.schema.json"` and `harmonizer.schema.json` the equivalent, but neither URL served anything — 404 on production, on next, and locally. `$id` is a schema's published identity, so an operator authoring a profile outside this repo had nothing to point `$schema` at.

Both are now served from the core package's own copy, so the file and its advertised identity cannot disagree. Responses are CORS-open (`Access-Control-Allow-Origin: *`), because editors and validators fetch a schema cross-origin, and carry `Cache-Control: public, max-age=3600`. Content type is `application/json` rather than `application/schema+json`: every tool parses the former, not all of them handle the latter.

`api.routes` is deliberately untouched — the schema URL is discoverable from the `$schema`/`$id` pair, and expanding the resolved profile's shape for it would shift the goldens again for nothing.

In-repo profiles keep pointing `$schema` at the relative path (`./packages/core/profile.schema.json`). That is on purpose: a served URL would validate branch work against whatever production last deployed.

Verified live: both paths return `200 application/json; charset=utf-8` with the correct `$id`, and the served profile schema carries the renamed `access.allows` slot.

**Files affected:** `src/routes/profile.schema.json/+server.js` (new), `src/routes/harmonizer.schema.json/+server.js` (new), `src/tests/schemaRoutes.test.js` (new).

## Term lists see through percent-encoding (#327, 2026-10-22)

`blocks.terms` and `allows.terms` compared raw text, so the encoded spelling of a listed term evaded them. The spellings are not merely similar — they are the SAME TERM in the store: `termIriSegment` encodes a space to `%20` and preserves an already-valid escape, so the names `site changes` and `site%20changes` both mint `~/site%20changes`. Reproduced against the real harmonizer: `<a rel="octo:octothorpes" href="{instance}~/site%20changes">` is captured as the literal name `site%20changes`, which is exactly how an author would have slipped a listed term past the gate in link form.

Both lists now canonicalize FORWARD — name to IRI segment, lowercased — on entries and inputs alike, so they compare what the store actually keys on. Canonicalizing forward rather than decoding is the part that matters: a doubly-encoded `site%2520changes` remains its own term rather than being over-decoded into a term the relay never named, and a malformed escape (`bad%zz`) is left as-is instead of throwing the way `decodeURIComponent` would. A value that arrives as a full term IRI reduces through `termName` first, decoded exactly once, the same way the read path reads a term back.

One honest limit, pinned by a test: `~/montréal` and `~/montr%C3%A9al` are genuinely different IRIs in the store today — the legacy non-ASCII spellings noted as a #306 cutover chore — and the lists follow the store rather than guessing. When those IRIs are normalized, the comparison follows for free, since both sides derive from `termIriSegment`.

Behavior change worth noting before deploy: an existing `blocks.terms` list may begin matching link-form octothorpes it previously admitted. Nothing already written is removed — this is prospective, like the rest of the term gating.

**Files affected:** `packages/core/{access.js,CHANGELOG.md}`, `src/tests/accessGate.test.js`.

## 07-tidy-batch merged into development (2026-10-22)

Merge commit `9f32411`, no fast-forward. Five textual conflicts, all from both branches editing the same tails: `.gitignore` (kept both ignores), `packages/core/package.json` `files` (union — `harmonizer.schema.json` and `CHANGELOG.md`), the release notes (both blocks kept, development's 2026-10-20 entries slotted into date order ahead of the branch's 10-21/10-22 ones), and `src/tests/{client-policy,rss-e2e}.test.js`, where both branches had independently fixed the same #310 blanket-true ASK stub — development's named `notBanned` helper won.

Two SEMANTIC conflicts git could not see, caught by the suite rather than by the merge:

1. `src/tests/extensionDiscovery.test.js` expected the `tlo-cal`/`tlo-doc` publishers, which development deleted in the pre-cutover TLO revert. The expectation is now `['readable', 'semble']`.
2. `src/tests/integration/productionSmoke.test.js` has no clean-db guard, so #266's restored `matrix-domains-posted` entry demanded a golden that cannot exist — production-smoke is credential-free by design and NEVER wipes. It now skips `cleanDbOnly` entries the way `smoketest.test.js` does.

Suite on the merge result: 2075 passed, 13 skipped, 0 failed, with the live-server integration tests executing (163 passed).

**Files affected:** `src/tests/extensionDiscovery.test.js`, `src/tests/integration/productionSmoke.test.js`, plus the five conflict resolutions.

## Batch golden regen against the deployed post-merge baseline (2026-10-22)

`development` was pushed and deployed to next.octothorp.es (confirmed by the two new routes answering: `/vocabulary.ttl` and `/profile.schema.json` went 404 -> 200), then the goldens were re-blessed from a clean store: `--dump --wipe --reindex`, then `--update --clean-db`, then a fresh `--capture --clean-db` re-verified them (25/25).

Seven goldens changed and one is new, all accounted for:

- `profile-resolved.json` — three expected shifts and nothing else: `whitelist` -> `allows` (now carrying `terms`), `api.coherence` gone (#325), and `api.publishers.available` entries carrying `source` (#323).
- `matrix-domains-posted.json` — NEW, the clean-db-only capture restored in #266.
- `completeness-all-pages`, `filter-nots-posted`, `matrix-everything-posted`, `matrix-pages-posted`, and both RSS goldens — pure additions (no deletions), gaining `backlinked-page`, `tags-and-octothorpes` and `tags-only`. These are mention-first pages that previously had no `octo:created` and so never appeared in `posted` results: #311 landing is what put them there.

Also confirmed live on next: all 10 harmonizers resolve with `source` markers (`anchors` and `csv` included), which clears the #300 deployed-discovery regression the profile-resolved golden had been left encoding.

api-smoketest against next: 206 requests, 159 ok, 47 empty, 0 slow, 0 error, 0 5xx.

**One expected casualty of the wipe, not a regression:** `integration.test.js > webring queries > in-webring should return member pages` now fails. It asserts against `https://demo.ideastore.dev/demo-webring` and member pages on neocities/bearblog/wordpress — external data the wipe removed and the devdemo manifest does not reseed. The devdemo webring page has no indexed members either, so this test cannot pass against a freshly wiped store. It is one of the known seeding failures the staging-fixture plan tracks (docs/plans/point7/2026-06-15-integration-test-cycle.md), and it needs a seeded fixture rather than a code fix.

**Observation worth a ticket, not fixed here:** `static/components/octo-thorpe-demo.html` loads `https://octothorp.es/components/octo-thorpe.js` — a hardcoded production URL in a demo page, so the demo on next exercises production's component build. #228 covered the SvelteKit templates, not the static demo pages.

**Files affected:** `src/tests/integration/golden/smoke/` (7 updated, `matrix-domains-posted.json` new).

## Aliasing: the `aliased` link type and `octo:Alias` (2026-10-26)

Content-embedded aliasing works without a custom harmonizer. An author declares that two urls are the same resource with either form:

    <link rel="octo:aliases" href="https://rentry.co/abc/raw">
    <meta property="octo:aliases" content="https://rentry.co/abc/raw">

Query it at `/get/everything/aliased` or `/get/everything/linked?st=alias`. The declaration alone makes the route real — the merged link-type table drives the `by` axis and the subtype filter, and `/vocabulary` picks the class up as `subClassOf octo:Link` automatically.

Renamed before shipping: the first cut was `aliasOf` / `octo:AliasOf`, which carried an internal capital no other subtype has. Under #332 (three capitalization schemes for one relationship name) it is now `alias` / `octo:Alias` — the bookmark/cite/mention shape exactly, so `resolveSubtype`'s first-letter capitalisation is the only transform and nothing was added to #332's surface. Pre-alpha and the emitter and declaration landed the same day, so no store outside a local test store held an `octo:AliasOf` triple; no migration.

The `#296` registry-parity test now pins loss rather than growth: every section captured from the pre-`#296` inline registry must still be present and byte-identical, while a builtin gaining a new section passes. Without this, any future builtin harmonizer rule fails that test.

Filed, not fixed: **#331** — `extantBacklink` asks whether *any* blank-node relationship exists between a subject and object, with no `rdf:type` clause, so the first relationship class to land on a pair blocks every other. A pair already carrying a `Link` can never gain a `Bookmark`, `Cite` or `Alias`, and `handleMention` returns without an error or a log line. Blocked on #270: the RDF-star migration replaces the blank-node existence check outright.

Suite: 2073 passed, 16 skipped, 0 failed (integration auto-skipped, dev server down).

**Files affected:** `octothorpes.json`, `packages/core/harmonizers/default.json`, `src/tests/harmonizer.test.js`, `src/tests/harmonizerCoherence.test.js`, `src/tests/builtinHarmonizers.test.js`.

## #241: profile-declared origin schemes; no junk origin for non-http subjects (2026-10-26)

Non-http(s) subjects (`file:`, `obsidian:`) have no URL origin — `new URL(s).origin` is the string `"null"` — and the mention/thorpe write path fed that straight into its origin triples. Oxigraph base-resolves the relative `<null>` IRI into a junk node (locally `<http://0.0.0.0:7878/null>`) carrying `octo:verified "true"`, `rdf:type octo:Origin` and `octo:hasPart <file://...>`, one per store base.

The fix is declaration, not detection. A client lists its non-http(s) schemes in the profile: `policies.access.allows.schemes`, an array of scheme names without the colon (`["file", "obsidian"]`), beside `allows.domains`/`allows.terms`. Three write-path behaviors:

- **http(s)**: unchanged, full origin side-effects.
- **declared scheme**: relationship triples are written; every origin side-effect is skipped (no `octo:Origin` node, no `octo:verified`, no `octo:hasPart`). Webring membership and Link-to-Backlink promotion, both origin concepts, are also skipped.
- **undeclared non-http scheme**: rejected with a clear error before any write. A junk origin node can never be minted again. Absent/empty `schemes` is today's http(s)-only behavior, so every existing profile is unaffected.

The read-path sibling had a different root cause than suspected: `mentionTriples` types the OBJECT `octo:Page` but never the subject, and `op link` writes through `handleMention` alone (no page index, so no `createPage`). The subject therefore has no `rdf:type` triple at all, and `/get`'s query shape requires `?s rdf:type ?pageType` — verified against the live local store: the exact phase-1 pattern returns the `file:` subject with the type triple present and drops it without. `mentionTriples` now types the subject too, and an already-extant mention still backfills the type triple, so re-linking heals pre-#241 data. (This was latent for http subjects linked via `op link` without a full index, not just non-http ones.)

`subjectSchemeMode(subject, schemes)` in `packages/core/access.js` is the one classification point ('origin' | 'declared' | throw), exported from core; the indexer wraps it with the client-level `allows.schemes` default and per-call access overrides thread through `ingestBlobject`/`handler` exactly like the term lists.

Suite: 2104 passed, 12 skipped; the only failure is the known `in-webring` seeding gap (external data a wiped store cannot reseed), documented 2026-10-22.

**Files affected:** `packages/core/access.js`, `packages/core/indexer.js`, `packages/core/profile.js`, `packages/core/profile.schema.json`, `packages/core/client.js`, `src/tests/originSchemes.test.js` (new), `src/tests/accessGate.test.js`, `src/tests/indexing.test.js`, `src/tests/profileLoader.test.js`, `src/tests/resolveProfile.test.js`, `src/tests/schemaRoutes.test.js`.

## No-auth client tier: blobject submissions + #336 active-mode bypass (2026-10-27)

Clients that cannot or will not hold relay credentials can now harmonize locally and submit blobject JSON. `POST /index` with `mode: "blobject"` and `{ anchor, token, blobject }` runs `submitBlobject` in core. It is off by default: `policies.access.submissions` is `"never"` | `"registered"` | `"open"`, default `"never"`, so existing relays see no change.

Gates, in order: the submissions knob (and, for `registered`, a verified anchor origin; blocks.domains and bans apply), anchor auth, per-anchor rate bucket, then subject restriction. Anchor auth is stateless: the anchor serves `/.well-known/octothorpes` with `{ "submissionTokenHash": "<sha256 hex>" }`; the relay fetches it (no redirects, 4KB cap, cached per `indexing.cooldown`) and compares `sha256(token)` in constant time. There is no plaintext fallback. Every auth failure returns one external 403 message; the specific reason is logged only.

Subjects must be non-http(s) with a scheme declared in `allows.schemes`; any fetchable http(s) subject rejects the whole submission. Every opaque URI (subject, objects, uri-range documentRecord values) must use a declared scheme and is stored only in scoped form `https://<anchor>/.op/<scheme>/<remainder>` (`scopeIri`/`unscopeIri`). The anchor owns each scoped IRI through the new `octo:claims` property, written before the data. Raw opaque IRIs never reach the store. Relationship types are allowlisted, and `resolveSubtype` now refuses anything that is not a plain class name (it previously passed unknown types into `rdf:type <octo:...>` unescaped). Each (anchor, subject) pair is rate-limited by `indexing.cooldown`.

#336: `mode: active` now bypasses registration on the HTTP `/index` path. Active-mode admissions no longer write `octo:verified "true"` origins (treated like endorsement-only admissions), so crawler-initiated indexing cannot manufacture registered origins.

`createRemoteClient` (credential-free client with a capability handshake) is exported from core; its request errors now include the relay's response body.

**Files affected:** `packages/core/indexer.js`, `packages/core/anchorAuth.js`, `packages/core/scopedIri.js`, `packages/core/remoteClient.js`, `packages/core/access.js`, `packages/core/profile.schema.json`, `src/lib/indexing.js`, `src/routes/(endpoints)/index/+server.js`, `src/tests/blobjectSubmission.test.js`, `src/tests/anchorAuth.test.js`, `src/tests/scopedIri.test.js`, `src/tests/blobjectRoute.test.js`, `src/tests/remoteClient.test.js`, `src/tests/activeMode.test.js`.

## Backlink read-path fixes (#340, #341) and smoketest secondary origins (#334) (2026-10-27)

A Link promoted to a Backlink (2026-10-19 ruling) is stored as one blank node typed both `octo:Link` and `octo:Backlink`, and queries emit one row per type. The API reported `Link` for these because two layers merged the rows order-dependently: `getBlobjectFromResponse` compared against a lowercase `'link'` sentinel that never matched the stored `Link` (#340), and `createEnrichBlobjectTargets` then overwrote `o.type` keeping the first row and only demoting `Backlink` (#341, the layer that actually decided the live output). Both now use one `preferSubtype` precedence: specific subtype (Bookmark, Cite, ...) > Backlink > Link, lexical tiebreak among specifics, so row order never matters. Tests drive the full `api.get` path in `src/tests/blobject.test.js`.

#334: the devdemo smoketest now seeds secondary origins so cross-origin state survives a wipe. `SECONDARY_ORIGINS` in the manifest lists `demo.ideastore.dev` (`/demo-webring` only) then `octothorpes.neocities.org`; each is wiped and indexed after the primary origin has indexed and settled. Order is load-bearing: neocities' link to devdemo is only written as a Backlink if devdemo's origin-level `octo:endorses` triple already exists, and a pair first written as a plain Link never upgrades (#331). Preflight aborts if a secondary fixture is unreachable or its markup lost the relationship. New captures `secondary-backlinked-neocities`, `secondary-in-webring`, `secondary-linked-neocities` use per-query `scopeHosts` normalization. `wipe()` now also sweeps orphan URL-slug terms (`<instance>/~/<origin>/...`) that `deleteOrigin` leaves behind and that surfaced as bogus subject rows. The `in-webring should return member pages` integration test passes after a full wipe and reseed.

**Files affected:** `packages/core/blobject.js`, `src/tests/blobject.test.js`, `scripts/smoketest.js`, `src/tests/integration/{manifest,preflight,queries,normalize}.js`, `src/routes/debug/index-check/test-urls.yaml`, `src/tests/integration/golden/smoke/*`.

## Dependency audit (#319) (2026-10-28)

`npm audit` goes from 36 alerts (5 critical, 10 high) to 7, all low severity. Each major bump is its own commit with a full test pass; test results are unchanged from `development` (same 4 pre-existing failures).

- `npm audit fix` (non-breaking only).
- Removed the unused `jsonld-rdfa-parser` devDependency. It pulled in jsdom@13 and the deprecated `request` chain (xmldom, form-data@2, qs, tough-cookie@2, uuid@3), none of which had a fix.
- nodemailer 6 -> 10. `src/lib/mail/send.js` uses only `createTransport`/`sendMail`; the robot from-address still parses.
- jsonld 8 -> 9 in the app and core. Brings undici 6.29, clearing the undici and @fastify/busboy alerts. `ld/graph.js` has no test coverage; frame/compact were spot-checked by hand.
- svelte 4 -> 5 and vite-plugin-svelte 3 -> 4. Components run unchanged in legacy (non-runes) mode. The build adds lint-level compiler warnings only.
- vite 5 -> 8, vite-plugin-svelte 4 -> 7, vitest 1 -> 5. vitest 4+ refuses to `new` an arrow-function `vi.fn`, so the three JSDOM spy mocks now use a `function` implementation. `terser` is now an explicit devDependency because `vite.config.components.js` minifies with it. The five web components were rebuilt and checked in headless Chrome; total bundle size is about 274 KB, down from 391 KB.

Not done: SvelteKit 2 -> 3 (clears 2 of the 7 low alerts). It is a framework migration: config moves into `vite.config.js`, `$lib` becomes `#lib` across ~100 files, and `csrf.checkOrigin: false` is removed so CSRF is always on. That last one matters for cross-origin `POST /index`. The other 5 low alerts are `deepmerge` under vite-plugin-svelte 7, which has no fix yet.

**Files affected:** `package.json`, `package-lock.json`, `packages/core/package.json`, `src/tests/clientEndorsed.test.js`, `src/tests/htmlHandlerParse.test.js`, `src/tests/indexPolicyIndexer.test.js`.

## Vocabulary registry consumed by core (#195) (2026-10-28)

`packages/core/vocabulary.js` is now the registry that `indexer.js` and `queryBuilders.js` read, not only the source of the `/vocabulary` document. New exports: `CLASS` (frozen name map built from `BUILTIN_CLASSES`), `typeRef(name)` (emits the stored `<octo:Name>` form and throws on an unregistered name), and `SUBTYPE_ALIASES` (the alias map `resolveSubtype` reads, previously inline in `indexer.js`). Every hardcoded `<octo:Term|Page|Origin|Webring>` in those two files goes through `typeRef`, so the #270 IRI-form migration changes one function. `Button` is added to `BUILTIN_CLASSES` because core already writes it; it now appears in `/vocabulary`. Spec §4 naming fix: `context.json` (core and `src/lib/ld`) maps `Term` instead of `Octothorpe`. Not changed: stored IRIs, the `citation` alias, `api.js`/`utils.js`/`origin.js`/`termLabels.js` type literals.

**Files affected:** `packages/core/vocabulary.js`, `packages/core/indexer.js`, `packages/core/queryBuilders.js`, `packages/core/ld/context.json`, `src/lib/ld/context.json`, `src/tests/vocabularyRegistry.test.js`.

## Declared namespaces are metadata only; `import: true` rejected (#315) (2026-10-28)

Implements the 2026-10-22 cheap-path ruling. `vocabulary.namespaces` entries are declaration metadata only and never reach the SPARQL prologue. The schema description now says so. `import` is `const: false`, so `import: true` fails validation until #270. The dead `namespaces` plumbing is removed from `createClient().get()` and `src/lib/op.js`. `skos` was already in `ld/prefixes.js` (#286); it is now also in `BUILTIN_NAMESPACES`, and a new test keeps the two in lockstep. The root and Bear profiles drop `"import": true` from their `skos` declaration. Goldens under `src/tests/integration/*/smoke/profile-resolved.json` are updated to `"import": false`; `skos` stays `source: "declared"`, since the root profile still declares it.

**Files affected:** `packages/core/profile.schema.json`, `packages/core/queryBuilders.js`, `packages/core/client.js`, `src/lib/op.js`, `octothorpes.json`, `profiles/bearblog/octothorpes.json`, `src/tests/{profile-schema,profileLoader,resolveProfile,documentRecord-query,client-documentRecordSchema}.test.js`.

## Relationships stored as RDF 1.2 reifiers (#270) (2026-10-30)

Relationships no longer use the flat `<s> octo:octothorpes <o>` fact plus a hand-rolled blank node (`octo:url`, subtype, terms, `octo:created`). Each is now one base triple plus a named reifier, written with annotation syntax `<s> octo:octothorpes <o> ~ <R> {| ... |}` (`<R> rdf:reifies <<( s p o )>>`) on Oxigraph 0.5.13. `octo:url` is retired on relationship nodes; the subtype is a full class IRI (`https://vocab.octothorp.es#Bookmark`) on the reifier; terms and a single first-wins `octo:created` hang off the reifier. Reifier IRIs are deterministic: `https://vocab.octothorp.es/r1/<hash>`, SHA-256 over canonical subject, predicate, canonical object and subtype. Re-indexing is idempotent with no `ASK` guard, and a page that bookmarks and cites one target gets two reifiers (#331). `canonical()` keeps non-empty fragments (2026-10-30 ruling).

Migration on a production dump: 2,454 blank-node closures -> 2,388 reifiers, 60 duplicates merged, 263 missing base triples asserted, 249 URL spellings converged. A whole-DB before/after capture (3,138 `/get` requests) shows 0 unexplained diffs. Intended changes: blobject and pages dates are now deterministic (max candidate, total `ORDER BY`); `/get` `s=`/`o=` inputs pass through `canonical()` so legacy spellings still match; target URLs containing `/~/` are no longer misread as terms. `deletePage`/`banOrigin` still match the old shape until #248. Full report: `docs/plans/point7/2026-10-30-270-migration-report.md`.

**Files affected:** `packages/core/reifier.js`, `packages/core/indexer.js`, `packages/core/queryBuilders.js`, `packages/core/blobject.js`, `packages/core/utils.js`, `packages/core/vocabulary.js`, `scripts/equivalence/`, `scripts/migrate-270/`, `docs/plans/point7/2026-10-29-graph-storage-model.md`, `docs/plans/point7/2026-10-29-reifier-minting-spec.md`.

## Deletion cleanup: delete.js removed, /index deletion result, fast.* exclusion (#248, Phase 7) (2026-11-02)

The `delete.js` shim and its re-exports are gone; `createDeleter` (`deleter.js`) is the only deletion surface. `scripts/smoketest.js` wipes through `createDeleter().hardDeleteOrigin`; `delete.test.js` was folded into `deleter.test.js` (its cases were already covered there). `/index` now answers a deletion-trigger result (404/410/withdrawn on a known page) with 200 `{ status: 'deleted', message, uri, mode, reason }` instead of `status: 'success'`. `fast.terms/term/domain/backlinks/bookmarks` skip soft-deleted pages via `unavailableFilter`; the indexer write-path queries (`getAllMentioningUrls`, `webringMembers`) are unchanged.

**Files affected:** `packages/core/delete.js` (removed), `packages/core/client.js`, `packages/core/api.js`, `src/routes/(endpoints)/index/+server.js`, `scripts/smoketest.js`, `src/tests/{delete (removed),deleter,indexRouteDeletionResult}.test.js`.

## Flat relationship date fact no longer written (#268, write half) (2026-11-03)

`mentionTriples` stops emitting `<s> <o> <ts>`; relationship dates live only on the reifier's `octo:created`, which every query builder already reads. The base triple and type triples are unchanged. `deleteMention`/`deleteThorpe` keep deleting the legacy fact so pre-#268 data still gets cleaned. New `scripts/migrate-270/drop-flat-dates.js` removes existing facts (dry-run by default, `--apply` deletes in batches, same `--sparql` and Basic-auth env as `migrate.js`); it matches pairs that have the `octo:octothorpes` base triple and skips Term-typed objects, because term usage facts (`<s> <termIri> N`) are still written. Local bed: 2,438 facts dropped, recount 0, read-path tests green on the cleaned store. Not yet run against next or prod.

**Files affected:** `packages/core/indexer.js`, `packages/core/deleter.js`, `scripts/migrate-270/drop-flat-dates.js`, `src/tests/indexing.test.js`, `src/tests/reifierDateReadPath.test.js`.

## Retro-promote reciprocal Links to Backlinks (#353) (2026-11-03)

Link promotion is lazy (it fires only when the originating page re-indexes), and the #270 migration did not backfill it. New `scripts/migrate-270/retro-promote.js` sweeps Link reifiers with no Backlink reifier on the same (s, o), keeps cross-origin pairs that pass the `promoteLink` gate (`<o's origin> octo:endorses <s's origin>` or reciprocal `<o> octo:octothorpes <s>`), and mints the Backlink reifier with the indexer's deterministic IRI. `octo:created` is copied first-wins from the Link reifier. Dry-run by default; `--apply` batches; same `--sparql` and Basic-auth env as `migrate.js`; idempotent. `storedOrigin` is ported from the indexer closure; the `originMode` check is approximated by requiring http(s) on both ends. Local bed: 107 of 1,553 unpromoted Links promoted, re-run finds 0. Not yet run against next or prod.

**Files affected:** `scripts/migrate-270/retro-promote.js`, `src/tests/retroPromote.test.js`.

## Re-index retracts stale thorpes and mentions (#322) (2026-11-04)

A successful re-index now removes what the page no longer asserts. Before this, renaming a tag left the old octothorpe attached forever, and dropped links kept their relationships.

- New `deleter.reconcilePage(s, { terms, mentions })` compares the fresh harvest to S's stored subject-position statements and hard-retracts the stale ones: term attachments (`deleteThorpe`), whole mentions (`deleteMention` without subtype), single dropped subtypes (`deleteMention` with subtype), and dropped relationship terms on reifiers that survive.
- `ingestBlobject` calls it after all writes succeed, so it runs for both `/index` and blobject submissions, and never on failed fetches (dead pages stay with `handleDeadPage`).
- A declared Link keeps an existing promoted Backlink. A declared Backlink whose gate is withheld this run keeps its existing reifier.
- The fresh set is built before the term blocklist applies, so newly blocked terms are not retracted here (still #271).
- Other pages' statements about S are never touched. Term nodes stay.
- A reconciliation error is logged and does not fail the index.

**Files affected:** `packages/core/deleter.js`, `packages/core/indexer.js`, `src/tests/reindexReconcile.test.js`.

## Relative link hrefs resolve against the indexed page (#356) (2026-11-04)

`parseHTML` built its JSDOM document with no URL, so `element.href` on `<a rel="octo:octothorpes" href="/tags/x.html">` returned the raw path. Oxigraph resolved those relative IRIs against its own endpoint, which is where the `http://octothorpes.fly.dev/...` rows in prod came from (audit: 3441 triples, 328 IRIs, latest write 2026-10-16). `parseHTML(html, contentType, { url })` now sets the JSDOM `url` (or injects a `<base>` on the DOMParser path), and `dispatch` passes the page URI to both `parse` and `harmonize`. `handleMention` already drops relative, empty, and undefined targets via `canonical()` with a warning; new tests cover that. Existing fly.dev data is not cleaned up yet.

**Files affected:** `packages/core/handlers/html/handler.js`, `packages/core/indexer.js`, `src/tests/relativeHrefBase.test.js`, `docs/plans/point7/2026-11-04-356-flydev-audit.md`.

## Alias consent gate and revocation -- #345

Aliasing is no longer unilateral. `handleMention` gates the `Alias` subtype (`checkAliasConsent` in `packages/core/indexer.js`) before minting the Alias reifier. A cross-origin alias is written only when one of these holds:
- the subject and object share an origin
- the object's origin endorses the subject's origin (`octo:endorses`)
- the reverse Alias reifier (object -> subject) already exists, checked by its minted IRI
- the object has a pending claim toward the subject. Both Alias reifiers are then minted and the claim is deleted. The reverse reifier's deterministic IRI is the duplicate guard.

When none hold, the indexer writes a plain `<s> octo:aliasClaim <o>` triple (no reifier) and `/index` returns a `warnings` array alongside `status: success`. No `/get` query builder reads `octo:aliasClaim`. Declared non-http subjects (e.g. `file:`) can only alias across origins through reciprocity. `ingestBlobject` and `handler()` return `{ warnings }`.

Revocation (rulings 2026-11-04): aliases are bidirectional and live. When a re-indexed page no longer carries the alias toward O (mention dropped or downgraded to another subtype), `reconcilePage` deletes S's Alias reifier and also the reverse O -> S Alias reifier with its properties. This is the one place reconcile touches a statement whose subject is not S. O's base triple stays; O's next re-index re-runs the gate and records a pending claim. Stale `<s> octo:aliasClaim <o>` triples are also retracted on re-index.

Withdrawn consent: when the gate returns pending for a pair that already holds a live S -> O Alias reifier (for example, the endorsement that admitted it was dropped), `handleMention` revokes both Alias directions via the shared `deleter.revokeAlias`, then records the pending claim. The warning says the alias was revoked pending renewed consent. Pre-#345 unilateral aliases therefore expire on their origin's next re-index. A live reverse O -> S alias counts as consent, so a mutual alias sustains itself until one side drops it.

Scope: consent is inferred from indexable public URLs only. Token-based consent and revocation for non-indexable sources (no-auth, local, private) is a later extension; the seam is `checkAliasConsent`.

Affected files: `packages/core/indexer.js`, `packages/core/deleter.js`, `src/routes/(endpoints)/index/+server.js`, `src/tests/aliasConsent.test.js` (new), `src/tests/aliasRevocation.test.js` (new), `src/tests/originSchemes.test.js`, `src/tests/subtypePaths.test.js` (stale `AliasOf` -> `Alias`).

## Blobject entries keyed on (uri, subtype) (2026-11-05)

`getBlobjectFromResponse` no longer collapses a target's subtypes into one entry: each declared subtype (Bookmark, Cite, ...) gets its own `octothorpes` entry with the terms of its own reifier, `type` stays a string. Inferred Backlink absorbs the generic `link` row and never appears alongside a specific subtype. `createEnrichBlobjectTargets` matches. Consumers that dedupe by `uri` can now see several rows per target; `/discover` and `api.get` consumers were not audited.

**Files affected:** `packages/core/blobject.js`, `src/tests/blobject.test.js`.

## Diff-driven re-index: zero writes on unchanged pages (#267, #322) (2026-11-05)

`ingestBlobject` now reads the page's stored state up front (`readPageState`, two SELECTs), diffs it against the fresh harvest (`diffPageState`, pure and unit-tested), writes only the differences, and deletes through the same diff. An unchanged re-index issues zero SPARQL writes (live-store test with write spies); the old per-reifier sweep in `reconcilePage` is gone. Conditional gates (Backlink promotion, cross-origin, alias consent #345) are re-derived, not guessed, so promotion/revocation/pending-warning behavior is unchanged. A failed stored read falls back to write-everything; reconcile errors stay log-only. `ingestBlobject` gains `reconcile` (default `true`); `false` skips deletions only — required before any partial-set batch write. `mintSiteNum` and the webring join are now guarded by existence checks.

**Files affected:** `packages/core/deleter.js`, `packages/core/indexer.js`, `src/tests/reindexReconcile.test.js`, `src/tests/deleter.test.js`.

## Batch utilities in core (#274, #43) (2026-11-05)

`createClient` gains `batchHarmonize(items, opts)` and `batchPublish(blobjects, publisher, opts)`. Items are url strings, `{url, harmonizer?}`, or `{blobject}` (skips fetch+harmonize); per-item harmonizer beats the list default. `mode: 'return-only'` (default) fetches and harmonizes with no store access or policy checks (orchestra-pit pattern); `mode: 'write'` sends URLs through `handler()` with every existing gate, and supplied blobjects through `ingestBlobject` (same gate profile as `indexSource({content})`). Per-item results; one failure never aborts the set. `batchPublish` renders whole-set or `perItem: true` through the existing publisher envelope. No new HTTP routes; `indexSource` and `handler()` now pass through `reconcile` and `documentRecordSchema`.

**Files affected:** `packages/core/client.js`, `packages/core/indexer.js`, `src/tests/batch.test.js`.

## `POST /index/batch` relay endpoint (#180) (2026-11-06)

New route takes `{ urls?, blobjects?, harmonizer?, reconcile?, anchor?, token? }` and returns HTTP 200 with per-item `results` (`indexed` / `skipped` with `reason` / `failed` with `error`), a `summary` count, the effective `reconcile`, and an async-propagation note. URLs go through `handler()` with every gate per item; blobjects go through `submitBlobject` (one `anchor`/`token` pair for the whole request). Cooldown and rate refusals are `skipped`, not 429; a 404/410 deletion result is `skipped` with a `deleted` field. Whole-set errors: malformed body or no items (400), over `policies.indexing.maxBatchSize` (new, default 100, urls + blobjects counted together) (400), blobjects-only request while submissions are off (403). When the request also has urls, each blobject fails on its own. A batch charges each origin's/anchor's rate bucket at most once. `reconcile` (default `true`) applies to blobjects only.

Core: new `indexer.indexBatch` (the relay adapter builds on `createIndexer`, not `createClient`, so `client.batchHarmonize` is not reachable from routes); `submitBlobject` gains a `reconcile` pass-through; rate-limit and submission-cooldown errors carry `skippable: true` (messages unchanged, single `/index` still returns 429).

Origin requirement: a body with a non-empty `urls` array needs an Origin or Referer header (400 `Origin or Referer header required.`), same as single `/index` POST; blobjects-only requests stay exempt (anchor token auth).

Single batch engine: `client.batchHarmonize` write mode now delegates to `indexer.indexBatchTrusted`, which shares `indexBatch`'s per-item loop (`runBatch`), so a same-origin batch is charged once per origin instead of 429ing partway. Engine `deleted` maps to `warning` in the batchHarmonize result; return-only mode is unchanged.

**Files affected:** `src/routes/(endpoints)/index/batch/+server.js` (new), `packages/core/indexer.js`, `packages/core/profile.js`, `packages/core/profile.schema.json`, `src/lib/indexing.js`, `src/tests/indexBatchRoute.test.js` (new), `src/tests/indexingCooldown.test.js`, `packages/core/client.js`, `src/tests/batch.test.js`.

## Relay indexing adapter on `createClient` (#359 phase 1) (2026-11-06)

`src/lib/indexing.js` now builds one `createClient` (same profile/$env injection as before) instead of calling `createIndexer` directly, and re-exports only what routes import: `handler`, `indexBatch`, `submitBlobject`, `parseRequestBody`, `harmonize`. The ~40 unused helper re-exports are gone. It stays separate from `$lib/op.js`'s client so a broken publisher cannot take `/index` down. No HTTP behavior change.

Core: `createClient` gains `indexRequest` (the gate-enforcing `handler()`), `indexBatch`, and `submitBlobject`, plus config `submissions` and `maxBatchSize`; its internal indexer now also receives `indexingMode` as the default policy mode (`indexSource`/`batchHarmonize` already passed it per call, so they are unaffected). `indexer.indexBatchTrusted` is internal to core; only `batchHarmonize` calls it. `createIndexer` stays a public export (demotion is phase 2, still open).

**Files affected:** `packages/core/client.js`, `packages/core/indexer.js` (comment), `src/lib/indexing.js`, `src/lib/endorsers/index.js` (comment), `src/tests/client-policy.test.js`, `src/tests/indexingAdapterDocumentRecord.test.js`, `src/tests/indexingAdapterDiscovery.test.js`, `src/tests/indexingAdapterEndorsers.test.js`.

## Sitemap harmonizer and batch recipe (#177) (2026-11-06)

New site harmonizer `sitemap` (`mode: xml`, resolvable by id like `anchors`/`csv`). It extracts `urlset.url.loc` and `sitemapindex.sitemap.loc` as `link` octothorpes; `@id` falls back to `source`, so dispatch substitutes the fetched sitemap URL. No core code, no batch awareness, no new routes. The default `xmlns` sitemap namespace needs no handling: fast-xml-parser keeps unprefixed tag names, and prefixed extension tags (`image:`, `xhtml:`) don't collide with the paths.

Recipe:
1. Parse-only pass of the sitemap through `sitemap` (`batchHarmonize` return-only, `harmonizeSource`, or orchestra-pit).
2. Lift `octothorpes[].uri` into `urls`.
3. `POST /index/batch` with those `urls`.

Parse-only: never write-ingest the sitemap blobject. Indexing it asserts every `<loc>` as a link mention from the sitemap URL.

**Files affected:** `static/harmonizers/sitemap.json` (new), `src/tests/sitemapHarmonizer.test.js` (new).

## Locator validation and term routing -- #358, #361

Harmonized values are untyped strings, and two functions must handle them totally. `canonical()` (`packages/core/reifier.js`) no longer passes unregistered schemes through verbatim: a URI containing a character illegal in an IRI (`< > " { } | ^ \``, backslash, control characters, whitespace) now throws, so nothing hostile reaches a SPARQL `<IRI>`. Values that pass are returned byte-for-byte as before, so no reifier identity changes. `handleMention` already drops an uncanonicalizable target without aborting the page; it now also returns `{ warning }`, which surfaces in `/index` and batch responses. Webring membership validates its raw member list the same way.

Term routing: the HTML handler treats the `hashtag` schema key as the flag and reads the literal attribute rather than the IDL property, so a bare `<link rel="octo:octothorpes" href="demo">` stays the term `demo` instead of being resolved against the page base into a Term IRI (#356's behavior). No harmonizer-schema surface was added. Locator rules keep resolving relative hrefs. Data cleanup -- retracting the URL-shaped Term nodes already written -- stays open on #361.

## Reciprocity-completed reverse Alias keeps the claim's terms -- #357 (2026-11-23)

A pending `octo:aliasClaim` with relationship terms is now written in annotation form with a deterministic claim record (`aliasClaimRecordIri`, minted from the claim triple) holding the terms as `octo:claimTerm`. Term-less claims stay a plain triple, byte-identical to before. When the other side reciprocates, `handleMention` reads the record, mints the reverse Alias with those terms (creating Term nodes and usage dates then, never while pending), and deletes the claim and its record. Pending terms use `octo:claimTerm`, not `octo:octothorpes`, so a pending claim still publishes nothing. A pending re-index with changed terms rewrites the record (`unchangedMention` now compares record terms); reconcile retracts a stale claim's record with the claim; `hardDeletePage` already removes it via `rdf:reifies`. No API or return-shape changes. Claims recorded before this change have no record, so they complete term-less until the claimant re-indexes, as before.

**Files affected:** `packages/core/indexer.js`, `packages/core/deleter.js`, `src/tests/aliasConsent.test.js`, `src/tests/aliasClaimTerms.test.js` (new, live store).
## Data cleanup sweep script -- #364 (2026-11-23)

New `scripts/cleanup-sweep.js`: one dry-run-by-default retraction sweep with five rulesets, selectable with `--class`. `url-terms` (#361), `malformed-iris` (#358) and `flydev-iris` (#356) each match IRI nodes by one regex, used both as a SPARQL `REGEX` and as a JS re-check; every triple touching a matched node in any position is deleted, along with every reifier whose reified triple contains one. A SPARQL/JS disagreement blocks the write. `origins` (#277, #305) calls `scripts/canonicalize-origins.js`, which now exports `planCanonicalizeOrigins` and `applyCanonicalizeOrigin` and still runs standalone. `stale-thorpes` (#322) fetches and harvests each candidate page, diffs it against the store with the reconcile primitives, and retracts through `reconcilePage`. 404/410 pages go to `handleDeadPage` (soft by default). The class fetches pages, so it runs only when named or with `--class all`. Counts are printed before and after; a second `--write` run reports 0. Endpoint, basic auth and instance come from `.env` or flags. No endpoint is built in.

Core: `freshPageState` is now a module-level export of `indexer.js` (unchanged behavior). `client.js` also exports `IRI_ILLEGAL`, `diffPageState` and `escapeSparqlLiteral`.

**Files affected:** `scripts/cleanup-sweep.js` (new), `scripts/cleanup-sweep/rulesets.js` (new), `scripts/canonicalize-origins.js`, `packages/core/indexer.js`, `packages/core/reifier.js`, `packages/core/client.js`, `src/tests/cleanupSweep.test.js` (new).
## Manifest harmonizers: one feed in, N blobjects out (2026-12-09)

A harmonizer can now declare `type: "manifestHarmonizer"` with an `items` dot-path and an `itemHarmonizer` reference; the XML handler (the only handler with `supportsManifests`) parses once, iterates the items, and returns an array of blobjects. New builtins `rss-2` (the manifest, `rss.channel.item`) and `rss-item` (the per-item schema: link/guid subject fallbacks, media/enclosure image chain with an image-extension filter, categories → hashtags). `batchHarmonize` return-only expands a feed into per-item rows; write mode and `/index` refuse manifests with "manifest harmonizers are not yet supported for indexing". Design: `docs/plans/point7/2026-05-27-thin-feed-ingestion.md`. Tests: `src/tests/rssManifestHarmonizer.test.js`, `src/tests/rssItemHarmonizer.test.js`.

**Files affected:** `packages/core/harmonizer.schema.json`, `packages/core/harmonizers/rss-2.json` (new), `packages/core/harmonizers/rss-item.json` (new), `packages/core/harmonizers.js`, `packages/core/harmonizerUtils.js`, `packages/core/client.js`, `packages/core/indexer.js`, `packages/core/discover.js`, `packages/core/handlers/xml/handler.js`, `packages/core/handlers/json/handler.js`, `src/routes/debug/orchestra-pit/+server.js`, tests + fixtures under `src/tests/`.
