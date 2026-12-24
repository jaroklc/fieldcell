#!/usr/bin/env node
// Regenerates profiles/groups/v1/fixtures and profiles/access/v2/fixtures deterministically.
// Ed25519 signatures are deterministic, so rerunning this script must reproduce byte-identical files.
// Every private seed below is a public test value and MUST NOT be used outside tests.

import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalize, jcsDigest } from "./check-package.mjs";
import { ACCESS_PROFILE, ACCESS_V2_PROFILE, accessReleaseUri, accessSigningInput } from "./check-auth-policy.mjs";
import { GROUPS_PROFILE, assertionSigningInput, deriveKeyId } from "./check-private-groups.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../profiles");

function keyFromSeed(byte) {
  const seed = Buffer.alloc(32, byte);
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  const { x } = createPublicKey(privateKey).export({ format: "jwk" });
  const jwk = { kty: "OKP", crv: "Ed25519", x };
  return { privateKey, keyId: deriveKeyId(jwk), jwk };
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

// Identities match access v1 fixtures. The member lives on a second identity platform to model a
// foreign FC identity.
const host = "https://keys.example.org";
const otherHost = "https://id.other.example";
const ownerId = "01JMA0000000000000000000A1";
const delegateId = "01JMA0000000000000000000B2";
const memberId = "01JMA0000000000000000000C3";
const strangerId = "01JMA0000000000000000000D4";
const owner = `${host}/${ownerId}`;
const delegate = `${host}/${delegateId}`;
const member = `${otherHost}/${memberId}`;
const stranger = `${host}/${strangerId}`;

const ownerKey = keyFromSeed(0x21);
const delegateKey = keyFromSeed(0x22);
const memberKey = keyFromSeed(0x23);
const strangerKey = keyFromSeed(0x24);
const issuerKey = keyFromSeed(0x31);
const issuerRetiredKey = keyFromSeed(0x32);

const activeSince = "2026-01-01T00:00:00.000Z";

// Repository A is authoritative for the groups; repository B ("repo.example.org") relies on them.
const repoA = "https://repo-a.example.org";
const repoB = "https://repo.example.org";
const repoC = "https://repo-c.example.org";
const groupA = `${repoA}/ag/01JMF0000000000000000000H1`;
const groupB = `${repoA}/ag/01JMF0000000000000000000H2`;

// ---------------------------------------------------------------------------------------------
// groups v1

{
  const write = writer("groups/v1/fixtures");
  const issuedAt = "2026-06-01T12:00:00.000Z";
  const validUntil = "2026-06-01T12:15:00.000Z";
  const capability = (byte) => Buffer.alloc(16, byte).toString("base64url");
  const assertionFor = (overrides = {}) => {
    const group = overrides.group ?? groupA;
    const id = `${group}/assertions/${overrides.capability ?? capability(0x6b)}`;
    const value = {
      profile: GROUPS_PROFILE,
      type: "FieldCellMembershipAssertion",
      version: "1",
      id,
      group,
      member,
      role: "member",
      audience: repoB,
      issuer: repoA,
      controller: owner,
      issuedAt,
      validFrom: issuedAt,
      validUntil,
      membershipRevision: 3,
      status: `${id}/status`,
      ...overrides,
    };
    delete value.capability;
    return value;
  };
  const seal = (assertion, { key = issuerKey, issuer = assertion.issuer, input } = {}) => {
    const assertionDigest = jcsDigest(assertion);
    return {
      profile: GROUPS_PROFILE,
      type: "FieldCellMembershipAssertionEnvelope",
      version: "1",
      assertion,
      assertionDigest,
      signature: {
        issuer,
        keyId: key.keyId,
        signature: signObject(key, input ?? assertionSigningInput(assertionDigest, issuer, key.keyId)),
      },
    };
  };
  const statusOf = (assertionId, status) => ({
    profile: GROUPS_PROFILE,
    type: "FieldCellMembershipAssertionStatus",
    version: "1",
    assertion: assertionId,
    status,
    checkedAt: "2026-06-01T12:05:00.000Z",
  });
  const descriptor = (visibility, extra = {}) => ({
    profile: GROUPS_PROFILE,
    type: "FieldCellGroup",
    version: "1",
    id: groupA,
    controller: owner,
    visibility,
    ...extra,
  });

  const assertion = seal(assertionFor());
  const id = assertion.assertion.id;
  const issuerKeys = {
    profile: GROUPS_PROFILE,
    type: "FieldCellGroupIssuerKeys",
    version: "1",
    issuer: repoA,
    keys: [
      { keyId: issuerKey.keyId, jwk: issuerKey.jwk, status: "active", activatedAt: "2026-05-01T00:00:00.000Z" },
      { keyId: issuerRetiredKey.keyId, jwk: issuerRetiredKey.jwk, status: "retired", activatedAt: activeSince, retiredAt: "2026-05-01T00:00:00.000Z" },
    ],
    updatedAt: "2026-05-01T00:00:00.000Z",
  };
  const controllerStatus = {
    identityId: ownerId,
    identityStatus: "active",
    keys: [{ keyId: ownerKey.keyId, status: "active" }],
    updatedAt: activeSince,
  };
  const retiredIssuedAt = "2026-04-30T23:55:00.000Z";

  const files = {
    "assertion.json": assertion,
    "assertion-for-repo-c.json": seal(assertionFor({ audience: repoC, capability: capability(0x6c) })),
    "assertion-retired-key-before-retirement.json": seal(assertionFor({
      capability: capability(0x6d),
      issuedAt: retiredIssuedAt,
      validFrom: retiredIssuedAt,
      validUntil: "2026-05-01T00:10:00.000Z",
    }), { key: issuerRetiredKey }),
    "issuer-keys.json": issuerKeys,
    "controller-status.json": controllerStatus,
    "controller-status.suspended.json": { ...controllerStatus, identityStatus: "suspended", updatedAt: "2026-05-15T00:00:00.000Z" },
    "status/valid.json": statusOf(id, "valid"),
    "status/superseded.json": statusOf(id, "superseded"),
    "status/revoked.json": statusOf(id, "revoked"),
    "status/expired.json": statusOf(id, "expired"),
    "status/other-assertion.json": statusOf(`${groupA}/assertions/${capability(0x6e)}`, "valid"),
    "groups/hidden.json": descriptor("hidden"),
    "groups/private.json": descriptor("private", { displayName: "Field survey team" }),
    "groups/public.json": descriptor("public", { displayName: "Open methods circle" }),
    "invalid/group-with-members.json": { ...descriptor("private"), members: [member] },
    "invalid/group-model-group-id.json": { ...descriptor("hidden"), id: `${repoA}/g/01JMF0000000000000000000H1` },
    "invalid/group-bidi-name.json": descriptor("private", { displayName: "Team\u202e" }),
    "invalid/digest-mismatch.json": { ...assertion, assertion: { ...assertion.assertion, role: "manager" } },
    "invalid/issuer-mismatch.json": { ...assertion, signature: { ...assertion.signature, issuer: repoC } },
    "invalid/issuer-not-group-origin.json": seal(assertionFor({ issuer: repoC })),
    "invalid/lifetime-too-long.json": seal(assertionFor({ validUntil: "2026-06-01T12:15:00.001Z" })),
    "invalid/short-capability.json": seal(assertionFor({ capability: "01JMG0000000000000000000K1" })),
    "invalid/unknown-key.json": seal(assertionFor(), { key: strangerKey }),
    "invalid/retired-key.json": seal(assertionFor(), { key: issuerRetiredKey }),
    "invalid/cross-type-signature.json": seal(assertionFor(), {
      input: accessSigningInput("FieldCellAccessPolicy", jcsDigest(assertionFor()), repoA, issuerKey.keyId, ACCESS_V2_PROFILE),
    }),
  };
  for (const [path, value] of Object.entries(files)) write(path, value);

  const now = "2026-06-01T12:05:00.000Z";
  const trustedGroupRepositories = [repoA];
  const trustedIdentityBases = [host, otherHost];
  const assertionCase = (name, path, expect, overrides = {}) => ({
    name,
    assertion: path,
    audience: repoB,
    subject: member,
    now,
    trustedGroupRepositories,
    trustedIdentityBases,
    issuerKeys: "issuer-keys.json",
    controllerStatus: "controller-status.json",
    assertionStatus: null,
    requireStatus: false,
    ...overrides,
    expect,
  });
  const open = (assertionStatus) => ({ requireStatus: true, assertionStatus });
  const valid = { valid: true };
  const invalid = (reason) => ({ valid: false, reason });
  const documentCase = (name, kind, document, ok) => ({ name, kind, document, expect: { valid: ok } });

  write("vectors.json", {
    profile: GROUPS_PROFILE,
    description: "Deterministic groups v1 conformance vectors. Test-only Ed25519 seeds: repository A assertion issuer = 32 bytes of 0x31, its retired key = 0x32, unrelated key = 0x24. Repository B (https://repo.example.org) is the relying audience.",
    identities: { controller: owner, delegate, member, stranger },
    repositories: { issuer: repoA, audience: repoB, other: repoC },
    groups: [groupA, groupB],
    assertion: "assertion.json",
    assertionDigest: assertion.assertionDigest,
    signingInput: canonicalize(assertionSigningInput(assertion.assertionDigest, repoA, issuerKey.keyId)),
    keyIds: { issuer: issuerKey.keyId, issuerRetired: issuerRetiredKey.keyId },
    documentCases: [
      documentCase("hidden-group", "group", "groups/hidden.json", true),
      documentCase("private-group", "group", "groups/private.json", true),
      documentCase("public-group", "group", "groups/public.json", true),
      documentCase("descriptor-never-carries-members", "group", "invalid/group-with-members.json", false),
      documentCase("model-group-id-is-not-a-group", "group", "invalid/group-model-group-id.json", false),
      documentCase("bidi-display-name", "group", "invalid/group-bidi-name.json", false),
      documentCase("issuer-keys", "issuerKeys", "issuer-keys.json", true),
      documentCase("status-valid", "status", "status/valid.json", true),
      documentCase("status-revoked", "status", "status/revoked.json", true),
    ],
    cases: [
      assertionCase("valid-for-search", "assertion.json", valid),
      assertionCase("valid-at-issue-time", "assertion.json", valid, { now: "2026-06-01T12:00:00.000Z" }),
      assertionCase("valid-on-open", "assertion.json", valid, open("status/valid.json")),
      assertionCase("cached-search-after-removal", "assertion.json", valid, { assertionStatus: "status/revoked.json" }),
      assertionCase("open-after-removal", "assertion.json", invalid("ASSERTION_REVOKED"), open("status/revoked.json")),
      assertionCase("open-after-role-change", "assertion.json", invalid("ASSERTION_SUPERSEDED"), open("status/superseded.json")),
      assertionCase("open-with-unknown-status", "assertion.json", invalid("ASSERTION_EXPIRED"), open("status/expired.json")),
      assertionCase("open-status-unavailable", "assertion.json", invalid("STATUS_UNAVAILABLE"), open(null)),
      assertionCase("open-status-for-other-assertion", "assertion.json", invalid("STATUS_UNAVAILABLE"), open("status/other-assertion.json")),
      assertionCase("replay-at-other-repository", "assertion.json", invalid("AUDIENCE_MISMATCH"), { audience: repoC }),
      assertionCase("issued-for-other-repository", "assertion-for-repo-c.json", invalid("AUDIENCE_MISMATCH")),
      assertionCase("issued-for-other-repository-at-that-repository", "assertion-for-repo-c.json", valid, { audience: repoC }),
      assertionCase("presented-by-other-subject", "assertion.json", invalid("MEMBER_MISMATCH"), { subject: stranger }),
      assertionCase("expired-at-valid-until", "assertion.json", invalid("ASSERTION_EXPIRED"), { now: "2026-06-01T12:15:00.000Z" }),
      assertionCase("before-valid-from", "assertion.json", invalid("ASSERTION_NOT_YET_VALID"), { now: "2026-06-01T11:59:59.999Z" }),
      assertionCase("assertion-digest-mismatch", "invalid/digest-mismatch.json", invalid("ASSERTION_DIGEST_MISMATCH")),
      assertionCase("issuer-mismatch", "invalid/issuer-mismatch.json", invalid("ISSUER_MISMATCH")),
      assertionCase("issuer-not-trusted", "assertion.json", invalid("ISSUER_UNTRUSTED"), { trustedGroupRepositories: [repoC] }),
      assertionCase("issuer-not-group-origin", "invalid/issuer-not-group-origin.json", invalid("INVALID_ASSERTION")),
      assertionCase("lifetime-too-long", "invalid/lifetime-too-long.json", invalid("INVALID_ASSERTION")),
      assertionCase("capability-too-short", "invalid/short-capability.json", invalid("INVALID_ASSERTION")),
      assertionCase("key-unknown", "invalid/unknown-key.json", invalid("KEY_UNKNOWN")),
      assertionCase("key-retired-before-issue", "invalid/retired-key.json", invalid("KEY_NOT_ACTIVE")),
      assertionCase("key-retired-after-issue", "assertion-retired-key-before-retirement.json", valid, { now: "2026-05-01T00:05:00.000Z" }),
      assertionCase("cross-type-signature", "invalid/cross-type-signature.json", invalid("BAD_SIGNATURE")),
      assertionCase("controller-base-not-trusted", "assertion.json", invalid("CONTROLLER_UNTRUSTED"), { trustedIdentityBases: [otherHost] }),
      assertionCase("controller-suspended", "assertion.json", invalid("CONTROLLER_NOT_ACTIVE"), { controllerStatus: "controller-status.suspended.json" }),
      assertionCase("controller-status-missing", "assertion.json", invalid("CONTROLLER_NOT_ACTIVE"), { controllerStatus: null }),
    ],
  });
}

// ---------------------------------------------------------------------------------------------
// access v2

{
  const write = writer("access/v2/fixtures");
  const target = `${repoB}/g/01JMB0000000000000000000G1`;
  const keyEntry = (key, extra) => ({ keyId: key.keyId, jwk: { ...key.jwk, kid: key.keyId }, ...extra });
  const keys = {
    [owner]: { identityId: ownerId, keys: [keyEntry(ownerKey, { status: "active", activatedAt: activeSince })], updatedAt: activeSince },
    [delegate]: { identityId: delegateId, keys: [keyEntry(delegateKey, { status: "active", activatedAt: activeSince })], updatedAt: activeSince },
    [member]: { identityId: memberId, keys: [keyEntry(memberKey, { status: "active", activatedAt: activeSince })], updatedAt: activeSince },
    [stranger]: { identityId: strangerId, keys: [keyEntry(strangerKey, { status: "active", activatedAt: activeSince })], updatedAt: activeSince },
  };
  const keyFiles = {
    [owner]: "keys/owner.json",
    [delegate]: "keys/delegate.json",
    [member]: "keys/member.json",
    [stranger]: "keys/stranger.json",
  };
  for (const [identity, path] of Object.entries(keyFiles)) write(path, keys[identity]);

  const signerKeys = { [owner]: ownerKey, [delegate]: delegateKey, [member]: memberKey, [stranger]: strangerKey };
  const versionOf = { [ACCESS_PROFILE]: "1", [ACCESS_V2_PROFILE]: "2" };
  const envelope = (resource, { key = signerKeys[resource.issuer], profile = resource.profile, input } = {}) => {
    const resourceDigest = jcsDigest(resource);
    return {
      profile,
      type: "FieldCellAccessEnvelope",
      version: versionOf[profile],
      resource,
      resourceDigest,
      release: accessReleaseUri(resource.id, resourceDigest),
      signature: {
        signer: resource.issuer,
        keyId: key.keyId,
        signature: signObject(key, input ?? accessSigningInput(resource.type, resourceDigest, resource.issuer, key.keyId, resource.profile)),
      },
    };
  };
  const base = (profile, type, id, issuer, issuedAt) => ({
    profile, type, version: versionOf[profile], id, target, issuer, issuedAt,
  });
  const identity = (id) => ({ type: "identity", id });
  const group = (id) => ({ type: "group", id });
  const grant = (principal, permission) => ({ principal, permission });
  const policy = (profile, lineage, sequence, grants, { issuer = owner, issuedAt = "2026-02-01T00:00:00.000Z" } = {}) => ({
    ...base(profile, "FieldCellAccessPolicy", `${target}/policies/${lineage}`, issuer, issuedAt),
    sequence,
    grants,
  });
  const v1 = ACCESS_PROFILE;
  const v2 = ACCESS_V2_PROFILE;

  const ownerPolicyV1 = envelope(policy(v1, "01JMD00000000000000000OWN1", 1, [grant(identity(member), "read")]));
  const ownerPolicyV2 = envelope(policy(v2, "01JMD00000000000000000OWN1", 2, [
    grant(identity(member), "contribute"),
    grant(group(groupA), "read"),
  ], { issuedAt: "2026-03-01T00:00:00.000Z" }));
  const visibility = envelope({
    ...base(v2, "FieldCellVisibilityPolicy", `${target}/visibility`, owner, "2026-02-01T00:00:00.000Z"),
    sequence: 1,
    visibility: "private",
  });
  const delegationV1 = envelope({
    ...base(v1, "FieldCellDelegation", `${target}/delegations/01JMD00000000000000000DEL1`, owner, "2026-01-15T00:00:00.000Z"),
    delegate,
    permission: "manage",
    validFrom: "2026-01-15T00:00:00.000Z",
    validUntil: "2027-01-01T00:00:00.000Z",
  });
  const delegateGroupPolicy = envelope(policy(v2, "01JMD00000000000000000DLG1", 1, [grant(group(groupB), "discover")], { issuer: delegate }));
  const revokeDelegationV2 = envelope({
    ...base(v2, "FieldCellRevocation", `${target}/revocations/01JMD00000000000000000REV1`, owner, "2026-05-01T00:00:00.000Z"),
    revokes: delegationV1.release,
  });
  const delegateGroupPublish = envelope(policy(v2, "01JMD00000000000000000DLG2", 1, [grant(group(groupB), "publish")], { issuer: delegate }));
  const v1GroupPolicy = envelope(policy(v1, "01JMD00000000000000000GRP1", 1, [grant(group(groupA), "read")]));
  const groupIdNotAg = envelope(policy(v2, "01JMD00000000000000000GRP2", 1, [grant(group(`${repoA}/groups/01JMF0000000000000000000H1`), "read")]));
  const unknownPrincipalType = envelope(policy(v2, "01JMD00000000000000000GRP3", 1, [grant({ type: "role", id: `${repoA}/roles/editor` }, "read")]));
  const crossVersionResource = policy(v2, "01JMD00000000000000000XVR1", 1, [grant(group(groupA), "manage")]);
  const crossVersionSignature = envelope(crossVersionResource, {
    input: accessSigningInput("FieldCellAccessPolicy", jcsDigest(crossVersionResource), owner, ownerKey.keyId, v1),
  });
  const profileMismatch = envelope(policy(v2, "01JMD00000000000000000PMM1", 1, [grant(group(groupA), "read")]), { profile: v1 });

  const files = {
    "envelopes/owner-policy-v1.json": ownerPolicyV1,
    "envelopes/owner-policy-v2.json": ownerPolicyV2,
    "envelopes/visibility-private.json": visibility,
    "envelopes/delegation-v1.json": delegationV1,
    "envelopes/delegate-group-policy.json": delegateGroupPolicy,
    "envelopes/revoke-delegation-v2.json": revokeDelegationV2,
    "invalid/delegate-grants-group-publish.json": delegateGroupPublish,
    "invalid/v1-group-principal.json": v1GroupPolicy,
    "invalid/group-id-not-access-group.json": groupIdNotAg,
    "invalid/unknown-principal-type.json": unknownPrincipalType,
    "invalid/cross-version-signature.json": crossVersionSignature,
    "invalid/profile-mismatch.json": profileMismatch,
  };
  for (const [path, value] of Object.entries(files)) write(path, value);

  const envelopeCase = (name, path, expect, extra = {}) => ({ name, envelope: path, ...extra, expect });
  const valid = (path) => ({ valid: true, release: files[path].release });
  const allow = (reason) => ({ allow: true, reason });
  const deny = { allow: false, reason: "NO_GRANT" };
  const scenarioBase = { target, authority: owner, baseVisibility: "private" };

  write("vectors.json", {
    profile: ACCESS_V2_PROFILE,
    description: "Deterministic access v2 conformance vectors, including cross-version lineages with access v1 releases. Test-only Ed25519 seeds: owner = 32 bytes of 0x21, delegate = 0x22, member = 0x23, stranger = 0x24. Decision queries list the groups whose current membership the caller has already established (groups v1).",
    identities: { owner, delegate, member, stranger },
    groups: [groupA, groupB],
    identityKeys: keyFiles,
    signingInput: canonicalize(accessSigningInput("FieldCellAccessPolicy", ownerPolicyV2.resourceDigest, owner, ownerKey.keyId, v2)),
    envelopeCases: [
      envelopeCase("v2-group-policy", "envelopes/owner-policy-v2.json", valid("envelopes/owner-policy-v2.json")),
      envelopeCase("v2-delegate-group-policy", "envelopes/delegate-group-policy.json", valid("envelopes/delegate-group-policy.json")),
      envelopeCase("v1-policy-still-verifies", "envelopes/owner-policy-v1.json", valid("envelopes/owner-policy-v1.json")),
      envelopeCase("v1-group-principal", "invalid/v1-group-principal.json", { valid: false, reason: "PRINCIPAL_UNSUPPORTED" }),
      envelopeCase("group-id-not-access-group", "invalid/group-id-not-access-group.json", { valid: false, reason: "INVALID_RESOURCE" }),
      envelopeCase("unknown-principal-type", "invalid/unknown-principal-type.json", { valid: false, reason: "INVALID_RESOURCE" }),
      envelopeCase("cross-version-signature", "invalid/cross-version-signature.json", { valid: false, reason: "BAD_SIGNATURE" }),
      envelopeCase("profile-mismatch", "invalid/profile-mismatch.json", { valid: false, reason: "INVALID_RESOURCE" }),
      envelopeCase("v1-only-verifier-rejects-v2", "envelopes/owner-policy-v2.json", { valid: false, reason: "PROFILE_UNSUPPORTED" }, { profiles: [ACCESS_PROFILE] }),
    ],
    scenarios: [
      {
        name: "group-grants",
        ...scenarioBase,
        now: "2026-04-01T00:00:00.000Z",
        envelopes: [
          "envelopes/owner-policy-v1.json",
          "envelopes/owner-policy-v2.json",
          "envelopes/visibility-private.json",
          "envelopes/delegation-v1.json",
          "envelopes/delegate-group-policy.json",
          "invalid/delegate-grants-group-publish.json",
          "invalid/v1-group-principal.json",
          "invalid/cross-version-signature.json",
        ],
        expectOutcomes: {
          "envelopes/owner-policy-v1.json": "STALE_SEQUENCE",
          "envelopes/owner-policy-v2.json": "effective",
          "envelopes/visibility-private.json": "effective",
          "envelopes/delegation-v1.json": "effective",
          "envelopes/delegate-group-policy.json": "effective",
          "invalid/delegate-grants-group-publish.json": "DELEGATE_PERMISSION_EXCEEDED",
          "invalid/v1-group-principal.json": "PRINCIPAL_UNSUPPORTED",
          "invalid/cross-version-signature.json": "BAD_SIGNATURE",
        },
        expectVisibility: "private",
        decisions: [
          { principal: owner, permission: "publish", expect: allow("OWNER") },
          { principal: delegate, permission: "manage", expect: allow("DELEGATION") },
          { principal: member, permission: "contribute", expect: allow("GRANT") },
          { principal: member, permission: "contribute", groups: [groupA], expect: allow("GRANT") },
          { principal: stranger, permission: "read", groups: [groupA], expect: allow("GROUP_GRANT") },
          { principal: stranger, permission: "discover", groups: [groupA], expect: allow("GROUP_GRANT") },
          { principal: stranger, permission: "contribute", groups: [groupA], expect: deny },
          { principal: stranger, permission: "discover", groups: [groupB], expect: allow("GROUP_GRANT") },
          { principal: stranger, permission: "read", groups: [groupB], expect: deny },
          { principal: stranger, permission: "publish", groups: [groupA, groupB], expect: deny },
          { principal: stranger, permission: "read", groups: [], expect: deny },
          { principal: stranger, permission: "read", expect: deny },
          { principal: null, permission: "read", groups: [groupA], expect: deny },
        ],
      },
      {
        name: "v2-revokes-v1-delegation",
        ...scenarioBase,
        now: "2026-06-01T00:00:00.000Z",
        envelopes: [
          "envelopes/delegation-v1.json",
          "envelopes/delegate-group-policy.json",
          "envelopes/revoke-delegation-v2.json",
        ],
        expectOutcomes: {
          "envelopes/delegation-v1.json": "REVOKED",
          "envelopes/delegate-group-policy.json": "UNAUTHORIZED_ISSUER",
          "envelopes/revoke-delegation-v2.json": "effective",
        },
        expectVisibility: "private",
        decisions: [
          { principal: delegate, permission: "manage", expect: deny },
          { principal: stranger, permission: "discover", groups: [groupB], expect: deny },
        ],
      },
      {
        name: "v1-lineage-without-v2",
        ...scenarioBase,
        now: "2026-04-01T00:00:00.000Z",
        envelopes: ["envelopes/owner-policy-v1.json"],
        expectOutcomes: { "envelopes/owner-policy-v1.json": "effective" },
        expectVisibility: "private",
        decisions: [
          { principal: member, permission: "read", expect: allow("GRANT") },
          { principal: stranger, permission: "read", groups: [groupA], expect: deny },
        ],
      },
    ],
  });
}

console.log(`wrote ${root}/groups/v1/fixtures and ${root}/access/v2/fixtures`);
