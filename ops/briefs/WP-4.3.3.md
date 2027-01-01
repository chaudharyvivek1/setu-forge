# Brief — WP-4.3.3: String read

**Package:** WP-4.3.3 · area stdlib-io · phase 4 · estimate 1 engineer-day · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.3.3.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md, and the seeded brief text kept below.

## 1. Goal
A length-prefixed string read on the cursor with a length cap that rejects an oversized claim.

Branch mission (seed): "A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu."

## 2. Spec quotes
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "Reader, Writer, BufferedReader, copy" — docs/setu-plan/03-stdlib/io.md (Key API)
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/io.md (Acceptance checks)
- "Length-prefixed string with a length cap." / "A 10 MB claim is rejected." — scope and acceptance lines (seed)
- "in little-endian order" — branch mission (seed), not repeated in io.md

## 3. Files to touch
- `src/stdlib/io/cursor.ts` — add `read_string(cap)` (name open) to the Cursor from WP-4.3.1/4.3.2:
  read the length prefix, check it against the cap *before* allocating or reading, then decode.
- `tests/stdlib/io/string-read.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/io/string-read.test.ts` — "string read: a 10 MB claim is rejected":
a cursor whose buffer holds a length prefix of 10 MB (0x00A00000) followed by a few bytes —
the read returns an IoError Result without allocating 10 MB and without throwing; a valid
short string ("hello", length 5) reads back exactly and advances position by prefix + 5;
length == cap is accepted and cap + 1 is rejected; a prefix longer than the remaining buffer
is an IoError Result. Fails before (no method), passes after. Metric: Cap 1.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
Failure is the IoError error value (io.md).

## 6. Out of scope
read_u8/position/limit (WP-4.3.1), the typed numeric reads (WP-4.3.2), the writer side and its
string write (WP-4.3.4), a NUL-terminated C-string reader, encoding validation beyond what the
open question settles, mmap/GGUF (branch 4.4), buffer views and lifetimes (branch 4.5),
any plan document.

## 7. Open questions
- What is the cap value? io.md names no number and no constant; is it a fixed module constant
  (which?) or a parameter the caller passes?
- Width of the length prefix: u16, u32, or LEB128/varint? Little-endian is only in the seed.
- Encoding: UTF-8 with a failure on invalid bytes (IoError?), or raw bytes treated as a string?
- Does "a 10 MB claim is rejected" mean the cap is below 10 MB, or that the remaining-buffer
  check rejects it? Both guards may be needed.
- Is the cap counted in bytes or in code points?
- **Size:** 1 engineer-day; likely one cycle.
