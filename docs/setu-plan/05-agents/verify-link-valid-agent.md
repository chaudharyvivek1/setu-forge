# Docs links resolve agent

**Doc ID:** AGT-0851 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the claim: every relative link in the docs set points to a real file.

| At a glance | |
|---|---|
| Group | unit-verify |
| Level | unit owner |
| Tools | read_spec, run_verifier, run_fuzz, file_issue |
| Budget | 30k tokens, 15 min |
| Inputs | the claim and its method |
| Outputs | evidence attached to the claim page |
| Owns document | [06-verification/link-valid.md](../06-verification/link-valid.md) |

## Mission

Owns the claim: every relative link in the docs set points to a real file.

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
- Previous: [Doc examples compile agent](verify-doc-example-agent.md)
- Next: [Grammar round-trip agent](verify-grammar-rt-agent.md)
