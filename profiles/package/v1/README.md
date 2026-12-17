# FieldCell package profile v1

This profile makes a signed FieldCell release set portable and verifiable without network access.
The normative shapes are `package-manifest.schema.json` and `package-envelope.schema.json`.

## Canonical digests and signatures

`jcs-sha256-<digest>` means SHA-256 over the UTF-8 bytes of RFC 8785 JSON Canonicalization Scheme
(JCS) output, with the hash encoded as unpadded base64url. `manifestDigest` is computed from the
complete manifest after removing only the top-level `manifestDigest` member. The package envelope
signature is Ed25519 over JCS UTF-8 bytes of the complete envelope after removing only its top-level
`signature` member. Thus the signature binds `fcidpVersion`, `keyId`, `signer`, and every manifest
member, including `manifestDigest`.

`packageUri` is the package's globally unique identifier. It is included in the manifest digest and
signature, but it is not derived from `manifestDigest`; requiring both derivations would create a
self-reference. Publishers MUST keep a package URI immutable once used for a signed package.

## Offline layout

Locators are forward-slash relative paths from the directory containing `package-manifest.json`.
They MUST NOT be absolute and MUST NOT contain a `..` path segment. A portable directory contains:

```text
package-manifest.json
package-envelope.json
resources/<resource>.json
envelopes/<resource>.release-envelope.json
trust/<key>.public.jwk.json
```

The manifest is duplicated as the `package` member of `package-envelope.json`; the two values MUST
be JCS-identical. Each resource locator resolves to the exact JSON value whose JCS digest is
`contentDigest`. Each envelope locator resolves to a release-v2 envelope whose subject, release URI,
content digest, and embedded `fieldcell` agree with the resource entry. Vocabulary pins bind remote
schema or context semantics by URI and digest; offline verification does not dereference them.

Dependencies declare one of three resolutions. `bundled` has a local `locator`; `external` has a
network `uri`; `unresolved` has neither. Any resolution may carry optional `pins` for an expected
release URI and/or content digest. Pins constrain identity but do not make an external or unresolved
dependency available offline.

## Trust semantics

`trust.keys` is an explicit verification set, not an assertion that a key is generally trustworthy.
For each package signature, the verifier selects exactly one entry matching both `keyId` and
`signer`, loads its `publicKeyLocator`, and requires an Ed25519 public JWK. The fixture also uses that
key for its release envelope. A valid cryptographic signature proves control of the corresponding
private key; authorization of the signer, key revocation, timestamps, and policy remain decisions
of the relying party. No key discovery, URI dereference, or ambient trust store is required.

## Conformance fixture

`fixtures/minimal/` is deterministic. Its Ed25519 private seed is 32 bytes of `0x09`, matching the
release-v2 conformance vector, and is for tests only. Verify the complete offline package with:

```bash
node scripts/check-package.mjs profiles/package/v1/fixtures/minimal
```
