# implement — round 009

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package).

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-4.1.1 and
WP-4.1.2 — `in-progress` since round 5 with their code already on the branch and the gate red on
the same pre-existing failure, so their code was not touched (as in rounds 6, 7 and 8). The next
two `briefed` packages were taken: WP-4.2.2 (stat, risk low) and WP-4.3.3 (String read, risk low).
Neither is in the high-risk tier (4.4, 4.5, 5.1, 5.2, 5.3), so both fit one run.

## WP-4.2.2 — stat

- status: `briefed` -> `in-progress` (gate red, see below)
- commit: `247cb88c` on `ai/phase-4-5`
- files: `src/stdlib/fs/stat.ts` (new), `tests/stdlib/fs/stat.test.ts` (new, 4 tests),
  `CHANGELOG.md` (one line)
- test: `tests/stdlib/fs/stat.test.ts` — "stat: size matches the file" (+ "stat: mtime is the
  file's modification time in milliseconds", "stat: a missing path is an IoError Result, not a
  throw", "stat: a bad path argument is an invalid IoError Result")
- failing-first evidence: `npx tsc -p tsconfig.json --noEmit` before the module existed —
  `tests/stdlib/fs/stat.test.ts(26,32): error TS2307: Cannot find module
  '../../../src/stdlib/fs/stat.js' or its corresponding type declarations`. After: 4/4 pass;
  43/43 in `tests/stdlib/`.
- what it is: `stat(path) -> Result<Stat, IoError>` in `src/stdlib/fs/stat.ts`, reusing the
  `Result`/`IoError` value types of `src/stdlib/fs/read-at.ts` (one error type for std.fs).
  `Stat` is `{ size, mtime, kind }`: size in bytes, mtime in milliseconds since the Unix epoch
  (`mtimeMs`), kind `"file" | "dir" | "symlink" | "other"`. It uses `node:fs`'s `statSync` (no
  file is opened, so no `fstatSync` on a descriptor). A missing path is `kind: "not-found"`,
  `code: "ENOENT"`; a path through a file (`ENOTDIR`) is `not-found` too; an empty path is
  `kind: "invalid"`, `code: "EINVAL"`; anything else is `kind: "io"` with its errno. It never
  throws. `statSync` is the same function exported under the camelCase name.
- answers to the brief's open questions: mtime is a number of milliseconds (fs.md names no
  datetime type); kind is the four values above; `stat` follows a symlink, so a symlink to a
  file reads as "file" (lstat is not in this package); the return is a Result because a missing
  path is a failure; the sandbox-root check is left to the path layer, the way read_at does.

## WP-4.3.3 — String read

- status: `briefed` -> `in-progress` (gate red, see below)
- commit: `282cb6c5` on `ai/phase-4-5`
- files: `src/stdlib/io/cursor.ts` (edit — `read_string` / `readString`,
  `DEFAULT_STRING_MAX_LENGTH`, doc section), `tests/stdlib/io/string-read.test.ts` (new, 4
  tests), `CHANGELOG.md` (one line)
- test: `tests/stdlib/io/string-read.test.ts` — "string read: a 10 MB length claim is rejected"
  (+ "string read: a length-prefixed UTF-8 string reads back", "string read: a claim that runs
  past the limit is an IoError Result", "string read: the cap is a parameter and invalid UTF-8
  is refused")
- failing-first evidence: `npx tsc -p tsconfig.json --noEmit` before the change —
  `tests/stdlib/io/string-read.test.ts(25,18): error TS2305: Module
  '"../../../src/stdlib/io/cursor.js"' has no exported member 'DEFAULT_STRING_MAX_LENGTH'` and
  `tests/stdlib/io/string-read.test.ts(42,25): error TS2339: Property 'read_string' does not
  exist on type 'Cursor'`. After: 4/4 pass; 43/43 in `tests/stdlib/`.
- what it is: `Cursor.readString(maxLen = DEFAULT_STRING_MAX_LENGTH) -> Result<string, IoError>`
  and its brief spelling `read_string(max_len?)`. It reads a little-endian u32 length prefix (a
  byte count, the same little-endian order as the typed reads of WP-4.3.2), refuses a length
  above the cap before anything is allocated for it, then reads that many bytes and decodes them
  as UTF-8. The default cap `DEFAULT_STRING_MAX_LENGTH` is 1 MiB (1,048,576 bytes), below the
  10 MB claim the acceptance line rejects; the cap is a per-call argument with that default.
  A claim above the cap and a claim that runs past the limit are `kind: "out-of-range"`,
  `code: "EIO"`; bytes that are not valid UTF-8 are `kind: "invalid"`, `code: "EINVAL"` (the
  decode is strict, `TextDecoder` with `fatal: true`). On every failure `position` does not move
  — the prefix is consumed only when the whole string was read.
- answers to the brief's open questions: the cap is a parameter of `read_string` with the
  constant default; the prefix is a u32 byte count; invalid UTF-8 is an IoError Result, not
  replacement characters; the cap is checked before the limit check (the 10 MB claim is refused
  by the cap, a smaller claim that does not fit is refused by the limit). WP-4.3.1 and WP-4.3.2
  are already on the branch, so no second cursor was started.

## Gate

`bash tools/verify.sh` exits 1 on the branch, with exactly one failing test — the same
pre-existing failure as rounds 3, 5, 6, 7 and 8, not caused by this run's packages:

```
not ok 1481 - release: the checklist reads the repository's own release facts
  tests/release/checklist.test.ts
  ledger-complete: release checklist 0.0.4: FAIL (1 of 7)
  FAIL ledger-complete — The ledger covers every work package: 40 in the ledger that the index
  does not list (WP-4.1.1 ... WP-5.5.4)
```

`# tests 2416 / # pass 2409 / # fail 1` (the 8 new tests pass; 2408 -> 2416), `tsc --noEmit`,
the build, the determinism rebuild and every docs check pass.

Why it cannot be fixed here: `ops/ledger.json` holds 190 entries (the 40 phase 4-5 packages among
them) while `ops/workpackages.json` — generated by `tools/gen_registry.py` from
`docs/setu-plan/07-engineering/workpackages/` — holds 150. The phase 4-5 packages have no plan
page, and `docs/setu-plan/**` must not be edited; changing the generator or the WP-109 check is
not an implement lane's call. Per the lane rule WP-4.2.2 and WP-4.3.3 stay `in-progress` with the
failure in the ledger note, alongside WP-4.1.1, WP-4.1.2, WP-4.1.3, WP-4.1.4, WP-4.2.1,
WP-4.2.3, WP-4.2.4, WP-4.3.1 and WP-4.3.2. When the index defect is fixed, all eleven can go
straight to `implemented`. Nothing in this run's briefs names a file that could fix it.

## Handoff payload

- files changed: `src/stdlib/fs/stat.ts`, `tests/stdlib/fs/stat.test.ts`,
  `src/stdlib/io/cursor.ts`, `tests/stdlib/io/string-read.test.ts`, `CHANGELOG.md`
- test evidence: before — TS2307 (WP-4.2.2) and TS2305/TS2339 (WP-4.3.3); after — 4/4 in
  `tests/stdlib/fs/stat.test.ts`, 4/4 in `tests/stdlib/io/string-read.test.ts`, full suite
  2409/2416 with the one pre-existing failure
- next briefed packages: WP-4.3.4 (Writer, risk low), then WP-4.4.1 (mmap shim, high risk — one
  package per run)
- open question: the pre-existing `ledger-complete` failure (above); no other.
