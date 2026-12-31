# Backend and APIs

## What the job needs

- an HTTP server: routing, request parsing, responses, streaming
- JSON serialisation and validation
- authentication and sessions, rate limiting
- a concurrency model that holds under load
- logging, tracing, metrics

## How the mainstream stacks do it

- **Node** (Express, Fastify, Nest) — the same language as the frontend.
- **Python** (Django, FastAPI), **Java** (Spring Boot), **Go** (net/http, Gin), **C#** (ASP.NET),
  **Ruby** (Rails), **PHP** (Laravel), **Rust** (axum, actix-web), **Elixir** (Phoenix).
- **Kotlin** (Ktor), **Swift** (Vapor), **Dart** (shelf), **Scala** (http4s).

## Where Setu stands

- There is no HTTP server, no socket API and no JSON module in Setu today. The standard library is
  the `std.math` prelude and `.len()`.
- Setu emits code for 17 targets; a backend is written in the target's language and framework, not
  in Setu.
- What Setu adds at this layer is the **check**: effects (`effect[io]`), exhaustiveness,
  ownership, concurrency and the type checker run before any target code is emitted.
- `async fn` is emitted as the target's native async function on js, py, ts and cs; other targets
  report a diagnostic (see the [feature matrix](../backends-feature-matrix.html)).

## What it would take

- `std.io`, `std.net`, `std.json` modules with a capability boundary (effects)
- a runtime: the emitted code has no event loop, no server and no scheduler
- an FFI boundary to call an existing framework instead of re-implementing one

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
