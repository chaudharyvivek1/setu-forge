/** WP-5.4.3 acceptance test — the C++ backend's `atomic[T]` / `memory_order` mapping.
 *
 * The package's acceptance line is "parity test on both": one Setu fixture — `let c: atomic[int] =
 * 0` with `load`, `store`, `fetch_add` and the `memory_order` argument of WP-5.4.2 — is emitted by
 * `emitRustModule` and by `emitCppModule`, and the two emitted programs print the same thing. This
 * file is the C++ half; `tests/backend/rust-atomics.test.ts` is the Rust half. Both read the same
 * fixtures from `tests/fixtures/sync-atomics/`:
 *
 *   01-counter.setu           the acceptance fixture: atomic[int], the three methods, all three
 *                             orderings
 *   02-flag.setu              atomic[bool] with load and store
 *   03-default-ordering.setu  the ordering argument omitted: sequentially consistent
 *
 * ## The mapping
 *
 * let c: atomic[int] = 0   ->  std::atomic<std::int64_t> c = setu_rt::atomic_new<std::int64_t>(0)
 * c.load(o)                ->  setu_rt::atomic_load(c, std::memory_order_seq_cst)
 * c.store(v, o)            ->  setu_rt::atomic_store(c, std::int64_t(10), std::memory_order_relaxed)
 * c.fetch_add(n, o)        ->  setu_rt::atomic_fetch_add(c, std::int64_t(1), std::memory_order_acq_rel)
 * memory_order.relaxed     ->  std::memory_order_relaxed
 * memory_order.acquire_release -> std::memory_order_acq_rel
 * memory_order.seq_cst     ->  std::memory_order_seq_cst
 *
 * The mapping itself, in data form, is `CPP_ATOMIC_MAPPING` of `src/backend/cpp/atomic.ts`; the
 * helpers are the `CPP_ATOMICS_SOURCE` block of `src/backend/cpp/runtime.ts`, which the emitter
 * splices into the shim — with the extra standard header it needs (`CPP_ATOMICS_HEADERS`, the
 * `<atomic>` include) — only when the module uses an atomic (`cppUsesAtomics`). A module that uses
 * none therefore emits byte-identical text to what it emitted before, which is what the sha256
 * guard in section 5 checks.
 *
 * Unlike the Rust target, this backend is typed, so the atomic is the standard library's own
 * `std::atomic<std::int64_t>` and not a shim class: the helpers are overloads over it. The binding
 * is written without `const`, although a Setu `let` is one, because `store` and `fetch_add` are
 * non-const members of `std::atomic`.
 *
 * ## The compile-and-run subtest
 *
 * `g++` is not part of the compiler's toolchain and is not installed in the sandbox this package
 * was written in, so the subtest probes for it on `PATH` and is *skipped*, with the reason printed,
 * when it is absent — it never passes silently. With `g++` present the emitted module is written to
 * a temporary `.cpp` file, compiled with `-std=c++23 -pthread` (the standard the C++ backend's own
 * test uses, because `std::expected` is a C++23 library feature) and run, and its standard output
 * is compared with the constant `EXPECTED_OUTPUT` of the fixture — the same constant the Rust test
 * asserts.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text, the structure, and the compile-and-run subtest;
 *   3. the mapping table, the ordering names and the emitter-level functions;
 *   4. diagnostics: what the target cannot express is reported E9302, never dropped silently;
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
  CPP_ATOMIC_CLASS,
  CPP_ATOMIC_MAPPING,
  CPP_MEMORY_ORDER,
  DEFAULT_MEMORY_ORDER,
  MEMORY_ORDER_NAMESPACE,
  MEMORY_ORDER_NAMES,
  atomicElementOfType,
  cppAtomicFetchAdd,
  cppAtomicLoad,
  cppAtomicNew,
  cppAtomicStore,
  cppAtomicType,
  cppMemoryOrderOf,
  cppUsesAtomics,
} from "../../src/backend/cpp/atomic.js";
import { emitCppModule, type CppEmitResult } from "../../src/backend/cpp/emit.js";
import {
  CPP_ATOMICS_HEADERS,
  CPP_ATOMICS_SOURCE,
  CPP_CONCURRENCY_HEADERS,
  CPP_CONCURRENCY_SOURCE,
  CPP_RUNTIME_HEADERS,
  CPP_RUNTIME_NAMESPACE,
  CPP_RUNTIME_SOURCE,
  cppRuntimeSource,
} from "../../src/backend/cpp/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sync-atomics");

/** Every fixture of this package, in the order the test walks them. The Rust test walks the same
 *  list, because the two backends are handed the same program. */
const FIXTURE_NAMES = ["01-counter.setu", "02-flag.setu", "03-default-ordering.setu"];

/** What each emitted program prints, on both backends. `fetch_add` gives the old value
 *  (02-compiler/ir/atomic_rmw.md), so 01 prints 0, then 10, then 10, then 15. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-counter.setu": "0\n10\n10\n15\n",
  "02-flag.setu": "true\nfalse\n",
  "03-default-ordering.setu": "4\n7\n7\n10\n",
};

/** The text each fixture's emitted C++ must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-counter.setu": [
    // let c: atomic[int] = 0 is a std::atomic<std::int64_t>, written without const.
    "std::atomic<std::int64_t> c = setu_rt::atomic_new<std::int64_t>(std::int64_t(0));",
    // fetch_add gives the old value, with the std::memory_order the source named.
    "const std::int64_t old = setu_rt::atomic_fetch_add(c, std::int64_t(1), std::memory_order_seq_cst);",
    // store is a statement: the helper returns void, the target's unit.
    "setu_rt::atomic_store(c, std::int64_t(10), std::memory_order_relaxed);",
    // load gives the element.
    "const std::int64_t n = setu_rt::atomic_load(c, std::memory_order_acq_rel);",
    "const std::int64_t old2 = setu_rt::atomic_fetch_add(c, std::int64_t(5), std::memory_order_relaxed);",
    // c.load() with no ordering argument is sequentially consistent.
    "setu_rt::print(setu_rt::atomic_load(c, std::memory_order_seq_cst));",
    // The shim itself names the std::atomic and std::memory_order primitives the brief asks for.
    "std::atomic<T> atomic_new",
    "std::memory_order order",
    "#include <atomic>",
  ],
  "02-flag.setu": [
    "std::atomic<bool> flag = setu_rt::atomic_new<bool>(true);",
    "setu_rt::print(setu_rt::atomic_load(flag, std::memory_order_seq_cst));",
    "setu_rt::atomic_store(flag, false, std::memory_order_relaxed);",
    "inline bool atomic_load(const std::atomic<bool>& atomic, std::memory_order order)",
  ],
  "03-default-ordering.setu": [
    "std::atomic<std::int64_t> c = setu_rt::atomic_new<std::int64_t>(std::int64_t(4));",
    "setu_rt::print(setu_rt::atomic_load(c, std::memory_order_seq_cst));",
    "setu_rt::atomic_store(c, std::int64_t(7), std::memory_order_seq_cst);",
    "setu_rt::print(setu_rt::atomic_fetch_add(c, std::int64_t(3), std::memory_order_seq_cst));",
  ],
};

/** Every fixture is clean on this target: an `atomic[int]` and an `atomic[bool]` binding, and the
 *  three orderings, are all forms the C++ target expresses. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-counter.setu": [],
  "02-flag.setu": [],
  "03-default-ordering.setu": [],
};

/** The marker the atomic helpers of the shim start with. */
const ATOMICS_MARKER = "// ---- Setu atomic helpers (WP-5.4.3) ----";

/** A module that uses no atomic, and the sha256 of the C++ text it emitted before this package
 *  changed the emitter. The two must still match byte for byte: the atomics block of the shim, the
 *  `<atomic>` include it needs, and the code that emits them, must be invisible to a module that
 *  uses none. */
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

const PLAIN_CPP_SHA256 =
  "7071de1faa4bff776e3990c5f14f1e6b32efcf2cda74212ef0b4912a10d9c721";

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

/** Compile one source text to C++. */
function compile(source: string): CppEmitResult {
  return emitCppModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): CppEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** The part of an emitted module the emitter wrote itself: everything from the module's own
 *  namespace on. The runtime shim above it is not part of the scan. */
function moduleOf(code: string): string {
  const start = code.indexOf("namespace setu {");
  return start === -1 ? "" : code.slice(start);
}

// ---- the compile-and-run subtest ---------------------------------------------------------------

/** True when a C++ toolchain is on the PATH: `g++ --version` exits 0. */
function cppToolchain(): boolean {
  try {
    execFileSync("g++", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const GXX = cppToolchain();

/** Why the compile-and-run subtest is skipped, or `false` when it runs. */
const SKIP: string | false = GXX ? false : "no g++ on PATH";

/** A fresh temporary directory for the emitted modules. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-cpp-atomics-"));

/** Write one emitted module, compile it with g++ and run it, returning its standard output. */
function compileAndRun(name: string, code: string): string {
  const dir = join(TEMP, name.replace(/\.setu$/, ""));
  mkdirSync(dir, { recursive: true });
  const source = join(dir, "setu_module.cpp");
  const binary = join(dir, "setu_module");
  writeFileSync(source, code, "utf8");
  try {
    execFileSync("g++", ["-std=c++23", "-pthread", "-o", binary, source], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? String(error);
    assert.fail(`g++ rejected the emitted C++:\n${stderr}`);
  }
  return execFileSync(binary, [], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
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
      while (i < code.length && code.charAt(i) !== "\n") i += 1;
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
 *  `setu_rt::name`, of the base shim and — when the module splices them — of the concurrency and
 *  atomics blocks. */
function runtimeDefines(withConcurrency: boolean, withAtomics: boolean): Set<string> {
  const names = new Set<string>(["Value"]);
  const scan = (source: string): void => {
    for (const line of source.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.startsWith("//")) continue;
      for (const match of trimmed.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
        const name = match[1];
        if (name !== undefined) names.add(name);
      }
    }
  };
  scan(CPP_RUNTIME_SOURCE);
  if (withConcurrency) scan(CPP_CONCURRENCY_SOURCE);
  if (withAtomics) scan(CPP_ATOMICS_SOURCE);
  return names;
}

/** The structural problems of one emitted C++ file: what a C++ compiler would reject before it
 *  looked at a type. An empty list means the source is structurally sound. */
function structuralIssues(
  code: string,
  label: string,
  withConcurrency: boolean,
  withAtomics: boolean,
): string[] {
  const issues: string[] = [];
  const bare = cppCodeOnly(code);
  const defined = runtimeDefines(withConcurrency, withAtomics);

  if (!code.endsWith("\n")) issues.push(`${label}: the file must end in a newline`);
  if (code.includes("\r")) issues.push(`${label}: the file must use LF line endings`);

  if (!code.includes("\nnamespace setu {\n")) issues.push(`${label}: no 'namespace setu' block`);
  if (!code.includes(`namespace ${CPP_RUNTIME_NAMESPACE} {\n`)) {
    issues.push(`${label}: no 'namespace ${CPP_RUNTIME_NAMESPACE}' block`);
  }
  if (!code.includes("int main() { return setu::setu_run(); }")) {
    issues.push(`${label}: no 'int main()'`);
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

  const emitted = cppCodeOnly(moduleOf(code));
  for (const match of emitted.matchAll(/\bsetu_rt::([A-Za-z_][A-Za-z0-9_]*)/g)) {
    const name = match[1];
    if (name === undefined) continue;
    if (!defined.has(name)) issues.push(`${label}: 'setu_rt::${name}' is not defined by the shim`);
  }

  for (const header of CPP_RUNTIME_HEADERS) {
    if (!code.includes(`#include <${header}>\n`)) {
      issues.push(`${label}: the include block is missing <${header}>`);
    }
  }
  for (const header of CPP_CONCURRENCY_HEADERS) {
    if (!withConcurrency) continue;
    if (!code.includes(`#include <${header}>\n`)) {
      issues.push(`${label}: the include block is missing <${header}>`);
    }
  }
  for (const header of CPP_ATOMICS_HEADERS) {
    if (!withAtomics) continue;
    if (!code.includes(`#include <${header}>\n`)) {
      issues.push(`${label}: the include block is missing <${header}>`);
    }
  }

  if (code.split("\n").some((line) => /[ \t]+$/.test(line))) {
    issues.push(`${label}: the emitted C++ must carry no trailing whitespace`);
  }

  return issues;
}

/** The sha256 of a text, as the byte-identity guard records it. */
function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// ---- 1. the fixture inventory ---------------------------------------------------------------

test("cpp atomics: the fixture inventory", () => {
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

test("cpp atomics: emitter", async (t) => {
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

  await t.test("the acceptance fixture uses std::atomic and the std::memory_order names", () => {
    const result = emitFixture("01-counter.setu");
    assert.ok(result.code.includes("std::atomic"), "the C++ output names std::atomic");
    const module = moduleOf(result.code);
    assert.ok(module.includes(`${CPP_ATOMIC_CLASS}<std::int64_t>`), "the binding is a std::atomic");
    assert.ok(module.includes("std::memory_order_seq_cst"), "seq_cst is std::memory_order_seq_cst");
    assert.ok(module.includes("std::memory_order_acq_rel"), "acquire_release is _acq_rel");
    assert.ok(module.includes("std::memory_order_relaxed"), "relaxed is _relaxed");
    assert.ok(result.code.includes("#include <atomic>"), "the <atomic> header is included");
  });

  await t.test("an atomic fixture emits no diagnostic", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
      assert.deepEqual(codes, [...(EXPECTED_CODES[name] ?? [])].sort(), `${name}: diagnostics`);
    }
    assert.deepEqual(emitFixture("01-counter.setu").diagnostics, []);
  });

  await t.test("the emitted C++ is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name, false, true), []);
    }
    assert.ok(CPP_RUNTIME_SOURCE.includes("using Value = std::variant"));
  });

  await t.test(
    "the emitted C++ compiles with g++ and prints the expected output",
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

test("cpp atomics: the atomic mapping", async (t) => {
  await t.test("the table records every atomic construct of the fixture", () => {
    const constructs = CPP_ATOMIC_MAPPING.map((row) => row.construct);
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
    const parameter = CPP_ATOMIC_MAPPING.find((row) => row.construct === "atomic[T] function parameter");
    assert.ok(parameter !== undefined, "the mapping must record the atomic parameter");
    assert.equal(parameter.emitted, null);
    assert.match(parameter.note, /E9302/);
  });

  await t.test("every helper a row names is one the atomics shim defines", () => {
    const defined = runtimeDefines(false, true);
    for (const row of CPP_ATOMIC_MAPPING) {
      for (const helper of row.helpers) {
        const name = helper.replace(/^setu_rt::/, "");
        assert.ok(defined.has(name), `${row.construct}: the shim must define ${helper}`);
      }
      if (row.emitted !== null) {
        for (const match of row.emitted.matchAll(/\b(setu_rt::)?(atomic_[A-Za-z0-9_]*)\b/g)) {
          const name = match[2];
          if (name === undefined) continue;
          assert.ok(defined.has(name), `${row.construct}: 'setu_rt::${name}' must be defined`);
        }
      }
    }
  });

  await t.test("the three orderings map onto the three std::memory_order names", () => {
    // The parity the branch mission asks for: the Rust half asserts the same three orderings
    // (Ordering::Relaxed / AcqRel / SeqCst), so the same Setu source gets the same guarantee on
    // both targets.
    assert.deepEqual([...MEMORY_ORDER_NAMES], ["relaxed", "acquire_release", "seq_cst"]);
    assert.equal(CPP_MEMORY_ORDER.relaxed, "std::memory_order_relaxed");
    assert.equal(CPP_MEMORY_ORDER.acquire_release, "std::memory_order_acq_rel");
    assert.equal(CPP_MEMORY_ORDER.seq_cst, "std::memory_order_seq_cst");
    // The default, when the source writes no ordering, is sequentially consistent.
    assert.equal(DEFAULT_MEMORY_ORDER, "seq_cst");
    assert.equal(MEMORY_ORDER_NAMESPACE, "memory_order");
  });

  await t.test("the emitter-level functions write the forms the fixtures emit", () => {
    assert.equal(cppAtomicType("std::int64_t"), "std::atomic<std::int64_t>");
    assert.equal(cppAtomicType("bool"), "std::atomic<bool>");
    assert.equal(
      cppAtomicNew("std::int64_t", "std::int64_t(0)"),
      "setu_rt::atomic_new<std::int64_t>(std::int64_t(0))",
    );
    assert.equal(
      cppAtomicLoad("c", "seq_cst"),
      "setu_rt::atomic_load(c, std::memory_order_seq_cst)",
    );
    assert.equal(
      cppAtomicLoad("c", "acquire_release"),
      "setu_rt::atomic_load(c, std::memory_order_acq_rel)",
    );
    assert.equal(
      cppAtomicStore("c", "std::int64_t(10)", "relaxed"),
      "setu_rt::atomic_store(c, std::int64_t(10), std::memory_order_relaxed)",
    );
    assert.equal(
      cppAtomicFetchAdd("c", "std::int64_t(1)", "seq_cst"),
      "setu_rt::atomic_fetch_add(c, std::int64_t(1), std::memory_order_seq_cst)",
    );
    // An omitted ordering is the default: sequentially consistent.
    assert.equal(cppAtomicLoad("c"), "setu_rt::atomic_load(c, std::memory_order_seq_cst)");
  });

  await t.test("the construct names the emitter keys on are the documented ones", () => {
    assert.equal(ATOMIC_TYPE_NAME, "atomic");
    assert.equal(ATOMIC_LOAD_METHOD, "load");
    assert.equal(ATOMIC_STORE_METHOD, "store");
    assert.equal(ATOMIC_FETCH_ADD_METHOD, "fetch_add");
    assert.equal(CPP_ATOMIC_CLASS, "std::atomic");
  });

  await t.test("the element of an atomic[T] annotation is read, and only atomic[T]", () => {
    const hir = hirOf("let c: atomic[int] = 0\nprint(c.load())\n");
    const stmt = hir.init.statements[0];
    assert.equal(stmt?.kind, "letStmt");
    if (stmt?.kind !== "letStmt") return;
    const element = atomicElementOfType(stmt.type);
    assert.equal(element?.kind, "typeRef");
    if (element?.kind !== "typeRef") return;
    assert.equal(element.name, "int");
    // Not an atomic: an ordinary annotation has no element.
    assert.equal(
      atomicElementOfType({ kind: "typeRef", name: "int", args: [], span: { start: 0, end: 0 } }),
      null,
    );
    assert.equal(atomicElementOfType(null), null);
  });

  await t.test("a memory_order.<name> expression is read, and nothing else", () => {
    const hir = hirOf("let c: atomic[int] = 0\nc.store(1, memory_order.relaxed)\n");
    const stmt = hir.init.statements[1];
    assert.equal(stmt?.kind, "exprStmt");
    if (stmt?.kind !== "exprStmt" || stmt.expression.kind !== "call") return;
    const order = stmt.expression.args[1];
    assert.equal(order?.value.kind, "member");
    if (order === undefined) return;
    assert.equal(cppMemoryOrderOf(order.value), "relaxed");
  });
});

// ---- 4. diagnostics: what the target cannot express is reported --------------------------------

test("cpp atomics: what the target cannot express is reported, not faked", async (t) => {
  await t.test("an ordering that is not one of the three names is E9302 naming the target", () => {
    // `let o = memory_order.relaxed` binds the ordering to a name, and the emitter reads only the
    // `memory_order.<name>` spelling; the call is emitted with the default, which is never a
    // weaker guarantee than the source asked for.
    const result = compile(
      ["let c: atomic[int] = 0", "let o = memory_order.relaxed", "print(c.load(o))"].join("\n"),
    );
    const diagnostic = result.diagnostics.find((d) => d.code === "E9302");
    assert.ok(diagnostic !== undefined, "a computed ordering is E9302");
    assert.match(diagnostic.cause, /memory_order argument of atomic load/);
    assert.match(diagnostic.cause, /C\+\+ target/);
    // Emitted with the default ordering, so the text still compiles.
    assert.ok(moduleOf(result.code).includes("setu_rt::atomic_load(c, std::memory_order_seq_cst)"));
  });

  await t.test("fetch_add on atomic[bool] is E9302 naming the target", () => {
    const result = compile(
      ["let flag: atomic[bool] = true", "print(flag.fetch_add(1))"].join("\n"),
    );
    const diagnostic = result.diagnostics.find((d) => d.code === "E9302");
    assert.ok(diagnostic !== undefined, "fetch_add on atomic[bool] is E9302");
    assert.match(diagnostic.cause, /fetch_add on atomic\[bool\]/);
  });

  await t.test("an atomic function parameter is E9302 naming the target", () => {
    const result = compile(
      ["fn bump(c: atomic[int]) -> unit {", "  print(c.load())", "}", "let n = 1", "print(n)"].join(
        "\n",
      ),
    );
    const diagnostic = result.diagnostics.find((d) => d.code === "E9302");
    assert.ok(diagnostic !== undefined, "an atomic parameter is E9302");
    assert.match(diagnostic.cause, /atomic parameter 'c'/);
    assert.match(diagnostic.cause, /C\+\+ target/);
  });

  await t.test("a member that is not an atomic method of an atomic place is still E9305", () => {
    const result = compile(["let c: atomic[int] = 0", "print(c.unlock())"].join("\n"));
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9305"],
    );
    assert.ok(result.code.includes('setu_rt::unsupported("unlock"'));
  });
});

// ---- 5. determinism, the shim splice and the byte-identity of a plain module -------------------

test("cpp atomics: the shim splice", async (t) => {
  await t.test("the atomics block is spliced only when the module uses an atomic", () => {
    const withAtomics = emitFixture("01-counter.setu").code;
    assert.ok(withAtomics.includes(ATOMICS_MARKER));
    const plain = compile(PLAIN_SOURCE);
    assert.ok(!plain.code.includes(ATOMICS_MARKER), "a plain module must not carry the atomics block");
    assert.ok(!plain.code.includes("#include <atomic>"), "a plain module must not include <atomic>");
    assert.ok(plain.code.includes(CPP_RUNTIME_SOURCE));
  });

  await t.test("the splice adds exactly the atomics source", () => {
    const withAtomics = emitFixture("01-counter.setu").code;
    assert.ok(
      withAtomics.includes(`${CPP_RUNTIME_SOURCE}\n\n${CPP_ATOMICS_SOURCE}`),
      "the atomics block must follow the base shim",
    );
    assert.ok(!withAtomics.includes(CPP_CONCURRENCY_SOURCE), "no std.sync block for this module");
  });

  await t.test("a module that uses no atomic is byte-identical to what it emitted before", () => {
    // The guard the brief asks for: the atomics block, the `<atomic>` header it needs and the code
    // that emits them are invisible to a module that uses neither an atomic nor a std.sync
    // construct.
    const plain = compile(PLAIN_SOURCE);
    assert.equal(plain.diagnostics.length, 0);
    assert.equal(sha256(plain.code), PLAIN_CPP_SHA256, "the plain module's C++ must be unchanged");
    assert.equal(cppRuntimeSource(), CPP_RUNTIME_SOURCE);
  });

  await t.test("cppUsesAtomics finds the atomics and only them", () => {
    for (const name of FIXTURE_NAMES) {
      assert.equal(
        cppUsesAtomics(hirOf(readFileSync(join(FIXTURES, name), "utf8"))),
        true,
        `${name} uses an atomic`,
      );
    }
    assert.equal(cppUsesAtomics(hirOf(PLAIN_SOURCE)), false, "the plain module uses none");
  });

  await t.test("an atomic module emitted with runtime: none records the helpers it needs", () => {
    const none = emitCppModule(hirOf(readFileSync(join(FIXTURES, "01-counter.setu"), "utf8")), {
      runtime: "none",
    });
    assert.ok(
      !none.code.includes("std::atomic<T> atomic_new"),
      "the inline shim must be absent",
    );
    assert.ok(
      none.code.includes("cppRuntimeSource({ atomics: true })"),
      "the emitted file must name the runtime source that carries the atomic helpers",
    );
    // The named source is the one that defines them; the plain one is not.
    assert.ok(cppRuntimeSource({ atomics: true }).includes("atomic_new"));
    assert.ok(!CPP_RUNTIME_SOURCE.includes("atomic_new"));
    // A module that uses no atomic is untouched: no note.
    const plain = emitCppModule(hirOf("print(1)\n"), { runtime: "none" });
    assert.ok(!plain.code.includes("cppRuntimeSource"));
  });

  await t.test("the emitter is deterministic", () => {
    for (const name of FIXTURE_NAMES) {
      assert.equal(emitFixture(name).code, emitFixture(name).code, `${name}: two runs must match`);
    }
  });
});
