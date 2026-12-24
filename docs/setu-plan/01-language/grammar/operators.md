# Operator table

**Doc ID:** GRAM-012 | **Type:** grammar | **Owner:** grammar-editor

> The precedence table is generated into the parser and the formatter from one source file so they cannot drift.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
prec 1  . ? ! (postfix)
prec 2  - ! (unary)
prec 3  * / %
prec 4  + -
prec 5  < <= > >= == !=
prec 6  and
prec 7  or
prec 8  |> |>
prec 9  ??
prec 10 = += -= (right associative)
```

## Notes

The precedence table is generated into the parser and the formatter from one source file so they cannot drift.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Literal grammar](literals.md)
- Next: [Attribute grammar](attributes.md)
