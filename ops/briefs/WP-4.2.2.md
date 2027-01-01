# Brief — WP-4.2.2: stat

**Package:** WP-4.2.2 · area stdlib-fs · phase 4 · estimate 1 engineer-day · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.2.2.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/fs.md, and the seeded brief text kept below.

## 1. Goal
Size, mtime and type.

Branch mission (seed): "Open, stat, read and map a file, with path handling that works on Windows and Linux."
Seed dependencies: 4.1. Seed metric: Functions 1.

## 2. Spec quotes
- "read, write, append, list, remove, stat, exists" — docs/setu-plan/03-stdlib/fs.md (Key API) — `stat` is named here
- "File and directory operations with path safety checks." — docs/setu-plan/03-stdlib/fs.md (Purpose)
- "Every function that can fail returns Result, never a panic." — docs/setu-plan/03-stdlib/fs.md (Acceptance checks)
- "| Effects | fs |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/fs.md (At a glance)
- "Paths are confined to the sandbox root by the fs capability." — docs/setu-plan/03-stdlib/fs.md (Notes)
- "Size, mtime and type." — the package's scope line (seed)
- "Size matches the file." — the package's acceptance line (seed)

## 3. Files to touch
- `src/stdlib/fs/stat.ts` — new file: `stat(path)` returning `{ size, mtime, kind }` in a
  `Result<Stat, IoError>`, reusing the `Result`/`IoError` shapes of `src/stdlib/fs/read-at.ts`
  (WP-4.2.3, implemented on ai/phase-4-5). `node:fs`'s `statSync` (not fstat) is the call that
  works without opening the file; read-at.ts already uses `fstatSync` on an open fd.
- `tests/stdlib/fs/stat.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/fs/stat.test.ts` — "stat: size matches the file":
a temp file of 1,024 bytes stats to size 1,024; a directory stats to kind "dir" and a file to
kind "file"; a missing path returns an IoError Result, not a throw. Fails before (no module),
passes after. Metric: Functions 1.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no IO code.
Failure is the IoError error value from docs/setu-plan/03-stdlib/fs.md.

## 6. Out of scope
The file handle and open (WP-4.2.1), read_at (WP-4.2.3, already in src/stdlib/fs/read-at.ts),
path join/normalise (WP-4.2.4, src/stdlib/path/index.ts), mmap and the GGUF reader (branch 4.4),
the rest of branch 4.2, any plan document.

## 7. Open questions
- What is the type of `mtime` — an int of milliseconds, a std.datetime Instant? fs.md does not say.
- What are the `kind` values (file/dir/symlink/other)? Not in the plan.
- Does stat follow a symlink, and does it work on a directory (the seed says "type", so yes)?
- Does stat return a plain value or a Result? fs.md says every function that can fail returns
  Result; a missing path is a failure, so Result<IoError> is the reading here.
- Should stat refuse a path outside the sandbox root, as fs.md's Notes say, or leave that to the
  path layer the way read_at does?
- **Size:** 1 engineer-day; one cycle.
