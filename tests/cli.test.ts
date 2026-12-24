import assert from "node:assert/strict";
import { test } from "node:test";
import { run, SETUC_VERSION, USAGE } from "../src/cli.js";

test("--version prints the version", () => {
  const r = run(["--version"]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, `setuc ${SETUC_VERSION}\n`);
});

test("--help prints the usage", () => {
  const r = run(["--help"]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, USAGE);
});

test("an unknown command is an error", () => {
  const r = run(["frobnicate"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /unknown command/);
});

test("check without a file is an error", () => {
  const r = run(["check"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /missing <file>/);
});

test("build and explain are routed", () => {
  for (const cmd of ["build", "explain"]) {
    const r = run([cmd, "sample.setu"]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /not implemented/);
  }
});
