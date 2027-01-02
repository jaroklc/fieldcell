# ADR 0004: Discovery, similarity and reuse

- Status: Accepted for phase `fc-search-typesense`
- Normative profile: [`profiles/discovery/v1`](../../profiles/discovery/v1/README.md)
- Requirements: [`docs/requirements/fc-search-typesense.md`](../requirements/fc-search-typesense.md)
- Implementations: trx2026 (repository search, index, harvest and reuse). fcidp has no P6 change.

## Context

Published FieldCell content is useful when a later decision is similar, not only when it is
identical. Harvest today lists public whole-model catalog records. A later author who is
considering a similar alternative, or whose draft alternatives overlap an established model,
cannot find the matching fragments or reuse them with provenance.

P4 and P5 already decide `discover` and `read` through one evaluator, and they forbid putting
policies, memberships or group-derived metadata in a public index. P6 adds hybrid discovery on
top of that evaluator. It does not add federation, agent drafting, or a new publication hostname
for existing ids. Portal search UI was a later increment behind the same flag.

## Decisions

### 1. The repository searches; clients do not

Search, similar and overlap run inside the repository API. Typesense is an adapter behind
`SearchAdapter`. Clients never receive administrative keys, search-only keys, or raw embedding
infrastructure. That keeps authorization, similarity floors and empty-result rules in one place.

### 2. Discovery returns authorized, reusable releases

A hit names a stored stable id, a release digest, a role, the owning model, a match reason and
the reuse actions the caller may take. Reference keeps the signed release. Fork creates an
editable copy and retains derivation. A copy without provenance is not a discovery result.
Anonymous callers may discover public hits. Performing reference or fork requires a session,
because those actions write to the caller's library.

Hits, harvest records and reuse return the id that was stored when the cell was minted. Ids on
an earlier CloudFront alias stay those ids. Canonicalizing them onto the library hostname would
break signed references.

### 3. Fragments are indexed, not only models

The index covers alternatives, sub-alternatives, super-alternatives, criteria, subcriteria and
reusable collections, plus whole-model metadata. Each document carries labels, descriptions,
local structure, searchable text, facets, digest, source, trust state and a semantic vector.
Hybrid ranking uses lexical match and semantic similarity together.

An overlap query takes a draft model's alternatives and returns similar alternatives. A draft
substantially overlaps a published model when at least half of its leaf alternatives, and at
least two of them, match that model's alternatives at cosine similarity `≥ 0.75`. The query then
also returns that model's criteria and subcriteria.

### 4. Authorization is the same evaluator as content open

Every candidate hit is filtered by `authorize(..., "discover")`. Opening or reusing a hit
rechecks `read`. The first slice indexes and returns public, signed fragments only. Private and
hidden resources are omitted, and an anonymous caller cannot tell them from nonexistent ones.
`unlisted` content stays out of discovery, matching POL-13. A bearer token does not expand P6
search to private or granted content.

Policies, grants, rosters and group-derived principal metadata never enter the index. P6 public
discovery works with groups off.

### 5. Weak matches are omitted

A semantic or hybrid hit below cosine `0.75` is omitted, unless the lexical match is exact or
near-exact. If nothing remains, the result is empty. A forced weak match would send authors to
reuse the wrong fragment.

### 6. Typesense Cloud is shared; collections isolate stages

Deployed search uses one Typesense Cloud cluster. Dev and prod are separate collections named
`dev-fc-fragments` and `prod-fc-fragments`, and each stage's key is scoped to its own prefix.
A stage refuses to start if its collection name does not match its prefix. Local contract tests
use Docker Typesense with the same adapter.

The repository computes embeddings with pinned `sentence-transformers/all-MiniLM-L6-v2` and
imports the 384-dimensional vectors. Typesense auto-embedding is rejected because rebuild must
reproduce the same vectors from repository state and a pinned model revision.

### 7. The index is a rebuildable projection

Canonical releases and repository records remain the source of truth. A DynamoDB Stream or
transactional outbox updates the index, with replay and a dead-letter queue. Deleting the stage
collection and rebuilding it from repository state, including vectors, must be deterministic.
Search stays behind `FC_SEARCH_ENABLED`. The original P6 default was off. Deployed stages now
default the flag on, and `FC_SEARCH_ENABLED=0` turns it off. A missing runtime flag still leaves
search off. Rollback turns the flag off without changing publication or direct release URLs.

### 8. Anonymous discovery is an explicit public exception

Today most repository API routes require a bearer token. Public cell bytes are read from the
publications CDN. P6 adds public capability, harvest, search, similar, overlap and public
content-fetch routes so a caller can discover without an account. Reference and fork remain
authenticated writes.

### 9. Harvest becomes a complete public catalog

A harvest record is `{id, updatedAt, contentHash, license, citation}`. Pages are complete.
`unlisted` content stays omitted. The well-known capability document tells a client where
harvest, search and reuse live, and which publication bases may appear in stored ids.

### 10. Portal UI followed the API

P6 shipped the API, harvest and capability document first. A later increment added portal search,
similar, overlap, a published-content reader, and signed-in reference or fork, behind the same
`FC_SEARCH_ENABLED` flag. That reader shows release metadata and member links. A shared model
reader that traces analysis, and insertion of a selected fragment into an open draft, remain
later work.

## Consequences

- A later author can find a similar published alternative, including a nested one, and reuse it
  with provenance.
- A draft that overlaps an established model can pick up that model's criterion structure.
- Operators can drop and rebuild a stage collection without rewriting releases.
- Anonymous discovery cannot be used as an oracle for private or hidden content.
- Clients stay independent of Typesense and of the embedding runtime.
- A shared cluster makes collection names and scoped keys part of the security boundary.
- Not in scope: federated search, agent drafting, signed-in private discovery, anonymous local
  building, mobile UX, rewriting old ids, and turning groups on. The later portal search UI is
  recorded in decision 10.
