/** WP-053 acceptance test — the Go backend's error return lowering.
 *
 * A Setu function whose declared result is `Result[T, E]` is lowered to Go's `(T, error)` when
 * the emitter runs in its `errors: "go"` mode (`emitGoModule(hir, { errors: "go" })`):
 *
 *   fn safe_div(a: int, b: int) -> Result[int, Text] { ... }
 *     ->  func safe_div(a any, b any) (any, error) {
 *             if setuEq(b, 0) {
 *                 return nil, setuErrorOf("divide by zero")
 *             }
 *             return setuDiv(a, b), nil
 *         }
 *
 * `Ok(x)` is `return x, nil`, `Err(e)` is `return nil, setuErrorOf(e)`, and every call of such a
 * function is checked: at a statement boundary the call's two results are bound and the error is
 * returned out of the enclosing Result-returning function (`return nil, setuResultErr`), or
 * reported through the shim's panic when the enclosing function does not return Result; in
 * expression position it is `setuMust(f(args))`, which is the same check in the one form Go
 * allows there.
 *
 * A Go toolchain is not in this sandbox (and `go.dev` is not on the egress allowlist, so one
 * cannot be installed), so the run subtest probes `go version` and, without a toolchain, reports
 * a diagnostic and passes: the structural checks are what run here. They check the things a Go
 * compiler would reject before it looked at a type — the package clause, the import block,
 * balanced delimiters, a `func main`, and that every `setu*` name the emitted code uses is either
 * defined by the runtime shim or a local the emitted code declares.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the `(T, error)` signature, the Ok/Err returns, the checked call
 *      sites, the structure of the emitted Go, and — when a Go toolchain is present — `go run`;
 *   3. the default (`errors: "shim"`) mode, which WP-052's test asserts, is byte-identical;
 *   4. determinism: the same module emits the same text twice;
 *   5. diagnostics: E8997, the one construct the mode cannot lower;
 *   6. the runtime shim: the error-return helpers are all there;
 *   7. the gap: the HIR has no `?` node, so the propagation is emitted at the call sites instead.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitGoModule,
  GO_BACKEND_DIAGNOSTIC_RECORDS,
  type GoEmitResult,
} from "../../src/backend/go/emit.js";
import {
  GO_RUNTIME_SOURCE,
  RUNTIME_IMPORTS,
  runtimeLines,
} from "../../src/backend/go/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "go-errors");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-result-functions.setu",
  "02-propagation.setu",
  "03-non-result-caller.setu",
  "04-control.setu",
  "05-result-values.setu",
  "06-question-operator.setu",
];

/** The fixtures whose HIR lowering is clean. 06 is the `?` fixture: `src/hir/lower.ts` reports
 *  E2903 for `?` and drops it, which is the gap section 7 documents. */
const CLEAN_FIXTURES = FIXTURE_NAMES.filter((name) => name !== "06-question-operator.setu");

/** What each runnable fixture prints under `go run`, one line per `print`, without the trailing
 *  newline. Checked only when a Go toolchain is on the PATH. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-result-functions.setu": ["5", "8"].join("\n"),
  "02-propagation.setu": ["8", "3"].join("\n"),
  "03-non-result-caller.setu": "3",
  "04-control.setu": ["3", "7", "3"].join("\n"),
  "05-result-values.setu": "5",
  "06-question-operator.setu": "8",
};

/** The text each fixture's emitted Go must contain in `errors: "go"` mode. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-result-functions.setu": [
    // the (T, error) signature
    "func safe_div(a any, b any) (any, error) {",
    "func ratio(a any, b any) (any, error) {",
    // Err(e) is the zero value and the error; Ok(x) is the value and nil
    '\t\treturn nil, setuErrorOf("divide by zero")',
    "\treturn setuDiv(a, b), nil",
    // a checked call inside a Result-returning function propagates
    "\t\tsetuResultValue, setuResultErr := safe_div(a, b)",
    "\t\tif setuResultErr != nil {",
    "\t\t\treturn nil, setuResultErr",
    "\t\thalf = setuResultValue",
    "\treturn setuMul(half, 2), nil",
    // and a checked call in main reports the error, because main returns nothing
    "\t\tsetuResultValue, setuResultErr := safe_div(10, 2)",
    "\t\t\tsetuFail(setuResultErr.Error())",
    "\t\tok_value = setuResultValue",
    "\tsetuPrint(ok_value)",
    // a Result call in expression position is checked by setuMust
    "\tsetuPrint(setuMust(ratio(8, 2)))",
  ],
  "02-propagation.setu": [
    "func parse_step(n any) (any, error) {",
    "\treturn n, nil",
    "\t\tsetuResultValue, setuResultErr := parse_step(n)",
    "\t\t\treturn nil, setuResultErr",
    // `return f(args)` in a Result-returning function passes Go's pair straight on
    "func direct(n any) (any, error) {\n\treturn parse_step(n)\n}",
    "\tsetuPrint(setuMust(doubled(4)))",
  ],
  "03-non-result-caller.setu": [
    "func pick(n any) (any, error) {",
    "\t\treturn n, nil",
    '\treturn nil, setuErrorOf("not positive")',
    // report does not return Result, so the error cannot propagate: it panics
    "func report(n any) any {",
    "\t\tsetuResultValue, setuResultErr := pick(n)",
    "\t\t\tsetuFail(setuResultErr.Error())",
    "\treturn setuAdd(v, 1)",
  ],
  "04-control.setu": [
    // a function that returns int and one that returns an Option are untouched by the mode
    "func add(a any, b any) any {",
    "func maybe(n any) any {",
    "\t\treturn setuSome(n)",
    "\tsetuPrint(setuUnwrapOr(maybe(3), 0))",
  ],
  "05-result-values.setu": [
    // inside a body a Result is still the shim's tag, so its methods keep working
    "var r any = setuOk(n)",
    "if setuTruthy(setuIsOk(r)) {",
    "\t\treturn setuUnwrap(r)",
  ],
  "06-question-operator.setu": [
    // `safe_div(a, b)?` reaches the emitter as `safe_div(a, b)`: the `?` is gone before emission
    "\t\tsetuResultValue, setuResultErr := safe_div(a, b)",
    "\t\t\treturn nil, setuResultErr",
    "\tsetuPrint(setuMust(ratio(8, 2)))",
  ],
};

/** The text WP-052's default (`errors: "shim"`) mode emits for fixture 01: the mode is opt-in and
 *  the default is unchanged. */
const SHIM_MODE_TEXT: readonly string[] = [
  "func safe_div(a any, b any) any {",
  '\t\treturn setuErr("divide by zero")',
  "\treturn setuOk(setuDiv(a, b))",
  "\tvar half any = safe_div(a, b)",
  "func main() {",
  "\tvar ok_value any = safe_div(10, 2)",
  "\tsetuPrint(ratio(8, 2))",
];

/** The two locals a checked call declares, in the block the emitter gives them. */
const RESULT_TEMPS: readonly string[] = ["setuResultValue", "setuResultErr"];

/** Lex, parse, lower to an AST and lower to an HIR module. */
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

/** Compile one source text to Go in the error-return mode. */
function compileGoErrors(source: string): GoEmitResult {
  return emitGoModule(hirOf(source), { errors: "go" });
}

/** Compile one fixture by name in the error-return mode. */
function emitFixture(name: string): GoEmitResult {
  return compileGoErrors(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-go-errors-"));

/** Write emitted Go to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.go`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** True when a Go toolchain is on the PATH: `go version` exits 0. */
function goToolchain(): boolean {
  try {
    execFileSync("go", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Compile and run one emitted module with the Go toolchain and return its standard output. */
function runGo(path: string): string {
  return execFileSync("go", ["run", path], { encoding: "utf8", cwd: TEMP });
}

/** Every node of an HIR module, in a stable order (the node, then its children). */
function hirNodes(root: HirNode): HirNode[] {
  const out: HirNode[] = [];
  const visit = (node: HirNode): void => {
    out.push(node);
    for (const child of hirChildren(node)) visit(child);
  };
  visit(root);
  return out;
}

// ---- a structural check of the emitted Go ------------------------------------------------------

/** The Go source with every comment, string literal and rune literal blanked out, so a brace
 *  inside a string is not counted as a brace. */
function goCodeOnly(code: string): string {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const ch = code.charAt(i);
    const next = code.charAt(i + 1);
    if (ch === "/" && next === "/") {
      while (i < code.length && code.charAt(i) !== "\n") i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < code.length) {
        const current = code.charAt(i);
        if (current === "\\") {
          i += 2;
          continue;
        }
        i += 1;
        if (current === quote) break;
      }
      out += " ";
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** The names the runtime shim defines: every `func setuXxx(` and every `var setuXxx`. */
function runtimeDefines(): Set<string> {
  const names = new Set<string>();
  for (const match of GO_RUNTIME_SOURCE.matchAll(/func (setu[A-Za-z0-9_]*)\(/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  for (const match of GO_RUNTIME_SOURCE.matchAll(/var (setu[A-Za-z0-9_]*)/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  for (const match of GO_RUNTIME_SOURCE.matchAll(/type (setu[A-Za-z0-9_]*) /g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return names;
}

/** The structural problems of one emitted Go file: what a Go compiler would reject before it
 *  looked at a type. An empty list means the source is structurally sound. */
function structuralIssues(code: string, label: string): string[] {
  const issues: string[] = [];
  const bare = goCodeOnly(code);
  const defined = runtimeDefines();

  if (!code.endsWith("\n")) issues.push(`${label}: the file must end in a newline`);
  if (code.includes("\r")) issues.push(`${label}: the file must use LF line endings`);
  if (code.includes("`")) issues.push(`${label}: the file must not contain a raw string literal`);

  const first = code
    .split("\n")
    .map((text) => text.trim())
    .find((text) => text.length > 0 && !text.startsWith("//"));
  if (first !== "package main") {
    issues.push(`${label}: the first statement must be 'package main', found ${String(first)}`);
  }

  // Every brace, parenthesis and bracket balances, and no closer appears before its opener.
  const pairs: Readonly<Record<string, string>> = { "}": "{", ")": "(", "]": "[" };
  const stack: string[] = [];
  for (const ch of bare) {
    if (ch === "{" || ch === "(" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === ")" || ch === "]") {
      if (stack.pop() !== pairs[ch]) issues.push(`${label}: unbalanced '${ch}'`);
    }
  }
  if (stack.length > 0) issues.push(`${label}: ${stack.length} unclosed ${stack.join("")}`);

  if (!/\nfunc main\(\) \{\n/.test(code)) issues.push(`${label}: no 'func main()' in the file`);

  // Every `setu*` name the emitted code uses is one the runtime shim defines or a local the
  // emitted code declares. The scan reads the source with its string literals blanked out, so a
  // Setu string that spells a helper name is not mistaken for a call to it.
  const emitted = goCodeOnly(code.slice(code.indexOf("// ---- declarations ----")));
  for (const match of emitted.matchAll(/\b(setu[A-Za-z0-9_]*)\b/g)) {
    const name = match[1];
    if (name === undefined) continue;
    if (defined.has(name) || RESULT_TEMPS.includes(name)) continue;
    issues.push(`${label}: '${name}' is not defined by the runtime shim`);
  }

  // Each checked call declares both of its locals in a block of its own, so two of them in one
  // Go block cannot collide.
  const checkedCalls = [...emitted.matchAll(/setuResultValue, setuResultErr :=/g)].length;
  const discardedCalls = [...emitted.matchAll(/_, setuResultErr :=/g)].length;
  if (checkedCalls > 0 || discardedCalls > 0) {
    const blocks = [...emitted.matchAll(/\{\n/g)].length;
    if (blocks < checkedCalls + discardedCalls) {
      issues.push(`${label}: a checked call is not inside a block of its own`);
    }
    for (const name of ["setuResultValue", "setuResultErr"]) {
      const used = new RegExp(`\\b${name}\\b`).test(emitted);
      const declared = new RegExp(`${name}[,}]`).test(emitted) || new RegExp(`${name} :=`).test(emitted);
      if (used && !declared) issues.push(`${label}: '${name}' is used and never declared`);
    }
  }

  // The import block names exactly the packages the shim uses.
  if (!code.includes("import (\n")) issues.push(`${label}: no import block`);
  for (const path of RUNTIME_IMPORTS) {
    if (!code.includes(`\t"${path}"\n`)) issues.push(`${label}: the import block is missing ${path}`);
    if (!code.includes(`${path}.`)) issues.push(`${label}: ${path} is imported and never used`);
  }

  return issues;
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("go backend: the error-return fixture inventory", () => {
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

test("go backend: error return lowering", async (t) => {
  await t.test("a Result-returning function has Go's (T, error) signature", () => {
    for (const name of CLEAN_FIXTURES) {
      const result = emitFixture(name);
      assert.deepEqual(result.diagnostics, [], `${name} must emit with no diagnostic`);
      // Every function whose declared result is Result has the pair; nothing else does. The
      // scan reads the module's own declarations, not the runtime shim, which has helpers of
      // its own with an `error` result.
      const declarations = result.code.slice(result.code.indexOf("// ---- declarations ----"));
      for (const match of declarations.matchAll(/^func ([A-Za-z_][A-Za-z0-9_]*)\(([^)]*)\) (.*?) \{$/gm)) {
        const fn = match[1];
        const resultText = match[3];
        if (["safe_div", "ratio", "parse_step", "doubled", "direct", "pick"].includes(fn ?? "")) {
          assert.equal(resultText, "(any, error)", `${name}: ${String(fn)} must return (any, error)`);
        } else {
          assert.notEqual(resultText, "(any, error)", `${name}: ${String(fn)} must not return a pair`);
        }
      }
    }
    // The signature the acceptance asks for, stated directly.
    const result = compileGoErrors(
      "fn safe_div(a: int, b: int) -> Result[int, Text] {\n  return Ok(a / b)\n}\n\nprint(1)\n",
    );
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("func safe_div(a any, b any) (any, error) {"));
    assert.ok(result.code.includes("\treturn setuDiv(a, b), nil"));
  });

  await t.test("Ok and Err lower to the pair's two returns", () => {
    const result = compileGoErrors(
      [
        "fn read(p: string) -> Result[int, Text] {",
        "  if p == \"\" {",
        "    return Err(\"empty path\")",
        "  }",
        "  return Ok(7)",
        "}",
        "",
        "print(read(\"a\"))",
        "",
      ].join("\n"),
    );
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("func read(p any) (any, error) {"));
    assert.ok(result.code.includes('\t\treturn nil, setuErrorOf("empty path")'));
    assert.ok(result.code.includes("\treturn 7, nil"));
    // A body that falls off the end returns the zero value and no error.
    const fallthrough = compileGoErrors(
      "fn quiet() -> Result[int, Text] {\n  let n = 1\n  n\n}\n\nprint(1)\n",
    );
    assert.deepEqual(fallthrough.diagnostics, []);
    assert.ok(fallthrough.code.includes("func quiet() (any, error) {"));
    assert.ok(fallthrough.code.includes("\treturn setuToResult(n)"));
    // A Result value that is not a literal Ok or Err goes through setuToResult, so a Result that
    // travelled through an if-expression still lands in the pair.
    const branch = compileGoErrors(
      "fn pick(n: int) -> Result[int, Text] {\n  return if n > 0 { Ok(n) } else { Err(\"neg\") }\n}\n\nprint(1)\n",
    );
    assert.deepEqual(branch.diagnostics, []);
    assert.ok(branch.code.includes("return setuToResult(func() any {"));
    // No second, unreachable return after a return whose value spans lines.
    assert.ok(!branch.code.includes("\t}())\n\treturn nil, nil"));
  });

  await t.test("a call site checks the error", () => {
    for (const name of CLEAN_FIXTURES) {
      const result = emitFixture(name);
      for (const snippet of EXPECTED_TEXT[name] ?? []) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Go must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
    // Every checked call has its `if err != nil` right after it, and the error is either
    // returned (inside a Result-returning function) or reported (anywhere else).
    const fixture = emitFixture("01-result-functions.setu");
    const body = fixture.code.slice(fixture.code.indexOf("// ---- declarations ----"));
    const checked = [...body.matchAll(/^\t+(setuResultValue, setuResultErr|_, setuResultErr) := .+$/gm)];
    assert.equal(checked.length, 2, "fixture 01 has two checked calls at a statement boundary");
    for (const match of checked) {
      const after = body.slice((match.index ?? 0) + match[0].length);
      assert.ok(
        after.startsWith("\n\t\tif setuResultErr != nil {\n"),
        `a checked call must be followed by its error check: ${match[0]}`,
      );
    }
    // A Result call in expression position cannot return the error, so it is `setuMust`.
    assert.ok(fixture.code.includes("setuPrint(setuMust(ratio(8, 2)))"));
    // An error that reaches a function that does not return Result is reported, not dropped.
    const reported = emitFixture("03-non-result-caller.setu");
    assert.ok(reported.code.includes("\t\t\tsetuFail(setuResultErr.Error())"));
    // `return f(args)` in a Result-returning function passes Go's pair straight on.
    const passed = emitFixture("02-propagation.setu");
    assert.ok(passed.code.includes("func direct(n any) (any, error) {\n\treturn parse_step(n)\n}"));
    // A checked call is discarded without binding a name the body would have to use.
    const discarded = compileGoErrors(
      "fn one() -> Result[int, Text] {\n  return Ok(1)\n}\n\nfn main_like() -> int {\n  one()\n  return 0\n}\n\nprint(main_like())\n",
    );
    assert.deepEqual(discarded.diagnostics, []);
    assert.ok(discarded.code.includes("\t\t_, setuResultErr := one()"));
  });

  await t.test("the emitted Go is structurally sound (no Go toolchain in this sandbox)", () => {
    for (const name of CLEAN_FIXTURES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name), [], `${name} must be sound Go`);
    }
    // The `?` fixture too: what the emitter sees is an ordinary checked call.
    const question = emitGoModule(
      hirOfQuietly(readFileSync(join(FIXTURES, "06-question-operator.setu"), "utf8")),
      { errors: "go" },
    );
    assert.deepEqual(structuralIssues(question.code, "06-question-operator.setu"), []);
    // The runtime shim's own new helpers are structurally part of the same file.
    assert.ok(GO_RUNTIME_SOURCE.includes("func setuMust(value any, err error) any {"));
    assert.equal(runtimeLines().length, GO_RUNTIME_SOURCE.split("\n").length);
  });

  await t.test("the emitted Go compiles and runs, when a Go toolchain is available", (t) => {
    if (!goToolchain()) {
      t.diagnostic("no Go toolchain on the PATH: skipped 'go run' (structural check only)");
      return;
    }
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const source = readFileSync(join(FIXTURES, name), "utf8");
      const result = emitGoModule(hirOfQuietly(source), { errors: "go" });
      assert.deepEqual(result.diagnostics, [], `${name} must emit with no diagnostic`);
      const output = runGo(writeModule(name, result.code)).replace(/\n$/, "");
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });
});

// ---- 3. the default mode is unchanged -------------------------------------------------------

test("go backend: the error-return mode is opt-in and leaves the shim mode untouched", () => {
  const source = readFileSync(join(FIXTURES, "01-result-functions.setu"), "utf8");
  const shim = emitGoModule(hirOf(source));
  assert.deepEqual(shim.diagnostics, []);
  for (const snippet of SHIM_MODE_TEXT) {
    assert.ok(shim.code.includes(snippet), `shim mode must still emit ${JSON.stringify(snippet)}`);
  }
  const shimDeclarations = shim.code.slice(shim.code.indexOf("// ---- declarations ----"));
  assert.ok(!shimDeclarations.includes("(any, error)"), "shim mode has no error-return signature");
  assert.ok(!shimDeclarations.includes("setuMust("), "shim mode has no checked call");
  assert.ok(!shimDeclarations.includes("setuResultErr"), "shim mode has no checked call");
  assert.deepEqual(structuralIssues(shim.code, "shim-mode"), []);
  // The two modes differ in the function boundary and the call sites only.
  const go = emitGoModule(hirOf(source), { errors: "go" });
  assert.notEqual(go.code, shim.code);
  // `runtime: "none"` composes with the mode: only the prelude goes away.
  const bare = emitGoModule(hirOf(source), { errors: "go", runtime: "none" });
  assert.ok(!bare.code.includes("// ---- Setu runtime shim"));
  assert.ok(bare.code.includes("func safe_div(a any, b any) (any, error) {"));
  const tail = (code: string): string => code.slice(code.indexOf("// ---- declarations ----"));
  assert.equal(tail(bare.code), tail(go.code));
});

// ---- 4. determinism -------------------------------------------------------------------------

test("go backend: the error-return lowering is deterministic", () => {
  for (const name of CLEAN_FIXTURES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compileGoErrors(source);
    const second = compileGoErrors(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

// ---- 5. diagnostics ------------------------------------------------------------------------

test("go backend: a Result-returning function used as a value is reported (E8997)", () => {
  const result = compileGoErrors(
    "fn one() -> Result[int, Text] {\n  return Ok(1)\n}\n\nlet f = one\nprint(1)\n",
  );
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8997"],
  );
  const diagnostic = result.diagnostics[0];
  assert.ok(diagnostic !== undefined);
  assert.equal(diagnostic.severity, "error");
  assert.ok(diagnostic.cause.includes("function 'one'"));
  assert.ok(diagnostic.span.end > diagnostic.span.start);
  // The binding is still emitted, so the rest of the module compiles.
  assert.ok(result.code.includes("\tvar f = one"));
  // The record follows the diagnostic style the other Go codes do.
  const record = GO_BACKEND_DIAGNOSTIC_RECORDS.E8997;
  assert.equal(record.code, "E8997");
  assert.equal(record.severity, "error");
  assert.ok(record.title.length > 0 && record.title.length <= 60);
  assert.ok(!record.title.endsWith("."));
  assert.ok(record.cause.endsWith(".") && record.cause.length <= 160);
  assert.ok(record.fix.endsWith(".") && record.fix.length <= 160);
  // Calling it directly is not reported: that is the form the mode lowers.
  const called = compileGoErrors(
    "fn one() -> Result[int, Text] {\n  return Ok(1)\n}\n\nprint(one())\n",
  );
  assert.deepEqual(called.diagnostics, []);
});

// ---- 6. the runtime shim -------------------------------------------------------------------

test("go backend: the runtime shim provides the error-return helpers", () => {
  for (const helper of ["setuErrorOf", "setuToResult", "setuMust"]) {
    assert.ok(
      GO_RUNTIME_SOURCE.includes(`func ${helper}(`),
      `the runtime shim must define func ${helper}`,
    );
  }
  assert.ok(GO_RUNTIME_SOURCE.includes("type setuError struct {"));
  assert.ok(GO_RUNTIME_SOURCE.includes("func (e setuError) Error() string"));
  // setuMust takes the pair as its two parameters, which is what lets the emitter write
  // `setuMust(f(x))` around a call that returns (any, error).
  assert.ok(GO_RUNTIME_SOURCE.includes("func setuMust(value any, err error) any {"));
  assert.ok(GO_RUNTIME_SOURCE.includes("func setuToResult(value any) (any, error) {"));
  assert.ok(GO_RUNTIME_SOURCE.includes("func setuErrorOf(value any) error {"));
  // Every helper the emitted code names in this mode is one the shim defines.
  const defined = runtimeDefines();
  for (const name of ["setuErrorOf", "setuToResult", "setuMust", "setuFail"]) {
    assert.ok(defined.has(name), `the shim must define ${name}`);
  }
});

// ---- 7. the gap: the HIR has no `?` node ---------------------------------------------------

test("go backend: the '?' operator never reaches the emitter, so propagation is per call site", () => {
  const source = readFileSync(join(FIXTURES, "06-question-operator.setu"), "utf8");
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the fixture must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture must lower to an AST clean");
  // `src/hir/lower.ts` reports `?` (E2903) and lowers the operand in its place: the HIR has no
  // node for the propagation operator, so the Go emitter has nothing to lower for it.
  const hir = lowerAst(lowered.ast);
  assert.deepEqual(
    hir.diagnostics.map((diagnostic) => diagnostic.code),
    ["E2903"],
  );
  assert.ok(hir.diagnostics[0]?.cause.includes("'?'"));
  // No node of the HIR names a propagation: the operand is an ordinary call, which the emitter
  // then checks like any other call of a Result-returning function.
  const kinds = new Set(hirNodes(hir.hir).map((node) => node.kind));
  assert.ok(!kinds.has("tryExpr" as HirNode["kind"]), "the HIR must have no '?' node");
  const result = emitGoModule(hir.hir, { errors: "go" });
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("\t\tsetuResultValue, setuResultErr := safe_div(a, b)"));
  assert.ok(result.code.includes("\t\t\treturn nil, setuResultErr"));
});

/** Lex, parse, lower to an AST and lower to an HIR module, without asserting the HIR lowering is
 *  clean: the `?` fixture reports E2903 there and the emitter is what this test is about. */
function hirOfQuietly(source: string): HirModule {
  const lexed = lex(source);
  const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
  const parsed = parse(tokenList);
  assert.deepEqual(parsed.diagnostics, [], "the fixture must lex and parse clean");
  const lowered = lowerCstToAst(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture must lower to an AST clean");
  return lowerAst(lowered.ast).hir;
}
