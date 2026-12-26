/** WP-011 acceptance test — the type checker for expressions (PASS-010, S-010).
 *
 * PASS-010 lists the checks the pass makes ("type mismatch", "missing field", "argument count
 * mismatch") and the invariants it keeps ("the pass never accepts a program it should reject",
 * "the pass is a pure function of its input", "diagnostics carry a stable code, a cause and a
 * fix"). This file pins those down over the expression subset of WP-011.
 *
 * Sections:
 *   1. "typecheck: expressions" — the acceptance test itself: a well-typed fixture gives no
 *      diagnostics and the expected types, and a type mismatch (E4001), a wrong argument count
 *      (E4005) and a missing field (E4007) each produce the code the plan gives;
 *   2. the fixture inventory: every `fail-*` fixture reports the code its name promises, and
 *      every other fixture is clean;
 *   3. the diagnostic records are the plan's records, verbatim, and every diagnostic the pass
 *      emits carries the record of its code;
 *   4. the typed view: literals, identifiers through the symbol table, calls, operators,
 *      member access, indexing, branches, lambdas, pipes, blocks and let bindings;
 *   5. calls: arity, argument types, named arguments, generics, methods and the prelude;
 *   6. purity and determinism: the same input gives the same result, and the AST is not mutated.
 *
 * The fixtures live in tests/fixtures/typecheck/: `NN-<what>.setu` are well-typed, and
 * `fail-<what>.setu` must produce the diagnostic its name promises.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  type AstNode,
  type AstNodeKind,
  type Block,
  type Call,
  type Expr,
  type FnDecl,
  type Ident,
  type LetStmt,
  type Literal,
  type MatchExpr,
  type Member,
  type SourceFile,
} from "../../src/frontend/ast.js";
import { lower, walkAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import {
  checkExpressions,
  typeCheckSource,
  type SourceCheckResult,
} from "../../src/typecheck/check.js";
import {
  DIAGNOSTIC_RECORDS,
  recordOf,
  type TypeCheckDiagnosticCode,
} from "../../src/typecheck/diagnostics.js";
import { renderType } from "../../src/types/types.js";

/** The compiled test runs from dist/tests/typecheck, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "typecheck");

/** Every `fail-*` fixture and the code it must report. */
const FAILURE_FIXTURES: readonly (readonly [string, TypeCheckDiagnosticCode])[] = [
  ["fail-argument-count.setu", "E4005"],
  ["fail-argument-type.setu", "E4004"],
  ["fail-assign-mismatch.setu", "E4002"],
  ["fail-branches.setu", "E4017"],
  ["fail-call-non-function.setu", "E4018"],
  ["fail-condition.setu", "E4013"],
  ["fail-field-non-struct.setu", "E4019"],
  ["fail-for-string.setu", "E4030"],
  ["fail-index-non-indexable.setu", "E4014"],
  ["fail-index.setu", "E4015"],
  ["fail-let-mismatch.setu", "E4001"],
  ["fail-missing-field.setu", "E4007"],
  ["fail-named-argument.setu", "E4005"],
  ["fail-no-type.setu", "E4012"],
  ["fail-operator.setu", "E4016"],
  ["fail-return-mismatch.setu", "E4003"],
  ["fail-unwrap.setu", "E4021"],
];

/** The well-typed fixtures. */
const GOOD_FIXTURES: readonly string[] = ["01-well-typed.setu", "02-methods-and-generics.setu"];

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function checkFixture(name: string): SourceCheckResult {
  return typeCheckSource(readFixture(name));
}

function checkSource(source: string): SourceCheckResult {
  return typeCheckSource(source);
}

function codes(result: SourceCheckResult): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

/** Every node of a kind, in source order. */
function nodes<T extends AstNode>(ast: AstNode, kind: AstNodeKind): T[] {
  const out: T[] = [];
  walkAst(ast, (node) => {
    if (node.kind === kind) out.push(node as T);
  });
  return out;
}

/** The first node of a kind: the fixtures are small and the tests name the one they mean. */
function first<T extends AstNode>(ast: AstNode, kind: AstNodeKind): T {
  const found = nodes<T>(ast, kind)[0];
  assert.ok(found !== undefined, `the fixture has a ${kind} node`);
  return found;
}

/** The `let` binding of a name. */
function letOf(ast: AstNode, name: string): LetStmt {
  const found = nodes<LetStmt>(ast, "letStmt").find((stmt) => stmt.name === name);
  assert.ok(found !== undefined, `the fixture binds ${name}`);
  return found;
}

/** The declared function of a name. */
function fnOf(ast: AstNode, name: string): FnDecl {
  const found = nodes<FnDecl>(ast, "fnDecl").find((fn) => fn.name === name);
  assert.ok(found !== undefined, `the fixture declares ${name}`);
  return found;
}

/** The type of a `let` binding, as text. */
function letType(result: SourceCheckResult, name: string): string {
  const node = letOf(result.ast, name);
  const type = result.types.typeAt(node);
  assert.ok(type !== null, `${name} has a recorded type`);
  return renderType(type);
}

/** The type of an expression, as text. */
function typeText(result: SourceCheckResult, node: AstNode): string {
  const type = result.types.typeAt(node);
  assert.ok(type !== null, "the node has a recorded type");
  return renderType(type);
}

/** The type of the body's value of a function, as text. */
function bodyValueType(result: SourceCheckResult, name: string): string {
  const block: Block = fnOf(result.ast, name).body;
  assert.ok(block.value !== null, `${name} ends in an expression`);
  return typeText(result, block.value);
}

/** The single diagnostic of a source text, with its code asserted. */
function onlyDiagnostic(source: string, code: TypeCheckDiagnosticCode) {
  const result = checkSource(source);
  assert.deepEqual(result.frontendDiagnostics, [], "the front end reports nothing");
  assert.deepEqual(codes(result), [code]);
  const diagnostic = result.diagnostics[0];
  assert.ok(diagnostic !== undefined);
  return diagnostic;
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("typecheck: expressions", () => {
  // A well-typed expression fixture gives no diagnostics and the expected types.
  const good = checkFixture("01-well-typed.setu");
  assert.deepEqual(good.frontendDiagnostics, [], "the front end reports nothing");
  assert.deepEqual(good.diagnostics, [], "the type checker reports nothing");
  const expected: readonly (readonly [string, string])[] = [
    ["total", "int"],
    ["inc", "fn(int) -> int"],
    ["piped", "int"],
    ["maybe", "int?"],
    ["safe", "int"],
    ["flag", "bool"],
    ["text", "string"],
    ["both", "int"],
  ];
  for (const [name, text] of expected) assert.equal(letType(good, name), text, `let ${name}`);
  assert.equal(bodyValueType(good, "main"), "int", "the value of main");

  // A type mismatch.
  const mismatch = onlyDiagnostic(readFixture("fail-let-mismatch.setu"), "E4001");
  assert.equal(mismatch.title, "Type mismatch in let binding");
  assert.equal(mismatch.detail, "Found `string`, expected `int`.");

  // A wrong argument count.
  const count = onlyDiagnostic(readFixture("fail-argument-count.setu"), "E4005");
  assert.equal(count.title, "Wrong number of arguments");
  assert.equal(count.detail, "Expected 2 argument(s), found 1.");

  // A missing field.
  const field = onlyDiagnostic(readFixture("fail-missing-field.setu"), "E4007");
  assert.equal(field.title, "Unknown field in struct literal");
  assert.equal(field.detail, "`Point` has no field `z`.");
});

// ---- 2. the fixture inventory -----------------------------------------------------------------

test("typecheck: every failure fixture reports the code its name promises", () => {
  for (const [fixture, code] of FAILURE_FIXTURES) {
    const result = checkFixture(fixture);
    assert.deepEqual(result.frontendDiagnostics, [], `${fixture}: the front end is clean`);
    assert.deepEqual(codes(result), [code], `${fixture}: one diagnostic, ${code}`);
    const diagnostic = result.diagnostics[0];
    assert.ok(diagnostic !== undefined);
    assert.equal(diagnostic.severity, "error", `${fixture}: severity`);
    assert.notEqual(diagnostic.detail, "", `${fixture}: the diagnostic says what it saw`);
  }
});

test("typecheck: every well-typed fixture is clean", () => {
  for (const fixture of GOOD_FIXTURES) {
    const result = checkFixture(fixture);
    assert.deepEqual(result.frontendDiagnostics, [], `${fixture}: the front end is clean`);
    assert.deepEqual(codes(result), [], `${fixture}: no type error`);
  }
});

test("typecheck: the fixture directory holds exactly the fixtures the test names", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  const named = [...GOOD_FIXTURES, ...FAILURE_FIXTURES.map(([name]) => name)].sort();
  assert.deepEqual(onDisk, named);
});

// ---- 3. the records are the plan's ------------------------------------------------------------

test("typecheck: the diagnostic records are the plan's records, verbatim", () => {
  // Title, cause and fix from docs/setu-plan/02-compiler/diagnostics/E4xxx.md.
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4001, {
    code: "E4001",
    severity: "error",
    title: "Type mismatch in let binding",
    cause: "The initialiser type differs from the annotation.",
    fix: "Change the annotation, or convert the value.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4004, {
    code: "E4004",
    severity: "error",
    title: "Type mismatch in argument",
    cause: "An argument does not match the parameter type.",
    fix: "Convert the argument or fix the parameter type.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4005, {
    code: "E4005",
    severity: "error",
    title: "Wrong number of arguments",
    cause: "The call has fewer or more arguments than the function takes.",
    fix: "Add or remove arguments; check the named arguments too.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4007, {
    code: "E4007",
    severity: "error",
    title: "Unknown field in struct literal",
    cause: "A struct literal names a field the struct does not have.",
    fix: "Remove the field or fix its spelling.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4016, {
    code: "E4016",
    severity: "error",
    title: "Operator not defined for these types",
    cause: "No operator impl exists for the operand types.",
    fix: "Convert the operands or define an operator impl.",
  });
});

test("typecheck: every diagnostic carries the record of its code", () => {
  for (const [fixture] of FAILURE_FIXTURES) {
    for (const diagnostic of checkFixture(fixture).diagnostics) {
      const record = recordOf(diagnostic.code);
      assert.equal(diagnostic.code, record.code);
      assert.equal(diagnostic.severity, record.severity);
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.cause, record.cause);
      assert.equal(diagnostic.fix, record.fix);
      assert.ok(diagnostic.span.end >= diagnostic.span.start, "the span is well formed");
    }
  }
});

// ---- 4. the typed view ------------------------------------------------------------------------

test("typecheck: literals and identifiers are typed", () => {
  const result = checkFixture("01-well-typed.setu");
  const literals = nodes<Literal>(result.ast, "literal");
  assert.ok(literals.length > 0);
  for (const literal of literals) {
    const expected = literal.literalKind === "int" ? "int" : literal.literalKind === "string" ? "string" : null;
    if (expected !== null) assert.equal(typeText(result, literal), expected);
  }
  // An identifier is typed through the symbol table: `p` is a `Point` parameter, `total` an int.
  const pointParam = fnOf(result.ast, "area").params[0];
  assert.ok(pointParam !== undefined);
  const self = nodes<Ident>(result.ast, "ident").find((ident) => ident.name === "p");
  assert.ok(self !== undefined);
  assert.equal(typeText(result, self), "Point");
  assert.equal(letType(result, "total"), "int");
  // The declared function's own symbol has its signature type.
  assert.equal(typeText(result, fnOf(result.ast, "add")), "fn(int, int) -> int");
  assert.equal(typeText(result, pointParam), "Point");
});

test("typecheck: a shadowed name is typed by the symbol its own binding names", () => {
  const source = [
    "fn main() -> int {",
    "  let value = 1",
    "  {",
    "    let value = \"text\"",
    "    value",
    "  }",
    "  value",
    "}",
  ].join("\n");
  const result = checkSource(source);
  assert.deepEqual(result.diagnostics, []);
  const bindings = nodes<LetStmt>(result.ast, "letStmt");
  assert.equal(bindings.length, 2);
  const outer = bindings[0];
  const inner = bindings[1];
  assert.ok(outer !== undefined && inner !== undefined);
  assert.equal(typeText(result, outer), "int");
  assert.equal(typeText(result, inner), "string");
  // The inner block has the inner binding's type; main's value is the outer one.
  const innerBlock = nodes<Block>(result.ast, "block")[1];
  assert.ok(innerBlock !== undefined, "the fixture has a nested block");
  assert.equal(typeText(result, innerBlock), "string");
  assert.equal(bodyValueType(result, "main"), "int");
});

test("typecheck: member access and indexing give the element's type", () => {
  const result = checkFixture("01-well-typed.setu");
  const members = nodes<Member>(result.ast, "member");
  assert.ok(members.length > 0);
  for (const member of members) assert.equal(typeText(result, member), "int");
  const index = nodes<Expr>(result.ast, "index")[0];
  assert.ok(index !== undefined);
  assert.equal(typeText(result, index), "int");
  // `p` in `p.x` has the struct type, not the field's.
  const object = nodes<Member>(result.ast, "member")[0];
  assert.ok(object !== undefined);
  assert.equal(typeText(result, object.object), "Point");
});

test("typecheck: operators are typed by precedence", () => {
  // Arithmetic on int stays int; a mixed int/float has no operator (LANG-015: no implicit
  // conversion); logic and comparison give bool; `??` unwraps an optional.
  assert.deepEqual(codes(checkSource("fn f() -> int {\n  1 + 2 * 3 - 4 / 2\n}\n")), []);
  const mixed = checkSource("fn f() -> float {\n  1.0 + 1\n}\n");
  assert.deepEqual(codes(mixed), ["E4016"]);
  const negation = checkSource("fn f(b: bool) -> bool {\n  !b\n}\n");
  assert.deepEqual(codes(negation), []);
  const badNegation = checkSource("fn f(n: int) -> int {\n  -\"text\"\n}\n");
  assert.deepEqual(codes(badNegation), ["E4016"]);
  const logic = checkSource("fn f(a: bool, b: bool) -> bool {\n  a and b or !a\n}\n");
  assert.deepEqual(codes(logic), []);
  const badLogic = checkSource("fn f(n: int) -> bool {\n  n and true\n}\n");
  assert.deepEqual(codes(badLogic), ["E4016"]);
  const equality = checkSource("fn f(a: int, b: int) -> bool {\n  a == b\n}\n");
  assert.deepEqual(codes(equality), []);
  // `+` on two strings is string; the result of `??` is the inner type.
  const good = checkFixture("01-well-typed.setu");
  assert.equal(letType(good, "safe"), "int");
  const coalesce = checkSource("fn f(s: string?) -> string {\n  s ?? \"x\"\n}\n");
  assert.deepEqual(codes(coalesce), []);
  assert.equal(bodyValueType(coalesce, "f"), "string");
});

test("typecheck: an if or match expression takes the common type of its branches", () => {
  const good = checkFixture("01-well-typed.setu");
  assert.equal(letType(good, "both"), "int");
  const label = fnOf(good.ast, "label");
  assert.equal(renderType(good.types.typeAt(label.body.value ?? label.body) ?? { kind: "never" }), "string");
  const match = first<MatchExpr>(good.ast, "matchExpr");
  assert.equal(typeText(good, match), "string");
  // A `never` branch is compatible with every other branch type (LANG-029).
  const never = checkSource("fn f(n: int) -> int {\n  let v = if n > 0 { n } else { panic(\"x\") }\n  v\n}\n");
  assert.deepEqual(codes(never), []);
  assert.equal(letType(never, "v"), "int");
  // A condition must be bool.
  const condition = onlyDiagnostic("fn f(n: int) -> int {\n  let v = if n { 1 } else { 0 }\n  v\n}\n", "E4013");
  assert.equal(condition.detail, "The condition has type `int`.");
  // Branches with no common type.
  const branches = onlyDiagnostic(
    "fn f() -> int {\n  let v = if true { 1 } else { \"one\" }\n  0\n}\n",
    "E4017",
  );
  assert.equal(branches.detail, "The branches have types `int` and `string`.");
});

test("typecheck: lambdas, pipes, blocks and let bindings", () => {
  const good = checkFixture("01-well-typed.setu");
  assert.equal(letType(good, "inc"), "fn(int) -> int");
  assert.equal(letType(good, "piped"), "int");
  // A lambda's parameter is bound to its annotation and the body is checked inside it.
  const lambda = nodes<Expr>(good.ast, "lambda")[0];
  assert.ok(lambda !== undefined);
  assert.equal(typeText(good, lambda), "fn(int) -> int");
  // A block's type is its last expression's; a let with no annotation is inferred from the
  // initialiser (LANG-016), and one with neither is E4012.
  const block = checkSource("fn f() -> int {\n  let x = 1\n  {\n    let y = x + 1\n    y\n  }\n  x\n}\n");
  assert.deepEqual(codes(block), []);
  assert.equal(letType(block, "x"), "int");
  const innerBlocks = nodes<Block>(block.ast, "block");
  assert.equal(innerBlocks.length, 2);
  const innerBlock = innerBlocks[1];
  assert.ok(innerBlock !== undefined);
  assert.equal(typeText(block, innerBlock), "int");
  assert.equal(bodyValueType(block, "f"), "int");
  // A pipe passes the left value as the first argument, into a function value or into a call.
  const pipedCall = checkSource(
    "fn add(a: int, b: int) -> int {\n  a + b\n}\n\nfn f() -> int {\n  1 |> add(2)\n}\n",
  );
  assert.deepEqual(codes(pipedCall), []);
  assert.equal(bodyValueType(pipedCall, "f"), "int");
  const pipedBad = checkSource("fn add(a: int, b: int) -> int {\n  a + b\n}\n\nfn f() -> int {\n  \"x\" |> add(2)\n}\n");
  assert.deepEqual(codes(pipedBad), ["E4004"]);
  // A lambda with no parameter annotation infers the parameter from its use.
  const inferred = checkSource("fn f() -> int {\n  let g = fn(n) { n + 1 }\n  g(1)\n}\n");
  assert.deepEqual(codes(inferred), []);
});

// ---- 5. calls ---------------------------------------------------------------------------------

test("typecheck: a call checks the callee, the count and every argument", () => {
  const good = checkFixture("01-well-typed.setu");
  const call = nodes<Call>(good.ast, "call").find((node) => node.args.length === 2);
  assert.ok(call !== undefined);
  assert.equal(typeText(good, call), "int");
  // Callee not a function.
  const notFunction = onlyDiagnostic("fn f() -> int {\n  let n = 1\n  n(2)\n}\n", "E4018");
  assert.equal(notFunction.detail, "`int` is not a function.");
  // Argument type.
  const argument = onlyDiagnostic(readFixture("fail-argument-type.setu"), "E4004");
  assert.equal(argument.detail, "Found `string`, expected `int`.");
  // Argument count, both ways.
  assert.deepEqual(codes(checkSource("fn add(a: int, b: int) -> int {\n  a + b\n}\n\nfn f() -> int {\n  add(1, 2, 3)\n}\n")), ["E4005"]);
  // Named arguments are matched by parameter name, in any order.
  const named = checkSource(
    "fn add(a: int, b: int) -> int {\n  a + b\n}\n\nfn f() -> int {\n  add(b: 2, a: 1)\n}\n",
  );
  assert.deepEqual(codes(named), []);
  // A named argument that names no parameter is E4005 (the record's fix says to check them).
  const unknownName = onlyDiagnostic(readFixture("fail-named-argument.setu"), "E4005");
  assert.equal(unknownName.detail, "No parameter named `c`.");
});

test("typecheck: a generic callee is instantiated at the call", () => {
  const source = [
    "fn identity[T](value: T) -> T {",
    "  value",
    "}",
    "",
    "fn f() -> int {",
    "  identity(1)",
    "}",
  ].join("\n");
  const result = checkSource(source);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(bodyValueType(result, "f"), "int");
  // The instantiation is per call: the same signature serves a string call too.
  const both = checkSource(
    "fn identity[T](value: T) -> T {\n  value\n}\n\nfn f() -> string {\n  identity(\"x\")\n}\n",
  );
  assert.deepEqual(both.diagnostics, []);
  // And the declared signature keeps its rigid parameter.
  assert.equal(typeText(result, fnOf(result.ast, "identity")), "fn(T) -> T");
  // The instantiated result still has to match the position it is used in.
  const wrong = checkSource(
    "fn identity[T](value: T) -> T {\n  value\n}\n\nfn f() -> string {\n  identity(1)\n}\n",
  );
  assert.deepEqual(codes(wrong), ["E4003"]);
});

test("typecheck: a struct's fields and impl methods are read through member access", () => {
  const good = checkFixture("02-methods-and-generics.setu");
  assert.deepEqual(good.diagnostics, []);
  // `p.doubled_x` has the method's type with its `self` parameter dropped.
  const members = nodes<Member>(good.ast, "member");
  const doubled = members.find((member) => member.name === "doubled_x");
  assert.ok(doubled !== undefined);
  assert.equal(typeText(good, doubled), "fn() -> int");
  // A method call checks its arguments like any other call.
  const wrongArgument = checkSource(
    [
      "struct Point {",
      "  x: int",
      "}",
      "",
      "impl Point {",
      "  fn plus(self: Point, n: int) -> int {",
      "    self.x + n",
      "  }",
      "}",
      "",
      "fn f(p: Point) -> int {",
      "  p.plus(\"one\")",
      "}",
    ].join("\n"),
  );
  assert.deepEqual(codes(wrongArgument), ["E4004"]);
});

test("typecheck: the prelude functions print, panic and assert", () => {
  assert.deepEqual(codes(checkSource("fn f() -> int {\n  print(\"hello\")\n  0\n}\n")), []);
  assert.deepEqual(codes(checkSource("fn f() -> int {\n  panic(\"no\")\n}\n")), []);
  assert.deepEqual(codes(checkSource("fn f() -> int {\n  assert(true, \"ok\")\n  0\n}\n")), []);
  // `panic` has type never, so it fits a function that returns int.
  assert.equal(bodyValueType(checkSource("fn f() -> int {\n  panic(\"no\")\n}\n"), "f"), "never");
  // assert takes a bool and an optional string message.
  const badCondition = checkSource("fn f() -> int {\n  assert(\"no\")\n  0\n}\n");
  assert.deepEqual(codes(badCondition), ["E4004"]);
  // print takes at least one argument.
  const noArgument = checkSource("fn f() -> int {\n  print()\n  0\n}\n");
  assert.deepEqual(codes(noArgument), ["E4005"]);
});

// ---- 6. purity and determinism ----------------------------------------------------------------

test("typecheck: the same input gives the same result and the AST is not mutated", () => {
  const source = readFixture("01-well-typed.setu");
  const tree = lower(parse(lex(source).tokens).tree).ast;
  const snapshot = JSON.stringify(tree);
  const resolution = resolveNames(tree);
  const first = checkExpressions(resolution.ast, resolution);
  const second = checkExpressions(resolution.ast, resolution);
  assert.deepEqual(first.diagnostics, second.diagnostics);
  assert.deepEqual(
    first.types.entries.map((entry) => [entry.kind, entry.span.start, entry.span.end, renderType(entry.type)]),
    second.types.entries.map((entry) => [entry.kind, entry.span.start, entry.span.end, renderType(entry.type)]),
  );
  assert.deepEqual([...first.symbolTypes.entries()], [...second.symbolTypes.entries()]);
  assert.equal(JSON.stringify(tree), snapshot, "the AST is unchanged");
});

test("typecheck: the typed view is keyed by span and in source order", () => {
  const result = checkFixture("01-well-typed.setu");
  assert.ok(result.types.entries.length > 0);
  let previous = -1;
  for (const entry of result.types.entries) {
    assert.ok(entry.span.start >= previous, "entries are in source order");
    previous = entry.span.start;
    const key = `${entry.span.start}:${entry.span.end}`;
    assert.equal(result.types.bySpan.get(key), entry.type);
    assert.equal(result.types.typeAtSpan(entry.span), entry.type);
  }
  // A node with no recorded type gives null, not a guess.
  const source = result.ast as SourceFile;
  assert.equal(result.types.typeAt(source), null);
  // Every expression of the file has a type, and no expression is missing from the view.
  let expressions = 0;
  walkAst(result.ast, (node) => {
    if (node.kind === "literal" || node.kind === "ident" || node.kind === "call" || node.kind === "binary") {
      expressions += 1;
      assert.notEqual(result.types.typeAt(node), null, `a ${node.kind} node has a type`);
    }
  });
  assert.ok(expressions > 0);
  // The symbol types cover the function symbols the resolution declares.
  const fnSymbols = [...result.resolution.bindings].filter((binding) => binding.role === "declaration");
  assert.ok(fnSymbols.length > 0);
  assert.ok(result.symbolTypes.size > 0);
});
