# WP-4.4.1 review

- **Package:** WP-4.4.1 — mmap shim (stdlib-io, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` (package diff: `src/stdlib/io/mmap.ts` (new), `tests/stdlib/io/mmap.test.ts` (new), head a8582c49)
- **Reviewed:** 2027-01-01, round 019, review lane — first pass, then a second reviewer pass
  (reviewer sub-agent, high-risk tier, ROADMAP-PHASE-4-5.md:15 `4.4 mmap + GGUF reader = high`)

## Verdict

**BLOCK** — 2 blockers.

## Findings

- [blocker] `src/stdlib/io/mmap.ts:180` — `finally { closeSync(fd); }` is unguarded. If the close
  throws (EIO on a failing target, EBADF after a bad descriptor), the throw escapes `mmap()` and
  discards the `Result` already computed at `:151`, `:157–165`, `:176` or `:178`: the caller gets
  a thrown `Error` where the module promises `{tag:"ok"}` / `{tag:"err"}`. This breaks the
  quoted rule "Every function that can fail returns Result, never a panic" (fs.md, io.md) and
  the module's own line 36 ("Nothing here throws"). It is the same defect the WP-4.2.3 review
  blocked at `read-at.ts:168`, and the sibling is fixed: `src/stdlib/fs/read-at.ts:167–172` now
  wraps the close in `try { … } catch { /* the read result already decided the outcome */ }`.
  Fix: wrap line 180 the same way.
- [blocker] `src/stdlib/io/mmap.ts:190–191` — the `withMapping` doc comment promises "a release
  that fails on an ok body turns the result into that err", but the code at `:199–203` is
  `try { return use(mapping); } finally { unmap(mapping); }`: the `unmap` `Result` is discarded
  and can never change the value returned. It is reachable — the callback is handed the
  `Mapping` and may call `mapping.close()` itself, after which the `finally` `unmap` returns
  `err` `EBADF` (`:123–133`) that is silently dropped and the body's `ok` is returned as if the
  release had succeeded. Fix: either capture the body's result, call `unmap`, and return that
  err when the body was `ok` and the release failed, or change the comment to say the release
  result is discarded — and add the test that pins the chosen behaviour
  (`tests/stdlib/io/mmap.test.ts:116–141` has neither a missing-path call nor a body that closes
  the mapping).

Nits (do not block, fix with the blockers if cheap):

- [nit] `src/stdlib/io/mmap.ts:192–203` — `use` is not guarded: if the callback throws, the
  `finally` does release the mapping, but the throw propagates out of `withMapping`, which the
  header's blanket "Nothing here throws" (`:36`) does not qualify. Fix: qualify the header
  (module failures only) or catch around `use` and return an `io` err.
- [nit] `src/stdlib/io/mmap.ts:167–175` — a short read is silent: `size` comes from `fstatSync`
  (`:167`) but the view is built with `filled` (`:175`) and `MappedFile.size` is taken from the
  view (`:99`), so a file truncated between stat and read returns a shorter mapping as `ok`.
  Fix: document it, or return `kind: "io"` / `EIO` when `filled !== size`.
- [nit] `src/stdlib/io/mmap.ts:119` — `bytes()` returns the live view; "read-only" holds for the
  file (nothing is written back), not for the returned `Uint8Array`. Fix: one sentence in the
  doc comment.
- [nit] `tests/stdlib/io/mmap.test.ts:72` — the "view, not a copy" assertion is vacuous:
  `bytes()` returns the same object every call, so `again.value.buffer === bytes.value.buffer`
  holds for any implementation that caches one buffer. Fix: assert `again.value ===
  bytes.value`, or that a write through the view is visible on the next `bytes()` call.
- [nit] `tests/stdlib/io/mmap.test.ts:49–76` — the acceptance lines are otherwise covered: the
  first 16 bytes (`:61–63`), the whole file and `size` (`:64–66`), a missing path as an IoError
  Result and not a throw (`:78–92`, also a directory), release on `unmap` (`:74–75`) and at
  scope end on both the ok and the err path (`:116–141`). Nothing exercises the guarded-close
  path of blocker 1, which is expected for a `finally`.

## Scope check

In brief: `src/stdlib/io/mmap.ts` — `mmap(path)` returning `Result<Mapping, IoError>` in the
`read-at.ts` shape (`:29–30`, `:50` imports `IoError`/`Result`, does not redefine them), a
read-only `Mapping` with `path`, `size`, `closed`, `bytes()` and `close()` (`:53–64`, `:91–138`),
`unmap` (`:185–187`) and the `withMapping(path, use)` scope (`:192–204`); the shim reads the file
into one `Buffer` and hands out a `Uint8Array` view over it (`:168–175`) — the brief's "what is
the shim on" open question answered in the header (`:19–25`), no native addon, no new
dependency (only `node:fs`, `:48`). The acceptance test `tests/stdlib/io/mmap.test.ts` covers
the brief's four lines. One `CHANGELOG.md` line (CHANGELOG.md:12). No `docs/setu-plan/**` edit,
no TODO, no commented-out code, no clock or randomness; nothing from 4.4.2–4.4.4 (GGUF header,
tensor table, tensor view), 4.5 or the sandbox-root capability check is pulled in (`:40–46`).

Out of brief: none. The brief's metric "Platforms 2" is not met by a `node:test` file, but the
brief itself records the meaning of that metric as an open question (§7), so it is not a finding
against the diff.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/io/string-read.test.js dist/tests/stdlib/io/writer.test.js
dist/tests/stdlib/io/mmap.test.js` -> 12 of 12 pass, 0 fail (mmap 4 of 4).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given only `mmap.ts`, `mmap.test.ts`, the brief and
`read-at.ts`, returned **BLOCK, 2 blockers** and named the same two lines: the unguarded
`closeSync(fd)` at `:180` (citing the sibling's guarded close at `read-at.ts:167–172`) and the
`withMapping` doc/code mismatch at `:190–191` with the reachable `close()`-then-`unmap` path.
Its nits (callback throws through `withMapping`, silent short read, mutable view, vacuous
buffer-identity assertion, no scope test for a missing path) are the ones recorded above. Both
passes agree; the lane confirms the cited lines against the file at a8582c49.

## Verifier block (quoted)

```
WP-4.4.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/mmap.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/io/mmap.js'`; `node --test dist/tests/stdlib/io/mmap.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/src/stdlib/io/mmap.js'`
  after:  tests/stdlib/io/mmap.test.ts -> pass (exit 0, `# pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.4.1.md`, verified 2027-01-01 round 014.)
