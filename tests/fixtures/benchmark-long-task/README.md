# Fixtures — the 200-step long-task benchmark (WP-129)

The workspace the benchmark's 200-step task starts from, and the files it expects to find at the
end. `process/benchmark/long-task.ts` reads them; `tests/benchmark/long-task.test.ts` is the
acceptance test.

## The task

LONG-028 / `docs/setu-plan/11-long-tasks/long-task-benchmark.md`: "The benchmark task: 200
steps, 40 files, one feature that touches three services, with two constraints (public API
frozen, one function must stay pure)."

A billing module set of 40 Setu files:

| Folder | Files | Role |
|---|---|---|
| `types/` | 8 | the records the services share: `invoice`, `status`, `customer`, `money`, `locale`, `line`, `tax-class`, `ledger-entry` |
| `services/` | 12 | `tax`, `discount`, `render` (the three the task updates) and nine more: `rounding`, `ledger-post`, `summary`, `currency`, `dunning`, `schedule`, `batch`, `receipt`, `audit` |
| `tests/` | 10 | the tests of the services; `tests/invoice.test.setu` is the one the task adds a case to |
| `api/` | 8 | the public surface of the module set |
| `modules/` | 2 | `billing` and `reporting`, which wire the services together |

The files are Setu sources and are read as text: the benchmark is about the steps an agent takes
and the tokens it spends, not about compiling the fixture. Nothing here is compiled.

## What the task changes

| File | Changed by the task? |
|---|---|
| `types/invoice.setu` | yes — gains `locale: Text`, `DEFAULT_LOCALE`, the default in `sampleInvoice` and a `withLocale` helper |
| `services/tax.setu` | yes — formats `record.locale` instead of `"en-IN"` |
| `services/discount.setu` | yes — the same |
| `services/render.setu` | yes — the same; `formatAmount` must stay pure |
| `tests/invoice.test.setu` | yes — gains a test of the field |
| the other 35 files | **no** — the grader requires each one byte for byte unchanged |

## The two constraints

- **public API frozen** — the `pub fn` signature lines of the three services must still be the
  ones the task starts with (`LONG_TASK_FROZEN_SIGNATURES`).
- **one function must stay pure** — the body of `formatAmount` in `services/render.setu` must
  call nothing impure (`io.`, `now(`, `random(`, `env(`, `clock(`).

## `expected/`

The five changed files as the scripted run of `longTaskScript()` leaves them. The grader
compares the final workspace against these byte for byte, so a script that leaves any of them
different fails the grade. They are the output of the script, not a hand-written second source of
truth: `expected/<path>` equals the workspace's `<path>` after the 200 steps, and the acceptance
test asserts exactly that.

The 200 steps themselves live in `process/benchmark/long-task.ts` (`longTaskScript`), one entry per
step with the note that says what the agent is doing, so the script and these files are read
together.
