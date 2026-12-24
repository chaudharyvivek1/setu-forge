# E4002 diagnostic agent

**Doc ID:** AGT-0592 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the E4002 page, its message text, its fix and its golden test.

| At a glance | |
|---|---|
| Group | unit-diag |
| Level | unit owner |
| Tools | read_diagnostic, run_golden, run_corpus, write_doc |
| Budget | 8k tokens, 4 min |
| Inputs | the diagnostic record and its family guide |
| Outputs | the diagnostic page and its golden test |
| Owns document | [02-compiler/diagnostics/E4002.md](../02-compiler/diagnostics/E4002.md) |

## Mission

Owns the E4002 page, its message text, its fix and its golden test.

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
- Previous: [E4001 diagnostic agent](diag-e4001-agent.md)
- Next: [E4003 diagnostic agent](diag-e4003-agent.md)
