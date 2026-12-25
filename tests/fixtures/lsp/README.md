# LSP fixtures (WP-064)

The source files `tests/lsp/server.test.ts` opens through the LSP server.

| File | What it is | Diagnostics |
|---|---|---|
| `hover.setu` | A module with one function `add` and a `print(add(1, 2))` call. Hovering `add` gives its signature and type. | none |
| `error.setu` | A function that returns a string from a function declared `-> int`. | E4003 |
| `syntax-error.setu` | A function body with no closing brace. | E2004 |
