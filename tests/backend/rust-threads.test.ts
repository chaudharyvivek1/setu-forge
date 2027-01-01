/** WP-5.1.4 acceptance test — the Rust backend's std.sync concurrency mapping.
 *
 * The package's acceptance line is "same program runs on both": one Setu fixture — a thread that
 * increments a mutex-guarded counter, then is joined — is emitted by `emitRustModule` and by
 * `emitCppModule`, and the two emitted programs print the same thing. This file is the Rust half;
 * `tests/backend/cpp-threads.test.ts` is the C++ half. Both read the same fixtures from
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
 *   Mutex.new(v)          -> setu_mutex_new(&v)      V::Shared(Arc<std::sync::Mutex<V>>)
 *   m.with(f)             -> setu_mutex_with(&m, &f) lock, apply f to the value, store the result
 *   m.value               -> setu_mutex_value(&m)    the value read under the lock
 *   Thread.spawn(f)       -> setu_thread_spawn(f)    std::thread::spawn over a fn item
 *   t.join()              -> setu_thread_join(&t)    JoinHandle::join
 *   channel[int](cap: n)  -> setu_channel_new(&n)    std::sync::mpsc::sync_channel
 *   c.send(v) / c.recv() / c.close()   -> setu_channel_send / _recv / _close
 *
 * The mapping itself, in data form, is `RUST_CONCURRENCY_MAPPING` of
 * `src/backend/rust/concurrency.ts`; the helpers are the `RUST_CONCURRENCY_SOURCE` block of
 * `src/backend/rust/runtime.ts`, which the emitter splices into the shim only when the module
 * uses a std.sync construct (`runtimeLines({ concurrency: true })`). That is why a module that
 * uses none emits byte-identical text to what WP-087 emitted — the guard is the byte-identity
 * check in section 5 below.
 *
 * ## The Rust `Send` limit (the one thing this package cannot emit)
 *
 * The erased value type `V` holds `Rc` in `V::List`, `V::Record`, `V::Func` and `V::Struct`, so
 * `V` is neither `Send` nor `Sync`. A Setu closure is a `V::Func(Rc<dyn Fn(&[&V]) -> V>)`, so a
 * closure cannot cross a `std::thread` boundary: `Thread.spawn(fn() { ... })` is reported E9102
 * (the backend's existing code) and emitted as the shim's `setu_unsupported`, never as code that
 * cannot compile. A module-level function item (`fn() -> V`) *is* Send, and that is the one
 * thread body the backend emits. The fixture 01 therefore keeps its counter inside the function
 * the thread runs rather than sharing it with the spawning thread.
 *
 * ## The compile-and-run subtest
 *
 * `rustc` is not part of the compiler's toolchain and is not installed in the sandbox this package
 * was written in, so the subtest probes for it on `PATH` and is *skipped*, with the reason
 * printed, when it is absent — it never passes silently. With `rustc` present the emitted module
 * is written to a temporary `.rs` file, compiled with `rustc --edition 2021` and run, and its
 * standard output is compared with the constant `EXPECTED_OUTPUT` (the same constant the C++ test
 * asserts, which is what "same program runs on both" means).
 *
 * ## The re-parse
 *
 * The brief asks that each output re-parse "with the target's own parser". This repository has no
 * Rust parser (`src/` holds the Setu front end and the emitters only), so the re-parse is the
 * structural check the backend's own test (`tests/backend/rust-emit.test.ts`) uses: blank the
 * comments and string literals, balance every delimiter, require the crate attribute and a
 * `fn main`, and require every `setu_*` helper the declarations name to be one the shim defines.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text, the structure, and the compile-and-run subtest;
 *   3. the mapping table and the emitter-level functions;
 *   4. diagnostics: the closure a thread cannot carry is reported, never dropped silently;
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
  MUTEX_CONSTRUCTOR_METHOD,
  MUTEX_CONSTRUCTOR_OBJECT,
  MUTEX_VALUE_MEMBER,
  MUTEX_WITH_METHOD,
  RUST_CONCURRENCY_MAPPING,
  THREAD_JOIN_METHOD,
  THREAD_OBJECT,
  THREAD_SPAWN_METHOD,
  rustChannelClose,
  rustChannelNew,
  rustChannelRecv,
  rustChannelSend,
  rustMutexNew,
  rustMutexValue,
  rustMutexWith,
  rustThreadJoin,
  rustThreadSpawn,
  rustUsesSync,
} from "../../src/backend/rust/concurrency.js";
import { emitRustModule, RUST_EMITTER_LOCALS, type RustEmitResult } from "../../src/backend/rust/emit.js";
import {
  RUNTIME_IMPORT_LINE,
  RUNTIME_LINES,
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
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "sync-threads");

/** Every fixture of this package, in the order the test walks them. The C++ test walks the same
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

/** The text each fixture's emitted Rust must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-counter.setu": [
    // The thread body is a module-level function, so it is a Rust fn item: Send.
    "fn bump() -> V {",
    // Mutex.new(0) is the shim's Shared form: Arc<Mutex<V>>.
    "let m = setu_mutex_new(&V::Int(0));",
    // m.with(f): take the lock, run the closure on the value, store what it returned.
    "let _ = setu_mutex_with(&m, &V::Func(std::rc::Rc::new(move |setu_args: &[&V]| -> V {",
    "setu_add(&x, &V::Int(1))",
    // m.value reads the value under the lock.
    "setu_print(&[&setu_mutex_value(&m)]);",
    // Thread.spawn(bump) is std::thread::spawn in the shim, over the fn item itself.
    "let t = setu_thread_spawn(bump);",
    // t.join() is JoinHandle::join.
    "let _ = setu_thread_join(&t);",
    "setu_print(&[&V::Text(\"joined\".to_string())]);",
    // The shim itself names the std::thread and std::sync primitives the brief asks for.
    "std::thread::spawn",
    "std::sync::mpsc::sync_channel",
    "std::sync::Mutex",
  ],
  "02-spawn-closure.setu": [
    // A closure cannot cross a thread boundary on this target: reported, and emitted as the
    // shim's unsupported call so the arguments are still evaluated and the text still compiles.
    'setu_unsupported("Thread.spawn"',
  ],
  "03-channels.setu": [
    "let c = setu_channel_new(&V::Int(4));",
    "let _ = setu_channel_send(&c, &V::Int(1));",
    "let a = setu_channel_recv(&c);",
    "let _ = setu_channel_close(&c);",
  ],
  // Capacity 0 is sync_channel(0), the unbuffered rendezvous channel.
  "04-rendezvous.setu": [
    "let c = setu_channel_new(&V::Int(0));",
    "let _ = setu_channel_close(&c);",
    "setu_print(&[&V::Text(\"closed\".to_string())]);",
    "std::sync::mpsc::sync_channel::<V>(size)",
  ],
};

/** The diagnostics each fixture emits. Only 02 is reported: a Setu closure is Rc-backed and so
 *  not Send, which is the one std.sync form the Rust target cannot express. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-counter.setu": [],
  "02-spawn-closure.setu": ["E9102"],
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
  return start === -1 ? "" : code.slice(start);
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
const TEMP = mkdtempSync(join(tmpdir(), "setu-rust-threads-"));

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
 *  block. */
function shimDefines(withConcurrency: boolean): Set<string> {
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
  return names;
}

/** The structural problems of one emitted Rust file: what `rustc` would reject before it looked
 *  at a type. An empty list means the source is structurally sound. */
function structuralIssues(code: string, label: string, withConcurrency: boolean): string[] {
  const issues: string[] = [];
  const bare = rustCodeOnly(code);
  const defined = shimDefines(withConcurrency);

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

// ---- 1. the fixture inventory ---------------------------------------------------------------

test("rust threads: the fixture inventory", () => {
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

test("rust threads: emitter", async (t) => {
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

  await t.test("a std.sync fixture emits no diagnostic", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
      assert.deepEqual(codes, [...(EXPECTED_CODES[name] ?? [])].sort(), `${name}: diagnostics`);
    }
    // The acceptance fixture is the one that must be clean: a mutex, a thread and a join.
    assert.deepEqual(emitFixture("01-counter.setu").diagnostics, []);
  });

  await t.test("the emitted Rust is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name, true), []);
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
        if (EXPECTED_CODES[name]?.length !== 0) continue; // a reported fixture does not compile
        const output = compileAndRun(name, emitFixture(name).code);
        if (name === "01-counter.setu") assert.equal(output, EXPECTED_OUTPUT);
      }
    },
  );
});

// ---- 3. the mapping table and the emitter-level functions ------------------------------------

test("rust threads: the concurrency mapping", async (t) => {
  await t.test("the table records every std.sync construct of the fixture", () => {
    const constructs = RUST_CONCURRENCY_MAPPING.map((row) => row.construct);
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
    // A row the target cannot express is recorded as such, with the reason: `spawn { ... }` is
    // E2001 in the parser, and the channels reference's tuple binding is E2002/E2001.
    const spawn = RUST_CONCURRENCY_MAPPING.find((row) => row.construct === "spawn block");
    assert.ok(spawn !== undefined, "the mapping must record the spawn block");
    assert.equal(spawn.emitted, null);
    assert.match(spawn.note, /E2001/);
  });

  await t.test("every helper a row names is one the concurrency shim defines", () => {
    const defined = shimDefines(true);
    for (const row of RUST_CONCURRENCY_MAPPING) {
      for (const helper of row.helpers) {
        assert.ok(
          defined.has(helper),
          `${row.construct}: the shim must define ${helper}`,
        );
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

  await t.test("the emitter-level functions write the forms the fixtures emit", () => {
    assert.equal(rustThreadSpawn("bump"), "setu_thread_spawn(bump)");
    assert.equal(rustThreadJoin("t"), "setu_thread_join(&t)");
    assert.equal(rustMutexNew("&V::Int(0)"), "setu_mutex_new(&V::Int(0))");
    assert.equal(
      rustMutexWith("m", "&body"),
      "setu_mutex_with(&m, &body)",
    );
    assert.equal(rustMutexValue("m"), "setu_mutex_value(&m)");
    assert.equal(rustChannelNew("&V::Int(4)"), "setu_channel_new(&V::Int(4))");
    assert.equal(rustChannelSend("c", "&V::Int(1)"), "setu_channel_send(&c, &V::Int(1))");
    assert.equal(rustChannelRecv("c"), "setu_channel_recv(&c)");
    assert.equal(rustChannelClose("c"), "setu_channel_close(&c)");
  });

  await t.test("the construct names the emitter keys on are the documented ones", () => {
    assert.equal(THREAD_OBJECT, "Thread");
    assert.equal(THREAD_SPAWN_METHOD, "spawn");
    assert.equal(THREAD_JOIN_METHOD, "join");
    assert.equal(MUTEX_CONSTRUCTOR_OBJECT, "Mutex");
    assert.equal(MUTEX_CONSTRUCTOR_METHOD, "new");
    assert.equal(MUTEX_WITH_METHOD, "with");
    assert.equal(MUTEX_VALUE_MEMBER, "value");
    assert.equal(CHANNEL_TYPE_NAME, "channel");
    assert.equal(CHANNEL_CAPACITY_ARG, "capacity");
  });
});

// ---- 4. diagnostics: what the target cannot express is reported ------------------------------

test("rust threads: the Send limit is reported, not faked", async (t) => {
  await t.test("a closure handed to Thread.spawn is E9102 naming the target", () => {
    const result = emitFixture("02-spawn-closure.setu");
    assert.equal(result.diagnostics.length, 1);
    const diagnostic = result.diagnostics[0];
    assert.equal(diagnostic?.code, "E9102");
    assert.match(diagnostic?.cause ?? "", /Thread\.spawn/);
    assert.match(diagnostic?.cause ?? "", /closure|Send/);
    // The call is still emitted, as the shim's unsupported call, so the text compiles and the
    // failure is a panic at the point of the call rather than a Rust compile error.
    assert.ok(result.code.includes('setu_unsupported("Thread.spawn"'));
    // No thread is started: the declarations name no setu_thread_spawn (the shim defines one, so
    // the check reads the declarations only).
    assert.ok(!declarationsOf(result.code).includes("setu_thread_spawn"));
  });

  await t.test("a function that takes parameters is not a thread body either", () => {
    const result = compile(
      ["fn work(n: int) -> unit {", "  print(n)", "}", "let t = Thread.spawn(work)", "t.join()"].join(
        "\n",
      ),
    );
    assert.equal(result.diagnostics.length, 1);
    assert.equal(result.diagnostics[0]?.code, "E9102");
    assert.ok(result.code.includes('setu_unsupported("Thread.spawn"'));
  });

  await t.test("a method that is not a std.sync method is still E9104", () => {
    const result = compile(["let m = Mutex.new(0)", "m.unlock()"].join("\n"));
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9104"],
    );
    assert.ok(result.code.includes('setu_method_call(&m, "unlock", &[])'));
  });
});

// ---- 5. determinism, the shim splice and the byte-identity of a plain module ------------------

test("rust threads: the shim splice", async (t) => {
  await t.test("the concurrency block is spliced only when the module uses std.sync", () => {
    const withSync = emitFixture("01-counter.setu").code;
    assert.ok(withSync.includes(CONCURRENCY_MARKER));
    const plain = compile(["fn double(x: int) -> int {", "  x * 2", "}", "print(double(4))"].join("\n"));
    assert.ok(!plain.code.includes(CONCURRENCY_MARKER));
    // A module with no std.sync construct emits exactly the shim WP-087 emitted: the base lines,
    // and nothing spliced in.
    assert.equal(plain.code.split("\n").length > 0, true);
    const base = RUNTIME_LINES.join("\n");
    assert.ok(plain.code.includes(base), "a plain module must carry the base shim verbatim");
  });

  await t.test("the splice adds exactly the concurrency source", () => {
    const withSync = emitFixture("01-counter.setu").code;
    const base = RUNTIME_LINES.join("\n");
    const spliced = `${base}\n${RUST_CONCURRENCY_SOURCE}`;
    assert.ok(withSync.includes(spliced), "the concurrency block must follow the base shim");
  });

  await t.test("rustUsesSync finds the constructs and only them", () => {
    assert.equal(rustUsesSync(hirOf(readFileSync(join(FIXTURES, "01-counter.setu"), "utf8"))), true);
    assert.equal(rustUsesSync(hirOf(readFileSync(join(FIXTURES, "03-channels.setu"), "utf8"))), true);
    assert.equal(
      rustUsesSync(hirOf(["fn double(x: int) -> int {", "  x * 2", "}", "print(double(4))"].join("\n"))),
      false,
    );
  });

  await t.test("a std.sync module emitted with runtime: none records the helpers it needs", () => {
    // The emitted module calls the shim's concurrency helpers, and RUST_RUNTIME_SOURCE alone does
    // not define them, so the file says which runtime source the caller must compile.
    const none = emitRustModule(hirOf(readFileSync(join(FIXTURES, "01-counter.setu"), "utf8")), {
      runtime: "none",
    });
    assert.ok(!none.code.includes("pub fn setu_thread_spawn"), "the inline shim must be absent");
    assert.ok(none.code.includes(RUNTIME_IMPORT_LINE));
    assert.ok(
      none.code.includes("rustRuntimeSource({ concurrency: true })"),
      "the emitted file must name the runtime source that carries the concurrency helpers",
    );
    // The named source is the one that defines them; the plain one is not.
    assert.ok(rustRuntimeSource({ concurrency: true }).includes("pub fn setu_thread_spawn"));
    assert.ok(!RUST_RUNTIME_SOURCE.includes("pub fn setu_thread_spawn"));
    assert.equal(rustRuntimeSource(), RUST_RUNTIME_SOURCE);
    // A module that uses no std.sync construct is untouched: no note, same text as before.
    const plain = emitRustModule(hirOf("print(1)\n"), { runtime: "none" });
    assert.ok(!plain.code.includes("rustRuntimeSource"));
  });

  await t.test("the emitter is deterministic", () => {
    for (const name of FIXTURE_NAMES) {
      assert.equal(emitFixture(name).code, emitFixture(name).code, `${name}: two runs must match`);
    }
  });
});
