#!/usr/bin/env node
// Regenerates profiles/auth/v1/fixtures and profiles/access/v1/fixtures deterministically.
// Ed25519 signatures are deterministic, so rerunning this script must reproduce byte-identical files.
// Every private seed below is a public test value and MUST NOT be used outside tests.

import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalize, jcsDigest } from "./check-package.mjs";
import {
  ACCESS_PROFILE,
  AUTH_PROFILE,
  accessReleaseUri,
  accessSigningInput,
  authSigningInput,
} from "./check-auth-policy.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../profiles");

function keyFromSeed(byte) {
  const seed = Buffer.alloc(32, byte);
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  const { x } = createPublicKey(privateKey).export({ format: "jwk" });
  const keyId = createHash("sha256").update(canonicalize({ crv: "Ed25519", kty: "OKP", x })).digest("hex");
  return { privateKey, keyId, jwk: { kty: "OKP", crv: "Ed25519", x } };
}

function signObject(key, input) {
  return sign(null, Buffer.from(canonicalize(input), "utf8"), key.privateKey).toString("base64url");
}

function writer(directory) {
  return (path, value) => {
    const file = join(root, directory, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  };
}

const keyEntry = (key, extra) => ({ keyId: key.keyId, jwk: { ...key.jwk, kid: key.keyId }, ...extra });

// Identities. The grantee lives on a second identity platform to model a foreign FC identity.
const host = "https://keys.example.org";
const otherHost = "https://id.other.example";
const ownerId = "01JMA0000000000000000000A1";
const delegateId = "01JMA0000000000000000000B2";
const granteeId = "01JMA0000000000000000000C3";
const strangerId = "01JMA0000000000000000000D4";
const owner = `${host}/${ownerId}`;
const delegate = `${host}/${delegateId}`;
const grantee = `${otherHost}/${granteeId}`;
const stranger = `${host}/${strangerId}`;

const ownerKey = keyFromSeed(0x21);
const ownerLateKey = keyFromSeed(0x27);
const delegateKey = keyFromSeed(0x22);
const granteeKey = keyFromSeed(0x23);
const granteeRevokedKey = keyFromSeed(0x25);
const granteePendingKey = keyFromSeed(0x26);
const strangerKey = keyFromSeed(0x24);

const activeSince = "2026-01-01T00:00:00.000Z";

// ---------------------------------------------------------------------------------------------
// auth v1

{
  const write = writer("auth/v1/fixtures");
  const audience = "https://repo.example.org";
  const issuedAt = "2026-06-01T12:00:00.000Z";
  const challenge = {
    profile: AUTH_PROFILE,
    type: "FieldCellAuthenticationChallenge",
    version: "1",
    challengeId: "01JMC0000000000000000000E5",
    audience,
    identity: grantee,
    nonce: Buffer.alloc(32, 0x5a).toString("base64url"),
    issuedAt,
    expiresAt: "2026-06-01T12:05:00.000Z",
  };
  const prove = (theChallenge, { key = granteeKey, signer = theChallenge.identity, input } = {}) => {
    const challengeDigest = jcsDigest(theChallenge);
    return {
      profile: AUTH_PROFILE,
      type: "FieldCellAuthenticationProof",
      version: "1",
      challenge: theChallenge,
      challengeDigest,
      signature: {
        signer,
        keyId: key.keyId,
        signature: signObject(key, input ?? authSigningInput(challengeDigest, signer, key.keyId)),
      },
    };
  };
  const proof = prove(challenge);
  const challengeDigest = proof.challengeDigest;

  write("challenge.json", challenge);
  write("proof.json", proof);
  write("identity-keys.json", {
    identityId: granteeId,
    keys: [
      keyEntry(granteeKey, { status: "active", activatedAt: activeSince }),
      keyEntry(granteeRevokedKey, { status: "revoked", activatedAt: activeSince, revokedAt: "2026-03-01T00:00:00.000Z" }),
      keyEntry(granteePendingKey, { status: "pending" }),
    ],
    updatedAt: "2026-03-01T00:00:00.000Z",
  });
  const status = {
    identityId: granteeId,
    identityStatus: "active",
    keys: [
      { keyId: granteeKey.keyId, status: "active" },
      { keyId: granteeRevokedKey.keyId, status: "revoked" },
      { keyId: granteePendingKey.keyId, status: "pending" },
    ],
    updatedAt: "2026-03-01T00:00:00.000Z",
  };
  write("identity-status.json", status);
  write("identity-status.suspended.json", { ...status, identityStatus: "suspended", updatedAt: "2026-05-01T00:00:00.000Z" });

  write("invalid/digest-mismatch.json", { ...proof, challenge: { ...challenge, audience: "https://evil.example.org" } });
  write("invalid/other-audience.json", prove({ ...challenge, audience: "https://evil.example.org" }));
  write("invalid/signer-mismatch.json", prove(challenge, { signer: `${otherHost}/01JMA0000000000000000000Z9` }));
  write("invalid/revoked-key.json", prove(challenge, { key: granteeRevokedKey }));
  write("invalid/pending-key.json", prove(challenge, { key: granteePendingKey }));
  write("invalid/unknown-key.json", prove(challenge, { key: strangerKey }));
  write("invalid/cross-type-signature.json", prove(challenge, {
    input: accessSigningInput("FieldCellAccessPolicy", challengeDigest, grantee, granteeKey.keyId),
  }));
  write("invalid/lifetime-too-long.json", prove({ ...challenge, expiresAt: "2026-06-01T12:05:00.001Z" }));
  write("invalid/untrusted-identity.json", prove({ ...challenge, identity: `https://evil.example.org/${granteeId}` }));

  const trusted = [host, otherHost];
  const now = "2026-06-01T12:01:00.000Z";
  const authCase = (name, proofPath, expect, overrides = {}) => ({
    name,
    proof: proofPath,
    audience,
    now,
    trustedIdentityBases: trusted,
    identityKeys: "identity-keys.json",
    identityStatus: "identity-status.json",
    ...overrides,
    expect,
  });

  write("vectors.json", {
    profile: AUTH_PROFILE,
    description: "Deterministic auth v1 conformance vectors. Test-only Ed25519 seeds: grantee key = 32 bytes of 0x23, revoked key = 0x25, pending key = 0x26, unrelated key = 0x24.",
    audience,
    proof: "proof.json",
    challengeDigest,
    signingInput: canonicalize(authSigningInput(challengeDigest, grantee, granteeKey.keyId)),
    keyIds: { active: granteeKey.keyId, revoked: granteeRevokedKey.keyId, pending: granteePendingKey.keyId },
    cases: [
      authCase("valid", "proof.json", { valid: true }),
      authCase("valid-at-issue-time", "proof.json", { valid: true }, { now: issuedAt }),
      authCase("expired-at-expiry", "proof.json", { valid: false, reason: "CHALLENGE_EXPIRED" }, { now: challenge.expiresAt }),
      authCase("before-issue", "proof.json", { valid: false, reason: "CHALLENGE_EXPIRED" }, { now: "2026-06-01T11:59:59.999Z" }),
      authCase("audience-mismatch", "proof.json", { valid: false, reason: "AUDIENCE_MISMATCH" }, { audience: "https://other-repo.example.org" }),
      authCase("token-for-other-audience", "invalid/other-audience.json", { valid: false, reason: "AUDIENCE_MISMATCH" }),
      authCase("challenge-digest-mismatch", "invalid/digest-mismatch.json", { valid: false, reason: "CHALLENGE_DIGEST_MISMATCH" }),
      authCase("signer-mismatch", "invalid/signer-mismatch.json", { valid: false, reason: "SIGNER_MISMATCH" }),
      authCase("identity-base-not-trusted", "proof.json", { valid: false, reason: "IDENTITY_UNTRUSTED" }, { trustedIdentityBases: [host] }),
      authCase("identity-on-untrusted-host", "invalid/untrusted-identity.json", { valid: false, reason: "IDENTITY_UNTRUSTED" }),
      authCase("identity-suspended", "proof.json", { valid: false, reason: "IDENTITY_NOT_ACTIVE" }, { identityStatus: "identity-status.suspended.json" }),
      authCase("identity-status-missing", "proof.json", { valid: false, reason: "IDENTITY_NOT_ACTIVE" }, { identityStatus: undefined }),
      authCase("key-unknown", "invalid/unknown-key.json", { valid: false, reason: "KEY_UNKNOWN" }),
      authCase("key-revoked", "invalid/revoked-key.json", { valid: false, reason: "KEY_NOT_ACTIVE" }),
      authCase("key-pending", "invalid/pending-key.json", { valid: false, reason: "KEY_NOT_ACTIVE" }),
      authCase("cross-type-signature", "invalid/cross-type-signature.json", { valid: false, reason: "BAD_SIGNATURE" }),
      authCase("lifetime-too-long", "invalid/lifetime-too-long.json", { valid: false, reason: "INVALID_PROOF" }),
    ],
  });
}

// ---------------------------------------------------------------------------------------------
// access v1

{
  const write = writer("access/v1/fixtures");
  const target = "https://repo.example.org/g/01JMB0000000000000000000G1";
  const otherTarget = "https://repo.example.org/g/01JMB0000000000000000000G2";
  const keys = {
    [owner]: { identityId: ownerId, keys: [
      keyEntry(ownerKey, { status: "active", activatedAt: activeSince }),
      keyEntry(ownerLateKey, { status: "active", activatedAt: "2026-07-01T00:00:00.000Z" }),
    ], updatedAt: "2026-07-01T00:00:00.000Z" },
    [delegate]: { identityId: delegateId, keys: [keyEntry(delegateKey, { status: "active", activatedAt: activeSince })], updatedAt: activeSince },
    [grantee]: { identityId: granteeId, keys: [keyEntry(granteeKey, { status: "active", activatedAt: activeSince })], updatedAt: activeSince },
    [stranger]: { identityId: strangerId, keys: [keyEntry(strangerKey, { status: "active", activatedAt: activeSince })], updatedAt: activeSince },
  };
  const keyFiles = {
    [owner]: "keys/owner.json",
    [delegate]: "keys/delegate.json",
    [grantee]: "keys/grantee.json",
    [stranger]: "keys/stranger.json",
  };
  for (const [identity, path] of Object.entries(keyFiles)) write(path, keys[identity]);

  const signerKeys = { [owner]: ownerKey, [delegate]: delegateKey, [grantee]: granteeKey, [stranger]: strangerKey };
  const envelope = (resource, { key = signerKeys[resource.issuer], input } = {}) => {
    const resourceDigest = jcsDigest(resource);
    return {
      profile: ACCESS_PROFILE,
      type: "FieldCellAccessEnvelope",
      version: "1",
      resource,
      resourceDigest,
      release: accessReleaseUri(resource.id, resourceDigest),
      signature: {
        signer: resource.issuer,
        keyId: key.keyId,
        signature: signObject(key, input ?? accessSigningInput(resource.type, resourceDigest, resource.issuer, key.keyId)),
      },
    };
  };
  const base = (type, id, issuer, issuedAt, theTarget = target) => ({
    profile: ACCESS_PROFILE, type, version: "1", id, target: theTarget, issuer, issuedAt,
  });
  const grant = (principal, permission, type = "identity") => ({ principal: { type, id: principal }, permission });
  const policy = (lineage, sequence, grants, { issuer = owner, issuedAt = "2026-02-01T00:00:00.000Z", theTarget = target } = {}) => ({
    ...base("FieldCellAccessPolicy", `${theTarget}/policies/${lineage}`, issuer, issuedAt, theTarget),
    sequence,
    grants,
  });

  const ownerPolicyV1 = envelope(policy("01JMD00000000000000000OWN1", 1, [grant(grantee, "read")]));
  const ownerPolicyV2 = envelope(policy("01JMD00000000000000000OWN1", 2, [grant(grantee, "contribute")], { issuedAt: "2026-03-01T00:00:00.000Z" }));
  const visibilityUnlisted = envelope({
    ...base("FieldCellVisibilityPolicy", `${target}/visibility`, owner, "2026-02-01T00:00:00.000Z"),
    sequence: 1,
    visibility: "unlisted",
  });
  const visibilityPublic = envelope({
    ...base("FieldCellVisibilityPolicy", `${target}/visibility`, owner, "2026-04-01T00:00:00.000Z"),
    sequence: 2,
    visibility: "public",
  });
  const delegation = envelope({
    ...base("FieldCellDelegation", `${target}/delegations/01JMD00000000000000000DEL1`, owner, "2026-01-15T00:00:00.000Z"),
    delegate,
    permission: "manage",
    validFrom: "2026-01-15T00:00:00.000Z",
    validUntil: "2027-01-01T00:00:00.000Z",
  });
  const delegatePolicy = envelope(policy("01JMD00000000000000000DLG1", 1, [grant(stranger, "discover")], { issuer: delegate }));
  const delegatePublishPolicy = envelope(policy("01JMD00000000000000000DLG2", 1, [grant(stranger, "publish")], { issuer: delegate }));
  const strangerPolicy = envelope(policy("01JMD00000000000000000STR1", 1, [grant(stranger, "manage")], { issuer: stranger }));
  const otherTargetPolicy = envelope(policy("01JMD00000000000000000OTH1", 1, [grant(stranger, "manage")], { theTarget: otherTarget }));
  const groupPolicy = envelope(policy("01JMD00000000000000000GRP1", 1, [grant("https://repo.example.org/groups/01JMF0000000000000000000H1", "read", "group")]));
  const tamperedPolicy = { ...ownerPolicyV2, resource: { ...ownerPolicyV2.resource, grants: [grant(stranger, "manage")] } };
  const crossTypePolicy = envelope(policy("01JMD00000000000000000XTY1", 1, [grant(stranger, "manage")]), {
    input: authSigningInput(jcsDigest(policy("01JMD00000000000000000XTY1", 1, [grant(stranger, "manage")])), owner, ownerKey.keyId),
  });
  const lateKeyPolicy = envelope(policy("01JMD00000000000000000LAT1", 1, [grant(stranger, "manage")]), { key: ownerLateKey });
  const conflictA = envelope(policy("01JMD00000000000000000CON1", 1, [grant(grantee, "read")]));
  const conflictB = envelope(policy("01JMD00000000000000000CON1", 1, [grant(stranger, "read")]));
  const revokeDelegation = envelope({
    ...base("FieldCellRevocation", `${target}/revocations/01JMD00000000000000000REV1`, owner, "2026-05-01T00:00:00.000Z"),
    revokes: delegation.release,
  });
  const revokeOwnerLineage = envelope({
    ...base("FieldCellRevocation", `${target}/revocations/01JMD00000000000000000REV2`, owner, "2026-05-01T00:00:00.000Z"),
    revokes: ownerPolicyV1.resource.id,
  });
  const strangerRevocation = envelope({
    ...base("FieldCellRevocation", `${target}/revocations/01JMD00000000000000000REV3`, stranger, "2026-05-01T00:00:00.000Z"),
    revokes: ownerPolicyV1.resource.id,
  });
  const badVisibilityId = envelope({
    ...base("FieldCellVisibilityPolicy", `${target}/visibility-2`, owner, "2026-02-01T00:00:00.000Z"),
    sequence: 1,
    visibility: "public",
  });

  const files = {
    "envelopes/owner-policy-v1.json": ownerPolicyV1,
    "envelopes/owner-policy-v2.json": ownerPolicyV2,
    "envelopes/visibility-unlisted.json": visibilityUnlisted,
    "envelopes/visibility-public.json": visibilityPublic,
    "envelopes/delegation.json": delegation,
    "envelopes/delegate-policy.json": delegatePolicy,
    "envelopes/revoke-delegation.json": revokeDelegation,
    "envelopes/revoke-owner-lineage.json": revokeOwnerLineage,
    "invalid/stranger-policy.json": strangerPolicy,
    "invalid/stranger-revocation.json": strangerRevocation,
    "invalid/delegate-grants-publish.json": delegatePublishPolicy,
    "invalid/other-target-policy.json": otherTargetPolicy,
    "invalid/group-principal.json": groupPolicy,
    "invalid/tampered-policy.json": tamperedPolicy,
    "invalid/cross-type-signature.json": crossTypePolicy,
    "invalid/late-key-policy.json": lateKeyPolicy,
    "invalid/sequence-conflict-a.json": conflictA,
    "invalid/sequence-conflict-b.json": conflictB,
    "invalid/visibility-id-mismatch.json": badVisibilityId,
  };
  for (const [path, value] of Object.entries(files)) write(path, value);

  const envelopeCase = (name, path, expect) => ({ name, envelope: path, expect });
  const valid = (path) => ({ valid: true, release: files[path].release });
  const allow = (reason) => ({ allow: true, reason });
  const deny = { allow: false, reason: "NO_GRANT" };
  const scenarioBase = { target, authority: owner, baseVisibility: "private" };

  write("vectors.json", {
    profile: ACCESS_PROFILE,
    description: "Deterministic access v1 conformance vectors. Test-only Ed25519 seeds: owner = 32 bytes of 0x21, owner key activated 2026-07-01 = 0x27, delegate = 0x22, grantee = 0x23, stranger = 0x24.",
    identities: { owner, delegate, grantee, stranger },
    identityKeys: keyFiles,
    signingInput: canonicalize(accessSigningInput("FieldCellAccessPolicy", ownerPolicyV1.resourceDigest, owner, ownerKey.keyId)),
    envelopeCases: [
      envelopeCase("owner-policy", "envelopes/owner-policy-v1.json", valid("envelopes/owner-policy-v1.json")),
      envelopeCase("delegation", "envelopes/delegation.json", valid("envelopes/delegation.json")),
      envelopeCase("revocation", "envelopes/revoke-delegation.json", valid("envelopes/revoke-delegation.json")),
      envelopeCase("tampered-resource", "invalid/tampered-policy.json", { valid: false, reason: "RESOURCE_DIGEST_MISMATCH" }),
      envelopeCase("cross-type-signature", "invalid/cross-type-signature.json", { valid: false, reason: "BAD_SIGNATURE" }),
      envelopeCase("key-activated-after-issue", "invalid/late-key-policy.json", { valid: false, reason: "KEY_NOT_ACTIVE" }),
      envelopeCase("group-principal", "invalid/group-principal.json", { valid: false, reason: "PRINCIPAL_UNSUPPORTED" }),
      envelopeCase("visibility-id-mismatch", "invalid/visibility-id-mismatch.json", { valid: false, reason: "INVALID_RESOURCE" }),
    ],
    scenarios: [
      {
        name: "baseline",
        ...scenarioBase,
        now: "2026-06-01T00:00:00.000Z",
        envelopes: [
          "envelopes/owner-policy-v1.json",
          "envelopes/owner-policy-v2.json",
          "envelopes/visibility-unlisted.json",
          "envelopes/delegation.json",
          "envelopes/delegate-policy.json",
          "invalid/stranger-policy.json",
          "invalid/stranger-revocation.json",
          "invalid/delegate-grants-publish.json",
          "invalid/other-target-policy.json",
          "invalid/group-principal.json",
          "invalid/tampered-policy.json",
          "invalid/cross-type-signature.json",
          "invalid/late-key-policy.json",
        ],
        expectOutcomes: {
          "envelopes/owner-policy-v1.json": "STALE_SEQUENCE",
          "envelopes/owner-policy-v2.json": "effective",
          "envelopes/visibility-unlisted.json": "effective",
          "envelopes/delegation.json": "effective",
          "envelopes/delegate-policy.json": "effective",
          "invalid/stranger-policy.json": "UNAUTHORIZED_ISSUER",
          "invalid/stranger-revocation.json": "UNAUTHORIZED_ISSUER",
          "invalid/delegate-grants-publish.json": "DELEGATE_PERMISSION_EXCEEDED",
          "invalid/other-target-policy.json": "TARGET_MISMATCH",
          "invalid/group-principal.json": "PRINCIPAL_UNSUPPORTED",
          "invalid/tampered-policy.json": "RESOURCE_DIGEST_MISMATCH",
          "invalid/cross-type-signature.json": "BAD_SIGNATURE",
          "invalid/late-key-policy.json": "KEY_NOT_ACTIVE",
        },
        expectVisibility: "unlisted",
        decisions: [
          { principal: owner, permission: "publish", expect: allow("OWNER") },
          { principal: owner, permission: "manage", expect: allow("OWNER") },
          { principal: delegate, permission: "manage", expect: allow("DELEGATION") },
          { principal: delegate, permission: "publish", expect: deny },
          { principal: grantee, permission: "contribute", expect: allow("GRANT") },
          { principal: grantee, permission: "discover", expect: allow("GRANT") },
          { principal: grantee, permission: "manage", expect: deny },
          { principal: grantee, permission: "publish", expect: deny },
          { principal: stranger, permission: "discover", expect: allow("GRANT") },
          { principal: stranger, permission: "read", expect: allow("VISIBILITY") },
          { principal: stranger, permission: "contribute", expect: deny },
          { principal: stranger, permission: "manage", expect: deny },
          { principal: stranger, permission: "publish", expect: deny },
          { principal: null, permission: "read", expect: allow("VISIBILITY") },
          { principal: null, permission: "discover", expect: deny },
        ],
      },
      {
        name: "expired-delegation",
        ...scenarioBase,
        now: "2027-02-01T00:00:00.000Z",
        envelopes: ["envelopes/delegation.json", "envelopes/delegate-policy.json"],
        expectOutcomes: {
          "envelopes/delegation.json": "DELEGATION_NOT_CURRENT",
          "envelopes/delegate-policy.json": "UNAUTHORIZED_ISSUER",
        },
        expectVisibility: "private",
        decisions: [
          { principal: delegate, permission: "manage", expect: deny },
          { principal: stranger, permission: "discover", expect: deny },
        ],
      },
      {
        name: "revoked-delegation",
        ...scenarioBase,
        now: "2026-06-01T00:00:00.000Z",
        envelopes: ["envelopes/delegation.json", "envelopes/delegate-policy.json", "envelopes/revoke-delegation.json"],
        expectOutcomes: {
          "envelopes/delegation.json": "REVOKED",
          "envelopes/delegate-policy.json": "UNAUTHORIZED_ISSUER",
          "envelopes/revoke-delegation.json": "effective",
        },
        expectVisibility: "private",
        decisions: [
          { principal: delegate, permission: "manage", expect: deny },
          { principal: stranger, permission: "discover", expect: deny },
        ],
      },
      {
        name: "revocation-not-yet-effective",
        ...scenarioBase,
        now: "2026-04-01T00:00:00.000Z",
        envelopes: ["envelopes/delegation.json", "envelopes/revoke-delegation.json"],
        expectOutcomes: {
          "envelopes/delegation.json": "effective",
          "envelopes/revoke-delegation.json": "NOT_YET_EFFECTIVE",
        },
        expectVisibility: "private",
        decisions: [{ principal: delegate, permission: "manage", expect: allow("DELEGATION") }],
      },
      {
        name: "revoked-policy-lineage",
        ...scenarioBase,
        now: "2026-06-01T00:00:00.000Z",
        envelopes: ["envelopes/owner-policy-v1.json", "envelopes/owner-policy-v2.json", "envelopes/revoke-owner-lineage.json"],
        expectOutcomes: {
          "envelopes/owner-policy-v1.json": "REVOKED",
          "envelopes/owner-policy-v2.json": "REVOKED",
          "envelopes/revoke-owner-lineage.json": "effective",
        },
        expectVisibility: "private",
        decisions: [
          { principal: grantee, permission: "read", expect: deny },
          { principal: owner, permission: "read", expect: allow("OWNER") },
        ],
      },
      {
        name: "sequence-conflict",
        ...scenarioBase,
        now: "2026-06-01T00:00:00.000Z",
        envelopes: ["invalid/sequence-conflict-a.json", "invalid/sequence-conflict-b.json"],
        expectOutcomes: {
          "invalid/sequence-conflict-a.json": "SEQUENCE_CONFLICT",
          "invalid/sequence-conflict-b.json": "SEQUENCE_CONFLICT",
        },
        expectVisibility: "private",
        decisions: [
          { principal: grantee, permission: "read", expect: deny },
          { principal: stranger, permission: "read", expect: deny },
        ],
      },
      {
        name: "public-visibility",
        ...scenarioBase,
        now: "2026-06-01T00:00:00.000Z",
        envelopes: ["envelopes/visibility-unlisted.json", "envelopes/visibility-public.json"],
        expectOutcomes: {
          "envelopes/visibility-unlisted.json": "STALE_SEQUENCE",
          "envelopes/visibility-public.json": "effective",
        },
        expectVisibility: "public",
        decisions: [
          { principal: null, permission: "discover", expect: allow("VISIBILITY") },
          { principal: null, permission: "read", expect: allow("VISIBILITY") },
          { principal: null, permission: "contribute", expect: deny },
        ],
      },
      {
        name: "legacy-base-visibility",
        ...scenarioBase,
        baseVisibility: "public",
        now: "2026-06-01T00:00:00.000Z",
        envelopes: [],
        expectOutcomes: {},
        expectVisibility: "public",
        decisions: [{ principal: null, permission: "discover", expect: allow("VISIBILITY") }],
      },
    ],
  });
}

console.log(`wrote ${root}/auth/v1/fixtures and ${root}/access/v1/fixtures`);
