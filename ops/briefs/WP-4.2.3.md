# Brief — WP-4.2.3: read_at

**Package:** WP-4.2.3 · area stdlib-fs · phase 4 · estimate 1 engineer-day · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.2.3.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/fs.md and io.md, and the seeded brief text kept below.

## 1. Goal
Read n bytes at an offset.

Branch mission (seed): "Open, stat, read and map a file, with path handling that works on Windows and Linux."

## 2. Spec quotes
- "read, write, append, list, remove, stat, exists" — docs/setu-plan/03-stdlib/fs.md (Key API)
- "File and directory operations with path safety checks." — docs/setu-plan/03-stdlib/fs.md (Purpose)
- "| Effects | fs |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/fs.md (At a glance)
- "read is O(n) in the file size; list is O(n) in the entry count." — docs/setu-plan/03-stdlib/fs.md (Cost and effects)
- "Paths are confined to the sandbox root by the fs capability." — docs/setu-plan/03-stdlib/fs.md (Notes)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/fs.md (Acceptance checks)
- "Read n bytes at an offset." / "Reads the last 16 bytes correctly." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/fs/read-at.ts` — new file: `read_at(path, offset, n)` returning the bytes in an
  IoError Result (or a sibling export in the WP-4.2.1 file module if that lands first).
- `tests/stdlib/fs/read-at.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
No `src/stdlib/` directory exists yet (see open questions).

## 4. Acceptance test
`tests/stdlib/fs/read-at.test.ts` — "read_at: reads the last 16 bytes correctly":
write a temp file of 1,024 bytes with a known pattern; read_at(path, 1008, 16) returns exactly
the last 16 bytes; a missing path and an offset past the end each return an IoError Result,
never a throw. Fails before (no module), passes after. Metric: Functions 1.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
Failure is the IoError error value (fs.md, io.md); the existing E5018 (filesystem effect not
available on this target) is not introduced here.

## 6. Out of scope
The file handle and open (WP-4.2.1), stat (WP-4.2.2), path join/normalise (WP-4.2.4), the
std.io cursor and typed reads (WP-4.3.1 - WP-4.3.4), mmap and the GGUF reader (branch 4.4),
the rest of branch 4.2, any plan document.

## 7. Open questions
- Does read_at take a path or an open handle? fs.md's Key API has no `read_at` at all; the
  signature comes from the seed scope line only.
- A short read at EOF — fewer than n bytes left — is it an IoError, or a shorter buffer?
- Is the returned buffer newly allocated (branch 4.1 allocator) or a view into a mmap (4.4)?
- Does the sandbox-root check apply here, or is it done once in the path layer (WP-4.2.4)?
- The ledger lists dependency 4.1; is that a hard block on branch 4.1, or only on 4.1.1's
  allocator interface?
- **Size:** 1 engineer-day; likely one cycle. Needs the WP-4.2.1 module home decided first.
