# FieldCell groups profile v1

Profile URI: `https://use.fieldcell.org/profiles/groups/v1`

Groups of FC identities that an [access v2](../../access/v2/README.md) policy can grant to, and
short-lived membership assertions that let another repository verify one member without learning
the rest of the roster.

| Schema | `type` | Served at |
| --- | --- | --- |
| `group.schema.json` | `FieldCellGroup` | the group ID, to callers the visibility allows |
| `membership-assertion.schema.json` | `FieldCellMembershipAssertion` | inside an envelope |
| `assertion-envelope.schema.json` | `FieldCellMembershipAssertionEnvelope` | issued to the member only |
| `assertion-status.schema.json` | `FieldCellMembershipAssertionStatus` | `{assertion id}/status` |
| `issuer-keys.schema.json` | `FieldCellGroupIssuerKeys` | `{repository}/.well-known/fieldcell/group-issuer-keys.json` |

## Groups

A group ID is `{repository}/ag/{segment}`, where `{repository}` is the canonical HTTPS origin of the
group's authoritative repository and `{segment}` matches `[A-Za-z0-9_-]{1,64}` (a ULID is
recommended). The `/ag/` path keeps access groups apart from model-group lineages (`/g/`).

The **controller** is the identity the authoritative repository records for the group, normally its
creator. It holds every group right, and only an authority-migration profile can change it. Roles
are `manager` (edits membership and visibility; cannot add or remove managers) and `member`.
Groups do not nest.

Memberships are private records at the authoritative repository. Each `(group, member)` pair has a
**membership revision** that starts at 1, increases on every change to that member (add, role change,
remove, re-add) and never resets. There is no group-wide revision.

| Visibility | Existence and display name | Roster |
| --- | --- | --- |
| `public` | Anyone | Anyone |
| `private` | Anyone who looks it up by ID; never listed publicly | Controller and managers; a member sees only their own entry |
| `hidden` (default) | Controller, managers and members; everyone else gets "not found" | Controller and managers; a member sees only their own entry |

The descriptor `FieldCellGroup` never carries members, member counts or revisions. Rosters, counts,
revisions and group-derived principal metadata never appear in a public artifact, listing, search
index, log line or error detail.

## Membership assertions

```json
{ "profile": "https://use.fieldcell.org/profiles/groups/v1", "type": "FieldCellMembershipAssertionEnvelope", "version": "1",
  "assertion": {
    "profile": "https://use.fieldcell.org/profiles/groups/v1", "type": "FieldCellMembershipAssertion", "version": "1",
    "id": "{group}/assertions/{capability}", "group": "…", "member": "…", "role": "member",
    "audience": "https://relying.example", "issuer": "{group origin}", "controller": "…",
    "issuedAt": "…", "validFrom": "…", "validUntil": "…", "membershipRevision": 3, "status": "{id}/status" },
  "assertionDigest": "jcs-sha256-…",
  "signature": { "issuer": "{group origin}", "keyId": "…", "signature": "…" } }
```

- `capability` is 128 bits of CSPRNG output (22 base64url characters). It makes the assertion ID,
  and so its status URL, unguessable.
- `issuer` MUST equal the origin of `group`. `audience` is the relying repository's canonical origin
  (its auth v1 audience).
- `issuedAt ≤ validFrom < validUntil`, and `validUntil − issuedAt` is at most 15 minutes.
- The issuer signs the JCS UTF-8 bytes of
  `{type: "FieldCellMembershipAssertionSignatureInput", profile, assertionDigest, issuer, keyId}` with
  a key from its issuer keys document. No other FieldCell signature verifies as an assertion, and the reverse.

The authoritative repository issues an assertion only to the authenticated member, about that member,
for the audience the member names. A non-member gets the same response as for a nonexistent group.
Repositories never query each other about membership, because such a query would let any repository
enumerate a roster by guessing identities.

### Issuer keys

`{repository}/.well-known/fieldcell/group-issuer-keys.json` lists Ed25519 keys with `keyId` equal to
the SHA-256 hex of JCS `{crv, kty, x}`, `status` `active` or `retired`, `activatedAt`, and
`retiredAt` for retired keys. A key verifies an assertion only if it was activated by `issuedAt` and,
if retired, retired after `issuedAt`. The document is served with `Cache-Control: max-age` of at most
60 seconds.

### Status

`GET {assertion id}/status` returns `FieldCellMembershipAssertionStatus` with `status`:

| `status` | Meaning |
| --- | --- |
| `valid` | The member still holds the asserted revision. |
| `superseded` | The member's revision has moved on, for example after a role change. |
| `revoked` | The member was removed, the group was deleted, or the controller is no longer active. |
| `expired` | The assertion has expired, or the ID is unknown or purged. Both are reported identically. |

The endpoint is unauthenticated and served with `Cache-Control: no-store`. The capability in the ID is
the access control. There is no lookup by group or member.

## Verification at the relying repository

Given the presenting caller's authenticated identity (`subject`), the relying repository applies
these checks in order:

1. Shape, lifetime, and the `id`/`status`/`issuer` layout → `INVALID_ASSERTION`.
2. `assertionDigest` → `ASSERTION_DIGEST_MISMATCH`.
3. `signature.issuer` equals `assertion.issuer` → `ISSUER_MISMATCH`.
4. The issuer is in the configured trusted group repository allowlist → `ISSUER_UNTRUSTED`.
5. `audience` equals the verifier's own origin → `AUDIENCE_MISMATCH`.
6. `member` equals `subject` → `MEMBER_MISMATCH`.
7. `validFrom ≤ now < validUntil` → `ASSERTION_NOT_YET_VALID` or `ASSERTION_EXPIRED`.
8. The issuer keys document lists `keyId`, derived from its JWK → `KEY_UNKNOWN`. The key was usable at
   `issuedAt` → `KEY_NOT_ACTIVE`.
9. The signature verifies → `BAD_SIGNATURE`.
10. The controller is under a trusted identity base → `CONTROLLER_UNTRUSTED`. Its `status.json` is
    `active` → `CONTROLLER_NOT_ACTIVE`.
11. Only when a live check is required: the status document names this assertion and is `valid`. If it
    is `superseded`, `revoked` or `expired`, the result is `ASSERTION_SUPERSEDED`, `ASSERTION_REVOKED`
    or `ASSERTION_EXPIRED`. A missing, unreachable or mismatched document is `STATUS_UNAVAILABLE`, and
    access is denied.

Issuer keys and controller status may be cached for at most 60 seconds. A verified assertion may be
cached until `validUntil` and used without a status check for `list` and `discover`. Every action at
`read` or above requires step 11 at request time, with no status cache. A removed member can
therefore still appear in cached search results until the assertion expires, but is denied when
opening content.

## Conformance fixtures

`fixtures/` is generated deterministically by `scripts/generate-private-groups-fixtures.mjs`. Test-only
Ed25519 seeds are 32 bytes of `0x31` (repository A's assertion issuer key), `0x32` (its retired key)
and `0x24` (an unrelated key). Repository A (`https://repo-a.example.org`) is authoritative for the
groups, and repository B (`https://repo.example.org`) is the relying audience. `vectors.json` lists
document shape cases and assertion verification cases, each with its inputs and the expected result.

```bash
node scripts/generate-private-groups-fixtures.mjs   # must leave git status clean
node scripts/check-private-groups.mjs profiles/groups/v1/fixtures
```
