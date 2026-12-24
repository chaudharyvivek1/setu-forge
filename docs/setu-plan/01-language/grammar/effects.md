# Effect grammar

**Doc ID:** GRAM-008 | **Type:** grammar | **Owner:** grammar-editor

> An effect set is a comma-separated list; an unknown effect name is reported at the declaration.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
effects = 'effect' '[' effectName { ',' effectName } ']'
effectDecl = 'effect' ident '{' { fnSig } '}'
handle = 'handle' effectName 'with' expr block
```

## Notes

An effect set is a comma-separated list; an unknown effect name is reported at the declaration.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Generic grammar](generics.md)
- Next: [Agent grammar](agents.md)
