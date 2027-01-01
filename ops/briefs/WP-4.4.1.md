# Brief — WP-4.4.1: mmap shim

**Package:** WP-4.4.1 · area stdlib-io · phase 4 · estimate 3 engineer-days · risk high
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.4.1.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/fs.md and io.md, docs/setu-plan/01-language/reference/fs-effect.md, primitive-types.md, and the seeded brief text kept below.

## 1. Goal
Map a file read-only and expose bytes.

Branch mission (seed): "Map a file into memory and parse the GGUF header and tensor table over the mapping, with no copy of the weights."
Seed dependencies: 4.2, 4.3. Seed metric: Platforms 2.

## 2. Spec quotes
- "File and directory operations with path safety checks." — docs/setu-plan/03-stdlib/fs.md (Purpose)
- "| Effects | fs |" and "| Error type | IoError |" — docs/setu-plan/03-stdlib/fs.md (At a glance)
- "Paths are confined to the sandbox root by the fs capability." — docs/setu-plan/03-stdlib/fs.md (Notes)
- "fs covers reading and writing files. Paths are checked against the sandbox root at runtime." — docs/setu-plan/01-language/reference/fs-effect.md (Meaning)
- "Python: builtins.open; JS: node:fs; Java: java.nio; browser targets: refused at compile time." — fs-effect.md (Lowering to targets)
- "Every handle is closed by defer or by scope." — docs/setu-plan/03-stdlib/io.md (Notes)
- "Every function that can fail returns Result, never a panic." — fs.md and io.md (Acceptance checks)
- "The primitive set is closed: int (64-bit), float (64-bit), string (UTF-8), bool, bytes, unit." — docs/setu-plan/01-language/reference/primitive-types.md (Meaning)
- "Map a file read-only and expose bytes." / "Mapping reads the first 16 bytes." — the package's scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/io/mmap.ts` — new file: a read-only map of a path returning the bytes in an
  IoError Result (same Result shape as `src/stdlib/fs/read-at.ts`: `{tag:"ok",value}` /
  `{tag:"err",error}`), plus the matching unmap/close.
- `tests/stdlib/io/mmap.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.
No `src/stdlib/io/` directory exists yet (branch 4.3 creates it — see open questions).

## 4. Acceptance test
`tests/stdlib/io/mmap.test.ts` — "mmap: mapping reads the first 16 bytes": write a temp file
with a known byte pattern; map it read-only; the first 16 bytes of the mapping equal the file's
first 16 bytes; a missing path returns an IoError Result, never a throw; the mapping is
released on unmap/scope end. Fails before (no module), passes after. Metric: Platforms 2.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no mmap or
memory-mapping code. Failure is the IoError error value (fs.md, io.md). W1031/W1032 (unsafe
block) are not introduced here.

## 6. Out of scope
The GGUF header parse (WP-4.4.2), the tensor table (WP-4.4.3), the tensor view (WP-4.4.4),
buffer views and lifetimes (branch 4.5), read_at (WP-4.2.3), the byte cursor (branch 4.3), the
sandbox-root capability check (path layer / fs capability), writing through a mapping (this
package is read-only), any plan document.

## 7. Open questions
- No plan page exists for this package and no page under docs/setu-plan mentions mmap, GGUF or tensors: the spec is the roadmap table plus the seed lines. Recorded, not answered.
- What is the "shim" on? Node's node:fs has no mmap call — is the mapping a Buffer view over a read file, or a native addon?
- What type does the mapping have — `bytes`, or a new mapped-bytes type the plan does not name
  (the primitive set is closed)?
- When is the mapping released: scope end, `defer`, or an explicit unmap call?
- Error type: IoError (fs) or a new error type? Effect: fs, io, or none?
- Metric "Platforms 2": which two platforms are meant?
- **Size:** 3 engineer-days, high risk — likely more than one cycle. Proposed split: (a) map
  read-only + first-16-bytes test, (b) release/lifetime, (c) second platform. Orchestrator decides.
