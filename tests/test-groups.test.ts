/** tools/test-groups.mjs — the suite is run one group at a time.
 *
 * The suite is thousands of tests in ~60 folders under `tests/`. A group is one folder with a
 * `*.test.ts` file; the files directly under `tests/` are the `root` group. The list is read
 * from the directory, so a new folder is a group as soon as it has a test file.
 */

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..");
const TOOL = join(ROOT, "tools", "test-groups.mjs");

interface Row {
  readonly name: string;
  readonly files: number;
  readonly declaredTests: number;
  readonly run: string;
}

function listGroups(): Row[] {
  const run = spawnSync(process.execPath, [TOOL, "--list", "--json"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout) as Row[];
}

test("test groups: every folder under tests/ with a test file is a group", () => {
  const rows = listGroups();
  const names = rows.map((r) => r.name);
  assert.ok(names.includes("root"), "the files directly under tests/ are the root group");
  assert.ok(names.includes("typecheck"));
  assert.ok(names.includes("backend"));
  assert.equal(new Set(names).size, names.length, "no group name twice");
  for (const row of rows) {
    assert.ok(row.files > 0, `${row.name} has at least one test file`);
    assert.equal(row.run, `node tools/test-groups.mjs ${row.name}`);
  }
  assert.ok(rows.length >= 40, `the suite has ${rows.length} groups`);
  const total = rows.reduce((s, r) => s + r.declaredTests, 0);
  assert.ok(total > 1000, `about ${total} declared tests across the groups`);
});

test("test groups: an unknown group is a usage error, not a silent pass", () => {
  const run = spawnSync(process.execPath, [TOOL, "no-such-group"], { encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /unknown group\(s\): no-such-group/);
});
