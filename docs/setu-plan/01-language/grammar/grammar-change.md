# Grammar change process

**Doc ID:** GRAM-019 | **Type:** grammar | **Owner:** grammar-editor

> A grammar change requires an ADR and a formatter round-trip test; no grammar change ships without both.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
1. proposal in 07-engineering/adr
2. grammar file update + parser test
3. formatter round-trip test
4. migration note in the release notes
```

## Notes

A grammar change requires an ADR and a formatter round-trip test; no grammar change ships without both.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Grammar ambiguities and how they are resolved](ambiguities.md)
