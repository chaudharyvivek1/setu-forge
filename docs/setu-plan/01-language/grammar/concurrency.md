# Concurrency grammar

**Doc ID:** GRAM-016 | **Type:** grammar | **Owner:** grammar-editor

> Every select arm has the same value type; the checker rejects a mixed set.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
spawnExpr = 'spawn' block
selectExpr = 'select' '{' { arm } '}'
arm = pat 'from' expr '=>' expr | 'after' duration '=>' expr | 'default' '=>' expr
```

## Notes

Every select arm has the same value type; the checker rejects a mixed set.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Package manifest grammar](packages.md)
- Next: [Error-handling grammar](error-handling.md)
