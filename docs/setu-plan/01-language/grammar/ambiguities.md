# Grammar ambiguities and how they are resolved

**Doc ID:** GRAM-018 | **Type:** grammar | **Owner:** grammar-editor

> Setu has no angle-bracket generics (they use brackets) precisely to remove the classic C++/Java ambiguity.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
a < b > c        // parsed as (a < b) > c, not a generic
{ x }             // block, not a map literal
f(x) { y }        // call then block, not two statements
```

## Notes

Setu has no angle-bracket generics (they use brackets) precisely to remove the classic C++/Java ambiguity.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Error-handling grammar](error-handling.md)
- Next: [Grammar change process](grammar-change.md)
