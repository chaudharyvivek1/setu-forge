# Brief — WP-4.3.2: Typed reads

**Package:** WP-4.3.2 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.3.2.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md, docs/setu-plan/01-language/reference/primitive-types.md, and the seeded brief text kept below.

## 1. Goal
u16, u32, u64, f32, f64.

Branch mission (seed): "A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu."

## 2. Spec quotes
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "Reader, Writer, BufferedReader, copy" — docs/setu-plan/03-stdlib/io.md (Key API)
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/io.md (Acceptance checks)
- "The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit." — docs/setu-plan/01-language/reference/primitive-types.md (Meaning)
- "int is 64-bit on every target; a wider value needs bigint and a target that has it." — primitive-types.md (Edge cases and pitfalls)
- "u16, u32, u64, f32, f64." / "Each reads the expected value." — scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/cursor.ts` — edit (WP-4.3.1): add `read_u16`, `read_u32`, `read_u64`, `read_f32`,
  `read_f64` on the same cursor, each advancing `position` by its width.
- `tests/stdlib/io/typed-reads.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
WP-4.3.1's cursor is briefed, not yet implemented — if `src/stdlib/io/cursor.ts` is absent, report
that rather than starting a second cursor (see open questions).

## 4. Acceptance test
`tests/stdlib/io/typed-reads.test.ts` — "typed reads: u16, u32, u64, f32, f64 read the expected value":
a byte buffer of known little-endian bytes reads back u16 0x1234, a u32, a u64, f32 1.5 and
f64 1.5; `position` advances by the width of each read; a read that would pass the limit returns
an IoError Result, not a throw. Fails before (no methods), passes after. Metric: Methods 5.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
Failure is the IoError error value (docs/setu-plan/03-stdlib/io.md).

## 6. Out of scope
The byte cursor itself (WP-4.3.1), the length-prefixed string read (WP-4.3.3), the write side
(WP-4.3.4), the std.io Reader/Writer/BufferedReader/copy layer, buffer views and lifetimes
(branch 4.5), mmap and the GGUF reader (branch 4.4), any plan document.

## 7. Open questions
- The language has no u16/u32/u64/f32/f64 primitive: primitive-types.md says "The primitive set
  is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit." Do the typed reads
  return int and float, or new stdlib width types the plan does not name?
- Little-endian is in the seed branch mission only; io.md fixes no byte order and no plan page
  mentions endianness.
- A u64 above 2^63-1 does not fit the 64-bit signed int — does read_u64 saturate, return an
  IoError, or return bigint?
- On a failed read (past the limit), is `position` left unchanged or advanced?
- The ledger lists dependency 4.2 — does the cursor need the fs file handle (WP-4.2.1) or read_at
  (WP-4.2.3), or is it over an in-memory byte slice?
- **Size:** 2 engineer-days; one cycle once WP-4.3.1's cursor exists.
