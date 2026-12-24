# Testing policy agent

**Doc ID:** AGT-0951 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the process page and its CI check: Every pass has a unit test; every backend passes the corpus; every diagnostic has a golden file.

| At a glance | |
|---|---|
| Group | unit-process |
| Level | unit owner |
| Tools | read_process, run_ci, write_doc |
| Budget | 12k tokens, 6 min |
| Inputs | the process rule |
| Outputs | the process page and its CI check |
| Owns document | [09-process/testing-policy.md](../09-process/testing-policy.md) |

## Mission

Owns the process page and its CI check: Every pass has a unit test; every backend passes the corpus; every diagnostic has a golden file.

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
- Previous: [Code review guide agent](process-code-review-agent.md)
- Next: [CI pipeline agent](process-ci-pipeline-agent.md)
