# implement — round 017

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` (on `ai/phase-4-5`, after
`git fetch origin && git pull`) returned WP-4.5.1 (view type, branch 4.5, risk high) and
WP-4.5.2 (borrow rules, branch 4.5, risk high). A high-risk package takes the run alone, so
WP-4.5.1 is this run's one package; WP-4.5.2 is left for the next run.

## WP-4.5.1 — View type

- status: `briefed` -> `in-progress` -> `implemented`
- commit: `cfed73ab` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in
  the `chore(ledger)` commit that follows it
- files: `src/stdlib/memory/view.ts` (new), `tests/stdlib/memory/view.test.ts` (new, 6 tests),
  `CHANGELOG.md` (one line)
- test: `tests/stdlib/memory/view.test.ts` — "buffer_view: a view reads the parent's bytes"
  (the acceptance test) plus "the window — byteAt, bytes(), an empty view and the whole parent",
  "the view is read-only — no write path", "the view aliases the parent's buffer — no copy",
  "an offset or length past the parent's end is refused, not clamped", "two views over the same
  parent read the same bytes"
- failing-first evidence: `npx tsc -p tsconfig.json --noEmit` before the change —
  `tests/stdlib/memory/view.test.ts(32,29): error TS2307: Cannot find module
  '../../../src/stdlib/memory/view.js'`. After: 6/6 pass in
  `dist/tests/stdlib/memory/view.test.js`; full suite 2442 tests, 2436 pass, 0 fail, 6 skipped.
- what it is: `bufferView(parent: Uint8Array, offset: number, length: number) -> BufferView` in
  `src/stdlib/memory/view.ts`. A frozen, read-only window: `offset`, `length`, `parentLength`,
  `byteAt(i)` (the parent's byte at `offset + i`, a `RangeError` outside `0 .. length - 1`) and
  `bytes()` (`parent.subarray(offset, offset + length)` — the same `ArrayBuffer`, so no copy and
  a later write to the parent is visible through the view). No write path: the view object
  carries no `write` and no `set`, and the module exports no function that writes into a view
  or a buffer.
- refusals, never a clamp: a parent that is not a `Uint8Array`, an offset or length that is not
  a non-negative integer (negative, fractional, NaN, Infinity) and `offset + length >
  parent.length` are `RangeError` with a message naming the end it passed. A zero-length view
  at the parent's end is legal. No diagnostic code: the 320-code catalogue has none for a view.
- answers to the brief's open questions: the view is a stdlib object over bytes, not a `Type`
  kind — the plan fixes none, so `src/types/types.ts` is not touched (same choice as the tensor
  view of WP-4.4.4); the element type `T` is not read here, the window is in bytes; the view
  holds no owner reference and nothing runs at compile time — the lifetime rule is WP-4.5.2 and
  the escape cases WP-4.5.3; the view is read-only with no mutable variant ("no unsafe code");
  the parent is any `Uint8Array`, so the arena buffer (WP-4.1.2) and a mapping's bytes
  (WP-4.4.1) both work without an edit to either.
- out of scope, untouched: `src/types/types.ts`, `src/stdlib/memory/arena.ts`,
  `src/stdlib/memory/allocator.ts`, `src/stdlib/io/mmap.ts`, `src/stdlib/io/gguf.ts`,
  `docs/setu-plan/**`.

## Gate

`bash tools/verify.sh` -> exit 0, **VERIFY PASSED**, 2442 tests, 2436 pass, 0 fail (6 skipped),
17/17 checks on `ai/phase-4-5` (baseline before this run was exit 0; the 6 new tests take
2436 -> 2442).

## Handoff payload

- files changed: `src/stdlib/memory/view.ts`, `tests/stdlib/memory/view.test.ts`,
  `CHANGELOG.md`, `ops/ledger.json`, `ops/runs/round-017/implement.md`
- test evidence: before — TS2307 (WP-4.5.1); after — 6/6 in
  `tests/stdlib/memory/view.test.ts`, full suite 2436/2442, 0 fail, gate exit 0
- next briefed package: WP-4.5.2 (borrow rules, branch 4.5, risk high — one package per run),
  then WP-4.5.3 (pass to a kernel, high risk)
- open question: none blocking.
