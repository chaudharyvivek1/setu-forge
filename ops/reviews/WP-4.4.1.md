# WP-4.4.1 review

- **Package:** WP-4.4.1 — mmap shim (stdlib-io, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` — files `src/stdlib/io/mmap.ts`, `tests/stdlib/io/mmap.test.ts`;
  fix round 1 = `0fa55d18` (base `63a2a495`). `git diff main...ai/phase-4-5` for these two
  paths is empty — main's snapshot already carries the same blobs as the branch, so the review
  is of the files as they stand on `ai/phase-4-5` plus `git show 0fa55d18`.
- **Reviewed:** 2027-01-01, round 024, review lane — re-review after the round-019 BLOCK, then a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  ROADMAP-PHASE-4-5.md:15 `4.4 mmap + GGUF reader = high`)

## Verdict

**SHIP** — 0 blockers. Both round-019 blockers are fixed.

## Prior blockers — closed

- [fixed] `src/stdlib/io/mmap.ts:180–184` — `closeSync(fd)` in the `finally` is now wrapped in
  `try { … } catch { /* the map result already decided the outcome */ }`, so a failing close can
  no longer throw and discard the Result already computed. Same shape as the sibling fix at
  `src/stdlib/fs/read-at.ts:167–172`.
- [fixed] `src/stdlib/io/mmap.ts:196–213` — `withMapping` now captures the body's result, calls
  `unmap`, and returns the release err when the body was `ok` and the release failed — matching
  the doc comment at :192–195. Pinned by the new test at `tests/stdlib/io/mmap.test.ts:143–157`
  ("a release that fails on an ok body turns the result into that err", EBADF).

## Findings

No blockers.

Nits (do not block):

- [nit] `src/stdlib/io/mmap.ts:36` — the header says "Nothing here throws." while `withMapping`
  rethrows a callback exception at :208 (after releasing the mapping). Fix: qualify the header.
- [nit] `src/stdlib/io/mmap.ts:167–175` — a short read is silent: `size` comes from `fstatSync`
  but the view is built over `filled`, so a file truncated between stat and read returns a
  shorter mapping as `ok`. Fix: document it, or return an `io`/`EIO` err when `filled !== size`.
- [nit] `src/stdlib/io/mmap.ts:119` — `bytes()` returns the live view; "read-only" holds for the
  file, not for the returned `Uint8Array`. Fix: one sentence in the doc comment.
- [nit] `tests/stdlib/io/mmap.test.ts:72` — the "view, not a copy" assertion is vacuous
  (`bytes()` returns the same object on every call). Fix: assert identity, or that a mutation
  through the view is visible on the next `bytes()` call.

## Scope check

In brief. `mmap(path)` → `Result<Mapping, IoError>` in the `read-at.ts` Result shape; a read-only
`Mapping` with `bytes()`, `size`, `closed`, `close()`; `unmap`; `withMapping(path, use)` releasing
at scope end. No native addon, no new dependency (`node:fs` only), one CHANGELOG line
(`CHANGELOG.md:15`), no `docs/setu-plan/**` edit, no TODO or commented-out code, nothing from
WP-4.4.2/4.4.3/4.4.4 or branch 4.5 pulled in. The brief's metric "Platforms 2" is recorded as an
open question in the brief itself (§7), not a finding.

## Test evidence

Quoted from `ops/verifies/WP-4.4.1.md` (verified 2027-01-01, round 023, branch `ai/phase-4-5`,
implementing commit `0fa55d18`):

```
WP-4.4.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/mmap.test.ts -> fail (as expected) — `node --test dist/tests/stdlib/io/mmap.test.js` -> exit 1, `# tests 5 / # pass 4 / # fail 1`, first failure `not ok 5 - mmap: a release that fails on an ok body turns the result into that err` (AssertionError: 'ok' !== 'err')
  after:  tests/stdlib/io/mmap.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

The gate: 20 of 20 checks ok, `VERIFY PASSED`, `node --test` 2453 tests / 2447 pass / 0 fail,
byte-identical determinism rebuild.

## Second reviewer pass

Agrees: **SHIP**, same nits. Adversarial probes against the built module: a missing path, a
directory (EISDIR), a dangling symlink, an over-long name, an empty file, `/dev/null`,
`/proc/self/mem` — all returned Results, none threw; `withMapping` on a missing path returns the
err without calling the body; a body that closes the mapping and returns `ok` yields the release
err; a throwing body releases the mapping and rethrows; a double `unmap` is err EBADF; 200
map/close cycles leaked 0 fds; a write through the returned view does not reach the file on disk.
