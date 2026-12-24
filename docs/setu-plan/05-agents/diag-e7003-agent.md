# E7003 diagnostic agent

**Doc ID:** AGT-0668 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the E7003 page, its message text, its fix and its golden test.

| At a glance | |
|---|---|
| Group | unit-diag |
| Level | unit owner |
| Tools | read_diagnostic, run_golden, run_corpus, write_doc |
| Budget | 8k tokens, 4 min |
| Inputs | the diagnostic record and its family guide |
| Outputs | the diagnostic page and its golden test |
| Owns document | [02-compiler/diagnostics/E7003.md](../02-compiler/diagnostics/E7003.md) |

## Mission

Owns the E7003 page, its message text, its fix and its golden test.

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
- Previous: [E7002 diagnostic agent](diag-e7002-agent.md)
- Next: [E7004 diagnostic agent](diag-e7004-agent.md)
