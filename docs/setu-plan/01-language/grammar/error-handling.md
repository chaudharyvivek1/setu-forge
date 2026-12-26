# Error-handling grammar

**Doc ID:** GRAM-017 | **Type:** grammar | **Owner:** grammar-editor

> Catch clauses are tried top to bottom; the last clause must be a catch-all type if any error is unhandled.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
tryStmt = 'try' block { catchClause }
catchClause = 'catch' [ '(' ] [ ident ] [ ')' ] block
throwStmt = 'throw' expr
```

## Notes

Catch clauses are tried top to bottom; the last clause must be a catch-all type if any error is unhandled.

Corrected 2026-12-26: this page gave `catchClause` the typed form `catch ident ':' type block`, which the parser rejects (E2012 and E2001). It reads `catch`, `catch e` and `catch (e)` instead (`src/frontend/parser.ts`, `parseTryStmt`).

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Concurrency grammar](concurrency.md)
- Next: [Grammar ambiguities and how they are resolved](ambiguities.md)
