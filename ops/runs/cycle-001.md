# Cycle 001 — scaffold

**Window:** 2026-12-24T10:09Z → 2026-12-24T19:09Z (9 hours, every 15 minutes)
**Branch:** `cycle/001/scaffold`
**Status:** merged into `main`

## What was done

- The plan is in the repo: `docs/setu-plan/` (2,210 pages) and `docs/Setu_Master_Plan.pdf`.
- The fleet registry is generated from the plan docs: `agents/registry.json` — 1,017 agents
  (888 unit owners, 117 roles, 12 group leads). `tools/gen_registry.py --check` is part of
  the gate.
- The cycle roles are written: `agents/roles/` (researcher, implementer, verifier, reviewer,
  bug-fixer, documentarian, integrator).
- The ledger is seeded: `ops/ledger.json`, 150 work packages, all `pending`; `ops/targets.json`
  carries the plan's numbers.
- The gate exists: `tools/verify.sh` (node, registry sync, docs links + index counts + owners,
  ledger validity, typecheck, build, tests, determinism).
- `setuc` scaffold in TypeScript: `src/cli.ts` (the CLI contract: `--version`, `check`,
  `build`, `explain`) with 5 tests.
- CI: `.github/workflows/ci.yml` runs the gate on every push to `main` and every PR.

## Gate

- `bash tools/verify.sh` → exit 0 (all checks ok, determinism hash recorded)
- `python3 tools/gen_registry.py --check` → 1017 agents, 150 work packages, 320 diagnostics
- `python3 tools/check_docs.py` → 2210 files, 12879 internal links, 0 broken, 0 bad index counts, 0 unowned

## Ledger

- merged: 0 / 150
- next: WP-001 (phase 0, frontend) — Grammar file v0.1 and its generator

## Notes

- The plan's section 24 table gives phase counts 8/24/16/19/19/24 and says "110 work packages";
  the 150 work package pages give 8/24/22/44/28/24. The ledger is seeded from the pages
  (the per-package pages are the source of truth) — a defect in the master plan text, recorded
  here, not edited in the plan.
