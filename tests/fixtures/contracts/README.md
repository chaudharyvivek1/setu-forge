# Contract fixtures (WP-035)

The contract checker (`src/contracts/check.ts`) takes its clauses as values, not as source: grammar
v0.1 has no `requires`/`ensures` production, so the parser cannot read a clause yet (see
`summary.md` and the header of `src/contracts/obligations.ts`). These fixtures are therefore the
checker's input written as JSON, and `tests/contracts/check.test.ts` turns each one into a
`ContractProgram` and checks it.

## Format

```json
{
  "description": "what this program is about, in one line",
  "functions": [
    {
      "name": "sqrt",
      "params": ["x"],
      "requires": [ { "text": "x >= 0.0", "line": 2, "column": 3, "span": [24, 32], "expr": EXPR } ],
      "ensures":  [ { "text": "result * result ~= x", "line": 3, "column": 3, "span": [42, 62], "expr": EXPR } ]
    }
  ],
  "calls": [
    { "callee": "sqrt", "inFunction": "main", "line": 8, "column": 11, "span": [110, 119],
      "args": [ { "name": "x", "value": 4.0 } ] }
  ],
  "returns": [
    { "function": "sqrt", "line": 4, "column": 3, "span": [70, 82], "value": 2.0,
      "params": [ { "name": "x", "value": 4.0 } ] }
  ]
}
```

- `EXPR` is one of
  - `{ "lit": true | 1 | "text" }` — a literal;
  - `{ "var": "x" }` — a parameter, or `result` in an `ensures` clause;
  - `{ "un": "not" | "neg", "operand": EXPR }` — a unary operator;
  - `{ "op": "and" | "or" | "==" | "!=" | "<" | "<=" | ">" | ">=" | "~=" | "+" | "-" | "*" | "/" | "%",
      "left": EXPR, "right": EXPR }` — a binary operator;
  - `{ "opaque": "is_valid(x)" }` — text the checker does not model.
- An argument with no `"value"` is a value the site does not know; a parameter left out of
  `"args"` is unknown too.
- `"span"` is a `[start, end]` byte pair. The fixtures have no source file behind them, so the
  span is only a position in the notional source the fixture describes; nothing checks it against
  a file.
- `"line"` and `"column"` are 1-based, as everywhere in the compiler.

## Names

- `NN-<what>.json` — a program the checker must report nothing about;
- `fail-<what>.json` — a program that must report E5021 (a violated contract);
- `warn-<what>.json` — a program that must report a warning only (W1046 undischarged, W1029
  trivially true).
