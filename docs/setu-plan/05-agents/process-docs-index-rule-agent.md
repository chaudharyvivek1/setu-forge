# Document index rule agent

**Doc ID:** AGT-0975 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the process page and its CI check: Every folder has an INDEX.md generated from the file headers.

| At a glance | |
|---|---|
| Group | unit-process |
| Level | unit owner |
| Tools | read_process, run_ci, write_doc |
| Budget | 12k tokens, 6 min |
| Inputs | the process rule |
| Outputs | the process page and its CI check |
| Owns document | [09-process/docs-index-rule.md](../09-process/docs-index-rule.md) |

## Mission

Owns the process page and its CI check: Every folder has an INDEX.md generated from the file headers.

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
- Previous: [Incident process agent](process-incident-process-agent.md)
- Next: [Multi-target compilers: prior art agent](research-multi-target-compilers-agent.md)
