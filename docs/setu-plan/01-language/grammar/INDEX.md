# Grammar: EBNF and the rules that keep it single-source

**Folder:** `01-language/grammar` | **Documents:** 19

| Document | Title | Summary |
|---|---|---|
| [Lexical grammar](lexical.md) | Lexical grammar | Whitespace is not significant; newlines end a statement unless the line ends inside brackets or after an operator. |
| [Type grammar](types.md) | Type grammar | Postfix ? binds tighter than /, so A? / B is (A?) / B. |
| [Expression grammar](expressions.md) | Expression grammar | The pipe operator is left-associative with the lowest precedence above assignment. |
| [Statement grammar](statements.md) | Statement grammar | A block's value is its last expression; a trailing semicolon discards the value. |
| [Declaration grammar](declarations.md) | Declaration grammar | Declarations are allowed only at module level; a nested fn is a closure and needs the fn keyword with no name. |
| [Pattern grammar](patterns.md) | Pattern grammar | Patterns are tried in order; an unreachable pattern is a warning, a non-exhaustive match is an error. |
| [Generic grammar](generics.md) | Generic grammar | Bounds are traits separated by +; a bound that is not a trait is a name-resolution error. |
| [Effect grammar](effects.md) | Effect grammar | An effect set is a comma-separated list; an unknown effect name is reported at the declaration. |
| [Agent grammar](agents.md) | Agent grammar | An agent body may contain tools, budget, fn and task items only; any other item is a syntax error. |
| [Macro grammar](macros.md) | Macro grammar | Macro parameters are untyped syntax; the macro body must be a single expression. |
| [Literal grammar](literals.md) | Literal grammar | A leading minus is a unary operator, not part of the literal. |
| [Operator table](operators.md) | Operator table | The precedence table is generated into the parser and the formatter from one source file so they cannot drift. |
| [Attribute grammar](attributes.md) | Attribute grammar | An attribute applies to the declaration that follows it; an attribute at the end of a block is an error. |
| [Comment and doc-comment grammar](comments.md) | Comment and doc-comment grammar | A doc comment attaches to the next declaration; a plain comment is discarded by the formatter only if --strip-comments is set. |
| [Package manifest grammar](packages.md) | Package manifest grammar | setu.toml is TOML-subset; an unknown key is an error so a typo cannot silently disable a setting. |
| [Concurrency grammar](concurrency.md) | Concurrency grammar | Every select arm has the same value type; the checker rejects a mixed set. |
| [Error-handling grammar](error-handling.md) | Error-handling grammar | Catch clauses are tried top to bottom; the last clause must be a catch-all type if any error is unhandled. |
| [Grammar ambiguities and how they are resolved](ambiguities.md) | Grammar ambiguities and how they are resolved | Setu has no angle-bracket generics (they use brackets) precisely to remove the classic C++/Java ambiguity. |
| [Grammar change process](grammar-change.md) | Grammar change process | A grammar change requires an ADR and a formatter round-trip test; no grammar change ships without both. |

---

[Back to the master index](../../INDEX.md)
