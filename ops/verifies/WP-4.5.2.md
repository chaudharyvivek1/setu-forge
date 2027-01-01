# WP-4.5.2 verify

- **Package:** WP-4.5.2 — Borrow rules (typecheck, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head a64e757a)
- **Implementing commit:** 784adcfd (base b0d23dba)
- **Verified:** 2027-01-01, round 019, verify lane

```
WP-4.5.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/ownership/view-borrow.test.ts -> fail (as expected) — exit 1, `# tests 2 / # pass 0 / # fail 2`, first failure `not ok 1 - borrow rules: an escaping view reports` (`the view is a borrow of its parent`, `0 !== 1`)
  after:  tests/ownership/view-borrow.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ a64e757a

All 20 checks ok, result line `VERIFY PASSED`, exit 0. Checks: node >= 20 (v20.20.2);
registry in sync; docs/setu-plan consistent; docs outside the plan consistent; docs site links;
public site; HEAD authored as the owner; ledger valid (150 entries); tsc --noEmit; tsc build;
node --test (2444 tests, 2438 pass, 6 skipped, 0 fail); fleet owner check; fleet metrics;
diagnostic style + the three catalogue sync checks; real-program token benchmark; determinism —
byte-identical rebuild 05696a3c58df261dad0b2ef07de55dee97e5b0b8cfb4d42e1e36a04e1df528f3.
(`npm install` ran before the gate — node_modules was absent in the fresh clone — so the gate's
install step was a no-op.)

## Before / after evidence

- **Before:** clean worktree at base b0d23dba (784adcfd^) with
  `tests/ownership/view-borrow.test.ts` copied from 784adcfd and no change to
  `src/ownership/check.ts`. `npx tsc -p tsconfig.json` -> exit 0 (the test compiles against the
  base: `checkOwnershipSource` and `OwnershipDiagnosticCode` already exist). Then
  `node --test dist/tests/ownership/view-borrow.test.js` -> exit 1, `# tests 2 / # pass 0 /
  # fail 2`; first failure `not ok 1 - borrow rules: an escaping view reports`,
  `ERR_ASSERTION: the view is a borrow of its parent — 0 !== 1`; the second is
  `not ok 2 - borrow rules: a view is a shared borrow of its parent`,
  `deepStrictEqual: [] vs ['E6002']`. No view-borrow rule at the base.
- **After:** on ai/phase-4-5 @ a64e757a, `node --test dist/tests/ownership/view-borrow.test.js`
  -> exit 0, `# tests 2 / # pass 2 / # fail 0`: "borrow rules: an escaping view reports" (the
  acceptance test, the four cases: view read inside the owner's block accepted and 1 borrow
  counted; view returned from the function that owns the parent -> E6001, through a binding
  and directly; view bound outside the owner's block -> E6001; view used after the owner is
  dropped -> E6001, both after the block ends and of a temporary) and "borrow rules: a view is
  a shared borrow of its parent" (mutation of a viewed parent -> E6002, move -> E6005, view of
  a parameter may be returned, two views of one parent accepted). Also covered by the gate's
  `node --test` run (2444 tests, 2438 pass, 0 fail).

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- Files changed by 784adcfd: `src/ownership/check.ts` (+52 lines: `VIEW_OPERATIONS`
  (`bufferView`, `buffer_view`), `isViewCall`, `viewOfTemporary`, `reportTemporaryView`, and the
  view treated as a shared borrow of its parent in `borrowOperation`),
  `tests/ownership/view-borrow.test.ts` (new, 177 lines, 2 tests / 4 acceptance cases),
  `CHANGELOG.md` (one line). No `docs/setu-plan/**` edit, no new diagnostic code (E6001 and its
  wording are the existing ones), no new dependency.
- Out of scope, untouched: `src/stdlib/memory/view.ts` (WP-4.5.1, the view type the brief
  depends on — it exists), the arena, the mapping, the tensor view, the WP-4.5.3 / WP-4.5.4
  escape cases, the phase 5 concurrency checks.
- The brief's open questions (surface syntax for a view, how the checker recognises a view
  constructor, whether a view of a parameter may escape) are answered in the implement report
  (`ops/runs/round-018/implement.md`): the call `bufferView(parent, offset, length)` is read by
  name, as `borrow`/`borrow_mut` are; a view of a parameter may be returned; E6001 keeps its
  existing record and wording.

## Verdict

**verified** — gate green, fails-before / passes-after proven, CLI runs.
