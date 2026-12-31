# Fixtures — long-task benchmark baseline report (WP-130)

The fixtures of `process/benchmark/long-task-report.ts` and its acceptance test
`tests/benchmark/long-task-report.test.ts`.

- `expected/report.md` — the Markdown the baseline report renders for the WP-129 task
  (`locale-field-200`) loaded from `tests/fixtures/benchmark-long-task/`. The test compares the
  rendered report against this file byte for byte, so a change to a number, a row or a word of the
  verdict shows up as a failing test rather than as a silent drift in the benchmark's baseline.
  The report prints no date, no timing and no path, so the file is the same on every run.

The task itself (the 40-file workspace, the 200-step script, the grader) is not copied here: the
test loads it from `tests/fixtures/benchmark-long-task/`, which WP-129 owns. This directory holds
only the expected rendering of the comparison.
