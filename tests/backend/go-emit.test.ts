/** WP-052 acceptance test — the Go backend for expressions and statements.
 *
 * The point of the package is that the emitted Go is a Go program: every runnable fixture is
 * compiled (lex -> parse -> cst-to-ast -> lowerAst -> emitGoModule), written to a temporary
 * `.go` file, and — when a Go toolchain is on the PATH — compiled and run with `go run`, and the
 * test asserts the value it prints. The fixtures live in `tests/fixtures/go/`:
 *
 *   01-arithmetic.setu     let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, lambdas, an if expression, a pipe, strings
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-statements.setu     a nested block, a for loop over a string, indexing
 *   05-strings.setu        a raw string, a triple-quoted string, a byte literal (text only)
 *   06-unsupported.setu    what this package does not emit, one E89xx diagnostic each
 *
 * A Go toolchain is not always available (it is not in the CI image this package was written
 * in, and `go.dev` is not on the sandbox's egress allowlist, so one cannot be installed). The
 * run subtest therefore probes `go version` and, when there is no toolchain, reports a
 * diagnostic instead of failing, and the structural subtest — which runs always — checks the
 * emitted source for the things a Go compiler would reject first: a package clause, the import
 * block, balanced braces and parentheses, a `func main`, and no call to a runtime helper the
 * shim does not define.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: compile, check the emitted text, check the structure of the emitted
 *      source, and — when a Go toolchain is present — compile and run it and assert what it
 *      prints;
 *   3. the string literals of 05, which are checked as text (their printed form is not part of
 *      this package's contract);
 *   4. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   5. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   6. the defensive E8993 path, which the current grammar cannot reach;
 *   7. name spelling: a Setu name that is a Go keyword is emitted with a trailing underscore;
 *   8. the runtime shim: the helpers the emitted code calls are all there.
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
  RUNTIME_NONE,
  RUNTIME_PREFIX,
  runtimeLines,
} from "../../src/backend/go/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "go");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "06-unsupported.setu",
];

/** What each runnable fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-arithmetic.setu": ["45", "negative", "zero", "positive"].join("\n"),
  "02-expressions.setu": [
    "5",
    "42",
    "big",
    "3",
    "9",
    "-2",
    "true",
    "setu forge",
    "6",
    "6",
    "true",
    "true",
    "true",
  ].join("\n"),
  "03-option-result.setu": ["5", "-1", "true", "2", "7", "true", "Some(7)", "9", "true", "4"].join(
    "\n",
  ),
  "04-statements.setu": ["a", "b", "c", "hi!", "e"].join("\n"),
};

/** The text each fixture's emitted Go must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "func sum_to(n any) any {",
    "\tvar total any = 0",
    "\tfor setuLt(i, n) {",
    "\t\ttotal = setuAdd(total, i)",
    "\t\ti = setuAdd(i, 1)",
    "\treturn total",
    // Setu `==` is structural equality, so it lowers to the runtime shim's `setuEq`.
    "\t} else if setuEq(n, 0) {",
    '\t\treturn "negative"',
    "func main() {",
    "\tsetuPrint(sum_to(10))",
  ],
  "02-expressions.setu": [
    "func add(a any, b any) any {",
    "\treturn setuAdd(a, b)",
    "var inc = func(x any) any {",
    "var big any = func() any {",
    "\tsetuPrint(setuSub(setuAdd(1, setuMul(2, 3)), 4))",
    "\tsetuPrint(setuMul(setuAdd(1, 2), 3))",
    "\tsetuPrint(setuAdd(setuNeg(5), 3))",
    "\tsetuPrint(setuNot(false))",
    '\tsetuPrint(setuAdd("setu", " forge"))',
    "\tsetuPrint(inc(5))",
    "\tsetuPrint(setuTruthy(true) && setuTruthy(setuNot(false)))",
    "\tsetuPrint(setuEq(2, 2))",
    "\tsetuPrint(!setuEq(2, 3))",
  ],
  "03-option-result.setu": [
    "func safe_div(a any, b any) any {",
    '\t\treturn setuErr("divide by zero")',
    "\treturn setuOk(setuDiv(a, b))",
    "\tsetuPrint(setuUnwrapOr(safe_div(10, 2), 0))",
    "\tsetuPrint(setuIsErr(safe_div(1, 0)))",
    "\tsetuPrint(setuUnwrap(safe_div(6, 3)))",
    "var maybe any = setuSome(7)",
    `var nothing any = ${RUNTIME_NONE}`,
    "\tsetuPrint(setuIsNone(nothing))",
    "\tsetuPrint(setuUnwrapOr(nothing, 4))",
  ],
  "04-statements.setu": [
    '\tfor _, ch := range setuIter("abc") {',
    "\tsetuPrint(ch)",
    "\tsetuPrint(shout(\"hi\"))",
    '\tsetuPrint(setuIndex("setu", 1))',
    "\t{",
    '\t\tvar inner any = setuAdd(text, "!")',
    "\t\tout = inner",
  ],
  "05-strings.setu": [
    'var raw any = "a\\\\b"',
    'var banner any = "\\nline one\\nline two\\n"',
    "var b any = 97",
  ],
  "06-unsupported.setu": [
    '// import "std/io" is not mapped by the Go backend yet.',
    "// struct 'Point' is not emitted by the Go backend yet.",
    "// enum 'Colour' is not emitted by the Go backend yet.",
    "// defer is not emitted by the Go backend yet.",
    "// guard is not emitted by the Go backend yet.",
    "// try/catch is not emitted by the Go backend yet.",
    "func unsupported(a any) any {",
    "\treturn setuAdd(a, 1)",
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

/** Compile one source text to Go. */
function compile(source: string): GoEmitResult {
  return emitGoModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): GoEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-go-emit-"));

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

  // Every runtime helper the emitted code names is one the shim defines. The scan reads the
  // source with its string literals blanked out, so a Setu string that spells a helper name is
  // not mistaken for a call to it.
  const emitted = goCodeOnly(code.slice(code.indexOf("// ---- declarations ----")));
  for (const match of emitted.matchAll(/\b(setu[A-Za-z0-9_]*)\b/g)) {
    const name = match[1];
    if (name === undefined) continue;
    if (!defined.has(name)) issues.push(`${label}: '${name}' is not defined by the runtime shim`);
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

test("go backend: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
  }
  for (const name of Object.keys(EXPECTED_OUTPUT)) {
    assert.ok(FIXTURE_NAMES.includes(name), `${name} must be one of the fixtures`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("go backend: expressions and statements", async (t) => {
  await t.test("the emitted Go contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Go must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted Go is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name), []);
      // The same check on the runtime shim on its own: it is the part of the file the emitter
      // does not build line by line.
      assert.ok(GO_RUNTIME_SOURCE.includes(`type setuTag struct {`));
      assert.equal(runtimeLines().length, GO_RUNTIME_SOURCE.split("\n").length);
    }
  });

  await t.test("the emitted Go compiles and runs, when a Go toolchain is available", (t) => {
    if (!goToolchain()) {
      t.diagnostic("no Go toolchain on the PATH: skipped 'go run' (structural check only)");
      return;
    }
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const result = emitFixture(name);
      assert.deepEqual(
        result.diagnostics,
        [],
        `${name} must compile with no diagnostic for the Go to run`,
      );
      const path = writeModule(name, result.code);
      const output = runGo(path).replace(/\n$/, "");
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });

  await t.test("a module with no top-level statements emits an empty main", () => {
    const source = "fn answer() -> int {\n  42\n}\n";
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("func answer() any {\n\treturn 42\n}\n"));
    assert.ok(result.code.includes("func main() {\n}\n"));
    assert.deepEqual(structuralIssues(result.code, "no-init"), []);
  });

  await t.test("a call to a function the module does not declare is reported, not dropped", () => {
    const result = compile("print(mystery(1, 2))\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8994"],
    );
    // The arguments are still evaluated, so a call with an effect is not lost.
    assert.ok(result.code.includes('setuUnsupported("mystery", 1, 2)'));
    assert.deepEqual(structuralIssues(result.code, "unknown-call"), []);
  });

  await t.test("a lambda bound to a name keeps its Go function type and can be called", () => {
    const result = compile(
      "fn apply(f: fn(int) -> int, x: int) -> int {\n  f(x)\n}\n\nlet inc = fn(v: int) { v + 1 }\nprint(apply(inc, 1))\n",
    );
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("func apply(f func(any) any, x any) any {"));
    assert.ok(result.code.includes("\treturn f(x)"));
    assert.ok(result.code.includes("var inc = func(v any) any {"));
    assert.ok(result.code.includes("\tsetuPrint(apply(inc, 1))"));
    assert.deepEqual(structuralIssues(result.code, "closures"), []);
  });

  await t.test("a binding the module never reads is discarded, so the Go compiles", () => {
    const result = compile("fn f() -> int {\n  let unused = 5\n  1\n}\n\nprint(f())\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("\tvar unused any = 5\n\t_ = unused\n"));
    assert.deepEqual(structuralIssues(result.code, "unused"), []);
  });
});

// ---- 3. the string literals ----------------------------------------------------------------

test("go backend: string literals are emitted in the target's spelling", () => {
  const result = emitFixture("05-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  // A raw string keeps its backslash and loses its `r` prefix.
  assert.ok(result.code.includes('var raw any = "a\\\\b"'));
  // A triple-quoted string becomes a Go string literal of its decoded content.
  assert.ok(result.code.includes('var banner any = "\\nline one\\nline two\\n"'));
  // A byte literal becomes its numeric value.
  assert.ok(result.code.includes("var b any = 97"));
  // The emitted literals are the values the source wrote.
  const escapes = compile(
    'print("a\\tb")\nprint("caf\\u{e9}")\nprint("x\\x41y")\nprint(r"a\\b")\nprint(\'z\')\n',
  );
  assert.deepEqual(escapes.diagnostics, []);
  assert.ok(escapes.code.includes('\tsetuPrint("a\\tb")'));
  assert.ok(escapes.code.includes('\tsetuPrint("café")'));
  assert.ok(escapes.code.includes('\tsetuPrint("xAy")'));
  assert.ok(escapes.code.includes('\tsetuPrint("a\\\\b")'));
  assert.ok(escapes.code.includes('\tsetuPrint("z")'));
  assert.deepEqual(structuralIssues(escapes.code, "escapes"), []);
});

// ---- 4. determinism and options ------------------------------------------------------------

test("go backend: the same module emits byte-identical text", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("go backend: the runtime option", () => {
  const source = "print(1)\n";
  const inlined = emitGoModule(hirOf(source));
  assert.ok(inlined.code.includes("// ---- Setu runtime shim (src/backend/go/runtime.ts) ----"));
  assert.ok(inlined.code.includes("import (\n"));
  assert.ok(inlined.code.includes("type setuTag struct {"));
  assert.ok(inlined.code.includes("func setuPrint(values ...any) {"));
  const bare = emitGoModule(hirOf(source), { runtime: "none" });
  assert.ok(!bare.code.includes("// ---- Setu runtime shim"));
  assert.ok(!bare.code.includes("import (\n"));
  assert.ok(!bare.code.includes("type setuTag struct {"));
  assert.ok(bare.code.includes("setuPrint(1)"));
  // The option changes only the prelude: the module body is the same either way.
  const tail = (code: string): string => code.slice(code.indexOf("// ---- declarations ----"));
  assert.equal(tail(inlined.code), tail(bare.code));
});

// ---- 5. diagnostics ------------------------------------------------------------------------

test("go backend: constructs it does not emit are reported, never dropped silently", () => {
  const result = emitFixture("06-unsupported.setu");
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  assert.deepEqual(codes, ["E8991", "E8991", "E8992", "E8992", "E8992", "E8992", "E8995"]);
  for (const diagnostic of result.diagnostics) {
    assert.equal(diagnostic.severity, "error");
    assert.ok(diagnostic.title.length > 0);
    assert.ok(diagnostic.cause.length > 0);
    assert.ok(diagnostic.fix.length > 0);
    assert.ok(diagnostic.span.end > diagnostic.span.start);
  }
  // The supported part of the module is still emitted.
  assert.ok(result.code.includes("func unsupported(a any) any {"));
  assert.ok(result.code.includes("\treturn setuAdd(a, 1)"));
  assert.deepEqual(structuralIssues(result.code, "06-unsupported.setu"), []);
});

test("go backend: an async fn is reported, because goroutines are WP-054", () => {
  const result = compile("async fn later(x: int) -> int {\n  x\n}\n\nprint(later(1))\n");
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8992"],
  );
  assert.ok(result.diagnostics[0]?.cause.includes("async fn 'later'"));
  // The function is still emitted, as an ordinary Go func, so the rest of the module compiles.
  assert.ok(result.code.includes("func later(x any) any {"));
  assert.deepEqual(structuralIssues(result.code, "async"), []);
});

test("go backend: every diagnostic code has a complete record", () => {
  for (const [code, record] of Object.entries(GO_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(field.length > 0, `${code} must fill every field`);
    }
    assert.ok(!record.title.endsWith("."), `${code}: a title is not a sentence`);
    assert.ok(record.title.length <= 60, `${code}: a title is one short line`);
    assert.ok(record.cause.length <= 160, `${code}: a cause is one line`);
    assert.ok(record.fix.length <= 160, `${code}: a fix is one line`);
    assert.ok(record.cause.endsWith("."), `${code}: a cause is a sentence`);
    assert.ok(record.fix.endsWith("."), `${code}: a fix is a sentence`);
  }
});

// ---- 6. the defensive operator path --------------------------------------------------------

test("go backend: an operator with no Go mapping is reported", () => {
  const module = structuredClone(hirOf("fn f(a: int, b: int) -> int {\n  a + b\n}\n"));
  const binary = hirNodes(module).find((node) => node.kind === "binary");
  assert.ok(binary, "the fixture must hold a binary expression");
  (binary as unknown as { op: string }).op = "^";
  const result = emitGoModule(module);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8993"],
  );
  assert.ok(result.code.includes("return nil"));
});

// ---- 7. name spelling ----------------------------------------------------------------------

test("go backend: a Setu name that is a Go keyword is emitted with a trailing underscore", () => {
  const result = compile(
    "fn f(func: int) -> int {\n  let map = func\n  map\n}\n\nprint(f(3))\n",
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("func f(func_ any) any {"));
  assert.ok(result.code.includes("\tvar map_ any = func_"));
  assert.ok(result.code.includes("\treturn map_"));
  assert.deepEqual(structuralIssues(result.code, "keywords"), []);
});

test("go backend: a Setu name that the runtime shim uses is emitted with a trailing underscore", () => {
  const result = compile(
    "let setuThing = 1\nlet main = 2\nprint(setuThing + main)\n",
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("\tvar setuThing_ any = 1"));
  assert.ok(result.code.includes("\tvar main_ any = 2"));
  assert.ok(result.code.includes("\tsetuPrint(setuAdd(setuThing_, main_))"));
  assert.deepEqual(structuralIssues(result.code, "shim-names"), []);
});

// ---- 8. the runtime shim -------------------------------------------------------------------

test("go backend: the runtime shim provides the helpers the emitted code calls", () => {
  for (const helper of [
    "setuSome",
    "setuOk",
    "setuErr",
    "setuIsSome",
    "setuIsNone",
    "setuIsOk",
    "setuIsErr",
    "setuUnwrap",
    "setuUnwrapOr",
    "setuUnwrapOrElse",
    "setuUnwrapErr",
    "setuExpect",
    "setuAdd",
    "setuSub",
    "setuMul",
    "setuDiv",
    "setuMod",
    "setuNeg",
    "setuPos",
    "setuNot",
    "setuTruthy",
    "setuLt",
    "setuLe",
    "setuGt",
    "setuGe",
    "setuEq",
    "setuIndex",
    "setuIndexSet",
    "setuIter",
    "setuField",
    "setuFieldSet",
    "setuShow",
    "setuPrint",
    "setuUnsupported",
    "setuMethodCall",
    "setuFail",
  ]) {
    assert.ok(
      GO_RUNTIME_SOURCE.includes(`func ${helper}(`),
      `the runtime shim must define func ${helper}`,
    );
  }
  assert.ok(GO_RUNTIME_SOURCE.includes(`var ${RUNTIME_NONE} = setuTag{tag: "none"}`));
  assert.ok(GO_RUNTIME_SOURCE.includes(`type setuTag struct {`));
  // The runtime source is a run of lines with no trailing newline, and every helper the emitter
  // can name starts with the runtime prefix the name rule reserves.
  assert.equal(runtimeLines()[0], "// ---- Setu runtime shim (src/backend/go/runtime.ts) ----");
  assert.ok(!GO_RUNTIME_SOURCE.endsWith("\n"));
  assert.equal(RUNTIME_PREFIX, "setu");
  // The shim on its own, with the import block the emitter writes for it, is structurally sound.
  const prelude = [
    "// Generated by the Setu Go backend (WP-052). Do not edit.",
    "",
    "package main",
    "",
    "import (",
    ...RUNTIME_IMPORTS.map((path) => `\t"${path}"`),
    ")",
    "",
    GO_RUNTIME_SOURCE,
    "",
    "// ---- declarations ----",
    "",
    "func main() {",
    "}",
    "",
  ].join("\n");
  assert.deepEqual(structuralIssues(prelude, "runtime"), []);
});
