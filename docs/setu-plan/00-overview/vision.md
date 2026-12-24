# Vision: one language, one compiler, every target

**Doc ID:** OVR-001 | **Type:** overview | **Owner:** spec-writer-agent

> Vision: one language, one compiler, every target.

Setu is a programming language built for AI agents that write code. An agent writes Setu
once; the compiler emits JavaScript, TypeScript, Python, Java, Go, Rust and twelve other
targets from the same source. The same compiler also reads the code back and reports
mistakes in a form an agent can act on without guessing.

The product is one binary, `setuc`, with three jobs:

1. **Compile** Setu source to a declared set of targets, deterministically.
2. **Check** Setu source and emit structured diagnostics that name the exact fix.
3. **Explain** Setu source: a machine-readable summary of every function, its effects,
   its contracts and its cost, small enough to fit in a model's context window.

The project is aimed at agent builders who today pay three costs: the model writes the
same program three times for three languages, the model spends tokens re-reading files
it already saw, and a wrong line is caught only when the test suite runs. Setu attacks
all three at the compiler level.

**What is realistic.** Setu can guarantee that no program passes the compiler with a
type error, an undeclared effect, a non-exhaustive match or a broken contract. It cannot
guarantee that a program is correct. The plan states this limit in 00-overview/non-goals.md
and builds the verification story around it: the compiler removes a class of mistakes,
tests and proofs cover the rest.

---

## Related

- [Folder index](INDEX.md)
