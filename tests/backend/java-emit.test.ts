/** WP-049 acceptance test — the Java backend for expressions and statements.
 *
 * The point of the package is that emitted Java *compiles and runs*: every runnable fixture is
 * compiled (lex -> parse -> cst-to-ast -> lowerAst -> emitJavaModule), written to a temporary
 * `SetuModule.java`, compiled with `javac` and executed with `java`, and the test asserts the
 * value it prints. The fixtures live in `tests/fixtures/java/`:
 *
 *   01-arithmetic.setu     let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, lambdas, an if expression, a pipe, strings
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-statements.setu     guard, a nested block, a for loop, indexing, throw/try/catch
 *   05-strings.setu        a raw string, a triple-quoted string, a byte literal (text only)
 *   06-unsupported.setu    what this package does not emit, one E89xx diagnostic each
 *
 * ## The JDK
 *
 * A JDK is not part of the compiler's toolchain, so the run is conditional: the test looks for
 * `javac` and `java` on `PATH` (and then under `JAVA_HOME`) and, when both are there, compiles
 * and runs every runnable fixture and asserts its standard output. When neither is found the
 * test still runs — it asserts the emitted text and a structural check of the compilation unit
 * instead, and the subtests that need a JVM are reported as skipped rather than passed.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: compile, check the emitted text, check the shape of the compilation
 *      unit, and — with a JDK — compile and run the emitted Java and assert what it prints;
 *   3. the string literals of 05, which are checked as text (their printed form is not part of
 *      this package's contract);
 *   4. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   5. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   6. the defensive E8983 path, which the current grammar cannot reach;
 *   7. name spelling: a Setu name that is a Java keyword is emitted with a trailing underscore;
 *   8. the runtime shim: the helpers the emitted code calls are all there.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitJavaModule,
  JAVA_BACKEND_DIAGNOSTIC_RECORDS,
  type JavaEmitResult,
} from "../../src/backend/java/emit.js";
import { JAVA_CLASS_NAME, JAVA_RUNTIME_SOURCE, RUNTIME_NAME } from "../../src/backend/java/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "java");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "06-unsupported.setu",
];

/** What each runnable fixture prints, one line per `print`, without the trailing newline. The
 *  values are the ones the JavaScript and Python backends print for the same fixture. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-arithmetic.setu": ["45", "negative", "zero", "positive"].join("\n"),
  "02-expressions.setu": ["5", "42", "big", "3", "9", "-2", "true", "setu forge", "6", "6"].join(
    "\n",
  ),
  "03-option-result.setu": ["5", "-1", "true", "2", "7", "true", "9", "true"].join("\n"),
  "04-statements.setu": ["a", "b", "c", "6", "-1", "hi!", "e", "boom"].join("\n"),
};

/** The text each fixture's emitted Java must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "static Object sum_to(Object n) {",
    "Object total = 0L;",
    "while (SetuRuntime.truthy(SetuRuntime.lt(i, n))) {",
    "total = SetuRuntime.add(total, i);",
    "i = SetuRuntime.add(i, 1L);",
    "if (SetuRuntime.truthy(SetuRuntime.lt(n, 0L))) {",
    // Setu `==` is structural equality, so it lowers to the runtime shim's `eq`.
    "} else if (SetuRuntime.truthy(SetuRuntime.eq(n, 0L))) {",
    'return "negative";',
  ],
  "02-expressions.setu": [
    "static Object add(Object a, Object b) {",
    "return SetuRuntime.add(a, b);",
    // `double` is a Java keyword, so the Setu name is emitted with a trailing underscore.
    "static Object double_(Object n) {",
    "Object inc = SetuRuntime.fn((Object... __setu_args) -> {",
    "Object x = __setu_args[0];",
    "Object big = SetuRuntime.choice(",
    'SetuRuntime.print(SetuRuntime.sub(SetuRuntime.add(1L, SetuRuntime.mul(2L, 3L)), 4L));',
    "SetuRuntime.print(SetuRuntime.mul(SetuRuntime.add(1L, 2L), 3L));",
    "SetuRuntime.print(SetuRuntime.add(SetuRuntime.neg(5L), 3L));",
    "SetuRuntime.print(!SetuRuntime.truthy(Boolean.FALSE));",
    'SetuRuntime.print(SetuRuntime.add("setu", " forge"));',
    "SetuRuntime.print(SetuRuntime.call(inc, 41L));",
  ],
  "03-option-result.setu": [
    "static Object safe_div(Object a, Object b) {",
    'return SetuRuntime.err("divide by zero");',
    "return SetuRuntime.ok(SetuRuntime.div(a, b));",
    "SetuRuntime.print(SetuRuntime.unwrapOr(safe_div(10L, 2L), 0L));",
    "SetuRuntime.print(SetuRuntime.isErr(safe_div(1L, 0L)));",
    "SetuRuntime.print(SetuRuntime.unwrap(safe_div(6L, 3L)));",
    "Object maybe = SetuRuntime.some(7L);",
    "Object nothing = SetuRuntime.NONE;",
  ],
  "04-statements.setu": [
    "if (!SetuRuntime.truthy(SetuRuntime.gt(n, 0L))) {",
    'for (Object ch : SetuRuntime.iterable("abc")) {',
    'Object inner = SetuRuntime.add(text, "!");',
    'SetuRuntime.print(SetuRuntime.index("setu", 1L));',
    "} catch (RuntimeException __setu_error) {",
    "Object err = SetuRuntime.caught(__setu_error);",
    'throw SetuRuntime.thrown("boom");',
  ],
  "05-strings.setu": [
    'Object raw = "a\\\\b";',
    'Object banner = "\\nline one\\nline two\\n";',
    "Object b = 97L;",
  ],
  "06-unsupported.setu": [
    '// import "std/io" is not mapped by the Java backend yet.',
    "// struct 'Point' is not emitted by the Java backend yet.",
    "// defer is not emitted by the Java backend yet.",
    "return SetuRuntime.add(a, 1L);",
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

/** Compile one source text to Java. */
function compile(source: string): JavaEmitResult {
  return emitJavaModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): JavaEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** Find an executable: on `PATH` first, then under `JAVA_HOME/bin`. `null` when it is absent. */
function findTool(name: string): string | null {
  try {
    const found = execFileSync("which", [name], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (found.length > 0) return found;
  } catch {
    // `which` is missing or the tool is not on PATH; try JAVA_HOME below.
  }
  const home = process.env["JAVA_HOME"];
  if (home !== undefined && home.length > 0) {
    const candidate = join(home, "bin", name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** The JDK the emitted Java is compiled and run with, or `null` when there is none. */
const JAVAC = findTool("javac");
const JAVA = findTool("java");
const JDK = JAVAC !== null && JAVA !== null ? { javac: JAVAC, java: JAVA } : null;

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-java-emit-"));

/** Write emitted Java to its own directory as `SetuModule.java` and return that directory. A
 *  Java file must be named after its public class, so the name is fixed by the emitter. */
function writeModule(name: string, code: string): string {
  const dir = join(TEMP, name.replace(/\.setu$/, ""));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${JAVA_CLASS_NAME}.java`), code, "utf8");
  return dir;
}

/** Compile one emitted module with javac and run it, returning its standard output. The JDK
 *  prints a "Picked up JAVA_TOOL_OPTIONS" line on stderr in some sandboxes, so stderr is only
 *  read when something fails. */
function compileAndRun(dir: string): string {
  assert.ok(JDK !== null, "a JDK is required to compile and run the emitted Java");
  try {
    execFileSync(JDK.javac, ["-d", dir, join(dir, `${JAVA_CLASS_NAME}.java`)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? String(error);
    assert.fail(`javac rejected the emitted Java:\n${stderr}`);
  }
  return execFileSync(JDK.java, ["-cp", dir, JAVA_CLASS_NAME], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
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

/** The structural check of an emitted compilation unit, which is what stands in for the JDK when
 *  there is none: one public class named `SetuModule`, a `main`, balanced braces, and no tab. */
function assertWellFormed(code: string, name: string): void {
  assert.ok(code.endsWith("}\n"), `${name}: the file must end with the class's closing brace`);
  assert.ok(!code.includes("\t"), `${name}: the emitted Java must not contain a tab`);
  const classes = code.match(/^public final class \w+ \{$/gm) ?? [];
  assert.equal(classes.length, 1, `${name}: exactly one public class`);
  assert.ok(code.includes(`public final class ${JAVA_CLASS_NAME} {`), `${name}: the module class`);
  assert.ok(
    code.includes("public static void main(String[] args) {"),
    `${name}: the module initialiser is the class's main`,
  );
  let depth = 0;
  for (const ch of code) {
    if (ch === "{") depth += 1;
    if (ch === "}") depth -= 1;
    assert.ok(depth >= 0, `${name}: the braces must never close more than they open`);
  }
  assert.equal(depth, 0, `${name}: the braces must balance`);
  // Every helper the emitted code reaches for must exist in the runtime shim.
  for (const helper of new Set(code.match(new RegExp(`${RUNTIME_NAME}\\.(\\w+)`, "g")) ?? [])) {
    const member = helper.slice(RUNTIME_NAME.length + 1);
    assert.ok(
      JAVA_RUNTIME_SOURCE.includes(member),
      `${name}: the runtime shim must define ${member}`,
    );
  }
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("java backend: the fixture inventory", () => {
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

test("java backend: expressions and statements", async (t) => {
  await t.test("the emitted Java contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Java must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted Java is one well-formed compilation unit", () => {
    for (const name of FIXTURE_NAMES) {
      assertWellFormed(emitFixture(name).code, name);
    }
  });

  await t.test(
    "the emitted Java compiles with javac and prints the expected output",
    { skip: JDK === null ? "no JDK on PATH (javac and java not found)" : false },
    () => {
      for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
        const result = emitFixture(name);
        assert.deepEqual(
          result.diagnostics,
          [],
          `${name} must compile with no diagnostic for the Java to run`,
        );
        const dir = writeModule(name, result.code);
        const output = compileAndRun(dir).replace(/\n$/, "");
        assert.equal(output, expected, `${name} must print its expected output`);
      }
    },
  );

  await t.test("a module with no top-level statements prints nothing", () => {
    const source = "fn answer() -> int {\n  42\n}\n";
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("static Object answer() {\n    return 42L;\n  }"));
    const dir = writeModule("no-init", result.code);
    assertWellFormed(result.code, "no-init");
    if (JDK !== null) assert.equal(compileAndRun(dir), "");
  });
});

// ---- 3. the string literals ----------------------------------------------------------------

test("java backend: string literals are emitted in the target's spelling", () => {
  const result = emitFixture("05-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  // A raw string loses its `r` prefix and its raw escapes are decoded.
  assert.ok(result.code.includes('Object raw = "a\\\\b";'));
  // A triple-quoted string becomes a Java string literal with its newlines escaped.
  assert.ok(result.code.includes('Object banner = "\\nline one\\nline two\\n";'));
  // A byte literal becomes its numeric value.
  assert.ok(result.code.includes("Object b = 97L;"));
});

// ---- 4. determinism and options ------------------------------------------------------------

test("java backend: the same module emits byte-identical text", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("java backend: the runtime option", () => {
  const source = "print(1)\n";
  const inlined = emitJavaModule(hirOf(source));
  assert.ok(inlined.code.includes(`final class ${RUNTIME_NAME} {`));
  assert.ok(inlined.code.includes("static Object print(Object... args) {"));
  const bare = emitJavaModule(hirOf(source), { runtime: "none" });
  assert.ok(!bare.code.includes(`final class ${RUNTIME_NAME} {`));
  assert.ok(!bare.code.includes("static Object print(Object... args) {"));
  assert.ok(bare.code.includes(`${RUNTIME_NAME}.print(1L);`));
  // The option changes only the prelude: the module class is the same either way.
  const tail = (code: string): string => code.slice(code.indexOf(`public final class`));
  assert.equal(tail(inlined.code), tail(bare.code));
});

// ---- 5. diagnostics ------------------------------------------------------------------------

test("java backend: constructs it does not emit are reported, never dropped silently", () => {
  const result = emitFixture("06-unsupported.setu");
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  // import, struct, named argument, defer, match, and a second catch clause.
  assert.deepEqual(codes, ["E8981", "E8982", "E8982", "E8984", "E8985", "E8986"]);
  for (const diagnostic of result.diagnostics) {
    assert.equal(diagnostic.severity, "error");
    assert.ok(diagnostic.title.length > 0);
    assert.ok(diagnostic.cause.length > 0);
    assert.ok(diagnostic.fix.length > 0);
    assert.ok(diagnostic.span.end > diagnostic.span.start);
  }
  // The supported part of the module is still emitted.
  assert.ok(result.code.includes("static Object unsupported(Object a) {"));
  assert.ok(result.code.includes("return SetuRuntime.add(a, 1L);"));
});

test("java backend: every diagnostic code has a complete record", () => {
  for (const [code, record] of Object.entries(JAVA_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(field.length > 0, `${code} must fill every field`);
    }
    assert.ok(!record.title.endsWith("."), `${code}: a title is not a sentence`);
  }
});

// ---- 6. the defensive operator path --------------------------------------------------------

test("java backend: an operator with no Java mapping is reported", () => {
  const module = structuredClone(hirOf("fn f(a: int, b: int) -> int {\n  a + b\n}\n"));
  const binary = hirNodes(module).find((node) => node.kind === "binary");
  assert.ok(binary, "the fixture must hold a binary expression");
  (binary as unknown as { op: string }).op = "^";
  const result = emitJavaModule(module);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8983"],
  );
  assert.ok(result.code.includes("return SetuRuntime.NONE;"));
});

// ---- 7. name spelling ----------------------------------------------------------------------

test("java backend: a Setu name that is a Java keyword is emitted with a trailing underscore", () => {
  const result = compile("fn class(new: int) -> int {\n  new + 1\n}\n\nprint(class(1))\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("static Object class_(Object new_) {"));
  assert.ok(result.code.includes("return SetuRuntime.add(new_, 1L);"));
  // The renaming is applied consistently, so the call site matches the declaration.
  assert.ok(result.code.includes("SetuRuntime.print(class_(1L));"));
  assertWellFormed(result.code, "keyword-names");
  if (JDK !== null) {
    assert.equal(compileAndRun(writeModule("keyword-names", result.code)), "2\n");
  }
});

// ---- 8. the runtime shim -------------------------------------------------------------------

test("java backend: the runtime shim provides the helpers the emitted code calls", () => {
  for (const helper of [
    "NONE",
    "some",
    "ok",
    "err",
    "isSome",
    "isNone",
    "isOk",
    "isErr",
    "unwrap",
    "unwrapOr",
    "unwrapOrElse",
    "unwrapErr",
    "expect",
    "eq",
    "truthy",
    "add",
    "sub",
    "mul",
    "div",
    "mod",
    "neg",
    "lt",
    "le",
    "gt",
    "ge",
    "index",
    "indexSet",
    "member",
    "setMember",
    "iterable",
    "choice",
    "discard",
    "thrown",
    "caught",
    "print",
    "show",
  ]) {
    assert.ok(
      JAVA_RUNTIME_SOURCE.includes(helper),
      `the runtime shim must define ${helper}`,
    );
  }
  // The shim is a class of its own, beside the module class in the same file.
  assert.ok(JAVA_RUNTIME_SOURCE.startsWith("@SuppressWarnings"));
  assert.ok(JAVA_RUNTIME_SOURCE.includes(`final class ${RUNTIME_NAME} {`));
  assert.ok(JAVA_RUNTIME_SOURCE.endsWith("}"));
});
