# Effects and capabilities

## What an effect is

A function declares what it may do: `fn main() -> unit effect[io] { print("hi") }`. Calling a
function that has an effect from a pure function is **E5002** — an effect is not a comment.

## The standard effects

`io`, `net`, `fs`, `db`, `time`, `random`, `async` (the plan's LANG-078..084 names). A declaration
naming another effect is E2033: there is no `effect` declaration in the AST yet.

## The checker

`src/effects/check.ts` infers effects and checks calls; `src/effects/capabilities.ts` holds the
capability side. The codes are E50xx.

## What the target sees

An effect clause is **dropped in emission** on every backend (the feature matrix shows
`emits, clause dropped`): the check runs in Setu, the target language has no effect system.

## See also

- [How the compiler works](../compiler.html) · [Backend feature matrix](../backends-feature-matrix.html)

