# Mistake budget stops the task agent

**Doc ID:** AGT-0861 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the claim: three failed gates stop the task and write the report.

| At a glance | |
|---|---|
| Group | unit-verify |
| Level | unit owner |
| Tools | read_spec, run_verifier, run_fuzz, file_issue |
| Budget | 30k tokens, 15 min |
| Inputs | the claim and its method |
| Outputs | evidence attached to the claim page |
| Owns document | [06-verification/budget-three.md](../06-verification/budget-three.md) |

## Mission

Owns the claim: three failed gates stop the task and write the report.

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
- Previous: [Rollback leaves a clean tree agent](verify-rollback-clean-agent.md)
- Next: [Handoff stays within the cap agent](verify-handoff-size-agent.md)
