# Comment and doc-comment grammar

**Doc ID:** GRAM-014 | **Type:** grammar | **Owner:** grammar-editor

> A doc comment attaches to the next declaration; a plain comment is discarded by the formatter only if --strip-comments is set.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
lineComment = '//' text
docComment  = '///' text
blockComment = '/*' text '*/'
```

## Notes

A doc comment attaches to the next declaration; a plain comment is discarded by the formatter only if --strip-comments is set.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Attribute grammar](attributes.md)
- Next: [Package manifest grammar](packages.md)
