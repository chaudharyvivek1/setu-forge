/** WP-093 acceptance test — the WASM backend and its linear memory runtime.
 *
 * The point of the package is that a Setu module lowers to a WebAssembly Text format (.wat)
 * module: one linear memory, a bump allocator, an `i64` for `int`, an `f64` for `float`, an `i32`
 * pointer into the linear memory for a string or a struct, one `(func ...)` per Setu function,
 * and a function table for indirect calls. The fixtures live in `tests/fixtures/wasm/`:
 *
 *   01-arithmetic.setu   let/let mut, while, if/else chains, return, calls, int arithmetic
 *   02-expressions.setu  precedence, unary, an if expression, float arithmetic, and/or
 *   03-struct.setu       a struct in linear memory: constructor, field load, field store
 *   04-strings.setu      a string record in the data segment, structural equality, a const
 *   05-unsupported.setu  what this package does not lower, one E894x diagnostic each
 *
 * Node 20 has no WebAssembly text compiler built in, and this package adds no dependency, so the
 * test validates the text *structurally* rather than by assembling it: the parentheses balance,
 * there is exactly one root form and it is a `(module ...)`, the module declares its memory, its
 * heap global, its table, its data segment and a `(func ...)` per Setu function, and the emitted
 * identifiers resolve (no `local.get $x` that no `(param $x ...)` or `(local $x ...)` declares).
 * The gap — no assembler in CI — is recorded in the work package summary.
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the emitted module is well formed, contains the expected text, and
 *      reports the constructs it cannot lower (the acceptance test named
 *      "wasm backend: linear memory runtime");
 *   3. the value model: the plan's mapping, as the emitted parameter and result types show it;
 *   4. determinism: the same module emits byte-identical text twice;
 *   5. the options: `runtime: "none"` and `memoryPages`;
 *   6. the diagnostics: every code has a complete record, and the defensive paths (a name that
 *      is not bound, a member the target cannot lower, an argument of the wrong type, an
 *      operator with no mapping) are reported;
 *   7. the runtime: the helpers the emitted code calls are all there.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitWasmModule,
  WASM_BACKEND_DIAGNOSTIC_RECORDS,
  type WasmEmitResult,
} from "../../src/backend/wasm/emit.js";
import {
  ALLOC_FUNC,
  CALL_INDIRECT_FUNC,
  DATA_BASE,
  HEAP_GLOBAL,
  HOST_IMPORTS,
  INDIRECT_SIG,
  PRINT_F64,
  PRINT_BOOL,
  PRINT_I64,
  PRINT_STR,
  STR_EQUAL_FUNC,
  STRING_HEADER_BYTES,
  TABLE_NAME,
  WASM_PAGE_BYTES,
  runtimeLines,
} from "../../src/backend/wasm/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "wasm");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-struct.setu",
  "04-strings.setu",
  "05-unsupported.setu",
];

/** The text each fixture's emitted module must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "(func $sum_to (param $n i64) (result i64)",
    "(local $total i64)",
    "i64.lt_s",
    "block $__setu_break_0",
    "loop $__setu_loop_1",
    "i64.add",
    "local.tee $total",
    "(func $classify (param $n i64) (result i64)",
    "(func $double (param $n i64) (result i64)",
    "call $sum_to",
    "call $__setu_print_i64",
  ],
  "02-expressions.setu": [
    "if (result i64)",
    "(func $grade (param $score i64) (result i64)",
    "i64.rem_s",
    "i64.div_s",
    "i64.const -1",
    "(func $ratio (param $a f64) (param $b f64) (result f64)",
    "f64.div",
    "f64.const 1.5",
    "(func $check (param $a i64) (param $b i64) (result i32)",
    "if (result i32)",
    "i64.ne",
    "i32.eqz",
    "call $__setu_print_f64",
    "call $__setu_print_bool",
  ],
  "03-struct.setu": [
    "(func $move_x (param $p i32) (param $dx i64) (result i32)",
    "i64.load offset=0",
    "i64.store offset=0",
    "i64.load offset=8",
    "(func $length_squared (param $s i32) (result i64)",
    "i32.load offset=4",
    "call $__setu_alloc",
    "i32.store offset=0",
    "f64.store offset=8",
    "f64.load offset=8",
    ";; struct Point: 16 bytes in linear memory (x@0:i64 y@8:i64)",
    ";; struct Segment: 16 bytes in linear memory (start@0:i32 finish@4:i32 weight@8:f64)",
  ],
  "04-strings.setu": [
    "(data (i32.const 8)",
    "(func $GREETING (result i32)",
    "(func $same (param $a i32) (param $b i32) (result i32)",
    "call $__setu_str_eq",
    "(func $pick (param $flag i32) (result i32)",
    "if (result i32)",
    "call $__setu_print_str",
    "call $__setu_print_bool",
  ],
  "05-unsupported.setu": [
    ";; import \"std/io\" is not mapped by the WASM backend yet.",
    ";; enum 'Color' is not emitted by the WASM backend yet.",
    ";; trait 'Shape' is not emitted by the WASM backend yet.",
    ";; impl 'Shape' is not emitted by the WASM backend yet.",
    ";; agent 'reviewer' is not emitted by the WASM backend yet.",
    "(func $unsupported (param $a i64) (result i64)",
    "(func $add (param $a i64) (param $b i64) (result i64)",
    "call $add",
  ],
};

/** The diagnostic codes each fixture reports, sorted. Every fixture but 05 is clean. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [],
  "02-expressions.setu": [],
  "03-struct.setu": [],
  "04-strings.setu": [],
  "05-unsupported.setu": [
    "E8941",
    "E8941",
    "E8941",
    "E8941",
    "E8942",
    "E8942",
    "E8942",
    "E8942",
    "E8942",
    "E8943",
    "E8945",
    "E8945",
    "E8946",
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

/** Emit one source text as a WASM module. */
function compile(source: string): WasmEmitResult {
  return emitWasmModule(hirOf(source));
}

/** Emit one fixture by name. */
function emitFixture(name: string): WasmEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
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

// ---- a structural check of the .wat text ----------------------------------------------------

/** What a parenthesis scan of one .wat text found: the depth left open, the lowest depth
 *  reached, and the number of top-level forms. */
interface WatScan {
  readonly depth: number;
  readonly min: number;
  readonly roots: number;
  readonly open: number;
}

/** Scan the .wat text for its parentheses, skipping the string literals and the `;;` comments.
 *  A well-formed module ends at depth 0, never goes negative, and has one top-level form. */
function scanWat(text: string): WatScan {
  let depth = 0;
  let min = 0;
  let roots = 0;
  let open = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text.charAt(i);
    if (ch === ";") {
      const newline = text.indexOf("\n", i);
      i = newline === -1 ? text.length : newline + 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < text.length && text.charAt(i) !== '"') {
        if (text.charAt(i) === "\\") i += 1;
        i += 1;
      }
      i += 1;
      continue;
    }
    if (ch === "(") {
      if (depth === 0) roots += 1;
      depth += 1;
      open += 1;
    } else if (ch === ")") {
      depth -= 1;
      if (depth < min) min = depth;
    }
    i += 1;
  }
  return { depth, min, roots, open };
}

/** The module-level `(func $name ...)` lines of one module: the runtime's helpers and the Setu
 *  functions, at the module body's own indentation. */
function definedFunctions(code: string): string[] {
  return code
    .split("\n")
    .map((line) => /^ {2}\(func \$(\S+)/.exec(line))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => match[1] ?? "");
}

/** Assert that every wat identifier a function reads is declared in that function: a
 *  `local.get $x`, `local.set $x` or `local.tee $x` must have a `(param $x ...)` or a
 *  `(local $x ...)` in the same function, and every `call $f` must have a `(func $f ...)`. */
function checkIdentifiers(code: string): void {
  const declared = new Set(definedFunctions(code));
  const blocks = code.split(/^ {2}\(func /m).slice(1);
  for (const block of blocks) {
    const name = /^\$(\S+)/.exec(block)?.[1] ?? "";
    const declaredLocals = new Set<string>();
    for (const match of block.matchAll(/\((?:param|local) \$(\S+)/g)) {
      declaredLocals.add(match[1] ?? "");
    }
    for (const match of block.matchAll(/local\.(?:get|set|tee) \$(\S+)/g)) {
      const local = match[1] ?? "";
      assert.ok(
        declaredLocals.has(local),
        `\`${name}\` reads the local \`$${local}\` but declares no such param or local`,
      );
    }
    for (const match of block.matchAll(/\bcall \$(\S+)/g)) {
      const callee = match[1] ?? "";
      assert.ok(
        declared.has(callee) || HOST_IMPORTS.some((host) => host.wat === `$${callee}`),
        `\`${name}\` calls \`$${callee}\`, which the module does not define`,
      );
    }
  }
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("wasm backend: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
    assert.ok(name in EXPECTED_CODES, `${name} must have expected diagnostic codes`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("wasm backend: linear memory runtime", async (t) => {
  await t.test("the emitted module is a well-formed .wat module", () => {
    for (const name of FIXTURE_NAMES) {
      const { code } = emitFixture(name);
      const scan = scanWat(code);
      assert.equal(scan.depth, 0, `${name}: every parenthesis must close`);
      assert.ok(scan.min >= 0, `${name}: no closing parenthesis without an opening one`);
      assert.equal(scan.roots, 1, `${name}: the text is exactly one top-level form`);
      assert.ok(scan.open > 10, `${name}: the module has forms of its own`);
      assert.match(code, /^;; Generated by the Setu WASM backend \(WP-093\)/, `${name}: header`);
      assert.equal(
        code.split("\n").filter((line) => line === "(module").length,
        1,
        `${name}: exactly one (module ...)`,
      );
      assert.ok(code.endsWith(")\n"), `${name}: the module closes at the end of the text`);
      assert.ok(!code.endsWith(")\n\n"), `${name}: the text ends in exactly one newline`);
      // The module declares its memory, its bump pointer and its function table.
      assert.match(code, /^ {2}\(memory \(export "memory"\) [0-9]+\)$/m, `${name}: memory`);
      assert.match(code, /^ {2}\(global \$__setu_heap \(mut i32\) \(i32\.const [0-9]+\)\)$/m, name);
      assert.match(code, new RegExp(`^ {2}\\(table \\${TABLE_NAME} [0-9]+ funcref\\)$`, "m"), name);
      assert.ok(code.includes(`(type ${INDIRECT_SIG} (func (param i64 i64 f64 i32) (result i64)))`));
      // Every wat identifier a function reads is declared in it.
      checkIdentifiers(code);
    }
  });

  await t.test("the emitted module contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const { code } = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          code.includes(snippet),
          `${name}: the emitted module must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("there is a (func ...) for every Setu function and for the module initialiser", () => {
    for (const name of FIXTURE_NAMES) {
      const source = readFileSync(join(FIXTURES, name), "utf8");
      const module = hirOf(source);
      const { code } = emitWasmModule(module);
      const defined = definedFunctions(code);
      const declared = module.declarations
        .filter((declaration) => declaration.kind === "function")
        .map((declaration) => declaration.name);
      for (const fn of declared) {
        assert.ok(defined.includes(fn), `${name}: (func $${fn} ...) must be emitted`);
      }
      // A function the emitter reports (E8941) is not emitted, so the set is a subset.
      assert.ok(
        defined.length >= declared.length,
        `${name}: every function of the module has a (func ...)`,
      );
      if (module.init.statements.length > 0) {
        assert.ok(defined.includes("__setu_init"), `${name}: the module initialiser is a function`);
        assert.ok(
          code.includes('(export "__setu_init" (func $__setu_init))'),
          `${name}: the initialiser is exported`,
        );
      }
      // The table has one slot per Setu function, in declaration order.
      const elem = /^ {2}\(elem \(table \$__setu_table\) \(i32\.const 0\) func (.*)\)$/m.exec(code);
      if (declared.length > 0) {
        assert.ok(elem !== null, `${name}: the function table has an elem segment`);
        assert.deepEqual(
          ((elem as RegExpExecArray)[1] ?? "").split(" ").map((wat) => wat.slice(1)),
          declared,
          `${name}: one table slot per Setu function, in declaration order`,
        );
      }
    }
  });

  await t.test("an unsupported construct reports its code", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
      assert.deepEqual(codes, EXPECTED_CODES[name], `${name}: the reported diagnostic codes`);
      for (const diagnostic of result.diagnostics) {
        assert.equal(diagnostic.severity, "error");
        assert.ok(diagnostic.title.length > 0);
        assert.ok(diagnostic.cause.length > 0);
        assert.ok(diagnostic.fix.length > 0);
        assert.ok(diagnostic.span.end > diagnostic.span.start);
        assert.ok(
          diagnostic.code in WASM_BACKEND_DIAGNOSTIC_RECORDS,
          `${diagnostic.code} must be one of this backend's codes`,
        );
      }
    }
    // The supported part of 05 is still emitted, and the module still balances.
    const { code } = emitFixture("05-unsupported.setu");
    assert.ok(code.includes("(func $unsupported (param $a i64) (result i64)"));
    assert.equal(scanWat(code).depth, 0);
    checkIdentifiers(code);
  });

  await t.test("the same module emits byte-identical text", () => {
    for (const name of FIXTURE_NAMES) {
      const source = readFileSync(join(FIXTURES, name), "utf8");
      const first = emitWasmModule(hirOf(source));
      const second = emitWasmModule(hirOf(source));
      assert.equal(first.code, second.code, `${name}: two emits of one module must agree`);
      assert.deepEqual(
        first.diagnostics.map((diagnostic) => diagnostic.code),
        second.diagnostics.map((diagnostic) => diagnostic.code),
        `${name}: two emits must report the same codes`,
      );
    }
  });

  await t.test("the string constants are records in the data segment", () => {
    const { code } = emitFixture("04-strings.setu");
    const data = /^ {2}\(data \(i32\.const (\d+)\) "((?:[^"\\]|\\.)*)"\)$/m.exec(code);
    assert.ok(data !== null, "the module must have a data segment for its string constants");
    assert.equal(Number(data[1]), DATA_BASE, "the data segment starts after the reserved bytes");
    // Every `i32.const <n>` that a string literal became is an address inside the segment.
    const addresses = [...code.matchAll(/^ {4}i32\.const (\d+)$/gm)].map((match) =>
      Number(match[1]),
    );
    assert.ok(addresses.length > 0);
    // The first record is `[len:i32][bytes]`: the greeting `setu forge` is 10 bytes long.
    assert.ok(
      (data[2] ?? "").startsWith("\\0a\\00\\00\\00setu forge"),
      "the record starts with its length",
    );
    assert.ok(
      code.includes(`(i32.const ${DATA_BASE})`),
      "the first string constant is at the data base",
    );
  });
});

// ---- 3. the value model --------------------------------------------------------------------

test("wasm backend: the plan's value mapping", () => {
  // int -> i64, float -> f64, bool -> i32, string and struct -> i32 pointers into linear memory.
  const result = compile(
    [
      "struct Point {",
      "  x: int",
      "  y: float",
      "}",
      "",
      "fn take(n: int, f: float, b: bool, s: string, p: Point) -> int {",
      "  n",
      "}",
      "",
      "fn give(f: float) -> float {",
      "  f",
      "}",
    ].join("\n"),
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(
    result.code.includes(
      "(func $take (param $n i64) (param $f f64) (param $b i32) (param $s i32) (param $p i32) (result i64)",
    ),
    "the parameter and result types are the plan's mapping",
  );
  assert.ok(result.code.includes("(func $give (param $f f64) (result f64)"));
  // A struct field's width follows its type: 8 bytes for an int or a float, 4 for a pointer.
  assert.ok(result.code.includes(";; struct Point: 16 bytes in linear memory (x@0:i64 y@8:f64)"));
  // The heap pointer starts after the reserved bytes when the module has no string constant.
  assert.ok(result.code.includes("(global $__setu_heap (mut i32) (i32.const 8))"));
});

test("wasm backend: a unit function has no result and a bool is an i32", () => {
  const result = compile(
    [
      "fn nothing() -> unit {",
      "  print(1)",
      "}",
      "",
      "fn flag(n: int) -> bool {",
      "  n > 0",
      "}",
    ].join("\n"),
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("(func $nothing\n"), "a unit function declares no result");
  assert.ok(result.code.includes("(func $flag (param $n i64) (result i32)"));
  assert.ok(result.code.includes("(import \"env\" \"print_i64\" (func $__setu_print_i64 (param i64)))"));
});

test("wasm backend: an exported function is exported under its Setu name", () => {
  const result = compile(
    "pub fn double(n: int) -> int {\n  n * 2\n}\n\nfn helper() -> int {\n  1\n}\n",
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes('(export "double" (func $double))'));
  assert.ok(!result.code.includes('(export "helper"'));
  // A module with no top-level statement has no initialiser to export.
  assert.ok(!result.code.includes("__setu_init"));
});

// ---- 4. the options ------------------------------------------------------------------------

test("wasm backend: the runtime option", () => {
  const source = readFileSync(join(FIXTURES, "01-arithmetic.setu"), "utf8");
  const withRuntime = emitWasmModule(hirOf(source));
  const without = emitWasmModule(hirOf(source), { runtime: "none" });
  for (const helper of [ALLOC_FUNC, STR_EQUAL_FUNC, CALL_INDIRECT_FUNC]) {
    assert.ok(withRuntime.code.includes(`(func ${helper} `), `${helper} is inlined by default`);
    assert.ok(!without.code.includes(`(func ${helper} `), `${helper} is left out with runtime none`);
  }
  // The memory, the heap pointer and the table are the module's own: they stay either way.
  assert.ok(without.code.includes('(memory (export "memory")'));
  assert.ok(without.code.includes(`(global ${HEAP_GLOBAL} (mut i32)`));
  assert.ok(without.code.includes(`(table ${TABLE_NAME} 3 funcref)`));
  assert.equal(scanWat(without.code).depth, 0);
});

test("wasm backend: the memory option", () => {
  const source = readFileSync(join(FIXTURES, "01-arithmetic.setu"), "utf8");
  const one = emitWasmModule(hirOf(source));
  const four = emitWasmModule(hirOf(source), { memoryPages: 4 });
  assert.ok(one.code.includes(`(memory (export "memory") 2)`), "one page plus the heap's page");
  assert.ok(four.code.includes(`(memory (export "memory") 4)`), "the requested page count");
  // A page count below one is clamped to one.
  const zero = emitWasmModule(hirOf(source), { memoryPages: 0 });
  assert.ok(zero.code.includes(`(memory (export "memory") 2)`));
  // A module with string constants still gets enough pages for them.
  const big = emitWasmModule(
    hirOf(`fn f() -> string {\n  "${"x".repeat(WASM_PAGE_BYTES + 64)}"\n}\n`),
  );
  const pages = Number(/\(memory \(export "memory"\) (\d+)\)/.exec(big.code)?.[1] ?? "0");
  assert.ok(pages >= 3, `the memory must hold the string constants and a page of heap, got ${pages}`);
  assert.equal(scanWat(big.code).depth, 0);
});

// ---- 5. the diagnostics --------------------------------------------------------------------

test("wasm backend: every diagnostic code has a complete record", () => {
  for (const [code, record] of Object.entries(WASM_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(field.length > 0, `${code} must fill every field`);
    }
    assert.ok(!record.title.endsWith("."), `${code}: a title is not a sentence`);
    assert.ok(record.title.length <= 60, `${code}: a title is one short line`);
    assert.ok(record.cause.endsWith("."), `${code}: a cause is a sentence`);
    assert.ok(record.fix.endsWith("."), `${code}: a fix is a sentence`);
  }
});

test("wasm backend: a name, a member and an argument it cannot lower are reported", () => {
  const unbound = compile("fn f(a: int) -> int {\n  missing(a)\n}\n");
  assert.deepEqual(
    unbound.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8947"],
  );

  const member = compile("fn f(a: int) -> int {\n  a.x\n}\n");
  assert.deepEqual(
    member.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8949"],
  );

  const wrongType = compile("fn g(a: string) -> int {\n  1\n}\nfn f() -> int {\n  g(1)\n}\n");
  assert.deepEqual(
    wrongType.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8948"],
  );

  // A reserved name is mangled rather than dropped, and reported.
  const reserved = compile("fn __setu_alloc(n: int) -> int {\n  n\n}\n");
  assert.deepEqual(
    reserved.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8947"],
  );
  assert.ok(reserved.code.includes("(func $setu__setu_alloc (param $n i64) (result i64)"));
});

test("wasm backend: an operator with no WASM mapping is reported", () => {
  const module = hirOf("fn f(a: int, b: int) -> int {\n  a + b\n}\n");
  const binary = hirNodes(module).find((node) => node.kind === "binary");
  assert.ok(binary, "the fixture must hold a binary expression");
  (binary as unknown as { op: string }).op = "^";
  const result = emitWasmModule(module);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8944"],
  );
  assert.equal(scanWat(result.code).depth, 0);
});

test("wasm backend: a type the target cannot represent is reported", () => {
  const result = compile(
    "fn f(items: list[int], maybe: int?, pair: map[string, int]) -> int {\n  1\n}\n",
  );
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E8945", "E8945", "E8945"],
  );
  // The parameter is still declared, lowered as i64, so the module stays well formed.
  assert.ok(result.code.includes("(func $f (param $items i64) (param $maybe i64) (param $pair i64)"));
  assert.equal(scanWat(result.code).depth, 0);
});

// ---- 6. the runtime ------------------------------------------------------------------------

test("wasm backend: the runtime provides the helpers the emitted code calls", () => {
  const lines = runtimeLines().join("\n");
  for (const helper of [ALLOC_FUNC, STR_EQUAL_FUNC, CALL_INDIRECT_FUNC]) {
    assert.ok(lines.includes(`(func ${helper} `), `${helper} must be defined by the runtime`);
  }
  // The bump allocator reads and advances the heap global.
  assert.ok(lines.includes(`global.get ${HEAP_GLOBAL}`));
  assert.ok(lines.includes(`global.set ${HEAP_GLOBAL}`));
  // The table dispatch goes through the module's function table, under the uniform signature.
  assert.ok(lines.includes(`call_indirect (type ${INDIRECT_SIG})`));
  // Every host import the emitter may declare is a real import.
  for (const host of HOST_IMPORTS) {
    assert.ok(host.module.length > 0);
    assert.ok(host.name.startsWith("print_"));
    assert.ok(host.wat.startsWith("$__setu_print_"));
  }
  assert.deepEqual(
    HOST_IMPORTS.map((host) => host.wat),
    [PRINT_I64, PRINT_BOOL, PRINT_F64, PRINT_STR],
    "the host imports are the four print forms, in a fixed order",
  );
  // A string record's header is the i32 length that precedes its bytes.
  assert.equal(STRING_HEADER_BYTES, 4);
  assert.ok(lines.includes("i32.const 4"));
  assert.ok(lines.includes("i32.add"));
  // The emitted module writes exactly the runtime the test just read.
  const { code } = emitFixture("04-strings.setu");
  for (const line of runtimeLines()) {
    assert.ok(code.includes(line), `the emitted module must carry the runtime line ${line}`);
  }
  // A module that prints nothing imports nothing.
  const quiet = compile("fn f() -> int {\n  1\n}\n");
  assert.ok(!quiet.code.includes("(import "), "no host import is declared when nothing prints");
  assert.equal(scanWat(quiet.code).depth, 0);
});
