# `fc-search-typesense` requirements

Status: accepted; design questions resolved on 2026-12-26 (sections 2 and 8) and the document
accepted on 2026-12-28. Normative detail moves to
[ADR 0004](../adr/0004-discovery-similarity-and-reuse.md) and
[`profiles/discovery/v1`](../../profiles/discovery/v1/README.md); where they differ from this
document, they win.
Phase: P6 "Public repository, hybrid discovery and reuse" of the FieldCell ecosystem
implementation plan
Builds on: `milestone/fc-private-groups` (fieldcell `5cdac1e`, fcidp `6125c19`) and trx2026 `main`
`33832c6` (share-panel fix and library publication base). P6 public discovery must work with
`FC_GROUPS_ENABLED=0`.

## 1. Goal

Make published models and fragments discoverable for similar, not necessarily identical, decision
contexts, and reusable as cells or cell collections.

Done means: a query for a semantically similar alternative finds published alternatives, including
sub- and super-alternatives, and offers reference or fork; a draft whose alternatives substantially
overlap a published model also surfaces that model's criteria and subcriteria; the index can be
deleted and deterministically rebuilt, including vectors, from repository state; and an anonymous
query cannot infer private or hidden resource existence.

## 2. Decisions taken for this phase

| Topic | Decision |
| --- | --- |
| Search execution | The repository API performs every search. Clients never receive Typesense administrative keys, search-only keys, or raw embedding infrastructure. |
| Authorization | Discovery reuses `AccessControl.authorize(actor, record, action)`. A hit is returned only when the caller may `discover` the resource. Opening or reusing it rechecks `read`. |
| First slice | Public signed fragments only, including anonymous search, similar, overlap and content fetch. Signed-in discovery of private or granted content is later. |
| `unlisted` | Stays out of discovery, harvest and the public index, matching POL-13 and the current harvest rule. A URL holder may still `read` by direct reference. |
| Empty results | If nothing meets the similarity floor, return an empty result. Do not force a weak match. |
| Similarity floor | Omit a semantic or hybrid hit whose cosine similarity is below `0.75`, unless the lexical match is exact or near-exact. |
| Overlap | A draft substantially overlaps a published model when at least half of the draft's leaf alternatives, and at least two of them, match that model's alternatives at cosine `≥ 0.75`. If the draft has fewer than two leaf alternatives, every leaf alternative must match. |
| Identifiers | Hits, harvest records and reuse return the stored cell or group id, including ids minted on a CloudFront alias host. Do not rewrite old ids onto `library.generaldecision.com` or `library-dev.generaldecision.com`. |
| Reuse | Discovery returns reusable releases, not copies without provenance. Reference keeps the signed release id. Fork mints new portal ids, rewrites exact semantic references, and records the source id in `externalReference`. Performing reference or fork requires an authenticated session. |
| Typesense | Typesense Cloud, one shared cluster. Dev and prod are distinguished by collection naming. Local contract tests still use Docker Typesense. |
| Embeddings | The repository computes vectors with pinned `sentence-transformers/all-MiniLM-L6-v2` (384 dimensions, L2-normalized) and stores them in Typesense. Typesense does not auto-embed. |
| Groups | P6 works with groups off. The public index never contains policies, memberships, rosters or group-derived principal metadata (P5 exclusion rules). |
| UI | P6 ships the API, harvest and capability document first. A later increment added portal search, similar, overlap, published-content reading, and signed-in reference or fork behind the same flag. |
| Feature flag | `FC_SEARCH_ENABLED`. P6 shipped with default `0`. Deployed stages now default search on; `FC_SEARCH_ENABLED=0` is the override. A missing runtime flag still leaves search off. Rollback is turning the flag off, then ignoring or rebuilding the index. Direct release URLs stay usable. |
| Anonymous routes | Public exceptions for the capability document, harvest, search, similar, overlap and public content fetch. Reference and fork stay authenticated writes. |
| fcidp | No P6 change. Identity documents stay at the current keys hosts. |
| Requirement location | This document; normative decisions move to ADR 0004 and `profiles/discovery/v1`. |

## 3. Scope

### In scope

- `profiles/discovery/v1`: repository capability document, search/similar/overlap request and
  response shapes, hit shape, harvest completeness rules, fixtures, generator and checker.
- SearchAdapter: upsert, delete, query, facets, similar, health and cursor behavior.
- Typesense adapter for lexical and facet search, plus hybrid ranking that also uses semantic
  similarity over labels, descriptions and local structure.
- Fragment index for alternatives, sub-alternatives, super-alternatives, criteria, subcriteria and
  reusable cell collections, not only whole-model metadata.
- Overlap query: given a draft model's alternatives, return similar alternatives and the criterion
  structures of substantially overlapping published models.
- Well-known repository capability document, complete harvest pages, anonymous search and content
  endpoints, and reference or fork actions that preserve derivation.
- DynamoDB Stream or transactional outbox indexer with replay, dead-letter handling, and a
  deterministic rebuild command.
- trx2026 vendoring of the discovery profile, index projection, public search routes, reuse
  through existing import, and docs.

### Out of scope (later phases)

- Authenticated federation and cross-repository search (`fc-search-federation`).
- Agent guides, MCP and agent drafting (`fc-agent-authoring`). Agents must be able to search
  before they draft.
- Anonymous local builder (`fc-local-builder`) and mobile/interop (`fc-mobile-ux`, `fc-interop-v1`).
- Shared model reader, visitor scenarios, and insertion of a selected fragment into an open draft.
- Signed-in discovery of private, granted or group-derived content.
- Rewriting existing cell ids onto the new publication hostname.
- Turning `FC_GROUPS_ENABLED` on.
- Nested-group search, private-corpus federation, and a global private-content crawler.
- Any fcidp commit, unless a later accepted decision requires it.

## 4. Requirements

Requirement keywords follow RFC 2119. Identifiers are stable for test traceability. Cryptographic
rules CR-1 to CR-3 from `fc-auth-policy` apply unchanged. Access rules POL-11 to POL-14 apply to
discovery: `public` permits unauthenticated `discover` and `read`; `unlisted` permits `read` by
direct reference and never appears in listings for principals without an explicit `discover` or
higher grant; `private` grants nothing implicitly. `read` implies `discover` except for unlisted
content.

### 4.1 Discovery profile (`profiles/discovery/v1`)

- **DISC-1** The profile URI is `https://use.fieldcell.org/profiles/discovery/v1`. Discovery
  documents are unsigned operational contracts. They never replace a signed release envelope.
- **DISC-2** A repository capability document is served at
  `{repository}/.well-known/fieldcell/repository.json` as
  `{type: "FieldCellRepositoryCapabilities", profile, version, repository, publicationBases, harvest, search, reuse}`.
  `repository` is the repository's canonical HTTPS origin. `publicationBases` lists the current
  publication origin and every alias that may still appear in stored ids. `search` names the
  public query, similar and overlap endpoints and states that they accept anonymous callers.
  `reuse` names `reference` and `fork`.
- **DISC-3** Indexed fragment roles are `model`, `alternative`, `criterion` and `collection`.
  Sub-alternatives and super-alternatives are alternatives whose local structure records a parent
  or child alternative. Subcriteria are criteria whose local structure records a parent criterion.
  A collection is a reusable cell group or a named subset that can be referenced or forked as a
  unit.
- **DISC-4** An index document carries release metadata, role, labels, descriptions, parent/child
  structure, searchable text, facets, digest, source, trust state and a semantic vector. It never
  carries a policy, grant list, roster, membership revision or group-derived principal.
- **DISC-5** A similarity hit is
  `{id, releaseDigest, role, owningModel, matchReason, allowedReuseActions, label?, description?}`.
  `id` is the stored stable id. `releaseDigest` is the `jcs-sha256-<base64url>` digest of the
  release the hit names. `allowedReuseActions` is a subset of `reference` and `fork`.
- **DISC-6** `matchReason` is one of `lexical`, `semantic`, `hybrid`, `structure` or `overlap`.
  A semantic or hybrid hit whose cosine similarity is below `0.75` is omitted, unless the lexical
  match is exact or near-exact. Near-exact means case-insensitive, whitespace-normalized equality
  of labels.
- **DISC-7** Search, similar and overlap responses are
  `{hits, facets?, nextCursor?}`. Cursors are opaque, stable for one query, and never encode a
  private id the caller cannot discover.
- **DISC-8** Facets MAY include role, owning model, license and trust state. Facet counts include
  only documents the caller may discover.
- **DISC-9** If no document meets the query and the similarity floor, `hits` is `[]`.

### 4.2 Harvest and public content

- **HARV-1** A harvest catalog record is `{id, updatedAt, contentHash, license, citation}`.
  `id` is the stored stable id. `unlisted` and `private` content is omitted.
- **HARV-2** Harvest pages are complete: a harvester can walk from the head through every public
  record without gaps or duplicates. `GET /harvest/changes?since=` remains a public feed of the
  same public set, and its records include `license` and `citation`.
- **HARV-3** Public content bytes are read from the publications CDN at the stored id, including
  alias-host ids. The editor host is not the publication origin.
- **HARV-4** An anonymous content fetch of a public signed release returns the published body and
  envelope. A fetch of a private, hidden, unlisted-without-grant, or nonexistent resource returns
  the same `404`.

### 4.3 SearchAdapter, Typesense Cloud and embeddings

- **ADP-1** `SearchAdapter` exposes `upsert`, `delete`, `query`, `facets`, `similar`, `health`
  and cursor continuation. Repository code depends on this interface, not on Typesense types.
- **ADP-2** The Typesense adapter implements lexical and facet search. Hybrid ranking combines
  that lexical score with semantic similarity over labels, descriptions and local structure.
  Because vectors are computed outside Typesense, hybrid queries send the query vector with the
  lexical query.
- **ADP-3** Administrative Typesense keys stay in the repository runtime. The adapter health
  check reports availability without returning keys, hosts that embed credentials, or raw
  vectors to clients.
- **ADP-4** Development contract tests run against Docker-backed Typesense, including hybrid
  ranking fixtures.
- **ADP-5** Deployed stages use one shared Typesense Cloud cluster. Collection names are
  `{stage}-fc-fragments`, where `{stage}` is `dev` or `prod`. A stage MUST refuse to start search
  if its configured collection name does not begin with that stage's prefix. Dev keys are scoped
  to `dev-fc-.*`. Prod keys are scoped to `prod-fc-.*`.
- **ADP-6** The repository computes embeddings with `sentence-transformers/all-MiniLM-L6-v2`,
  pinned by model revision. Input text is the fragment label, description and local-structure
  text. Vectors are 384-dimensional, L2-normalized, and stored in a Typesense `float[]` field
  with `num_dim: 384`. The same model, revision and text procedure are used at query time and
  at rebuild. Typesense auto-embedding is not used.
- **ADP-7** Typesense cosine distance is `1 − cosine similarity` for these normalized vectors.
  The adapter applies `distance_threshold: 0.25` for the `0.75` similarity floor, then still
  applies DISC-6.

### 4.4 Indexing, replay and rebuild

- **IDX-1** The search index is a rebuildable projection. Canonical releases, latest-release
  pointers, cell records and effective visibility remain the source of truth.
- **IDX-2** Publication, visibility change, unpublish and deletion enqueue an index mutation
  through a DynamoDB Stream or a transactional outbox. The indexer upserts or deletes the
  affected fragment documents in that stage's collection only.
- **IDX-3** Failed mutations retry, then land in a dead-letter queue. Replay of the stream or
  outbox is idempotent: applying the same mutation twice yields the same index document.
- **IDX-4** A rebuild command deletes the stage collection and regenerates every document,
  including vectors, from repository state. Two rebuilds of the same repository state produce
  the same document ids, digests and vectors.
- **IDX-5** The public index contains only fragments whose current visibility is `public` and
  whose latest release is signed. A fragment that becomes `unlisted` or `private` is deleted
  from the public index.
- **IDX-6** Index lag, dead-letter depth and embedding-rebuild counts are metrics. Logs and
  metrics never include private ids, query text that named a private resource, tokens or keys.

### 4.5 Query, similar and overlap

- **QRY-1** `query` accepts free text, optional role and facet filters, and a cursor. It returns
  DISC-5 hits the caller may discover.
- **QRY-2** `similar` accepts a label, description, stored id, or draft fragment text, plus an
  optional role filter. It returns semantically similar published fragments, including sub- and
  super-alternatives.
- **QRY-3** `overlap` accepts a draft model's alternatives (labels, descriptions and local
  structure). It returns similar alternatives. When the draft substantially overlaps a published
  model under section 2, it also returns that model's criteria and subcriteria as reusable
  fragments or a collection.
- **QRY-4** Every candidate hit is filtered by `authorize(..., "discover")` for the caller,
  including the anonymous caller. A candidate the caller cannot discover is omitted. The
  response does not say that a candidate was omitted.
- **QRY-5** Opening or reusing a hit rechecks `authorize(..., "read")`. A stale hit that the
  caller can no longer read is denied on open.
- **QRY-6** P6 search is anonymous and public-only. A bearer token, if present, does not expand
  the result set to private or granted content.

### 4.6 Reuse

- **REU-1** A hit names allowed reuse actions. `reference` imports the signed release and keeps
  the source id. `fork` creates an editable copy with derivation retained on each new cell.
- **REU-2** Reuse is offered only for a public release the caller can `read`. Anonymous callers
  may discover public hits; performing reference or fork requires an authenticated session,
  because those actions write to the caller's library.
- **REU-3** Reuse never returns a copy without provenance. The source id, and for a fork the
  `externalReference`, remain available after import.
- **REU-4** Authority migration stays gated. Search reuse does not migrate authority.

### 4.7 trx2026 repository behavior

- **TRX-S1** Vendor `profiles/discovery/v1` fixtures byte-for-byte. Keep the current portal
  usable. Put the new search path behind `FC_SEARCH_ENABLED`. P6 shipped with default `0`.
  Deployed stages now default the flag on unless `FC_SEARCH_ENABLED=0` is set.
- **TRX-S2** While `FC_SEARCH_ENABLED=0`, new search, similar, overlap and capability routes
  answer `404`, the indexer does not serve queries, and existing authorization, harvest/changes,
  library and publication behavior stay unchanged.
- **TRX-S3** When the flag is on, anonymous callers may use the public capability document,
  harvest, search, similar, overlap and public content fetch. Those routes are exceptions to the
  current rule that most API routes require a bearer token. All other routes keep that rule.
- **TRX-S4** Existing `OwnerUpdated` and `GranteeResources` library paths stay until Typesense
  and policy projections pass parity checks. P6 does not remove them.
- **TRX-S5** Search hits, harvest records and reuse return stored ids. Alias-host ids remain
  those ids.
- **TRX-S6** `GET /health` remains public. Search health is a separate adapter check used by
  operators, not a client Typesense probe.
- **TRX-S7** Typesense host and stage-scoped keys are deployment secrets. They are never
  committed, logged, or returned to clients. Creating collections or issuing keys happens only
  after implementation is accepted, and never as `break-glass` against production without
  explicit approval.

### 4.8 User interface

- **UI-S1** P6 shipped the API, harvest and capability document first. A later increment added
  portal search, similar, overlap, a published-content reader, and signed-in reference or fork
  behind `FC_SEARCH_ENABLED`. The published-content reader shows release metadata and member
  links. A shared model reader and insertion into an open draft are later work.

## 5. Privacy and security requirements

- **SEC-S1** Never place a private or hidden resource id, policy, roster, membership, grant list,
  Typesense key, embedding credential or token in a public artifact, search hit, harvest record,
  capability document, log line, metric dimension or error detail.
- **SEC-S2** An anonymous query cannot distinguish a private or hidden resource from a
  nonexistent one, including through hit counts, facet counts, cursor contents, timing that
  depends on a private match, and error codes.
- **SEC-S3** Unlisted content does not appear in discovery unless the caller holds an explicit
  `discover` or higher grant, matching POL-13. P6 public search does not use that exception.
- **SEC-S4** Clients never receive Typesense administrative keys or a direct Typesense URL that
  would let them bypass `authorize`.
- **SEC-S5** A shared Typesense Cloud cluster MUST isolate stages by collection name and by
  collection-scoped keys. A dev process MUST NOT read or write a `prod-fc-` collection, and the
  reverse.
- **SEC-S6** Negative tests cover: anonymous query against a private model, unlisted model
  omitted from search and harvest, facet counts that would leak a private match, stale hit
  denied on open, flag-off `404`, missing or weak match returning `[]`, alias-host id preserved,
  rebuild after index deletion, and a stage refusing the other stage's collection name.
- **SEC-S7** Update the threat model with index poisoning, embedding inversion of public text,
  similarity-based existence leaks, harvest enumeration, admin-key exposure, and cross-stage
  collection mix-up on the shared cluster. The threat model lives in trx2026
  `docs/aws-architecture.md`.

## 6. Deliverables and commits

| Repository | Deliverable | Commit |
| --- | --- | --- |
| fieldcell | `profiles/discovery/v1`: README, schemas, fixtures, `vectors.json`, generator and checker scripts; ADR 0004 | `feat(fc-search-typesense): define discovery, similarity and reuse contracts` |
| fcidp | None | — |
| trx2026 | Vendored profile, SearchAdapter, Typesense adapter, fragment indexer, public discovery routes, harvest completion, reuse, docs | `feat(fc-search-typesense): index fragments for hybrid discovery and reuse` |

Additional commits keep the same scope, for example `docs(fc-search-typesense): ...`,
`test(fc-search-typesense): ...`, `fix(fc-search-typesense): ...`. Generators are deterministic
and leave `git status` clean. trx2026 vendors fixtures byte-for-byte.

## 7. Definition of done

1. A query for a semantically similar alternative finds published alternatives, including sub-
   and super-alternatives, and offers reference or fork.
2. A draft whose alternatives substantially overlap a published model also surfaces that model's
   criteria and subcriteria.
3. The index can be deleted and deterministically rebuilt, including vectors, from repository
   state.
4. An anonymous query cannot infer private or hidden resource existence.
5. With `FC_SEARCH_ENABLED=0`, existing portal, harvest/changes, library and publication tests
   pass unchanged.
6. Harvest pages are complete, and every harvest or search id is the stored id.
7. Deployed and verified on dev with the user's go-ahead. Production deployment and publication
   to `use.fieldcell.org` only with explicit approval.

## 8. Resolved questions

1. **Typesense hosting.** Typesense Cloud, one shared cluster. Dev and prod collections are
   distinguished by the `{stage}-fc-fragments` naming convention, with stage-scoped keys.
   The connected Typesense Cloud account currently has one in-service cluster in Ohio,
   Typesense `30.2`, with no collections. Implementation uses that cluster unless a later
   accepted decision replaces it. Local contract tests still use Docker.
2. **Embedding model.** The repository computes vectors with pinned
   `sentence-transformers/all-MiniLM-L6-v2` and stores them in Typesense.
3. **First production slice.** Public signed fragments only, including anonymous search.
4. **Unlisted content.** Stays out of discovery and harvest. URL holders can still read by
   direct reference.
5. **Overlap and similarity floor.** Overlap if at least half the draft leaf alternatives, and
   at least two, match a published model at cosine `≥ 0.75`. Omit hits below `0.75` unless the
   lexical match is exact or near-exact. A draft with fewer than two leaf alternatives must
   match every leaf alternative.
6. **Portal UI.** API, harvest and capability document first. The later portal search and
   published-content UI shipped behind the same flag.
7. **Feature flag and rollback.** `FC_SEARCH_ENABLED`. P6 shipped with default `0`. Deployed
   stages now default search on; override with `FC_SEARCH_ENABLED=0`. Rollback turns the flag
   off and ignores or rebuilds the index. Direct release URLs stay usable.
8. **Anonymous routes.** Public exceptions for capability, harvest, search, similar, overlap
   and public content fetch. Reference and fork stay authenticated writes.
