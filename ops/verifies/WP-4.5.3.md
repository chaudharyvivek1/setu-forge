# WP-4.5.3 verify

- **Package:** WP-4.5.3 — Pass to a kernel (typecheck, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head 061f36bc)
- **Implementing commit:** 6f66e9ce (base 57b6cdc6)
- **Verified:** 2027-01-01, round 020, verify lane

```
WP-4.5.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/kernel-view.test.ts -> fail (as expected) — exit 1,
          `# tests 2 / # pass 0 / # fail 2`, first failure `not ok 1 - kernel-view: matmul runs
          on a view` (`Found \`buffer_view[float]\`, expected \`buffer[float]\`.`, E4004)
  after:  tests/stdlib/memory/kernel-view.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ 061f36bc

All 20 checks ok, result line `VERIFY PASSED`, exit 0: node >= 20 (v20.20.2); registry in sync;
docs/setu-plan consistent; docs outside the plan consistent; docs site links; public site; HEAD
authored as the owner; ledger valid (150 entries); tsc --noEmit; tsc build; node --test (2447
tests, 2441 pass, 6 skipped, 0 fail); fleet owner check; fleet metrics; diagnostic style + the
three catalogue sync checks; real-program token benchmark; determinism — byte-identical rebuild
4ad47cb0f12bac74bfd76d145e2b78744ec2c21259a59c4ee4cd6b6a172236fd. (`npm install` ran before the
gate — node_modules was absent in the fresh clone — so the gate's install step was a no-op.)

## Before / after evidence

- **Before:** clean worktree at 57b6cdc6 (6f66e9ce^) with `tests/stdlib/memory/kernel-view.test.ts`
  copied from 6f66e9ce and no change to `src/typecheck/check.ts`. `npm run build` -> exit 0 (the
  test compiles against the base: the view type of WP-4.5.1 and the type checker's E4004 already
  exist). `node --test dist/tests/stdlib/memory/kernel-view.test.js` -> exit 1,
  `# tests 2 / # pass 0 / # fail 2`:
  - `not ok 1 - kernel-view: matmul runs on a view` — the type check reports
    `{ code: 'E4004', title: 'Type mismatch in argument', detail: 'Found \`buffer_view[float]\`,
    expected \`buffer[float]\`.' }` where the test expects `[]`;
  - `not ok 2 - kernel-view: a view of the wrong element type is E4004` — the same E4004 detail,
    the assertion on the expected diagnostic list fails.
  So a view is not accepted where an owned buffer is expected at the base.
- **After:** on ai/phase-4-5 @ 061f36bc, `node --test dist/tests/stdlib/memory/kernel-view.test.js`
  -> exit 0, `# tests 2 / # pass 2 / # fail 0`: "kernel-view: matmul runs on a view" (the
  acceptance test — type-check half plus a runtime half over an arena buffer, asserting
  `view.bytes().buffer === parent.buffer`, no copy) and "kernel-view: a view of the wrong element
  type is E4004". Also covered by the gate's `node --test` run (2447 tests, 2441 pass, 0 fail).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- 6f66e9ce touches `src/typecheck/check.ts` (+39 lines: `unifyBufferViewArgument`, the argument
  position only — a `buffer_view[U]` argument is accepted where the parameter is `buffer[T]`
  when U unifies with T), `tests/stdlib/memory/kernel-view.test.ts` (new, 154 lines, 2 tests) and
  `CHANGELOG.md` (one line). No `docs/setu-plan/**` edit, no new diagnostic code (E4004 keeps its
  wording), no new dependency.
- The brief's note that no matmul/gemm kernel exists in `src/` or `tests/` is confirmed: the test
  uses the nearest existing helper and does not add a kernel library.
- Out of scope, untouched: the `buffer_view[T]` type (WP-4.5.1), the borrow rule and E6001
  (WP-4.5.2), the copy-count test (WP-4.5.4), the arena (4.1.2), the mapping (4.4.1), the tensor
  view (4.4.4), the thread pool (5.2).

## Verdict

**verified** — gate green, fails-before / passes-after proven on the acceptance test and the
wrong-element-type test, CLI runs.
