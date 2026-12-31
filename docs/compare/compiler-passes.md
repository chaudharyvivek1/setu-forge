# The SIR passes

## The passes

Eight, in `src/passes/`, each a pure transformation of the SIR module and each verified on its
output:

| Pass | What it does |
|---|---|
| `const-fold` | constant folding |
| `cse` | common-subexpression elimination |
| `dce` | dead-code elimination |
| `drop` | drop placement |
| `match-lower` | pattern matching → decision tree |
| `escape` | escape analysis (stack allocation) |
| `loop-opt` | loop invariant hoisting, unrolling |
| `inline` | inlining |

## How to run them

`setuc sir file.setu --passes const-fold,cse,dce` runs the named passes in order. `--verify`
(default) runs the SIR verifier after lowering; `--no-verify` turns it off (a pass always verifies
the module it returns).

## See also

- [SIR and the verifier](compiler-sir.html) · [How the compiler works](../compiler.html)

