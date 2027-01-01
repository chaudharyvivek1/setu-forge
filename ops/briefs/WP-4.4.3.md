# Brief — WP-4.4.3: Tensor table

**Package:** WP-4.4.3 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.4.3.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md and fs.md,
docs/setu-plan/01-language/reference/primitive-types.md, and the seeded brief text kept below.

## 1. Goal
Name, dims, type, offset for every tensor.

Branch mission (seed): "Map a file into memory and parse the GGUF header and tensor table over the mapping, with no copy of the weights."
Seed dependencies: 4.2, 4.3. Seed metric: Fields 5.

## 2. Spec quotes
- "Streams, readers, writers, buffering and file handles." — docs/setu-plan/03-stdlib/io.md (Purpose)
- "| Effects | io |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/io.md (At a glance)
- "Every function that can fail returns Result, never a panic." — io.md (Acceptance checks)
- "Every handle is closed by defer or by scope." — io.md (Notes)
- "read is O(n) in the file size; list is O(n) in the entry count." — docs/setu-plan/03-stdlib/fs.md (Cost and effects)
- "The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit." — docs/setu-plan/01-language/reference/primitive-types.md (Meaning)
- "Name, dims, type, offset for every tensor." / "Count and names match the reference." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/gguf.ts` — edit (created by WP-4.4.2): add `parseTensorTable(bytes)` reading the
  tensor-count entries that follow the header, each `{name, dims, type, offset}`, returning an
  IoError Result (`{tag:"ok",value}` / `{tag:"err",error}`). A separate
  `src/stdlib/io/tensor-table.ts` is fine if 4.4.2 lands first.
- `tests/stdlib/io/tensor-table.test.ts` — new file (the acceptance test), with a small GGUF
  fixture whose tensor table is known.
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
Depends on the header parse (WP-4.4.2) and the cursor (branch 4.3) — report if absent rather
than starting a second header parser.

## 4. Acceptance test
`tests/stdlib/io/tensor-table.test.ts` — "tensor table: count and names match the reference":
parse the fixture's tensor table and compare with the reference table — same count, and the
same name, dims, type and offset for every tensor in order; an offset past the end of the
mapping returns an IoError Result, never a throw. Fails before (no module), passes after.
Metric: Fields 5.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no GGUF or
format code. Failure is the IoError error value (io.md, fs.md).

## 6. Out of scope
Reading or viewing tensor data (WP-4.4.4), the header fields (WP-4.4.2), the mmap shim
(WP-4.4.1), dequantisation or any numeric kernel, buffer views and lifetimes (branch 4.5),
writing a GGUF file, any plan document.

## 7. Open questions
- No plan page exists for this package and no page under docs/setu-plan mentions tensors: the spec is the roadmap table plus the seed lines. Recorded, not answered.
- The GGUF tensor type ids (F32, F16, Q4_0 ...) are not listed anywhere in the plan: does
  `type` carry the numeric id or a named enum the plan does not define?
- Are `dims` a list of ints or a fixed-length tuple? Is the table in file order, and is a lookup by name sorted or linear?
- Metric "Fields 5" vs four named fields (name, dims, type, offset) — is the fifth the count?
- Is the offset absolute in the file or relative to the data section?
- Does this package need the mmap mapping (WP-4.4.1) to exist, or only the byte cursor?
- **Size:** 2 engineer-days; likely one cycle once WP-4.4.2 is in.
