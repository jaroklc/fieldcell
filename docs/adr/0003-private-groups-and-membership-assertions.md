# ADR 0003: Private groups and membership assertions

- Status: Accepted for phase `fc-private-groups`
- Normative profiles: [`profiles/groups/v1`](../../profiles/groups/v1/README.md), [`profiles/access/v2`](../../profiles/access/v2/README.md)
- Requirements: [`docs/requirements/fc-private-groups.md`](../requirements/fc-private-groups.md)
- Implementations: trx2026 (group authority, assertion issuer, relying-party enforcement), fcidp
  (assertion verifier, controller identity and status resolution)

## Context

ADR 0002 reserved the `group` grant principal and rejected it everywhere. Sharing with teams
therefore means listing every identity in every policy. Group-derived access has to work across
repositories, but a group's roster is often confidential: a repository relying on a group should
learn that one person belongs to it, never who else does.

## Decisions

### 1. Groups live at an authoritative repository

A group is `{repository}/ag/{segment}`. The repository at that origin holds the canonical memberships
and records the group controller, just as it records the target authority for content (ADR 0002,
decision 6). The `/ag/` path keeps access groups apart from model-group lineages (`/g/`). Groups are
not hosted by identity providers.

### 2. Visibility defaults to hidden

A group is `public`, `private` or `hidden`, and new groups are `hidden`. Only `public` exposes a
roster. `private` exposes existence and display name. `hidden` exposes nothing to non-members and is
indistinguishable from a nonexistent group. Members always see their own membership. Defaulting to
the most private level means forgetting to configure a group can never leak it.

### 3. Memberships are private records, assertions are signed

Memberships are repository records, not signed resources. The repository issues assertions on its
own key anyway, so a signature on each membership would cost the controller a key operation per
change without constraining the repository. What leaves the repository is a signed, short-lived
assertion about exactly one member.

Each member has a revision that increases on every change to that member. There is no group-wide
revision, because a counter observable from outside would reveal how often a group changes.

### 4. Assertions are audience-bound, subject-bound and short-lived

An assertion names one group, one member, their role and revision, one audience repository, the
issuing repository and the controller, and is valid for at most 15 minutes, matching access tokens.
The relying repository accepts it only when the audience is its own origin and the member is the
subject of the caller's FC token. A replayed or stolen assertion is therefore useless at another
repository or for another identity.

The repository signs with an Ed25519 key published at a well-known URL on its origin. The signing
input is a domain-separated `FieldCellMembershipAssertionSignatureInput`, so no other FieldCell
signature can be replayed as an assertion, or the reverse. Trust comes from the group URI's origin
matching the issuer, the issuer being on the relying repository's allowlist, and the controller's FC
identity being active. The controller's own key is not used: it lives in a browser and cannot mint
assertions on demand.

### 5. The member presents assertions, and repositories never query each other

The member obtains an assertion from the authoritative repository for a named audience and presents
it there. Repositories never ask each other whether an identity is a member. A queryable membership
oracle would let any trusted repository enumerate a roster by guessing identities. With client
presentation, the issuer answers only the member, about the member.

### 6. Status by capability, rechecked on open

Each assertion ID ends in a 128-bit random capability, and its status URL is derived from it. The
status endpoint answers only `valid`, `superseded`, `revoked` or `expired`, and reports unknown IDs as
`expired`. It is unauthenticated, because the capability is known only to the member and the audience,
and it cannot be queried by group or member.

Search and listing may rely on an assertion until it expires. Any action at `read` or above checks
status live, and fails closed if status is unavailable. A removed member may therefore still see a
stale search hit for up to 15 minutes, but can never open it.

### 7. Access profile v2 carries group principals

Access v1 is published and immutable, and its fixtures require `PRINCIPAL_UNSUPPORTED` for groups.
Rather than reinterpret v1, access v2 repeats the v1 rules under a new profile URI and accepts
`group` principals. Because the profile URI is part of the signing input, v1 and v2 signatures cannot
be confused. Repositories keep verifying v1 releases, and new policies are signed as v2. Both
versions share lineage IDs and sequence numbers, so the head of a lineage is its highest-sequence
release of either version, and delegations and revocations apply across versions. An owner can
therefore move a lineage to v2 by signing the next sequence, without a migration step. A
repository that does not implement v2 must reject v2 releases rather than skip them, because
skipping a v2 head would fall back to an earlier v1 release. A group
grant applies to every current member of any role. Delegates still cannot grant `publish`.

### 8. GroupClosure is a projection

As with `GrantsV2`, canonical memberships are the source of truth, and `GroupClosure` (member → groups)
is a rebuildable projection used for listing. Groups do not nest in v1, so the closure is flat. Open
checks read canonical memberships, not the projection.

## Consequences

- An external repository can enforce group grants without learning rosters, and a group can be used
  across repositories as long as each trusts the issuer.
- Removing a member takes effect on open immediately, and in cached search within 15 minutes.
- Opening content granted through a foreign group costs one status request to the issuer, and fails
  closed when the issuer is unreachable.
- The authoritative repository is fully trusted for its groups: it can mint assertions for anyone.
  This is the same trust ADR 0002 places in the repository's record of target authority.
- Clients must fetch and present assertions. trx2026 does this automatically at FC sign-in.
- Not in scope: nested groups, role-filtered grants, repository-to-repository membership queries,
  group authority migration, and public or federated search.
