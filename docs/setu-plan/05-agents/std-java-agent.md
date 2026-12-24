# std.java agent

**Doc ID:** AGT-0443 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the std.java module: API, effects, errors and its cross-target tests.

| At a glance | |
|---|---|
| Group | unit-std |
| Level | unit owner |
| Tools | read_source, run_corpus, write_doc |
| Budget | 20k tokens, 10 min |
| Inputs | the module API and its shims |
| Outputs | the module page and its cross-target test |
| Owns document | [03-stdlib/java.md](../03-stdlib/java.md) |

## Mission

Owns the std.java module: API, effects, errors and its cross-target tests.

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
- Previous: [std.py agent](std-py-agent.md)
- Next: [std.agent agent](std-agent-agent.md)
