# Beta agent

**Doc ID:** AGT-0002 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Reviews a patch against the spec and the test evidence.

| At a glance | |
|---|---|
| Group | testing |
| Level | unit owner |
| Tools | read_trace, read_task, write_report |
| Budget | 30k tokens, 10 min |
| Inputs | the task from the orchestrator |
| Outputs | a decision or a handoff payload |

## Mission

Reviews a patch against the spec and the test evidence.
