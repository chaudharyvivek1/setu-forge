#!/usr/bin/env node
/** Generate the token benchmark reports (v1 and v2, WP-043) into docs/benchmark/.
 *
 * The reports themselves are built by process/benchmark/report.ts: v1 measures the fixture task set
 * (tests/fixtures/benchmark, WP-042) and renders it to markdown and JSON; v2 puts the 40-turn
 * agent task (process/benchmark/agent-task.ts, WP-085) beside that number, with the coverage of the
 * plan's five mechanisms. This script is the thin wrapper that writes the four files, so the
 * committed pages are always the generated ones. It reads the build output (`dist/`), so run
 * `npm run build` first.
 *
 *   node tools/gen-benchmark-report.mjs            # write docs/benchmark/token-benchmark-v{1,2}.{md,json}
 *   node tools/gen-benchmark-report.mjs --check    # exit 1 if any of the four files is out of date
 *
 * Every number in the four files comes from a run made here: v1 from `buildBenchmarkReport` over
 * the fixture task set, v2's second number from `measureAgentTaskBenchmark`, which plays the 40
 * turns of the agent task and its baseline and grades both, v2's third from
 * `measureStructuredDiagnostics`, which runs `setuc check` and `setuc check --format json` over
 * the error corpus and counts both documents with the same estimator, v2's fourth from
 * `measurePackHashCache`, which builds the context pack of each of the 40 model calls of the
 * agent task and counts the hashes, and v2's fifth from `measureCompactGrammar`, which counts
 * `grammar/setu.ebnf` against a compact grammar summary derived from it. Nothing is typed in by
 * hand.
 *
 * The plan is read, never written: docs/setu-plan/** is not touched by this tool.
 *
 * Plan: OVR-009 / token-economy.md, SUCCESS-METRICS ("token counter on the benchmark task set").
 * Audit: docs/audit/REPOSITORY_AUDIT.md, finding P2 ("the token benchmark measures one mechanism
 * of five") — the 40-turn agent task is reported beside the v1 number.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist", "process", "benchmark");
const FIXTURES = join(ROOT, "tests", "fixtures", "benchmark");
const AGENT_FIXTURES = join(ROOT, "tests", "fixtures", "benchmark-agent-task");
const DIAGNOSTICS_CORPUS = join(ROOT, "tests", "fixtures", "corpus", "errors");
/** The grammar reference the compact-grammar measurement reads, and the plan's grammar pages it
 *  counts beside it (read-only: docs/setu-plan/** is never written). */
const GRAMMAR_FILE = join(ROOT, "grammar", "setu.ebnf");
const GRAMMAR_PAGES = join(ROOT, "docs", "setu-plan", "01-language", "grammar");
const OUT_DIR = join(ROOT, "docs", "benchmark");
const MD_FILE = join(OUT_DIR, "token-benchmark-v1.md");
const JSON_FILE = join(OUT_DIR, "token-benchmark-v1.json");
const V2_MD_FILE = join(OUT_DIR, "token-benchmark-v2.md");
const V2_JSON_FILE = join(OUT_DIR, "token-benchmark-v2.json");

/** Load a compiled module from dist/, with the same message whether it is missing or broken. */
async function loadModule(name) {
  const file = join(DIST, name);
  if (!existsSync(file)) {
    console.error(`missing ${file} — run \`npm run build\` before generating the report`);
    process.exit(2);
  }
  return import(pathToFileURL(file).href);
}

const check = process.argv.includes("--check");

const taskset = await loadModule("taskset.js");
const reportModule = await loadModule("report.js");

const taskSet = taskset.loadTaskSet(FIXTURES);
const report = reportModule.buildBenchmarkReport(taskSet);
const markdown = reportModule.renderBenchmarkReportMarkdown(report);
const json = reportModule.renderBenchmarkReportJson(report);

// v2: the same v1 report, the 40-turn agent task measured here, the structured-diagnostics
// measurement over the error corpus, the pack hash cache of that task's 40 model calls, the
// compact grammar, and the mechanism coverage.
const agentTaskReport = reportModule.measureAgentTaskBenchmark(AGENT_FIXTURES);
const structuredDiagnostics = reportModule.measureStructuredDiagnostics(DIAGNOSTICS_CORPUS);
const packCache = reportModule.measurePackHashCache(AGENT_FIXTURES);
const compactGrammar = reportModule.measureCompactGrammar(GRAMMAR_FILE, GRAMMAR_PAGES);
const reportV2 = reportModule.buildTokenBenchmarkV2(
  report,
  agentTaskReport,
  structuredDiagnostics,
  packCache,
  compactGrammar,
);

const outputs = [
  { path: MD_FILE, text: markdown },
  { path: JSON_FILE, text: json },
  { path: V2_MD_FILE, text: reportModule.renderTokenBenchmarkV2Markdown(reportV2) },
  { path: V2_JSON_FILE, text: reportModule.renderTokenBenchmarkV2Json(reportV2) },
];

if (check) {
  const stale = [];
  for (const output of outputs) {
    const current = existsSync(output.path) ? readFileSync(output.path, "utf8") : null;
    if (current !== output.text) stale.push(output.path.slice(ROOT.length + 1));
  }
  if (stale.length > 0) {
    console.error(`out of date: ${stale.join(", ")}`);
    console.error("run `node tools/gen-benchmark-report.mjs` to regenerate");
    process.exit(1);
  }
  console.log(`benchmark report in sync (${outputs.map((o) => o.path.slice(ROOT.length + 1)).join(", ")})`);
  process.exit(0);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const output of outputs) writeFileSync(output.path, output.text, "utf8");

const aggregate = report.aggregate;
console.log(
  `wrote ${MD_FILE.slice(ROOT.length + 1)} and ${JSON_FILE.slice(ROOT.length + 1)}: ` +
    `${aggregate.tasks} tasks, ${aggregate.fullSourceTokens} -> ${aggregate.summaryTokens} tokens, ` +
    `${aggregate.savedTokens} saved (${aggregate.savedPercent.toFixed(1)}%)`,
);
console.log(`verdict: ${report.verdict.status} (${report.verdict.statement})`);

const agentTask = reportV2.agentTask;
console.log(
  `v2: 40-turn agent task ${agentTask.taskId}: ${agentTask.baselineTokens} -> ${agentTask.setuTokens} tokens, ` +
    `${agentTask.savedTokens} saved (${agentTask.savedPercent.toFixed(1)}%); ` +
    `unmeasured: ${reportV2.verdict.unmeasured.join(", ")}`,
);
const diagnostics = reportV2.structuredDiagnostics;
console.log(
  `v2: structured diagnostics on ${diagnostics.filesWithDiagnostics} of ${diagnostics.files} corpus files: ` +
    `${diagnostics.textTokens} text -> ${diagnostics.jsonTokens} JSON tokens ` +
    `(${diagnostics.savedPercent.toFixed(1)}%)`,
);
const cache = reportV2.packCache;
console.log(
  `v2: pack hash cache over the ${cache.packs} model calls of the 40-turn task: ` +
    `${cache.distinctHashes} distinct hashes, ${cache.repeatedPacks} repeats ` +
    `(${cache.repeatPercent.toFixed(1)}%), ${cache.savedTokens} of ${cache.tokens} tokens saved ` +
    `(${cache.savedPercent.toFixed(1)}%)`,
);
const grammar = reportV2.compactGrammar;
console.log(
  `v2: compact grammar: ${grammar.fullTokens} tokens of ${grammar.grammarFile} -> ` +
    `${grammar.compactTokens} tokens of the compact summary over ${grammar.productions} productions ` +
    `(${grammar.savedPercent.toFixed(1)}%)`,
);
console.log(`v2 verdict: ${reportV2.verdict.statement}`);
