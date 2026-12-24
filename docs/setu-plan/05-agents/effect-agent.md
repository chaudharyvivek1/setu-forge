# Effect checker agent

**Doc ID:** AGT-0009 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns effect inference, effect sets and the capability check.

| At a glance | |
|---|---|
| Group | frontend |
| Level | role |
| Tools | read_source, run_parser, run_typecheck, write_test |
| Budget | 40k tokens, 15 min |
| Inputs | the task from the orchestrator |
| Outputs | a pass implementation plus its test file |

## Mission

Owns effect inference, effect sets and the capability check.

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
- Previous: [Ownership and borrow agent](borrow-agent.md)
- Next: [Contract checker agent](contract-agent.md)
