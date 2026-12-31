// Backlog A-10 (audit/priority-backlog.md): the token benchmark on a real Setu program.
//
// The v1/v2 reports measure the module-summary mechanism on three small one-shot tasks (43.6 %)
// and on the 40-turn agent task (78.6 %). This test pins the third, real one: the module summary
// of `bootstrap/lexer.setu` — the Setu-written lexer, 650 lines — against the full source.
// The numbers in docs/benchmark/token-benchmark-real-program.{md,json} must equal what a run
// computes, and the page must say whether the measurement meets the plan's 55 % claim.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { estimateTokens } from "../../process/benchmark/taskset.js";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FILE = "bootstrap/lexer.setu";

interface RealProgramReport {
  readonly file: string;
  readonly lines: number;
  readonly fullTokens: number;
  readonly summaryTokens: number;
  readonly savedTokens: number;
  readonly savedPercent: number;
  readonly claimPercent: number;
  readonly meetsClaim: boolean;
}

function report(): RealProgramReport {
  const text = readFileSync(join(ROOT, "docs", "benchmark", "token-benchmark-real-program.json"), "utf8");
  return JSON.parse(text) as RealProgramReport;
}

test("benchmark: the real-program measurement is real", () => {
  const committed = report();
  const source = readFileSync(join(ROOT, FILE), "utf8");
  const summary = execFileSync(process.execPath, [join(ROOT, "dist", "src", "cli.js"), "explain", FILE], {
    cwd: ROOT,
    encoding: "utf8",
  });

  // Recompute both numbers from a run and compare.
  const fullTokens = estimateTokens(source);
  const summaryTokens = estimateTokens(summary);
  assert.equal(committed.file, FILE);
  assert.equal(committed.fullTokens, fullTokens, "the full-source token count is the one a run gives");
  assert.equal(committed.summaryTokens, summaryTokens, "the summary token count is the one a run gives");
  assert.equal(committed.savedTokens, fullTokens - summaryTokens);
  assert.equal(
    committed.savedPercent,
    Math.round(((fullTokens - summaryTokens) / fullTokens) * 1000) / 10,
  );

  // The measurement is on a real program, and it meets the plan's claim.
  assert.ok(committed.lines >= 500, "the measured program is a real module, not a one-liner");
  assert.equal(committed.claimPercent, 55);
  assert.equal(committed.meetsClaim, committed.savedPercent >= committed.claimPercent);
  assert.ok(committed.savedPercent >= 55, `the real program's summary meets the 55 % claim (${committed.savedPercent}%)`);

  // The generated page carries the same figures and the claim verdict.
  const page = readFileSync(join(ROOT, "docs", "benchmark", "token-benchmark-real-program.md"), "utf8");
  assert.ok(page.includes(String(fullTokens)), "the page states the full-source tokens");
  assert.ok(page.includes(String(summaryTokens)), "the page states the summary tokens");
  assert.ok(page.includes(`${committed.savedPercent} %`), "the page states the saving");
  assert.ok(page.includes("meets it"), "the page says the measurement meets the claim");
});
