import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "../../src/build/driver.js";
import { emitSource } from "../../src/cli.js";

test("a blocked emitSource has no code", () => {
  const r = emitSource("let =\n", "js");
  assert.equal(r.blocked, true);
  assert.equal(r.code.length, 0);
});

test("an entirely rejected backend makes the whole build blocked", () => {
  const modules = [{ path: "x.setu", source: "print(9 / 2)\n" }];
  const r = build({ modules, targets: "sql" });
  assert.equal(r.outputs[0]?.blocked, true);
  assert.equal(r.files.size, 0);
  assert.equal(r.blocked, true);
  const mixed = build({ modules, targets: "js,sql" });
  assert.equal(mixed.files.size, 1);
  assert.equal(mixed.blocked, false);
  assert.equal(mixed.ok, false);
});
