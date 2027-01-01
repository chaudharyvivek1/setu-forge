# implement — round 016

Lane: implement (`ops/lanes/implement.md`). Branch: `ai/phase-4-5` (one shared branch, no branch
per package). Scope: phases 4-5.

`python3 tools/ledger.py next --status briefed,in-progress --limit 2` returned WP-4.4.4 (tensor
view, branch 4.4, risk high) and WP-4.5.1 (view type, branch 4.5, risk high). A high-risk
package takes the run alone, so WP-4.4.4 is this run's one package; WP-4.5.1 is left for the
next run.

## WP-4.4.4 — Tensor view

- status: `briefed` -> `in-progress` -> `implemented`
- commit: `9b931731` on `ai/phase-4-5` (code, test, CHANGELOG); the ledger and this report in
  the `chore(ledger)` commit that follows it
- files: `src/stdlib/io/gguf.ts` (edit — the tensor view section and `tensorView`),
  `tests/stdlib/io/tensor-view.test.ts` (new, 5 tests), `CHANGELOG.md` (one line)
- test: `tests/stdlib/io/tensor-view.test.ts` — "tensor view: a weight read matches the
  reference value" (the acceptance test) plus "tensor view: a view past the end of the mapping
  is an IoError Result, never a throw", "tensor view: a type the view cannot read is an IoError
  Result, never a throw", "tensor view: F16 elements read as half floats", "tensor view: the
  view aliases the mapping — no copy of the weights"
- failing-first evidence: `npx tsc -p tsconfig.json --noEmit` before the change —
  `tests/stdlib/io/tensor-view.test.ts(35,28): error TS2305: Module
  '"../../../src/stdlib/io/gguf.js"' has no exported member 'tensorView'`. After: 5/5 pass in
  `dist/tests/stdlib/io/tensor-view.test.js`; full suite 2430/2436, 0 fail.
- what it is: `tensorView(bytes: Uint8Array, entry: GgufTensor) -> Result<TensorView, IoError>`
  in `src/stdlib/io/gguf.ts`. It takes one entry of the tensor table (`parseTensorTable`,
  WP-4.4.3 — the table is not parsed a second time) and returns a typed view over the tensor's
  slice at `entry.offset`: `length` (the element count, the product of the dims; an empty dims
  list is 1), `elementSize`, `byteLength`, `read(i)` (element i, little-endian) and `bytes()`
  (a `subarray` of the same buffer — no copy of the weights). `GGML_TYPE_F32` (0) and
  `GGML_TYPE_F16` (1) are exported; the `Result` and `IoError` are the cursor's, not redefined.
- failure values, never a throw: `offset + byteLength > bytes.length` is `kind: "out-of-range"`,
  `code: "EIO"`, `position` the offset, the message naming the tensor and "past the end"; a
  type id the view does not read (the quantised blocks) and a negative, fractional or NaN
  offset are `kind: "invalid"`, `code: "EINVAL"`; a dim that is negative or a product above
  `Number.MAX_SAFE_INTEGER` is refused as `invalid` rather than rounded. `read(i)` outside
  0 .. length-1 is the `RangeError` a bad argument gets (as the cursor's constructor), not an
  IO failure. No diagnostic code: the 320-code catalogue has none for a format error.
- answers to the brief's open questions: the view is a small `TensorView` object with
  `read(i)` and `bytes()` over a `DataView` on the same buffer — not a `Float32Array` (the
  buffer's byte offset need not be aligned) and not `buffer_view[T]` (WP-4.5.1's borrow type is
  the typechecker's, out of scope here); the types read are F32 and F16, the plan fixes no
  list; the length is in elements and bounded by the product of the dims; the view aliases the
  mapping — its lifetime is the caller's, the borrow rules are WP-4.5.2; the out-of-range
  error is `IoError` (EIO), not E6001. Dequantisation and the mmap shim are not touched.

## Gate

`bash tools/verify.sh` → exit 0, **VERIFY PASSED**, 2436 tests, 2430 pass, 0 fail on
`ai/phase-4-5` (baseline before this run was also exit 0; the 5 new tests take 2431 -> 2436).

## Handoff payload

- files changed: `src/stdlib/io/gguf.ts`, `tests/stdlib/io/tensor-view.test.ts`,
  `CHANGELOG.md`, `ops/ledger.json`, `ops/runs/round-016/implement.md`
- test evidence: before — TS2305 (WP-4.4.4); after — 5/5 in
  `tests/stdlib/io/tensor-view.test.ts`, full suite 2430/2436, 0 fail, gate exit 0
- next briefed package: WP-4.5.1 (view type, branch 4.5, risk high — one package per run),
  then WP-4.5.2 (borrow rules, high risk)
- open question: none blocking.
