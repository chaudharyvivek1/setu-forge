# Setu beside other languages

Setu is an experimental language with **17 emitters and four evidence levels**. This section
puts it beside the languages, frameworks and platforms people already use — honestly: what each
language is good at, what it is not, and where Setu stands today.

Read the method first; then a language; then the domain pages.

## The method

Every page follows the same seven sections:

1. **What it is** — one paragraph.
2. **How it runs** — compiled, interpreted or a VM; the memory and concurrency model.
3. **Security model** — memory safety and the classic vulnerability classes.
4. **Ecosystem** — web frontend, backend and API, databases, deployment, testing.
5. **Strengths and weaknesses** — the honest list.
6. **Setu beside it** — what `setuc` emits for that target today, at what evidence level, and what
   Setu has no answer for yet.
7. **A probe** — a small Setu program that checks clean, and the command that runs it.

## What "Setu can do X" means here

A Setu claim is true only at the evidence level the compiler can prove:

| Level | Meaning | Targets |
|---|---|---|
| runtime-verified | the conformance corpus is compiled and run on the target in CI | js, py |
| compile-only | the emitted code is compiled and judged, never executed | ts |
| toolchain-checked | one probe fixture is compiled and run when the toolchain is on PATH | java, go, rust, cs, cpp, swift, lua, wasm, sql, php, ruby |
| structural-only | the emitted text is inspected; no toolchain runs it | kotlin, dart, zig |

The same four levels are what `setuc targets` prints and what the
[capabilities page](../capabilities.html) shows.

## What Setu is not yet

Say it on every page, because it is true on every page:

- **No standard library modules.** `std.math` is a prelude of ten functions and `.len()` exists on
  lists and strings; the `std.*` modules of the plan are not implemented.
- **No package manager, no FFI, no debugger, no test command.**
- **No web framework, no database client, no HTTP server** — Setu emits code for a target; the
  target's ecosystem is what runs it.
- **Effects, generics and async are erased or dropped in emission** — see the
  [feature matrix](../backends-feature-matrix.html) for the cell per target.

## Languages

| Language | How it runs | Setu target | Evidence |
|---|---|---|---|
| [Bash](bash.html) | see the page | — | none |
| [C](c.html) | see the page | — | none |
| [Clojure](clojure.html) | see the page | — | none |
| [C++](cpp.html) | compiled to native | `cpp` | toolchain-checked |
| [C#](csharp.html) | CIL on the .NET runtime | `cs` | toolchain-checked |
| [Dart](dart.html) | VM / AOT (Flutter) | `dart` | structural-only |
| [Elixir](elixir.html) | see the page | — | none |
| [Erlang](erlang.html) | see the page | — | none |
| [Fortran](fortran.html) | see the page | — | none |
| [Go](go.html) | compiled to a native binary | `go` | toolchain-checked |
| [Haskell](haskell.html) | see the page | — | none |
| [Java](java.html) | JVM bytecode, JIT | `java` | toolchain-checked |
| [Javascript](javascript.html) | JIT in the browser or node | `js` | runtime-verified |
| [Julia](julia.html) | see the page | — | none |
| [Kotlin](kotlin.html) | JVM bytecode, JS, native | `kotlin` | structural-only |
| [Lua](lua.html) | interpreted VM / LuaJIT | `lua` | toolchain-checked |
| [Nim](nim.html) | see the page | — | none |
| [Ocaml](ocaml.html) | see the page | — | none |
| [Perl](perl.html) | see the page | — | none |
| [PHP](php.html) | interpreted (Zend) | `php` | toolchain-checked |
| [Powershell](powershell.html) | see the page | — | none |
| [Python](python.html) | interpreter, CPython bytecode | `py` | runtime-verified |
| [R](r.html) | see the page | — | none |
| [Ruby](ruby.html) | interpreted (MRI, YJIT) | `ruby` | toolchain-checked |
| [Rust](rust.html) | compiled to native, LLVM | `rust` | toolchain-checked |
| [Scala](scala.html) | see the page | — | none |
| [Solidity](solidity.html) | see the page | — | none |
| [SQL](sql.html) | declarative, database engine | `sql` | toolchain-checked |
| [Swift](swift.html) | compiled to native, LLVM | `swift` | toolchain-checked |
| [Typescript](typescript.html) | compiled to JavaScript, type-checked | `ts` | compile-only |
| [WebAssembly](wasm.html) | binary format, host engine | `wasm` | toolchain-checked |
| [Zig](zig.html) | compiled to native | `zig` | structural-only |

## Domains

How the mainstream stacks do the job, and where Setu stands:

| Domain | Page |
|---|---|
| Frontend | [domain-frontend.html](domain-frontend.html) |
| Backend and APIs | [domain-backend-apis.html](domain-backend-apis.html) |
| Databases | [domain-databases.html](domain-databases.html) |
| Deployment | [domain-deployment.html](domain-deployment.html) |
| Server management | [domain-server-management.html](domain-server-management.html) |
| Data and analytics | [domain-data-analytics.html](domain-data-analytics.html) |
| Security | [domain-security.html](domain-security.html) |
| Systems and embedded | [domain-systems-embedded.html](domain-systems-embedded.html) |
| Browser and WebAssembly | [domain-browser-wasm.html](domain-browser-wasm.html) |
| AI and agents | [domain-ai-agents.html](domain-ai-agents.html) |

## Compiler

- [Compiler pipeline](compiler-pipeline.html)
- [Compiler types](compiler-types.html)
- [Compiler effects](compiler-effects.html)
- [Compiler ownership](compiler-ownership.html)
- [Compiler concurrency](compiler-concurrency.html)
- [Compiler contracts](compiler-contracts.html)
- [Compiler sir](compiler-sir.html)
- [Compiler passes](compiler-passes.html)
- [Compiler backends](compiler-backends.html)
- [Compiler choosing a target](compiler-choosing-a-target.html)

## Integration

- [Integration emit](integration-emit.html)
- [Integration import](integration-import.html)
- [Integration ffi](integration-ffi.html)
- [Integration calling setu](integration-calling-setu.html)
- [Integration mixing](integration-mixing.html)

## How this section is kept true

- A Setu claim carries the command that proves it; the probes are in the page.
- A page is regenerated by `node docs/site/build.mjs` and checked by `node tools/check_site.mjs`
  and `bash tools/verify.sh`.
- When a comparison finds that Setu *should* do something and does not, it becomes a bug and a
  fix, not a footnote.
