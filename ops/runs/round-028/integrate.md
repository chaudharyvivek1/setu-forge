# integrate — round 028

Lane: integrate (`ops/lanes/integrate.md`). Scope: phases 4-5. Ledger of record: `ops/ledger.json`
on `ai/phase-4-5`.

Gate on `main` before merging (`6e8f44ab`): `bash tools/verify.sh` -> exit 0, VERIFY PASSED
(20/20 checks; `node --test` 2504 tests, 2496 pass, 0 fail, 8 skipped; determinism
`f221451c…b167d2`).

## Ledger repair — WP-4.4.3, WP-4.5.1 (no merge commit)

Both packages were merged on `main` in round 027 (`46d94ba7` Tensor table, `a1d3beda` View type).
The round-027 review commit `2c223706` rewrote both entries back to `reviewed` from a stale
snapshot (flagged as "Ledger drift" in `ops/runs/round-027.md`). The work is already in `main`,
so no second merge commit was made: the two ledger entries were restored to `merged` (cycle 27)
on `ai/phase-4-5` at `c56f3d39`.

## WP-4.5.4 — Copy-count test

- status: `reviewed` -> `merged` (cycle 28)
- commit: `7d9e8d7e` `feat(typecheck): Copy-count test` on `main` (squash merge of
  `ai/phase-4-5` @ `c56f3d39`)
- gate result on `main`: `bash tools/verify.sh` -> exit 0, **VERIFY PASSED** (20/20 checks;
  2504 tests, 2496 pass, 0 fail, 8 skipped; determinism `f221451c…b167d2`)

## WP-5.1.2 — Mutex

- status: `reviewed` -> `merged` (cycle 28)
- commit: `3e626ea2` `feat(stdlib-sync): Mutex` on `main` (squash merge of `ai/phase-4-5` @ `02c1ef17`)
- gate result on `main`: `bash tools/verify.sh` -> exit 0, **VERIFY PASSED** (20/20 checks;
  2504 tests, 2496 pass, 0 fail, 8 skipped; determinism `f221451c…b167d2`)

## WP-5.1.3 — Channels

- status: `reviewed` -> `merged` (cycle 28)
- commit: `ee11d4ff` `feat(stdlib-sync): Channels` on `main` (squash merge of `ai/phase-4-5` @ `57816bc9`)
- gate result on `main`: `bash tools/verify.sh` -> exit 0, **VERIFY PASSED** (20/20 checks;
  2508 tests, 2500 pass, 0 fail, 8 skipped; determinism `bd598a63…c7c0af0`)

## WP-5.1.1 — Thread spawn and join

- status: `reviewed` -> `merged` (cycle 28)
- commit: `4e6729c6` `feat(stdlib-sync): Thread spawn and join` on `main` (squash merge of
  `ai/phase-4-5` @ `cc3fa765`; `origin/main` had moved to `e9e183e0` while this run was in
  flight, so the squash commit was rebased onto `e9e183e0` and the gate re-run green on the
  rebased head before the push)
- gate result on `main`: `bash tools/verify.sh` -> exit 0, **VERIFY PASSED** (2508 tests,
  2500 pass, 0 fail, 8 skipped; determinism `bd598a63…c7c0af0`)
