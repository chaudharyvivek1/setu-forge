# WP-4.3.2 review

- **Package:** WP-4.3.2 — Typed reads (stdlib-io, phase 4, risk low)
- **Branch:** `ai/phase-4-5` (package diff: `src/stdlib/io/cursor.ts` + `tests/stdlib/io/typed-reads.test.ts`, head 8ddd021b)
- **Reviewed:** 2027-01-01, round 018, review lane (reviewer sub-agent + lane check)

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/io/cursor.ts:203` — the failure message reads "a 8-byte read at position …"
  (only the 8-byte widths reach that wording). The error value itself is right
  (`kind: "out-of-range"`, `code: "EIO"`, position, message), so this is wording only. Fix:
  "an 8-byte read" or "a read of ${width} bytes at position …".
- [nit] `src/stdlib/io/cursor.ts:236` — `readU64` returns a JS `bigint` with no target-capability
  guard, while the module's own Result shape (`src/stdlib/io/cursor.ts:28`) and every other read
  return `number`. The brief leaves this open (`ops/briefs/WP-4.3.2.md` §7) and the choice is
  documented in the header (`src/stdlib/io/cursor.ts:57–59`), so it is not a defect of this diff.
  Fix: state the target requirement on the read's doc line, or reject `read_u64` on a target
  without bigint in the lowering.
- [nit] `tests/stdlib/io/typed-reads.test.ts:81` — no case reads through a `Uint8Array` subarray
  with a non-zero `byteOffset`. That is the one line in the change that can regress silently:
  `new DataView(bytes.buffer)` instead of
  `new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)` (`src/stdlib/io/cursor.ts:156`)
  would still pass the whole suite, since every buffer in the test is offset 0. Fix: add
  `new Cursor(backing.subarray(2))` and assert the u16 reads 0x1234. The code as written is
  correct — the lane check verified the offset case.
- [nit] `src/stdlib/io/cursor.ts:198` — `take()` bounds-checks only against `lim`, relying on
  `lim = min(limit, bytes.length)` (`src/stdlib/io/cursor.ts:147`) to keep the following
  `view.get*` inside the DataView; correct today, but the invariant is implicit, so a future
  change to the cap would turn a past-limit read into a `RangeError` throw, which the acceptance
  line forbids. Fix: one comment on line 198 recording that `lim <= view.byteLength`.

## Scope check

In brief: `src/stdlib/io/cursor.ts` — the five typed reads `readU16`/`readU32`/`readU64`/
`readF32`/`readF64` (lines 212–269) and their `read_u16` … `read_f64` aliases, over the shared
private `take(width, name)` helper (lines 197–209): bounds check `pos + width > lim` before the
read, position advanced by the width only on success, little-endian via `DataView.get*(…, true)`,
u64 as a bigint and the smaller widths as number. `tests/stdlib/io/typed-reads.test.ts` covers
the brief's acceptance test — one 26-byte little-endian buffer read back as u16 0x1234, u32
0x89abcdef, u64 0x0102030405060708n, f32 1.5 and f64 1.5 with position 2/6/14/18/26 after each
width (lines 40–78); a past-limit read as `tag: "err"`, kind "out-of-range", code "EIO", position
unchanged and no throw (lines 80–118), plus a limit-capped cursor and an empty one; the
bigint/number types and byte order (lines 120–137). Fails before (methods absent — TS2551), passes
after. One `CHANGELOG.md` line (CHANGELOG.md:18). No `docs/setu-plan/**` edit, no new dependency,
no TODO, no commented-out code, no clock or randomness.

Out of brief: `src/stdlib/io/cursor.ts:271–332` (`readString`/`read_string`), `:97`
(`DEFAULT_STRING_MAX_LENGTH`) and the header block `:61–77` are the WP-4.3.3 length-prefixed
string read, listed out of scope by the brief §6. They are separately ledgered, CHANGELOG'd
(CHANGELOG.md:14) and verified (`ops/verifies/WP-4.3.3.md`, `tests/stdlib/io/string-read.test.ts`),
so this is shared-branch accumulation, not a defect of 4.3.2; only the 4.3.2 surface was
reviewed here. Noted so the integrator attributes the lines correctly.

Lane checks: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/io/typed-reads.test.js` -> exit 0, 3 of 3 pass (with byte-cursor and
path-handling in the same run: 10 of 10 pass, 0 fail).

Risk tier is low (ROADMAP-PHASE-4-5.md: std.io = low), so no second reviewer pass.

## Verifier block (quoted)

```
WP-4.3.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/typed-reads.test.ts -> fail (as expected) — tsc: `error TS2551: Property 'read_u16' does not exist on type 'Cursor'. Did you mean 'read_u8'?`; `node --test dist/tests/stdlib/io/typed-reads.test.js` -> exit 1, `# tests 3 / # pass 0 / # fail 3`, first failure `not ok 1 - typed reads: u16, u32, u64, f32, f64 read the expected value`
  after:  tests/stdlib/io/typed-reads.test.ts -> pass (exit 0, `# pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.3.2.md`, verified 2027-01-01 round 014.)
