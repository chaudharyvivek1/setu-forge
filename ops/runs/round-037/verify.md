# verify — round 037

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ bd489d38. Scope: phases 4-5.
`python3 tools/ledger.py next --status implemented --limit 3` returned WP-5.2.1, WP-5.2.4 and
WP-5.4.1; the two in scope for this run are the two re-verified after the round-036 review BLOCK
and the round-037 bug-fix round: WP-5.2.1 (fix round 3) and WP-5.2.4 (fix round 2).
`python3 tools/cycle.py round` -> 37, so the log is `ops/runs/round-037/verify.md`.

The branch was force-updated between the bug-fix run (old head 87a26d3a) and this run
(bd489d38): the round-037 fix commits 2e6ab96d / cdcdba16 are no longer in history, their
content is in 47961ca6 (`feat(numeric): Chunk sizing`). `git diff 87a26d3a..bd489d38` touches
only `ops/ledger.json`, `ops/state.json`, `ops/runs/round-034..036.md` and
`ops/runs/round-037/review.md` — the source is identical. Both before/after runs below were
re-measured on this branch, against base 8215cb18 (47961ca6^).

Gate: `bash tools/verify.sh` on ai/phase-4-5 @ bd489d38 -> exit 0, VERIFY PASSED, 22 of 22
checks ok (node --test 2545 tests, 2537 pass, 0 fail, 8 skipped; determinism byte-identical
rebuild 2a351e1f45fba76c44340a8a0e3c0d267e40b89b9c5190bfa469f890331af448).

- **WP-5.2.1** — verified — before at 8215cb18 with the head's `tests/stdlib/sync/pool.test.ts`:
  tsc exit 0, node --test exit 1, 7 tests / 6 pass / 1 fail, `not ok 7 - pool: a worker
  serializes promise-returning tasks and each join returns its own value`, error `join AAA:
  expected ok, got err {"kind":"join-failed","code":"ELOCK","message":"join: the task did not
  finish within 30000 ms"}`; after at head: 7 tests, 7 pass, 0 fail. First failure: none.
- **WP-5.2.4** — verified — before at 8215cb18 with the head's `tests/cli/thread-flag.test.ts`:
  tsc exit 2, `tests/cli/thread-flag.test.ts(20,3): error TS2305: Module
  '"../../src/stdlib/sync/threads.js"' has no exported member 'THREAD_COUNT_ENV'.`, node --test
  exit 1, 1 test / 0 pass / 1 fail (`does not provide an export named 'THREAD_COUNT_ENV'`);
  behavioural repro at base: child process printed `unset` after setThreadCount(3); after at
  head: 7 tests, 7 pass, 0 fail. First failure: none.

Both: `node dist/src/main.js --version` -> `setuc 0.0.4`; `run examples/hello.setu -t 1` and
`-t 8` -> exit 0, `-t 0` / `-t 9` / `-t abc` -> exit 2 with the usage message; `run --help` lists
`setuc run <file.setu> [-t <n>]`. Ledger set to `verified`; the per-package record is
`ops/verifies/WP-5.2.1.md`, `WP-5.2.4.md`.

Note: the ledger notes name the fix commits `77b916a7` (WP-5.2.1) and `b7f005fc` (WP-5.2.4);
neither hash exists on the branch. The fixes are carried in 47961ca6, and that tree is what was
verified.

Second pass in the same round (verify lane, 2027-01-02, head 4b1717a5; gate also green at
0d5d977a before the 370de939 bug-fix commit landed; the branch was then force-updated to
06b91e78 — ops files only, source identical): `ledger.py next --status implemented` returned
WP-5.4.1 alone.

- **WP-5.4.1** — verified — code carried in 47961ca6 (the ledger note's bedaf8ed/fda92ed9 are
  not in history), base 8215cb18 (47961ca6^); before with the head's
  `tests/typecheck/atomic-type.test.ts`: tsc exit 0, node --test exit 1, 1 test / 0 pass / 1
  fail, `not ok 1 - atomic type: the counter test is exact`, actual
  `['E3008','E4001','E4019','E4019','E4019']` vs `[]`; after at head: 1 test, 1 pass, 0 fail;
  `setuc check` on the atomic.md example -> ok (0 diagnostics), on `let c: atomic[int] = "x"`
  -> E4001. First failure: none. Record: `ops/verifies/WP-5.4.1.md`.
