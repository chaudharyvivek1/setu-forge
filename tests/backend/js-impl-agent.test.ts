/** Audit P2 acceptance test — `impl` methods and `agent` blocks on the JavaScript backend.
 *
 * `impl` and `agent` used to parse and type check but stop at the backend with E8901. This
 * package emits them: an `impl` method becomes a method on the struct type's prototype, so
 * `p.get()` in Setu emits `p.get()` in JavaScript and runs with `p` as the receiver, and an
 * `agent` block becomes a module-level descriptor object holding its name, tools, budget and its
 * tasks and functions. The fixtures live in `tests/fixtures/js-impl-agent/`:
 *
 *   01-impl.setu   an impl block: methods with a `self` receiver, an associated function
 *                  (`Point.origin()`), a receiver mutated in place, structural equality
 *   02-agent.setu  an agent block: tools, budget, one function and two tasks, one task calling
 *                  another by name
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: compile through the whole pipeline, run the emitted JavaScript under
 *      node and assert what it prints;
 *   3. the emitted text shape of an impl block and of an agent block;
 *   4. the runtime: a method is a prototype property, so it is not a field of the record, not
 *      part of its equality and not part of its printed form;
 *   5. diagnostics: what the backend still refuses with E8901, and the records behind E8901 and
 *      E8907;
 *   6. determinism: the same module emits byte-identical text twice.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { emitJsModule, JS_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/js/emit.js";
import { compileToJs } from "../../src/conformance/runner.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "js-impl-agent");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = ["01-impl.setu", "02-agent.setu"];

/** What each fixture prints on its own, one line per `print`, without the trailing newline.
 *  `02-agent.setu` prints nothing: no Setu expression names an agent descriptor yet (see
 *  `AGENT_PROBE`), so the agent fixture is run through that probe instead. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-impl.setu": [
    "3",
    "Point { x: 13, y: 4 }",
    "Point { x: 0, y: 0 }",
    "4",
    "4",
    "true",
    "true",
  ].join("\n"),
  "02-agent.setu": "",
};

/** The text each fixture's emitted JavaScript must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-impl.setu": [
    'const Point = __setu.structType("Point", ["x", "y"]);',
    "// ---- impl blocks ----",
    "// impl Point",
    '__setu.method(Point, "get", function (self) {',
    "return self.x;",
    '__setu.method(Point, "plus", function (self, dx) {',
    "return Point(self.x + dx, self.y);",
    "self.x = self.x + 1;",
    // An associated function has no receiver, so it sits on the factory itself.
    "Point.origin = function () {",
    "print(p.get());",
    "print(Point.origin());",
  ],
  "02-agent.setu": [
    "// agent Reviewer",
    'const Reviewer = __setu.agent("Reviewer", (() => {',
    "function score(n) {",
    "return n * 2;",
    "function review(diff) {",
    "return score(diff) + 1;",
    "function twice(diff) {",
    'tools: ["read_source", "run_tests"],',
    "budget: { tokens: 20000, calls: 40, seconds: 120 },",
    "tasks: { review: review, twice: twice },",
    "fns: { score: score },",
  ],
};

/** What the agent descriptor holds, read by JavaScript appended to the emitted module. No Setu
 *  expression names an agent descriptor yet (an agent block declares no value in the type
 *  system), so the descriptor is reached from the JavaScript side of the same module. */
const AGENT_PROBE = [
  "print(Reviewer.name);",
  "print(Reviewer.tools);",
  "print(Reviewer.budget.tokens);",
  "print(Reviewer.budget.calls);",
  "print(Reviewer.budget.seconds);",
  "print(Reviewer.tasks.review(4));",
  "print(Reviewer.tasks.twice(4));",
  "print(Reviewer.fns.score(5));",
  "print(Object.isFrozen(Reviewer));",
  "",
].join("\n");

/** What the probe above prints. */
const AGENT_PROBE_OUTPUT = [
  "Reviewer",
  '["read_source", "run_tests"]',
  "20000",
  "40",
  "120",
  "9",
  "18",
  "10",
  "true",
  "",
].join("\n");

/** Lex, parse, lower to an AST and lower to an HIR module: every step must be clean. */
function hirOf(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the source must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower to an AST clean");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics, [], "the source must lower to an HIR clean");
  return hir.hir;
}

/** Compile one fixture by name through the whole pipeline the compiler has, and require it to
 *  be clean: no lexer, parser, lowering, name-resolution, type or emission diagnostic. */
function compileFixture(name: string): string {
  const source = readFileSync(join(FIXTURES, name), "utf8");
  const result = compileToJs(source);
  assert.deepEqual(
    result.diagnosticCodes,
    [],
    `${name} must compile with no diagnostic: ${JSON.stringify(result.diagnosticCodes)}`,
  );
  assert.ok(result.emitted, `${name} must be emitted`);
  return result.code;
}

/** Compile one source text with the emitter alone, so a source the type checker refuses still
 *  reaches the backend (the diagnostics under test are the backend's own). */
function emitOnly(source: string) {
  return emitJsModule(hirOf(source));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-js-impl-agent-"));

/** Write emitted JavaScript to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.mjs`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** Run one emitted module under node and return its standard output. */
function runModule(path: string): string {
  return execFileSync(process.execPath, [path], { encoding: "utf8" });
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("js backend: the impl and agent fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
    assert.ok(name in EXPECTED_OUTPUT, `${name} must have an expected output`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("js backend: impl methods and agent blocks", async (t) => {
  await t.test("the emitted JavaScript contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const code = compileFixture(name);
      for (const text of EXPECTED_TEXT[name] ?? []) {
        assert.ok(code.includes(text), `${name} must emit ${JSON.stringify(text)}`);
      }
    }
  });

  await t.test("the emitted JavaScript runs under node and prints what it should", () => {
    for (const name of FIXTURE_NAMES) {
      const path = writeModule(name, compileFixture(name));
      // `node --check` first: the emitted text must be a well-formed module on its own.
      execFileSync(process.execPath, ["--check", path], { encoding: "utf8" });
      assert.equal(
        runModule(path).replace(/\n$/, ""),
        EXPECTED_OUTPUT[name],
        `${name} must print what the fixture says it prints`,
      );
    }
  });

  await t.test("the agent descriptor holds its name, tools, budget, tasks and functions", () => {
    const path = writeModule("02-agent-probe", `${compileFixture("02-agent.setu")}${AGENT_PROBE}`);
    assert.equal(runModule(path), AGENT_PROBE_OUTPUT);
  });

  await t.test("a method call type checks and runs with the receiver as self", () => {
    // The smallest form the audit names: `self.x` read through a method call on a value.
    const result = compileToJs(
      [
        "struct P {",
        "  x: int",
        "}",
        "",
        "impl P {",
        "  fn get(self: P) -> int {",
        "    return self.x",
        "  }",
        "}",
        "",
        "print(P(3).get())",
        "",
      ].join("\n"),
    );
    assert.deepEqual(result.diagnosticCodes, []);
    const path = writeModule("impl-call", result.code);
    assert.equal(runModule(path), "3\n");
  });

  await t.test("an impl block may be written above the struct it implements", () => {
    // The impl is emitted after every declaration, so the factory is bound when it is installed.
    const result = compileToJs(
      [
        "impl P {",
        "  fn get(self: P) -> int {",
        "    return self.x",
        "  }",
        "}",
        "",
        "struct P {",
        "  x: int",
        "}",
        "",
        "print(P(7).get())",
        "",
      ].join("\n"),
    );
    assert.deepEqual(result.diagnosticCodes, []);
    const path = writeModule("impl-before-struct", result.code);
    assert.equal(runModule(path), "7\n");
  });

  await t.test("a trait impl's methods are emitted while the trait itself is E8901", () => {
    const result = emitOnly(
      [
        "trait Show {",
        "  fn show(self: Point) -> string",
        "}",
        "",
        "struct Point {",
        "  x: int",
        "}",
        "",
        "impl Show for Point {",
        "  fn show(self: Point) -> string {",
        '    return "point"',
        "  }",
        "}",
        "",
        "print(Point(1).show())",
        "",
      ].join("\n"),
    );
    // The trait declaration has no JavaScript form; the impl's method is emitted.
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8901"],
    );
    assert.ok(result.code.includes('__setu.method(Point, "show", function (self) {'));
    const path = writeModule("trait-impl", result.code);
    assert.equal(runModule(path), "point\n");
  });
});

// ---- 3. the emitted text shape ---------------------------------------------------------------

test("js backend: an impl block is emitted as methods on the struct type", () => {
  const code = compileFixture("01-impl.setu");
  // The struct is still a factory over a plain record; the methods come after the declarations.
  assert.ok(code.includes('const Point = __setu.structType("Point", ["x", "y"]);'));
  assert.ok(code.indexOf("// ---- impl blocks ----") > code.indexOf("const Point = "));
  assert.ok(code.indexOf("// ---- impl blocks ----") < code.indexOf("// ---- module initialiser ----"));
  // A method with a receiver keeps its Setu signature, `self` first.
  assert.ok(code.includes('__setu.method(Point, "bump", function (self) {'));
  // A method without a receiver is an associated function on the factory.
  assert.ok(code.includes("Point.origin = function () {"));
  assert.ok(!code.includes('__setu.method(Point, "origin"'));
  // The call sites are untouched: JavaScript resolves the method on the prototype.
  assert.ok(code.includes("print(p.get());"));
  assert.ok(code.includes("print(p.plus(10));"));
  assert.ok(code.includes("print(Point.origin());"));
});

test("js backend: an agent block is emitted as one module-level descriptor", () => {
  const code = compileFixture("02-agent.setu");
  assert.ok(code.includes('const Reviewer = __setu.agent("Reviewer", (() => {'));
  // The agent's functions live inside the closure, so a task that calls a sibling task resolves.
  assert.ok(code.includes("function review(diff) {"));
  assert.ok(code.includes("return review(diff) + review(diff);"));
  // The tools are the declared names, the budget is the declared caps as numbers.
  assert.ok(code.includes('tools: ["read_source", "run_tests"],'));
  assert.ok(code.includes("budget: { tokens: 20000, calls: 40, seconds: 120 },"));
  // No E8901 is reported for an agent block any more.
  assert.deepEqual(emitOnly(readFileSync(join(FIXTURES, "02-agent.setu"), "utf8")).diagnostics, []);
});

test("js backend: an agent with only a budget emits an empty tools list", () => {
  const result = emitOnly(
    ["agent Solo {", "  budget: { tokens: 5 }", "}", ""].join("\n"),
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes('const Solo = __setu.agent("Solo", (() => {'));
  assert.ok(result.code.includes("tools: [],"));
  assert.ok(result.code.includes("budget: { tokens: 5 },"));
  assert.ok(result.code.includes("tasks: { },"));
  assert.ok(result.code.includes("fns: { },"));
  const path = writeModule("agent-budget-only", `${result.code}print(Solo.budget.tokens);\n`);
  assert.equal(runModule(path), "5\n");
});

// ---- 4. the runtime value model --------------------------------------------------------------

test("js backend: a method is not a field of the struct record", () => {
  const result = compileToJs(
    [
      "struct P {",
      "  x: int",
      "}",
      "",
      "impl P {",
      "  fn get(self: P) -> int {",
      "    return self.x",
      "  }",
      "}",
      "",
      "let p = P(1)",
      "print(p)",
      "print(p == P(1))",
      "",
    ].join("\n"),
  );
  assert.deepEqual(result.diagnosticCodes, []);
  // The prototype property is non-enumerable, so the printed form and the equality of a struct
  // value are unchanged by the method that is installed on it.
  const path = writeModule("method-not-a-field", result.code);
  assert.equal(runModule(path), "P { x: 1 }\ntrue\n");
  // The runtime keeps the method table off the record: `Object.keys` of a struct value is still
  // its field list, in field order.
  const keys = writeModule(
    "method-not-a-key",
    [
      `${result.code}print(Object.keys(P(1)).join(","));`,
      "print(typeof P(1).get);",
      "",
    ].join("\n"),
  );
  assert.equal(runModule(keys), "P { x: 1 }\ntrue\nx\nfunction\n");
});

// ---- 5. diagnostics -------------------------------------------------------------------------

test("js backend: what still cannot be expressed is E8901, never dropped silently", () => {
  // A trait declaration: the signature table has no JavaScript form yet.
  const trait = emitOnly(
    ["trait T {", "  fn f(self: T) -> int", "}", ""].join("\n"),
  );
  assert.deepEqual(trait.diagnostics.map((diagnostic) => diagnostic.code), ["E8901"]);
  assert.ok(trait.code.includes("// trait 'T' is not emitted by the JS backend yet."));

  // An impl whose target is not a struct this module declares: there is no descriptor to
  // install a method on. `impl int { ... }` is the smallest case the grammar allows.
  const primitive = emitOnly(
    ["impl int {", "  fn twice(self: int) -> int {", "    return self * 2", "  }", "}", ""].join(
      "\n",
    ),
  );
  assert.deepEqual(primitive.diagnostics.map((diagnostic) => diagnostic.code), ["E8901"]);
  assert.ok(
    primitive.code.includes("// impl int — not emitted: its target is not a struct this module declares."),
  );

  // An impl for a struct the module had to skip as E8908 has nothing to attach to either.
  const skipped = emitOnly(
    [
      "struct class {",
      "  x: int",
      "}",
      "",
      "impl class {",
      "  fn get(self: class) -> int {",
      "    return self.x",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(
    skipped.diagnostics.map((diagnostic) => diagnostic.code).sort(),
    ["E8901", "E8908"],
  );

  // A method whose name the emitted JavaScript reserves: the declaration is kept as a comment
  // and reported as E8907, the same code a reserved struct field gets.
  const reserved = emitOnly(
    [
      "struct P {",
      "  x: int",
      "}",
      "",
      "impl P {",
      "  fn __proto__(self: P) -> int {",
      "    return 1",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(reserved.diagnostics.map((diagnostic) => diagnostic.code), ["E8907"]);
  assert.ok(!reserved.code.includes("__proto__\", function"));
});

test("js backend: E8901 keeps its record and names what it refused", () => {
  const record = JS_BACKEND_DIAGNOSTIC_RECORDS.E8901;
  assert.equal(record.code, "E8901");
  assert.equal(record.severity, "error");
  assert.ok(record.title.length > 0);
  assert.ok(record.cause.length > 0);
  assert.ok(record.fix.length > 0);
  // The detail of a diagnostic names the declaration that was refused, so a reader can tell an
  // impl from a trait without the record text changing.
  const trait = emitOnly(["trait Show {", "  fn show(self: Show) -> int", "}", ""].join("\n"));
  const [diagnostic] = trait.diagnostics;
  assert.ok(diagnostic !== undefined);
  assert.equal(diagnostic.code, "E8901");
  assert.ok(
    diagnostic.cause.includes("trait 'Show'"),
    `the cause must name the refused declaration, was: ${diagnostic.cause}`,
  );
});

// ---- 6. determinism -------------------------------------------------------------------------

test("js backend: impl and agent emission is deterministic", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = emitOnly(source);
    const second = emitOnly(source);
    assert.deepEqual(first.diagnostics, second.diagnostics);
    assert.equal(first.code, second.code, `${name} must emit byte-identical text twice`);
  }
});
