# implement — round 019

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` (on `ai/phase-4-5`, after
`git fetch origin && git checkout ai/phase-4-5 && git pull`) returned WP-4.5.3 (pass to a kernel,
branch 4.5, risk high) and WP-4.5.4 (copy-count test, branch 4.5, risk high). A high-risk package
takes the run alone, so WP-4.5.3 is this run's one package; WP-4.5.4 is left for the next run.

Note: origin/ai/phase-4-5 was rewritten twice while this run was in flight (round 019 merged
WP-4.3.1, WP-4.3.3, WP-4.3.4, WP-4.4.1). The run's commit was rebased onto the newest tip
(`57b6cdc6`) before the push.

## WP-4.5.3 — Pass to a kernel

- status: `briefed` -> `in-progress` -> `implemented` (cycle 19)
- commit: `6f66e9ce` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in
  the `chore(ledger)` commit that follows it
- files: `src/typecheck/check.ts` (edit, +38 lines), `tests/stdlib/memory/kernel-view.test.ts`
  (new, 2 tests), `CHANGELOG.md` (one line)
- test: `tests/stdlib/memory/kernel-view.test.ts` — "kernel-view: matmul runs on a view" (the
  acceptance test: a type-check half and a runtime half) and "kernel-view: a view of the wrong
  element type is E4004"
- failing-first evidence: `node --test dist/tests/stdlib/memory/kernel-view.test.js` on the
  unmodified checker — 0 of 2 pass, the acceptance test failing with exactly
  `E4004: Found \`buffer_view[float]\`, expected \`buffer[float]\`.`; after the change 2 of 2
  pass, and the full suite is 2446 tests, 2440 pass, 0 fail, 6 skipped.
- what it is: the type checker has no notion of a buffer, so the package gives it one rule in
  the argument position only. An argument of type `buffer_view[U]` is accepted where the
  parameter is the owned `buffer[T]` when `U` unifies with `T` — "Kernels accept views as well
  as owned buffers". The hook is `unifyBufferViewArgument(found, expected, substitution)` in
  `src/typecheck/check.ts`, a pure module-level helper called first by `Checker.unifyArgument`
  (the one path both the positional and the named-argument call checks go through). It resolves
  both types under the current substitution, requires `buffer_view` and `buffer` each with
  exactly one type argument, unifies the element types with the existing `unify`, and returns
  the updated substitution; anything else returns `null` and the ordinary `unify` +
  `reportMismatch("E4004", …)` runs unchanged.
- the rule is one-way: a `buffer[T]` passed where a `buffer_view[T]` is expected stays E4004;
  a view of the wrong element type reports the existing E4004 with the existing wording
  (`Found \`buffer_view[int]\`, expected \`buffer[float]\`.`). No new diagnostic code, no new
  wording, no new state, no change to the call's result type. Let-binding unification, returns
  and assignment are untouched.
- the runtime half of the acceptance test: a 2x2 Float64 matvec over 32 bytes in an arena block
  (`createArena`), run twice over the same weights — once on the owned parent and once on
  `bufferView(parent, 0, 32).bytes()` — the two results deepEqual, and no copy:
  `view.bytes().buffer === parent.buffer`, with a write to the parent showing through the view.
- no matmul/gemm kernel exists anywhere in `src/` or `tests/` (the brief said so, and it is
  true on this tree): the matmul the test runs is a small test-local helper inside the test
  file. No kernel library was invented, no dependency added, `docs/setu-plan/**` untouched.
- gate: `bash tools/verify.sh` exit 0 on the branch — 20 checks ok, 2446 tests, 0 fail,
  byte-identical rebuild.
