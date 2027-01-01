# WP-5.3.3 review

- **Package:** WP-5.3.3 — Parallel reduction (numeric, phase 5, risk **high**)
- **Branch:** `ai/phase-4-5` @ cd89e98c — `src/stdlib/num/reduce.ts` (new, 394 lines),
  `tests/stdlib/num/reduce.test.ts` (new, 4 tests), `CHANGELOG.md` one line. No prior review.
- **Reviewed:** 2027-01-01, round 037, review lane — with a second reviewer pass (independent
  reviewer sub-agent, high-risk tier, `ops/ROADMAP-PHASE-4-5.md` `5.3 parallel matmul = high`)
- **Diff note:** `git diff main...ai/phase-4-5` is cumulative over the whole branch and shows no
  hunk for this package: `reduce.ts` and its test land inside the merge-base commit 50da93be
  together with `matmul.ts`, `chunk.ts` and `pool.ts`, so the branch head and `main` carry the
  same bytes. This review is of `src/stdlib/num/reduce.ts` and its test at head cd89e98c.

## Verdict

**SHIP** — no blocker; nits only.

## Findings

Nits only (do not block):

- [nit] `src/stdlib/num/reduce.ts:346` — `options: MatVecOptions = {}` covers `undefined` only:
  `matVecParallel(m, v, pool, null)` throws `TypeError: Cannot read properties of null (reading
  'rowWrites')` against the module's own line `:53` ("Every function returns a Result, never a
  throw"). Same class as `ops/reviews/WP-5.3.1.md:31-38`, where this reviewer ruled the identical
  gap in `matmul.ts:224` a nit because it needs a caller to break the TypeScript signature. Fix:
  `const opts = options ?? {};` before reading `rowWrites`.
- [nit] `src/stdlib/num/reduce.ts:349` — the invalid-`rowWrites` message reads
  `rowWrites.length` after the `instanceof` test that just rejected it, so
  `{ rowWrites: null }` throws instead of returning the `invalid` LockError it was meant to
  produce (reproduced at head). Fix: test `rowWrites === null` first and drop `.length` from the
  message.
- [nit] `src/stdlib/num/reduce.ts:133` — `vector(3, null)` throws on `data.length`, though the
  doc comment at `:124-126` promises an `invalid` Result; the sibling guards `checkVector:143`,
  `checkMatrix:157`, `checkPool:171` all handle `null` explicitly. Fix: reject a `data` that is
  not array-like before touching `.length`.
- [nit] `src/stdlib/num/reduce.ts:164`, `:356`, `:132` — a shape whose element count cannot be
  allocated (`rows = 2**40, cols = 0`) passes `isCount` and then throws a `RangeError` from the
  allocation; `matVec` throws identically, so parity with the reference holds.
- [nit] `src/stdlib/num/reduce.ts:136-137` — `vector` coerces non-number elements silently
  (`vector(3, ["a","b","c"])` -> three NaNs) while `checkVector` is strict about the shape.
- [nit] `tests/stdlib/num/reduce.test.ts:180-208` — the test titled "a bad argument is an invalid
  LockError Result, never a throw" covers length mismatches and a negative length only: no bad
  pool, no null options, no null `rowWrites`, and the `rowWrites` option (`reduce.ts:347-354`,
  `:315`) is never exercised. Add those cases.
- [nit] `ops/briefs/WP-5.3.3.md:19` (with `:45-46`) — the brief asks for "the doc update" and in
  the same breath forbids editing `docs/setu-plan/**`; `docs/setu-plan/03-stdlib/num.md` names
  neither `dot` nor `matVec`. The CHANGELOG line is present; record the resolution in the run
  note so the next verify does not read it as a missing deliverable.
- [nit] `ops/briefs/WP-5.3.3.md:31-32` — the premise "the WP-5.3.1 row-split kernel as its
  caller" is false: `src/stdlib/num/matmul.ts:57-58` imports only `fs/read-at.js` and
  `sync/pool.js`, nothing imports `reduce.ts`. Same follow-up already open at
  `ops/reviews/WP-5.3.2.md:29-35`.
- [nit] `ops/verifies/WP-5.3.3.md:5-7` — cites implementing commit 760850c9 and base b82bcf5e;
  neither object exists in the repository after the rebase (the files land in 50da93be), so the
  "before" worktree cannot be re-cut from the named commit. Traceability only.
- [nit] `src/stdlib/num/reduce.ts:88` — the `rowWrites` option is scope the brief's scope line
  does not ask for; it is E6021-safe (each band `Atomics.add`s only its own row index, counter
  reads 1 per row) and deterministic, so this is scope creep, not a defect.
- [nit] `src/stdlib/num/reduce.ts:251-252`, `:359-360` — `sharedCopy` copies the whole input into
  a fresh SharedArrayBuffer on every call (O(rows*cols) on the caller thread). Not a correctness
  defect.

## Scope check

In brief: `src/stdlib/num/reduce.ts` new — `vector`, `dot` (the single-threaded reference),
`dotParallel` (elements split into `min(pool.size, length)` contiguous bands over the WP-5.2.1
pool, one band per task, per-worker partials summed in band order after the join — no shared
accumulator, E6021), `matVec` (reference, `out[i] = dot(row i, v)`) and `matVecParallel` (output
rows split across the pool, each band writing only its own rows of one shared output buffer);
`tests/stdlib/num/reduce.test.ts` new (the acceptance test "parallel reduction: parity within
1e-5" plus determinism, empty/1-element/more-workers-than-rows, and the bad-argument case);
`CHANGELOG.md` one line. No `docs/setu-plan/**` edit, no new dependency, no commented-out code,
no TODO, no new E-code. Out of brief and untouched: the row split (WP-5.3.1), chunk sizing
(WP-5.3.2), the benchmark page (WP-5.3.4), the pool and `-t` flag (WP-5.2.x), WP-5.1.x, the
`par for` checker (E6021), atomics (WP-5.4.x).

## Verifier block (quoted)

```
WP-5.3.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok, VERIFY PASSED, no GATE FAILED line)
  before: tests/stdlib/num/reduce.test.ts at b82bcf5e (760850c9^, worktree, head test copied in)
          -> fail (as expected): npx tsc -p tsconfig.json exit 2, first
          `tests/stdlib/num/reduce.test.ts(36,66): error TS2307: Cannot find module
          '../../../src/stdlib/num/reduce.js' or its corresponding type declarations.`;
          node --test exit 1, `Error [ERR_MODULE_NOT_FOUND]: Cannot find module
          '/scratch/work/wt-533/dist/src/stdlib/num/reduce.js'`, `# tests 1 / # pass 0 / # fail 1`
  after:  tests/stdlib/num/reduce.test.ts at head a3a357c4 -> pass (exit 0,
          `# tests 4 / # pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4 (exit 0)
  failed checks: none
```

(`ops/verifies/WP-5.3.3.md`, verified 2027-01-01 round 034.)

## Lane run

At head cd89e98c: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/num/reduce.test.js` -> 4 tests / 4 pass / 0 fail.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the verify block and the files at
`ai/phase-4-5`, rebuilt and ran 4/4, re-checked build determinism (dist hash identical across
two builds), and probed the kernel: `matVecParallel` vs `matVec` over a 337 x 129 float input
20 times — 0 mismatching rows, bit-identical; `dotParallel` vs `dot` over 4096 elements 20 times
— maxdiff 4.66e-15, one distinct result across all runs (deterministic); 8 overlapping
`matVecParallel` calls on one pool — 0 bad rows; an earlier result buffer is not mutated by a
later call (no task outlives the call); a mid-flight `shutdown()` gives a `shutdown` err Result,
not a throw; the submit-failure path joins the jobs already handed out. It returned **BLOCK** on
the three null-input throws (`reduce.ts:346`, `:349`, `:133`). This reviewer overruled those to
nits on the repo's own precedent at `ops/reviews/WP-5.3.1.md:31-38`, which ruled the identical
class in the sibling `matmul.ts` a nit because each needs the caller to break the TypeScript
signature; they are recorded above and the test gap at `reduce.test.ts:180-208` is the ask.
Verdict folded in: SHIP.
