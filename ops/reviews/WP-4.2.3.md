# WP-4.2.3 review

- **Package:** WP-4.2.3 — read_at (stdlib-fs, phase 4, risk low)
- **Branch:** `ai/phase-4-5` @ 0e68cd6b — `src/stdlib/fs/read-at.ts` (177 lines), `tests/stdlib/fs/read-at.test.ts` (5 tests)
- **Reviewed:** 2027-01-01, round 022, review lane — first pass only (risk low,
  ROADMAP-PHASE-4-5.md:13 `4.2 std.fs | low`)
- **Re-review:** this package was blocked once (unguarded `closeSync` in the `finally`, review
  round 018) and fixed in fix round 2 (061f36bc); this pass is of the fixed file.

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/fs/read-at.ts:53–67` — `Result`, `IoErrorKind` and `IoError` are declared
  locally while the same shapes exist at `src/stdlib/io/cursor.ts:88–100` and
  `src/stdlib/path/index.ts:48`; the local `IoErrorKind` widens the cursor's with `"not-found"`
  and `"io"`. Not a new dependency (node builtins only, `:50`) and the brief puts no shared
  module in scope, so this is recorded for the integrate pass, not blocking. Fix (later): one
  shared `Result`/`IoError` module imported by fs, io and path.
- [nit] `src/stdlib/fs/read-at.ts:87–99` — `ioError(path, error, call)` takes a `call` label
  that every caller passes as `"read_at"` (`:132`, `:166`); the parameter is dead variation.
  Fix: drop it and spell the prefix in the format string.
- [nit] `src/stdlib/fs/read-at.ts:159–164` — the fill loop breaks on a 0-byte `readSync` and
  returns `buffer.slice(0, filled)` as `ok`, so a read that stops short of `want` is reported
  as a short read rather than an error. Documented at `:37–41` and tested
  (`tests/stdlib/fs/read-at.test.ts:101–122`), so it is the stated contract; recording that
  EOF and a truncated read are indistinguishable here.
- [nit] `tests/stdlib/fs/read-at.test.ts:124–143` — the "arguments are checked" test covers
  negative, fractional, `NaN` and `Infinity` offsets/lengths and a directory (`EISDIR`); a
  non-number argument (`readAt(path, "0", 4)`) is the one refusal shape it does not pin, though
  `Number.isInteger` at `read-at.ts:111` already refuses it.

## Scope check

In brief: `src/stdlib/fs/read-at.ts:110–174` — `readAt(path, offset, n) ->
Result<Uint8Array, IoError>`: argument checks `:111–126`, open `:129–133`, `fstat` and the
directory refusal `:136–144`, the past-the-end refusal `:146–153`, the bounded read
`:154–164`, the guarded close `:167–173`, and the brief's own alias `read_at` at `:177`.
Nothing throws out of the function: every failure path returns an `err` Result, and the
`finally` at `:168–172` swallows a failing `closeSync` (the defect blocked in round 018) with
the regression test `tests/stdlib/fs/read-at.test.ts:145–176` pinning it. No `mmap`, no cursor,
no writer, no path layer (out of scope, brief §6). One `CHANGELOG.md` line (CHANGELOG.md:22).
No `docs/setu-plan/**` edit, no new dependency (node:fs only), no TODO, no commented-out code,
no clock, no randomness.

Out of brief: none.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/fs/read-at.test.js` -> 5 of 5 pass, 0 fail (re-run at head 0e68cd6b).

## Verifier block (quoted)

```
WP-4.2.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/fs/read-at.test.ts (head copy, base source 1a49b074) -> fail (as expected)
          exit 1, `# tests 5 / # pass 4 / # fail 1`, `not ok 5 - read_at: a failing close does not
          throw out of readAt`, `error: 'EIO probe: close failed'` / `code: 'EIO'`
  after:  tests/stdlib/fs/read-at.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.2.3.md`, verified 2027-01-01 round 020.)
