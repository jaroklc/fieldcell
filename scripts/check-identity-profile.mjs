#!/usr/bin/env node
// Reference semantic verification for FieldCell identity-profile v1 fixtures.
// Uses only Node.js built-ins; JSON Schema remains the normative shape contract.

import { createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalize, jcsDigest } from "./check-package.mjs";

export const IDENTITY_PROFILE = "https://use.fieldcell.org/profiles/identity/v1";

const DIGEST = /^jcs-sha256-[A-Za-z0-9_-]{43}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const UTC = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?Z$/;
const LINK_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PROVIDER = /^[a-z][a-z0-9-]{1,31}$/;
const OPAQUE = /^[^\u0000-\u001F\u007F]{1,255}$/u;
const LABEL_FORBIDDEN = /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/u;
const CLAIM_MEMBERS = [
  "profile", "type", "claimVersion", "linkId", "identity", "witness", "provider",
  "providerIssuer", "providerAudience", "providerSubject", "issuedAt", "statusUrl",
];

/** The object whose JCS UTF-8 bytes each party signs. `role` is "consent" or "witness". */
export function linkSigningInput(role, claimDigest, signer, keyId) {
  return { type: "FieldCellAccountLinkSignatureInput", profile: IDENTITY_PROFILE, role, claimDigest, signer, keyId };
}

export function linkStatusUrl(identity) {
  return `${identity}/links/status.json`;
}

function isHttps(value) {
  if (typeof value !== "string" || !value.startsWith("https://") || /\s/u.test(value)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function isUtc(value) {
  return typeof value === "string" && UTC.test(value) && !Number.isNaN(Date.parse(value));
}

function isSignature(value) {
  return value && typeof value === "object"
    && isHttps(value.signer)
    && typeof value.keyId === "string" && value.keyId.length > 0
    && typeof value.signature === "string" && SIGNATURE.test(value.signature);
}

function claimShapeOk(claim) {
  if (!claim || typeof claim !== "object" || Array.isArray(claim)) return false;
  const keys = Object.keys(claim).sort();
  if (canonicalize(keys) !== canonicalize([...CLAIM_MEMBERS].sort())) return false;
  return claim.profile === IDENTITY_PROFILE
    && claim.type === "FieldCellAccountLinkClaim"
    && claim.claimVersion === "1"
    && LINK_ID.test(claim.linkId)
    && isHttps(claim.identity)
    && isHttps(claim.witness)
    && PROVIDER.test(claim.provider)
    && isHttps(claim.providerIssuer)
    && typeof claim.providerAudience === "string" && OPAQUE.test(claim.providerAudience)
    && typeof claim.providerSubject === "string" && OPAQUE.test(claim.providerSubject)
    && isUtc(claim.issuedAt)
    && isHttps(claim.statusUrl);
}

function attestationShapeOk(attestation) {
  return attestation && typeof attestation === "object"
    && attestation.profile === IDENTITY_PROFILE
    && attestation.type === "FieldCellAccountLinkAttestation"
    && attestation.version === "1"
    && typeof attestation.claimDigest === "string" && DIGEST.test(attestation.claimDigest)
    && claimShapeOk(attestation.claim)
    && isSignature(attestation.signatures?.consent)
    && isSignature(attestation.signatures?.witness);
}

function ed25519Verify(jwk, message, signature) {
  if (jwk?.kty !== "OKP" || jwk?.crv !== "Ed25519" || typeof jwk?.x !== "string") return false;
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: jwk.x }, format: "jwk" });
  return verify(null, Buffer.from(canonicalize(message), "utf8"), key, Buffer.from(signature, "base64url"));
}

/** True when `at` lies in [from, until). A missing `until` is open-ended. */
function within(at, from, until) {
  if (!isUtc(from)) return false;
  const t = Date.parse(at);
  if (Date.parse(from) > t) return false;
  return until === undefined || t < Date.parse(until);
}

/** Identity keys follow the fcidp keys.json shape: { keys: [{ keyId, jwk, status, activatedAt?, revokedAt? }] }. */
function consentKeyActiveAt(entry, at) {
  if (entry.status === "active") return within(at, entry.activatedAt, undefined);
  if (entry.status === "revoked") return isUtc(entry.revokedAt) && within(at, entry.activatedAt, entry.revokedAt);
  return false;
}

function witnessKeyActiveAt(entry, at) {
  if (entry.status === "active") return within(at, entry.activatedAt, undefined);
  if (entry.status === "retired") return isUtc(entry.retiredAt) && within(at, entry.activatedAt, entry.retiredAt);
  return false;
}

/**
 * Verify one account-link attestation against the documents a relying party resolved:
 * `{claim.identity}/keys.json`, `{claim.witness}/keys.json`, and optionally `{claim.identity}/links/status.json`.
 * Returns `linkStatus` "active" only when the attestation is valid and the status list agrees.
 */
export function verifyAccountLink({ attestation, identityKeys, witnessKeys, statusList }) {
  const fail = (reason, claimDigest) => ({ valid: false, reason, ...(claimDigest ? { claimDigest } : {}), linkStatus: "unknown" });
  if (!attestationShapeOk(attestation)) return fail("INVALID_ATTESTATION");
  const { claim, signatures } = attestation;
  const claimDigest = jcsDigest(claim);
  if (claimDigest !== attestation.claimDigest) return fail("CLAIM_DIGEST_MISMATCH", claimDigest);
  if (claim.statusUrl !== linkStatusUrl(claim.identity)) return fail("STATUS_URL_MISMATCH", claimDigest);
  if (signatures.consent.signer !== claim.identity) return fail("CONSENT_SIGNER_MISMATCH", claimDigest);
  if (signatures.witness.signer !== claim.witness) return fail("WITNESS_SIGNER_MISMATCH", claimDigest);

  const consentKey = identityKeys?.keys?.find((entry) => entry.keyId === signatures.consent.keyId);
  if (!consentKey) return fail("CONSENT_KEY_UNKNOWN", claimDigest);
  if (!consentKeyActiveAt(consentKey, claim.issuedAt)) return fail("CONSENT_KEY_NOT_ACTIVE", claimDigest);
  const consentInput = linkSigningInput("consent", claimDigest, signatures.consent.signer, signatures.consent.keyId);
  if (!ed25519Verify(consentKey.jwk, consentInput, signatures.consent.signature)) {
    return fail("BAD_CONSENT_SIGNATURE", claimDigest);
  }

  const witnessKey = witnessKeys?.witness === claim.witness
    ? witnessKeys.keys?.find((entry) => entry.keyId === signatures.witness.keyId)
    : undefined;
  if (!witnessKey) return fail("WITNESS_KEY_UNKNOWN", claimDigest);
  if (!witnessKeyActiveAt(witnessKey, claim.issuedAt)) return fail("WITNESS_KEY_NOT_ACTIVE", claimDigest);
  const witnessInput = linkSigningInput("witness", claimDigest, signatures.witness.signer, signatures.witness.keyId);
  if (!ed25519Verify(witnessKey.jwk, witnessInput, signatures.witness.signature)) {
    return fail("BAD_WITNESS_SIGNATURE", claimDigest);
  }

  let linkStatus = "unknown";
  if (statusList && statusList.identity === claim.identity && Array.isArray(statusList.links)) {
    const entry = statusList.links.find((item) => item.linkId === claim.linkId);
    if (entry && entry.claimDigest === claimDigest && (entry.status === "active" || entry.status === "revoked")) {
      linkStatus = entry.status;
    }
  }
  return { valid: true, claimDigest, linkStatus };
}

/** Returns a problem description, or undefined when the label is acceptable. */
export function labelProblem(label) {
  if (typeof label !== "string") return "label must be a string";
  if (label.normalize("NFC") !== label) return "label must be Unicode NFC";
  const length = [...label].length;
  if (length < 1 || length > 64) return "label must have 1 to 64 code points";
  if (/^\s|\s$/u.test(label)) return "label must not start or end with whitespace";
  if (LABEL_FORBIDDEN.test(label)) return "label contains a control, bidi, or invisible character";
  return undefined;
}

/** Validate a profile resolved from `{identityUri}/profile.json`. */
export function checkProfile(profile, identityUri) {
  const ok = profile && typeof profile === "object" && !Array.isArray(profile)
    && profile.profile === IDENTITY_PROFILE
    && profile.type === "FieldCellIdentityProfile"
    && profile.version === "1"
    && isHttps(profile.id)
    && ["active", "suspended", "deactivated"].includes(profile.status)
    && (profile.image === undefined || isHttps(profile.image))
    && isUtc(profile.updatedAt)
    && Array.isArray(profile.linkedAccounts)
    && profile.linkedAccounts.every((account) => account && typeof account === "object"
      && LINK_ID.test(account.linkId)
      && PROVIDER.test(account.provider)
      && isHttps(account.providerIssuer)
      && typeof account.providerSubject === "string" && OPAQUE.test(account.providerSubject)
      && (account.status === "active" || account.status === "revoked")
      && DIGEST.test(account.claimDigest)
      && isUtc(account.issuedAt)
      && (account.status === "revoked" ? isUtc(account.revokedAt) : account.revokedAt === undefined));
  if (!ok) return { valid: false, reason: "INVALID_PROFILE" };
  if (profile.id !== identityUri) return { valid: false, reason: "PROFILE_ID_MISMATCH" };
  if (profile.label !== undefined && labelProblem(profile.label)) return { valid: false, reason: "INVALID_LABEL" };
  return { valid: true };
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function checkFixtures(directory) {
  const base = resolve(directory);
  const vectors = readJson(join(base, "vectors.json"));
  const load = (path) => (path === undefined ? undefined : readJson(join(base, path)));
  const failures = [];
  const attestation = load(vectors.attestation);
  const digest = jcsDigest(attestation.claim);
  if (digest !== vectors.claimDigest) failures.push(`claimDigest vector ${vectors.claimDigest} != ${digest}`);
  const { consent, witness } = attestation.signatures;
  const consentInput = canonicalize(linkSigningInput("consent", digest, consent.signer, consent.keyId));
  const witnessInput = canonicalize(linkSigningInput("witness", digest, witness.signer, witness.keyId));
  if (consentInput !== vectors.consentSigningInput) failures.push("consentSigningInput vector differs");
  if (witnessInput !== vectors.witnessSigningInput) failures.push("witnessSigningInput vector differs");

  for (const test of vectors.linkCases) {
    const result = verifyAccountLink({
      attestation: load(test.attestation),
      identityKeys: load(test.identityKeys),
      witnessKeys: load(test.witnessKeys),
      statusList: load(test.statusList),
    });
    const actual = result.valid ? { valid: true, linkStatus: result.linkStatus } : { valid: false, reason: result.reason };
    if (canonicalize(actual) !== canonicalize(test.expect)) {
      failures.push(`link case ${test.name}: expected ${canonicalize(test.expect)}, got ${canonicalize(actual)}`);
    }
  }
  for (const test of vectors.profileCases) {
    const actual = checkProfile(load(test.profile), test.identity);
    if (canonicalize(actual) !== canonicalize(test.expect)) {
      failures.push(`profile case ${test.name}: expected ${canonicalize(test.expect)}, got ${canonicalize(actual)}`);
    }
  }
  return failures;
}

const invokedPath = process.argv[1] && resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  const directories = process.argv.slice(2);
  if (directories.length === 0) {
    console.error("usage: node scripts/check-identity-profile.mjs <fixture-directory>...");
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
