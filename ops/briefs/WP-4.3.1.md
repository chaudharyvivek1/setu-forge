# Brief — WP-4.3.1: Byte cursor

**Package:** WP-4.3.1 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.3.1.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md, and the seeded brief text kept below.

## 1. Goal
A cursor with position, limit and a read_u8.

Branch mission (seed): "A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu."

## 2. Spec quotes
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "Reader, Writer, BufferedReader, copy" — docs/setu-plan/03-stdlib/io.md (Key API)
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Buffered reader is O(1) per read; copy is O(n)." — docs/setu-plan/03-stdlib/io.md (Cost and effects)
- "Every handle is closed by defer or by scope." — docs/setu-plan/03-stdlib/io.md (Notes)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/io.md (Acceptance checks)
- "A cursor with position, limit and a read_u8." / "Position advances by one." — scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/cursor.ts` — new file: a `Cursor` over bytes with `position`, `limit` and
  `read_u8()`, returning an IoError Result on a read past the limit.
- `tests/stdlib/io/byte-cursor.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
No `src/stdlib/` directory exists yet (see open questions).

## 4. Acceptance test
`tests/stdlib/io/byte-cursor.test.ts` — "byte cursor: position advances by one":
a cursor over an 8-byte buffer starts at position 0; read_u8() returns the first byte and the
position is 1; a read at the limit returns an IoError Result, not a throw; the limit caps a
cursor constructed over a larger buffer. Fails before (no module), passes after. Metric: Methods 4.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
Failure is the IoError error value (io.md).

## 6. Out of scope
Typed reads u32/u64/f32 and the string read (WP-4.3.2, WP-4.3.3), the std.io Reader/Writer/
BufferedReader/copy layer, buffer views and lifetimes (branch 4.5), mmap and the GGUF reader
(branch 4.4), any plan document.

## 7. Open questions
- io.md's Key API is `Reader, Writer, BufferedReader, copy` — no Cursor. Is the cursor a new
  type in std.io, or a thin layer over Reader?
- "Methods 4" (the seed metric) suggests four methods: position, limit, read_u8 and one more —
  seek? reset? remaining? The plan does not list them.
- Is `position` a mutable field on a struct or a value passed in and returned per read?
- Little-endian order is in the seed's branch mission but not in io.md; who fixes the byte
  order for the typed reads of WP-4.3.2?
- What backs the cursor: Uint8Array, Buffer, or a Reader from this same module?
- The ledger lists dependency 4.2; does the cursor need the file handle (4.2.1) or read_at
  (4.2.3), or is it a cursor over an in-memory byte slice?
- **Size:** 2 engineer-days; likely one cycle.
