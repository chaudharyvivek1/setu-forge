/** WP-097 acceptance test — the Lua 5.4 backend for expressions, statements and declarations.
 *
 * The point of the package is that the emitted Lua is a Lua program: every fixture is lowered
 * (lex -> parse -> cst-to-ast -> lowerAst -> emitLuaModule) and the emitted text is checked for
 * the things a Lua parser would reject first. No Lua toolchain is available in the sandbox this
 * package was written in (and none is installed by `npm install`), so the checks are structural:
 *
 *   - every `function` / `if` / `do` (and `repeat`) is closed by one `end` (one `until`), and
 *     every parenthesis, bracket and brace balances, with string literals and comments blanked
 *     out first so a `end` inside a string is not counted;
 *   - every `setu.<helper>` the emitted module names is a helper the runtime shim defines;
 *   - the shim is one table (`local setu = {}`) and the emitted file ends in one newline.
 *
 * The fixtures live in `tests/fixtures/lua/`:
 *
 *   01-arithmetic.setu     let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, lambdas, an if expression, a pipe, match
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-statements.setu     a nested block, a for loop over a string, indexing
 *   05-strings.setu        a raw string, a triple-quoted string, a byte literal (text only)
 *   06-unsupported.setu    what this package does not emit, one E99xx diagnostic each
 *
 * Sections of the test:
 *   1. the fixture inventory;
 *   2. the acceptance run: the expected lines, the structure of the emitted source, a module
 *      with no top-level statements, an unknown call, a lambda binding, a module constant and a
 *      match;
 *   3. the string literals of 05, which are checked as text;
 *   4. determinism and the runtime option;
 *   5. diagnostics: every construct this package leaves out is reported, never dropped silently;
 *   6. name spelling: a Setu name that is a Lua keyword, a shim global or a `setu` name is
 *      emitted with a trailing underscore;
 *   7. the runtime shim: every helper the emitted code calls is defined by it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitLuaModule,
  LUA_BACKEND_DIAGNOSTIC_RECORDS,
  type LuaEmitResult,
} from "../../src/backend/lua/emit.js";
import {
  LUA_RUNTIME_SOURCE,
  RUNTIME_NAME,
  RUNTIME_NONE,
  runtimeLines,
} from "../../src/backend/lua/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import type { HirModule } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "lua");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-strings.setu",
  "06-unsupported.setu",
];

/** The text each fixture's emitted Lua must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "local function sum_to(n)",
    "  local total = 0",
    "  while setu.lt(i, n) do",
    "    total = setu.add(total, i)",
    "    i = setu.add(i, 1)",
    "  end",
    "  return total",
    "  elseif setu.eq(n, 0) then",
    '    return "negative"',
    "-- ---- module initialiser ----",
    "setu.print(sum_to(10))",
  ],
  "02-expressions.setu": [
    "local function add(a, b)",
    "  return setu.add(a, b)",
    "local inc = function(x)",
    "  return setu.add(x, 1)",
    "end",
    "local big = (function()",
    "setu.print(setu.sub(setu.add(1, setu.mul(2, 3)), 4))",
    "setu.print(setu.mul(setu.add(1, 2), 3))",
    "setu.print(setu.add(setu.neg(5), 3))",
    "setu.print(setu.negate(false))",
    'setu.print(setu.add("setu", " forge"))',
    "setu.print(inc(5))",
    "setu.print(setu.truthy(true) and setu.truthy(setu.negate(false)))",
    "setu.print(setu.eq(2, 2))",
    "setu.print(setu.ne(2, 3))",
    "  local setuMatch = 2",
    '  if setu.eq(setuMatch, 0) then',
    "    local n = setuMatch",
  ],
  "03-option-result.setu": [
    "local function safe_div(a, b)",
    '    return setu.err("divide by zero")',
    "  return setu.ok(setu.div(a, b))",
    "setu.print(setu.unwrap_or(safe_div(10, 2), 0))",
    "setu.print(setu.is_err(safe_div(1, 0)))",
    "setu.print(setu.unwrap(safe_div(6, 3)))",
    "setu.print(setu.unwrap(setu.some(7)))",
    `local nothing = ${RUNTIME_NONE}`,
    "setu.print(setu.is_none(nothing))",
    "setu.print(setu.unwrap_or(nothing, 4))",
    "setu.print(setu.some(7))",
  ],
  "04-statements.setu": [
    'for _, ch in setu.iter("abc") do',
    "  setu.print(ch)",
    'setu.print(shout("hi"))',
    'setu.print(setu.index("setu", 1))',
    "  do",
    '    local inner = setu.add(text, "!")',
    "    out = inner",
  ],
  "05-strings.setu": [
    'local raw = "a\\\\b"',
    'local banner = "\\nline one\\nline two\\n"',
    "local b = 97",
  ],
  "06-unsupported.setu": [
    '-- import "std/io" is not mapped by the Lua backend yet.',
    "-- struct 'Point' is not emitted by the Lua backend yet.",
    "-- enum 'Colour' is not emitted by the Lua backend yet.",
    "-- defer is not emitted by the Lua backend yet.",
    "-- guard is not emitted by the Lua backend yet.",
    "-- try/catch is not emitted by the Lua backend yet.",
    "local function unsupported(a)",
    "  return setu.add(a, 1)",
    'setu.print(setu.unsupported("mystery", 1, 2))',
    'setu.print(setu.method_call(setu.unsupported("Point", 1, 2), "missing"))',
  ],
};

/** What each runnable fixture prints, one line per `print`, without the trailing newline. It is
 *  the same output the Go backend's fixtures print: the value model is the same one. */
const EXPECTED_OUTPUT: Readonly<Record<string, string>> = {
  "01-arithmetic.setu": ["45", "negative", "zero", "positive"].join("\n"),
  "02-expressions.setu": [
    "5",
    "42",
    "big",
    "3",
    "9",
    "-2",
    "true",
    "setu forge",
    "6",
    "6",
    "true",
    "true",
    "true",
    "many",
  ].join("\n"),
  "03-option-result.setu": ["5", "-1", "true", "2", "7", "true", "4", "Some(7)"].join("\n"),
  "04-statements.setu": ["a", "b", "c", "hi!", "e"].join("\n"),
  "05-strings.setu": "",
};

/** The diagnostic codes each fixture must report, in order. A fixture that is not in the table
 *  must report none. */
const EXPECTED_CODES: Readonly<Record<string, readonly string[]>> = {
  "06-unsupported.setu": [
    "E9905", // the import
    "E9901", // struct
    "E9901", // enum
    "E9902", // async fn
    "E9902", // defer
    "E9902", // guard
    "E9902", // try
    "E9908", // the enum pattern of the match
    "E9904", // the call to `mystery`
    "E9904", // the call to `Point`
    "E9904", // the method `missing`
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

/** Compile one source text to Lua. */
function compile(source: string): LuaEmitResult {
  return emitLuaModule(hirOf(source));
}

/** Compile one fixture by name. */
function emitFixture(name: string): LuaEmitResult {
  return compile(readFileSync(join(FIXTURES, name), "utf8"));
}

/** A fresh temporary directory for one emitted module. */
const TEMP = mkdtempSync(join(tmpdir(), "setu-lua-emit-"));

/** Write emitted Lua to the temporary directory and return the path of the chunk. */
function writeModule(name: string, code: string): string {
  const path = join(TEMP, `${name.replace(/\.setu$/, "")}.lua`);
  writeFileSync(path, code, "utf8");
  return path;
}

/** A Lua interpreter on the PATH, or `null` when there is none. The target is Lua 5.4; `texlua`
 *  (LuaTeX's Lua 5.3) is accepted as a fallback because the emitted text uses nothing 5.4 only. */
function luaInterpreter(): string | null {
  for (const candidate of ["lua5.4", "lua", "texlua"]) {
    try {
      execFileSync(candidate, ["-v"], { stdio: "ignore" });
      return candidate;
    } catch {
      // Not installed: try the next candidate.
    }
  }
  return null;
}

// ---- a structural check of the emitted Lua -----------------------------------------------------

/** The Lua source with every comment and string literal blanked out, so an `end` inside a
 *  string is not counted as a keyword and a `--` inside a string is not read as a comment. */
function luaCodeOnly(code: string): string {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const ch = code.charAt(i);
    const next = code.charAt(i + 1);
    if (ch === "-" && next === "-") {
      // A comment runs to the end of the line, or to the end of a `--[[ ... ]]` block.
      if (code.charAt(i + 2) === "[" && code.charAt(i + 3) === "[") {
        const close = code.indexOf("]]", i + 4);
        i = close === -1 ? code.length : close + 2;
        out += " ";
        continue;
      }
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

/** The helpers the runtime shim defines: every `function setu.name` and every `setu.name =`. */
function runtimeDefines(): Set<string> {
  const names = new Set<string>();
  for (const match of LUA_RUNTIME_SOURCE.matchAll(/function (setu\.[A-Za-z0-9_]+)\(/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  for (const match of LUA_RUNTIME_SOURCE.matchAll(/^(setu\.[A-Za-z0-9_]+) =/gm)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return names;
}

/** The block keywords that open a block and the one that closes it. `while ... do` and
 *  `for ... do` open on their `do`, so `do` alone is the opener for all three. */
const BLOCK_OPENERS: ReadonlySet<string> = new Set(["function", "if", "do", "repeat"]);
const BLOCK_CLOSERS: ReadonlySet<string> = new Set(["end", "until"]);

/** The structural problems of one emitted Lua file: what a Lua parser would reject before it
 *  ran the module. An empty list means the source is structurally sound. */
function structuralIssues(code: string, label: string): string[] {
  const issues: string[] = [];
  const bare = luaCodeOnly(code);
  const defined = runtimeDefines();

  if (!code.endsWith("\n")) issues.push(`${label}: the file must end in a newline`);
  if (code.includes("\r")) issues.push(`${label}: the file must use LF line endings`);
  if (code.includes("`")) issues.push(`${label}: the file must not contain a backtick`);

  const first = code
    .split("\n")
    .map((text) => text.trim())
    .find((text) => text.length > 0 && !text.startsWith("--"));
  if (first === undefined || !first.startsWith("local setu = ")) {
    issues.push(`${label}: the first statement must declare the shim table, found ${String(first)}`);
  }

  // Every parenthesis, bracket and brace balances, and no closer appears before its opener.
  const pairs: Readonly<Record<string, string>> = { "}": "{", ")": "(", "]": "[" };
  const brackets: string[] = [];
  for (const ch of bare) {
    if (ch === "{" || ch === "(" || ch === "[") brackets.push(ch);
    else if (ch === "}" || ch === ")" || ch === "]") {
      if (brackets.pop() !== pairs[ch]) issues.push(`${label}: unbalanced '${ch}'`);
    }
  }
  if (brackets.length > 0) issues.push(`${label}: ${brackets.length} unclosed ${brackets.join("")}`);

  // Every block that opens is closed, in order: a stack of the keywords a Lua parser would
  // push. `then`, `else`, `elseif` and `until` inside a repeat belong to the block they open.
  const blocks: string[] = [];
  for (const match of bare.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
    const word = match[0];
    if (BLOCK_OPENERS.has(word)) blocks.push(word);
    else if (BLOCK_CLOSERS.has(word)) {
      const opened = blocks.pop();
      if (opened === undefined) issues.push(`${label}: '${word}' closes no block`);
      else if (word === "until" && opened !== "repeat") {
        issues.push(`${label}: 'until' closes '${opened}'`);
      } else if (word === "end" && opened === "repeat") {
        issues.push(`${label}: 'end' closes 'repeat'`);
      }
    }
  }
  if (blocks.length > 0) issues.push(`${label}: ${blocks.length} unclosed block(s): ${blocks.join(", ")}`);

  // Every runtime helper the emitted code names is one the shim defines. The scan reads the
  // source with its comments and string literals blanked out, so a Setu string that spells a
  // helper name is not mistaken for a call to it.
  const emitted = luaCodeOnly(code.slice(code.indexOf("-- ---- module initialiser ----")));
  const declarations = code.includes("-- ---- declarations ----")
    ? luaCodeOnly(code.slice(code.indexOf("-- ---- declarations ----")))
    : "";
  for (const match of `${declarations}\n${emitted}`.matchAll(/\bsetu\.[A-Za-z0-9_]+/g)) {
    const name = match[0];
    if (!defined.has(name)) issues.push(`${label}: '${name}' is not defined by the runtime shim`);
  }

  if (!code.includes(`local ${RUNTIME_NAME} = {}`)) {
    issues.push(`${label}: the shim table '${RUNTIME_NAME}' is not declared`);
  }

  return issues;
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("lua backend: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
  }
  for (const name of Object.keys(EXPECTED_CODES)) {
    assert.ok(FIXTURE_NAMES.includes(name), `${name} must be one of the fixtures`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("lua backend: emitter", async (t) => {
  await t.test("the emitted Lua contains the expected text", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      const expected = EXPECTED_TEXT[name];
      assert.ok(expected !== undefined, `${name} must have expected text`);
      for (const snippet of expected) {
        assert.ok(
          result.code.includes(snippet),
          `${name}: emitted Lua must contain ${JSON.stringify(snippet)}`,
        );
      }
    }
  });

  await t.test("the emitted Lua is structurally sound", () => {
    for (const name of FIXTURE_NAMES) {
      const result = emitFixture(name);
      assert.deepEqual(structuralIssues(result.code, name), []);
    }
  });

  await t.test("an unsupported construct reports its code", () => {
    const result = emitFixture("06-unsupported.setu");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      EXPECTED_CODES["06-unsupported.setu"],
    );
    for (const diagnostic of result.diagnostics) {
      assert.equal(diagnostic.severity, "error");
      assert.equal(diagnostic.code in LUA_BACKEND_DIAGNOSTIC_RECORDS, true);
      // The detail the emitter added is part of the cause, so the message names the construct.
      assert.ok(diagnostic.cause.includes("("), `${diagnostic.code} must name its construct`);
    }
    // The rest of the module is still emitted: the diagnostic is not a silent drop.
    assert.ok(result.code.includes("local function unsupported(a)"));
    assert.ok(result.code.includes("return setu.add(a, 1)"));
  });

  await t.test("a runnable fixture reports no diagnostic", () => {
    for (const name of FIXTURE_NAMES) {
      if (name in EXPECTED_CODES) continue;
      assert.deepEqual(emitFixture(name).diagnostics, [], `${name} must emit with no diagnostic`);
    }
  });

  await t.test("the emitted Lua runs, when a Lua interpreter is available", (t) => {
    const interpreter = luaInterpreter();
    if (interpreter === null) {
      t.diagnostic("no Lua interpreter on the PATH: skipped the run (structural check only)");
      return;
    }
    for (const [name, expected] of Object.entries(EXPECTED_OUTPUT)) {
      const result = emitFixture(name);
      assert.deepEqual(
        result.diagnostics,
        [],
        `${name} must emit with no diagnostic for the Lua to run`,
      );
      const path = writeModule(name, result.code);
      const output: string = execFileSync(interpreter, [path], { encoding: "utf8" }).replace(
        /\n$/,
        "",
      );
      assert.equal(output, expected, `${name} must print its expected output`);
    }
  });

  await t.test("a module with no top-level statements emits an empty initialiser", () => {
    const result = compile("fn answer() -> int {\n  42\n}\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("local function answer()\n  return 42\nend\n"));
    assert.ok(result.code.includes("-- (no top-level statements)\n"));
    assert.deepEqual(structuralIssues(result.code, "no-init"), []);
  });

  await t.test("a call to a function the module does not declare is reported, not dropped", () => {
    const result = compile("print(mystery(1, 2))\n");
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => diagnostic.code),
      ["E9904"],
    );
    // The arguments are still evaluated, so a call with an effect is not lost.
    assert.ok(result.code.includes('setu.print(setu.unsupported("mystery", 1, 2))'));
    assert.deepEqual(structuralIssues(result.code, "unknown-call"), []);
  });

  await t.test("a lambda bound to a name can be called without a diagnostic", () => {
    const result = compile(
      "fn apply(f: fn(int) -> int, x: int) -> int {\n  f(x)\n}\n\nlet inc = fn(v: int) { v + 1 }\nprint(apply(inc, 1))\n",
    );
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("local function apply(f, x)\n  return f(x)\nend\n"));
    assert.ok(result.code.includes("local inc = function(v)\n  return setu.add(v, 1)\nend\n"));
    assert.ok(result.code.includes("setu.print(apply(inc, 1))"));
    assert.deepEqual(structuralIssues(result.code, "closures"), []);
  });

  await t.test("a module constant is forward-declared, so a function above it sees it", () => {
    const result = compile("fn limit() -> int {\n  LIMIT\n}\n\nconst LIMIT = 10\n\nprint(limit())\n");
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("local LIMIT\n"));
    assert.ok(result.code.includes("local function limit()\n  return LIMIT\nend\n"));
    assert.ok(result.code.includes("\nLIMIT = 10\n"));
    assert.deepEqual(structuralIssues(result.code, "const"), []);
  });

  await t.test("match emits an if-chain over the subject, bound once", () => {
    const result = compile(
      'let name = match 3 {\n  0 => "zero"\n  1 | 2 => "small"\n  n => "many"\n}\nprint(name)\n',
    );
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes("  local setuMatch = 3\n"));
    assert.ok(result.code.includes("  if setu.eq(setuMatch, 0) then\n    return \"zero\"\n"));
    assert.ok(
      result.code.includes(
        "  elseif (setu.eq(setuMatch, 1)) or (setu.eq(setuMatch, 2)) then\n",
      ),
    );
    assert.ok(result.code.includes("  else\n    local n = setuMatch\n    return \"many\"\n"));
    assert.deepEqual(structuralIssues(result.code, "match"), []);
  });

  await t.test("a match with no wildcard arm still ends in a fail branch", () => {
    const result = compile('let name = match 3 {\n  0 => "zero"\n}\nprint(name)\n');
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.code.includes('  else\n    setu.fail("match: no arm matched")\n'));
    assert.deepEqual(structuralIssues(result.code, "match-open"), []);
  });
});

// ---- 3. the string literals ----------------------------------------------------------------

test("lua backend: string literals are emitted in the target's spelling", () => {
  const result = emitFixture("05-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  // A raw string keeps its backslash and loses its `r` prefix.
  assert.ok(result.code.includes('local raw = "a\\\\b"'));
  // A triple-quoted string becomes a Lua string literal of its decoded content.
  assert.ok(result.code.includes('local banner = "\\nline one\\nline two\\n"'));
  // A byte literal becomes its numeric value.
  assert.ok(result.code.includes("local b = 97"));
  // The emitted literals are the values the source wrote.
  const escapes = compile(
    'print("a\\tb")\nprint("caf\\u{e9}")\nprint("x\\x41y")\nprint(r"a\\b")\nprint(\'z\')\n',
  );
  assert.deepEqual(escapes.diagnostics, []);
  assert.ok(escapes.code.includes('setu.print("a\\tb")'));
  assert.ok(escapes.code.includes('setu.print("café")'));
  assert.ok(escapes.code.includes('setu.print("xAy")'));
  assert.ok(escapes.code.includes('setu.print("a\\\\b")'));
  assert.ok(escapes.code.includes('setu.print("z")'));
  // An int literal is a Lua numeral of the same value: Lua reads no `0b` or `0o` prefix and no
  // underscore digit separator.
  const numbers = compile("print(0b1010)\nprint(0o17)\nprint(1_000)\nprint(007)\n");
  assert.deepEqual(numbers.diagnostics, []);
  assert.ok(numbers.code.includes("setu.print(10)"));
  assert.ok(numbers.code.includes("setu.print(15)"));
  assert.ok(numbers.code.includes("setu.print(1000)"));
  assert.ok(numbers.code.includes("setu.print(7)"));
  assert.deepEqual(structuralIssues(escapes.code, "escapes"), []);
});

// ---- 4. determinism and options ------------------------------------------------------------

test("lua backend: the same module emits byte-identical text", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const first = compile(source);
    const second = compile(source);
    assert.equal(first.code, second.code, `${name} must emit the same text twice`);
    assert.deepEqual(first.diagnostics, second.diagnostics);
  }
});

test("lua backend: the runtime option", () => {
  const source = "print(1)\n";
  const inlined = emitLuaModule(hirOf(source));
  assert.ok(inlined.code.includes("-- ---- Setu runtime shim (src/backend/lua/runtime.ts) ----"));
  assert.ok(inlined.code.includes("local setu = {}"));
  const bare = emitLuaModule(hirOf(source), { runtime: "none" });
  assert.ok(!bare.code.includes("local setu = {}"));
  assert.ok(bare.code.includes("setu.print(1)"));
  assert.equal(inlined.diagnostics.length, 0);
  assert.equal(bare.diagnostics.length, 0);
  // The shim is the same text the option inlines.
  assert.equal(runtimeLines().length, LUA_RUNTIME_SOURCE.split("\n").length);
});

// ---- 5. diagnostics ------------------------------------------------------------------------

test("lua backend: every diagnostic record follows the style guide", () => {
  for (const [code, record] of Object.entries(LUA_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    assert.ok(record.title.length <= 60, `${code}: the title is at most 60 characters`);
    assert.ok(record.cause.endsWith("."), `${code}: the cause is one sentence`);
    assert.ok(record.fix.endsWith("."), `${code}: the fix is one sentence`);
    // E99xx is the block this backend takes: no other backend reports one of these codes.
    assert.ok(code.startsWith("E99"), `${code} must be in the E99xx block`);
  }
});

test("lua backend: the constructs outside this package are each reported", () => {
  const source = [
    "fn f(a: int) -> int {",
    "  defer cleanup()",
    "  guard a > 0 else {",
    "    return 0",
    "  }",
    "  try {",
    "    risky()",
    "  } catch err {",
    "    log(err)",
    "  }",
    "  return a + 1",
    "}",
    "print(f(1))",
  ].join("\n");
  const result = compile(source);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E9902", "E9902", "E9902"],
  );
  // The bodies of the guard and the try are not emitted, so the calls inside them are not
  // reported: the statement itself is the diagnostic.
  assert.deepEqual(structuralIssues(result.code, "try"), []);
});

test("lua backend: a compound assignment to an index or a field is reported", () => {
  const result = compile(
    "fn f(xs: list[int]) -> int {\n  xs[0] += 1\n  return xs[0]\n}\nprint(f(xs))\n",
  );
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E9902"],
    "the compound assignment to an index must be reported",
  );
  assert.ok(result.code.includes("  return setu.index(xs, 0)\n"));
  // A plain assignment to an index goes through the shim's bounds-checked write.
  const plain = compile(
    "fn f(xs: list[int]) -> int {\n  xs[0] = 1\n  return xs[0]\n}\nprint(f(xs))\n",
  );
  assert.deepEqual(plain.diagnostics, []);
  assert.ok(plain.code.includes("  setu.index_set(xs, 0, 1)\n"));
  assert.deepEqual(structuralIssues(result.code, "compound"), []);
});

// ---- 6. name spelling ----------------------------------------------------------------------

test("lua backend: a name that collides with Lua is emitted with a trailing underscore", () => {
  const result = compile(
    "fn local(x: int) -> int {\n  x\n}\n\nlet until = 1\nlet setuValue = 2\nprint(local(1))\n",
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("local function local_(x)"));
  assert.ok(result.code.includes("local until_ = 1"));
  assert.ok(result.code.includes("local setuValue_ = 2"));
  // The rename is applied at the call site too, and `print` is still the backend's own call.
  assert.ok(result.code.includes("setu.print(local_(1))"));
  assert.deepEqual(structuralIssues(result.code, "names"), []);
});

// ---- 7. the runtime shim -------------------------------------------------------------------

test("lua backend: the runtime shim defines every helper the emitted code calls", () => {
  const defined = runtimeDefines();
  for (const helper of [
    "setu.NONE",
    "setu.some",
    "setu.ok",
    "setu.err",
    "setu.is_some",
    "setu.is_none",
    "setu.is_ok",
    "setu.is_err",
    "setu.unwrap",
    "setu.unwrap_or",
    "setu.unwrap_or_else",
    "setu.unwrap_err",
    "setu.expect",
    "setu.add",
    "setu.sub",
    "setu.mul",
    "setu.div",
    "setu.mod",
    "setu.neg",
    "setu.pos",
    "setu.negate",
    "setu.truthy",
    "setu.lt",
    "setu.le",
    "setu.gt",
    "setu.ge",
    "setu.eq",
    "setu.ne",
    "setu.index",
    "setu.index_set",
    "setu.field",
    "setu.field_set",
    "setu.iter",
    "setu.items",
    "setu.show",
    "setu.print",
    "setu.discard",
    "setu.unsupported",
    "setu.method_call",
    "setu.fail",
  ]) {
    assert.ok(defined.has(helper), `${helper} must be defined by the runtime shim`);
  }
  // The shim is one table: no helper is declared as a chunk-level local function that the
  // module could shadow.
  assert.ok(LUA_RUNTIME_SOURCE.includes(`local ${RUNTIME_NAME} = {}`));
  assert.ok(LUA_RUNTIME_SOURCE.includes(`${RUNTIME_NONE} = { __setu = "none" }`));
});
