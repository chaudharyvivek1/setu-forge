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
call  = expr '(' [arg {',' arg}] ')'
arg   = [ident ':'] expr
pipe  = expr '|>' expr
```

## Notes

The pipe operator is left-associative with the lowest precedence above assignment.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Type grammar](types.md)
- Next: [Statement grammar](statements.md)
