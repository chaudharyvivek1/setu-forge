# WP-4.1.1 review

- **Package:** WP-4.1.1 — Allocator interface (stdlib-memory, phase 4)
- **Branch:** `ai/phase-4-5` (implementing commit 015009ae, base f773d853)
- **Reviewed:** 2027-01-01, round 017, review lane (reviewer sub-agent + lane check)

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/memory/allocator.ts:305` — `view()` returns `this.buffer.subarray(...)` ("the view is live, not a copy"), but `ensureCapacity` swaps `this.buffer` for a new `Uint8Array` at `:379-381`. A view handed out before a heap growth goes stale: writes through it are lost and later allocator writes are invisible through it. `view` is outside the brief's alloc/free/realloc scope and nothing in-tree calls it; fix by returning a copy, or bumping a generation counter on growth.
- [nit] `src/stdlib/memory/allocator.ts:352` — the right-neighbour coalesce branch and the first-fit split at `:217` are not exercised by the committed tests (instrumented run: 0 hits). Add a test that frees a right neighbour then its left neighbour, and one that allocates a small block out of a larger freed block.

## Scope check

In brief: `src/stdlib/memory/allocator.ts`, `tests/stdlib/memory/allocator.test.ts`, one `CHANGELOG.md` line. No `docs/setu-plan/**` edits, no new dependency, no commented-out code, no TODO, no clock or randomness. `assertNoLeaks` (`:396`) belongs to WP-4.1.4 (commit d8b69cd5); `read`/`write`/`view` are the accessors the acceptance test needs.

Lane checks on the branch: `npm ci && npx tsc -p tsconfig.json && node --test dist/tests/stdlib/memory/` → 17 tests, 17 pass, 0 fail. Randomized run (200 trials × 2000 mixed alloc/free/realloc/allocAligned ops): no overlap, no lost byte on realloc, no alignment violation, no free-list corruption, `liveAllocations` / `liveBytes` exact, heap returns to empty after freeing everything.

## Verifier block (quoted)

```
WP-4.1.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/allocator.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/memory/allocator.js'`; `node --test dist/tests/stdlib/memory/allocator.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`
  after:  tests/stdlib/memory/allocator.test.ts -> pass (exit 0, `# pass 6 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```
