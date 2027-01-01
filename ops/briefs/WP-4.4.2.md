# Brief — WP-4.4.2: GGUF header parse

**Package:** WP-4.4.2 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-4.4.2.md (owner: stdlib-io owner)
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md
(doc paths below are relative to docs/setu-plan/; the WP page is under 07-engineering/workpackages/)

## 1. Goal
Read the GGUF header over the mapping: magic, version, tensor count, metadata count.

Branch mission: "Map a file into memory and parse the GGUF header and tensor table over the
mapping, with no copy of the weights." — WP-4.4.2.md (Scope, Branch 4.4)

## 2. Spec quotes
- "| 4.4 mmap + GGUF reader | high | WP-4.4.1 - WP-4.4.4 |" — ops/ROADMAP-PHASE-4-5.md (The packages)
- "Risk tiers: high = memory safety, threads, mmap." — ops/ROADMAP-PHASE-4-5.md (Risk tiers)
- "Magic, version, tensor count, metadata count." — WP-4.4.2.md (Scope)
- "Matches a reference parser." — WP-4.4.2.md (Acceptance)
- "Every function that can fail returns Result, never a panic." — 03-stdlib/io.md (Acceptance checks)
- "The change has a test that fails before it and passes after it." — WP-4.4.2.md (Acceptance)

## 3. Files to touch
- `src/stdlib/io/gguf.ts` — new file: a header parser over a byte view returning magic, version,
  tensor count and metadata count; a short or malformed header is an IoError Result.
- `tests/stdlib/io/gguf-header.test.ts` — new file (the acceptance test).
- `tests/fixtures/gguf/` — new fixture: a hand-written header (magic, version, two u64 counts)
  plus a reference expectation file, if a reference parser is used (see open questions).
- `CHANGELOG.md` — one line for the package.
- the docs page for the new behaviour (a `docs/guides/` page) — never `docs/setu-plan/**`.

## 4. Acceptance test
`tests/stdlib/io/gguf-header.test.ts` — "gguf header: matches a reference parser": parse the
fixture's header and assert magic `GGUF` (47 47 55 46), version, tensor count and metadata count
equal the reference values (little-endian: version u32, counts u64); a header cut short mid-field
and a wrong magic are IoError Results, not throws. Fails before (no module), passes after.
Metric: Fields 4.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no GGUF code.
Failure is the IoError error value (03-stdlib/io.md). Whether a bad magic should have its own
error variant is open (see 7).

## 6. Out of scope
The mmap shim itself (WP-4.4.1), the tensor table (WP-4.4.3), the tensor view (WP-4.4.4), parsing
the metadata key/value pairs, reading tensor data, branch 4.5's buffer views and lifetimes, any
plan document.

## 7. Open questions
- "Matches a reference parser" — which reference? llama.cpp's `gguf` reader / gguf-py is the only
  GGUF reference; nothing in the repo is one, so a reference must be supplied or a hand-written
  expectation used. The plan does not say.
- Which GGUF versions must parse — v1, v2, v3? The layout of the counts differs by version.
- What does a bad magic or an unknown version return: IoError, or a new GGUF error type?
- Does this package parse the header only (counts) and leave the metadata KV block to be skipped
  later — or does it also skip the KV block, which WP-4.4.3 needs to reach the tensor table?
- Does the parse take the mapped byte view (WP-4.4.1) or a plain byte array, so the package does
  not block on WP-4.4.1?
- **Size:** 2 engineer-days; likely one cycle.
