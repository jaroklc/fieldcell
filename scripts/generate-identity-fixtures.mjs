#!/usr/bin/env node
// Regenerates profiles/identity/v1/fixtures deterministically. Ed25519 signatures are
// deterministic, so rerunning this script must reproduce byte-identical files.
// Every private seed below is a public test value and MUST NOT be used outside tests.

import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalize, jcsDigest } from "./check-package.mjs";
import { IDENTITY_PROFILE, linkSigningInput, linkStatusUrl } from "./check-identity-profile.mjs";

const out = resolve(dirname(fileURLToPath(import.meta.url)), "../profiles/identity/v1/fixtures");

function keyFromSeed(byte) {
  const seed = Buffer.alloc(32, byte);
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const privateKey = createPrivateKey({ key: der, format: "der", type: "pkcs8" });
  const { x } = createPublicKey(privateKey).export({ format: "jwk" });
  const keyId = createHash("sha256").update(canonicalize({ crv: "Ed25519", kty: "OKP", x })).digest("hex");
  return { privateKey, keyId, jwk: { kty: "OKP", crv: "Ed25519", x } };
}

function signInput(key, role, claimDigest, signer) {
  const input = linkSigningInput(role, claimDigest, signer, key.keyId);
  return {
    signer,
    keyId: key.keyId,
    signature: sign(null, Buffer.from(canonicalize(input), "utf8"), key.privateKey).toString("base64url"),
  };
}

function write(path, value) {
  const file = join(out, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

const host = "https://keys.example.org";
const identityId = "01JFZ8K3M5N7P9Q1R3S5T7V9W1";
const identity = `${host}/${identityId}`;
const witness = `${host}/witness`;
const linkId = "01JKA2B4C6D8E0F2G4H6J8K0M2";

const keyA = keyFromSeed(0x09);
const keyB = keyFromSeed(0x0b);
const witnessKey = keyFromSeed(0x0a);
const oldWitnessKey = keyFromSeed(0x0c);

const claim = {
  profile: IDENTITY_PROFILE,
  type: "FieldCellAccountLinkClaim",
  claimVersion: "1",
  linkId,
  identity,
  witness,
  provider: "linkedin",
  providerIssuer: "https://www.linkedin.com/oauth",
  providerAudience: "86examplelinkedinclient",
  providerSubject: "782bbtaQ",
  issuedAt: "2026-02-01T12:00:00.000Z",
  statusUrl: linkStatusUrl(identity),
};

function attest(theClaim, { consentKey = keyA, consentSigner = theClaim.identity, witnessKeyToUse = witnessKey, digest } = {}) {
  const claimDigest = digest ?? jcsDigest(theClaim);
  return {
    profile: IDENTITY_PROFILE,
    type: "FieldCellAccountLinkAttestation",
    version: "1",
    claim: theClaim,
    claimDigest,
    signatures: {
      consent: signInput(consentKey, "consent", claimDigest, consentSigner),
      witness: signInput(witnessKeyToUse, "witness", claimDigest, theClaim.witness),
    },
  };
}

const claimDigest = jcsDigest(claim);
const attestation = attest(claim);

const identityKeyEntry = (key, extra) => ({ keyId: key.keyId, jwk: { ...key.jwk, kid: key.keyId }, ...extra });
const identityKeys = {
  identityId,
  keys: [
    identityKeyEntry(keyA, { status: "active", activatedAt: "2026-01-01T00:00:00.000Z" }),
    identityKeyEntry(keyB, { status: "active", activatedAt: "2026-03-01T00:00:00.000Z" }),
  ],
  updatedAt: "2026-03-01T00:00:00.000Z",
};
const rotatedIdentityKeys = {
  identityId,
  keys: [
    identityKeyEntry(keyA, { status: "revoked", activatedAt: "2026-01-01T00:00:00.000Z", revokedAt: "2026-04-01T00:00:00.000Z" }),
    identityKeyEntry(keyB, { status: "active", activatedAt: "2026-03-01T00:00:00.000Z" }),
  ],
  updatedAt: "2026-04-01T00:00:00.000Z",
};
const witnessKeys = {
  profile: IDENTITY_PROFILE,
  type: "FieldCellWitnessKeys",
  version: "1",
  witness,
  keys: [
    { keyId: witnessKey.keyId, jwk: witnessKey.jwk, status: "active", activatedAt: "2026-01-01T00:00:00.000Z" },
    {
      keyId: oldWitnessKey.keyId,
      jwk: oldWitnessKey.jwk,
      status: "retired",
      activatedAt: "2025-01-01T00:00:00.000Z",
      retiredAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  updatedAt: "2026-01-01T00:00:00.000Z",
};
const statusEntry = { linkId, claimDigest, status: "active", issuedAt: claim.issuedAt };
const linkStatus = {
  profile: IDENTITY_PROFILE,
  type: "FieldCellAccountLinkStatusList",
  version: "1",
  identity,
  links: [statusEntry],
  updatedAt: claim.issuedAt,
};
const revokedAt = "2026-05-01T00:00:00.000Z";
const revokedLinkStatus = {
  ...linkStatus,
  links: [{ ...statusEntry, status: "revoked", revokedAt, reason: "unlinked" }],
  updatedAt: revokedAt,
};
const mismatchedLinkStatus = {
  ...linkStatus,
  links: [{ ...statusEntry, claimDigest: jcsDigest({ ...claim, providerSubject: "someone-else" }) }],
};
const profile = {
  profile: IDENTITY_PROFILE,
  type: "FieldCellIdentityProfile",
  version: "1",
  id: identity,
  status: "active",
  label: "Mina Park",
  image: `${host}/${identityId}/avatar.png`,
  linkedAccounts: [
    {
      linkId,
      provider: claim.provider,
      providerIssuer: claim.providerIssuer,
      providerSubject: claim.providerSubject,
      status: "active",
      claimDigest,
      issuedAt: claim.issuedAt,
    },
  ],
  updatedAt: claim.issuedAt,
};

write("profile.json", profile);
write("identity-keys.json", identityKeys);
write("identity-keys.rotated.json", rotatedIdentityKeys);
write("witness-keys.json", witnessKeys);
write("link-attestation.json", attestation);
write("link-status.json", linkStatus);
write("link-status.revoked.json", revokedLinkStatus);
write("link-status.digest-mismatch.json", mismatchedLinkStatus);

write("invalid/claim-digest-mismatch.json", {
  ...attestation,
  claim: { ...claim, providerSubject: "attacker-subject" },
});
write("invalid/consent-over-other-digest.json", {
  ...attestation,
  signatures: {
    ...attestation.signatures,
    consent: attest({ ...claim, providerSubject: "attacker-subject" }).signatures.consent,
  },
});
write("invalid/witness-wrong-role.json", {
  ...attestation,
  signatures: {
    consent: attestation.signatures.consent,
    witness: signInput(witnessKey, "consent", claimDigest, witness),
  },
});
write("invalid/consent-key-not-active.json", attest(claim, { consentKey: keyB }));
write("invalid/consent-signer-mismatch.json", attest(claim, { consentSigner: `${host}/01JFZ8K3M5N7P9Q1R3S5T7V9W2` }));
write("invalid/witness-key-retired.json", attest(claim, { witnessKeyToUse: oldWitnessKey }));
write("invalid/status-url-mismatch.json", attest({ ...claim, statusUrl: "https://elsewhere.example.org/status.json" }));
write("invalid/profile-bidi-label.json", { ...profile, label: "Mina \u202EkraP" });
write("invalid/profile-unnormalized-label.json", { ...profile, label: "Jose\u0301" });

const linkCase = (name, attestationPath, expect, overrides = {}) => ({
  name,
  attestation: attestationPath,
  identityKeys: "identity-keys.json",
  witnessKeys: "witness-keys.json",
  statusList: "link-status.json",
  ...overrides,
  expect,
});

write("vectors.json", {
  profile: IDENTITY_PROFILE,
  description: "Deterministic identity-profile v1 conformance vectors. Test-only Ed25519 seeds: identity key A = 32 bytes of 0x09, identity key B = 0x0b, witness key = 0x0a, retired witness key = 0x0c.",
  identity,
  witness,
  attestation: "link-attestation.json",
  claimDigest,
  consentSigningInput: canonicalize(linkSigningInput("consent", claimDigest, identity, keyA.keyId)),
  witnessSigningInput: canonicalize(linkSigningInput("witness", claimDigest, witness, witnessKey.keyId)),
  keyIds: { identityKeyA: keyA.keyId, identityKeyB: keyB.keyId, witness: witnessKey.keyId, retiredWitness: oldWitnessKey.keyId },
  linkCases: [
    linkCase("valid-active", "link-attestation.json", { valid: true, linkStatus: "active" }),
    linkCase("valid-after-consent-key-rotation", "link-attestation.json", { valid: true, linkStatus: "active" }, {
      identityKeys: "identity-keys.rotated.json",
    }),
    linkCase("valid-but-revoked", "link-attestation.json", { valid: true, linkStatus: "revoked" }, {
      statusList: "link-status.revoked.json",
    }),
    linkCase("valid-without-status", "link-attestation.json", { valid: true, linkStatus: "unknown" }, {
      statusList: undefined,
    }),
    linkCase("status-entry-digest-mismatch", "link-attestation.json", { valid: true, linkStatus: "unknown" }, {
      statusList: "link-status.digest-mismatch.json",
    }),
    linkCase("claim-digest-mismatch", "invalid/claim-digest-mismatch.json", { valid: false, reason: "CLAIM_DIGEST_MISMATCH" }),
    linkCase("consent-over-other-digest", "invalid/consent-over-other-digest.json", { valid: false, reason: "BAD_CONSENT_SIGNATURE" }),
    linkCase("witness-signed-consent-role", "invalid/witness-wrong-role.json", { valid: false, reason: "BAD_WITNESS_SIGNATURE" }),
    linkCase("consent-key-not-active-at-issuance", "invalid/consent-key-not-active.json", { valid: false, reason: "CONSENT_KEY_NOT_ACTIVE" }),
    linkCase("consent-signer-mismatch", "invalid/consent-signer-mismatch.json", { valid: false, reason: "CONSENT_SIGNER_MISMATCH" }),
    linkCase("witness-key-retired-before-issuance", "invalid/witness-key-retired.json", { valid: false, reason: "WITNESS_KEY_NOT_ACTIVE" }),
    linkCase("status-url-mismatch", "invalid/status-url-mismatch.json", { valid: false, reason: "STATUS_URL_MISMATCH" }),
    linkCase("consent-key-unknown", "link-attestation.json", { valid: false, reason: "CONSENT_KEY_UNKNOWN" }, {
      identityKeys: "witness-keys.json",
    }),
  ],
  profileCases: [
    { name: "valid", profile: "profile.json", identity, expect: { valid: true } },
    {
      name: "resolved-for-other-identity",
      profile: "profile.json",
      identity: `${host}/01JFZ8K3M5N7P9Q1R3S5T7V9W2`,
      expect: { valid: false, reason: "PROFILE_ID_MISMATCH" },
    },
    { name: "bidi-override-label", profile: "invalid/profile-bidi-label.json", identity, expect: { valid: false, reason: "INVALID_LABEL" } },
    { name: "unnormalized-label", profile: "invalid/profile-unnormalized-label.json", identity, expect: { valid: false, reason: "INVALID_LABEL" } },
  ],
});
console.log(`wrote ${out}`);
