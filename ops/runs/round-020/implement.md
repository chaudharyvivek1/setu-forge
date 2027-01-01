# implement — round 020

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` (on `ai/phase-4-5`, after
`git fetch origin && git checkout ai/phase-4-5 && git pull`) returned WP-4.5.4 (copy-count test,
branch 4.5, risk high) and WP-5.1.1 (thread spawn and join, branch 5.1, risk high). Both are
high-risk, so a run takes one package only: WP-4.5.4 is this run's package; WP-5.1.1 is left
for the next run.

Note: origin/ai/phase-4-5 moved while this run was in flight (round 020 reports, `9978170a`).
The run's commit was rebased onto that tip before the push.

## WP-4.5.4 — Copy-count test

- status: `briefed` -> `in-progress` -> `implemented` (cycle 20)
- commit: `4d69871f` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in the
  `chore(ledger)` commit that follows it
- files: `src/stdlib/memory/copy-count.ts` (new, the copy counter), `src/stdlib/memory/arena.ts`
  (edit, +2: `recordCopy` in `Arena.read`), `src/stdlib/memory/allocator.ts` (edit, +2:
  `recordCopy` in `HeapAllocator.read`), `tests/stdlib/memory/copy-count.test.ts` (new, 2 tests),
  `CHANGELOG.md` (one line)
- test: `tests/stdlib/memory/copy-count.test.ts` — "copy-count: zero copies in the forward pass"
  (the acceptance test) and "copy-count: an allocating read is counted"
- failing-first evidence: `node --test dist/tests/stdlib/memory/copy-count.test.js` before the
  counter — 0 of 1, `ERR_MODULE_NOT_FOUND` for `dist/src/stdlib/memory/copy-count.js` (and tsc
  TS2307 on the import); after the change 2 of 2 pass, and the full suite is 2449 tests, 2443
  pass, 0 fail, 6 skipped.
- what it is: a process-wide copy counter the test can read — `recordCopy(site)`, `copyCount()`,
  `copySites()`, `resetCopyCount()` in `src/stdlib/memory/copy-count.ts`. The two stdlib reads
  that allocate a new buffer (`buffer.slice`) record a copy with their call site: `Arena.read`
  and `HeapAllocator.read`. A view read is a `subarray` over the parent and records nothing —
  `bufferView(...).bytes()`, `tensorView(...).bytes()`, `Arena.view`, `HeapAllocator.view`. No
  other stdlib module was touched; no dependency added; `docs/setu-plan/**` untouched.
- the acceptance test: a two-tensor GGUF fixture (2x2 F32 weights each) written to a temp file
  and mapped with `mmap` (WP-4.4.1), the tensor table parsed (WP-4.4.3), each weight a
  `tensorView` (WP-4.4.4) wrapped in a `bufferView` (WP-4.5.1); a test-local matvec reads the
  weights straight out of the mapping (asserting `window.bytes().buffer === bytes.buffer`); the
  copy counter stays 0 with no recorded call site, and the logits `[-4, 5.25]` match the
  reference run computed from a copied `Float64Array` of the same weights.
- the second test is the negative control: an `Arena.read` and a `HeapAllocator.read` each
  record one copy with their site (`arena.read(ptr=…, length=…)`, `allocator.read(…)`), a view
  of the same block records nothing, and `resetCopyCount` clears count and sites.
- brief open questions recorded, not answered: the 10M model the acceptance line names is not in
  the repo, and no forward pass or matmul kernel exists in `src/` — the fixture is a small
  test-local model, as the brief says to report rather than invent a model file. "Tests 1" is
  read as the one acceptance test file (two test cases, one acceptance + one control).
- gate: `bash tools/verify.sh` exit 0 on the branch — 20 checks ok, 2449 tests, 0 fail,
  byte-identical rebuild (`759db2f4…f6cb0fc`).
