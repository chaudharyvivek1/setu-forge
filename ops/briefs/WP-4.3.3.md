# Brief — WP-4.3.3: String read

**Package:** WP-4.3.3 · area stdlib-io · phase 4 · estimate 1 engineer-day · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.3.3.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md, docs/setu-plan/03-stdlib/string.md, and the seeded brief text kept below.

## 1. Goal
Length-prefixed string with a length cap.

Branch mission (seed): "A cursor over bytes with typed reads (u8, u32, u64, f32, string) in little-endian order, so a file format can be parsed in Setu."

## 2. Spec quotes
- "Reader, Writer, BufferedReader, copy" — docs/setu-plan/03-stdlib/io.md (Key API)
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/io.md (Acceptance checks)
- "UTF-8 string operations: split, join, trim, replace, find, format." — docs/setu-plan/03-stdlib/string.md (Purpose)
- "The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit." — docs/setu-plan/01-language/reference/primitive-types.md (Meaning)
- "Length-prefixed string with a length cap." / "A 10 MB claim is rejected." — scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/cursor.ts` — edit (WP-4.3.1, typed reads in WP-4.3.2): add
  `read_string(max_len)` — read the length prefix, refuse a length above the cap, then read that
  many bytes and decode them as UTF-8.
- `tests/stdlib/io/string-read.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Needs the cursor from WP-4.3.1 (briefed, not implemented) — report a missing module rather than
starting a second cursor.

## 4. Acceptance test
`tests/stdlib/io/string-read.test.ts` — "string read: a 10 MB length claim is rejected":
a buffer holding a length prefix and a short UTF-8 string reads back that string; a buffer whose
prefix claims 10 MB (10 * 1024 * 1024 bytes) is refused with an IoError Result and nothing is
allocated for it; a claim that runs past the cursor's limit is also an IoError Result, not a
throw. Fails before (no read_string), passes after. Metric: Cap 1.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
The refusal is the IoError error value (docs/setu-plan/03-stdlib/io.md), not an E-code.

## 6. Out of scope
The byte cursor (WP-4.3.1), the typed numeric reads (WP-4.3.2), the write side (WP-4.3.4), the
std.io Reader/Writer/BufferedReader/copy layer, the std.encoding codecs (docs/setu-plan/03-stdlib/
encoding.md), buffer views (branch 4.5), mmap and the GGUF reader (branch 4.4), any plan document.

## 7. Open questions
- The cap value: the seed says only "a length cap" and "A 10 MB claim is rejected". Is the default
  cap a constant in std.io, a parameter of read_string, or a per-call argument the caller sets?
- Is the length prefix a u32 or a u64, and is it a byte count or a character count? The plan does
  not say.
- Invalid UTF-8 in the bytes — an IoError Result, or replacement characters? string.md calls the
  type "string (UTF-8)" but names no decode rule for io.
- Does the cap apply to the claimed length before allocating, or is a claim past the cursor limit
  rejected first? The acceptance line only names the 10 MB claim.
- **Size:** 1 engineer-day; one cycle once WP-4.3.1 and WP-4.3.2 land.
