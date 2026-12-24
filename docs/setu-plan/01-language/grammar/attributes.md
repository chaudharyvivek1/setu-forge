# Attribute grammar

**Doc ID:** GRAM-013 | **Type:** grammar | **Owner:** grammar-editor

> An attribute applies to the declaration that follows it; an attribute at the end of a block is an error.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
attribute = '@' ident [ '(' attrArgs ')' ]
```

## Notes

An attribute applies to the declaration that follows it; an attribute at the end of a block is an error.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Operator table](operators.md)
- Next: [Comment and doc-comment grammar](comments.md)
