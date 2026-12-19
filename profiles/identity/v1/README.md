# FieldCell identity profile v1

This profile gives a canonical FieldCell identity URI a friendly public profile and lets the identity
prove control of an external account, such as a LinkedIn member, with two signatures over one digest.
Design rationale is in [ADR 0001](../../../docs/adr/0001-identity-profiles.md).

Profile URI: `https://use.fieldcell.org/profiles/identity/v1`

| Schema | Document | Resolves at |
| --- | --- | --- |
| `identity-profile.schema.json` | `FieldCellIdentityProfile` | `{identity}/profile.json` |
| `account-link-claim.schema.json` | `FieldCellAccountLinkClaim` | embedded in an attestation |
| `account-link-attestation.schema.json` | `FieldCellAccountLinkAttestation` | `{identity}/links/{linkId}.json` |
| `account-link-status.schema.json` | `FieldCellAccountLinkStatusList` | `{identity}/links/status.json` |
| `witness-keys.schema.json` | `FieldCellWitnessKeys` | `{witness}/keys.json` |

`{identity}` is the canonical identity URI without a trailing slash. Identity keys resolve at
`{identity}/keys.json` in the existing fcidp shape: `keys[]` entries with `keyId`, Ed25519 `jwk`,
`status` (`pending`, `active`, or `revoked`), `activatedAt`, and `revokedAt`.

## Profiles and labels

A profile is valid only if `id` equals the identity URI it was resolved from. `label` and `image` are
optional and chosen by the owner. A label MUST be Unicode NFC, 1–64 code points, MUST NOT start or
end with whitespace, and MUST NOT contain C0/C1 controls, soft hyphen, Arabic letter mark, Mongolian
vowel separator, zero-width characters, bidirectional marks, overrides or isolates, or byte-order
marks. JSON Schema enforces everything except NFC.

Labels are not unique and not verified. A relying party MUST display the canonical identity URI, or
an abbreviation that reveals it on activation, wherever it displays a label. It MUST NOT use a label
to identify, compare, search, or authorize. It SHOULD hide the label when the profile is invalid or
its `status` is not `active`.

`linkedAccounts` summarizes the status list for display. Only the attestation and status list are
authoritative for link verification.

## Claim digest

`claimDigest` is `jcs-sha256-` plus the unpadded base64url SHA-256 of the RFC 8785 (JCS) UTF-8 bytes
of `claim`. This is the digest construction of release v2 and package v1.

The claim identifies the external account only by the validated OIDC `iss` (`providerIssuer`) and
`sub` (`providerSubject`); `providerAudience` records the validated `aud` because pairwise subjects
are scoped to one client. Email addresses, display names, and profile URLs are never subjects.
`statusUrl` MUST equal `{identity}/links/status.json`.

## Dual attestation

Each of `signatures.consent` and `signatures.witness` is `{signer, keyId, signature}`. The signature
is Ed25519 over the JCS UTF-8 bytes of:

```json
{
  "type": "FieldCellAccountLinkSignatureInput",
  "profile": "https://use.fieldcell.org/profiles/identity/v1",
  "role": "consent",
  "claimDigest": "jcs-sha256-…",
  "signer": "https://keys.example.org/01JFZ8K3M5N7P9Q1R3S5T7V9W1",
  "keyId": "6ad651eb…"
}
```

`role` is `consent` for the identity owner and `witness` for the identity platform. Both inputs carry
the same `claimDigest`. The witness signs only after it has verified the consent signature with a
key that is active at that moment.

## Verification

Given an attestation and the resolved identity keys, witness keys, and optional status list, a
verifier MUST perform these checks in order and report the first failure:

1. The attestation matches the schemas → otherwise `INVALID_ATTESTATION`.
2. JCS digest of `claim` equals `claimDigest` → `CLAIM_DIGEST_MISMATCH`.
3. `claim.statusUrl` equals `{claim.identity}/links/status.json` → `STATUS_URL_MISMATCH`.
4. `signatures.consent.signer` equals `claim.identity` → `CONSENT_SIGNER_MISMATCH`.
5. `signatures.witness.signer` equals `claim.witness` → `WITNESS_SIGNER_MISMATCH`.
6. The identity keys contain `signatures.consent.keyId` → `CONSENT_KEY_UNKNOWN`.
7. That key was active at `claim.issuedAt`: `activatedAt ≤ issuedAt`, and if revoked,
   `issuedAt < revokedAt`; pending keys never qualify → `CONSENT_KEY_NOT_ACTIVE`.
8. The consent signature verifies over the consent input → `BAD_CONSENT_SIGNATURE`.
9. The witness keys document names `claim.witness` and contains `signatures.witness.keyId` →
   `WITNESS_KEY_UNKNOWN`.
10. That key is `active` with `activatedAt ≤ issuedAt`, or `retired` with
    `activatedAt ≤ issuedAt < retiredAt`; `revoked` never qualifies → `WITNESS_KEY_NOT_ACTIVE`.
11. The witness signature verifies over the witness input → `BAD_WITNESS_SIGNATURE`.

A valid attestation has `linkStatus` equal to the status of the status-list entry with the same
`linkId` and `claimDigest` (`active` or `revoked`), or `unknown` if the list is missing, names another
identity, or has no matching entry. Relying parties show an account as linked only when the
attestation is valid and `linkStatus` is `active`. Revoked links remain historically valid: their
attestations stay published and status entries are never removed.

The witness vouches for `issuedAt`, so later rotation of the consent key does not invalidate a link.

## Uniqueness

An identity platform MUST NOT attest the same `providerIssuer` and `providerSubject` for more than
one identity, including after an unlink. Moving an account between identities requires a future
transfer profile.

## Conformance fixtures

`fixtures/` is generated deterministically by `scripts/generate-identity-fixtures.mjs`. Test-only
Ed25519 seeds are 32 bytes of `0x09` (identity key A, the release-v2 and package-v1 test key), `0x0b`
(identity key B), `0x0a` (witness), and `0x0c` (retired witness). `vectors.json` lists the expected
claim digest, both signing inputs, and the expected outcome of each link and profile case.

```bash
node scripts/generate-identity-fixtures.mjs   # must leave git status clean
node scripts/check-identity-profile.mjs profiles/identity/v1/fixtures
```
