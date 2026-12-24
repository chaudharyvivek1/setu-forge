# Token benchmark report v1

**Work package:** WP-043 | **Plan:** OVR-009 ([token-economy.md](../setu-plan/00-overview/token-economy.md)), SUCCESS-METRICS ([success-metrics.md](../setu-plan/00-overview/success-metrics.md))

This directory holds the generated token benchmark report. Both files are output — do not edit
them by hand:

| File | What it is |
|---|---|
| [`token-benchmark-v1.md`](token-benchmark-v1.md) | The report as a page: the method, one row per task, the aggregate and the verdict. |
| [`token-benchmark-v1.json`](token-benchmark-v1.json) | The same report as JSON, for a tool that wants the numbers rather than the prose. |

The report is built by [`src/benchmark/report.ts`](../../src/benchmark/report.ts) on top of the
benchmark runner from WP-042 ([`src/benchmark/run.ts`](../../src/benchmark/run.ts)). The task set
it measures is the fixture set in [`tests/fixtures/benchmark`](../../tests/fixtures/benchmark).

## Regenerate

```sh
npm run build
node tools/gen-benchmark-report.mjs
```

`--check` compares the two committed files with what the generator would write and exits non-zero
if they differ:

```sh
node tools/gen-benchmark-report.mjs --check
```

The report is deterministic: no timestamp, no absolute path, no unordered iteration, so the same
task set always renders to the same bytes. The acceptance test
(`tests/benchmark/report.test.ts`, test name `benchmark: token benchmark report v1`) fails when the
committed files and the generated ones drift apart.

## What it measures

For each task of the set, on the same counter (`estimateTokens`, `ceil(codePoints / 4)`):

- **full source tokens** — the task's input files as an agent reads them by hand, one estimate per
  file, summed;
- **summary tokens** — the same module compiled to its module summary (`src/summary`) and rendered
  with `renderSummary`, the document an agent reads in place of the source;
- **the saving** — `savedTokens = fullSourceTokens - summaryTokens`, and `savedPercent`, that
  difference as a percentage of the full source, rounded to one decimal.

The aggregate sums both sides over the set and reports the saving as a percentage of the aggregate
full source, together with the lowest and highest task saving.

## The verdict, and what it is worth

The report ends with a verdict against the plan's claim in `success-metrics.md`: *"Token saving on
a 40-turn task: 55% fewer tokens than writing 3 targets by hand"*.

The verdict states the measured number as it is. v1 measures **one** of the five mechanisms of
OVR-009 — the module summary — on the fixture task set, one summary read per task, while the claim
is about a whole 40-turn task that uses all five. The measured saving therefore does not settle
the claim either way, and the report says so in the page rather than rounding the figure up to the
target. When the remaining mechanisms (pack hash cache, structured diagnostics, deterministic diff,
compact grammar) are measured, the verdict moves only on what they measure.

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
  `renderBenchmarkReportJson`, `aggregateRows`, `verdictFor`.
- `tools/gen-benchmark-report.mjs` — writes the two files above, with `--check`.
- `tests/benchmark/report.test.ts` — the acceptance test.
