# WP-4.4.3 review

- **Package:** WP-4.4.3 — Tensor table (stdlib-io, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ 4d69871f — `src/stdlib/io/gguf.ts:147–381` (new), `tests/stdlib/io/tensor-table.test.ts` (new), blob e7e01fb2
- **Reviewed:** 2027-01-01, round 021, review lane — first pass, then a second reviewer pass
  (reviewer sub-agents, high-risk tier, ROADMAP-PHASE-4-5.md:15 `4.4 mmap + GGUF reader = high`)

## Verdict

**BLOCK** — 1 blocker.

## Findings

- [blocker] `src/stdlib/io/gguf.ts:294` — `skipMetadataValue` recurses on itself for every element
  of a `GGUF_TYPE_ARRAY` metadata value (`:279–298`) and never refuses an array whose element
  type is itself `ARRAY` (9). A malformed metadata entry of nested arrays therefore grows the JS
  call stack once per level, at 12 bytes a level (u32 element type + u64 count), and
  `parseTensorTable` throws `RangeError: Maximum call stack size exceeded` out of a
  Result-returning function instead of returning an err value. Reproduced by both reviewer
  passes and by this lane against the compiled module: a ~100 KB fixture of nested arrays
  (depth ~8 400, and depth 20 000) throws; depth 5 000 returns an err Result. This breaks the
  quoted rule "Every function that can fail returns Result, never a panic." (io.md; brief §2)
  and the function's own "never a throw" at `:311–312`. Fix: reject
  `elementType.value === GGUF_TYPE_ARRAY` at `:280–281` with `kind: "invalid"`, `code: "EINVAL"`
  (a GGUF array holds scalar or string elements, never arrays), and replace the recursion with an
  explicit work stack so the depth is bounded by the buffer, not the call stack; add a
  deeply-nested-array fixture asserting an err Result and no throw.

Nits (do not block; fix with the blocker if cheap):

- [nit] `src/stdlib/io/gguf.ts:368–375` — an offset past the end of the buffer is reported as
  `kind: "invalid"` / `code: "EINVAL"`, while the same condition in the sibling `tensorView`
  (`:513–519`) is `kind: "out-of-range"` / `code: "EIO"`, and the module's own contract
  (`:38–41`) gives `out-of-range`/`EIO` to a read that runs past the buffer. The brief only asks
  for an IoError Result, so this does not block, but a caller switching on `kind` gets two
  answers for one failure. Fix: `kind: "out-of-range"`, `code: "EIO"` at `:370–371` and the same
  at `tests/stdlib/io/tensor-table.test.ts:215–216`.
- [nit] `src/stdlib/io/gguf.ts:368` — `at >= bytes.length` refuses a zero-element tensor whose
  offset is exactly the end of the buffer (dims containing 0, byteLength 0), which `tensorView`
  would accept (`:513` uses `>`). Fix: `at > bytes.length`, or say why the end offset is
  refused.
- [nit] `src/stdlib/io/gguf.ts:285` — the array element count is bounded by the cursor's
  remaining *bytes*, so a count of 10^8 one-byte elements in a 100 MB buffer spins 10^8 loop
  iterations before failing. Bounded, not unbounded. Fix (optional): divide by the element's
  minimum width before looping.
- [nit] `src/stdlib/io/gguf.ts:299–305` — the refusal of an unknown metadata value type id (the
  `default` branch, e.g. type 13) is documented at `:257` but untested. Fix: one fixture with a
  type-13 metadata entry, asserting `invalid`/`EINVAL`.
- [nit] `src/stdlib/io/gguf.ts:244` — a `TextDecoder` is constructed per string; one module-level
  instance would do. No correctness effect.
- [nit] `tests/stdlib/io/tensor-table.test.ts:221–236` — the truncated-table sweep starts at the
  first tensor entry (`tableStart`); a cut inside the metadata section is not swept. Fix: start
  the loop at `GGUF_HEADER_SIZE`.

## Scope check

In brief: `src/stdlib/io/gguf.ts:313–381` — `parseTensorTable(bytes) -> Result<{count, tensors},
IoError>`: the header via `parseHeader` (`:314`, not re-parsed), the metadata key/value section
walked only to reach the table (`:320–327`), then `tensor_count` entries of `name` (GGUF string:
u64 length + UTF-8, `:224–253`), `n_dims` u32, dims u64 each, `type` u32 and `offset` u64
(`:331–378`), returned in file order as `{ count, tensors }` (`:181–186`, `:380`). The entry
interface `GgufTensor` carries the brief's four fields and no others (`:169–178`). The
`GGUF_TYPE_*` ids (`:189–201`) and the array walk are the metadata skip the goal requires
("after skipping the metadata key/value section"), not a second parser; no tensor data is read,
no name lookup added, no mmap shim, no dequantisation, no buffer view, no writer. Lengths are
checked against `cursor.remaining` before any allocation (`:228–237`); dims and offsets are
refused above 2^53 (`:342–349`, `:359–366`); `type` is the raw ggml numeric id (documented
answer to brief §7, `:160`, `:174–175`); `offset` is file-absolute (documented at `:161`,
`:176`), consistent with `tensorView`. One `CHANGELOG.md` line (CHANGELOG.md:12). No
`docs/setu-plan/**` edit, no new dependency, no TODO, no commented-out code, no clock or
randomness.

Out of brief: none.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/io/tensor-table.test.js` -> 4 of 4 pass, 0 fail; the nested-array fixture above
throws out of `parseTensorTable` (the blocker).

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given only `gguf.ts`, `cursor.ts`, the three tests and the
three briefs, returned **BLOCK** on WP-4.4.3 and named the same line: the unbounded recursion at
`gguf.ts:294` (`skipMetadataValue`, array case `:279–298`), reproduced at depth 8 365 on a
100 433-byte buffer (`RangeError: Maximum call stack size exceeded`). Its nits (the `at >=
bytes.length` end-offset refusal at `:368`, the loose array-count bound at `:285`) are recorded
above. Both passes agree on the blocker; the lane re-ran the reproduction at depth 20 000.

## Verifier block (quoted)

```
WP-4.4.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/tensor-table.test.ts -> fail (as expected) — tsc: `error TS2305: Module '.../io/gguf.js' has no exported member 'parseTensorTable'`; `node --test dist/tests/stdlib/io/tensor-table.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `not ok 1` (missing export at import)
  after:  tests/stdlib/io/tensor-table.test.ts -> pass (exit 0, `# pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.4.3.md`, verified 2027-01-01 round 014.)

Note on the diff: `git diff main...ai/phase-4-5 -- src/stdlib/io/gguf.ts` is empty — `main`'s
snapshot already carries the same blob (e7e01fb2) via the squashed snapshot commit 6398a96b
(the merge-clobber class noted in `ops/runs/round-020.md`). The review is of the file at the
branch head 4d69871f, which is byte-identical to main's copy.
