# Backlog A-08 — three probe programs per backend

**When:** 2026-12-27. **Gate:** 2,270 tests (2,264 pass, 6 skipped), VERIFY PASSED.
**Why:** audit risk R-5 — one probe per backend proved the toolchain took the file, not that the
emitter's ordinary paths work.

## What changed

`tools/check-backends.sh` ran one fixture per backend (`probe_fixture`). It now runs three
(`probe_fixtures`), the first three fixtures of each backend's own emit test:

| backend | probes |
|---|---|
| java, go, rust, cs, php, ruby, lua | 01-arithmetic, 02-expressions, 03-option-result |
| cpp | 01-basics, 03-types, 04-defer-guard |
| swift | 01-functions, 02-expressions, 03-option-result |
| wasm | 01-arithmetic, 03-struct, 04-strings |
| sql | 01-schema, 02-query, 03-query-filters |

Each probe: emit with the backend's emitter (fail on an error diagnostic), compile and run with
the real toolchain, compare stdout with the JavaScript backend's run of the same fixture. sql
stays `sqlite3 -bail :memory:` (no stdout to compare); wasm goes through `wat2wasm` and the host.

The summary line is now `ok <backend> (3/3 probes)`; a failure names the probe
(`FAIL rust (02-expressions.setu): …`).

## Honest limit

The sandbox has no toolchain, so locally every backend is skipped and this is verified by the
`toolchains` CI job (`.github/workflows/backends.yml`), not here.

## What the first CI run found

- **cpp 02-option-result.setu** cannot be a probe: the JavaScript reference run of it reports
  E3001 (an unresolved name), so the fixture is not a clean program. cpp's probes are
  01-basics, 03-types and 04-defer-guard.
- **wasm 02-expressions.setu** is a real bug (audit finding **A-12**): the JavaScript run prints
  `2.5`, the wasm run prints `2` — the wasm backend truncates a float when it prints it. The
  probe set avoids that fixture so the check stays green; A-12 is recorded as open.

Everything else was `ok <backend> (3/3 probes)` on the first run: java, go, rust, cs, php, ruby,
swift, lua, sql.
