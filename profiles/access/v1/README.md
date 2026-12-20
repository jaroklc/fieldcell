# FieldCell access profile v1

Profile URI: `https://use.fieldcell.org/profiles/access/v1`

Portable, signed resources that decide who may discover, read, contribute to, manage, or publish a
FieldCell target, which is a cell or group lineage URI. Any repository can evaluate them the same
way from the signed resources and the signers' public keys.

| Schema | `type` | `id` |
| --- | --- | --- |
| `access-policy.schema.json` | `FieldCellAccessPolicy` | `{target}/policies/{segment}` |
| `visibility-policy.schema.json` | `FieldCellVisibilityPolicy` | `{target}/visibility` |
| `delegation.schema.json` | `FieldCellDelegation` | `{target}/delegations/{segment}` |
| `revocation.schema.json` | `FieldCellRevocation` | `{target}/revocations/{segment}` |
| `access-envelope.schema.json` | `FieldCellAccessEnvelope` | (wraps one of the above) |

`{segment}` matches `[A-Za-z0-9_-]{1,64}`; a ULID is recommended. Placing every resource under its
target means a resource can never be replayed against another target.

## Envelope and signature

```json
{ "profile": "https://use.fieldcell.org/profiles/access/v1", "type": "FieldCellAccessEnvelope", "version": "1",
  "resource": { … }, "resourceDigest": "jcs-sha256-…",
  "release": "{resource.id}/releases/{resourceDigest}",
  "signature": { "signer": "{resource.issuer}", "keyId": "…", "signature": "…" } }
```

The issuer signs the JCS UTF-8 bytes of
`{type: "FieldCellAccessSignatureInput", profile, resourceType, resourceDigest, signer, keyId}`.
Release URIs are immutable, following release v2.

Envelope verification applies these checks in order:

1. Shape, including the `id` layout above → `INVALID_RESOURCE`.
2. An access policy names a principal whose `type` is not `identity` → `PRINCIPAL_UNSUPPORTED`. The
   `group` principal type is reserved for the private-groups profile.
3. `resourceDigest` → `RESOURCE_DIGEST_MISMATCH`.
4. `release` → `RELEASE_URI_MISMATCH`.
5. `signature.signer` equals `resource.issuer` → `SIGNER_MISMATCH`.
6. The signer's `keys.json` contains `keyId` → `KEY_UNKNOWN`.
7. The key was active at `resource.issuedAt` → `KEY_NOT_ACTIVE`.
8. The signature verifies → `BAD_SIGNATURE`.

A later revocation of the signing key does not invalidate a release it signed while active. A
historical key-validity policy is deferred to a later profile.

## Authority

The **target authority** is the identity the authoritative repository records as the target's
controller, normally the identity that created it. Publishing a release, including by a principal
holding `publish`, never changes the authority. Only a future authority-migration profile can
change it. The authority implicitly holds every permission.

A **delegate** holds a delegation that the authority signed, that has not been revoked, and for
which `validFrom ≤ now < validUntil`. A delegate holds `manage` and may sign access and visibility
policies for the target. A delegate may not grant `publish`; such a release fails with
`DELEGATE_PERMISSION_EXCEEDED`. A delegate may not re-delegate.

A **revocation** takes effect once `issuedAt ≤ now`, and until then fails with `NOT_YET_EFFECTIVE`.
It must be signed by the authority, or by the issuer of every release it revokes
(`UNAUTHORIZED_ISSUER`). `revokes` names a delegation release URI or a policy lineage `id`.

## Evaluating one target

1. Verify every envelope. A release for another target fails with `TARGET_MISMATCH`.
2. Apply the effective revocations, then determine the current delegations. A delegation fails with
   `UNAUTHORIZED_ISSUER`, `REVOKED`, or `DELEGATION_NOT_CURRENT`.
3. For each access or visibility lineage, the head is the verified release with the highest
   `sequence`. Lower releases are `STALE_SEQUENCE`. Two different releases sharing the top sequence
   are both `SEQUENCE_CONFLICT`. A revoked lineage is `REVOKED`.
4. The head takes effect only if its issuer is the authority or a current delegate. Otherwise it is
   `UNAUTHORIZED_ISSUER`, and the lineage contributes nothing. There is no fallback to an earlier
   release, so an expired delegate's last change can never be rolled back to restore access.
5. The effective visibility is the head of `{target}/visibility`. Without one, the repository's
   base visibility applies.

## Decisions

Access is denied by default, and v1 grants are allow-only. For a principal (an identity URI or an
anonymous caller) and a permission, the first rule that applies decides:

| Reason | Rule |
| --- | --- |
| `OWNER` | The principal is the target authority. |
| `DELEGATION` | The principal is a current delegate and the permission is implied by `manage`. |
| `GRANT` | An effective access policy grants the principal a permission that implies the requested one. |
| `VISIBILITY` | `public` gives everyone `discover` and `read`. `unlisted` gives everyone `read` only, so the target is read by reference and absent from listings. |
| `NO_GRANT` | Deny. |

Implication: `discover` < `read` < `contribute` < `manage`, where each permission implies all lower
ones. `publish` implies `read` and `discover`, and is implied by nothing.

Policy resources are private to the enforcing repository by default. Only principals holding
`manage` on the target may read them, and they never appear in public harvest or listings.

## Conformance fixtures

`fixtures/` is generated deterministically by `scripts/generate-auth-policy-fixtures.mjs`.
Test-only Ed25519 seeds are 32 bytes of `0x21` (owner), `0x27` (an owner key activated after the
policies were issued), `0x22` (delegate), `0x23` (foreign grantee), and `0x24` (stranger).
`vectors.json` contains per-envelope cases and scenarios, each with the per-release outcome, the
effective visibility, and expected decisions.

```bash
node scripts/generate-auth-policy-fixtures.mjs   # must leave git status clean
node scripts/check-auth-policy.mjs profiles/access/v1/fixtures
```
