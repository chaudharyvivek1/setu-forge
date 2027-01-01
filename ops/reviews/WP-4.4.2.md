# WP-4.4.2 review

- **Package:** WP-4.4.2 — GGUF header parse (stdlib-io, phase 4, risk **high**)
- **Branch:** `ai/phase-4-5` @ 4d69871f — `src/stdlib/io/gguf.ts:1–145` (new), `tests/stdlib/io/gguf-header.test.ts` (new), blob e7e01fb2
- **Reviewed:** 2027-01-01, round 021, review lane — first pass, then a second reviewer pass
  (reviewer sub-agents, high-risk tier, ROADMAP-PHASE-4-5.md:15 `4.4 mmap + GGUF reader = high`)

## Verdict

**SHIP** — 0 blockers.

## Findings

- [nit] `src/stdlib/io/gguf.ts:94–104` — the refusal of a u64 count above `Number.MAX_SAFE_INTEGER`
  (`kind: "invalid"`, `code: "EINVAL"`, position 8 / 16) is documented at `:50–53` but untested:
  `tests/stdlib/io/gguf-header.test.ts:80` exercises only in-range large counts (0x1_0000_0001 and
  4_000_000_000). Both reviewer passes confirmed by running it that 2^53 is refused and 2^53−1 is
  ok. Fix: add a case with `tensor_count = 2^53` and one with `metadata_kv_count = 2^63`.
- [nit] `tests/stdlib/io/gguf-header.test.ts:54–64` — the "reference parser" is a DataView reader
  written in the same test from the same assumed layout, so the acceptance line "Matches a
  reference parser" is a layout cross-check, not a comparison with an outside implementation
  (llama.cpp's gguf reader). The brief names no reference (brief §7), so this is recorded, not
  blocking.
- [nit] `src/stdlib/io/gguf.ts:126–127` — `version` is returned as any u32, not checked against
  the versions whose header layout this is (GGUF v1 has 32-bit counts, so a v1 file would be
  misparsed rather than refused). The brief leaves the target version open (§7). Fix (optional):
  refuse `version < 2` as `invalid`/`EINVAL`, or say in the header that the version is not
  checked.

## Scope check

In brief: `src/stdlib/io/gguf.ts:108–145` — `parseHeader(bytes) -> Result<GgufHeader, IoError>`
reading the four fields the package names, little-endian, in the order its scope line gives:
magic 0..4 (`:111–124`), version u32 4..8 (`:126`), tensor_count u64 8..16 (`:129`), metadata
count u64 16..24 (`:134`), returning `{ magic, version, tensorCount, metadataCount }` (`:139–144`),
with the two constants at `:68–71` and the `GgufHeader` interface at `:74–83`. It reads through
the reviewed std.io `Cursor` (`:64`, `:109`) — no second cursor, no second byte-order rule; the
Result shape and the `IoError` are imported from `./cursor.js` (`:65`), not redefined. Error
kinds follow the contract stated at `:36–41` (bad magic → `invalid`/`EINVAL` at position 0;
buffer shorter than the field → `out-of-range`/`EIO`). No metadata section, no tensor table, no
tensor view, no mmap shim, no writer. One `CHANGELOG.md` line (CHANGELOG.md:13). No
`docs/setu-plan/**` edit, no new dependency (only `./cursor.js`), no TODO, no commented-out code,
no clock or randomness. The open questions the brief records (no plan page; version; reference
parser; input is bytes rather than a mapping) are answered in the file header (`:19–62`) and no
answer contradicts a quoted spec line.

Out of brief: none. The doc-page acceptance line (WP-4.4.2.md "the docs page ... is updated in the
same pull request") is met by the CHANGELOG line only — the brief itself forbids editing
`docs/setu-plan/**` (§3), the same reading every earlier std.io review took.

Lane check: `npx tsc -p tsconfig.json` -> exit 0; `node --test
dist/tests/stdlib/io/gguf-header.test.js` -> 3 of 3 pass, 0 fail. 20 000 fuzzed buffers (random
and `GGUF`-prefixed) through `parseHeader`: no throw.

## Second reviewer pass (high-risk tier)

An independent reviewer sub-agent, given only `gguf.ts`, `cursor.ts`, the three tests and the
three briefs, returned **SHIP** on WP-4.4.2, with the same untested >2^53 count refusal as its
only finding. It also re-ran the suite (3/3) and 60 000 fuzzed buffers (no throw). Both passes
agree.

## Verifier block (quoted)

```
WP-4.4.2 verify
  gate: bash tools/verify.sh -> exit 0 (20 of 20 checks ok)
  before: tests/stdlib/io/gguf-header.test.ts -> fail (as expected) — tsc: `error TS2307: Cannot find module '../../../src/stdlib/io/gguf.js'`; `node --test dist/tests/stdlib/io/gguf-header.test.js` -> exit 1, `# tests 1 / # pass 0 / # fail 1`, first failure `ERR_MODULE_NOT_FOUND: Cannot find module '.../dist/src/stdlib/io/gguf.js'`
  after:  tests/stdlib/io/gguf-header.test.ts -> pass (exit 0, `# pass 3 / # fail 0`)
  code:   node dist/src/main.js --version -> setuc 0.0.4
  failed checks: none
```

(`ops/verifies/WP-4.4.2.md`, verified 2027-01-01 round 014.)

Note on the diff: `git diff main...ai/phase-4-5 -- src/stdlib/io/gguf.ts` is empty — `main`'s
snapshot already carries the same blob (e7e01fb2) via the squashed snapshot commit 6398a96b
(the merge-clobber class noted in `ops/runs/round-020.md`). The review is of the file at the
branch head 4d69871f, which is byte-identical to main's copy.
