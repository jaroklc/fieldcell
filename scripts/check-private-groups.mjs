#!/usr/bin/env node
// Reference semantic verification for FieldCell groups v1 fixtures (group descriptors and
// membership assertions). Access v2 fixtures are checked by check-auth-policy.mjs.
// Uses only Node.js built-ins; JSON Schema remains the normative shape contract.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalize, jcsDigest } from "./check-package.mjs";
import {
  ed25519Verify,
  hasExactly,
  identityIdOf,
  identityUnderTrustedBase,
  isGroupId,
  isHttps,
  isObject,
  isOrigin,
  isUtc,
} from "./check-auth-policy.mjs";

export const GROUPS_PROFILE = "https://use.fieldcell.org/profiles/groups/v1";
export const MAX_ASSERTION_SECONDS = 900;
export const ROLES = ["manager", "member"];
export const GROUP_VISIBILITIES = ["public", "private", "hidden"];
export const ASSERTION_STATUSES = ["valid", "superseded", "revoked", "expired"];

const DIGEST = /^jcs-sha256-[A-Za-z0-9_-]{43}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const CAPABILITY = /^[A-Za-z0-9_-]{22}$/;
const KEY_ID = /^[0-9a-f]{64}$/;
// C0/C1 controls and bidirectional formatting characters are never allowed in a display name.
const UNSAFE_TEXT = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

/** The object whose JCS UTF-8 bytes the issuing repository signs for a membership assertion. */
export function assertionSigningInput(assertionDigest, issuer, keyId) {
  return { type: "FieldCellMembershipAssertionSignatureInput", profile: GROUPS_PROFILE, assertionDigest, issuer, keyId };
}

/** `keyId` is the SHA-256 hex of JCS `{crv, kty, x}` (identity v1). */
export function deriveKeyId(jwk) {
  return createHash("sha256").update(canonicalize({ crv: jwk.crv, kty: jwk.kty, x: jwk.x })).digest("hex");
}

/** The repository origin of a group ID. */
export function groupRepository(groupId) {
  return groupId.slice(0, groupId.indexOf("/ag/", "https://".length));
}

function isRevision(value) {
  return Number.isSafeInteger(value) && value >= 1;
}

// ---------------------------------------------------------------------------------------------
// group descriptor

const GROUP_MEMBERS = ["profile", "type", "version", "id", "controller", "visibility"];

export function displayNameOk(value) {
  return typeof value === "string"
    && value.length >= 1 && value.length <= 120
    && value === value.normalize("NFC")
    && value.trim() === value
    && !UNSAFE_TEXT.test(value);
}

export function groupShapeOk(group) {
  if (!isObject(group)) return false;
  const members = Object.hasOwn(group, "displayName") ? [...GROUP_MEMBERS, "displayName"] : GROUP_MEMBERS;
  return hasExactly(group, members)
    && group.profile === GROUPS_PROFILE
    && group.type === "FieldCellGroup"
    && group.version === "1"
    && isGroupId(group.id)
    && isHttps(group.controller)
    && GROUP_VISIBILITIES.includes(group.visibility)
    && (!Object.hasOwn(group, "displayName") || displayNameOk(group.displayName));
}

// ---------------------------------------------------------------------------------------------
// issuer keys and status documents

const ISSUER_KEYS_MEMBERS = ["profile", "type", "version", "issuer", "keys", "updatedAt"];

function issuerKeyShapeOk(entry) {
  if (!isObject(entry)) return false;
  const members = ["keyId", "jwk", "status", "activatedAt"];
  if (entry.status === "retired") members.push("retiredAt");
  return hasExactly(entry, members)
    && typeof entry.keyId === "string" && KEY_ID.test(entry.keyId)
    && hasExactly(entry.jwk, ["kty", "crv", "x"])
    && entry.jwk.kty === "OKP" && entry.jwk.crv === "Ed25519"
    && typeof entry.jwk.x === "string" && /^[A-Za-z0-9_-]{43}$/.test(entry.jwk.x)
    && (entry.status === "active" || entry.status === "retired")
    && isUtc(entry.activatedAt)
    && (entry.status !== "retired" || (isUtc(entry.retiredAt) && Date.parse(entry.activatedAt) < Date.parse(entry.retiredAt)));
}

export function issuerKeysShapeOk(document) {
  return hasExactly(document, ISSUER_KEYS_MEMBERS)
    && document.profile === GROUPS_PROFILE
    && document.type === "FieldCellGroupIssuerKeys"
    && document.version === "1"
    && isOrigin(document.issuer)
    && Array.isArray(document.keys) && document.keys.length <= 20
    && document.keys.every(issuerKeyShapeOk)
    && isUtc(document.updatedAt);
}

/** An issuer key qualifies for an assertion issued at `at` if it was activated by then and not yet retired. */
function issuerKeyActiveAt(entry, at) {
  const t = Date.parse(at);
  if (Date.parse(entry.activatedAt) > t) return false;
  if (entry.status === "active") return true;
  return entry.status === "retired" && t < Date.parse(entry.retiredAt);
}

const STATUS_MEMBERS = ["profile", "type", "version", "assertion", "status", "checkedAt"];

export function assertionStatusShapeOk(document) {
  return hasExactly(document, STATUS_MEMBERS)
    && document.profile === GROUPS_PROFILE
    && document.type === "FieldCellMembershipAssertionStatus"
    && document.version === "1"
    && isHttps(document.assertion)
    && ASSERTION_STATUSES.includes(document.status)
    && isUtc(document.checkedAt);
}

// ---------------------------------------------------------------------------------------------
// membership assertion

const ASSERTION_MEMBERS = [
  "profile", "type", "version", "id", "group", "member", "role", "audience", "issuer", "controller",
  "issuedAt", "validFrom", "validUntil", "membershipRevision", "status",
];
const ENVELOPE_MEMBERS = ["profile", "type", "version", "assertion", "assertionDigest", "signature"];

export function assertionShapeOk(assertion) {
  if (!hasExactly(assertion, ASSERTION_MEMBERS)) return false;
  const ok = assertion.profile === GROUPS_PROFILE
    && assertion.type === "FieldCellMembershipAssertion"
    && assertion.version === "1"
    && isGroupId(assertion.group)
    && isHttps(assertion.member)
    && ROLES.includes(assertion.role)
    && isOrigin(assertion.audience)
    && isOrigin(assertion.issuer)
    && isHttps(assertion.controller)
    && isUtc(assertion.issuedAt) && isUtc(assertion.validFrom) && isUtc(assertion.validUntil)
    && isRevision(assertion.membershipRevision)
    && typeof assertion.id === "string" && typeof assertion.status === "string";
  if (!ok) return false;
  const prefix = `${assertion.group}/assertions/`;
  if (!assertion.id.startsWith(prefix) || !CAPABILITY.test(assertion.id.slice(prefix.length))) return false;
  if (assertion.status !== `${assertion.id}/status`) return false;
  if (assertion.issuer !== groupRepository(assertion.group)) return false;
  const issued = Date.parse(assertion.issuedAt);
  const from = Date.parse(assertion.validFrom);
  const until = Date.parse(assertion.validUntil);
  return issued <= from && from < until && until - issued <= MAX_ASSERTION_SECONDS * 1000;
}

function envelopeShapeOk(envelope) {
  return hasExactly(envelope, ENVELOPE_MEMBERS)
    && envelope.profile === GROUPS_PROFILE
    && envelope.type === "FieldCellMembershipAssertionEnvelope"
    && envelope.version === "1"
    && typeof envelope.assertionDigest === "string" && DIGEST.test(envelope.assertionDigest)
    && hasExactly(envelope.signature, ["issuer", "keyId", "signature"])
    && isOrigin(envelope.signature.issuer)
    && typeof envelope.signature.keyId === "string" && KEY_ID.test(envelope.signature.keyId)
    && typeof envelope.signature.signature === "string" && SIGNATURE.test(envelope.signature.signature)
    && assertionShapeOk(envelope.assertion);
}

const STATUS_FAILURE = { superseded: "ASSERTION_SUPERSEDED", revoked: "ASSERTION_REVOKED", expired: "ASSERTION_EXPIRED" };

/**
 * Verify a presented membership assertion at the relying repository (groups v1 ASR-4).
 *
 * `audience` is the verifier's own origin and `subject` the identity URI of the authenticated caller.
 * `issuerKeys` is the issuer's `/.well-known/fieldcell/group-issuer-keys.json`, `controllerStatus`
 * the controller's identity `status.json`, and `assertionStatus` the live status document. Status is
 * consulted only when `requireStatus` is true (actions at `read` or above); a missing or mismatched
 * status document then fails closed with `STATUS_UNAVAILABLE`.
 */
export function verifyMembershipAssertion({
  envelope, audience, subject, now, trustedGroupRepositories, trustedIdentityBases,
  issuerKeys, controllerStatus, assertionStatus, requireStatus = false,
}) {
  const fail = (reason) => ({ valid: false, reason });
  if (!envelopeShapeOk(envelope)) return fail("INVALID_ASSERTION");
  const { assertion, signature } = envelope;
  const assertionDigest = jcsDigest(assertion);
  if (assertionDigest !== envelope.assertionDigest) return fail("ASSERTION_DIGEST_MISMATCH");
  if (signature.issuer !== assertion.issuer) return fail("ISSUER_MISMATCH");
  if (!(trustedGroupRepositories ?? []).includes(assertion.issuer)) return fail("ISSUER_UNTRUSTED");
  if (assertion.audience !== audience) return fail("AUDIENCE_MISMATCH");
  if (assertion.member !== subject) return fail("MEMBER_MISMATCH");
  const t = Date.parse(now);
  if (t < Date.parse(assertion.validFrom)) return fail("ASSERTION_NOT_YET_VALID");
  if (t >= Date.parse(assertion.validUntil)) return fail("ASSERTION_EXPIRED");
  const entry = issuerKeysShapeOk(issuerKeys) && issuerKeys.issuer === assertion.issuer
    ? issuerKeys.keys.find((key) => key.keyId === signature.keyId && deriveKeyId(key.jwk) === key.keyId)
    : undefined;
  if (!entry) return fail("KEY_UNKNOWN");
  if (!issuerKeyActiveAt(entry, assertion.issuedAt)) return fail("KEY_NOT_ACTIVE");
  const input = assertionSigningInput(assertionDigest, signature.issuer, signature.keyId);
  if (!ed25519Verify(entry.jwk, input, signature.signature)) return fail("BAD_SIGNATURE");
  if (!identityUnderTrustedBase(assertion.controller, trustedIdentityBases)) return fail("CONTROLLER_UNTRUSTED");
  if (controllerStatus?.identityId !== identityIdOf(assertion.controller) || controllerStatus.identityStatus !== "active") {
    return fail("CONTROLLER_NOT_ACTIVE");
  }
  if (requireStatus) {
    if (!assertionStatusShapeOk(assertionStatus) || assertionStatus.assertion !== assertion.id) {
      return fail("STATUS_UNAVAILABLE");
    }
    if (assertionStatus.status !== "valid") return fail(STATUS_FAILURE[assertionStatus.status]);
  }
  return {
    valid: true,
    assertion: assertion.id,
    group: assertion.group,
    member: assertion.member,
    role: assertion.role,
    membershipRevision: assertion.membershipRevision,
    validUntil: assertion.validUntil,
    statusChecked: requireStatus,
  };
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

export function checkFixtures(directory) {
  const base = resolve(directory);
  const vectors = readJson(join(base, "vectors.json"));
  const load = (path) => (path === undefined || path === null ? undefined : readJson(join(base, path)));
  if (vectors.profile !== GROUPS_PROFILE) return [`unknown vectors profile ${vectors.profile}`];
  const failures = [];

  const envelope = load(vectors.assertion);
  const digest = jcsDigest(envelope.assertion);
  if (digest !== vectors.assertionDigest) failures.push(`assertionDigest vector ${vectors.assertionDigest} != ${digest}`);
  const input = canonicalize(assertionSigningInput(digest, envelope.signature.issuer, envelope.signature.keyId));
  if (input !== vectors.signingInput) failures.push("signingInput vector differs");

  for (const test of vectors.documentCases) {
    const check = { group: groupShapeOk, issuerKeys: issuerKeysShapeOk, status: assertionStatusShapeOk }[test.kind];
    if (!check) failures.push(`document case ${test.name}: unknown kind ${test.kind}`);
    else compare(failures, `document case ${test.name}`, test.expect, { valid: check(load(test.document)) });
  }

  for (const test of vectors.cases) {
    const result = verifyMembershipAssertion({
      envelope: load(test.assertion),
      audience: test.audience,
      subject: test.subject,
      now: test.now,
      trustedGroupRepositories: test.trustedGroupRepositories,
      trustedIdentityBases: test.trustedIdentityBases,
      issuerKeys: load(test.issuerKeys),
      controllerStatus: load(test.controllerStatus),
      assertionStatus: load(test.assertionStatus),
      requireStatus: test.requireStatus,
    });
    const actual = result.valid ? { valid: true } : { valid: false, reason: result.reason };
    compare(failures, `assertion case ${test.name}`, test.expect, actual);
  }
  return failures;
}

const invokedPath = process.argv[1] && resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  const directories = process.argv.slice(2);
  if (directories.length === 0) {
    console.error("usage: node scripts/check-private-groups.mjs <fixture-directory>...");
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
