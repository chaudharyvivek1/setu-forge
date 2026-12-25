/** WP-051 acceptance test — the Java backend's virtual-thread mapping.
 *
 * The point of the package is that a Setu concurrency construct comes out of the emitter as a
 * Java virtual thread and that the emitted Java *compiles and runs*: every runnable fixture is
 * compiled (lex -> parse -> cst-to-ast -> lowerAst -> emitJavaModule), written to a temporary
 * `SetuModule.java`, compiled with `javac` and executed with `java`, and the test asserts what it
 * prints. The fixtures live in `tests/fixtures/java-threads/`:
 *
 *   01-async-task.setu     an async fn started on a virtual thread; calling it returns the handle
 *   02-nested-async.setu   an async fn whose body calls another async fn
 *   03-await-driver.setu   two async fns for the Java driver that awaits them (see below)
 *   04-unsupported.setu    a task inside an agent (E8981), and an async fn beside it
 *
 * ## What the HIR can carry
 *
 * The HIR of this commit (`src/hir/hir.ts`) has no `spawn` node, no `await` node, no channel and
 * no task group. Its one concurrency signal is `HirFunction.async` — the keyword of `async fn` —
 * and that is the construct the emitter maps: the body becomes the body of the lambda that
 * `SetuRuntime.spawn` starts with `Thread.ofVirtual().start(...)`, and the method returns the
 * task handle. `await` is `SetuRuntime.await(handle)`, the join of that thread
 * (`CompletableFuture.get()`), exposed as the emitter-level function `javaAwait` of
 * `src/backend/java/concurrency.ts`; the mapping for `spawn`, `await`, a channel and a task group
 * is the data table `JAVA_CONCURRENCY_MAPPING` in the same module.
 *
 * Because Setu source cannot spell `await` yet, the await half of the mapping is exercised the
 * way a caller reaches it today — from Java: the driver below is compiled beside the emitted
 * `SetuModule.java` and awaits the task handles the emitted methods return. It also spawns a
 * body of its own to assert the body really runs on a virtual thread, and it checks that a body
 * which threw rethrows its Setu error at the await.
 *
 * ## The JDK
 *
 * A JDK is not part of the compiler's toolchain, so the run is conditional: the test looks for
 * `javac` and `java` on `PATH` (and then under `JAVA_HOME`) and, when both are there and are at
 * least Java 21 (`Thread.ofVirtual` is Java 21), compiles and runs every runnable fixture and
 * asserts its standard output. When neither is found the test still runs — it asserts the emitted
 * text and a structural check of the compilation unit instead, and the subtests that need a JVM
 * are reported as skipped rather than passed.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text, the shape of the compilation unit, and — with a
 *      JDK 21 — compile and run the emitted Java, including the await driver;
 *   3. determinism, the `threads` option, and the promise that a module with no async function
 *      emits the text it emitted before this work package;
 *   4. the mapping table and the emitter-level functions;
 *   5. diagnostics: an agent's task is reported, never dropped silently.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  JAVA_CONCURRENCY_MAPPING,
  javaAwait,
  javaSpawnClose,
  javaSpawnOpen,
  javaTaskType,
  AWAIT_HELPER,
  SPAWN_HELPER,
  VIRTUAL_THREAD_START,
} from "../../src/backend/java/concurrency.js";
import { emitJavaModule, type JavaEmitOptions, type JavaEmitResult } from "../../src/backend/java/emit.js";
import {
  JAVA_CLASS_NAME,
  JAVA_CONCURRENCY_SOURCE,
  JAVA_RUNTIME_SOURCE,
  RUNTIME_NAME,
  runtimeLines,
} from "../../src/backend/java/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "java-threads");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-async-task.setu",
  "02-nested-async.setu",
  "03-await-driver.setu",
  "04-unsupported.setu",
];

/** The fixtures that emit with no diagnostic, and so are the ones the JDK run walks. `04` is the
 *  one that is reported (E8981, an agent), so it is asserted as text and diagnostics only. */
const RUNNABLE_NAMES = ["01-async-task.setu", "02-nested-async.setu", "03-await-driver.setu"];

/** What each runnable fixture prints, one line per `print`, without the trailing newline. A task
 *  handle prints as `<task>`: awaiting is the only way to read it, and Setu source cannot await
 *  yet. `03` prints nothing — its declarations are awaited by the Java driver. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-async-task.setu": ["<task>", "8"].join("\n"),
  "02-nested-async.setu": "<task>",
  "03-await-driver.setu": "",
};

/** The text each fixture's emitted Java must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-async-task.setu": [
    // An async fn is a static method whose body is the body of the lambda the shim starts on a
    // virtual thread; the method returns the task handle.
    "static Object total(Object n) {",
    "return SetuRuntime.spawn(() -> {",
    "Object i = 0L;",
    "return sum;",
    "});",
    // The sync function beside it is an ordinary static method, and both are called directly.
    "static Object double_(Object x) {",
    "return SetuRuntime.mul(x, 2L);",
    "SetuRuntime.print(total(10L));",
    // The shim the emitted async body reaches for: the start on a virtual thread, and the
    // imports its members need.
    "import java.util.concurrent.CompletableFuture;",
    "import java.util.concurrent.ExecutionException;",
    "static Object spawn(Supplier<Object> body) {",
    "Thread.ofVirtual().start(() -> {",
    "CompletableFuture<Object> future = new CompletableFuture<Object>();",
  ],
  "02-nested-async.setu": [
    // An async fn that calls another async fn: the outer body starts the inner one.
    "static Object inner(Object n) {",
    "return SetuRuntime.add(n, 1L);",
    "static Object outer(Object n) {",
    "Object handle = inner(n);",
    "return handle;",
    // The await half of the shim is there for a caller that can await a handle.
    "static Object await(Object handle) {",
    "return ((Task) handle).future.get();",
  ],
  "03-await-driver.setu": [
    "static Object fib(Object n) {",
    "Object next = SetuRuntime.add(a, b);",
    "static Object boom(Object n) {",
    'throw SetuRuntime.thrown("boom");',
  ],
  "04-unsupported.setu": [
    // The agent — and the task inside it — is reported, and the async fn beside it is emitted.
    "// agent 'Worker' is not emitted by the Java backend yet.",
    "static Object ping(Object n) {",
    "return SetuRuntime.spawn(() -> {",
    "return n;",
  ],
};

/** The Java driver the await subtest compiles beside the emitted `SetuModule.java` of fixture
 *  03. It is a Java file, not a Setu one, because Setu source cannot spell `await` yet: it
 *  awaits the handles the emitted methods return through the same `SetuRuntime.await` the
 *  emitter maps `await` to. It also spawns a body of its own, to assert the body of a task runs
 *  on a virtual thread. */
const DRIVER_SOURCE = [
  "public final class ThreadDriver {",
  "  private ThreadDriver() {",
  "  }",
  "",
  "  public static void main(String[] args) {",
  "    // await returns the value the task body computed.",
  "    System.out.println(SetuRuntime.await(SetuModule.fib(10L)));",
  "    // a body that threw rethrows its Setu error at the await.",
  "    try {",
  "      SetuRuntime.await(SetuModule.boom(1L));",
  "    } catch (RuntimeException error) {",
  "      System.out.println(error.getMessage());",
  "    }",
  "    // the body of a task runs on a virtual thread.",
  "    Object virtual = SetuRuntime.spawn(() -> {",
  "      return Boolean.valueOf(Thread.currentThread().isVirtual());",
  "    });",
  "    System.out.println(SetuRuntime.await(virtual));",
  "    // awaiting something that is not a task is a Setu error, not a null pointer.",
  "    try {",
  '      SetuRuntime.await("not a task");',
  "    } catch (RuntimeException error) {",
  "      System.out.println(error.getMessage());",
  "    }",
  "  }",
  "}",
  "",
].join("\n");

/** What the driver prints for fixture 03. */
const DRIVER_OUTPUT = ["55", "boom", "true", "await: not a task: not a task"].join("\n");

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
function compile(source: string, options: JavaEmitOptions = {}): JavaEmitResult {
  return emitJavaModule(hirOf(source), options);
}

/** Compile one fixture by name. */
function emitFixture(name: string, options: JavaEmitOptions = {}): JavaEmitResult {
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
 *  compile the virtual-thread mapping (`Thread.ofVirtual()` is Java 21). */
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
const TEMP = mkdtempSync(join(tmpdir(), "setu-java-threads-"));

/** Write emitted Java to its own directory as `SetuModule.java` and return that directory. A
 *  Java file must be named after its public class, so the name is fixed by the emitter. */
function writeModule(name: string, code: string): string {
  const dir = join(TEMP, name.replace(/\.setu$/, ""));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${JAVA_CLASS_NAME}.java`), code, "utf8");
  return dir;
}

/** Compile the Java files of one directory with javac; the first failure is a test failure. */
function compileDir(dir: string, files: readonly string[]): void {
  assert.ok(JDK !== null, "a JDK is required to compile and run the emitted Java");
  try {
    execFileSync(JDK.javac, ["-d", dir, ...files.map((file) => join(dir, file))], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? String(error);
    assert.fail(`javac rejected the emitted Java:\n${stderr}`);
  }
}

/** Compile one emitted module with javac and run it, returning its standard output. */
function compileAndRun(dir: string): string {
  compileDir(dir, [`${JAVA_CLASS_NAME}.java`]);
  assert.ok(JDK !== null, "a JDK is required to compile and run the emitted Java");
  return execFileSync(JDK.java, ["-cp", dir, JAVA_CLASS_NAME], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** The structural check of an emitted compilation unit, which is what stands in for the JDK when
 *  there is none: one public class named `SetuModule`, a `main`, balanced braces, no tab, and
 *  every runtime helper the emitted code reaches for present in the shim the module was emitted
 *  with. */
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
  const shim = runtimeLines({ concurrency: true }).join("\n");
  for (const helper of new Set(code.match(new RegExp(`${RUNTIME_NAME}\\.(\\w+)`, "g")) ?? [])) {
    const member = helper.slice(RUNTIME_NAME.length + 1);
    assert.ok(shim.includes(member), `${name}: the runtime shim must define ${member}`);
  }
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("java backend: the WP-051 fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
  }
  for (const name of RUNNABLE_NAMES) {
    assert.ok(name in EXPECTED_OUTPUT, `${name} must have expected output`);
  }
  for (const name of Object.keys(EXPECTED_OUTPUT)) {
    assert.ok(RUNNABLE_NAMES.includes(name), `${name} must be one of the runnable fixtures`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("java backend: virtual threads mapping", async (t) => {
  await t.test("an async fn is started on a Java virtual thread", () => {
    const result = emitFixture("01-async-task.setu");
    assert.deepEqual(result.diagnostics, []);
    // The method's body is the body of the lambda the runtime shim starts on a virtual thread,
    // and the method returns that handle at once.
    assert.match(result.code, /^ {2}static Object total\(Object n\) \{$/m);
    assert.ok(result.code.includes("    return SetuRuntime.spawn(() -> {"));
    assert.ok(result.code.includes("    });\n  }"));
    // The shim starts the body with Thread.ofVirtual().start, and the emitted file imports the
    // concurrent types that member needs.
    assert.ok(result.code.includes(VIRTUAL_THREAD_START), "the emitted Java starts a virtual thread");
    assert.ok(result.code.includes("Thread.ofVirtual().start(() -> {"));
    assert.ok(result.code.includes("import java.util.concurrent.CompletableFuture;"));
    assert.ok(result.code.includes("import java.util.concurrent.ExecutionException;"));
    // A sync function is still a plain static method, and both calls are direct.
    assert.ok(result.code.includes("  static Object double_(Object x) {\n    return SetuRuntime.mul(x, 2L);\n  }"));
    assert.ok(result.code.includes("SetuRuntime.print(total(10L));"));
    // The virtual-thread members sit inside the runtime class, before its closing brace.
    const shimStart = result.code.indexOf("// ---- Setu runtime shim");
    const classStart = result.code.indexOf("public final class");
    assert.ok(shimStart > 0 && shimStart < classStart, "the shim sits above the module class");
    assert.ok(result.code.indexOf("static Object spawn(") < classStart);
    assert.ok(result.code.indexOf("static Object await(") < classStart);
    assert.ok(result.code.indexOf("static final class Task {") < classStart);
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
    // An async fn that calls another async fn emits two spawns, one inside the other's body.
    const nested = emitFixture("02-nested-async.setu");
    const spawns = nested.code.match(/return SetuRuntime\.spawn\(\(\) -> \{/g) ?? [];
    assert.equal(spawns.length, 2, "both async fns are started on a virtual thread");
  });

  await t.test("the emitted Java is one well-formed compilation unit", () => {
    for (const name of FIXTURE_NAMES) {
      assertWellFormed(emitFixture(name).code, name);
    }
  });

  await t.test(
    "the emitted Java compiles with javac and prints the expected output",
    { skip: SKIP },
    () => {
      for (const name of RUNNABLE_NAMES) {
        const expected = EXPECTED_OUTPUT[name];
        assert.ok(expected !== undefined, `${name} must have expected output`);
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

  await t.test(
    "a task handle is awaited with SetuRuntime.await, and a failed body rethrows",
    { skip: SKIP },
    () => {
      // Setu source cannot spell `await` yet, so the await half of the mapping is reached the
      // way a caller reaches it today: from Java, against the emitted module.
      const result = emitFixture("03-await-driver.setu");
      assert.deepEqual(result.diagnostics, []);
      const dir = writeModule("03-await-driver", result.code);
      writeFileSync(join(dir, "ThreadDriver.java"), DRIVER_SOURCE, "utf8");
      compileDir(dir, [`${JAVA_CLASS_NAME}.java`, "ThreadDriver.java"]);
      assert.ok(JDK !== null, "a JDK is required to compile and run the emitted Java");
      const output = execFileSync(JDK.java, ["-cp", dir, "ThreadDriver"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      assert.equal(output.replace(/\n$/, ""), DRIVER_OUTPUT);
    },
  );

  await t.test(
    "a task handle prints as <task> and a sync fn beside it still runs",
    { skip: SKIP },
    () => {
      // The value of an async fn is the handle, so a module that prints it prints `<task>`; the
      // sync fn in the same module prints its own value.
      const result = emitFixture("01-async-task.setu");
      const output = compileAndRun(writeModule("01-again", result.code)).replace(/\n$/, "");
      assert.equal(output, EXPECTED_OUTPUT["01-async-task.setu"]);
    },
  );
});

// ---- 3. determinism, the option, and the modules that do not change -----------------------

test("java backend: the same module emits byte-identical text", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("java backend: the threads option", () => {
  const source = readFileSync(join(FIXTURES, "01-async-task.setu"), "utf8");
  // The default is the virtual-thread mapping of WP-051.
  const virtual = compile(source);
  assert.ok(virtual.code.includes("Thread.ofVirtual().start"));

  // `threads: "erased"` is the WP-049 shape: an async fn as a plain static method, no shim
  // members for tasks, no concurrent imports.
  const erased = compile(source, { threads: "erased" });
  assert.equal(erased.code, compile(source, { threads: "erased" }).code);
  assert.ok(!erased.code.includes("Thread.ofVirtual"));
  assert.ok(!erased.code.includes(`${RUNTIME_NAME}.spawn`));
  assert.ok(!erased.code.includes("CompletableFuture"));
  assert.ok(!erased.code.includes("ExecutionException"));
  assert.ok(
    erased.code.includes("  static Object total(Object n) {\n    Object i = 0L;"),
    "an erased async fn is a plain static method, its body at the method's own indentation",
  );
  assert.deepEqual(erased.diagnostics, virtual.diagnostics);
  // Asking for `threads: "virtual"` explicitly gives the same text as leaving it out.
  assert.equal(compile(source, { threads: "virtual" }).code, virtual.code);
});

test("java backend: a module with no async fn emits the text it emitted before", () => {
  // The virtual-thread shim members need Java 21, so a module without an async fn must not
  // carry them: the shim is the WP-049/WP-050 text, the imports are the four the backend
  // always wrote, and no `Thread.ofVirtual` appears anywhere in the file.
  const result = compile("fn add(a: int, b: int) -> int {\n  return a + b\n}\n\nprint(add(1, 2))\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(!result.code.includes("Thread.ofVirtual"));
  assert.ok(!result.code.includes("CompletableFuture"));
  assert.ok(!result.code.includes("static Object spawn("));
  assert.ok(!result.code.includes("static Object await("));
  assert.ok(!result.code.includes("static final class Task"));
  const imports = result.code.split("\n").filter((line) => line.startsWith("import "));
  assert.deepEqual(imports, [
    "import java.util.ArrayList;",
    "import java.util.List;",
    "import java.util.Map;",
    "import java.util.function.Supplier;",
  ]);
  // The runtime shim is exactly the base shim: the concurrency section is spliced in only when
  // the module declares an async function.
  assert.ok(result.code.includes(JAVA_RUNTIME_SOURCE));
  assert.ok(!result.code.includes(JAVA_CONCURRENCY_SOURCE));
  // The option does not change it either: with no async fn there is nothing to map.
  assert.equal(compile("print(1)\n", { threads: "erased" }).code, compile("print(1)\n").code);
});

test("java backend: the runtime option still applies to the virtual-thread members", () => {
  const source = readFileSync(join(FIXTURES, "01-async-task.setu"), "utf8");
  const inlined = compile(source);
  assert.ok(inlined.code.includes(`final class ${RUNTIME_NAME} {`));
  const bare = compile(source, { runtime: "none" });
  assert.ok(!bare.code.includes(`final class ${RUNTIME_NAME} {`));
  assert.ok(!bare.code.includes("Thread.ofVirtual"));
  // The emitted method still asks the runtime to start the task: the caller supplies the shim.
  assert.ok(bare.code.includes("return SetuRuntime.spawn(() -> {"));
  // The option changes only the prelude: the module class is the same either way.
  const tail = (code: string): string => code.slice(code.indexOf("public final class"));
  assert.equal(tail(inlined.code), tail(bare.code));
});

// ---- 4. the mapping table and the emitter-level functions ---------------------------------

test("java backend: the concurrency mapping table names what the target emits", () => {
  const byConstruct = new Map(JAVA_CONCURRENCY_MAPPING.map((row) => [row.construct, row]));
  assert.deepEqual(
    JAVA_CONCURRENCY_MAPPING.map((row) => row.construct),
    ["async fn", "spawn", "await", "channel", "task group"],
  );
  const asyncRow = byConstruct.get("async fn");
  assert.ok(asyncRow, "the async fn row must be there");
  assert.equal(asyncRow.emitted, `static Object f(Object p) { return SetuRuntime.spawn(() -> { ... }); }`);
  assert.deepEqual(asyncRow.helpers, [SPAWN_HELPER]);
  // The constructs the HIR cannot carry yet are recorded with no Java form, never silently
  // mapped to something else.
  for (const construct of ["channel", "task group"]) {
    const row = byConstruct.get(construct);
    assert.ok(row, `${construct} must be recorded`);
    assert.equal(row.emitted, null, `${construct} has no HIR node yet`);
    assert.deepEqual(row.helpers, []);
    assert.ok(row.note.includes("no HIR node"), `${construct}: the note must say why`);
  }
  for (const row of JAVA_CONCURRENCY_MAPPING) {
    assert.ok(row.note.length > 0, `${row.construct} must have a note`);
    for (const helper of row.helpers) {
      assert.ok(
        JAVA_RUNTIME_SOURCE.includes(helper) || JAVA_CONCURRENCY_SOURCE.includes(helper),
        `${row.construct}: the shim must define ${helper}`,
      );
    }
  }
});

test("java backend: the emitter-level concurrency functions", () => {
  // The two lines an async body is wrapped in, and the await expression the `await` node will
  // lower to once the HIR has one.
  assert.equal(VIRTUAL_THREAD_START, "Thread.ofVirtual().start");
  assert.equal(javaSpawnOpen(), "return SetuRuntime.spawn(() -> {");
  assert.equal(javaSpawnClose(), "});");
  assert.equal(javaAwait("handle"), "SetuRuntime.await(handle)");
  assert.equal(javaTaskType(), "SetuRuntime.Task");
  // They name the helpers the shim actually defines.
  assert.equal(SPAWN_HELPER, "spawn");
  assert.equal(AWAIT_HELPER, "await");
  for (const helper of [SPAWN_HELPER, AWAIT_HELPER, "Task"]) {
    assert.ok(
      JAVA_CONCURRENCY_SOURCE.includes(helper),
      `the concurrency shim must define ${helper}`,
    );
  }
  // The base shim is unchanged by the mapping: the members live in the concurrency section.
  assert.ok(!JAVA_RUNTIME_SOURCE.includes("Thread.ofVirtual"));
  assert.ok(!JAVA_RUNTIME_SOURCE.includes("CompletableFuture"));
  // And the splice puts them inside the runtime class, before its closing brace.
  const lines = runtimeLines({ concurrency: true });
  assert.equal(lines[lines.length - 1], "}");
  assert.ok(lines.some((line) => line.includes("Thread.ofVirtual().start(() -> {")));
  assert.equal(runtimeLines().length, JAVA_RUNTIME_SOURCE.split("\n").length);
});

// ---- 5. diagnostics -------------------------------------------------------------------------

test("java backend: a task inside an agent is reported, never dropped silently", () => {
  const result = emitFixture("04-unsupported.setu");
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8981"],
  );
  const diagnostic = result.diagnostics[0];
  assert.ok(diagnostic !== undefined, "the agent must be reported");
  assert.equal(diagnostic.severity, "error");
  assert.ok(diagnostic.cause.includes("agent 'Worker'"));
  assert.ok(diagnostic.span.end > diagnostic.span.start);
  // The async fn beside the agent is still emitted, and no task body appears.
  assert.ok(result.code.includes("static Object ping(Object n) {"));
  assert.ok(result.code.includes("return SetuRuntime.spawn(() -> {"));
  assert.ok(!result.code.includes("task run("));
  assert.ok(result.code.includes("// agent 'Worker' is not emitted by the Java backend yet."));
});
