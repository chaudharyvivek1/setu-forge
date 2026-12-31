# AI and agents

## What the job needs

- a way to call a model with a typed prompt and response
- tools with typed inputs and outputs, and a permission policy
- budgets: tokens, time, tool calls
- traces: what was called, with what cost
- context packing: only the useful context in the window

## How the mainstream stacks do it

- Python (the SDKs, LangChain, LlamaIndex), TypeScript (the Vercel AI SDK, LangChain.js),
  Go and Rust clients; the tool loop is written by hand or by a framework.

## Where Setu stands

- The language has an **agent block** (`agent Writer { task … }`), `task` declarations and
  `effect` clauses; the checker validates agent blocks (E90xx family) and lowers tasks.
- The runtime pieces exist as **library-only** modules: trace, scheduler, handoff queue, context
  pack, mistake budget, policy (see the [AI and agents page](../agents.html)).
- None of them is reachable from `setuc`; there is no model client, no network access, no tool
  execution.

## What it would take

- a `std.net` module and a model client behind an explicit effect
- a tool registry the runtime enforces (not only the checker)
- a budget and trace that the CLI exposes

## See also

- [Compare](../compare-index.html) · [Capabilities](../capabilities.html) ·
  [Backend feature matrix](../backends-feature-matrix.html)
