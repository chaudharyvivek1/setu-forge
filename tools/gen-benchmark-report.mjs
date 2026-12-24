#!/usr/bin/env node
/** Generate the token benchmark report v1 (WP-043) into docs/benchmark/.
 *
 * The report itself is built by src/benchmark/report.ts: it measures the fixture task set
 * (tests/fixtures/benchmark, WP-042) and renders it to markdown and JSON. This script is the
 * thin wrapper that writes the two files, so the committed page is always the generated one.
 * It reads the build output (`dist/`), so run `npm run build` first.
 *
 *   node tools/gen-benchmark-report.mjs            # write docs/benchmark/token-benchmark-v1.{md,json}
 *   node tools/gen-benchmark-report.mjs --check    # exit 1 if either file is out of date
 *
 * The plan is read, never written: docs/setu-plan/** is not touched by this tool.
 *
 * Plan: OVR-009 / token-economy.md, SUCCESS-METRICS ("token counter on the benchmark task set").
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist", "src", "benchmark");
const FIXTURES = join(ROOT, "tests", "fixtures", "benchmark");
const OUT_DIR = join(ROOT, "docs", "benchmark");
const MD_FILE = join(OUT_DIR, "token-benchmark-v1.md");
const JSON_FILE = join(OUT_DIR, "token-benchmark-v1.json");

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

const outputs = [
  { path: MD_FILE, text: markdown },
  { path: JSON_FILE, text: json },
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
