# W1027 diagnostic agent

**Doc ID:** AGT-0767 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the W1027 page, its message text, its fix and its golden test.

| At a glance | |
|---|---|
| Group | unit-diag |
| Level | unit owner |
| Tools | read_diagnostic, run_golden, run_corpus, write_doc |
| Budget | 8k tokens, 4 min |
| Inputs | the diagnostic record and its family guide |
| Outputs | the diagnostic page and its golden test |
| Owns document | [02-compiler/diagnostics/W1027.md](../02-compiler/diagnostics/W1027.md) |

## Mission

Owns the W1027 page, its message text, its fix and its golden test.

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
- Previous: [W1026 diagnostic agent](diag-w1026-agent.md)
- Next: [W1028 diagnostic agent](diag-w1028-agent.md)
