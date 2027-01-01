# Brief — WP-5.3.2: Chunk sizing

**Package:** WP-5.3.2 · area numeric · phase 5 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-5.3.2.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, 01-language/reference/parallel-for.md, 03-stdlib/sync.md,
04-backends/*.md, and the seed below.

## 1. Goal
Pick a chunk so each worker gets at least one block.

Branch mission (seed): "Split the output rows of matmul across the pool, with the same numeric
result as the single-threaded kernel."
Seed dependencies: 3.2, 5.2. Seed metric: Rule 1. Seed acceptance: "No worker starves on a 512-row matmul."

## 2. Spec quotes
- "par for runs the iterations in parallel and waits for all of them to finish." — parallel-for.md
  (LANG-084); "JS: Promise.all on chunks" — same page (Lowering): chunks are the unit of work
- "The body may only write to distinct indices; a shared write is rejected by the checker."
  ("rejected (E6021)") — parallel-for.md (Edge cases and pitfalls): a chunk owns whole rows
- "A pool sized to the physical core count ... with a work-stealing queue for uneven rows." —
  branch 5.2 mission (seed of WP-5.2.1–5.2.4): the queue steals chunks, so chunk size decides
  whether an idle worker can find one
- "| Effects | none |", "| Error type | LockError |", "Every function that can fail returns
  Result, never a panic." — 03-stdlib/sync.md (At a glance, Acceptance checks)
- "| threads | worker threads |" — 04-backends/js.md, ts.md; "no" — lua.md, php.md
- "Pick a chunk so each worker gets at least one block." / "No worker starves on a 512-row matmul." — the seed

## 3. Files to touch
- `src/stdlib/num/chunk.ts` — new file: the chunk-size rule (rows per chunk from total rows and
  worker count, never 0, never more chunks than rows). WP-5.3.1 (`src/stdlib/num/matmul.ts`) calls
  it; no `src/stdlib/num/` directory exists on ai/phase-4-5 today — record the path in the run note.
- `tests/stdlib/num/chunk.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line. `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/num/chunk.test.ts` — "chunk sizing: no worker starves on a 512-row matmul": 512
rows over 4 workers gives a chunk such that every worker gets at least one row and the per-worker
row counts differ by at most one; 512 rows over 8 workers likewise; fewer rows than workers (3
rows, 8 workers) yields 3 chunks of 1, never an empty chunk or a crash; 0 rows yields no chunks;
a computed chunk is never 0. Fails before (no module), passes after. Metric: Rule 1.

## 5. Diagnostics
None new. A bad argument (zero workers, negative rows) is a LockError Result (sync.md At a glance). No E-code.

## 6. Out of scope
The row-split kernel itself (WP-5.3.1), the parallel reduction / vector-matrix kernel
(WP-5.3.3), the benchmark page (WP-5.3.4), the pool, deque and thread-count flag (WP-5.2.x),
the `par for` construct and its checker (LANG-084, E6021), any plan document.

## 7. Open questions
- No plan page exists for this package; "Pick a chunk so each worker gets at least one block" plus "No worker starves on a 512-row matmul" is the spec. Not answered.
- What is "a block" — one row, a fixed row count, or a cache/SIMD-sized tile? Nothing in
  docs/setu-plan defines it.
- Static split (ceil(rows / workers)) or dynamic — does the WP-5.2.2 work-stealing deque take
  chunks itself, making a fixed chunk only a hint?
- Is there a minimum and a maximum chunk (L1/L2 size, one row)? Where does 512 rows come from?
- Does chunk sizing live in the matmul kernel (WP-5.3.1) or in the shared pool (WP-5.2.x)?
- Does chunk size depend on the thread count from WP-5.2.4 `-t` / the WP-5.2.3 default?
- **Size:** 2 engineer-days — likely one cycle; if the rule and its wiring into matmul both land here, split into rule + wiring.
