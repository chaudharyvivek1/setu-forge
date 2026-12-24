# SIR stack_alloc agent

**Doc ID:** AGT-0287 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the SIR `stack_alloc` instruction: semantics, verifier rule, lowering and test.

| At a glance | |
|---|---|
| Group | unit-ir |
| Level | unit owner |
| Tools | read_ir, run_verifier, run_corpus |
| Budget | 15k tokens, 8 min |
| Inputs | the opcode table entry |
| Outputs | the instruction page and its lowering test |
| Owns document | [02-compiler/ir/stack_alloc.md](../02-compiler/ir/stack_alloc.md) |

## Mission

Owns the SIR `stack_alloc` instruction: semantics, verifier rule, lowering and test.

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
- Previous: [SIR alloc agent](ir-alloc-agent.md)
- Next: [SIR field_get agent](ir-field_get-agent.md)
