# Parser agent

**Doc ID:** AGT-0002 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the grammar file, the parser and the CST, and keeps the formatter round-trip green.

| At a glance | |
|---|---|
| Group | frontend |
| Level | role |
| Tools | read_source, run_parser, run_typecheck, write_test |
| Budget | 40k tokens, 15 min |
| Inputs | the task from the orchestrator |
| Outputs | a pass implementation plus its test file |

## Mission

Owns the grammar file, the parser and the CST, and keeps the formatter round-trip green.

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
- Previous: [Lexer agent](lexer-agent.md)
- Next: [CST to AST agent](cst-lowering-agent.md)
