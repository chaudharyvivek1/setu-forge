# How a Setu file goes through the compiler

## The stages

| Stage | Source | What it does |
|---|---|---|
| lexer | `src/frontend/lexer.ts` | text → tokens; E10xx |
| parser | `src/frontend/parser.ts` | tokens → CST; E20xx |
| CST → AST | `src/frontend/cst-to-ast.ts` | lowers the lossless tree to the typed AST; E29xx |
| name resolution | `src/frontend/name-resolution.ts` | symbols, scopes, imports; E30xx |
| type check | `src/typecheck/` | inference, unification, bounds; E40xx |
| effects | `src/effects/` | effect inference and the capability check; E50xx |
| ownership | `src/ownership/` | move, borrow, lifetimes; E60xx |
| concurrency | `src/concurrency/` | lock order, send rules; E61xx |
| exhaustiveness | `src/exhaustiveness/` | the pattern matrix; E4031 |
| HIR | `src/hir/lower.ts` | AST → HIR |
| SIR | `src/sir/lower.ts` | HIR → SIR (84 opcodes) + the verifier |
| passes | `src/passes/` | const-fold, cse, dce, drop, match-lower, escape, loop-opt, inline |
| backends | `src/backend/<id>/emit.ts` | SIR → the target's source |

## What `setuc check` runs

`setuc check file.setu` runs the front end — lex, parse, lower, name resolution, type check,
effects — plus exhaustiveness, ownership, concurrency and the trait impl check, and prints the
diagnostics in `text`, `json` or `sarif`.

An **emission** error (lex, parse, CST→AST, HIR, backend) blocks `build` and `run`. An
**analysis** diagnostic (name resolution, type check, effects) is reported but does not block
emission — the type checker is not complete.

## What `setuc build` and `setuc run` do

`setuc build file.setu --target <id>` runs the same front end, lowers to SIR, runs the passes and
emits the target source. `setuc run file.setu` builds JavaScript and runs it under node.

## See also

- [How the compiler works](../compiler.html) · [SIR](compiler-sir.html) · [Passes](compiler-passes.html)

