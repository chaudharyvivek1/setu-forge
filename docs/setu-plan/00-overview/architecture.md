# Architecture at a glance

**Doc ID:** OVR-008 | **Type:** overview | **Owner:** spec-writer-agent

> Architecture at a glance.

The compiler is a pipeline of small passes over four representations. Each pass has one
job and a documented invariant. The order is fixed and the verifier runs after lowering.

```
 source .setu
    |  lexer -> parser -> CST -> AST
    |  name resolution -> macro expansion -> type check -> effect check -> contract check
    v  HIR (typed, effects, lifetimes)
    |  lowering -> SIR
    |  SIR verifier -> monomorphise -> closure convert -> drop insert -> async lower
    |  effect lower -> match lower -> inline -> const fold -> cse -> dce -> escape -> loops
    v  optimised SIR
    |  per-target lowering -> backend IR -> name mangling -> import rewrite -> shim select
    v  target source + source map
```

**The pieces that matter for an agent.** The compiler also exposes three read-only
outputs: the module summary (a compact JSON description of a module), the diagnostic
stream (JSON with code, cause and fix), and the cost report (per-function size, effect
set and token estimate). An agent uses the summary instead of the source, which is the
main source of token savings.

**Where the agent system sits.** Agent blocks and task blocks are part of the language.
They lower to ordinary modules plus a manifest that the runtime reads: tools, budget,
handoff edges, memory stores and policy. The runtime enforces the budget and records the
trace. The compiler only checks that the manifest is consistent with the code.

---

## Related

- [Folder index](INDEX.md)
