# Spec writer agent

**Doc ID:** AGT-0041 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Writes and edits the language spec from the grammar and the type rules.

| At a glance | |
|---|---|
| Group | docs |
| Level | role |
| Tools | read_source, read_spec, write_doc, link_check |
| Budget | 25k tokens, 10 min |
| Inputs | the task from the orchestrator |
| Outputs | a document with verified links |

## Mission

Writes and edits the language spec from the grammar and the type rules.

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
- Previous: [Regression triage agent](triage-agent.md)
- Next: [Reference writer agent](reference-writer-agent.md)
