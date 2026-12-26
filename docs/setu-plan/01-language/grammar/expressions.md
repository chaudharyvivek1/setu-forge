# Expression grammar

**Doc ID:** GRAM-003 | **Type:** grammar | **Owner:** grammar-editor

> The pipe operator is left-associative with the lowest precedence above assignment.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
expr  = literal | ident | call | binary | unary | ifExpr | matchExpr | lambda | pipe
      | member | index | tryExpr | assign
call  = expr '(' [arg {',' arg}] ')'
arg   = [ident ':'] expr
pipe  = expr '|>' expr
member = expr '.' ident
index  = expr '[' expr ']'
tryExpr = expr '?'
assign = expr ( '=' | '+=' | '-=' ) expr
```

## Notes

The pipe operator is left-associative with the lowest precedence above assignment.

Corrected 2026-12-26: this page listed `call` and `pipe` and no other expression production. The parser also reads member access, index, the postfix `?` and assignment, each a CST node of that name; the three postfix forms bind tighter than every binary operator and chain left to right with a call, so `read(p)?.len` is `(read(p)?).len`, and assignment is the loosest level, right-associative (`src/frontend/parser.ts`, `parsePostfix` / `parseAssignment`). A `?` after a type is `typeOptional` (GRAM-002), a different production.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Type grammar](types.md)
- Next: [Statement grammar](statements.md)
