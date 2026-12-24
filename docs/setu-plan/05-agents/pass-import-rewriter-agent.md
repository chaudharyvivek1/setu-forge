# Import rewriter pass agent

**Doc ID:** AGT-0274 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the import rewriter pass: its code, its checks, its snapshot test and its page.

| At a glance | |
|---|---|
| Group | unit-pass |
| Level | unit owner |
| Tools | read_ir, run_pass, run_snapshot, write_test |
| Budget | 30k tokens, 15 min |
| Inputs | the pass source and its input/output types |
| Outputs | the pass page and its snapshot test |
| Owns document | [02-compiler/passes/import-rewriter.md](../02-compiler/passes/import-rewriter.md) |

## Mission

Owns the import rewriter pass: its code, its checks, its snapshot test and its page.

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
- Previous: [Name mangler pass agent](pass-name-mangler-agent.md)
- Next: [Runtime shim selector pass agent](pass-runtime-shim-selector-agent.md)
