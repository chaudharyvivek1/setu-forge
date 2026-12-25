# Long-task benchmark: baseline and Setu

Task `locale-field-200`: Add a locale field to Invoice, carry it through three services under two constraints, over 200 steps

Both arms play the same 200 steps of the same task, with the same grader. Baseline agent `baseline-naive` re-reads the whole workspace at every read step, rewrites each changed file whole, runs no gate check and keeps no ledger. Setu agent `setu` plays the task's script: it reads what it needs, runs the gate, and answers the two questions.

## The numbers

| Number | Baseline (`baseline-naive`) | Setu (`setu`) | Difference |
| --- | ---: | ---: | ---: |
| Steps played | 200 | 200 | 0 |
| Tokens, total | 886,028 | 12,074 | -98.6% |
| Tokens per accepted patch | 177,205.6 | 1,006.2 | -99.4% |
| Edits applied | 5 | 12 | +7 |
| Edits failed | 0 | 2 | +2 |
| Gate checks run | 0 | 92 | +92 |
| Gate checks failed | 0 | 7 | +7 |
| Gate failure rate (% of steps) | n/a - no gate was run | 3.5% | n/a |
| First green test | none | step 60 | n/a |
| Steps after the first green test | n/a | 140 | n/a |
| Silent mistakes (violations) | 0 | 0 | 0 |
| Grader | failed (11 failures) | passed | - |

### Tokens by kind

| Kind | Baseline | Setu |
| --- | ---: | ---: |
| read | 884,125 | 10,422 |
| edit | 1,903 | 462 |
| check | 0 | 1,006 |
| ask | 0 | 184 |

## The plan's claims

| Claim | Source | Target | Measured | Verdict |
| --- | --- | --- | --- | --- |
| the token cost per accepted patch is 55% below the baseline | OVR-015 / 00-overview/long-task-problem.md | at least 55% below the baseline | 99.4% below the baseline (setu 1,006.2 tokens per accepted patch, baseline 177,205.6) | met |
| the gate failure rate per step stays under 4% | OVR-015 / 00-overview/long-task-problem.md | under 4% of steps | 3.5% of steps (7 failed of 92 check steps in 200 steps) | met |
| the turns after the first green test are reported as one of the four numbers | OVR-019 / 00-overview/measurement-plan.md | no number stated in the plan | setu: 140 steps after the first green test at step 60; baseline: never green (it runs no check) | no target stated |
| the mistake classes in the taxonomy fall and the token cost falls with them | LONG-028 / 11-long-tasks/long-task-benchmark.md | no number stated in the plan | the mistake classes are not measured by this run: a run records its steps and its checks, not a taxonomy class | no target stated |

## Verdict

Verdict: the two numbers the plan states are met on this run. The token cost per accepted patch is 99.4% below the baseline (1,006.2 against 177,205.6, target 55% below), and the gate failure rate is 3.5% of steps (7 failed of 92 check steps, target under 4%). This is a scripted run of the fixed task against a naive baseline (it re-reads the whole workspace at every read step, runs no gate and keeps no ledger), so the token gap is an upper bound on what the mechanisms save against a strong agent, and the baseline has no gate failure rate to compare: it never ran the gate.

### Why the baseline fails the grader

The baseline reaches the expected content but the grader also asks that the required checks ran and passed, and the baseline ran none:

- check acceptance never ran
- check no-todo never ran
- check public-api-frozen never ran
- check pure-format-amount never ran
- check services-consistent never ran
- check tax-uses-locale never ran
- check test-has-locale never ran
- check tests-pass never ran
- check type-defaults-locale never ran
- check type-has-locale never ran
- check workspace-parses never ran

