# Brief — WP-4.4.3: Tensor table

**Package:** WP-4.4.3 · area stdlib-io · phase 4 · estimate 2 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** docs/setu-plan/07-engineering/workpackages/WP-4.4.3.md (owner: stdlib-io owner)
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/io.md
(doc paths below are relative to docs/setu-plan/; the WP page is under 07-engineering/workpackages/)

## 1. Goal
Read the tensor table over the mapping: name, dims, type and offset for every tensor.

Branch mission: "Map a file into memory and parse the GGUF header and tensor table over the
mapping, with no copy of the weights." — WP-4.4.3.md (Scope, Branch 4.4)

## 2. Spec quotes
- "| 4.4 mmap + GGUF reader | high | WP-4.4.1 - WP-4.4.4 |" — ops/ROADMAP-PHASE-4-5.md (The packages)
- "Risk tiers: high = memory safety, threads, mmap." — ops/ROADMAP-PHASE-4-5.md (Risk tiers)
- "Name, dims, type, offset for every tensor." — WP-4.4.3.md (Scope)
- "Count and names match the reference." — WP-4.4.3.md (Acceptance)
- "Every function that can fail returns Result, never a panic." — 03-stdlib/io.md (Acceptance checks)
- "The change has a test that fails before it and passes after it." — WP-4.4.3.md (Acceptance)

## 3. Files to touch
- `src/stdlib/io/gguf.ts` — extend (or `gguf-tensors.ts`, new): the tensor table over the mapped
  byte view — for each tensor a name, dims, type and offset; a table that runs past the view is
  an IoError Result.
- `tests/stdlib/io/gguf-tensors.test.ts` — new file (the acceptance test).
- `tests/fixtures/gguf/` — new fixture: a header, the metadata block to skip, and a two-tensor table.
- `CHANGELOG.md` — one line for the package.
- the docs page for the new behaviour (a `docs/guides/` page) — never `docs/setu-plan/**`.

## 4. Acceptance test
`tests/stdlib/io/gguf-tensors.test.ts` — "tensor table: count and names match the reference":
the parsed table's length equals the header's tensor count; the names, in order, equal the
reference names; each entry carries dims, type and offset; an offset lies inside the mapping;
a table truncated mid-entry is an IoError Result, not a throw. Fails before (no module), passes
after. Metric: Fields 5.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no GGUF code.
Failure is the IoError error value (03-stdlib/io.md).

## 6. Out of scope
The mmap shim (WP-4.4.1), the header parse (WP-4.4.2), the tensor view and its lifetime
(WP-4.4.4 and branch 4.5), reading tensor data or any quantised type decoding, the metadata KV
values, any plan document.

## 7. Open questions
- Reaching the tensor table means skipping the metadata key/value block, and WP-4.4.2's scope is
  the four counts only. Which package skips the KV block — this one?
- Is `offset` relative to the start of the tensor data section (the GGUF convention) or an
  absolute file offset? The scope line just says "offset".
- Are dims stored in file order (GGUF writes ne[0], the fastest-varying dimension, first) or
  reversed to row-major? The plan does not say.
- Which tensor types must be named — the full GGUF enum (F32, F16, Q4_0 …) or a subset?
- Is the data section aligned to `general.alignment` (GGUF default 32), and is that alignment
  this package's or the tensor view's (WP-4.4.4)?
- What is the "reference" the acceptance line means — the same one WP-4.4.2 needs?
- **Size:** 2 engineer-days; likely one cycle.
