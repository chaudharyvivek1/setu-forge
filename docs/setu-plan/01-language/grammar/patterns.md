# Pattern grammar

**Doc ID:** GRAM-006 | **Type:** grammar | **Owner:** grammar-editor

> Patterns are tried in order; an unreachable pattern is a warning, a non-exhaustive match is an error.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
pat   = '_' | ident | literal | enumPat | structPat | tuplePat | listPat
      | pat '|' pat | ident '@' pat | pat 'if' expr
```

## Notes

Patterns are tried in order; an unreachable pattern is a warning, a non-exhaustive match is an error.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Declaration grammar](declarations.md)
- Next: [Generic grammar](generics.md)
