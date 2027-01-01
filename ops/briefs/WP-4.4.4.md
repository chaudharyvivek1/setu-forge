# Brief — WP-4.4.4: Tensor view

**Package:** WP-4.4.4 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.4.4.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md and fs.md,
docs/setu-plan/01-language/reference/primitive-types.md, and the seeded brief text kept below.

## 1. Goal
A typed view over one tensor's bytes.

Branch mission (seed): "Map a file into memory and parse the GGUF header and tensor table over the mapping, with no copy of the weights."
Seed dependencies: 4.2, 4.3. Seed metric: Views 1.

## 2. Spec quotes
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Every function that can fail returns Result, never a panic." — io.md (Acceptance checks)
- "The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit." — docs/setu-plan/01-language/reference/primitive-types.md (Meaning)
- "int is 64-bit on every target; a wider value needs bigint and a target that has it." — primitive-types.md (Edge cases and pitfalls)
- "A typed view over one tensor's bytes." / "A weight read matches the reference value." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/gguf.ts` — edit (created by WP-4.4.2 / WP-4.4.3): add `tensorView(bytes, entry)`
  returning a typed view over the tensor's slice at `entry.offset`, reading elements at the
  tensor's `type` with no copy of the weights. A separate `src/stdlib/io/tensor-view.ts` is fine.
- `tests/stdlib/io/tensor-view.test.ts` — new file (the acceptance test), with a small GGUF
  fixture whose tensor bytes are known.
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Depends on the tensor table (WP-4.4.3) and the cursor (branch 4.3) — report if absent rather
than parsing the table a second time.

## 4. Acceptance test
`tests/stdlib/io/tensor-view.test.ts` — "tensor view: a weight read matches the reference
value": a fixture tensor holds known little-endian F32 values; the view is taken from the tensor
table entry; its length equals the element count and reading element i returns the reference
value; a view whose offset+length passes the end of the mapping returns an IoError Result, never
a throw. Fails before (no module), passes after. Metric: Views 1.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no GGUF or
view code. Failure is the IoError error value (io.md, fs.md).

## 6. Out of scope
The tensor table itself (WP-4.4.3), the header (WP-4.4.2), the mmap shim (WP-4.4.1), the
`buffer_view[T]` type and its lifetime rules (WP-4.5.1–4.5.4 — this is the reader, not the
borrow checker), dequantisation or any numeric kernel, writing a GGUF file, any plan document.

## 7. Open questions
- No plan page exists for this package and no page under docs/setu-plan mentions tensors: the spec is the roadmap table plus the seed lines. Recorded, not answered.
- What is a "typed view": a typed-array view (e.g. Float32Array over the same ArrayBuffer), a `buffer_view[T]` from WP-4.5.1, or an accessor `read(i)`? The plan names none.
- Which element types must the view support (F32, F16, quantised blocks like Q4_0)? The plan fixes no type list.
- Does the view alias the mapping ("no copy of the weights") — and under what lifetime rule, before WP-4.5.2 exists?
- Is the view length in elements or in bytes? Is it bounded by the product of the tensor's dims?
- Error type for an out-of-range view — IoError, or the borrow checker's E6001?
- **Size:** 2 engineer-days; likely one cycle once WP-4.4.3 is in.
