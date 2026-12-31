# Calling Setu from another language

## Today

The only interface is the command line: `setuc check`, `build`, `run`, `sir`, `explain`, `fmt`,
`duplicates`, `ledger`, `targets`, `conformance`.

- `setuc check --format json|sarif` — machine-readable diagnostics for an editor or a CI job.
- `setuc explain file.setu` — a compact JSON description of the module: its items and their types.
- `setuc build --target <id>` — the target source, which any program in that language can use.

## What is not there

- no library API (`import { check } from "setuc"` is not a published API)
- no LSP command (`src/lsp/server.ts` is a library with no CLI entry)
- no daemon, no watcher
