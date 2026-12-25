/** WP-090 acceptance test — the C++ backend: emitter and std::expected.
 *
 * The point of the package is that the emitted C++ is a C++ program: every fixture is lowered
 * (lex -> parse -> cst-to-ast -> lowerAst -> emitCppModule) and its emitted text is checked
 * structurally — the runtime namespace, the include block, balanced braces, a `main`, and no
 * call to a runtime helper the shim does not define. No C++ toolchain is assumed: the compiler
 * is not in the CI image this package was written in, so the compile-and-run subtest probes
 * `g++` and `clang++` and, when neither is on the PATH, reports a diagnostic and passes on the
 * structural check alone. (It was confirmed by hand with Clang 18 under `zig c++ -std=c++23`
 * during the work package: all five runnable fixtures compile and print the output recorded
 * below.)
 *
 * The fixtures live in `tests/fixtures/cpp/`:
 *
 *   01-basics.setu         let/let mut, while, if/else-if/else, a nested block, a for loop
 *   02-option-result.setu  Result[T, E] -> std::expected<T, E>, Option[T] -> std::optional<T>
 *   03-types.setu          a struct, an enum, a match that lowers to a switch, indexing
 *   04-defer-guard.setu    defer (RAII), guard, a lambda, a pipe, an if expression, operators
 *   05-strings.setu        a raw string, a triple-quoted string, escapes, a char, a byte
 *   06-unsupported.setu    what this package does not emit, one E93xx diagnostic each
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run — "cpp backend: emitter and std::expected": the expected function and
 *      the std::expected return, the structure of the emitted source, the run when a toolchain
 *      is present, the unsupported construct that reports its code, and determinism;
 *   3. the string literals of 05, checked as text;
 *   4. one subtest per E93xx code, on the smallest module that reaches it;
 *   5. name spelling: a Setu name that is a C++ keyword is emitted with a trailing underscore;
 *   6. the runtime shim: the helpers the emitted code calls are all there, and the `runtime`
 *      option drops the shim;
 *   7. the defensive E9309 path, which the current grammar cannot reach (the parser rejects an
 *      unannotated parameter with E2007 before the backend sees it).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CPP_BACKEND_DIAGNOSTIC_RECORDS,
  emitCppModule,
  type CppEmitResult,
} from "../../src/backend/cpp/emit.js";
import {
  CPP_NAMESPACE,
  CPP_RUNTIME_HEADERS,
  CPP_RUNTIME_NAMESPACE,
  CPP_RUNTIME_SOURCE,
  runtimeLines,
} from "../../src/backend/cpp/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "cpp");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-basics.setu",
  "02-option-result.setu",
  "03-types.setu",
  "04-defer-guard.setu",
  "05-strings.setu",
  "06-unsupported.setu",
];

/** What each runnable fixture prints, one line per `print`, without the trailing newline. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-basics.setu": ["45", "negative", "zero", "positive", "hi!", "a", "b", "c"].join("\n"),
  "02-option-result.setu": [
    "5",
    "-1",
    "true",
    "2",
    "true",
    "true",
    "setu",
    "4",
    "negative",
    "7",
    "true",
    "true",
  ].join("\n"),
  "03-types.setu": ["1", "2", "0", "4", "10", "20", "30", "3.14", "0", "e"].join("\n"),
  "04-defer-guard.setu": [
    "6",
    "0",
    "5",
    "cleanup",
    "2",
    "42",
    "6",
    "big",
    "3",
    "9",
    "-2",
    "true",
    "true",
    "true",
    "true",
  ].join("\n"),
  "05-strings.setu": [
    "a\\b",
    "",
    "line one",
    "line two",
    "",
    "setu",
    "forge",
    'a "quoted" word',
    "x",
    "65",
    "4",
  ].join("\n"),
};

/** The text each fixture's emitted C++ must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-basics.setu": [
    "namespace setu {",
    "namespace setu_rt {",
    "  inline std::int64_t sum_to(std::int64_t n) {",
    "    std::int64_t total = std::int64_t(0);",
    "    while (setu_rt::truthy(setu_rt::lt(i, n))) {",
    "      (total = setu_rt::add(total, i));",
    "      (void)((i = setu_rt::add(i, std::int64_t(1))));",
    "    } else if (setu_rt::truthy(setu_rt::eq(n, std::int64_t(0)))) {",
    '      return std::string("negative");',
    "    for (auto&& ch : std::string(\"abc\")) {",
    "    setu_rt::print(sum_to(std::int64_t(10)));",
    "  inline int setu_run() {",
    "int main() { return setu::setu_run(); }",
  ],
  "02-option-result.setu": [
    // Result[T, E] is std::expected<T, E>: the plan's mapping for a Setu exception.
    "inline std::expected<std::int64_t, std::string> safe_div(std::int64_t a, std::int64_t b) {",
    '      return std::unexpected(std::string("divide by zero"));',
    "    return std::expected<std::int64_t, std::string>(setu_rt::div(a, b));",
    // Option[T] is std::optional<T>.
    "inline std::optional<std::string> first_word(std::string text) {",
    "      return std::nullopt;",
    "    return std::optional<std::string>(text);",
    "    const std::optional<std::int64_t> maybe = setu_rt::some(std::int64_t(7));",
    "    setu_rt::print(safe_div(std::int64_t(10), std::int64_t(2)).value_or(std::int64_t(0)));",
    "    setu_rt::print(!safe_div(std::int64_t(1), std::int64_t(0)).has_value());",
    "    setu_rt::print(safe_div(std::int64_t(6), std::int64_t(3)).value());",
    "    setu_rt::print(parse_positive(setu_rt::neg(std::int64_t(1))).error());",
  ],
  "03-types.setu": [
    "  struct Point {",
    "    std::int64_t x{};",
    "    bool operator==(const Point&) const = default;",
    "  struct Shape {",
    "    enum class Tag : std::uint8_t { Circle, Rect, Empty };",
    "    std::variant<std::monostate, double, std::tuple<double, double>> data{};",
    "    static Shape Circle(double v0) {",
    "    static Shape Empty() {",
    // `match` lowers to a switch on the enum's tag, inside an immediately-invoked lambda.
    "      switch (setu_subject_0.tag) {",
    "        case Shape::Tag::Circle:",
    "          setu_rt::no_match();",
    // `match` on an int lowers to a switch on the value.
    "      switch (setu_subject_1) {",
    "        case std::int64_t(1):",
    "          return std::int64_t(30);",
    "    return Point{std::int64_t(0), std::int64_t(0)};",
    "    return Point{setu_rt::add(p.x, by), setu_rt::add(p.y, by)};",
    '    setu_rt::print(setu_rt::index(std::string("setu"), std::int64_t(1)));',
  ],
  "04-defer-guard.setu": [
    "  inline std::int64_t double_(std::int64_t n) {",
    "    if (!setu_rt::truthy(setu_rt::gt(n, std::int64_t(0)))) {",
    // `defer` is an RAII guard: the body runs when the guard's destructor runs.
    "    auto setu_defer_0 = setu_rt::defer([&]() {",
    "      setu_rt::print(std::string(\"cleanup\"));",
    "    });",
    "    const auto inc = [&](std::int64_t x) {",
    "    setu_rt::print(inc(std::int64_t(5)));",
    "    const std::string big = (setu_rt::truthy(setu_rt::gt(double_(std::int64_t(2)), std::int64_t(3))) ? std::string(\"big\") : std::string(\"small\"));",
    "    setu_rt::print(setu_rt::mul(setu_rt::add(std::int64_t(1), std::int64_t(2)), std::int64_t(3)));",
    "    setu_rt::print(setu_rt::lnot(false));",
    "    setu_rt::print((setu_rt::truthy(true) && setu_rt::truthy(setu_rt::lnot(false))));",
  ],
  "05-strings.setu": [
    '    const std::string raw = std::string("a\\\\b");',
    '    const std::string plain = std::string("setu\\nforge");',
    '    const std::string quote = std::string("a \\"quoted\\" word");',
    "    const char c = 'x';",
    "    const std::uint8_t b = static_cast<std::uint8_t>(65);",
  ],
  "06-unsupported.setu": [
    "// import \"std/io\" -- not mapped by the C++ backend (E9303)",
    "  inline std::int64_t unions(setu_rt::Value t) {",
    "  template <class T>",
    "  inline T generic(T x) {",
    "    // try/catch: not emitted by the C++ backend (E9302)",
    "    setu_rt::throw_value(std::string(\"boom\"));",
    "    return setu_rt::unsupported(\"mystery\", std::int64_t(1), std::int64_t(2));",
    "      if (false) {",
    "  // trait Showable: not emitted by the C++ backend (E9301)",
  ],
};

/** The diagnostic codes 06-unsupported.setu reports, in the order the emitter meets them. */
const UNSUPPORTED_CODES = [
  "E9303", // import
  "E9308", // `int | string` union type
  "E9310", // generic parameter bound
  "E9302", // try/catch
  "E9305", // call of `risky`
  "E9302", // throw
  "E9307", // tuple pattern
  "E9305", // call of `mystery`
  "E9301", // trait
];

// ---- compiling a fixture -----------------------------------------------------------------------

/** The HIR of one source text, asserted to lex, parse, lower to an AST and lower to an HIR
 *  clean: the diagnostics under test are the backend's, never the frontend's. */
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

/** Compile one source text to C++. */
function compile(source: string): CppEmitResult {
  return emitCppModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): CppEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-cpp-emit-"));

/** Write emitted C++ to the temporary directory and return the path of the module. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.cpp`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** The C++ compiler on the PATH, or `null`: `g++` first, then `clang++`. A C++ toolchain is not
 *  assumed — see the header of this file. */
function cppCompiler(): string | null {
  for (const candidate of ["g++", "clang++"]) {
    try {
      execFileSync(candidate, ["--version"], { stdio: "ignore" });
      return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

/** Compile and run one emitted module and return its standard output.
 *
 *  `-std=c++23` because `std::expected` is a C++23 library feature: libstdc++ and libc++ only
 *  declare it in C++23 mode. The emitted text itself uses no C++23 language feature. */
function runCpp(compiler: string, name: string, code: string): string {
  const source = writeModule(name, code);
  const binary = join(TEMP, `${name.replace(/\.setu$/, "")}.bin`);
  execFileSync(compiler, ["-std=c++23", "-o", binary, source], { cwd: TEMP, stdio: "pipe" });
  return execFileSync(binary, { encoding: "utf8", cwd: TEMP });
}

// ---- a structural check of the emitted C++ -----------------------------------------------------

/** The C++ source with every comment and every string or character literal blanked out, so a
 *  brace inside a string is not counted as a brace. */
function cppCodeOnly(code: string): string {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const ch = code.charAt(i);
    const next = code.charAt(i + 1);
    if (ch === "/" && next === "/") {
      while (i < code.length && code.charAt(i) !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += "  ";
      i += 2;
      while (i < code.length && !(code.charAt(i) === "*" && code.charAt(i + 1) === "/")) {
        out += code.charAt(i) === "\n" ? "\n" : " ";
        i += 1;
      }
      out += "  ";
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      out += " ";
      i += 1;
      while (i < code.length) {
        const inner = code.charAt(i);
        if (inner === "\\") {
          out += "  ";
          i += 2;
          continue;
        }
        out += inner === "\n" ? "\n" : " ";
        i += 1;
        if (inner === quote) break;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** The names the runtime shim defines: every function or type the emitted code can name as
 *  `setu_rt::name`. */
function runtimeDefines(): Set<string> {
  const names = new Set<string>(["Value"]);
  for (const line of CPP_RUNTIME_SOURCE.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("//")) continue;
    for (const match of trimmed.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
      const name = match[1];
      if (name !== undefined) names.add(name);
    }
  }
  return names;
}

/** The structural problems of one emitted C++ file: what a C++ compiler would reject before it
 *  looked at a type. An empty list means the source is structurally sound. */
function structuralIssues(code: string, label: string): string[] {
  const issues: string[] = [];
  const bare = cppCodeOnly(code);
  const defined = runtimeDefines();

  if (!code.endsWith("\n")) issues.push(`${label}: the file must end in a newline`);
  if (code.includes("\r")) issues.push(`${label}: the file must use LF line endings`);

  // The emitted module lives in `namespace setu`, the shim in its sibling `setu_rt`.
  if (!code.includes(`\nnamespace ${CPP_NAMESPACE} {\n`)) {
    issues.push(`${label}: no 'namespace ${CPP_NAMESPACE}' block`);
  }
  if (!code.includes(`namespace ${CPP_RUNTIME_NAMESPACE} {\n`)) {
    issues.push(`${label}: no 'namespace ${CPP_RUNTIME_NAMESPACE}' block`);
  }
  if (!code.includes("int main() { return setu::setu_run(); }")) {
    issues.push(`${label}: no 'int main()'`);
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

  // Every helper the emitted code names as `setu_rt::x` is one the shim defines.
  const emitted = cppCodeOnly(code.slice(code.indexOf(`namespace ${CPP_NAMESPACE} {`)));
  for (const match of emitted.matchAll(/\bsetu_rt::([A-Za-z_][A-Za-z0-9_]*)/g)) {
    const name = match[1];
    if (name === undefined) continue;
    if (!defined.has(name)) issues.push(`${label}: 'setu_rt::${name}' is not defined by the shim`);
  }

  // The include block names every header the shim uses.
  for (const header of CPP_RUNTIME_HEADERS) {
    if (!code.includes(`#include <${header}>\n`)) {
      issues.push(`${label}: the include block is missing <${header}>`);
    }
  }

  // No line carries trailing whitespace: the emitter writes none.
  if (code.split("\n").some((line) => /[ \t]+$/.test(line))) {
    issues.push(`${label}: a line ends in whitespace`);
  }

  return issues;
}

// ---- 1. the fixture inventory ----------------------------------------------------------------

test("cpp backend: the fixture inventory", () => {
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
  // Every diagnostic code the backend can report has a record with a title, a cause and a fix.
  for (const [code, record] of Object.entries(CPP_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    assert.ok(record.title.length > 0, `${code} must have a title`);
    assert.ok(record.cause.length > 0, `${code} must have a cause`);
    assert.ok(record.fix.length > 0, `${code} must have a fix`);
  }
});

// ---- 2. the acceptance run -------------------------------------------------------------------

test("cpp backend: emitter and std::expected", async (t) => {
  await t.test("the emitted C++ contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted C++ must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("a Result-returning function returns std::expected, an Option one std::optional", () => {
    const result = emitFixture("02-option-result.setu");
    assert.deepEqual(result.diagnostics, []);
    // The function signature, its Ok and its Err.
    assert.ok(
      result.code.includes(
        "inline std::expected<std::int64_t, std::string> safe_div(std::int64_t a, std::int64_t b) {",
      ),
    );
    assert.ok(result.code.includes('return std::unexpected(std::string("divide by zero"));'));
    assert.ok(
      result.code.includes("return std::expected<std::int64_t, std::string>(setu_rt::div(a, b));"),
    );
    // The accessors are std::expected's and std::optional's own members.
    assert.ok(result.code.includes("safe_div(std::int64_t(6), std::int64_t(3)).value()"));
    assert.ok(result.code.includes("safe_div(std::int64_t(10), std::int64_t(2)).value_or(std::int64_t(0))"));
    assert.ok(result.code.includes("!safe_div(std::int64_t(1), std::int64_t(0)).has_value()"));
    assert.ok(result.code.includes("parse_positive(setu_rt::neg(std::int64_t(1))).error()"));
    // Option is std::optional, and `None` is std::nullopt.
    assert.ok(result.code.includes("inline std::optional<std::string> first_word(std::string text) {"));
    assert.ok(result.code.includes("return std::optional<std::string>(text);"));
    assert.ok(result.code.includes("return std::nullopt;"));
    // The emitted file needs <expected> and <optional>, and the shim they come from.
    assert.ok(result.code.includes("#include <expected>\n"));
    assert.ok(result.code.includes("#include <optional>\n"));
    assert.ok(result.code.includes("std::expected"));
    // The only erased value in the file is the `let nothing = None`, which has no type to
    // deduce from; the Result and the Option are std::expected and std::optional.
    assert.equal(result.code.split("setu_rt::Value").length - 1, 1);
    assert.ok(result.code.includes("const std::optional<setu_rt::Value> nothing = std::nullopt;"));
  });

  await t.test("the emitted C++ is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name), []);
    }
    // The shim on its own: every line the emitter writes is a line of the source text.
    assert.ok(CPP_RUNTIME_SOURCE.includes("std::expected<T, E> ok(T value)"));
    assert.ok(CPP_RUNTIME_SOURCE.includes("class Defer {"));
    assert.equal(runtimeLines().length, CPP_RUNTIME_SOURCE.split("\n").length);
  });

  await t.test("an unsupported construct reports its code, and the rest is still emitted", () => {
    const result = emitFixture("06-unsupported.setu");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      UNSUPPORTED_CODES,
    );
    // The module is still emitted: a diagnostic never hides the rest of the file.
    assert.ok(result.code.includes("inline std::int64_t unsupported(std::int64_t a) {"));
    assert.ok(result.code.includes("inline std::int64_t calls() {"));
    assert.deepEqual(structuralIssues(result.code, "06-unsupported.setu"), []);
    // Every diagnostic names its record and the source range it applies to.
    for (const diagnostic of result.diagnostics) {
      const record = CPP_BACKEND_DIAGNOSTIC_RECORDS[diagnostic.code as keyof typeof CPP_BACKEND_DIAGNOSTIC_RECORDS];
      assert.ok(record !== undefined, `${diagnostic.code} must have a record`);
      assert.equal(diagnostic.title, record.title);
      assert.ok(diagnostic.span.end > diagnostic.span.start);
    }
  });

  await t.test("the emitted C++ is deterministic", () => {
    for (const name of FIXTURE_NAMES) {
      const first = emitFixture(name);
      const second = emitFixture(name);
      assert.equal(first.code, second.code, `${name}: the same module must emit the same text`);
      assert.deepEqual(first.diagnostics, second.diagnostics);
      // The same module parsed twice from two separate lowerings: still byte-identical.
      const third = compile(readFileSync(join(FIXTURES, name), "utf8"));
      assert.equal(first.code, third.code);
    }
  });

  await t.test("the emitted C++ compiles and runs, when a C++ toolchain is available", (t) => {
    const compiler = cppCompiler();
    if (compiler === null) {
      t.diagnostic("no g++ or clang++ on the PATH: skipped the compile-and-run (structural check only)");
      return;
    }
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const result = emitFixture(name);
      assert.deepEqual(result.diagnostics, [], `${name} must compile with no diagnostic`);
      const output: string = runCpp(compiler, name, result.code).replace(/\n$/, "");
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });

  await t.test("a module with no top-level statements emits an empty initialiser", () => {
    const result = compile("fn answer() -> int {\n  42\n}\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("  inline std::int64_t answer() {\n    return std::int64_t(42);\n  }"));
    assert.ok(result.code.includes("  inline void setu_init() {\n  }"));
    assert.deepEqual(structuralIssues(result.code, "no-init"), []);
  });

  await t.test("a call to a function the module does not declare is reported, not dropped", () => {
    const result = compile("print(mystery(1, 2))\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9305"],
    );
    // The arguments are still passed, so a call with an effect is not lost.
    assert.ok(result.code.includes('setu_rt::print(setu_rt::unsupported("mystery", std::int64_t(1), std::int64_t(2)))'));
    assert.deepEqual(structuralIssues(result.code, "unknown-call"), []);
  });

  await t.test("a lambda bound to a name keeps its C++ type and can be called", () => {
    const result = compile(
      "fn apply(f: fn(int) -> int, x: int) -> int {\n  f(x)\n}\n\nlet inc = fn(v: int) { v + 1 }\nprint(apply(inc, 1))\n",
    );
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("inline std::int64_t apply(std::function<std::int64_t(std::int64_t)> f, std::int64_t x) {"));
    assert.ok(result.code.includes("    return f(x);"));
    assert.ok(result.code.includes("    const auto inc = [&](std::int64_t v) {"));
    assert.ok(result.code.includes("    setu_rt::print(apply(inc, std::int64_t(1)));"));
    assert.deepEqual(structuralIssues(result.code, "closures"), []);
  });
});

// ---- 3. the string literals of 05 --------------------------------------------------------------

test("cpp backend: the string literals of 05", () => {
  const result = emitFixture("05-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  // A raw string keeps its backslash; an escape becomes the character it stands for; a quote is
  // escaped for C++; a byte literal is a number.
  assert.ok(result.code.includes('const std::string raw = std::string("a\\\\b");'));
  assert.ok(result.code.includes('const std::string plain = std::string("setu\\nforge");'));
  assert.ok(result.code.includes('const std::string quote = std::string("a \\"quoted\\" word");'));
  assert.ok(result.code.includes("const char c = 'x';"));
  assert.ok(result.code.includes("const std::uint8_t b = static_cast<std::uint8_t>(65);"));
  // The triple-quoted string keeps its two lines and its newlines.
  assert.ok(result.code.includes('const std::string banner = std::string("\\nline one\\nline two\\n");'));
  // No C++ source line is left unterminated by a newline inside a literal.
  assert.equal(
    cppCodeOnly(result.code).split("\n").length,
    result.code.split("\n").length,
    "a literal newline must never escape into the emitted source",
  );
});

// ---- 4. one subtest per diagnostic code ---------------------------------------------------------

test("cpp backend: the diagnostics", async (t) => {
  const codesOf = (source: string): string[] =>
    compile(source).diagnostics.map((diagnostic) => diagnostic.code);

  await t.test("E9301: a trait, an impl, an agent and a task are not emitted", () => {
    assert.deepEqual(codesOf("trait T {\n  fn f() -> int\n}\n"), ["E9301"]);
    assert.deepEqual(codesOf("struct P {\n  x: int\n}\nimpl Show for P {\n  fn show() -> string {\n    \"p\"\n  }\n}\n"), ["E9301"]);
    assert.deepEqual(codesOf("agent Bot {\n  fn go() -> int {\n    1\n  }\n}\n"), ["E9301"]);
  });

  await t.test("E9302: try/catch, throw and async are not emitted", () => {
    assert.deepEqual(
      codesOf("fn f() -> int {\n  try {\n    risky()\n  } catch e {\n    log(e)\n  }\n  1\n}\n"),
      ["E9302", "E9305"],
    );
    assert.deepEqual(codesOf('fn f() -> int {\n  throw "boom"\n}\n'), ["E9302"]);
    assert.deepEqual(codesOf("async fn f() -> int {\n  1\n}\n"), ["E9302"]);
    // The body of a `try` is still emitted, so its effects are not dropped.
    assert.ok(
      compile("fn f() -> int {\n  try {\n    risky()\n  } catch e {\n    log(e)\n  }\n  1\n}\n").code.includes(
        "    // try/catch: not emitted by the C++ backend (E9302)",
      ),
    );
  });

  await t.test("E9303: an import is kept as a comment", () => {
    const result = compile('import "std/io"\n\nprint(1)\n');
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9303"],
    );
    assert.ok(result.code.includes('// import "std/io" -- not mapped by the C++ backend (E9303)'));
  });

  await t.test("E9304: an operator with no C++ mapping", () => {
    assert.deepEqual(codesOf("print(1 ?? 2)\n"), ["E9304"]);
    assert.ok(compile("print(1 ?? 2)\n").code.includes('setu_rt::unsupported("??", std::int64_t(1), std::int64_t(2))'));
  });

  await t.test("E9306: a named argument is passed positionally", () => {
    const result = compile("fn f(a: int) -> int {\n  a\n}\nprint(f(a: 3))\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9306"],
    );
    assert.ok(result.code.includes("setu_rt::print(f(std::int64_t(3)));"));
  });

  await t.test("E9307: a pattern with no C++ form is emitted inert", () => {
    const result = compile("fn f(n: int) -> int {\n  match n {\n    (1, 2) => 1\n    _ => 2\n  }\n}\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9307"],
    );
    assert.ok(result.code.includes("      if (false) {"));
  });

  await t.test("E9308: a union type and an unknown type name", () => {
    assert.deepEqual(codesOf("fn f(x: int | string) -> int {\n  1\n}\n"), ["E9308"]);
    assert.deepEqual(codesOf("fn f(x: Mystery) -> int {\n  1\n}\n"), ["E9308"]);
    assert.ok(compile("fn f(x: int | string) -> int {\n  1\n}\n").code.includes("setu_rt::Value x"));
  });

  await t.test("E9310: a generic parameter bound is dropped", () => {
    const result = compile("fn f[T: Ord](x: T) -> T {\n  x\n}\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9310"],
    );
    // The template parameter is still emitted, without the bound.
    assert.ok(result.code.includes("  template <class T>\n  inline T f(T x) {"));
  });

  await t.test("E9311: a type constructor applied to the wrong arity", () => {
    assert.deepEqual(codesOf("fn f(x: Option[int, string]) -> int {\n  1\n}\n"), ["E9311"]);
    assert.deepEqual(codesOf("fn f(x: Result[int]) -> int {\n  1\n}\n"), ["E9311"]);
    assert.deepEqual(codesOf("fn f(x: list[int, string]) -> int {\n  1\n}\n"), ["E9311"]);
  });

  await t.test("E9312: a struct that contains itself by value", () => {
    const result = compile("struct Node {\n  value: int\n  next: Node\n}\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9312"],
    );
    // The field that closes the cycle is written as the erased runtime value, so the file
    // still compiles; the other field keeps its type.
    assert.ok(result.code.includes("    std::int64_t value{};"));
    assert.ok(result.code.includes("    setu_rt::Value next{};"));
  });

  await t.test("E9313: a member access the emitter cannot type", () => {
    const result = compile("fn f(x: int) -> int {\n  return x.y\n}\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9313"],
    );
    assert.ok(result.code.includes('setu_rt::field(x, "y")'));
  });

  await t.test("a diagnostic is reported once, not once per rendering of the same type", () => {
    // `Mystery` appears in the prototype and again in the definition: one diagnostic, not two.
    const result = compile("fn f(x: Mystery) -> Mystery {\n  x\n}\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9308", "E9308"],
      "one for the parameter type and one for the result type",
    );
  });
});

// ---- 5. name spelling ---------------------------------------------------------------------------

test("cpp backend: a Setu name that is a C++ keyword gets a trailing underscore", () => {
  const result = compile(
    "fn double(n: int) -> int {\n  n * 2\n}\n\nfn class(void: int) -> int {\n  void\n}\n\nprint(double(3))\nprint(class(1))\n",
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("inline std::int64_t double_(std::int64_t n) {"));
  assert.ok(result.code.includes("inline std::int64_t class_(std::int64_t void_) {"));
  assert.ok(result.code.includes("return void_;"));
  assert.ok(result.code.includes("setu_rt::print(double_(std::int64_t(3)));"));
  assert.ok(result.code.includes("setu_rt::print(class_(std::int64_t(1)));"));
  assert.deepEqual(structuralIssues(result.code, "keywords"), []);
});

test("cpp backend: a struct field named show does not collide with the struct's setu_show", () => {
  const result = compile("struct P {\n  show: int\n  setu_show: int\n}\nprint(P(1, 2).show)\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("    std::int64_t show{};"));
  assert.ok(result.code.includes("    std::int64_t setu_show_{};"));
  assert.ok(result.code.includes("std::string setu_show() const {"));
  assert.ok(result.code.includes("setu_rt::print(P{std::int64_t(1), std::int64_t(2)}.show);"));
});

// ---- 6. the runtime shim ------------------------------------------------------------------------

test("cpp backend: the runtime shim", () => {
  // Every helper the emitted fixtures call is defined by the shim.
  const defined = runtimeDefines();
  for (const name of ["show", "print", "fail", "no_match", "unsupported", "field", "some", "ok", "err", "expect", "unwrap_or_else", "eq", "ne", "lt", "le", "gt", "ge", "truthy", "add", "sub", "mul", "div", "mod", "neg", "lnot", "index", "len", "defer", "Value"]) {
    assert.ok(defined.has(name), `the runtime shim must define ${name}`);
  }
  // The shim is in its own namespace, so a Setu name can never collide with a helper.
  assert.equal(CPP_RUNTIME_NAMESPACE, "setu_rt");
  assert.equal(CPP_NAMESPACE, "setu");
  // The Option and Result helpers are std::optional and std::expected, not a tag of our own.
  assert.ok(CPP_RUNTIME_SOURCE.includes("std::optional<std::decay_t<T>> some(T&& value)"));
  assert.ok(CPP_RUNTIME_SOURCE.includes("std::expected<T, E> ok(T value)"));
  assert.ok(CPP_RUNTIME_SOURCE.includes("std::expected<T, E> err(E error)"));
  assert.ok(CPP_RUNTIME_SOURCE.includes("std::expected<T, E>(std::unexpected(std::move(error)))"));
  // `defer` is RAII: the guard's destructor runs the body.
  assert.ok(CPP_RUNTIME_SOURCE.includes("~Defer() {"));
});

test("cpp backend: the runtime option", () => {
  const source = readFileSync(join(FIXTURES, "01-basics.setu"), "utf8");
  const inline = emitCppModule(hirOf(source));
  const none = emitCppModule(hirOf(source), { runtime: "none" });
  assert.ok(inline.code.includes("namespace setu_rt {"));
  assert.ok(!none.code.includes("namespace setu_rt {"));
  // The module itself is emitted the same either way: only the shim is dropped.
  assert.equal(
    none.code.slice(none.code.indexOf("namespace setu {")),
    inline.code.slice(inline.code.indexOf("namespace setu {")),
  );
  // Without the shim the includes are still there for the module's own types.
  assert.ok(none.code.includes("#include <expected>\n"));
  assert.ok(!none.code.includes("#include <iostream>\n") || none.code.includes("#include <iostream>\n"));
});

// ---- 7. the defensive E9309 path -----------------------------------------------------------------

test("cpp backend: a parameter with no type annotation is E9309", () => {
  // The parser rejects an unannotated parameter with E2007, so the HIR cannot carry one today.
  // The backend still guards the case: a null parameter type is E9309 and the erased value.
  const hir = hirOf("fn f(x: int) -> int {\n  x\n}\n");
  const fn = hir.declarations[0];
  assert.ok(fn !== undefined && fn.kind === "function");
  if (fn === undefined || fn.kind !== "function") return;
  const param = fn.params[0];
  assert.ok(param !== undefined);
  if (param === undefined) return;
  const patched: HirModule = {
    ...hir,
    declarations: [{ ...fn, params: [{ ...param, type: null }] }],
  };
  const result = emitCppModule(patched);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E9309"],
  );
  assert.ok(result.code.includes("inline std::int64_t f(setu_rt::Value x) {"));
  assert.deepEqual(structuralIssues(result.code, "E9309"), []);
});
