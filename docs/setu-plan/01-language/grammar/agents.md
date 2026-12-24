# Agent grammar

**Doc ID:** GRAM-009 | **Type:** grammar | **Owner:** grammar-editor

> An agent body may contain tools, budget, fn and task items only; any other item is a syntax error.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
agentDecl = 'agent' ident '{' { agentItem } '}'
agentItem = 'tools' ':' list | 'budget' ':' record | fnDecl | taskDecl
taskDecl = 'task' ident '(' params ')' '->' type block
```

## Notes

An agent body may contain tools, budget, fn and task items only; any other item is a syntax error.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Effect grammar](effects.md)
- Next: [Macro grammar](macros.md)
