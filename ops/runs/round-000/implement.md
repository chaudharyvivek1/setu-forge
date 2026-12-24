# implement — round 000

- WP-001 → branch `round/000/WP-001-grammar-file`, status `implemented`
- files: `grammar/setu.ebnf`, `tools/gen_grammar.py`, `src/frontend/grammar.ts` (generated), `tests/frontend/grammar.test.ts`
- test: `tests/frontend/grammar.test.ts` — "grammar/setu.ebnf exists and declares a rule for every grammar page" (+4 more); gate `bash tools/verify.sh` exit 0, 10/10 tests
- WP-002, WP-003 left `briefed` (one package per run; the slot is 2 minutes)
