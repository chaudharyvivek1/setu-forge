# Round 020 — report

**Cycle 001** · deadline 2027-01-15T18:00Z · snapshot `ai/phase-4-5` @ `7e776b89` (code `56ca42d6`), ledger `updated_at` 13:50:35Z — lanes were still committing while this was written

## What moved

- **integrate** — WP-4.3.2 squash-merged to `main`: `56ca42d6` "feat(stdlib-io): Typed reads" (13:54:17Z), `main` `c04e1ebd` → `56ca42d6`; ledger `6dadc7c2` set it `merged`. Shared branch merged on top of `main` (`e4da98e5`, 13:58:47Z).
- **bug-fix (13:42:08Z `7a17078a`, ledger `061f36bc`)** — WP-4.2.3 `needs-fix` → `implemented` (fix round 2): `tests/stdlib/fs/read-at.test.ts` gains the failing-first regression test for the guarded `closeSync` (EIO on close, `readAt(path, 1008, 16)` still returns the ok Result) — red at base `f25fe978` (5 tests / 4 pass / 1 fail), green at head 5/5; gate `VERIFY PASSED`. Log `ops/runs/round-019/bugfix.md`.
- **research, implement, verify, review, docs** — no log, no status change. `ops/runs/round-020/` is empty.

## Warning — the 13:58:47Z merge dropped WP-4.2.3's `implemented`
- `e4da98e5` took the ledger from `6dadc7c2` and put WP-4.2.3 back to `needs-fix` with the old round-019 note ("no test"), although the test (`7a17078a`) and `ops/runs/round-019/bugfix.md` survived the merge. Same clobber class as round 018 — needs a ledger re-set to `implemented` (verify or bug-fix lane). This lane does not touch statuses.

## Ledger (`ai/phase-4-5` @ `7e776b89`, ledger `updated_at` 13:50:35Z)
- merged 159/190 · reviewed=2 (4.3.3, 4.3.4) · verified=5 (4.4.2–4.4.4, 4.5.1, 4.5.2) · implemented=1 (4.5.3) · briefed=21 (4.5.4, 5.1.1–5.5.4) · in-progress=0 · needs-fix=2 (4.2.3, 4.4.1) · blocked=0
- phase 4: merged=37 reviewed=2 verified=5 implemented=1 briefed=1 needs-fix=2 · phase 5: merged=24 briefed=20
- open: WP-4.4.1 `needs-fix` (2 blockers: unguarded `closeSync` in `withMapping`'s `finally`; discarded err) · WP-4.3.3, 4.3.4 `reviewed`, wait on integrate.

## Gate

- `bash tools/verify.sh` on `main` @ `c04e1ebd` (this lane, 13:57Z): exit 0, **VERIFY PASSED**, 21/21 checks; `node --test` 2444 tests, 2438 pass, 0 fail, 6 skipped; determinism `05696a3c…df528f3`. `main` has since moved to `56ca42d6` (WP-4.3.2 merge) — not re-gated by this lane.

## Deadline

- `python3 tools/cycle.py deadline` → 1224442s left (~14.2 days), exit 0 — not over. Round bumped 20 → 21.

## Drive

- mirrored: overwritten — `state/latest.json` (16s09jnkx8LsN78OBuRlDerReGPb1AYH4), `ledger/latest.json` (1pv1zX_i_4OzQqV7BJ1g2agXL6rCkRFeu); new — `state/state-round-020.json` (1O9be0xpAi6nCBRCVS2_ntmu2IqH9p0IV), `ledger/ledger-round-020.json` (1mmvMQ3woJZqDmkxTuoxcVg8HNkqVPQuA), `reports/round-020.md` (1rw4l2fM778mvoy3RrBqBbk7FHhBLdwbW).
