#!/usr/bin/env node
// Offline semantic and Ed25519 verification for FieldCell package-v1 fixtures.
// Uses only Node.js built-ins; JSON Schema remains the normative shape contract.

import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const DIGEST = /^jcs-sha256-[A-Za-z0-9_-]{43}$/;
const SIGNATURE = /^[A-Za-z0-9_-]{86}$/;
const PACKAGE_PROFILE = "https://use.fieldcell.org/profiles/package/v1";

export function canonicalize(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    if (typeof value === "string" && /[\uD800-\uDFFF]/u.test(value)) {
      for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code >= 0xd800 && code <= 0xdbff) {
          const next = value.charCodeAt(i + 1);
          if (next >= 0xdc00 && next <= 0xdfff) i += 1;
          else throw new Error("JCS input contains an unpaired high surrogate");
        } else if (code >= 0xdc00 && code <= 0xdfff) {
          throw new Error("JCS input contains an unpaired low surrogate");
        }
      }
    }
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("JCS input contains a non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`)
      .join(",")}}`;
  }
  throw new Error(`JCS cannot encode ${typeof value}`);
}

export function jcsDigest(value) {
  const hash = createHash("sha256").update(canonicalize(value), "utf8").digest("base64url");
  return `jcs-sha256-${hash}`;
}

function without(object, member) {
  const copy = { ...object };
  delete copy[member];
  return copy;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertUri(value, label) {
  assert(typeof value === "string", `${label} must be a URI string`);
  try {
    new URL(value);
  } catch {
    throw new Error(`${label} must be an absolute URI`);
  }
}

function assertDigest(value, label) {
  assert(typeof value === "string" && DIGEST.test(value), `${label} is not a JCS SHA-256 digest`);
}

function localPath(base, locator, label) {
  assert(typeof locator === "string" && locator.length > 0, `${label} must be a locator`);
  assert(!isAbsolute(locator), `${label} must be relative`);
  const segments = locator.split("/");
  assert(!segments.includes("..") && !segments.includes(""), `${label} has an unsafe path segment`);
  const path = resolve(base, ...segments);
  const rel = relative(realpathSync(base), realpathSync(path));
  assert(rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel), `${label} escapes package`);
  return path;
}

function verifyEd25519(envelope, publicJwk, label) {
  assert(SIGNATURE.test(envelope.signature), `${label} signature is not unpadded base64url`);
  assert(publicJwk.kty === "OKP" && publicJwk.crv === "Ed25519", `${label} key is not Ed25519`);
  const key = createPublicKey({ key: publicJwk, format: "jwk" });
  const valid = verify(
    null,
    Buffer.from(canonicalize(without(envelope, "signature")), "utf8"),
    key,
    Buffer.from(envelope.signature, "base64url")
  );
  assert(valid, `${label} Ed25519 signature is invalid`);
}

function checkManifestShape(manifest) {
  assert(manifest.profile === PACKAGE_PROFILE, "manifest profile must identify package v1");
  assert(manifest.version === "1", "manifest version must be 1");
  assert(manifest.type === "FieldCellPackage", "manifest type must be FieldCellPackage");
  assertUri(manifest.subject, "manifest subject");
  assertUri(manifest.packageUri, "manifest packageUri");
  assertDigest(manifest.manifestDigest, "manifestDigest");
  assert(!Number.isNaN(Date.parse(manifest.issuedAt)), "manifest issuedAt must be a date-time");
  assert(Array.isArray(manifest.vocabularies) && manifest.vocabularies.length > 0, "vocabularies must be nonempty");
  for (const [index, pin] of manifest.vocabularies.entries()) {
    assertUri(pin.uri, `vocabularies[${index}].uri`);
    assertDigest(pin.digest, `vocabularies[${index}].digest`);
  }
  assert(Array.isArray(manifest.roots) && manifest.roots.length > 0, "roots must be nonempty");
  assert(Array.isArray(manifest.resources) && manifest.resources.length > 0, "resources must be nonempty");
  assert(Array.isArray(manifest.dependencies), "dependencies must be an array");
  assertUri(manifest.provenance?.createdBy, "provenance.createdBy");
  assertUri(manifest.rights?.license, "rights.license");
  assert(Array.isArray(manifest.trust?.keys) && manifest.trust.keys.length > 0, "trust.keys must be nonempty");
  assert(
    jcsDigest(without(manifest, "manifestDigest")) === manifest.manifestDigest,
    "manifestDigest does not match JCS of the manifest with manifestDigest omitted"
  );

  const subjects = new Set();
  for (const [index, resource] of manifest.resources.entries()) {
    const label = `resources[${index}]`;
    assertUri(resource.subject, `${label}.subject`);
    assertUri(resource.releaseUri, `${label}.releaseUri`);
    assertDigest(resource.contentDigest, `${label}.contentDigest`);
    assert(typeof resource.locator === "string", `${label}.locator is required`);
    assert(typeof resource.envelopeLocator === "string", `${label}.envelopeLocator is required`);
    assert(!subjects.has(resource.subject), `duplicate resource subject ${resource.subject}`);
    subjects.add(resource.subject);
  }
  for (const root of manifest.roots) {
    assert(subjects.has(root), `root ${root} does not identify a bundled resource`);
  }
  for (const [index, dependency] of manifest.dependencies.entries()) {
    const label = `dependencies[${index}]`;
    assertUri(dependency.subject, `${label}.subject`);
    assert(["bundled", "external", "unresolved"].includes(dependency.resolution), `${label}.resolution is invalid`);
    if (dependency.resolution === "bundled") {
      assert(typeof dependency.locator === "string" && dependency.uri === undefined, `${label} bundled resolution needs only locator`);
    } else if (dependency.resolution === "external") {
      assertUri(dependency.uri, `${label}.uri`);
      assert(dependency.locator === undefined, `${label} external resolution cannot have locator`);
    } else {
      assert(dependency.locator === undefined && dependency.uri === undefined, `${label} unresolved resolution cannot locate content`);
    }
    if (dependency.pins?.releaseUri !== undefined) assertUri(dependency.pins.releaseUri, `${label}.pins.releaseUri`);
    if (dependency.pins?.contentDigest !== undefined) assertDigest(dependency.pins.contentDigest, `${label}.pins.contentDigest`);
  }
}

export function checkPackage(directory) {
  const base = realpathSync(directory);
  const manifest = readJson(join(base, "package-manifest.json"));
  const envelope = readJson(join(base, "package-envelope.json"));
  checkManifestShape(manifest);
  assert(envelope.fcidpVersion === "2", "package envelope fcidpVersion must be 2");
  assert(typeof envelope.keyId === "string" && envelope.keyId.length > 0, "package envelope keyId is required");
  assertUri(envelope.signer, "package envelope signer");
  assert(canonicalize(envelope.package) === canonicalize(manifest), "envelope package and package-manifest.json differ");

  const trustMatches = manifest.trust.keys.filter(
    (entry) => entry.keyId === envelope.keyId && entry.signer === envelope.signer
  );
  assert(trustMatches.length === 1, "package signature must match exactly one trust key");
  assert(trustMatches[0].algorithm === "Ed25519", "package trust key algorithm must be Ed25519");
  const packageKeyPath = localPath(base, trustMatches[0].publicKeyLocator, "trust publicKeyLocator");
  const packageJwk = readJson(packageKeyPath);
  verifyEd25519(envelope, packageJwk, "package envelope");

  for (const [index, resource] of manifest.resources.entries()) {
    const label = `resource ${index}`;
    const fieldcell = readJson(localPath(base, resource.locator, `${label} locator`));
    const releaseEnvelope = readJson(localPath(base, resource.envelopeLocator, `${label} envelopeLocator`));
    assert(fieldcell.id === resource.subject, `${label} FieldCell id does not match subject`);
    assert(jcsDigest(fieldcell) === resource.contentDigest, `${label} contentDigest does not match FieldCell`);
    assert(releaseEnvelope.fcidpVersion === "2", `${label} release envelope fcidpVersion must be 2`);
    assert(releaseEnvelope.release?.subject === resource.subject, `${label} release subject mismatch`);
    assert(releaseEnvelope.release?.releaseUri === resource.releaseUri, `${label} releaseUri mismatch`);
    assert(releaseEnvelope.release?.contentDigest === resource.contentDigest, `${label} release digest mismatch`);
    assert(canonicalize(releaseEnvelope.release?.fieldcell) === canonicalize(fieldcell), `${label} embedded FieldCell mismatch`);
    const releaseTrust = manifest.trust.keys.filter(
      (entry) => entry.keyId === releaseEnvelope.keyId && entry.signer === releaseEnvelope.signer
    );
    assert(releaseTrust.length === 1, `${label} release signature must match exactly one trust key`);
    assert(releaseTrust[0].algorithm === "Ed25519", `${label} trust key algorithm must be Ed25519`);
    const releaseJwk = readJson(localPath(base, releaseTrust[0].publicKeyLocator, `${label} trust key`));
    verifyEd25519(releaseEnvelope, releaseJwk, `${label} release envelope`);
  }
}

const invokedPath = process.argv[1] && resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  const directories = process.argv.slice(2);
  if (directories.length === 0) {
    console.error("usage: node scripts/check-package.mjs <package-directory>...");
    process.exit(2);
  }
  let failed = false;
  for (const directory of directories) {
    try {
      checkPackage(directory);
      console.log(`ok ${directory}`);
    } catch (error) {
      failed = true;
      console.error(`${directory}: ${error.message}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
