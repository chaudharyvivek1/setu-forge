# Conformance corpus (WP-030)

One case is two files in `cases/` that share an id:

    cases/<id>.setu            the Setu source
    cases/<id>.expected.json   the expectation

The expectation is one JSON object:

| Field | Required | Default | Meaning |
|---|---|---|---|
| `id` | yes | — | the file stem |
| `kind` | yes | — | `run` (compile and execute) or `reject` (the compile must fail) |
| `targets` | no | `["js"]` | the targets the case is written for; the target-specific flag |
| `expectStdout` | no | `""` | the exact standard output, without the trailing newline |
| `expectExitCode` | no | `0` | the exit code of the run |
| `expectDiagnostics` | no | `[]` | the diagnostic codes the compile must report |

A `run` case compiles clean, runs under node and must print `expectStdout` and exit with
`expectExitCode`. A `reject` case must fail to compile, must report every code in
`expectDiagnostics`, and must report one of them first.

Files that are neither `.setu` nor `.expected.json` are ignored by the loader.

The cases:

| Id | Kind | What it covers |
|---|---|---|
| `01-arithmetic` | run | a `while` loop, an if/else chain, `print` |
| `02-option-result` | run | `Some`/`None`/`Ok`/`Err` and the accessor methods |
| `03-strings` | run | a raw string, concatenation, indexing, operator precedence |
| `04-uncaught-throw` | run | an uncaught `throw` at the top level: exit code 1 |
| `05-reject-unsupported` | reject | an or-pattern that binds a name, which the JS backend does not emit: E8902 (`match` is emitted since GAP-8 and `defer` since GAP-14) |
| `06-reject-syntax` | reject | a syntax error in a signature: E2002 first |
| `07-target-specific` | run | a case written for one target only (`targets: ["js"]`) |
