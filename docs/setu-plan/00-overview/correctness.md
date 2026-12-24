# Correctness: no silent mistakes, and what that means

**Doc ID:** OVR-010 | **Type:** overview | **Owner:** spec-writer-agent

> Correctness: no silent mistakes, and what that means.

The compiler promises one thing: a program it accepts has no type error, no undeclared
effect, no non-exhaustive match, no ignored Result and no broken contract. That promise
is enforced in layers, each with its own tests.

| Layer | What it catches | How it is tested |
|---|---|---|
| Type checker | Wrong types, missing fields, wrong arity | 1200 corpus cases plus mutation testing |
| Exhaustiveness checker | Missing match arm, unreachable arm | pattern matrix test suite |
| Effect checker | Undeclared side effect, effect in a pure function | effect test suite |
| Borrow checker | Use after move, conflicting borrow | borrow test suite |
| Contract checker | Violated pre/post condition | runtime check plus proof obligations |
| SIR verifier | Compiler bugs: malformed IR | verifier runs on every compile, fuzz tested |
| Output re-parse | Emitted code that does not parse | every backend re-parses its own output |
| Differential fuzz | Two backends behaving differently | 10k random programs per week, compared on stdout |

**What is out of reach.** A compiler cannot know whether the specification was right.
That is why every agent task in the plan ends with a test, and why the review gate
requires a test or a contract for every patch. The plan reports the error escape rate
as a metric so the limit is visible rather than hidden.

---

## Related

- [Folder index](INDEX.md)
