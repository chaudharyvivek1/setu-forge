# Fixtures — the 40-turn agent task benchmark (WP-085)

The workspace the benchmark's 40-turn task starts from, and the files it expects to find at the
end. `process/benchmark/agent-task.ts` reads them; `tests/benchmark/agent-task.test.ts` is the
acceptance test.

## The task

OVR-009 / `docs/setu-plan/00-overview/token-economy.md`: "A 40-turn task: add a field to a type,
update three services, add a test."

A small billing module set:

| File | Role | Changed by the task? |
|---|---|---|
| `types/invoice.setu` | the `Invoice` record and its helpers | yes — gains `currency: Text`, `DEFAULT_CURRENCY`, the default in `sampleInvoice` and `withCurrency` |
| `services/tax.setu` | the tax service | yes — formats `record.currency` instead of `"INR"` |
| `services/discount.setu` | the discount service | yes — the same |
| `services/render.setu` | the render service | yes — the same |
| `tests/invoice.test.setu` | the invoice tests | yes — gains a test of the field |
| `types/status.setu` | the `Status` enum | **no** — the grader requires it unchanged |

The files are Setu sources and are read as text: the benchmark is about the turns an agent takes
and the tokens it spends, not about compiling the fixture. Nothing here is compiled.

## `expected/`

The five changed files as the scripted run of `agentTaskScript()` leaves them. The grader
compares the final workspace against these byte for byte, so a script that leaves any of them
different fails the grade. They are the output of the script, not a hand-written second source of
truth: `expected/<path>` equals the workspace's `<path>` after the 40 turns, and the acceptance
test asserts exactly that.

The 40 turns themselves live in `process/benchmark/agent-task.ts` (`agentTaskScript`), one entry per
turn with the note that says what the agent is doing, so the script and these files are read
together.
