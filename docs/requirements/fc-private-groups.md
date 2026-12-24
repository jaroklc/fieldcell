# `fc-private-groups` requirements

Status: accepted; design questions resolved on 2026-12-24 (sections 2 and 8). Normative detail moves to
[ADR 0003](../adr/0003-private-groups-and-membership-assertions.md),
[`profiles/groups/v1`](../../profiles/groups/v1/README.md) and
[`profiles/access/v2`](../../profiles/access/v2/README.md); where they differ from this document, they win.
Phase: P5 "Private groups and assertions" of the FieldCell ecosystem implementation plan
Builds on: `milestone/fc-auth-policy` (fieldcell `5890667`, fcidp `287dc69`, trx2026 `4f5e284`). P4
Stage B (`POLICY_ENFORCE=on`) is deployed to trx2026 production, so every change here must leave
existing decisions unchanged while its feature flag is off.

## 1. Goal

Let an access policy grant a permission to a group of FC identities, with group-derived access
evaluated at any repository, without exposing a private or hidden group's roster to anyone outside
the group's authoritative repository.

Done means: an external repository verifies that one identity is a member of a hidden group from a
short-lived, audience-bound assertion without learning any other member; a removed member is denied
when opening content even if a cached search result still lists it; and an assertion replayed against
another repository audience fails.

## 2. Decisions taken for this phase

| Topic | Decision |
| --- | --- |
| Assertion signer and trust | The group's authoritative repository signs assertions with its own Ed25519 assertion key, held in KMS and published at a well-known URL. Trust is bound to the group URI's origin plus an allowlist of trusted group repositories. The assertion names the group controller, whose FC identity must be active under a trusted identity base. |
| Canonical memberships | Private repository records, changed only by the group controller or a `manager` through an authenticated session, with an audit trail and a per-member monotonic membership revision. They are not signed: the repository can mint assertions regardless, so signing memberships would not constrain it. |
| Control and roles | The creator is the group controller, recorded by the repository and implicitly holding every group right. Roles are `manager` (edits membership and visibility) and `member`. A group grant applies to every active member regardless of role. No nested groups in v1, so `GroupClosure` is a flat projection. |
| Lifetimes | An assertion is valid for at most 15 minutes. Search and listing may use a cached assertion until `validUntil`. Opening content always checks status live (no status cache). |
| Status privacy | Status is looked up by assertion ID only, where the ID contains a 128-bit random capability. The response carries only the assertion ID, a status and `checkedAt`. There is no lookup by group or member and no group-wide revision counter. |
| Cross-repository resolution | Client-presented. The member obtains an assertion from the authoritative repository for a named audience and presents it to that audience, which binds it to the member's FC token subject. A repository never queries another repository about arbitrary identities. Same-repository groups use canonical memberships and `GroupClosure` directly, without assertions. |
| Versioning | A new `profiles/access/v2` accepts `group` principals. Access v1 is unchanged and immutable: a v1 policy containing a `group` principal remains `PRINCIPAL_UNSUPPORTED`. New policies are created as v2. Groups, assertions, status and issuer keys are defined in a new `profiles/groups/v1`. |
| fcidp | fcidp hosts no group artifacts. It vendors groups v1 and adds assertion verification plus controller identity and status resolution to `@fcidp/crypto`. |
| `private` visibility | The group's existence and display name are discoverable. Only the controller and managers see the roster, and each member sees only their own membership. |

## 3. Scope

### In scope

- `profiles/groups/v1`: group descriptor, membership assertion and envelope, assertion signing input,
  issuer keys document, status document, verification order, fixtures, generator and checker.
- `profiles/access/v2`: the access v1 resource set with `group` principals enabled, plus v1/v2
  coexistence rules and fixtures.
- fcidp: vendored groups v1 fixtures, `verifyMembershipAssertion`, controller identity and status resolution, docs.
- trx2026: groups and memberships with `public`/`private`/`hidden` visibility (default `hidden`), an
  assertion issuer, a status endpoint, assertion presentation, the `GroupClosure` projection and its
  rebuild, group-aware `authorize`, access v2 policies in the Share UI, and a minimal group management UI.

### Out of scope (later phases)

- Public search, Typesense and the public index (`fc-search-typesense`). This phase defines the
  exclusion rules the index must follow (GRP-PRIV-4).
- Federated search fan-out and per-repository token acquisition (`fc-search-federation`).
- Nested groups, group-scoped role filters in grants (for example "managers only"), and deny rules.
- Authority migration for groups or targets, and historical key-validity policy (`fc-interop-v1`).
- Repository-to-repository membership queries of any kind.

## 4. Requirements

Requirement keywords follow RFC 2119. Identifiers are stable for test traceability. Cryptographic
rules CR-1 to CR-3 from `fc-auth-policy` apply unchanged.

### 4.1 Groups (`profiles/groups/v1`)

- **GRP-1** A group ID is `{repository}/ag/{segment}`, where `{repository}` is the authoritative
  repository's canonical HTTPS origin (its auth v1 audience) and `{segment}` matches `[A-Za-z0-9_-]{1,64}`.
  A ULID is recommended. The `/ag/` path keeps access groups distinct from model-group lineages (`/g/`).
- **GRP-2** The group controller is the identity URI the authoritative repository records for the
  group, normally its creator. Only a future authority-migration profile can change it.
- **GRP-3** Roles are `manager` and `member`. The controller implicitly holds every group right and is
  not required to hold a membership. Managers may add and remove members, change roles other than their
  own, and change visibility. Only the controller may add or remove managers or delete the group.
- **GRP-4** Visibility is `public`, `private` or `hidden`, with default `hidden`:

  | Visibility | Existence and display name | Roster |
  | --- | --- | --- |
  | `public` | Anyone | Anyone (paginated) |
  | `private` | Anyone who looks it up by ID; never listed publicly | Controller and managers; members see only their own entry |
  | `hidden` | Controller, managers and members only; everyone else gets "not found" | Controller and managers; members see only their own entry |

- **GRP-5** A group descriptor `{type: "FieldCellGroup", profile, version, id, controller, visibility, displayName?}`
  is the only group document a repository serves. It is served only to callers GRP-4 allows. It never
  contains members, member counts or membership revisions.
- **GRP-6** Each `(group, member)` has a membership revision: an integer, starting at 1, that increases
  on every change to that member (add, role change, remove, re-add) and never resets. There is no
  group-wide revision.

### 4.2 Membership assertions (`profiles/groups/v1`)

- **ASR-1** An assertion is
  `{type: "FieldCellMembershipAssertion", profile, version, id, group, member, role, audience, issuer, controller, issuedAt, validFrom, validUntil, membershipRevision, status}`, where:
  - `id` is `{group}/assertions/{capability}`, and `capability` is 128 bits of CSPRNG output (22 base64url characters).
  - `issuer` is the authoritative repository origin and MUST equal the origin of `group`.
  - `audience` is the relying repository's canonical origin.
  - `status` is the status URL `{id}/status`.
  - `validUntil − issuedAt` is at most 15 minutes, and `validFrom` is between `issuedAt` and `validUntil`.
- **ASR-2** The issuer signs the JCS UTF-8 bytes of
  `{type: "FieldCellMembershipAssertionSignatureInput", profile, assertionDigest, issuer, keyId}`.
  The assertion is carried in
  `{type: "FieldCellMembershipAssertionEnvelope", profile, version, assertion, assertionDigest, signature: {issuer, keyId, signature}}`.
  The signature MUST NOT verify as any auth v1, access v1/v2, release v2 or identity v1 signature, and the reverse.
- **ASR-3** The issuer keys document `{repository}/.well-known/fieldcell/group-issuer-keys.json` is
  `{type: "FieldCellGroupIssuerKeys", profile, issuer, keys: [{keyId, jwk: {kty: "OKP", crv: "Ed25519", x}, status, activatedAt, retiredAt?}]}`,
  with `keyId` derived as in CR-1 and `status` one of `active` or `retired`. It is served with
  `Cache-Control: max-age` of at most 60 seconds.
- **ASR-4** Verification applies these checks in order and returns the first failure:
  1. Shape, lifetime and the `id`/`status`/`issuer` layout → `INVALID_ASSERTION`.
  2. `assertionDigest` → `ASSERTION_DIGEST_MISMATCH`.
  3. `signature.issuer` equals `assertion.issuer` → `ISSUER_MISMATCH`.
  4. The issuer is in the verifier's trusted group repository allowlist → `ISSUER_UNTRUSTED`.
  5. `audience` equals the verifier's own audience → `AUDIENCE_MISMATCH`.
  6. `member` equals the authenticated subject → `MEMBER_MISMATCH`.
  7. `validFrom ≤ now < validUntil` → `ASSERTION_NOT_YET_VALID` or `ASSERTION_EXPIRED`.
  8. The issuer keys document contains `keyId` → `KEY_UNKNOWN`. The key was `active` at `issuedAt` → `KEY_NOT_ACTIVE`.
  9. The signature verifies → `BAD_SIGNATURE`.
  10. The controller is under a trusted identity base → `CONTROLLER_UNTRUSTED`. Its `status.json` is `active` → `CONTROLLER_NOT_ACTIVE`.
  11. When a live check is required (ASR-6), the status is `valid`. Otherwise `ASSERTION_REVOKED`,
      `ASSERTION_SUPERSEDED` or `ASSERTION_EXPIRED`. A fetch failure is `STATUS_UNAVAILABLE` and denies.
- **ASR-5** The status document is `{type: "FieldCellMembershipAssertionStatus", profile, assertion, status, checkedAt}`,
  with `status` one of `valid`, `superseded` (the member's revision has moved on), `revoked` (the member
  was removed, the group was deleted, or the controller is no longer active) or `expired`. An unknown or
  purged ID returns `expired`, identical to a genuinely expired assertion. It is served with
  `Cache-Control: no-store` and is not authenticated: the capability in the ID is the access control.
- **ASR-6** A relying repository MAY use a verified assertion without a status check, until
  `validUntil`, for `list` and `discover`. Every action at `read` or above MUST perform a live status
  check (ASR-4 step 11) at the time of the request.

### 4.3 Access profile v2 (`profiles/access/v2`)

- **AV2-1** Access v2 has the same resource types, identifier layout, envelope, signing input shape,
  verification order, authority and decision rules as access v1, with profile URI
  `https://use.fieldcell.org/profiles/access/v2`. Domain separation therefore covers v1 versus v2.
- **AV2-2** A v2 grant principal is `{type: "identity", id}` or `{type: "group", id}`, where a group `id`
  matches GRP-1. A v2 verifier accepts both types. Any other type, or a group `id` outside GRP-1,
  fails the shape check (`INVALID_RESOURCE`).
- **AV2-3** A group grant gives the permission to every identity holding a current, valid membership of
  any role in that group (GRP-3, ASR-6), and the decision reports reason `GROUP_GRANT` with the group ID.
  Delegate limits are unchanged: a delegate may not grant `publish` to anyone, including a group.
- **AV2-4** v1 and v2 releases share lineage IDs and sequence space. The head of a lineage is
  the highest-sequence verified release of either version, and v1 delegations and revocations remain
  effective for v2 releases (and the reverse). Ignoring a v2 head would fall back to an earlier v1
  release, which ADR 0002 forbids. So a repository that does not implement v2 MUST reject v2 releases
  at ingestion (`PROFILE_UNSUPPORTED`), and a repository that stores v2 releases MUST evaluate the
  target with a v2 verifier.
- **AV2-5** The v1 fixture `group-principal.json` stays `PRINCIPAL_UNSUPPORTED` under v1. The v2 fixtures
  include a v1 policy with a group principal (still `PRINCIPAL_UNSUPPORTED`), accepted v2 group grants
  using GRP-1 group IDs, cross-version lineage, delegation and revocation, and group-grant decision scenarios.

### 4.4 fcidp

- **IDP-G1** Vendor `profiles/groups/v1` fixtures byte-for-byte into `@fcidp/schemas`. fcidp evaluates no
  access policies, so, as with access v1, it does not vendor access v2.
- **IDP-G2** Add `verifyMembershipAssertion` to `@fcidp/crypto`, implementing ASR-4 with injected
  resolvers for issuer keys, controller status and assertion status, with conformance tests against
  the groups v1 vectors.
- **IDP-G3** Add controller identity and status resolution: given a controller URI, confirm it is under
  a trusted base (`identityUnderTrustedBase`) and that its `status.json` is `active`. This reuses the
  documents fcidp already serves; no new hosted artifacts or deployment changes.
- **IDP-G4** Document assertion verification and controller resolution in fcidp `docs/`.

### 4.5 trx2026: groups and memberships

- **TRX-GRP-1** Canonical stores:
  - `AccessGroups`: group ID → controller, visibility, display name, created and updated timestamps.
  - `AccessGroupMemberships`: `(groupId, memberUri)` → role, membership revision, active flag, updatedAt, updatedBy.
    (`Memberships` already holds model-group cell order in trx2026, hence the prefix.)
  - `GroupMembershipEvents`: an append-only audit trail.
  These live in both the Dynamo and Memory stores.
- **TRX-GRP-2** Endpoints: create a group, get its descriptor (GRP-4/5), update visibility or display
  name, add, remove and change members, list the roster (controller and managers; public groups for
  anyone), and `GET /me/groups` for the caller's own memberships. Hidden and private groups return
  `404` to callers without access (SEC-G3).
- **TRX-GRP-3** Membership writes are authorized by `authorize` against the group (GRP-3). They
  increment the member's revision and append an event in the same transaction.
- **TRX-GRP-4** `GroupClosure` is a rebuildable projection `(memberUri, groupId) → role, membershipRevision`,
  with a GSI by group for roster reads by managers. A rebuild command deletes it and regenerates it from
  `AccessGroupMemberships`, and the result is identical to the incrementally maintained projection. This
  follows `rebuild-grants-v2.ts`.

### 4.6 trx2026: assertion issuer and status

- **TRX-ASR-1** `POST /ag/{segment}/assertions` with `{audience}`, authenticated by Keycloak or an FC
  token, issues an assertion for the caller only, with the caller's current role and revision. A
  non-member gets the same `404` as for a nonexistent group. `audience` must be an HTTPS origin.
  The endpoint is rate-limited per identity and per source IP.
- **TRX-ASR-2** Issued assertions are recorded in `GroupAssertions` (assertion ID → group, member,
  revision, audience, validUntil), with a TTL shortly after `validUntil`, so the status endpoint can
  answer. Records never appear in listings.
- **TRX-ASR-3** `GET /ag/{segment}/assertions/{capability}/status` returns ASR-5 by comparing the
  record with the member's current canonical membership and the controller's identity status.
- **TRX-ASR-4** The assertion signing key is a KMS Ed25519 key (`FcGroupAssertionKey`). The issuer keys
  document (ASR-3) is served from the repository origin. Availability of KMS Ed25519 is confirmed in
  each deployment region before infra work. If it is unavailable, implementation stops and key custody
  returns to review; there is no software-key fallback.
- **TRX-ASR-5** Limits: at most 10,000 members per group, 100 group memberships per identity, and 100
  presented assertions per FC token subject. Exceeding a limit fails the write or presentation with a
  stable error code that does not reveal roster size to non-managers.

### 4.7 trx2026: relying-party enforcement

- **TRX-RP-1** `POST /auth/fc/assertions` accepts one or more assertion envelopes from an
  authenticated FC-token caller. It verifies them through ASR-4 step 10 and stores the valid ones in
  `PresentedAssertions` keyed by `(subject, groupId)` until `validUntil` (TTL). Verification failures
  return the ASR-4 code for that assertion only.
- **TRX-RP-2** Group-derived principals for an actor are the union of local memberships (canonical
  `AccessGroupMemberships` for `read` and above, `GroupClosure` for `list` and `discover`) and the actor's
  stored presented assertions. For `read` and above, each foreign assertion used gets a live status
  check (ASR-6). One failing group never fails other grant sources.
- **TRX-RP-3** `AccessControl.authorize` remains the single evaluator. It evaluates access v1 and v2
  releases, resolves group grants through TRX-RP-2, and reports `GROUP_GRANT` sources as group ID plus
  assertion ID or `local-membership`, never other members.
- **TRX-RP-4** Assertion keys and controller status documents are fetched through the existing
  `identity-fetch` guard (allowlist, no redirects, 256 KB cap, 3 s timeout, 60 s cache). Status
  documents use the same guard but are never cached.
- **TRX-RP-5** `GrantsV2` gains a principal type, so group rows are stored as `(resourceId, group:{groupId})`.
  Listing joins the actor's group-derived principals against these rows. The `GrantsV2` rebuild
  remains deterministic.
- **TRX-RP-6** Flags: `FC_GROUPS_ENABLED` (default `0` on every stage until dev verification) gates
  every group endpoint, v2 group-grant evaluation and the UI. `FC_TRUSTED_GROUP_REPOSITORIES` is the
  issuer allowlist, and the repository's own origin is always trusted. With `FC_GROUPS_ENABLED=0`, a
  group grant contributes nothing and all existing decisions are unchanged.

### 4.8 trx2026: user interface

- **UI-G1** A Groups page lets a user create groups (default `hidden`), change visibility with a plain
  explanation of each level, and manage members and managers by identity URI using `IdentityChip`.
- **UI-G2** The Share page signs new policies as access v2 and accepts a group principal by group URI.
  A group the user cannot see is shown only by its URI, with no inferred metadata.
- **UI-G3** When the web app signs in to a repository with FC proof, it requests assertions for the
  user's groups from their home repository and presents them (TRX-RP-1) without user action.
- **UI-G4** New UI meets the existing accessibility checks.

## 5. Privacy and security requirements

- **SEC-G1** Never place a roster, member list, member count or membership revision in a public
  artifact, listing, search index, log line, metric dimension or error detail. Audit events record the
  acting principal, action, group ID, decision and assertion ID only.
- **SEC-G2** A relying repository learns only facts about the presenting member: that they belong to
  the named group, their role and their revision. Tests assert that no endpoint at the issuer reveals
  another member to a non-manager.
- **SEC-G3** For `hidden` groups, callers without access cannot distinguish an existing group from a
  nonexistent one, including through assertion issuance, the status endpoint, response bodies and
  error codes.
- **SEC-G4** Policy listings shown to managers of a target may contain group IDs but never group
  metadata the caller cannot see under GRP-4.
- **SEC-G5** Negative tests cover: cross-audience replay, member mismatch (a stolen assertion with
  another subject's token), expired assertion, lifetime over 15 minutes, untrusted issuer, issuer and
  group origin mismatch, retired or unknown issuer key, inactive controller, removed member on open,
  superseded revision on open, status endpoint unavailable (deny), cross-type signature reuse, and a
  v1 policy with a group principal.
- **SEC-G6** Update the threat model with assertion theft within its lifetime, the cached-search
  window, issuer key compromise, and roster inference through the status endpoint, timing and listing joins.
  The threat model lives in trx2026 `docs/aws-architecture.md` (section 13.1).

## 6. Deliverables and commits

| Repository | Deliverable | Commit |
| --- | --- | --- |
| fieldcell | `profiles/groups/v1` and `profiles/access/v2`: README, schemas, fixtures, `vectors.json`, generator and checker scripts; ADR 0003 | `feat(fc-private-groups): define group membership assertion profile` |
| fcidp | Vendored groups v1 fixtures, `verifyMembershipAssertion`, controller identity and status resolution, docs | `feat(fc-private-groups): resolve controller identity and status` |
| trx2026 | Vendored profiles, groups and memberships, issuer and status, presentation, `GroupClosure`, group-aware evaluator, UI, infra | `feat(fc-private-groups): enforce private group assertions` |

Generators are deterministic and leave `git status` clean. Test-only Ed25519 seeds follow the
access v1 convention: `0x21` group controller and target owner, `0x22` delegate, `0x23` member, `0x24`
stranger (also the unrelated key), `0x31` repository assertion issuer A, and `0x32` issuer A's retired
key. trx2026 and fcidp vendor fixtures byte-for-byte.

## 7. Definition of done

1. A repository B verifies one member of a hidden group at repository A from a presented assertion and
   opens content granted to that group, and no B request or response contains another member of the group.
2. After removal, the member may still appear in B's search results until their cached assertion
   expires, but is denied on open because the status check fails.
3. An assertion issued for audience B fails with `AUDIENCE_MISMATCH` at repository C.
4. Deleting and rebuilding `GroupClosure` and `GrantsV2` yields identical projections.
5. With `FC_GROUPS_ENABLED=0`, all P4 decision fixtures and endpoint tests pass unchanged.
6. Deployed and verified on dev with the user's go-ahead. Production deployment and publication to
   `use.fieldcell.org` only with explicit approval.

## 8. Resolved questions

1. **v1/v2 lineage coexistence.** Shared lineage IDs and sequence space, with delegations and
   revocations effective across versions (AV2-4).
2. **Assertion key custody.** KMS Ed25519 only. If it is unavailable in a region, stop and review (TRX-ASR-4).
3. **Limits.** 10,000 members per group, 100 groups per identity, and 100 presented assertions per
   FC token subject (TRX-ASR-5).
