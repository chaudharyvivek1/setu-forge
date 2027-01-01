/** WP-5.1.4 acceptance test — the C++ backend's std.sync concurrency mapping.
 *
 * The package's acceptance line is "same program runs on both": one Setu fixture — a thread that
 * increments a mutex-guarded counter, then is joined — is emitted by `emitRustModule` and by
 * `emitCppModule`, and the two emitted programs print the same thing. This file is the C++ half;
 * `tests/backend/rust-threads.test.ts` is the Rust half. Both read the same fixtures from
 * `tests/fixtures/sync-threads/`:
 *
 *   01-counter.setu        a mutex-guarded counter incremented in a spawned thread, joined
 *   02-spawn-closure.setu  Thread.spawn applied to a closure instead of a named function
 *   03-channels.setu       channel[int](capacity: n): send, recv, close
 *   04-rendezvous.setu     channel[int](capacity: 0): the unbuffered rendezvous channel
 *
 * ## What the HIR can carry
 *
 * The HIR of this commit (`src/hir/hir.ts`) has no `spawn` node and no `await` node: the lexer has
 * the `spawn` keyword and `grammar/setu.ebnf` has `spawnExpr`, but `src/frontend/parser.ts`
 * rejects it (E2001), and a `let (tx, rx) = channel[int](...)` tuple binding is E2002/E2001 too.
 * What the front end *does* accept is the member-call spelling of the same operations, which is
 * what the fixtures use and what this package maps:
 *
 *   Mutex.new(v)          -> setu_rt::mutex_new(v)        setu_rt::Mutex<T>
 *   m.with(f)             -> m.with(f)                    lock, apply f to the value, store it
 *   m.value               -> m.value()                    the value read under the lock
 *   Thread.spawn(f)       -> setu_rt::thread_spawn(f)     setu_rt::Thread over a std::thread
 *   t.join()              -> t.join()                     std::thread::join
 *   channel[int](cap: n)  -> setu_rt::channel_new<T>(n)   setu_rt::Channel<T>, a bounded queue
 *   c.send(v) / c.recv() / c.close()
 *
 * The mapping itself, in data form, is `CPP_CONCURRENCY_MAPPING` of
 * `src/backend/cpp/concurrency.ts`; the helpers are the `CPP_CONCURRENCY_SOURCE` block of
 * `src/backend/cpp/runtime.ts`, which the emitter splices into the shim — with the extra standard
 * headers it needs (`CPP_CONCURRENCY_HEADERS`) — only when the module uses a std.sync construct.
 * A module that uses none therefore emits byte-identical text to what WP-090 emitted, which is
 * what the guard in section 5 checks.
 *
 * ## Typed, not erased
 *
 * This backend is typed (`src/backend/cpp/emit.ts`): a mutex is `setu_rt::Mutex<std::int64_t>`
 * and a channel is `setu_rt::Channel<std::int64_t>`, the element type deduced from the argument
 * the source wrote. The helpers are templates over that element type and their state is
 * `mutable`, so a `let` binding (which the emitter writes `const`) can still take the lock.
 *
 * ## The compile-and-run subtest
 *
 * `g++` is not part of the compiler's toolchain and is not installed in the sandbox this package
 * was written in, so the subtest probes for it on `PATH` and is *skipped*, with the reason
 * printed, when it is absent — it never passes silently. With `g++` present the emitted module is
 * written to a temporary `.cpp` file, compiled with `-std=c++23` (the standard the C++ backend's
 * own test uses, because `std::expected` is a C++23 library feature) and run, and its standard
 * output is compared with the constant `EXPECTED_OUTPUT` (the same constant the Rust test
 * asserts, which is what "same program runs on both" means).
 *
 * ## The re-parse
 *
 * The brief asks that each output re-parse "with the target's own parser". This repository has no
 * C++ parser (`src/` holds the Setu front end and the emitters only), so the re-parse is the
 * structural check the backend's own test (`tests/backend/cpp-emit.test.ts`) uses: blank the
 * comments and string literals, balance every delimiter, require the two namespaces and the
 * `int main`, and require every `setu_rt::` helper the module names to be one the shim defines.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text, the structure, and the compile-and-run subtest;
 *   3. the mapping table and the emitter-level functions;
 *   4. diagnostics: a std.sync method the backend does not map is still E9305;
 *   5. determinism, the shim splice and the byte-identity of a module that uses no std.sync.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CHANNEL_CAPACITY_ARG,
  CHANNEL_TYPE_NAME,
  CPP_CHANNEL_METHODS,
  CPP_CONCURRENCY_MAPPING,
  CPP_MUTEX_METHODS,
  MUTEX_CONSTRUCTOR_METHOD,
  MUTEX_CONSTRUCTOR_OBJECT,
  MUTEX_VALUE_MEMBER,
  MUTEX_WITH_METHOD,
  THREAD_JOIN_METHOD,
  THREAD_OBJECT,
  THREAD_SPAWN_METHOD,
  cppChannelNew,
  cppChannelType,
  cppMutexNew,
  cppMutexType,
  cppThreadSpawn,
  cppUsesSync,
} from "../../src/backend/cpp/concurrency.js";
import { emitCppModule, type CppEmitResult } from "../../src/backend/cpp/emit.js";
import {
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
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sync-threads");

/** Every fixture of this package, in the order the test walks them. The Rust test walks the same
 *  list, because the two backends are handed the same program. */
const FIXTURE_NAMES = [
  "01-counter.setu",
  "02-spawn-closure.setu",
  "03-channels.setu",
  "04-rendezvous.setu",
];

/** What the emitted program of the acceptance fixture prints, on both backends: the counter the
 *  thread incremented three times under the mutex, then the word the joined main prints. */
const EXPECTED_OUTPUT = "3\njoined\n";

/** The text each fixture's emitted C++ must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-counter.setu": [
    "inline void bump() {",
    // Mutex.new(0) is a setu_rt::Mutex<std::int64_t>: the element type is deduced from the
    // argument the source wrote, and the binding's type is one the emitter can name.
    "const setu_rt::Mutex<std::int64_t> m = setu_rt::mutex_new(std::int64_t(0));",
    // m.with(f): the lock is taken inside the template, so the emitted call is the method itself.
    "m.with([&](std::int64_t x) {",
    "return setu_rt::add(x, std::int64_t(1));",
    // m.value reads the value under the lock.
    "setu_rt::print(m.value());",
    // Thread.spawn(bump) is a std::thread over the function item.
    "const setu_rt::Thread t = setu_rt::thread_spawn(bump);",
    // t.join() is std::thread::join.
    "t.join();",
    "setu_rt::print(std::string(\"joined\"));",
  ],
  "02-spawn-closure.setu": [
    // This backend can carry a closure across the thread: it is copied into the std::thread.
    "const setu_rt::Thread t = setu_rt::thread_spawn([&]() {",
    "setu_rt::print(std::string(\"in thread\"));",
  ],
  "03-channels.setu": [
    "const setu_rt::Channel<std::int64_t> c = setu_rt::channel_new<std::int64_t>(std::int64_t(4));",
    "c.send(std::int64_t(1));",
    "const std::int64_t a = c.recv();",
    "c.close();",
  ],
  // Capacity 0 is the rendezvous channel: the shim's Channel handles it with a handoff slot, the
  // same rendezvous the Rust target gets from sync_channel(0).
  "04-rendezvous.setu": [
    "const setu_rt::Channel<std::int64_t> c = setu_rt::channel_new<std::int64_t>(std::int64_t(0));",
    "c.close();",
    "setu_rt::print(std::string(\"closed\"));",
  ],
};

/** The diagnostics each fixture emits. Every one of them is clean on this target: unlike the Rust
 *  backend, the C++ value model is typed and holds no `Rc`, so a closure crosses a thread. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-counter.setu": [],
  "02-spawn-closure.setu": [],
  "03-channels.setu": [],
  "04-rendezvous.setu": [],
};

/** The marker the concurrency helpers of the shim start with. */
const CONCURRENCY_MARKER = "// ---- Setu concurrency helpers (WP-5.1.4) ----";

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
const TEMP = mkdtempSync(join(tmpdir(), "setu-cpp-threads-"));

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
 *  `setu_rt::name`, of the base shim and — when the module splices it — of the concurrency block. */
function runtimeDefines(withConcurrency: boolean): Set<string> {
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
  return names;
}

/** The structural problems of one emitted C++ file: what a C++ compiler would reject before it
 *  looked at a type. An empty list means the source is structurally sound. */
function structuralIssues(code: string, label: string, withConcurrency: boolean): string[] {
  const issues: string[] = [];
  const bare = cppCodeOnly(code);
  const defined = runtimeDefines(withConcurrency);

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

  if (code.split("\n").some((line) => /[ \t]+$/.test(line))) {
    issues.push(`${label}: the emitted C++ must carry no trailing whitespace`);
  }

  return issues;
}

// ---- 1. the fixture inventory ---------------------------------------------------------------

test("cpp threads: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
    assert.ok(name in EXPECTED_CODES, `${name} must have expected diagnostics`);
  }
});

// ---- 2. the acceptance run ------------------------------------------------------------------

test("cpp threads: emitter", async (t) => {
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

  await t.test("the std.sync fixtures emit no diagnostic", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
      assert.deepEqual(codes, [...(EXPECTED_CODES[name] ?? [])].sort(), `${name}: diagnostics`);
    }
    assert.deepEqual(emitFixture("01-counter.setu").diagnostics, []);
  });

  await t.test("the emitted C++ names the std::thread and std::mutex primitives", () => {
    const code = emitFixture("01-counter.setu").code;
    for (const snippet of [
      "std::thread",
      "std::mutex",
      "std::condition_variable",
      "#include <thread>",
      "#include <mutex>",
      "#include <condition_variable>",
    ]) {
      assert.ok(code.includes(snippet), `the emitted C++ must contain ${JSON.stringify(snippet)}`);
    }
  });

  await t.test("the emitted C++ is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name, true), []);
    }
  });

  await t.test(
    "the emitted C++ compiles with g++ and prints the expected output",
    { skip: SKIP },
    () => {
      const output = compileAndRun("01-counter.setu", emitFixture("01-counter.setu").code);
      assert.equal(output, EXPECTED_OUTPUT);
    },
  );
});

// ---- 3. the mapping table and the emitter-level functions ------------------------------------

test("cpp threads: the concurrency mapping", async (t) => {
  await t.test("the table records every std.sync construct of the fixture", () => {
    const constructs = CPP_CONCURRENCY_MAPPING.map((row) => row.construct);
    for (const construct of [
      "Thread.spawn",
      "Thread.join",
      "Mutex.new",
      "Mutex.with",
      "Mutex.value",
      "channel new",
      "channel send",
      "channel recv",
      "channel close",
    ]) {
      assert.ok(constructs.includes(construct), `the mapping must record ${construct}`);
    }
    const spawn = CPP_CONCURRENCY_MAPPING.find((row) => row.construct === "spawn block");
    assert.ok(spawn !== undefined, "the mapping must record the spawn block");
    assert.equal(spawn.emitted, null);
    assert.match(spawn.note, /E2001/);
  });

  await t.test("the emitter-level functions write the forms the fixtures emit", () => {
    assert.equal(cppThreadSpawn("bump"), "setu_rt::thread_spawn(bump)");
    assert.equal(cppMutexNew("std::int64_t(0)"), "setu_rt::mutex_new(std::int64_t(0))");
    assert.equal(cppMutexType("std::int64_t"), "setu_rt::Mutex<std::int64_t>");
    assert.equal(cppChannelType("std::int64_t"), "setu_rt::Channel<std::int64_t>");
    assert.equal(
      cppChannelNew("std::int64_t", "std::int64_t(4)"),
      "setu_rt::channel_new<std::int64_t>(std::int64_t(4))",
    );
  });

  await t.test("the method names the emitter keys on are the documented ones", () => {
    assert.equal(THREAD_OBJECT, "Thread");
    assert.equal(THREAD_SPAWN_METHOD, "spawn");
    assert.equal(THREAD_JOIN_METHOD, "join");
    assert.equal(MUTEX_CONSTRUCTOR_OBJECT, "Mutex");
    assert.equal(MUTEX_CONSTRUCTOR_METHOD, "new");
    assert.equal(MUTEX_WITH_METHOD, "with");
    assert.equal(MUTEX_VALUE_MEMBER, "value");
    assert.equal(CHANNEL_TYPE_NAME, "channel");
    assert.equal(CHANNEL_CAPACITY_ARG, "capacity");
    assert.ok(CPP_MUTEX_METHODS.includes(MUTEX_WITH_METHOD));
    assert.ok(CPP_CHANNEL_METHODS.includes("send"));
    assert.ok(CPP_CHANNEL_METHODS.includes("recv"));
  });

  await t.test("every helper the shim's concurrency block names is defined in it", () => {
    for (const name of [
      "mutex_new",
      "Mutex",
      "Thread",
      "thread_spawn",
      "channel_new",
      "Channel",
    ]) {
      assert.ok(
        CPP_CONCURRENCY_SOURCE.includes(name),
        `the concurrency shim must define ${name}`,
      );
    }
    assert.ok(CPP_CONCURRENCY_SOURCE.includes("std::condition_variable"));
    assert.ok(CPP_CONCURRENCY_SOURCE.includes("std::thread"));
  });
});

// ---- 4. diagnostics: what the backend does not map is still reported --------------------------

test("cpp threads: an unmapped method is still reported", async (t) => {
  await t.test("a mutex method the backend does not map is E9305", () => {
    const result = compile(["let m = Mutex.new(0)", "m.unlock()"].join("\n"));
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9305"],
    );
    assert.ok(result.code.includes('setu_rt::unsupported("unlock"'));
  });

  await t.test("a mutex field the backend does not map is E9313", () => {
    const result = compile(["let m = Mutex.new(0)", "print(m.guard)"].join("\n"));
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9313"],
    );
  });
});

// ---- 5. determinism, the shim splice and the byte-identity of a plain module ------------------

test("cpp threads: the shim splice", async (t) => {
  await t.test("the concurrency block and its headers are spliced only when the module uses it", () => {
    const withSync = emitFixture("01-counter.setu").code;
    assert.ok(withSync.includes(CONCURRENCY_MARKER));
    const plain = compile(["fn double(x: int) -> int {", "  x * 2", "}", "print(double(4))"].join("\n"));
    assert.ok(!plain.code.includes(CONCURRENCY_MARKER));
    assert.ok(!plain.code.includes("#include <thread>"));
    assert.ok(plain.code.includes(CPP_RUNTIME_SOURCE), "a plain module carries the base shim verbatim");
  });

  await t.test("the splice adds exactly the concurrency source after the base shim", () => {
    const withSync = emitFixture("01-counter.setu").code;
    const spliced = `${CPP_RUNTIME_SOURCE}\n\n${CPP_CONCURRENCY_SOURCE}`;
    assert.ok(withSync.includes(spliced), "the concurrency block must follow the base shim");
  });

  await t.test("cppUsesSync finds the constructs and only them", () => {
    assert.equal(cppUsesSync(hirOf(readFileSync(join(FIXTURES, "01-counter.setu"), "utf8"))), true);
    assert.equal(cppUsesSync(hirOf(readFileSync(join(FIXTURES, "03-channels.setu"), "utf8"))), true);
    assert.equal(
      cppUsesSync(hirOf(["fn double(x: int) -> int {", "  x * 2", "}", "print(double(4))"].join("\n"))),
      false,
    );
  });

  await t.test("a capacity-0 channel is a rendezvous, not a deadlock", () => {
    // capacity 0 is the unbuffered channel: the shim hands the value to a waiting receiver
    // instead of waiting for room in a queue of size 0, the form Rust's sync_channel(0) has.
    assert.ok(CPP_CONCURRENCY_SOURCE.includes("if (capacity_ == 0) {"));
    assert.ok(CPP_CONCURRENCY_SOURCE.includes("std::optional<T> handoff_;"));
    // The fixture's emitted module asks for the capacity-0 channel the shim now handles.
    const code = emitFixture("04-rendezvous.setu").code;
    assert.ok(
      code.includes("setu_rt::channel_new<std::int64_t>(std::int64_t(0))"),
      "capacity 0 must be emitted as a channel of capacity 0",
    );
    assert.deepEqual(emitFixture("04-rendezvous.setu").diagnostics, []);
  });

  await t.test("a std.sync module emitted with runtime: none records the helpers it needs", () => {
    const none = emitCppModule(hirOf(readFileSync(join(FIXTURES, "01-counter.setu"), "utf8")), {
      runtime: "none",
    });
    assert.ok(!none.code.includes("namespace setu_rt {"), "the inline shim must be absent");
    assert.ok(
      none.code.includes("cppRuntimeSource({ concurrency: true })"),
      "the emitted file must name the runtime source that carries the concurrency helpers",
    );
    assert.ok(cppRuntimeSource({ concurrency: true }).includes("class Channel {"));
    assert.ok(!CPP_RUNTIME_SOURCE.includes("class Channel {"));
    assert.equal(cppRuntimeSource(), CPP_RUNTIME_SOURCE);
    // A module that uses no std.sync construct is untouched: no note, same text as before.
    const plain = emitCppModule(hirOf("print(1)\n"), { runtime: "none" });
    assert.ok(!plain.code.includes("cppRuntimeSource"));
  });

  await t.test("the emitter is deterministic", () => {
    for (const name of FIXTURE_NAMES) {
      assert.equal(emitFixture(name).code, emitFixture(name).code, `${name}: two runs must match`);
    }
  });
});
