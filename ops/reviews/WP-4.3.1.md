# WP-4.3.1 review

- **Package:** WP-4.3.1 — Byte cursor (stdlib-io, phase 4)
- **Branch:** `ai/phase-4-5` (implementing commit c856d4cb, base 7e42d266, reviewed at head 89d011cf)
- **Reviewed:** 2027-01-01, round 018, review lane (reviewer sub-agent + lane check)

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/io/cursor.ts:195–332` — the same file also carries the WP-4.3.2 typed reads
  (`take`, `readU16/32/64`, `readF32/64`, lines 197–269) and the WP-4.3.3 string read
  (`readString` / `read_string`, lines 278–332), which the brief's §6 puts out of this package's
  scope. They are separately ledgered, CHANGELOG'd (CHANGELOG.md:13 and :17) and verified
  (`ops/verifies/WP-4.3.2.md`, `WP-4.3.3.md`, `tests/stdlib/io/typed-reads.test.ts`,
  `string-read.test.ts`), so this is shared-branch accumulation and not a defect of 4.3.1; only
  the 4.3.1 surface was reviewed here. Noted so the integrator attributes the lines correctly.
- [nit] `src/stdlib/io/cursor.ts:185` — `this.bytes[this.pos] ?? 0`: the `?? 0` fallback is
  unreachable because line 177 has already rejected `pos >= lim` and `lim <= bytes.length`
  (line 147); it would silently return a wrong byte if the guard ever regressed.

## Scope check

In brief: `src/stdlib/io/cursor.ts` — the `Cursor` class over a `Uint8Array` with the
`position`, `limit` and `remaining` getters (lines 160–172) and `readU8()` / `read_u8()`
(lines 176–193), returning the runtime's `Result` shape `{ tag: "ok", value }` /
`{ tag: "err", error }` with an IoError `{ kind, code, position, message }`; a read at the limit
is `kind: "out-of-range"`, `code: "EIO"` and position does not move (line 177); a limit past the
buffer is capped to the buffer's length (line 147). The one permitted throw is the documented
`RangeError` on a bad constructor argument (lines 141–152) and it is the only `throw` in the
class. The `DataView` is built with `bytes.byteOffset` / `bytes.byteLength` (line 156), so a
`subarray` input reads correctly. `tests/stdlib/io/byte-cursor.test.ts` covers the acceptance
test "byte cursor: position advances by one" (8-byte buffer, starts at 0, `read_u8()` returns 10
and position is 1), a read at the limit as an IoError Result not a throw, a limit below and above
the buffer length, and the four members (`position`, `limit`, `remaining`, `read_u8` — the
brief's "Methods 4"). One `CHANGELOG.md` line (CHANGELOG.md:18). No `docs/setu-plan/**` edit, no
new dependency, no TODO, no commented-out code, no clock or randomness.

Out of brief: none for 4.3.1 (the 4.3.2/4.3.3 code in the same file is out of this package's
brief but belongs to its own packages — nit above).

Lane checks: tsc build clean; `node --test dist/tests/stdlib/io/byte-cursor.test.js` -> exit 0,
4 of 4 pass.

## Verifier block (quoted)

```
WP-4.3.1 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/byte-cursor.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/io/cursor.js'`; `node --test dist/tests/stdlib/io/byte-cursor.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/src/stdlib/io/cursor.js'`
  after:  tests/stdlib/io/byte-cursor.test.ts -> pass (exit 0, `# pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```
