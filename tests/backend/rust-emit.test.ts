/** WP-087 acceptance test — the Rust backend emitter.
 *
 * The package emits one self-contained Rust source file per HIR module: the runtime shim, the
 * declarations and a `fn main` for the module initialiser. The fixtures live in
 * `tests/fixtures/rust/`:
 *
 *   01-arithmetic.setu     let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, lambdas, an if expression, a pipe, strings
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-statements.setu     a nested block, a for loop over a string, indexing
 *   05-strings.setu        a raw string, a triple-quoted string and a byte literal (text only)
 *   06-types.setu          a struct, an enum, a type alias, a constant, match and enum values
 *   07-unsupported.setu    what this package does not emit, one E91xx diagnostic each
 *
 * **There is no Rust toolchain in the sandbox this package was written in** (and
 * `static.rust-lang.org` is not on its egress allowlist, so one cannot be installed), so the
 * acceptance test is structural: it checks the emitted text for the things `rustc` would reject
 * first — a crate attribute, balanced braces, parentheses and brackets, a `fn main`, and no call
 * to a runtime helper the shim does not define — and it asserts the emitted text of each
 * fixture. The one subtest that would run `rustc` probes `rustc --version` and reports a
 * diagnostic instead of failing when there is no toolchain.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text, its structure, and the toolchain probe;
 *   3. the string literals of 05, which are checked as text;
 *   4. determinism, the runtime option and the emitted declarations;
 *   5. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   6. the defensive paths (E9103, E9105) the current grammar reaches only through a built HIR;
 *   7. name spelling: a Setu name that is a Rust keyword is emitted with a trailing underscore;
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
  emitRustModule,
  RUST_BACKEND_DIAGNOSTIC_RECORDS,
  RUST_EMITTER_LOCALS,
  rustIdent,
  type RustEmitResult,
} from "../../src/backend/rust/emit.js";
import {
  RUNTIME_IMPORT_LINE,
  RUNTIME_NONE,
  RUNTIME_PREFIX,
  RUNTIME_VALUE_TYPE,
  RUST_RUNTIME_SOURCE,
  runtimeDefines,
  runtimeLines,
} from "../../src/backend/rust/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirExpr, HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "rust");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "06-types.setu",
  "07-unsupported.setu",
];

/** The text each fixture's emitted Rust must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    // The signature and the body of the first function: a Setu `int` is an erased `V`.
    "pub fn sum_to(n: &V) -> V {",
    "    let mut total = V::Int(0);",
    "    let mut i = V::Int(0);",
    "    while setu_lt(&i, &n) {",
    "        total = setu_add(&total, &i);",
    "        i = setu_add(&i, &V::Int(1));",
    "    return total;",
    // Setu `==` is structural equality, so it lowers to the shim's `setu_eq`.
    "    } else if setu_eq(&n, &V::Int(0)) {",
    '        return V::Text("negative".to_string());',
    "fn main() {",
    "    setu_print(&[&sum_to(&V::Int(10))])",
  ],
  "02-expressions.setu": [
    "pub fn add(a: &V, b: &V) -> V {",
    "    setu_add(&a, &b)",
    // A plain `fn` is emitted without `pub`.
    "fn double(n: &V) -> V {",
    "    let inc = V::Func(std::rc::Rc::new(move |setu_args: &[&V]| -> V {",
    "        let x = setu_arg(setu_args, 0);",
    "    let big = if setu_gt(&add(&V::Int(1), &V::Int(2)), &V::Int(2)) {",
    "    setu_print(&[&setu_sub(&setu_add(&V::Int(1), &setu_mul(&V::Int(2), &V::Int(3))), &V::Int(4))])",
    "    setu_print(&[&setu_mul(&setu_add(&V::Int(1), &V::Int(2)), &V::Int(3))])",
    "    setu_print(&[&setu_add(&setu_neg(&V::Int(5)), &V::Int(3))])",
    "    setu_print(&[&V::Bool(!setu_truthy(&V::Bool(false)))])",
    '    setu_print(&[&setu_add(&V::Text("setu".to_string()), &V::Text(" forge".to_string()))])',
    "    setu_print(&[&setu_call(&inc, &[&V::Int(5)])])",
    "    setu_print(&[&setu_add(&double(&V::Int(2)), &add(&V::Int(1), &V::Int(1)))])",
    "    setu_print(&[&V::Bool(setu_truthy(&V::Bool(true)) && setu_truthy(&V::Bool(!setu_truthy(&V::Bool(false)))))])",
    "    setu_print(&[&V::Bool(setu_eq(&V::Int(2), &V::Int(2)))])",
    "    setu_print(&[&V::Bool(!setu_eq(&V::Int(2), &V::Int(3)))])",
  ],
  "03-option-result.setu": [
    "pub fn safe_div(a: &V, b: &V) -> V {",
    '        return setu_err(&V::Text("divide by zero".to_string()));',
    "    return setu_ok(&setu_div(&a, &b));",
    "    setu_print(&[&setu_unwrap_or(&safe_div(&V::Int(10), &V::Int(2)), &V::Int(0))])",
    "    setu_print(&[&setu_is_err(&safe_div(&V::Int(1), &V::Int(0)))])",
    "    setu_print(&[&setu_unwrap(&safe_div(&V::Int(6), &V::Int(3)))])",
    "    let maybe = setu_some(&V::Int(7));",
    `    let nothing = ${RUNTIME_NONE};`,
    "    setu_print(&[&setu_is_none(&nothing)])",
    "    setu_print(&[&setu_unwrap_or(&nothing, &V::Int(4))])",
  ],
  "04-statements.setu": [
    '    for ch in setu_iter(&V::Text("abc".to_string())) {',
    "        setu_print(&[&ch])",
    '    setu_print(&[&shout(&V::Text("hi".to_string()))])',
    '    setu_print(&[&setu_index(&V::Text("setu".to_string()), &V::Int(1))])',
    "    {",
    '        let inner = setu_add(&text, &V::Text("!".to_string()));',
    "        out = inner;",
  ],
  "05-strings.setu": [
    '    let raw = V::Text("a\\\\b".to_string());',
    '    let banner = V::Text("\\nline one\\nline two\\n".to_string());',
    "    let b = V::Int(97);",
  ],
  "06-types.setu": [
    "pub struct Point {",
    "    pub x: V,",
    "    pub y: V,",
    "pub enum Colour {",
    "    Red,",
    "    Green,",
    "    Blue,",
    "pub type Pair = V;",
    "pub fn LIMIT() -> V {",
    "    V::Int(10)",
    "pub fn name(colour: &V) -> V {",
    "        let setu_subject: &V = &colour;",
    "        match setu_subject {",
    '            setu_value if setu_is_variant(setu_value, "Colour", "Red") => {',
    '            setu_value if (setu_is_variant(setu_value, "Colour", "Red") || setu_is_variant(setu_value, "Colour", "Green")) => {',
    "            setu_value => {",
    "                let other = setu_value.clone();",
    '            setu_value if setu_is_struct(setu_value, "Point") && setu_eq(&setu_field(setu_value, "x"), &V::Int(0)) => {',
    '                let n = setu_field(setu_value, "y");',
    "            _ => V::None,",
    "            _ => {",
    "                LIMIT()",
    '    setu_print(&[&name(&setu_enum_of("Colour", "Red", &[]))])',
  ],
  "07-unsupported.setu": [
    '// import "std/io" is not mapped by the Rust backend yet.',
    "// trait 'Ord' is not emitted by the Rust backend yet.",
    "// impl 'Ord' is not emitted by the Rust backend yet.",
    "// agent 'reviewer' is not emitted by the Rust backend yet.",
    "// defer is not emitted by the Rust backend yet.",
    "// guard is not emitted by the Rust backend yet.",
    "// try/catch is not emitted by the Rust backend yet.",
    // The rest of the module is still emitted: an `async fn` is an ordinary function.
    "fn fetch(n: &V) -> V {",
    "pub fn unsupported(a: &V) -> V {",
    "    return setu_add(&a, &V::Int(1));",
  ],
};

/** The diagnostic codes each fixture must report, in order. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [],
  "02-expressions.setu": [],
  "03-option-result.setu": [],
  "04-statements.setu": [],
  "05-strings.setu": [],
  "06-types.setu": [],
  "07-unsupported.setu": [
    "E9106",
    "E9101",
    "E9101",
    "E9101",
    "E9102",
    "E9102",
    "E9102",
    "E9102",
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

/** Compile one source text to Rust. */
function compile(source: string): RustEmitResult {
  return emitRustModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): RustEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** The codes of a result's diagnostics, in order. */
function codesOf(result: RustEmitResult): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-rust-emit-"));

/** True when a Rust toolchain is on the PATH: `rustc --version` exits 0. */
function rustToolchain(): boolean {
  try {
    execFileSync("rustc", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Compile one emitted module with the Rust toolchain and return its standard output. */
function runRustc(path: string): string {
  const binary = join(TEMP, "setu_module");
  execFileSync("rustc", ["--edition", "2021", "-o", binary, path], { encoding: "utf8", cwd: TEMP });
  return execFileSync(binary, [], { encoding: "utf8", cwd: TEMP });
}

// ---- a structural check of the emitted Rust ----------------------------------------------------

/** The Rust source with every comment and every string and char literal blanked out, so a brace
 *  inside a string is not counted as a brace. */
function rustCodeOnly(code: string): string {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const ch = code.charAt(i);
    const next = code.charAt(i + 1);
    if (ch === "/" && next === "/") {
      while (i < code.length && code.charAt(i) !== "\n") i += 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < code.length) {
        const current = code.charAt(i);
        if (current === "\\") {
          i += 2;
          continue;
        }
        i += 1;
        if (current === '"') break;
      }
      out += " ";
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** The names the runtime shim defines. */
function shimDefines(): Set<string> {
  return new Set(runtimeDefines());
}

/** The structural problems of one emitted Rust file: what `rustc` would reject before it looked
 *  at a type. An empty list means the source is structurally sound. */
function structuralIssues(code: string, label: string): string[] {
  const issues: string[] = [];
  const bare = rustCodeOnly(code);
  const defined = shimDefines();

  if (!code.endsWith("\n")) issues.push(`${label}: the file must end in a newline`);
  if (code.includes("\r")) issues.push(`${label}: the file must use LF line endings`);

  const first = code
    .split("\n")
    .map((text) => text.trim())
    .find((text) => text.length > 0 && !text.startsWith("//"));
  if (first === undefined || !first.startsWith("#![allow(")) {
    issues.push(`${label}: the first item must be the crate allow attribute, found ${String(first)}`);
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

  if (!/\nfn main\(\) \{\n/.test(code)) issues.push(`${label}: no 'fn main()' in the file`);

  // Every runtime helper the emitted code names is one the shim defines (or one of the locals the
  // emitter itself binds). The scan reads the source with its string literals blanked out, so a
  // Setu string that spells a helper name is not mistaken for a call to it.
  const declarations = code.indexOf("// ---- declarations ----");
  const initialiser = code.indexOf("// ---- module initialiser ----");
  const from = declarations === -1 ? initialiser : declarations;
  const emitted = rustCodeOnly(from === -1 ? "" : code.slice(from));
  for (const match of emitted.matchAll(/\b(setu_[A-Za-z0-9_]*)\b/g)) {
    const name = match[1];
    if (name === undefined) continue;
    if (defined.has(name)) continue;
    if (RUST_EMITTER_LOCALS.includes(name)) continue;
    if (/^setu_p[0-9]+$/.test(name)) continue;
    issues.push(`${label}: '${name}' is not defined by the runtime shim`);
  }

  return issues;
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("rust backend: the fixture inventory", () => {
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

test("rust backend: emitter", async (t) => {
  await t.test("the emitted Rust contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Rust must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("a fixture emits the expected function signature and body", () => {
    const result = emitFixture("01-arithmetic.setu");
    assert.deepEqual(result.diagnostics, []);
    const signature = "pub fn sum_to(n: &V) -> V {";
    assert.ok(result.code.includes(signature));
    // The body, exactly as the emitter writes it, up to the closing brace of the function.
    const start = result.code.indexOf(signature);
    const end = result.code.indexOf("\n}\n", start);
    assert.ok(end > start, "the function must be closed");
    assert.equal(
      result.code.slice(start, end + 2),
      [
        "pub fn sum_to(n: &V) -> V {",
        "    let mut total = V::Int(0);",
        "    let mut i = V::Int(0);",
        "    while setu_lt(&i, &n) {",
        "        total = setu_add(&total, &i);",
        "        i = setu_add(&i, &V::Int(1));",
        "    }",
        "    return total;",
        "}",
      ].join("\n"),
    );
  });

  await t.test("the emitted Rust is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name), []);
    }
    // The shim on its own is the part of the file the emitter does not build line by line.
    assert.ok(RUST_RUNTIME_SOURCE.includes("pub enum V {"));
    assert.equal(runtimeLines().length, RUST_RUNTIME_SOURCE.split("\n").length);
  });

  await t.test("the emitted Rust compiles, when a Rust toolchain is available", (t) => {
    if (!rustToolchain()) {
      t.diagnostic("no Rust toolchain on the PATH: skipped 'rustc' (structural check only)");
      return;
    }
    for (const name of FIXTURE_NAMES) {
      if (name === "07-unsupported.setu") continue;
      const result = emitFixture(name);
      assert.deepEqual(result.diagnostics, [], `${name} must emit with no diagnostic`);
      const path = join(TEMP, `${name.replace(/\.setu$/, "")}.rs`);
      writeFileSync(path, result.code, "utf8");
      runRustc(path);
    }
  });

  await t.test("a module with no top-level statements emits an empty main", () => {
    const result = compile("fn answer() -> int {\n  42\n}\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("fn answer() -> V {\n    V::Int(42)\n}\n"));
    assert.ok(result.code.includes("fn main() {\n}\n"));
    assert.deepEqual(structuralIssues(result.code, "no-init"), []);
  });

  await t.test("a call to a function the module does not declare is reported, not dropped", () => {
    const result = compile("print(mystery(1, 2))\n");
    assert.deepEqual(codesOf(result), ["E9104"]);
    // The arguments are still evaluated, so a call with an effect is not lost.
    assert.ok(result.code.includes('setu_unsupported("mystery", &[&V::Int(1), &V::Int(2)])'));
    assert.deepEqual(structuralIssues(result.code, "unknown-call"), []);
  });

  await t.test("a lambda bound to a name is called through the shim", () => {
    const result = compile(
      "fn apply(f: fn(int) -> int, x: int) -> int {\n  f(x)\n}\n\nlet inc = fn(v: int) { v + 1 }\nprint(apply(inc, 1))\n",
    );
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("fn apply(f: &V, x: &V) -> V {"));
    assert.ok(result.code.includes("    setu_call(&f, &[&x])"));
    assert.ok(
      result.code.includes("    let inc = V::Func(std::rc::Rc::new(move |setu_args: &[&V]| -> V {"),
    );
    assert.ok(result.code.includes("    setu_print(&[&apply(&inc, &V::Int(1))])"));
    assert.deepEqual(structuralIssues(result.code, "closures"), []);
  });

  await t.test("a module function used as a value is a closure over its own parameters", () => {
    const result = compile(
      "fn add(a: int, b: int) -> int {\n  a + b\n}\n\nfn apply(f: fn(int, int) -> int) -> int {\n  f(1, 2)\n}\n\nprint(apply(add))\n",
    );
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("    let setu_p0 = setu_arg(setu_args, 0);"));
    assert.ok(result.code.includes("    let setu_p1 = setu_arg(setu_args, 1);"));
    assert.ok(result.code.includes("    add(&setu_p0, &setu_p1)"));
    assert.deepEqual(structuralIssues(result.code, "fn-value"), []);
  });

  await t.test("a module-level constant is a function of no arguments", () => {
    const result = compile("const LIMIT = 10\n\nfn score(n: int) -> int {\n  n + LIMIT\n}\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("pub fn LIMIT() -> V {\n    V::Int(10)\n}\n"));
    assert.ok(result.code.includes("    setu_add(&n, &LIMIT())"));
    assert.deepEqual(structuralIssues(result.code, "const"), []);
  });

  await t.test("a struct and an enum are emitted as Rust types with erased fields", () => {
    const result = compile(
      "struct Point {\n  x: int\n  y: int\n}\n\nenum Shape {\n  Dot\n  Circle(float)\n}\n",
    );
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("#[derive(Clone)]\npub struct Point {\n    pub x: V,\n    pub y: V,\n}\n"));
    assert.ok(result.code.includes("pub enum Shape {\n    Dot,\n    Circle(V),\n}\n"));
    assert.deepEqual(structuralIssues(result.code, "types"), []);
  });

  await t.test("a match is a Rust match whose arms guard on the shim's tags", () => {
    const result = emitFixture("06-types.setu");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("        match setu_subject {"));
    assert.ok(result.code.includes('            setu_value if setu_eq(setu_value, &V::Int(0)) => {'));
    // A match whose last arm is a name needs no trailing wildcard arm.
    const kindStart = result.code.indexOf("pub fn kind(colour: &V) -> V {");
    const kindEnd = result.code.indexOf("\n}\n", kindStart);
    assert.ok(!result.code.slice(kindStart, kindEnd).includes("_ => V::None,"));
    assert.deepEqual(structuralIssues(result.code, "match"), []);
  });
});

// ---- 3. the string literals ----------------------------------------------------------------

test("rust backend: string literals are emitted in the target's spelling", () => {
  const result = emitFixture("05-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  // A raw string keeps its backslash and loses its `r` prefix.
  assert.ok(result.code.includes('let raw = V::Text("a\\\\b".to_string());'));
  // A triple-quoted string becomes a Rust string literal of its decoded content.
  assert.ok(result.code.includes('let banner = V::Text("\\nline one\\nline two\\n".to_string());'));
  // A byte literal becomes its numeric value.
  assert.ok(result.code.includes("let b = V::Int(97);"));
  // The emitted literals are the values the source wrote.
  const escapes = compile(
    'print("a\\tb")\nprint("caf\\u{e9}")\nprint("x\\x41y")\nprint(r"a\\b")\nprint(\'z\')\n',
  );
  assert.deepEqual(escapes.diagnostics, []);
  assert.ok(escapes.code.includes('setu_print(&[&V::Text("a\\tb".to_string())])'));
  assert.ok(escapes.code.includes('setu_print(&[&V::Text("café".to_string())])'));
  assert.ok(escapes.code.includes('setu_print(&[&V::Text("xAy".to_string())])'));
  assert.ok(escapes.code.includes('setu_print(&[&V::Text("a\\\\b".to_string())])'));
  assert.ok(escapes.code.includes('setu_print(&[&V::Text("z".to_string())])'));
  assert.deepEqual(structuralIssues(escapes.code, "escapes"), []);
});

// ---- 4. determinism and options ------------------------------------------------------------

test("rust backend: the same module emits byte-identical text", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("rust backend: the runtime option", () => {
  const source = "print(1)\n";
  const inlined = emitRustModule(hirOf(source));
  assert.ok(inlined.code.includes("// ---- Setu runtime shim (src/backend/rust/runtime.ts) ----"));
  assert.ok(inlined.code.includes("pub enum V {"));
  assert.ok(!inlined.code.includes(RUNTIME_IMPORT_LINE));

  const separate = emitRustModule(hirOf(source), { runtime: "none" });
  assert.ok(!separate.code.includes("pub enum V {"));
  assert.ok(separate.code.includes(RUNTIME_IMPORT_LINE));
  assert.ok(separate.code.includes("fn main() {\n    setu_print(&[&V::Int(1)]);\n}"));
  // The shim is the same text either way: the option only decides where it is written.
  assert.equal(RUST_RUNTIME_SOURCE.split("\n").length, runtimeLines().length);
});

test("rust backend: a Setu name that is a Rust keyword gets a trailing underscore", () => {
  const result = compile("fn crate(x: int) -> int {\n  x\n}\n\nprint(crate(1))\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("fn crate_(x: &V) -> V {"));
  assert.ok(result.code.includes("setu_print(&[&crate_(&V::Int(1))])"));
  assert.deepEqual(structuralIssues(result.code, "keyword"), []);
  // The rule is a pure function of the name, and it applies to the shim's own prefix too.
  assert.equal(rustIdent("match"), "match_");
  assert.equal(rustIdent("V"), "V_");
  assert.equal(rustIdent("main"), "main_");
  assert.equal(rustIdent(`${RUNTIME_PREFIX}add`), `${RUNTIME_PREFIX}add_`);
  assert.equal(rustIdent("sum_to"), "sum_to");
});

// ---- 5. diagnostics ------------------------------------------------------------------------

test("rust backend: every unsupported construct is reported, never dropped silently", () => {
  const result = emitFixture("07-unsupported.setu");
  assert.deepEqual(codesOf(result), EXPECTED_CODES["07-unsupported.setu"]);
  for (const diagnostic of result.diagnostics) {
    const record = RUST_BACKEND_DIAGNOSTIC_RECORDS[diagnostic.code as "E9101"];
    assert.ok(record !== undefined, `${diagnostic.code} must be a record of the table`);
    assert.equal(diagnostic.title, record.title);
    // The cause names what the compiler saw, in parentheses after the record's own cause.
    assert.ok(diagnostic.cause.startsWith(record.cause));
    assert.ok(diagnostic.cause.includes("("));
    assert.equal(diagnostic.severity, "error");
  }
  // The module is still emitted around the reported constructs.
  assert.deepEqual(structuralIssues(result.code, "unsupported"), []);
});

test("rust backend: the diagnostic table is the E91xx block, and no code is repeated", () => {
  const codes = Object.keys(RUST_BACKEND_DIAGNOSTIC_RECORDS);
  assert.deepEqual(codes, ["E9101", "E9102", "E9103", "E9104", "E9105", "E9106", "E9107"]);
  for (const code of codes) {
    const record = RUST_BACKEND_DIAGNOSTIC_RECORDS[code as "E9101"];
    assert.equal(record.code, code);
    assert.ok(record.title.length > 0 && record.title.length <= 60, `${code}: title length`);
    assert.ok(record.cause.endsWith("."), `${code}: the cause must end in a period`);
    assert.ok(record.fix.endsWith("."), `${code}: the fix must end in a period`);
    assert.ok(record.title.length <= 60);
  }
});

// ---- 6. the defensive paths ----------------------------------------------------------------

/** A span for a node the test builds by hand. */
const SPAN = { start: 0, end: 0 } as const;

/** An HIR module whose initialiser is one expression, for the paths the current grammar reaches
 *  only through a built HIR. */
function moduleWithValue(value: HirExpr): HirModule {
  const block = { kind: "block", span: SPAN, statements: [], value } as const;
  return { kind: "module", name: null, span: SPAN, imports: [], declarations: [], init: block };
}

test("rust backend: an operator with no Rust mapping is E9103", () => {
  const literal = (text: string): HirExpr => ({
    kind: "literal",
    span: SPAN,
    literalKind: "int",
    text,
  });
  const module = moduleWithValue({
    kind: "binary",
    span: SPAN,
    op: "**",
    left: literal("2"),
    right: literal("3"),
  });
  const result = emitRustModule(module);
  assert.deepEqual(codesOf(result), ["E9103"]);
  assert.ok(result.code.includes("let _ = V::None;"));
  assert.deepEqual(structuralIssues(result.code, "E9103"), []);
});

test("rust backend: a pattern with no Rust form is E9105", () => {
  const result = compile(
    "fn pick(n: int) -> int {\n  match n {\n    (1, 2) => 1\n    _ => 2\n  }\n}\n\nprint(pick(1))\n",
  );
  assert.deepEqual(codesOf(result), ["E9105"]);
  // The arm is emitted with a guard that cannot match, so the program still compiles.
  assert.ok(result.code.includes("setu_value if false => {"));
  assert.deepEqual(structuralIssues(result.code, "E9105"), []);
});

test("rust backend: a named argument is E9107 and is emitted positionally", () => {
  const result = compile("fn f(a: int, b: int) -> int {\n  a\n}\n\nprint(f(a: 1, b: 2))\n");
  assert.deepEqual(codesOf(result), ["E9107", "E9107"]);
  assert.ok(result.code.includes("setu_print(&[&f(&V::Int(1), &V::Int(2))])"));
  assert.deepEqual(structuralIssues(result.code, "E9107"), []);
});

test("rust backend: an assignment as a block's value is a statement and a read-back", () => {
  // Rust has no assignment expression, so the assignment is emitted as a statement and the place
  // it writes is the block's tail expression: no diagnostic, and the value is still produced.
  const result = compile("fn bump(n: int) -> int {\n  let mut y = n\n  y = 1\n}\n\nprint(bump(0))\n");
  assert.deepEqual(codesOf(result), []);
  assert.ok(result.code.includes("    let mut y = n.clone();\n    y = V::Int(1);\n    y\n}\n"));
  assert.deepEqual(structuralIssues(result.code, "assign-value"), []);

  // A compound assignment reads the place and writes it back through the shim.
  const compound = compile("fn bump(n: int) -> int {\n  let mut y = n\n  y += 1\n  y\n}\n");
  assert.deepEqual(codesOf(compound), []);
  assert.ok(compound.code.includes("    y = setu_add(&y, &V::Int(1));"));
  assert.deepEqual(structuralIssues(compound.code, "compound"), []);
});

// ---- 7. the runtime shim -------------------------------------------------------------------

test("rust backend: the runtime shim defines every helper the emitted code calls", () => {
  const defined = shimDefines();
  for (const name of [
    "setu_add",
    "setu_sub",
    "setu_mul",
    "setu_div",
    "setu_mod",
    "setu_neg",
    "setu_pos",
    "setu_not",
    "setu_truthy",
    "setu_lt",
    "setu_le",
    "setu_gt",
    "setu_ge",
    "setu_eq",
    "setu_index",
    "setu_index_set",
    "setu_field",
    "setu_field_set",
    "setu_iter",
    "setu_show",
    "setu_print",
    "setu_some",
    "setu_ok",
    "setu_err",
    "setu_is_some",
    "setu_is_none",
    "setu_is_ok",
    "setu_is_err",
    "setu_unwrap",
    "setu_unwrap_or",
    "setu_unwrap_or_else",
    "setu_unwrap_err",
    "setu_expect",
    "setu_call",
    "setu_arg",
    "setu_enum_of",
    "setu_is_variant",
    "setu_is_struct",
    "setu_unsupported",
    "setu_method_call",
    "setu_fail",
  ]) {
    assert.ok(defined.has(name), `the shim must define ${name}`);
  }
  assert.ok(defined.has(RUNTIME_VALUE_TYPE), "the shim must define the value type");
  assert.ok(defined.has("SetuFn"), "the shim must define the function-value type");
  // Every helper the emitter's own text names is a helper the shim defines: a helper the emitter
  // calls and the shim does not define is a Rust compile error, so it is checked here.
  const emitter = readFileSync(
    join(here, "..", "..", "..", "src", "backend", "rust", "emit.ts"),
    "utf8",
  );
  for (const match of emitter.matchAll(/`(setu_[a-z_]+)\(/g)) {
    const name = match[1];
    if (name === undefined) continue;
    assert.ok(defined.has(name), `emit.ts names ${name}, which the shim must define`);
  }
});
