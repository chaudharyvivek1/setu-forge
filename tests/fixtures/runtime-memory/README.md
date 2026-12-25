# tests/fixtures/runtime-memory

Fixtures for WP-082, the runtime memory store with its replay log
(`src/runtime/memory-store.ts`, tested by `tests/runtime/memory-store.test.ts`).

All four files describe one recorded run of the store: five mutations at steps 0 to 4.

| # | op | key | value | atStep | version |
|---|---|---|---|---|---|
| 0 | put | `goal` | `"ship WP-082"` | 0 | 1 |
| 1 | put | `notes` | `{ "a": 1, "b": [true, null, "x"] }` | 1 | 1 |
| 2 | put | `goal` | `"ship WP-082 with a replay log"` | 2 | 2 |
| 3 | delete | `notes` | (records the hash of the value it held) | 3 | — |
| 4 | put | `notes` | `["re-written"]` | 4 | 2 |

The state after the run is two entries — `goal` at version 2, `notes` at version 2 — and its
state hash is `b030aa6215b01869be725f21817de7760b8293ca5b7bf4432c607ec62ffd8e26`.

| File | What it is | What the test expects |
|---|---|---|
| `log-valid.json` | the recorded run: `schemaVersion`, `stateHash`, `step`, the `log` and the `entries` | replays clean, to the recorded state hash and the recorded entries |
| `log-tampered.json` | the same run with `log[1].value.a` edited from `1` to `2` and `valueHash` left as recorded | `tampered-entry` at `$.log[1].valueHash`, and the state hash differs from the recorded one |
| `log-gap.json` | the same run with `log[2]` dropped, the rest keeping their `seq` | `log-seq-gap` at `$.log[2].seq` |
| `snapshot-valid.json` | `renderMemorySnapshot(memorySnapshot(store))` for the store the valid log builds | reads back with `parseMemorySnapshot`, and the same bytes as the rendered snapshot |

The fixtures are produced by the module itself; no hash in them is typed by hand. `log-tampered.json`
and `log-gap.json` carry a `note` field saying what was edited, which the replay ignores — a log
entry is read field by field.
