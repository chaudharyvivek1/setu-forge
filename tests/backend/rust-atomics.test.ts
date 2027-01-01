/** WP-5.4.3 acceptance test — the Rust backend's `atomic[T]` / `memory_order` mapping.
 *
 * The package's acceptance line is "parity test on both": one Setu fixture — `let c: atomic[int] =
 * 0` with `load`, `store`, `fetch_add` and the `memory_order` argument of WP-5.4.2 — is emitted by
 * `emitRustModule` and by `emitCppModule`, and the two emitted programs print the same thing. This
 * file is the Rust half; `tests/backend/cpp-atomics.test.ts` is the C++ half. Both read the same
 * fixtures from `tests/fixtures/sync-atomics/`:
 *
 *   01-counter.setu           the acceptance fixture: atomic[int], the three methods, all three
 *                             orderings
 *   02-flag.setu              atomic[bool] with load and store
 *   03-default-ordering.setu  the ordering argument omitted: sequentially consistent
 *
 * ## The mapping
 *
 * `let c: atomic[int] = 0`        ->  let c = setu_atomic_new(&V::Int(0));   AtomicI64
 * c.load(o)                       ->  setu_atomic_load(&c, Ordering::SeqCst)
 * c.store(v, o)                   ->  setu_atomic_store(&c, &V::Int(10), Ordering::Relaxed)
 * c.fetch_add(n, o)               ->  setu_atomic_fetch_add(&c, &V::Int(1), Ordering::AcqRel)
 * memory_order.relaxed            ->  core::sync::atomic::Ordering::Relaxed
 * memory_order.acquire_release    ->  core::sync::atomic::Ordering::AcqRel
 * memory_order.seq_cst            ->  core::sync::atomic::Ordering::SeqCst
 *
 * The mapping itself, in data form, is `RUST_ATOMIC_MAPPING` of `src/backend/rust/atomic.ts`; the
 * helpers are the `RUST_ATOMICS_SOURCE` block of `src/backend/rust/runtime.ts`, which the emitter
 * splices into the shim only when the module uses an atomic (`runtimeLines({ atomics: true })`,
 * guarded by `rustUsesAtomics`). That is why a module that uses none emits byte-identical text to
 * what it emitted before — the guard is the sha256 of section 5 below.
 *
 * The C++ half names the same three orderings (`std::memory_order_relaxed`, `_acq_rel`,
 * `_seq_cst`), which is what makes "the same ordering guarantees on both" checkable: section 3
 * asserts the three names here, and the C++ test asserts its three.
 *
 * ## The compile-and-run subtest
 *
 * `rustc` is not part of the compiler's toolchain and is not installed in the sandbox this package
 * was written in, so the subtest probes for it on `PATH` and is *skipped*, with the reason printed,
 * when it is absent — it never passes silently. With `rustc` present the emitted module is written
 * to a temporary `.rs` file, compiled with `rustc --edition 2021` and run, and its standard output
 * is compared with the constant `EXPECTED_OUTPUT` of the fixture — the same constant the C++ test
 * asserts.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text, the structure, and the compile-and-run subtest;
 *   3. the mapping table, the ordering names and the emitter-level functions;
 *   4. diagnostics: what the target cannot express is reported E9102, never dropped silently;
 *   5. determinism, the shim splice and the byte-identity of a module that uses no atomic.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  ATOMIC_FETCH_ADD_METHOD,
  ATOMIC_LOAD_METHOD,
  ATOMIC_STORE_METHOD,
  ATOMIC_TYPE_NAME,
  DEFAULT_MEMORY_ORDER,
  MEMORY_ORDER_NAMESPACE,
  MEMORY_ORDER_NAMES,
  RUST_ATOMIC_MAPPING,
  RUST_ATOMIC_TYPE,
  RUST_MEMORY_ORDER,
  RUST_ORDERING_TYPE,
  atomicElementOfType,
  rustAtomicElementOf,
  rustAtomicFetchAdd,
  rustAtomicLoad,
  rustAtomicNew,
  rustAtomicStore,
  rustMemoryOrderOf,
  rustUsesAtomics,
} from "../../src/backend/rust/atomic.js";
import { emitRustModule, RUST_EMITTER_LOCALS, type RustEmitResult } from "../../src/backend/rust/emit.js";
import {
  RUNTIME_IMPORT_LINE,
  RUNTIME_LINES,
  RUST_ATOMICS_SOURCE,
  RUST_CONCURRENCY_SOURCE,
  RUST_RUNTIME_SOURCE,
  rustRuntimeSource,
} from "../../src/backend/rust/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sync-atomics");

/** Every fixture of this package, in the order the test walks them. The C++ test walks the same
 *  list, because the two backends are handed the same program. */
const FIXTURE_NAMES = ["01-counter.setu", "02-flag.setu", "03-default-ordering.setu"];

/** What each emitted program prints, on both backends. `fetch_add` gives the old value
 *  (02-compiler/ir/atomic_rmw.md), so 01 prints 0 (the old value of the first increment), then the
 *  10 the store put there, then 10 again (the old value of `fetch_add(5)`), then 15. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-counter.setu": "0\n10\n10\n15\n",
  "02-flag.setu": "true\nfalse\n",
  "03-default-ordering.setu": "4\n7\n7\n10\n",
};

/** The text each fixture's emitted Rust must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-counter.setu": [
    // let c: atomic[int] = 0 is a core::sync::atomic::AtomicI64, not a V.
    "let c = setu_atomic_new(&V::Int(0));",
    // fetch_add gives the old value, with the ordering the source named.
    "let old = setu_atomic_fetch_add(&c, &V::Int(1), core::sync::atomic::Ordering::SeqCst);",
    // store is a statement: the shim's V::None is discarded.
    "let _ = setu_atomic_store(&c, &V::Int(10), core::sync::atomic::Ordering::Relaxed);",
    // load gives the element; acquire_release on a load is Ordering::Acquire (Rust's load
    // panics on AcqRel).
    "let n = setu_atomic_load(&c, core::sync::atomic::Ordering::Acquire);",
    "let old2 = setu_atomic_fetch_add(&c, &V::Int(5), core::sync::atomic::Ordering::Relaxed);",
    // c.load() with no ordering argument is sequentially consistent.
    "setu_print(&[&setu_atomic_load(&c, core::sync::atomic::Ordering::SeqCst)]);",
    // The shim itself names the core::sync::atomic primitives the brief asks for.
    "core::sync::atomic::AtomicI64",
    "core::sync::atomic::Ordering",
  ],
  "02-flag.setu": [
    "let flag = setu_atomic_new_bool(&V::Bool(true));",
    "setu_print(&[&setu_atomic_load_bool(&flag, core::sync::atomic::Ordering::SeqCst)]);",
    "let _ = setu_atomic_store_bool(&flag, &V::Bool(false), core::sync::atomic::Ordering::Relaxed);",
  ],
  "03-default-ordering.setu": [
    "let c = setu_atomic_new(&V::Int(4));",
    "setu_print(&[&setu_atomic_load(&c, core::sync::atomic::Ordering::SeqCst)]);",
    "let _ = setu_atomic_store(&c, &V::Int(7), core::sync::atomic::Ordering::SeqCst);",
    "setu_print(&[&setu_atomic_fetch_add(&c, &V::Int(3), core::sync::atomic::Ordering::SeqCst)]);",
  ],
};

/** Every fixture is clean on this target: an `atomic[int]` and an `atomic[bool]` binding, and the
 *  three orderings, are all forms the Rust target expresses. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-counter.setu": [],
  "02-flag.setu": [],
  "03-default-ordering.setu": [],
};

/** The marker the atomic helpers of the shim start with. */
const ATOMICS_MARKER = "// ---- Setu atomic helpers (WP-5.4.3) ----";

/** A module that uses no atomic, and the sha256 of the Rust text it emitted before this package
 *  changed the emitter. The two must still match byte for byte: the atomics block of the shim, and
 *  the code that emits it, must be invisible to a module that uses neither. */
const PLAIN_SOURCE = [
  "fn double(x: int) -> int {",
  "  x * 2",
  "}",
  "",
  "let n = double(4)",
  "print(n)",
  'print("done")',
  "",
].join("\n");

const PLAIN_RUST_SHA256 =
  "76b9f9221e2317dd16fdfe7b8e6f73e035472a3d9b10fc1dc918208fccde6cb3";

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

/** The part of an emitted module the emitter wrote itself: everything from the declarations marker
 *  on. The runtime shim above it is not part of the scan. */
function declarationsOf(code: string): string {
  const start = code.indexOf("// ---- declarations ----");
  const initialiser = code.indexOf("// ---- module initialiser ----");
  const from = start === -1 ? initialiser : start;
  return from === -1 ? "" : code.slice(from);
}

// ---- the compile-and-run subtest ---------------------------------------------------------------

/** True when a Rust toolchain is on the PATH: `rustc --version` exits 0. */
function rustToolchain(): boolean {
  try {
    execFileSync("rustc", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const RUSTC = rustToolchain();

/** Why the compile-and-run subtest is skipped, or `false` when it runs. */
const SKIP: string | false = RUSTC ? false : "no rustc on PATH";

/** A fresh temporary directory for the emitted modules. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-rust-atomics-"));

/** Write one emitted module, compile it with rustc and run it, returning its standard output. */
function compileAndRun(name: string, code: string): string {
  const dir = join(TEMP, name.replace(/\.setu$/, ""));
  mkdirSync(dir, { recursive: true });
  const source = join(dir, "setu_module.rs");
  const binary = join(dir, "setu_module");
  writeFileSync(source, code, "utf8");
  try {
    execFileSync("rustc", ["--edition", "2021", "-o", binary, source], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? String(error);
    assert.fail(`rustc rejected the emitted Rust:\n${stderr}`);
  }
  return execFileSync(binary, [], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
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

/** The names the shim defines: the base shim and, when the module splices it, the concurrency
 *  block and the atomics block. */
function shimDefines(withConcurrency: boolean, withAtomics: boolean): Set<string> {
  const names = new Set<string>();
  const scan = (source: string): void => {
    for (const line of source.split("\n")) {
      const fn = /^(?:pub )?fn ([A-Za-z0-9_]+)\(/.exec(line);
      if (fn !== null && fn[1] !== undefined) names.add(fn[1]);
      const item = /^pub (?:enum|type) ([A-Za-z0-9_]+)/.exec(line);
      if (item !== null && item[1] !== undefined) names.add(item[1]);
    }
  };
  scan(RUST_RUNTIME_SOURCE);
  if (withConcurrency) scan(RUST_CONCURRENCY_SOURCE);
  if (withAtomics) scan(RUST_ATOMICS_SOURCE);
  return names;
}

/** The structural problems of one emitted Rust file: what `rustc` would reject before it looked
 *  at a type. An empty list means the source is structurally sound. */
function structuralIssues(
  code: string,
  label: string,
  withConcurrency: boolean,
  withAtomics: boolean,
): string[] {
  const issues: string[] = [];
  const bare = rustCodeOnly(code);
  const defined = shimDefines(withConcurrency, withAtomics);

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

  const emitted = rustCodeOnly(declarationsOf(code));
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

/** The sha256 of a text, as the byte-identity guard records it. */
function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// ---- 1. the fixture inventory ---------------------------------------------------------------

test("rust atomics: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
    assert.ok(name in EXPECTED_CODES, `${name} must have expected diagnostics`);
    assert.ok(name in EXPECTED_OUTPUT, `${name} must have expected output`);
  }
});

// ---- 2. the acceptance run ------------------------------------------------------------------

test("rust atomics: emitter", async (t) => {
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

  await t.test("the acceptance fixture uses core::sync::atomic and the Ordering names", () => {
    const result = emitFixture("01-counter.setu");
    assert.ok(result.code.includes("core::sync::atomic"), "the Rust output names core::sync::atomic");
    // The ordering names of the mapping, in the declarations the emitter wrote: seq_cst is
    // SeqCst, relaxed is Relaxed, and acquire_release on this load is Acquire.
    const declarations = declarationsOf(result.code);
    assert.ok(declarations.includes(`${RUST_ORDERING_TYPE}::SeqCst`), "seq_cst is Ordering::SeqCst");
    assert.ok(
      declarations.includes(`${RUST_ORDERING_TYPE}::Acquire`),
      "acquire_release on a load is Ordering::Acquire",
    );
    assert.ok(declarations.includes(`${RUST_ORDERING_TYPE}::Relaxed`), "relaxed is Relaxed");
    assert.ok(result.code.includes(RUST_ATOMIC_TYPE), "the shim names the AtomicI64 handle");
  });

  await t.test("an atomic fixture emits no diagnostic", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
      assert.deepEqual(codes, [...(EXPECTED_CODES[name] ?? [])].sort(), `${name}: diagnostics`);
    }
    // The acceptance fixture is the one that must be clean: an int atomic, the three methods and
    // the three orderings.
    assert.deepEqual(emitFixture("01-counter.setu").diagnostics, []);
  });

  await t.test("the emitted Rust is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name, false, true), []);
    }
    // The base shim on its own is the part of the file the emitter does not build line by line.
    assert.ok(RUST_RUNTIME_SOURCE.includes("pub enum V {"));
    assert.equal(RUNTIME_LINES.length, RUST_RUNTIME_SOURCE.split("\n").length);
  });

  await t.test(
    "the emitted Rust compiles with rustc and prints the expected output",
    { skip: SKIP },
    () => {
      for (const name of FIXTURE_NAMES) {
        const output = compileAndRun(name, emitFixture(name).code);
        assert.equal(output, EXPECTED_OUTPUT[name], `${name}: the program's output`);
      }
    },
  );
});

// ---- 3. the mapping table, the ordering names and the emitter-level functions ------------------

test("rust atomics: the atomic mapping", async (t) => {
  await t.test("the table records every atomic construct of the fixture", () => {
    const constructs = RUST_ATOMIC_MAPPING.map((row) => row.construct);
    for (const construct of [
      "let c: atomic[int] = 0",
      "c.load(order)",
      "c.store(v, order)",
      "c.fetch_add(n, order)",
      "memory_order.relaxed",
      "memory_order.acquire_release",
      "memory_order.seq_cst",
    ]) {
      assert.ok(constructs.includes(construct), `the mapping must record ${construct}`);
    }
    // A row the target cannot express is recorded as such, with the reason.
    const parameter = RUST_ATOMIC_MAPPING.find((row) => row.construct === "atomic[T] function parameter");
    assert.ok(parameter !== undefined, "the mapping must record the atomic parameter");
    assert.equal(parameter.emitted, null);
    assert.match(parameter.note, /E9102/);
  });

  await t.test("every helper a row names is one the atomics shim defines", () => {
    const defined = shimDefines(false, true);
    for (const row of RUST_ATOMIC_MAPPING) {
      for (const helper of row.helpers) {
        assert.ok(defined.has(helper), `${row.construct}: the shim must define ${helper}`);
      }
      if (row.emitted !== null) {
        for (const match of row.emitted.matchAll(/\b(setu_[A-Za-z0-9_]*)\b/g)) {
          const name = match[1];
          if (name === undefined) continue;
          assert.ok(defined.has(name), `${row.construct}: '${name}' must be defined by the shim`);
        }
      }
    }
  });

  await t.test("the three orderings map onto the three core::sync::atomic::Ordering names", () => {
    // The parity the branch mission asks for: the C++ half asserts the same three orderings
    // (std::memory_order_relaxed / _acq_rel / _seq_cst), so the same Setu source gets the same
    // guarantee on both targets.
    assert.deepEqual([...MEMORY_ORDER_NAMES], ["relaxed", "acquire_release", "seq_cst"]);
    assert.equal(RUST_MEMORY_ORDER.relaxed, "core::sync::atomic::Ordering::Relaxed");
    assert.equal(RUST_MEMORY_ORDER.acquire_release, "core::sync::atomic::Ordering::AcqRel");
    assert.equal(RUST_MEMORY_ORDER.seq_cst, "core::sync::atomic::Ordering::SeqCst");
    // The default, when the source writes no ordering, is sequentially consistent.
    assert.equal(DEFAULT_MEMORY_ORDER, "seq_cst");
    assert.equal(MEMORY_ORDER_NAMESPACE, "memory_order");
  });

  await t.test("the emitter-level functions write the forms the fixtures emit", () => {
    assert.equal(rustAtomicNew("&V::Int(0)"), "setu_atomic_new(&V::Int(0))");
    assert.equal(rustAtomicNew("&V::Bool(true)", "bool"), "setu_atomic_new_bool(&V::Bool(true))");
    assert.equal(
      rustAtomicLoad("c", "seq_cst"),
      "setu_atomic_load(&c, core::sync::atomic::Ordering::SeqCst)",
    );
    // acquire_release is translated per operation: acquire on a load (Rust's load panics on
    // AcqRel), release on a store (its store panics on AcqRel), both on a fetch_add.
    assert.equal(
      rustAtomicLoad("c", "acquire_release"),
      "setu_atomic_load(&c, core::sync::atomic::Ordering::Acquire)",
    );
    assert.equal(
      rustAtomicStore("c", "&V::Int(10)", "acquire_release"),
      "setu_atomic_store(&c, &V::Int(10), core::sync::atomic::Ordering::Release)",
    );
    assert.equal(
      rustAtomicFetchAdd("c", "&V::Int(1)", "acquire_release"),
      "setu_atomic_fetch_add(&c, &V::Int(1), core::sync::atomic::Ordering::AcqRel)",
    );
    assert.equal(
      rustAtomicStore("c", "&V::Int(10)", "relaxed"),
      "setu_atomic_store(&c, &V::Int(10), core::sync::atomic::Ordering::Relaxed)",
    );
    assert.equal(
      rustAtomicFetchAdd("c", "&V::Int(1)", "seq_cst"),
      "setu_atomic_fetch_add(&c, &V::Int(1), core::sync::atomic::Ordering::SeqCst)",
    );
    // An omitted ordering is the default: sequentially consistent.
    assert.equal(
      rustAtomicLoad("c"),
      "setu_atomic_load(&c, core::sync::atomic::Ordering::SeqCst)",
    );
  });

  await t.test("the construct names the emitter keys on are the documented ones", () => {
    assert.equal(ATOMIC_TYPE_NAME, "atomic");
    assert.equal(ATOMIC_LOAD_METHOD, "load");
    assert.equal(ATOMIC_STORE_METHOD, "store");
    assert.equal(ATOMIC_FETCH_ADD_METHOD, "fetch_add");
  });

  await t.test("the element of an atomic[T] annotation is read, and only atomic[T]", () => {
    const hir = hirOf("let c: atomic[int] = 0\nprint(c.load())\n");
    const stmt = hir.init.statements[0];
    assert.equal(stmt?.kind, "letStmt");
    if (stmt?.kind !== "letStmt") return;
    assert.equal(rustAtomicElementOf(stmt.type), "int");
    const element = atomicElementOfType(stmt.type);
    assert.equal(element?.kind, "typeRef");
    // Not an atomic: an ordinary annotation has no element.
    assert.equal(atomicElementOfType({ kind: "typeRef", name: "int", args: [], span: { start: 0, end: 0 } }), null);
    assert.equal(rustAtomicElementOf(null), null);
  });

  await t.test("a memory_order.<name> expression is read, and nothing else", () => {
    const hir = hirOf("let c: atomic[int] = 0\nc.store(1, memory_order.relaxed)\n");
    const stmt = hir.init.statements[1];
    assert.equal(stmt?.kind, "exprStmt");
    if (stmt?.kind !== "exprStmt" || stmt.expression.kind !== "call") return;
    const order = stmt.expression.args[1];
    assert.equal(order?.value.kind, "member");
    if (order === undefined) return;
    assert.equal(rustMemoryOrderOf(order.value), "relaxed");
  });
});

// ---- 4. diagnostics: what the target cannot express is reported --------------------------------

test("rust atomics: what the target cannot express is reported, not faked", async (t) => {
  await t.test("an ordering that is not one of the three names is E9102 naming the target", () => {
    // `let o = memory_order.relaxed` binds the ordering to a name, and the emitter reads only the
    // `memory_order.<name>` spelling; the call is emitted with the default, which is never a
    // weaker guarantee than the source asked for.
    const result = compile(
      ["let c: atomic[int] = 0", "let o = memory_order.relaxed", "print(c.load(o))"].join("\n"),
    );
    const codes = result.diagnostics.map((diagnostic) => diagnostic.code);
    assert.ok(codes.includes("E9102"), "a computed ordering is E9102");
    const diagnostic = result.diagnostics.find((d) => d.code === "E9102");
    assert.match(diagnostic?.cause ?? "", /memory_order argument of atomic load/);
    assert.match(diagnostic?.cause ?? "", /Rust target/);
    // Emitted with the default ordering, so the text still compiles.
    assert.ok(
      declarationsOf(result.code).includes("setu_atomic_load(&c, core::sync::atomic::Ordering::SeqCst)"),
    );
  });

  await t.test("fetch_add on atomic[bool] is E9102 naming the target", () => {
    const result = compile(
      ["let flag: atomic[bool] = true", "print(flag.fetch_add(1))"].join("\n"),
    );
    const diagnostic = result.diagnostics.find((d) => d.code === "E9102");
    assert.ok(diagnostic !== undefined, "fetch_add on atomic[bool] is E9102");
    assert.match(diagnostic.cause, /fetch_add on atomic\[bool\]/);
  });

  await t.test("an atomic function parameter is E9102 naming the target", () => {
    const result = compile(
      ["fn bump(c: atomic[int]) -> unit {", "  print(c.load())", "}", "let n = 1", "print(n)"].join(
        "\n",
      ),
    );
    const diagnostic = result.diagnostics.find((d) => d.code === "E9102");
    assert.ok(diagnostic !== undefined, "an atomic parameter is E9102");
    assert.match(diagnostic.cause, /atomic parameter 'c'/);
    assert.match(diagnostic.cause, /Rust target/);
  });

  await t.test("a member that is not an atomic method of an atomic place is still E9104", () => {
    const result = compile(["let c: atomic[int] = 0", "print(c.unlock())"].join("\n"));
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9104"],
    );
    assert.ok(result.code.includes('setu_method_call(&c, "unlock", &[])'));
  });
});

// ---- 5. determinism, the shim splice and the byte-identity of a plain module -------------------

test("rust atomics: the shim splice", async (t) => {
  await t.test("the atomics block is spliced only when the module uses an atomic", () => {
    const withAtomics = emitFixture("01-counter.setu").code;
    assert.ok(withAtomics.includes(ATOMICS_MARKER));
    const plain = compile(PLAIN_SOURCE);
    assert.ok(!plain.code.includes(ATOMICS_MARKER), "a plain module must not carry the atomics block");
    // The base shim is there verbatim, and nothing was spliced after it.
    assert.ok(plain.code.includes(RUNTIME_LINES.join("\n")));
  });

  await t.test("the splice adds exactly the atomics source", () => {
    const withAtomics = emitFixture("01-counter.setu").code;
    const base = RUNTIME_LINES.join("\n");
    assert.ok(
      withAtomics.includes(`${base}\n${RUST_ATOMICS_SOURCE}`),
      "the atomics block must follow the base shim",
    );
    assert.ok(!withAtomics.includes(RUST_CONCURRENCY_SOURCE), "no std.sync block for this module");
  });

  await t.test("a module that uses no atomic is byte-identical to what it emitted before", () => {
    // The guard the brief asks for: the atomics block and the code that emits it are invisible to
    // a module that uses neither an atomic nor a std.sync construct.
    const plain = compile(PLAIN_SOURCE);
    assert.equal(plain.diagnostics.length, 0);
    assert.equal(sha256(plain.code), PLAIN_RUST_SHA256, "the plain module's Rust must be unchanged");
    assert.equal(runtimeLinesDefault(), RUNTIME_LINES.join("\n"));
  });

  await t.test("rustUsesAtomics finds the atomics and only them", () => {
    for (const name of FIXTURE_NAMES) {
      assert.equal(
        rustUsesAtomics(hirOf(readFileSync(join(FIXTURES, name), "utf8"))),
        true,
        `${name} uses an atomic`,
      );
    }
    assert.equal(rustUsesAtomics(hirOf(PLAIN_SOURCE)), false, "the plain module uses none");
  });

  await t.test("an atomic module emitted with runtime: none records the helpers it needs", () => {
    const none = emitRustModule(hirOf(readFileSync(join(FIXTURES, "01-counter.setu"), "utf8")), {
      runtime: "none",
    });
    assert.ok(!none.code.includes("pub fn setu_atomic_new"), "the inline shim must be absent");
    assert.ok(none.code.includes(RUNTIME_IMPORT_LINE));
    assert.ok(
      none.code.includes("rustRuntimeSource({ atomics: true })"),
      "the emitted file must name the runtime source that carries the atomic helpers",
    );
    // The named source is the one that defines them; the plain one is not.
    assert.ok(rustRuntimeSource({ atomics: true }).includes("pub fn setu_atomic_new"));
    assert.ok(!RUST_RUNTIME_SOURCE.includes("pub fn setu_atomic_new"));
    assert.equal(rustRuntimeSource(), RUST_RUNTIME_SOURCE);
    // A module that uses no atomic is untouched: no note.
    const plain = emitRustModule(hirOf("print(1)\n"), { runtime: "none" });
    assert.ok(!plain.code.includes("rustRuntimeSource"));
  });

  await t.test("the emitter is deterministic", () => {
    for (const name of FIXTURE_NAMES) {
      assert.equal(emitFixture(name).code, emitFixture(name).code, `${name}: two runs must match`);
    }
  });
});

/** The shim with no option asked for, as the default `runtimeLines()` returns it. */
function runtimeLinesDefault(): string {
  return rustRuntimeSource();
}
