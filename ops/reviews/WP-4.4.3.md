# WP-4.4.3 review

- **Package:** WP-4.4.3 — Tensor table (stdlib-io, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` — files `src/stdlib/io/gguf.ts` (`parseTensorTable` :329–397 and
  helpers :189–323), `tests/stdlib/io/tensor-table.test.ts`; fix round 1 = `6c0a462a` (base
  `0116173a`). `git diff main...ai/phase-4-5` for these two paths is empty — main's snapshot
  already carries the same blobs, so the review is of the files as they stand on `ai/phase-4-5`
  plus `git show 6c0a462a`.
- **Reviewed:** 2027-01-01, round 024, review lane — re-review after the round-019 BLOCK, then a
  second reviewer pass (independent reviewer sub-agent, high-risk tier,
  ROADMAP-PHASE-4-5.md:15 `4.4 mmap + GGUF reader = high`)

## Verdict

**SHIP** — 0 blockers. The round-019 blocker is fixed.

## Prior blocker — closed

- [fixed] `src/stdlib/io/gguf.ts:260–290` — `skipMetadataValue` no longer recurses on itself:
  a non-array type goes straight to `skipScalarValue` (:261), an ARRAY element type is refused
  with `invalid`/`EINVAL` before the count is read (:266–273), and the elements are walked in a
  `for` loop (:285–288) with a count bound against `cursor.remaining` (:277–284). The pre-fix
  source at `6c0a462a^` with the post-fix test reproduces `RangeError: Maximum call stack size
  exceeded` (4 of 5 pass); the branch head passes 5 of 5.

## Findings

No blockers.

Nits (do not block):

- [nit] `src/stdlib/io/gguf.ts:384–390` — an offset past the end of the buffer is reported as
  `invalid`/`EINVAL` while the sibling `tensorView` (:529–535) and the module contract
  (:38–41, :426–427) give `out-of-range`/`EIO` to a read that runs past the buffer. Fix: use
  `out-of-range`/`EIO` at :386–387 and the matching assertion at
  `tests/stdlib/io/tensor-table.test.ts:215–216`.
- [nit] `src/stdlib/io/gguf.ts:384` — `at >= bytes.length` refuses a zero-element tensor whose
  offset is exactly the end of the buffer. Fix: `at > bytes.length`, or say why in the comment.
- [nit] `src/stdlib/io/gguf.ts:277–288` — the array count is bounded by remaining bytes rather
  than by the element's minimum width, so a large one-byte-element array loops once per element
  before succeeding. Bounded, never unbounded. Fix: divide by the element's minimum width.
- [nit] `src/stdlib/io/gguf.ts:315–322` — the unknown metadata type id refusal has no fixture in
  the package test. Fix: one fixture with a type-13 metadata entry.
- [nit] `tests/stdlib/io/tensor-table.test.ts:225` — the truncated-table sweep starts at
  `tableStart`, so cuts inside the metadata section are not swept (the lane's sweep of every cut
  from 0 found only err Results, no throw). Fix: start the loop at `GGUF_HEADER_SIZE`.

## Scope check

In brief. `parseTensorTable(bytes)` reads the header via `parseHeader` (not a second parser),
walks the metadata section only to reach the table, and returns `{count, tensors}` with name,
dims, type and offset per tensor in file order; a table cut short and an offset past the end are
IoError Results, never a throw. `GgufTensor` carries the brief's four fields and no others
(asserted at `tests/stdlib/io/tensor-table.test.ts:197–199`). No tensor data read, no lookup, no
mmap shim, no dequantisation, no buffer view, no writer, no `docs/setu-plan/**` edit. One
CHANGELOG line (`CHANGELOG.md:12`). No new dependency, no TODO, no commented-out code, no clock
or randomness.

## Test evidence

Quoted from `ops/verifies/WP-4.4.3.md` (verified 2027-01-01, round 023, branch `ai/phase-4-5`,
implementing commit `6c0a462a`):

```
WP-4.4.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/tensor-table.test.ts -> fail (as expected) — `node --test dist/tests/stdlib/io/tensor-table.test.js` -> exit 1, `# tests 5 / # pass 4 / # fail 1`, first failure `not ok 5 - tensor table: a metadata array of arrays is an invalid Result, never a throw` (RangeError: Maximum call stack size exceeded)
  after:  tests/stdlib/io/tensor-table.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

The lane re-ran the same before/after: pre-fix source with the post-fix test 4 of 5 pass; branch
head 5 of 5 pass and `dist/tests/stdlib/io/` 33 of 33 pass; `tsc -p tsconfig.json` exit 0.

## Second reviewer pass

Agrees: **SHIP**, same nits. Adversarial pass over ~300 000 malformed inputs: `tensor_count`
2^53-1 and u64 max, `n_dims` 4294967295, a dim above 2^53-1, string lengths past the end, unknown
metadata and array element type ids, array count u64 max, nested ARRAY depth 20 000 and 50 000,
200 000 random tails, 100 000 random buffers, every prefix cut of a valid fixture — 0 throws, no
unbounded loop or recursion; every one an IoError Result.
