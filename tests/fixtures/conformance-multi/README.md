# conformance-multi fixture corpus

The fixture `tests/conformance/multi-target.test.ts` runs through the multi-target conformance
runner (`src/conformance/multi-target.ts`). It is the WP-030 corpus format — one `<id>.setu` and
one `<id>.expected.json` per case — and holds ten cases:

- nine `run` cases taken verbatim from `tests/fixtures/corpus/core/` (arithmetic, comparison, a
  function, an `if`, a mutable binding, a `while` loop, `Option`, strings), every one of which the
  JavaScript backend and the Python backend both compile and print the same output for;
- one `reject` case, `e1001-unterminated-string-in-print`, taken from
  `tests/fixtures/corpus/errors/`: the compile reports E1001 and no module is run.

Ten cases, not the whole 200-case core corpus: the runner is what is under test, and running the
whole corpus on two targets takes about fifteen seconds. Every case names `["js"]` as its target
set, because the corpus was written when js was the only target; the multi-target runner runs
every case on every target it is given and records the declared list on each result, which is
what the test asserts.

The directory is a fixture, not a generated corpus: the files are copies, edited by hand only
when a case is added or removed. This README is ignored by `loadCorpus`.
