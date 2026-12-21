# FieldCell authentication profile v1

Profile URI: `https://use.fieldcell.org/profiles/auth/v1`

This profile lets any FieldCell (FC) identity prove control of an active identity key to a
repository and receive a short-lived, audience-bound repository access token. It needs no account
at the repository and no call to the identity platform beyond fetching public documents.

| Schema | `type` | Purpose |
| --- | --- | --- |
| `challenge.schema.json` | `FieldCellAuthenticationChallenge` | Single-use challenge issued by a repository |
| `proof.schema.json` | `FieldCellAuthenticationProof` | Challenge plus the identity key signature |
| `identity-keys.schema.json` | (none) | `{identity}/keys.json` as published by fcidp |
| `identity-status.schema.json` | (none) | `{identity}/status.json` as published by fcidp |

Canonicalization, digests, and signatures follow identity v1: RFC 8785 (JCS), `jcs-sha256-` plus
unpadded base64url SHA-256, Ed25519 signatures as 86-character base64url, and `keyId` as the SHA-256
hex of JCS `{crv, kty, x}`.

## Flow

1. The client sends `POST /auth/fc/challenges` with `{identity}`. The repository returns
   `{challengeId, challenge}`. The `audience` is the repository's canonical HTTPS origin, `nonce`
   holds 256 random bits, and `expiresAt` is later than `issuedAt` by at most 300 seconds. The
   repository stores the challenge for single use.
2. The client builds a proof. `challengeDigest` is the JCS digest of the challenge, and the identity
   key signs the JCS UTF-8 bytes of

   ```json
   { "type": "FieldCellAuthenticationSignatureInput", "profile": "https://use.fieldcell.org/profiles/auth/v1",
     "challengeDigest": "jcs-sha256-…", "signer": "{identity}", "keyId": "…" }
   ```

   The `type` and `profile` members separate this signature from release, package, account-link,
   and access-policy signatures made with the same key.
3. The client sends `POST /auth/fc/tokens` with `{proof}`. The repository atomically consumes the
   stored challenge named by `proof.challenge.challengeId`. A missing or already consumed challenge,
   or one that is not byte-for-byte the stored challenge, fails with `CHALLENGE_UNKNOWN`. The
   repository then verifies the proof as below and issues a token.

## Verification

Given a proof, the expected audience, the current time, the trusted identity bases, and the
resolved `{identity}/keys.json` and `{identity}/status.json`, a verifier applies these checks in
order. The first failure is the result.

1. Proof and challenge match their schemas, and the challenge lifetime is at most 300 seconds → `INVALID_PROOF`.
2. `challengeDigest` equals the JCS digest of `challenge` → `CHALLENGE_DIGEST_MISMATCH`.
3. `issuedAt ≤ now < expiresAt` → `CHALLENGE_EXPIRED`.
4. `challenge.audience` equals the verifier's own audience → `AUDIENCE_MISMATCH`.
5. `signature.signer` equals `challenge.identity` → `SIGNER_MISMATCH`.
6. The identity is exactly `{base}/{identityId}` for a configured trusted base → `IDENTITY_UNTRUSTED`.
7. The status document names the same `identityId` and has `identityStatus` set to `active` → `IDENTITY_NOT_ACTIVE`.
8. The keys document names the same `identityId` and contains `signature.keyId` → `KEY_UNKNOWN`.
9. That key has `status` set to `active` with `activatedAt ≤ now`, and the status document does not
   list it with another status → `KEY_NOT_ACTIVE`.
10. The Ed25519 signature verifies over the signing input → `BAD_SIGNATURE`.

Verifiers MUST resolve identities only under an explicit allowlist of trusted identity bases, using
HTTPS with timeouts and size limits. Arbitrary identity hosts are never fetched. Key and status
documents may be cached for at most 60 seconds.

## Repository access token

The token format is repository-local, but these properties are normative:

- The repository signs it with a key it holds. The token is never derived from the identity key.
- `iss` and `aud` equal the repository audience, `sub` is the identity URI, and `fc_key_id` is the
  proving key.
- The lifetime is at most 15 minutes, and there is no refresh token. Clients repeat the challenge.
- A repository accepts only tokens whose `aud` is its own audience. It MUST NOT accept another
  repository's token or an identity-provider session token in place of an FC token.

Revoking a key or suspending an identity takes effect at the next token issue. The worst-case
window is the token lifetime plus the 60-second document cache.

## Conformance fixtures

`fixtures/` is generated deterministically by `scripts/generate-auth-policy-fixtures.mjs`.
Test-only Ed25519 seeds are 32 bytes of `0x23` (active grantee key), `0x25` (revoked), `0x26`
(pending), and `0x24` (a key the identity does not hold). The grantee identity is on a second
identity platform (`https://id.other.example`) to model a foreign identity. `vectors.json` lists
the challenge digest, the signing input, and the expected outcome of every case.

```bash
node scripts/generate-auth-policy-fixtures.mjs   # must leave git status clean
node scripts/check-auth-policy.mjs profiles/auth/v1/fixtures
```
