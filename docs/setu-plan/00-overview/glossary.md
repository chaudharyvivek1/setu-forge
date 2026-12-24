# Glossary

**Doc ID:** OVR-004 | **Type:** overview | **Owner:** spec-writer-agent

> Glossary.

| Term | Meaning |
|---|---|
| SIR | Setu IR, the typed target-neutral intermediate representation |
| HIR | Typed high-level IR, the last representation before SIR |
| CST | Concrete syntax tree, lossless, used by the formatter |
| Target | One output language or platform, for example js, py, java, wasm |
| Backend | The code that lowers SIR to one target |
| Effect | A declared side effect, for example io, net, fs, db, time |
| Capability | An effect granted to a program by its manifest |
| Agent block | A bounded unit of work with declared tools, budget and typed entry points |
| Task block | An agent entry point written as a pipeline of typed steps |
| Context pack | A named, budgeted bundle of inputs passed to a model call |
| Pack hash | The hash of a context pack; the cache key for a model call |
| Diagnostic code | A stable identifier such as E4102 that names one compiler error |
| Conformance corpus | The shared test suite every backend must pass |
| Work package | A unit of work with an owner, an estimate and acceptance tests |
| Sub-agent | A named role in the build plan with one job, one input and one output |
| Token economy | The set of features that reduce the tokens an agent spends |
| Silent mistake | A wrong program that the compiler accepts; the thing Setu exists to remove |

---

## Related

- [Folder index](INDEX.md)
