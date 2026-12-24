# Property verifier

**Doc ID:** AGT-0059 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Turns spec claims into property tests and reports which claims have no test.

| At a glance | |
|---|---|
| Group | verify |
| Level | role |
| Tools | read_spec, run_verifier, run_fuzz, file_issue |
| Budget | 45k tokens, 25 min |
| Inputs | the task from the orchestrator |
| Outputs | a proof obligation, a counterexample or a verified claim |

## Mission

Turns spec claims into property tests and reports which claims have no test.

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
- Previous: [Performance agent](perf-agent.md)
- Next: [Formal methods agent](formal-agent.md)
