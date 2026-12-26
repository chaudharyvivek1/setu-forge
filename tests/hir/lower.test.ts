/** WP-022 acceptance test — the HIR node set and the AST→HIR lowering.
 *
 * The fixtures live in tests/fixtures/hir/: `NN-<what>.setu` are the good ones (module
 * declarations, expressions and patterns, statements, an agent, top-level statements) and
 * `fail-macro.setu` is the unsupported construct. Every good fixture must lex, parse and lower
 * to an AST with no diagnostic, and then lower to an HIR module with no diagnostic.
 *
 * Sections of the acceptance test:
 *   1. the fixture inventory;
 *   2. every good fixture lowers to one HIR module with no diagnostic;
 *   3. structural assertions per fixture (what each one is there to cover);
 *   4. every HIR node kind is covered by the fixtures, plus `atPat` (which no `.setu` file can
 *      spell: the lexer has no `@` token), checked on a hand-built AST;
 *   5. purity and determinism: the same AST gives a deep-equal HIR, the AST is not mutated, and
 *      the two runs share no node object;
 *   6. the unsupported construct (`macroDecl`) gives an E2903 diagnostic and no HIR declaration,
 *      and the rest of the module still lowers;
 *   7. spans: every node's span lies inside its parent's span and inside the source;
 *   8. the whole AST fixture corpus lowers without throwing, and reports a diagnostic only for a
 *      file that holds a macro.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type {
  AtPat,
  FnDecl,
  MatchExpr,
  SourceFile,
  TypeRef,
} from "../../src/frontend/ast.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import {
  HIR_DIAGNOSTIC_RECORDS,
  lowerAst,
  type HirLowerResult,
} from "../../src/hir/lower.js";
import {
  HIR_NODE_KINDS,
  effectNames,
  hirChildren,
  isHirNode,
  isPureEffectSet,
  type HirAgent,
  type HirBlock,
  type HirExpr,
  type HirFunction,
  type HirIfStmt,
  type HirMatchExpr,
  type HirModule,
  type HirNode,
  type HirStmt,
} from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/hir, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "hir");
const AST_FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "ast");

const GOOD_FIXTURES = [
  "01-module.setu",
  "02-expressions.setu",
  "03-statements.setu",
  "04-agent.setu",
  "05-toplevel.setu",
  "06-loop-control.setu",
];

function readFixture(dir: string, name: string): string {
  return readFileSync(join(dir, name), "utf8");
}

/** Lex, parse and lower one source text to its AST. Fails the test on any frontend diagnostic. */
function astOf(source: string): SourceFile {
  const tokens = lex(source);
  const tokenList = Array.isArray(tokens) ? tokens : tokens.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the fixture must parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture must lower to an AST clean");
  return lowered.ast;
}

/** Lower one good fixture to its HIR module, asserting the run is diagnostic-free. */
function hirOf(name: string): HirModule {
  const result = lowerAst(astOf(readFixture(FIXTURES, name)));
  assert.deepEqual(result.diagnostics, [], `${name} must lower with no diagnostic`);
  return result.hir;
}

/** Every HIR node of a module, in a stable order (the node, then its children). */
function hirNodes(root: HirNode): HirNode[] {
  const out: HirNode[] = [];
  const visit = (node: HirNode): void => {
    out.push(node);
    for (const child of hirChildren(node)) visit(child);
  };
  visit(root);
  return out;
}

/** The HIR node kinds a module uses. */
function kindsOf(root: HirNode): Set<string> {
  return new Set(hirNodes(root).map((node) => node.kind));
}

/** The function declaration of that name in a module, or a failure. */
function fnOf(module: HirModule, name: string): HirFunction {
  const found = module.declarations.find(
    (declaration): declaration is HirFunction =>
      declaration.kind === "function" && declaration.name === name,
  );
  assert.ok(found, `the module must declare a function named '${name}'`);
  return found;
}

/** The statement list of a block, narrowed to the kinds the caller expects. */
function statements(block: HirBlock): HirStmt[] {
  return [...block.statements];
}

test("hir: lowering from the AST", async (t) => {
  await t.test("fixture inventory", () => {
    const files = readdirSync(FIXTURES)
      .filter((name) => name.endsWith(".setu"))
      .sort();
    assert.deepEqual(files, [...GOOD_FIXTURES, "fail-macro.setu"].sort());
  });

  await t.test("every good fixture lowers to one HIR module with no diagnostic", () => {
    for (const name of GOOD_FIXTURES) {
      const result: HirLowerResult = lowerAst(astOf(readFixture(FIXTURES, name)));
      assert.equal(result.hir.kind, "module", name);
      assert.deepEqual(result.diagnostics, [], name);
      assert.equal(result.hir.init.kind, "block", name);
      assert.equal(result.hir.init.value, null, name);
    }
  });

  await t.test("a module declaration, imports and every declaration kind", () => {
    const module = hirOf("01-module.setu");

    assert.equal(module.name, "geometry");
    assert.deepEqual(
      module.imports.map((imported) => [imported.path, imported.alias]),
      [
        ['"std/math"', null],
        ['"std/io"', "io"],
      ],
    );

    // Declarations keep source order, and only declarations land here.
    assert.deepEqual(
      module.declarations.map((declaration) => `${declaration.kind}:${declaration.name}`),
      [
        "const:LIMIT",
        "typeAlias:Name",
        "typeAlias:MaybeInt",
        "typeAlias:Handler",
        "struct:Point",
        "enum:Shape",
        "trait:Show",
        "impl:Show",
        "function:fetch",
        "function:pure_add",
      ],
    );
    assert.deepEqual(module.init.statements, []);

    // const: the value is lowered as an expression.
    const limit = module.declarations[0];
    assert.ok(limit !== undefined && limit.kind === "const");
    assert.deepEqual(limit.value, {
      kind: "literal",
      literalKind: "int",
      text: "10",
      span: limit.value.span,
    });

    // type aliases: union, optional and function types.
    const [nameAlias, maybeAlias, handlerAlias] = module.declarations.filter(
      (declaration) => declaration.kind === "typeAlias",
    );
    assert.ok(nameAlias !== undefined && maybeAlias !== undefined && handlerAlias !== undefined);
    assert.equal(nameAlias.type.kind, "typeUnion");
    assert.equal(maybeAlias.type.kind, "typeOptional");
    assert.equal(handlerAlias.type.kind, "fnType");
    const handlerType = handlerAlias.type;
    assert.ok(handlerType.kind === "fnType");
    assert.deepEqual(
      handlerType.params.map((param) => (param.kind === "typeRef" ? param.name : param.kind)),
      ["int", "Text"],
    );
    assert.equal(handlerType.result.kind, "typeRef");
    if (handlerType.result.kind === "typeRef") assert.equal(handlerType.result.name, "bool");

    // struct: generic parameter with its bound, fields with their types.
    const point = module.declarations.find((declaration) => declaration.kind === "struct");
    assert.ok(point !== undefined && point.kind === "struct");
    assert.deepEqual(
      point.generics.map((generic) => [generic.name, generic.bound]),
      [["T", "Num"]],
    );
    assert.deepEqual(
      point.fields.map((field) => field.name),
      ["x", "y"],
    );
    for (const field of point.fields) {
      assert.equal(field.type.kind, "typeRef");
      if (field.type.kind === "typeRef") assert.equal(field.type.name, "T");
    }

    // enum: a payload variant and a unit variant.
    const shape = module.declarations.find((declaration) => declaration.kind === "enum");
    assert.ok(shape !== undefined && shape.kind === "enum");
    assert.deepEqual(
      shape.variants.map((variant) => [variant.name, variant.payload.length]),
      [
        ["Circle", 1],
        ["Empty", 0],
      ],
    );

    // trait: signatures with parameters and an effect annotation.
    const show = module.declarations.find((declaration) => declaration.kind === "trait");
    assert.ok(show !== undefined && show.kind === "trait");
    assert.deepEqual(
      show.signatures.map((signature) => signature.name),
      ["show", "debug"],
    );
    const debug = show.signatures[1];
    assert.ok(debug !== undefined);
    assert.deepEqual(effectNames(debug.effects), ["io"]);
    assert.equal(isPureEffectSet(show.signatures[0]?.effects ?? debug.effects), true);

    // impl: the trait name, the `for` type and the methods.
    const impl = module.declarations.find((declaration) => declaration.kind === "impl");
    assert.ok(impl !== undefined && impl.kind === "impl");
    assert.equal(impl.name, "Show");
    assert.ok(impl.forType !== null && impl.forType.kind === "typeRef");
    assert.deepEqual(
      impl.methods.map((method) => method.name),
      ["show"],
    );

    // fn: pub, async, generics, params, return type, effects, body.
    const fetch = fnOf(module, "fetch");
    assert.equal(fetch.exported, true);
    assert.equal(fetch.async, true);
    assert.deepEqual(effectNames(fetch.effects), ["net", "io"]);
    assert.deepEqual(
      fetch.params.map((param) => param.name),
      ["url", "limit"],
    );
    assert.equal(fetch.returnType.kind, "typeRef");
    assert.equal(fetch.body.kind, "block");
    // `{ send(url) }`: the single expression is the block's value, not a statement
    assert.deepEqual(statements(fetch.body), []);
    assert.equal(fetch.body.value?.kind, "call");

    // a plain fn is neither exported nor async, and has an empty effect set.
    const pureAdd = fnOf(module, "pure_add");
    assert.equal(pureAdd.exported, false);
    assert.equal(pureAdd.async, false);
    assert.equal(isPureEffectSet(pureAdd.effects), true);
    assert.ok(pureAdd.body.value !== null);
    assert.equal(pureAdd.body.value.kind, "binary");
    if (pureAdd.body.value.kind === "binary") {
      assert.equal(pureAdd.body.value.op, "+");
      assert.deepEqual([pureAdd.body.value.left.kind, pureAdd.body.value.right.kind], [
        "ident",
        "ident",
      ]);
    }
  });

  await t.test("expressions: every expression form, with grouping dropped", () => {
    const module = hirOf("02-expressions.setu");
    const fn = fnOf(module, "expressions");
    const lets = statements(fn.body)
      .filter((statement) => statement.kind === "letStmt")
      .map((statement) => {
        assert.ok(statement.kind === "letStmt");
        return statement;
      });
    assert.deepEqual(
      lets.map((statement) => statement.name),
      ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "m"],
    );

    const initializerOf = (name: string): HirExpr => {
      const letStmt = lets.find((statement) => statement.name === name);
      assert.ok(letStmt !== undefined && letStmt.initializer !== null);
      return letStmt.initializer;
    };

    // a = 1 + 2 * 3: a binary tree, `*` tighter than `+`.
    const a = initializerOf("a");
    assert.equal(a.kind, "binary");
    if (a.kind === "binary") {
      assert.equal(a.op, "+");
      assert.equal(a.left.kind, "literal");
      assert.equal(a.right.kind, "binary");
      if (a.right.kind === "binary") assert.equal(a.right.op, "*");
    }

    // b = (1 + 2) * 3: the group node is dropped, the tree keeps the grouping.
    const b = initializerOf("b");
    assert.equal(b.kind, "binary");
    if (b.kind === "binary") {
      assert.equal(b.op, "*");
      assert.equal(b.left.kind, "binary");
      if (b.left.kind === "binary") assert.equal(b.left.op, "+");
    }
    // no group node survives anywhere in the module
    assert.equal(kindsOf(module).has("group"), false);

    // unary, index, member, call with a named argument, pipe
    const c = initializerOf("c");
    assert.equal(c.kind, "unary");
    if (c.kind === "unary") {
      assert.equal(c.op, "-");
      assert.equal(c.operand.kind, "ident");
    }
    const d = initializerOf("d");
    assert.ok(d.kind === "unary" && d.op === "!");
    const e = initializerOf("e");
    assert.ok(e.kind === "index" && e.index.kind === "literal");
    const f = initializerOf("f");
    assert.ok(f.kind === "member" && f.name === "x" && f.object.kind === "ident");
    const g = initializerOf("g");
    assert.equal(g.kind, "call");
    if (g.kind === "call") {
      assert.deepEqual(
        g.args.map((arg) => arg.name),
        [null, "label"],
      );
      assert.equal(g.callee.kind, "ident");
    }
    const h = initializerOf("h");
    assert.ok(h.kind === "pipe" && h.left.kind === "ident" && h.right.kind === "ident");

    // if-expression, nested in its else branch
    const i = initializerOf("i");
    assert.equal(i.kind, "ifExpr");
    if (i.kind === "ifExpr") {
      assert.equal(i.then.kind, "block");
      assert.equal(i.else.kind, "ifExpr");
    }

    // match-expression: literal, enum, struct and wildcard patterns
    const j = initializerOf("j");
    assert.equal(j.kind, "matchExpr");
    const match = j as HirMatchExpr;
    assert.deepEqual(
      match.arms.map((arm) => arm.pattern.kind),
      ["literalPat", "enumPat", "structPat", "wildcardPat"],
    );
    const structArm = match.arms[2];
    assert.ok(structArm !== undefined && structArm.pattern.kind === "structPat");
    assert.equal(structArm.pattern.structName, "Point");
    assert.deepEqual(
      structArm.pattern.fields.map((field) => [field.name, field.pattern?.kind ?? null]),
      [
        ["x", null],
        ["y", "identPat"],
      ],
    );

    // lambda: a typed parameter and a block body; an untyped parameter stays null
    const k = initializerOf("k");
    assert.equal(k.kind, "lambda");
    if (k.kind === "lambda") {
      assert.equal(k.body.kind, "block");
      assert.equal(k.params[0]?.type?.kind, "typeRef");
    }
    const m = initializerOf("m");
    assert.ok(m.kind === "lambda");
    if (m.kind === "lambda") assert.equal(m.params[0]?.type, null);

    // the trailing statement is the assignment; the bare `b` is the block's value
    const all = statements(fn.body);
    const assignment = all[all.length - 1];
    assert.ok(assignment !== undefined && assignment.kind === "exprStmt");
    assert.equal(assignment.expression.kind, "assign");
    if (assignment.expression.kind === "assign") {
      assert.equal(assignment.expression.op, "+=");
      assert.equal(assignment.expression.target.kind, "ident");
      assert.equal(assignment.expression.value.kind, "literal");
    }
    assert.ok(fn.body.value !== null && fn.body.value.kind === "ident");
    if (fn.body.value.kind === "ident") assert.equal(fn.body.value.name, "b");

    // patterns: or-pattern and guard pattern
    const patterns = fnOf(module, "patterns");
    const patternMatch = patterns.body.value;
    assert.ok(patternMatch !== null && patternMatch.kind === "matchExpr");
    assert.deepEqual(
      patternMatch.arms.map((arm) => arm.pattern.kind),
      ["orPat", "guardPat", "wildcardPat"],
    );
    const guardArm = patternMatch.arms[1];
    assert.ok(guardArm !== undefined && guardArm.pattern.kind === "guardPat");
    assert.equal(guardArm.pattern.pattern.kind, "identPat");
    assert.equal(guardArm.pattern.guard.kind, "binary");
    if (guardArm.pattern.pattern.kind === "identPat") {
      assert.equal(guardArm.pattern.pattern.name, "other");
    }

    // tuple and list patterns
    const structural = fnOf(module, "structural").body.value;
    assert.ok(structural !== null && structural.kind === "matchExpr");
    assert.equal(structural.arms[0]?.pattern.kind, "tuplePat");
    if (structural.arms[0]?.pattern.kind === "tuplePat") {
      assert.deepEqual(
        structural.arms[0].pattern.elements.map((element) => element.kind),
        ["identPat", "identPat"],
      );
    }
    const listed = fnOf(module, "listed").body.value;
    assert.ok(listed !== null && listed.kind === "matchExpr");
    assert.equal(listed.arms[0]?.pattern.kind, "listPat");
  });

  await t.test("statements: every statement form", () => {
    const module = hirOf("03-statements.setu");
    const fn = fnOf(module, "statements");
    const list = statements(fn.body);
    assert.deepEqual(
      list.map((statement) => statement.kind),
      [
        "letStmt",
        "letStmt",
        "letStmt",
        "letStmt",
        "forStmt",
        "whileStmt",
        "ifStmt",
        "guardStmt",
        "tryStmt",
        "deferStmt",
        "deferStmt",
        "block",
        "ifStmt",
        "returnStmt",
      ],
    );

    // let: mutable, inferred (type null) and annotated
    const [plain, mutable, inferred, annotated] = list;
    assert.ok(plain !== undefined && plain.kind === "letStmt");
    assert.equal(plain.mutable, false);
    assert.ok(mutable !== undefined && mutable.kind === "letStmt");
    assert.equal(mutable.mutable, true);
    assert.ok(inferred !== undefined && inferred.kind === "letStmt");
    assert.equal(inferred.type, null);
    assert.ok(inferred.initializer !== null);
    assert.ok(annotated !== undefined && annotated.kind === "letStmt");
    assert.equal(annotated.type?.kind, "typeRef");

    // for: the pattern binds the element
    const forStmt = list[4];
    assert.ok(forStmt !== undefined && forStmt.kind === "forStmt");
    assert.equal(forStmt.pattern.kind, "identPat");
    assert.equal(forStmt.iterable.kind, "ident");
    assert.equal(forStmt.body.kind, "block");

    // while
    const whileStmt = list[5];
    assert.ok(whileStmt !== undefined && whileStmt.kind === "whileStmt");
    assert.equal(whileStmt.condition.kind, "binary");

    // if / else if / else: an ifStmt whose else is another ifStmt, then a block
    const ifStmt = list[6] as HirIfStmt;
    assert.equal(ifStmt.kind, "ifStmt");
    assert.equal(ifStmt.then.kind, "block");
    assert.equal(ifStmt.else?.kind, "ifStmt");
    const elseIf = ifStmt.else;
    assert.ok(elseIf !== undefined && elseIf.kind === "ifStmt");
    assert.equal(elseIf.else?.kind, "block");

    // guard
    const guardStmt = list[7];
    assert.ok(guardStmt !== undefined && guardStmt.kind === "guardStmt");
    assert.equal(guardStmt.body.kind, "block");

    // try / catch: one clause with a name, one without
    const tryStmt = list[8];
    assert.ok(tryStmt !== undefined && tryStmt.kind === "tryStmt");
    assert.deepEqual(
      tryStmt.catches.map((clause) => clause.name),
      ["err", null],
    );
    assert.equal(tryStmt.catches[0]?.body.kind, "block");

    // defer: a bare statement is wrapped in a one-statement block; a block stays as written
    const bareDefer = list[9];
    const blockDefer = list[10];
    assert.ok(bareDefer !== undefined && bareDefer.kind === "deferStmt");
    assert.ok(blockDefer !== undefined && blockDefer.kind === "deferStmt");
    assert.equal(bareDefer.body.kind, "block");
    assert.equal(bareDefer.body.value, null);
    assert.deepEqual(
      statements(bareDefer.body).map((statement) => statement.kind),
      ["exprStmt"],
    );
    // the wrapper block takes the span of the statement it wraps
    const wrapped = statements(bareDefer.body)[0];
    assert.ok(wrapped !== undefined);
    assert.deepEqual(bareDefer.body.span, wrapped.span);
    // `defer { cleanup() }`: the block's single expression is its value
    assert.deepEqual(statements(blockDefer.body), []);
    assert.equal(blockDefer.body.value?.kind, "call");

    // a bare block statement, with its own value
    const innerBlock = list[11];
    assert.ok(innerBlock !== undefined && innerBlock.kind === "block");
    assert.ok(innerBlock.value !== null);
    assert.equal(innerBlock.value.kind, "ident");

    // if with a throw, then a return with a value
    const ifThrow = list[12] as HirIfStmt;
    assert.equal(ifThrow.kind, "ifStmt");
    assert.equal(ifThrow.else, null);
    assert.deepEqual(
      statements(ifThrow.then).map((statement) => statement.kind),
      ["throwStmt"],
    );
    const returnStmt = list[13];
    assert.ok(returnStmt !== undefined && returnStmt.kind === "returnStmt");
    assert.equal(returnStmt.value?.kind, "ident");

    // the block's value is null: the function ends with a `return`
    assert.equal(fn.body.value, null);
  });

  await t.test("an agent lowers to items, functions and tasks", () => {
    const module = hirOf("04-agent.setu");
    assert.deepEqual(
      module.declarations.map((declaration) => declaration.kind),
      ["agent"],
    );
    const agent = module.declarations[0] as HirAgent;
    assert.equal(agent.name, "reviewer");
    assert.deepEqual(
      agent.items.map((item) => `${item.kind}:${item.name}`),
      ["agentItem:tools", "agentItem:budget", "function:helper", "task:review"],
    );

    const tools = agent.items[0];
    assert.ok(tools !== undefined && tools.kind === "agentItem");
    assert.equal(tools.value.kind, "listLiteral");
    if (tools.value.kind === "listLiteral") assert.equal(tools.value.raw, '["read","grep"]');

    const budget = agent.items[1];
    assert.ok(budget !== undefined && budget.kind === "agentItem");
    assert.equal(budget.value.kind, "recordLiteral");
    if (budget.value.kind === "recordLiteral") {
      assert.equal(budget.value.raw, "{steps:10,time:60}");
    }

    const helper = agent.items[2];
    assert.ok(helper !== undefined && helper.kind === "function");
    assert.equal(helper.exported, false);
    assert.equal(helper.async, false);

    const task = agent.items[3];
    assert.ok(task !== undefined && task.kind === "task");
    assert.equal(task.returnType.kind, "typeRef");
    assert.equal(isPureEffectSet(task.effects), true);
    assert.deepEqual(
      task.params.map((param) => param.name),
      ["diff"],
    );
    assert.equal(task.body.kind, "block");
  });

  await t.test("top-level statements become the module initialiser block", () => {
    const module = hirOf("05-toplevel.setu");
    assert.equal(module.name, null);
    assert.deepEqual(module.declarations, []);
    assert.deepEqual(
      module.init.statements.map((statement) => statement.kind),
      ["letStmt", "forStmt", "ifStmt"],
    );
    assert.equal(module.init.value, null);
    assert.equal(module.init.span.start, 0);
  });

  await t.test("every HIR node kind is covered by the fixtures", () => {
    const covered = new Set<string>();
    for (const name of GOOD_FIXTURES) {
      for (const kind of kindsOf(hirOf(name))) covered.add(kind);
    }
    const missing = HIR_NODE_KINDS.filter((kind) => !covered.has(kind));
    // `atPat` is the only kind no `.setu` file can spell: the lexer emits no `@` token.
    assert.deepEqual(missing, ["atPat"]);
    // and the two AST kinds the lowering drops are not HIR kinds
    const declared: readonly string[] = HIR_NODE_KINDS;
    assert.equal(declared.includes("group"), false);
    assert.equal(declared.includes("macroDecl"), false);
    // the walk sees a node of a kind the list declares, every time
    assert.equal(declared.includes("module"), true);
  });

  await t.test("atPat lowers from a hand-built AST", () => {
    // The lexer has no `@` token (E1014), so no `.setu` file can spell `name @ pat`; the node is
    // checked on an AST built by hand, exactly as the AST test checks it on a hand-built token
    // stream. `match n { whole @ n => 1 }`.
    const zero = { start: 0, end: 0 };
    const intType: TypeRef = { kind: "typeRef", name: "int", args: [], span: zero };
    const atPat: AtPat = {
      kind: "atPat",
      name: "whole",
      pattern: { kind: "identPat", name: "n", span: zero },
      span: zero,
    };
    const match: MatchExpr = {
      kind: "matchExpr",
      subject: { kind: "ident", name: "n", span: zero },
      arms: [
        {
          kind: "matchArm",
          pattern: atPat,
          body: { kind: "literal", literalKind: "int", text: "1", span: zero },
          span: zero,
        },
      ],
      span: zero,
    };
    const fn: FnDecl = {
      kind: "fnDecl",
      name: "f",
      exported: false,
      async: false,
      generics: [],
      params: [{ kind: "param", name: "n", type: intType, span: zero }],
      returnType: intType,
      effects: [],
      body: { kind: "block", statements: [], value: match, span: zero },
      span: zero,
    };
    const file: SourceFile = { kind: "sourceFile", items: [fn], span: zero };

    const result = lowerAst(file);
    assert.deepEqual(result.diagnostics, []);
    const lowered = fnOf(result.hir, "f");
    const value = lowered.body.value;
    assert.ok(value !== null && value.kind === "matchExpr");
    const arm = value.arms[0];
    assert.ok(arm !== undefined && arm.pattern.kind === "atPat");
    assert.equal(arm.pattern.name, "whole");
    assert.equal(arm.pattern.pattern.kind, "identPat");
    if (arm.pattern.pattern.kind === "identPat") assert.equal(arm.pattern.pattern.name, "n");
    assert.equal(isHirNode(arm.pattern), true);
  });

  await t.test("purity: the same AST gives a deep-equal HIR and is not mutated", () => {
    for (const name of GOOD_FIXTURES) {
      const ast = astOf(readFixture(FIXTURES, name));
      const before = JSON.stringify(ast);

      const first = lowerAst(ast);
      const second = lowerAst(ast);

      assert.deepEqual(first.hir, second.hir, `${name}: the HIR must be deterministic`);
      assert.deepEqual(first.diagnostics, second.diagnostics, name);
      assert.equal(JSON.stringify(ast), before, `${name}: the AST must not be mutated`);

      // the two runs share no node object: a fresh graph each call
      const firstNodes = hirNodes(first.hir);
      const secondNodes = hirNodes(second.hir);
      assert.equal(firstNodes.length, secondNodes.length, name);
      const secondSet = new Set(secondNodes);
      for (const node of firstNodes) assert.equal(secondSet.has(node), false, name);
    }
  });

  await t.test("an unsupported construct reports E2903 instead of vanishing", () => {
    const source = readFixture(FIXTURES, "fail-macro.setu");
    const ast = astOf(source);
    const result = lowerAst(ast);

    assert.equal(result.diagnostics.length, 1);
    const diagnostic = result.diagnostics[0];
    assert.ok(diagnostic !== undefined);
    assert.equal(diagnostic.code, "E2903");
    assert.equal(diagnostic.severity, "error");
    assert.equal(diagnostic.title, HIR_DIAGNOSTIC_RECORDS.E2903.title);
    assert.match(diagnostic.cause, /macroDecl/);
    assert.ok(diagnostic.fix.length > 0);
    // the span is the macro declaration's own span, inside the source
    assert.ok(diagnostic.span.start >= 0);
    assert.ok(diagnostic.span.end <= Buffer.byteLength(source, "utf8"));
    assert.ok(diagnostic.span.end > diagnostic.span.start);

    // the macro is not in the module, and the rest of the file still lowers
    assert.deepEqual(
      result.hir.declarations.map((declaration) => declaration.name),
      ["main"],
    );
    assert.deepEqual(result.hir.init.statements, []);
    // nothing else is reported: one macro, one diagnostic
    assert.equal(result.diagnostics.filter((entry) => entry.code === "E2903").length, 1);
  });

  await t.test("spans: every node lies inside its parent and inside the source", () => {
    for (const name of GOOD_FIXTURES) {
      const source = readFixture(FIXTURES, name);
      const length = Buffer.byteLength(source, "utf8");
      const module = hirOf(name);

      const check = (node: HirNode, parentSpan: { start: number; end: number }): void => {
        assert.ok(
          node.span.start >= parentSpan.start && node.span.end <= parentSpan.end,
          `${name}: a '${node.kind}' span [${node.span.start}, ${node.span.end}) leaves its parent [${parentSpan.start}, ${parentSpan.end})`,
        );
        assert.ok(node.span.start >= 0 && node.span.end <= length, `${name}: '${node.kind}' leaves the source`);
        assert.ok(node.span.end >= node.span.start, `${name}: '${node.kind}' span is inverted`);
        for (const child of hirChildren(node)) check(child, node.span);
      };

      check(module, { start: 0, end: length });
      // every node in the walk is a well-formed node, and the walk reaches the leaves
      const nodes = hirNodes(module);
      assert.ok(nodes.length > 1, name);
      for (const node of nodes) assert.equal(isHirNode(node), true, name);
    }
  });

  await t.test("the AST fixture corpus lowers without throwing", () => {
    const files = readdirSync(AST_FIXTURES)
      .filter((name) => name.endsWith(".setu"))
      .sort();
    assert.ok(files.length > 0);

    for (const name of files) {
      const source = readFixture(AST_FIXTURES, name);
      const tokens = lex(source);
      const tokenList = Array.isArray(tokens) ? tokens : tokens.tokens;
      const parsed = parse(tokenList);
      const ast = lowerCstToAst(parsed.tree).ast;
      const result = lowerAst(ast);

      // A file the frontend accepted and that holds no macro lowers with no diagnostic at all.
      const hasMacro = source.includes("macro ");
      if (hasMacro) {
        assert.deepEqual(
          result.diagnostics.map((entry) => entry.code),
          ["E2903"],
          name,
        );
      } else {
        assert.deepEqual(result.diagnostics, [], name);
      }
      assert.equal(result.hir.kind, "module", name);
      assert.ok(hirNodes(result.hir).length > 0, name);
    }
  });
});
