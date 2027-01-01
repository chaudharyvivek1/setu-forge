# WP-4.2.4 review

- **Package:** WP-4.2.4 — Path handling (stdlib-fs, phase 4)
- **Branch:** `ai/phase-4-5` (implementing commit b77eba31, base 7e42d266, reviewed at head 89d011cf)
- **Reviewed:** 2027-01-01, round 018, review lane (reviewer sub-agent + lane check)

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/path/index.ts:129–131` — a non-string part is reported as `kind: "nul"` with
  the message "a path part holds a NUL byte"; the kind and the message name the wrong cause for a
  type failure. The guard is unreachable from typed callers, so either give it its own message
  ("a path part is not a string") or drop the branch.
- [nit] `src/stdlib/path/index.ts:145–147` — `parent` pops the last raw segment without cleaning
  first, so `parent("a/./b")` is `"a/."` and `parent("a/../b")` is `"a/.."`, while every other
  entry point returns a cleaned path. Fix: `render(clean(segs, absolute), absolute)` after the
  pop and add one case to the table.
- [nit] `src/stdlib/path/index.ts:164–165` — `extension("..")` and `extension("/..")` return `"."`
  (the last dot of `".."` is at index 1, which passes `dot <= 0`); `path.posix.extname` returns
  `""` for both. Treat a name that is exactly `".."` as having no extension.

## Scope check

In brief: `src/stdlib/path/index.ts` with `join`, `normalize`, `parent`, `name`, `extension`
over both `/` and `\`, results written with `/`; the module home is `std.path` / `PathError`
(the brief's own open question allows it) and documented at lines 1–45; `isAbsolute` (line 90)
is an extra export beyond path.md's Key API list but is needed by the brief's own "absolute vs
relative" acceptance case — in brief. `tests/stdlib/fs/path-handling.test.ts` covers the
acceptance test "path handling: ten path cases pass" with a table whose length is asserted at
line 53 (`cases.length === 10`), the PathError cases (empty path, NUL byte, `join()` with no
part) and the clean rules (relative `..` kept, absolute `..` clamped at the root, root, `.`,
`parent` of a single name, `name` of the root, dotfile extension). One `CHANGELOG.md` line
(CHANGELOG.md:20). No `docs/setu-plan/**` edit, no new dependency, no TODO, no commented-out
code, no clock or randomness. No throw path: the four path-taking calls funnel through `check`
(line 74), and `join` returns a PathError rather than throwing. Checked against `path.posix`
over 17 path inputs and 9 join combinations: the only disagreements are the two documented
rules (trailing separator dropped; relative `..` kept) plus the nits above.

Out of brief: none.

Lane checks: tsc build clean; `node --test dist/tests/stdlib/fs/path-handling.test.js` -> exit 0,
3 of 3 pass.

## Verifier block (quoted)

```
WP-4.2.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/fs/path-handling.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/path/index.js'`; `node --test dist/tests/stdlib/fs/path-handling.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/src/stdlib/path/index.js'`
  after:  tests/stdlib/fs/path-handling.test.ts -> pass (exit 0, `# pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```
