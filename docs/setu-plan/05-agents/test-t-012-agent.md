# Borrow checker cases agent

**Doc ID:** AGT-0887 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the test T-012: Move, double move, borrow outlives owner.

| At a glance | |
|---|---|
| Group | unit-test |
| Level | unit owner |
| Tools | read_corpus, run_corpus, write_test |
| Budget | 20k tokens, 10 min |
| Inputs | the test page and the case data |
| Outputs | the test case and its pass criteria |
| Owns document | [08-testing/T-012.md](../08-testing/T-012.md) |

## Mission

Owns the test T-012: Move, double move, borrow outlives owner.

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
- Previous: [Exhaustiveness proof cases agent](test-t-011-agent.md)
- Next: [Effect inference cases agent](test-t-013-agent.md)
