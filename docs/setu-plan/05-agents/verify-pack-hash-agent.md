# Pack hash covers content and model agent

**Doc ID:** AGT-0839 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the claim: two different calls never share a pack hash.

| At a glance | |
|---|---|
| Group | unit-verify |
| Level | unit owner |
| Tools | read_spec, run_verifier, run_fuzz, file_issue |
| Budget | 30k tokens, 15 min |
| Inputs | the claim and its method |
| Outputs | evidence attached to the claim page |
| Owns document | [06-verification/pack-hash.md](../06-verification/pack-hash.md) |

## Mission

Owns the claim: two different calls never share a pack hash.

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
- Previous: [Summary hash tracks source agent](verify-summary-hash-agent.md)
- Next: [Diagnostic codes are stable agent](verify-diagnostic-stable-agent.md)
