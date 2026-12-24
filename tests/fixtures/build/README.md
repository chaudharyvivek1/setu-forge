# Build driver fixtures (WP-046)

The source files `tests/build/driver.test.ts` builds through `src/build/driver.ts`. Every module
here is read relative to this directory, so the module paths the driver reports are the file
names below (`hello.setu`, `nested/helper.setu`).

| File | What it is | Build result |
|---|---|---|
| `hello.setu` | A constant and two functions (`add`, `scaled`) plus one `print`. Every target backend emits it. | emitted for `js`, `py` and `ts` |
| `second.setu` | A second module of the same build (`twice` and one `print`). Every target backend emits it. | emitted for `js`, `py` and `ts` |
| `nested/helper.setu` | A module in a subdirectory (`square` and one `print`), for the nested output path `build/<target>/nested/helper.<ext>`. | emitted for `js`, `py` and `ts` |
| `broken.setu` | A function body with no closing brace. The parser reports E2004. | blocked: no file on any target |
| `type-error.setu` | A function that returns a string from a function declared `-> int`. The type checker reports E4003. | emitted for `js`, `py` and `ts`, with the error reported and counted |

The expected output paths are `build/js/hello.js`, `build/py/hello.py`, `build/ts/hello.ts` and
so on: `build/<target>/<module path with the target's extension>`.
