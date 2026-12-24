# Frequently asked questions

**Doc ID:** OVR-014 | **Type:** overview | **Owner:** spec-writer-agent

> Frequently asked questions.

**Is Setu a new language or a translator?**
A language with its own compiler. It compiles to other languages; it does not translate
existing code into Setu.

**Why not just use TypeScript everywhere?**
TypeScript covers one target. It has no effect tracking, no exhaustiveness check across
targets, no agent budget primitives and no module summary for agents.

**Does one source really compile to Java and Python without changes?**
Yes for the core language. Where a target cannot express something (threads in the
browser, filesystem in wasm) the compiler reports a named error instead of degrading.

**How big is the standard library?**
60 modules in the plan; 22 are in the v1.0 scope. The rest are marked with a phase in
03-stdlib.

**Can a model write Setu today?**
Not well without examples. The plan includes a 200-example teaching set and a grammar
file sized for a model prompt, produced by the docs agents.

**What stops the compiler from emitting code that is subtly wrong?**
Three gates: the SIR verifier, re-parsing the emitted code with the target's own parser,
and differential fuzzing that compares two backends on the same program.

**How does this save tokens if the model still writes code?**
The model writes one program instead of three, reads module summaries instead of files,
and receives one structured diagnostic instead of a stack trace.

---

## Related

- [Folder index](INDEX.md)
