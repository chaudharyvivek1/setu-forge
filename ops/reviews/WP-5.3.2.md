# WP-5.3.2 review

- **Package:** WP-5.3.2 — Chunk sizing (numeric, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ 1b8e811d — `src/stdlib/num/chunk.ts` (new, 115 lines),
  `tests/stdlib/num/chunk.test.ts` (new, 4 tests), `CHANGELOG.md` one line. No prior review.
- **Reviewed:** 2027-01-01, round 036, review lane — with a second reviewer pass (independent
  reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md` `5.3 parallel matmul = high`)
- **Diff note:** `git diff main...ai/phase-4-5` is cumulative over the whole branch; the files
  land in commit 50da93be after the integrate lane's rebase. This review is of
  `src/stdlib/num/chunk.ts` and its test at head 1b8e811d.

## Verdict

**SHIP** — no blocker; nits only.

## Findings

Nits only (do not block):

- [nit] `src/stdlib/num/matmul.ts:239-241` (with `:53-55`) — the brief's premise
  (`ops/briefs/WP-5.3.2.md:31-32`, "WP-5.3.1 (`src/stdlib/num/matmul.ts`) calls it") is false:
  matmul.ts imports only `fs/read-at.js` and `sync/pool.js` (`:57-58`), no file in `src/` imports
  `chunk.ts`, and matmul keeps its own `bandRows = Math.ceil(rows / workers)` split (already
  flagged at `ops/reviews/WP-5.3.1.md:29`). Not a blocker against this brief — the row-split
  kernel is explicitly out of scope (`ops/briefs/WP-5.3.2.md:47-49`, echoed at `matmul.ts:53-55`)
  and matmul.ts is not in Files to touch — but chunkSize/chunkRows are unused today: open a
  wiring follow-up that makes `matmulRowSplit` call `chunkRows`.
- [nit] `src/stdlib/num/chunk.ts:89` — `chunkSize(0, workers)` returns `ok(0)` against the
  brief's "a computed chunk is never 0"; internally consistent with `chunkRows(0, ·) = []`
  (`:103`, asserted at `tests/stdlib/num/chunk.test.ts:79-80`), so document that `chunkSize` is
  meaningless at 0 rows and `chunkRows` is the entry point.
- [nit] `src/stdlib/num/chunk.ts:86-91` vs `:100-114` — `chunkSize` is `ceil(rows / n)` (largest
  chunk), not a uniform stride; `chunkRows` is the authoritative split (10 rows / 4 workers ->
  3,3,2,2). Say so, or the next caller re-derives the uneven split this package fixes.
- [nit] `tests/stdlib/num/chunk.test.ts:43-49`, `:82-94` — the "counts differ by at most one"
  spread and contiguity are asserted only for 512/4 and 512/8; the 1..40 loop checks count,
  non-empty and last-end but not the spread. Add them inside the loop.
- [nit] `src/stdlib/num/chunk.ts:30-32` — asserts the chunk "is the unit the WP-5.2.2
  work-stealing deque hands out", but `WorkStealingDeque` (`src/stdlib/sync/deque.ts:155`) is
  imported nowhere else in `src/`; the brief's static-vs-dynamic open question
  (`ops/briefs/WP-5.3.2.md:55-56`) is still unanswered — soften to "will be".
- [nit] `CHANGELOG.md:9` — "the first `rows % workers` bands one row longer" should read
  `rows % min(workers, rows)`; the code (`chunk.ts:104-106`) is correct.
- [nit] `ops/verifies/WP-5.3.2.md:4-6` — cites head a3a357c4, commit 347b477f and base 2454e5f6,
  none of which exist after the rebase (the files land in 50da93be); traceability only.
- [nit] `ops/briefs/WP-5.3.2.md:31-32` — "no `src/stdlib/num/` directory exists" is stale:
  matmul.ts (WP-5.3.1) already sits at that path.

## Scope check

In brief: `src/stdlib/num/chunk.ts` new (`chunkSize(rows, workers)` and
`chunkRows(rows, workers)` returning `Result<…, LockError>`), `tests/stdlib/num/chunk.test.ts`
new (the acceptance test "chunk sizing: no worker starves on a 512-row matmul" plus the
fewer-rows, 0-rows and bad-argument cases), `CHANGELOG.md` one line. The rule matches the
brief: `min(workers, rows)` bands, `floor(rows / n)` each with the first `rows % n` one row
longer; 512/4 -> 128, 512/8 -> 64, 3/8 -> three chunks of 1, 0 rows -> no chunks; a bad
argument (zero workers, negative / fractional / NaN rows) is an `invalid` / `ELOCK` LockError
Result, never a throw; pure and deterministic. No `docs/setu-plan/**` edit, no new dependency,
no commented-out code, no TODO, no new E-code. Out of brief and untouched: the row-split kernel
(WP-5.3.1), parallel reduction (WP-5.3.3), the benchmark page (WP-5.3.4), the pool and deque
(WP-5.2.x), WP-5.1.x.

## Verifier block (quoted)

```
WP-5.3.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/num/chunk.test.ts at 2454e5f6 (347b477f^, worktree, head test copied in)
          -> fail (as expected): npx tsc -p tsconfig.json exit 2, 17 errors, first
          `tests/stdlib/num/chunk.test.ts(31,38): error TS2307: Cannot find module
          '../../../src/stdlib/num/chunk.js' or its corresponding type declarations.`;
          node --test exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
          '/scratch/work/wt-532/dist/src/stdlib/num/chunk.js'`, `# tests 1 / # pass 0 / # fail 1`
  after:  tests/stdlib/num/chunk.test.ts at head a3a357c4 -> pass (exit 0,
          `# tests 4 / # pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

(`ops/verifies/WP-5.3.2.md`, verified 2027-01-01 round 034.)

## Lane run

At head 1b8e811d: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/num/chunk.test.js` -> 4 tests / 4 pass / 0 fail (with thread-flag.test.js:
10/10).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the verify block and the files at
`ai/phase-4-5`, brute-forced 0..300 rows × 11 worker counts against the rule with zero
violations (count = min(workers, rows), no empty/zero chunk, contiguous coverage of [0, rows),
spread ≤ 1, largest chunk === chunkSize), checked the bad-argument Results never throw,
rebuilt and ran 4/4, and returned **SHIP** with the nits above (including the matmul wiring
follow-up). Verdict folded in: SHIP.
