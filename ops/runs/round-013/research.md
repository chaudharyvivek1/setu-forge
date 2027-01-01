# Research — round 013

- WP-5.2.4 — picked pending; brief `ops/briefs/WP-5.2.4.md`; acceptance test `tests/cli/thread-flag.test.ts` — "thread flag: values 1 to 8 accepted" (`setuc run <fixture> -t N` for N = 1..8 parses and hands N to the pool; `-t 0`, `-t 9`, `-t -1`, `-t abc` and a bare `-t` are refused — exit 2 usage error or a LockError Result, never a throw, never a silent clamp; help text lists the option).
- WP-5.3.1 — picked pending; brief `ops/briefs/WP-5.3.1.md`; acceptance test `tests/stdlib/num/matmul.test.ts` — "row split: same output as single-thread" (the parallel row-split kernel matches the single-threaded kernel and a hand-computed reference element for element; every output row is written exactly once across workers — the E6021 rule; a 1-row matrix works; identical run to run).
- WP-5.3.2 — picked pending; brief `ops/briefs/WP-5.3.2.md`; acceptance test `tests/stdlib/num/chunk.test.ts` — "chunk sizing: no worker starves on a 512-row matmul" (512 rows over 4 and over 8 workers: every worker gets at least one row, per-worker counts differ by at most one; 3 rows over 8 workers gives 3 chunks of 1; 0 rows gives no chunks; a chunk is never 0).

All three briefs existed in seeded form and were tightened, not rewritten: verified against
ops/ROADMAP-PHASE-4-5.md (branch 5.2 thread pool, risk high; branch 5.3 parallel matmul, risk
high), docs/setu-plan/03-stdlib/sync.md (STD-042), docs/setu-plan/03-stdlib/cli.md (STD-063),
docs/setu-plan/03-stdlib/postgres.md ("Pool size is a manifest setting, not a code literal"),
docs/setu-plan/01-language/reference/parallel-for.md (LANG-084, E6021), docs/setu-plan/04-backends/*.md
(threads rows: js/ts worker threads, py threading (GIL), lua/php no, rust/cpp std::thread), and
the code on ai/phase-4-5: src/cli.ts USAGE has `setuc run <file.setu>` and no `-t` (options go
through OptionSpec / parseArgs at src/cli.ts:804); no src/stdlib/sync/ or src/stdlib/num/
directory exists yet (WP-5.2.1–5.2.3 are briefed, not implemented); no page under docs/setu-plan
names a matmul, numeric kernel or "block". No plan page exists for any phase 4-5 package on this
branch — recorded as open questions, not answered. Each brief is 60 lines or fewer.

Round note: `python3 tools/cycle.py round` on ai/phase-4-5 prints 3 (ops/state.json on this
branch is the stale seed copy); main is at round 13 (last_round 12 ended 11:20:31Z), so this log
is filed as round-013 like the round-011 logs before it. No code here; no plan document edited.

---

Picked from `python3 tools/ledger.py next --status pending --limit 3` on `ai/phase-4-5`
(main's ledger is stale at 28 pending; the branch is the live line).

- **WP-5.3.3** — Parallel reduction → `ops/briefs/WP-5.3.3.md` — acceptance:
  `tests/stdlib/num/reduce.test.ts` "parallel reduction: parity within 1e-5" (parallel dot product
  and vector-matrix kernel agree with the single-threaded kernel to 1e-5 at 1, 2, 4 workers).
- **WP-5.3.4** — Benchmark page → `ops/briefs/WP-5.3.4.md` — acceptance:
  `tests/benchmark/matmul-scaling.test.ts` "scaling page: regenerates from results" (the page is
  written by the generator from a real run; `--check` exits 0 on the committed page, 1 on an edit).
- **WP-5.4.1** — Atomic type → `ops/briefs/WP-5.4.1.md` — acceptance:
  `tests/typecheck/atomic-type.test.ts` "atomic type: the counter test is exact" (`atomic[int]`
  with load/store/fetch_add typechecks; a bad argument or unknown method is rejected).

All three briefs tightened, not rewritten: the seed text is kept; added the plan page now on main
(`eff2daae`, not yet on the branch), quotes with their doc paths, the files to touch, and the
acceptance test by name. Each is under 60 lines. Ledger set to `briefed`, pushed to `ai/phase-4-5`.
