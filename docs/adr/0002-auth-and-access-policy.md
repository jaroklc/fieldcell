# ADR 0002: FieldCell authentication and portable access policy

- Status: Accepted for phase `fc-auth-policy`
- Normative profiles: [`profiles/auth/v1`](../../profiles/auth/v1/README.md), [`profiles/access/v1`](../../profiles/access/v1/README.md)
- Requirements: [`docs/requirements/fc-auth-policy.md`](../requirements/fc-auth-policy.md)
- Implementations: fcidp (identity key and status publisher, proof verifier), trx2026 (repository and enforcement)

## Context

A Keycloak session proves a user to one portal only. An identity URI alone is not a credential.
Repositories also keep permissions as local rows, so access cannot be audited or moved with the
content. FieldCell needs (1) a way for any FC identity to authenticate to any repository and (2)
permissions expressed as signed, portable resources that every repository evaluates identically.

## Decisions

### 1. Proof-of-possession authentication with repository tokens

A repository issues a single-use challenge bound to its canonical origin (the audience). The
identity signs the challenge digest with an active FC identity key, and the repository verifies it
against the public `{identity}/keys.json` and `{identity}/status.json`. The repository then issues
its own access token, valid for at most 15 minutes and bound to its audience. There is no refresh
token. Key revocation and identity suspension therefore reach every repository within one token
lifetime plus a 60-second document cache, without a revocation push protocol.

Identity documents are fetched only from an explicit allowlist of trusted identity bases. Allowing
open discovery would turn the verifier into an SSRF primitive and make trust implicit.

In v1, the client signs with an identity key the user exported from fcidp and imported into the
repository client. An fcidp-hosted sign-in flow can be added later without changing the profile.

### 2. Domain-separated signatures

Every signature in these profiles covers a small object with a profile-specific `type` and the
`profile` URI (`FieldCellAuthenticationSignatureInput`, `FieldCellAccessSignatureInput`). The
release v2 signing input has no such member. A signature made for one purpose can therefore never
verify as another, even though the same Ed25519 key signs releases, link consents, login challenges,
and policies. A fixture exercises each cross-type replay.

### 3. Access resources live under their target

Access policies, the visibility policy, delegations, and revocations have identifiers under the
target lineage URI, and every resource names its `target`. A signed resource cannot be replayed
against another target, and a repository can find all resources for a target by prefix.

### 4. Lineage, sequence, and no fallback

An access policy release states the complete grant set of its lineage. A higher `sequence`
supersedes lower ones, and the repository clock is not trusted for ordering. Each target has
exactly one visibility lineage (`{target}/visibility`), so visibility never conflicts.

If the head of a lineage is not authorized, for example because its delegate has expired or been
revoked, the lineage contributes nothing. The evaluator does not fall back to an earlier release,
because a fallback would let an expired delegation resurrect access a later release removed. The
authority restores a lineage by signing a higher sequence. Equal top sequences with different
content are a conflict, and both releases are ignored.

### 5. Permission lattice

`discover` < `read` < `contribute` < `manage`, and each implies the lower permissions. `publish` is
separate: it implies `read` and is granted only explicitly. Neither `manage` nor a legacy `admin`
grant implies it, and delegates cannot grant it, so only the authority decides who signs releases
of the target. Visibility `public` grants everyone `discover` and `read`. `unlisted` grants everyone
`read` only.

### 6. Authority and delegation

The target authority is the controller the authoritative repository records for the target. Tying
authority to the latest release signer was rejected, because anyone granted `publish` could then
take control by publishing. Authority changes only through a future migration profile. The
authority may delegate `manage` for a bounded interval. Delegation depth is one. Revocations are signed by the authority, or by the
issuer of everything they revoke, and never rewrite history.

### 7. Groups are reserved

The grant principal schema includes `group`, but v1 verifiers reject it with
`PRINCIPAL_UNSUPPORTED`. Groups, private rosters, and membership assertions follow in the
private-groups profile. Reserving the shape now keeps v1 policies forward-compatible without
granting anything a v1 repository cannot check.

### 8. Repositories keep legacy grants explicit

Grants that existed before this profile are not signed. A repository may continue to honor them,
but MUST report them as repository-attested legacy grants and MUST NOT export them as portable
policy. Owners convert them by signing an access policy.

## Consequences

- A foreign identity can use direct grants at any repository that trusts its identity base,
  without an account there.
- Every protected operation in a repository can use one evaluator and share the conformance
  scenarios.
- Revocation is bounded by token lifetime rather than immediate. A repository needing immediate
  revocation can shorten its token lifetime.
- Sharing requires the owner's key in the client. This is a usability cost, accepted so the
  repository can never forge a grant.
- Not in scope: groups and membership assertions, deny rules, re-delegation, historical
  key-validity policy, federated search, and an identity-platform-hosted sign-in flow.
