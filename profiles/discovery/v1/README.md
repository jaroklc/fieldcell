# FieldCell discovery profile v1

Profile URI: `https://use.fieldcell.org/profiles/discovery/v1`

Unsigned operational contracts for public repository discovery, hybrid similarity and reuse.
They never replace a signed release envelope.

| Schema | `type` | Served at |
| --- | --- | --- |
| `repository-capabilities.schema.json` | `FieldCellRepositoryCapabilities` | `{repository}/.well-known/fieldcell/repository.json` |
| `search-hit.schema.json` | (hit object) | inside a discovery response |
| `search-response.schema.json` | `FieldCellDiscoveryResponse` | search, similar and overlap |
| `harvest-record.schema.json` | (catalog record) | harvest pages and `GET /harvest/changes` |
| `harvest-head.schema.json` | `FieldCellHarvestHead` | `{publicationBase}/harvest/head.json` |
| `harvest-page.schema.json` | `FieldCellHarvestPage` | `{publicationBase}/harvest/pages/{n}.json` |
| `similar-request.schema.json` | (request) | `POST /search/similar` |
| `overlap-request.schema.json` | (request) | `POST /search/overlap` |

## Capabilities

The capability document names the repository origin, every publication base that may still appear
in stored ids, harvest URLs, public search URLs, and reuse endpoints. Search accepts anonymous
callers. Reference and fork require authentication. The document never includes Typesense keys,
embedding infrastructure, policies, rosters or private resource metadata.

## Hits and empty results

A hit is `{id, releaseDigest, role, owningModel, matchReason, allowedReuseActions}`. `id` is the
stored stable id. Alias-host ids stay those ids. Roles are `model`, `alternative`, `criterion` and
`collection`. Sub-alternatives and super-alternatives are alternatives; subcriteria are criteria.

A semantic or hybrid hit whose cosine similarity is below `0.75` is omitted, unless the lexical
match is exact or near-exact (case-insensitive, whitespace-normalized label equality). If nothing
remains, `hits` is `[]`.

A draft substantially overlaps a published model when at least half of the draft's leaf
alternatives, and at least two of them, match that model's alternatives at cosine `≥ 0.75`. A
draft with fewer than two leaf alternatives must match every leaf alternative. Overlap then also
returns that model's criteria and subcriteria.

## Harvest and visibility

A harvest record is `{id, updatedAt, contentHash, license, citation}`. Pages are complete.
`unlisted` and `private` content is omitted. Public search returns only public, signed fragments
the caller may discover. Similarity must not reveal private or hidden existence.

## Reuse

Discovery returns reusable releases. `reference` keeps the signed release id. `fork` creates an
editable copy and records the source id in `externalReference`. Anonymous callers may discover
public hits; performing reuse requires a session.

## Conformance fixtures

`fixtures/` is generated deterministically by `scripts/generate-discovery-fixtures.mjs`.
`vectors.json` lists document shape cases, similarity-floor cases, overlap cases and reuse cases.

```bash
node scripts/generate-discovery-fixtures.mjs   # must leave git status clean
node scripts/check-discovery.mjs profiles/discovery/v1/fixtures
```
