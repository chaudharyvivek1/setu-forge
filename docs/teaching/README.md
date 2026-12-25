# The Setu teaching set

**Doc ID:** GUIDE-003 | **Type:** guide | **Owner:** [WP-107](../setu-plan/07-engineering/workpackages/WP-107.md)

> 200 small Setu programs for model prompts: a prompt, the code that answers it, and the output
> running it prints.

The plan's FAQ asks the question this folder answers — *can a model write Setu today?* Not well
without examples. This is the example set: 200 programs, fifteen topics, one record per program,
each one compiled and run through the compiler in this repository before it was written down.

## What is here

| File | What it is |
|---|---|
| `examples.jsonl` | the set: 200 lines, one JSON record per example |
| `README.md` | this page |

`examples.jsonl` is generated. Do not edit it by hand: change the table in
[`tools/gen-teaching-set.mjs`](../../tools/gen-teaching-set.mjs) and run the script.

```
node tools/gen-teaching-set.mjs            # write docs/teaching/examples.jsonl
node tools/gen-teaching-set.mjs --check    # exit 1 if the file is out of date
node tools/gen-teaching-set.mjs --verify   # compile and run all 200 (needs npm run build)
```

## The record

One line of `examples.jsonl` is one example:

```json
{"id":"arith-01-add-two-ints","topic":"arithmetic","prompt":"Add the integers 1 and 2 and print the result.","code":"print(1 + 2)","expectedOutput":"3\n","diagnostics":[]}
```

| Field | Meaning |
|---|---|
| `id` | the example's stable name, `<topic-short>-<nn>-<slug>` |
| `topic` | one of the fifteen topics below |
| `prompt` | what the model is asked to write, in one or two sentences |
| `code` | the Setu answer — the program to put in the prompt |
| `expectedOutput` | exactly what the compiled program prints, newline for newline |
| `diagnostics` | the codes `setuc check` reports for the program today; `[]` when it checks clean |

`diagnostics` is one field more than the five the work package lists, and it is there because the
compiler of this build accepts and runs some forms that its type checker still flags — see
[Gaps](#gaps) below. An example whose list is empty is clean on `setuc check` as well as on
`setuc build` and `setuc run`. 157 of the 200 are clean; the other 43 carry one of the known-gap
codes, and their `prompt` says which form triggers it.

## Topics

| Topic | Examples | What it covers |
|---|---|---|
| `arithmetic` | 15 | `+ - * / %`, precedence, unary minus, comparisons |
| `strings` | 15 | concatenation, indexing, escapes, raw and triple-quoted strings |
| `let-const` | 12 | `let`, `let mut`, `const`, annotations, `type`, block scope |
| `if-else` | 14 | `if` as a statement and as a value, `else if` chains, `and` / `or` / `!` |
| `match` | 12 | the if / else chain that stands in for `match` in this build |
| `loops` | 16 | `while`, nested loops, conditions, a `return` out of a loop |
| `functions` | 16 | parameters, return types, higher-order functions, lambdas, `\|>`, generics |
| `recursion` | 14 | factorial, Fibonacci, mutual recursion, GCD, Ackermann, strings |
| `option` | 14 | `int?`, `none`, `??`, optional parameters, `Some` / `unwrap` |
| `result` | 12 | `Ok` / `Err`, `unwrap`, `unwrapOr`, `isOk` / `isErr` |
| `structs` | 14 | declaration, positional construction, field read and write, equality |
| `enums` | 12 | unit and payload cases, comparison, `.tag`, payload by index |
| `lists` | 10 | `list[T]` parameters and `for` loops over them |
| `effects` | 12 | `effect[io]`, the other six standard names, effect propagation |
| `error-handling` | 12 | `guard`, `??` defaults, validation, a Result error path |

## How to use the set in a prompt

Each record is self-contained and small enough to paste. A prompt that teaches a construct is
usually the prompt and the code of two or three examples of its topic, followed by the task:

```
Example 1
Task: Add the integers 1 and 2 and print the result.
Setu:
print(1 + 2)
Output:
3
```

Take `prompt` and `code` from the same record; `expectedOutput` is what the program prints, so a
model that is asked to predict the output can be checked against it. Where `diagnostics` is not
empty, the `prompt` says why, so the model is not taught a form that `setuc check` refuses.

## Gaps

Two of the fifteen topics cannot be taught with the construct they are named for, because the
compiler of this build does not emit it. Both are recorded in
[`docs/guides/pitfalls.md`](../guides/pitfalls.md), which is the per-construct account of what the
compiler really accepts today.

- **`match`** — the JavaScript backend reports `E8902` on every `match` expression, so a program
  containing one cannot be built or run at all. The twelve `match` examples teach the if / else
  chain the compiler accepts instead, and every one of their prompts says so.
- **`lists`** — a list literal does not parse (`E2001`), so no list value can be written, passed
  or printed. The ten `lists` examples declare `list[T]` parameters, iterate them with a `for`
  loop and return from them, inside functions that are never called; their prompts say so.

The rest of the known gaps show up as a diagnostic on an example rather than as a missing topic:

| Diagnostic | Where it appears | What it is |
|---|---|---|
| `E4018` | `structs`, `option`, `result`, `error-handling` | a positional struct constructor is reported as a call of a non-function |
| `E4019` | `enums`, `option`, `result`, `error-handling` | a qualified case name (`Color.Red`) is reported as field access on a non-struct |
| `E3001` | `option`, `result`, `error-handling` | `Some`, `Ok` and `Err` are not in scope for the checker |

Each of these is an **analysis** diagnostic: `setuc build` and `setuc run` still emit and run the
program, which is why the example can print its expected output, but `setuc check` exits 1 on it.
When a gap closes, regenerate the set and the `diagnostics` field of the affected records shrinks.

## How the set is checked

[`tests/teaching/set.test.ts`](../../tests/teaching/set.test.ts) is the acceptance test. It holds
six things: the set is 200 records with unique ids and the six fields; every one of the fifteen
topics is covered; every example compiles through the compiler's own pipeline and the diagnostic
codes `setuc check` reports are the ones the record lists; every example runs and prints its
`expectedOutput` (all 200 in a sandbox, a sample of 20 again under a real `node` process); a
prompt never hides a diagnostic — an example whose `diagnostics` is not empty names those codes
in its prompt, and a `match` or `lists` example names the code that stops the construct; and the
file on disk is the file the generator renders today.

An example whose `diagnostics` list is empty is clean: `setuc check`, `setuc build --target js`
and `setuc run` all accept it. 157 of the 200 are.

## Related

- [Guides index](../guides/README.md) — the other guides outside the plan set
- [Pitfalls by construct](../guides/pitfalls.md) — what the compiler does with each construct today
- [Diagnostic messages](../diagnostics/messages.md) — every message the compiler defines
- Plan: [WP-107](../setu-plan/07-engineering/workpackages/WP-107.md)
