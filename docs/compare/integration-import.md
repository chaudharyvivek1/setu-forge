# Importing modules

## The syntax

```setu
import "math" as m
print(m.double(21))
```

An import names a module by path and binds it to an alias. `m.double` is a qualified call to an
item the module exports (`pub fn`). The import resolver is `src/frontend/import-resolver.ts`.

## The diagnostics

- **E3005** — unknown module (the path resolves to no module file)
- **E3006** — unknown import item (the module does not export that name)
- **E3004** — a private item imported

## What works today

`import "path" as name` works end to end on the **JavaScript target** (one file per module) —
that is the reference case. The same program on other targets depends on the target's own module
story.
