# Browser and WebAssembly

## What the job needs

- a binary the browser can instantiate: imports, exports, linear memory
- a way to call the DOM (through JavaScript)
- small code size and fast start

## How the mainstream stacks do it

- **WebAssembly** compiled from Rust, C/C++, Go or AssemblyScript; the JavaScript shell owns the
  DOM and passes typed arrays across the boundary.
- The **JavaScript** engine runs everything else in the page.

## Where Setu stands

- Setu has a **WebAssembly target** — toolchain-checked, **5 of 12 probe features emit** (literals,
  closures, loops, enums, match, Option/Result and generics report E8942/E8945/E8947/E8949/E8941).
- It emits the WebAssembly **text** format (`.wat`); the backends workflow assembles one fixture
  with `wat2wasm`. Node 20 cannot execute WebAssembly text by itself, so the conformance corpus
  does not run it.
- There is no DOM binding and no JS interop.

## What it would take

- a binary encoder, or a `wat2wasm` step in the build
- the remaining constructs (closures, loops, enums, match, Option/Result, generics)
- an import/export declaration for the host functions

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
