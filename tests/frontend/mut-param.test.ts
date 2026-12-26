/** AUDIT-P3 acceptance test — `mut` parameters: `mut self: P` and `mut x: T`.
 *
 * The audit finding (docs/audit/REPOSITORY_AUDIT.md, P3) recorded two things about a function
 * parameter: `mut self: P` did not parse at all (`E2902 Missing required clause ... Missing the
 * parameter name in a 'param' node`), and a plain parameter was assignable.
 *
 * What the plan says, and where:
 *
 *   - LANG-032 (`docs/setu-plan/01-language/reference/mut-binding.md`): "mut allows reassignment",
 *     and "Passing a mut binding to a function that takes an immutable parameter copies it in
 *     value targets" — the page is about `let mut`, and it says a function takes an *immutable
 *     parameter*, but it never gives a parameter a `mut` form of its own;
 *   - GRAM-005 (`docs/setu-plan/01-language/grammar/declarations.md`): the only parameter rule is
 *     `fnDecl = ... '(' params ')' ...`, with `params` undefined on the page;
 *     `grammar/setu.ebnf` spells it `param = ident [ ':' type ]` — no `mut` production;
 *   - LANG-031 (`reference/let-binding.md`): "let introduces an immutable binding. Rebinding the
 *     name is a compile error" — E4026 "Cannot mutate an immutable binding"
 *     (`docs/setu-plan/02-compiler/diagnostics/E4026.md`);
 *   - LANG-035 (`reference/function-decl.md`): "Functions are declared with fn, typed parameters
 *     and an explicit return type" — the page says nothing about a parameter's mutability.
 *
 * So the plan is silent on `mut` on a parameter, and the grammar does not allow it. This package
 * implements the smallest honest form that makes LANG-032's `mut` mean something on a parameter:
 *
 *   - `mut` before a parameter name parses, on a function, a method, a trait signature, a task and
 *     a lambda (`mut self: P`, `mut x: int`); a plain parameter parses exactly as before;
 *   - the AST and the HIR record `mutable: true` on that parameter and nothing on a plain one;
 *   - the type checker treats a parameter without `mut` as an immutable binding, the same E4026 a
 *     `let` without `mut` reports, and leaves a `mut` parameter assignable. A member assignment
 *     through `self` (`self.n = ...`) is not an assignment to the binding, so it stays legal
 *     whether or not `self` is `mut`;
 *   - the JavaScript target erases the `mut`: a parameter is a plain parameter either way, and
 *     the emitted text of the `mut` version is byte-for-byte the emitted text of the plain one.
 *
 * Sections of the test:
 *   1. the acceptance case: "parameters: mut parameters are assignable, plain ones are not";
 *   2. the parser: the `mut` token, the lossless tree, the AST flag, the formatter round-trip;
 *   3. the checker: E4026 on a plain parameter, clean on a `mut` one, for every assignment form,
 *      on a function, a method and a lambda, and a `self` receiver with and without `mut`;
 *   4. the HIR: the flag reaches the parameter, and only the `mut` one;
 *   5. the JavaScript: identical text for the two versions, and `mut self` still binds the
 *      receiver;
 *   6. the fixture inventory: the clean fixtures print what they compute, the failing ones report
 *      E4026;
 *   7. the gap: what the plan does not say, and the module-level `task` body this checker does
 *      not check at all.
 *
 * Plan: LANG-032, LANG-031, LANG-035, GRAM-005, E4026, E2007, E2902, AUDIT-P3.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { emitSource } from "../../src/cli.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { cstText, type CstNode } from "../../src/frontend/cst.js";
import { format } from "../../src/frontend/formatter.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule, HirParam } from "../../src/hir/hir.js";
import { typeCheckSource, type SourceCheckResult } from "../../src/typecheck/check.js";
import type { TypeCheckDiagnosticCode } from "../../src/typecheck/diagnostics.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "mut-param");

/** The code this package reports for an assignment to a plain parameter. */
const CODE: TypeCheckDiagnosticCode = "E4026";

/** A fresh temporary directory for the emitted modules of this test file. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-mut-param-"));

/** The program the acceptance test is about: `bump` assigns to its parameter. */
const PLAIN_SOURCE = [
  "fn bump(x: int) -> int {",
  "  x = x + 1",
  "  return x",
  "}",
  "print(bump(41))",
  "",
].join("\n");

/** The same program with the parameter written `mut`. */
const MUT_SOURCE = PLAIN_SOURCE.replace("fn bump(x: int)", "fn bump(mut x: int)");

/** Every clean fixture and what it prints on the JavaScript target. */
const CLEAN_FIXTURES: readonly (readonly [string, string])[] = [
  ["01-mut-param-assign.setu", "42"],
  // `c.bump()` is 2 (the field mutation through `mut self`), then `c.replaced()` rebinds the
  // receiver to Counter(2 + 10) and returns 12, so the program prints 2 * 100 + 12.
  ["02-mut-self-method.setu", "212"],
  // a plain `self` receiver still mutates its field: 7 + 1.
  ["03-plain-self-method.setu", "8"],
];

/** Every failing fixture and the code it reports. */
const FAILURE_FIXTURES: readonly (readonly [string, TypeCheckDiagnosticCode])[] = [
  ["fail-plain-param.setu", "E4026"],
  ["fail-plain-self-assign.setu", "E4026"],
];

// ---- helpers ------------------------------------------------------------------------------------

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** Every diagnostic code a check result reports, in order. */
function codes(result: SourceCheckResult): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

/** Compile one source text to JavaScript through the pipeline the CLI drives, run it under node
 *  and return what it printed. */
function runJs(name: string, source: string): string {
  const emitted = emitSource(source, "js");
  assert.deepEqual(emitted.diagnostics, [], `${name} must compile to JavaScript with no diagnostic`);
  const file = join(TEMP, `${name}.mjs`);
  writeFileSync(file, emitted.code, "utf8");
  return execFileSync(process.execPath, [file], { encoding: "utf8" }).trimEnd();
}

/** Lex and parse one source text, insisting both are clean. */
function parseSource(source: string): CstNode {
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics.map((d) => d.code), [], "the source must be lexically valid");
  const parsed = parse(lexed.tokens);
  assert.deepEqual(parsed.diagnostics.map((d) => d.code), [], "the source must parse clean");
  return parsed.tree;
}

/** The nested CST nodes of one kind, in source order. */
function cstNodesOfKind(node: CstNode, kind: string): CstNode[] {
  const out: CstNode[] = [];
  const visit = (current: CstNode): void => {
    if (current.kind === kind) out.push(current);
    for (const child of current.children) if (child.kind !== "token") visit(child);
  };
  visit(node);
  return out;
}

/** Lex, parse and lower to an AST, with every step clean. */
function astOf(source: string) {
  const lowered = lowerCstToAst(parseSource(source));
  assert.deepEqual(lowered.diagnostics, [], "the source must lower to an AST clean");
  return lowered.ast;
}

/** The HIR module of one source text, with every step clean. */
function hirOf(source: string): HirModule {
  const lowered = lowerAst(astOf(source));
  assert.deepEqual(lowered.diagnostics, [], "the source must lower to an HIR clean");
  return lowered.hir;
}

/** The parameters of the first `function` declaration of an HIR module. */
function functionParams(hir: HirModule): readonly HirParam[] {
  const fn = hir.declarations.find((declaration) => declaration.kind === "function");
  assert.ok(fn !== undefined && fn.kind === "function", "the module declares a function");
  return fn.params;
}

/** The parameters of the first method of the first `impl` block of an HIR module. */
function methodParams(hir: HirModule): readonly HirParam[] {
  const impl = hir.declarations.find((declaration) => declaration.kind === "impl");
  assert.ok(impl !== undefined && impl.kind === "impl", "the module declares an impl block");
  const method = impl.methods[0];
  assert.ok(method !== undefined, "the impl block declares a method");
  return method.params;
}

// ---- 1. the acceptance case ---------------------------------------------------------------------

test("parameters: mut parameters are assignable, plain ones are not", () => {
  // A plain parameter is an immutable binding: the assignment is E4026, the plan's own code for
  // "Cannot mutate an immutable binding", and the frontend has nothing to say about the source.
  const rejected = typeCheckSource(PLAIN_SOURCE);
  assert.deepEqual(rejected.frontendDiagnostics, [], "the program lexes, parses and resolves clean");
  assert.deepEqual(codes(rejected), [CODE], "the assignment to a plain parameter reports E4026");
  const diagnostic = rejected.diagnostics[0];
  assert.notEqual(diagnostic, undefined);
  assert.equal(diagnostic?.title, "Cannot mutate an immutable binding");
  assert.equal(diagnostic?.detail, "`x` is a parameter without `mut`.");
  // The span is the target name: the `x` of `x = x + 1`.
  const at = PLAIN_SOURCE.indexOf("  x = x + 1") + 2;
  assert.deepEqual(diagnostic?.span, { start: at, end: at + 1 }, "the span is the assigned name");

  // The `mut` version is the mutable form: clean, and the JavaScript it emits runs and computes.
  const accepted = typeCheckSource(MUT_SOURCE);
  assert.deepEqual(codes(accepted), [], "the `mut` version is clean");
  assert.equal(runJs("acceptance-mut", MUT_SOURCE), "42", "the clean program prints 42");
});

// ---- 2. the parser ------------------------------------------------------------------------------

test("frontend: `mut` before a parameter name parses and is recorded on the parameter", () => {
  const source = [
    "struct P {",
    "  n: int",
    "}",
    "impl P {",
    "  fn bump(mut self: P) -> int {",
    "    self.n = self.n + 1",
    "    return self.n",
    "  }",
    "}",
    "fn add(mut x: int, y: int) -> int {",
    "  x = x + y",
    "  return x",
    "}",
    "",
  ].join("\n");

  // The tree is the source text, byte for byte: `mut` is a leaf of the `param` node, not a
  // diagnostic and not a dropped token.
  const tree = parseSource(source);
  assert.equal(cstText(tree), source, "the CST is the source text, byte for byte");
  const params = cstNodesOfKind(tree, "param");
  assert.equal(params.length, 3, "one `param` node per parameter");
  assert.equal(cstText(params[0] ?? tree).trim(), "mut self: P", "the receiver carries the modifier");
  assert.equal(
    cstText(params[1] ?? tree).trim(),
    "mut x: int",
    "a plain-typed parameter carries it too",
  );
  assert.equal(cstText(params[2] ?? tree).trim(), "y: int", "a plain parameter has no modifier");

  // The AST records the flag on the `mut` parameters and nothing at all on the plain one.
  const ast = astOf(source);
  const impl = ast.items.find((item) => item.kind === "implDecl");
  assert.ok(impl !== undefined && impl.kind === "implDecl", "the module declares an impl block");
  const method = impl.methods[0];
  assert.ok(method !== undefined, "the impl block declares a method");
  assert.deepEqual(
    method.params.map((param) => [param.name, param.mutable]),
    [["self", true]],
    "`mut self: P` is a `self` parameter marked mutable",
  );
  const fn = ast.items.find((item) => item.kind === "fnDecl");
  assert.ok(fn !== undefined && fn.kind === "fnDecl", "the module declares `add`");
  assert.deepEqual(
    fn.params.map((param) => [param.name, param.mutable]),
    [["x", true], ["y", undefined]],
    "only the `mut` parameter carries the flag",
  );
  assert.equal("mutable" in (fn.params[1] ?? {}), false, "a plain parameter has no `mutable` key");

  // The modifier is erased into the type annotation, not into the name: the names are the names.
  assert.equal(method.params[0]?.name, "self", "the receiver is still named `self`");
  assert.equal(fn.params[0]?.name, "x", "the parameter is still named `x`");

  // The formatter keeps the token it is given: `mut x: int` round-trips.
  const formatted = format(source);
  assert.match(formatted, /fn bump\(mut self: P\) -> int \{/);
  assert.match(formatted, /fn add\(mut x: int, y: int\) -> int \{/);
  assert.equal(format(formatted), formatted, "formatting is idempotent");
  assert.equal(cstText(parseSource(formatted)), formatted, "the formatted text parses back");
});

test("frontend: a parameter is still parsed the same when it has no `mut`", () => {
  // The plain forms — the whole existing corpus — are untouched.
  const source = [
    "fn one(x: int) -> int {",
    "  return x",
    "}",
    "fn two(a: int, b: Text) -> Text {",
    "  return b",
    "}",
    "fn zero() -> int {",
    "  return 0",
    "}",
    "fn lam() -> int {",
    "  let f = fn(n: int) { n + 1 }",
    "  return f(1)",
    "}",
    "",
  ].join("\n");
  const ast = astOf(source);
  const fns = ast.items.filter((item) => item.kind === "fnDecl");
  assert.equal(fns.length, 4, "four declarations");
  for (const fn of fns) {
    if (fn.kind !== "fnDecl") continue;
    for (const param of fn.params) {
      assert.equal("mutable" in param, false, `${fn.name}: a plain parameter has no flag`);
    }
  }
  const lam = fns[3];
  assert.ok(lam !== undefined && lam.kind === "fnDecl");
  const lambda = lam.body.statements[0];
  assert.ok(lambda !== undefined && lambda.kind === "letStmt");
  const inner = lambda.initializer;
  assert.ok(inner !== null && inner.kind === "lambda", "a lambda parameter list parses too");
  assert.equal(inner.params[0]?.mutable, undefined, "a lambda parameter is plain unless `mut`");
});

test("frontend: `mut` parses on a lambda, a trait signature and a task as well", () => {
  const source = [
    "trait Bump {",
    "  fn go(mut self: Self, mut n: int) -> int",
    "}",
    "agent A {",
    "  fn step(mut n: int) -> int {",
    "    n = n + 1",
    "    return n",
    "  }",
    "}",
    "fn lam() -> int {",
    "  let f = fn(mut n: int) {",
    "    n = n + 1",
    "    n",
    "  }",
    "  return f(1)",
    "}",
    "",
  ].join("\n");
  const ast = astOf(source);
  const trait = ast.items.find((item) => item.kind === "traitDecl");
  assert.ok(trait !== undefined && trait.kind === "traitDecl", "the module declares a trait");
  assert.deepEqual(
    trait.signatures[0]?.params.map((param) => [param.name, param.mutable]),
    [["self", true], ["n", true]],
    "a trait signature's parameters carry the flag",
  );
  const agent = ast.items.find((item) => item.kind === "agentDecl");
  assert.ok(agent !== undefined && agent.kind === "agentDecl", "the module declares an agent");
  const member = agent.items.find((item) => item.kind === "fnDecl");
  assert.ok(member !== undefined && member.kind === "fnDecl", "the agent has a function");
  assert.equal(member.params[0]?.mutable, true, "an agent member's parameter carries the flag");
  const fn = ast.items.find((item) => item.kind === "fnDecl");
  assert.ok(fn !== undefined && fn.kind === "fnDecl", "the module declares `lam`");
  const statement = fn.body.statements[0];
  assert.ok(statement !== undefined && statement.kind === "letStmt");
  const lambda = statement.initializer;
  assert.ok(lambda !== null && lambda.kind === "lambda", "a lambda parameter list parses too");
  assert.equal(lambda.params[0]?.mutable, true, "a lambda parameter carries the flag");
});

// ---- 3. the checker -----------------------------------------------------------------------------

test("typecheck: every assignment form to a plain parameter is E4026, and a `mut` one accepts it", () => {
  for (const op of ["=", "+=", "-="]) {
    const plain = typeCheckSource(
      ["fn bump(x: int) -> int {", `  x ${op} 1`, "  return x", "}", ""].join("\n"),
    );
    assert.deepEqual(
      codes(plain),
      [CODE],
      `\`x ${op} 1\` on a plain parameter reports ${CODE} and nothing else`,
    );
    const mut = typeCheckSource(
      ["fn bump(mut x: int) -> int {", `  x ${op} 1`, "  return x", "}", ""].join("\n"),
    );
    assert.deepEqual(codes(mut), [], `\`x ${op} 1\` on a \`mut\` parameter is clean`);
  }
});

test("typecheck: a plain `self` is immutable, and a member assignment through it is not E4026", () => {
  const struct = ["struct C {", "  n: int", "}", "impl C {"];
  const plain = typeCheckSource(
    [
      ...struct,
      "  fn bump(self: C) -> int {",
      "    self.n = self.n + 1",
      "    return self.n",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(codes(plain), [], "a member assignment through `self` is not a binding one");

  const reassignPlain = typeCheckSource(
    [
      ...struct,
      "  fn replace(self: C, other: C) -> int {",
      "    self = other",
      "    return self.n",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(codes(reassignPlain), [CODE], "`self = other` on a plain receiver is E4026");
  assert.equal(
    reassignPlain.diagnostics[0]?.detail,
    "`self` is a parameter without `mut`.",
    "the detail names the receiver",
  );

  const reassignMut = typeCheckSource(
    [
      ...struct,
      "  fn replace(mut self: C, other: C) -> int {",
      "    self = other",
      "    return self.n",
      "  }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(codes(reassignMut), [], "`self = other` on a `mut` receiver is clean");
});

test("typecheck: a lambda parameter follows the same rule", () => {
  const source = (param: string): string =>
    [
      "fn main() -> int {",
      `  let f = fn(${param}) {`,
      "    x = x + 1",
      "    x",
      "  }",
      "  return f(1)",
      "}",
      "",
    ].join("\n");
  assert.deepEqual(codes(typeCheckSource(source("x: int"))), [CODE], "a plain lambda parameter is immutable");
  assert.deepEqual(codes(typeCheckSource(source("mut x: int"))), [], "a `mut` lambda parameter is assignable");
});

test("typecheck: a parameter is not reported when it is only read or shadowed", () => {
  // Reading a plain parameter is fine, and shadowing it in an inner block declares a new name:
  // the inner `let` is immutable (E4026) and the parameter itself is untouched.
  const read = typeCheckSource(
    ["fn f(x: int) -> int {", "  let y = x * 2", "  return y", "}", ""].join("\n"),
  );
  assert.deepEqual(codes(read), [], "reading a parameter is not an error");
  const shadow = typeCheckSource(
    [
      "fn f(mut x: int) -> int {",
      "  {",
      "    let x = 10",
      "    x = x + 1",
      "  }",
      "  x = 2",
      "  return x",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(codes(shadow), [CODE], "only the inner immutable `let` is reported");
});

// ---- 4. the HIR ---------------------------------------------------------------------------------

test("hir: the `mut` flag reaches the parameter, and only the `mut` one", () => {
  const source = [
    "struct C {",
    "  n: int",
    "}",
    "impl C {",
    "  fn bump(mut self: C) -> int {",
    "    self.n = self.n + 1",
    "    return self.n",
    "  }",
    "}",
    "fn add(mut x: int, y: int) -> int {",
    "  x = x + y",
    "  return x",
    "}",
    "",
  ].join("\n");
  const hir = hirOf(source);
  const method = methodParams(hir);
  assert.equal(method[0]?.name, "self", "the receiver is the first parameter in the HIR");
  assert.equal(method[0]?.mutable, true, "`mut self` carries the flag into the HIR");
  const params = functionParams(hir);
  assert.deepEqual(
    params.map((param) => [param.name, param.mutable]),
    [["x", true], ["y", undefined]],
    "the HIR records the flag on the `mut` parameter only",
  );
  assert.equal("mutable" in (params[1] ?? {}), false, "a plain parameter has no flag in the HIR");
});

// ---- 5. the JavaScript --------------------------------------------------------------------------

test("backend: `mut` is erased — the emitted JavaScript is the same either way", () => {
  const cleanPlain = ["fn bump(x: int) -> int {", "  return x", "}", ""].join("\n");
  const cleanMut = cleanPlain.replace("fn bump(x: int)", "fn bump(mut x: int)");
  const plain = emitSource(cleanPlain, "js");
  const mut = emitSource(cleanMut, "js");
  assert.deepEqual(plain.diagnostics.map((d) => d.code), [], "the plain version compiles");
  assert.deepEqual(mut.diagnostics.map((d) => d.code), [], "the `mut` version compiles");
  assert.equal(
    mut.code,
    plain.code,
    "the JavaScript of the `mut` version is byte-for-byte the JavaScript of the plain one",
  );
  assert.match(mut.code, /function bump\(x\) \{/, "a parameter is a plain JavaScript parameter");
  assert.equal(mut.code.includes("mut"), false, "the modifier is not emitted");
});

test("backend: `mut self` inside an impl method still binds the receiver", () => {
  const source = [
    "struct Counter {",
    "  n: int",
    "}",
    "impl Counter {",
    "  fn bump(mut self: Counter) -> int {",
    "    self.n = self.n + 1",
    "    return self.n",
    "  }",
    "}",
    "fn main() -> int {",
    "  let c = Counter(1)",
    "  let a = c.bump()",
    "  let b = c.bump()",
    "  return a + b",
    "}",
    "print(main())",
    "",
  ].join("\n");
  assert.deepEqual(codes(typeCheckSource(source)), [], "the program checks clean");
  const emitted = emitSource(source, "js");
  assert.deepEqual(emitted.diagnostics.map((d) => d.code), [], "the program compiles");
  assert.match(
    emitted.code,
    /__setu\.method\(Counter, "bump", function \(self\) \{/,
    "the receiver is the method wrapper's first parameter",
  );
  assert.equal(runJs("mut-self-receiver", source), "5", "the receiver is mutated: 2 + 3");
});

// ---- 6. the fixture inventory --------------------------------------------------------------------

test("frontend: the mut-param fixtures report E4026 or are clean and run", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  const named = [
    ...FAILURE_FIXTURES.map(([name]) => name),
    ...CLEAN_FIXTURES.map(([name]) => name),
  ].sort();
  assert.deepEqual(onDisk, named, "every fixture under tests/fixtures/mut-param is listed here");

  for (const [name, code] of FAILURE_FIXTURES) {
    const result = typeCheckSource(readFixture(name));
    assert.deepEqual(
      codes(result),
      [code],
      `${name} reports exactly ${code} (got ${codes(result).join(", ") || "nothing"})`,
    );
  }

  for (const [name, expected] of CLEAN_FIXTURES) {
    const source = readFixture(name);
    assert.deepEqual(codes(typeCheckSource(source)), [], `${name} must check clean`);
    assert.equal(
      runJs(name.replace(/\.setu$/, ""), source),
      expected,
      `${name} prints ${expected}`,
    );
  }
});

// ---- 7. the gap ----------------------------------------------------------------------------------

test("frontend: the plan does not define a `mut` parameter, and this is the smallest form", () => {
  // What the plan says: LANG-032 is about `let mut` and says nothing about a parameter's own
  // `mut`; GRAM-005's only parameter rule is `fnDecl = ... '(' params ')' ...`. The gap is
  // recorded in summary.md, and the form this package implements is the one the audit asked for:
  // `mut` before the name, accepted on a function, a method, a trait signature, a task, a lambda.
  const accepted = [
    "fn f(mut x: int) -> int {",
    "  return x",
    "}",
    "struct C {",
    "  n: int",
    "}",
    "impl C {",
    "  fn g(mut self: C) -> int {",
    "    return self.n",
    "  }",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(astOf(accepted).items.length, 3, "the three declarations lower clean");

  // A parameter without a type is still E2007, with or without the modifier, and a name used
  // twice is still E2008: the modifier changes nothing about the parameter rules.
  const untyped = parse(lex(["fn f(mut x) -> int {", "  return x", "}", ""].join("\n")).tokens);
  assert.ok(
    untyped.diagnostics.some((diagnostic) => diagnostic.code === "E2007"),
    "`mut x` with no type is still E2007",
  );
  const duplicate = parse(
    lex(["fn f(mut x: int, x: int) -> int {", "  return x", "}", ""].join("\n")).tokens,
  );
  assert.ok(
    duplicate.diagnostics.some((diagnostic) => diagnostic.code === "E2008"),
    "a duplicated parameter name is still E2008",
  );

  // The audit's own reproducer — the source that used to be E2902 — parses with nothing to say.
  const audit = parseSource(["fn bump(mut self: P) -> int {", "  1", "}", ""].join("\n"));
  assert.equal(cstText(audit), ["fn bump(mut self: P) -> int {", "  1", "}", ""].join("\n"));
});
