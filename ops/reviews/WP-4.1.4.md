# WP-4.1.4 review

- **Package:** WP-4.1.4 — Leak check in tests (stdlib-memory, phase 4)
- **Branch:** `ai/phase-4-5` (implementing commit d8b69cd5, base 6fc351d5)
- **Reviewed:** 2027-01-01, round 017, review lane (reviewer sub-agent + lane check)

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/memory/allocator.ts:85` — the header says `assertNoLeaks` throws an Error
  "naming the live blocks", but the message the function emits at `allocator.ts:399-400` carries
  only the count and the byte total ("leak check: 1 live allocation at the end of <label> (24
  bytes)") — no pointer is ever named. The header over-promises; the test at
  `tests/stdlib/memory/leak.test.ts:44` pins the message that is actually emitted. Reword the
  header line to "naming the count and the bytes".
- [nit] `src/stdlib/memory/allocator.ts:396` — `assertNoLeaks` is an exported src function that
  throws a plain `Error` rather than returning a Result, against the memory.md acceptance quote
  "Every function that can fail returns Result, never a panic". Non-blocking: brief §3 explicitly
  allows an `assertNoLeaks`-style helper in src and §5 says a leak is a test assertion failure, and
  `allocator.ts:91-92` documents that reading.
- [nit] `tests/stdlib/memory/leak.test.ts:48` — the leaky body is simulated inside
  `assert.throws`, so the suite asserts the throwing path rather than going red on a leak; that is
  the correct way to test a throwing helper, noted for the record.

## Scope check

In brief: `assertNoLeaks(allocator, label?)` added to `src/stdlib/memory/allocator.ts:396`
(brief §3 allows it); `tests/stdlib/memory/leak.test.ts` new, covering the acceptance body (1,000
buffers allocated and freed, `liveAllocations` 0, `assertNoLeaks` quiet), the second body that
frees all but one and reports "1 live allocation", and the arena that allocs then `reset()`s
(`Arena.live === 0`, `usedBytes === 0`); one `CHANGELOG.md` line. No `docs/setu-plan/**` edits, no
new dependency, no commented-out code, no TODO, no clock or randomness. The counter stays
per-instance (`liveAllocations` / `liveBytes` / `isLive` are the allocator's own, `allocator.ts:397`).

Lane checks: tsc build clean; `node --test dist/tests/stdlib/memory/leak.test.js` -> exit 0,
11 of 11 pass (the three leak tests plus the allocator/arena suites in the same run).

## Verifier block (quoted)

```
WP-4.1.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/leak.test.ts -> fail (as expected) — tsc: `error TS2305: Module '.../allocator.js' has no exported member 'assertNoLeaks'`; `node --test dist/tests/stdlib/memory/leak.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `not ok 1` (missing export at import)
  after:  tests/stdlib/memory/leak.test.ts -> pass (exit 0, `# pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```
