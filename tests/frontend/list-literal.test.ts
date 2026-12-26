/** GAP-7 acceptance test — list literals, end to end: parse, type, lower, emit, run.
 *
 * The recorded gap was that a list literal did not parse: `let xs = [1, 2, 3]` reported E2001 at
 * the `[`, so no list value could be written in Setu source. This package closes it for the
 * JavaScript backend:
 *
 *   parse      `list = '[' [ expr { ',' expr } ] ']'` (GRAM-011) builds a `listLiteral` CST node
 *              whose children are the element expressions; the empty list `[]` is the rule's
 *              empty branch, and a trailing comma is allowed the way an argument list allows one;
 *   AST        the node carries the elements (`elements`) and its source text (`raw`);
 *   type       `[a, b]` is `list[T]` with every element the same type `T` (E4017 at an element
 *              that disagrees); the empty list takes the element type from its use; `xs[0]` on a
 *              `list[T]` is `T` (E4015 when the index is not an `int`);
 *   HIR        a `listLiteral` node with its elements lowered;
 *   JS         `__setu.list(1, 2, 3)` — the runtime's list helper, a fresh array — and the index
 *              read the backend already had, `__setu.index(xs, 0)`.
 *
 * The other backends keep their "cannot express" diagnostic: a list literal there reports the
 * code each one already uses for a construct it does not emit (never nothing at all).
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance test, "list literals: parse, type and emit": every fixture parses clean,
 *      lowers to a `listLiteral` of the expected arity, types as `list[T]`, emits JavaScript that
 *      runs under node and prints the expected output;
 *   3. the CST shape: elements, the empty list, a trailing comma, layout across lines, and the
 *      positions an expression list literal is allowed in;
 *   4. the type rules: element types agree, the empty list, nested lists, indexing, and the
 *      diagnostics for a disagreement, a wrong index type and a mismatched annotation;
 *   5. the emitted text and the runtime helper;
 *   6. the other backends report their own diagnostic for a list literal.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { emitCppModule } from "../../src/backend/cpp/emit.js";
import { emitCsModule } from "../../src/backend/cs/emit.js";
import { emitDartModule } from "../../src/backend/dart/emit.js";
import { emitGoModule } from "../../src/backend/go/emit.js";
import { emitJavaModule } from "../../src/backend/java/emit.js";
import { emitJsModule } from "../../src/backend/js/emit.js";
import { emitKotlinModule } from "../../src/backend/kotlin/emit.js";
import { emitLuaModule } from "../../src/backend/lua/emit.js";
import { emitPhpModule } from "../../src/backend/php/emit.js";
import { emitPyModule } from "../../src/backend/py/emit.js";
import { emitRubyModule } from "../../src/backend/ruby/emit.js";
import { emitRustModule } from "../../src/backend/rust/emit.js";
import { emitSwiftModule } from "../../src/backend/swift/emit.js";
import { emitTsModule } from "../../src/backend/ts/emit.js";
import { emitWasmModule } from "../../src/backend/wasm/emit.js";
import { emitZigModule } from "../../src/backend/zig/emit.js";
import { RUNTIME_NAME } from "../../src/backend/js/runtime.js";
import type { ListLiteral, SourceFile } from "../../src/frontend/ast.js";
import { lower as lowerCstToAst, walkAst } from "../../src/frontend/cst-to-ast.js";
import { isCstNode, type CstNode } from "../../src/frontend/cst.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";
import { typeCheckInferredSource } from "../../src/typecheck/infer.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "list-literal");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-basic.setu",
  "02-empty.setu",
  "03-strings.setu",
  "04-nested.setu",
  "05-loop.setu",
  "06-expressions.setu",
  "07-layout.setu",
];

/** A fresh temporary directory for the emitted modules. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-list-literal-"));

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The output a fixture prints, recorded in its `.out` file. */
function expectedOutput(name: string): string {
  return readFileSync(join(FIXTURES, name.replace(/\.setu$/, ".out")), "utf8");
}

/** Lex and parse one source, insisting the parser found nothing to report. */
function parseSource(source: string): CstNode {
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics.map((d) => d.code), [], "the source must lex clean");
  const parsed = parse(lexed.tokens);
  assert.deepEqual(parsed.diagnostics.map((d) => d.code), [], "the source must parse clean");
  return parsed.tree;
}

/** Lex, parse, lower to an AST and lower to an HIR module. */
function hirOf(source: string): HirModule {
  const parsed = parseSource(source);
  const lowered = lowerCstToAst(parsed);
  assert.deepEqual(lowered.diagnostics.map((d) => d.code), [], "the source must lower to an AST");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics.map((d) => d.code), [], "the source must lower to an HIR");
  return hir.hir;
}

/** Compile one source text to JavaScript with the JavaScript backend. */
function compile(source: string): { code: string; codes: string[] } {
  const result = emitJsModule(hirOf(source));
  return { code: result.code, codes: result.diagnostics.map((d) => d.code) };
}

/** Write an emitted module and run it under node, returning what it printed. */
function runModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.mjs`);
  writeFileSync(path, code, "utf8");
  return execFileSync(process.execPath, [path], { encoding: "utf8" });
}

/** Every `listLiteral` node of an AST, in source order. */
function listLiterals(ast: SourceFile): ListLiteral[] {
  const out: ListLiteral[] = [];
  walkAst(ast, (node) => {
    if (node.kind === "listLiteral") out.push(node);
  });
  return out;
}

/** Every HIR node of a kind, in a stable order (the node, then its children). */
function hirNodesOf(root: HirNode, kind: string): HirNode[] {
  const out: HirNode[] = [];
  const visit = (node: HirNode): void => {
    if (node.kind === kind) out.push(node);
    for (const child of hirChildren(node)) visit(child);
  };
  visit(root);
  return out;
}

/** The type the checker gave the `let` binding named `name`. */
function letType(source: string, name: string): string | null {
  const result = typeCheckInferredSource(source);
  assert.deepEqual(result.frontendDiagnostics.map((d) => d.code), [], "the front end is clean");
  assert.deepEqual(result.diagnostics.map((d) => d.code), [], "the checker is clean");
  let found: string | null = null;
  walkAst(result.ast, (node) => {
    if (node.kind === "letStmt" && node.name === name) found = result.types.typeTextAt(node);
  });
  assert.ok(found !== null, `the source must bind \`${name}\``);
  return found;
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("list literals: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES).sort();
  assert.deepEqual(
    onDisk,
    [...FIXTURE_NAMES, ...FIXTURE_NAMES.map((name) => name.replace(/\.setu$/, ".out"))].sort(),
    "every fixture is one .setu source and one .out expectation",
  );
});

// ---- 2. the acceptance test ----------------------------------------------------------------

test("list literals: parse, type and emit", async (t) => {
  await t.test("every fixture parses, types and emits with no diagnostic", () => {
    for (const name of FIXTURE_NAMES) {
      const source = readFixture(name);
      const tree = parseSource(source);
      const lowered = lowerCstToAst(tree);
      assert.deepEqual(
        lowered.diagnostics.map((d) => d.code),
        [],
        `${name}: the AST lowering is clean`,
      );
      // The fixture really does hold a list literal: `[1, 2, 3]` and `[]` are both spellings.
      const literals = listLiterals(lowered.ast);
      assert.ok(literals.length > 0, `${name}: the fixture must spell a list literal`);
      assert.ok(
        literals.some((literal) => literal.raw.includes("[")),
        `${name}: a list literal keeps its source text`,
      );
      const checked = typeCheckInferredSource(source);
      assert.deepEqual(
        checked.frontendDiagnostics.map((d) => d.code),
        [],
        `${name}: the front end reports nothing`,
      );
      assert.deepEqual(
        checked.diagnostics.map((d) => d.code),
        [],
        `${name}: the type checker reports nothing`,
      );
      const emitted = emitJsModule(hirOf(source));
      assert.deepEqual(
        emitted.diagnostics.map((d) => d.code),
        [],
        `${name}: the JavaScript backend reports nothing`,
      );
    }
  });

  await t.test("a list literal is a listLiteral in the AST and in the HIR", () => {
    const lowered = lowerCstToAst(parseSource("let xs = [1, 2, 3]\n"));
    assert.deepEqual(lowered.diagnostics.map((d) => d.code), []);
    const literal = listLiterals(lowered.ast)[0];
    assert.ok(literal !== undefined, "the source must hold a list literal");
    assert.equal(literal.elements.length, 3, "three elements");
    assert.deepEqual(
      literal.elements.map((element) => element.kind),
      ["literal", "literal", "literal"],
      "the elements are the expression nodes, in source order",
    );
    // `raw` is the literal's source text without trivia, so the spaces are not in it.
    assert.equal(literal.raw, "[1,2,3]", "raw is the literal's source text, trivia dropped");

    const hir = hirOf("let xs = [1, 2, 3]\n");
    const nodes = hirNodesOf(hir, "listLiteral");
    assert.equal(nodes.length, 1, "one listLiteral in the HIR");
    const node = nodes[0];
    assert.ok(node !== undefined && node.kind === "listLiteral");
    assert.equal(node.elements.length, 3, "the HIR node carries the elements");
    assert.deepEqual(
      node.elements.map((element) => element.kind),
      ["literal", "literal", "literal"],
      "the HIR elements are the lowered expressions",
    );
  });

  await t.test("the emitted JavaScript runs under node and prints the expected output", () => {
    for (const name of FIXTURE_NAMES) {
      const source = readFixture(name);
      const emitted = compile(source);
      assert.deepEqual(emitted.codes, [], `${name}: no diagnostic before the run`);
      const output = runModule(name, emitted.code);
      assert.equal(output, expectedOutput(name), `${name}: prints what its .out file records`);
    }
  });
});

// ---- 3. the CST shape ----------------------------------------------------------------------

test("list literals: the parser builds the grammar's list rule", () => {
  const listOf = (source: string): CstNode => {
    const tree = parseSource(source);
    const found: CstNode[] = [];
    const visit = (node: CstNode): void => {
      if (node.kind === "listLiteral") found.push(node);
      for (const child of node.children) if (isCstNode(child)) visit(child);
    };
    visit(tree);
    const first = found[0];
    assert.ok(first !== undefined, `${source}: the parser must build a listLiteral`);
    return first;
  };

  // `[1, 2, 3]`: the elements are child nodes, the brackets and commas are leaves.
  const three = listOf("let xs = [1, 2, 3]\n");
  assert.deepEqual(
    three.children.filter(isCstNode).map((child) => child.kind),
    ["literal", "literal", "literal"],
    "three element nodes, in source order",
  );
  assert.deepEqual(
    three.children.filter((child) => !isCstNode(child)).map((child) => child.token.text),
    ["[", ",", ",", "]"],
    "the brackets and the commas are leaves",
  );

  // `[]`: the rule's empty branch — no element node at all.
  const empty = listOf("let xs = []\n");
  assert.deepEqual(
    empty.children.filter(isCstNode).map((child) => child.kind),
    [],
    "the empty list has no element",
  );
  assert.deepEqual(
    empty.children.filter((child) => !isCstNode(child)).map((child) => child.token.text),
    ["[", "]"],
    "the empty list is its two brackets",
  );

  // A trailing comma, and layout across lines, are both accepted.
  const trailing = listOf("let xs = [1, 2,]\n");
  assert.deepEqual(
    trailing.children.filter(isCstNode).map((child) => child.kind),
    ["literal", "literal"],
    "a trailing comma does not add an element",
  );
  const multiline = listOf("let xs = [\n  1,\n  2,\n]\n");
  assert.deepEqual(
    multiline.children.filter(isCstNode).map((child) => child.kind),
    ["literal", "literal"],
    "a newline inside the brackets continues the literal",
  );

  // Nested literals are elements like any other expression.
  const nested = listOf("let xs = [[1], [2, 3]]\n");
  assert.deepEqual(
    nested.children.filter(isCstNode).map((child) => child.kind),
    ["listLiteral", "listLiteral"],
    "a list of lists nests listLiteral nodes",
  );
});

test("list literals: a list literal is an expression wherever an expression is allowed", () => {
  const sources = [
    "let xs = [1, 2]\n", // a let initialiser
    "print([1, 2])\n", // an argument
    "fn f() -> list[int] {\n  return [1, 2]\n}\n", // a returned value
    "let xs = [1, 2]\nprint(xs[0])\n", // the object of an index
    "let a = [1]\nlet b = [a]\n", // an element
  ];
  for (const source of sources) {
    const parsed = parseSource(source);
    assert.equal(parsed.kind, "sourceFile");
    const lowered = lowerCstToAst(parsed);
    assert.deepEqual(
      lowered.diagnostics.map((d) => d.code),
      [],
      `${source.trim()}: lowers with no diagnostic`,
    );
    assert.ok(listLiterals(lowered.ast).length > 0, `${source.trim()}: holds a list literal`);
  }
});

// ---- 4. the type rules ---------------------------------------------------------------------

test("list literals: the element type is shared, and indexing reads it", () => {
  assert.equal(letType("let xs = [1, 2, 3]\n", "xs"), "list[int]");
  assert.equal(letType('let xs = ["a", "b"]\n', "xs"), "list[string]");
  assert.equal(letType("let xs = [true]\n", "xs"), "list[bool]");
  assert.equal(letType("let xs = [[1], [2]]\n", "xs"), "list[list[int]]");
  assert.equal(letType("let xs: list[int] = [1, 2]\n", "xs"), "list[int]");
  // The elements are expressions, and an element's type is the type the checker gave it.
  assert.equal(letType("let n = 1\nlet xs = [n, n + 1]\n", "xs"), "list[int]");
  // `xs[0]` on a `list[T]` is `T`.
  assert.equal(letType("let xs = [1, 2]\nlet first = xs[0]\n", "first"), "int");
  assert.equal(letType('let xs = ["a"]\nlet first = xs[0]\n', "first"), "string");
  assert.equal(letType("let rows = [[1]]\nlet cell = rows[0][0]\n", "cell"), "int");
});

test("list literals: the checker reports the diagnostics the rules need", () => {
  const codesOf = (source: string): string[] => {
    const result = typeCheckInferredSource(source);
    assert.deepEqual(
      result.frontendDiagnostics.map((d) => d.code),
      [],
      "the front end must be clean for the checker to speak",
    );
    return result.diagnostics.map((d) => d.code);
  };

  // Two elements of different types: no common element type (E4017 at the second element).
  assert.deepEqual(codesOf('let xs = [1, "a"]\n'), ["E4017"]);
  assert.deepEqual(codesOf("let xs = [1, 2, true]\n"), ["E4017"]);
  // The empty list has no element type of its own: the binding needs an annotation (E4012).
  assert.deepEqual(codesOf("let xs = []\n"), ["E4012"]);
  // An annotation that disagrees with the literal's element type is E4001.
  assert.deepEqual(codesOf('let xs: list[int] = ["a"]\n'), ["E4001"]);
  // The index of a list is an `int` (E4015); a value that cannot be indexed is E4014.
  assert.deepEqual(codesOf('let xs = [1]\nprint(xs["a"])\n'), ["E4015"]);
  assert.deepEqual(codesOf("let xs = [1]\nprint(xs[0][0])\n"), ["E4014"]);
});

// ---- 5. the emitted text and the runtime helper --------------------------------------------

test("list literals: the JavaScript backend emits an array through the runtime", () => {
  const basic = compile("let xs = [1, 2, 3]\nprint(xs[0])\n");
  assert.deepEqual(basic.codes, []);
  assert.ok(
    basic.code.includes(`const xs = ${RUNTIME_NAME}.list(1, 2, 3);`),
    "the literal is the runtime's list helper over its elements",
  );
  assert.ok(
    basic.code.includes(`print(${RUNTIME_NAME}.index(xs, 0));`),
    "the index read is the runtime's bounds-checked index",
  );

  const empty = compile("let xs: list[int] = []\n");
  assert.deepEqual(empty.codes, []);
  assert.ok(empty.code.includes(`${RUNTIME_NAME}.list()`), "the empty list is a call with no argument");

  // The runtime helper exists in the shim and makes a fresh array every time.
  assert.ok(
    empty.code.includes(`const list = (...items) => items;`),
    "the runtime shim defines the list helper",
  );
  const names = runModule(
    "runtime-list",
    [
      empty.code.slice(0, empty.code.indexOf("// ---- module initialiser ----")),
      `print(${RUNTIME_NAME}.list(1, 2).length);`,
      `print(${RUNTIME_NAME}.eq(${RUNTIME_NAME}.list(1, 2), ${RUNTIME_NAME}.list(1, 2)));`,
      `print(${RUNTIME_NAME}.list() === ${RUNTIME_NAME}.list());`,
      "",
    ].join("\n"),
  );
  assert.equal(names, "2\ntrue\nfalse\n", "the helper builds an array that `eq` compares structurally");
});

test("list literals: the emitted module is deterministic", () => {
  const source = readFixture("01-basic.setu");
  const first = compile(source);
  const second = compile(source);
  assert.equal(first.code, second.code, "the same module emits the same text twice");
});

// ---- 6. the other backends -----------------------------------------------------------------

test("list literals: every other backend reports its own diagnostic, never silence", () => {
  const source = "let xs = [1, 2, 3]\nprint(1)\n";
  const module = hirOf(source);
  // The code each backend already uses for a construct it cannot express.
  const backends: readonly (readonly [string, (m: HirModule) => { diagnostics: readonly { code: string }[] }, string])[] = [
    ["cpp", (m) => emitCppModule(m), "E9302"],
    ["cs", (m) => emitCsModule(m), "E9202"],
    ["dart", (m) => emitDartModule(m), "E8963"],
    ["go", (m) => emitGoModule(m), "E8992"],
    ["java", (m) => emitJavaModule(m), "E8982"],
    ["kotlin", (m) => emitKotlinModule(m), "E9502"],
    ["lua", (m) => emitLuaModule(m), "E9902"],
    ["php", (m) => emitPhpModule(m), "E9702"],
    ["py", (m) => emitPyModule(m), "E8972"],
    ["ruby", (m) => emitRubyModule(m), "E9802"],
    ["rust", (m) => emitRustModule(m), "E9102"],
    ["swift", (m) => emitSwiftModule(m), "E9402"],
    ["ts", (m) => emitTsModule(m), "E8952"],
    ["wasm", (m) => emitWasmModule(m), "E8942"],
    ["zig", (m) => emitZigModule(m), "E8802"],
  ];
  for (const [name, emit, code] of backends) {
    const result = emit(module);
    const codes = result.diagnostics.map((diagnostic) => diagnostic.code);
    assert.ok(
      codes.includes(code),
      `${name}: a list literal must report ${code}, got [${codes.join(", ")}]`,
    );
  }
});
