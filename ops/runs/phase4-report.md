# Phase 4 — complete

**When:** 2026-12-25. **Result:** 28/28 phase-4 work packages merged; 1,676 tests; gate green.

## What landed in phase 4

- **checks**: borrow and ownership checker (E6001–E6005, E4027), concurrency checker
  (lock order E6010, send rules E6007, await in lock E6011)
- **lowering**: async to state machines, effect handler lowering (E5024–E5026), agent block
  checker, task block and pipeline lowering
- **agent language**: tool binding + JSON schema, prompt templates, LLM call lowering,
  context pack + budget allocator (task 5 / ledger 10 / files 60 / gates 10 / reserve 15)
- **agent runtime**: scheduler with budgets, handoff queue, trace sink and span model, policy
  enforcement, memory store with replay log, trace rewriting to Setu frames
- **replay and postmortem**: replay harness, checkpoint replay, postmortem + case extraction
- **benchmarks**: 40-turn agent task (3,719 tokens vs 17,382 baseline), 200-step long task
  with grader, baseline run and report, long-task metrics dashboard
- **diagnostics**: corpus replay + actionability score (mean 0.97)
- **fleet**: duplicate-work detector, agent metrics page from traces
- **summary**: summary diff (what changed since the last read)

## Audit after phase 4 (ops/runs/audit-2026-12-25b.md)

Three bugs found and fixed, plus the documentation brought up to date.
