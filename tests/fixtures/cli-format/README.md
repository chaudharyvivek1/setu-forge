# Formatter CLI fixtures (WP-048)

The source files `tests/cli-format.test.ts` drives `setuc fmt` over.

| File | What it is | `setuc fmt --check` |
|---|---|---|
| `unformatted.setu` | A module laid out by hand: runs of spaces, no spaces around `=`, a struct and an enum whose fields are flush left, a block on one line and padded call arguments. | exit 1, a diff and `not formatted` |
| `formatted.setu` | The canonical layout of `unformatted.setu`: exactly what `setuc fmt` prints for it, and what `--write` puts on disk. Formatting it again changes nothing. | exit 0, `ok (formatted)` |
| `syntax-error.setu` | A function body with no closing brace, which the parser reports as E2004. | exit 1, the syntax diagnostic; the file is left alone |

`formatted.setu` is produced from `unformatted.setu` by `format()` of
`src/frontend/formatter.ts`; regenerate it with that function if the formatter's layout changes.
