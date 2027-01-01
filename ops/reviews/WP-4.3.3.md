# WP-4.3.3 review

- **Package:** WP-4.3.3 — String read (stdlib-io, phase 4, risk low)
- **Branch:** `ai/phase-4-5` (package diff: `src/stdlib/io/cursor.ts` `readString`/`read_string`, `tests/stdlib/io/string-read.test.ts`, head a8582c49)
- **Reviewed:** 2027-01-01, round 019, review lane

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/io/cursor.ts:298` — the cap refusal reports `kind: "out-of-range"`, while
  `read_at` reserves `out-of-range` for an offset past the end of the file and uses `invalid`
  for a bad argument. The claim is a length the cursor refuses, so either kind reads; the test
  pins `out-of-range` (`tests/stdlib/io/string-read.test.ts:45`). Fix (optional): note in the
  header which of the two kinds a cap refusal is, so the next reader does not "fix" it.
- [nit] `src/stdlib/io/cursor.ts:279` — `maxLen = 0` is accepted (only a negative or fractional
  cap is refused), which turns the cap into "empty strings only". Harmless and documented by the
  message; a `maxLen < 1` refusal would be stricter. No test asserts either way.
- [nit] `tests/stdlib/io/string-read.test.ts:46` — the message assertion `/10485760|length cap|cap/`
  is loose enough to match any message with the word "cap". Fix: assert the claimed number and
  the cap number in the same message.

## Scope check

In brief: `Cursor.readString(maxLen = DEFAULT_STRING_MAX_LENGTH)` (`src/stdlib/io/cursor.ts:278–327`)
and its `read_string` alias (`:330–332`), plus the exported default cap
`DEFAULT_STRING_MAX_LENGTH = 1024 * 1024` (`:97`) — a little-endian u32 length prefix read with
`view.getUint32(pos, true)` (`:295`), the cap refused at `:296–303` **before** any byte is taken,
the past-the-limit claim refused at `:305–312`, the bytes taken as a `subarray` (no copy, nothing
allocated) and decoded with a fatal `TextDecoder` (`:313–324`) so invalid UTF-8 is
`kind: "invalid"`; on every err path `pos` is untouched (`pos` moves only at `:325`). `tests/stdlib/io/string-read.test.ts`
covers the brief's acceptance test — a 10 * 1024 * 1024 claim refused as an IoError Result with
position 0 (lines 37–50), a prefixed UTF-8 string read back (52–65), a claim past the limit and a
short prefix refused without a throw (67–81), a caller-supplied cap and invalid UTF-8 (83–100).
One `CHANGELOG.md` line (CHANGELOG.md:14). No `docs/setu-plan/**` edit, no new dependency, no
TODO, no commented-out code, no clock or randomness. The `IoError`/`Result` pair is imported from
`src/stdlib/fs/read-at.ts` — the same error type the brief quotes.

Out of brief: none. (`readU16`…`readF64` in the same file are WP-4.3.2, already reviewed.)

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/io/string-read.test.js dist/tests/stdlib/io/writer.test.js
dist/tests/stdlib/io/mmap.test.js` -> 12 of 12 pass, 0 fail.

Risk tier is low (ROADMAP-PHASE-4-5.md:14, std.io = low), so no second reviewer pass.

## Verifier block (quoted)

```
WP-4.3.3 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/string-read.test.ts -> fail (as expected) — tsc: `error TS2305: Module '.../io/cursor.js' has no exported member 'DEFAULT_STRING_LIMIT'`; `node --test dist/tests/stdlib/io/string-read.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `not ok 1` (missing export at import)
  after:  tests/stdlib/io/string-read.test.ts -> pass (exit 0, `# pass 4 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.3.3.md`, verified 2027-01-01 round 014.)
