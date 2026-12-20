# `fc-auth-policy` requirements

Status: accepted; open questions resolved with their defaults (section 8). Normative detail lives in
[ADR 0002](../adr/0002-auth-and-access-policy.md), [`profiles/auth/v1`](../../profiles/auth/v1/README.md)
and [`profiles/access/v1`](../../profiles/access/v1/README.md); where they differ from this document,
they win.
Phase: P4 "FC authentication and policy" of the FieldCell ecosystem implementation plan
Builds on: `milestone/fc-identity-profile` (fieldcell `e632bdc`, fcidp `67935eb`, trx2026 `911b14a`)

## 1. Goal

Let any FieldCell (FC) identity from a trusted identity provider authenticate to a repository without a
local Keycloak account, and make access to repository content governed by portable, signed policy
resources evaluated by one authorization function.

Done means: a foreign FC identity, holding only its FC identity key, signs in to trx2026 and opens a
model shared with it by an owner-signed access policy; unauthorized policy authors and stale
delegations have no effect; and every protected endpoint agrees with one set of shared decision
fixtures.

## 2. Decisions taken for this phase

| Topic | Decision |
| --- | --- |
| Groups | Policies grant to individual FC identities only. The grant principal schema reserves a `group` principal type, but groups, memberships and membership assertions are defined and enforced in `fc-private-groups`. A repository MUST reject a policy containing a `group` principal until that profile exists. |
| Client signing | The login challenge is signed in the trx2026 browser with the FC identity key the user exported from fcidp and imported into trx2026. The protocol itself is client-neutral; an fcidp-hosted "Sign in with FieldCell" flow is out of scope. |
| Policy authority | Every new policy created through trx2026 is signed by the owner's (or a manage delegate's) FC key. Existing grants remain repository-attested legacy grants until the owner re-signs them. |
| Legacy permission mapping | `read` → `read`, `write` → `contribute`, `admin` → `manage`. `publish` is never derived from a legacy grant. |
| Requirement location | This document; normative decisions move to ADR 0002 once accepted. |

## 3. Scope

### In scope

- FieldCell authentication profile v1: challenge, signature and repository access-token rules.
- FieldCell access profile v1: `AccessPolicy`, `VisibilityPolicy`, `Delegation` and `Revocation`
  schemas, signing rules, authority rules and permission semantics.
- Deterministic fixtures, generator and checker for both profiles, following the identity v1 pattern.
- fcidp: a normative, verifiable identity key and status resolution contract and a proof verifier helper.
- trx2026: FC proof login, one `authorize(principal, action, resource)` evaluator on every protected
  endpoint, a canonical policy store, a rebuildable `GrantsV2` projection, legacy-grant dual-read,
  and owner-signed sharing in the Share UI.

### Out of scope (later phases)

- Access groups, memberships, membership assertions and hidden-group visibility (`fc-private-groups`).
- Public search, Typesense and repository capability documents (`fc-search-typesense`).
- Cross-repository federated search and token fan-out (`fc-search-federation`).
- Historical key-validity and signed-time policy (`fc-interop-v1`).
- An fcidp-hosted sign-in or consent flow.
- Deny rules, conditional grants and re-delegation chains longer than one step.

## 4. Requirements

Requirement keywords follow RFC 2119. Identifiers are stable for test traceability.

### 4.1 Common cryptographic rules (fieldcell)

- **CR-1** Canonicalization, digests and signatures reuse identity v1: RFC 8785 JCS, digests
  `jcs-sha256-<base64url>`, Ed25519 signatures as 86-character base64url, and `keyId` equal to the
  SHA-256 hex of JCS `{crv, kty, x}`.
- **CR-2** Every signature in these profiles signs a domain-separated input object with a profile-specific
  `type`, the `profile` URI, the digest of the signed resource, `signer` and `keyId`. A signature from one
  type MUST NOT verify as another type, including release v2 envelopes and account-link signatures.
- **CR-3** Identity keys resolve from `{identity}/keys.json` and identity status from `{identity}/status.json`
  under a trusted identity base. A key qualifies only when its status is `active` and the identity status
  is `active`. Pending and revoked keys never qualify.

### 4.2 FieldCell authentication profile v1 (`profiles/auth/v1`)

- **AUTH-1** The repository audience is the repository's canonical HTTPS origin URI, configured per deployment.
- **AUTH-2** `POST /auth/fc/challenges` accepts `{identity}` (full identity URI) and returns `{challengeId, challenge}`.
  The challenge is `{type: "FieldCellAuthenticationChallenge", profile, audience, identity, nonce, issuedAt, expiresAt}`.
  `nonce` is at least 256 bits of CSPRNG output (base64url). Lifetime is at most 5 minutes.
- **AUTH-3** The client signs `{type: "FieldCellAuthenticationSignatureInput", profile, challengeDigest, signer, keyId}`
  where `challengeDigest` is the JCS digest of the challenge and `signer` equals `challenge.identity`.
- **AUTH-4** `POST /auth/fc/tokens` accepts `{proof}` (a `FieldCellAuthenticationProof`). The repository
  first consumes the stored challenge (`CHALLENGE_UNKNOWN` when missing, used, or different), then applies
  the auth v1 verification order with stable error codes: `INVALID_PROOF`, `CHALLENGE_DIGEST_MISMATCH`,
  `CHALLENGE_EXPIRED`, `AUDIENCE_MISMATCH`, `SIGNER_MISMATCH`, `IDENTITY_UNTRUSTED`, `IDENTITY_NOT_ACTIVE`,
  `KEY_UNKNOWN`, `KEY_NOT_ACTIVE`, `BAD_SIGNATURE`.
- **AUTH-5** Challenges are single-use: consumption is an atomic conditional delete, so concurrent
  replays yield exactly one token.
- **AUTH-6** The access token is a JWT signed with a repository-held asymmetric key and has `iss` and `aud`
  equal to the repository audience, `sub` equal to the identity URI, plus `fc_key_id`, `iat`, `exp`, `jti`
  and `fc_auth: "v1"`. Lifetime is at most 15 minutes. There are no refresh tokens; clients re-run the
  challenge. trx2026 signs with an AWS KMS `ECC_NIST_P256` key (ES256), so the private key never leaves KMS.
- **AUTH-7** A token is accepted only by the repository whose audience it names. Tokens from another
  repository, or Keycloak tokens presented as FC tokens, MUST be rejected.
- **AUTH-8** Identity resolution is restricted to a configured allowlist of trusted identity bases
  (`FC_TRUSTED_IDENTITY_BASES`), and fetches use HTTPS with a timeout and size limit (SSRF guard).
  Resolved key and status documents may be cached for at most 60 seconds.

### 4.3 FieldCell access profile v1 (`profiles/access/v1`)

Resources:

- **POL-1** `AccessPolicy`: `{type: "FieldCellAccessPolicy", profile, version, id, target, sequence, grants[], issuer, issuedAt}`.
  `target` is a cell or model-group lineage URI (`/c/{ulid}` or `/g/{ulid}`), and `id` is `{target}/policies/{ulid}`.
  Each grant is `{principal: {type: "identity", id}, permission}`. One release states the complete grant set
  of that policy lineage. trx2026 keeps one lineage per target per issuer.
- **POL-2** `VisibilityPolicy`: `{type: "FieldCellVisibilityPolicy", profile, version, id, target, sequence, visibility, issuer, issuedAt}`
  with `id` exactly `{target}/visibility` and `visibility` set to `private`, `unlisted` or `public`.
  Delegations and revocations use `{target}/delegations/{ulid}` and `{target}/revocations/{ulid}`.
- **POL-3** `Delegation`: grants `manage` authority over one target to one identity, with `validFrom` and
  `validUntil`. A delegate cannot re-delegate in v1.
- **POL-4** `Revocation`: names a prior `Delegation` release or a policy lineage and invalidates it from the
  revocation onward. It never rewrites or deletes signed history.
- **POL-5** Each resource is published as a signed envelope `{resource, signature: {signer, keyId, signature}}`,
  with an immutable release URI `{lineage}/releases/jcs-sha256-{digest}` following release v2.
- **POL-6** Within one lineage, only the highest-`sequence` release (the head) can take effect. Lower
  releases are `STALE_SEQUENCE`, and different releases tied at the top are `SEQUENCE_CONFLICT`. If the head
  is unauthorized, the lineage contributes nothing; there is no fallback to earlier releases.

Authority:

- **POL-7** The target authority is the controller identity URI the authoritative repository records for the
  target (the owner record in trx2026). Publishing never changes it; only a future migration profile can.
- **POL-8** `AccessPolicy`, `VisibilityPolicy` and `Delegation` are effective only if signed by the target
  authority, or by a delegate whose `Delegation` is valid, unrevoked and current at evaluation time.
  `Revocation` must be signed by the authority that signed the revoked resource, or by the target authority.
- **POL-9** A delegate may grant `discover`, `read`, `contribute` or `manage`, but not `publish`, and may not
  change ownership.
- **POL-10** A policy containing an unsupported principal type, including `group`, is rejected
  (`PRINCIPAL_UNSUPPORTED`).

Semantics:

- **POL-11** The default is deny, and v1 grants are allow-only. The target authority implicitly holds every permission.
- **POL-12** The ordered permissions are `discover` < `read` < `contribute` < `manage`, and a higher
  permission implies the lower ones. `publish` is independent, implies `read`, and is granted only explicitly.
- **POL-13** `public` visibility permits unauthenticated `discover` and `read`. `unlisted` permits `read` by
  direct reference, and the resource never appears in listings for principals without an explicit
  `discover` or higher grant. `private` grants nothing implicitly.
- **POL-14** Policy resources are private by default. They are visible only to principals holding `manage`
  on the target, and are never exposed in public harvest or listings.

### 4.4 fcidp: identity proof verification artifacts

- **IDP-1** Document `{identity}/keys.json` and `{identity}/status.json` normatively in fieldcell auth v1
  (shape, statuses and timestamps), matching what fcidp already publishes. Add schemas and fixtures.
- **IDP-2** Serve `keys.json` and `status.json` through CloudFront in dev and prod with
  `Cache-Control: max-age` of at most 60 seconds, so key or identity revocation reaches repositories within
  the token lifetime plus 60 seconds.
- **IDP-3** Add `verifyAuthenticationProof` to `@fcidp/crypto`, with conformance tests against the fieldcell
  auth v1 vectors, alongside the existing `verifyAccountLinkAttestation`.
- **IDP-4** Allow the existing key export to be used for import into a repository client before the user
  has a session there. Document this flow in fcidp `docs/`.

### 4.5 trx2026: authentication

- **TRX-AUTH-1** Keycloak authentication continues unchanged. FC proof login is a second path behind the
  `FC_AUTH_ENABLED` flag. The `Actor` records `authMethod: "keycloak" | "fc-proof"` and always carries the full
  identity URI.
- **TRX-AUTH-2** An FC-proof principal without a local `IdentityLinks` row is a valid actor. It has no implicit
  rights and gains access only through policies, visibility or legacy grants.
- **TRX-AUTH-3** The web app offers "Sign in with FieldCell identity" on the sign-in screen. It works with a
  key imported on the Signing page before any session exists, and never transmits the private key.
- **TRX-AUTH-4** Challenge and token endpoints are rate-limited per source IP and per identity.

### 4.6 trx2026: policy store, projection and evaluator

- **TRX-POL-1** `Policies` is the canonical store: an immutable S3 body and envelope plus a DynamoDB index
  keyed by policy lineage and release digest. Signed releases are never mutated.
- **TRX-POL-2** The projector verifies each accepted release against fieldcell access v1 and writes the
  rebuildable `GrantsV2` projection `(resourceId, principalUri) → permission, sourceReleaseUri, sourceDigest`.
  It also writes effective visibility.
- **TRX-POL-3** Releases that fail authority, delegation, revocation or sequence checks are stored with a
  rejection reason and have no effect.
- **TRX-POL-4** A rebuild command deletes `GrantsV2` and regenerates it deterministically from `Policies`
  plus legacy grants. The result is byte-identical to the incrementally maintained projection.
- **TRX-POL-5** One pure `authorize(principal, action, resource)` returns `{allow, permission, reasons, sources[]}`.
  It is the only authorization path for models, public documents, releases, mutations, images, package
  export, grants and policies, publish, and listing. The existing `ownerIdentityId`, `getGrant` and
  `PERMISSION_RANK` checks in `portal.ts` are routed through it.
- **TRX-POL-6** Action mapping:
  - `list` and `discover`: `discover`
  - `getModel`, `publicDocument`, `listReleases`, `listMutations`, `authorizeImage` and `exportPackage`: `read`
  - `saveModel` and `createImageUpload`: `contribute`
  - policy and grant management: `manage`
  - `publish`: `publish`
  - `deleteModel`: target authority only
- **TRX-POL-7** Feature flags: `POLICY_PROJECTION_ENABLED` turns on writing projections. With
  `POLICY_ENFORCE=shadow`, the evaluator runs alongside the legacy checks and logs divergences.
  `POLICY_ENFORCE=on` makes the evaluator authoritative.

### 4.7 trx2026: legacy migration

- **MIG-1** Legacy `Grants` rows are dual-read, mapped per section 2, and reported by the evaluator with
  `source: "legacy-repository"`. They are not portable and are never exported as signed policy.
- **MIG-2** Legacy `granteeIdentityId` values resolve to identity URIs under the repository's home fcidp base.
  New grants require a full identity URI under a trusted base.
- **MIG-3** Re-signing folds an owner's legacy grants for a target into one owner-signed `AccessPolicy`. Once
  that policy is projected, the matching legacy rows are removed in the same idempotent operation.
- **MIG-4** Existing `visibility` values remain authoritative until a `VisibilityPolicy` exists for the target.
- **MIG-5** Rolling back by turning flags off restores pre-phase behavior without data loss.

### 4.8 trx2026: user interface

- **UI-1** The Share page creates and updates owner-signed `AccessPolicy` releases using the imported key. If
  no key is imported, it explains how to import one and does not fall back to unsigned grants.
- **UI-2** Grantees are entered as identity URIs and shown with the existing `IdentityChip`. Legacy grants are
  labeled "Repository-attested (legacy)" and offer a re-sign action.
- **UI-3** Signed-in identity shows the auth method. Authorization failures show a specific reason without
  disclosing whether a private resource exists (`404` for undiscoverable resources, `403` only when
  `discover` is held).
- **UI-4** New UI meets the existing accessibility checks: keyboard operation, labels and focus management.

## 5. Security requirements

- **SEC-1** Never log tokens, signatures with their challenge context, private keys or policy grant lists
  in plaintext audit events. Audit events record principal URI, action, resource, decision and source
  release digests.
- **SEC-2** Negative tests cover replay, cross-audience token use, expired challenge, revoked key, deactivated
  identity, untrusted identity base, unauthorized policy author, revoked or expired delegation, stale
  sequence, unsupported principal type and cross-type signature reuse.
- **SEC-3** Unauthenticated callers cannot distinguish a private resource from a nonexistent one.
- **SEC-4** Update the threat model with token theft, the key revocation window, policy downgrade (sequence
  rollback) and identity-base spoofing.

## 6. Deliverables and commits

| Repository | Deliverable | Commit |
| --- | --- | --- |
| fieldcell | `profiles/auth/v1` and `profiles/access/v1`: README, schemas, fixtures, `vectors.json`, decision fixtures, generator and checker scripts; ADR 0002 | `feat(fc-auth-policy): define authentication and access policy profiles` |
| fcidp | Key and status contract, cache headers, `verifyAuthenticationProof`, docs | `feat(fc-auth-policy): expose identity proof verification artifacts` |
| trx2026 | Vendored profiles, FC login, evaluator, policy store and projection, migration, Share UI | `feat(fc-auth-policy): enforce signed FieldCell access policies` |

The generator scripts are deterministic and leave `git status` clean. trx2026 and fcidp vendor the fixtures
byte-for-byte from fieldcell.

## 7. Definition of done

1. A foreign FC identity, with no Keycloak account in the trx2026 realm, signs in with FC proof and opens a model
   it holds a direct owner-signed grant to. It is denied on a model it has no grant to.
2. Policies from unauthorized authors, policies at a stale sequence, and policies from revoked or expired
   delegations have no effect.
3. Every protected endpoint passes the shared fieldcell decision fixtures, and shadow mode shows zero
   unexplained divergences on dev data before `POLICY_ENFORCE=on`.
4. Deleting and rebuilding `GrantsV2` yields an identical projection.
5. Legacy grants keep working, and re-signing migrates them without an access gap.
6. Deployed and verified on dev. Production deployment and publication to `use.fieldcell.org` only with
   explicit approval.

## 8. Resolved questions

1. **Foreign principal capabilities.** FC-proof principals without a local link cannot create models. They
   only access shared content in v1.
2. **Trusted identity bases.** Allowlist only.
3. **Key revocation and existing policies.** Revoking a signer's key does not invalidate policies it signed
   while active. Historical validity is decided in `fc-interop-v1`.
4. **Visibility shape.** `VisibilityPolicy` stays a separate resource with one lineage per target.
5. **Token and challenge lifetimes.** 15 minutes and 5 minutes.
6. **Policy lineage granularity.** One policy lineage per target per issuer.
