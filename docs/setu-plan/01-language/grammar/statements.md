# Statement grammar

**Doc ID:** GRAM-004 | **Type:** grammar | **Owner:** grammar-editor

> A block's value is its last expression; a trailing semicolon discards the value.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
stmt  = letStmt | exprStmt | ifStmt | forStmt | whileStmt | returnStmt
      | tryStmt | throwStmt | deferStmt | guardStmt | block
      | breakStmt | continueStmt
block = '{' { stmt } [expr] '}'
breakStmt = 'break' [ label ]
continueStmt = 'continue' [ label ]
label = ident
forStmt = [ label ':' ] 'for' pat 'in' expr block
whileStmt = [ label ':' ] 'while' expr block
```

## Notes

A block's value is its last expression; a trailing semicolon discards the value.

Corrected 2026-12-26: this page had no `break` / `continue` production and no loop label. The parser reads both as statements — not expressions — and accepts a label on a `for` or a `while` loop and on nothing else: `outer: for i in xs { break outer }`, `outer: while true { continue outer }`. The label is the loop's own `ident` and `:` leaves (`src/frontend/parser.ts`, `parseBreakStmt` / `parseContinueStmt` / `parseLoopLabel`).

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Expression grammar](expressions.md)
- Next: [Declaration grammar](declarations.md)
