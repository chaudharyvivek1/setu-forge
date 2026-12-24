# Compiler literature agent

**Doc ID:** AGT-0072 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Reads papers on multi-target compilers and writes one-page notes.

| At a glance | |
|---|---|
| Group | research |
| Level | role |
| Tools | search_web, read_paper, write_note |
| Budget | 30k tokens, 20 min |
| Inputs | the task from the orchestrator |
| Outputs | a research note with sources |

## Mission

Reads papers on multi-target compilers and writes one-page notes.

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
- Previous: [Model router researcher](model-router-agent.md)
- Next: [Agent protocol researcher](agent-protocol-agent.md)
