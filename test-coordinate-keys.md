# Coordinate Key Validation Tests

## Schema Change Summary

The `coordinates` object now enforces URI-based dimensions for global reusability.

**Valid coordinate keys:**
1. Known FieldCell terms: `criterion`, `alternative`, `role`, `timeClaimedTrue`, `author`
2. Absolute URIs: Any `http://` or `https://` URL

**Invalid coordinate keys:**
- Arbitrary strings without URI format
- Relative URIs
- Prefixed names not in the known list (e.g., `fc:criterion`)

---

## ✅ Valid Examples

### Using Known FieldCell Terms
```json
{
  "@context": "https://use.fieldcell.org/context.jsonld",
  "id": "https://example.org/cells/1",
  "coordinates": {
    "criterion": "https://example.org/criteria/cost",
    "alternative": "https://example.org/alternatives/option-a",
    "role": "matrixCell"
  },
  "value": 8
}
```

### Using Custom Dimension URIs
```json
{
  "@context": "https://use.fieldcell.org/context.jsonld",
  "id": "https://example.org/cells/2",
  "coordinates": {
    "criterion": "https://example.org/criteria/quality",
    "alternative": "https://example.org/alternatives/vendor-b",
    "https://acme.org/dimensions/risk-category": "high",
    "https://acme.org/dimensions/compliance-zone": "EMEA"
  },
  "value": 9
}
```

### Using timeClaimedTrue for Time-Series
```json
{
  "@context": "https://use.fieldcell.org/context.jsonld",
  "id": "https://example.org/cells/3",
  "coordinates": {
    "criterion": "https://example.org/metrics/temperature",
    "timeClaimedTrue": ["2024-01-01", "2024-01-02", "2024-01-03"]
  },
  "seriesAxis": "timeClaimedTrue",
  "value": [20.5, 21.3, 19.8]
}
```

### Using author as a Dimension
```json
{
  "@context": "https://use.fieldcell.org/context.jsonld",
  "id": "https://example.org/cells/4",
  "coordinates": {
    "criterion": "https://example.org/criteria/cost",
    "alternative": "https://example.org/alternatives/vendor-a",
    "author": "finance-team"
  },
  "value": 7,
  "comment": "Finance team's assessment"
}
```

---

## ❌ Invalid Examples

### Arbitrary String Keys (NO LONGER VALID)
```json
{
  "@context": "https://use.fieldcell.org/context.jsonld",
  "id": "https://example.org/cells/bad1",
  "coordinates": {
    "my-criterion": "...",          // ❌ Not a known term or URI
    "custom_dimension": "...",      // ❌ Not a known term or URI
    "x": "..."                      // ❌ Not a known term or URI
  },
  "value": 8
}
```
**Error:** Property names must be FieldCell terms or absolute URIs

### Prefixed Names Not in Enum (NO LONGER VALID)
```json
{
  "@context": "https://use.fieldcell.org/context.jsonld",
  "id": "https://example.org/cells/bad2",
  "coordinates": {
    "fc:criterion": "...",          // ❌ Use 'criterion' not 'fc:criterion'
    "schema:author": "..."          // ❌ Use 'author' not 'schema:author'
  },
  "value": 8
}
```
**Error:** Use the unprefixed term name from the enum

**Correction:**
```json
{
  "coordinates": {
    "criterion": "...",             // ✓ Correct
    "author": "..."                 // ✓ Correct
  }
}
```

### Relative URIs (NO LONGER VALID)
```json
{
  "@context": "https://use.fieldcell.org/context.jsonld",
  "id": "https://example.org/cells/bad3",
  "coordinates": {
    "criterion": "...",
    "/custom/dimension": "..."      // ❌ Not absolute URI
  },
  "value": 8
}
```
**Error:** Custom dimensions must be absolute URIs (http:// or https://)

---

## Migration Guide

### From v0.5.2 or Earlier v0.6

**Before (invalid):**
```json
"coordinates": {
  "my-criterion": "https://example.org/criteria/cost",
  "option": "https://example.org/options/a",
  "custom_dim": "value"
}
```

**After (valid):**
```json
"coordinates": {
  "criterion": "https://example.org/criteria/cost",
  "alternative": "https://example.org/options/a",
  "https://example.org/dimensions/custom_dim": "value"
}
```

---

## Rationale

This change ensures **global reusability** of FieldCell content by requiring that:

1. **Standard dimensions use canonical terms** - Everyone uses `criterion`, not `criteria`, `crit`, `factor`, etc.
2. **Custom dimensions use URIs** - No collision between publishers' custom dimensions
3. **All dimensions are globally identifiable** - Can query across publishers for "all cells with criterion dimension"

This is essential for FieldCell's objective as a global multi-dimensional framework for decision content.
