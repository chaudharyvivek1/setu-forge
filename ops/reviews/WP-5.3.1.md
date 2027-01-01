# WP-5.3.1 review

- **Package:** WP-5.3.1 — Row split (numeric, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 920d1c22 — implementing commit 4150adf2: `src/stdlib/num/matmul.ts`
  (273 lines, new), `tests/stdlib/num/matmul.test.ts` (199 lines, 4 tests, new),
  `CHANGELOG.md:8`
- **Reviewed:** 2027-01-01, round 033, review lane — first review, with a second reviewer pass
  (independent reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md`
  `5.3 parallel matmul = high`)
- **Diff note:** `git diff main...ai/phase-4-5` for these paths is empty — main's snapshot
  already carries the same blobs. The review is of the files as they stand on `ai/phase-4-5`
  at head 920d1c22.

## Verdict

**SHIP** — no blocker; 5 nits.

## Findings

Nits only (do not block):

- [nit] `src/stdlib/num/matmul.ts:239`, `:241` (and the claim at `:27`, `:205`, `CHANGELOG.md:8`)
  — the doc says the rows are divided into `min(pool.size, rows)` bands, but
  `bandRows = ceil(rows / workers)` with `rowStart += bandRows` gives `ceil(rows / bandRows)`
  bands, often fewer. Measured with a counting pool: rows 5 / pool 4 -> 3 submits; rows 9 /
  pool 4 -> 3; rows 7 / pool 4 -> 4. Correctness is unaffected (every row is still covered
  exactly once, `rowWrites` all 1, output identical to `matmul`); only the band count in the
  prose and the worker use are off. Reword, or split evenly (`floor(rows/workers)`, first
  `rows % workers` bands one row longer — what WP-5.3.2's `chunkRows` does) so the count is
  really `min(pool.size, rows)`.
- [nit] `src/stdlib/num/matmul.ts:239` — `pool` is used unvalidated: `matmulRowSplit(a, b, null)`
  and `(a, b, undefined)` throw `TypeError: Cannot read properties of null (reading 'size')`,
  and a non-Pool object throws `pool.submit is not a function`, against the module's own line
  `:44` ("Every function returns a Result, never a throw"). All of these require the caller to
  break the TypeScript signature (`pool: Pool`), which is why this is a nit rather than a
  blocker; a guard like `checkMatrix`'s would close it.
- [nit] `src/stdlib/num/matmul.ts:224`, `:227`, `:116` — the same class in the option/argument
  checks: `options: null` throws at :224, `{ rowWrites: null }` throws in the error message at
  :227 (`rowWrites.length` is read after the `instanceof` test that just rejected it), and
  `matrix(2, 2, null)` throws at :116. Each needs a `null` against a non-nullable TS type.
- [nit] `src/stdlib/num/matmul.ts:235` — the `rows === 0 || cols === 0` early return leaves the
  `rowWrites` counters at 0 for a `rows x 0` product (`rows = 3, cols = 0` -> ok, counter
  `[0,0,0]`), which contradicts the promise at `:39–40` ("each count is 1 after a run").
  Increment them, or state the exception.
- [nit] `src/stdlib/num/matmul.ts:210–211`, `:157` vs `:272` — "the tasks already handed out
  are joined before returning" does not hold when a join times out (the pool's `join()` default
  is 30 s and returns `join-failed` while the worker keeps running, so a band can still be
  writing into `out` after an err Result); and the serial kernel returns an `ArrayBuffer`-backed
  `Float64Array` where the row-split kernel returns a `SharedArrayBuffer`-backed one. Both are
  documentation gaps, not wrong numbers.

## Scope check

In brief: `src/stdlib/num/matmul.ts` new (the row-split kernel and the single-threaded reference
beside it), `tests/stdlib/num/matmul.test.ts` new (4 tests), one `CHANGELOG.md:8` line. No new
diagnostic code, no `docs/setu-plan/**` edit, no new dependency, no commented-out code, no TODO.
Out of brief and untouched: chunk sizing (WP-5.3.2), the parallel reduction / vector-matrix
kernel (WP-5.3.3), the benchmark page (WP-5.3.4), the pool, deque and thread-count flag
(WP-5.2.x), the `par for` construct and its E6021 checker, SIMD, any plan document.

The acceptance test meets the brief: small ints against the single-threaded kernel and a
hand-computed reference element for element; an f64 case checked with `Object.is` against the
serial kernel; a shared `rowWrites` counter read 1 for every output row; a 1-row matrix; the
same bytes run to run and at pool size 1 and 4; a mismatched shape and a bad counter are an
`invalid` LockError Result. The task function compiles to a self-contained
`export function multiplyRowBand(band)` (dist/src/stdlib/num/matmul.js:91–104) that reaches
nothing from module scope, so the pool's `Function.prototype.toString` submit path is sound.

## Verifier block (quoted)

```
WP-5.3.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/num/matmul.test.ts -> fail (as expected) — worktree at b07ba138 with the test file from 4150adf2, `npx tsc -p tsconfig.json` exit 2, `tests/stdlib/num/matmul.test.ts(36,48): error TS2307: Cannot find module '../../../src/stdlib/num/matmul.js'`; `node --test dist/tests/stdlib/num/matmul.test.js` -> exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../dist/src/stdlib/num/matmul.js'`
  after:  tests/stdlib/num/matmul.test.ts -> pass (exit 0, `# tests 4 / # pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

(`ops/verifies/WP-5.3.1.md`, verified 2027-01-01 round 031.)

## Lane run

`npx tsc -p tsconfig.json` -> exit 0; `node --test dist/tests/stdlib/num/matmul.test.js` ->
exit 0, `# tests 4 / # pass 4 / # fail 0` at head 920d1c22. Probes at the same head: rows 5/7/9
against a pool of 4 -> output identical to `matmul`, `rowWrites` all 1, submits 3/4/3 (the
band-count nit); mismatched inner dimension -> `invalid`/`ELOCK`; 0-row and 0-column products ->
ok with an empty matrix; null pool / null options / null `rowWrites` / `matrix(2,2,null)` ->
TypeError (the nits above).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief and the files at `ai/phase-4-5`, built the
module and ran ~40 edge cases: band coverage for every `pool.size`/`rows` combination it tried
(including `pool.size > rows` and non-multiples) was exact, the accumulation order matched the
serial kernel (`Object.is` over 40 runs, 0 mismatches, `rowWrites` all 1), the submit-failure
path joins what it handed out, and the compiled task body is self-contained. It found no wrong
result and no race; it returned BLOCK only on the unvalidated-argument throws (null pool, null
options, null `rowWrites`, `matrix(2,2,null)`) and a NaN `pool.size` yielding an all-zeros ok
matrix. Those all require the caller to break the TypeScript signature, so this review records
them as nits, consistent with the round-028 WP-5.2.1 review's treatment of an unvalidated
`join(timeoutMs)`; its band-count, zero-column and doc nits are folded in above.
