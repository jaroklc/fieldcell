# FieldCell release envelope v2

This profile separates a stable FieldCell lineage identifier from an immutable release locator.

- Stable lineage: `https://repo.example/c/{ulid}` or `https://repo.example/g/{ulid}`
- Immutable release: `{lineage}/releases/jcs-sha256-{base64urlDigest}`
- Digest input: RFC 8785 canonical JSON bytes of `release.fieldcell`
- Signature input: RFC 8785 canonical JSON of the envelope with `signature` omitted
- Release context: `https://use.fieldcell.org/v0.6/context.jsonld`
- Context digest input: RFC 8785 canonical JSON bytes of that immutable context document
- 0.6 context digest: `jcs-sha256-l6W5Kke19h7t0kjlbiOaYlR4qhkRkeodvF_ZDP-o2cY`

The signature binds `fcidpVersion`, `keyId`, `signer`, and the complete `release` object. The
`fieldcell.id` and `release.subject` MUST match. The release URI MUST be derived from the subject
and content digest. Published release URLs are immutable; the stable lineage URL may resolve the
latest authorized release.

Envelope v1 remains readable during migration, but new release-aware publishers should produce v2.
The fixture directory contains a fixed context digest, content digest, Ed25519 public key, and
signature vector for independent implementations. The private key is deliberately fixed to 32 bytes
of `0x09` for conformance testing only and MUST NOT be used outside tests.
