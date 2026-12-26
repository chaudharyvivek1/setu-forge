/** GAP-9 acceptance test — the Python backend's structs and enums.
 *
 * The gap this package closes is the recorded one: the Python backend reported E8971 for every
 * struct and every enum ("Structs and enums are not emitted by the Python backend yet"), which
 * is what made 26 cases of the core corpus fail on this target. A struct is now a Python class
 * and an enum a namespace of tagged values, and the point of the package is that the emitted
 * Python *runs*: each fixture is compiled (lex -> parse -> cst-to-ast -> lowerAst -> emitPyModule),
 * written to a temporary `.py` file, and executed with `python3`; the test asserts what it prints.
 *
 * The fixtures live in `tests/fixtures/py-types/`:
 *
 *   01-struct.setu  a struct with fields, an empty struct, a nested struct, a keyword field name
 *                 (`from`), field read and write, structural equality, a struct inside an Option
 *   02-enum.setu    unit variants, payload variants, `.tag`, `.payload` indexing, equality and
 *                 inequality, an enum inside an Option, the printed form of each
 *
 * The printed forms are the ones the JavaScript backend writes (`Point { x: 1, y: 2 }`, `Empty`,
 * `Rect(2, 3)`, `Red`), so the two targets agree on the same corpus case.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run, "python backend: structs and enums": the emitted text, python3's own
 *      compiler on it, and the run's output;
 *   3. what is emitted, construct by construct: the class, the constructor, the enum namespace;
 *   4. the Python-level contract of a struct value: `repr`, `==` and `isinstance`;
 *   5. determinism;
 *   6. E8971 is reported only for what still cannot be expressed: a struct or enum named after an
 *      Option/Result constructor, and a struct field Python mangles as a private name.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { emitPyModule, type PyEmitResult } from "../../src/backend/py/emit.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "tests",
  "fixtures",
  "py-types",
);

/** The Python interpreter the emitted modules are run with. */
const PYTHON = "python3";

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = ["01-struct.setu", "02-enum.setu"];

/** What each fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-struct.setu": [
    "Point { x: 1, y: 2 }",
    "1",
    "9",
    "true",
    "false",
    "true",
    "Empty",
    "Segment { from: Point { x: 1, y: 2 }, to: Point { x: 3, y: 4 } }",
    "3",
    "7",
    "true",
  ].join("\n"),
  "02-enum.setu": [
    "Red",
    "Red",
    "true",
    "false",
    "Circle(2.5)",
    "Rect(2, 3)",
    "true",
    "false",
    "false",
    "3",
    "4",
    'Text("hi")',
    "Num(3)",
    "Red",
    "true",
    "Green",
  ].join("\n"),
};

/** The text each fixture's emitted Python must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-struct.setu": [
    "# struct Point { x: int, y: int }",
    "class Point(__setu.Struct):",
    '    _setu_name = "Point"',
    '    _setu_fields = ("x", "y")',
    "    def __init__(_setu_self, x, y):",
    "        _setu_self.x = x",
    "        _setu_self.y = y",
    "# struct Empty {  }",
    "    _setu_fields = ()",
    "    def __init__(_setu_self):",
    "        pass",
    // A field named like a Python keyword keeps the Setu name in the printed form.
    '    _setu_fields = ("from", "to")',
    '    _setu_attrs = ("from_", "to")',
    "    def __init__(_setu_self, from_, to):",
    "        _setu_self.from_ = from_",
    // Setu `==` is structural, so it lowers to the runtime shim's `eq`.
    "print(__setu.eq(Point(1, 2), Point(1, 2)))",
    "p.x = 9",
  ],
  "02-enum.setu": [
    "# enum Colour { Red | Green }",
    'Colour = __setu.enum_type("Colour", [("Red", "Red", 0), ("Green", "Green", 0)]);',
    "# enum Shape { Circle(float) | Rect(float, float) | Empty }",
    'Shape = __setu.enum_type("Shape", [("Circle", "Circle", 1), ("Rect", "Rect", 2), ("Empty", "Empty", 0)]);',
    'Msg = __setu.enum_type("Msg", [("Text", "Text", 1), ("Num", "Num", 1)]);',
    "print(c.tag)",
    "print(__setu.index(r.payload, 0))",
  ],
};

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

/** Compile one source text to Python. */
function compile(source: string): PyEmitResult {
  return emitPyModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): PyEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-py-types-"));

/** Write emitted Python to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.py`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** Run one emitted module under python3 and return its standard output. */
function runModule(path: string): string {
  return execFileSync(PYTHON, [path], { encoding: "utf8" });
}

/** Parse one Python file with python3's own compiler: a syntax error throws. */
function checkSyntax(path: string): void {
  execFileSync(PYTHON, ["-m", "py_compile", path], { encoding: "utf8" });
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("python backend: the struct and enum fixtures are the ones the test walks", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
    assert.ok(name in EXPECTED_OUTPUT, `${name} must have expected output`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("python backend: structs and enums", async (t) => {
  await t.test("the emitted Python contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Python must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted Python parses with python3's own compiler", () => {
    for (const name of FIXTURE_NAMES) {
      checkSyntax(writeModule(name, emitFixture(name).code));
    }
  });

  await t.test("the emitted Python runs and prints the expected output", () => {
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const result = emitFixture(name);
      assert.deepEqual(
        result.diagnostics,
        [],
        `${name} must compile with no diagnostic for the Python to run`,
      );
      const output = runModule(writeModule(name, result.code)).replace(/\n$/, "");
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });
});

// ---- 3. what is emitted, construct by construct ---------------------------------------------

test("python backend: a struct is a class with a positional constructor in field order", () => {
  const result = compile("struct Point {\n  x: int,\n  y: int\n}\nprint(Point(1, 2).y)\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("# struct Point { x: int, y: int }"));
  assert.ok(result.code.includes("class Point(__setu.Struct):"));
  assert.ok(result.code.includes("    def __init__(_setu_self, x, y):"));
  assert.ok(result.code.includes("print(Point(1, 2).y)"));
  assert.equal(runModule(writeModule("one-struct", result.code)).replace(/\n$/, ""), "2");
});

test("python backend: an enum is a namespace with one attribute per variant", () => {
  const result = compile(
    'enum Colour {\n  Red\n}\nenum Shape {\n  Circle(float),\n  Rect(float, float)\n}\nprint(Shape.Rect(1.0, 2.0).tag)\n',
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(
    result.code.includes('Colour = __setu.enum_type("Colour", [("Red", "Red", 0)]);'),
  );
  assert.ok(
    result.code.includes(
      'Shape = __setu.enum_type("Shape", [("Circle", "Circle", 1), ("Rect", "Rect", 2)]);',
    ),
  );
  assert.equal(runModule(writeModule("two-enums", result.code)).replace(/\n$/, ""), "Rect");
});

test("python backend: a generic struct or enum keeps its name and loses its parameter", () => {
  const result = compile(
    "struct Box[T] {\n  value: T\n}\nenum Maybe[T] {\n  Just(T),\n  Nothing\n}\nprint(Box(7))\nprint(Maybe.Just(1))\n",
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("# struct Box[T] { value: T }"));
  assert.ok(result.code.includes("# enum Maybe[T] { Just(T) | Nothing }"));
  assert.ok(result.code.includes("class Box(__setu.Struct):"));
  assert.equal(
    runModule(writeModule("generic", result.code)).replace(/\n$/, ""),
    ["Box { value: 7 }", "Just(1)"].join("\n"),
  );
});

// ---- 4. the Python-level contract of a value -------------------------------------------------

test("python backend: a struct value answers repr, == and isinstance in Python itself", () => {
  const code = emitFixture("01-struct.setu").code;
  // The emitted module leaves `p` at `Point(9, 2)`: it was built as `Point(1, 2)` and then
  // `p.x = 9`. These assertions are Python's own, not the shim's.
  const checks = [
    'assert isinstance(p, __setu.Struct), type(p)',
    'assert repr(p) == "Point { x: 9, y: 2 }", repr(p)',
    "assert p == Point(9, 2), p",
    "assert not (p != Point(9, 2))",
    "assert p != Point(9, 3)",
    'assert repr(Empty()) == "Empty"',
    // The printed form of an absent Option is unchanged by this package.
    'assert repr(__setu.NONE) == "None"',
  ];
  const path = writeModule("python-contract", `${code}\n${checks.join("\n")}\n`);
  // A failing assertion exits python3 non-zero, which throws here.
  runModule(path);
});

// ---- 5. determinism -------------------------------------------------------------------------

test("python backend: the struct and enum fixtures emit byte-identical text twice", () => {
  for (const name of FIXTURE_NAMES) {
    const first = emitFixture(name);
    const second = emitFixture(name);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

// ---- 6. E8971 is reported only for what still cannot be expressed ----------------------------

test("python backend: E8971 stays for what the Python target still cannot express", () => {
  // A struct or enum named after an Option/Result constructor: a call to that name lowers to the
  // runtime shim (`Some(1)` is `__setu.some(1)`), so the struct would never be built.
  for (const kind of ["struct", "enum"]) {
    const body = kind === "struct" ? "{\n  x: int\n}" : "{\n  Red\n}";
    const result = compile(`${kind} Some ${body}\nprint(1)\n`);
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8971"],
      `${kind} Some must be E8971`,
    );
    assert.ok(result.code.includes(`# ${kind} 'Some' is not emitted`));
    assert.ok(result.code.includes("print(1)"), "the rest of the module is still emitted");
  }

  // A struct field Python mangles as a private name inside the class body: the attribute could
  // not be read back, so the struct is reported and left out.
  const mangled = compile("struct Hidden {\n  __secret: int\n}\nprint(2)\n");
  assert.deepEqual(
    mangled.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8971"],
  );
  assert.ok(mangled.code.includes("# struct 'Hidden' is not emitted"));
  assert.equal(runModule(writeModule("mangled", mangled.code)).replace(/\n$/, ""), "2");

  // A struct and an enum themselves are no longer E8971.
  for (const name of FIXTURE_NAMES) {
    const codes = emitFixture(name).diagnostics.map((diagnostic) => diagnostic.code);
    assert.ok(!codes.includes("E8971"), `${name} must not report E8971`);
  }
});
