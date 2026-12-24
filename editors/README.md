# Editor setup (WP-048)

The settings below are the ones `.editorconfig` at the repository root already states, repeated
here for the editors that do not read EditorConfig. They are the defaults the formatter uses
(`DEFAULT_INDENT = 2`, `DEFAULT_WIDTH = 80` in `src/frontend/formatter.ts`), so a file edited with
them is a file `setuc fmt --check` accepts.

| Setting | Value |
|---|---|
| Charset | UTF-8 |
| Line endings | LF |
| Indent | 2 spaces |
| Final newline | yes |
| Trailing whitespace | trimmed (Markdown keeps it) |

## Wiring `setuc fmt` into an editor

Build the compiler once (`npm install && npm run build`), then point the editor at
`dist/src/cli.js`. `setuc fmt <file>` prints the formatted source to stdout, so any editor that
formats a buffer through a command filter works.

VS Code (`settings.json`, using the built-in `shell` formatter command):

```json
{
  "[setu]": {
    "editor.formatOnSave": true,
    "editor.insertSpaces": true,
    "editor.tabSize": 2,
    "editor.defaultFormatter": null,
    "editor.formatOnSaveMode": "file"
  },
  "setu.format.command": "node dist/src/cli.js fmt"
}
```

The `setu` language id and `setu.format.command` key are editor-side conventions: this repository
ships no VS Code extension, so register the `.setu` extension with `files.associations` and, if
format-on-save through a filter is not available, use a pre-commit hook instead:

```bash
node dist/src/cli.js fmt --check path/to/file.setu   # fails the commit when it is not formatted
node dist/src/cli.js fmt --write path/to/file.setu   # formats it
```

## What is not here

- No JSON schema: the language has no configuration file for an editor to validate. The grammar
  the language is defined by is `grammar/setu.ebnf`; a TextMate grammar for syntax highlighting is
  not part of this work package.
- No language server: `setuc fmt` is the command surface; an LSP that reuses `formatTree` is
  future work (the formatter already exposes `formatTree` for that, see `src/frontend/formatter.ts`).
