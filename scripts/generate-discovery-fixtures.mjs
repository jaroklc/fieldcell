#!/usr/bin/env node
// Regenerates profiles/discovery/v1/fixtures deterministically.
// Discovery documents are unsigned operational contracts.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../profiles/discovery/v1/fixtures");
const PROFILE = "https://use.fieldcell.org/profiles/discovery/v1";
const repo = "https://repo.example.org";
const library = "https://library.example.org";
const alias = "https://cdn.example.org";
const digest = "jcs-sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const model = `${library}/g/01JMF0000000000000000000M1`;
const aliasModel = `${alias}/g/01JMF0000000000000000000M2`;
const alternative = `${library}/c/01JMF0000000000000000000A1`;
const nested = `${library}/c/01JMF0000000000000000000A2`;
const criterion = `${library}/c/01JMF0000000000000000000C1`;

function write(path, value) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

const capabilities = {
  profile: PROFILE,
  type: "FieldCellRepositoryCapabilities",
  version: "1",
  repository: repo,
  publicationBases: [library, alias],
  harvest: {
    head: `${library}/harvest/head.json`,
    changes: `${repo}/harvest/changes`,
  },
  search: {
    query: `${repo}/search`,
    similar: `${repo}/search/similar`,
    overlap: `${repo}/search/overlap`,
    anonymous: true,
  },
  reuse: {
    reference: `${repo}/models/import`,
    fork: `${repo}/models/import`,
    authenticated: true,
  },
};

const hit = {
  id: alternative,
  releaseDigest: digest,
  role: "alternative",
  owningModel: model,
  matchReason: "hybrid",
  allowedReuseActions: ["reference", "fork"],
  label: "Urban bicycle commute",
  description: "Daily travel by bicycle inside the city.",
};

const nestedHit = {
  ...hit,
  id: nested,
  matchReason: "semantic",
  label: "E-bike commute",
  description: "A sub-alternative of bicycle commute using an electric bicycle.",
};

const aliasHit = {
  ...hit,
  id: `${alias}/c/01JMF0000000000000000000A9`,
  owningModel: aliasModel,
  matchReason: "lexical",
  label: "Alias-host alternative",
};

write("capabilities.json", capabilities);
write("hits/alternative.json", hit);
write("hits/sub-alternative.json", nestedHit);
write("hits/alias-host.json", aliasHit);
write("responses/empty.json", {
  profile: PROFILE,
  type: "FieldCellDiscoveryResponse",
  version: "1",
  hits: [],
});
write("responses/similar.json", {
  profile: PROFILE,
  type: "FieldCellDiscoveryResponse",
  version: "1",
  hits: [hit, nestedHit],
  facets: { role: { alternative: 2 } },
});
write("harvest/record.json", {
  id: model,
  updatedAt: "2026-12-01T00:00:00.000Z",
  contentHash: "abc123",
  license: "https://creativecommons.org/publicdomain/zero/1.0/",
  citation: null,
});
write("harvest/head.json", {
  profile: PROFILE,
  type: "FieldCellHarvestHead",
  version: "1",
  page: 0,
  updatedAt: "2026-12-01T00:00:00.000Z",
  pageSize: 100,
});
write("harvest/page.json", {
  profile: PROFILE,
  type: "FieldCellHarvestPage",
  version: "1",
  page: 0,
  records: [{
    id: model,
    updatedAt: "2026-12-01T00:00:00.000Z",
    contentHash: "abc123",
    license: "https://creativecommons.org/publicdomain/zero/1.0/",
    citation: null,
  }],
});
write("requests/similar.json", { text: "city bike travel", role: "alternative" });
write("requests/overlap.json", {
  alternatives: [
    { label: "Urban bicycle commute" },
    { label: "E-bike commute", parentLabel: "Urban bicycle commute" },
    { label: "Walk to the station" },
  ],
});
write("invalid/capabilities-with-key.json", { ...capabilities, typesenseKey: "secret" });
write("invalid/hit-missing-digest.json", { ...hit, releaseDigest: undefined });
write("invalid/hit-private-role.json", { ...hit, role: "rating" });
write("invalid/response-forced-hit.json", {
  profile: PROFILE,
  type: "FieldCellDiscoveryResponse",
  version: "1",
  hits: [{ ...hit, matchReason: "forced" }],
});
write("invalid/harvest-missing-license.json", {
  id: model,
  updatedAt: "2026-12-01T00:00:00.000Z",
  contentHash: "abc123",
  citation: null,
});
write("invalid/overlap-empty.json", { alternatives: [] });

write("vectors.json", {
  profile: PROFILE,
  description: "Deterministic discovery v1 conformance vectors. Documents are unsigned.",
  similarityFloor: 0.75,
  overlap: { minMatches: 2, minFraction: 0.5 },
  documentCases: [
    { name: "capabilities", kind: "capabilities", document: "capabilities.json", expect: { valid: true } },
    { name: "alternative-hit", kind: "hit", document: "hits/alternative.json", expect: { valid: true } },
    { name: "sub-alternative-hit", kind: "hit", document: "hits/sub-alternative.json", expect: { valid: true } },
    { name: "alias-host-hit", kind: "hit", document: "hits/alias-host.json", expect: { valid: true } },
    { name: "empty-response", kind: "response", document: "responses/empty.json", expect: { valid: true } },
    { name: "similar-response", kind: "response", document: "responses/similar.json", expect: { valid: true } },
    { name: "harvest-record", kind: "harvestRecord", document: "harvest/record.json", expect: { valid: true } },
    { name: "harvest-head", kind: "harvestHead", document: "harvest/head.json", expect: { valid: true } },
    { name: "harvest-page", kind: "harvestPage", document: "harvest/page.json", expect: { valid: true } },
    { name: "similar-request", kind: "similarRequest", document: "requests/similar.json", expect: { valid: true } },
    { name: "overlap-request", kind: "overlapRequest", document: "requests/overlap.json", expect: { valid: true } },
    { name: "capabilities-with-key", kind: "capabilities", document: "invalid/capabilities-with-key.json", expect: { valid: false } },
    { name: "hit-missing-digest", kind: "hit", document: "invalid/hit-missing-digest.json", expect: { valid: false } },
    { name: "hit-private-role", kind: "hit", document: "invalid/hit-private-role.json", expect: { valid: false } },
    { name: "response-forced-hit", kind: "response", document: "invalid/response-forced-hit.json", expect: { valid: false } },
    { name: "harvest-missing-license", kind: "harvestRecord", document: "invalid/harvest-missing-license.json", expect: { valid: false } },
    { name: "overlap-empty", kind: "overlapRequest", document: "invalid/overlap-empty.json", expect: { valid: false } },
  ],
  similarityCases: [
    { name: "above-floor", cosine: 0.81, lexical: "none", expect: { keep: true } },
    { name: "below-floor", cosine: 0.74, lexical: "none", expect: { keep: false } },
    { name: "near-exact-below-floor", cosine: 0.40, lexical: "near-exact", expect: { keep: true } },
    { name: "exact-below-floor", cosine: 0.10, lexical: "exact", expect: { keep: true } },
  ],
  overlapCases: [
    {
      name: "half-and-two",
      draftLeaves: 4,
      matches: 2,
      expect: { overlap: true },
    },
    {
      name: "one-match-not-enough",
      draftLeaves: 4,
      matches: 1,
      expect: { overlap: false },
    },
    {
      name: "two-matches-below-half",
      draftLeaves: 6,
      matches: 2,
      expect: { overlap: false },
    },
    {
      name: "single-leaf-must-match",
      draftLeaves: 1,
      matches: 1,
      expect: { overlap: true },
    },
    {
      name: "single-leaf-miss",
      draftLeaves: 1,
      matches: 0,
      expect: { overlap: false },
    },
  ],
  reuseCases: [
    { name: "public-hit-offers-reuse", visibility: "public", signed: true, expect: { actions: ["reference", "fork"] } },
    { name: "unlisted-omitted", visibility: "unlisted", signed: true, expect: { actions: [] } },
    { name: "private-omitted", visibility: "private", signed: true, expect: { actions: [] } },
    { name: "unsigned-omitted", visibility: "public", signed: false, expect: { actions: [] } },
  ],
});
