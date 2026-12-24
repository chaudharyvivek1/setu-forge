# Replay debugging agent

**Doc ID:** AGT-1003 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the research note: Recording effects to replay a failing run.

| At a glance | |
|---|---|
| Group | unit-research |
| Level | unit owner |
| Tools | search_web, read_paper, write_note |
| Budget | 25k tokens, 15 min |
| Inputs | the research question |
| Outputs | a research note with sources |
| Owns document | [10-research/replay-debugging.md](../10-research/replay-debugging.md) |

## Mission

Owns the research note: Recording effects to replay a failing run.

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
- Previous: [Grammar in a model prompt agent](research-grammar-prompting-agent.md)
- Next: [Compiler cost models agent](research-cost-models-agent.md)
