# SwiftUI UI target backend agent

**Doc ID:** AGT-0489 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the swiftui backend: lowering, emitter, shim and conformance.

| At a glance | |
|---|---|
| Group | unit-backend |
| Level | unit owner |
| Tools | read_sir, run_emitter, run_target_toolchain, run_conformance |
| Budget | 60k tokens, 30 min |
| Inputs | the SIR and the target's rules |
| Outputs | a backend that passes the corpus |
| Owns document | [04-backends/swiftui.md](../04-backends/swiftui.md) |

## Mission

Owns the swiftui backend: lowering, emitter, shim and conformance.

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
- Previous: [zig conformance agent](conform-zig-agent.md)
- Next: [swiftui conformance agent](conform-swiftui-agent.md)
