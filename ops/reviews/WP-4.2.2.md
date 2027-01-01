# WP-4.2.2 review

- **Package:** WP-4.2.2 — stat (stdlib-fs, phase 4)
- **Branch:** `ai/phase-4-5` (implementing commit 247cb88c, base 65f46c47)
- **Reviewed:** 2027-01-01, round 017, review lane (reviewer sub-agent + lane check)

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/fs/stat.ts:117` — the `isSymbolicLink()` branch is unreachable: `statSync`
  follows symlinks, so a symlink to a file stats as kind `"file"`. The kind value `"symlink"`
  advertised at `stat.ts:22` and `stat.ts:49` can therefore never be returned, and the header at
  `stat.ts:41` both promises follow-symlink semantics and lists `symlink` as a kind. Either drop
  the `"symlink"` from `StatKind` or note that only `lstat` would produce it.
- [nit] `src/stdlib/fs/stat.ts:126` — `export const statSync = stat` is an extra public alias the
  brief's Files-to-touch does not ask for and the header never documents; the test at
  `tests/stdlib/fs/stat.test.ts:53` pins it. Harmless, but either document it or drop it.
- [nit] `tests/stdlib/fs/stat.test.ts:89` — the test titled "a bad path argument is an invalid
  IoError Result" does not assert `kind: "invalid"` for the path-through-a-file case
  (`stat.test.ts:99` accepts `not-found` or `io`); only the empty path at `stat.test.ts:104`
  yields `invalid`. The title overstates what is checked.
- [nit] `src/stdlib/fs/stat.ts:122` — `mtime` is `info.mtimeMs`, which is fractional; the header at
  `stat.ts:20` says "milliseconds since the Unix epoch" without saying it is a float, and the test
  only checks `typeof number` (`stat.test.ts:65`).

## Scope check

In brief: `stat(path)` added in `src/stdlib/fs/stat.ts:81`, returning `{ size, mtime, kind }` in a
`Result<Stat, IoError>` in the `read-at.ts` shapes; it uses `node:fs`'s `statSync` (not fstat), as
the brief asks; a missing path is `not-found` ENOENT, an empty path is `invalid` EINVAL, and other
system failures are `io` with the errno; nothing throws. `tests/stdlib/fs/stat.test.ts` new and
covers the acceptance test (1,024-byte file, dir/file kinds, ENOENT Result) plus mtime and the bad
path; one `CHANGELOG.md` line. No `docs/setu-plan/**` edits, no new dependency, no commented-out
code, no TODO, no clock or randomness beyond the test's `Date.now()` bound on mtime. The
sandbox-root check is left to the path layer, as read_at does, and is documented.

Out of brief: the undocumented `statSync` alias export at `src/stdlib/fs/stat.ts:126` (nit above).

Lane checks: tsc build clean; `node --test dist/tests/stdlib/fs/stat.test.js` -> exit 0, 4 of 4
pass.

## Verifier block (quoted)

```
WP-4.2.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/fs/stat.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/fs/stat.js'`; `node --test dist/tests/stdlib/fs/stat.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/src/stdlib/fs/stat.js'`
  after:  tests/stdlib/fs/stat.test.ts -> pass (exit 0, `# pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```
