# Brief — WP-4.3.4: Writer

**Package:** WP-4.3.4 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.3.4.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md, and the seeded brief text kept below.

## 1. Goal
The matching write side: put typed values and a length-prefixed string into a byte buffer,
little-endian, the exact inverse of WP-4.3.1–4.3.3.

Branch mission (seed): "A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu."

## 2. Spec quotes
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "Reader, Writer, BufferedReader, copy" — docs/setu-plan/03-stdlib/io.md (Key API)
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Buffered reader is O(1) per read; copy is O(n)." — docs/setu-plan/03-stdlib/io.md (Cost and effects)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/io.md (Acceptance checks)
- "The matching write side." / "Round-trip read then write is byte-identical." — scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/writer.ts` — new file: a Writer over a byte buffer with `write_u8`, `write_u16`,
  `write_u32`, `write_u64`, `write_f32`, `write_f64` and a length-prefixed `write_string`,
  little-endian, each returning an IoError Result when the buffer is full.
- `tests/stdlib/io/writer.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/io/writer.test.ts` — "writer: round-trip read then write is byte-identical":
write u8, u16, u32, u64, f32, f64 and "hello" with the writer, then read the same buffer back
with the WP-4.3.1–4.3.3 cursor — values are equal and the re-written bytes are identical to
the original; the on-disk layout of each typed value is checked against a hand-written
little-endian byte literal; writing past the buffer end returns an IoError Result, not a throw.
Fails before (no module), passes after. Metric: Methods 5.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
Failure is the IoError error value (io.md).

## 6. Out of scope
the byte cursor and its reads (WP-4.3.1), the typed reads (WP-4.3.2), the capped string read
(WP-4.3.3), the std.io Reader/Writer/BufferedReader/copy abstraction (this package's Writer
may or may not satisfy it — see open questions), file writing and append (std.fs, WP-4.2.x),
mmap/GGUF (branch 4.4), buffer views and lifetimes (branch 4.5), any plan document.

## 7. Open questions
- Growable buffer (append and reallocate) or a fixed caller-supplied buffer? The seed's
  "round-trip" wording fits either; the IoError-on-full test above assumes fixed.
- What does a write that does not fit do — IoError Result, or grow? io.md says no panics.
- Is this Writer the same `Writer` named in io.md's Key API (with `write`/`flush`), or a
  separate byte builder? If the same, what are the missing methods?
- Does `write_string` share the prefix width, encoding and cap with WP-4.3.3? The plan must
  fix one prefix format for both directions.
- Is a `bytes()`/`finish()` accessor needed to get the written buffer out?
- **Size:** 2 engineer-days; likely one cycle, but the growable-vs-fixed choice changes the file.
