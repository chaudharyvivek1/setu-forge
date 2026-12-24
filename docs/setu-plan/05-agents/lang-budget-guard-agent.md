# Budget guards owner agent

**Doc ID:** AGT-0234 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the reference page, the pitfalls list and the corpus case for budget guards.

| At a glance | |
|---|---|
| Group | unit-lang |
| Level | unit owner |
| Tools | read_source, run_typecheck, run_corpus, write_doc |
| Budget | 15k tokens, 8 min |
| Inputs | the construct page, its corpus case, the diagnostics it links |
| Outputs | the reference page and one corpus case |
| Owns document | [01-language/reference/budget-guard.md](../01-language/reference/budget-guard.md) |

## Mission

Owns the reference page, the pitfalls list and the corpus case for budget guards.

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
- Previous: [Context packs owner agent](lang-context-pack-agent.md)
- Next: [Memory store owner agent](lang-memory-store-agent.md)
