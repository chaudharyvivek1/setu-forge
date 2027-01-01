# Brief — WP-4.2.1: File handle

**Package:** WP-4.2.1 · area stdlib-fs · phase 4 · estimate 2 engineer-days · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.2.1.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/fs.md and io.md, and the seeded brief text kept below.

## 1. Goal
open(path, mode) returns a handle.

Branch mission (seed): "Open, stat, read and map a file, with path handling that works on Windows and Linux."

## 2. Spec quotes
- "read, write, append, list, remove, stat, exists" — docs/setu-plan/03-stdlib/fs.md (Key API)
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "Every handle is closed by defer or by scope." — docs/setu-plan/03-stdlib/io.md (Notes)
- "Paths are confined to the sandbox root by the fs capability." — docs/setu-plan/03-stdlib/fs.md (Notes)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/fs.md (Acceptance checks)
- "| Effects | fs |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/fs.md (At a glance); io.md says the same with effects io
- "open(path, mode) returns a handle." — the package's scope line (seed)

## 3. Files to touch
- `src/stdlib/fs/file.ts` — new file: `open(path, mode)` returning a handle (path, mode, close).
- `tests/stdlib/fs/file-handle.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
No `src/stdlib/` directory exists yet (see open questions).

## 4. Acceptance test
`tests/stdlib/fs/file-handle.test.ts` — "file handle: a file opens and closes":
open a temp file in mode "r" and get a handle carrying its path; close() succeeds; a second
close is refused; open of a missing path returns an IoError Result rather than throwing.
Fails before (no module), passes after. Metric: Functions 2.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
The error type is IoError (docs/setu-plan/03-stdlib/fs.md, io.md) — a Result error value, not an
E-code.

## 6. Out of scope
stat (WP-4.2.2), read_at (WP-4.2.3), path handling (WP-4.2.4), the std.io Reader/Writer/copy
layer (WP-4.3.1 - WP-4.3.4), mmap (WP-4.4.1), the rest of branch 4.2, any plan document.

## 7. Open questions
- The plan's Key API (fs.md) is `read, write, append, list, remove, stat, exists` — no `open`.
  "open(path, mode)" comes from the seed scope line only. Is a handle a new type in std.fs or the
  std.io "file handles" io.md names (WP-4.3.x)?
- What mode strings are allowed ("r", "w", "a", "rw", "rb")? The plan does not list them.
- In this TypeScript compiler repo, what backs the handle — node:fs / node:fs/promises, or a
  mock in-memory fs? And is "closed by defer or by scope" a `using`-style disposal the runtime
  shim has to offer?
- How is the fs capability's sandbox root set for a test (fs.md: "Paths are confined to the
  sandbox root by the fs capability")? That check is path handling (WP-4.2.4) — does this
  package call it or skip it?
- The ledger lists dependency 4.1; is that a hard block on branch 4.1, or only on 4.1.1's
  allocator interface?
- **Size:** 2 engineer-days; likely one cycle.
