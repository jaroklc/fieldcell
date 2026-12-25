# FieldCell access profile v2

Profile URI: `https://use.fieldcell.org/profiles/access/v2`

Access v2 is [access v1](../v1/README.md) with one addition: an access policy may grant a permission to
a [groups v1](../../groups/v1/README.md) group. Everything else is unchanged: resource types,
identifier layout, envelope, verification order, authority, delegation, revocation, sequence rules,
the permission lattice and visibility. Read access v1 first; this document lists only the differences.

| Schema | `type` | `id` |
| --- | --- | --- |
| `access-policy.schema.json` | `FieldCellAccessPolicy` | `{target}/policies/{segment}` |
| `visibility-policy.schema.json` | `FieldCellVisibilityPolicy` | `{target}/visibility` |
| `delegation.schema.json` | `FieldCellDelegation` | `{target}/delegations/{segment}` |
| `revocation.schema.json` | `FieldCellRevocation` | `{target}/revocations/{segment}` |
| `access-envelope.schema.json` | `FieldCellAccessEnvelope` | (wraps one of the above) |

## Differences from v1

- `profile` is `https://use.fieldcell.org/profiles/access/v2` and `version` is `"2"` in every resource
  and envelope. The envelope and its resource MUST carry the same profile (`INVALID_RESOURCE`).
- The signing input is unchanged in shape, with the v2 profile URI:
  `{type: "FieldCellAccessSignatureInput", profile: "https://use.fieldcell.org/profiles/access/v2", resourceType, resourceDigest, signer, keyId}`.
  A v1 signature therefore never verifies as v2, and the reverse (`BAD_SIGNATURE`).
- A grant principal is `{type: "identity", id}` or `{type: "group", id}`, where a group `id` is
  `{repository origin}/ag/{segment}`. Any other type, or any other group ID shape, is `INVALID_RESOURCE`.
  Envelope check 2 of v1 (`PRINCIPAL_UNSUPPORTED`) still applies to v1 resources only.

## Coexistence with v1

v1 and v2 releases share lineage IDs and sequence numbers:

- The head of a lineage is its highest-sequence verified release of either version. An owner moves a
  lineage to v2 by signing the next sequence as v2.
- v1 delegations authorize v2 releases and the reverse, and a revocation of either version applies to
  releases of both.
- A v1 policy containing a `group` principal is still `PRINCIPAL_UNSUPPORTED`.

A repository that does not implement v2 MUST reject v2 releases at ingestion (`PROFILE_UNSUPPORTED`)
and never store them. A repository that stores a v2 release MUST evaluate the target with a v2
verifier. Ignoring a v2 head would fall back to an earlier v1 release, which v1 forbids.

## Group grants

A group grant gives its permission to every identity with a current, valid membership of any role in
the group. The decision table gains one row, between `GRANT` and `VISIBILITY`:

| Reason | Rule |
| --- | --- |
| `GROUP_GRANT` | An effective access policy grants a group, of which the caller has established current membership, a permission that implies the requested one. |

Establishing membership is outside the evaluator. A repository uses its own canonical memberships for
groups it is authoritative for. For other groups it uses presented groups v1 membership assertions,
with a live status check for every action at `read` or above. Anonymous callers have no group memberships.

Delegate limits are unchanged: a delegate may grant a group any permission except `publish`
(`DELEGATE_PERMISSION_EXCEEDED`).

Policy resources remain private to the enforcing repository and visible only to principals holding
`manage` on the target. A policy names group IDs, never members.

## Conformance fixtures

`fixtures/` is generated deterministically by `scripts/generate-private-groups-fixtures.mjs`. Test-only
Ed25519 seeds are 32 bytes of `0x21` (owner), `0x22` (delegate), `0x23` (member) and `0x24`
(stranger). `vectors.json` has the same structure as access v1, and a decision query may list the
`groups` whose membership the caller has already established. An envelope case may list the `profiles`
the verifier implements, to model a v1-only repository.

```bash
node scripts/generate-private-groups-fixtures.mjs   # must leave git status clean
node scripts/check-auth-policy.mjs profiles/access/v2/fixtures
```
