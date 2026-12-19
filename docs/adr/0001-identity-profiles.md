# ADR 0001: FieldCell identity profiles and external-account links

- Status: Accepted for phase `fc-identity-profile`
- Normative profile: [`profiles/identity/v1`](../../profiles/identity/v1/README.md)
- Implementations: fcidp (publisher and witness), trx2026 (relying party)

## Context

A FieldCell identity is an HTTPS URI such as `https://keys.generaldecision.com/{identityId}`.
Release and package signatures already bind that URI to Ed25519 keys published at
`{identity}/keys.json`. People cannot recognize such URIs, so relying parties need a friendly label.
People also want to show that an identity is controlled by the owner of an external account, such
as a LinkedIn member. Both features must not weaken the identity model: a label must never become
an identifier, and an external-account claim must be verifiable without trusting the relying party.

## Decisions

### 1. Ownership

The identity platform that mints an identity URI (fcidp) is the sole publisher of that identity's
profile, link status list, and witness keys. Artifacts are published beside the existing identity
documents and resolve by appending a path to the canonical URI:

| Artifact | Location |
| --- | --- |
| Profile | `{identity}/profile.json` |
| Link attestation (immutable) | `{identity}/links/{linkId}.json` |
| Link status list | `{identity}/links/status.json` |
| Identity keys (existing) | `{identity}/keys.json` |
| Witness keys | `{witness}/keys.json` |

A profile is valid only for the URI it was fetched from: `profile.id` MUST equal the canonical
identity URI. The owner chooses the label and image. The platform chooses status and link entries.

### 2. Labels are presentation, never identity

Labels are unverified, non-unique, and mutable. Relying parties MUST show the canonical URI (or an
unambiguous abbreviation that expands to it) next to every label and MUST NOT compare, search,
authorize, or deduplicate by label. Labels are NFC, 1–64 code points, without control, bidirectional
override, or zero-width characters, which removes the easiest visual spoofing techniques.

Likewise an email address, provider display name, or profile URL is never an external identity. An
external account is identified only by the validated OIDC `iss` and `sub` pair. The ID token `aud`
is recorded because some providers, including LinkedIn, issue pairwise subjects that are stable only
for one client application.

### 3. Claim digest

A link claim is a small JSON object naming the FieldCell identity, provider, provider issuer,
audience, subject, witness, issue time, claim version, and status-list URL. Its digest is
`jcs-sha256-` followed by unpadded base64url SHA-256 over RFC 8785 (JCS) UTF-8 bytes of the claim.
This is the same digest construction used by release v2 and package v1, so every implementation
already has it.

### 4. Dual attestation over one digest

A link is valid only when two independent Ed25519 signatures cover the same claim digest:

1. **Consent**: the identity owner signs with an FC identity key. This proves the owner of the
   FieldCell identity agreed to the link. The platform cannot forge it.
2. **Witness**: fcidp signs with its witness key after verifying the consent signature, the
   provider's ID token, the session binding (state, plus nonce and PKCE where the provider supports
   them), and the uniqueness rule. This proves the
   provider authenticated that subject to the platform. The user cannot forge it.

Each signature covers JCS bytes of `{profile, role, claimDigest, signer, keyId}`. Including `role`
prevents a consent signature from being replayed as a witness signature, and including the profile
URI separates these signatures from release, package, and proof-of-possession signatures made by
the same keys.

The witness attests the issue time. A consent key is acceptable if it was active at `issuedAt`, so a
later key rotation does not invalidate history. The platform rejects finalization unless the key is
active at that moment. A witness key is acceptable if it was `active` or `retired` at `issuedAt`;
a `revoked` witness key invalidates every signature it made.

### 5. Provider-subject uniqueness

One provider account (`providerIssuer` + `providerSubject`) may be bound to at most one FieldCell
identity, permanently. The binding survives unlinking: the same identity may link the account
again, but any other identity is rejected with `PROVIDER_ACCOUNT_BOUND_ELSEWHERE`. A future transfer
protocol, signed by both identities and witnessed, is required before an account may move. This
prevents an attacker who briefly controls a provider account from silently re-homing its reputation.

### 6. Revocation without erasure

Unlinking changes the link's entry in the status list to `revoked` with `revokedAt`. The
attestation file is immutable and stays published so third parties can audit what was asserted and
when. Verifiers report two separate results: whether the attestation is cryptographically valid,
and whether the link is currently `active`, `revoked`, or `unknown` according to the status list
entry with the same `linkId` and `claimDigest`. Only valid and `active` links are shown as linked.

The platform keeps an append-only audit history (start, verified callback, rejection, finalization,
revocation). Audit entries contain no OAuth tokens, codes, verifiers, or provider payloads.

### 7. OAuth material

State, nonce, and PKCE verifier are random 256-bit values stored server-side with a short TTL and
consumed exactly once. A witness must send the nonce and reject a mismatching one. It may accept an
ID token without a nonce, or skip PKCE, only for a provider documented not to support them (LinkedIn
omits the nonce from ID tokens and does not advertise PKCE). The witness must then document the
residual code-injection risk. Owner consent before publication remains mandatory. The authorization code and provider access token are used only in memory
during the token exchange and are never stored, logged, or published. Only the validated `iss`,
`aud`, and `sub` leave the exchange. Provider display names, pictures, and email addresses are not
requested or retained.

## Consequences

- Any relying party can verify a link offline from five public documents, with no fcidp API call.
- Friendly labels are available everywhere an identity URI appears, without creating a second
  identifier space.
- Revoked or rotated state is public; deleting history is impossible by design.
- Witness key compromise is the main platform risk. Witness keys are separate from identity keys,
  published with explicit status, and can be revoked independently.
- Pairwise provider subjects mean a provider-side application change produces new subjects; the
  uniqueness rule cannot correlate subjects across provider applications.
- Not in scope: authorization policies, external FC authentication, transfer of linked accounts,
  verifiable-credential issuance, and private profiles.
