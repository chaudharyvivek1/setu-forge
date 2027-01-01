# Brief — WP-4.4.2: GGUF header parse

**Package:** WP-4.4.2 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.4.2.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md and fs.md,
docs/setu-plan/01-language/reference/primitive-types.md, and the seeded brief text kept below.

## 1. Goal
Magic, version, tensor count, metadata count.

Branch mission (seed): "Map a file into memory and parse the GGUF header and tensor table over the mapping, with no copy of the weights."
Seed dependencies: 4.2, 4.3. Seed metric: Fields 4.

## 2. Spec quotes
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Every function that can fail returns Result, never a panic." — io.md (Acceptance checks)
- "Every handle is closed by defer or by scope." — io.md (Notes)
- "A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu." — branch 4.3 mission (seed, ops/briefs/WP-4.3.1.md)
- "The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit." — docs/setu-plan/01-language/reference/primitive-types.md (Meaning)
- "int is 64-bit on every target; a wider value needs bigint and a target that has it." — primitive-types.md (Edge cases and pitfalls)
- "Magic, version, tensor count, metadata count." / "Matches a reference parser." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/gguf.ts` — new file: `parseHeader(bytes)` returning the four fields in an
  IoError Result (`{tag:"ok",value}` / `{tag:"err",error}`, same shape as
  `src/stdlib/fs/read-at.ts`). Reads through the 4.3 cursor (WP-4.3.1) or a mapped buffer
  (WP-4.4.1) — see open questions.
- `tests/stdlib/io/gguf-header.test.ts` — new file (the acceptance test), with a small
  hand-built GGUF header fixture.
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Depends on the cursor (branch 4.3) and the mapping (WP-4.4.1); neither may exist yet — report
that rather than building a second cursor or mapping.

## 4. Acceptance test
`tests/stdlib/io/gguf-header.test.ts` — "GGUF header: matches a reference parser": a fixture
GGUF header (magic, version, tensor count, metadata count) parses to the reference parser's
four values; a bad magic and a header cut short each return an IoError Result, never a throw.
Fails before (no module), passes after. Metric: Fields 4.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no GGUF or
format code. Failure is the IoError error value (io.md, fs.md).

## 6. Out of scope
The metadata key/value section itself (the package names only the count), the tensor table
(WP-4.4.3), the tensor view (WP-4.4.4), the mmap shim (WP-4.4.1), the cursor (WP-4.3.1),
writing a GGUF file, any plan document.

## 7. Open questions
- No plan page exists for this package and no page under docs/setu-plan mentions GGUF: the spec is the roadmap table plus the seed lines. Recorded, not answered.
- Which GGUF version does the package target? The plan fixes no version number or magic value.
- Is "reference parser" the llama.cpp gguf reader? The plan names no reference.
- Does the header parse cover the metadata key/value block, or only the four counts?
- What is the input: a mapped view (WP-4.4.1) or the byte cursor (WP-4.3.1)?
- GGUF is little-endian on disk, but io.md fixes no byte order (same gap as WP-4.3.2).
- Error type for a bad magic / truncated header — IoError, or a new format error?
- **Size:** 2 engineer-days; likely one cycle once WP-4.4.1 and the 4.3 cursor exist.
