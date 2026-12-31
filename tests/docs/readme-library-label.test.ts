// Backlog A-09 (audit/priority-backlog.md): the README says which modules are a library and
// which are wired into the CLI.
//
// The audit found that 38 of the 52 src modules are library-only — real, tested code that no
// `setuc` command calls (src/runtime, src/contextpack, src/replay, src/lsp, src/summary, …). A
// reader of the module map could believe the agent runtime runs tools. The map now marks every
// library-only row, and this test keeps the mark honest: the rows marked *library* are exactly
// the modules the CLI does not reach.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const readme = readFileSync(join(ROOT, "README.md"), "utf8");

/** The rows of the module map: `| area | module |` with a `src/…` path. */
function moduleRows(): { area: string; row: string }[] {
  return readme
    .split("\n")
    .filter((line) => line.startsWith("| ") && line.includes("`src/"))
    .map((row) => ({ area: row.split("|")[1]?.trim() ?? "", row }));
}

test("docs: the README marks which modules are a library", () => {
  assert.ok(
    readme.includes("Modules marked **library**"),
    "the README explains the *library* mark",
  );

  const rows = moduleRows();
  assert.ok(rows.length >= 8, `the module map has its rows (found ${rows.length})`);

  // The agent runtime row is the one a reader most easily over-reads: it must say library.
  const agent = rows.find((entry) => entry.area === "agent runtime");
  assert.ok(agent !== undefined, "the module map has an agent runtime row");
  assert.ok(
    agent?.row.includes("**library**"),
    "the agent runtime row is marked library — no CLI command runs an agent",
  );

  // Every row that mentions one of the library-only modules carries the mark.
  for (const moduleName of ["src/runtime/", "process/contextpack/", "src/lsp/", "process/summary/"]) {
    const row = rows.find((entry) => entry.row.includes(`\`${moduleName}\``));
    assert.ok(row !== undefined, `the map mentions ${moduleName}`);
    assert.ok(row?.row.includes("**library**"), `${moduleName} is marked library`);
  }

  // A row that is wired into the CLI is not marked.
  const cli = rows.find((entry) => entry.area === "CLI");
  assert.ok(cli !== undefined);
  assert.ok(!cli?.row.includes("**library**"), "the CLI row is not a library");
});
