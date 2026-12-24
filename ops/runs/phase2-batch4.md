# Phase 2 — batch 4

**When:** 2026-12-24. **Gate:** 575 tests, VERIFY PASSED.

## Merged

| WP | Files | Tests |
|---|---|---:|
| WP-042 | `src/benchmark/{taskset,run}.ts` — task set, token estimator, grader | benchmark/run |
| WP-045 | `src/incremental/hashing.ts` — canonical content hash, manifest | incremental/hashing |
| WP-111 | `src/ledger/{format,writer}.ts` — progress ledger | ledger/ledger |
| WP-114 | `src/checkpoint/{schema,writer}.ts` — checkpoint | checkpoint/checkpoint |

## Notes

- WP-042: token estimate is chars/4 (no tokenizer dependency); saving measured 43.6% on the
  fixture set (the plan's claim is on a 40-turn task).
- WP-045: canonicalisation = CRLF→LF + BOM drop; no warm-start restore yet.
- WP-111: LEDGER-* local codes; applied lines block "done".
- WP-114: schema v1, deterministic JSON; nothing calls the writer yet.

## Ledger

- merged 49 / 150; phase 2 = 17/22 (5 left: WP-043, WP-112, WP-113, WP-118, WP-126).
