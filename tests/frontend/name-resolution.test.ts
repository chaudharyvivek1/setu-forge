/** WP-009 acceptance test — name resolution and the symbol table (T-008, PASS-006, S-006).
 *
 * T-008 (docs/setu-plan/08-testing/T-008.md): "Shadowing, hoisting and visibility each have
 * cases", and "the case is a small Setu file plus an expected result; the corpus case id is
 * T-008". The fixtures live in tests/fixtures/name-resolution/: `NN-<what>.setu` are the good
 * fixtures, `fail-<what>.setu` the ones that must produce the diagnostic their name promises.
 * Each fixture has a `<name>.symbols` snapshot of the resolved view (the S-006 stand-in: the
 * plan names a snapshot test S-006 but has no page for it), refreshed with
 * `UPDATE_NAME_SNAPSHOTS=1 npm test`.
 *
 * Sections of the acceptance test:
 *   1. "name resolution: scope rules (T-008)" — the acceptance test itself: a shadowing case, a
 *      hoisting case, a visibility case, every identifier bound, and E3001/E3002/E3003 each on
 *      its own fixture;
 *   2. the fixture inventory, and the snapshot of the resolved view of every fixture;
 *   3. the scope rules as unit cases: duplicate declarations, locals that are not hoisted, the
 *      prelude, `pub(crate)`, shadowing by type, the ambiguity of an import alias;
 *   4. purity and determinism: the same input gives the same output, and the AST is not mutated;
 *   5. the symbol table itself: ids, scopes, kinds, declaration sites, lookup with shadowing;
 *   6. the diagnostics carry the plan's records (code, cause, fix) verbatim;
 *   7. the whole existing AST fixture corpus resolves without throwing.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case (T-008, Pass criteria).
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { type AstNode, type SourceFile } from "../../src/frontend/ast.js";
import { lower, walkAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import {
  DIAGNOSTIC_RECORDS,
  PRELUDE_ITEMS,
  PRIMITIVE_TYPES,
  bindingAt,
  resolveNames,
  spanKey,
  symbolIdAt,
  unboundIdents,
  type IdentifierBinding,
  type ImportedModule,
  type ResolveOptions,
  type ResolveResult,
  type ResolutionDiagnostic,
} from "../../src/frontend/name-resolution.js";
import { parse } from "../../src/frontend/parser.js";
import { SymbolTable } from "../../src/frontend/symbols.js";
import type { Span } from "../../src/frontend/token.js";

/** The compiled test runs from dist/tests/frontend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "name-resolution");
const AST_FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "ast");

/** Set to "1" to rewrite the `.symbols` snapshots from the current resolver. */
const UPDATE = process.env["UPDATE_NAME_SNAPSHOTS"] === "1";

/** The item tables the visibility fixtures import. `total` is `pub`, `secret` is module-private
 *  and `shared` is `pub(crate)` (LANG-039). */
const IMPORTS: readonly ImportedModule[] = [
  {
    path: "billing/invoice",
    items: [
      { name: "total", kind: "fn", visibility: "public" },
      { name: "secret", kind: "fn", visibility: "private" },
      { name: "shared", kind: "fn", visibility: "crate" },
    ],
  },
  { path: "billing/receipt", items: [{ name: "total", kind: "fn", visibility: "public" }] },
];

/** Every `.setu` fixture, sorted. */
function fixtureFiles(): string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
}

/** Lex, parse and lower one source text, insisting the earlier passes had nothing to say. */
function lowerSource(source: string, what: string): SourceFile {
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics.map((d) => d.code), [], `${what}: lexing must be clean`);
  const parsed = parse(lexed.tokens);
  assert.deepEqual(parsed.diagnostics.map((d) => d.code), [], `${what}: parsing must be clean`);
  const lowered = lower(parsed.tree);
  assert.deepEqual(lowered.diagnostics.map((d) => d.code), [], `${what}: lowering must be clean`);
  return lowered.ast;
}

/** Resolve one fixture, or one inline source text. */
function resolveSourceText(source: string, options: ResolveOptions = {}, what = "source"): ResolveResult {
  return resolveNames(lowerSource(source, what), options);
}

function resolveFixture(name: string, options: ResolveOptions = { imports: IMPORTS }): { result: ResolveResult; source: string } {
  const source = readFileSync(join(FIXTURES, name), "utf8");
  return { result: resolveSourceText(source, options, name), source };
}

/** The bindings of one name, in binding order, optionally filtered by role. */
function bindingsNamed(result: ResolveResult, name: string, role?: "declaration" | "use"): IdentifierBinding[] {
  return result.bindings.filter((b) => b.name === name && (role === undefined || b.role === role));
}

/** The text a span covers. */
function textAt(source: string, span: Span): string {
  return source.slice(span.start, span.end);
}

/** The codes of the diagnostics, in order. */
function codes(result: ResolveResult): string[] {
  return result.diagnostics.map((d) => d.code);
}

/** The resolved view of one result, as a readable, deterministic snapshot (S-006 stand-in). */
function dumpResolution(result: ResolveResult): string {
  const lines: string[] = [];
  lines.push("# symbols: id name kind visibility scope-kind");
  for (const symbol of result.symbols.symbols()) {
    const scopeKind = result.symbols.getScope(symbol.scope).kind;
    lines.push(`sym ${symbol.id} ${symbol.name} ${symbol.kind} ${symbol.visibility} ${scopeKind}`);
  }
  lines.push("# bindings: span name -> symbol role scope");
  const bindings = [...result.bindings].sort(
    (a, b) => a.span.start - b.span.start || a.span.end - b.span.end || a.name.localeCompare(b.name),
  );
  for (const binding of bindings) {
    lines.push(
      `bind ${binding.span.start}-${binding.span.end} ${binding.name} -> ${binding.symbol} ${binding.role} ${binding.scope}`,
    );
  }
  lines.push("# diagnostics: code span detail");
  for (const diagnostic of result.diagnostics) {
    lines.push(`diag ${diagnostic.code} ${diagnostic.span.start}-${diagnostic.span.end} ${diagnostic.detail}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Every identifier the AST writes: the `ident` nodes, and the name each declaration node carries. */
function identifiersOf(ast: SourceFile): { name: string; span: Span; what: string }[] {
  const out: { name: string; span: Span; what: string }[] = [];
  const add = (node: AstNode, name: string): void => {
    out.push({ name, span: node.span, what: node.kind });
  };
  walkAst(ast, (node) => {
    switch (node.kind) {
      case "ident":
      case "fnDecl":
      case "structDecl":
      case "enumDecl":
      case "traitDecl":
      case "typeAlias":
      case "constDecl":
      case "agentDecl":
      case "macroDecl":
      case "taskDecl":
      case "fieldDecl":
      case "variantDecl":
      case "fnSig":
      case "param":
      case "genericParam":
      case "letStmt":
      case "identPat":
      case "atPat":
        add(node, node.name);
        break;
      case "catchClause":
        if (node.name !== null) add(node, node.name);
        break;
      case "importDecl":
        if (node.alias !== null) add(node, node.alias);
        break;
      case "patField":
        // A shorthand field (`Point { x }`) binds the name; a full one (`x: pat`) does not.
        if (node.pattern === null) add(node, node.name);
        break;
      case "typeRef":
        add(node, node.name.includes(".") ? node.name.slice(0, node.name.indexOf(".")) : node.name);
        break;
      case "implDecl":
        add(node, node.name);
        break;
      default:
        break;
    }
  });
  return out;
}

// ---- 1. the acceptance test (T-008) ------------------------------------------------------------

test("name resolution: scope rules (T-008)", async (t) => {
  await t.test("shadowing: an inner declaration hides an outer one", () => {
    const { result } = resolveFixture("01-shadowing.setu");
    assert.deepEqual(codes(result), [], "a shadowing program is valid");

    // `limit` is a module const and, inside the `if` block, a local: two symbols, one name.
    const limitDecls = bindingsNamed(result, "limit", "declaration");
    assert.equal(limitDecls.length, 2);
    const [outerLimit, innerLimit] = limitDecls;
    assert.ok(outerLimit !== undefined && innerLimit !== undefined);
    assert.notEqual(outerLimit.symbol, innerLimit.symbol, "the inner limit is a different symbol");
    assert.equal(result.symbols.symbol(outerLimit.symbol).kind, "const");
    assert.equal(result.symbols.symbol(innerLimit.symbol).kind, "local");
    assert.equal(result.symbols.getScope(outerLimit.scope).kind, "module");
    assert.equal(result.symbols.getScope(innerLimit.scope).kind, "block");

    // The inner scope sits inside the outer one: that is what makes this shadowing, not a
    // duplicate declaration.
    const chain = result.symbols.scopeChain(innerLimit.scope).map((scope) => scope.id);
    assert.ok(chain.includes(outerLimit.scope), "the shadowing scope is nested in the shadowed one");

    // Each use binds to the innermost declaration visible at that point: the condition reads the
    // module const, the `return value + limit` reads the local.
    const limitUses = bindingsNamed(result, "limit", "use");
    assert.equal(limitUses.length, 3);
    assert.equal(limitUses[0]?.symbol, outerLimit.symbol, "`value > limit` reads the module const");
    assert.equal(limitUses[1]?.symbol, outerLimit.symbol, "`let value = limit` reads the module const too");
    assert.equal(limitUses[2]?.symbol, innerLimit.symbol, "`value + limit` reads the inner local");
    assert.ok((limitUses[0]?.span.start ?? 0) < (limitUses[2]?.span.start ?? 0));

    // A local shadows a parameter: `let n = value + 1` hides the `n: int` parameter.
    const nDecls = bindingsNamed(result, "n", "declaration");
    assert.equal(nDecls.length, 2);
    const [paramN, localN] = nDecls;
    assert.ok(paramN !== undefined && localN !== undefined);
    assert.equal(result.symbols.symbol(paramN.symbol).kind, "param");
    assert.equal(result.symbols.symbol(localN.symbol).kind, "local");
    assert.equal(result.symbols.getScope(paramN.scope).kind, "function");
    assert.equal(result.symbols.getScope(localN.scope).kind, "block");
    // `let value = n` reads the parameter; the final `return n` reads the local.
    const nUses = bindingsNamed(result, "n", "use");
    assert.equal(nUses.length, 2);
    assert.equal(nUses[0]?.symbol, paramN.symbol);
    assert.equal(nUses[1]?.symbol, localN.symbol);

    // The shadowed symbols stay in the table: nothing is removed or renamed.
    assert.equal(result.symbols.symbol(paramN.symbol).name, "n");
    assert.equal(result.symbols.symbol(outerLimit.symbol).name, "limit");
  });

  await t.test("hoisting: a module-level item may be named before it is declared", () => {
    const { result } = resolveFixture("02-hoisting.setu");
    assert.deepEqual(codes(result), [], "a hoisted name is not an error");

    // `main` calls `double`, reads `seed` and names the type `Rate` — all declared below it.
    for (const [name, kind] of [
      ["double", "fn"],
      ["seed", "const"],
      ["Rate", "struct"],
    ] as const) {
      const decl = bindingsNamed(result, name, "declaration")[0];
      const use = bindingsNamed(result, name, "use")[0];
      assert.ok(decl !== undefined && use !== undefined, `${name} is declared and used`);
      assert.equal(result.symbols.symbol(decl.symbol).kind, kind);
      assert.equal(use.symbol, decl.symbol, `${name} binds to the declaration below it`);
      assert.ok(use.span.start < decl.span.start, `${name} is used before it is declared`);
      assert.equal(result.symbols.getScope(decl.scope).kind, "module");
    }

    // A local is not hoisted: a `let` binds from its own statement onwards, inside its block.
    const local = resolveSourceText(
      ["fn main() -> int {", "  let a = b", "  let b = 1", "  a", "}"].join("\n"),
      {},
      "hoisting-local",
    );
    assert.deepEqual(codes(local), ["E3001"], "a local used before its `let` is unresolved");
    const unresolved = local.diagnostics[0];
    assert.ok(unresolved !== undefined);
    assert.equal(unresolved.code, "E3001");
    assert.equal(local.bindings.some((b) => b.name === "b" && b.role === "use"), false);
    assert.equal(local.bindings.some((b) => b.name === "b" && b.role === "declaration"), true);
  });

  await t.test("visibility: pub is reachable through an import alias, private is not", () => {
    const { result } = resolveFixture("03-visibility.setu");
    assert.deepEqual(codes(result), [], "a public item is reachable");

    const alias = bindingsNamed(result, "invoice", "declaration")[0];
    assert.ok(alias !== undefined);
    assert.equal(result.symbols.symbol(alias.symbol).kind, "import");
    assert.equal(bindingsNamed(result, "invoice", "use")[0]?.symbol, alias.symbol);

    // `invoice.total()` binds to the imported item, whose visibility is `pub`.
    const total = bindingsNamed(result, "total", "use")[0];
    assert.ok(total !== undefined);
    assert.equal(result.symbols.symbol(total.symbol).name, "total");
    assert.equal(result.symbols.symbol(total.symbol).kind, "fn");
    assert.equal(result.symbols.symbol(total.symbol).visibility, "public");

    // A private item is not visible through the alias: E3001, in name resolution.
    const { result: privateUse, source: privateSource } = resolveFixture("fail-private-item.setu");
    assert.deepEqual(codes(privateUse), ["E3001"]);
    const diagnostic = privateUse.diagnostics[0];
    assert.ok(diagnostic !== undefined);
    assert.equal(textAt(privateSource, diagnostic.span), "secret", "the caret is on the member name");
    assert.match(diagnostic.detail, /private/);
    assert.equal(bindingsNamed(privateUse, "secret", "use").length, 0, "a private item does not bind");

    // `pub(crate)` is visible inside its own package and nowhere else (LANG-039).
    const crateSource = ['import "billing/invoice" as invoice', "", "fn main() -> int {", "  return invoice.shared()", "}"].join("\n");
    const samePackage = resolveSourceText(crateSource, { imports: IMPORTS }, "crate-same");
    assert.deepEqual(codes(samePackage), [], "pub(crate) is visible from the same package");
    assert.equal(bindingsNamed(samePackage, "shared", "use").length, 1);
    const otherPackage = resolveSourceText(
      crateSource,
      { imports: [{ ...(IMPORTS[0] as ImportedModule), samePackage: false }] },
      "crate-other",
    );
    assert.deepEqual(codes(otherPackage), ["E3001"], "pub(crate) is not visible outside the package");
    assert.match(otherPackage.diagnostics[0]?.detail ?? "", /pub\(crate\)/);

    // Visibility is recorded on the module's own items too: `pub` is public, the rest private.
    const own = resolveSourceText(
      ["pub fn total() -> int { 1 }", "", "fn helper() -> int { total() }"].join("\n"),
      {},
      "own-visibility",
    );
    assert.deepEqual(codes(own), []);
    const totalDecl = bindingsNamed(own, "total", "declaration")[0];
    const helperDecl = bindingsNamed(own, "helper", "declaration")[0];
    assert.ok(totalDecl !== undefined && helperDecl !== undefined);
    assert.equal(own.symbols.symbol(totalDecl.symbol).visibility, "public");
    assert.equal(own.symbols.symbol(helperDecl.symbol).visibility, "private");
    // An item is always visible in its own module, whatever its visibility.
    assert.equal(bindingsNamed(own, "total", "use")[0]?.symbol, totalDecl.symbol);

    // `pub(crate)` has no source spelling in grammar v0.1, so the caller supplies the visibility.
    const override = resolveSourceText(
      ["fn total() -> int { 1 }"].join("\n"),
      { itemVisibility: { total: "crate" } },
      "visibility-override",
    );
    assert.equal(override.symbols.symbol(bindingsNamed(override, "total", "declaration")[0]?.symbol ?? 0).visibility, "crate");
  });

  await t.test("every identifier in a resolved program carries a symbol id", () => {
    for (const name of fixtureFiles().filter((f) => !f.startsWith("fail-"))) {
      const { result } = resolveFixture(name);
      const ast = result.ast;

      // No `ident` node is left without a binding.
      assert.deepEqual(
        unboundIdents(result).map((node) => `${node.name}@${node.span.start}`),
        [],
        `${name}: every ident node is bound`,
      );

      // Every name the AST writes — a use or a declaration — has a binding at its span.
      for (const identifier of identifiersOf(ast)) {
        const binding = bindingAt(result, identifier.span);
        assert.ok(
          binding !== null,
          `${name}: ${identifier.what} \`${identifier.name}\` at ${identifier.span.start} has no binding`,
        );
        assert.equal(binding.name, identifier.name, `${name}: the binding names the identifier`);
        assert.equal(symbolIdAt(result, identifier.span), binding.symbol);
        // The symbol id is a real symbol of the table, with the same name.
        assert.equal(result.symbols.symbol(binding.symbol).name, identifier.name);
        // The binding is indexed by its span, under the key the API documents.
        assert.equal(result.bySpan.get(spanKey(binding.span)), binding);
      }

      // The two roles are both present in a real program, and a declaration's span is its node's.
      assert.ok(result.bindings.some((b) => b.role === "declaration"), `${name}: has declarations`);
      assert.ok(result.bindings.some((b) => b.role === "use"), `${name}: has uses`);
      for (const binding of result.bindings) {
        assert.ok(result.symbols.symbol(binding.symbol).id === binding.symbol);
      }
    }
  });

  await t.test("E3001: an unresolved name, on its own fixture", () => {
    const { result, source } = resolveFixture("fail-unresolved.setu");
    assert.deepEqual(codes(result), ["E3001"]);
    const diagnostic = result.diagnostics[0];
    assert.ok(diagnostic !== undefined);
    assert.equal(diagnostic.title, "Unresolved name");
    assert.equal(diagnostic.severity, "error");
    assert.equal(diagnostic.cause, "No declaration in scope has this name.");
    assert.equal(diagnostic.fix, "Check the spelling, add the import, or declare the item.");
    assert.equal(textAt(source, diagnostic.span), "missing", "the caret is on the unresolved name");
    assert.match(diagnostic.detail, /`missing`/);
    assert.deepEqual(
      unboundIdents(result).map((node) => node.name),
      ["missing"],
      "the unresolved name is the one identifier left unbound",
    );
  });

  await t.test("E3002: an ambiguous name, on its own fixture", () => {
    const { result, source } = resolveFixture("fail-ambiguous.setu");
    assert.deepEqual(codes(result), ["E3002"]);
    const diagnostic = result.diagnostics[0];
    assert.ok(diagnostic !== undefined);
    assert.equal(diagnostic.title, "Ambiguous name");
    assert.equal(diagnostic.cause, "Two imports bring the same name into scope.");
    assert.equal(diagnostic.fix, "Qualify the name with its module, or alias one import.");
    assert.match(textAt(source, diagnostic.span), /import "billing\/receipt" as invoice/, "the caret is on the second import");
    assert.match(diagnostic.detail, /`invoice`/);
    // The ambiguous name resolves to neither import: it is in no scope's symbol map.
    const moduleScope = result.symbols.getScope(1);
    assert.equal(moduleScope.symbols.has("invoice"), false);
    assert.equal(moduleScope.ambiguous.has("invoice"), true);
    assert.equal(result.symbols.lookup(1, "invoice").kind, "ambiguous");
  });

  await t.test("E3003: a duplicate declaration, on its own fixture", () => {
    const { result, source } = resolveFixture("fail-duplicate.setu");
    assert.deepEqual(codes(result), ["E3003"]);
    const diagnostic = result.diagnostics[0];
    assert.ok(diagnostic !== undefined);
    assert.equal(diagnostic.title, "Duplicate declaration");
    assert.equal(diagnostic.cause, "Two items in one scope have the same name.");
    assert.equal(diagnostic.fix, "Rename one of them.");
    assert.match(textAt(source, diagnostic.span), /^fn total\(\) -> int \{ 2 \}$/, "the caret is on the second declaration");
    assert.match(diagnostic.detail, /`total`/);
    // Both declarations are in the table; the first one still wins a lookup.
    const decls = bindingsNamed(result, "total", "declaration");
    assert.equal(decls.length, 2);
    assert.notEqual(decls[0]?.symbol, decls[1]?.symbol);
    assert.equal(result.symbols.lookup(1, "total").kind, "found");
    assert.equal(result.symbols.resolve(1, "total")?.id, decls[0]?.symbol);
  });
});

// ---- 2. the fixture inventory and the snapshots ------------------------------------------------

test("name resolution: the fixture inventory and the resolved-view snapshots", () => {
  const files = fixtureFiles();
  assert.deepEqual(files, [
    "01-shadowing.setu",
    "02-hoisting.setu",
    "03-visibility.setu",
    "04-patterns.setu",
    "fail-ambiguous.setu",
    "fail-duplicate.setu",
    "fail-private-item.setu",
    "fail-unresolved.setu",
  ]);
  assert.ok(files.some((f) => f.startsWith("fail-")), "the corpus has failing fixtures");

  // The fixtures are ASCII, so a byte offset (the unit of an AST span) is a string index: the
  // test reads the text of a diagnostic's span with `source.slice`.
  for (const name of files) {
    assert.match(readFileSync(join(FIXTURES, name), "utf8"), /^[\x00-\x7F]*$/, `${name} is ASCII`);
  }

  for (const name of files) {
    const { result } = resolveFixture(name);
    const snapshot = join(FIXTURES, name.replace(/\.setu$/, ".symbols"));
    const dump = dumpResolution(result);
    if (UPDATE) {
      writeFileSync(snapshot, dump);
      continue;
    }
    assert.equal(dump, readFileSync(snapshot, "utf8"), `${name}: the resolved view matches its snapshot`);
  }
});

test("name resolution: a good fixture resolves clean and a failing one does not", () => {
  for (const name of fixtureFiles()) {
    const { result } = resolveFixture(name);
    if (name.startsWith("fail-")) {
      assert.ok(result.diagnostics.length > 0, `${name} must report a diagnostic`);
    } else {
      assert.deepEqual(codes(result), [], `${name} must resolve clean`);
      assert.ok(result.symbols.size > PRIMITIVE_TYPES.length + PRELUDE_ITEMS.length, `${name} declares symbols`);
    }
  }
});

// ---- 3. the scope rules as unit cases ----------------------------------------------------------

test("name resolution: duplicate declarations, scopes and the prelude", () => {
  // Two `let`s of one name in one block are a duplicate, not a shadow: a shadow needs an inner scope.
  const duplicateLet = resolveSourceText(
    ["fn main() -> int {", "  let x = 1", "  let x = 2", "  x", "}"].join("\n"),
    {},
    "duplicate-let",
  );
  assert.deepEqual(codes(duplicateLet), ["E3003"]);
  assert.match(duplicateLet.diagnostics[0]?.detail ?? "", /`x` is already declared in this scope/);

  // The same name in an inner block is shadowing and is silent.
  const nestedLet = resolveSourceText(
    ["fn main() -> int {", "  let x = 1", "  if true {", "    let x = 2", "  }", "  x", "}"].join("\n"),
    {},
    "nested-let",
  );
  assert.deepEqual(codes(nestedLet), []);
  const xs = bindingsNamed(nestedLet, "x", "declaration");
  assert.equal(xs.length, 2);
  assert.notEqual(xs[0]?.symbol, xs[1]?.symbol);

  // Two parameters of one name never reach this pass: the parser reports E2008 (duplicate
  // parameter name) and the lowering builds no node for the second one.
  const duplicateParam = lex("fn add(a: int, a: int) -> int { a }");
  assert.deepEqual(parse(duplicateParam.tokens).diagnostics.map((d) => d.code), ["E2008"]);

  // Two struct fields of one name are E3013's check, not this pass's: the table records both and
  // reports nothing.
  const duplicateField = resolveSourceText(
    ["struct P {", "  x: int,", "  x: int", "}"].join("\n"),
    {},
    "duplicate-field",
  );
  assert.deepEqual(codes(duplicateField), []);
  const fields = duplicateField.symbols.symbols().filter((s) => s.kind === "field");
  assert.equal(fields.length, 2);

  // The primitive types and the prelude items are in scope without an import (LANG-015, LANG-102).
  const prelude = resolveSourceText(
    ["fn main(n: int) -> string {", "  print(n)", "  assert(true)", "  \"ok\"", "}"].join("\n"),
    {},
    "prelude",
  );
  assert.deepEqual(codes(prelude), []);
  for (const name of ["int", "print", "assert"]) {
    const symbol = prelude.symbols.resolve(1, name);
    if (symbol === null) assert.fail(`${name} is in the prelude scope`);
    assert.equal(symbol.scope, 0, `${name} is declared in the prelude scope`);
  }

  // A module item may shadow a prelude name, and the prelude stays reachable below it.
  const shadowPrelude = resolveSourceText(
    ["fn print(n: int) -> int { n }", "", "fn main() -> int {", "  print(1)", "}"].join("\n"),
    {},
    "shadow-prelude",
  );
  assert.deepEqual(codes(shadowPrelude), [], "shadowing a prelude name is not an error");
  const printDecl = bindingsNamed(shadowPrelude, "print", "declaration")[0];
  assert.equal(bindingsNamed(shadowPrelude, "print", "use")[0]?.symbol, printDecl?.symbol);
  assert.equal(shadowPrelude.symbols.symbol(printDecl?.symbol ?? 0).kind, "fn");
  assert.equal(shadowPrelude.symbols.lookup(1, "panic").kind, "found", "the prelude is still visible");

  // The prelude can be switched off, and then `int` is not in scope: E3008, the plan's code for a
  // type name that is not in scope.
  const noPrelude = resolveSourceText("fn main() -> int { 1 }", { prelude: false }, "no-prelude");
  assert.deepEqual(codes(noPrelude), ["E3008"]);
  assert.match(noPrelude.diagnostics[0]?.detail ?? "", /`int` is not in scope/);

  // A type name that resolves to no type is E3008; a name bound to a value is not a type.
  const unknownType = resolveSourceText(
    ["fn main(x: Missing) -> int { 1 }"].join("\n"),
    {},
    "unknown-type",
  );
  assert.deepEqual(codes(unknownType), ["E3008"]);
  const valueAsType = resolveSourceText(
    ["fn helper() -> int { 1 }", "", "fn main(x: helper) -> int { 1 }"].join("\n"),
    {},
    "value-as-type",
  );
  assert.deepEqual(codes(valueAsType), ["E3008"]);
  assert.match(valueAsType.diagnostics[0]?.detail ?? "", /is a fn, not a type/);

  // An import alias that collides with a module item is a duplicate declaration (E3003), not the
  // two-imports ambiguity (E3002).
  const aliasCollision = resolveSourceText(
    ['import "billing/invoice" as invoice', "", "fn invoice() -> int { 1 }"].join("\n"),
    { imports: IMPORTS },
    "alias-collision",
  );
  assert.deepEqual(codes(aliasCollision), ["E3003"]);

  // A use of an ambiguous import alias is reported where it is used too.
  const ambiguousUse = resolveSourceText(
    ['import "billing/invoice" as invoice', 'import "billing/receipt" as invoice', "", "fn main() -> int {", "  invoice.total()", "}"].join("\n"),
    { imports: IMPORTS },
    "ambiguous-use",
  );
  assert.deepEqual(codes(ambiguousUse), ["E3002", "E3002"]);
  assert.equal(bindingsNamed(ambiguousUse, "invoice", "use").length, 0);

  // A member of an imported module that does not exist is E3001; a member of a value is a
  // type-level question and is left alone.
  const missingMember = resolveSourceText(
    ['import "billing/invoice" as invoice', "", "fn main() -> int {", "  invoice.nope()", "}"].join("\n"),
    { imports: IMPORTS },
    "missing-member",
  );
  assert.deepEqual(codes(missingMember), ["E3001"]);
  assert.match(missingMember.diagnostics[0]?.detail ?? "", /no item named `nope`/);
  const valueMember = resolveSourceText(
    ["struct P {", "  x: int", "}", "", "fn main(p: P) -> int {", "  p.x", "}"].join("\n"),
    {},
    "value-member",
  );
  assert.deepEqual(codes(valueMember), [], "a member of a value is not resolved in this pass");

  // Without the imported module's item table an alias still binds; its members are left alone.
  const noTable = resolveSourceText(
    ['import "billing/invoice" as invoice', "", "fn main() -> int {", "  invoice.total()", "}"].join("\n"),
    {},
    "no-table",
  );
  assert.deepEqual(codes(noTable), []);
  assert.equal(bindingsNamed(noTable, "total", "use").length, 0);

  // Scopes inside patterns, loops and catches: a `for` binding and a `catch` binding are locals of
  // their own scope, and a shorthand struct-pattern field binds its name.
  const scopes = resolveFixture("04-patterns.setu").result;
  assert.deepEqual(codes(scopes), []);
  const loopBinding = bindingsNamed(scopes, "i", "declaration")[0];
  assert.ok(loopBinding !== undefined);
  assert.equal(scopes.symbols.symbol(loopBinding.symbol).kind, "local");
  assert.equal(scopes.symbols.getScope(loopBinding.scope).kind, "block");
  // `x` is also a field of `Point`; the pattern's shorthand is the local binding, not the field.
  const shorthand = bindingsNamed(scopes, "x", "declaration").find(
    (binding) => scopes.symbols.symbol(binding.symbol).kind === "local",
  );
  assert.ok(shorthand !== undefined, "`Point { x }` binds x as a local");
  assert.equal(bindingsNamed(scopes, "x", "use")[0]?.symbol, shorthand.symbol, "the arm body reads the binding");

  const caught = resolveSourceText(
    ["fn main() -> int {", "  try {", "    1", "  } catch e {", "    e", "  }", "}"].join("\n"),
    {},
    "catch",
  );
  assert.deepEqual(codes(caught), []);
  const catchBinding = bindingsNamed(caught, "e", "declaration")[0];
  assert.ok(catchBinding !== undefined);
  assert.equal(bindingsNamed(caught, "e", "use")[0]?.symbol, catchBinding.symbol);

  // An `impl` names a type, and its methods are not module-level names.
  const impl = resolveSourceText(
    ["trait Show {", "  fn show() -> int", "}", "", "impl Show for Rate {", "  fn show() -> int { 1 }", "}", "", "struct Rate {", "  percent: int", "}"].join("\n"),
    {},
    "impl",
  );
  assert.deepEqual(codes(impl), []);
  assert.equal(impl.symbols.lookup(1, "show").kind, "notFound", "a trait method is not a module-level name");
  const implMethods = impl.symbols.symbols().filter((s) => s.kind === "method");
  assert.equal(implMethods.length, 1);
  assert.notEqual(implMethods[0]?.scope, 1, "a method is not declared in the module scope");
});

// ---- 4. purity and determinism -----------------------------------------------------------------

test("name resolution: the pass is a pure function of its input", () => {
  const source = readFileSync(join(FIXTURES, "01-shadowing.setu"), "utf8");
  const ast = lowerSource(source, "purity");
  const before = JSON.stringify(ast);

  const first = resolveNames(ast, { imports: IMPORTS });
  const second = resolveNames(ast, { imports: IMPORTS });

  assert.equal(JSON.stringify(ast), before, "the AST is not mutated");
  assert.deepEqual(first.bindings, second.bindings, "the same input gives the same bindings");
  assert.deepEqual(first.diagnostics, second.diagnostics, "and the same diagnostics");
  assert.deepEqual(first.symbols.symbols(), second.symbols.symbols(), "and the same symbols, with the same ids");
  assert.deepEqual(
    first.symbols.scopes().map((scope) => ({ id: scope.id, kind: scope.kind, parent: scope.parent, size: scope.symbols.size })),
    second.symbols.scopes().map((scope) => ({ id: scope.id, kind: scope.kind, parent: scope.parent, size: scope.symbols.size })),
    "and the same scopes",
  );
  assert.deepEqual(dumpResolution(first), dumpResolution(second));
  assert.equal(first.ast, ast, "the result carries the AST it was given");
  // The two tables are separate: resolving twice builds two tables, not one shared one.
  assert.notEqual(first.symbols, second.symbols);
});

test("name resolution: symbol ids are allocated in declaration order", () => {
  const result = resolveSourceText(
    ["fn a() -> int { 1 }", "", "fn b() -> int { 2 }", "", "const C = 3"].join("\n"),
    {},
    "ids",
  );
  const declared = result.symbols.symbols().filter((s) => s.scope === 1);
  assert.deepEqual(declared.map((s) => s.name), ["a", "b", "C"]);
  assert.deepEqual(declared.map((s) => s.id), [...declared.map((s) => s.id)].sort((x, y) => x - y));
  // Ids start at 1 and are contiguous.
  assert.equal(result.symbols.symbol(1).id, 1);
  assert.equal(result.symbols.size, result.symbols.symbols().length);
  for (const [index, symbol] of result.symbols.symbols().entries()) {
    assert.equal(symbol.id, index + 1, "ids are contiguous and in declaration order");
  }
});

// ---- 5. the symbol table -----------------------------------------------------------------------

test("symbols: the table, its scopes and lookup with shadowing", () => {
  const table = new SymbolTable();
  const root = table.createScope("prelude", null, { start: 0, end: 0 });
  const moduleScope = table.createScope("module", root, { start: 0, end: 100 });
  const fnScope = table.createScope("function", moduleScope, { start: 10, end: 50 });
  const blockScope = table.createScope("block", fnScope, { start: 20, end: 40 });

  const outer = table.declare(moduleScope, "x", "const", { start: 0, end: 5 }, "private");
  const param = table.declare(fnScope, "x", "param", { start: 12, end: 18 }, "private");
  const inner = table.declare(blockScope, "x", "local", { start: 22, end: 28 }, "private");
  assert.equal(outer.duplicate, null);
  assert.equal(param.duplicate, null);
  assert.equal(inner.duplicate, null);
  assert.deepEqual([outer.symbol.id, param.symbol.id, inner.symbol.id], [1, 2, 3]);
  assert.equal(outer.symbol.scope, moduleScope);
  assert.deepEqual(outer.symbol.declaration, { start: 0, end: 5 });
  assert.equal(outer.symbol.visibility, "private");

  // Lookup walks outwards: the innermost declaration of the name wins (shadowing).
  assert.equal(table.lookup(blockScope, "x").kind, "found");
  assert.equal(table.resolve(blockScope, "x")?.id, inner.symbol.id);
  assert.equal(table.resolve(fnScope, "x")?.id, param.symbol.id);
  assert.equal(table.resolve(moduleScope, "x")?.id, outer.symbol.id);
  assert.equal(table.lookup(blockScope, "y").kind, "notFound");

  // lookupIn sees one scope only.
  assert.equal(table.lookupIn(blockScope, "x")?.id, inner.symbol.id);
  assert.equal(table.lookupIn(moduleScope, "x")?.id, outer.symbol.id);
  assert.equal(table.lookupIn(blockScope, "y"), null);

  // The scope chain, innermost first.
  assert.deepEqual(table.scopeChain(blockScope).map((scope) => scope.id), [blockScope, fnScope, moduleScope, root]);
  assert.equal(table.parentScope(blockScope), fnScope);
  assert.equal(table.parentScope(root), null);

  // A duplicate declaration in one scope: the symbol is created, the first keeps the name.
  const duplicate = table.declare(blockScope, "x", "local", { start: 30, end: 36 }, "private");
  assert.equal(duplicate.duplicate?.id, inner.symbol.id);
  assert.equal(duplicate.ambiguousImport, false);
  assert.equal(duplicate.symbol.id, 4);
  assert.equal(table.resolve(blockScope, "x")?.id, inner.symbol.id, "the first declaration still wins");

  // Two imports of one name make it ambiguous: lookup reports the ambiguity, not a symbol.
  const other = table.createScope("module", root, { start: 200, end: 300 });
  table.declare(other, "m", "import", { start: 200, end: 210 }, "private");
  const second = table.declare(other, "m", "import", { start: 210, end: 220 }, "private");
  assert.equal(second.ambiguousImport, true);
  assert.deepEqual(table.lookup(other, "m"), { kind: "ambiguous", scope: other });
  assert.equal(table.resolve(other, "m"), null);
  assert.equal(table.lookupIn(other, "m"), null);
  assert.equal(table.isAmbiguous(other, "m"), true);
  // An ambiguous inner name hides an outer declaration of it.
  const inner2 = table.createScope("block", other, { start: 220, end: 230 });
  table.declare(inner2, "m", "local", { start: 222, end: 224 }, "private");
  assert.equal(table.resolve(inner2, "m")?.kind, "local");

  // markAmbiguous takes a name out of the scope's symbol map.
  table.markAmbiguous(other, "n");
  assert.equal(table.lookup(other, "n").kind, "ambiguous");

  // symbolsIn and symbols are in declaration order; unknown ids throw.
  assert.deepEqual(table.symbolsIn(blockScope).map((s) => s.id), [inner.symbol.id, duplicate.symbol.id]);
  assert.throws(() => table.symbol(99), /no symbol with id 99/);
  assert.throws(() => table.getScope(99), /no scope with id 99/);
  assert.equal(table.size, table.symbols().length);
});

// ---- 6. the diagnostic records -----------------------------------------------------------------

test("name resolution: the diagnostics carry the plan's records verbatim", () => {
  assert.deepEqual(DIAGNOSTIC_RECORDS.E3001, {
    code: "E3001",
    severity: "error",
    title: "Unresolved name",
    cause: "No declaration in scope has this name.",
    fix: "Check the spelling, add the import, or declare the item.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E3002, {
    code: "E3002",
    severity: "error",
    title: "Ambiguous name",
    cause: "Two imports bring the same name into scope.",
    fix: "Qualify the name with its module, or alias one import.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E3003, {
    code: "E3003",
    severity: "error",
    title: "Duplicate declaration",
    cause: "Two items in one scope have the same name.",
    fix: "Rename one of them.",
  });
  assert.deepEqual(DIAGNOSTIC_RECORDS.E3008, {
    code: "E3008",
    severity: "error",
    title: "Type is not in scope",
    cause: "A type name used in a signature is not imported.",
    fix: "Import the type.",
  });

  // Every diagnostic the fixtures produce carries the record of its code, plus a detail and a span.
  for (const name of fixtureFiles()) {
    const { result, source } = resolveFixture(name);
    for (const diagnostic of result.diagnostics) {
      const record = DIAGNOSTIC_RECORDS[diagnostic.code as keyof typeof DIAGNOSTIC_RECORDS];
      assert.ok(record !== undefined, `${name}: ${diagnostic.code} is a record of this pass`);
      const fields = ["code", "severity", "title", "cause", "fix"] as const;
      for (const field of fields) {
        assert.equal(diagnostic[field], record[field], `${name}: ${diagnostic.code}.${field}`);
      }
      assert.ok(diagnostic.detail.length > 0, `${name}: ${diagnostic.code} names its cause`);
      assert.ok(diagnostic.span.start >= 0 && diagnostic.span.end <= source.length, `${name}: the span is in the source`);
      assert.ok(diagnostic.span.end > diagnostic.span.start, `${name}: the span is not empty`);
    }
    // Diagnostics come out sorted by span, so the output is deterministic.
    const starts = result.diagnostics.map((d) => d.span.start);
    assert.deepEqual(starts, [...starts].sort((a, b) => a - b), `${name}: diagnostics are in source order`);
  }
});

// ---- 7. the existing corpus --------------------------------------------------------------------

test("name resolution: every existing AST fixture resolves without throwing", () => {
  const files = readdirSync(AST_FIXTURES)
    .filter((name) => name.endsWith(".setu") && !name.startsWith("fail-"))
    .sort();
  assert.ok(files.length > 0, "the AST corpus has good fixtures");
  let resolved = 0;
  for (const name of files) {
    const source = readFileSync(join(AST_FIXTURES, name), "utf8");
    const lexed = lex(source);
    if (lexed.diagnostics.length > 0) continue;
    const parsed = parse(lexed.tokens);
    if (parsed.diagnostics.length > 0) continue;
    const lowered = lower(parsed.tree);
    if (lowered.diagnostics.length > 0) continue;
    const result = resolveNames(lowered.ast, { imports: IMPORTS });
    // The pass does not throw, and every binding it made names a symbol of its own table.
    for (const binding of result.bindings) {
      assert.equal(result.symbols.symbol(binding.symbol).id, binding.symbol, `${name}: the binding has a symbol`);
    }
    assert.equal(result.bySpan.size, result.bindings.length, `${name}: bindings are keyed by distinct spans`);
    resolved += 1;
  }
  assert.ok(resolved > 0, "at least one AST fixture resolved");
});
