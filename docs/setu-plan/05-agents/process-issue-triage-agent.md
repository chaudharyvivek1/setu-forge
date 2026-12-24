# Issue triage agent

**Doc ID:** AGT-0956 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the process page and its CI check: Labels, priority, and the one-day response target for crashes.

| At a glance | |
|---|---|
| Group | unit-process |
| Level | unit owner |
| Tools | read_process, run_ci, write_doc |
| Budget | 12k tokens, 6 min |
| Inputs | the process rule |
| Outputs | the process page and its CI check |
| Owns document | [09-process/issue-triage.md](../09-process/issue-triage.md) |

## Mission

Owns the process page and its CI check: Labels, priority, and the one-day response target for crashes.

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
- Previous: [Deprecation policy agent](process-deprecation-agent.md)
- Next: [Bug report template agent](process-bug-report-template-agent.md)
