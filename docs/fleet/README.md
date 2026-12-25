# Fleet — generated documentation

**Owner:** [Vivek Chaudhary](../../ops/owner.json)

This folder holds the fleet's generated pages: documentation that is **counted from the
repository**, not written by hand. WP-139 is the package that added it — "Fleet: agent metrics
page generated from traces" ([WP-139](../setu-plan/07-engineering/workpackages/WP-139.md)).

| Page | Generator | What it shows |
|---|---|---|
| [metrics.md](metrics.md) | `tools/gen-fleet-metrics.mjs` (WP-139) | One row per agent in a recorded trace: spans, steps, tool calls, LLM calls, handoffs, error rate and mean span length. |

The page in this folder today is generated from a **recorded trace fixture**
(`tests/fixtures/fleet-metrics/sample-trace.json`), so it is labelled **sample data**: it shows the
shape of the page and the arithmetic, not the fleet's real numbers.

## Regenerating

The generator validates the trace with the compiler's own reader (`parseTrace` in
`src/runtime/trace.ts`, WP-080), which it loads from `dist/`, so build first:

```sh
npm run build
node tools/gen-fleet-metrics.mjs            # write docs/fleet/metrics.md
node tools/gen-fleet-metrics.mjs --check    # exit 1 when the page is out of date
```

To generate the page from another trace:

```sh
node tools/gen-fleet-metrics.mjs --trace <path-to-trace.json> [--out <path>]
```

`tests/fleet/metrics.test.ts` (test name `fleet: agent metrics page from traces`) runs the
`--check` form, so a stale page fails `npm test`. `--trace`, `--registry` and `--out` are relative
to the repository root, or absolute; the defaults are
`tests/fixtures/fleet-metrics/sample-trace.json`, `agents/registry.json` and `docs/fleet/metrics.md`.

## What the inputs are

- **The trace** — the JSON text `renderTrace` writes and `parseTrace` reads (`src/runtime/trace.ts`,
  WP-080): `{ "schemaVersion": 1, "spans": [ … ] }`, each span
  `{ id, parentId?, name, kind, startStep, endStep?, attributes, status }` with `kind` one of
  `agent-step`, `tool-call`, `llm-call`, `handoff` and `status` one of `open`, `ok`, `error`.
  The plan's telemetry page ([telemetry.md](../setu-plan/01-language/reference/telemetry.md)) is
  where the span model comes from: "trace marks a span; every model call, tool call and handoff
  inside it is recorded with its cost".
- **The registry** — [`agents/registry.json`](../../agents/registry.json) (WP-133), which supplies
  each agent's name, group and level. The generator reads the registry; it never writes it.

## How an agent is attributed, and what is counted

A span names its agent in `attributes.agent`. A span without that attribute is the work of the
agent whose span it runs inside, so the lookup walks `parentId` up until it finds an `agent` — a
`tool-call` or `llm-call` inside an `agent-step` carries no `agent` of its own. A span with no
`agent` on itself or on any ancestor is **unattributed**: it is counted in the totals and named in
the page's Gaps section, not put under an agent. An agent id the registry does not have is still
shown, marked `not in registry`, and named in Gaps.

Per agent the page counts:

- **spans** — every span attributed to the agent, whatever its kind;
- **steps**, **tool calls**, **LLM calls**, **handoffs** — its `agent-step`, `tool-call`,
  `llm-call` and `handoff` spans. A handoff span's `agent` is the agent that made the handoff;
- **error rate** — `error` spans ÷ closed spans (`ok` or `error`), as a percentage to one decimal;
- **mean span length** — the mean of `endStep - startStep` over its closed spans, in steps, to one
  decimal.

An `open` span has no end step yet: it is counted in `spans` and in its kind, and left out of the
error rate and the mean span length. When an agent has no closed span, both show `n/a`. A step is
the caller's counter — the generator never reads a clock — so the page is the same bytes on every
run: no timestamp, no absolute path, agents ordered most spans first then by id.

## What this page does not claim

- **It is not a fleet average.** One trace is one run.
- **It has no cost.** The trace may carry `tokens`, `model` or `tool` attributes; this page reads
  only `agent`. A token report reads `spansOf(sink, "llm-call")` and those attributes itself.
- **It is not a gate on the fleet.** No CI step compares a trace with the registry; the gate here
  is only that the committed page matches what the generator writes (`--check`).

## Files

- [`metrics.md`](metrics.md) — the generated page.
- [`../../tools/gen-fleet-metrics.mjs`](../../tools/gen-fleet-metrics.mjs) — the generator, with
  `--check`.
- [`../../tests/fleet/metrics.test.ts`](../../tests/fleet/metrics.test.ts) — the acceptance test.
- [`../../tests/fixtures/fleet-metrics/`](../../tests/fixtures/fleet-metrics/) — the trace
  fixtures: `sample-trace.json` (the page's input) and `edge-trace.json` (open, unattributed and
  unknown-agent spans).

## Related

- [Fleet registry (generated)](../../agents/registry.json) — the 1,017 agents of WP-133.
- [Trace sink and span model](../../src/runtime/trace.ts) — WP-080, the format of the input.
- [Agent fleet (plan)](../setu-plan/00-overview/agent-fleet.md) — the three levels and the rule
  that the fleet is the document data.
- [Telemetry (plan)](../setu-plan/01-language/reference/telemetry.md) — the trace and span model
  the page is built on.
- [WP-139 (plan)](../setu-plan/07-engineering/workpackages/WP-139.md) — the work package.
