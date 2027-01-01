# WP-4.4.4 review

- **Package:** WP-4.4.4 — Tensor view (stdlib-io, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ 4d69871f — `src/stdlib/io/gguf.ts:383–548` (new), `tests/stdlib/io/tensor-view.test.ts` (new), blob e7e01fb2
- **Reviewed:** 2027-01-01, round 021, review lane — first pass, then a second reviewer pass
  (reviewer sub-agents, high-risk tier, ROADMAP-PHASE-4-5.md:15 `4.4 mmap + GGUF reader = high`)

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/io/gguf.ts:536–538` — `read(i)` throws a `RangeError` on an index outside
  0..length-1, from a module whose quoted line is "Every function that can fail returns Result,
  never a panic." It is documented as a programming error (`:415–416`, `:441`), mirrors the
  already-reviewed `Cursor` constructor (`cursor.ts:141–152`) and `read` does not return a
  Result; the rule targets a failure of input parsing, so this is recorded, not blocking. Fix
  (optional, if the plan line is read strictly): return `Result<number, IoError>`
  `out-of-range`/`EIO` and update `tests/stdlib/io/tensor-view.test.ts:264–265`.
- [nit] `src/stdlib/io/gguf.ts:502–510` and `:466–473` — two documented branches are untested:
  a dims list whose product is not a safe integer or that holds a negative/NaN dim, and the
  empty-dims scalar (length 1). Both behave as documented when run. Fix: add dims `[2**30, 2**30]`
  and `[-1]` (err `invalid`/`EINVAL`) and dims `[]` (ok, length 1) to the test.
- [nit] `src/stdlib/io/gguf.ts:512–513` — `byteLength = length * elementSize` and
  `offset + byteLength` are doubles that can exceed 2^53 for an extreme dims product; the
  rounded comparison always stays far above any real buffer length (no reachable throw was
  found), so this is theoretical. Fix (optional): compute the bound in `BigInt`, or refuse a
  `length * elementSize` above `Number.MAX_SAFE_INTEGER` in `elementCount`.
- [nit] `tests/stdlib/io/tensor-view.test.ts:245–266` — the aliasing test uses a fixture whose
  `Uint8Array` has byteOffset 0, so an input that is itself a subarray with a non-zero
  byteOffset (the mmap `bytes()` shape) is not pinned by a test. The second reviewer ran it by
  hand: `padded.subarray(7)` gives the right `bytes().byteOffset` and the right values. Fix: add
  that case.

## Scope check

In brief: `src/stdlib/io/gguf.ts:480–548` — `tensorView(bytes, entry) -> Result<TensorView,
IoError>` takes one `GgufTensor` from the table (WP-4.4.3, not parsed a second time) and returns
a typed view over the same buffer at `entry.offset`: a `DataView` on
`bytes.buffer, bytes.byteOffset + offset` (`:524`) and a `subarray` for `bytes()`
(`:544–546`), so no copy of the weights is made; `length` is the element count, the product of
the dims (`:466–474`, `:502–512`), `elementSize` 4 for F32 and 2 for F16 (`:448–452`),
`read(i)` little-endian at the entry's type (`:540–542`) with the F16 decode at `:455–462`
(subnormal, ±Infinity and NaN handled). Bounds are checked before the `DataView` is built
(`:513–520`), so the constructor cannot throw on a bad offset; a negative, fractional or NaN
offset (`:483–490`), a dims product that is not a safe integer (`:502–510`) and a type id the
view does not read (`:492–500`) are `invalid`/`EINVAL`; an out-of-range view is
`out-of-range`/`EIO` (`:513–519`). F32 and F16 only is the documented answer to brief §7
(`:400–405`); no `buffer_view[T]` type or lifetime rule, no dequantisation, no kernel, no mmap
shim, no header or table re-implementation, no writer. One `CHANGELOG.md` line (CHANGELOG.md:11).
No `docs/setu-plan/**` edit, no new dependency, no TODO, no commented-out code, no clock or
randomness.

Out of brief: none.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/io/tensor-view.test.js` -> 5 of 5 pass, 0 fail.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given only `gguf.ts`, `cursor.ts`, the three tests and the
three briefs, returned **SHIP** on WP-4.4.4. It additionally checked the F16 decode against an
independent bit conversion over all 65 536 bit patterns (0 mismatches, including −0, subnormals,
±Infinity and NaN) and the non-zero-byteOffset subarray case by hand. Its nits (the `RangeError`
index guard, the double-precision bound, the missing subarray-offset test) are the ones recorded
above. Both passes agree.

## Verifier block (quoted)

```
WP-4.4.4 verify
  gate: bash tools/verify.sh -> exit 0 (17 of 17 checks ok)
  before: tests/stdlib/io/tensor-view.test.ts -> fail (as expected) — tsc: `error TS2305: Module '.../io/gguf.js' has no exported member 'tensorView'`; `node --test dist/tests/stdlib/io/tensor-view.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `not ok 1` (SyntaxError: does not provide an export named 'tensorView')
  after:  tests/stdlib/io/tensor-view.test.ts -> pass (exit 0, `# tests 5 / # pass 5 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.4.4.md`, verified 2027-01-01 round 016.)

Note on the diff: `git diff main...ai/phase-4-5 -- src/stdlib/io/gguf.ts` is empty — `main`'s
snapshot already carries the same blob (e7e01fb2) via the squashed snapshot commit 6398a96b
(the merge-clobber class noted in `ops/runs/round-020.md`). The review is of the file at the
branch head 4d69871f, which is byte-identical to main's copy.
