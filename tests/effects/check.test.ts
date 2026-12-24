/** WP-033 acceptance test — the effect checker (PASS-013, GRAM-008).
 *
 * PASS-013 lists the checks the pass makes — "undeclared effect", "effect in a pure function",
 * "handler mismatch" — and its invariants: "the pass never accepts a program it should reject",
 * "the pass is a pure function of its input", "diagnostics carry a stable code, a cause and a
 * fix". GRAM-008 and the effect reference pages (LANG-086..LANG-095) give the rules the checks
 * follow. This file pins those down.
 *
 * Sections:
 *   1. "effects: effect inference and declared effects" — the acceptance test itself: a function
 *      that declares the effect it uses passes, an undeclared effect is E5001, an effect in a
 *      pure function is E5002, and the computed set is reported per function;
 *   2. the fixture inventory: every `fail-*` fixture reports the code and the detail its name
 *      promises, and every other fixture is clean;
 *   3. the diagnostic records: E5001, E5002, E5003, E5004 and E5008 are the plan's records
 *      verbatim, and every diagnostic the pass emits carries the record of its code;
 *   4. the effect set model: the standard effects, canonical ordering, union, difference,
 *      subset, and user-declared effect names;
 *   5. the checks in detail: async, methods and tasks, chains and recursion, a shadowed `print`,
 *      a lambda body, and the two handler checks;
 *   6. determinism and purity: the same input gives the same result, and the AST is not modified.
 *
 * The fixtures live in tests/fixtures/effects/: `NN-<what>.setu` are clean files and
 * `fail-<what>.setu` must produce the diagnostic their name promises.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import {
  checkEffects,
  checkEffectsSource,
  compareEffectDiagnostics,
  DIAGNOSTIC_RECORDS,
  EFFECT_CODES,
  effectDiagnostic,
  type EffectDiagnostic,
  type EffectDiagnosticCode,
} from "../../src/effects/check.js";
import {
  compareEffectNames,
  difference,
  EFFECT_OPERATIONS,
  effectSetEquals,
  effectSetOf,
  effectSetSize,
  EMPTY_EFFECT_SET,
  formatEffectSet,
  hasEffect,
  isKnownEffect,
  isPure,
  isStandardEffect,
  isSubsetOf,
  STANDARD_EFFECTS,
  unionEffects,
  type EffectSet,
} from "../../src/effects/effects.js";

/** The compiled test runs from dist/tests/effects, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "effects");

/** What one `fail-*` fixture must report: the code, and the detail text. */
interface Expected {
  readonly code: EffectDiagnosticCode;
  readonly detail: string;
}

/** Every `fail-*` fixture and what it must report. A fixture not listed here must be clean. */
const FAIL_FIXTURES: Readonly<Record<string, readonly Expected[]>> = {
  "fail-undeclared-effect.setu": [
    {
      code: "E5001",
      detail: "`main` uses `net` through a call to `fetch`, which its effect clause does not declare.",
    },
  ],
  "fail-undeclared-effect-operation.setu": [
    {
      code: "E5001",
      detail: "`main` uses `io` through `print`, which its effect clause does not declare.",
    },
  ],
  "fail-effect-in-pure.setu": [
    { code: "E5002", detail: "The pure function `shout` performs `io` through `print`." },
  ],
  "fail-pure-calls-impure.setu": [
    {
      code: "E5008",
      detail: "The pure function `report` calls `show`, which has the effect set [io].",
    },
  ],
  "fail-async-not-declared.setu": [
    { code: "E5001", detail: "`load` is `async`, which its effect clause does not declare." },
  ],
  "fail-method-undeclared.setu": [
    {
      code: "E5001",
      detail: "`Counter.bump` uses `io` through `print`, which its effect clause does not declare.",
    },
  ],
  "fail-nested-callee.setu": [
    {
      code: "E5001",
      detail: "`top` uses `time` through a call to `middle`, which its effect clause does not declare.",
    },
  ],
};

/** The computed effect set of the functions of the clean fixtures, per function, in source
 *  order: the name, whether the function is pure, the declared set and the inferred set. */
interface FunctionRow {
  readonly name: string;
  readonly pure: boolean;
  readonly declared: readonly string[];
  readonly inferred: readonly string[];
}

const CLEAN_FUNCTIONS: Readonly<Record<string, readonly FunctionRow[]>> = {
  "01-declared-effect-ok.setu": [
    { name: "greet", pure: false, declared: ["io"], inferred: ["io"] },
  ],
  "02-pure-ok.setu": [
    { name: "add", pure: true, declared: [], inferred: [] },
    { name: "twice", pure: true, declared: [], inferred: [] },
  ],
  "03-declared-effect-through-callee-ok.setu": [
    { name: "fetch", pure: false, declared: ["net"], inferred: [] },
    { name: "main", pure: false, declared: ["net"], inferred: ["net"] },
  ],
  "04-async-declared-ok.setu": [
    { name: "load", pure: false, declared: ["async"], inferred: ["async"] },
  ],
  "05-unused-declared-effect-ok.setu": [
    { name: "label", pure: false, declared: ["io", "net"], inferred: [] },
  ],
  "06-method-effect-ok.setu": [
    { name: "Counter.bump", pure: false, declared: ["io"], inferred: ["io"] },
    { name: "main", pure: false, declared: ["io"], inferred: ["io"] },
  ],
  "07-task-pure-ok.setu": [{ name: "Greeter.twice", pure: true, declared: [], inferred: [] }],
  "08-chain-ok.setu": [
    { name: "leaf", pure: false, declared: ["io"], inferred: ["io"] },
    { name: "middle", pure: false, declared: ["io"], inferred: ["io"] },
    { name: "top", pure: false, declared: ["io"], inferred: ["io"] },
  ],
};

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function codes(diagnostics: readonly EffectDiagnostic[]): readonly string[] {
  return diagnostics.map((diagnostic) => diagnostic.code);
}

// ---- 1. the acceptance test ------------------------------------------------------------------

test("effects: effect inference and declared effects", () => {
  // A function that declares the effect it uses passes: `greet` prints, and declares `io`.
  const declared = checkEffectsSource(fixture("01-declared-effect-ok.setu"));
  assert.deepEqual(codes(declared.diagnostics), []);
  assert.equal(declared.functions.length, 1);
  const greet = declared.functions[0];
  assert.ok(greet !== undefined);
  assert.equal(greet.name, "greet");
  assert.equal(greet.pure, false);
  assert.deepEqual(greet.declared.names, ["io"]);
  assert.deepEqual(greet.inferred.names, ["io"]);
  assert.deepEqual(greet.missing.names, []);

  // An undeclared effect is E5001: `main` declares `io` but reaches `net` through `fetch`.
  const undeclared = checkEffectsSource(fixture("fail-undeclared-effect.setu"));
  assert.deepEqual(codes(undeclared.diagnostics), ["E5001"]);
  const e5001 = undeclared.diagnostics[0];
  assert.ok(e5001 !== undefined);
  assert.equal(e5001.title, "Undeclared effect used");
  assert.equal(e5001.cause, "A function calls an effectful operation it does not declare.");
  assert.equal(e5001.fix, "Add the effect to the function's effect list.");
  assert.equal(
    e5001.detail,
    "`main` uses `net` through a call to `fetch`, which its effect clause does not declare.",
  );
  // The computed set is reported per function: `fetch` promises `net` and performs nothing,
  // `main` is computed to perform `net` and misses it.
  const main = undeclared.functions.find((fn) => fn.name === "main");
  assert.ok(main !== undefined);
  assert.deepEqual(main.declared.names, ["io"]);
  assert.deepEqual(main.inferred.names, ["net"]);
  assert.deepEqual(main.missing.names, ["net"]);
  const fetch = undeclared.functions.find((fn) => fn.name === "fetch");
  assert.ok(fetch !== undefined);
  assert.deepEqual(fetch.declared.names, ["net"]);
  assert.deepEqual(fetch.inferred.names, []);

  // An effect in a pure function is E5002: `shout` has no clause, and `print` is `io`.
  const pure = checkEffectsSource(fixture("fail-effect-in-pure.setu"));
  assert.deepEqual(codes(pure.diagnostics), ["E5002"]);
  const e5002 = pure.diagnostics[0];
  assert.ok(e5002 !== undefined);
  assert.equal(e5002.title, "Effect in a pure function");
  assert.equal(e5002.cause, "A pure function performs an effect.");
  assert.equal(e5002.fix, "Remove pure, or move the effectful call out.");
  assert.equal(e5002.detail, "The pure function `shout` performs `io` through `print`.");
  const shout = pure.functions[0];
  assert.ok(shout !== undefined);
  assert.equal(shout.pure, true);
  assert.deepEqual(shout.declared.names, []);
  assert.deepEqual(shout.inferred.names, ["io"]);

  // A pure function that calls an impure function is E5008.
  const impure = checkEffectsSource(fixture("fail-pure-calls-impure.setu"));
  assert.deepEqual(codes(impure.diagnostics), ["E5008"]);
  const e5008 = impure.diagnostics[0];
  assert.ok(e5008 !== undefined);
  assert.equal(e5008.title, "pure function calls an impure function");
  assert.equal(e5008.cause, "A call inside a pure function is not pure.");
  assert.equal(e5008.fix, "Remove pure or inline the pure part.");

  // A clean pure file reports no diagnostic and an empty set for each function.
  const clean = checkEffectsSource(fixture("02-pure-ok.setu"));
  assert.deepEqual(codes(clean.diagnostics), []);
  assert.deepEqual(
    clean.functions.map((fn) => [fn.name, fn.pure, fn.inferred.names.length]),
    [
      ["add", true, 0],
      ["twice", true, 0],
    ],
  );

  // Every fixture parses and resolves cleanly: the diagnostics under test are the effect
  // checker's alone, not a syntax error wearing an E50xx code.
  for (const name of readdirSync(FIXTURES).sort()) {
    const result = checkEffectsSource(fixture(name));
    assert.deepEqual(result.frontendDiagnostics, [], `${name} has frontend diagnostics`);
  }
});

// ---- 2. the fixture inventory ----------------------------------------------------------------

test("effects: the fixture inventory", () => {
  const files = readdirSync(FIXTURES).sort();
  assert.ok(files.length > 0);
  for (const name of files) {
    const result = checkEffectsSource(fixture(name));
    const expected = FAIL_FIXTURES[name];
    if (expected === undefined) {
      assert.deepEqual(
        result.diagnostics.map((d) => `${d.code} ${d.detail}`),
        [],
        `${name} should be clean`,
      );
      const rows = CLEAN_FUNCTIONS[name];
      assert.ok(rows !== undefined, `${name} is in neither FAIL_FIXTURES nor CLEAN_FUNCTIONS`);
      assert.deepEqual(
        result.functions.map((fn) => ({
          name: fn.name,
          pure: fn.pure,
          declared: [...fn.declared.names],
          inferred: [...fn.inferred.names],
        })),
        rows,
        `${name} reports the wrong per-function sets`,
      );
      for (const fn of result.functions) {
        assert.deepEqual(fn.missing.names, [], `${name}: ${fn.name} misses an effect`);
      }
    } else {
      assert.deepEqual(
        result.diagnostics.map((d) => ({ code: d.code, detail: d.detail })),
        expected.map((e) => ({ code: e.code, detail: e.detail })),
        `${name} reports the wrong diagnostics`,
      );
      for (const diagnostic of result.diagnostics) {
        assert.equal(diagnostic.severity, "error");
      }
    }
  }
});

// ---- 3. the diagnostic records ---------------------------------------------------------------

test("effects: the records are the plan's verbatim", () => {
  assert.deepEqual(EFFECT_CODES, ["E5001", "E5002", "E5003", "E5004", "E5008"]);
  assert.deepEqual(
    { ...DIAGNOSTIC_RECORDS.E5001 },
    {
      code: "E5001",
      severity: "error",
      title: "Undeclared effect used",
      cause: "A function calls an effectful operation it does not declare.",
      fix: "Add the effect to the function's effect list.",
    },
  );
  assert.deepEqual(
    { ...DIAGNOSTIC_RECORDS.E5002 },
    {
      code: "E5002",
      severity: "error",
      title: "Effect in a pure function",
      cause: "A pure function performs an effect.",
      fix: "Remove pure, or move the effectful call out.",
    },
  );
  assert.deepEqual(
    { ...DIAGNOSTIC_RECORDS.E5003 },
    {
      code: "E5003",
      severity: "error",
      title: "Unknown effect in the handler",
      cause: "A handle block names an effect that is not declared.",
      fix: "Declare the effect or fix the name.",
    },
  );
  assert.deepEqual(
    { ...DIAGNOSTIC_RECORDS.E5004 },
    {
      code: "E5004",
      severity: "error",
      title: "Handler for an effect that is not used",
      cause: "A handle block installs a handler no call uses.",
      fix: "Remove the handler.",
    },
  );
  assert.deepEqual(
    { ...DIAGNOSTIC_RECORDS.E5008 },
    {
      code: "E5008",
      severity: "error",
      title: "pure function calls an impure function",
      cause: "A call inside a pure function is not pure.",
      fix: "Remove pure or inline the pure part.",
    },
  );
  // Every code has a record, and the record's code is its key.
  for (const code of EFFECT_CODES) {
    assert.equal(DIAGNOSTIC_RECORDS[code].code, code);
    assert.equal(DIAGNOSTIC_RECORDS[code].severity, "error");
    assert.ok(DIAGNOSTIC_RECORDS[code].title.length > 0);
    assert.ok(DIAGNOSTIC_RECORDS[code].cause.length > 0);
    assert.ok(DIAGNOSTIC_RECORDS[code].fix.length > 0);
  }
});

test("effects: every diagnostic carries the record of its code", () => {
  for (const name of readdirSync(FIXTURES).sort()) {
    const result = checkEffectsSource(fixture(name));
    for (const diagnostic of result.diagnostics) {
      const record = DIAGNOSTIC_RECORDS[diagnostic.code];
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.cause, record.cause);
      assert.equal(diagnostic.fix, record.fix);
      assert.equal(diagnostic.severity, record.severity);
      assert.ok(diagnostic.detail.length > 0, `${name}: an empty detail`);
      assert.deepEqual(
        { ...effectDiagnostic(diagnostic.code, diagnostic.span, diagnostic.detail) },
        { ...diagnostic },
      );
    }
  }
});

// ---- 4. the effect set model -----------------------------------------------------------------

test("effects: the standard effects and their order", () => {
  assert.deepEqual([...STANDARD_EFFECTS], ["io", "net", "fs", "db", "time", "random", "async"]);
  for (const name of STANDARD_EFFECTS) assert.equal(isStandardEffect(name), true);
  assert.equal(isStandardEffect("telemetry"), false);
  assert.equal(isKnownEffect("io"), true);
  assert.equal(isKnownEffect("telemetry"), false);
  assert.equal(isKnownEffect("telemetry", ["telemetry"]), true);
  // The prelude operation table: `print` is `io`.
  assert.deepEqual([...EFFECT_OPERATIONS], [["print", "io"]]);
});

test("effects: union, difference, subset and canonical ordering", () => {
  // A set is unique and sorted: the standard effects in the fixed order, then user names.
  const set = effectSetOf(["net", "io", "net", "telemetry", "async", "audit", "io"]);
  assert.deepEqual(set.names, ["io", "net", "async", "audit", "telemetry"]);
  assert.equal(effectSetSize(set), 5);
  assert.equal(isPure(set), false);
  assert.equal(isPure(EMPTY_EFFECT_SET), true);
  assert.deepEqual(EMPTY_EFFECT_SET.names, []);

  // Ordering is total and stable, whichever way the names arrive.
  assert.deepEqual(effectSetOf(["telemetry", "io"]).names, effectSetOf(["io", "telemetry"]).names);
  assert.deepEqual(effectSetOf(["net", "io"]).names, ["io", "net"]);
  assert.ok(compareEffectNames("io", "net") < 0);
  assert.ok(compareEffectNames("net", "io") > 0);
  assert.ok(compareEffectNames("io", "telemetry") < 0);
  assert.ok(compareEffectNames("audit", "telemetry") < 0);
  assert.equal(compareEffectNames("io", "io"), 0);

  // Union.
  const union = unionEffects(effectSetOf(["io"]), effectSetOf(["net", "io"]), effectSetOf(["audit"]));
  assert.deepEqual(union.names, ["io", "net", "audit"]);
  assert.deepEqual(unionEffects().names, []);
  assert.deepEqual(unionEffects(EMPTY_EFFECT_SET, EMPTY_EFFECT_SET).names, []);

  // Difference: `inferred \ declared`.
  const missing = difference(effectSetOf(["io", "net", "async"]), effectSetOf(["io"]));
  assert.deepEqual(missing.names, ["net", "async"]);
  assert.deepEqual(difference(effectSetOf(["io"]), effectSetOf(["io"])).names, []);

  // Subset and membership.
  assert.equal(isSubsetOf(effectSetOf(["io"]), effectSetOf(["net", "io"])), true);
  assert.equal(isSubsetOf(effectSetOf(["io", "db"]), effectSetOf(["net", "io"])), false);
  assert.equal(isSubsetOf(EMPTY_EFFECT_SET, effectSetOf(["io"])), true);
  assert.equal(hasEffect(effectSetOf(["io"]), "io"), true);
  assert.equal(hasEffect(effectSetOf(["io"]), "net"), false);

  // Equality, rendering, and the frozen result.
  assert.equal(effectSetEquals(effectSetOf(["io", "net"]), effectSetOf(["net", "io"])), true);
  assert.equal(effectSetEquals(effectSetOf(["io"]), effectSetOf(["io", "net"])), false);
  assert.equal(formatEffectSet(effectSetOf(["net", "io"])), "[io, net]");
  assert.equal(formatEffectSet(EMPTY_EFFECT_SET), "[]");
  assert.equal(Object.isFrozen(set), true);
  assert.equal(Object.isFrozen(set.names), true);

  // The same names always give the same array, whatever the input order.
  const a: EffectSet = effectSetOf(["time", "io", "fs"]);
  const b: EffectSet = effectSetOf(["fs", "time", "io"]);
  assert.deepEqual(a, b);
});

// ---- 5. the checks in detail -----------------------------------------------------------------

test("effects: async functions", () => {
  // `async fn` performs `async`; a clause that lists it passes (04), one that omits it is E5001.
  const declared = checkEffectsSource(fixture("04-async-declared-ok.setu"));
  assert.deepEqual(codes(declared.diagnostics), []);
  assert.deepEqual(declared.functions[0]?.inferred.names, ["async"]);

  const missing = checkEffectsSource(fixture("fail-async-not-declared.setu"));
  assert.deepEqual(codes(missing.diagnostics), ["E5001"]);
  assert.equal(
    missing.diagnostics[0]?.detail,
    "`load` is `async`, which its effect clause does not declare.",
  );

  // `async fn` with no clause at all is a pure function performing an effect: E5002.
  const pure = checkEffectsSource("async fn f() -> int {\n  0\n}\n");
  assert.deepEqual(codes(pure.diagnostics), ["E5002"]);
  assert.equal(pure.diagnostics[0]?.detail, "The pure function `f` is `async`.");
  assert.deepEqual(pure.functions[0]?.inferred.names, ["async"]);
});

test("effects: methods and tasks", () => {
  // An impl method is checked like any function and its effects reach a member call.
  const clean = checkEffectsSource(fixture("06-method-effect-ok.setu"));
  assert.deepEqual(codes(clean.diagnostics), []);
  assert.deepEqual(
    clean.functions.map((fn) => fn.name),
    ["Counter.bump", "main"],
  );
  assert.deepEqual(clean.functions[1]?.inferred.names, ["io"]);

  const fail = checkEffectsSource(fixture("fail-method-undeclared.setu"));
  assert.deepEqual(codes(fail.diagnostics), ["E5001"]);
  assert.equal(
    fail.diagnostics[0]?.detail,
    "`Counter.bump` uses `io` through `print`, which its effect clause does not declare.",
  );

  // A task has no effect clause, so it is pure; a clean task is reported and silent.
  const task = checkEffectsSource(fixture("07-task-pure-ok.setu"));
  assert.deepEqual(codes(task.diagnostics), []);
  assert.deepEqual(task.functions[0]?.name, "Greeter.twice");
  assert.equal(task.functions[0]?.pure, true);

  // A task that prints is E5002: the task is pure and `print` is `io`.
  const taskPrints = checkEffectsSource(
    "agent A {\n  task t(n: int) -> int {\n    print(n)\n    n\n  }\n}\n",
  );
  assert.deepEqual(codes(taskPrints.diagnostics), ["E5002"]);
  assert.equal(taskPrints.diagnostics[0]?.detail, "The pure function `A.t` performs `io` through `print`.");
});

test("effects: a call chain, recursion and mutual recursion", () => {
  // A chain of three: the effect reaches the top through the middle.
  const chain = checkEffectsSource(fixture("08-chain-ok.setu"));
  assert.deepEqual(codes(chain.diagnostics), []);
  assert.deepEqual(
    chain.functions.map((fn) => [fn.name, [...fn.inferred.names]]),
    [
      ["leaf", ["io"]],
      ["middle", ["io"]],
      ["top", ["io"]],
    ],
  );

  // The same chain with the top declaring the wrong effect is E5001.
  const fail = checkEffectsSource(fixture("fail-nested-callee.setu"));
  assert.deepEqual(codes(fail.diagnostics), ["E5001"]);
  assert.equal(
    fail.diagnostics[0]?.detail,
    "`top` uses `time` through a call to `middle`, which its effect clause does not declare.",
  );

  // A recursive function converges: `f` prints and calls itself, so its set is `io` once.
  const recursive = checkEffectsSource(
    "fn f(n: int) -> int effect[io] {\n  if n > 0 {\n    print(n)\n    f(n - 1)\n  }\n  0\n}\n",
  );
  assert.deepEqual(codes(recursive.diagnostics), []);
  assert.deepEqual(recursive.functions[0]?.inferred.names, ["io"]);

  // Mutual recursion converges too: `a` calls `b`, which prints, and `b` calls `a`.
  const mutual = checkEffectsSource(
    "fn a(n: int) -> int effect[io] {\n  b(n)\n}\nfn b(n: int) -> int effect[io] {\n  print(n)\n  a(n)\n}\n",
  );
  assert.deepEqual(codes(mutual.diagnostics), []);
  assert.deepEqual(
    mutual.functions.map((fn) => [fn.name, [...fn.inferred.names]]),
    [
      ["a", ["io"]],
      ["b", ["io"]],
    ],
  );

  // A call to a function declared further down the file still reaches it.
  const forward = checkEffectsSource(
    "fn main() -> int effect[io] {\n  helper()\n}\nfn helper() -> int effect[net] {\n  0\n}\n",
  );
  assert.deepEqual(codes(forward.diagnostics), ["E5001"]);
  assert.equal(
    forward.diagnostics[0]?.detail,
    "`main` uses `net` through a call to `helper`, which its effect clause does not declare.",
  );
});

test("effects: a local function shadows the prelude print", () => {
  // A user function named `print` is not the prelude operation: its own body decides.
  const shadowed = checkEffectsSource(
    "fn print(n: int) -> int {\n  n\n}\nfn main() -> int {\n  print(1)\n}\n",
  );
  assert.deepEqual(codes(shadowed.diagnostics), []);
  assert.deepEqual(
    shadowed.functions.map((fn) => [fn.name, [...fn.inferred.names]]),
    [
      ["print", []],
      ["main", []],
    ],
  );

  // And a user `print` with an effect clause is `io` for its caller: `main` is pure and calls
  // it, so E5008 — the call is a `call` site, never the prelude `operation`.
  const impure = checkEffectsSource(
    "fn print(n: int) -> int effect[io] {\n  print(n)\n  n\n}\nfn main() -> int {\n  print(1)\n}\n",
  );
  assert.deepEqual(codes(impure.diagnostics), ["E5008"]);
  assert.equal(
    impure.diagnostics[0]?.detail,
    "The pure function `main` calls `print`, which has the effect set [io].",
  );
  assert.deepEqual(
    impure.functions.map((fn) => [fn.name, [...fn.inferred.names], fn.sites.map((s) => s.kind)]),
    [
      ["print", ["io"], ["call"]],
      ["main", ["io"], ["call"]],
    ],
  );
});

test("effects: a lambda body counts for the enclosing function", () => {
  const result = checkEffectsSource(
    "fn f() -> int {\n  let g = fn(x: int) { print(x) }\n  0\n}\n",
  );
  assert.deepEqual(codes(result.diagnostics), ["E5002"]);
  assert.equal(result.diagnostics[0]?.detail, "The pure function `f` performs `io` through `print`.");
  assert.deepEqual(result.functions[0]?.inferred.names, ["io"]);
});

test("effects: user-declared effects and the handler checks", () => {
  // A user-declared effect name is an ordinary name in the model; the clause must still list
  // every standard effect the body uses.
  const userEffect = checkEffectsSource("fn f() -> int effect[telemetry] {\n  print(\"x\")\n  0\n}\n");
  assert.deepEqual(codes(userEffect.diagnostics), ["E5001"]);
  assert.deepEqual(userEffect.functions[0]?.declared.names, ["telemetry"]);
  assert.deepEqual(userEffect.functions[0]?.inferred.names, ["io"]);

  // With a matching clause the same function is clean.
  const clean = checkEffectsSource("fn f() -> int effect[io, telemetry] {\n  print(\"x\")\n  0\n}\n");
  assert.deepEqual(codes(clean.diagnostics), []);
  assert.deepEqual(clean.functions[0]?.declared.names, ["io", "telemetry"]);

  // Handlers: `io` is used and known (clean), `net` is known but unused (E5004), `bogus` is
  // unknown (E5003), and `telemetry` is unused but declared (E5004, not E5003).
  const source = "fn main() -> int effect[io] {\n  print(\"x\")\n  0\n}\n";
  const handled = checkEffectsSource(source, {
    declaredEffects: ["telemetry"],
    handlers: [
      { effect: "io", span: { start: 10, end: 12 } },
      { effect: "net", span: { start: 20, end: 22 } },
      { effect: "bogus", span: { start: 30, end: 32 } },
      { effect: "telemetry", span: { start: 40, end: 42 } },
    ],
  });
  assert.deepEqual(
    handled.diagnostics.map((d) => [d.code, d.span.start, d.detail]),
    [
      [
        "E5004",
        20,
        "A handler for `net` is installed, but no function in this file uses `net`.",
      ],
      ["E5003", 30, "A handler names `bogus`, which is not a declared effect."],
      [
        "E5004",
        40,
        "A handler for `telemetry` is installed, but no function in this file uses `telemetry`.",
      ],
    ],
  );
  assert.equal(handled.diagnostics[1]?.title, "Unknown effect in the handler");
  assert.equal(handled.diagnostics[0]?.title, "Handler for an effect that is not used");

  // With no handlers the pass reports no handler diagnostic at all.
  assert.deepEqual(codes(checkEffectsSource(source).diagnostics), []);
});

// ---- 6. determinism, purity, and the reported sites -----------------------------------------

test("effects: the computed set is reported per function with its sites", () => {
  const result = checkEffectsSource(fixture("fail-undeclared-effect.setu"));
  const main = result.functions.find((fn) => fn.name === "main");
  assert.ok(main !== undefined);
  assert.deepEqual(main.sites, [
    {
      effect: "net",
      kind: "call",
      span: main.sites[0]?.span,
      via: "fetch",
    },
  ]);
  assert.equal(main.sites[0]?.kind, "call");
  assert.equal(main.sites[0]?.via, "fetch");
  // The site's span is the span of the call `fetch("https://example.com")`.
  const text = fixture("fail-undeclared-effect.setu");
  const span = main.sites[0]?.span;
  assert.ok(span !== undefined);
  assert.equal(text.slice(span.start, span.end), 'fetch("https://example.com")');

  // A function with two sites reports both, in source order, each with its own kind.
  const two = checkEffectsSource(
    "fn helper() -> int effect[net] {\n  0\n}\nfn main() -> int effect[io, net] {\n  print(\"a\")\n  helper()\n}\n",
  );
  assert.deepEqual(codes(two.diagnostics), []);
  const mainTwo = two.functions.find((fn) => fn.name === "main");
  assert.ok(mainTwo !== undefined);
  assert.deepEqual(
    mainTwo.sites.map((site) => [site.effect, site.kind, site.via]),
    [
      ["io", "operation", "print"],
      ["net", "call", "helper"],
    ],
  );
  assert.ok((mainTwo.sites[0]?.span.start ?? 0) < (mainTwo.sites[1]?.span.start ?? 0));
  // `missing` is the difference between the computed and the declared set: empty here.
  assert.deepEqual(mainTwo.missing.names, []);
});

test("effects: determinism and purity", () => {
  // The same source gives the same result, twice, with the same ordering.
  for (const name of readdirSync(FIXTURES).sort()) {
    const source = fixture(name);
    const first = checkEffectsSource(source);
    const second = checkEffectsSource(source);
    assert.deepEqual(first.functions, second.functions);
    assert.deepEqual(first.diagnostics, second.diagnostics);
    assert.deepEqual(
      first.diagnostics.map((d) => `${d.span.start}:${d.code}:${d.detail}`),
      second.diagnostics.map((d) => `${d.span.start}:${d.code}:${d.detail}`),
    );
  }

  // The pass does not modify the AST it is given, and holds no state between runs.
  const source = fixture("fail-undeclared-effect.setu");
  const lexed = lex(source);
  const ast = lower(parse(lexed.tokens).tree).ast;
  const before = JSON.stringify(ast);
  const resolution = resolveNames(ast);
  const resolutionBefore = JSON.stringify(resolution.bindings);
  const first = checkEffects(ast, { resolution });
  const second = checkEffects(ast, { resolution });
  assert.equal(JSON.stringify(ast), before);
  assert.equal(JSON.stringify(resolution.bindings), resolutionBefore);
  assert.deepEqual(first.diagnostics, second.diagnostics);
  assert.equal(first.ast, ast);

  // The diagnostics are in the documented order: span start, span end, code, detail.
  const unsorted = [...first.diagnostics].reverse();
  assert.deepEqual(
    unsorted.sort(compareEffectDiagnostics).map((d) => d.code),
    first.diagnostics.map((d) => d.code),
  );

  // Without a resolution the pass still works: it falls back to the names the file declares.
  const bare = checkEffects(ast);
  assert.deepEqual(bare.diagnostics, first.diagnostics);
  assert.deepEqual(bare.functions, first.functions);
});

test("effects: the plan's two invariants on the diagnostics themselves", () => {
  // "Diagnostics carry a stable code, a cause and a fix" — every code the pass can report has a
  // record, and no diagnostic is built outside the table.
  const seen = new Set<string>();
  for (const name of readdirSync(FIXTURES).sort()) {
    for (const diagnostic of checkEffectsSource(fixture(name)).diagnostics) {
      seen.add(diagnostic.code);
      assert.ok(EFFECT_CODES.includes(diagnostic.code));
      assert.equal(typeof diagnostic.detail, "string");
      assert.ok(diagnostic.span.end >= diagnostic.span.start);
    }
  }
  assert.deepEqual([...seen].sort(), ["E5001", "E5002", "E5008"]);
  // E5003 and E5004 are reachable only through the handler list (see the handler test above).
  assert.deepEqual([...seen, "E5003", "E5004"].sort(), [...EFFECT_CODES].sort());
});
