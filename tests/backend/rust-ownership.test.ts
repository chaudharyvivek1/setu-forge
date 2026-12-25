/** WP-088 acceptance test — the Rust backend's ownership and Arc mapping.
 *
 * The package gives the Rust backend the ownership mapping the plan names (BACK-006: "uses
 * Arc<Mutex<T>> for Shared"): a Setu `Shared[T]` (LANG-081) becomes `V::Shared(Arc<Mutex<V>>)` —
 * or `V::Local(Rc<RefCell<V>>)` with `shared: "rc"` — and a borrow the ownership checker records
 * (PASS-012: `x.borrow()` / `x.borrow_mut()` and their free-call forms) becomes a Rust reference
 * where it can. The mapping lives in `src/backend/rust/ownership.ts`, in the shape the Go, Java
 * and Kotlin backends use for their concurrency tables.
 *
 * The fixtures live in `tests/fixtures/rust-ownership/`:
 *
 *   01-shared-arc.setu     Shared.new(v) and a shared read: the Arc<Mutex<V>> form
 *   02-borrow.setu         a borrow as an argument (the reference &x), bound to a name, in an operand
 *   03-shared-place.setu   a Shared[T] parameter and let: a shared borrow reads under the lock
 *   04-shared-rc.setu      the same shared value with shared: "rc": Rc<RefCell<V>>
 *   05-unsupported.setu    what the mapping does not emit, one diagnostic each
 *
 * ## No Rust toolchain here
 *
 * `rustc` is not in the sandbox this package was written in, so the acceptance test is structural:
 * it asserts the emitted text, the shape of the emitted source (a crate attribute, balanced
 * braces, a `fn main`, no runtime helper the shim does not define) and the mapping table. The one
 * subtest that runs `rustc` probes `rustc --version` and reports a diagnostic instead of failing
 * when there is no toolchain; CI has one and compiles the fixtures there.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text and the structure of the emitted source;
 *   3. the mapping table, in data form and as the comment block the emitted file carries;
 *   4. the shared value: the Arc form, the Rc form, and the ownership option;
 *   5. the borrow: the reference at an argument, the clone bound to a name, the shared read;
 *   6. diagnostics: what the mapping does not emit is reported, never dropped silently;
 *   7. determinism and the runtime shim.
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
  type RustEmitOptions,
  type RustEmitResult,
} from "../../src/backend/rust/emit.js";
import {
  BORROW_HELPER,
  BORROW_METHOD,
  BORROW_MUT_HELPER,
  BORROW_MUT_METHOD,
  RUST_OWNERSHIP_MAPPING,
  SHARED_ARC_TYPE,
  SHARED_CONSTRUCTOR_METHOD,
  SHARED_CONSTRUCTOR_OBJECT,
  SHARED_LOCAL_HELPER,
  SHARED_NEW_HELPER,
  SHARED_READ_HELPER,
  SHARED_RC_TYPE,
  formatRustOwnershipTable,
  rustBorrowRef,
  rustBorrowValue,
  rustOwnershipCommentLines,
  rustSharedNew,
  rustSharedType,
  rustSharedVariant,
  type RustOwnershipMapping,
} from "../../src/backend/rust/ownership.js";
import {
  RUNTIME_VALUE_TYPE,
  RUST_RUNTIME_SOURCE,
  runtimeDefines,
  runtimeLines,
} from "../../src/backend/rust/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "rust-ownership");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-shared-arc.setu",
  "02-borrow.setu",
  "03-shared-place.setu",
  "04-shared-rc.setu",
  "05-unsupported.setu",
];

/** The options each fixture is compiled with. */
const FIXTURE_OPTIONS: Readonly<Record<string, RustEmitOptions>> = {
  "04-shared-rc.setu": { shared: "rc" },
};

/** The text each fixture's emitted Rust must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-shared-arc.setu": [
    // Shared.new(v) is the Arc<Mutex<V>> form the plan names for Shared.
    "    let counter = setu_shared_new(&V::Int(0));",
    '    let label = setu_shared_new(&V::Text("setu".to_string()));',
    // A Shared behaves like the value it holds: print and == read through the handle.
    "    setu_print(&[&counter]);",
    "    setu_print(&[&V::Bool(setu_eq(&label, &label))]);",
  ],
  "02-borrow.setu": [
    // A borrow in an argument position is the Rust reference to the owner's own value.
    "fn show(n: &V) -> V {",
    "    setu_print(&[&n])",
    "    let _ = show(&value);",
    "    setu_print(&[&twice(&value)]);",
    // A borrow bound to a name is the shim's clone of the handle.
    "    let r = setu_borrow(&value);",
    // A borrow in an operand position is the shim's value form.
    "    setu_print(&[&setu_add(&setu_borrow(&value), &V::Int(1))]);",
  ],
  "03-shared-place.setu": [
    // A shared borrow of a Shared place reads the value under its lock.
    "fn read(s: &V) -> V {",
    "    let v = setu_deref(&s);",
    "    let other = setu_shared_new(&V::Int(1));",
    "    setu_print(&[&read(&counter)]);",
    "    setu_print(&[&counter]);",
  ],
  "04-shared-rc.setu": [
    // The single-threaded form: Rc<RefCell<V>>.
    "    let counter = setu_shared_local(&V::Int(0));",
    "    let v = setu_deref(&counter);",
  ],
  "05-unsupported.setu": [
    // A mutable borrow of a Shared value is a write, which has no form; the call still fails
    // through the shim rather than being dropped.
    '    let w = setu_method_call(&counter, "borrow_mut", &[]);',
    '    setu_print(&[&setu_method_call(&counter, "take", &[])]);',
  ],
};

/** The diagnostic codes each fixture reports, in order. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-shared-arc.setu": [],
  "02-borrow.setu": [],
  "03-shared-place.setu": [],
  "04-shared-rc.setu": [],
  "05-unsupported.setu": ["E9102", "E9104"],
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
function compile(source: string, options: RustEmitOptions = {}): RustEmitResult {
  return emitRustModule(hirOf(source), options);
}

/** Compile one fixture by name, with the options that fixture is compiled with. */
function emitFixture(name: string): RustEmitResult {
  const source = readFileSync(join(FIXTURES, name), "utf8");
  return compile(source, FIXTURE_OPTIONS[name] ?? {});
}

/** The codes of a result's diagnostics, in order. */
function codesOf(result: RustEmitResult): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-rust-ownership-"));

/** True when a Rust toolchain is on the PATH: `rustc --version` exits 0. */
function rustToolchain(): boolean {
  try {
    execFileSync("rustc", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// ---- a structural check of the emitted Rust ----------------------------------------------------

/** The Rust source with every comment and every string literal blanked out, so a brace inside a
 *  string is not counted as a brace. */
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

/** The structural problems of one emitted Rust file: what `rustc` would reject before it looked
 *  at a type. An empty list means the source is structurally sound. */
function structuralIssues(code: string, label: string): string[] {
  const issues: string[] = [];
  const bare = rustCodeOnly(code);
  const defined = new Set(runtimeDefines());

  if (!code.endsWith("\n")) issues.push(`${label}: the file must end in a newline`);
  if (code.includes("\r")) issues.push(`${label}: the file must use LF line endings`);

  const first = code
    .split("\n")
    .map((text) => text.trim())
    .find((text) => text.length > 0 && !text.startsWith("//"));
  if (first === undefined || !first.startsWith("#![allow(")) {
    issues.push(`${label}: the first item must be the crate allow attribute, found ${String(first)}`);
  }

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

  // Every runtime helper the emitted code names is one the shim defines.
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

test("rust backend: ownership and Arc mapping", async (t) => {
  await t.test("the fixture inventory", () => {
    const onDisk = readdirSync(FIXTURES).sort();
    assert.deepEqual(onDisk, [...FIXTURE_NAMES].sort());
    for (const name of FIXTURE_NAMES) {
      assert.ok(EXPECTED_TEXT[name] !== undefined, `${name} must have expected text`);
      assert.ok(EXPECTED_CODES[name] !== undefined, `${name} must have expected codes`);
    }
  });

  // ---- 2. the acceptance run -------------------------------------------------------------

  await t.test("the emitted Rust contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(codesOf(result), EXPECTED_CODES[name], `${name}: diagnostics`);
      for (const expected of EXPECTED_TEXT[name] ?? []) {
        assert.ok(
          result.code.includes(expected),
          `${name} must contain:\n${expected}\n--- emitted ---\n${result.code}`,
        );
      }
    }
  });

  await t.test("the emitted Rust is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name), [], `${name}: structure`);
    }
  });

  await t.test("the emitted Rust compiles, when a Rust toolchain is available", (t) => {
    if (!rustToolchain()) {
      t.diagnostic("no Rust toolchain on the PATH: skipped 'rustc' (structural check only)");
      return;
    }
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const path = join(TEMP, `${name.replace(".setu", "")}.rs`);
      writeFileSync(path, result.code);
      const binary = join(TEMP, name.replace(".setu", ""));
      execFileSync("rustc", ["--edition", "2021", "-o", binary, path], {
        encoding: "utf8",
        cwd: TEMP,
      });
      // `main` runs the module initialiser; a fixture whose mapping is incomplete panics through
      // the shim, which is the reported E9102/E9104 and not a compile failure.
      try {
        execFileSync(binary, [], { encoding: "utf8", cwd: TEMP });
      } catch (error) {
        assert.ok(
          EXPECTED_CODES[name]?.length !== 0,
          `${name} compiled and then failed at run time: ${String(error)}`,
        );
      }
    }
  });

  // ---- 3. the mapping table --------------------------------------------------------------

  await t.test("the mapping table covers every ownership construct", () => {
    assert.deepEqual(
      RUST_OWNERSHIP_MAPPING.map((row) => row.construct),
      [
        "owned value",
        "move",
        "shared value (Send, across tasks)",
        "shared value (single-threaded)",
        "mutable shared value",
        "shared read",
        "shared write",
        "borrow (x.borrow())",
        "mutable borrow (x.borrow_mut())",
        "shared value sent to a task",
        "drop (defer)",
      ],
    );
    for (const row of RUST_OWNERSHIP_MAPPING) {
      assert.ok(row.note.length > 20, `${row.construct} must say what a reader should know`);
      if (row.emitted !== null) {
        assert.ok(row.emitted.length > 0, `${row.construct} must state its Rust form`);
      }
      for (const helper of row.helpers) {
        assert.ok(helper.startsWith("setu"), `${row.construct}: '${helper}' is not a shim helper`);
        assert.ok(
          runtimeDefines().includes(helper),
          `${row.construct}: the shim must define ${helper}`,
        );
      }
    }
    // Every helper the table names is a helper the shim defines.
    const named = new Set(RUST_OWNERSHIP_MAPPING.flatMap((row) => [...row.helpers]));
    assert.deepEqual(
      [...named].sort(),
      [
        SHARED_NEW_HELPER,
        SHARED_LOCAL_HELPER,
        SHARED_READ_HELPER,
        BORROW_HELPER,
        BORROW_MUT_HELPER,
      ].sort(),
    );
  });

  await t.test("the Rust form of each construct is the one the plan names", () => {
    const row = (construct: string): RustOwnershipMapping => {
      const found = RUST_OWNERSHIP_MAPPING.find((entry) => entry.construct === construct);
      assert.ok(found !== undefined, `${construct} must be in the table`);
      return found;
    };
    // BACK-006: "uses Arc<Mutex<T>> for Shared".
    assert.equal(row("shared value (Send, across tasks)").emitted, `V::Shared(${SHARED_ARC_TYPE})`);
    assert.ok(SHARED_ARC_TYPE.includes("std::sync::Arc<std::sync::Mutex<V>>"));
    assert.deepEqual(row("shared value (Send, across tasks)").helpers, [SHARED_NEW_HELPER]);
    // The single-threaded form is Rc<RefCell<V>>.
    assert.equal(row("shared value (single-threaded)").emitted, `V::Local(${SHARED_RC_TYPE})`);
    assert.ok(SHARED_RC_TYPE.includes("std::rc::Rc<std::cell::RefCell<V>>"));
    // A mutable shared value is one of those two, with the lock as its interior mutability.
    assert.equal(row("mutable shared value").emitted, `${SHARED_ARC_TYPE} / ${SHARED_RC_TYPE}`);
    // A borrow maps to a Rust reference where it can.
    assert.equal(row("borrow (x.borrow())").emitted, "&x");
    assert.deepEqual(row("borrow (x.borrow())").helpers, [BORROW_HELPER]);
    assert.equal(row("mutable borrow (x.borrow_mut())").emitted, "&x");
    assert.deepEqual(row("mutable borrow (x.borrow_mut())").helpers, [BORROW_MUT_HELPER]);
    // A construct the HIR cannot express yet is recorded with no form, not invented.
    assert.equal(row("shared write").emitted, null);
    assert.equal(row("shared value sent to a task").emitted, null);
    assert.equal(row("drop (defer)").emitted, null);
  });

  await t.test("the emitter-level functions build those forms", () => {
    assert.equal(rustSharedNew("&V::Int(0)", "arc"), `${SHARED_NEW_HELPER}(&V::Int(0))`);
    assert.equal(rustSharedNew("&V::Int(0)", "rc"), `${SHARED_LOCAL_HELPER}(&V::Int(0))`);
    assert.equal(rustSharedType("arc"), SHARED_ARC_TYPE);
    assert.equal(rustSharedType("rc"), SHARED_RC_TYPE);
    assert.equal(rustSharedVariant("arc"), "Shared");
    assert.equal(rustSharedVariant("rc"), "Local");
    assert.equal(rustBorrowRef("x"), "&x");
    assert.equal(rustBorrowValue("x", "shared"), `${BORROW_HELPER}(&x)`);
    assert.equal(rustBorrowValue("x", "mutable"), `${BORROW_MUT_HELPER}(&x)`);
    // The borrow operations are the two the ownership checker reads.
    assert.equal(BORROW_METHOD, "borrow");
    assert.equal(BORROW_MUT_METHOD, "borrow_mut");
    assert.equal(SHARED_CONSTRUCTOR_OBJECT, "Shared");
    assert.equal(SHARED_CONSTRUCTOR_METHOD, "new");
  });

  await t.test("the mapping table is written at the top of a module that uses it", () => {
    const used = emitFixture("01-shared-arc.setu");
    const lines = rustOwnershipCommentLines();
    assert.equal(
      lines[0],
      "// ---- Setu ownership and Arc mapping (WP-088, src/backend/rust/ownership.ts) ----",
    );
    assert.equal(
      lines.length,
      1 + formatRustOwnershipTable().length + RUST_OWNERSHIP_MAPPING.length,
    );
    for (const line of lines) {
      assert.ok(used.code.includes(`${line}\n`), `the emitted file must carry: ${line}`);
      assert.ok(line.startsWith("// "), `a table line is a Rust comment: ${line}`);
    }
    // The table is the markdown table of the module, one row per construct.
    for (const row of RUST_OWNERSHIP_MAPPING) {
      assert.ok(
        used.code.includes(`// | ${row.construct} |`),
        `the emitted table must have a row for ${row.construct}`,
      );
    }
    // A module that uses no ownership construct carries no table: the WP-087 text is unchanged.
    const plain = compile("fn add(a: int, b: int) -> int {\n  a + b\n}\n\nprint(add(1, 2))\n");
    assert.ok(!plain.code.includes("Setu ownership and Arc mapping"));
    const emitted = plain.code.slice(plain.code.indexOf("// ---- declarations ----"));
    assert.ok(!emitted.includes("setu_shared_new("));
    assert.ok(!emitted.includes("setu_borrow("));
    assert.ok(!emitted.includes("setu_deref("));
  });

  // ---- 4. the shared value ---------------------------------------------------------------

  await t.test("a shared value is the Arc<Mutex<V>> form by default", () => {
    const result = emitFixture("01-shared-arc.setu");
    assert.ok(result.code.includes("let counter = setu_shared_new(&V::Int(0));"));
    assert.ok(!result.code.includes("setu_shared_local(&"));
    // The shim declares both variants and the helper that reads under the lock.
    assert.ok(result.code.includes("    Shared(std::sync::Arc<std::sync::Mutex<V>>),"));
    assert.ok(result.code.includes("    Local(std::rc::Rc<std::cell::RefCell<V>>),"));
    assert.ok(result.code.includes("pub fn setu_shared_new(value: &V) -> V {"));
    assert.ok(result.code.includes("pub fn setu_deref(value: &V) -> V {"));
    // A Shared behaves like the value it holds: the reading helpers look through the handle.
    for (const name of [
      "setu_show",
      "setu_type_name",
      "setu_eq",
      "setu_field",
      "setu_index",
      "setu_iter",
      "setu_truthy",
    ]) {
      const signature = RUST_RUNTIME_SOURCE.slice(RUST_RUNTIME_SOURCE.indexOf(`pub fn ${name}(`));
      assert.ok(
        signature.includes("if matches!("),
        `${name} must look through a Shared handle before it matches on the value`,
      );
    }
  });

  await t.test('the shared: "rc" option is the Rc<RefCell<V>> form', () => {
    const rc = emitFixture("04-shared-rc.setu");
    assert.ok(rc.code.includes("let counter = setu_shared_local(&V::Int(0));"));
    assert.ok(!rc.code.includes("setu_shared_new(&"));
    // The same source with the default option is the Arc form.
    const source = readFileSync(join(FIXTURES, "04-shared-rc.setu"), "utf8");
    const arc = compile(source);
    assert.ok(arc.code.includes("let counter = setu_shared_new(&V::Int(0));"));
    assert.ok(!arc.code.includes("setu_shared_local(&"));
    // The two differ only in the form: the module the fixtures declare is the same text.
    const tail = (code: string): string =>
      code.slice(code.indexOf("// ---- module initialiser ----"));
    assert.equal(
      tail(arc.code).replaceAll(`${SHARED_NEW_HELPER}(&`, `${SHARED_LOCAL_HELPER}(&`),
      tail(rc.code),
    );
  });

  await t.test("the ownership option off leaves the WP-087 report", () => {
    const source = readFileSync(join(FIXTURES, "01-shared-arc.setu"), "utf8");
    const off = compile(source, { ownership: false });
    // WP-087 reported Shared.new as a method it could not map.
    assert.ok(off.diagnostics.length > 0);
    for (const code of codesOf(off)) assert.equal(code, "E9104");
    assert.ok(off.code.includes('setu_method_call(&Shared, "new", &[&V::Int(0)])'));
    assert.ok(!off.code.includes("Setu ownership and Arc mapping"));
    // ...and the option on is the default.
    assert.deepEqual(compile(source).diagnostics, []);
  });

  // ---- 5. the borrow --------------------------------------------------------------------

  await t.test("a borrow in an argument position is a Rust reference", () => {
    const result = emitFixture("02-borrow.setu");
    // `show(value.borrow())` and `twice(value.borrow_mut())` pass a reference to the owner's own
    // value: no clone, no shim call.
    assert.ok(result.code.includes("    let _ = show(&value);"));
    assert.ok(result.code.includes("    setu_print(&[&twice(&value)]);"));
    assert.ok(result.code.includes("    setu_print(&[&n])"));
    // The borrow inside a call is the reference, not the shim's clone.
    assert.ok(!result.code.includes("show(&setu_borrow"));
  });

  await t.test("a borrow bound to a name is the shim's clone of the handle", () => {
    const result = emitFixture("02-borrow.setu");
    assert.ok(result.code.includes("    let r = setu_borrow(&value);"));
    assert.ok(result.code.includes("    setu_print(&[&r]);"));
    // In an operand position the borrow is a value too.
    assert.ok(
      result.code.includes("    setu_print(&[&setu_add(&setu_borrow(&value), &V::Int(1))]);"),
    );
    // A mutable borrow bound to a name is the mutable helper.
    const mutable = compile("let v = 1\nlet w = v.borrow_mut()\nprint(w)\n");
    assert.deepEqual(mutable.diagnostics, []);
    assert.ok(mutable.code.includes("    let w = setu_borrow_mut(&v);"));
    // The free-call forms the ownership checker reads are the same mapping.
    const free = compile("let v = 1\nprint(borrow(v))\nprint(borrow_mut(v))\n");
    assert.deepEqual(free.diagnostics, []);
    assert.ok(free.code.includes("    setu_print(&[&v]);"));
    const freeValue = compile("let v = 1\nlet r = borrow(v)\nprint(r)\n");
    assert.deepEqual(freeValue.diagnostics, []);
    assert.ok(freeValue.code.includes("    let r = setu_borrow(&v);"));
  });

  await t.test("a borrow of a shared place reads the value under its lock", () => {
    const result = emitFixture("03-shared-place.setu");
    assert.ok(result.code.includes("    let v = setu_deref(&s);"));
    // The place is a shared place because of the Shared[int] annotation of the parameter...
    assert.ok(result.code.includes("fn read(s: &V) -> V {"));
    // ...and because of the annotation on the let, not only because of Shared.new.
    const annotated = compile("let c: Shared[int] = 1\nlet v = c.borrow()\nprint(v)\n");
    assert.deepEqual(annotated.diagnostics, []);
    assert.ok(annotated.code.includes("    let v = setu_deref(&c);"));
    // A shared borrow of a shared place as an argument is the reference to the handle.
    const arg = compile("let c = Shared.new(0)\nprint(c.borrow())\n");
    assert.deepEqual(arg.diagnostics, []);
    assert.ok(arg.code.includes("    setu_print(&[&c]);"));
  });

  // ---- 6. diagnostics -------------------------------------------------------------------

  await t.test("what the mapping does not emit is reported, never dropped silently", () => {
    const result = emitFixture("05-unsupported.setu");
    assert.deepEqual(codesOf(result), ["E9102", "E9104"]);
    for (const diagnostic of result.diagnostics) {
      const record = RUST_BACKEND_DIAGNOSTIC_RECORDS[diagnostic.code as "E9102"];
      assert.ok(record !== undefined, `${diagnostic.code} must be a record of the table`);
      assert.equal(diagnostic.title, record.title);
      assert.equal(diagnostic.severity, "error");
    }
    // A mutable borrow of a Shared value is a write: the mapping has no form for it, so the
    // borrow is reported and the call fails through the shim rather than being dropped.
    const mutable = result.diagnostics.find((diagnostic) => diagnostic.code === "E9102");
    assert.ok(mutable !== undefined);
    assert.ok(mutable.cause.includes("mutable borrow of a Shared value"));
    // The module is still emitted around the reported constructs.
    assert.deepEqual(structuralIssues(result.code, "unsupported"), []);
  });

  await t.test("no new diagnostic code is added by this package", () => {
    assert.deepEqual(Object.keys(RUST_BACKEND_DIAGNOSTIC_RECORDS), [
      "E9101",
      "E9102",
      "E9103",
      "E9104",
      "E9105",
      "E9106",
      "E9107",
    ]);
  });

  // ---- 7. determinism and the runtime shim ----------------------------------------------

  await t.test("the same module emits byte-identical text", () => {
    for (const name of FIXTURE_NAMES) {
      const first = emitFixture(name);
      const second = emitFixture(name);
      assert.equal(first.code, second.code, `${name} must emit the same text twice`);
      assert.deepEqual(first.diagnostics, second.diagnostics);
    }
    const source = readFileSync(join(FIXTURES, "01-shared-arc.setu"), "utf8");
    for (const options of [{}, { shared: "rc" }, { ownership: false }] as RustEmitOptions[]) {
      const first = compile(source, options);
      const second = compile(source, options);
      assert.equal(first.code, second.code, `options ${JSON.stringify(options)} must be stable`);
    }
  });

  await t.test("the shim defines the ownership helpers and the two shared variants", () => {
    const defined = runtimeDefines();
    for (const name of [
      SHARED_NEW_HELPER,
      SHARED_LOCAL_HELPER,
      SHARED_READ_HELPER,
      BORROW_HELPER,
      BORROW_MUT_HELPER,
      "SetuShared",
      "SetuLocal",
    ]) {
      assert.ok(defined.includes(name), `the shim must define ${name}`);
    }
    assert.ok(RUST_RUNTIME_SOURCE.includes("pub enum V {"));
    assert.ok(RUST_RUNTIME_SOURCE.includes(`SetuShared = std::sync::Arc<std::sync::Mutex<${RUNTIME_VALUE_TYPE}>>`));
    assert.ok(RUST_RUNTIME_SOURCE.includes(`SetuLocal = std::rc::Rc<std::cell::RefCell<${RUNTIME_VALUE_TYPE}>>`));
    // The shim is the same text inline and separate: the ownership helpers are part of it.
    assert.equal(RUST_RUNTIME_SOURCE.split("\n").length, runtimeLines().length);
    // The two new variants are matched in the two exhaustive matches of the shim.
    assert.ok(RUST_RUNTIME_SOURCE.includes('V::Shared(_) | V::Local(_) => "Shared",'));
    assert.ok(RUST_RUNTIME_SOURCE.includes('V::Shared(_) | V::Local(_) => "Shared".to_string(),'));
  });

  await t.test("the emitted code names no helper the shim does not define", () => {
    // The emitter names every ownership helper through `ownership.ts`; the check below reads the
    // emitted text of each fixture and looks every `setu_` name up in the shim.
    const defined = new Set(runtimeDefines());
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      // The scan reads the emitted code and not the shim, which defines the helpers.
      const declarations = result.code.indexOf("// ---- declarations ----");
      const from = declarations === -1 ? result.code.indexOf("// ---- module initialiser ----") : declarations;
      const emitted = from === -1 ? "" : result.code.slice(from);
      for (const match of emitted.matchAll(/\b(setu_[A-Za-z0-9_]*)\b/g)) {
        const helper = match[1];
        if (helper === undefined) continue;
        assert.ok(defined.has(helper), `${name}: ${helper} is not defined by the runtime shim`);
      }
    }
  });
});
