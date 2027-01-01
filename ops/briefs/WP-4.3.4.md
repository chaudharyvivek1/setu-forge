# Brief — WP-4.3.4: Writer

**Package:** WP-4.3.4 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.3.4.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md, and the seeded brief text kept below.

## 1. Goal
The matching write side.

Branch mission (seed): "A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu."

## 2. Spec quotes
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "Reader, Writer, BufferedReader, copy" — docs/setu-plan/03-stdlib/io.md (Key API) — `Writer` is named here
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Buffered reader is O(1) per read; copy is O(n)." — docs/setu-plan/03-stdlib/io.md (Cost and effects)
- "Every handle is closed by defer or by scope." — docs/setu-plan/03-stdlib/io.md (Notes)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/io.md (Acceptance checks)
- "The matching write side." / "Round-trip read then write is byte-identical." — scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/writer.ts` — new file: a `Writer` over a growable byte buffer with the mirror of
  the cursor's typed reads (write_u8/u16/u32/u64/f32/f64 and the length-prefixed string),
  appending in little-endian order.
- `tests/stdlib/io/writer.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Mirrors WP-4.3.1 - WP-4.3.3 (briefed, not yet implemented) — if `src/stdlib/io/cursor.ts` is
absent, report that rather than inventing a second byte-order convention.

## 4. Acceptance test
`tests/stdlib/io/writer.test.ts` — "writer: round-trip read then write is byte-identical":
write u8, u16, u32, u64, f32, f64 and a length-prefixed string with the Writer, read them back
with the cursor, and write them again — the two byte buffers are identical, element for element;
the buffer length equals the sum of the field widths. Fails before (no Writer), passes after.
Metric: Methods 5.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
A full or unwritable target is an IoError error value (docs/setu-plan/03-stdlib/io.md), not an
E-code.

## 6. Out of scope
The cursor and its typed reads (WP-4.3.1, WP-4.3.2, WP-4.3.3), the std.io Reader/BufferedReader/
copy layer, flushing to a file handle (WP-4.2.1) or to a file (WP-4.2.3), buffer views (branch
4.5), mmap and the GGUF reader (branch 4.4), any plan document.

## 7. Open questions
- io.md's Key API names `Writer` but no methods. Is it the mirror of the cursor (write_u8 ... )
  or a stream with `write(bytes)` and a flush?
- Does the Writer own a growable buffer, or write into a caller-supplied slice the way the cursor
  reads one? The seed says only "the matching write side".
- Is the byte order fixed little-endian for the writer too (the seed's branch mission names it
  for reads only), and where is it written down?
- Does a failed write (buffer full, bad length) leave the buffer unchanged or partially written?
- The ledger lists dependency 4.2 — does the writer need the fs handle, or is it in-memory only?
- **Size:** 2 engineer-days; one cycle once WP-4.3.1 - WP-4.3.3 land.
