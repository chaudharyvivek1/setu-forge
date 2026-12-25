# Monomorphiser fixtures (WP-055)

One JSON file per case. `tests/mono/monomorphise.test.ts` reads every file in this directory,
builds the `MonoProgram` it describes (`src/mono/ir.ts`), runs the monomorphiser
(`src/mono/monomorphise.ts`) and compares the run with the file's `expect` block.

The monomorphiser's input is a small representation of its own, not a Setu source file: the
language has no explicit instantiation syntax at a call site (`grammar/setu.ebnf`:
`call = expr '(' [arg {',' arg}] ')'`), so an instantiation request is not something the parser
can produce. See the module comment of `src/mono/ir.ts` for why the pass works over this
representation rather than the AST or the HIR.

## The file

```json
{
  "what": "one line on what the case shows",
  "functions": [ ... ],
  "structs":   [ ... ],
  "impls":     [ ... ],
  "requests":  [ ... ],
  "expect":    { ... }
}
```

- `functions` — the generic functions: `{ "name", "typeParams", "params": [{"name", "type"}],
  "result", "body" }`.
- `structs` — the generic structs: `{ "name", "typeParams", "fields": [{"name", "type"}] }`.
- `impls` — the `impl Trait for Type` facts the bound check reads: `{ "trait", "type" }`.
- `requests` — the instantiation requests: `{ "kind": "function" | "struct", "callee",
  "typeArgs": ["int", ...], "span": [start, end] }`.
- `expect` — what the run must produce:
  - `functions` and `structs`: the exact mangled names in order, or a single number for the
    count when the case makes too many copies to list (fixture 03);
  - `diagnostics`: the diagnostic codes, in order;
  - `truncated`: whether a bound stopped the work;
  - `cacheHits`: how many requests named a copy that already existed;
  - `depths` (optional): the depth of a named copy;
  - `refusals` (optional): how many distinct requests were refused.

`typeParams` is a list of names (`"T"`) or of `{ "name": "T", "bound": "Show" }` — GRAM-007: a
bound is a trait, or traits separated by `+`. A type is written as text and read by
`parseTypeText` (`src/mono/type-text.ts`): `int`, `list[T]`, `Box[T]`, `List[T]?`,
`fn(K) -> V`.

## The terms

- `{ "kind": "var", "name": "x" }`
- `{ "kind": "lit", "value": "1", "type": "int" }`
- `{ "kind": "let", "name": "y", "type": "T", "value": <term>, "body": <term> }`
- `{ "kind": "call", "callee": "id", "typeArgs": ["T"], "args": [<term>...], "span": [s, e] }`
- `{ "kind": "structNew", "name": "Box", "typeArgs": ["T"],
  "fields": [{"name": "value", "value": <term>}], "span": [s, e] }`

A missing `span` is `[0, 0]`.
