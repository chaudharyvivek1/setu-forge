# WP-4.2.1 review

- **Package:** WP-4.2.1 — File handle (stdlib-fs, phase 4)
- **Branch:** `ai/phase-4-5` (implementing commit d9950d11, base d8b69cd5)
- **Reviewed:** 2027-01-01, round 017, review lane (reviewer sub-agent + lane check)

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/fs/file.ts:145` — `isClosed` is set true before `closeSync` runs
  (`file.ts:147`); if `closeSync` throws, the call returns an `io` error (`file.ts:149`) but the
  handle already reports `closed`, so a retry cannot release the descriptor. Set the flag only
  after `closeSync` returns, or reset it in the catch.
- [nit] `src/stdlib/fs/file.ts:34` — the `IoError` carries `kind`, `code`, `path` and `message`
  (cause) but no fix hint, so the second-close error at `file.ts:138-143` says what happened and
  not what to do. Non-blocking: the brief mandates reusing the `read-at.ts` IoError shape, which
  has no `fix` field.
- [nit] `src/stdlib/fs/file.ts:82` — the handle exposes `closed` as a fourth field beside the
  brief's "path, mode, close". Documented in the header (`file.ts:16`) and it is what makes "a
  second close is refused" testable. No action.

## Scope check

In brief: `open(path, mode)` added in `src/stdlib/fs/file.ts:163`, returning
`Result<FileHandle, IoError>` in the `read-at.ts` shapes (`{tag:"ok",value}` / `{tag:"err",error}`
with `kind` not-found / invalid / io); `FileHandle` carries `path`, `mode`, `closed`, `close()`;
the three modes are "r", "w", "a" (the fs.md Key API's read/write/append) and any other string is
an `invalid` EINVAL IoError rather than being passed to the system; nothing throws — a missing
path is `not-found` ENOENT (`file.ts:126-131`). `tests/stdlib/fs/file-handle.test.ts` new and
covers the acceptance test plus modes and the `closed` flag; one `CHANGELOG.md` line. No
`docs/setu-plan/**` edits, no new dependency (only `node:fs`), no commented-out code, no TODO, no
clock or randomness. The sandbox-root check is left to the path layer, as read-at.ts does, and
the brief's open questions are answered and documented in the module header.

Lane checks: tsc build clean; `node --test dist/tests/stdlib/fs/file-handle.test.js` -> exit 0,
4 of 4 pass (open/close, refused second close, missing path ENOENT Result, unknown mode EINVAL,
directory-for-write io error, `closed` before/after).

## Verifier block (quoted)

```
WP-4.2.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/fs/file-handle.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/fs/file.js'`; `node --test dist/tests/stdlib/fs/file-handle.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/src/stdlib/fs/file.js'`
  after:  tests/stdlib/fs/file-handle.test.ts -> pass (exit 0, `# pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```
