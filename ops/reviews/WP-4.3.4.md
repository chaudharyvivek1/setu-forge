# WP-4.3.4 review

- **Package:** WP-4.3.4 — Writer (stdlib-io, phase 4, risk low)
- **Branch:** `ai/phase-4-5` (package diff: `src/stdlib/io/writer.ts` (new), `tests/stdlib/io/writer.test.ts` (new), head a8582c49)
- **Reviewed:** 2027-01-01, round 019, review lane

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/io/writer.ts:207–210` — `write_string` encodes the whole string with
  `TextEncoder` before the 4 GiB u32-prefix check, so a string that cannot fit the prefix is
  allocated first and refused afterwards. No real input reaches it (a 4 GiB string), and the
  buffer is untouched on the throw. Fix (optional): check `value.length > 0xffffffff` before the
  encode, or state in the comment that the encode is the measure.
- [nit] `src/stdlib/io/writer.ts:34–41` — the module argues that nothing here can fail at run
  time and therefore no `Result` is returned, which is a sound reading of "Every function that
  can fail returns Result". It is a design decision the brief left open (§7), and it is stated in
  the header. Fix (optional): name the decision in the CHANGELOG line too, so the integrator
  sees it without opening the file.
- [nit] `src/stdlib/io/writer.ts:93–102` — `reserve` doubles without an upper bound; a write past
  `2^31` bytes would grow until the allocation throws a `RangeError` rather than an IoError. Out
  of the brief's scope (the buffer is in-memory, nothing is flushed), noted only.
- [nit] `tests/stdlib/io/writer.test.ts:39` — `write_f32(1.5)` and `write_f64(-2.25)` are exact
  in binary, so the round-trip cannot catch an endianness slip in the float paths alone (the
  integer fields would). Fix (optional): add a non-exact float such as `0.1` and compare the
  bytes, not the value.

## Scope check

In brief: `src/stdlib/io/writer.ts` — `Writer` over a growable `Uint8Array` with `writeU8/16/32/64`,
`writeF32/F64`, `writeString` and the brief's snake_case aliases (`:121`, `:136`, `:151`, `:166`,
`:181`, `:196`, `:218`), every value range-checked before a byte is appended (a refused write
leaves the buffer unchanged, `:112–114` and the test at `tests/stdlib/io/writer.test.ts:132`),
little-endian via `DataView.set*(…, true)`, u64 as a `bigint` to match `read_u64`, the string as a
u32 byte length then UTF-8 — the exact shape `Cursor.read_string` reads. The acceptance test
`tests/stdlib/io/writer.test.ts:33–92` writes u8, u16, u32, u64, f32, f64 and a length-prefixed
string, reads them back with the cursor, writes them again and compares the two buffers byte for
byte, with the length equal to the sum of the field widths (line 44–45). Growth past the first
capacity (94–106), the string prefix (108–123) and the RangeError refusals (125–133) follow.
One `CHANGELOG.md` line (CHANGELOG.md:13). No `docs/setu-plan/**` edit, no new dependency, no
TODO, no commented-out code, no clock or randomness; the buffer is a plain `Uint8Array` and the
byte order is fixed.

Out of brief: none. (`src/stdlib/io/cursor.ts` in the same tree is WP-4.3.1 - 4.3.3, already
reviewed; nothing in `writer.ts` imports it except the test.)

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/io/string-read.test.js dist/tests/stdlib/io/writer.test.js
dist/tests/stdlib/io/mmap.test.js` -> 12 of 12 pass, 0 fail.

Risk tier is low (ROADMAP-PHASE-4-5.md:14, std.io = low), so no second reviewer pass.

## Verifier block (quoted)

```
WP-4.3.4 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/writer.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/io/writer.js'`; `node --test dist/tests/stdlib/io/writer.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/src/stdlib/io/writer.js'`
  after:  tests/stdlib/io/writer.test.ts -> pass (exit 0, `# pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.3.4.md`, verified 2027-01-01 round 014.)
