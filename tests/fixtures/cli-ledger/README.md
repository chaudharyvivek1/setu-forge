# Ledger CLI fixtures (WP-112)

The ledger files `tests/cli-ledger.test.ts` drives `setuc ledger add`, `verify` and `status` over.
Every test that writes copies its fixture into a scratch directory first, so the files here are
never modified.

| File | What it is |
|---|---|
| `empty.ledger` | The header and no lines: the ledger of a task that has not started. |
| `applied.ledger` | One verified line and one applied line — the state in which `status` cannot report done. |
| `done.ledger` | Two verified lines: `status` exits 0 and reports that the task can report done. |
| `malformed.ledger` | A line whose status is not one of the four; every command that reads it exits 1 with `LEDGER-BAD-STATUS`. |

`empty.ledger` is the text `writeLedger(emptyLedger())` produces: the two header comment lines.
