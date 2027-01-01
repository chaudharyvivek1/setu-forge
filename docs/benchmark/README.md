# Token benchmark report

**Work package:** WP-043 | **Plan:** OVR-009 ([token-economy.md](../setu-plan/00-overview/token-economy.md)), SUCCESS-METRICS ([success-metrics.md](../setu-plan/00-overview/success-metrics.md)) | **Audit:** [REPOSITORY_AUDIT.md](../audit/REPOSITORY_AUDIT.md), finding P2

This directory holds the generated token benchmark reports — v1, v2 and the real-program page.
All of the files are output — do not edit them by hand:

| File | What it is |
|---|---|
| [`token-benchmark-v1.md`](token-benchmark-v1.md) | The report as a page: the method, one row per task, the aggregate and the verdict. |
| [`token-benchmark-v1.json`](token-benchmark-v1.json) | The same report as JSON, for a tool that wants the numbers rather than the prose. |
| [`token-benchmark-v2.md`](token-benchmark-v2.md) | The five measurements side by side: the module-summary saving on the v1 task set, the 40-turn agent task's saving, the structured-diagnostics measurement over the error corpus, the pack hash cache of the task's 40 model calls and the compact grammar, with the coverage of the plan's five mechanisms. |
| [`token-benchmark-v2.json`](token-benchmark-v2.json) | The same report as JSON. |
| [`token-benchmark-real-program.md`](token-benchmark-real-program.md) | The module summary on a real program: `bootstrap/lexer.setu`, the Setu-written lexer (632 lines) — **62.8 %** fewer tokens (3,421 → 1,271). |
| [`token-benchmark-real-program.json`](token-benchmark-real-program.json) | The same measurement as JSON. |
| [`matmul-scaling.md`](matmul-scaling.md) | The scaling table for 1, 2 and 4 threads: the row-split matmul (`matmulRowSplit`, WP-5.3.1) over the thread pool (WP-5.2.1) against the single-threaded `matmul` on one N = 128 input — best of 3 wall-clock runs per thread count, each product checked bit for bit against the single-threaded result. |
| [`matmul-scaling.json`](matmul-scaling.json) | The same measurement as JSON. |

## The five numbers

| | What it measures | Saving |
|---|---|---:|
| (a) v1 | the module summary against the full source, 3 one-shot tasks | 43.6% |
| (b) v2 | the 40-turn agent task (WP-085): the scripted Setu agent against a baseline that re-reads the whole workspace and rewrites whole files | 78.6% |
| (c) v2 | `setuc check` text against `setuc check --format json` on the 204 failing programs of the error corpus that report a diagnostic | -96.6% |
| (d) v2 | the context pack of each of the 40 model calls of that task, and the calls whose pack hash has been seen before: 4 of 40 repeat (10.0%), saving 714 of 3,719 pack tokens | 19.2% |
| (e) v2 | `grammar/setu.ebnf` against a compact grammar summary derived from it (107 productions, one line each, no comments) | 52.5% |

All five are measured on the same counter by the code that renders the pages; none is typed by
hand. v2 carries the v1 report as it is, so the two pages cannot disagree about (a).

Measurement (c) is a negative result and the report states it as one: the JSON document repeats
the field names, the file path and the span offsets on every diagnostic, so on this corpus it
costs 96.6% **more** tokens than the text render (28,946 → 56,922). What the plan claims for the
mechanism is 45% fewer *repair turns*, which is not a smaller check and is not measured anywhere
in this repository.

Measurement (d) is below the plan's estimate for the mechanism: the plan's row is "30% of model
calls in a 40-turn task", and 10.0% of this task's 40 model calls repeat a pack hash. It rests on
the plan's own rule that a repeated hash reuses the previous answer — a repeat is counted at 0
tokens, and that the reused answer would have been correct is assumed, not measured. The baseline
run's 40 packs repeat 9 times (22.5%) and would save 7,716 of 17,382 tokens (44.4%).

## What is measured and what is not

The plan's five mechanisms (`token-economy.md`) and the coverage the five measurements give them:

| Mechanism | Coverage |
|---|---|
| Module summary | measured — by v1, on the 3 one-shot tasks |
| Pack hash cache | measured — by v2, on the 40 model calls of the agent task: 10.0% repeat a pack hash, 19.2% of the pack tokens saved, under the reuse assumption |
| Structured diagnostics | measured — by v2, on the error corpus: the JSON document is 96.6% larger than the text render |
| Deterministic diff | partly measured — the agent task's patch edits against whole-file rewrites, not the compiler's AST diff |
| Compact grammar | measured — by v2, `grammar/setu.ebnf` against a compact summary of it: 52.5% fewer tokens |

The claim is about a 40-turn task that writes three targets by hand and uses all five mechanisms.
None of the five measurements reproduces that baseline — the agent task's baseline writes one
target, in the same language — so no number is reported as meeting the claim. v2 says so in its
verdict and its scope note, and lists the mechanisms measured in part by name.

The reports are built by [`process/benchmark/report.ts`](../../process/benchmark/report.ts) on top of the
benchmark runner from WP-042 ([`process/benchmark/run.ts`](../../process/benchmark/run.ts)). v1 measures
the fixture task set in [`tests/fixtures/benchmark`](../../tests/fixtures/benchmark); v2 adds the
40-turn agent task of WP-085 ([`process/benchmark/agent-task.ts`](../../process/benchmark/agent-task.ts))
over the workspace in
[`tests/fixtures/benchmark-agent-task`](../../tests/fixtures/benchmark-agent-task).

## Regenerate

```sh
npm run build
node tools/gen-benchmark-report.mjs
```

`--check` compares the four committed files with what the generator would write and exits non-zero
if any of them differ:

```sh
node tools/gen-benchmark-report.mjs --check
```

The reports are deterministic: no timestamp, no absolute path, no unordered iteration, so the same
task set and the same agent task always render to the same bytes. Two acceptance tests fail when
the committed files and the generated ones drift apart: `tests/benchmark/report.test.ts` (test
name `benchmark: token benchmark report v1`) for v1, and
`tests/benchmark/token-claims.test.ts` (test name `benchmark: the token claims are measured`) for
v2 — the second also checks that the numbers the page states are the numbers the two benchmarks
compute and that the page states what is unmeasured.

## What v1 measures

For each task of the set, on the same counter (`estimateTokens`, `ceil(codePoints / 4)`):

- **full source tokens** — the task's input files as an agent reads them by hand, one estimate per
  file, summed;
- **summary tokens** — the same module compiled to its module summary (`src/summary`) and rendered
  with `renderSummary`, the document an agent reads in place of the source;
- **the saving** — `savedTokens = fullSourceTokens - summaryTokens`, and `savedPercent`, that
  difference as a percentage of the full source, rounded to one decimal.

The aggregate sums both sides over the set and reports the saving as a percentage of the aggregate
full source, together with the lowest and highest task saving.

## What v2 adds

v2 is an addition, not a rewrite: `token-benchmark-v1.md` is unchanged. On top of the v1 report it
carries the 40-turn agent task — the scripted Setu agent's 40 turns against the baseline agent's
40 turns on the same task, both graded by the same grader on the final state, measured by
`measureAgentTaskBenchmark` in `process/benchmark/report.ts` — the structured-diagnostics measurement
(see below), the pack hash cache of that task's 40 model calls, the compact grammar, and the
table of the plan's five mechanisms with the coverage each measurement gives them.

### The structured-diagnostics measurement

`measureStructuredDiagnostics` in `process/benchmark/report.ts` runs the CLI itself over the error
corpus in [`tests/fixtures/corpus/errors`](../../tests/fixtures/corpus/errors) (224 failing
programs) and counts two documents with the same estimator:

- **baseline** — `setuc check <file>`: the text render, the message with its source line, caret,
  cause and fix;
- **candidate** — `setuc check <file> --format json`: the structured document (`schemaVersion`,
  `diagnostics[]`, `summary`).

Files `check` accepts with no diagnostic (20 of the 224) have nothing to compare and are counted
and excluded. The result: 28,946 text tokens against 56,922 JSON tokens over 204 files and 387
diagnostics, **-96.6%** — the structured document is the larger of the two, and only 3 of the 204
files save tokens with it (the ones with several diagnostics, where the text render repeats the
source line and caret for each).

### The pack hash cache measurement

`measurePackHashCache` builds the context pack of each of the 40 model calls of the agent task —
one call per turn — with the compiler's own `createContextPack` from
[`process/contextpack/pack.ts`](../../process/contextpack/pack.ts), and counts the hashes. A pack's items
are the content the turn is charged for in `agent-task.ts`: a `read` turn's files as the
workspace holds them at that turn, an `edit` turn's `find` and `replace` text (or the rewritten
file), a `check` turn's output, an `ask` turn's question and answer. The packs therefore hold
exactly the 3,719 tokens the run is charged. A hash seen before is counted at 0 tokens — the
plan's rule that a repeated hash reuses the previous answer — and a new hash at its pack's
tokens. The result: 40 packs, 36 distinct hashes, 4 repeats (**10.0%** of the model calls) and 714
of 3,719 tokens saved (**19.2%**). The baseline run's 40 packs repeat 9 times (22.5%) and save
7,716 of 17,382 tokens (44.4%).

### The compact-grammar measurement

`measureCompactGrammar` counts two documents with the same estimator: the grammar reference
[`grammar/setu.ebnf`](../../grammar/setu.ebnf) (229 lines, 2,479 tokens) and a compact summary
derived from it in the same run — one line per production, no comments, page labels, verbatim
notes or precedence table (107 productions, 1,178 tokens, **52.5%** fewer). The plan's grammar
folder `docs/setu-plan/01-language/grammar` (20 Markdown files, 6,390 tokens) is counted beside it
for scale, read-only.

## The verdict, and what it is worth

The report ends with a verdict against the plan's claim in `success-metrics.md`: *"Token saving on
a 40-turn task: 55% fewer tokens than writing 3 targets by hand"*.

The verdict states the measured number as it is. v1 measures **one** of the five mechanisms of
OVR-009 — the module summary — on the fixture task set, one summary read per task, while the claim
is about a whole 40-turn task that uses all five. The measured saving therefore does not settle
the claim either way, and the report says so in the page rather than rounding the figure up to the
target.

v2 adds the 40-turn agent task, which is closer to the claim's shape but not the claim's
measurement either: its baseline rewrites whole files in the same single language, and the run
uses neither the module summary, the pack hash cache, the structured diagnostics nor the compact
grammar. The third measurement covers the structured diagnostics, and it measures them to cost
tokens rather than save them: one `setuc check` on a failing program, not the turns a repair
takes. The fourth and fifth measure the last two mechanisms separately — the pack hash cache on
the packs of that task's 40 model calls (under the plan's reuse rule, with the reuse assumption
stated) and the compact grammar against the grammar reference — so all five mechanisms of OVR-009
are now measured, four outright and the deterministic diff in part. The verdict says so and marks
the claim met on the strength of none of the five numbers.

## Changing the benchmark

To add or change a task, edit the manifest and modules under `tests/fixtures/benchmark/` (that is
WP-042's fixture set; WP-043 does not own it), then rebuild and regenerate:

```sh
npm run build && node tools/gen-benchmark-report.mjs
```

The per-task rows, the aggregate and the verdict all follow from the measurements, so the page
needs no hand edit. `docs/setu-plan/**` is read for the claim, never written.

## Files

- `process/benchmark/report.ts` — `buildBenchmarkReport`, `renderBenchmarkReportMarkdown`,
  `renderBenchmarkReportJson`, `aggregateRows`, `verdictFor`; and for v2
  `measureAgentTaskBenchmark`, `agentTaskMeasurement`, `measureStructuredDiagnostics`,
  `diagnosticsDirection`, `measurePackHashCache`, `packCacheTotals`, `shortPackHash`,
  `measureCompactGrammar`, `compactGrammarProductions`, `renderCompactGrammar`,
  `buildTokenBenchmarkV2`, `renderTokenBenchmarkV2Markdown`,
  `renderTokenBenchmarkV2Json`, `TOKEN_BENCHMARK_V2_MECHANISMS`.
- `tools/gen-benchmark-report.mjs` — writes the four files above, with `--check`.
- `tests/benchmark/report.test.ts` — the v1 acceptance test.
- `tests/benchmark/token-claims.test.ts` — the v2 acceptance test,
  `benchmark: the token claims are measured`; the structured-diagnostics acceptance test,
  `benchmark: the structured-diagnostics measurement is real`; and the pack-cache and
  compact-grammar acceptance test,
  `benchmark: the pack hash cache and compact grammar measurements are real`.
