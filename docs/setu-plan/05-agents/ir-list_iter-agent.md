# SIR list_iter agent

**Doc ID:** AGT-0326 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the SIR `list_iter` instruction: semantics, verifier rule, lowering and test.

| At a glance | |
|---|---|
| Group | unit-ir |
| Level | unit owner |
| Tools | read_ir, run_verifier, run_corpus |
| Budget | 15k tokens, 8 min |
| Inputs | the opcode table entry |
| Outputs | the instruction page and its lowering test |
| Owns document | [02-compiler/ir/list_iter.md](../02-compiler/ir/list_iter.md) |

## Mission

Owns the SIR `list_iter` instruction: semantics, verifier rule, lowering and test.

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
- Previous: [SIR list_len agent](ir-list_len-agent.md)
- Next: [SIR iter_next agent](ir-iter_next-agent.md)
