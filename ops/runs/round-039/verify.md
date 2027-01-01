# verify — round 039

Lane: verify (`ops/lanes/verify.md`). Branch: `ai/phase-4-5` @ 0d99bbb6. Scope: phases 4-5.
`python3 tools/ledger.py next --status implemented --limit 3` returned one package: WP-5.2.4
(re-verify after fix round 3, 764ea5e6). `python3 tools/cycle.py round` -> 39.

Gate: `bash tools/verify.sh` on ai/phase-4-5 @ 0d99bbb6 -> exit 0, VERIFY PASSED, 22 of 22
checks ok (node --test 2546 tests, 2538 pass, 0 fail, 8 skipped; determinism byte-identical
rebuild 5d10d376d2dc1048932b8dad4bb130658e1f7d4b95e95d45e6479aab7e0cdfd9).

- **WP-5.2.4** — verified — before at 3b330e09 (50da93be^) with the head's
  `tests/cli/thread-flag.test.ts`: tsc build exit 2, first
  `tests/cli/thread-flag.test.ts(15,33): error TS2307: Cannot find module
  '../../src/stdlib/sync/cores.js'`; node --test exit 1, `# tests 1 / # pass 0 / # fail 1`,
  `ERR_MODULE_NOT_FOUND` on `dist/src/stdlib/sync/cores.js`; after at head: 7 tests, 7 pass,
  0 fail. `node dist/src/main.js --version` -> `setuc 0.0.4`; `run /tmp/f.setu -t 1|4|8` ->
  exit 0 (`3`); `-t 0` -> exit 2 `setuc run: thread count 0 is outside 1 to 8`; `-t 9` ->
  exit 2; `-t -1` / `-t abc` -> exit 2 `... is not a whole number; expected a whole number
  from 1 to 8`; bare `-t` -> exit 2 `setuc run: option '-t' needs a value`; `--help` lists
  `setuc run <file.setu> [-t <n>]`. Fix round 3 (764ea5e6) re-checked in one process: after
  `-t 4` (active 4, recorded 4) a flagless run gives active 1 = `defaultPoolSize()`,
  recorded undefined. First failure: none. Record: `ops/verifies/WP-5.2.4.md`.

Ledger set to `verified` for WP-5.2.4; committed and pushed on ai/phase-4-5.
