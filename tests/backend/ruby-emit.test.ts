/** WP-096 acceptance test — the Ruby backend: emitter.
 *
 * The point of the package is that the Ruby-native shapes the plan names come out of the emitter
 * (BACK-012: "emits plain classes") and that nothing is dropped silently:
 *
 *   struct Point { x: int, y: int }   `Point = Struct.new(:x, :y)` inside `module Setu`
 *   enum Shape { Circle(float), Empty }   `class Shape` with one class method per variant
 *   `match n { 0 => "zero", _ => "small" }`   a Ruby `case` with `when` conditions
 *   `guard c else { .. }`   `unless Setu.truthy(c)` ... `end`
 *   `defer cleanup()`   an `ensure` clause at the end of the function body
 *   `fn f(x: int) -> int`   `def self.f(x)` ... `end`
 *
 * ## No Ruby toolchain
 *
 * There is no `ruby` in this project's toolchain (the compiler is Node 20 and its only
 * devDependency is TypeScript), so this test cannot run the emitted Ruby the way the Go test runs
 * `go run` when a toolchain is present. What it checks instead is structural, and the test says
 * so rather than pretending otherwise:
 *
 *   - the emitted text contains the expected declaration and the expected body, line by line;
 *   - the file is one well-formed source file: it opens with `module Setu`, ends with the runner
 *     line, holds no tab, declares the module initialiser once, its `end`s and braces balance,
 *     and every `Setu.<member>` the text names is a member the file defines;
 *   - the same module and options always emit byte-identical text and the same diagnostics.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the emitted text: declarations, bodies, structs, enums and `case`/`when`;
 *   3. the shape of the emitted file;
 *   4. `defer` is an `ensure`;
 *   5. diagnostics: every construct this package leaves out reports its code, and the codes are
 *      in source order;
 *   6. the defensive paths the current grammar cannot reach (E9803, E9802, E9808, E9801);
 *   7. determinism, and the `runtime` option;
 *   8. the diagnostic records of E9801-E9808, against the style guide's machine rules.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { CPP_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/cpp/diagnostics.js";
import { CS_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/cs/diagnostics.js";
import { GO_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/go/emit.js";
import { JAVA_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/java/emit.js";
import { JS_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/js/emit.js";
import { KOTLIN_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/kotlin/diagnostics.js";
import { PY_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/py/emit.js";
import { RUST_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/rust/diagnostics.js";
import {
  emitRubyModule,
  RUBY_BACKEND_DIAGNOSTIC_RECORDS,
  type RubyEmitOptions,
  type RubyEmitResult,
} from "../../src/backend/ruby/emit.js";
import { SWIFT_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/swift/diagnostics.js";
import { TS_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/ts/diagnostics.js";
import { WASM_BACKEND_DIAGNOSTIC_RECORDS } from "../../src/backend/wasm/diagnostics.js";
import {
  NONE_NAME,
  RUBY_FILE_NAME,
  RUBY_RUNTIME_SOURCE,
  RUNTIME_NAME,
  RUNTIME_NONE,
  VALUE_TYPE_NAME,
} from "../../src/backend/ruby/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode, type HirPattern } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "ruby");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "06-types.setu",
  "07-unsupported.setu",
];

/** The text each fixture's emitted Ruby must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "module Setu",
    "def self.sum_to(n)",
    "total = 0",
    "i = 0",
    "while Setu.truthy(Setu.lt(i, n))",
    // `total += i` is a Ruby assignment whose right side is the runtime's `add`.
    "total = Setu.add(total, i)",
    "i = Setu.add(i, 1)",
    "return total",
    "def self.classify(n)",
    "if Setu.truthy(Setu.lt(n, 0))",
    // Setu `==` is structural equality, so it lowers to the runtime's `eq`.
    "elsif Setu.truthy(Setu.eq(n, 0))",
    'return "negative"',
    "def self.main",
    "Setu.print_value(Setu.sum_to(10))",
    "Setu.main if $PROGRAM_NAME == __FILE__",
  ],
  "02-expressions.setu": [
    // A Setu `const` is a Ruby constant inside the module.
    "LIMIT = 3",
    // `add` is a runtime helper's name, so the Setu function of that name takes a trailing `_`.
    "def self.add_(a, b)",
    "return Setu.add(a, b)",
    "def self.double(n)",
    "return Setu.mul(n, 2)",
    // A Setu lambda is a Ruby lambda, called through the runtime's `call`.
    "inc = (->(x) do",
    "Setu.add(x, 1)",
    "big = (if Setu.truthy(Setu.gt(Setu.add_(1, 2), 2))",
    "Setu.print_value(Setu.call(inc, 41))",
    "Setu.print_value(Setu.sub(Setu.add(1, Setu.mul(2, 3)), 4))",
    "Setu.print_value(Setu.mul(Setu.add(1, 2), 3))",
    "Setu.print_value(Setu.add(Setu.neg(5), 3))",
    "Setu.print_value(!Setu.truthy(false))",
    'Setu.print_value(Setu.add("setu", " forge"))',
    "Setu.print_value(Setu.call(inc, 5))",
    "Setu.print_value((Setu.truthy(true) && Setu.truthy(!Setu.truthy(false))))",
    "Setu.print_value(Setu.eq(2, 2))",
    "Setu.print_value(!Setu.eq(2, 3))",
    "Setu.print_value(LIMIT)",
  ],
  "03-option-result.setu": [
    "def self.safe_div(a, b)",
    'return Setu.err("divide by zero")',
    "return Setu.ok(Setu.div(a, b))",
    "Setu.print_value(Setu.unwrap_or(Setu.safe_div(10, 2), 0))",
    "Setu.print_value(Setu.is_err(Setu.safe_div(1, 0)))",
    "Setu.print_value(Setu.unwrap(Setu.safe_div(6, 3)))",
    "maybe = Setu.some(7)",
    "nothing = Setu::NONE",
    "Setu.print_value(Setu.is_none(nothing))",
    "Setu.print_value(Setu.unwrap_or(nothing, 4))",
  ],
  "04-statements.setu": [
    "def self.check(n)",
    // `guard cond else { .. }` is an `unless`.
    "unless Setu.truthy(Setu.gt(n, 0))",
    "return Setu.neg(1)",
    "def self.shout(text)",
    "out = text",
    // A bare block statement is `begin ... end`.
    "begin",
    'inner = Setu.add(text, "!")',
    "out = inner",
    "def self.deferred",
    "ensure",
    'Setu.note("cleanup")',
    'Setu.iterable("abc").each do |ch|',
    'Setu.print_value(Setu.index("setu", 1))',
    "rescue StandardError => __setu_error",
    "err = Setu.caught(__setu_error)",
    'raise Setu.thrown("boom")',
  ],
  "05-strings.setu": [
    'raw = "a\\\\b"',
    'banner = "\\nline one\\nline two\\n"',
    "b = 97",
    'ch = "x"',
    // A `#{` would open a Ruby interpolation, so the hash is escaped.
    'template = "a \\#{b} c"',
    'price = "cost: $5"',
    "half = 0.5",
    // Ruby reads a leading zero as octal, so the literal is re-spelled in decimal.
    "whole = 17",
    "ratio = 1.25",
  ],
  "06-types.setu": [
    // A struct is a Ruby Struct inside the module.
    "Point = Struct.new(:x, :y)",
    // An enum is a plain class with one class method per variant.
    "class Shape",
    "def self.circle(v0)",
    'Setu.variant("Shape::Circle", v0)',
    "def self.rect(v0, v1)",
    "def self.empty",
    'Setu.variant("Shape::Empty")',
    "origin = Point.new(0, 0)",
    "circle = Shape.circle(2.5)",
    "Setu.print_value(Setu.eq(Point.new(1, 2), Point.new(1, 2)))",
    // A match is a Ruby `case` with `when` conditions over a bound subject.
    "__setu_subject0 = s",
    "case",
    'when Setu.is_variant(__setu_subject0, "Shape::Circle")',
    "when Setu.eq(__setu_subject1, 0)",
    "when Setu.truthy(Setu.gt(n, 10))",
    "when true",
    // A name pattern binds the whole subject, and the arm reads it through the bound local.
    "__setu_b3 = __setu_subject2",
    'Setu.member(__setu_b3, "tag")',
    "Setu.no_match",
    "def self.where(p)",
    "__setu_subject4.is_a?(Point)",
    'Setu.print_value(Setu.member(origin, "x"))',
    'Setu.print_value(Setu.index(Setu.member(Shape.rect(3, 4), "payload"), 1))',
  ],
  "07-unsupported.setu": [
    '# import "std/io" is not mapped by the Ruby backend yet.',
    "# trait 'Named' is not emitted by the Ruby backend yet.",
    // The rest of the module is still emitted.
    "def self.after_catch_all(n)",
    "def self.note(text)",
    "return Setu.print_value(text)",
    "def self.nested_defer(n)",
    "# defer is emitted as an ensure clause only at the top level of a function body.",
    "def self.fetch(n)",
    "return n",
    "def self.named(a)",
    'x = Setu.add_(a, "x")',
    "def self.short_point",
    "return Point.new(1)",
    "def self.short_variant",
    "return Shape.circle()",
    "def self.unknown_field(p)",
    "when false",
    "def self.two_catches",
    "rescue StandardError => __setu_error",
    "first = Setu.caught(__setu_error)",
  ],
};

/** The diagnostic codes each fixture's emit must report, in source order. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [],
  "02-expressions.setu": [],
  "03-option-result.setu": [],
  "04-statements.setu": [],
  "05-strings.setu": [],
  "06-types.setu": [],
  "07-unsupported.setu": [
    "E9805", // the import
    "E9801", // the trait
    "E9802", // an arm after a catch-all arm
    "E9802", // a defer that is not at the top level of a function body
    "E9802", // the async fn
    "E9806", // the named argument
    "E9807", // a struct construction with too few arguments
    "E9807", // a variant construction with too few arguments
    "E9808", // a struct pattern naming a field the struct does not have
    "E9808", // an enum pattern whose enum is not declared in this module
    "E9804", // the second catch clause
  ],
};

/** Lex, parse, lower to an AST and lower to an HIR module: every step must be clean. */
function hirOf(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the fixture must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture must lower to an AST clean");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics, [], "the fixture must lower to an HIR clean");
  return hir.hir;
}

/** Compile one fixture by name. */
function emitFixture(name: string, options?: RubyEmitOptions): RubyEmitResult {
  const source = readFileSync(join(FIXTURES, name), "utf8");
  return emitRubyModule(hirOf(source), options);
}

/** The first node of `root` the predicate accepts, in a stable depth-first order. */
function firstNode(root: HirNode, match: (node: HirNode) => boolean): HirNode {
  const stack: HirNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    if (match(node)) return node;
    for (const child of hirChildren(node)) stack.push(child);
  }
  assert.fail("the fixture has no such node");
}

/** A deep copy of a fixture's HIR, so a test can reach a path the grammar cannot spell by
 *  changing one node of the copy. */
function cloneHir(name: string): HirModule {
  return structuredClone(hirOf(readFileSync(join(FIXTURES, name), "utf8")));
}

// ---- the structural checks ----------------------------------------------------------------------

/** One line of Ruby with its string literals and its comment removed, so a keyword inside a
 *  string (`"the end"`) is not read as a block keyword. */
function stripRubyLine(line: string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    const ch = line.charAt(i);
    if (ch === '"') {
      i += 1;
      while (i < line.length && line.charAt(i) !== '"') {
        if (line.charAt(i) === "\\") i += 1;
        i += 1;
      }
      i += 1;
      out += '""';
      continue;
    }
    if (ch === "#") break;
    out += ch;
    i += 1;
  }
  return out;
}

/** The `end` balance of a Ruby text: every block keyword (`module`, `class`, `def`, `begin`,
 *  `case`, `do`, and `if`/`unless`/`while`/`until` where one opens a block rather than modifying
 *  a statement) must be closed by an `end`, and the braces must balance.
 *
 * This is the closest thing to a Ruby parser this sandbox has, so it is deliberately narrow: it
 * reads the keywords of the emitted text the way the emitter writes them (an `if` opens a block
 * when it starts a line or follows `(` or `=`; a keyword after `.` is a method name such as
 * `value.class`), and it fails loudly on anything else. */
function assertBlockBalance(code: string, name: string): void {
  const OPENERS = new Set(["module", "class", "def", "begin", "case", "do"]);
  const CONDITIONALS = new Set(["if", "unless", "while", "until"]);
  let depth = 0;
  let braces = 0;
  const lines = code.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const text = stripRubyLine(line);
    for (const ch of text) {
      if (ch === "{") braces += 1;
      if (ch === "}") braces -= 1;
      assert.ok(braces >= 0, `${name}: the braces must never close more than they open`);
    }
    const tokens = text.match(/[A-Za-z_][A-Za-z0-9_]*[?!]?|[()=,;.]/g) ?? [];
    let prev = "";
    for (let position = 0; position < tokens.length; position += 1) {
      const token = tokens[position] ?? "";
      // A keyword after `.` or `:` is a method or a symbol (`value.class`, `:end`).
      if (prev === "." || prev === ":" || prev === "::") {
        prev = token;
        continue;
      }
      if (OPENERS.has(token)) depth += 1;
      else if (CONDITIONALS.has(token)) {
        if (position === 0 || prev === "(" || prev === "=") depth += 1;
      } else if (token === "end") {
        depth -= 1;
        assert.ok(
          depth >= 0,
          `${name}: line ${index + 1}: an end closes more blocks than were opened`,
        );
      }
      prev = token;
    }
  }
  assert.equal(braces, 0, `${name}: the braces must balance`);
  assert.equal(depth, 0, `${name}: every block must be closed by an end`);
}

/** The structural check of an emitted Ruby file, which is what stands in for `ruby -c` when there
 *  is no Ruby toolchain: one `module Setu`, one module initialiser, the runner line at the end,
 *  no tab, balanced blocks, and every `Setu.<member>` the text names is defined by the file. */
function assertWellFormed(code: string, name: string, checkHelpers = true): void {
  assert.ok(
    code.startsWith("# Generated by the Setu Ruby backend"),
    `${name}: the header comment comes first`,
  );
  assert.ok(
    code.endsWith(`\n${RUNTIME_NAME}.main if $PROGRAM_NAME == __FILE__\n`),
    `${name}: the file must end with the runner line`,
  );
  assert.ok(!code.includes("\t"), `${name}: the emitted Ruby must not contain a tab`);
  assert.ok(!code.includes("[cite:"), `${name}: the emitted Ruby must not carry a citation`);
  assert.equal(
    (code.match(/^module Setu$/gm) ?? []).length,
    1,
    `${name}: exactly one module opens the file`,
  );
  assert.equal(
    (code.match(/^  def self\.main$/gm) ?? []).length,
    1,
    `${name}: exactly one module initialiser`,
  );
  if (checkHelpers) {
    // Every helper the emitted code reaches for must be a module function the file defines.
    // `method` is Ruby's own Object#method, which the emitter uses to turn a Setu function into a
    // value. A file emitted with `runtime: "none"` leaves the helpers to the caller, so the check
    // is skipped there.
    const defined = new Set<string>(["method"]);
    for (const match of code.matchAll(/def self\.([A-Za-z_][A-Za-z0-9_]*[?!]?)/g)) {
      if (match[1] !== undefined) defined.add(match[1]);
    }
    for (const match of code.matchAll(new RegExp(`${RUNTIME_NAME}\\.([A-Za-z_][A-Za-z0-9_]*[?!]?)`, "g"))) {
      const member = match[1] ?? "";
      assert.ok(defined.has(member), `${name}: ${RUNTIME_NAME}.${member} must be defined by the file`);
    }
  }
  assertBlockBalance(code, name);
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("ruby backend: emitter", async (t) => {
  await t.test("the fixture inventory", () => {
    const onDisk = readdirSync(FIXTURES)
      .filter((name) => name.endsWith(".setu"))
      .sort();
    assert.deepEqual(onDisk, FIXTURE_NAMES);
    for (const name of FIXTURE_NAMES) {
      assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
      assert.ok(name in EXPECTED_CODES, `${name} must have expected diagnostic codes`);
    }
  });

  // ---- 2. the emitted text ----------------------------------------------------------------

  await t.test("the emitted Ruby contains the expected declarations and bodies", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Ruby must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted Ruby is one well-formed source file", () => {
    for (const name of FIXTURE_NAMES) {
      assertWellFormed(emitFixture(name).code, name);
    }
  });

  await t.test("a struct is a Struct, an enum a class, a match a case", () => {
    const code = emitFixture("06-types.setu").code;
    assert.ok(code.includes("Point = Struct.new(:x, :y)"));
    assert.ok(code.includes("class Shape"));
    // One class method per variant, each building a tagged SetuValue.
    assert.ok(code.includes("def self.circle(v0)"));
    assert.ok(code.includes('Setu.variant("Shape::Rect", v0, v1)'));
    assert.ok(code.includes("def self.empty"));
    // A field read stays a runtime call, which the shim resolves through the Struct's members.
    assert.ok(code.includes('Setu.member(origin, "x")'));
    // No `match` survives as a Setu construct: every one became a `case`.
    assert.ok(code.includes("case"));
    assert.ok(!code.includes("match "));
    // The runtime shim defines the value class and the empty Option the module uses.
    assert.ok(code.includes(`class ${VALUE_TYPE_NAME}`));
    assert.ok(code.includes(`${NONE_NAME} = ${VALUE_TYPE_NAME}.new(:none)`));
    // A Setu `none` is the shim's empty Option, spelled `Setu::NONE`.
    assert.equal(RUNTIME_NONE, "Setu::NONE");
    assert.ok(emitFixture("03-option-result.setu").code.includes(`nothing = ${RUNTIME_NONE}`));
  });

  await t.test("the module initialiser is a method the file calls only when run directly", () => {
    const code = emitFixture("01-arithmetic.setu").code;
    assert.ok(code.includes("  # ---- module initialiser ----\n  def self.main\n"));
    assert.ok(code.endsWith("Setu.main if $PROGRAM_NAME == __FILE__\n"));
    // The Setu module's own name is a comment line, so the file is identifiable.
    assert.ok(emitFixture("01-arithmetic.setu").code.includes("# Run: ruby " + RUBY_FILE_NAME));
  });

  // ---- 3. defer is ensure ------------------------------------------------------------------

  await t.test("a defer at the top level of a function body is an ensure", () => {
    const code = emitFixture("04-statements.setu").code;
    // The function body is wrapped in a `begin` whose `ensure` runs the deferred call.
    const expected = [
      "  def self.deferred",
      "    begin",
      "      return 1",
      "    ensure",
      '      Setu.note("cleanup")',
      "    end",
      "  end",
    ].join("\n");
    assert.ok(code.includes(expected), "the deferred call must be an ensure clause");
    // A function without a defer has no ensure clause.
    const without = emitFixture("01-arithmetic.setu").code;
    assert.ok(!without.includes("ensure"), "a module with no defer must not emit an ensure");
  });

  // ---- 4. diagnostics ----------------------------------------------------------------------

  await t.test("an unsupported construct reports its code, in source order", () => {
    for (const name of FIXTURE_NAMES) {
      const expected = EXPECTED_CODES[name];
      assert.ok(expected !== undefined, `${name} must have expected codes`);
      const codes = emitFixture(name).diagnostics.map((diagnostic) => diagnostic.code);
      assert.deepEqual(codes, expected, `${name}: the diagnostic codes`);
    }
  });

  await t.test("each diagnostic carries the record's title, cause and fix", () => {
    const result = emitFixture("07-unsupported.setu");
    for (const diagnostic of result.diagnostics) {
      const record = RUBY_BACKEND_DIAGNOSTIC_RECORDS[diagnostic.code as "E9801"];
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.fix, record.fix);
      assert.equal(diagnostic.severity, "error");
      assert.ok(
        diagnostic.cause.startsWith(record.cause),
        `${diagnostic.code}: the cause starts with the record's cause`,
      );
      assert.ok(
        diagnostic.cause.length > record.cause.length,
        `${diagnostic.code}: the cause names the construct it saw`,
      );
    }
    // The detail names the construct, so a reader knows which arm, field or function it is.
    const causes = result.diagnostics.map((diagnostic) => diagnostic.cause).join("\n");
    for (const detail of [
      'import "std/io"',
      "trait 'Named'",
      "match arm after a catch-all arm",
      "'defer' outside the top level of a function body",
      "async fn 'fetch'",
      "argument 'label'",
      "struct 'Point' takes 2 argument(s), got 1",
      "enum variant 'Shape.Circle' takes 1 argument(s), got 0",
      "field 'z' of struct pattern 'Point'",
      "enum pattern 'Ghost.Boo'",
      "2 catch clauses",
    ]) {
      assert.ok(causes.includes(detail), `a diagnostic must name ${JSON.stringify(detail)}`);
    }
  });

  await t.test("the paths the current grammar cannot reach still report", () => {
    // E9803: an operator the emitter does not map. The grammar spells no such operator, so the
    // operator of a copied binary node is changed to reach the path.
    const withOperator = cloneHir("01-arithmetic.setu");
    const binary = firstNode(withOperator, (node) => node.kind === "binary") as unknown as {
      op: string;
    };
    binary.op = "**";
    const operatorResult = emitRubyModule(withOperator);
    assert.ok(
      operatorResult.diagnostics.some((diagnostic) => diagnostic.code === "E9803"),
      "an unmapped operator is E9803",
    );
    // The operator's expression is still emitted as the shim's empty Option, so the file stands.
    assert.ok(operatorResult.code.includes(RUNTIME_NONE));
    assertWellFormed(operatorResult.code, "01-arithmetic.setu (unmapped operator)");

    // E9802: a `for` pattern that is neither a name nor a wildcard.
    const withPattern = cloneHir("04-statements.setu");
    const forStmt = firstNode(withPattern, (node) => node.kind === "forStmt") as unknown as {
      pattern: HirPattern;
    };
    forStmt.pattern = { kind: "tuplePat", elements: [], span: forStmt.pattern.span };
    const patternResult = emitRubyModule(withPattern);
    assert.ok(
      patternResult.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === "E9802" && diagnostic.cause.includes("for-loop pattern 'tuplePat'"),
      ),
      "a for pattern with no Ruby binding is E9802",
    );
    assert.ok(
      patternResult.code.includes('Setu.iterable("abc").each do |__item|'),
      "the loop still binds a fresh name",
    );
    assertWellFormed(patternResult.code, "04-statements.setu (tuple for pattern)");

    // E9808: a match pattern shape the emitter has no `when` condition for.
    const withMatch = cloneHir("06-types.setu");
    const matchArm = firstNode(withMatch, (node) => node.kind === "matchArm") as unknown as {
      pattern: HirPattern;
    };
    matchArm.pattern = { kind: "tuplePat", elements: [], span: matchArm.pattern.span };
    const matchResult = emitRubyModule(withMatch);
    assert.ok(
      matchResult.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === "E9808" && diagnostic.cause.includes("match pattern 'tuplePat'"),
      ),
      "a pattern with no Ruby case branch is E9808",
    );
    assert.ok(matchResult.code.includes("when false"), "the arm keeps an inert branch");
    assertWellFormed(matchResult.code, "06-types.setu (tuple match pattern)");

    // E9801: a const whose name is not a Ruby constant name (a Ruby constant starts uppercase).
    const withConst = cloneHir("02-expressions.setu");
    const constDecl = firstNode(withConst, (node) => node.kind === "const") as unknown as {
      name: string;
    };
    constDecl.name = "limit";
    const constResult = emitRubyModule(withConst);
    assert.ok(
      constResult.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === "E9801" &&
          diagnostic.cause.includes("const 'limit' whose name is not a Ruby constant"),
      ),
      "a lowercase const is E9801",
    );
    assert.ok(
      constResult.code.includes(
        "# const 'limit' is not emitted: a Ruby constant name starts with an uppercase letter.",
      ),
      "the const declaration is replaced by a comment",
    );
    assert.ok(!constResult.code.includes("limit = 3"), "the lowercase const is not emitted");
    assertWellFormed(constResult.code, "02-expressions.setu (lowercase const)");
  });

  // ---- 5. determinism and the options ------------------------------------------------------

  await t.test("the same module emits the same text twice", () => {
    for (const name of FIXTURE_NAMES) {
      const first = emitFixture(name);
      const second = emitFixture(name);
      assert.equal(first.code, second.code, `${name}: the emitted text must be byte-identical`);
      assert.deepEqual(
        first.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.span]),
        second.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.span]),
        `${name}: the diagnostics must be identical`,
      );
      // The temporaries a match binds are numbered from zero for each module, so the same module
      // always numbers them the same way.
      assert.ok(first.code.includes("__setu_subject0") || !first.code.includes("__setu_subject"));
    }
  });

  await t.test("the runtime option omits the shim", () => {
    const inlined = emitFixture("03-option-result.setu");
    const bare = emitFixture("03-option-result.setu", { runtime: "none" });
    assert.ok(
      inlined.code.includes("# ---- Setu runtime shim (src/backend/ruby/runtime.ts) ----"),
      "the shim is inlined by default",
    );
    assert.ok(inlined.code.includes(`class ${VALUE_TYPE_NAME}`));
    assert.ok(!bare.code.includes("# ---- Setu runtime shim"), "no shim under runtime: none");
    assert.ok(!bare.code.includes(`class ${VALUE_TYPE_NAME}`));
    // The module's own declarations are the same either way.
    assert.ok(bare.code.includes("def self.safe_div(a, b)"));
    assert.ok(bare.code.includes("  def self.main"));
    assertWellFormed(bare.code, "03-option-result.setu (runtime: none)", false);
    assert.ok(RUBY_RUNTIME_SOURCE.includes(`class ${VALUE_TYPE_NAME}`));
  });

  // ---- 6. the diagnostic records -----------------------------------------------------------

  await t.test("the diagnostic records are E9801-E9808 and follow the style guide", () => {
    const codes = Object.keys(RUBY_BACKEND_DIAGNOSTIC_RECORDS);
    assert.deepEqual(codes, [
      "E9801",
      "E9802",
      "E9803",
      "E9804",
      "E9805",
      "E9806",
      "E9807",
      "E9808",
    ]);
    // E98xx is this backend's block: no other backend's table uses it.
    const others: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
      cpp: CPP_BACKEND_DIAGNOSTIC_RECORDS,
      cs: CS_BACKEND_DIAGNOSTIC_RECORDS,
      go: GO_BACKEND_DIAGNOSTIC_RECORDS,
      java: JAVA_BACKEND_DIAGNOSTIC_RECORDS,
      js: JS_BACKEND_DIAGNOSTIC_RECORDS,
      kotlin: KOTLIN_BACKEND_DIAGNOSTIC_RECORDS,
      py: PY_BACKEND_DIAGNOSTIC_RECORDS,
      rust: RUST_BACKEND_DIAGNOSTIC_RECORDS,
      swift: SWIFT_BACKEND_DIAGNOSTIC_RECORDS,
      ts: TS_BACKEND_DIAGNOSTIC_RECORDS,
      wasm: WASM_BACKEND_DIAGNOSTIC_RECORDS,
    };
    for (const [backend, table] of Object.entries(others)) {
      for (const used of Object.keys(table)) {
        assert.ok(!/^E98\d\d$/.test(used), `${backend} must not use the Ruby block: ${used}`);
      }
    }
    for (const code of codes) {
      const record = RUBY_BACKEND_DIAGNOSTIC_RECORDS[code as "E9801"];
      assert.equal(record.code, code, "the table key is the code");
      assert.equal(record.severity, "error", "E is an error");
      assert.match(code, /^E98\d\d$/, "the code is in this backend's block");
      // DS-04/DS-05: a one-line title, no trailing period, at most 60 characters.
      assert.ok(record.title.length <= 60, `${code}: the title is at most 60 characters`);
      assert.ok(!record.title.endsWith("."), `${code}: the title has no trailing period`);
      assert.match(record.title, /^[A-Z0-9]/, `${code}: the title opens with a capital`);
      // DS-06/DS-07/DS-08: one sentence of cause and one of fix, present tense, no modals.
      for (const field of ["cause", "fix"] as const) {
        const text = record[field];
        assert.ok(text.length <= 160, `${code}: the ${field} is at most 160 characters`);
        assert.ok(text.endsWith("."), `${code}: the ${field} ends with a period`);
        assert.match(text, /^[A-Z]/, `${code}: the ${field} opens with a capital`);
        assert.ok(!/\b(should|will|must)\b/i.test(text), `${code}: the ${field} has no modal`);
        assert.ok(!text.includes("\t") && !text.includes("\n"), `${code}: the ${field} is one line`);
      }
      assert.ok(
        !/^(This|That|It|These|Those)\b/.test(record.cause),
        `${code}: the cause names what the compiler saw`,
      );
      // DS-09: the fix is an imperative sentence.
      assert.ok(
        !/^(The|A|An|This|It|You|To)\b/.test(record.fix),
        `${code}: the fix opens with a verb`,
      );
    }
  });
});
