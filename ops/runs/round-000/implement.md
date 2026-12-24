# implement — round 000

- WP-001 → branch `round/000/WP-001-grammar-file`, status `implemented`
- files: `grammar/setu.ebnf`, `tools/gen_grammar.py`, `src/frontend/grammar.ts` (generated), `tests/frontend/grammar.test.ts`
- test: `tests/frontend/grammar.test.ts` — "grammar/setu.ebnf exists and declares a rule for every grammar page" (+4 more); gate `bash tools/verify.sh` exit 0, 10/10 tests
- WP-002, WP-003 left `briefed` (one package per run; the slot is 2 minutes)

## implement lane, second run (round 000 → 001)

- WP-002 → branch `round/000/wp-002-lexer`, status `implemented`
- files: `src/frontend/token.ts`, `src/frontend/lexer.ts`, `tests/frontend/lexer.test.ts`, `tests/fixtures/lexer/E1001.setu` … `E1030.setu` (30 fixtures)
- test: `tests/frontend/lexer.test.ts` — "lexer: tokens, spans and trivia"; gate `bash tools/verify.sh` exit 0, 10/10 tests
- WP-001 was already `verified` (branch `round/000/WP-001-grammar-file`) when this run started; left as is. This run had also built a parallel WP-001 branch `round/000/wp-001-grammar-generator` before it saw the verified entry — duplicate, not referenced by the ledger, safe to ignore or delete.
