# Brief — WP-4.3.2: Typed reads

**Package:** WP-4.3.2 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.3.2.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md, and the seeded brief text kept below.

## 1. Goal
u16, u32, u64, f32, f64 reads from the byte cursor, little-endian.

Branch mission (seed): "A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu."

## 2. Spec quotes
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "Reader, Writer, BufferedReader, copy" — docs/setu-plan/03-stdlib/io.md (Key API)
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Buffered reader is O(1) per read; copy is O(n)." — docs/setu-plan/03-stdlib/io.md (Cost and effects)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/io.md (Acceptance checks)
- "u16, u32, u64, f32, f64." / "Each reads the expected value." — scope and acceptance lines (seed)
- "in little-endian order" — branch mission (seed), not repeated in io.md

## 3. Files to touch
- `src/stdlib/io/cursor.ts` — extend the Cursor from WP-4.3.1 (new file if that package has not landed)
  with `read_u16`, `read_u32`, `read_u64`, `read_f32`, `read_f64`, each advancing position and
  returning an IoError Result past the limit.
- `tests/stdlib/io/typed-reads.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/io/typed-reads.test.ts` — "typed reads: each reads the expected value":
a 16-byte buffer laid out little-endian; read_u16 → 0x0102 from bytes 02 01, read_u32 →
0x01020304, read_u64 → a known 8-byte value, read_f32 → 1.0 from 00 00 80 3F, read_f64 →
a known double; position advances by 2/4/8; a read that crosses the limit returns an IoError
Result, not a throw. Fails before (no methods), passes after. Metric: Methods 5.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
Failure is the IoError error value (io.md).

## 6. Out of scope
position/limit/read_u8 (WP-4.3.1), the length-prefixed string read (WP-4.3.3), the writer side
(WP-4.3.4), the Reader/Writer/BufferedReader/copy layer of std.io, mmap and the GGUF reader
(branch 4.4), buffer views and lifetimes (branch 4.5), any plan document.

## 7. Open questions
- Endianness: little-endian is in the seed's branch mission but io.md never says it. Confirm,
  and say whether a big-endian variant or an endianness argument is out of scope.
- Method names: `read_u16`/`read_u32` or `read_u16_le`? io.md's Key API names no Cursor at all.
- What does a read past the limit return — IoError with which code/message? And does a partial
  read (limit-1 bytes left) fail the whole read or return what it has?
- Does `read_f32` return f32 or f64, and is NaN/Inf passed through untouched?
- Should there also be `read_bytes(n)`/`slice(n)` for the tensor data (branch 4.4 needs it)?
- Does the ledger dependency 4.2 mean the cursor must sit over a file handle, or is it a cursor
  over an in-memory byte slice? (WP-4.3.1's brief leaves this open too.)
- **Size:** 2 engineer-days; likely one cycle.
