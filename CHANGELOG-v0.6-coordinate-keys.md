# Schema Change: Enforce URI-Based Coordinate Keys

**Date:** November 6, 2026  
**Version:** v0.6 (experimental)  
**Type:** Validation strengthening (breaking change for non-conforming data)

---

## Problem

The v0.6 schema accepted **any string** as a coordinate key, which undermines FieldCell's objective as a global multi-dimensional framework:

- ❌ No guarantee keys are URIs or tied to URI definitions
- ❌ Different publishers could use different arbitrary keys for the same concept
- ❌ Impossible to discover and combine decision fragments across publishers
- ❌ Global reusability objective not enforceable

## Solution

Added `propertyNames` constraint to the `coordinates` object requiring keys to be:

1. **Known FieldCell terms** (from context): `criterion`, `alternative`, `role`, `timeClaimedTrue`, `author`
2. **Absolute URIs** for custom dimensions: Must match pattern `^https?://`

## What Changed

### In `cell.schema.json` (lines 166-190)

**Before:**
```json
"coordinates": {
  "type": "object",
  "description": "Open map of dimension name to position. Keys should be FieldCell context terms...",
  "additionalProperties": { "$ref": "#/$defs/coordinateValue" }
}
```

**After:**
```json
"coordinates": {
  "type": "object",
  "description": "Open map of dimension name to position. Keys MUST be FieldCell context terms or absolute IRIs to ensure global reusability...",
  "propertyNames": {
    "oneOf": [
      {
        "description": "Known FieldCell coordinate dimensions defined in the context",
        "enum": ["criterion", "alternative", "role", "timeClaimedTrue", "author"]
      },
      {
        "description": "Custom dimension as absolute IRI for global uniqueness and reusability",
        "type": "string",
        "pattern": "^https?://",
        "format": "uri"
      }
    ]
  },
  "additionalProperties": { "$ref": "#/$defs/coordinateValue" }
}
```

## Impact

### ✅ Now Valid

```json
// Standard dimensions
"coordinates": {
  "criterion": "...",
  "alternative": "...",
  "role": "matrixCell"
}

// Custom dimensions as absolute URIs
"coordinates": {
  "criterion": "...",
  "https://acme.org/dimensions/risk-level": "high",
  "https://acme.org/dimensions/region": "EMEA"
}
```

### ❌ No Longer Valid

```json
// Arbitrary strings
"coordinates": {
  "my-criterion": "...",      // Must use 'criterion' or URI
  "custom_dim": "...",        // Must be absolute URI
  "x": "..."                  // Must use known term or URI
}

// Prefixed names
"coordinates": {
  "fc:criterion": "...",      // Use 'criterion' not 'fc:criterion'
  "schema:author": "..."      // Use 'author' not 'schema:author'
}
```

## Migration

Since v0.6 is experimental with limited usage, existing data must be updated:

1. **Map arbitrary keys to standard terms:**
   - `my-criterion` → `criterion`
   - `option` → `alternative`
   - `type` → `role`

2. **Convert custom keys to absolute URIs:**
   - `custom_dim` → `https://example.org/dimensions/custom_dim`
   - `x` → `https://example.org/dimensions/x`

See `test-coordinate-keys.md` for complete examples.

## Rationale

This enforcement is **critical** for FieldCell's core value proposition:

### Global Reusability Depends On:
1. **Shared vocabulary** - Publishers use same dimension identifiers
2. **URI-based identity** - All dimensions globally identifiable
3. **Semantic interoperability** - Can discover/query across publishers
4. **No collisions** - Custom dimensions use unique URIs

### Without This:
- Publishers use incompatible arbitrary keys
- Cannot combine decision content from multiple sources
- Cannot query "all cells with criterion dimension"
- Global framework objective fails

### With This:
- ✅ Guaranteed semantic interoperability
- ✅ Discoverable decision fragments
- ✅ Composable content across publishers
- ✅ Global multi-dimensional framework achieved

## Known Dimension Terms

Current context defines these coordinate dimensions:

| Term | Expands To | Use |
|------|-----------|-----|
| `criterion` | `fc:criterion` | Evaluation factor |
| `alternative` | `fc:alternative` | Option being evaluated |
| `role` | `fc:role` | Cell's semantic role |
| `timeClaimedTrue` | `fc:timeClaimedTrue` | Time series dimension |
| `author` | `schema:author` | Assessor perspective (when used as dimension) |

## Future Considerations

### Additional Standard Dimensions

May add to enum in future versions:
- `scenario` - "best-case", "worst-case", "expected"
- `assessor` - Distinct from authorship metadata
- `jurisdiction` - Geographic or legal scope
- `timeperiod` - Fiscal periods, phases
- `stakeholder` - When distinct from author
- `version` - Versioned assessments

### Extension Strategy

Publishers needing custom dimensions should:
1. **Use absolute URIs** - `https://your-domain.org/dimensions/your-dim`
2. **Document the dimension** - Make URI dereferenceable with definition
3. **Consider proposing** - If useful generally, propose adding to FieldCell context

## Testing

See `test-coordinate-keys.md` for:
- Valid examples
- Invalid examples  
- Migration patterns
- Edge cases

## Status

- ✅ Schema validated (valid JSON)
- ✅ Change documented
- ✅ Test examples provided
- ✅ Migration guide provided
- ⏳ Pending: Update any experimental v0.6 data to conform

---

**Bottom Line:** This change enforces FieldCell's fundamental requirement for URI-based dimensions, enabling global reusability of decision content.
