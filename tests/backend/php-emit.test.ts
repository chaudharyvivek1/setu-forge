/** WP-095 acceptance test — the PHP backend.
 *
 * The package is the PHP emitter (`src/backend/php/`): `emitPhpModule(hir, options?)` lowers one
 * HIR module to PHP 8.3 source text and reports, as E97xx diagnostics, every construct it cannot
 * express. There is no PHP toolchain in the sandbox this package was written in (and `php` is
 * not installable there), so the checks here are **structural**: the emitted text is read, not
 * run. They cover what a PHP compiler would reject first — the `<?php` header and the
 * `declare(strict_types=1);` statement, balanced braces, parentheses and brackets, a runtime
 * helper that the shim really defines, and no tab or carriage return — plus the mapping itself:
 * the function and body each fixture must contain.
 *
 * The fixtures live in `tests/fixtures/php/`:
 *
 *   01-arithmetic.setu     let/let mut, while, if/else-if/else, return, calls
 *   02-expressions.setu    operator precedence, unary, lambdas, an if expression, a pipe
 *   03-option-result.setu  Some/None/Ok/Err and the accessor methods, through the runtime shim
 *   04-statements.setu     a nested block, a for loop over a string, indexing
 *   05-structs-enums.setu  a struct as a class, a backed enum, a class enum, and match
 *   06-strings.setu        a raw string, a triple-quoted string, a byte literal, a dollar sign
 *   07-unsupported.setu    what this package does not emit, one E97xx diagnostic each
 *
 * The subtests are:
 *
 *   1. the fixture inventory;
 *   2. the acceptance run, named "php backend: emitter": a fixture emits PHP with the expected
 *      function and body, an unsupported construct reports its code, and the text is
 *      deterministic;
 *   3. the expected text of every fixture;
 *   4. the structural soundness of every emitted module;
 *   5. string literals, the runtime option, the diagnostics, the operator path;
 *   6. name spelling and the runtime shim.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  emitPhpModule,
  PHP_BACKEND_DIAGNOSTIC_RECORDS,
  type PhpEmitResult,
} from "../../src/backend/php/emit.js";
import {
  PHP_RUNTIME_SOURCE,
  RUNTIME_CLASS,
  RUNTIME_METHODS,
  RUNTIME_PREFIX,
  RUNTIME_VALUE_CLASS,
  runtimeLines,
} from "../../src/backend/php/runtime.js";
import { lower as lowerCstToAst } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { lowerAst } from "../../src/hir/lower.js";
import { hirChildren, type HirModule, type HirNode } from "../../src/hir/hir.js";

/** The compiled test runs from dist/tests/backend, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "php");

/** Every fixture of this package, in the order the test walks them. */
const FIXTURE_NAMES = [
  "01-arithmetic.setu",
  "02-expressions.setu",
  "03-option-result.setu",
  "04-statements.setu",
  "05-structs-enums.setu",
  "06-strings.setu",
  "07-unsupported.setu",
];

/** The text each fixture's emitted PHP must contain. */
const EXPECTED_TEXT: Readonly<Record<string, readonly string[]>> = {
  "01-arithmetic.setu": [
    "function sum_to(mixed $n): mixed",
    "    $total = 0;",
    "    $i = 0;",
    "    while (SetuRuntime::lt($i, $n)) {",
    "        ($total = SetuRuntime::add($total, $i));",
    "        ($i = SetuRuntime::add($i, 1));",
    "    return $total;",
    "function classify(mixed $n): mixed",
    "    if (SetuRuntime::lt($n, 0)) {",
    '        return "negative";',
    // Setu `==` is structural equality, so it lowers to the runtime shim's `eq`.
    "    } else if (SetuRuntime::eq($n, 0)) {",
    '        return "positive";',
    "SetuRuntime::write(sum_to(10));",
    "SetuRuntime::write(classify(SetuRuntime::neg(3)));",
  ],
  "02-expressions.setu": [
    "function add(mixed $a, mixed $b): mixed",
    "    return SetuRuntime::add($a, $b);",
    "function double(mixed $n): mixed",
    "    return SetuRuntime::mul($n, 2);",
    "$inc = static function (mixed $x): mixed {",
    "$big = (static function (): mixed {",
    "SetuRuntime::write(SetuRuntime::sub(SetuRuntime::add(1, SetuRuntime::mul(2, 3)), 4));",
    "SetuRuntime::write(SetuRuntime::mul(SetuRuntime::add(1, 2), 3));",
    "SetuRuntime::write(SetuRuntime::add(SetuRuntime::neg(5), 3));",
    "SetuRuntime::write(SetuRuntime::not(false));",
    'SetuRuntime::write(SetuRuntime::add("setu", " forge"));',
    "SetuRuntime::write($inc(41));",
    "SetuRuntime::write($inc(5));",
    "SetuRuntime::write((SetuRuntime::truthy(true) && SetuRuntime::truthy(SetuRuntime::not(false))));",
    "SetuRuntime::write(SetuRuntime::eq(2, 2));",
    "SetuRuntime::write(!SetuRuntime::eq(2, 3));",
  ],
  "03-option-result.setu": [
    "function safe_div(mixed $a, mixed $b): mixed",
    '        return SetuRuntime::err("divide by zero");',
    "    return SetuRuntime::ok(SetuRuntime::div($a, $b));",
    "SetuRuntime::write(SetuRuntime::unwrapOr(safe_div(10, 2), 0));",
    "SetuRuntime::write(SetuRuntime::unwrapOr(safe_div(1, 0), SetuRuntime::neg(1)));",
    "SetuRuntime::write(SetuRuntime::isErr(safe_div(1, 0)));",
    "SetuRuntime::write(SetuRuntime::unwrap(safe_div(6, 3)));",
    "$maybe = SetuRuntime::some(7);",
    "SetuRuntime::write(SetuRuntime::isSome($maybe));",
    "$nothing = SetuRuntime::none();",
    "SetuRuntime::write(SetuRuntime::isNone($nothing));",
    "SetuRuntime::write(SetuRuntime::unwrapOr($nothing, 4));",
  ],
  "04-statements.setu": [
    "function shout(mixed $text): mixed",
    "    $out = $text;",
    "    {",
    '        $inner = SetuRuntime::add($text, "!");',
    "        ($out = $inner);",
    "    return $out;",
    'foreach (SetuRuntime::iterate("abc") as $ch) {',
    "    SetuRuntime::write($ch);",
    'SetuRuntime::write(shout("hi"));',
    'SetuRuntime::write(SetuRuntime::index("setu", 1));',
  ],
  "05-structs-enums.setu": [
    "final class Point",
    "        public mixed $x = null,",
    "        public mixed $y = null,",
    "enum Colour: string",
    '    case Red = "Red";',
    '    case Blue = "Blue";',
    "final class Shape",
    "    public static function Dot(): self",
    '        return new self("Dot", []);',
    "    public static function Circle(mixed $p0): self",
    '        return new self("Circle", [$p0]);',
    "function describe(mixed $colour): mixed",
    "    return (static function (mixed $setuSubject) use ($colour): mixed {",
    "        return match (true) {",
    '            SetuRuntime::eq($setuSubject, Colour::Red) => "red",',
    '            default => "other",',
    '            SetuRuntime::eq($setuSubject, Shape::Dot()) => "dot",',
    '            default => (static fn (mixed $other): mixed => "many")($setuSubject),',
    "$p = new Point(1, 2);",
    'SetuRuntime::write(SetuRuntime::field($p, "x"));',
    "SetuRuntime::write(describe(Colour::Red));",
    "SetuRuntime::write(kind(Shape::Dot()));",
  ],
  "06-strings.setu": [
    '$raw = "a\\\\b";',
    '$banner = "\\nline one\\nline two\\n";',
    "$b = 97;",
    '$price = "cost \\$5";',
  ],
  "07-unsupported.setu": [
    '// import "std/io" is not mapped by the PHP backend yet.',
    "// trait 'Show' is not emitted by the PHP backend yet.",
    "final class Point",
    "// impl 'Show' is not emitted by the PHP backend yet.",
    "function greet(mixed $name): mixed",
    "    // defer is not emitted by the PHP backend yet.",
    "    // guard is not emitted by the PHP backend yet.",
    "    // try/catch is not emitted by the PHP backend yet.",
    "    return SetuRuntime::add($a, 1);",
    "function shapes(mixed $p): mixed",
    "            default => 0,",
    "function fetch(mixed $url): mixed",
    '$g = greet("setu");',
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

/** Compile one source text to PHP. */
function compile(source: string): PhpEmitResult {
  return emitPhpModule(hirOf(source));
}

/** Compile one fixture by name, without the runtime shim so the assertions read the module. */
function emitFixture(name: string): PhpEmitResult {
  return emitPhpModule(hirOf(readFileSync(join(FIXTURES, name), "utf8")), { runtime: "none" });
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

// ---- a structural check of the emitted PHP -----------------------------------------------------

/** The PHP source with every comment and every string literal blanked out, so a brace inside a
 *  string is not counted as a brace and a `//` inside a string does not start a comment. */
function phpCodeOnly(code: string): string {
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
      i += 2;
      while (i < code.length && !(code.charAt(i) === "*" && code.charAt(i + 1) === "/")) i += 1;
      i += 2;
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

/** The method names the runtime shim defines: every `public static function name(`. */
function runtimeDefines(): Set<string> {
  const names = new Set<string>();
  for (const match of PHP_RUNTIME_SOURCE.matchAll(/public static function ([A-Za-z0-9_]+)\(/g)) {
    const name = match[1];
    if (name !== undefined) names.add(name);
  }
  return names;
}

/** The structural problems of one emitted PHP file: what a PHP parser would reject before it
 *  looked at a type. An empty list means the source is structurally sound. */
function structuralIssues(code: string, label: string): string[] {
  const issues: string[] = [];
  const bare = phpCodeOnly(code);
  const defined = runtimeDefines();

  if (!code.endsWith("\n")) issues.push(`${label}: the file must end in a newline`);
  if (code.includes("\r")) issues.push(`${label}: the file must use LF line endings`);
  if (code.includes("\t")) issues.push(`${label}: the file must indent with spaces`);

  const lines = code.split("\n");
  if (lines[0] !== "<?php") issues.push(`${label}: the first line must be '<?php'`);

  const statements = lines
    .map((text) => text.trim())
    .filter((text) => text.length > 0 && !text.startsWith("//"));
  if (statements[0] !== "<?php") issues.push(`${label}: the first statement must be '<?php'`);
  if (statements[1] !== "declare(strict_types=1);") {
    issues.push(`${label}: the second statement must be 'declare(strict_types=1);'`);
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

  // Every runtime helper the emitted code names is one the shim defines.
  for (const match of bare.matchAll(/\bSetuRuntime::([A-Za-z0-9_]+)\(/g)) {
    const name = match[1];
    if (name === undefined) continue;
    if (!defined.has(name)) issues.push(`${label}: 'SetuRuntime::${name}' is not in the shim`);
  }

  // An inline runtime means both classes of the shim are in the file.
  if (code.includes(`class ${RUNTIME_CLASS}`) && !code.includes(`final class ${RUNTIME_VALUE_CLASS}`)) {
    issues.push(`${label}: the shim class is emitted without its value class`);
  }

  return issues;
}

// ---- 1. the fixture inventory --------------------------------------------------------------

test("php backend: the fixture inventory", () => {
  const onDisk = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(onDisk, FIXTURE_NAMES);
  for (const name of FIXTURE_NAMES) {
    assert.ok(name in EXPECTED_TEXT, `${name} must have expected emitted text`);
  }
});

// ---- 2. the acceptance run -----------------------------------------------------------------

test("php backend: emitter", async (t) => {
  await t.test("a fixture emits PHP with the expected function and body", () => {
    const result = emitFixture("01-arithmetic.setu");
    assert.deepEqual(result.diagnostics, [], "a supported module reports nothing");
    assert.ok(
      result.code.startsWith("<?php\n\ndeclare(strict_types=1);"),
      "the file opens with <?php and declare",
    );
    assert.ok(
      result.code.includes("function sum_to(mixed $n): mixed\n{\n    $total = 0;\n    $i = 0;\n"),
      "the function and its body are emitted",
    );
    assert.ok(result.code.includes("    return $total;"));
    assert.ok(result.code.includes("SetuRuntime::write(sum_to(10));"));
    assert.deepEqual(structuralIssues(result.code, "01-arithmetic.setu"), []);
  });

  await t.test("an unsupported construct reports its code", () => {
    const result = emitFixture("07-unsupported.setu");
    const codes = result.diagnostics.map((diagnostic) => diagnostic.code);
    assert.ok(codes.includes("E9701"), "a trait and an impl are E9701");
    assert.ok(codes.includes("E9702"), "defer, guard and try are E9702");
    assert.ok(codes.includes("E9705"), "an import is E9705");
    assert.ok(codes.includes("E9706"), "a named argument is E9706");
    assert.ok(codes.includes("E9707"), "a struct pattern in a match arm is E9707");
    assert.ok(codes.includes("E9708"), "an arm after a catch-all arm is E9708");
    for (const diagnostic of result.diagnostics) {
      assert.equal(diagnostic.severity, "error");
      assert.ok(diagnostic.code.startsWith("E97"), `${diagnostic.code} is a PHP backend code`);
      assert.ok(diagnostic.cause.length > 0);
      assert.ok(diagnostic.fix.length > 0);
      assert.ok(diagnostic.span.end > diagnostic.span.start);
    }
    // The supported part of the module is still emitted, and the unsupported statements are
    // left as comments rather than dropped.
    assert.ok(result.code.includes("function unsupported(mixed $a): mixed"));
    assert.ok(result.code.includes("    return SetuRuntime::add($a, 1);"));
    assert.ok(result.code.includes("    // defer is not emitted by the PHP backend yet."));
    assert.deepEqual(structuralIssues(result.code, "07-unsupported.setu"), []);
  });

  await t.test("the same module emits byte-identical text", () => {
    for (const name of FIXTURE_NAMES) {
      const source = readFileSync(join(FIXTURES, name), "utf8");
      const first = compile(source);
      const second = compile(source);
      assert.equal(first.code, second.code, `${name} must emit the same text twice`);
      assert.deepEqual(first.diagnostics, second.diagnostics);
    }
  });
});

// ---- 3. the expected text of every fixture ---------------------------------------------------

test("php backend: every fixture emits the expected text", () => {
  for (const name of FIXTURE_NAMES) {
    const result = emitFixture(name);
    for (const expected of EXPECTED_TEXT[name] ?? []) {
      assert.ok(result.code.includes(expected), `${name} must emit ${JSON.stringify(expected)}`);
    }
  }
});

// ---- 4. structural soundness ----------------------------------------------------------------

test("php backend: every emitted module is structurally sound", () => {
  for (const name of FIXTURE_NAMES) {
    const source = readFileSync(join(FIXTURES, name), "utf8");
    const inline = emitPhpModule(hirOf(source));
    assert.ok(
      inline.code.includes("// ---- Setu runtime shim (src/backend/php/runtime.ts) ----"),
      `${name}: the runtime shim is inlined by default`,
    );
    assert.ok(inline.code.includes(`final class ${RUNTIME_CLASS}`));
    assert.deepEqual(structuralIssues(inline.code, name), []);
    assert.deepEqual(structuralIssues(emitFixture(name).code, `${name} (no runtime)`), []);
  }
});

// ---- 5. literals, options and diagnostics ----------------------------------------------------

test("php backend: string literals are emitted in the target's spelling", () => {
  const result = emitFixture("06-strings.setu");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes('$raw = "a\\\\b";'), "a raw string keeps its one backslash");
  assert.ok(result.code.includes('$banner = "\\nline one\\nline two\\n";'));
  assert.ok(result.code.includes("$b = 97;"), "a byte literal is its numeric value");
  assert.ok(result.code.includes('$price = "cost \\$5";'), "a dollar sign is escaped");
  assert.ok(!result.code.includes('"cost $5"'), "a PHP variable is never interpolated");
});

test("php backend: the runtime option", () => {
  const source = "print(1)\n";
  const inlined = emitPhpModule(hirOf(source));
  assert.ok(inlined.code.includes("// ---- Setu runtime shim (src/backend/php/runtime.ts) ----"));
  assert.ok(inlined.code.includes(`final class ${RUNTIME_CLASS}`));
  assert.ok(inlined.code.includes(`final class ${RUNTIME_VALUE_CLASS}`));
  assert.ok(inlined.code.includes("public static function write(mixed ...$values): mixed"));
  const bare = emitPhpModule(hirOf(source), { runtime: "none" });
  assert.ok(!bare.code.includes("// ---- Setu runtime shim"));
  assert.ok(!bare.code.includes(`class ${RUNTIME_CLASS}`));
  assert.ok(bare.code.includes(`${RUNTIME_CLASS}::write(1);`));
  // The option changes only the prelude: the module body is the same either way.
  const tail = (code: string): string => code.slice(code.indexOf("// ---- module initialiser ----"));
  assert.equal(tail(inlined.code), tail(bare.code));
  assert.equal(runtimeLines().length, PHP_RUNTIME_SOURCE.split("\n").length);
});

test("php backend: constructs it does not emit are reported, never dropped silently", () => {
  const result = emitFixture("07-unsupported.setu");
  const codes = result.diagnostics.map((diagnostic) => diagnostic.code).sort();
  assert.deepEqual(codes, [
    "E9701",
    "E9701",
    "E9702",
    "E9702",
    "E9702",
    "E9702",
    "E9705",
    "E9706",
    "E9707",
    "E9708",
  ]);
  const causes = result.diagnostics.map((diagnostic) => diagnostic.cause);
  assert.ok(causes.some((cause) => cause.includes("trait 'Show'")));
  assert.ok(causes.some((cause) => cause.includes("impl 'Show'")));
  assert.ok(causes.some((cause) => cause.includes("'defer'")));
  assert.ok(causes.some((cause) => cause.includes("'guard'")));
  assert.ok(causes.some((cause) => cause.includes("'try'")));
  assert.ok(causes.some((cause) => cause.includes("async fn 'fetch'")));
  assert.ok(causes.some((cause) => cause.includes('import "std/io"')));
  assert.ok(causes.some((cause) => cause.includes("argument 'name'")));
  assert.ok(causes.some((cause) => cause.includes("'structPat'")));
  assert.ok(causes.some((cause) => cause.includes("match arm '9'")));
});

test("php backend: an async fn is reported, because fibers are a later package", () => {
  const result = compile("async fn later(x: int) -> int {\n  x\n}\n\nprint(later(1))\n");
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E9702"],
  );
  assert.ok(result.diagnostics[0]?.cause.includes("async fn 'later'"));
  // The function is still emitted, as an ordinary function, so the rest of the module compiles.
  assert.ok(result.code.includes("function later(mixed $x): mixed"));
  assert.deepEqual(structuralIssues(result.code, "async"), []);
});

test("php backend: a call the module does not declare is reported, not dropped", () => {
  const result = compile("print(risky(1))\n");
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E9704"],
  );
  assert.ok(result.diagnostics[0]?.cause.includes("call to 'risky'"));
  assert.ok(result.code.includes('SetuRuntime::unsupported("risky", 1)'));
  assert.deepEqual(structuralIssues(result.code, "undeclared"), []);
});

test("php backend: every diagnostic code has a complete record", () => {
  for (const [code, record] of Object.entries(PHP_BACKEND_DIAGNOSTIC_RECORDS)) {
    assert.equal(record.code, code);
    assert.equal(record.severity, "error");
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(field.length > 0, `${code} must fill every field`);
    }
    assert.ok(!record.title.endsWith("."), `${code}: a title is not a sentence`);
    assert.ok(record.title.length <= 60, `${code}: a title is one short line`);
    assert.ok(record.cause.length <= 160, `${code}: a cause is one line`);
    assert.ok(record.fix.length <= 160, `${code}: a fix is one line`);
    assert.ok(record.cause.endsWith("."), `${code}: a cause is a sentence`);
    assert.ok(record.fix.endsWith("."), `${code}: a fix is a sentence`);
    assert.ok(!/^(This|That|It|These|Those)\b/.test(record.cause), `${code}: a cause names what it saw`);
  }
  // The codes are the PHP backend's own block, and no other backend uses E97xx.
  assert.deepEqual(Object.keys(PHP_BACKEND_DIAGNOSTIC_RECORDS).sort(), [
    "E9701",
    "E9702",
    "E9703",
    "E9704",
    "E9705",
    "E9706",
    "E9707",
    "E9708",
  ]);
});

// ---- 6. the defensive operator path ----------------------------------------------------------

test("php backend: an operator with no PHP mapping is reported", () => {
  const module = structuredClone(hirOf("fn f(a: int, b: int) -> int {\n  a + b\n}\n"));
  const binary = hirNodes(module).find((node) => node.kind === "binary");
  assert.ok(binary, "the fixture must hold a binary expression");
  (binary as unknown as { op: string }).op = "^";
  const result = emitPhpModule(module);
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E9703"],
  );
  assert.ok(result.code.includes("return null;"));
});

// ---- 7. name spelling ------------------------------------------------------------------------

test("php backend: a Setu name that is a PHP keyword is emitted with a trailing underscore", () => {
  const result = compile(
    "fn array(n: int) -> int {\n  let function = n\n  let foreach = function\n  foreach\n}\n\nlet new = array(1)\nprint(new)\n",
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("function array_(mixed $n): mixed"));
  assert.ok(result.code.includes("    $function_ = $n;"));
  assert.ok(result.code.includes("    $foreach_ = $function_;"));
  assert.ok(result.code.includes("    return $foreach_;"));
  assert.ok(result.code.includes("$new_ = array_(1);"));
  assert.ok(result.code.includes("SetuRuntime::write($new_);"));
  assert.deepEqual(structuralIssues(result.code, "keywords"), []);
});

test("php backend: a Setu name that the runtime shim uses is emitted with a trailing underscore", () => {
  const result = compile("let setuThing = 1\nlet SetuValue = 2\nprint(setuThing + SetuValue)\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("$setuThing_ = 1;"));
  assert.ok(result.code.includes("$SetuValue_ = 2;"));
  assert.ok(
    result.code.includes(
      `SetuRuntime::write(SetuRuntime::add($setuThing_, $SetuValue_));`,
    ),
  );
  assert.deepEqual(structuralIssues(result.code, "shim-names"), []);
  assert.equal(RUNTIME_PREFIX, "Setu");
});

// ---- 8. closures, globals and the runtime shim -----------------------------------------------

test("php backend: a closure captures the outer names it reads", () => {
  const result = compile(
    "fn outer(n: int) -> int {\n  let step = 2\n  let add_step = fn(x: int) {\n    let y = x + step\n    y\n  }\n  add_step(n)\n}\n\nprint(outer(4))\n",
  );
  assert.deepEqual(result.diagnostics, []);
  assert.ok(
    result.code.includes("static function (mixed $x) use ($step): mixed {"),
    "a block-bodied lambda lists the names it reads in its use clause",
  );
  assert.ok(result.code.includes("        $y = SetuRuntime::add($x, $step);"));
  assert.deepEqual(structuralIssues(result.code, "closure"), []);
});

test("php backend: a module-level binding is a global in the function that reads it", () => {
  const result = compile("const LIMIT = 3\n\nfn at_limit(n: int) -> bool {\n  n == LIMIT\n}\n\nprint(at_limit(3))\n");
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.code.includes("$LIMIT = 3;"));
  assert.ok(result.code.includes("function at_limit(mixed $n): mixed\n{\n    global $LIMIT;\n"));
  assert.ok(result.code.includes("    return SetuRuntime::eq($n, $LIMIT);"));
  assert.deepEqual(structuralIssues(result.code, "global"), []);
});

test("php backend: the runtime shim provides the helpers the emitted code calls", () => {
  const defined = runtimeDefines();
  for (const helper of RUNTIME_METHODS) {
    assert.ok(
      defined.has(helper),
      `the shim must define SetuRuntime::${helper}`,
    );
  }
  // Every helper the fixtures call is one the shim defines.
  for (const name of FIXTURE_NAMES) {
    const code = emitFixture(name).code;
    for (const match of phpCodeOnly(code).matchAll(/\bSetuRuntime::([A-Za-z0-9_]+)\(/g)) {
      const helper = match[1];
      if (helper === undefined) continue;
      assert.ok(defined.has(helper), `${name}: SetuRuntime::${helper} must be defined by the shim`);
    }
  }
});
