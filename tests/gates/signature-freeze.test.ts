/** WP-120 acceptance test — the signature-freeze gate.
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md` — "A gate is a check that must pass
 * before the next step starts." and "A gate that fails stops the task. The stop is the point: a
 * long task that continues after a failed gate is how a small mistake becomes a large one."
 * `docs/setu-plan/11-long-tasks/forgotten-constraints.md` — "the API freeze is a diff against
 * the exported signature list".
 *
 * Sections:
 *   1. "gates: signature-freeze gate" — the acceptance test: an unchanged signature passes, a
 *      removed or changed public signature fails with evidence, an added one passes;
 *   2. the baseline: a module's `pub fn` declarations as name -> signature text, and nothing
 *      else — private functions, structs, traits and impl methods are not public signatures;
 *   3. the signature text: name, generics, parameters, return type, `async` and effects;
 *   4. the comparison: every name in the baseline lands in exactly one of removed, changed and
 *      unchanged, and every name the new source adds is reported as added;
 *   5. the gate's answer: a source that does not parse fails instead of reporting removals, the
 *      gate is pure, and it stops the runner like any other gate;
 *   6. the report text.
 *
 * The fixtures live in tests/fixtures/gates-freeze/: `baseline.setu` (the frozen module, four
 * public functions and one private), `unchanged.setu` (same signatures, different bodies,
 * different order, a private function gone and another added), `removed.setu` (`label` deleted
 * and `describe` made private), `changed.setu` (`scale` takes an int factor), `added.setu` (a
 * new `pub fn sum`), `broken.setu` (a syntax error), and `surface.setu` (an effect clause, an
 * `async` function, a generic parameter, and a struct, a trait and an impl that are not public
 * signatures). Every fixture except `broken.setu` compiles: the freeze gate reads signatures and
 * never asks the type checker, so a clean fixture keeps the two gates independent.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createCompileGate } from "../../process/gates/compile-gate.js";
import { formatGateReport, runGates, type Gate, type GateOutcome } from "../../process/gates/runner.js";
import {
  SIGNATURE_FREEZE_GATE_NAME,
  buildSignatureBaseline,
  compareSignatureBaselines,
  createSignatureFreezeGate,
  scanPublicSignatures,
  signatureFreezeGateResult,
  type SignatureBaseline,
} from "../../process/gates/signature-freeze.js";

/** The compiled test runs from dist/tests/gates, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "gates-freeze");
const GATES_FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "gates");

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The frozen baseline of the acceptance test: the public signatures of `baseline.setu`. */
const BASELINE: SignatureBaseline = buildSignatureBaseline(fixture("baseline.setu"));

/** The four public signatures of `baseline.setu`, as the gate freezes them. */
const BASELINE_TEXT: Readonly<Record<string, string>> = {
  add: "fn add(a: int, b: int) -> int",
  scale: "fn scale(value: float, factor: float) -> float",
  label: "fn label(n: int) -> string",
  describe: "fn describe(names: list[string]) -> string",
};

/** A gate that passes and says so, for the runner tests. */
function passingGate(name: string): Gate {
  return { name, run: (): GateOutcome => ({ ok: true, evidence: [`${name} ok`] }) };
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("gates: signature-freeze gate", () => {
  // The baseline is the exported signature list of the frozen module: four `pub fn` lines.
  assert.deepEqual(BASELINE, BASELINE_TEXT);

  const gate = createSignatureFreezeGate({ baseline: BASELINE, source: fixture("unchanged.setu") });
  assert.equal(gate.name, SIGNATURE_FREEZE_GATE_NAME);
  assert.equal(gate.name, "signature-freeze");

  // An unchanged signature passes: the bodies differ, the declarations moved and the private
  // functions changed, and none of that is a signature.
  const unchanged = gate.run();
  assert.equal(unchanged.ok, true);
  assert.deepEqual(unchanged.evidence, ["unchanged: 4 public signatures"]);
  assert.deepEqual(unchanged.removed, []);
  assert.deepEqual(unchanged.changed, []);
  assert.deepEqual(unchanged.added, []);
  assert.deepEqual(unchanged.unchanged, ["add", "describe", "label", "scale"]);
  assert.deepEqual(unchanged.syntaxErrors, []);

  // A removed public signature fails, and the evidence names the name and the frozen text.
  // `describe` was not deleted — it stopped being `pub` — and it is a removal all the same.
  const removed = createSignatureFreezeGate({
    baseline: BASELINE,
    source: fixture("removed.setu"),
  }).run();
  assert.equal(removed.ok, false);
  assert.deepEqual(removed.evidence, [
    "removed describe: fn describe(names: list[string]) -> string",
    "removed label: fn label(n: int) -> string",
  ]);
  assert.deepEqual(removed.removed, [
    {
      name: "describe",
      before: "fn describe(names: list[string]) -> string",
      after: null,
    },
    { name: "label", before: "fn label(n: int) -> string", after: null },
  ]);
  assert.deepEqual(removed.changed, []);
  assert.deepEqual(removed.added, []);
  assert.deepEqual(removed.unchanged, ["add", "scale"]);

  // A changed public signature fails, and the evidence carries both texts so the diff is read
  // from the report without opening the two sources.
  const changed = createSignatureFreezeGate({
    baseline: BASELINE,
    source: fixture("changed.setu"),
  }).run();
  assert.equal(changed.ok, false);
  assert.deepEqual(changed.evidence, [
    "changed scale: fn scale(value: float, factor: float) -> float => fn scale(value: float, factor: int) -> float",
  ]);
  assert.deepEqual(changed.changed, [
    {
      name: "scale",
      before: "fn scale(value: float, factor: float) -> float",
      after: "fn scale(value: float, factor: int) -> float",
    },
  ]);
  assert.deepEqual(changed.removed, []);
  assert.deepEqual(changed.unchanged, ["add", "describe", "label"]);

  // An added public signature passes — the freeze stops the API being taken away, not the API
  // growing — and the addition is reported as evidence all the same.
  const added = createSignatureFreezeGate({ baseline: BASELINE, source: fixture("added.setu") }).run();
  assert.equal(added.ok, true);
  assert.deepEqual(added.evidence, ["added sum: fn sum(xs: list[int]) -> int"]);
  assert.deepEqual(added.added, [{ name: "sum", before: null, after: "fn sum(xs: list[int]) -> int" }]);
  assert.deepEqual(added.removed, []);
  assert.deepEqual(added.changed, []);
  assert.deepEqual(added.unchanged, ["add", "describe", "label", "scale"]);

  // A removal and an addition in one source: the gate fails on the removal and still reports
  // both, in name order.
  const both = signatureFreezeGateResult({
    baseline: BASELINE,
    source: fixture("added.setu").replace("pub fn label(n: int) -> string {", "fn label(n: int) -> string {"),
  });
  assert.equal(both.ok, false);
  assert.deepEqual(both.evidence, [
    "removed label: fn label(n: int) -> string",
    "added sum: fn sum(xs: list[int]) -> int",
  ]);
});

// ---- 2. the baseline --------------------------------------------------------------------------

test("gates: the signature baseline is the module's pub fn declarations", () => {
  assert.deepEqual(scanPublicSignatures(fixture("baseline.setu")), {
    baseline: BASELINE_TEXT,
    syntaxErrors: [],
  });

  // A module with no `pub fn` freezes nothing: the list is empty and the source still parses.
  assert.deepEqual(scanPublicSignatures("module empty\n\nfn hidden(n: int) -> int {\n  n\n}\n"), {
    baseline: {},
    syntaxErrors: [],
  });
  assert.deepEqual(scanPublicSignatures(""), { baseline: {}, syntaxErrors: [] });

  // A duplicate name keeps the first declaration in source order: a duplicate is a type-check
  // error, which is the compile gate's business rather than this gate's.
  assert.deepEqual(
    scanPublicSignatures("module dup\n\npub fn f(a: int, b: int) -> int {\n  a\n}\n\npub fn f(a: int) -> int {\n  a\n}\n")
      .baseline,
    { f: "fn f(a: int, b: int) -> int" },
  );

  // The baseline is plain data: the same source text gives a deep-equal list on every run.
  assert.deepEqual(buildSignatureBaseline(fixture("baseline.setu")), BASELINE);
  assert.deepEqual(buildSignatureBaseline(fixture("baseline.setu")), BASELINE);

  // The private helper of the fixture is not in the list, whatever its signature.
  assert.deepEqual(Object.keys(BASELINE).sort(), ["add", "describe", "label", "scale"]);
});

test("gates: the baseline ignores declarations that are not a pub fn", () => {
  // surface.setu has four `pub fn` and, beside them, a private function, a struct, a trait with
  // a signature, and an impl with a method: only the four `pub fn` are public signatures.
  assert.deepEqual(scanPublicSignatures(fixture("surface.setu")), {
    baseline: {
      write: "fn write(text: string) -> int effect[io]",
      fetch: "async fn fetch(url: string) -> string effect[async]",
      identity: "fn identity[T](value: T) -> T",
      pure: "fn pure(n: int) -> int",
    },
    syntaxErrors: [],
  });

  // The same source with `pub` added to a function the baseline did not freeze is an addition;
  // with `pub` removed from a frozen one it is a removal.
  const source = fixture("surface.setu");
  const gate = createSignatureFreezeGate({
    baseline: buildSignatureBaseline(source),
    source: source.replace("fn hidden(n: int) -> int {", "pub fn hidden(n: int) -> int {"),
  });
  const result = gate.run();
  assert.equal(result.ok, true);
  assert.deepEqual(result.evidence, ["added hidden: fn hidden(n: int) -> int"]);

  const narrowed = createSignatureFreezeGate({
    baseline: buildSignatureBaseline(source),
    source: source.replace("pub fn pure(n: int) -> int {", "fn pure(n: int) -> int {"),
  }).run();
  assert.equal(narrowed.ok, false);
  assert.deepEqual(narrowed.evidence, ["removed pure: fn pure(n: int) -> int"]);
});

// ---- 3. the signature text --------------------------------------------------------------------

test("gates: a signature line carries name, generics, parameters, return type and effects", () => {
  const texts = (source: string): Readonly<Record<string, string>> =>
    buildSignatureBaseline(`module m\n\n${source}`);

  // The plain case: the shape the plan gives, `fn add(a: int, b: int) -> int`.
  assert.deepEqual(texts("pub fn add(a: int, b: int) -> int {\n  a\n}\n"), {
    add: "fn add(a: int, b: int) -> int",
  });

  // Every part of the line, one at a time.
  assert.deepEqual(texts("pub fn f() -> int {\n  0\n}\n"), { f: "fn f() -> int" });
  assert.deepEqual(texts("pub fn f[T](value: T) -> T {\n  value\n}\n"), {
    f: "fn f[T](value: T) -> T",
  });
  assert.deepEqual(texts("pub fn f[T: Show](value: T) -> T {\n  value\n}\n"), {
    f: "fn f[T: Show](value: T) -> T",
  });
  assert.deepEqual(texts("pub fn f[T, U](a: T, b: U) -> T {\n  a\n}\n"), {
    f: "fn f[T, U](a: T, b: U) -> T",
  });
  assert.deepEqual(texts("pub fn f(xs: list[int]) -> list[string] {\n  xs\n}\n"), {
    f: "fn f(xs: list[int]) -> list[string]",
  });
  assert.deepEqual(texts("pub fn f(names: list[string]) -> string? {\n  names\n}\n"), {
    f: "fn f(names: list[string]) -> string?",
  });
  assert.deepEqual(texts("pub fn f(g: fn(int) -> string) -> int {\n  0\n}\n"), {
    f: "fn f(g: fn(int)->string) -> int",
  });
  assert.deepEqual(texts("pub async fn f(url: string) -> string effect[async] {\n  url\n}\n"), {
    f: "async fn f(url: string) -> string effect[async]",
  });
  assert.deepEqual(texts("pub fn f(text: string) -> int effect[io, net] {\n  0\n}\n"), {
    f: "fn f(text: string) -> int effect[io, net]",
  });

  // `pub` is not in the line: the baseline holds public functions only.
  assert.equal(buildSignatureBaseline(fixture("baseline.setu")).add?.startsWith("fn "), true);

  // The body is not in the line: two sources that differ only in the body freeze the same text.
  assert.deepEqual(texts("pub fn add(a: int, b: int) -> int {\n  a + b\n}\n"), {
    add: "fn add(a: int, b: int) -> int",
  });
  assert.deepEqual(texts("pub fn add(a: int, b: int) -> int {\n  b - a\n}\n"), {
    add: "fn add(a: int, b: int) -> int",
  });
});

// ---- 4. the comparison ------------------------------------------------------------------------

test("gates: the signature comparison partitions every name", () => {
  const baseline: SignatureBaseline = {
    kept: "fn kept() -> int",
    gone: "fn gone() -> int",
    moved: "fn moved(a: int) -> int",
  };
  const next: SignatureBaseline = {
    kept: "fn kept() -> int",
    moved: "fn moved(a: string) -> int",
    fresh: "fn fresh() -> int",
  };

  assert.deepEqual(compareSignatureBaselines(baseline, next), {
    removed: [{ name: "gone", before: "fn gone() -> int", after: null }],
    changed: [
      {
        name: "moved",
        before: "fn moved(a: int) -> int",
        after: "fn moved(a: string) -> int",
      },
    ],
    added: [{ name: "fresh", before: null, after: "fn fresh() -> int" }],
    unchanged: ["kept"],
  });

  // Every baseline name is in exactly one of the four lists, and the lists are in name order
  // whatever order the records were built in.
  const unordered: SignatureBaseline = {
    zeta: "fn zeta() -> int",
    alpha: "fn alpha() -> int",
    mid: "fn mid() -> int",
  };
  const comparison = compareSignatureBaselines(unordered, {
    zeta: "fn zeta() -> int",
    alpha: "fn alpha(x: int) -> int",
    beta: "fn beta() -> int",
    gamma: "fn gamma() -> int",
  });
  assert.deepEqual(comparison.removed.map((change) => change.name), ["mid"]);
  assert.deepEqual(comparison.changed.map((change) => change.name), ["alpha"]);
  assert.deepEqual(comparison.added.map((change) => change.name), ["beta", "gamma"]);
  assert.deepEqual(comparison.unchanged, ["zeta"]);
  assert.equal(
    comparison.removed.length + comparison.changed.length + comparison.unchanged.length,
    Object.keys(unordered).length,
  );

  // An empty baseline freezes nothing: everything in the new source is an addition, and the
  // gate passes on all of it.
  const fromEmpty = signatureFreezeGateResult({
    baseline: {},
    source: fixture("baseline.setu"),
  });
  assert.equal(fromEmpty.ok, true);
  assert.deepEqual(fromEmpty.added.map((change) => change.name), ["add", "describe", "label", "scale"]);
  assert.deepEqual(fromEmpty.evidence, [
    "added add: fn add(a: int, b: int) -> int",
    "added describe: fn describe(names: list[string]) -> string",
    "added label: fn label(n: int) -> string",
    "added scale: fn scale(value: float, factor: float) -> float",
  ]);

  // A baseline name the new source does not mention at all is a removal, not a silent pass.
  const lost = signatureFreezeGateResult({ baseline: BASELINE, source: "module geometry\n" });
  assert.equal(lost.ok, false);
  assert.deepEqual(lost.evidence, [
    "removed add: fn add(a: int, b: int) -> int",
    "removed describe: fn describe(names: list[string]) -> string",
    "removed label: fn label(n: int) -> string",
    "removed scale: fn scale(value: float, factor: float) -> float",
  ]);
});

// ---- 5. the gate's answer ---------------------------------------------------------------------

test("gates: a source that does not parse fails the gate instead of reporting removals", () => {
  // broken.setu has a syntax error, and the front end still recovers one public signature
  // (`label`) from it. The gate must not report the other three frozen signatures as removed
  // because a brace was missing: it fails, names the codes, and checks nothing.
  const broken = signatureFreezeGateResult({ baseline: BASELINE, source: fixture("broken.setu") });
  assert.equal(broken.ok, false);
  assert.deepEqual(broken.syntaxErrors, ["E2002", "E2006", "E2012", "E2001", "E2901", "E2902"]);
  assert.deepEqual(broken.evidence, [
    "source does not parse: E2002, E2006, E2012, E2001, E2901, E2902",
    "signature freeze not checked: 4 frozen signatures",
  ]);
  assert.deepEqual(broken.removed, []);
  assert.deepEqual(broken.changed, []);
  assert.deepEqual(broken.added, []);
  assert.deepEqual(broken.unchanged, []);

  // The recovered reading is what the scan answers, and it is not the whole module.
  assert.deepEqual(scanPublicSignatures(fixture("broken.setu")).baseline, {
    label: "fn label(n: int) -> string",
  });

  // The gate is pure: the same options answer the same report twice, and the report of a run
  // is not shared between runs.
  const gate = createSignatureFreezeGate({ baseline: BASELINE, source: fixture("broken.setu") });
  const first = gate.run();
  const second = gate.run();
  assert.deepEqual(first, second);
  assert.notEqual(first, second);
  assert.deepEqual(first.evidence, second.evidence);
});

test("gates: the signature-freeze gate is a gate the runner can stop on", () => {
  // The gate is a plain Gate: runGates takes it, runs it after the compile gate, and stops the
  // task on it, so the gate after it is reported not-run rather than run.
  const cleanSource = readFileSync(join(GATES_FIXTURES, "clean.setu"), "utf8");
  const compileGate = createCompileGate(cleanSource);

  const passing = runGates(
    [compileGate, createSignatureFreezeGate({ baseline: BASELINE, source: fixture("added.setu") })],
    { now: () => 0 },
  );
  assert.equal(passing.ok, true);
  assert.equal(passing.failedGate, null);
  assert.deepEqual(
    passing.entries.map((entry) => [entry.name, entry.status]),
    [
      ["compile", "pass"],
      ["signature-freeze", "pass"],
    ],
  );
  assert.deepEqual(passing.entries[1]?.evidence, ["added sum: fn sum(xs: list[int]) -> int"]);

  const failing = runGates(
    [
      compileGate,
      createSignatureFreezeGate({ baseline: BASELINE, source: fixture("changed.setu") }),
      passingGate("review"),
    ],
    { now: () => 0 },
  );
  assert.equal(failing.ok, false);
  assert.equal(failing.failedGate, "signature-freeze");
  assert.deepEqual(
    failing.entries.map((entry) => [entry.name, entry.status]),
    [
      ["compile", "pass"],
      ["signature-freeze", "fail"],
      ["review", "not-run"],
    ],
  );
  assert.deepEqual(failing.entries[2]?.evidence, []);
});

// ---- 6. the report text -----------------------------------------------------------------------

test("gates: the signature-freeze gate's evidence reads as a report line", () => {
  const report = runGates(
    [createSignatureFreezeGate({ baseline: BASELINE, source: fixture("removed.setu") })],
    { now: () => 0 },
  );
  const lines = formatGateReport(report).split("\n");
  assert.equal(lines.length, 1);
  assert.equal(
    lines[0],
    "signature-freeze: fail (0.00 ms) [removed describe: fn describe(names: list[string]) -> string, " +
      "removed label: fn label(n: int) -> string]",
  );

  // A passing gate that changed nothing says what it checked, so "checked and unchanged" is not
  // read as "checked nothing".
  const unchanged = runGates(
    [createSignatureFreezeGate({ baseline: BASELINE, source: fixture("unchanged.setu") })],
    { now: () => 0 },
  );
  assert.equal(
    formatGateReport(unchanged),
    "signature-freeze: pass (0.00 ms) [unchanged: 4 public signatures]",
  );
});
