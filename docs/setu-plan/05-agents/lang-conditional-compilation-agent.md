# Conditional compilation owner agent

**Doc ID:** AGT-0218 | **Type:** sub-agent | **Owner:** orchestrator-agent

> Owns the reference page, the pitfalls list and the corpus case for conditional compilation.

| At a glance | |
|---|---|
| Group | unit-lang |
| Level | unit owner |
| Tools | read_source, run_typecheck, run_corpus, write_doc |
| Budget | 15k tokens, 8 min |
| Inputs | the construct page, its corpus case, the diagnostics it links |
| Outputs | the reference page and one corpus case |
| Owns document | [01-language/reference/conditional-compilation.md](../01-language/reference/conditional-compilation.md) |

## Mission

Owns the reference page, the pitfalls list and the corpus case for conditional compilation.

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
- Previous: [Build scripts owner agent](lang-build-script-agent.md)
- Next: [The prelude owner agent](lang-prelude-agent.md)
