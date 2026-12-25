#!/usr/bin/env node
// Reference semantic verification for FieldCell auth v1, access v1 and access v2 fixtures.
// Uses only Node.js built-ins; JSON Schema remains the normative shape contract.

import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalize, jcsDigest } from "./check-package.mjs";

export const AUTH_PROFILE = "https://use.fieldcell.org/profiles/auth/v1";
export const ACCESS_PROFILE = "https://use.fieldcell.org/profiles/access/v1";
export const ACCESS_V2_PROFILE = "https://use.fieldcell.org/profiles/access/v2";
export const ACCESS_PROFILES = [ACCESS_PROFILE, ACCESS_V2_PROFILE];
const ACCESS_VERSION = { [ACCESS_PROFILE]: "1", [ACCESS_V2_PROFILE]: "2" };
export const MAX_CHALLENGE_SECONDS = 300;
export const PERMISSIONS = ["discover", "read", "contribute", "manage", "publish"];

const DIGEST = /^jcs-sha256-[A-Za-z0-9_-]{43}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const NONCE = /^[A-Za-z0-9_-]{43}$/;
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
const UTC = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?Z$/;

const IMPLIED = {
  discover: ["discover"],
  read: ["read", "discover"],
  contribute: ["contribute", "read", "discover"],
  manage: ["manage", "contribute", "read", "discover"],
  publish: ["publish", "read", "discover"],
};
const VISIBILITY_PERMISSIONS = { public: ["discover", "read"], unlisted: ["read"], private: [] };

/** The object whose JCS UTF-8 bytes a client signs to answer a repository challenge. */
export function authSigningInput(challengeDigest, signer, keyId) {
  return { type: "FieldCellAuthenticationSignatureInput", profile: AUTH_PROFILE, challengeDigest, signer, keyId };
}

/** The object whose JCS UTF-8 bytes an issuer signs for any access-profile resource. */
export function accessSigningInput(resourceType, resourceDigest, signer, keyId, profile = ACCESS_PROFILE) {
  return { type: "FieldCellAccessSignatureInput", profile, resourceType, resourceDigest, signer, keyId };
}

export function accessReleaseUri(resourceId, resourceDigest) {
  return `${resourceId}/releases/${resourceDigest}`;
}

/** Every permission implied by holding `permission`. */
export function impliedPermissions(permission) {
  return IMPLIED[permission] ?? [];
}

export function isHttps(value) {
  if (typeof value !== "string" || !value.startsWith("https://") || /\s/u.test(value) || value.length > 2048) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

export function isOrigin(value) {
  if (!isHttps(value)) return false;
  const url = new URL(value);
  return url.origin === value;
}

/** A group ID is `{repository origin}/ag/{segment}` (groups v1 GRP-1). */
export function isGroupId(value) {
  if (!isHttps(value)) return false;
  const marker = value.indexOf("/ag/", "https://".length);
  return marker > 0 && isOrigin(value.slice(0, marker)) && SEGMENT.test(value.slice(marker + "/ag/".length));
}

export function isUtc(value) {
  return typeof value === "string" && UTC.test(value) && !Number.isNaN(Date.parse(value));
}

export function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function hasExactly(value, members) {
  return isObject(value) && canonicalize(Object.keys(value).sort()) === canonicalize([...members].sort());
}

function isSignature(value) {
  return hasExactly(value, ["signer", "keyId", "signature"])
    && isHttps(value.signer)
    && typeof value.keyId === "string" && value.keyId.length > 0 && value.keyId.length <= 128
    && typeof value.signature === "string" && SIGNATURE.test(value.signature);
}

export function ed25519Verify(jwk, message, signature) {
  if (jwk?.kty !== "OKP" || jwk?.crv !== "Ed25519" || typeof jwk?.x !== "string") return false;
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: jwk.x }, format: "jwk" });
  return verify(null, Buffer.from(canonicalize(message), "utf8"), key, Buffer.from(signature, "base64url"));
}

/** A key qualifies at `at` when it was activated by then and, if revoked, revoked strictly later. */
function keyActiveAt(entry, at) {
  if (!entry || !isUtc(entry.activatedAt) || Date.parse(entry.activatedAt) > Date.parse(at)) return false;
  if (entry.status === "active") return true;
  if (entry.status === "revoked") return isUtc(entry.revokedAt) && Date.parse(at) < Date.parse(entry.revokedAt);
  return false;
}

/** True when `identity` is exactly `{base}/{identityId}` for one configured trusted base. */
export function identityUnderTrustedBase(identity, trustedIdentityBases) {
  return (trustedIdentityBases ?? []).some((base) => {
    const prefix = `${base.replace(/\/$/, "")}/`;
    return identity.startsWith(prefix) && SEGMENT.test(identity.slice(prefix.length));
  });
}

export function identityIdOf(identity) {
  return identity.slice(identity.lastIndexOf("/") + 1);
}

// ---------------------------------------------------------------------------------------------
// auth v1

const CHALLENGE_MEMBERS = ["profile", "type", "version", "challengeId", "audience", "identity", "nonce", "issuedAt", "expiresAt"];
const PROOF_MEMBERS = ["profile", "type", "version", "challenge", "challengeDigest", "signature"];

export function challengeShapeOk(challenge) {
  if (!hasExactly(challenge, CHALLENGE_MEMBERS)) return false;
  const ok = challenge.profile === AUTH_PROFILE
    && challenge.type === "FieldCellAuthenticationChallenge"
    && challenge.version === "1"
    && SEGMENT.test(challenge.challengeId)
    && isOrigin(challenge.audience)
    && isHttps(challenge.identity)
    && NONCE.test(challenge.nonce)
    && isUtc(challenge.issuedAt)
    && isUtc(challenge.expiresAt);
  if (!ok) return false;
  const lifetime = Date.parse(challenge.expiresAt) - Date.parse(challenge.issuedAt);
  return lifetime > 0 && lifetime <= MAX_CHALLENGE_SECONDS * 1000;
}

function proofShapeOk(proof) {
  return hasExactly(proof, PROOF_MEMBERS)
    && proof.profile === AUTH_PROFILE
    && proof.type === "FieldCellAuthenticationProof"
    && proof.version === "1"
    && challengeShapeOk(proof.challenge)
    && typeof proof.challengeDigest === "string" && DIGEST.test(proof.challengeDigest)
    && isSignature(proof.signature);
}

/**
 * Verify an authentication proof offline. The repository separately checks that `challengeId`
 * names an unconsumed challenge it issued (`CHALLENGE_UNKNOWN`) and that the challenge equals it.
 * `identityKeys` is `{identity}/keys.json`; `identityStatus` is `{identity}/status.json`.
 */
export function verifyAuthenticationProof({ proof, audience, now, trustedIdentityBases, identityKeys, identityStatus }) {
  const fail = (reason) => ({ valid: false, reason });
  if (!proofShapeOk(proof)) return fail("INVALID_PROOF");
  const { challenge, signature } = proof;
  const challengeDigest = jcsDigest(challenge);
  if (challengeDigest !== proof.challengeDigest) return fail("CHALLENGE_DIGEST_MISMATCH");
  const t = Date.parse(now);
  if (t < Date.parse(challenge.issuedAt) || t >= Date.parse(challenge.expiresAt)) return fail("CHALLENGE_EXPIRED");
  if (challenge.audience !== audience) return fail("AUDIENCE_MISMATCH");
  if (signature.signer !== challenge.identity) return fail("SIGNER_MISMATCH");
  if (!identityUnderTrustedBase(challenge.identity, trustedIdentityBases)) return fail("IDENTITY_UNTRUSTED");
  const identityId = identityIdOf(challenge.identity);
  if (identityStatus?.identityId !== identityId || identityStatus.identityStatus !== "active") {
    return fail("IDENTITY_NOT_ACTIVE");
  }
  const entry = identityKeys?.identityId === identityId
    ? identityKeys.keys?.find((key) => key.keyId === signature.keyId)
    : undefined;
  if (!entry) return fail("KEY_UNKNOWN");
  const statusEntry = identityStatus.keys?.find((key) => key.keyId === signature.keyId);
  if (entry.status !== "active" || !keyActiveAt(entry, now) || (statusEntry && statusEntry.status !== "active")) {
    return fail("KEY_NOT_ACTIVE");
  }
  const input = authSigningInput(challengeDigest, signature.signer, signature.keyId);
  if (!ed25519Verify(entry.jwk, input, signature.signature)) return fail("BAD_SIGNATURE");
  return { valid: true, identity: challenge.identity, keyId: signature.keyId, challengeDigest };
}

// ---------------------------------------------------------------------------------------------
// access v1

const COMMON = ["profile", "type", "version", "id", "target", "issuer", "issuedAt"];
const RESOURCE_MEMBERS = {
  FieldCellAccessPolicy: [...COMMON, "sequence", "grants"],
  FieldCellVisibilityPolicy: [...COMMON, "sequence", "visibility"],
  FieldCellDelegation: [...COMMON, "delegate", "permission", "validFrom", "validUntil"],
  FieldCellRevocation: [...COMMON, "revokes"],
};
const ID_SUFFIX = {
  FieldCellAccessPolicy: "policies",
  FieldCellDelegation: "delegations",
  FieldCellRevocation: "revocations",
};
const ENVELOPE_MEMBERS = ["profile", "type", "version", "resource", "resourceDigest", "release", "signature"];

function isSequence(value) {
  return Number.isSafeInteger(value) && value >= 1;
}

function idMatchesTarget(resource) {
  if (resource.type === "FieldCellVisibilityPolicy") return resource.id === `${resource.target}/visibility`;
  const prefix = `${resource.target}/${ID_SUFFIX[resource.type]}/`;
  return resource.id.startsWith(prefix) && SEGMENT.test(resource.id.slice(prefix.length));
}

/** v1 reserves `group` (rejected later as PRINCIPAL_UNSUPPORTED); v2 requires a GRP-1 group ID. */
function principalShapeOk(principal, profile) {
  if (!hasExactly(principal, ["type", "id"])) return false;
  if (principal.type === "identity") return isHttps(principal.id);
  if (principal.type !== "group") return false;
  return profile === ACCESS_PROFILE ? isHttps(principal.id) : isGroupId(principal.id);
}

function grantShapeOk(grant, profile) {
  return hasExactly(grant, ["principal", "permission"])
    && principalShapeOk(grant.principal, profile)
    && PERMISSIONS.includes(grant.permission);
}

export function accessResourceShapeOk(resource) {
  const members = isObject(resource) ? RESOURCE_MEMBERS[resource.type] : undefined;
  if (!members || !hasExactly(resource, members)) return false;
  const common = Object.hasOwn(ACCESS_VERSION, resource.profile)
    && resource.version === ACCESS_VERSION[resource.profile]
    && isHttps(resource.id)
    && isHttps(resource.target)
    && isHttps(resource.issuer)
    && isUtc(resource.issuedAt)
    && idMatchesTarget(resource);
  if (!common) return false;
  switch (resource.type) {
    case "FieldCellAccessPolicy":
      return isSequence(resource.sequence)
        && Array.isArray(resource.grants) && resource.grants.length <= 1000
        && resource.grants.every((grant) => grantShapeOk(grant, resource.profile));
    case "FieldCellVisibilityPolicy":
      return isSequence(resource.sequence) && Object.hasOwn(VISIBILITY_PERMISSIONS, resource.visibility);
    case "FieldCellDelegation":
      return isHttps(resource.delegate)
        && resource.permission === "manage"
        && isUtc(resource.validFrom) && isUtc(resource.validUntil)
        && Date.parse(resource.validFrom) < Date.parse(resource.validUntil);
    case "FieldCellRevocation":
      return isHttps(resource.revokes) && resource.revokes.startsWith(`${resource.target}/`);
    default:
      return false;
  }
}

/**
 * Verify one signed access envelope. `keysByIdentity` maps an identity URI to its `keys.json`.
 * The signing key must have been active at `resource.issuedAt`; later key revocation does not
 * invalidate an accepted release (historical key policy is deferred to fc-interop-v1).
 * `profiles` lists the access profiles the verifier implements; a repository without access v2
 * passes `[ACCESS_PROFILE]` and must reject v2 releases at ingestion (access v2 AV2-4).
 */
export function verifyAccessEnvelope({ envelope, keysByIdentity, profiles = ACCESS_PROFILES }) {
  const fail = (reason) => ({ valid: false, reason });
  if (isObject(envelope) && Object.hasOwn(ACCESS_VERSION, envelope.profile) && !profiles.includes(envelope.profile)) {
    return fail("PROFILE_UNSUPPORTED");
  }
  const ok = hasExactly(envelope, ENVELOPE_MEMBERS)
    && Object.hasOwn(ACCESS_VERSION, envelope.profile)
    && envelope.type === "FieldCellAccessEnvelope"
    && envelope.version === ACCESS_VERSION[envelope.profile]
    && typeof envelope.resourceDigest === "string" && DIGEST.test(envelope.resourceDigest)
    && typeof envelope.release === "string"
    && isSignature(envelope.signature)
    && accessResourceShapeOk(envelope.resource)
    && envelope.resource.profile === envelope.profile;
  if (!ok) return fail("INVALID_RESOURCE");
  const { resource, signature } = envelope;
  if (resource.profile === ACCESS_PROFILE && resource.type === "FieldCellAccessPolicy"
    && resource.grants.some((grant) => grant.principal.type !== "identity")) {
    return fail("PRINCIPAL_UNSUPPORTED");
  }
  const resourceDigest = jcsDigest(resource);
  if (resourceDigest !== envelope.resourceDigest) return fail("RESOURCE_DIGEST_MISMATCH");
  const release = accessReleaseUri(resource.id, resourceDigest);
  if (envelope.release !== release) return fail("RELEASE_URI_MISMATCH");
  if (signature.signer !== resource.issuer) return fail("SIGNER_MISMATCH");
  const keys = keysByIdentity?.[signature.signer];
  const entry = keys?.identityId === identityIdOf(signature.signer)
    ? keys.keys?.find((key) => key.keyId === signature.keyId)
    : undefined;
  if (!entry) return fail("KEY_UNKNOWN");
  if (!keyActiveAt(entry, resource.issuedAt)) return fail("KEY_NOT_ACTIVE");
  const input = accessSigningInput(resource.type, resourceDigest, signature.signer, signature.keyId, resource.profile);
  if (!ed25519Verify(entry.jwk, input, signature.signature)) return fail("BAD_SIGNATURE");
  return { valid: true, release, resource, resourceDigest };
}

/**
 * Resolve the effective policy state of one target.
 *
 * `authority` is the target authority (the controller the authoritative repository records for the
 * target; publishing never changes it). `baseVisibility` applies until a visibility policy
 * takes effect. Returns one outcome per input envelope ("effective" or a rejection reason) plus
 * the effective visibility, identity grants, group grants and delegates.
 */
export function evaluateAccessState({
  target, authority, baseVisibility = "private", envelopes, keysByIdentity, now, profiles = ACCESS_PROFILES,
}) {
  const results = new Array(envelopes.length);
  const verified = [];
  envelopes.forEach((envelope, index) => {
    const result = verifyAccessEnvelope({ envelope, keysByIdentity, profiles });
    if (!result.valid) results[index] = result.reason;
    else if (result.resource.target !== target) results[index] = "TARGET_MISMATCH";
    else verified.push({ ...result, index });
  });
  const outcomes = {
    set(release, outcome) {
      for (const item of verified) if (item.release === release) results[item.index] = outcome;
    },
  };
  const t = Date.parse(now);

  const revoked = new Set();
  for (const item of verified.filter((entry) => entry.resource.type === "FieldCellRevocation")) {
    const { issuer, revokes, issuedAt } = item.resource;
    const covered = verified.filter((entry) => entry.release === revokes || entry.resource.id === revokes);
    const ownRelease = covered.length > 0 && covered.every((entry) => entry.resource.issuer === issuer);
    if (issuer !== authority && !ownRelease) {
      outcomes.set(item.release, "UNAUTHORIZED_ISSUER");
    } else if (Date.parse(issuedAt) > t) {
      outcomes.set(item.release, "NOT_YET_EFFECTIVE");
    } else {
      revoked.add(revokes);
      outcomes.set(item.release, "effective");
    }
  }

  const delegates = new Map();
  for (const item of verified.filter((entry) => entry.resource.type === "FieldCellDelegation")) {
    const { issuer, delegate, validFrom, validUntil } = item.resource;
    if (issuer !== authority) outcomes.set(item.release, "UNAUTHORIZED_ISSUER");
    else if (revoked.has(item.release)) outcomes.set(item.release, "REVOKED");
    else if (t < Date.parse(validFrom) || t >= Date.parse(validUntil)) outcomes.set(item.release, "DELEGATION_NOT_CURRENT");
    else {
      outcomes.set(item.release, "effective");
      delegates.set(delegate, [...(delegates.get(delegate) ?? []), item.release]);
    }
  }

  const lineages = new Map();
  for (const item of verified) {
    if (item.resource.type !== "FieldCellAccessPolicy" && item.resource.type !== "FieldCellVisibilityPolicy") continue;
    lineages.set(item.resource.id, [...(lineages.get(item.resource.id) ?? []), item]);
  }
  let visibility = baseVisibility;
  let visibilitySource;
  const grants = new Map();
  const groupGrants = new Map();
  const addGrant = (principal, permission, source) => {
    const map = principal.type === "group" ? groupGrants : grants;
    const entries = map.get(principal.id) ?? [];
    entries.push({ permission, source });
    map.set(principal.id, entries);
  };
  for (const [lineage, releases] of [...lineages.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (revoked.has(lineage)) {
      for (const item of releases) outcomes.set(item.release, "REVOKED");
      continue;
    }
    const top = Math.max(...releases.map((item) => item.resource.sequence));
    const heads = releases.filter((item) => item.resource.sequence === top);
    for (const item of releases) if (item.resource.sequence !== top) outcomes.set(item.release, "STALE_SEQUENCE");
    if (new Set(heads.map((item) => item.release)).size > 1) {
      for (const item of heads) outcomes.set(item.release, "SEQUENCE_CONFLICT");
      continue;
    }
    const head = heads[0];
    const { issuer } = head.resource;
    const isDelegate = issuer !== authority && delegates.has(issuer);
    if (revoked.has(head.release)) outcomes.set(head.release, "REVOKED");
    else if (issuer !== authority && !isDelegate) outcomes.set(head.release, "UNAUTHORIZED_ISSUER");
    else if (isDelegate && head.resource.type === "FieldCellAccessPolicy"
      && head.resource.grants.some((grant) => grant.permission === "publish")) {
      outcomes.set(head.release, "DELEGATE_PERMISSION_EXCEEDED");
    } else {
      outcomes.set(head.release, "effective");
      if (head.resource.type === "FieldCellVisibilityPolicy") {
        visibility = head.resource.visibility;
        visibilitySource = head.release;
      } else {
        for (const grant of head.resource.grants) addGrant(grant.principal, grant.permission, head.release);
      }
    }
  }
  return { target, authority, visibility, visibilitySource, grants, groupGrants, delegates, outcomes: results };
}

/**
 * Decide whether `principal` (an identity URI, or null for an anonymous caller) holds `permission`.
 * Default deny; the authority holds every permission; grants are allow-only. `groups` lists the
 * group IDs the caller has already established current, valid membership of (groups v1); the
 * caller is responsible for assertion verification and any required live status check.
 */
export function decide(state, principal, permission, groups = []) {
  if (!PERMISSIONS.includes(permission)) return { allow: false, reason: "UNKNOWN_PERMISSION", sources: [] };
  if (principal && principal === state.authority) return { allow: true, reason: "OWNER", sources: [] };
  if (principal && permission !== "publish" && state.delegates.has(principal)
    && impliedPermissions("manage").includes(permission)) {
    return { allow: true, reason: "DELEGATION", sources: [...state.delegates.get(principal)].sort() };
  }
  if (principal) {
    const sources = (state.grants.get(principal) ?? [])
      .filter((grant) => impliedPermissions(grant.permission).includes(permission))
      .map((grant) => grant.source);
    if (sources.length > 0) return { allow: true, reason: "GRANT", sources: [...new Set(sources)].sort() };
    const groupSources = groups.flatMap((group) => (state.groupGrants?.get(group) ?? [])
      .filter((grant) => impliedPermissions(grant.permission).includes(permission))
      .map((grant) => grant.source));
    if (groupSources.length > 0) {
      return { allow: true, reason: "GROUP_GRANT", sources: [...new Set(groupSources)].sort() };
    }
  }
  if (VISIBILITY_PERMISSIONS[state.visibility]?.includes(permission)) {
    return { allow: true, reason: "VISIBILITY", sources: state.visibilitySource ? [state.visibilitySource] : [] };
  }
  return { allow: false, reason: "NO_GRANT", sources: [] };
}

// ---------------------------------------------------------------------------------------------
// fixture runner

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function compare(failures, label, expected, actual) {
  if (canonicalize(actual) !== canonicalize(expected)) {
    failures.push(`${label}: expected ${canonicalize(expected)}, got ${canonicalize(actual)}`);
  }
}

function checkAuthFixtures(base, vectors, load) {
  const failures = [];
  const proof = load(vectors.proof);
  const digest = jcsDigest(proof.challenge);
  if (digest !== vectors.challengeDigest) failures.push(`challengeDigest vector ${vectors.challengeDigest} != ${digest}`);
  const input = canonicalize(authSigningInput(digest, proof.signature.signer, proof.signature.keyId));
  if (input !== vectors.signingInput) failures.push("signingInput vector differs");
  for (const test of vectors.cases) {
    const result = verifyAuthenticationProof({
      proof: load(test.proof),
      audience: test.audience,
      now: test.now,
      trustedIdentityBases: test.trustedIdentityBases,
      identityKeys: load(test.identityKeys),
      identityStatus: load(test.identityStatus),
    });
    const actual = result.valid ? { valid: true } : { valid: false, reason: result.reason };
    compare(failures, `auth case ${test.name}`, test.expect, actual);
  }
  return failures;
}

function checkAccessFixtures(base, vectors, load) {
  const failures = [];
  const keysByIdentity = Object.fromEntries(
    Object.entries(vectors.identityKeys).map(([identity, path]) => [identity, load(path)]),
  );
  for (const test of vectors.envelopeCases) {
    const envelope = load(test.envelope);
    const result = verifyAccessEnvelope({ envelope, keysByIdentity, profiles: test.profiles });
    const actual = result.valid ? { valid: true, release: result.release } : { valid: false, reason: result.reason };
    compare(failures, `envelope case ${test.name}`, test.expect, actual);
  }
  for (const scenario of vectors.scenarios) {
    const state = evaluateAccessState({
      target: scenario.target,
      authority: scenario.authority,
      baseVisibility: scenario.baseVisibility,
      envelopes: scenario.envelopes.map(load),
      keysByIdentity,
      now: scenario.now,
    });
    const outcomes = Object.fromEntries(scenario.envelopes.map((path, index) => [path, state.outcomes[index]]));
    compare(failures, `scenario ${scenario.name} outcomes`, scenario.expectOutcomes, outcomes);
    compare(failures, `scenario ${scenario.name} visibility`, scenario.expectVisibility, state.visibility);
    for (const query of scenario.decisions) {
      const { allow, reason } = decide(state, query.principal, query.permission, query.groups);
      const label = `${query.principal ?? "anonymous"} ${query.permission}${query.groups ? ` groups=${query.groups.join(",")}` : ""}`;
      compare(failures, `scenario ${scenario.name} ${label}`, query.expect, { allow, reason });
    }
  }
  return failures;
}

export function checkFixtures(directory) {
  const base = resolve(directory);
  const vectors = readJson(join(base, "vectors.json"));
  const load = (path) => (path === undefined ? undefined : readJson(join(base, path)));
  if (vectors.profile === AUTH_PROFILE) return checkAuthFixtures(base, vectors, load);
  if (vectors.profile === ACCESS_PROFILE || vectors.profile === ACCESS_V2_PROFILE) return checkAccessFixtures(base, vectors, load);
  return [`unknown vectors profile ${vectors.profile}`];
}

const invokedPath = process.argv[1] && resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  const directories = process.argv.slice(2);
  if (directories.length === 0) {
    console.error("usage: node scripts/check-auth-policy.mjs <fixture-directory>...");
    process.exit(2);
  }
  let failed = false;
  for (const directory of directories) {
    const failures = checkFixtures(directory);
    if (failures.length === 0) {
      console.log(`ok ${directory}`);
    } else {
      failed = true;
      for (const failure of failures) console.error(`${directory}: ${failure}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
