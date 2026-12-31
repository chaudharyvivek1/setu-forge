# Build an application, a library, a framework

**Owner:** [Vivek Chaudhary](../../ops/owner.json)

Setu compiles a module to a target. How you lay a project out, and what you ship, decides whether
it is an application, a library or a framework.

## An application

An application is a program with an entry file — the file you run.

```setu
// app.setu
fn main() -> unit effect[io] {
  print("hello from the app")
}

main()
```

```bash
setuc check app.setu
setuc run app.setu                  # runs the JavaScript target with node
setuc build app.setu --target py --out app.py
python3 app.py
```

A program is a module plus the modules it imports. `import "lib/util" as u` reads
`lib/util.setu` beside the importing file; the JavaScript target emits one file per module
(`app.mjs` and `lib/util.mjs`), so `setuc build app.setu --target js --out out/app.mjs` writes
both and `node out/app.mjs` runs it.

What an application has that a snippet does not:

- an **entry file** — one file that calls into the rest;
- **modules** — `pub fn` for what is exported, plain `fn` for what stays private (E3004 if
  another module imports a private item);
- a **check in CI** — `setuc check` on the entry file checks the whole program;
- a **target** — build for the one you deploy to.

## A library

A library is a module with `pub` items and no entry file.

```setu
// lib/math.setu
module math

pub fn double(x: int) -> int {
  return x * 2
}

pub fn triple(x: int) -> int {
  return x * 3
}
```

A program uses it with `import "lib/math" as m` and calls `m.double(21)`. The rules:

- an item is module-private unless it is marked `pub` (E3004 is "private item imported");
- an import binds a module name, and the items it uses are the members you call (`m.double`);
- `import "math" as m` resolves `math.setu` beside the importing file, and `"lib/math"` resolves
  `lib/math.setu`.

What a library ships: the `.setu` sources (or the emitted target files) and its own tests. Test
a library the way the compiler's own suites do: a small program that calls each public function
and checks what it prints.

## A framework

A framework is a library that calls your code: it fixes the shape of a program and you fill it
in. In Setu that shape is a `task` or an `agent` block — the compiler knows their structure.

```setu
agent Writer {
  task summarise(text: string) -> string {
    return "summary: " + text
  }

  fn write(topic: string) -> string {
    return "a paragraph about " + topic
  }
}
```

Both emit on the JavaScript target: a method becomes a function on the struct's prototype and an
agent block becomes a module-level descriptor. A framework built on them has:

- **the contract** — the signatures of the functions a user implements;
- **the driver** — a function that calls into the contract;
- **the checks** — a `trait` for the contract and an `impl` for each implementation, checked by
  `setuc check` (E3011 a method the trait requires is missing, E3012 a method the trait does not
  declare).

## Scaling a program

- **keep modules small** — one concern per file, imported by name;
- **keep the checks on** — `setuc check` on the entry file checks every module it imports;
- **use effects** — declare what a function does; a missing effect is E5002 at compile time;
- **use the IR when you need to see the program** — `setuc sir file.setu --passes const-fold,cse,dce`
  prints the SIR after the passes;
- **measure before you optimise** — `setuc explain file.setu` is the module summary: what a model
  or a reader needs to know about a module without reading it.

## Next

- [Learn Setu](../learn.md)
- [The repository layout](structure.md)
- [Convert code](convert-code.md)
- [the backend matrix](../backends/feature-matrix.md)
