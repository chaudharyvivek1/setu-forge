# effects-capability fixtures (WP-034)

Each fixture is a pair: `NN-<what>.setu` is the program, and `NN-<what>.manifest.json` (or
`NN-<what>.manifest.toml`) is the manifest it is checked against. `tests/effects/capability.test.ts`
loads both and pins the diagnostics the capability check (PASS-014) must report.

## Manifest formats

Two spellings are accepted, and both normalize to the same `CapabilityManifest`
(`src/effects/capabilities.ts`):

**JSON** — `manifestFromJson`:

```json
{
  "capabilities": ["io", { "capability": "net", "targets": ["js"] }],
  "targets": ["js", "py"]
}
```

- `capabilities`: the granted capabilities, each an effect name (`net`) or an effect with a scope
  (`fs:read:/data`, LANG-103). An entry is the string, or `{ "capability", "targets" }` to limit
  the grant to those targets. A grant with no `targets` applies to every target.
- `targets`: the targets the program is built for. Absent or empty means no target is selected
  and the target checks (E5017/E5018) are skipped.
- An unknown key is an error (GRAM-015: "an unknown key in setu.toml is an error").

**Declaration text** — `parseManifestDeclaration`, the TOML-subset lines of GRAM-015 and LANG-103:

```
capabilities = ["io", "fs:read:/data"]
capabilities.sql = ["io"]
targets = ["js", "sql"]
```

`capabilities` grants for every target; the dotted key `capabilities.<target>` (the manifest
grammar's key is `ident { '.' ident }`) grants for that target only; `targets` lists the targets.
A `#` starts a comment. Each grant keeps the span of its value list, so an E5006 points at the
line that granted the capability; a JSON manifest has no location and its E5006 carries the
zero-width span at offset 0.

## The fixtures

| Fixture | Reports |
|---|---|
| `01-granted-io` | clean — `io` granted for `js`, and the program prints |
| `02-undeclared-io` | E5005 — the manifest grants nothing |
| `03-undeclared-net` | E5006 (unused `io` grant) and E5005 (`net` used, not granted) |
| `04-over-broad` | E5006 — `net` granted, never used |
| `05-net-unavailable` | E5017 — `net` on target `sql` |
| `06-fs-unavailable` | E5018 — `fs` on target `sql` |
| `07-per-target-ok` | clean — `net` granted, both targets have a network |
| `08-grant-other-target` | E5005 — `net` granted for `js` only, checked on `py` |
| `09-scoped-grant` | E5005 — `fs:read:/data` does not cover an unqualified `fs` use |
| `10-declaration` | clean — the manifest read from declaration text |
| `11-declaration-per-target` | E5005 — `io` granted for `js` only, checked on `sql` |
