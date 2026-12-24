# Declaration grammar

**Doc ID:** GRAM-005 | **Type:** grammar | **Owner:** grammar-editor

> Declarations are allowed only at module level; a nested fn is a closure and needs the fn keyword with no name.

| At a glance | |
|---|---|
| Owner agent | [grammar-editor](../../05-agents/grammar-editor.md) |
| Grammar file | `grammar/setu.ebnf` |
| Generated from it | parser tables, formatter, syntax highlighting |

## Grammar

```ebnf
decl  = moduleDecl | importDecl | fnDecl | structDecl | enumDecl
      | traitDecl | implDecl | typeAlias | constDecl | agentDecl | macroDecl
fnDecl = ['pub'] ['async'] 'fn' ident [generic] '(' params ')' ['->' type] [effects] block
```

## Notes

Declarations are allowed only at module level; a nested fn is a closure and needs the fn keyword with no name.

## Rules

- The grammar file is the single source: parser tables and the formatter are generated from it.
- A change to this file needs an ADR and a formatter round-trip test.
- Both branches of a `when target` block are parsed with this grammar.

---

## Related

- [Folder index](INDEX.md)
- Previous: [Statement grammar](statements.md)
- Next: [Pattern grammar](patterns.md)
