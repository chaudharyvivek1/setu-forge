# Bug-fix — round 019

- **Package:** WP-4.2.3 — read_at (stdlib-fs, phase 4) — fix round 2
- **Branch:** `ai/phase-4-5`
- **Input:** `needs-fix` from the round-019 verify (`ops/verifies/WP-4.2.3.md`)

## Finding

- **no regression test** — the code fix (round 1, 1ae8a7a1) guards `closeSync` in the `finally` of
  `readAt` and is confirmed by probe, but nothing in the suite guards it: `tests/stdlib/fs/read-at.test.ts`
  was 4/4 green at the base f25fe978, so the unguarded close could come back with the gate still green.
  Needed: a case that makes `closeSync` fail and asserts `readAt(path, 1008, 16)` returns a Result
  instead of throwing — red at f25fe978, green at head.

## Fix

`tests/stdlib/fs/read-at.test.ts` only — one new case,
"read_at: a failing close does not throw out of readAt": patches the builtin `node:fs` CJS
`closeSync` to throw EIO, re-syncs the ESM named exports with `syncBuiltinESMExports()`, calls
`readAt(path, 1008, 16)` and asserts the ok Result with 16 bytes; the original `closeSync` is
restored in a `finally`. No change to `src/`, no plan edit, no existing test weakened.

- red at base f25fe978: `not ok 5 — error: 'EIO probe: close failed'` (`# tests 5 / # pass 4 / # fail 1`)
- green at head: `# tests 5 / # pass 5 / # fail 0`

## Gate

`bash tools/verify.sh` -> exit 0, `VERIFY PASSED` (all checks ok), run on the rebased head.

## Verdict

**fixed** — the surviving finding is cleared; package set `implemented` (back to verify).
