# LSP code-action fixtures (WP-066)

The source files `tests/lsp/code-actions.test.ts` opens through the LSP server for the
`textDocument/codeAction` request.

| File | What it is | Diagnostics | The action it offers |
|---|---|---|---|
| `unclosed-block.setu` | A function body with no closing brace. | E2004 | An edit: insert `}` at the end of the file. |
| `unterminated-string.setu` | A module-level binding whose string literal has no closing quote. | E1001 | An edit: insert the quote the literal opened with at the end of the literal. |

A fix that is not mechanically derivable is covered by `../error.setu` (E4003, a type error):
its action carries the help command instead of an edit.

The two files here each carry exactly one diagnostic, so a code action request over the whole
document answers with exactly one action.
