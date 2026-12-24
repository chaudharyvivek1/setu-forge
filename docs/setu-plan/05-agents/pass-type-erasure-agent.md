# Type erasure and monomorphisation per target pass agent

**Doc ID:** AGT-0272 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the type erasure and monomorphisation per target pass: its code, its checks, its snapshot test and its page.

| At a glance | |
|---|---|
| Group | unit-pass |
| Level | unit owner |
| Tools | read_ir, run_pass, run_snapshot, write_test |
| Budget | 30k tokens, 15 min |
| Inputs | the pass source and its input/output types |
| Outputs | the pass page and its snapshot test |
| Owns document | [02-compiler/passes/type-erasure.md](../02-compiler/passes/type-erasure.md) |

## Mission

Owns the type erasure and monomorphisation per target pass: its code, its checks, its snapshot test and its page.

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
- Previous: [SIR to backend IR pass agent](pass-sir-to-backend-ir-agent.md)
- Next: [Name mangler pass agent](pass-name-mangler-agent.md)
