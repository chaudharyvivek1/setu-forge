# Backlog A-10 — the token benchmark on a real Setu program

**When:** 2026-12-27. **Gate:** 2,255 tests (2,249 pass, 6 skipped), VERIFY PASSED.

## The measurement

The v1/v2 token reports measure the module-summary mechanism on three small one-shot tasks
(43.6 %) and on the 40-turn agent task (78.6 %). Both are synthetic. This one is a program
written to do something: **`bootstrap/lexer.setu`**, the Setu-written lexer — 650 lines, 13,684
characters.

| | Tokens | Characters |
|---|---:|---:|
| the whole source | 3,421 | 13,684 |
| the module summary (`setuc explain`) | 1,323 | 5,290 |
| **saved** | **2,098** | |

**61.3 %** — above the plan's 55 % claim. The summary keeps the signatures and the types; a real
module is mostly implementation, which is why the saving is higher than on the tiny tasks.

## How it is produced

- `tools/gen-real-program-benchmark.mjs` runs `node dist/src/cli.js explain bootstrap/lexer.setu`
  and counts both texts with the compiler's one estimator (`estimateTokens`,
  `ceil(codePoints / 4)`) — nothing is typed by hand; `--check` is in `tools/verify.sh`.
- it writes `docs/benchmark/token-benchmark-real-program.{md,json}` and
  `docs/benchmark/README.md` indexes them.
- `tests/benchmark/real-program.test.ts` recomputes both numbers and asserts the page and the
  JSON agree, that the program is real (≥ 500 lines) and that the saving meets the claim.

## Honest limits

The estimator is character-based, not a model tokenizer. The measurement is one program, one
mechanism. A real *port* (RagForge's numbers) still lives in the other repository.
