# Frontend

## What the job needs

- a DOM: elements, events, rendering, state
- a build: bundling, module resolution, assets, minification
- routing, forms, accessibility, i18n
- a test story for the UI

## How the mainstream stacks do it

- **JavaScript / TypeScript** with React, Vue, Svelte or Angular; Vite or esbuild to bundle.
- **WebAssembly** for the compute-heavy parts (image, audio, game loops) beside a JavaScript shell.
- **Kotlin/Java** through the JVM toolchains for Android; **Swift** for iOS; **Dart** through Flutter
  for one codebase on mobile, web and desktop.

## Where Setu stands

- Setu has a **JavaScript target** (runtime-verified): a Setu module emits an ES module. There is
  no DOM binding, no framework, no bundler and no component model in the language or the compiler.
- `setuc build file.setu --target js --out app.js` gives you a module you can import from a
  JavaScript page — the JavaScript side owns the DOM.
- A Setu program cannot call a JavaScript library today: there is no FFI and no `extern` boundary.
- The [playground](../playground.html) runs the compiler in the browser for the JavaScript target:
  that is the one frontend-shaped thing the project ships.

## What it would take

- a declared FFI boundary (`extern` / imports) so Setu can call the DOM and a framework
- a JavaScript module interop story (what a Setu module exports and what it imports)
- the standard library the UI code needs (strings, collections, async)
- a build step for assets and bundling

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
