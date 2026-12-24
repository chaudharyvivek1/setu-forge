# Statement grammar

**Doc ID:** GRAM-004 | **Type:** grammar | **Owner:** grammar-editor

> A block's value is its last expression; a trailing semicolon discards the value.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
stmt  = letStmt | exprStmt | ifStmt | forStmt | whileStmt | returnStmt
      | tryStmt | throwStmt | deferStmt | guardStmt | block
block = '{' { stmt } [expr] '}'
```

## Notes

A block's value is its last expression; a trailing semicolon discards the value.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Expression grammar](expressions.md)
- Next: [Declaration grammar](declarations.md)
