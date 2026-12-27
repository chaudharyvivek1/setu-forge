import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import ts from "typescript";
import { emitSource } from "../../src/cli.js";

test("TypeScript executes integer division with truncation while keeping floats", () => {
  const e = emitSource("print(9 / 2)\nprint(-9 / 2)\nprint(9.0 / 2.0)\n", "ts");
  assert.equal(e.ok, true);
  const js = ts.transpileModule(e.code, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  } }).outputText;
  const r = spawnSync(process.execPath, ["--input-type=module"], { input: js, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), "4\n-4\n4.5");
});
