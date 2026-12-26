# Token benchmark report

**Work package:** WP-043 | **Plan:** OVR-009 ([token-economy.md](../setu-plan/00-overview/token-economy.md)), SUCCESS-METRICS ([success-metrics.md](../setu-plan/00-overview/success-metrics.md)) | **Audit:** [REPOSITORY_AUDIT.md](../audit/REPOSITORY_AUDIT.md), finding P2

This directory holds the generated token benchmark reports, v1 and v2. All four files are output
— do not edit them by hand:

| File | What it is |
|---|---|
| [`token-benchmark-v1.md`](token-benchmark-v1.md) | The report as a page: the method, one row per task, the aggregate and the verdict. |
| [`token-benchmark-v1.json`](token-benchmark-v1.json) | The same report as JSON, for a tool that wants the numbers rather than the prose. |
| [`token-benchmark-v2.md`](token-benchmark-v2.md) | Both measurements side by side: the module-summary saving on the v1 task set and the 40-turn agent task's saving, with the coverage of the plan's five mechanisms. |
| [`token-benchmark-v2.json`](token-benchmark-v2.json) | The same report as JSON. |

## The two numbers

| | What it measures | Saving |
|---|---|---:|
| (a) v1 | the module summary against the full source, 3 one-shot tasks | 43.6% |
| (b) v2 | the 40-turn agent task (WP-085): the scripted Setu agent against a baseline that re-reads the whole workspace and rewrites whole files | 78.6% |

Both are measured on the same counter by the code that renders the pages; neither is typed by
hand. v2 carries the v1 report as it is, so the two pages cannot disagree about (a).

## What is measured and what is not

The plan's five mechanisms (`token-economy.md`) and the coverage the two measurements give them:

| Mechanism | Coverage |
|---|---|
| Module summary | measured — by v1, on the 3 one-shot tasks |
| Pack hash cache | not measured |
| Structured diagnostics | not measured |
| Deterministic diff | partly measured — the agent task's patch edits against whole-file rewrites, not the compiler's AST diff |
| Compact grammar | not measured |

The claim is about a 40-turn task that writes three targets by hand and uses all five mechanisms.
Neither measurement reproduces that baseline — the agent task's baseline writes one target, in
the same language — so neither number is reported as meeting the claim. v2 says so in its
verdict and its scope note, and lists the unmeasured mechanisms by name.

The reports are built by [`src/benchmark/report.ts`](../../src/benchmark/report.ts) on top of the
benchmark runner from WP-042 ([`src/benchmark/run.ts`](../../src/benchmark/run.ts)). v1 measures
the fixture task set in [`tests/fixtures/benchmark`](../../tests/fixtures/benchmark); v2 adds the
40-turn agent task of WP-085 ([`src/benchmark/agent-task.ts`](../../src/benchmark/agent-task.ts))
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
`measureAgentTaskBenchmark` in `src/benchmark/report.ts` — and the table of the plan's five
mechanisms with the coverage each measurement gives them.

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
grammar. So one of the five mechanisms is measured outright, one in part, and three not at all;
the verdict says so and marks the claim met on the strength of neither number. When the remaining
mechanisms are measured, the verdict moves only on what they measure.

## Changing the benchmark

To add or change a task, edit the manifest and modules under `tests/fixtures/benchmark/` (that is
WP-042's fixture set; WP-043 does not own it), then rebuild and regenerate:

```sh
npm run build && node tools/gen-benchmark-report.mjs
```

The per-task rows, the aggregate and the verdict all follow from the measurements, so the page
needs no hand edit. `docs/setu-plan/**` is read for the claim, never written.

## Files

- `src/benchmark/report.ts` — `buildBenchmarkReport`, `renderBenchmarkReportMarkdown`,
  `renderBenchmarkReportJson`, `aggregateRows`, `verdictFor`; and for v2
  `measureAgentTaskBenchmark`, `agentTaskMeasurement`, `buildTokenBenchmarkV2`,
  `renderTokenBenchmarkV2Markdown`, `renderTokenBenchmarkV2Json`, `TOKEN_BENCHMARK_V2_MECHANISMS`.
- `tools/gen-benchmark-report.mjs` — writes the four files above, with `--check`.
- `tests/benchmark/report.test.ts` — the v1 acceptance test.
- `tests/benchmark/token-claims.test.ts` — the v2 acceptance test,
  `benchmark: the token claims are measured`.
