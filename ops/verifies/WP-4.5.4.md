# WP-4.5.4 verify

- **Package:** WP-4.5.4 — Copy-count test (typecheck, phase 4)
- **Branch:** `ai/phase-4-5` (shared branch, head cac0a470)
- **Implementing commit:** 4d69871f (base 9978170a)
- **Verified:** 2027-01-01, round 021, verify lane

```
WP-4.5.4 verify
  gate: bash tools/verify.sh -> exit 0 (21 of 21 checks ok)
  before: tests/stdlib/memory/copy-count.test.ts -> fail (as expected) — the test file and
          src/stdlib/memory/copy-count.ts do not exist at 9978170a; `node --test
          dist/tests/stdlib/memory/copy-count.test.js` -> exit 1,
          `Could not find '.../dist/tests/stdlib/memory/copy-count.test.js'`
  after:  tests/stdlib/memory/copy-count.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

## Gate — `bash tools/verify.sh` on ai/phase-4-5 @ cac0a470

All 21 checks ok, result line `VERIFY PASSED`, exit 0: node >= 20 (v20.20.2); registry in sync;
docs/setu-plan consistent; docs outside the plan consistent; docs site links; public site; HEAD
authored as the owner (Vivek Chaudhary <vivekchaudhary.b@gmail.com>); ledger valid (150
entries); npm install (node_modules absent in the fresh clone); tsc --noEmit; tsc build;
node --test (2453 tests, 2447 pass, 6 skipped, 0 fail); fleet owner check; fleet metrics;
diagnostic style + the three catalogue sync checks; real-program token benchmark; determinism —
byte-identical rebuild d3a41ee7533ff94052f861172983017624751780311f0e62c88b8e08fa82bbd6.

The gate's `node --test` run includes the two new tests:
`ok 1697 - copy-count: zero copies in the forward pass` and
`ok 1698 - copy-count: an allocating read is counted`.

## Before / after evidence

- **Before:** checked out 9978170a (4d69871f^) in the clone. Neither
  `src/stdlib/memory/copy-count.ts` nor `tests/stdlib/memory/copy-count.test.ts` exists there
  (`ls`: No such file or directory for both). `npm run build` -> exit 0. `node --test
  dist/tests/stdlib/memory/copy-count.test.js` -> exit 1,
  `Could not find '/scratch/work/setu-forge/dist/tests/stdlib/memory/copy-count.test.js'` —
  there is no copy counter and no copy-count test at the base, so the acceptance test is red.
- **After:** on ai/phase-4-5 @ cac0a470, `node --test
  dist/tests/stdlib/memory/copy-count.test.js` -> exit 0, `# tests 2 / # pass 2 / # fail 0`:
  - `copy-count: zero copies in the forward pass` — a 2-tensor GGUF fixture is written to a
    temp file, mapped with `mmap`, parsed with `parseTensorTable`, each weight read through a
    `tensorView` wrapped in a `bufferView` over the mapping; `copyCount()` is 0,
    `copySites()` is `[]`, and the logits `[-4, 5.25]` match the reference pass over a copied
    `Float64Array`;
  - `copy-count: an allocating read is counted` — `Arena.read` and `HeapAllocator.read` each
    record a copy with their call site (`arena.read(...)`, `allocator.read(...)`), a view read
    records nothing, `resetCopyCount` clears the count and the sites.

## Code run

- `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0).
- No other command is named by the brief.

## Scope check

- 4d69871f touches `src/stdlib/memory/copy-count.ts` (new, 63 lines: `recordCopy`, `copyCount`,
  `copySites`, `resetCopyCount`), `src/stdlib/memory/arena.ts` (+3, one `recordCopy` line in
  `Arena.read`), `src/stdlib/memory/allocator.ts` (+3, one `recordCopy` line in
  `HeapAllocator.read`), `tests/stdlib/memory/copy-count.test.ts` (new, 242 lines, 2 tests) and
  `CHANGELOG.md` (one line). No `docs/setu-plan/**` edit, no new diagnostic code, no new
  dependency.
- The brief's open questions stand and are recorded, not answered: no 10M model, no GGUF fixture
  and no forward-pass kernel exists in the repo, so the test builds a 2-tensor, 2x2 F32 fixture
  in-test and a test-local matvec rather than inventing a model file. The acceptance line "Test
  passes on the 10M model" is therefore met on the test-local fixture only; this is a scope
  limitation recorded by the brief, not a failing check.
- Out of scope, untouched: the view type (WP-4.5.1), the borrow rule (WP-4.5.2), the kernel
  view rule (WP-4.5.3), the mapping (WP-4.4.1), the GGUF header / tensor table (WP-4.4.2,
  WP-4.4.3), the tensor view (WP-4.4.4), threads (WP-5.x).

## Verdict

**verified** — gate green, fails-before / passes-after proven on the acceptance test, CLI runs.
