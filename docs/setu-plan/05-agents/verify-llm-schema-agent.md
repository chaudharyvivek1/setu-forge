# Model reply is validated agent

**Doc ID:** AGT-0837 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the claim: a reply is bound only after it validates against t.

| At a glance | |
|---|---|
| Group | unit-verify |
| Level | unit owner |
| Tools | read_spec, run_verifier, run_fuzz, file_issue |
| Budget | 30k tokens, 15 min |
| Inputs | the claim and its method |
| Outputs | evidence attached to the claim page |
| Owns document | [06-verification/llm-schema.md](../06-verification/llm-schema.md) |

## Mission

Owns the claim: a reply is bound only after it validates against t.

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
- Previous: [Handoff payload matches agent](verify-handoff-typed-agent.md)
- Next: [Summary hash tracks source agent](verify-summary-hash-agent.md)
