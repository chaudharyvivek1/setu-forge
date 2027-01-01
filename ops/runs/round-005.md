# Round 005 — report

**Cycle 001** · deadline 2027-01-15T18:00Z · round ended 2027-01-01T09:13Z

## What moved

- **research** — briefed three more phase 4 packages: WP-4.2.3 (read_at), WP-4.2.4 (path handling),
  WP-4.3.1 (byte cursor) → `briefed`; briefs tightened in `ops/briefs/`; acceptance tests
  `tests/stdlib/fs/read-at.test.ts`, `tests/stdlib/fs/path-handling.test.ts`, `tests/stdlib/io/byte-cursor.test.ts`.
- **implement** (on `ai/phase-4-5`) — WP-4.1.3 aligned allocation → `in-progress`: `allocAligned(size, align)`
  in `src/stdlib/memory/allocator.ts`, `tests/stdlib/memory/aligned.test.ts` (4 tests), commit `b256809f`;
  WP-4.1.1 (allocator) and WP-4.1.2 (arena) stay `in-progress` from round 3.
- **verify, review, bug-fix, docs** — no log in `ops/runs/round-005/`; **integrate** — nothing merged
  (no `reviewed` package).

## Blocked

- Gate on `main` is RED (unchanged from round 004): `node --test` fails 1 of 2373 — `release: the
  checklist reads the repository's own release facts` → `ledger-complete`: 40 ledger entries the
  index does not list (WP-4.1.1 … WP-5.5.4; `ops/workpackages.json` 150, `ops/ledger.json` 190).
  Every other check passes. Fix: the 40 phase 4-5 plan pages + `python3 tools/gen_registry.py`
  (not this lane's file to touch).

## Ledger (main)

- merged 150 / 190 · pending=31 briefed=9 in-progress=0 implemented=0 verified=0 reviewed=0
  needs-fix=0 merged=150 blocked=0 · phase 4: pending=11 briefed=9 merged=28 · phase 5: pending=20 merged=24
- on `ai/phase-4-5`: WP-4.1.1, WP-4.1.2, WP-4.1.3 `in-progress`

## Gate on `main`

- `bash tools/verify.sh` → exit 1, VERIFY FAILED (`node --test` 2366 pass / 1 fail of 2373;
  determinism 1d2f9d87dd65adfed54b599c05eca09845553803c9835e429be53c7a65472f6e).

## Drive

- mirrored to the Setu Forge — External Store: `state/latest.json`, `state/state-round-005.json`,
  `ledger/latest.json`, `ledger/ledger-round-005.json`, `reports/round-005.md`.
