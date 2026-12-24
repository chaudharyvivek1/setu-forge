# Lexical grammar

**Doc ID:** GRAM-001 | **Type:** grammar | **Owner:** grammar-editor

> Whitespace is not significant; newlines end a statement unless the line ends inside brackets or after an operator.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
ident   = (letter | '_') { letter | digit | '_' }
int     = digit { digit | '_' } | '0x' hex+ | '0b' bin+ | '0o' oct+
string  = '"' { char | escape | '{' expr '}' } '"'
comment = '//' ... newline | '/*' ... '*/'
```

## Notes

Whitespace is not significant; newlines end a statement unless the line ends inside brackets or after an operator.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Next: [Type grammar](types.md)
