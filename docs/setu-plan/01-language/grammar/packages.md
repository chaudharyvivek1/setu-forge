# Package manifest grammar

**Doc ID:** GRAM-015 | **Type:** grammar | **Owner:** grammar-editor

> setu.toml is TOML-subset; an unknown key is an error so a typo cannot silently disable a setting.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
manifest = { key '=' value newline }
key      = ident { '.' ident }
value    = string | int | bool | list | inlineTable
```

## Notes

setu.toml is TOML-subset; an unknown key is an error so a typo cannot silently disable a setting.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Comment and doc-comment grammar](comments.md)
- Next: [Concurrency grammar](concurrency.md)
