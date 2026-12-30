// `setuc targets` — what each build target can do today, as text or JSON (upgrade prompt phase 1).
//
// The record lives in `src/build/capabilities.ts`. This test is what keeps it honest:
// every build target has a record, the order matches BUILD_TARGETS, the JSON document is
// versioned and deterministic, and the CLI answers with exit 0 on both formats.

import assert from "node:assert/strict";
import { test } from "node:test";

import { BUILD_TARGETS } from "../../src/build/targets.js";
import {
  TARGET_CAPABILITIES,
  capabilityOf,
  orderedCapabilities,
  renderCapabilitiesJson,
  renderCapabilitiesText,
} from "../../src/build/capabilities.js";
import { MULTI_TARGET_BACKENDS } from "../../src/conformance/multi-target.js";
import { run } from "../../src/cli.js";

/** A CliIo the targets command never touches. */
const io = {
  readFile(): string {
    throw new Error("targets must not read a file");
  },
  writeFile(): void {},
  makeTempDir(): string {
    return "/tmp/setuc-targets-fake";
  },
  removeDir(): void {},
  runNode(): { stdout: string; stderr: string; exitCode: number; timedOut: boolean; error: null } {
    return { stdout: "", stderr: "", exitCode: 0, timedOut: false, error: null };
  },
};

test("targets: every build target has one capability record, in BUILD_TARGETS order", () => {
  assert.equal(TARGET_CAPABILITIES.length, BUILD_TARGETS.length);
  assert.deepEqual(
    orderedCapabilities().map((cap) => cap.id),
    [...BUILD_TARGETS],
    "the capability list is in the order --target lists the targets",
  );
  assert.deepEqual(
    [...new Set(TARGET_CAPABILITIES.map((cap) => cap.id))].length,
    TARGET_CAPABILITIES.length,
    "no target has two records",
  );
});

test("targets: the evidence levels match what the conformance runner does", () => {
  assert.equal(capabilityOf("js")?.level, "runtime-verified");
  assert.equal(capabilityOf("py")?.level, "runtime-verified");
  assert.equal(capabilityOf("ts")?.level, "compile-only");
  const emitsOnly = TARGET_CAPABILITIES.filter((cap) => cap.level === "emits-only").length;
  assert.equal(emitsOnly, 14, "the other 14 targets have emission evidence only");
  assert.equal(capabilityOf("nope"), undefined);
  for (const cap of TARGET_CAPABILITIES) {
    assert.ok(cap.name.length > 0, `${cap.id} has a name`);
    assert.ok(cap.toolchain.length > 0, `${cap.id} names its toolchain`);
    assert.ok(cap.notes.length > 0, `${cap.id} states its limit`);
  }
});

test("targets: the text and JSON forms are deterministic and agree", () => {
  const text = renderCapabilitiesText();
  assert.equal(text, renderCapabilitiesText());
  const lines = text.trimEnd().split("\n");
  assert.equal(lines.length, BUILD_TARGETS.length);
  assert.match(lines[0] ?? "", /^js\s+runtime-verified\s+node\s+JavaScript/);

  const doc = JSON.parse(renderCapabilitiesJson()) as {
    schemaVersion: number;
    count: number;
    targets: { id: string; level: string }[];
  };
  assert.equal(doc.schemaVersion, 1);
  assert.equal(doc.count, BUILD_TARGETS.length);
  assert.deepEqual(doc.targets.map((t) => t.id), [...BUILD_TARGETS]);
  assert.equal(renderCapabilitiesJson(), renderCapabilitiesJson());
});

test("targets: the CLI prints the text and JSON forms and rejects a bad option", () => {
  const text = run(["targets"], io);
  assert.equal(text.code, 0);
  assert.match(text.stdout, /^js\s+runtime-verified/);
  assert.equal(text.stderr, "");

  const json = run(["targets", "--format", "json"], io);
  assert.equal(json.code, 0);
  assert.equal((JSON.parse(json.stdout) as { count: number }).count, BUILD_TARGETS.length);

  const bad = run(["targets", "--format", "yaml"], io);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /unknown format 'yaml'/);

  const extra = run(["targets", "js"], io);
  assert.equal(extra.code, 2);
  assert.match(extra.stderr, /unexpected argument/);
});

test("targets: the capability level agrees with what the conformance runner registers", () => {
  for (const cap of TARGET_CAPABILITIES) {
    const backend = MULTI_TARGET_BACKENDS[cap.id];
    const expected = backend === undefined ? "emits-only" : backend.mode === "run" ? "runtime-verified" : "compile-only";
    assert.equal(
      cap.level,
      expected,
      `${cap.id}: the capability level and the conformance runner disagree (runner mode: ${backend?.mode ?? "none"})`,
    );
  }
  assert.deepEqual(
    TARGET_CAPABILITIES.filter((cap) => cap.level === "runtime-verified").map((cap) => cap.id),
    ["js", "py"],
  );
  assert.deepEqual(
    TARGET_CAPABILITIES.filter((cap) => cap.level === "compile-only").map((cap) => cap.id),
    ["ts"],
  );
});
