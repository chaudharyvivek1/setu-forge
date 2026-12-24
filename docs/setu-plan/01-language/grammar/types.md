# Type grammar

**Doc ID:** GRAM-002 | **Type:** grammar | **Owner:** grammar-editor

> Postfix ? binds tighter than |, so A? | B is (A?) | B.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
type   = name [ '[' type { ',' type } ']' ] | type '?' | type '|' type
fnType = 'fn' '(' [type {',' type}] ')' '->' type
union  = type { '|' type }
```

## Notes

Postfix ? binds tighter than |, so A? | B is (A?) | B.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Lexical grammar](lexical.md)
- Next: [Expression grammar](expressions.md)
