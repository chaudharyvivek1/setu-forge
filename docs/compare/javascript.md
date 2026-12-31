# JavaScript

## What it is

The language of the browser (ECMAScript, standardised since 1997) and, since Node.js, a
server-side language too. Dynamically typed, prototype-based, single-threaded with an event loop.

## How it runs

Engines (V8, SpiderMonkey, JavaScriptCore) parse and just-in-time compile it; the garbage
collector owns memory. Concurrency is the event loop plus promises and `async`/`await`; real
parallelism needs workers. A program is a script or a module (ESM).

## Security model

Memory-safe by construction (no pointers, no manual allocation). The classic weaknesses are
elsewhere:

- **injection** — `innerHTML`, `eval`, `new Function`, template building for HTML or SQL;
- **prototype pollution** — writing to `Object.prototype` through a parsed object;
- **supply chain** — npm is large and any dependency can run a script at install time;
- **the type system is not there** — most type errors are found at run time (TypeScript adds a
  check before running).

## Ecosystem

- **Frontend**: React, Vue, Svelte, Angular; bundlers (Vite, esbuild, webpack).
- **Backend and API**: Node with Express, Fastify, Nest; the same language in the browser.
- **Databases**: clients for every database; ORMs (Prisma, Drizzle); no built-in query layer.
- **Deployment**: runs anywhere a browser or Node exists; serverless is the default shape.

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| runs everywhere; the browser is the runtime | dynamic typing: errors surface at run time |
| one language front to back | numeric model: one `number` type (IEEE 754), `0.1 + 0.2 !== 0.3` |
| the largest package registry | no built-in concurrency beyond the event loop |
| instant startup, no build step needed | no memory-layout or low-level control |

## Setu beside it

**Setu's JavaScript target is the reference target.** Evidence: **runtime-verified** — the
200-case conformance corpus is compiled and run under node in CI.

- Emitter: `src/backend/js/emit.ts` (1,778 lines); runtime shim in `src/backend/js/runtime.ts`.
- The feature matrix shows **12 of 12 probe features emit**: literals, functions, closures,
  if/else, loops, structs, enums, match, Option/Result, generics, effects, async.
- What emission does to the rest: a generic type parameter is **erased**; an `effect` clause is
  **dropped**; an `async fn` is emitted as a native async function.
- Multi-file: `import "math" as m` emits one JavaScript file per module on this target.
- `setuc run file.setu` builds JavaScript and runs it under node.

What Setu does not give you here: a standard library, a package manager, or a way to call a
JavaScript package from Setu. Setu emits JavaScript; the JavaScript ecosystem runs it.

## A probe

```setu
module hello

fn total(xs: list[int]) -> int {
  let mut acc = 0
  for x in xs {
    acc += x
  }
  return acc
}

print(total([1, 2, 3, 4]))
```

```sh
setuc check hello.setu     # ok (0 diagnostics)
setuc run hello.setu       # 10
setuc build hello.setu --target js
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) ·
  [How setuc compiles to JavaScript](../languages-js-compiler.html)
