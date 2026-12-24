# Inliner budget agent

**Doc ID:** AGT-0897 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the test T-022: A function over the budget is not inlined and says why.

| At a glance | |
|---|---|
| Group | unit-test |
| Level | unit owner |
| Tools | read_corpus, run_corpus, write_test |
| Budget | 20k tokens, 10 min |
| Inputs | the test page and the case data |
| Outputs | the test case and its pass criteria |
| Owns document | [08-testing/T-022.md](../08-testing/T-022.md) |

## Mission

Owns the test T-022: A function over the budget is not inlined and says why.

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
- Previous: [Match decision tree optimality agent](test-t-021-agent.md)
- Next: [Const fold correctness agent](test-t-023-agent.md)
