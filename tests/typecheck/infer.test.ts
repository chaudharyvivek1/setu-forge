/** WP-013 acceptance test — type inference for `let` bindings and closures (PASS-010, LANG-016).
 *
 * LANG-016 says "let infers from the initialiser" and that inference is local to a function
 * body; LANG-056 says a closure captures its environment by value. This file pins down what the
 * inference pass (`src/typecheck/infer.ts`) makes of that:
 *
 *   1. "typecheck: let and closure inference" — the acceptance test itself: an unannotated `let`
 *      gets the initialiser's type, a lambda's return type is inferred from its body, a closure
 *      capture is typed, and an un-inferable binding reports E4012;
 *   2. the fixture inventory: every `fail-*` fixture reports the code its name promises, and
 *      every other fixture is clean;
 *   3. `let` inference: the binding is fixed to the initialiser's type (never generalised), an
 *      annotation wins over the initialiser, and a binding the initialiser does not determine is
 *      E4012;
 *   4. lambdas: parameter types from an annotation or from the context, the return type from the
 *      body, nested lambdas, and a lambda that does not fit its position (E4001, E4004);
 *   5. captures: the names of the enclosing function's locals and parameters the body reads, each
 *      typed with the type of the binding it names;
 *   6. the diagnostic records are the plan's records, verbatim, and the merged result carries one
 *      diagnostic per code and span;
 *   7. purity and determinism: the same input gives the same result, and the AST is not mutated.
 *
 * The fixtures live in tests/fixtures/typecheck-infer/: `NN-<what>.setu` are well-typed, and
 * `fail-<what>.setu` must produce the diagnostic its name promises.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type {
  AstNode,
  AstNodeKind,
  Lambda,
  LetStmt,
  Param,
  SourceFile,
} from "../../src/frontend/ast.js";
import { lower, walkAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { bindingAt, resolveNames } from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import {
  DIAGNOSTIC_RECORDS,
  recordOf,
  type TypeCheckDiagnosticCode,
} from "../../src/typecheck/diagnostics.js";
import {
  checkExpressionsWithInference,
  inferLetTypes,
  typeCheckInferredSource,
  type InferredLambda,
  type InferredSourceCheckResult,
} from "../../src/typecheck/infer.js";
import { freeVars, renderType } from "../../src/types/types.js";

/** The compiled test runs from dist/tests/typecheck, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "typecheck-infer");

/** Every `fail-*` fixture and the code it must report. */
const FAILURE_FIXTURES: readonly (readonly [string, TypeCheckDiagnosticCode])[] = [
  ["fail-closure-annotation.setu", "E4001"],
  ["fail-closure-argument.setu", "E4004"],
  ["fail-uninferable-binding.setu", "E4012"],
  ["fail-uninferable-param.setu", "E4012"],
];

/** The well-typed fixtures. */
const GOOD_FIXTURES: readonly string[] = [
  "01-let-inference.setu",
  "02-closure-capture.setu",
  "03-lambda-return.setu",
  "04-context-parameter.setu",
  "05-nested-lambda.setu",
];

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

function inferFixture(name: string): InferredSourceCheckResult {
  return typeCheckInferredSource(readFixture(name));
}

function inferSource(source: string): InferredSourceCheckResult {
  return typeCheckInferredSource(source);
}

function codes(result: InferredSourceCheckResult): string[] {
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

/** The `let` binding of a name. */
function letOf(ast: AstNode, name: string): LetStmt {
  const found = nodes<LetStmt>(ast, "letStmt").find((stmt) => stmt.name === name);
  assert.ok(found !== undefined, `the fixture binds ${name}`);
  return found;
}

/** The type of a `let` binding, as text, from the inferred view. */
function letType(result: InferredSourceCheckResult, name: string): string {
  const node = letOf(result.ast, name);
  const type = result.types.typeAt(node);
  assert.ok(type !== null, `${name} has a recorded type`);
  return renderType(type);
}

/** The inference facts of the lambda at `index` (source order). */
function lambdaAt(result: InferredSourceCheckResult, index: number): InferredLambda {
  const found = result.inference.lambdas[index];
  assert.ok(found !== undefined, `the fixture has lambda ${index}`);
  return found;
}

/** The captures of a lambda as `name: type` text, in the order the body reads them. */
function captureText(lambda: InferredLambda): string[] {
  return lambda.captures.map((capture) => `${capture.name}: ${renderType(capture.type)}`);
}

/** The single diagnostic of a source text, with its code asserted. */
function onlyDiagnostic(source: string, code: TypeCheckDiagnosticCode) {
  const result = inferSource(source);
  assert.deepEqual(result.frontendDiagnostics, [], "the front end reports nothing");
  assert.deepEqual(codes(result), [code]);
  const diagnostic = result.diagnostics[0];
  assert.ok(diagnostic !== undefined);
  return diagnostic;
}

// ---- 1. the acceptance test -------------------------------------------------------------------

test("typecheck: let and closure inference", () => {
  // An unannotated `let` gets the type of its initialiser (LANG-016).
  const lets = inferFixture("01-let-inference.setu");
  assert.deepEqual(lets.frontendDiagnostics, [], "the front end reports nothing");
  assert.deepEqual(lets.diagnostics, [], "the inference pass reports nothing");
  const expectedLets: readonly (readonly [string, string])[] = [
    ["total", "int"],
    ["ratio", "float"],
    ["name", "string"],
    ["flag", "bool"],
    ["count", "int"],
    ["doubled", "int"],
  ];
  for (const [name, text] of expectedLets) {
    assert.equal(letType(lets, name), text, `let ${name}`);
    const fact = lets.inference.lets.find((binding) => binding.name === name);
    assert.ok(fact !== undefined, `the pass inferred ${name}`);
    assert.equal(renderType(fact.type), text, `let ${name}: the inference fact`);
    assert.equal(fact.annotated, false, `let ${name} writes no annotation`);
  }
  // An annotated binding keeps its annotation and is marked as annotated.
  assert.equal(letType(lets, "annotated"), "int");
  const annotated = lets.inference.lets.find((binding) => binding.name === "annotated");
  assert.ok(annotated !== undefined);
  assert.equal(annotated.annotated, true);

  // A lambda's return type is inferred from its body.
  const returns = inferFixture("03-lambda-return.setu");
  assert.deepEqual(returns.diagnostics, [], "the inference pass reports nothing");
  assert.equal(letType(returns, "twice"), "fn(int) -> int");
  assert.equal(letType(returns, "shout"), "fn(string) -> string");
  assert.equal(letType(returns, "bump"), "fn(int) -> int");
  // A `let` inside a lambda body is inferred from its initialiser like any other (LANG-016).
  assert.equal(letType(returns, "next"), "int");
  const bump = returns.inference.lambdas.find((lambda) => renderType(lambda.type) === "fn(int) -> int");
  assert.ok(bump !== undefined, "the block-bodied lambda was inferred");
  assert.equal(renderType(bump.returnType), "int", "the return type is the body's type");
  assert.deepEqual(
    bump.paramTypes.map((type) => renderType(type)),
    ["int"],
    "the parameter type is the annotation",
  );

  // A closure capture is typed: the capture carries the type of the binding it names.
  const closure = inferFixture("02-closure-capture.setu");
  assert.deepEqual(closure.diagnostics, [], "the inference pass reports nothing");
  const add = lambdaAt(closure, 0);
  assert.equal(renderType(add.type), "fn(int) -> int");
  assert.deepEqual(captureText(add), ["base: int", "step: int"], "the captures are typed");
  for (const capture of add.captures) {
    assert.equal(typeof capture.symbol, "number", "a capture names the symbol it reads");
  }
  assert.equal(letType(closure, "add"), "fn(int) -> int", "the lambda's binding has its type");

  // An un-inferable binding reports the right code: E4012.
  const param = onlyDiagnostic(readFixture("fail-uninferable-param.setu"), "E4012");
  assert.equal(param.title, "Cannot infer type");
  assert.equal(param.detail, "Parameter `x` has no annotation and no expected type.");
  const binding = onlyDiagnostic(readFixture("fail-uninferable-binding.setu"), "E4012");
  assert.equal(binding.title, "Cannot infer type");
  assert.equal(binding.detail, "`count` has no initialiser and no type annotation.");
});

// ---- 2. the fixture inventory -----------------------------------------------------------------

test("typecheck: infer — every failure fixture reports the code its name promises", () => {
  for (const [fixture, code] of FAILURE_FIXTURES) {
    const result = inferFixture(fixture);
    assert.deepEqual(result.frontendDiagnostics, [], `${fixture}: the front end is clean`);
    assert.deepEqual(codes(result), [code], `${fixture}: one diagnostic, ${code}`);
    const diagnostic = result.diagnostics[0];
    assert.ok(diagnostic !== undefined);
    assert.equal(diagnostic.severity, "error", `${fixture}: severity`);
    assert.notEqual(diagnostic.detail, "", `${fixture}: the diagnostic says what it saw`);
  }
});

test("typecheck: infer — every well-typed fixture is clean", () => {
  for (const fixture of GOOD_FIXTURES) {
    const result = inferFixture(fixture);
    assert.deepEqual(result.frontendDiagnostics, [], `${fixture}: the front end is clean`);
    assert.deepEqual(codes(result), [], `${fixture}: no type error`);
  }
});

test("typecheck: infer — the fixture directory holds exactly the fixtures the test names", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  const named = [...GOOD_FIXTURES, ...FAILURE_FIXTURES.map(([name]) => name)].sort();
  assert.deepEqual(onDisk, named);
});

// ---- 3. let inference -------------------------------------------------------------------------

test("typecheck: infer — an unannotated let is fixed to its initialiser's type", () => {
  const result = inferFixture("01-let-inference.setu");
  // The binding is fixed, not generalised: its type is the initialiser's type itself, with no
  // type variable left in it (LANG-016: a signature is always written out).
  for (const binding of result.inference.lets) {
    assert.deepEqual(
      freeVars(binding.type),
      [],
      `let ${binding.name} is a fixed type, not a type variable`,
    );
  }
  // The binding's symbol is typed in the symbol table, so an identifier that names it is typed.
  const fact = result.inference.lets.find((binding) => binding.name === "doubled");
  assert.ok(fact !== undefined && fact.symbol !== null);
  const symbolType = result.inference.symbolTypes.get(fact.symbol);
  assert.ok(symbolType !== undefined, "the binding's symbol has a type");
  assert.equal(renderType(symbolType), "int");
});

test("typecheck: infer — a binding the initialiser does not determine is E4012", () => {
  // The lambda parameter has neither an annotation nor a context, so the binding has no type:
  // one message, at the parameter — the cause — and not a second one at the binding.
  const param = onlyDiagnostic("let f = fn(x) x\n", "E4012");
  assert.equal(param.span.end - param.span.start, 1, "the span is the parameter name");
  assert.match(param.cause, /cannot be inferred/);
  assert.equal(param.fix, "Add a type annotation.");

  // A binding with no initialiser at all is E4012 too.
  const bare = onlyDiagnostic("fn main() -> int {\n  let count\n  0\n}\n", "E4012");
  assert.equal(bare.detail, "`count` has no initialiser and no type annotation.");

  // A name the resolution could not bind is E3001 from PASS-006: the inference pass does not
  // report the same mistake again.
  const unbound = inferSource("let x = unknownName\n");
  assert.deepEqual(codes(unbound), [], "no inference diagnostic on an unbound name");
  assert.deepEqual(
    unbound.frontendDiagnostics.map((diagnostic) => diagnostic.code),
    ["E3001"],
    "the name resolver reports the unbound name",
  );
});

test("typecheck: infer — an annotation wins over the initialiser", () => {
  const result = inferSource("let n: int = 3\nlet f: fn(int) -> int = fn(x) x + 1\n");
  assert.deepEqual(codes(result), [], "an annotated binding is clean");
  assert.equal(letType(result, "n"), "int");
  assert.equal(letType(result, "f"), "fn(int) -> int");
  // The annotation is the context: the parameter `x` has no annotation and is still typed.
  const lambda = lambdaAt(result, 0);
  assert.deepEqual(
    lambda.paramTypes.map((type) => renderType(type)),
    ["int"],
    "the parameter type comes from the binding's annotation",
  );
  assert.equal(renderType(lambda.returnType), "int");
});

// ---- 4. lambdas -------------------------------------------------------------------------------

test("typecheck: infer — a lambda parameter's type comes from its annotation or its context", () => {
  const result = inferFixture("04-context-parameter.setu");
  assert.deepEqual(result.diagnostics, [], "the inference pass reports nothing");
  assert.equal(letType(result, "double"), "fn(int) -> int");
  assert.equal(letType(result, "offset"), "int");
  // Both lambdas have an unannotated parameter `x` and both are typed `int`: the first from the
  // annotation of the `let` that holds it, the second from the parameter of `apply`.
  const lambdas = result.inference.lambdas;
  assert.equal(lambdas.length, 2, "two lambdas in the fixture");
  for (const lambda of lambdas) {
    assert.equal(renderType(lambda.type), "fn(int) -> int");
    assert.deepEqual(
      lambda.paramTypes.map((type) => renderType(type)),
      ["int"],
      "the parameter type comes from the context",
    );
    assert.equal(renderType(lambda.returnType), "int");
  }
  // The parameter's symbol is typed, so the body's use of it is typed too.
  const param = nodes<Param>(result.ast, "param").find((node) => node.name === "x");
  assert.ok(param !== undefined);
  const binding = bindingAt(result.resolution, param.span);
  assert.ok(binding !== null, "the parameter is bound");
  const symbolType = result.inference.symbolTypes.get(binding.symbol);
  assert.ok(symbolType !== undefined);
  assert.equal(renderType(symbolType), "int");
});

test("typecheck: infer — a lambda that does not fit its position is reported with its code", () => {
  // E4001: the lambda does not fit the annotation of the binding that holds it. The expression
  // checker reports the same mismatch; the merged result carries it once.
  const annotation = onlyDiagnostic(readFixture("fail-closure-annotation.setu"), "E4001");
  assert.equal(annotation.title, "Type mismatch in let binding");
  assert.equal(annotation.detail, "Found `fn(int) -> string`, expected `fn(int) -> int`.");

  // E4004: the lambda does not fit the parameter of the call it is passed to.
  const argument = onlyDiagnostic(readFixture("fail-closure-argument.setu"), "E4004");
  assert.equal(argument.title, "Type mismatch in argument");
  assert.equal(argument.detail, "Found `fn(int) -> string`, expected `fn(int) -> int`.");

  // E4003: the lambda does not fit the declared return type of the function returning it.
  const returned = onlyDiagnostic(
    "fn make() -> fn(int) -> int {\n  return fn(x: int) \"hi\"\n}\n",
    "E4003",
  );
  assert.equal(returned.title, "Type mismatch in return");
  assert.equal(returned.detail, "Found `fn(int) -> string`, expected `fn(int) -> int`.");
});

test("typecheck: infer — a nested lambda takes its parameter type from the outer result type", () => {
  const result = inferFixture("05-nested-lambda.setu");
  assert.deepEqual(result.diagnostics, [], "the inference pass reports nothing");
  assert.equal(letType(result, "add"), "fn(int) -> fn(int) -> int");
  assert.equal(letType(result, "plus_two"), "fn(int) -> int");
  const outer = lambdaAt(result, 0);
  assert.equal(renderType(outer.type), "fn(int) -> fn(int) -> int");
  const inner = lambdaAt(result, 1);
  assert.equal(renderType(inner.type), "fn(int) -> int", "the inner lambda's type");
  assert.equal(renderType(inner.returnType), "int");

  // With no annotation at all, the inner parameter has no context and is E4012.
  const bare = onlyDiagnostic("let f = fn(a: int) fn(b) a + b\n", "E4012");
  assert.equal(bare.detail, "Parameter `b` has no annotation and no expected type.");
});

test("typecheck: infer — the lambda's type in the view is the inferred one", () => {
  const result = inferFixture("04-context-parameter.setu");
  const lambdas = nodes<Lambda>(result.ast, "lambda");
  assert.equal(lambdas.length, 2);
  for (const lambda of lambdas) {
    const type = result.types.typeAt(lambda);
    assert.ok(type !== null, "the lambda has a recorded type");
    assert.equal(renderType(type), "fn(int) -> int");
  }
  // The view holds the expression checker's entries with the inferred ones on top: every node
  // WP-011 typed is still there.
  assert.ok(result.types.entries.length > 0);
  for (const entry of result.types.entries) {
    assert.ok(entry.span.end >= entry.span.start, "the span is well formed");
  }
});

// ---- 5. captures ------------------------------------------------------------------------------

test("typecheck: infer — a closure capture is typed", () => {
  const result = inferFixture("02-closure-capture.setu");
  const add = lambdaAt(result, 0);
  assert.deepEqual(captureText(add), ["base: int", "step: int"]);

  // A parameter of the enclosing function is a capture too, and so is a local of an enclosing
  // lambda; a module-level function is not a capture (the file reaches it anyway).
  const nested = inferFixture("05-nested-lambda.setu");
  assert.deepEqual(captureText(lambdaAt(nested, 0)), [], "the outer lambda captures nothing");
  assert.deepEqual(captureText(lambdaAt(nested, 1)), ["a: int"], "the inner captures `a`");

  const withFn = inferSource("fn double(n: int) -> int {\n  return n * 2\n}\nlet f = fn(x: int) double(x)\n");
  assert.deepEqual(codes(withFn), [], "calling a module function is clean");
  assert.deepEqual(captureText(lambdaAt(withFn, 0)), [], "a module function is not a capture");

  // A lambda that captures a parameter of the function it is written in: the capture's type is
  // the parameter's type, not the type of the lambda's own parameter.
  const mixed = inferSource(
    "fn label(prefix: string) -> fn(int) -> string {\n" +
      "  let loud = true\n" +
      "  return fn(n: int) prefix\n" +
      "}\n",
  );
  assert.deepEqual(codes(mixed), [], "the fixture is clean");
  assert.deepEqual(captureText(lambdaAt(mixed, 0)), ["prefix: string"], "the parameter is captured");
});

// ---- 6. the records are the plan's ------------------------------------------------------------

test("typecheck: infer — the diagnostic records are the plan's records, verbatim", () => {
  // Title, cause and fix from docs/setu-plan/02-compiler/diagnostics/E4xxx.md.
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4012, {
    code: "E4012",
    severity: "error",
    title: "Cannot infer type",
    cause: "The type of a binding cannot be inferred from its use.",
    fix: "Add a type annotation.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4001, {
    code: "E4001",
    severity: "error",
    title: "Type mismatch in let binding",
    cause: "The initialiser type differs from the annotation.",
    fix: "Change the annotation, or convert the value.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4003, {
    code: "E4003",
    severity: "error",
    title: "Type mismatch in return",
    cause: "The returned expression does not match the declared return type.",
    fix: "Convert the value, or change the return type.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E4004, {
    code: "E4004",
    severity: "error",
    title: "Type mismatch in argument",
    cause: "An argument does not match the parameter type.",
    fix: "Convert the argument or fix the parameter type.",
  });
});

test("typecheck: infer — every diagnostic carries the record of its code", () => {
  for (const [fixture] of FAILURE_FIXTURES) {
    const result = inferFixture(fixture);
    for (const diagnostic of result.diagnostics) {
      const record = recordOf(diagnostic.code);
      assert.equal(diagnostic.code, record.code);
      assert.equal(diagnostic.severity, record.severity);
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.cause, record.cause);
      assert.equal(diagnostic.fix, record.fix);
      assert.ok(diagnostic.span.end >= diagnostic.span.start, "the span is well formed");
    }
    // The pass reports the same diagnostics on its own as it does in the merged result.
    assert.deepEqual(
      result.inference.diagnostics.map((diagnostic) => diagnostic.code),
      codes(result),
      `${fixture}: the merged result carries no extra diagnostic`,
    );
  }
});

test("typecheck: infer — the merged result carries one diagnostic per code and span", () => {
  // Both the expression checker and the inference pass see the mismatch; the reader sees one.
  for (const [fixture] of FAILURE_FIXTURES) {
    const result = inferFixture(fixture);
    const seen = new Set<string>();
    for (const diagnostic of result.diagnostics) {
      const key = `${diagnostic.code}@${diagnostic.span.start}:${diagnostic.span.end}`;
      assert.ok(!seen.has(key), `${fixture}: ${key} is reported once`);
      seen.add(key);
    }
  }
});

// ---- 7. purity and determinism ----------------------------------------------------------------

test("typecheck: infer — the pass is a pure function of its input", () => {
  const source = readFixture("02-closure-capture.setu");
  const first = inferSource(source);
  const second = inferSource(source);
  const facts = (result: InferredSourceCheckResult) => ({
    lets: result.inference.lets.map((binding) => [binding.name, renderType(binding.type)]),
    lambdas: result.inference.lambdas.map((lambda) => [
      renderType(lambda.type),
      renderType(lambda.returnType),
      captureText(lambda),
    ]),
    diagnostics: result.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.span.start]),
  });
  assert.deepEqual(facts(first), facts(second), "the same input gives the same inference");

  // The AST is not mutated: the pass refines its view, it does not rewrite the tree.
  const lexed = lex(source);
  const lowered = lower(parse(lexed.tokens).tree);
  const before = JSON.stringify(lowered.ast);
  const resolution = resolveNames(lowered.ast);
  const ast: SourceFile = resolution.ast;
  const inference = inferLetTypes(ast, resolution);
  assert.equal(JSON.stringify(ast), before, "the AST is unchanged");
  assert.equal(inference.lets.length, 3, "the pass infers every `let` of the file");
  assert.equal(inference.lambdas.length, 1, "the pass infers the lambda");
  assert.deepEqual(captureText(inference.lambdas[0] as InferredLambda), ["base: int", "step: int"]);

  // `inferLetTypes` and the merged helper agree about the facts.
  const merged = checkExpressionsWithInference(ast, resolution);
  assert.deepEqual(
    merged.inference.lambdas.map((lambda) => renderType(lambda.type)),
    inference.lambdas.map((lambda) => renderType(lambda.type)),
  );
  assert.deepEqual(merged.diagnostics, inference.diagnostics, "the merged diagnostics are the pass's");
});
