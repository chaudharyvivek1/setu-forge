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
prec 2  - ! + (unary)
prec 3  * / %
prec 4  + -
prec 5  << >> >>>
prec 6  < <= > >=
prec 7  == !=
prec 8  &
prec 9  ^
prec 10 |
prec 11 and
prec 12 or
prec 13 ??
prec 14 |>
prec 15 = += -= (right associative)
```

## Notes

The precedence table is generated into the parser and the formatter from one source file so they cannot drift.

Corrected 2026-12-26: the parser implements the 15-level table above, not the 10-level one this page carried — the shift operators `<<`, `>>`, `>>>` bind tighter than the relational operators, the relational operators tighter than equality, `&`, `^` and `|` sit between equality and `and`, unary `+` is accepted, and `??` binds tighter than `|>` (`src/frontend/parser.ts`, `BINARY_LEVELS` and `parsePipe`).

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Literal grammar](literals.md)
- Next: [Attribute grammar](attributes.md)
