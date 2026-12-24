# Conformance agent

**Doc ID:** AGT-0036 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Runs the shared corpus on every backend and files a divergence with a minimal repro.

| At a glance | |
|---|---|
| Group | testing |
| Level | role |
| Tools | read_corpus, run_corpus, file_issue, bisect |
| Budget | 30k tokens, 15 min |
| Inputs | the task from the orchestrator |
| Outputs | a test case or a triaged issue |

## Mission

Runs the shared corpus on every backend and files a divergence with a minimal repro.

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
- Previous: [Handoff agent](handoff-agent.md)
- Next: [Differential fuzz agent](fuzz-agent.md)
