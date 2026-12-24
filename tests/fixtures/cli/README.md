# CLI fixtures (WP-047)

The source files `tests/cli-commands.test.ts` drives the `setuc` command surface over.

| File | What it is | `setuc check` |
|---|---|---|
| `good.setu` | A module the whole front end accepts and the JS backend runs: a module declaration, a struct, an enum, a const, two functions and two `print` calls. It prints `5` and `84`. The Python backend cannot emit the struct and the enum yet (E8971). | exit 0, 0 diagnostics |
| `bad.setu` | A function that returns a string from a function declared `-> int`. The type checker reports E4003. | exit 1, E4003 |
| `syntax-error.setu` | A function body with no closing brace. The parser reports E2004. | exit 1, E2004 |
| `functions.setu` | Functions and a constant only, so the js, py and ts backends can all emit it. It prints `20`. | exit 0, 0 diagnostics |
