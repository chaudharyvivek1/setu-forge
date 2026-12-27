# Errors and warnings

**Owner:** [Vivek Chaudhary](../../ops/owner.json)

Every diagnostic `setuc` prints has four parts: a code, a title, a cause and a fix.

```text
main.setu:3:10: error[E4031]: Non-exhaustive match
 3 |   return match c { C.Red => 1 }
   |          ^^^^^^^^^^^^^^^^^^^^^^
  cause: A match does not cover every case of the value it matches on.
  fix: Add an arm for the missing case, or add a wildcard arm.
```

- the **code** is stable: search for it in the catalogue.
- the **span** points at the construct; the caret line shows it in the source.
- the **cause** says what is wrong; the **fix** says what to write instead.

## Reading the families

| Prefix | Family | You meet it when |
|---|---|---|
| `E10xx` | lexer | a character or literal is not valid Setu (`E1005` integer literal out of range) |
| `E20xx` | parser | the grammar does not fit (`E2011` an empty match, `E2010` an arm without `=>`) |
| `E29xx` | directives | an attribute or directive is malformed |
| `E30xx` | names and modules | a name is unknown (`E3001`), a module is missing (`E3005`), a trait is not declared (`E3009`) |
| `E40xx` | types | a type does not match (`E4001` in a let binding, `E4004` in an argument, `E4016` an operator on two different numeric types, `E4026` assignment to an immutable `let`) |
| `E50xx` | effects | a function does something its declaration does not allow |
| `E60xx` | ownership and concurrency | a move, a borrow, a lock order (`E6004` a double move, `E6010` a lock order cycle) |
| `E88xx`–`E99xx` | a backend | the target cannot express the construct (`E8902` from the JavaScript backend, `E9602` from SQL) |
| `W10xx` | warnings | the program is right but suspicious (`W1006` an unreachable match arm) |

## The catalogue

- [the diagnostics index](../diagnostics/README.md) — every page, one per code
- [the family guide](../diagnostics/families.md) — what each family means and how to fix the typical case
- [the message table](../diagnostics/messages.md) — every record the compiler defines today, one row per code
- [the style guide](../diagnostics/style-guide.md) — the wording rules every message follows

Of the 495 catalogue pages, 310 are codes the compiler's record tables define and 185 are plan
codes it does not define yet; a page of the second kind says **Not implemented in this compiler**
at the top.

## The ten you will meet first

| Code | What it means | What to do |
|---|---|---|
| `E3001` | an unknown name | check the spelling, or add the import |
| `E4001` | the type of a binding does not match its annotation | change the annotation, or convert the value |
| `E4004` | an argument does not match the parameter | convert the argument, or fix the parameter type |
| `E4003` | a function that can reach the end of its body without returning a value | add the missing `return` on that path, or make the return type `unit` |
| `E4005` | the wrong number of arguments | count the parameters |
| `E4016` | an operator on two different numeric types | write `1.0 + 1.5`, not `1 + 1.5` |
| `E4026` | assignment to an immutable `let` | write `let mut` |
| `E4031` | a `match` that leaves a variant out | add the arm, or a `_` arm |
| `W1006` | an arm no value can reach | remove or reorder it |
| `E5002` | an effect the caller does not declare | add the effect to the signature |
| `E8902` | the target cannot emit this construct | read the cause: it names the construct and the target |

## Runtime errors

A program that passes `setuc check` can still fail while it runs. These are the errors the
emitted runtime raises, the same way on every target that runs the program:

| What | JavaScript / TypeScript | Python |
|---|---|---|
| `int / 0`, `int % 0` | `RangeError: division by zero` | `ZeroDivisionError: division by zero` |
| a failed `unwrap()` on `None` | an error naming the option | an error naming the option |
| a `panic("...")` | `Error` with the message | an error with the message |

`1.0 / 0.0` (float) is not a runtime error: JavaScript and TypeScript print `Infinity`.

## Machine-readable output

```bash
setuc check main.setu --format json     # a JSON document with a schemaVersion and a summary
setuc check main.setu --format sarif    # a SARIF 2.1.0 log for a code scanner
```

## When the fix is not obvious

1. Read the cause first: it names the exact construct.
2. Search the catalogue for the code — the page has the wording, an example and the related codes.
3. Run `setuc check` on the smallest program that still fails: a diagnostic on three lines is
   easier to read than one on thirty.
4. `setuc explain file.setu` prints what the module declares and its types, which is often
   enough to see a mismatch.

## Next

- [Learn Setu](../learn.md)
- [The pitfalls guide](pitfalls.md) — one entry per construct, with what goes wrong
- [Diagnostics index](../diagnostics/README.md)
