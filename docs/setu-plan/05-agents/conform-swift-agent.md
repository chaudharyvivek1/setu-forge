# swift conformance agent

**Doc ID:** AGT-0472 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Runs the shared corpus on the swift target and files every divergence as a minimal repro.

| At a glance | |
|---|---|
| Group | unit-conform |
| Level | unit owner |
| Tools | read_corpus, run_corpus, bisect, file_issue |
| Budget | 30k tokens, 15 min |
| Inputs | the corpus and the target toolchain |
| Outputs | a conformance report and minimal repros |
| Owns document | [04-backends/swift.md](../04-backends/swift.md) |

## Mission

Runs the shared corpus on the swift target and files every divergence as a minimal repro.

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
- Previous: [Swift 5.10 backend backend agent](backend-swift-agent.md)
- Next: [Kotlin 1.9 backend backend agent](backend-kotlin-agent.md)
