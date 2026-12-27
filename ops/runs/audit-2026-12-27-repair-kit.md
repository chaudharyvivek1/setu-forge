# The 2026-12-27 audit repair kit — ten packages applied

**When:** 2026-12-27. **Gate:** 2,306 tests (2,300 pass, 6 skipped), VERIFY PASSED.
**Source:** two outside audits of `dac3ea2` (`ChatGPT-Code_Bug_Audit-20261227-1406.md` and
`setu-forge-audit.md`) and their repair kit (`setu-forge-kit.zip`: 10 patches, 28 regression
tests). The kit applied cleanly to `main` (one commit after the audited `dac3ea2`).

## The ten packages

| # | Fix |
|---|---|
| 01 | build refuses to overwrite a source file or another output; the write plan is built before writing; a missing option value is an error (`--out` no longer eats the next option) |
| 02 | a blocked front-end emission in any module blocks the build and the run |
| 03 | module ids and the emitted import edge are derived from the real path under the entry directory, so the checker and JavaScript select the same module |
| 04 | the JavaScript name allocator reserves local bindings (parameters, lets, patterns, catch names) before choosing import aliases |
| 05 | the module graph reserves a file on enqueue (no double counting), follows a real 128-module cap with an error, and reports import cycles as E3007 |
| 06 | `duplicates`, `explain` and `sir` resolve the whole program like `check`, and render diagnostics against the source where they occurred |
| 07 | the TypeScript backend honours the `intDivision` marker (`9 / 2` is 4, not 4.5) |
| 08 | a blocked `emitSource` returns no code; the build driver derives `blocked` from the final file count |
| 09 | the three emitters look built-ins up as own properties only, so a function named `toString` emits |
| 10 | an integer literal JavaScript or TypeScript cannot hold exactly is E8902 / E8952 instead of a silent rounding |

## Fallout fixed in this PR

- `tests/fixtures/corpus/edge/num02-i64-max` and `num03-i64-max-negated` become `reject` cases
  (E8902) — the edge corpus generator `tests/conformance/gen-corpus-edge.mjs` updated and the
  corpus regenerated; `tests/conformance/corpus-edge.test.ts` pins the new kind.
- `tests/fixtures/fuzz/known-divergence.setu` moved from `print(9007199254740993)` (now E8902 on
  JavaScript) to `print(round(2.5))` — JavaScript 3, Python 2 — still a real divergence.
- the structured-diagnostics benchmark moved with the two extra E8902 diagnostics:
  400 diagnostics, 31,563 → 60,366 tokens, **−91.3 %** (was 392 / 29,341 → 57,568 / −96.2 %);
  the report was regenerated and the pinned numbers and the README/overview figure updated.

## What the audit still lists as open (next)

from the audit's own "remaining failures" table: a local `fn round` shadowing the builtin
(JS picks the builtin by spelling), missing-return flow analysis, trait impl signature checking,
`"abc".len()` and `sqrt(4.0)` on Python/TypeScript, `round` tie-breaking, `1 / 0` on Python,
`let Math = 1` shadowing `Math`, and the 49 core cases the CLI check still rejects.
