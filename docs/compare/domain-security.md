# Security

## What the job needs

- memory safety: no buffer overflows, no use-after-free
- injection resistance: SQL, shell, HTML, template
- a capability model: what the program may touch (files, network, clock, random)
- a supply chain: signed packages, reproducible builds
- a threat model and a disclosure process

## How the mainstream stacks do it

- Memory-safe languages (Java, C#, Go, Rust, Python, JavaScript, Swift, Kotlin, Dart) remove the
  first class at compile or run time; C and C++ leave it to the programmer.
- Capability models are rare: WebAssembly's sandbox and WASI, the browser's origin model.
- Every ecosystem has an advisory database (npm, PyPI, crates.io, Maven, NuGet).

## Where Setu stands

- Setu is memory-safe by construction on every managed target and checks **effects** at compile
  time: a function that prints declares `effect[io]` — a call from a pure function is E5002.
- The checker also covers exhaustiveness, ownership, concurrency (lock order, send rules) and
  trait impl signatures; 288 diagnostic codes exist.
- What is **not** there: a package manager, a signing or provenance story, a sandbox, an FFI
  boundary, a published threat model.
- The repository's `SECURITY.md` is the disclosure path.

## What it would take

- an FFI boundary with an explicit `unsafe`-style marker
- package signing and a lockfile
- a written threat model, and tests for the injection classes per target (SQL and shell output
  are the first)

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
