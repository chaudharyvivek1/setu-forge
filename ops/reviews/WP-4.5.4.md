# WP-4.5.4 review

- **Package:** WP-4.5.4 — Copy-count test (typecheck, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ 59c5b748 — implementing commit 4d69871f: `src/stdlib/memory/copy-count.ts`
  (new, 63 lines), `src/stdlib/memory/arena.ts` (+3: import :56, `recordCopy` :142),
  `src/stdlib/memory/allocator.ts` (+3: import :102, `recordCopy` :296),
  `tests/stdlib/memory/copy-count.test.ts` (new, 242 lines, 2 tests), `CHANGELOG.md:8`
- **Reviewed:** 2027-01-01, round 023, review lane — first pass, then a second reviewer pass
  (independent reviewer sub-agent, high-risk tier, ROADMAP-PHASE-4-5.md:15
  `4.5 buffer views and lifetimes = high`)
- **Diff note:** `git diff main...ai/phase-4-5` no longer shows this package's files — main's
  snapshot at 270e0b87 already contains them (the integrate lane squash-merged it earlier while
  the ledger still says `verified`). The review read the implementing commit 4d69871f and the
  files at head; they are byte-identical.

## Verdict

**BLOCK** — 2 blockers.

## Findings

- [blocker] `tests/stdlib/memory/copy-count.test.ts:201` (with `src/stdlib/memory/copy-count.ts:44`
  and the only two instrumented sites, `src/stdlib/memory/arena.ts:142` and
  `src/stdlib/memory/allocator.ts:296`) — the acceptance assertion `assert.equal(copyCount(), 0)`
  is structurally vacuous: `recordCopy` is called from exactly two places in the tree, `Arena.read`
  and `HeapAllocator.read`, and the forward pass (`copy-count.test.ts:141–157`) calls neither — it
  only calls `parseTensorTable`, `tensorView`, `bufferView` and `subarray`/`DataView`, none of
  which can record. Reproduced at head by the second reviewer pass: patching `tensorView` to
  allocate a real per-tensor copy (`bytes.slice(offset, offset + byteLength)` at
  `src/stdlib/io/gguf.ts:540`) left this file at `# tests 2 / # pass 2 / # fail 0` with
  `copyCount()` at 0, and instrumenting `recordCopy` to log every call showed two records for
  the whole run, both from the second test, none during the forward pass. The brief's goal
  ("Assert zero copies in the forward pass", WP-4.5.4.md:10) and its instrument line ("a counter
  incremented by any buffer `copy`/`slice` that allocates", :25–26) are therefore not met: the
  counter cannot observe a copy in the view/tensor path. What actually has teeth is the
  buffer-identity check at `copy-count.test.ts:153` (`window.bytes().buffer === bytes.buffer`) —
  changing `bufferView.bytes()` to `parent.slice(...)` fails there, on WP-4.5.1's property, never
  on the count. Fix: either instrument every allocating site the forward pass can touch (the
  `mmap` shim's read, `HeapAllocator.ensureCapacity` :382–384 and `realloc` :287, and any
  `bytes()` that ever allocates), or drop the claim that a zero count is evidence about views —
  build the window from `tensor.value.bytes()` at :151, assert the aliasing identity on every
  view handed out, and say plainly in `copy-count.ts:22–25` that the counter only observes
  `Arena.read`/`HeapAllocator.read`. Add a negative case that would fail if a view allocated.
- [blocker] `src/stdlib/memory/arena.ts:45` and `src/stdlib/memory/allocator.ts:61` — both module
  headers still assert "No I/O, no clock, no randomness, no global state", but this diff makes
  `Arena.read` (:142) and `HeapAllocator.read` (:296) mutate process-wide module state (`count`
  and `sites`, `copy-count.ts:38–41`) on every call. The doc for the changed behaviour is false
  in the commit that changed it, and the plan page's acceptance line requires "The docs page for
  the changed behaviour is updated in the same pull request"
  (`docs/setu-plan/07-engineering/workpackages/WP-4.5.4.md`). The brief forbids editing
  `docs/setu-plan/**`, so the fix belongs in the two source headers the diff already edits:
  name the exception (the read path records into the copy counter, which holds no bytes and no
  pointers; reads are otherwise pure). One line each.

Nits (do not block; fix with the blockers if cheap):

- [nit] `tests/stdlib/memory/copy-count.test.ts:151` builds the window from `bytes` and
  `entry.offset`, not from the tensor view, so the header's claim (:22–23) that each weight is
  "a `tensorView` (WP-4.4.4) wrapped in a `bufferView` (WP-4.5.1)" is not what the code does and
  the tensor view's copy-freedom is untested here.
- [nit] `src/stdlib/memory/copy-count.ts:55–57` — `copySites()` allocates (`sites.slice()`);
  harmless outside the measured window but it contradicts the module's own definition of a copy.
- [nit] `src/stdlib/memory/copy-count.ts:38–41` — process-wide mutable state with an unbounded
  `sites` array; test 1 resets at :199 and leaves the counter dirty, relying on test 2's reset at
  :214. A `finally` reset would make the file order-independent.
- [nit] `src/stdlib/memory/allocator.ts:382–384` (`ensureCapacity`) and `:287` (`realloc`) are
  allocating copies that record nothing; if the counter means "any buffer copy/slice that
  allocates" they are uncounted sites in the same file the diff edits.
- [nit] The brief's premise that no plan page exists (WP-4.5.4.md:5, :52) is stale —
  `docs/setu-plan/07-engineering/workpackages/WP-4.5.4.md` exists and carries the "Test passes on
  the 10M model" acceptance line; the 10M-model gap itself is honestly recorded, not invented
  (`copy-count.test.ts:27–29`).
- [nit] `WP-4.5.4.md:29` asks for a fixture under `tests/fixtures/` if the model is not checked
  in; the test builds the 2x2 two-tensor GGUF in-test (:103–127) instead — a reasonable reading,
  worth recording.

## Scope check

In brief: commit 4d69871f touches only `src/stdlib/memory/copy-count.ts` (new: `recordCopy`,
`copyCount`, `copySites`, `resetCopyCount`), `src/stdlib/memory/arena.ts` (+3), `src/stdlib/memory/allocator.ts`
(+3), `tests/stdlib/memory/copy-count.test.ts` (new, 242 lines, 2 tests) and one `CHANGELOG.md:8`
line — the brief's file list. No `docs/setu-plan/**` edit, no new diagnostic code, no new
dependency, no commented-out code, no TODO. Out of scope and untouched: the view type
(WP-4.5.1), the borrow rule (4.5.2), the kernel view rule (4.5.3), the mmap shim (4.4.1), the
GGUF header and tensor table (4.4.2/4.4.3), the tensor view (4.4.4), any benchmark. No
regression: the existing arena/allocator/aligned tests pass (14/14); determinism is intact (the
only randomness is `mkdtempSync`, cleaned up at :209).

Lane check: `npm install`; `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/memory/copy-count.test.js` -> 2 of 2 pass, 0 fail at head 59c5b748; the
mutations above run against the built tree at the same head and were reverted.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given the diff of 4d69871f, the brief, the roadmap, the
memory/io plan docs and the files at head, returned **BLOCK** with the same two blockers
(`copy-count.test.ts:201` — the zero-copy assertion cannot be non-zero by construction,
reproduced by making `tensorView` copy and watching the file still pass 2/2; `arena.ts:45` /
`allocator.ts:61` — the "no global state" headers are now false) and the nits above (tensor-view
aliasing untested at :151, `copySites()` allocates, unbounded module state, uncounted
`ensureCapacity`/`realloc` copies, the stale no-plan-page premise). It also confirmed the
identity check at :153 does fail when `bufferView.bytes()` is switched to `slice`, and that the
clean baseline is 2/2 with the memory suite at 14/14.

## Verifier block (quoted)

```
WP-4.5.4 verify
  gate: bash tools/verify.sh -> exit 0 (21 of 21 checks ok)
  before: tests/stdlib/memory/copy-count.test.ts -> fail (as expected) — the test file and
          src/stdlib/memory/copy-count.ts do not exist at 9978170a; `node --test
          dist/tests/stdlib/memory/copy-count.test.js` -> exit 1,
          `Could not find '.../dist/tests/stdlib/memory/copy-count.test.js'`
  after:  tests/stdlib/memory/copy-count.test.ts -> pass (exit 0, `# tests 2 / # pass 2 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.5.4.md`, verified 2027-01-01 round 021.)
