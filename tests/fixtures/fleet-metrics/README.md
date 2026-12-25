# Fleet metrics trace fixtures

The recorded traces WP-139's page (`docs/fleet/metrics.md`) is generated from, in the WP-080
trace format (`src/runtime/trace.ts`): the JSON text `renderTrace` writes and `parseTrace` reads.

| File | What it is |
|---|---|
| [`sample-trace.json`](sample-trace.json) | **Sample data** — one recorded fleet session of WP-139 itself: the orchestrator (AGT-0026) hands work to the lang, diag and ir group leads (AGT-1006, AGT-1013, AGT-1008), who hand it to unit owners (AGT-0236, AGT-0496). 26 spans, 6 agents, one `error` tool-call span. The page `docs/fleet/metrics.md` is generated from this file. |
| [`edge-trace.json`](edge-trace.json) | The awkward cases: two spans with no `agent` attribute on themselves or on any ancestor (unattributed), an agent id the registry does not have (AGT-9999), two `open` spans — one with a closed child, and one agent (AGT-1006) with no closed span at all. 7 spans. |

Both files are real `renderTrace` output — `schemaVersion` 1, span ids `span-1`, `span-2`, … in
open order — so they pass `parseTrace` exactly as a trace written by the runtime does. Nothing in
either file is a production run: they were recorded by hand for the test and the page.

To regenerate the page from one of them:

```sh
npm run build
node tools/gen-fleet-metrics.mjs --trace tests/fixtures/fleet-metrics/edge-trace.json --out /tmp/edge.md
```

`tests/fleet/metrics.test.ts` reads both: the sample trace is the page's input, and the edge trace
is the case that proves the page's Gaps section reports what it cannot place.
