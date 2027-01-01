# review — round 022

Lane: review (`ops/lanes/review.md`). Branch `ai/phase-4-5` @ 0e68cd6b.

- WP-4.2.3 — **SHIP** — 0 blockers (4 nits) — ops/reviews/WP-4.2.3.md
- WP-4.5.1 — **BLOCK** — 1 blocker (`src/stdlib/memory/view.ts:104–106` `bytes()` returns a writable subarray of the parent, so the brief's acceptance line "read-only (no write path)" is not met and the header at `view.ts:27–29` is false; `tests/stdlib/memory/view.test.ts:83–103` cannot fail for that clause) + 5 nits — ops/reviews/WP-4.5.1.md
- WP-4.5.2 — **BLOCK** — 2 blockers (`src/ownership/check.ts:1113` the member branch of `isViewCall` takes any `x.bufferView(...)` for the constructor — `a.bufferView(0, 8)` reports a spurious E6001; `src/ownership/check.ts:1125` `viewOfTemporary` uses `placeOfIdent`, so `bufferView(a.x, 0, 8)` reports "taken of a temporary" and records no borrow) + 8 nits — ops/reviews/WP-4.5.2.md

Both 4.5 packages are high risk (ROADMAP-PHASE-4-5.md:15, `4.5 buffer views and lifetimes = high`)
— second reviewer pass done on each (independent sub-agents, same verdicts on both).
WP-4.2.3 is low risk (std.fs), first pass only; it is the re-review after the round-018 block
(unguarded `closeSync`), now fixed and pinned by the regression test.

Lane check: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/memory/view.test.js dist/tests/ownership/view-borrow.test.js
dist/tests/stdlib/fs/read-at.test.js` -> 13/13 pass, 0 fail.

Ledger: WP-4.2.3 reviewed, WP-4.5.1 needs-fix, WP-4.5.2 needs-fix.

Second review run, round 022 (branch @ 292769b0):

- WP-4.5.3 — **BLOCK** — 2 blockers (`src/typecheck/check.ts:487–488` the `buffer_view[U]` →
  `buffer[T]` rule erases view-ness at the call boundary: `fn id(w: buffer[float]) ->
  buffer[float] { w }` called as `id(v)` returns a view typed as an owned buffer, no diagnostic
  in typecheck or ownership — the E6001 of a direct `return v` is missed; `src/typecheck/check.ts:1174`
  the same rule fires for struct-constructor fields, `Holder(v)` with `w: buffer[float]`
  accepted) + 4 nits — ops/reviews/WP-4.5.3.md

WP-4.5.3 is high risk (ROADMAP-PHASE-4-5.md:15) — second reviewer pass done (independent
sub-agent, same verdict, same two blockers).

Lane check: `npx tsc -p tsconfig.json` exit 0; `node --test
dist/tests/stdlib/memory/kernel-view.test.js` -> 2/2 pass, 0 fail.

Ledger: WP-4.5.3 needs-fix.
