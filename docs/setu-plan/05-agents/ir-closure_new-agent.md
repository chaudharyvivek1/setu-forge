# SIR closure_new agent

**Doc ID:** AGT-0340 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the SIR `closure_new` instruction: semantics, verifier rule, lowering and test.

| At a glance | |
|---|---|
| Group | unit-ir |
| Level | unit owner |
| Tools | read_ir, run_verifier, run_corpus |
| Budget | 15k tokens, 8 min |
| Inputs | the opcode table entry |
| Outputs | the instruction page and its lowering test |
| Owns document | [02-compiler/ir/closure_new.md](../02-compiler/ir/closure_new.md) |

## Mission

Owns the SIR `closure_new` instruction: semantics, verifier rule, lowering and test.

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
- Previous: [SIR enum_payload agent](ir-enum_payload-agent.md)
- Next: [SIR closure_call agent](ir-closure_call-agent.md)
