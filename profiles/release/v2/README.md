# FieldCell release envelope v2

This profile separates a stable FieldCell lineage identifier from an immutable release locator.

- Stable lineage: `https://repo.example/c/{ulid}` or `https://repo.example/g/{ulid}`
- Immutable release: `{lineage}/releases/jcs-sha256-{base64urlDigest}`
- Digest input: RFC 8785 canonical JSON bytes of `release.fieldcell`
- Signature input: RFC 8785 canonical JSON of the envelope with `signature` omitted

The signature binds `fcidpVersion`, `keyId`, `signer`, and the complete `release` object. The
`fieldcell.id` and `release.subject` MUST match. The release URI MUST be derived from the subject
and content digest. Published release URLs are immutable; the stable lineage URL may resolve the
latest authorized release.

Envelope v1 remains readable during migration, but new release-aware publishers should produce v2.
The fixture directory contains a fixed digest vector for independent implementations.
