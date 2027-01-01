# WP-4.5.4 review

- **Package:** WP-4.5.4 — Copy-count test (typecheck, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ ce92316d — `src/stdlib/memory/copy-count.ts` (70 lines:
  `recordCopy` :51, `copyCount` :57, `copySites` :62, `resetCopyCount` :67),
  `src/stdlib/memory/arena.ts` (import :58, header :46–48, `recordCopy` :144),
  `src/stdlib/memory/allocator.ts` (import :105, header :62–65, `recordCopy` :289, :300, :386),
  `tests/stdlib/memory/copy-count.test.ts` (284 lines, 3 tests), `CHANGELOG.md:10`
- **Reviewed:** 2027-01-01, round 027, review lane — re-review after the round-023 BLOCK, then a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  ROADMAP-PHASE-4-5.md:15 `4.5 buffer views and lifetimes = high`)
- **Diff note:** `git diff main...ai/phase-4-5` for these paths is empty — main's snapshot
  already carries the same blobs. The review is of the files as they stand on `ai/phase-4-5`
  at head ce92316d.

## Verdict

**SHIP** — 0 blockers. Both round-023 blockers are fixed.

## Prior blockers — both closed

- [fixed] `tests/stdlib/memory/copy-count.test.ts:216` with `src/stdlib/memory/copy-count.ts:22–32`
  — the zero-count assertion is still unreachable-by-construction on the forward pass, and the
  code now says so plainly ("a zero count is not by itself evidence that a view did not
  allocate", `copy-count.ts:26–32`; the same in the test header `:27–34`). The load-bearing
  evidence is the aliasing identity asserted on every view handed out (`:165`, `:168`,
  `window.bytes().buffer === bytes.buffer`), and it has teeth: with `dist/src/stdlib/memory/
  view.js` mutated to `parent.slice(...)`, `node --test dist/tests/stdlib/memory/
  copy-count.test.js` -> `# tests 3 / # pass 0 / # fail 3`. The window is now built from
  `tensor.value.bytes()` (:164–166), so the round-023 nit is closed too.
- [fixed] `src/stdlib/memory/arena.ts:46–48` and `src/stdlib/memory/allocator.ts:62–65` — the
  "no global state" headers now name the exception (the copy counter holds no bytes and no
  pointers; every other call is pure), matching the recording sites at `arena.ts:144` and
  `allocator.ts:289, :300, :386`. The parallel claim at `copy-count.ts:36–38` holds: the only
  module-level mutable state in `src/stdlib/**` is `copy-count.ts:45,48`.

## Findings

No blockers.

Nits (do not block):

- [nit] `tests/stdlib/memory/copy-count.test.ts:216–217` — both assertions
  (`copyCount() === 0`, `copySites() === []`) stay unreachable-by-construction on the forward
  pass; honest now, but the test title "zero copies in the forward pass" reads stronger than
  what the count proves. The aliasing checks are what fails.
- [nit] `src/stdlib/io/gguf.ts:237` — `readGgufString` allocates a `Uint8Array` per tensor name
  inside the measured window (`parseTensorTable` runs after `resetCopyCount()`), and records
  nothing. Consistent with `copy-count.ts:22–24` ("the counter observes nothing else"); a scope
  note, not a false claim.
- [nit] `CHANGELOG.md:10` — still names only `Arena.read` and `HeapAllocator.read`; the fix
  round added `HeapAllocator.realloc` (:289) and `ensureCapacity` (:386).
- [nit] `src/stdlib/memory/copy-count.ts:63` — `copySites()` allocates (`sites.slice()`),
  contradicting the module's own definition of a copy; harmless outside the measured window.
- [nit] `src/stdlib/memory/copy-count.ts:48` — `sites` is unbounded process-wide state and
  there is no `finally` reset (test order-dependence is gone: resets at `:214`, `:229`, `:263`,
  `:283`).
- [nit, recorded] the 10M model the acceptance line names still does not exist; the test builds
  a 2x2 two-tensor GGUF in-test (`:115–139`) and says so (`:36–38`). Recorded, not invented.

## Scope check

In brief: `src/stdlib/memory/copy-count.ts` (new), `src/stdlib/memory/arena.ts` (+3),
`src/stdlib/memory/allocator.ts` (+4), `tests/stdlib/memory/copy-count.test.ts` (new) and one
`CHANGELOG.md:10` line — the brief's file list. No `docs/setu-plan/**` edit, no new diagnostic
code, no new dependency, no commented-out code, no TODO. Out of scope and untouched: the view
type (WP-4.5.1), the borrow rule (4.5.2), the kernel view rule (4.5.3), the mmap shim (4.4.1),
the GGUF header and tensor table (4.4.2/4.4.3), the tensor view (4.4.4). No regression: the
memory suite is 28/28 and the io suite 33/33 at head; determinism intact (the only randomness
is `mkdtempSync`, removed in `finally` at `:224`).

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test dist/tests/stdlib/memory/
copy-count.test.js` -> `# tests 3 / # pass 3 / # fail 0` at head ce92316d; the mutation above
ran against the built tree at the same head and was reverted.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the brief, the roadmap, the round-023 review and the
files at head, confirmed both round-023 blockers fixed (including a mutation of
`gguf.ts:472` `tensorView`'s `bytes()` to `slice`, which fails test 1 on "tensor blk.0.w1
aliases the mapping") and returned **SHIP** with 0 blockers and the nits above. This pass
reproduced the mutation on `view.ts` `bytes()` -> `slice` (3 of 3 tests fail) before recording
the verdict.

## Verifier block (quoted)

```
WP-4.5.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/memory/copy-count.test.ts -> fail (as expected) — tsc build exit 2, `tests/stdlib/memory/copy-count.test.ts(61,54): error TS2307: Cannot find module '../../../src/stdlib/memory/copy-count.js'`; `node --test` exit 1, `# tests 1 / # pass 0 / # fail 1`
  after:  tests/stdlib/memory/copy-count.test.ts -> pass (exit 0, `# tests 3 / # pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.5.4.md`, verified 2027-01-01 round 025.)
