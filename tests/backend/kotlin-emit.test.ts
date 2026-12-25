/** WP-092 acceptance test — the Kotlin backend: emitter and coroutines.
 *
 * The point of the package is that the Kotlin-native shapes the plan names come out of the emitter
 * (BACK-010: "data classes, sealed classes, coroutines") and that nothing is dropped silently:
 *
 *   struct Point { x: int, y: int }   `data class Point(val x: Any?, val y: Any?) : SetuStruct`
 *   enum Shape { Circle(float), .. }  `sealed class Shape : SetuEnum()` with one subclass per variant
 *   `match`                           `run { val __setu_subject0: Any? = s; when { ... } }`
 *   `async fn`                        `suspend fun total(n: Any?): Any? { ... }`
 *   a call to one from blocking code  `SetuRuntime.blocking { total(10L) }`
 *
 * ## No Kotlin toolchain
 *
 * There is no `kotlinc` in this project's toolchain (the compiler is Node 20 and its only
 * devDependency is TypeScript), so this test cannot compile or run the emitted Kotlin the way the
 * Java backend's test compiles and runs with `javac`. What it checks instead is structural, and
 * the test says so rather than pretending otherwise:
 *
 *   - the emitted text contains the expected declaration and the expected body, line by line;
 *   - the file is one well-formed source file: it ends with the module initialiser's closing
 *     brace, it holds no tab, it declares `fun main()` exactly once, its braces balance, and every
 *     `SetuRuntime.<member>` the text names is a member the runtime shim defines;
 *   - the same module and options always emit byte-identical text and the same diagnostics.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the emitted text: declarations, bodies, data classes, sealed classes and `when`;
 *   3. the shape of the emitted file;
 *   4. the coroutine mapping: `suspend fun`, the blocking wrapper, and the `coroutines` option;
 *   5. diagnostics: every construct this package leaves out reports its code, and the codes are
 *      in source order;
 *   6. the defensive paths the current grammar cannot reach (E9503, E9502 for a `for` pattern);
 *   7. determinism, and the `runtime` option;
 *   8. the diagnostic records of E9501-E9509, against the style guide's machine rules;
 *   9. the coroutine mapping table.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  KOTLIN_COROUTINE_MAPPING,
  kotlinAwait,
  kotlinBlockingCall,
  kotlinSuspendPrefix,
} from "../../src/backend/kotlin/concurrency.js";
import {
  emitKotlinModule,
  KOTLIN_BACKEND_DIAGNOSTIC_RECORDS,
  type KotlinEmitOptions,
  type KotlinEmitResult,
} from "../../src/backend/kotlin/emit.js";
import {
  KOTLIN_COROUTINE_SOURCE,
  KOTLIN_RUNTIME_SOURCE,
  RUNTIME_NAME,
  runtimeLines,
} from "../../src/backend/kotlin/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode, type HirPattern } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "kotlin");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "06-types.setu",
  "07-coroutines.setu",
  "08-unsupported.setu",
];

/** The text each fixture's emitted Kotlin must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "fun sum_to(n: Any?): Any? {",
    "var total: Any? = 0L",
    "var i: Any? = 0L",
    "while (SetuRuntime.truthy(SetuRuntime.lt(i, n))) {",
    // `total += i` is a Kotlin assignment statement, not the `run { ... }` expression form.
    "total = SetuRuntime.add(total, i)",
    "i = SetuRuntime.add(i, 1L)",
    "if (SetuRuntime.truthy(SetuRuntime.lt(n, 0L))) {",
    // Setu `==` is structural equality, so it lowers to the runtime shim's `eq`.
    "} else if (SetuRuntime.truthy(SetuRuntime.eq(n, 0L))) {",
    'return "negative"',
    "SetuRuntime.print(sum_to(10L))",
  ],
  "02-expressions.setu": [
    "fun add(a: Any?, b: Any?): Any? {",
    "return SetuRuntime.add(a, b)",
    "fun double(n: Any?): Any? {",
    "return SetuRuntime.mul(n, 2L)",
    // A Setu lambda is an anonymous function wrapped by the shim's `fn`.
    "val inc: Any? = SetuRuntime.fn(fun(__setu_args: List<Any?>): Any? {",
    "val x: Any? = __setu_args[0]",
    "SetuRuntime.add(x, 1L)",
    // Kotlin's `if` is an expression, so an if expression stays an `if`.
    'val big: Any? = (if (SetuRuntime.truthy(SetuRuntime.gt(add(1L, 2L), 2L))) "big" else "small")',
    "SetuRuntime.print(SetuRuntime.sub(SetuRuntime.add(1L, SetuRuntime.mul(2L, 3L)), 4L))",
    "SetuRuntime.print(SetuRuntime.mul(SetuRuntime.add(1L, 2L), 3L))",
    "SetuRuntime.print(SetuRuntime.add(SetuRuntime.neg(5L), 3L))",
    "SetuRuntime.print(!SetuRuntime.truthy(false))",
    'SetuRuntime.print(SetuRuntime.add("setu", " forge"))',
    "SetuRuntime.print(SetuRuntime.call(inc, 41L))",
    "SetuRuntime.print(SetuRuntime.call(inc, 5L))",
  ],
  "03-option-result.setu": [
    "fun safe_div(a: Any?, b: Any?): Any? {",
    'return SetuRuntime.err("divide by zero")',
    "return SetuRuntime.ok(SetuRuntime.div(a, b))",
    "SetuRuntime.print(SetuRuntime.unwrapOr(safe_div(10L, 2L), 0L))",
    "SetuRuntime.print(SetuRuntime.isErr(safe_div(1L, 0L)))",
    "SetuRuntime.print(SetuRuntime.unwrap(safe_div(6L, 3L)))",
    "val maybe: Any? = SetuRuntime.some(7L)",
    "val nothing: Any? = SetuRuntime.NONE",
    "SetuRuntime.print(SetuRuntime.isNone(nothing))",
  ],
  "04-statements.setu": [
    "fun check(n: Any?): Any? {",
    "if (!SetuRuntime.truthy(SetuRuntime.gt(n, 0L))) {",
    "return SetuRuntime.neg(1L)",
    "fun shout(text: Any?): Any? {",
    // `out` and `inner` are Kotlin soft keywords, so they are emitted unchanged.
    "var out: Any? = text",
    // A bare `{ ... }` is a lambda literal in Kotlin, so a block statement is a `run`.
    "run {",
    'val inner: Any? = SetuRuntime.add(text, "!")',
    "out = inner",
    'for (ch in SetuRuntime.iterable("abc")) {',
    'SetuRuntime.print(SetuRuntime.index("setu", 1L))',
    "} catch (__setu_error: Throwable) {",
    "val err: Any? = SetuRuntime.caught(__setu_error)",
    'throw SetuRuntime.thrown("boom")',
  ],
  "05-strings.setu": [
    'val raw: Any? = "a\\\\b"',
    'val banner: Any? = "\\nline one\\nline two\\n"',
    "val b: Any? = 97L",
    // A dollar sign would open a Kotlin template, so the literal escapes it.
    'val price: Any? = "cost: \\$5"',
  ],
  "06-types.setu": [
    // A struct is a data class implementing the shim's field-reader interface.
    "data class Point(val x: Any?, val y: Any?) : SetuStruct {",
    "override fun field(name: String): Any? = when (name) {",
    '"x" -> x',
    'get() = listOf("x", "y")',
    // An enum is a sealed class with one subclass per variant.
    "sealed class Shape : SetuEnum() {",
    "data class Circle(val v0: Any?) : Shape() {",
    "data class Rect(val v0: Any?, val v1: Any?) : Shape() {",
    "object Empty : Shape() {",
    'get() = "Circle"',
    "get() = listOf(v0, v1)",
    "// struct Point -> data class Point (above).",
    "val origin: Any? = Point(0L, 0L)",
    "val circle: Any? = Shape.Circle(2.5)",
    "SetuRuntime.print(SetuRuntime.eq(Point(1L, 2L), Point(1L, 2L)))",
    // A match is one subject-less `when` over a bound subject.
    "val __setu_subject0: Any? = s",
    "when {",
    '__setu_subject0 is Shape.Circle -> "circle"',
    "SetuRuntime.eq(__setu_subject1, 0L) -> \"zero\"",
    'SetuRuntime.truthy(SetuRuntime.gt(n, 10L)) -> "big"',
    // A name pattern binds the whole subject, and the arm reads it through the bound local.
    'else -> run { val __setu_b3: Any? = __setu_subject2; SetuRuntime.member(__setu_b3, "tag") }',
    // A guard over a struct pattern reads the fields the pattern bound.
    "(__setu_subject4 is Point && run { val __setu_b5: Any? = (__setu_subject4 as Point).x;",
    '-> run { val __setu_b5: Any? = (__setu_subject4 as Point).x; val __setu_b6: Any? = (__setu_subject4 as Point).y; "y-axis" }',
    "else -> SetuRuntime.noMatch()",
    'SetuRuntime.print(SetuRuntime.index(SetuRuntime.member(Shape.Rect(3L, 4L), "payload"), 1L))',
  ],
  "07-coroutines.setu": [
    // An async fn is a suspend fun.
    "suspend fun total(n: Any?): Any? {",
    "suspend fun inner(n: Any?): Any? {",
    "suspend fun outer(n: Any?): Any? {",
    // A suspend fun calling a suspend fun is a plain call.
    "return inner(n)",
    // A plain function is not suspend, and its call is not wrapped.
    "fun double(x: Any?): Any? {",
    // The module initialiser cannot suspend, so its calls go through the blocking entry point.
    "SetuRuntime.print(SetuRuntime.blocking { total(10L) })",
    "SetuRuntime.print(SetuRuntime.blocking { outer(1L) })",
    "SetuRuntime.print(double(4L))",
    // The shim's coroutine members are spliced in only for a module with an async function.
    "fun blocking(block: suspend () -> Any?): Any? = kotlinx.coroutines.runBlocking { block() }",
    "suspend fun await(block: suspend () -> Any?): Any? = block()",
  ],
  "08-unsupported.setu": [
    '// import "std/io" is not mapped by the Kotlin backend yet.',
    "// trait 'Named' is not emitted by the Kotlin backend yet.",
    "// defer is not emitted by the Kotlin backend yet.",
    // The rest of the module is still emitted: the functions, the data class and the enum.
    "data class Point(val x: Any?, val y: Any?) : SetuStruct {",
    "fun deferred(): Any? {",
    "return 1L",
    // E9508: the enum pattern whose enum is not declared leaves an inert branch.
    "false -> 1L",
    // E9509: the shadowing `let` is emitted as written, beside the parameter it rebinds.
    "fun shadowed(a: Any?): Any? {",
    "val a: Any? = 1L",
  ],
};

/** The diagnostic codes each fixture's emit must report, in source order. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [],
  "02-expressions.setu": [],
  "03-option-result.setu": [],
  "04-statements.setu": [],
  "05-strings.setu": [],
  "06-types.setu": [],
  "07-coroutines.setu": [],
  "08-unsupported.setu": [
    "E9505", // the import
    "E9501", // the trait
    "E9502", // an arm after a catch-all arm
    "E9502", // defer
    "E9506", // the named argument
    "E9507", // a struct construction with too few arguments
    "E9507", // a variant construction with too few arguments
    "E9508", // a struct pattern naming a field the struct does not have
    "E9508", // an enum pattern whose enum is not declared in this module
    "E9504", // the second catch clause
    "E9509", // the `let` that rebinds a parameter
  ],
};

/** The runtime shim and its coroutine members, as one text, for the helper check. */
const SHIM = `${KOTLIN_RUNTIME_SOURCE}\n${KOTLIN_COROUTINE_SOURCE}`;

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

/** Compile one fixture by name. */
function emitFixture(name: string, options?: KotlinEmitOptions): KotlinEmitResult {
  const source = readFileSync(join(FIXTURES, name), "utf8");
  return emitKotlinModule(hirOf(source), options);
}

/** The first node of `root` the predicate accepts, in a stable depth-first order. */
function firstNode(root: HirNode, match: (node: HirNode) => boolean): HirNode {
  const stack: HirNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === undefined) break;
    if (match(node)) return node;
    for (const child of hirChildren(node)) stack.push(child);
  }
  assert.fail("the fixture has no such node");
}

/** A deep copy of a fixture's HIR, so a test can reach a path the grammar cannot spell by
 *  changing one node of the copy. */
function cloneHir(name: string): HirModule {
  return structuredClone(hirOf(readFileSync(join(FIXTURES, name), "utf8")));
}

/** The structural check of an emitted Kotlin file, which is what stands in for `kotlinc` when
 *  there is none: one `fun main()`, balanced braces, no tab, a trailing newline, and every
 *  `SetuRuntime.<member>` the text names is a member the shim defines. */
function assertWellFormed(code: string, name: string): void {
  assert.ok(code.endsWith("}\n"), `${name}: the file must end with the initialiser's closing brace`);
  assert.ok(code.startsWith("// Generated by the Setu Kotlin backend"), `${name}: the header`);
  assert.ok(!code.includes("\t"), `${name}: the emitted Kotlin must not contain a tab`);
  assert.ok(!code.includes("[cite:"), `${name}: the emitted Kotlin must not carry a citation`);
  const mains = code.match(/^fun main\(\) \{$/gm) ?? [];
  assert.equal(mains.length, 1, `${name}: exactly one module initialiser`);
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
    assert.ok(SHIM.includes(member), `${name}: the runtime shim must define ${member}`);
  }
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("kotlin backend: emitter and coroutines", async (t) => {
  await t.test("the fixture inventory", () => {
    const onDisk = readdirSync(FIXTURES)
      .filter((name) => name.endsWith(".setu"))
      .sort();
    assert.deepEqual(onDisk, FIXTURE_NAMES);
    for (const name of FIXTURE_NAMES) {
      assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
      assert.ok(name in EXPECTED_CODES, `${name} must have expected diagnostic codes`);
    }
  });

  // ---- 2. the emitted text ----------------------------------------------------------------

  await t.test("the emitted Kotlin contains the expected declarations and bodies", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Kotlin must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted Kotlin is one well-formed source file", () => {
    for (const name of FIXTURE_NAMES) {
      assertWellFormed(emitFixture(name).code, name);
    }
  });

  await t.test("a struct is a data class, an enum a sealed class, a match a when", () => {
    const code = emitFixture("06-types.setu").code;
    assert.ok(code.includes("data class Point(val x: Any?, val y: Any?) : SetuStruct {"));
    assert.ok(code.includes("sealed class Shape : SetuEnum() {"));
    assert.ok(code.includes("object Empty : Shape() {"));
    // The variants of one enum are nested in it, so `Shape.Circle` is a Kotlin nested class.
    assert.ok(code.includes("data class Circle(val v0: Any?) : Shape() {"));
    // A member read stays a runtime call, which the shim resolves through `SetuStruct`.
    assert.ok(code.includes(`SetuRuntime.member(origin, "x")`));
    // No `match` survives as a Setu construct: every one became a `when`.
    assert.ok(code.includes("when {"));
    assert.ok(!code.includes("match "));
  });

  // ---- 3. the coroutine mapping ------------------------------------------------------------

  await t.test("an async fn is a suspend fun and a blocking call site is wrapped", () => {
    const result = emitFixture("07-coroutines.setu");
    const code = result.code;
    assert.deepEqual(result.diagnostics, []);
    assert.equal((code.match(/^suspend fun /gm) ?? []).length, 3, "three async fns, three suspend funs");
    assert.ok(code.includes("suspend fun total(n: Any?): Any? {"));
    assert.ok(code.includes("suspend fun outer(n: Any?): Any? {"));
    // A suspend fun calling a suspend fun is a plain call, not a blocking one.
    assert.ok(code.includes("return inner(n)"));
    assert.ok(!code.includes("blocking { inner("));
    // The module initialiser cannot suspend, so its two calls are wrapped.
    assert.equal((code.match(/SetuRuntime\.blocking \{/g) ?? []).length, 2);
    // A plain function's body is not suspend, and its call is a plain call.
    assert.ok(code.includes("fun double(x: Any?): Any? {"));
    assert.ok(code.includes("SetuRuntime.print(double(4L))"));
    // The coroutine members of the shim are spliced in for this module only.
    assert.ok(code.includes("kotlinx.coroutines.runBlocking { block() }"));
    assert.ok(emitFixture("01-arithmetic.setu").code.includes("SetuRuntime {"));
    assert.ok(
      !emitFixture("01-arithmetic.setu").code.includes("runBlocking"),
      "a module with no async fn must not mention the coroutine library",
    );
    // The emitter-level forms the mapping table names.
    assert.equal(kotlinSuspendPrefix(true), "suspend ");
    assert.equal(kotlinSuspendPrefix(false), "");
    assert.equal(kotlinBlockingCall("f(1L)"), "SetuRuntime.blocking { f(1L) }");
    assert.equal(kotlinAwait("f()"), "SetuRuntime.await { f() }");
  });

  await t.test("the coroutines option erases the mapping", () => {
    const erased = emitFixture("07-coroutines.setu", { coroutines: "erased" });
    assert.deepEqual(erased.diagnostics, []);
    assert.ok(!erased.code.includes("suspend fun"), "no suspend fun under the erased option");
    assert.ok(!erased.code.includes("blocking {"), "no blocking wrapper under the erased option");
    assert.ok(!erased.code.includes("runBlocking"), "no coroutine library under the erased option");
    assert.ok(erased.code.includes("fun total(n: Any?): Any? {"));
    assert.ok(erased.code.includes("return inner(n)"));
    assert.ok(erased.code.includes("SetuRuntime.print(total(10L))"));
    // The erased text is still a well-formed file.
    assertWellFormed(erased.code, "07-coroutines.setu (coroutines: erased)");
  });

  await t.test("the coroutine mapping table names every construct of the plan", () => {
    const byConstruct = new Map(KOTLIN_COROUTINE_MAPPING.map((row) => [row.construct, row]));
    const asyncRow = byConstruct.get("async");
    assert.ok(asyncRow !== undefined, "the mapping must have an async row");
    assert.ok(
      asyncRow.emitted !== null && asyncRow.emitted.includes("suspend fun"),
      "async maps to a suspend fun",
    );
    const awaitRow = byConstruct.get("await");
    assert.ok(awaitRow !== undefined, "the mapping must have an await row");
    assert.ok(awaitRow.emitted !== null && awaitRow.emitted.includes("SetuRuntime.await"));
    for (const construct of ["spawn", "channel", "task group"]) {
      const row = byConstruct.get(construct);
      assert.ok(row !== undefined, `the mapping must have a ${construct} row`);
      assert.equal(row.emitted, null, `${construct} has no HIR node yet`);
      assert.ok(row.note.length > 0, `${construct} must say why it has no mapping`);
    }
    // The coroutine members of the shim are spliced in only when asked for.
    assert.ok(runtimeLines({ coroutines: true }).join("\n").includes("suspend fun await"));
    assert.ok(!runtimeLines().join("\n").includes("runBlocking"));
  });

  // ---- 4. diagnostics ----------------------------------------------------------------------

  await t.test("an unsupported construct reports its code, in source order", () => {
    for (const name of FIXTURE_NAMES) {
      const expected = EXPECTED_CODES[name];
      assert.ok(expected !== undefined, `${name} must have expected codes`);
      const codes = emitFixture(name).diagnostics.map((diagnostic) => diagnostic.code);
      assert.deepEqual(codes, expected, `${name}: the diagnostic codes`);
    }
  });

  await t.test("each diagnostic carries the record's title, cause and fix", () => {
    const result = emitFixture("08-unsupported.setu");
    for (const diagnostic of result.diagnostics) {
      const record = KOTLIN_BACKEND_DIAGNOSTIC_RECORDS[diagnostic.code as "E9501"];
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.fix, record.fix);
      assert.equal(diagnostic.severity, "error");
      assert.ok(
        diagnostic.cause.startsWith(record.cause),
        `${diagnostic.code}: the cause starts with the record's cause`,
      );
      assert.ok(
        diagnostic.cause.length > record.cause.length,
        `${diagnostic.code}: the cause names the construct it saw`,
      );
    }
    // The detail names the construct, so a reader knows which arm or field it is.
    const causes = result.diagnostics.map((diagnostic) => diagnostic.cause).join("\n");
    for (const detail of [
      'import "std/io"',
      "trait 'Named'",
      "match arm after a catch-all arm",
      "'defer'",
      "argument 'label'",
      "struct 'Point' takes 2 argument(s), got 1",
      "enum variant 'Shape.Circle' takes 1 argument(s), got 0",
      "field 'z' of struct pattern 'Point'",
      "enum pattern 'Ghost.Boo'",
      "2 catch clauses",
      "'a'",
    ]) {
      assert.ok(causes.includes(detail), `a diagnostic must name ${JSON.stringify(detail)}`);
    }
  });

  await t.test("the paths the current grammar cannot reach still report", () => {
    // E9503: an operator the emitter does not map. The grammar spells no such operator, so the
    // operator of a copied binary node is changed to reach the path.
    const withOperator = cloneHir("01-arithmetic.setu");
    const binary = firstNode(withOperator, (node) => node.kind === "binary") as unknown as {
      op: string;
    };
    binary.op = "**";
    const operatorResult = emitKotlinModule(withOperator);
    assert.ok(
      operatorResult.diagnostics.some((diagnostic) => diagnostic.code === "E9503"),
      "an unmapped operator is E9503",
    );
    // The operator's expression is still emitted as the shim's empty Option, so the file stands.
    assert.ok(operatorResult.code.includes("SetuRuntime.NONE"));

    // E9502: a `for` pattern that is neither a name nor a wildcard.
    const withPattern = cloneHir("04-statements.setu");
    const forStmt = firstNode(withPattern, (node) => node.kind === "forStmt") as unknown as {
      pattern: HirPattern;
    };
    forStmt.pattern = { kind: "tuplePat", elements: [], span: forStmt.pattern.span };
    const patternResult = emitKotlinModule(withPattern);
    assert.ok(
      patternResult.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === "E9502" && diagnostic.cause.includes("for-loop pattern 'tuplePat'"),
      ),
      "a for pattern with no Kotlin binding is E9502",
    );
    assert.ok(patternResult.code.includes("for (__item in "), "the loop still binds a fresh name");
    assertWellFormed(patternResult.code, "04-statements.setu (tuple for pattern)");
  });

  // ---- 5. determinism and the options ------------------------------------------------------

  await t.test("the same module emits the same text twice", () => {
    for (const name of FIXTURE_NAMES) {
      const first = emitFixture(name);
      const second = emitFixture(name);
      assert.equal(first.code, second.code, `${name}: the emitted text must be byte-identical`);
      assert.deepEqual(
        first.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.span]),
        second.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.span]),
        `${name}: the diagnostics must be identical`,
      );
      // The temporaries a match binds are numbered from zero for each module, so the same module
      // always numbers them the same way.
      assert.ok(first.code.includes("__setu_subject0") || !first.code.includes("__setu_subject"));
    }
  });

  await t.test("the runtime option omits the shim", () => {
    const inlined = emitFixture("03-option-result.setu");
    const bare = emitFixture("03-option-result.setu", { runtime: "none" });
    assert.ok(inlined.code.includes("// ---- Setu runtime shim (src/backend/kotlin/runtime.ts) ----"));
    assert.ok(inlined.code.includes("sealed class SetuValue"));
    assert.ok(!bare.code.includes("// ---- Setu runtime shim"));
    assert.ok(!bare.code.includes("sealed class SetuValue"));
    // The module's own declarations are the same either way.
    assert.ok(bare.code.includes("fun safe_div(a: Any?, b: Any?): Any? {"));
    assert.ok(bare.code.includes("fun main() {"));
    assertWellFormed(bare.code, "03-option-result.setu (runtime: none)");
  });

  // ---- 6. the diagnostic records -----------------------------------------------------------

  await t.test("the diagnostic records are E9501-E9509 and follow the style guide", () => {
    const codes = Object.keys(KOTLIN_BACKEND_DIAGNOSTIC_RECORDS);
    assert.deepEqual(codes, [
      "E9501",
      "E9502",
      "E9503",
      "E9504",
      "E9505",
      "E9506",
      "E9507",
      "E9508",
      "E9509",
    ]);
    // E95xx is this backend's block: no other backend's table uses it.
    for (const code of codes) {
      const record = KOTLIN_BACKEND_DIAGNOSTIC_RECORDS[code as "E9501"];
      assert.equal(record.code, code, "the table key is the code");
      assert.equal(record.severity, "error", "E is an error");
      assert.match(code, /^E95\d\d$/, "the code is in this backend's block");
      // DS-04/DS-05: a one-line title, no trailing period, at most 60 characters.
      assert.ok(record.title.length <= 60, `${code}: the title is at most 60 characters`);
      assert.ok(!record.title.endsWith("."), `${code}: the title has no trailing period`);
      assert.match(record.title, /^[A-Z0-9]/, `${code}: the title opens with a capital`);
      // DS-06/DS-07/DS-08: one sentence of cause and one of fix, present tense, no modals.
      for (const field of ["cause", "fix"] as const) {
        const text = record[field];
        assert.ok(text.length <= 160, `${code}: the ${field} is at most 160 characters`);
        assert.ok(text.endsWith("."), `${code}: the ${field} ends with a period`);
        assert.match(text, /^[A-Z]/, `${code}: the ${field} opens with a capital`);
        assert.ok(!/\b(should|will|must)\b/i.test(text), `${code}: the ${field} has no modal`);
        assert.ok(!text.includes("\t") && !text.includes("\n"), `${code}: the ${field} is one line`);
      }
      assert.ok(
        !/^(This|That|It|These|Those)\b/.test(record.cause),
        `${code}: the cause names what the compiler saw`,
      );
      // DS-09: the fix is an imperative sentence.
      assert.ok(
        !/^(The|A|An|This|It|You|To)\b/.test(record.fix),
        `${code}: the fix opens with a verb`,
      );
    }
  });
});
