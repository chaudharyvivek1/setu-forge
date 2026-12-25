/** WP-054 acceptance test — the Go backend's goroutine and channel mapping.
 *
 * The point of the package is that a Setu concurrency construct comes out of the emitter as Go's
 * own concurrency: an `async fn` returns a task handle at once and its body runs in a
 * `go func() { ... }()` goroutine, a `channel[T]` is a `chan any`, a send is `ch <- v` and a
 * receive is `<-ch`. The fixtures live in `tests/fixtures/go-concurrency/`:
 *
 *   01-async-task.setu     an async fn beside a sync fn; calling it returns the task handle
 *   02-nested-async.setu   an async fn whose body calls another async fn
 *   03-channels.setu       channel construction, send, receive, a channel[T] parameter
 *   04-unsupported.setu    a task group (an agent's task item, E8991) beside an async fn
 *
 * ## No Go toolchain
 *
 * A Go toolchain is not part of the compiler's toolchain and cannot be installed here
 * (`go.dev` is not on the sandbox's egress allowlist), so this test is structural: it asserts the
 * emitted text, the shape of the emitted source (balanced braces, a package clause, a `func
 * main`, no runtime helper the shim does not define) and the mapping table. A run with `go run`
 * is what the WP-052 test does when a toolchain happens to be on the PATH; this package's
 * fixtures are not compiled here.
 *
 * ## What the HIR can carry
 *
 * `src/hir/hir.ts` has exactly one concurrency signal: `HirFunction.async` — the keyword of
 * `async fn`. There is no `spawn` node (`grammar/setu.ebnf` has `spawnExpr`, but the parser
 * rejects the keyword with E2001), no `await` node (same), no task-group node, and no channel
 * node. A channel type and its constructor do reach the emitter, because the front end parses
 * them as an ordinary type annotation, an ordinary call and two ordinary method calls; those the
 * emitter maps in the `goroutines: "go"` mode. `spawn` and `await` are therefore modelled at the
 * emitter level, in `src/backend/go/concurrency.ts`, the way `src/backend/java/concurrency.ts`
 * models them for Java: `goSpawnOpen`/`goSpawnClose` are the two lines an async body is wrapped
 * in, and `goAwait` is the expression an `await` will lower to. The acceptance test checks the
 * table and those functions, and that the async fn's emitted Go really uses them.
 *
 * Because Setu source cannot spell `await`, the await half is reached the way a Go caller reaches
 * it: `setuAwait(handle)` in the runtime shim, which receives the body's value from the task
 * channel. That is the same shape the Java test uses with `SetuRuntime.await`.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted text and the structure of the emitted source;
 *   3. the default mode: `goroutines: "erased"` is the WP-052 text, byte for byte;
 *   4. the mapping table and the emitter-level functions;
 *   5. determinism, the options and the concurrency shim splice;
 *   6. diagnostics: what the mode still does not emit is reported, never dropped silently;
 *   7. name spelling: a Setu name that could collide with the task channel is renamed.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  AWAIT_HELPER,
  CAPACITY_ARG,
  CHANNEL_TYPE_NAME,
  GO_CONCURRENCY_MAPPING,
  GO_STATEMENT,
  RECV_METHOD,
  SEND_HELPER,
  SEND_METHOD,
  TASK_CHANNEL,
  goAwait,
  goChannelNew,
  goChannelType,
  goRecv,
  goSend,
  goSendCall,
  goSpawnClose,
  goSpawnOpen,
  goTaskType,
} from "../../src/backend/go/concurrency.js";
import { emitGoModule, type GoEmitOptions, type GoEmitResult } from "../../src/backend/go/emit.js";
import {
  GO_CONCURRENCY_SOURCE,
  GO_RUNTIME_SOURCE,
  RUNTIME_IMPORTS,
  runtimeLines,
} from "../../src/backend/go/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "go-concurrency");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-async-task.setu",
  "02-nested-async.setu",
  "03-channels.setu",
  "04-unsupported.setu",
];

/** The text each fixture's emitted Go must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-async-task.setu": [
    // The async fn returns the task handle at once: a chan any of capacity 1 the goroutine sends
    // the body's value on. The body is an ordinary block inside a `go func() { ... }()`.
    "func total(n any) any {",
    "\tsetuChan := make(chan any, 1)",
    "\tgo func() {",
    "\t\tsetuChan <- func() any {",
    "\t\t\treturn sum",
    "\t}()",
    "\treturn setuChan",
    // The sync function beside it is an ordinary Go func.
    "func double(x any) any {",
    "\treturn setuMul(x, 2)",
    // Both are called directly; a call of an async fn is the handle.
    "\tsetuPrint(total(10))",
    "\tsetuPrint(double(4))",
  ],
  "02-nested-async.setu": [
    "func inner(n any) any {",
    "\treturn setuAdd(n, 1)",
    "func outer(n any) any {",
    "\t\t\tvar handle any = inner(n)",
    "\t\t\treturn handle",
    "\tsetuPrint(outer(1))",
  ],
  "03-channels.setu": [
    // A channel[T] parameter is declared chan any: Go rejects a send on an any.
    "func fill(ch chan any, n any) any {",
    "\tch <- n",
    "func drain(ch chan any) any {",
    "\tvar v any = <-ch",
    // channel[int](capacity: 16) is make(chan any, 16); channel[int]() is make(chan any).
    "var tx chan any = make(chan any, 16)",
    "\ttx <- 7",
    "\tvar got any = <-tx",
    "var unbuffered chan any = make(chan any)",
    // A send in expression position is the shim's setuSend, because Go has no send expression.
    "var sent any = setuSend(ch, 3)",
    "\tsetuPrint(relay())",
  ],
  "04-unsupported.setu": [
    // The async fn is emitted; the agent that holds the task group is not.
    "func ping(n any) any {",
    "\tgo func() {",
    "// agent 'Worker' is not emitted by the Go backend yet.",
    "\tsetuPrint(ping(2))",
  ],
};

/** The diagnostics each fixture emits in the `goroutines: "go"` mode. Only 04 is reported: a task
 *  group is an agent's `task` item, and an agent is E8991 in this backend. */
const EXPECTED_DIAGNOSTICS: Readonly<Record<string, readonly string[]>> = {
  "01-async-task.setu": [],
  "02-nested-async.setu": [],
  "03-channels.setu": [],
  "04-unsupported.setu": ["E8991"],
};

/** The marker the concurrency helpers of the shim start with. */
const CONCURRENCY_MARKER = "// ---- Setu concurrency helpers (WP-054) ----";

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

/** Compile one source text to Go. */
function compile(source: string, options: GoEmitOptions = { goroutines: "go" }): GoEmitResult {
  return emitGoModule(hirOf(source), options);
}

/** Compile one fixture by name in the goroutine mode. */
function emitFixture(name: string): GoEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

// ---- a structural check of the emitted Go ------------------------------------------------------

/** The part of an emitted module the emitter wrote itself: everything from the declarations marker
 *  on. The runtime shim above it is not part of the scan — it defines the helpers the declarations
 *  are checked against. */
function declarationsOf(code: string): string {
  const start = code.indexOf("// ---- declarations ----");
  return start === -1 ? "" : code.slice(start);
}

/** The Go source with every comment and string literal blanked out, so a brace inside a string is
 *  not counted as a brace. */
function goCodeOnly(code: string): string {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const ch = code.charAt(i);
    const next = code.charAt(i + 1);
    if (ch === "/" && next === "/") {
      while (i < code.length && code.charAt(i) !== "\n") i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      while (i < code.length) {
        const current = code.charAt(i);
        if (current === "\\") {
          i += 2;
          continue;
        }
        i += 1;
        if (current === quote) break;
      }
      out += " ";
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** The names the runtime shim defines: every `func setuXxx(` and every `var setuXxx`, of the base
 *  shim and — when the module splices them — of the concurrency helpers. */
function runtimeDefines(withConcurrency: boolean): Set<string> {
  const names = new Set<string>();
  const source = withConcurrency
    ? `${GO_RUNTIME_SOURCE}\n${GO_CONCURRENCY_SOURCE}`
    : GO_RUNTIME_SOURCE;
  for (const match of source.matchAll(/func (setu[A-Za-z0-9_]*)\(/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  for (const match of source.matchAll(/var (setu[A-Za-z0-9_]*)/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return names;
}

/** The structural problems of one emitted Go file: what a Go compiler would reject before it
 *  looked at a type. An empty list means the source is structurally sound. */
function structuralIssues(code: string, label: string, withConcurrency: boolean): string[] {
  const issues: string[] = [];
  const bare = goCodeOnly(code);
  const defined = runtimeDefines(withConcurrency);

  if (!code.endsWith("\n")) issues.push(`${label}: the file must end in a newline`);
  if (code.includes("\r")) issues.push(`${label}: the file must use LF line endings`);
  if (code.includes("`")) issues.push(`${label}: the file must not contain a raw string literal`);

  const first = code
    .split("\n")
    .map((text) => text.trim())
    .find((text) => text.length > 0 && !text.startsWith("//"));
  if (first !== "package main") {
    issues.push(`${label}: the first statement must be 'package main', found ${String(first)}`);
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

  if (!/\nfunc main\(\) \{\n/.test(code)) issues.push(`${label}: no 'func main()' in the file`);

  // Every runtime helper the emitted code names is one the shim defines, or a `setu`-prefixed
  // local the emitter declared itself (the task channel of an async fn is one). The scan reads
  // the source with its string literals blanked out, so a Setu string that spells a helper name
  // is not mistaken for a call to it.
  const emitted = goCodeOnly(declarationsOf(code));
  const locals = new Set<string>();
  for (const match of emitted.matchAll(/\b(setu[A-Za-z0-9_]*)\s*:=/g)) {
    const name = match[1];
    if (name !== undefined) locals.add(name);
  }
  for (const match of emitted.matchAll(/\bvar\s+(setu[A-Za-z0-9_]*)/g)) {
    const name = match[1];
    if (name !== undefined) locals.add(name);
  }
  for (const match of emitted.matchAll(/\b(setu[A-Za-z0-9_]*)\b/g)) {
    const name = match[1];
    if (name === undefined) continue;
    if (defined.has(name) || locals.has(name)) continue;
    issues.push(`${label}: '${name}' is not defined by the runtime shim`);
  }

  // The import block names exactly the packages the shim uses.
  if (!code.includes("import (\n")) issues.push(`${label}: no import block`);
  for (const path of RUNTIME_IMPORTS) {
    if (!code.includes(`\t"${path}"\n`)) {
      issues.push(`${label}: the import block is missing ${path}`);
    }
    if (!code.includes(`${path}.`)) issues.push(`${label}: ${path} is imported and never used`);
  }

  return issues;
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("go backend concurrency: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
    assert.ok(name in EXPECTED_DIAGNOSTICS, `${name} must have expected diagnostics`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("go backend: goroutine and channel mapping", async (t) => {
  await t.test("the emitted Go contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name] ?? [];
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Go must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("an async fn is emitted as a goroutine, not as an ordinary func", () => {
    const result = emitFixture("01-async-task.setu");
    // The two lines the mapping is written with, from the mapping module.
    assert.ok(result.code.includes(`\t${goSpawnOpen()}\n`));
    assert.ok(result.code.includes(`\t${goSpawnClose()}\n`));
    assert.ok(result.code.includes(`${GO_STATEMENT} func() {`));
    // The task handle: a channel of capacity 1, created with the mapping's own constructor.
    assert.ok(result.code.includes(`\t${TASK_CHANNEL} := ${goChannelNew("1")}\n`));
    assert.ok(result.code.includes(`\treturn ${TASK_CHANNEL}\n`));
    // The body's value is sent on the handle by the goroutine, never returned by the function.
    assert.ok(result.code.includes(`\t\t${TASK_CHANNEL} <- func() any {`));
    // The body is still the body: the loop and its arithmetic are the WP-052 text.
    assert.ok(result.code.includes("\t\t\tfor setuLt(i, n) {"));
    assert.ok(result.code.includes("\t\t\treturn sum"));
  });

  await t.test("the emitted Go is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name, true), []);
      // Every fixture of this package uses a concurrency construct, so the shim carries the
      // concurrency helpers, and they are exactly the source of `GO_CONCURRENCY_SOURCE`.
      assert.ok(result.code.includes(CONCURRENCY_MARKER), `${name} must splice the concurrency shim`);
      assert.ok(result.code.includes(`func ${AWAIT_HELPER}(handle any) any {`));
      assert.ok(result.code.includes(`func ${SEND_HELPER}(target any, value any) any {`));
    }
    // `runtimeLines` is the one place the splice happens.
    assert.equal(
      runtimeLines({ concurrency: true }).length,
      GO_RUNTIME_SOURCE.split("\n").length + GO_CONCURRENCY_SOURCE.split("\n").length,
    );
    assert.equal(runtimeLines().length, GO_RUNTIME_SOURCE.split("\n").length);
    assert.deepEqual(runtimeLines({ concurrency: false }), runtimeLines());
  });

  await t.test("a channel is a chan any, a send is ch <- v and a receive is <-ch", () => {
    const result = emitFixture("03-channels.setu");
    assert.deepEqual(result.diagnostics, []);
    const declarations = declarationsOf(result.code);
    assert.ok(result.code.includes("ch chan any, n any"));
    assert.ok(result.code.includes("\tch <- n\n"));
    assert.ok(result.code.includes("\tvar v any = <-ch\n"));
    // The channel constructs are mapped, not reported as unmapped methods. The scan reads the
    // declarations only: the shim defines `setuMethodCall` and `setuUnsupported`.
    assert.ok(!declarations.includes("setuMethodCall"));
    assert.ok(!declarations.includes("setuUnsupported"));
    // The channel binding keeps the channel type: Go rejects a send on an `any`.
    assert.ok(result.code.includes("var tx chan any = make(chan any, 16)"));
  });

  await t.test("the mapping is reported per fixture, and nothing else is", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(
        result.diagnostics.map((diagnostic) => diagnostic.code),
        EXPECTED_DIAGNOSTICS[name] ?? [],
        `${name} must report exactly its expected diagnostics`,
      );
    }
    const unsupported = emitFixture("04-unsupported.setu");
    assert.ok(unsupported.diagnostics[0]?.cause.includes("agent 'Worker'"));
  });
});

// ---- 3. the default mode -------------------------------------------------------------------

test("go backend concurrency: the default mode is the WP-052 text", async (t) => {
  await t.test("an async fn is E8992 and an ordinary func when the mode is off", () => {
    const source = "async fn later(x: int) -> int {\n  x\n}\n\nprint(later(1))\n";
    const erased = compile(source, {});
    assert.deepEqual(
      erased.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8992"],
    );
    assert.ok(erased.diagnostics[0]?.cause.includes("async fn 'later'"));
    assert.ok(erased.code.includes("func later(x any) any {\n\treturn x\n}\n"));
    assert.ok(!erased.code.includes("go func"));
    assert.ok(!erased.code.includes(CONCURRENCY_MARKER));
    // `goroutines: "erased"` is the default spelled out: the same bytes, the same diagnostics.
    const explicit = compile(source, { goroutines: "erased" });
    assert.equal(explicit.code, erased.code);
    assert.deepEqual(explicit.diagnostics, erased.diagnostics);
  });

  await t.test("a channel is an unmapped method when the mode is off", () => {
    const source = "fn use(ch: channel[int]) -> int {\n  ch.send(1)\n  let v = ch.recv()\n  v\n}\n";
    const erased = compile(source, {});
    assert.deepEqual(
      erased.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8994", "E8994"],
    );
    assert.ok(erased.code.includes("func use(ch any) any {"));
    assert.ok(erased.code.includes('setuMethodCall(ch, "send", 1)'));
    // The same module in the goroutine mode is mapped, with no diagnostic at all.
    const mapped = compile(source, { goroutines: "go" });
    assert.deepEqual(mapped.diagnostics, []);
    assert.ok(mapped.code.includes("func use(ch chan any) any {"));
    assert.ok(mapped.code.includes("\tch <- 1\n"));
    assert.ok(mapped.code.includes("\tvar v any = <-ch\n"));
  });

  await t.test("a module with no concurrency construct keeps the base shim", () => {
    const result = compile("fn add(a: int, b: int) -> int {\n  a + b\n}\n\nprint(add(1, 2))\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(!result.code.includes(CONCURRENCY_MARKER));
    assert.deepEqual(structuralIssues(result.code, "no-concurrency", false), []);
    // And the text is the text the default mode emits.
    const erased = compile("fn add(a: int, b: int) -> int {\n  a + b\n}\n\nprint(add(1, 2))\n", {});
    assert.equal(result.code, erased.code);
  });
});

// ---- 4. the mapping table and the emitter-level functions ----------------------------------

test("go backend concurrency: the mapping table", async (t) => {
  await t.test("the table covers every construct of the feature matrix", () => {
    assert.deepEqual(
      GO_CONCURRENCY_MAPPING.map((row) => row.construct),
      [
        "async fn",
        "spawn",
        "await",
        "channel type",
        "channel new",
        "channel send",
        "channel recv",
        "task group",
      ],
    );
    for (const row of GO_CONCURRENCY_MAPPING) {
      assert.ok(row.note.length > 20, `${row.construct} must say what a reader should know`);
      if (row.emitted !== null) {
        assert.ok(row.emitted.length > 0, `${row.construct} must state its Go form`);
      }
      for (const helper of row.helpers) {
        assert.ok(helper.startsWith("setu"), `${row.construct}: '${helper}' is not a shim helper`);
      }
    }
  });

  await t.test("the Go form of each construct is the one the plan names", () => {
    const row = (construct: string): string | null => {
      const found = GO_CONCURRENCY_MAPPING.find((entry) => entry.construct === construct);
      assert.ok(found !== undefined, `${construct} must be in the table`);
      return found.emitted;
    };
    // async fn: a goroutine whose value travels on a task channel.
    const async = row("async fn") ?? "";
    assert.ok(async.includes("go func() {"));
    assert.ok(async.includes(TASK_CHANNEL));
    assert.ok(async.includes("chan any"));
    // spawn: the `go` statement, and no HIR node behind it.
    assert.equal(row("spawn"), "go func() { ... }()");
    // await: the receive from the task channel.
    assert.equal(row("await"), `${AWAIT_HELPER}(handle)`);
    // channel: chan T, make(chan any, n), ch <- v, <-ch.
    assert.equal(row("channel type"), "chan any");
    assert.equal(row("channel new"), "make(chan any, n)");
    assert.equal(row("channel send"), "ch <- v");
    assert.equal(row("channel recv"), "<-ch");
    // A task group is an agent's task item: no Go form yet, and the table says so.
    assert.equal(row("task group"), null);
    assert.deepEqual(
      GO_CONCURRENCY_MAPPING.find((entry) => entry.construct === "task group")?.helpers,
      [],
    );
    // The two helpers the mapping reaches for are the shim's own names.
    assert.deepEqual(
      GO_CONCURRENCY_MAPPING.find((entry) => entry.construct === "await")?.helpers,
      [AWAIT_HELPER],
    );
    assert.deepEqual(
      GO_CONCURRENCY_MAPPING.find((entry) => entry.construct === "channel send")?.helpers,
      [SEND_HELPER],
    );
  });

  await t.test("the emitter-level functions build those forms", () => {
    assert.equal(goSpawnOpen(), "go func() {");
    assert.equal(goSpawnClose(), "}()");
    assert.equal(goAwait("handle"), `${AWAIT_HELPER}(handle)`);
    assert.equal(goChannelType("any"), "chan any");
    assert.equal(goChannelType("int"), "chan int");
    assert.equal(goChannelNew("16"), "make(chan any, 16)");
    assert.equal(goChannelNew(null), "make(chan any)");
    assert.equal(goSend("ch", "v"), "ch <- v");
    assert.equal(goSendCall("ch", "v"), `${SEND_HELPER}(ch, v)`);
    assert.equal(goRecv("ch"), "<-ch");
    assert.equal(goTaskType(), "chan any");
    // The constants the emitter and the table are written with are the Setu spellings.
    assert.equal(CHANNEL_TYPE_NAME, "channel");
    assert.equal(SEND_METHOD, "send");
    assert.equal(RECV_METHOD, "recv");
    assert.equal(CAPACITY_ARG, "capacity");
  });

  await t.test("the helpers the mapping names are defined by the shim", () => {
    const defined = runtimeDefines(true);
    for (const name of [AWAIT_HELPER, SEND_HELPER, "setuChanOf"]) {
      assert.ok(defined.has(name), `${name} must be defined by the runtime shim`);
    }
    // `setuAwait` and `setuSend` are the only concurrency helpers a caller can reach; both report
    // through `setuFail`, which the base shim defines.
    assert.ok(defined.has("setuFail"));
    assert.ok(GO_CONCURRENCY_SOURCE.includes(`${AWAIT_HELPER}(handle any) any`));
    assert.ok(GO_CONCURRENCY_SOURCE.includes(`${SEND_HELPER}(target any, value any) any`));
    // Nothing the concurrency helpers reach for is missing from the base shim.
    for (const name of ["setuFail", "setuShow", "setuNoneValue"]) {
      assert.ok(defined.has(name), `${name} must be in the base shim`);
    }
  });
});

// ---- 5. determinism, the options and the splice ---------------------------------------------

test("go backend concurrency: determinism and the options", async (t) => {
  await t.test("the same module emits byte-identical text twice", () => {
    for (const name of FIXTURE_NAMES) {
      const first = emitFixture(name);
      const second = emitFixture(name);
      assert.equal(first.code, second.code, `${name} must emit the same text twice`);
      assert.deepEqual(
        first.diagnostics.map((diagnostic) => diagnostic.code),
        second.diagnostics.map((diagnostic) => diagnostic.code),
      );
    }
  });

  await t.test("the runtime option still works in the goroutine mode", () => {
    const result = compile(readFileSync(join(FIXTURES, "01-async-task.setu"), "utf8"), {
      goroutines: "go",
      runtime: "none",
    });
    assert.deepEqual(result.diagnostics, []);
    assert.ok(!result.code.includes(CONCURRENCY_MARKER));
    assert.ok(!result.code.includes("import ("));
    // The emitted body is the same text: only the shim is left out.
    assert.ok(result.code.includes("\tsetuChan := make(chan any, 1)"));
    assert.ok(result.code.includes("\tgo func() {"));
  });

  await t.test("the concurrency shim is spliced only when a construct needs it", () => {
    const withAsync = compile("async fn f() -> int {\n  1\n}\n\nprint(f())\n");
    assert.ok(withAsync.code.includes(CONCURRENCY_MARKER));
    const withChannel = compile("fn f() -> int {\n  let ch = channel[int](2)\n  ch.send(1)\n  1\n}\n");
    assert.ok(withChannel.code.includes(CONCURRENCY_MARKER));
    const withChannelType = compile("fn f(ch: channel[int]) -> int {\n  1\n}\n");
    assert.ok(withChannelType.code.includes(CONCURRENCY_MARKER));
    const plain = compile("fn f() -> int {\n  1\n}\n");
    assert.ok(!plain.code.includes(CONCURRENCY_MARKER));
  });

  await t.test("errors: \"go\" leaves an async fn's handle as any", () => {
    const source =
      "async fn load() -> Result[int, string] {\n  Ok(1)\n}\n\nfn sync_load() -> Result[int, string] {\n  Ok(2)\n}\n\nprint(load())\n";
    const result = compile(source, { goroutines: "go", errors: "go" });
    assert.deepEqual(result.diagnostics, []);
    // The async fn returns the handle as `any`: its value travels on the task channel, so there
    // is no pair to carry.
    assert.ok(result.code.includes("func load() any {"));
    assert.ok(result.code.includes("\t\t\treturn setuOk(1)"));
    // A synchronous Result-returning function is unaffected by the goroutine mode.
    assert.ok(result.code.includes("func sync_load() (any, error) {"));
    // And a call of the async fn is not treated as a checked call.
    assert.ok(result.code.includes("\tsetuPrint(load())"));
  });
});

// ---- 6. diagnostics ------------------------------------------------------------------------

test("go backend concurrency: what the mode still does not emit", async (t) => {
  await t.test("a task group is an agent, and an agent is E8991", () => {
    const result = emitFixture("04-unsupported.setu");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8991"],
    );
    assert.ok(result.diagnostics[0]?.cause.includes("agent 'Worker'"));
    // The async fn beside it is still emitted, so the rest of the module compiles.
    assert.ok(result.code.includes("func ping(n any) any {"));
    assert.ok(result.code.includes("\treturn setuChan"));
  });

  await t.test("a send on a receiver that is not a known channel is still E8994", () => {
    // The emitter maps a send or a receive only on a receiver it knows is a channel, because it
    // has no struct methods of its own to tell one from the other.
    const result = compile("fn f(box: int) -> int {\n  box.send(1)\n  1\n}\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8994"],
    );
    assert.ok(result.code.includes('setuMethodCall(box, "send", 1)'));
  });

  await t.test("a channel constructor with more than one argument is E8992", () => {
    const result = compile("fn f() -> int {\n  let ch = channel[int](1, 2)\n  1\n}\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8992"],
    );
    assert.ok(result.diagnostics[0]?.cause.includes("channel constructor with 2 arguments"));
  });

  await t.test("a named channel argument that is not the capacity is E8996", () => {
    const result = compile("fn f() -> int {\n  let ch = channel[int](size: 1)\n  1\n}\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E8996"],
    );
    assert.ok(result.diagnostics[0]?.cause.includes("argument 'size'"));
    // The capacity is still emitted, in positional order: Go has no named arguments.
    assert.ok(result.code.includes("var ch chan any = make(chan any, 1)"));
  });

  await t.test("spawn and await do not parse, so no fixture can reach them", () => {
    for (const source of [
      "fn f() -> int {\n  spawn { work() }\n  1\n}\n",
      "fn f() -> int {\n  let v = await(t)\n  v\n}\n",
    ]) {
      const lexed = lex(source);
      const tokenList = Array.isArray(lexed) ? lexed : lexed.tokens;
      const parsed = parse(tokenList);
      assert.ok(
        parsed.diagnostics.length > 0,
        "the parser must reject a spawn or an await expression",
      );
      assert.equal(parsed.diagnostics[0]?.code, "E2001");
    }
  });
});

// ---- 7. name spelling ----------------------------------------------------------------------

test("go backend concurrency: a Setu name cannot collide with the task channel", () => {
  const source =
    "async fn f() -> int {\n  let setuChan = 1\n  let ch = channel[int](2)\n  ch.send(setuChan)\n  return setuChan\n}\n\nprint(f())\n";
  const result = compile(source);
  assert.deepEqual(result.diagnostics, []);
  // The task channel keeps the emitter's own name; the Setu local is renamed with one trailing
  // underscore, as every `setu`-prefixed Setu name is.
  assert.ok(result.code.includes("\tsetuChan := make(chan any, 1)"));
  assert.ok(result.code.includes("\t\t\tvar setuChan_ any = 1"));
  assert.ok(result.code.includes("\t\t\tch <- setuChan_"));
  assert.ok(result.code.includes("\t\t\treturn setuChan_"));
  assert.deepEqual(structuralIssues(result.code, "name-spelling", true), []);
});
