# Bug-fix — round 022

- **Branch:** `ai/phase-4-5`
- **Input:** the `needs-fix` packages in `ops/ledger.json` — WP-4.4.1, WP-4.4.3, WP-4.5.1
  (`python3 tools/ledger.py next --status needs-fix --limit 3`)
- **Gate:** `bash tools/verify.sh` -> exit 0, `VERIFY PASSED`, 20 of 20 checks ok
  (byte-identical rebuild `8d0d401741d6a35ef650f54d28b0d0646f859f67ec82a1674da385789a28b0d0`)

## WP-4.4.1 — mmap shim (stdlib-io, phase 4) — fix round 1

- **Finding** (`ops/reviews/WP-4.4.1.md`, BLOCK, 2 blockers): unguarded `closeSync(fd)` in the
  `finally` of `mmap`; `withMapping` discards the failed release of an ok body.
- **State:** already cleared on the branch by fix round 1 — `0fa55d18` ("guard the closeSync in
  mmap's finally and return the failed release of withMapping"), ledger set in `afda9f40`. A
  later ledger merge (`a6ca5074` / `21e70f9f`) took the older entry and reset the status to
  `needs-fix`. No code change this round.
- **Check:** at head, `src/stdlib/io/mmap.ts:179–184` wraps `closeSync` in `try { … } catch {}`;
  `withMapping` returns the release err when the body was ok and the release failed.
- **Verdict:** **fixed** — ledger re-set `implemented` (back to verify).

## WP-4.4.3 — Tensor table (stdlib-io, phase 4) — fix round 1

- **Finding** (`ops/reviews/WP-4.4.3.md`, BLOCK): `gguf.ts:294` `skipMetadataValue` recurses on
  nested `GGUF_TYPE_ARRAY` metadata with no depth bound — `RangeError` out of `parseTensorTable`.
- **State:** already cleared on the branch by fix round 1 — `6c0a462a` (ARRAY element type
  refused as invalid/EINVAL, array elements walked in a loop), ledger set in `afda9f40`; reset
  to `needs-fix` by the same ledger merge. No code change this round.
- **Check:** at head, `src/stdlib/io/gguf.ts:260–292` refuses an ARRAY element type and loops
  over scalar/string elements via `skipScalarValue`; the nested-array test is green.
- **Verdict:** **fixed** — ledger re-set `implemented` (back to verify).

## WP-4.5.1 — View type (stdlib-memory, phase 4) — fix round 1

- **Findings** (`ops/reviews/WP-4.5.1.md`, BLOCK, 2 blockers on the same clause):
  1. [blocker] `src/stdlib/memory/view.ts:104–106` — `bytes()` returns a writable
     `Uint8Array` subarray of the parent, so the acceptance line "read-only (no write path)" is
     not met and the header at `:27–29` is false.
  2. [blocker] `tests/stdlib/memory/view.test.ts:83–103` — the read-only test cannot fail for
     that clause; it passes against the module that has the write path.
- **Fix** (`src/stdlib/memory/view.ts`): `bytes()` is typed `Readonly<Uint8Array>` in the
  `BufferView` interface and in the implementation; the header now says the read-only guarantee
  is the type and records the residual aliasing honestly (a caller who reaches `.buffer` can
  still write the parent's storage; forbidding that is the borrow checker's job). No copy is
  lost, no other function changed.
- **Test** (`tests/stdlib/memory/view.test.ts`, read-only case only): a
  `// @ts-expect-error` on `view.bytes()[0] = 1` — the build fails if the type widens back
  (checked: with the type widened to `Uint8Array`, `tsc --noEmit` -> `error TS2578: Unused
  '@ts-expect-error' directive`, exit 2) — plus `assert.equal(parent[4], 1)` recording the
  runtime aliasing that is kept. No existing assertion weakened, no plan edit.
- **Verdict:** **fixed** — package set `implemented` (back to verify). The 5 nits were not
  blockers and were left alone (one finding, one change).

## Fixed / not fixed

- WP-4.4.1 — blocker 1, unguarded `closeSync`: fixed (on branch since round 021; ledger re-set)
- WP-4.4.1 — blocker 2, `withMapping` discards the release result: fixed (same)
- WP-4.4.3 — blocker, unbounded recursion on nested metadata arrays: fixed (same)
- WP-4.5.1 — blocker 1, `bytes()` writable: fixed
- WP-4.5.1 — blocker 2, read-only test cannot fail: fixed

## Ledger note

A ledger merge in the remote (`a6ca5074`, `21e70f9f`) reset WP-4.4.1 and WP-4.4.3 to the older
`needs-fix` entries; both are set `implemented` again here, their fixes unchanged on the branch.
