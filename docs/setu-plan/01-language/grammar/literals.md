# Literal grammar

**Doc ID:** GRAM-011 | **Type:** grammar | **Owner:** grammar-editor

> A leading minus is a unary operator, not part of the literal.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
literal = int | float | string | bool | 'none' | list | map | set | tuple | range
```

## Notes

A leading minus is a unary operator, not part of the literal.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Macro grammar](macros.md)
- Next: [Operator table](operators.md)
