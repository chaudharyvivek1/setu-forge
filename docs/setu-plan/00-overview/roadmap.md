# Roadmap: six phases, 18 months

**Doc ID:** OVR-012 | **Type:** overview | **Owner:** spec-writer-agent

> Roadmap: six phases, 18 months.

| Phase | Window | Goal | Exit criterion |
|---|---|---|---|
| 0 | M1-M2 | Spec skeleton, lexer, parser, CST | 200 grammar tests pass; formatter round-trips |
| 1 | M3-M5 | Type checker, effects, diagnostics, JS backend | 1 target passes the corpus; 300 diagnostics documented |
| 2 | M6-M8 | Python and TypeScript backends, module summaries | 3 targets green; token benchmark shows 40% saving |
| 3 | M9-M11 | Java and Go backends, incremental engine, LSP | 5 targets green; rebuild under 200 ms |
| 4 | M12-M14 | Agent blocks, task blocks, runtime, traces | A 40-turn agent task completes with the runtime |
| 5 | M15-M18 | Rust, C#, C++, Swift, Kotlin; conformance at scale | 10 targets green; 1.0 release candidate |

Every phase ends with the same three gates: the conformance corpus is green, the
diagnostic precision sample is above 95%, and the docs set is regenerated. A phase that
misses a gate does not start the next one.

---

## Related

- [Folder index](INDEX.md)
