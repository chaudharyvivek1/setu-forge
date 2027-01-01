# Brief — WP-4.4.1: mmap shim

**Package:** WP-4.4.1 · area stdlib-io · phase 4 · estimate 3 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-4.4.1.md (owner: stdlib-io owner)
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md, docs/setu-plan/03-stdlib/fs.md
(doc paths below are relative to docs/setu-plan/; the WP page is under 07-engineering/workpackages/)

## 1. Goal
Map a file read-only and expose its bytes — without copying the file into a heap buffer.

Branch mission: "Map a file into memory and parse the GGUF header and tensor table over the
mapping, with no copy of the weights." — WP-4.4.1.md (Scope, Branch 4.4)

## 2. Spec quotes
- "| 4.4 mmap + GGUF reader | high | WP-4.4.1 - WP-4.4.4 |" — ops/ROADMAP-PHASE-4-5.md (The packages)
- "Risk tiers: high = memory safety, threads, mmap." — ops/ROADMAP-PHASE-4-5.md (Risk tiers)
- "Map a file read-only and expose bytes." — WP-4.4.1.md (Scope)
- "Mapping reads the first 16 bytes." — WP-4.4.1.md (Acceptance)
- "Every function that can fail returns Result, never a panic." — 03-stdlib/io.md (Acceptance checks)
- "Every handle is closed by defer or by scope." — 03-stdlib/io.md (Notes)
- "read is O(n) in the file size; list is O(n) in the entry count." — 03-stdlib/fs.md (Cost and effects)
- "The docs page for the changed behaviour is updated in the same pull request." — WP-4.4.1.md (Acceptance)

## 3. Files to touch
- `src/stdlib/io/mmap.ts` — new file: open a file read-only and return a mapping (length plus a
  byte view over the file, and a close); a failed open is an IoError Result.
- `tests/stdlib/io/mmap.test.ts` — new file (the acceptance test).
- `tests/fixtures/gguf/` — new fixture: a tiny file whose first 16 bytes are known.
- `CHANGELOG.md` — one line for the package.
- the docs page for the new behaviour (a `docs/guides/` page, per the WP page) — never
  `docs/setu-plan/**`.
No `src/stdlib/` directory exists yet (see open questions).

## 4. Acceptance test
`tests/stdlib/io/mmap.test.ts` — "mmap: mapping reads the first 16 bytes": open the fixture
read-only, map it, read the first 16 bytes and compare byte-for-byte with the file's contents;
the mapping's length equals the file size; mapping a missing file is an IoError Result, not a
throw; closing twice does not panic. Fails before (no module), passes after. Metric: Platforms 2.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no mmap or
memory-safety code. Failure is the IoError error value (03-stdlib/io.md).

## 6. Out of scope
The GGUF header parse (WP-4.4.2), the tensor table (WP-4.4.3), the tensor view (WP-4.4.4), the
buffer views and lifetimes of branch 4.5, writable or shared mappings, file read/write through
std.fs (WP-4.2.x), the byte cursor (WP-4.3.1), any plan document.

## 7. Open questions
- The package is called a "shim": a shim over what — a Node mapping in the TS runtime, or one per
  backend (04-backends lists no mmap row)? No page says.
- Does the TS runtime this compiler runs on have a real mmap, or is the shim an ordinary read
  whose bytes are exposed as a view? "No copy of the weights" implies the former.
- What does the mapping expose — a Uint8Array, an offset+length pair, or a new `Mapping` type?
- What happens to reads after close, given io.md's "Every handle is closed by defer or by scope"?
- Dependencies named by the seed: 4.2 and 4.3. Neither is merged yet — does this package wait,
  or define its own open path?
- **Size:** 3 engineer-days, the biggest of branch 4.4. If the mapping interface is not settled
  in one cycle, split open/close from the byte view and say so in the note.
