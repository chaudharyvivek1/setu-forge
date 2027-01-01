# WP-4.2.3 review

- **Package:** WP-4.2.3 — read_at (stdlib-fs, phase 4)
- **Branch:** `ai/phase-4-5` (implementing commit 4e1c52b0, base 7e42d266, reviewed at head 89d011cf)
- **Reviewed:** 2027-01-01, round 018, review lane (reviewer sub-agent + lane check)

## Verdict

**BLOCK** — 1 blocker.

## Findings

- [blocker] `src/stdlib/fs/read-at.ts:168` — `closeSync(fd)` sits unguarded in the `finally`
  block (lines 167–169). A failing `close(2)` (EIO on a network or FUSE filesystem, EBADF, EINTR)
  throws out of `readAt` and discards the `err(...)` the `catch` at lines 165–166 had already
  built, so the function can throw where the header at lines 26–29 and 103–106 promises "Nothing
  here throws", and where fs.md's acceptance line quoted in the brief says "Every function that
  can fail returns Result, never a panic." The sibling module does it right: `src/stdlib/fs/file.ts:146–150`
  wraps `closeSync` in `try/catch` and returns an `err` Result. Fix: wrap the close —
  `finally { try { closeSync(fd); } catch { /* the read result already decided the outcome */ } }`.
- [nit] `src/stdlib/fs/read-at.ts:90` — `ENOTDIR` is folded into `kind: "not-found"` and the
  message at line 91 reads "no such file (ENOTDIR)"; a path like `/tmp/x.bin/sub` is not missing,
  a component is not a directory. Either map it to `kind: "io"` with its own wording or say
  "not a directory (ENOTDIR)".
- [nit] `src/stdlib/fs/read-at.ts:97` — the generic message is `${call}: ${path}: ${detail}`
  where Node's `detail` already contains the path and the syscall ("EACCES: permission denied,
  open '/x/y'"), so the path appears twice.

## Scope check

In brief: new file `src/stdlib/fs/read-at.ts` with `readAt(path, offset, n)` → `Result<Uint8Array, IoError>`
and the brief's own alias `read_at` (line 173); `tests/stdlib/fs/read-at.test.ts` covers the
acceptance test ("read_at: reads the last 16 bytes correctly", 1,024-byte pattern file,
`read_at(path, 1008, 16)`), a missing path and an offset past the end as IoError Results, the
short read at EOF, and the argument checks (negative/fractional/NaN/Infinity offset or n, a
directory → EISDIR); one `CHANGELOG.md` line (CHANGELOG.md:19). No `docs/setu-plan/**` edit, no
new dependency (`node:fs` only), no TODO, no commented-out code, no clock or randomness in `src/`.
The sandbox-root check is left to the path layer and the fs capability, and documented at lines
50–52. No off-by-one at the EOF/limit edge: `offset === size` is an empty ok read, `offset > size`
is `out-of-range`, `n = 0` is an empty ok read, a short read returns the bytes that are there.

Out of brief: none.

Lane checks: tsc build clean; `node --test dist/tests/stdlib/fs/read-at.test.js` -> exit 0, 4 of
4 pass. The blocker at `read-at.ts:168` is not caught by the suite — no test makes `closeSync`
fail — so the suite stays green with the throw path present.

## Verifier block (quoted)

```
WP-4.2.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/fs/read-at.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/fs/read-at.js'`; `node --test dist/tests/stdlib/fs/read-at.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/src/stdlib/fs/read-at.js'`
  after:  tests/stdlib/fs/read-at.test.ts -> pass (exit 0, `# pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```
