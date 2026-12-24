# Performance agent

**Doc ID:** AGT-0058 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the cost model and the per-target performance ratios.

| At a glance | |
|---|---|
| Group | ops |
| Level | role |
| Tools | read_trace, run_bench, write_report |
| Budget | 25k tokens, 10 min |
| Inputs | the task from the orchestrator |
| Outputs | a report or a runbook update |

## Mission

Owns the cost model and the per-target performance ratios.

## Definition of done

- The output exists and its own tests pass.
- The change is one work package; scope growth is handed to the orchestrator, not done silently.
- The document or pass it owns is linked from its folder index.

## Handoff

A handoff payload names the files changed, the test evidence and any open question. The next agent reads the payload, not the chat.

## Escalation

- Two failed attempts on the same cause: hand off to the group lead with the trace.
- A scope change, a blocked gate or a budget overrun: hand off to the orchestrator.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Security auditor agent](security-agent.md)
- Next: [Property verifier](property-verifier.md)
