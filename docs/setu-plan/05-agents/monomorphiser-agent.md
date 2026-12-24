# Monomorphiser agent

**Doc ID:** AGT-0013 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns generic instantiation, its cache and its termination bound.

| At a glance | |
|---|---|
| Group | middle |
| Level | role |
| Tools | read_ir, run_verifier, run_pass, diff_ir, write_test |
| Budget | 50k tokens, 20 min |
| Inputs | the task from the orchestrator |
| Outputs | a pass plus IR snapshot tests |

## Mission

Owns generic instantiation, its cache and its termination bound.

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
- Previous: [SIR verifier agent](sir-verifier-agent.md)
- Next: [Closure conversion agent](closure-agent.md)
