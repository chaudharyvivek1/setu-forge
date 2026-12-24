# SIR call_indirect agent

**Doc ID:** AGT-0295 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the SIR `call_indirect` instruction: semantics, verifier rule, lowering and test.

| At a glance | |
|---|---|
| Group | unit-ir |
| Level | unit owner |
| Tools | read_ir, run_verifier, run_corpus |
| Budget | 15k tokens, 8 min |
| Inputs | the opcode table entry |
| Outputs | the instruction page and its lowering test |
| Owns document | [02-compiler/ir/call_indirect.md](../02-compiler/ir/call_indirect.md) |

## Mission

Owns the SIR `call_indirect` instruction: semantics, verifier rule, lowering and test.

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
- Previous: [SIR call agent](ir-call-agent.md)
- Next: [SIR method_call agent](ir-method_call-agent.md)
