/** WP-089 acceptance test — the C# backend: emitter.
 *
 * The point of the package is that one Setu module lowers to one self-contained C# 12 file
 * (.NET 8): a `namespace Setu`, the runtime shim, the module's records and a
 * `public static class Program` whose `Main` runs the module's initialiser. Every fixture is
 * lowered the same way the other backends' tests do (lex -> parse -> cst-to-ast -> lowerAst ->
 * emitCsModule) and the emitted text is asserted. The fixtures live in `tests/fixtures/cs/`:
 *
 *   01-arithmetic.setu     let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, lambdas, an if expression, a pipe, strings
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-statements.setu     guard, a nested block, a for loop, indexing, throw/try/catch
 *   05-strings.setu        a raw string, a triple-quoted string, a byte literal (text only)
 *   06-unsupported.setu    what this package does not emit, one E92xx diagnostic each
 *   07-types.setu          structs as records, enums as abstract records, `match` as a switch
 *                          expression, and the arm shapes a pattern can take
 *
 * ## No toolchain: the checks are structural
 *
 * There is no `dotnet` toolchain in the sandbox this package was written in, so the emitted C# is
 * never compiled here. What stands in for the compiler is a structural check of the file —
 * balanced braces, one `namespace Setu`, one `public static class Program`, a
 * `public static void Main(string[] args)`, every `using` directive before the namespace, no tab,
 * and every `SetuRuntime.X` helper the emitted text calls defined in the shim — plus the expected
 * text of each fixture. The check is deliberately the set of things a C# compiler rejects first,
 * so a change that breaks the shape of the file fails here even without a compiler.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text of every fixture and the structural check;
 *   3. the string literals of 05, which are checked as text (their printed form is not part of
 *      this package's contract);
 *   4. determinism: the same module emits byte-identical text twice, and the runtime option;
 *   5. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   6. the `types: "erased"` mode;
 *   7. the defensive E9203 path, which the current grammar cannot reach;
 *   8. name spelling: a Setu name that is a C# keyword is emitted with a trailing underscore;
 *   9. the runtime shim: the helpers the emitted code calls are all there.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CS_BACKEND_DIAGNOSTIC_RECORDS,
  type CsBackendDiagnosticCode,
} from "../../src/backend/cs/diagnostics.js";
import { emitCsModule, type CsEmitResult } from "../../src/backend/cs/emit.js";
import {
  CS_CLASS_NAME,
  CS_NAMESPACE,
  CS_RUNTIME_IMPORTS,
  CS_RUNTIME_SOURCE,
  CS_TASKS_IMPORT,
  RUNTIME_NAME,
  runtimeLines,
} from "../../src/backend/cs/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "cs");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "06-unsupported.setu",
  "07-types.setu",
];

/** The text each fixture's emitted C# must contain. The snippets are the method signatures and
 *  the bodies the emitter produces: a `public static object? name(object? p)` signature, the
 *  shim call each operator lowers to, and the record, switch and catch shapes. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "public static object? sum_to(object? n)",
    "object? total = 0L;",
    "object? i = 0L;",
    "while (SetuRuntime.truthy(SetuRuntime.lt(i, n)))",
    "total = SetuRuntime.add(total, i);",
    "i = SetuRuntime.add(i, 1L);",
    "return total;",
    "public static object? classify(object? n)",
    "if (SetuRuntime.truthy(SetuRuntime.lt(n, 0L)))",
    "return \"negative\";",
    // Setu `==` is structural equality, so it lowers to the runtime shim's `eq`.
    "else if (SetuRuntime.truthy(SetuRuntime.eq(n, 0L)))",
    "return \"positive\";",
    "SetuRuntime.print(sum_to(10L));",
  ],
  "02-expressions.setu": [
    // `add` and `double` are C# keywords in a declaration position, so the Setu names are emitted
    // with a trailing underscore, and the call sites match.
    "public static object? add_(object? a, object? b)",
    "return SetuRuntime.add(a, b);",
    "public static object? double_(object? n)",
    "return SetuRuntime.mul(n, 2L);",
    "object? inc = SetuRuntime.fn((object?[] __setu_args) =>",
    "var x = __setu_args[0];",
    "return SetuRuntime.add(x, 1L);",
    "object? big = SetuRuntime.choice(SetuRuntime.truthy(SetuRuntime.gt(add_(1L, 2L), 2L)), () => \"big\", () => \"small\");",
    "SetuRuntime.print(SetuRuntime.sub(SetuRuntime.add(1L, SetuRuntime.mul(2L, 3L)), 4L));",
    "SetuRuntime.print(SetuRuntime.mul(SetuRuntime.add(1L, 2L), 3L));",
    "SetuRuntime.print(SetuRuntime.add(SetuRuntime.neg(5L), 3L));",
    "SetuRuntime.print(!SetuRuntime.truthy(false));",
    "SetuRuntime.print(SetuRuntime.add(\"setu\", \" forge\"));",
    "SetuRuntime.print(SetuRuntime.call(inc, 41L));",
    "SetuRuntime.print(SetuRuntime.add(double_(2L), add_(1L, 1L)));",
  ],
  "03-option-result.setu": [
    "public static object? safe_div(object? a, object? b)",
    "return SetuRuntime.err(\"divide by zero\");",
    "return SetuRuntime.ok(SetuRuntime.div(a, b));",
    "SetuRuntime.print(SetuRuntime.unwrapOr(safe_div(10L, 2L), 0L));",
    "SetuRuntime.print(SetuRuntime.isErr(safe_div(1L, 0L)));",
    "SetuRuntime.print(SetuRuntime.unwrap(safe_div(6L, 3L)));",
    "object? maybe = SetuRuntime.some(7L);",
    "object? nothing = SetuRuntime.NONE;",
    "SetuRuntime.print(SetuRuntime.isSome(maybe));",
    "SetuRuntime.print(SetuRuntime.isNone(nothing));",
    "SetuRuntime.print(SetuRuntime.unwrapOr(nothing, 4L));",
  ],
  "04-statements.setu": [
    "if (!SetuRuntime.truthy(SetuRuntime.gt(n, 0L)))",
    "foreach (var ch in SetuRuntime.iterable(\"abc\"))",
    "SetuRuntime.print(SetuRuntime.index(\"setu\", 1L));",
    "object? out_ = text;",
    "object? inner = SetuRuntime.add(text, \"!\");",
    "out_ = inner;",
    "return out_;",
    "try",
    "throw SetuRuntime.thrown(\"boom\");",
    "} catch (Exception __setu_error)",
    "var err = SetuRuntime.caught(__setu_error);",
    "SetuRuntime.print(err);",
  ],
  "05-strings.setu": [
    'object? raw = "a\\\\b";',
    'object? banner = "\\nline one\\nline two\\n";',
    "object? b = 97L;",
  ],
  "06-unsupported.setu": [
    "// import \"std/io\" is not mapped by the C# backend yet.",
    "// trait 'Named' is not emitted by the C# backend yet.",
    "// impl 'Named' is not emitted by the C# backend yet.",
    "// agent 'Walker' is not emitted by the C# backend yet.",
    "// defer is not emitted by the C# backend yet.",
    "public static object? unsupported(object? a)",
    "return SetuRuntime.add(a, 1L);",
    "return new Point(1L);",
    "return new Shape.Circle();",
    "Point(_, var y) => y,",
  ],
  "07-types.setu": [
    "public record Point(object? x, object? y);",
    "public abstract record Shape",
    "public sealed record Circle(object? v0) : Shape;",
    "public sealed record Rect(object? v0, object? v1) : Shape;",
    "public sealed record Empty : Shape;",
    "public abstract record Color",
    "public sealed record Red : Color;",
    "object? a = new Point(1L, 2L);",
    "SetuRuntime.print(SetuRuntime.member(a, \"x\"));",
    "SetuRuntime.print(SetuRuntime.eq(a, b));",
    "object? circle = new Shape.Circle(2.5);",
    "SetuRuntime.print(describe(new Shape.Empty()));",
    "SetuRuntime.print(SetuRuntime.member(circle, \"tag\"));",
    "public static object? describe(object? s)",
    "return s switch",
    "Shape.Circle __setu_m0 => \"circle\",",
    "Shape.Empty __setu_m2 => \"empty\",",
    "_ => SetuRuntime.noMatch(),",
    "var __setu_lit3 when SetuRuntime.eq(__setu_lit3, 0L) => \"zero\",",
    "_ when SetuRuntime.truthy(SetuRuntime.gt(n, 10L)) => \"big\",",
    "Color.Red __setu_m5 => \"red\",",
    "var other => SetuRuntime.member(other, \"tag\"),",
    "public static object? where_(object? p)",
    "Point(var x, var y) when SetuRuntime.truthy(SetuRuntime.eq(x, 0L)) => \"y-axis\",",
    "Point(var a, var b) => \"off-axis\",",
  ],
};

/** The diagnostic codes each fixture reports, in the order the emitter reports them. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [],
  "02-expressions.setu": [],
  "03-option-result.setu": [],
  "04-statements.setu": [],
  "05-strings.setu": [],
  "06-unsupported.setu": [
    "E9205", // import
    "E9201", // trait
    "E9201", // impl
    "E9201", // agent
    "E9206", // named argument
    "E9202", // defer
    "E9202", // arm after a catch-all arm
    "E9204", // second catch clause
    "E9207", // struct construction with too few arguments
    "E9207", // variant construction with too few arguments
    "E9202", // literal subpattern inside a record pattern
    "E9202", // struct pattern naming an unknown field
    "E9202", // enum pattern whose enum is not declared in the module
  ],
  "07-types.setu": [],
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

/** Compile one source text to C#. */
function compile(source: string): CsEmitResult {
  return emitCsModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): CsEmitResult {
  return emitCsModule(hirOf(readFileSync(join(FIXTURES, name), "utf8")));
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

/** The structural check of an emitted file, which is what stands in for `dotnet build` here: one
 *  namespace, one module class with a `Main`, balanced braces, the `using` directives before the
 *  namespace, no tab, and no call to a runtime helper the shim does not define. */
function assertWellFormed(code: string, name: string): void {
  assert.ok(code.endsWith("}\n"), `${name}: the file must end with the namespace's closing brace`);
  assert.ok(!code.includes("\t"), `${name}: the emitted C# must not contain a tab`);
  assert.ok(code.startsWith("// Generated by the Setu C# backend (WP-089)."), `${name}: the header`);
  assert.equal(
    (code.match(new RegExp(`^namespace ${CS_NAMESPACE}$`, "gm")) ?? []).length,
    1,
    `${name}: exactly one namespace`,
  );
  assert.equal(
    (code.match(new RegExp(`^  public static class ${CS_CLASS_NAME}$`, "gm")) ?? []).length,
    1,
    `${name}: exactly one module class`,
  );
  assert.ok(
    code.includes("    public static void Main(string[] args)"),
    `${name}: the module initialiser is the class's Main`,
  );
  // `#nullable enable` and every `using` directive sit above the namespace.
  const namespaceAt = code.indexOf(`namespace ${CS_NAMESPACE}`);
  assert.ok(namespaceAt > 0, `${name}: the namespace must be declared`);
  const nullableAt = code.indexOf("#nullable enable\n");
  assert.ok(nullableAt > 0, `${name}: the file must turn nullable annotations on`);
  assert.ok(nullableAt < namespaceAt, `${name}: #nullable enable must precede the namespace`);
  for (const directive of [...CS_RUNTIME_IMPORTS, CS_TASKS_IMPORT]) {
    const at = code.indexOf(`${directive}\n`);
    if (at !== -1) assert.ok(at < namespaceAt, `${name}: ${directive} must precede the namespace`);
  }
  // The braces balance, and never close more than they open.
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
      CS_RUNTIME_SOURCE.includes(member),
      `${name}: the runtime shim must define ${member}`,
    );
  }
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("csharp backend: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
    assert.ok(name in EXPECTED_CODES, `${name} must have expected diagnostics`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("csharp backend: emitter", async (t) => {
  await t.test("the emitted C# contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted C# must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted C# is one well-formed file", () => {
    for (const name of FIXTURE_NAMES) {
      assertWellFormed(emitFixture(name).code, name);
    }
  });

  await t.test("a function is a public static method with erased parameter types", () => {
    const result = compile("fn answer() -> int {\n  42\n}\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(
      result.code.includes("    public static object? answer()\n    {\n      return 42L;\n    }"),
      "the method signature and body must be emitted in the expected shape",
    );
    assert.ok(result.code.includes("    public static void Main(string[] args)"));
    assertWellFormed(result.code, "answer");
  });

  await t.test("a module with no declarations still has a Main", () => {
    const result = compile("print(1)\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("SetuRuntime.print(1L);"));
    assert.ok(!result.code.includes("// ---- declarations ----"));
    assertWellFormed(result.code, "no-declarations");
  });

  await t.test("an async fn is an async method returning Task<object?>", () => {
    const result = compile("async fn fetch(n: int) -> int {\n  n + 1\n}\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(
      result.code.includes(`\n${CS_TASKS_IMPORT}\n`),
      "the file must import System.Threading.Tasks",
    );
    assert.ok(result.code.includes("    public static async Task<object?> fetch(object? n)"));
    assert.ok(result.code.includes("      return SetuRuntime.add(n, 1L);"));
    assertWellFormed(result.code, "async");
  });

  await t.test("a module-level const is a static readonly field", () => {
    const result = compile("const limit = 10\n\nprint(limit)\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("public static readonly object? limit = 10L;"));
  });

  await t.test("a module with no top-level statements emits an empty Main", () => {
    const result = compile("fn answer() -> int {\n  42\n}\n");
    assert.ok(result.code.includes("    public static void Main(string[] args)\n    {\n    }"));
  });
});

// ---- 3. the string literals ----------------------------------------------------------------

test("csharp backend: string literals are emitted in the target's spelling", () => {
  const result = emitFixture("05-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  // A raw string loses its `r` prefix and its raw escapes are decoded.
  assert.ok(result.code.includes('object? raw = "a\\\\b";'));
  // A triple-quoted string becomes a C# string literal with its newlines escaped.
  assert.ok(result.code.includes('object? banner = "\\nline one\\nline two\\n";'));
  // A byte literal becomes its numeric value, as a long like every other Setu int.
  assert.ok(result.code.includes("object? b = 97L;"));
});

// ---- 4. determinism and options ------------------------------------------------------------

test("csharp backend: the same module emits byte-identical text", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("csharp backend: the runtime option", () => {
  const source = "print(1)\n";
  const inlined = emitCsModule(hirOf(source));
  assert.ok(inlined.code.includes(`public static class ${RUNTIME_NAME}`));
  assert.ok(inlined.code.includes("public static object? print(params object?[] args)"));
  const bare = emitCsModule(hirOf(source), { runtime: "none" });
  assert.ok(!bare.code.includes(`public static class ${RUNTIME_NAME}`));
  assert.ok(!bare.code.includes("public static object? print(params object?[] args)"));
  assert.ok(bare.code.includes(`${RUNTIME_NAME}.print(1L);`));
  // The option changes only the prelude: the module class is the same either way.
  const tail = (code: string): string => code.slice(code.indexOf(`public static class ${CS_CLASS_NAME}`));
  assert.equal(tail(inlined.code), tail(bare.code));
});

test("csharp backend: the runtime shim is a list of lines the emitter can splice", () => {
  const lines = runtimeLines();
  assert.equal(lines.join("\n"), CS_RUNTIME_SOURCE);
  assert.ok(lines[0] !== undefined && lines[0].includes("Setu runtime shim"));
  assert.equal(lines[lines.length - 1], "  }");
});

// ---- 5. diagnostics ------------------------------------------------------------------------

test("csharp backend: constructs it does not emit are reported, never dropped silently", () => {
  const result = emitFixture("06-unsupported.setu");
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    EXPECTED_CODES["06-unsupported.setu"],
  );
  for (const diagnostic of result.diagnostics) {
    assert.equal(diagnostic.severity, "error");
    assert.ok(diagnostic.title.length > 0);
    assert.ok(diagnostic.cause.length > 0);
    assert.ok(diagnostic.fix.length > 0);
    assert.ok(diagnostic.span.end > diagnostic.span.start);
  }
  // The supported part of the module is still emitted.
  assert.ok(result.code.includes("public static object? unsupported(object? a)"));
  assert.ok(result.code.includes("return SetuRuntime.add(a, 1L);"));
});

test("csharp backend: every fixture reports exactly the codes it is expected to", () => {
  for (const name of FIXTURE_NAMES) {
    const expected = EXPECTED_CODES[name];
    assert.ok(expected !== undefined, `${name} must have expected codes`);
    assert.deepEqual(
      emitFixture(name).diagnostics.map((diagnostic) => diagnostic.code),
      expected,
      `${name} must report its expected diagnostics`,
    );
  }
});

test("csharp backend: every diagnostic code has a complete record", () => {
  for (const [code, record] of Object.entries(CS_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(field.length > 0, `${code} must fill every field`);
    }
    assert.ok(!record.title.endsWith("."), `${code}: a title is not a sentence`);
    assert.ok(record.title.length <= 60, `${code}: a title is at most 60 characters`);
    assert.ok(record.cause.length <= 160, `${code}: a cause is at most 160 characters`);
    assert.ok(record.fix.length <= 160, `${code}: a fix is at most 160 characters`);
  }
});

test("csharp backend: the code block it owns is E92xx", () => {
  const codes = Object.keys(CS_BACKEND_DIAGNOSTIC_RECORDS) as CsBackendDiagnosticCode[];
  assert.deepEqual(codes, ["E9201", "E9202", "E9203", "E9204", "E9205", "E9206", "E9207"]);
  for (const code of codes) assert.match(code, /^E92\d\d$/);
});

// ---- 6. the erased types mode --------------------------------------------------------------

test("csharp backend: the types option", () => {
  const source = readFileSync(join(FIXTURES, "07-types.setu"), "utf8");
  const records = emitCsModule(hirOf(source));
  assert.deepEqual(records.diagnostics, []);
  assert.ok(records.code.includes("public record Point(object? x, object? y);"));
  const erased = emitCsModule(hirOf(source), { types: "erased" });
  // The three type declarations and the four matches are the constructs the mode leaves out.
  assert.deepEqual(
    erased.diagnostics.map((diagnostic) => diagnostic.code),
    ["E9201", "E9201", "E9201", "E9202", "E9202", "E9202", "E9202"],
  );
  assert.ok(!erased.code.includes("public record Point"));
  assert.ok(erased.code.includes("// struct 'Point' is not emitted by the C# backend yet."));
  assert.ok(erased.code.includes("// enum 'Shape' is not emitted by the C# backend yet."));
  assertWellFormed(erased.code, "erased-types");
});

// ---- 7. the defensive operator path --------------------------------------------------------

test("csharp backend: an operator with no C# mapping is reported", () => {
  const module = structuredClone(hirOf("fn f(a: int, b: int) -> int {\n  a + b\n}\n"));
  const binary = hirNodes(module).find((node) => node.kind === "binary");
  assert.ok(binary, "the fixture must hold a binary expression");
  (binary as unknown as { op: string }).op = "^";
  const result = emitCsModule(module);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E9203"],
  );
  assert.ok(result.code.includes("return SetuRuntime.NONE;"));
});

// ---- 8. name spelling ----------------------------------------------------------------------

test("csharp backend: a Setu name that is a C# keyword is emitted with a trailing underscore", () => {
  const result = compile("fn class(new: int) -> int {\n  new + 1\n}\n\nprint(class(1))\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("public static object? class_(object? new_)"));
  assert.ok(result.code.includes("return SetuRuntime.add(new_, 1L);"));
  // The renaming is applied consistently, so the call site matches the declaration.
  assert.ok(result.code.includes("SetuRuntime.print(class_(1L));"));
  assertWellFormed(result.code, "keyword-names");
});

test("csharp backend: a Setu name that collides with the emitted file's own names is renamed", () => {
  const result = compile("fn Program(SetuRuntime: int) -> int {\n  SetuRuntime\n}\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("public static object? Program_(object? SetuRuntime_)"));
  assert.ok(result.code.includes("return SetuRuntime_;"));
  assertWellFormed(result.code, "reserved-names");
});

// ---- 9. the runtime shim -------------------------------------------------------------------

test("csharp backend: the runtime shim provides the helpers the emitted code calls", () => {
  for (const helper of [
    "NONE",
    "PRINT",
    "Fn",
    "fn",
    "call",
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
    "expectErr",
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
    "noMatch",
    "print",
    "show",
  ]) {
    assert.ok(CS_RUNTIME_SOURCE.includes(helper), `the runtime shim must define ${helper}`);
  }
  // The shim is a static class in the namespace the emitter writes.
  assert.ok(CS_RUNTIME_SOURCE.includes(`public static class ${RUNTIME_NAME}`));
  assert.ok(CS_RUNTIME_SOURCE.includes("public static object? print(params object?[] args)"));
  assert.ok(CS_RUNTIME_SOURCE.includes("public static string show(object? value)"));
  assert.ok(CS_RUNTIME_SOURCE.includes("public static bool eq(object? left, object? right)"));
});
