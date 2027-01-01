# Brief — WP-4.2.4: Path handling

**Package:** WP-4.2.4 · area stdlib-fs · phase 4 · estimate 2 engineer-days · risk low
**Shared branch:** ai/phase-4-5 (all phase 4-5 work lands here)
**Plan page:** none — docs/setu-plan/07-engineering/workpackages/WP-4.2.4.md does not exist.
**Source:** ops/ROADMAP-PHASE-4-5.md, docs/setu-plan/03-stdlib/fs.md and path.md, and the seeded brief text kept below.

## 1. Goal
Join and normalise on both separators.

Branch mission (seed): "Open, stat, read and map a file, with path handling that works on Windows and Linux."

## 2. Spec quotes
- "Cross-platform path parsing and joining." — docs/setu-plan/03-stdlib/path.md (Purpose)
- "Path, join, parent, name, extension, normalize" — docs/setu-plan/03-stdlib/path.md (Key API)
- "No string concatenation for paths; use join." — docs/setu-plan/03-stdlib/path.md (Notes)
- "| Effects | none |" and "| Error type | PathError |" — docs/setu-plan/03-stdlib/path.md (At a glance)
- "join and normalize are O(n) in the path length." — docs/setu-plan/03-stdlib/path.md (Cost and effects)
- "Paths are confined to the sandbox root by the fs capability." — docs/setu-plan/03-stdlib/fs.md (Notes)
- "Every function that can fail returns Result, never a panic." — path.md and fs.md (Acceptance checks)
- "Join and normalise on both separators." / "Ten path cases pass." — scope and acceptance lines (seed)

## 3. Files to touch
- `src/stdlib/path/index.ts` (or `src/stdlib/fs/path.ts`) — new file: `join`, `normalize`,
  `parent`, `name`, `extension` over both `/` and `\`; the module home is an open question below.
- `tests/stdlib/fs/path-handling.test.ts` — new file (the acceptance test).
- `CHANGELOG.md` — one line for the package.
- `docs/setu-plan/**` — must NOT be edited.

## 4. Acceptance test
`tests/stdlib/fs/path-handling.test.ts` — "path handling: ten path cases pass":
ten cases in one table — join("a","b"), join with a leading/trailing separator, a `\` input
accepted and normalised, normalize("a/./b/../c") = "a/c", a `..` above the root, parent, name,
extension, absolute vs relative, an empty segment. Fails before (no module), passes after.
Metric: Cases 10.

## 5. Diagnostics
None: the 320-code catalogue (docs/setu-plan/02-compiler/diagnostics/INDEX.md) has no path code.
Failure is the PathError error value (path.md) or IoError (fs.md) — see open questions.

## 6. Out of scope
open and the file handle (WP-4.2.1), stat (WP-4.2.2), read_at (WP-4.2.3), the sandbox-root
capability check's enforcement inside read/write (that is fs.md's fs capability), globbing
(std.glob), URL handling (std.url), the rest of branch 4.2, any plan document.

## 7. Open questions
- Which module is this — std.fs (the seed's branch 4.2, IoError) or std.path (STD-018, its own
  page, PathError, effects none)? path.md already names join and normalize.
- What separator does join emit: `/` everywhere, or `\` on Windows? "both separators" in the
  seed says what is accepted as input, not what is emitted.
- Is `normalize("..")` at the root an error or a clamp to the root?
- Does extension include the dot, and what does it return for "a.tar.gz" or a name with none?
- Are paths a plain string or a `Path` type (path.md's Key API lists `Path`)?
- **Size:** 2 engineer-days; likely one cycle, but the std.fs-vs-std.path choice changes the file.
