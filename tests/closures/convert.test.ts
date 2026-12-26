/** WP-056 acceptance test — closure conversion to environment records (PASS-020, LANG-056).
 *
 * PASS-020 says the pass "turns closures into functions plus an environment record", its check is
 * "Escaping capture of a mut binding", and its invariants are that the pass is a pure function of
 * its input and that its diagnostics carry a stable code, a cause and a fix. LANG-056 adds that a
 * closure "captures its environment by value; mut capture needs an explicit capture clause".
 * This file pins those down.
 *
 * Sections:
 *   1. "closures: conversion to environment records" — the acceptance test itself: a capturing
 *      lambda gets an environment record with exactly the bindings it captures, a lambda that
 *      captures nothing gets no environment at all, and nested captures are forwarded through the
 *      lambda between them;
 *   2. the fixture inventory: every fixture converts with no diagnostic except the one that
 *      captures a `mut` binding, and every fixture's module still holds HIR nodes only;
 *   3. nested captures and forwarding, on a source written for the case;
 *   4. what is not a capture: a global name, a name the lambda binds itself, and a shadowed name;
 *   5. a mutable capture: the field is by reference, a write through it is rewritten, and the
 *      pass reports W1047;
 *   6. purity and determinism: the input module is not modified (it is deep-frozen before the
 *      run), the same module gives a deep-equal result, and two runs share no node;
 *   7. every position a lambda can appear in: a lambda in any of them is lifted, no lambda is
 *      left behind, and a second run over the converted module finds nothing left to lift;
 *   8. the diagnostic record: W1047 follows the wording rules of the style guide.
 *
 * The fixtures live in tests/fixtures/closures/: one `.setu` file per case.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CLOSURE_DIAGNOSTIC_RECORDS,
  INFERRED_TYPE_NAME,
  closureName,
  convertClosures,
  environmentName,
  environmentParam,
  type ClosureConversionResult,
  type LiftedClosure,
} from "../../src/closures/convert.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import {
  hirChildren,
  isHirNode,
  type HirBlock,
  type HirExpr,
  type HirFunction,
  type HirModule,
  type HirNode,
  type HirStmt,
  type HirType,
} from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/closures, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "closures");

const GOOD_FIXTURES = [
  "01-capturing.setu",
  "02-non-capturing.setu",
  "03-nested.setu",
  "04-mutable-capture.setu",
  "05-no-lambda.setu",
  "06-toplevel.setu",
];

// ---- helpers -----------------------------------------------------------------------------------

/** Lex, parse and lower one source text to its HIR module. Fails on any frontend diagnostic. */
function hirOf(source: string): HirModule {
  const tokens = lex(source);
  const tokenList = Array.isArray(tokens) ? tokens : tokens.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the source must parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower to an AST clean");
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(hir.diagnostics, [], "the source must lower to an HIR clean");
  return hir.hir;
}

/** Lower one fixture to its HIR module. */
function hirOfFixture(name: string): HirModule {
  return hirOf(readFileSync(join(FIXTURES, name), "utf8"));
}

/** Convert one fixture. */
function converted(name: string): ClosureConversionResult {
  return convertClosures(hirOfFixture(name));
}

/** The lifted function named `name` in a converted module, or a failure. */
function liftedOf(result: ClosureConversionResult, name: string): HirFunction {
  const found = result.module.declarations.find(
    (declaration): declaration is HirFunction =>
      declaration.kind === "function" && declaration.name === name,
  );
  assert.ok(found, `the module must declare a function named '${name}'`);
  return found;
}

/** One type as this test spells it. */
function typeText(type: HirType | null): string {
  if (type === null) return "null";
  if (type.kind === "typeRef") {
    const args = type.args.length === 0 ? "" : `[${type.args.map(typeText).join(", ")}]`;
    return `${type.name}${args}`;
  }
  if (type.kind === "typeOptional") return `${typeText(type.inner)}?`;
  if (type.kind === "typeUnion") return `${typeText(type.left)} | ${typeText(type.right)}`;
  return `fn(${type.params.map(typeText).join(", ")}) -> ${typeText(type.result)}`;
}

/** An expression as a compact source-like text, for the assertions that read a rewritten body. */
function exprText(node: HirExpr): string {
  switch (node.kind) {
    case "listLiteral":
      return `[${node.elements.map(exprText).join(", ")}]`;
    case "literal":
      return node.text;
    case "ident":
      return node.name;
    case "member":
      return `${exprText(node.object)}.${node.name}`;
    case "index":
      return `${exprText(node.object)}[${exprText(node.index)}]`;
    case "call": {
      const args = node.args.map((arg) => (arg.name === null ? "" : `${arg.name}: `) + exprText(arg.value));
      return `${exprText(node.callee)}(${args.join(", ")})`;
    }
    case "binary":
      return `(${exprText(node.left)} ${node.op} ${exprText(node.right)})`;
    case "unary":
      return `${node.op}${exprText(node.operand)}`;
    case "assign":
      return `${exprText(node.target)} ${node.op} ${exprText(node.value)}`;
    case "pipe":
      return `${exprText(node.left)} |> ${exprText(node.right)}`;
    case "lambda":
      return `fn(${node.params.map((param) => param.name).join(", ")}) ${bodyText(node.body)}`;
    case "ifExpr":
      return `if ${exprText(node.condition)} ${blockText(node.then)} else ${branchText(node.else)}`;
    case "matchExpr":
      return `match ${exprText(node.subject)} { ${node.arms.map((arm) => exprText(arm.body)).join(" | ")} }`;
  }
}

/** A block as a compact text. */
function blockText(node: HirBlock): string {
  const parts: string[] = [];
  for (const statement of node.statements) parts.push(stmtText(statement));
  if (node.value !== null) parts.push(exprText(node.value));
  return `{ ${parts.join("; ")} }`;
}

/** The else branch of an if-expression: a block or another if-expression. */
function branchText(node: HirBlock | HirExpr): string {
  return node.kind === "block" ? blockText(node) : exprText(node);
}

/** A lambda's body — a block or a single expression — as a compact text. */
function bodyText(node: HirBlock | HirExpr): string {
  return branchText(node);
}

/** A statement as a compact text. */
function stmtText(node: HirStmt): string {
  switch (node.kind) {
    case "letStmt": {
      const type = node.type === null ? "" : `: ${typeText(node.type)}`;
      const value = node.initializer === null ? "" : ` = ${exprText(node.initializer)}`;
      return `let ${node.mutable ? "mut " : ""}${node.name}${type}${value}`;
    }
    case "exprStmt":
      return exprText(node.expression);
    case "returnStmt":
      return node.value === null ? "return" : `return ${exprText(node.value)}`;
    case "block":
      return blockText(node);
    case "ifStmt":
      return `if ${exprText(node.condition)} ${blockText(node.then)}`;
    case "whileStmt":
      return `while ${exprText(node.condition)} ${blockText(node.body)}`;
    case "forStmt":
      return `for ${exprText(node.iterable)} ${blockText(node.body)}`;
    case "tryStmt":
      return `try ${blockText(node.body)}`;
    case "throwStmt":
      return `throw ${exprText(node.value)}`;
    case "deferStmt":
      return `defer ${blockText(node.body)}`;
    case "guardStmt":
      return `guard ${exprText(node.condition)} ${blockText(node.body)}`;
    case "breakStmt":
      return "break";
    case "continueStmt":
      return "continue";
  }
}

/** Every node of a tree, in a stable order (the node, then its children). */
function nodesOf(root: HirNode): HirNode[] {
  const out: HirNode[] = [];
  const visit = (node: HirNode): void => {
    out.push(node);
    for (const child of hirChildren(node)) visit(child);
  };
  visit(root);
  return out;
}

/** A deep copy of a node with every object frozen, so a write to it throws. */
function frozen<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) frozen(child);
    Object.freeze(value);
  }
  return value;
}

// ---- 1. the acceptance test --------------------------------------------------------------------

test("closures: conversion to environment records", () => {
  // A capturing lambda: one environment record with exactly the bindings it captures.
  const capturing = converted("01-capturing.setu");
  assert.equal(capturing.changed, true);
  assert.deepEqual(capturing.diagnostics, []);
  assert.equal(capturing.closures.length, 1);
  assert.equal(capturing.environments.length, 1);
  const closure = capturing.closures[0];
  assert.ok(closure, "the module holds one closure");
  assert.equal(closure.name, "$closure0");
  assert.equal(closure.name, closureName(0));
  assert.equal(closure.environment, "$Env0");
  assert.equal(closure.environment, environmentName(0));
  assert.equal(closure.environmentParam, "$env0");
  assert.equal(closure.environmentParam, environmentParam(0));
  // Exactly the captured bindings, in the order they are first read: `n` and `step`, and nothing
  // else — not `x` (the lambda's own parameter) and not `add` (the binding it is stored in).
  assert.deepEqual(closure.captures, ["n", "step"]);

  const environment = capturing.environments[0];
  assert.ok(environment, "the module holds one environment record");
  assert.equal(environment.name, "$Env0");
  assert.equal(environment.closure, "$closure0");
  assert.deepEqual(
    environment.fields.map((field) => [field.name, field.field, field.mutable, field.byReference]),
    [
      ["n", "n", false, false],
      ["step", "step", false, false],
    ],
  );
  assert.deepEqual(environment.fields.map((field) => typeText(field.type)), ["int", "int"]);
  // The record is a struct declaration of the module, with one field per capture.
  assert.equal(environment.struct.kind, "struct");
  assert.equal(environment.struct.name, "$Env0");
  assert.deepEqual(environment.struct.fields.map((field) => field.name), ["n", "step"]);
  assert.deepEqual(environment.struct.fields.map((field) => typeText(field.type)), ["int", "int"]);

  // The lambda is lifted to a top-level function whose first parameter is the environment, then
  // the lambda's own parameters in source order.
  assert.deepEqual(
    closure.function.params.map((param) => [param.name, typeText(param.type)]),
    [
      ["$env0", "$Env0"],
      ["x", "int"],
    ],
  );
  assert.equal(closure.function.exported, false);
  assert.equal(closure.function.async, false);
  assert.deepEqual(closure.function.generics, []);
  assert.deepEqual(closure.function.effects.effects, []);
  assert.equal(closure.function.returnType.kind, "typeRef");
  assert.equal(typeText(closure.function.returnType), INFERRED_TYPE_NAME);
  // The body reads each capture from the environment.
  assert.equal(blockText(closure.function.body), "{ ((x + $env0.n) + $env0.step) }");

  // The module: the input's declarations, then the record, then the lifted function; the lambda
  // is gone and its site builds the record from the values the enclosing scope holds.
  assert.deepEqual(
    capturing.module.declarations.map((declaration) => `${declaration.kind}:${declaration.name}`),
    ["function:adder", "struct:$Env0", "function:$closure0"],
  );
  const adder = liftedOf(capturing, "adder");
  assert.equal(blockText(adder.body), "{ let step: int = 2; let add = $Env0(n: n, step: step); add(3) }");
  assert.equal(nodesOf(capturing.module).filter((node) => node.kind === "lambda").length, 0);

  // A lambda that captures nothing: no environment, no record, no environment parameter.
  const plain = converted("02-non-capturing.setu");
  assert.equal(plain.changed, true);
  assert.deepEqual(plain.diagnostics, []);
  assert.equal(plain.closures.length, 1);
  assert.equal(plain.environments.length, 0);
  const bare = plain.closures[0];
  assert.ok(bare, "the module holds one closure");
  assert.equal(bare.name, "$closure0");
  assert.equal(bare.environment, null);
  assert.equal(bare.environmentParam, null);
  assert.deepEqual(bare.captures, []);
  assert.deepEqual(bare.function.params.map((param) => param.name), ["x"]);
  assert.deepEqual(
    plain.module.declarations.map((declaration) => `${declaration.kind}:${declaration.name}`),
    ["function:plain", "function:$closure0"],
  );
  assert.equal(blockText(liftedOf(plain, "plain").body), "{ let inc = $closure0; inc(41) }");
  assert.equal(blockText(bare.function.body), "{ (x + 1) }");

  // Nested closures: the inner lambda captures `b` (a local of the outer lambda) and `n` (a
  // parameter of `compose`). The outer lambda captures `n` and forwards it to the inner record.
  const nested = converted("03-nested.setu");
  assert.deepEqual(nested.diagnostics, []);
  assert.equal(nested.closures.length, 2);
  assert.deepEqual(nested.closures.map((entry) => entry.name), ["$closure0", "$closure1"]);
  const outer = nested.closures[0];
  const inner = nested.closures[1];
  assert.ok(outer && inner, "the module holds two closures");
  assert.deepEqual(outer.captures, ["n"]);
  assert.deepEqual(outer.nested, ["$closure1"]);
  assert.deepEqual(inner.captures, ["b", "n"]);
  assert.deepEqual(inner.nested, []);
  assert.deepEqual(
    nested.environments.map((entry) => [entry.name, entry.fields.map((field) => field.name)]),
    [
      ["$Env0", ["n"]],
      ["$Env1", ["b", "n"]],
    ],
  );
  // The outer body supplies `b` from its own local and `n` from its own environment.
  assert.equal(
    blockText(outer.function.body),
    "{ let b: int = (a + $env0.n); let inner = $Env1(b: b, n: $env0.n); inner(1) }",
  );
  // The inner body reads both from its own environment.
  assert.equal(blockText(inner.function.body), "{ (($env1.b + c) + $env1.n) }");
  assert.deepEqual(
    nested.module.declarations.map((declaration) => `${declaration.kind}:${declaration.name}`),
    [
      "function:compose",
      "struct:$Env0",
      "struct:$Env1",
      "function:$closure0",
      "function:$closure1",
    ],
  );
  assert.equal(blockText(liftedOf(nested, "compose").body), "{ let outer = $Env0(n: n); outer(2) }");
});

// ---- 2. the fixture inventory ------------------------------------------------------------------

test("closures: fixture inventory", () => {
  assert.deepEqual(readdirSync(FIXTURES).sort(), GOOD_FIXTURES);

  const diagnosticsByFixture = new Map(GOOD_FIXTURES.map((name) => [name, converted(name).diagnostics]));
  for (const name of GOOD_FIXTURES) {
    const result = converted(name);
    const expected = name === "04-mutable-capture.setu" ? ["W1047"] : [];
    assert.deepEqual(
      (diagnosticsByFixture.get(name) ?? []).map((diagnostic) => diagnostic.code),
      expected,
      `${name} must report exactly the diagnostics its name promises`,
    );
    // Every node of the converted module is an HIR node, and no lambda is left.
    for (const node of nodesOf(result.module)) assert.ok(isHirNode(node), `${name}: HIR node expected`);
    assert.equal(
      nodesOf(result.module).filter((node) => node.kind === "lambda").length,
      0,
      `${name} must leave no lambda behind`,
    );
    // Every closure has a lifted function in the module, and every environment has a struct.
    for (const closure of result.closures) {
      assert.equal(liftedOf(result, closure.name).name, closure.name);
      assert.ok(
        result.module.declarations.some(
          (declaration) => declaration.kind === "struct" && declaration.name === closure.environment,
        ) === (closure.environment !== null),
        `${name}: a closure has a struct exactly when it has an environment`,
      );
    }
    assert.deepEqual(
      result.environments.map((environment) => environment.name),
      result.closures.filter((closure) => closure.environment !== null).map((closure) => closure.environment),
    );
  }

  // 05: no lambda, so nothing changes and the module is the input.
  const noLambda = converted("05-no-lambda.setu");
  assert.equal(noLambda.changed, false);
  assert.deepEqual(noLambda.closures, []);
  assert.deepEqual(noLambda.environments, []);
  assert.deepEqual(noLambda.module, hirOfFixture("05-no-lambda.setu"));

  // 06: the module initialiser is a function body too — the lambda there captures the
  // initialiser's `let factor`, and the lifted function joins the module.
  const toplevel = converted("06-toplevel.setu");
  assert.deepEqual(toplevel.diagnostics, []);
  assert.deepEqual(toplevel.closures[0]?.captures, ["factor"]);
  assert.equal(toplevel.closures[0]?.environment, "$Env0");
  assert.equal(
    blockText(toplevel.module.init),
    "{ let factor: int = 3; let scale = $Env0(factor: factor); scale(2) }",
  );
  assert.deepEqual(
    toplevel.module.declarations.map((declaration) => `${declaration.kind}:${declaration.name}`),
    ["struct:$Env0", "function:$closure0"],
  );
  assert.equal(toplevel.module.name, "toplevel");
});

// ---- 3. nested captures and forwarding ---------------------------------------------------------

test("closures: nested captures are forwarded through every lambda between them", () => {
  // `a` is bound in `f`; the innermost lambda reads it through two lambdas in between.
  const result = convertClosures(
    hirOf(`
      fn f(a: int) -> int {
        let l1 = fn(b: int) {
          let l2 = fn(c: int) {
            let l3 = fn(d: int) { a + b + c + d }
            l3(1)
          }
          l2(2)
        }
        l1(3)
      }
    `),
  );
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.closures.map((closure) => closure.name), ["$closure0", "$closure1", "$closure2"]);
  assert.deepEqual(
    result.closures.map((closure) => closure.captures),
    [["a"], ["a", "b"], ["a", "b", "c"]],
  );
  // `nested` is transitive: every closure created inside this one's body, at any depth.
  assert.deepEqual(
    result.closures.map((closure) => closure.nested),
    [["$closure1", "$closure2"], ["$closure2"], []],
  );
  const [first, second, third] = result.closures;
  assert.ok(first && second && third);
  // Each lambda forwards what the next one needs from further out: a local by name, a capture
  // through its own environment.
  assert.equal(
    blockText(first.function.body),
    "{ let l2 = $Env1(a: $env0.a, b: b); l2(2) }",
  );
  assert.equal(
    blockText(second.function.body),
    "{ let l3 = $Env2(a: $env1.a, b: $env1.b, c: c); l3(1) }",
  );
  assert.equal(blockText(third.function.body), "{ ((($env2.a + $env2.b) + $env2.c) + d) }");
  assert.deepEqual(
    result.environments.map((environment) => environment.fields.map((field) => field.name)),
    [["a"], ["a", "b"], ["a", "b", "c"]],
  );
});

// ---- 4. what is not a capture ------------------------------------------------------------------

test("closures: only bindings of an enclosing scope are captured", () => {
  const result = convertClosures(
    hirOf(`
      const LIMIT = 4

      fn helper(v: int) -> int {
        v
      }

      fn outer(p: int) -> int {
        let l = fn(x: int) {
          let y = helper(x) + LIMIT
          let inner = fn(z: int) { z + y }
          inner(p)
        }
        l(1)
      }
    `),
  );
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.closures.length, 2);
  const [outerClosure, innerClosure] = result.closures;
  assert.ok(outerClosure && innerClosure);
  // `helper` and `LIMIT` are globals: no binding in the enclosing chain, so no environment field.
  // `y` is the lambda's own `let` and `x` its own parameter: neither is captured.
  assert.deepEqual(outerClosure.captures, ["p"]);
  // The inner lambda captures `y` (a local of the outer lambda) only; `p` is read by the outer
  // lambda's body, not by the inner one.
  assert.deepEqual(innerClosure.captures, ["y"]);
  assert.equal(
    blockText(outerClosure.function.body),
    "{ let y = (helper(x) + LIMIT); let inner = $Env1(y: y); inner($env0.p) }",
  );
  assert.equal(blockText(innerClosure.function.body), "{ (z + $env1.y) }");

  // A shadowed name is not a capture: the inner `x` resolves to the inner binding.
  const shadowed = convertClosures(
    hirOf(`
      fn g(x: int) -> int {
        let l = fn() {
          let a = x
          {
            let x = 9
            let b = x
            b
          }
          a
        }
        l()
      }
    `),
  );
  assert.deepEqual(shadowed.diagnostics, []);
  assert.deepEqual(shadowed.closures.map((closure) => closure.captures), [["x"]]);
  const shadowClosure = shadowed.closures[0];
  assert.ok(shadowClosure, "the module holds one closure");
  assert.equal(
    blockText(shadowClosure.function.body),
    "{ let a = $env0.x; { let x = 9; let b = x; b }; a }",
  );
});

// ---- 5. a mutable capture ----------------------------------------------------------------------

test("closures: a mutable capture is by reference and warns", () => {
  const result = converted("04-mutable-capture.setu");
  assert.equal(result.closures.length, 1);
  const closure = result.closures[0];
  assert.ok(closure, "the module holds one closure");
  assert.deepEqual(closure.captures, ["total"]);
  const field = result.environments[0]?.fields[0];
  assert.ok(field, "the record has one field");
  assert.equal(field.name, "total");
  assert.equal(field.mutable, true);
  assert.equal(field.byReference, true);
  // A write through the capture is rewritten to a write through the environment.
  assert.equal(blockText(closure.function.body), "{ $env0.total += d }");
  assert.equal(
    blockText(liftedOf(result, "counter").body),
    "{ let mut total: int = 0; let bump = $Env0(total: total); bump(1); total }",
  );

  // The warning: one W1047 for the lambda, naming the binding it captures.
  assert.equal(result.diagnostics.length, 1);
  const diagnostic = result.diagnostics[0];
  assert.ok(diagnostic, "the pass reports one diagnostic");
  assert.equal(diagnostic.code, "W1047");
  assert.equal(diagnostic.severity, "warning");
  assert.equal(diagnostic.title, "Closure captures a mutable binding");
  assert.equal(
    diagnostic.cause,
    "A lambda reads a mut binding declared in an enclosing scope and the source writes no capture clause. ('total')",
  );
  assert.equal(diagnostic.fix, "Copy the binding into a fresh let before the lambda.");
  // The span is the lambda's: the diagnostic points at the lambda, not at the declaration.
  const lambdas = nodesOf(hirOfFixture("04-mutable-capture.setu")).filter((node) => node.kind === "lambda");
  assert.equal(lambdas.length, 1);
  assert.deepEqual(diagnostic.span, lambdas[0]?.span);

  // Two mutable captures in one lambda are one diagnostic naming both.
  const both = convertClosures(
    hirOf(`
      fn h() -> int {
        let mut a = 1
        let mut b = 2
        let l = fn() { a + b }
        l()
      }
    `),
  );
  assert.equal(both.diagnostics.length, 1);
  assert.equal(
    both.diagnostics[0]?.cause,
    "A lambda reads a mut binding declared in an enclosing scope and the source writes no capture clause. ('a', 'b')",
  );
  assert.deepEqual(both.environments[0]?.fields.map((field) => field.byReference), [true, true]);
});

// ---- 6. purity, determinism and the generated names --------------------------------------------

test("closures: the pass is pure, deterministic and never reuses a node", () => {
  for (const name of GOOD_FIXTURES) {
    // The input is deep-frozen: a write to it would throw, so a run that completes did not
    // mutate the module it was given.
    const input = frozen(hirOfFixture(name));
    const first = convertClosures(input);
    const second = convertClosures(hirOfFixture(name));
    assert.deepEqual(first, second, `${name}: the same module gives the same result`);

    // The two runs share no node object.
    const left = new Set(nodesOf(first.module));
    for (const node of nodesOf(second.module)) {
      assert.equal(left.has(node), false, `${name}: two runs must not share a node`);
    }
    // The input is untouched: the converted module of a lambda-free fixture deep-equals it, and
    // for the others the input still holds its lambdas.
    assert.deepEqual(input, hirOfFixture(name));
  }

  // The generated names are deterministic and cannot collide with a source name: a `$`-prefixed
  // name is not a legal Setu identifier (the lexer reports E1016 for it).
  assert.equal(closureName(0), "$closure0");
  assert.equal(closureName(12), "$closure12");
  assert.equal(environmentName(0), "$Env0");
  assert.equal(environmentParam(0), "$env0");
  const lexed = lex("let $closure0 = 1");
  const lexedTokens = Array.isArray(lexed) ? lexed : lexed.tokens;
  const lexedDiagnostics = Array.isArray(lexed) ? [] : lexed.diagnostics;
  assert.ok(
    lexedDiagnostics.some((diagnostic) => diagnostic.code === "E1016"),
    "a $ name is not a legal source identifier",
  );
  assert.ok(lexedTokens.some((token) => token.text === "$closure0"));

  // A module with no lambda is returned unchanged in content, and reports `changed: false`.
  const plain = convertClosures(hirOfFixture("05-no-lambda.setu"));
  assert.equal(plain.changed, false);
  assert.deepEqual(plain.module, hirOfFixture("05-no-lambda.setu"));

  // Two lambdas in one body are numbered in document order, outer before inner.
  const ordered = convertClosures(
    hirOf(`
      fn k(n: int) -> int {
        let first = fn() { n }
        let second = fn(m: int) { let deep = fn() { m + n }; deep() }
        first() + second(1)
      }
    `),
  );
  assert.deepEqual(ordered.closures.map((closure) => closure.name), ["$closure0", "$closure1", "$closure2"]);
  assert.deepEqual(ordered.closures.map((closure) => closure.captures), [["n"], ["n"], ["m", "n"]]);
  assert.deepEqual(ordered.closures.map((closure) => closure.nested), [[], ["$closure2"], []]);
  const closures: readonly LiftedClosure[] = ordered.closures;
  assert.deepEqual(
    closures.map((closure) => closure.environment),
    ["$Env0", "$Env1", "$Env2"],
  );
});

// ---- 7. every position a lambda can appear in -------------------------------------------------

test("closures: a lambda in any position is lifted and leaves no lambda behind", () => {
  const sources: readonly string[] = [
    // a call argument
    `
      fn arg(n: int) -> int {
        apply(fn(x: int) { x + n })
      }
    `,
    // both branches of an if-expression
    `
      fn branches(n: int) -> int {
        let a = if n > 0 { fn() { n } } else { fn() { 0 - n } }
        a()
      }
    `,
    // a pipe operand and a unary operand
    `
      fn operands(n: int) -> int {
        let b = n |> fn(x: int) { x + n }
        let c = !fn() { n > 0 }
        b + c
      }
    `,
    // a for-loop body, a while body, a try body, a catch clause, a defer and a guard
    `
      fn statements(n: int, xs: List[int]) -> int {
        for x in xs {
          let g = fn() { x + n }
          g()
        }
        while n > 0 {
          let w = fn() { n }
          w()
        }
        try {
          let t = fn() { n }
          t()
        } catch err {
          let c = fn() { err }
          c()
        } catch {
          let d = fn() { n }
          d()
        }
        defer fn() { n }()
        guard n > 0 else {
          let q = fn() { n }
          q()
        }
        n
      }
    `,
    // a module-level const, an agent's function and an impl method
    `
      const FN = fn(x: int) { x + 1 }

      agent worker {
        fn run(n: int) -> int {
          let l = fn() { n }
          l()
        }
      }

      struct Point {
        x: int
      }

      impl Point {
        fn get(n: int) -> int {
          let l = fn() { n }
          l()
        }
      }
    `,
    // an expression-bodied lambda whose body is a lambda
    `
      fn bodies(n: int) -> int {
        let curry = fn(a: int) fn(b: int) { a + b + n }
        curry
      }
    `,
    // a lambda as an index
    `
      fn indexed(n: int) -> int {
        let t = table[fn() { n }]
        t
      }
    `,
  ];

  for (const source of sources) {
    const input = hirOf(source);
    const result = convertClosures(input);
    const label = source.trim().split("\n")[0] ?? "source";
    assert.ok(result.closures.length > 0, `${label}: the source holds a lambda`);
    assert.equal(
      nodesOf(result.module).filter((node) => node.kind === "lambda").length,
      0,
      `${label}: no lambda may be left behind`,
    );
    for (const node of nodesOf(result.module)) assert.ok(isHirNode(node), `${label}: HIR nodes only`);
    // One environment struct and one lifted function per closure that captures something, and
    // the declarations keep the document order of the closures.
    assert.deepEqual(
      result.environments.map((environment) => environment.closure),
      result.closures.filter((closure) => closure.environment !== null).map((closure) => closure.name),
      `${label}: one record per capturing closure, in document order`,
    );
    // The pass is total: a second run on the converted module finds nothing left to lift.
    const again = convertClosures(result.module);
    assert.deepEqual(again.closures, [], `${label}: the converted module has no lambda to lift`);
    assert.equal(again.changed, false);
    assert.deepEqual(again.module, result.module);
  }

  // The for-loop case captures the pattern binding and the mutable binding of the loop's scope.
  const loop = convertClosures(
    hirOf(`
      fn count(xs: List[int]) -> int {
        let mut total: int = 0
        for x in xs {
          let g = fn() { total += x }
          g()
        }
        total
      }
    `),
  );
  assert.equal(loop.closures.length, 1);
  assert.deepEqual(loop.closures[0]?.captures, ["total", "x"]);
  assert.deepEqual(
    loop.environments[0]?.fields.map((field) => [field.name, field.mutable, field.byReference]),
    [
      ["total", true, true],
      ["x", false, false],
    ],
  );
  const loopClosure = loop.closures[0];
  assert.ok(loopClosure, "the loop holds one closure");
  assert.equal(blockText(loopClosure.function.body), "{ $env0.total += $env0.x }");
  assert.equal(loop.diagnostics.length, 1);
  assert.equal(loop.diagnostics[0]?.code, "W1047");
});

// ---- 8. the diagnostic record ------------------------------------------------------------------

test("closures: the diagnostic record follows the style guide", () => {
  const record = CLOSURE_DIAGNOSTIC_RECORDS.W1047;
  assert.equal(record.code, "W1047");
  assert.equal(record.severity, "warning");
  // DS-02, DS-03: a W code of four digits, and a warning severity to match.
  assert.match(record.code, /^W[0-9]{4}$/);
  // DS-04, DS-05: one line, sentence case, no trailing period, at most 60 characters.
  assert.ok(record.title.length <= 60, `title is ${record.title.length} characters`);
  assert.equal(record.title.endsWith("."), false);
  assert.equal(/^[A-Z]/.test(record.title), true);
  assert.equal(record.title.includes("  "), false);
  // DS-06, DS-07: the cause says what the pass saw, in the present tense, with no vague opener
  // and no "should", "will" or "must".
  assert.ok(record.cause.length <= 160, `cause is ${record.cause.length} characters`);
  assert.equal(record.cause.endsWith("."), true);
  assert.equal(/^(This|That|It|These|Those)\b/.test(record.cause), false);
  assert.equal(/\b(should|will|must)\b/i.test(record.cause), false);
  // DS-08, DS-09: the fix is one imperative sentence, and it does not restate the cause.
  assert.ok(record.fix.length <= 160, `fix is ${record.fix.length} characters`);
  assert.equal(record.fix.endsWith("."), true);
  assert.equal(/\b(should|will|must)\b/i.test(record.fix), false);
  assert.notEqual(record.fix, record.cause);
  // DS-10: plain text — no markdown emphasis, link, HTML, tab or exclamation mark.
  for (const field of [record.title, record.cause, record.fix]) {
    assert.equal(/[*_`<>]|\]\(|\t|!/.test(field), false, `plain text expected: ${field}`);
  }

  // Every diagnostic the pass emits carries that record.
  const emitted = converted("04-mutable-capture.setu").diagnostics;
  assert.equal(emitted.length, 1);
  for (const diagnostic of emitted) {
    assert.equal(diagnostic.code, record.code);
    assert.equal(diagnostic.severity, record.severity);
    assert.equal(diagnostic.title, record.title);
    assert.equal(diagnostic.fix, record.fix);
    assert.ok(diagnostic.cause.startsWith(record.cause));
  }
});
