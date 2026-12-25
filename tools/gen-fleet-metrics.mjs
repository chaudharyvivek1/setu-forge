#!/usr/bin/env node
/** Generate docs/fleet/metrics.md — the fleet agent metrics page of WP-139.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-139.md` — "Fleet: agent metrics page
 * generated from traces." The plan says what the page is; this generator says what the page
 * claims, and every number on it is counted from two inputs and nothing else:
 *
 *   - a trace, in the WP-080 format (`src/runtime/trace.ts`): the JSON text `renderTrace`
 *     writes and `parseTrace` reads — `{ schemaVersion: 1, spans: [ … ] }`, each span
 *     `{ id, parentId?, name, kind, startStep, endStep?, attributes, status }`. The trace is read
 *     through the compiler's own `parseTrace` (from `dist/`, so run `npm run build` first), so a
 *     trace this generator accepts is a trace the runtime would accept;
 *   - the fleet registry, `agents/registry.json` (WP-133): the `id`, `name`, `group` and `level`
 *     the page shows beside each agent id.
 *
 * Which agent a span belongs to
 * -----------------------------
 * A span names its agent in its own `attributes.agent` — the attribute path
 * `src/runtime/trace.ts` uses in its examples. A span without that attribute is the work of the
 * agent whose span it runs inside, so the lookup walks `parentId` up until it finds an `agent`
 * attribute (a `tool-call` or `llm-call` inside an `agent-step` carries no `agent` of its own).
 * A span with no `agent` attribute on itself or on any ancestor is **unattributed**: it is
 * counted in the totals and named in the page's Gaps section, and it is not put under an agent.
 * An `agent` value the registry does not have is still shown, marked `not in registry`, and
 * named in Gaps; the generator never drops a span it cannot place.
 *
 * What is counted, per agent
 * --------------------------
 *   spans           every span attributed to the agent, whatever its kind
 *   steps           its `agent-step` spans
 *   tool calls      its `tool-call` spans
 *   llm calls       its `llm-call` spans
 *   handoffs        its `handoff` spans (the `agent` is the agent that made the handoff; the
 *                   `target` attribute is not counted — it is not required to be there)
 *   error rate      `error` spans ÷ closed spans (status `ok` or `error`), as a percentage to
 *                   one decimal; `n/a` when the agent has no closed span
 *   mean span length  mean of `endStep - startStep` over its closed spans, in steps, to one
 *                   decimal; `n/a` when the agent has no closed span
 *
 * An `open` span is counted in `spans` and in its kind, and is left out of the error rate and
 * the mean length: it has no end step yet. Nothing here reads a clock, so the page is the same
 * bytes on every run — no timestamp, no absolute path, agents in a fixed order (most spans
 * first, then agent id).
 *
 * Usage
 * -----
 *   node tools/gen-fleet-metrics.mjs              # write docs/fleet/metrics.md
 *   node tools/gen-fleet-metrics.mjs --check      # exit 1 when the page is out of date
 *   node tools/gen-fleet-metrics.mjs --trace <path> --registry <path> --out <path>
 *
 * `--trace`, `--registry` and `--out` are relative to the repository root (or absolute). The
 * defaults are `tests/fixtures/fleet-metrics/sample-trace.json`, `agents/registry.json` and
 * `docs/fleet/metrics.md`. `tests/fleet/metrics.test.ts` runs the `--check` form, so a stale
 * page fails `npm test`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The repository root: this file lives in `tools/`. */
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");

/** The defaults, relative to the repository root. */
const DEFAULT_TRACE = "tests/fixtures/fleet-metrics/sample-trace.json";
const DEFAULT_REGISTRY = "agents/registry.json";
const DEFAULT_OUT = "docs/fleet/metrics.md";

/** The sample-data label. The page says what it is built from, and when that input is a fixture
 *  it says so rather than passing the numbers off as a run of the fleet. */
const SAMPLE_TRACE_DIR = "tests/fixtures/";

/** The usage text. */
const USAGE = `usage: node tools/gen-fleet-metrics.mjs [--check] [--trace <path>] [--registry <path>] [--out <path>]

  --check            compare the page with what the generator would write; exit 1 when stale
  --trace <path>     the WP-080 trace JSON to read (default ${DEFAULT_TRACE})
  --registry <path>  the fleet registry to read (default ${DEFAULT_REGISTRY})
  --out <path>       the page to write (default ${DEFAULT_OUT})`;

/** A path given on the command line, resolved against the repository root. */
function resolvePath(value) {
  return isAbsolute(value) ? value : join(ROOT, value);
}

/** The repository-relative form of a path, for the page; absolute paths never reach the page. */
function repoRelative(path) {
  const rel = relative(ROOT, path);
  return rel === "" || rel.startsWith("..") ? path.replaceAll("\\", "/") : rel.replaceAll("\\", "/");
}

/** Read the command line. An unknown option is a usage error, not a guess. */
function parseArgs(argv) {
  const options = { check: false, trace: DEFAULT_TRACE, registry: DEFAULT_REGISTRY, out: DEFAULT_OUT };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") options.check = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--trace" || arg === "--registry" || arg === "--out") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        console.error(`gen-fleet-metrics: ${arg} needs a path\n\n${USAGE}`);
        process.exit(2);
      }
      options[arg.slice(2)] = value;
      i += 1;
    } else {
      console.error(`gen-fleet-metrics: unknown argument ${arg}\n\n${USAGE}`);
      process.exit(2);
    }
  }
  return options;
}

/** The compiler's `parseTrace`, from the build. The generator validates the trace with the
 *  runtime's own reader rather than a second copy of the rules. */
async function loadParseTrace() {
  const built = join(ROOT, "dist", "src", "runtime", "trace.js");
  if (!existsSync(built)) {
    console.error(
      "gen-fleet-metrics: dist/src/runtime/trace.js is not built — run `npm run build` first",
    );
    process.exit(2);
  }
  const module = await import(pathToFileURL(built).href);
  return module.parseTrace;
}

/** The registry as a lookup from agent id to the four fields the page shows. */
function readRegistry(path) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`gen-fleet-metrics: cannot read the registry ${repoRelative(path)}: ${String(error)}`);
    process.exit(2);
  }
  const agents = parsed !== null && typeof parsed === "object" ? parsed.agents : undefined;
  if (!Array.isArray(agents)) {
    console.error(`gen-fleet-metrics: ${repoRelative(path)} has no "agents" array`);
    process.exit(2);
  }
  const byId = new Map();
  for (const agent of agents) {
    if (agent === null || typeof agent !== "object") continue;
    if (typeof agent.id !== "string" || agent.id === "") continue;
    byId.set(agent.id, {
      id: agent.id,
      name: typeof agent.name === "string" ? agent.name : "",
      group: typeof agent.group === "string" ? agent.group : "",
      level: typeof agent.level === "string" ? agent.level : "",
    });
  }
  return { byId, count: byId.size };
}

/** The agent a span belongs to: its own `attributes.agent`, else the nearest ancestor's, else
 *  `undefined` (unattributed). `parents` is the trace's id → span index. */
function agentOf(span, parents) {
  let current = span;
  const seen = new Set();
  while (current !== undefined) {
    const value = current.attributes["agent"];
    if (typeof value === "string" && value !== "") return value;
    if (current.parentId === undefined) return undefined;
    if (seen.has(current.id)) return undefined;
    seen.add(current.id);
    current = parents.get(current.parentId);
  }
  return undefined;
}

/** An empty bucket of counts. */
function emptyCounts() {
  return {
    spans: 0,
    steps: 0,
    toolCalls: 0,
    llmCalls: 0,
    handoffs: 0,
    closed: 0,
    errors: 0,
    open: 0,
    lengthSum: 0,
  };
}

/** Add one span to a bucket. */
function addSpan(counts, span) {
  counts.spans += 1;
  if (span.kind === "agent-step") counts.steps += 1;
  else if (span.kind === "tool-call") counts.toolCalls += 1;
  else if (span.kind === "llm-call") counts.llmCalls += 1;
  else if (span.kind === "handoff") counts.handoffs += 1;
  if (span.status === "open" || span.endStep === undefined) {
    counts.open += 1;
    return;
  }
  counts.closed += 1;
  if (span.status === "error") counts.errors += 1;
  counts.lengthSum += span.endStep - span.startStep;
}

/** The counts of one agent, or of the whole trace. */
function metricsOf(counts) {
  return {
    spans: counts.spans,
    steps: counts.steps,
    toolCalls: counts.toolCalls,
    llmCalls: counts.llmCalls,
    handoffs: counts.handoffs,
    closed: counts.closed,
    errors: counts.errors,
    open: counts.open,
    errorRate: counts.closed === 0 ? null : (counts.errors / counts.closed) * 100,
    meanSpanLength: counts.closed === 0 ? null : counts.lengthSum / counts.closed,
  };
}

/** Count a trace per agent. Everything the page reports comes from here. */
function computeMetrics(sink) {
  const parents = new Map();
  for (const span of sink.spans) parents.set(span.id, span);

  const perAgent = new Map();
  const totals = emptyCounts();
  let unattributed = 0;

  for (const span of sink.spans) {
    addSpan(totals, span);
    const agentId = agentOf(span, parents);
    if (agentId === undefined) {
      unattributed += 1;
      continue;
    }
    let bucket = perAgent.get(agentId);
    if (bucket === undefined) {
      bucket = emptyCounts();
      perAgent.set(agentId, bucket);
    }
    addSpan(bucket, span);
  }

  const agents = [...perAgent.entries()]
    .map(([agentId, counts]) => ({ agentId, counts, metrics: metricsOf(counts) }))
    .sort((a, b) => b.metrics.spans - a.metrics.spans || a.agentId.localeCompare(b.agentId));

  return { agents, totals: metricsOf(totals), unattributed, spanCount: sink.spans.length };
}

/** One decimal, or `n/a`. */
function fmt(value) {
  return value === null ? "n/a" : value.toFixed(1);
}

/** A percentage to one decimal, or `n/a`. */
function fmtPercent(value) {
  return value === null ? "n/a" : `${value.toFixed(1)}%`;
}

/** Escape a value for a Markdown table cell. */
function cell(value) {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ");
}

/** The page. Deterministic: the same trace, registry and paths give the same text, byte for
 *  byte. */
function renderPage({ tracePath, registryPath, registry, metrics }) {
  const traceRel = repoRelative(tracePath);
  const registryRel = repoRelative(registryPath);
  const isSample = traceRel.startsWith(SAMPLE_TRACE_DIR);
  const lines = [];

  lines.push("<!-- Generated by tools/gen-fleet-metrics.mjs — do not edit by hand. -->");
  lines.push("");
  lines.push("# Fleet agent metrics");
  lines.push("");
  lines.push(
    `**Work package:** WP-139 · **Generator:** \`tools/gen-fleet-metrics.mjs\` · **Trace:** \`${traceRel}\` · **Registry:** \`${registryRel}\``,
  );
  lines.push("");

  if (isSample) {
    lines.push(
      "> **Sample data.** This page is generated from a recorded trace fixture, " +
        `\`${traceRel}\`, and not from a run of the fleet: it shows the shape of the page and ` +
        "the arithmetic behind it, not the fleet's real numbers. Regenerate it from a real " +
        "WP-080 trace with `node tools/gen-fleet-metrics.mjs --trace <path>`.",
    );
    lines.push("");
  }

  lines.push(
    "Every number on this page is counted from the trace and the registry named above. The trace " +
      "is a WP-080 trace (`src/runtime/trace.ts`), read through the compiler's own `parseTrace`; " +
      "the registry is `agents/registry.json` (WP-133). No number is typed in by hand.",
  );
  lines.push("");
  lines.push("## Totals");
  lines.push("");
  lines.push("| | Value |");
  lines.push("|---|---:|");
  lines.push(`| Spans in the trace | ${metrics.spanCount} |`);
  lines.push(`| Agents with at least one span | ${metrics.agents.length} |`);
  lines.push(`| Agents in the registry | ${registry.count} |`);
  lines.push(`| Unattributed spans | ${metrics.unattributed} |`);
  lines.push(`| Steps (\`agent-step\` spans) | ${metrics.totals.steps} |`);
  lines.push(`| Tool calls (\`tool-call\` spans) | ${metrics.totals.toolCalls} |`);
  lines.push(`| LLM calls (\`llm-call\` spans) | ${metrics.totals.llmCalls} |`);
  lines.push(`| Handoffs (\`handoff\` spans) | ${metrics.totals.handoffs} |`);
  lines.push(`| Closed spans | ${metrics.totals.closed} |`);
  lines.push(`| Open spans | ${metrics.totals.open} |`);
  lines.push(`| Error spans | ${metrics.totals.errors} |`);
  lines.push(`| Error rate | ${fmtPercent(metrics.totals.errorRate)} |`);
  lines.push(`| Mean span length (steps) | ${fmt(metrics.totals.meanSpanLength)} |`);
  lines.push("");

  lines.push("## Per agent");
  lines.push("");
  if (metrics.agents.length === 0) {
    lines.push("The trace records no span attributed to an agent.");
    lines.push("");
  } else {
    lines.push(
      "Most spans first, then agent id. `n/a` in the error rate and the mean span length means " +
        "the agent has no closed span to measure.",
    );
    lines.push("");
    lines.push(
      "| Agent | Name | Group | Level | Spans | Steps | Tool calls | LLM calls | Handoffs | Error rate | Mean span length |",
    );
    lines.push("|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|");
    for (const { agentId, metrics: m } of metrics.agents) {
      const entry = registry.byId.get(agentId);
      const name = entry === undefined ? "not in registry" : entry.name;
      const group = entry === undefined ? "not in registry" : entry.group;
      const level = entry === undefined ? "not in registry" : entry.level;
      lines.push(
        `| ${cell(agentId)} | ${cell(name)} | ${cell(group)} | ${cell(level)} | ${m.spans} | ${m.steps} | ${m.toolCalls} | ${m.llmCalls} | ${m.handoffs} | ${fmtPercent(m.errorRate)} | ${fmt(m.meanSpanLength)} |`,
      );
    }
    lines.push("");
  }

  lines.push("## How each column is counted");
  lines.push("");
  lines.push(
    "- **Which agent** — a span names its agent in `attributes.agent`. A span without that " +
      "attribute is the work of the agent whose span it runs inside, so the lookup walks " +
      "`parentId` up until it finds an `agent`. A span with no `agent` on itself or on any " +
      "ancestor is unattributed and is not put under an agent.",
  );
  lines.push(
    "- **Spans** — every span attributed to the agent, whatever its kind. **Steps**, **tool " +
      "calls**, **LLM calls** and **handoffs** are the spans of that one kind: `agent-step`, " +
      "`tool-call`, `llm-call` and `handoff`.",
  );
  lines.push(
    "- **Handoffs** — the `agent` of a handoff span is the agent that made the handoff; the " +
      "span's `target` attribute is not counted.",
  );
  lines.push(
    "- **Error rate** — `error` spans ÷ closed spans (`ok` or `error`), as a percentage to one " +
      "decimal. An `open` span has no outcome yet and is left out of both sides.",
  );
  lines.push(
    "- **Mean span length** — the mean of `endStep - startStep` over the agent's closed spans, " +
      "in steps, to one decimal. A step is the caller's counter (WP-080's `startStep` / " +
      "`endStep`); this generator never reads a clock.",
  );
  lines.push("");

  lines.push("## Gaps and limits");
  lines.push("");
  lines.push(
    `- **Unattributed spans:** ${metrics.unattributed}. ` +
      (metrics.unattributed === 0
        ? "Every span of this trace names an agent on itself or on an ancestor."
        : "These spans carry no `agent` attribute on themselves or on any ancestor; they are " +
          "counted in the totals and under no agent."),
  );
  const unknown = metrics.agents.filter(({ agentId }) => !registry.byId.has(agentId));
  if (unknown.length === 0) {
    lines.push("- **Agents not in the registry:** none. Every agent in the trace is in the registry.");
  } else {
    lines.push(
      `- **Agents not in the registry:** ${unknown.length} — ${unknown
        .map(({ agentId }) => `\`${agentId}\``)
        .join(", ")}. They are shown as \`not in registry\` and their spans are kept; the ` +
        "registry is the authority on who the fleet has, so a trace naming an agent it does not " +
        "have is a trace to look at.",
    );
  }
  if (metrics.totals.open > 0) {
    lines.push(
      `- **Open spans:** ${metrics.totals.open}. A span still \`open\` has no end step, so it is ` +
        "counted in `spans` and its kind and left out of the error rate and the mean span length.",
    );
  }
  lines.push(
    "- **Cost is not on this page.** The trace carries whatever attributes the runtime was " +
      "given (a `tokens` count, a `model`, a `tool`); this page reads only `agent`. A token " +
      "report reads `spansOf(sink, \"llm-call\")` and those attributes itself.",
  );
  lines.push(
    "- **One trace is one run.** The page describes the trace it was generated from; it is not " +
      "an average over a fleet's history.",
  );
  lines.push("");

  lines.push("## Regenerating");
  lines.push("");
  lines.push("```sh");
  lines.push("npm run build");
  lines.push("node tools/gen-fleet-metrics.mjs            # write docs/fleet/metrics.md");
  lines.push("node tools/gen-fleet-metrics.mjs --check    # exit 1 when the page is out of date");
  lines.push("```");
  lines.push("");
  lines.push(
    "`tests/fleet/metrics.test.ts` runs the `--check` form, so a stale page fails `npm test`. " +
      "The page is deterministic — no timestamp, no absolute path, a fixed agent order — so the " +
      "same trace and registry always render to the same bytes.",
  );
  lines.push("");
  lines.push("## Related");
  lines.push("");
  lines.push("- [Fleet documentation index](README.md)");
  lines.push("- [Fleet registry (generated)](../../agents/registry.json) — the agents this page names.");
  lines.push(
    "- [Trace sink and span model](../../src/runtime/trace.ts) — WP-080, the format of the input.",
  );
  lines.push("");

  return `${lines.join("\n")}`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const tracePath = resolvePath(options.trace);
  const registryPath = resolvePath(options.registry);
  const outPath = resolvePath(options.out);

  if (!existsSync(tracePath)) {
    console.error(`gen-fleet-metrics: no trace at ${repoRelative(tracePath)}`);
    process.exit(2);
  }
  const parseTrace = await loadParseTrace();
  let sink;
  try {
    sink = parseTrace(readFileSync(tracePath, "utf8"));
  } catch (error) {
    console.error(
      `gen-fleet-metrics: ${repoRelative(tracePath)} is not a WP-080 trace: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(2);
  }

  const registry = readRegistry(registryPath);
  const metrics = computeMetrics(sink);
  const page = renderPage({ tracePath, registryPath, registry, metrics });

  if (options.check) {
    if (!existsSync(outPath)) {
      console.error(`${repoRelative(outPath)} is missing — run node tools/gen-fleet-metrics.mjs`);
      process.exit(1);
    }
    if (readFileSync(outPath, "utf8") !== page) {
      console.error(
        `${repoRelative(outPath)} is out of date — run \`node tools/gen-fleet-metrics.mjs\` ` +
          "and commit the page",
      );
      process.exit(1);
    }
    console.log(`${repoRelative(outPath)} is in sync with ${repoRelative(tracePath)}`);
    return;
  }

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, page);
  console.log(
    `wrote ${repoRelative(outPath)} (${metrics.spanCount} spans, ${metrics.agents.length} agents)`,
  );
}

await main();
