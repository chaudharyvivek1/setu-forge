# verify — round 038

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ 2349bfa7. Scope: phases 4-5.
`python3 tools/ledger.py next --status implemented --limit 3` returned two packages, both in
scope: WP-5.3.4 (re-verify after fix round 1) and WP-5.4.2 (new). `python3 tools/cycle.py
round` -> 38, so the log is `ops/runs/round-038/verify.md`.

Gate: `bash tools/verify.sh` on ai/phase-4-5 @ 2349bfa7 -> exit 0, VERIFY PASSED, 22 of 22
checks ok (node --test 2546 tests, 2538 pass, 0 fail, 8 skipped; determinism byte-identical
rebuild 337d769c8a6fdcfa1370538e9c1302b8bfe86971c2d8a4439dc0a6f620e37005).

- **WP-5.3.4** — verified — before at 8215cb18 (47961ca6^) with the head's
  `tests/benchmark/matmul-scaling.test.ts`: tsc exit 0, node --test exit 1, 3 tests / 0 pass /
  3 fail, first `not ok 1 - scaling page: the committed results are a 1, 2, 4 thread table`,
  error `ENOENT: no such file or directory, open
  '/scratch/work/wt-534/docs/benchmark/matmul-scaling.json'` (no generator, no page at base);
  after at head: 3 tests, 3 pass, 0 fail. Fix round 1 (d35f10c9) re-checked: `--out` with no
  value, `--out ""` and `--out --check` all exit 1 with `--out needs a directory: ...`.
  `node tools/gen-scaling-benchmark.mjs --check` -> exit 0 (1t 3.63ms x1.00, 2t 3.49ms x1.04,
  4t 4.09ms x0.89). First failure: none. Record: `ops/verifies/WP-5.3.4.md`.
- **WP-5.4.2** — verified — before at 2e6a2b98 (459e28fd^) with the head's
  `tests/typecheck/atomic-ordering.test.ts`: tsc exit 0, node --test exit 1, 1 test / 0 pass /
  1 fail, `not ok 1 - ordering annotations: each ordering compiles on both backends`, actual
  `['E3001','E4005','E4019']` vs `[]` on `c.fetch_add(1, memory_order.relaxed)`; after at
  head: 1 test, 1 pass, 0 fail. `setuc check` on the relaxed sample -> ok (0 diagnostics), on
  `memory_order.bogus` -> E4007, on the argument omitted -> ok. First failure: none. Record:
  `ops/verifies/WP-5.4.2.md`.

Both: `node dist/src/main.js --version` -> `setuc 0.0.4` (exit 0). Ledger set to `verified`
for both; committed and pushed on ai/phase-4-5.

Note for the next lane: WP-5.4.2 is typecheck-only. The ordering does not go into the SIR
`atomic_rmw` instruction (IR-075 stays two-operand) and no backend emits `Ordering::*` /
`std::memory_order_*` yet (`grep -rln memory_order src` -> `src/typecheck/check.ts`,
`src/frontend/name-resolution.ts` only). The brief's acceptance line "each ordering compiles
on both backends" is therefore only its typecheck half here; the emit is WP-5.4.3's scope
(brief §6) and WP-5.4.3 is still `briefed`.

Re-run: the branch moved under this run (764ea5e6 WP-5.2.4 fix round 3 touches src/cli.ts and
src/stdlib/sync/threads.ts; 30bb5d10 ledger). The gate was run again on the rebased head
2f4bbcc7 -> exit 0, VERIFY PASSED, 22 of 22 checks ok, node --test 2546 tests / 2538 pass /
0 fail / 8 skipped, determinism byte-identical rebuild
5d10d376d2dc1048932b8dad4bb130658e1f7d4b95e95d45e6479aab7e0cdfd9; both acceptance tests at
that head: 4 tests / 4 pass / 0 fail; `node dist/src/main.js --version` -> `setuc 0.0.4`;
`node tools/gen-scaling-benchmark.mjs --check` -> exit 0. Both verdicts stand.
