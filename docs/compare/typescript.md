# TypeScript

## What it is

JavaScript with a static type system (Microsoft, 2012). The types are checked before running and
then **erased**: the emitted program is plain JavaScript.

## How it runs

`tsc` type-checks the source and emits JavaScript; the JavaScript engine (browser or node) runs
it. There is no TypeScript runtime. Recent node versions can strip types on the fly, but a
project still ships JavaScript.

## Security model

The same memory model as JavaScript: memory-safe, garbage-collected. TypeScript adds:

- a compile-time check of types, **only where the types are honest** — `any` and `as` casts
  switch the check off;
- nothing at run time — data from the network, JSON or `JSON.parse` is typed by assertion, not
  by a check.

The classic JavaScript weaknesses (injection, prototype pollution, npm supply chain) are
unchanged.

## Ecosystem

- **Frontend**: React, Angular, Vue, Svelte with TypeScript; Vite, esbuild.
- **Backend**: Node with Express, Fastify, NestJS; Deno and Bun run TypeScript directly.
- **Databases**: typed ORMs (Prisma, Drizzle), typed clients.
- **Deployment**: the JavaScript deployment story — everywhere a browser or node exists.

## Strengths and weaknesses

| Strengths | Weaknesses |
|---|---|
| static types over the JavaScript ecosystem | types are erased: no run-time guarantee |
| the editor experience (completion, go-to-definition) | the `any` escape hatch |
| the same output as JavaScript | a build step; type errors can be a slow tsc run |
| gradual: JavaScript is valid TypeScript | the numeric model is still JavaScript's |

## Setu beside it

**Evidence: compile-only** — the emitted TypeScript is type-checked with `tsc` in CI and is
**never executed** (node 20 cannot run TypeScript). The conformance corpus judges the compile,
not a run.

- Emitter: `src/backend/ts/emit.ts` (1,143 lines) plus a runtime shim.
- Feature matrix: **11 of 12 probe features emit**; `match` reports **E8952**.
- TypeScript is the one target where a generic type parameter is **kept** in the emitted code
  (every other target erases it); an `effect` clause is dropped; `async fn` becomes a native
  async function.
- `setuc build file.setu --target ts --out file.ts` writes the module; type-check it with your
  own `tsc`.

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
setuc check hello.setu
setuc build hello.setu --target ts --out hello.ts
npx tsc --noEmit hello.ts
```

## See also

- [Capabilities](../capabilities.html) · [Backend feature matrix](../backends-feature-matrix.html) ·
  [How setuc compiles to TypeScript](../languages-ts-compiler.html)
