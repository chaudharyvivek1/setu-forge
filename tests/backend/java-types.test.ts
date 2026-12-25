/** WP-050 acceptance test — the Java backend for records, sealed types and switch.
 *
 * The point of the package is that the Java-native shapes the plan names come out of the emitter
 * and that they *compile and run*: every runnable fixture is compiled
 * (lex -> parse -> cst-to-ast -> lowerAst -> emitJavaModule(hir, { types: "native" })), written to
 * a temporary `SetuModule.java`, compiled with `javac` and executed with `java`, and the test
 * asserts the value it prints. The fixtures live in `tests/fixtures/java-types/`:
 *
 *   01-records.setu          a struct -> a Java `record`, construction, a member read, equality
 *   02-sealed-switch.setu    an enum -> a `sealed interface` with a record per variant, and a
 *                            `match` over it -> a Java `switch` expression; `tag` and `payload`
 *   03-match-patterns.setu   the arm shapes: a literal, a guard, a wildcard, a name that binds the
 *                            whole subject, and a struct pattern
 *   04-unsupported.setu      what the native mode still cannot emit, one E89xx diagnostic each
 *
 * ## The JDK
 *
 * A JDK is not part of the compiler's toolchain, so the run is conditional: the test looks for
 * `javac` and `java` on `PATH` (and then under `JAVA_HOME`) and, when both are there, compiles and
 * runs every runnable fixture and asserts its standard output. When neither is found the test
 * still runs — it asserts the emitted text and a structural check of the compilation unit instead,
 * and the subtests that need a JVM are reported as skipped rather than passed. The `switch`
 * expression, the sealed hierarchy and the record patterns need Java 21, so a JDK older than 21
 * is treated as no JDK for the run subtest.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text, the shape of the compilation unit, and — with a JDK
 *      21 — compile and run the emitted Java and assert what it prints;
 *   3. determinism, and the `types` option: the default is still WP-049's erased shape;
 *   4. diagnostics: every construct the native mode leaves out is reported, never dropped;
 *   5. the diagnostic records of E8981-E8987.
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
  type JavaEmitOptions,
  type JavaEmitResult,
} from "../../src/backend/java/emit.js";
import { JAVA_CLASS_NAME, JAVA_RUNTIME_SOURCE, RUNTIME_NAME } from "../../src/backend/java/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "java-types");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-records.setu",
  "02-sealed-switch.setu",
  "03-match-patterns.setu",
  "04-unsupported.setu",
];

/** The option this package's tests emit with: the Java-native shapes. */
const NATIVE: JavaEmitOptions = { types: "native" };

/** What each runnable fixture prints, one line per `print`, without the trailing newline. The
 *  values are the ones the JavaScript backend prints for the same fixture. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-records.setu": [
    "Point { x: 1, y: 2 }",
    "1",
    "2",
    "true",
    "false",
    "Point { x: 2, y: 4 }",
  ].join("\n"),
  "02-sealed-switch.setu": [
    "Circle(2.5)",
    "circle",
    "rect",
    "empty",
    "Circle",
    "4",
    "true",
    "true",
  ].join("\n"),
  "03-match-patterns.setu": [
    "zero",
    "one",
    "small",
    "big",
    "red",
    "Green",
    "y-axis",
    "x-axis",
    "off-axis",
  ].join("\n"),
};

/** The text each fixture's emitted Java must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-records.setu": [
    // A struct is a Java record, its components the fields in declaration order.
    "record Point(Object x, Object y) {",
    "// struct Point -> record Point (above).",
    "Object origin = new Point(0L, 0L);",
    "Object a = new Point(1L, 2L);",
    // A member read stays a runtime call; the shim reads the record's accessor.
    'SetuRuntime.print(SetuRuntime.member(a, "x"));',
    // `==` is structural equality, and a record's equals compares its components.
    "SetuRuntime.print(SetuRuntime.eq(a, b));",
    "SetuRuntime.print(new Point(SetuRuntime.add(SetuRuntime.member(a, \"x\"), SetuRuntime.member(b, \"x\")), SetuRuntime.add(SetuRuntime.member(a, \"y\"), SetuRuntime.member(b, \"y\"))));",
  ],
  "02-sealed-switch.setu": [
    // An enum is a sealed interface permitting one nested record per variant.
    "sealed interface Shape permits Shape.Circle, Shape.Rect, Shape.Empty {",
    "record Circle(Object v0) implements Shape {",
    "record Rect(Object v0, Object v1) implements Shape {",
    "record Empty() implements Shape {",
    "// enum Shape -> sealed interface Shape (above).",
    // A variant construction is the record's canonical constructor.
    "Object circle = new Shape.Circle(2.5);",
    "SetuRuntime.print(describe(new Shape.Rect(2.0, 3.0)));",
    "SetuRuntime.print(describe(new Shape.Empty()));",
    // A match is a switch expression over pattern labels, with a default that throws.
    "return switch (s) {",
    'case Shape.Circle __setu_m0 -> "circle";',
    'case Shape.Rect __setu_m1 -> "rect";',
    'case Shape.Empty __setu_m2 -> "empty";',
    "default -> SetuRuntime.noMatch();",
    // `tag` and `payload` are the members every Setu enum value has.
    'SetuRuntime.print(SetuRuntime.member(circle, "tag"));',
  ],
  "03-match-patterns.setu": [
    "record Point(Object x, Object y) {",
    "sealed interface Color permits Color.Red, Color.Green {",
    "record Red() implements Color {",
    // A literal arm is a guarded pattern over every value, compared with the runtime's `eq`.
    "case Object __setu_lit0 when SetuRuntime.eq(__setu_lit0, 0L) -> \"zero\";",
    "case Object __setu_lit1 when SetuRuntime.eq(__setu_lit1, 1L) -> \"one\";",
    // A guarded wildcard.
    "case Object __setu_m2 when SetuRuntime.gt(n, 10L) -> \"big\";",
    'default -> "small";',
    // A name binds the whole subject; an enum pattern is a type pattern on the variant record.
    'case Color.Red __setu_m3 -> "red";',
    'case Object other -> SetuRuntime.member(other, "tag");',
    // A struct pattern is a record pattern, and its guard is Java's `when`.
    'case Point(Object x, Object y) when SetuRuntime.eq(x, 0L) -> "y-axis";',
    'case Point(Object x, Object y) when SetuRuntime.eq(y, 0L) -> "x-axis";',
    'case Point(Object a, Object b) -> "off-axis";',
  ],
  "04-unsupported.setu": [
    "record Point(Object x, Object y) {",
    "sealed interface Shape permits Shape.Circle, Shape.Rect {",
    // The diagnostics are reported and the declarations around them are still emitted.
    "return new Point(1L);",
    "return new Shape.Circle();",
    "// trait 'Named' is not emitted by the Java backend yet.",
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

/** Compile one source text to Java, with the native types option by default. */
function compile(source: string, options: JavaEmitOptions = NATIVE): JavaEmitResult {
  return emitJavaModule(hirOf(source), options);
}

/** Compile one fixture by name. */
function emitFixture(name: string, options: JavaEmitOptions = NATIVE): JavaEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"), options);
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

/** The major version of a `javac` (`javac 21.0.5` is 21), or `0` when it cannot be read. */
function javacMajor(javac: string): number {
  try {
    const printed = execFileSync(javac, ["-version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const match = /javac\s+(\d+)/.exec(printed);
    return match === null || match[1] === undefined ? 0 : Number.parseInt(match[1], 10);
  } catch (error) {
    const printed = (error as { stderr?: string; stdout?: string }).stderr ??
      (error as { stdout?: string }).stdout ?? "";
    const match = /javac\s+(\d+)/.exec(printed);
    return match === null || match[1] === undefined ? 0 : Number.parseInt(match[1], 10);
  }
}

const JAVAC = findTool("javac");
const JAVA = findTool("java");

/** The JDK the emitted Java is compiled and run with, or `null` when there is none that can
 *  compile the Java 21 shapes this package emits (a switch expression over patterns, a sealed
 *  hierarchy, a record pattern). */
const JDK =
  JAVAC !== null && JAVA !== null && javacMajor(JAVAC) >= 21 ? { javac: JAVAC, java: JAVA } : null;

/** Why the run subtest is skipped, or `false` when it runs. */
const SKIP: string | false =
  JDK !== null
    ? false
    : JAVAC === null || JAVA === null
      ? "no JDK on PATH (javac and java not found)"
      : `javac is older than 21 (${JAVAC})`;

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-java-types-"));

/** Write emitted Java to its own directory as `SetuModule.java` and return that directory. A
 *  Java file must be named after its public class, so the name is fixed by the emitter. */
function writeModule(name: string, code: string): string {
  const dir = join(TEMP, name.replace(/\.setu$/, ""));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${JAVA_CLASS_NAME}.java`), code, "utf8");
  return dir;
}

/** Compile one emitted module with javac and run it, returning its standard output. */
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

/** The structural check of an emitted compilation unit, which is what stands in for the JDK when
 *  there is none: one public class named `SetuModule`, a `main`, balanced braces, no tab, and
 *  every runtime helper the emitted code reaches for present in the shim. */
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
  for (const helper of new Set(code.match(new RegExp(`${RUNTIME_NAME}\\.(\\w+)`, "g")) ?? [])) {
    const member = helper.slice(RUNTIME_NAME.length + 1);
    assert.ok(
      JAVA_RUNTIME_SOURCE.includes(member),
      `${name}: the runtime shim must define ${member}`,
    );
  }
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("java backend: the WP-050 fixture inventory", () => {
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

test("java backend: records, sealed types and switch", async (t) => {
  await t.test("a struct, an enum and a match emit a record, a sealed interface and a switch", () => {
    const records = emitFixture("01-records.setu");
    assert.deepEqual(records.diagnostics, []);
    assert.match(records.code, /^record Point\(Object x, Object y\) \{$/m);
    // The type declarations sit above the module class, in the same compilation unit.
    assert.ok(records.code.indexOf("record Point(") < records.code.indexOf("public final class"));

    const sealed = emitFixture("02-sealed-switch.setu");
    assert.deepEqual(sealed.diagnostics, []);
    assert.match(sealed.code, /^sealed interface Shape permits Shape\.Circle, Shape\.Rect, Shape\.Empty \{$/m);
    assert.match(sealed.code, /^ {2}record Circle\(Object v0\) implements Shape \{$/m);
    assert.match(sealed.code, /^ {2}record Empty\(\) implements Shape \{$/m);
    assert.ok(sealed.code.includes("switch (s) {"), "a match is a switch expression");

    const patterns = emitFixture("03-match-patterns.setu");
    assert.deepEqual(patterns.diagnostics, []);
    assert.ok(patterns.code.includes("switch (n) {"));
    assert.ok(patterns.code.includes("when SetuRuntime.eq(__setu_lit0, 0L)"));
    assert.ok(patterns.code.includes("case Point(Object x, Object y) when"));
  });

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

  await t.test("the emitted Java compiles with javac and prints the expected output", { skip: SKIP }, () => {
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
  });

  await t.test("a match with no catch-all arm throws when no arm matches", { skip: SKIP }, () => {
    // The switch expression needs a default, and `noMatch` is it: a fall-through is a run-time
    // error naming the match, never a silently wrong value.
    const source = [
      "struct Point {",
      "  x: int,",
      "  y: int",
      "}",
      "",
      "fn sum(p: Point) -> int {",
      "  match p {",
      "    Point { x, y } if x > 0 => x",
      "  }",
      "}",
      "",
      "print(sum(Point(2, 3)))",
      "print(sum(Point(-1, 3)))",
      "",
    ].join("\n");
    const result = compile(source);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("default -> SetuRuntime.noMatch();"));
    const dir = writeModule("no-match", result.code);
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
    // The first call prints 2; the second throws, so the run exits non-zero with the value
    // already on standard output.
    let printed = "";
    let failed = "";
    try {
      printed = execFileSync(JDK.java, ["-cp", dir, JAVA_CLASS_NAME], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      const failedRun = error as { stdout?: string; stderr?: string };
      printed = failedRun.stdout ?? "";
      failed = failedRun.stderr ?? "";
    }
    assert.equal(printed.replace(/\n$/, ""), "2", "the first match prints its value");
    assert.ok(
      failed.includes("match: no arm matched"),
      `the failure must name the match, got ${failed}`,
    );
  });
});

// ---- 3. determinism and the types option ---------------------------------------------------

test("java backend: the same module emits byte-identical text in the native mode", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("java backend: the default is the erased shape of WP-049", () => {
  // No `types` option: the WP-049 contract — a struct and an enum are E8981, a match is E8982.
  const records = emitFixture("01-records.setu", {});
  assert.deepEqual(
    records.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8981"],
  );
  assert.ok(!records.code.includes("record Point("));
  assert.ok(records.code.includes("// struct 'Point' is not emitted by the Java backend yet."));

  const sealed = emitFixture("02-sealed-switch.setu", {});
  assert.deepEqual(
    sealed.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8981", "E8982"],
  );
  assert.ok(!sealed.code.includes("sealed interface Shape"));
  assert.ok(sealed.code.includes("return SetuRuntime.NONE;"));

  // Asking for `types: "erased"` explicitly gives the same text as leaving it out.
  const explicit = emitFixture("02-sealed-switch.setu", { types: "erased" });
  assert.equal(explicit.code, sealed.code);
  assert.deepEqual(explicit.diagnostics, sealed.diagnostics);
});

test("java backend: the runtime option still applies in the native mode", () => {
  const inlined = emitFixture("01-records.setu", NATIVE);
  assert.ok(inlined.code.includes(`final class ${RUNTIME_NAME} {`));
  const bare = emitFixture("01-records.setu", { types: "native", runtime: "none" });
  assert.ok(!bare.code.includes(`final class ${RUNTIME_NAME} {`));
  // The option changes only the prelude: the type declarations and the module class are the same.
  const tail = (code: string): string => code.slice(code.indexOf("// ---- types"));
  assert.equal(tail(inlined.code), tail(bare.code));
});

// ---- 4. diagnostics ------------------------------------------------------------------------

test("java backend: what the native mode cannot emit is reported, never dropped silently", () => {
  const result = emitFixture("04-unsupported.setu");
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  // E8987 for the short struct construction and the short variant construction, E8982 for the
  // arm after a catch-all, the literal inside a record pattern, the unknown field and the enum
  // pattern of an undeclared enum, and E8981 for the trait.
  assert.deepEqual(codes, [
    "E8981",
    "E8982",
    "E8982",
    "E8982",
    "E8982",
    "E8987",
    "E8987",
  ]);
  for (const diagnostic of result.diagnostics) {
    assert.equal(diagnostic.severity, "error");
    assert.ok(diagnostic.title.length > 0);
    assert.ok(diagnostic.cause.length > 0);
    assert.ok(diagnostic.fix.length > 0);
    assert.ok(diagnostic.span.end > diagnostic.span.start);
  }
  const causes = result.diagnostics.map((diagnostic) => diagnostic.cause).join("\n");
  assert.ok(causes.includes("struct 'Point' takes 2 argument(s), got 1"));
  assert.ok(causes.includes("enum variant 'Shape.Circle' takes 1 argument(s), got 0"));
  assert.ok(causes.includes("match arm after a catch-all arm"));
  assert.ok(causes.includes("pattern 'literalPat' inside a record pattern"));
  assert.ok(causes.includes("field 'z' of struct pattern 'Point'"));
  assert.ok(causes.includes("enum pattern 'Ghost.Boo' whose enum is not declared in this module"));
  assert.ok(causes.includes("trait 'Named'"));
  // The declarations around the reported constructs are still emitted.
  assert.ok(result.code.includes("record Point(Object x, Object y) {"));
  assert.ok(result.code.includes("sealed interface Shape permits Shape.Circle, Shape.Rect {"));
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
  // E8987 is the code this package adds; the WP-049 codes are all still there.
  for (const code of ["E8981", "E8982", "E8983", "E8984", "E8985", "E8986", "E8987"]) {
    assert.ok(code in JAVA_BACKEND_DIAGNOSTIC_RECORDS, `${code} must have a record`);
  }
});
