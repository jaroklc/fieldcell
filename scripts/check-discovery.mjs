#!/usr/bin/env node
// Reference semantic verification for FieldCell discovery v1 fixtures.
// Uses only Node.js built-ins; JSON Schema remains the normative shape contract.

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DISCOVERY_PROFILE = "https://use.fieldcell.org/profiles/discovery/v1";
export const SIMILARITY_FLOOR = 0.75;
export const ROLES = ["model", "alternative", "criterion", "collection"];
export const MATCH_REASONS = ["lexical", "semantic", "hybrid", "structure", "overlap"];
export const REUSE_ACTIONS = ["reference", "fork"];

const DIGEST = /^jcs-sha256-[A-Za-z0-9_-]{43}$/;
const HTTPS = /^https:\/\/[^\s]+$/;
const ORIGIN = /^https:\/\/[^/?#\s]+$/;
const UTC = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?Z$/;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactly(value, keys) {
  return isObject(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isHttps(value) {
  return typeof value === "string" && HTTPS.test(value) && value.length <= 2048;
}

function isOrigin(value) {
  return typeof value === "string" && ORIGIN.test(value);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function capabilitiesShapeOk(document) {
  return hasExactly(document, ["profile", "type", "version", "repository", "publicationBases", "harvest", "search", "reuse"])
    && document.profile === DISCOVERY_PROFILE
    && document.type === "FieldCellRepositoryCapabilities"
    && document.version === "1"
    && isOrigin(document.repository)
    && Array.isArray(document.publicationBases)
    && document.publicationBases.length >= 1
    && document.publicationBases.every(isOrigin)
    && hasExactly(document.harvest, ["head", "changes"])
    && isHttps(document.harvest.head)
    && isHttps(document.harvest.changes)
    && hasExactly(document.search, ["query", "similar", "overlap", "anonymous"])
    && isHttps(document.search.query)
    && isHttps(document.search.similar)
    && isHttps(document.search.overlap)
    && document.search.anonymous === true
    && hasExactly(document.reuse, ["reference", "fork", "authenticated"])
    && isHttps(document.reuse.reference)
    && isHttps(document.reuse.fork)
    && document.reuse.authenticated === true;
}

export function hitShapeOk(hit) {
  if (!isObject(hit)) return false;
  const keys = ["id", "releaseDigest", "role", "owningModel", "matchReason", "allowedReuseActions"];
  if (Object.hasOwn(hit, "label")) keys.push("label");
  if (Object.hasOwn(hit, "description")) keys.push("description");
  return hasExactly(hit, keys)
    && isHttps(hit.id)
    && DIGEST.test(hit.releaseDigest)
    && ROLES.includes(hit.role)
    && isHttps(hit.owningModel)
    && MATCH_REASONS.includes(hit.matchReason)
    && Array.isArray(hit.allowedReuseActions)
    && hit.allowedReuseActions.every((action) => REUSE_ACTIONS.includes(action))
    && new Set(hit.allowedReuseActions).size === hit.allowedReuseActions.length
    && (!Object.hasOwn(hit, "label") || (typeof hit.label === "string" && hit.label.length >= 1 && hit.label.length <= 500))
    && (!Object.hasOwn(hit, "description") || (typeof hit.description === "string" && hit.description.length <= 4000));
}

export function responseShapeOk(document) {
  if (!isObject(document)) return false;
  const keys = ["profile", "type", "version", "hits"];
  if (Object.hasOwn(document, "facets")) keys.push("facets");
  if (Object.hasOwn(document, "nextCursor")) keys.push("nextCursor");
  return hasExactly(document, keys)
    && document.profile === DISCOVERY_PROFILE
    && document.type === "FieldCellDiscoveryResponse"
    && document.version === "1"
    && Array.isArray(document.hits)
    && document.hits.every(hitShapeOk)
    && (!Object.hasOwn(document, "nextCursor") || (typeof document.nextCursor === "string" && document.nextCursor.length >= 1));
}

export function harvestRecordShapeOk(record) {
  return hasExactly(record, ["id", "updatedAt", "contentHash", "license", "citation"])
    && isHttps(record.id)
    && UTC.test(record.updatedAt)
    && typeof record.contentHash === "string" && record.contentHash.length >= 1
    && typeof record.license === "string" && record.license.length >= 1
    && (record.citation === null || typeof record.citation === "string");
}

export function harvestHeadShapeOk(document) {
  return hasExactly(document, ["profile", "type", "version", "page", "updatedAt", "pageSize"])
    && document.profile === DISCOVERY_PROFILE
    && document.type === "FieldCellHarvestHead"
    && document.version === "1"
    && Number.isSafeInteger(document.page) && document.page >= 0
    && UTC.test(document.updatedAt)
    && Number.isSafeInteger(document.pageSize) && document.pageSize >= 1 && document.pageSize <= 500;
}

export function harvestPageShapeOk(document) {
  return hasExactly(document, ["profile", "type", "version", "page", "records"])
    && document.profile === DISCOVERY_PROFILE
    && document.type === "FieldCellHarvestPage"
    && document.version === "1"
    && Number.isSafeInteger(document.page) && document.page >= 0
    && Array.isArray(document.records)
    && document.records.every(harvestRecordShapeOk);
}

export function similarRequestShapeOk(document) {
  if (!isObject(document)) return false;
  const allowed = ["text", "id", "role", "cursor"];
  if (!Object.keys(document).every((key) => allowed.includes(key))) return false;
  if (!Object.hasOwn(document, "text") && !Object.hasOwn(document, "id")) return false;
  return (!Object.hasOwn(document, "text") || (typeof document.text === "string" && document.text.length >= 1))
    && (!Object.hasOwn(document, "id") || isHttps(document.id))
    && (!Object.hasOwn(document, "role") || ROLES.includes(document.role));
}

export function overlapRequestShapeOk(document) {
  return hasExactly(document, Object.hasOwn(document ?? {}, "cursor") ? ["alternatives", "cursor"] : ["alternatives"])
    && Array.isArray(document.alternatives)
    && document.alternatives.length >= 1
    && document.alternatives.every((item) => isObject(item) && typeof item.label === "string" && item.label.length >= 1);
}

export function keepSimilarityHit(cosine, lexical) {
  return cosine >= SIMILARITY_FLOOR || lexical === "exact" || lexical === "near-exact";
}

export function substantiallyOverlaps(draftLeaves, matches) {
  if (draftLeaves < 1 || matches < 0) return false;
  if (draftLeaves < 2) return matches === draftLeaves;
  return matches >= 2 && matches >= draftLeaves * 0.5;
}

export function reuseActionsFor(visibility, signed) {
  return visibility === "public" && signed ? ["reference", "fork"] : [];
}

function compare(failures, name, expected, actual) {
  if (JSON.stringify(expected) !== JSON.stringify(actual)) {
    failures.push(`${name}: expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
  }
}

export function checkFixtures(directory) {
  const base = resolve(directory);
  const vectors = readJson(join(base, "vectors.json"));
  const load = (path) => (path === undefined || path === null ? undefined : readJson(join(base, path)));
  if (vectors.profile !== DISCOVERY_PROFILE) return [`unknown vectors profile ${vectors.profile}`];
  const failures = [];
  const checks = {
    capabilities: capabilitiesShapeOk,
    hit: hitShapeOk,
    response: responseShapeOk,
    harvestRecord: harvestRecordShapeOk,
    harvestHead: harvestHeadShapeOk,
    harvestPage: harvestPageShapeOk,
    similarRequest: similarRequestShapeOk,
    overlapRequest: overlapRequestShapeOk,
  };
  for (const test of vectors.documentCases) {
    const check = checks[test.kind];
    if (!check) failures.push(`document case ${test.name}: unknown kind ${test.kind}`);
    else compare(failures, `document case ${test.name}`, test.expect, { valid: check(load(test.document)) });
  }
  for (const test of vectors.similarityCases) {
    compare(failures, `similarity case ${test.name}`, test.expect, { keep: keepSimilarityHit(test.cosine, test.lexical) });
  }
  for (const test of vectors.overlapCases) {
    compare(failures, `overlap case ${test.name}`, test.expect, { overlap: substantiallyOverlaps(test.draftLeaves, test.matches) });
  }
  for (const test of vectors.reuseCases) {
    compare(failures, `reuse case ${test.name}`, test.expect, { actions: reuseActionsFor(test.visibility, test.signed) });
  }
  const aliasHit = load("hits/alias-host.json");
  if (!aliasHit.id.startsWith("https://cdn.example.org/")) {
    failures.push("alias-host hit rewrote the stored id");
  }
  return failures;
}

const invokedPath = process.argv[1] && resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  const directories = process.argv.slice(2);
  if (directories.length === 0) {
    console.error("usage: node scripts/check-discovery.mjs <fixture-directory>...");
    process.exit(2);
  }
  let failed = false;
  for (const directory of directories) {
    const failures = checkFixtures(directory);
    if (failures.length === 0) console.log(`ok ${directory}`);
    else {
      failed = true;
      for (const failure of failures) console.error(`${directory}: ${failure}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
