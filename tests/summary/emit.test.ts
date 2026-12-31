/** WP-040 acceptance test — the module summary format and emitter.
 *
 * Plan: OVR-008 (the module summary, "a compact JSON description of a module that an agent reads
 * instead of the source file"), OVR-009 ("A 40-line JSON description replaces a 600-line file"),
 * LONG-027 ("A module summary is trusted only when its source hash matches the file on disk").
 * Work package: WP-040 (the format and the emitter; WP-041 owns the cache and the hash check).
 *
 * The fixtures live in tests/fixtures/summary/:
 *   - `billing-invoice.setu` — a module with every declaration kind the format describes (fns,
 *     structs, an enum, traits, an inherent and a trait impl, type aliases, constants, imports)
 *     and one it does not (an agent block);
 *   - `billing-invoice.summary.json` — the summary the emitter must produce for it, rendered by
 *     `renderSummary`, so the file pins the shape, the key order and the hash;
 *   - `omitted.setu` — a module with a top-level statement, a macro and an agent, the three
 *     things the summary leaves out and reports.
 *
 * Sections of the acceptance test:
 *   1. "summary: module summary format and emitter" — the acceptance test itself: the fixture
 *      emits the expected summary (items, types, hash), the summary is much smaller than the
 *      source, and the emission is deterministic;
 *   2. the plan's claim measured: a 600-line module summarises to at most 40 lines;
 *   3. the format: types, key order, sorting, empty lists;
 *   4. the emitter: every declaration kind, the module id, imports, constant values;
 *   5. the diagnostics: SUM-W001..SUM-W004 and the wording the style guide asks for;
 *   6. purity: the AST is not mutated and the same input gives the same bytes.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  astChildren,
  type AstNode,
  type FnDecl,
  type Param,
  type SourceFile,
  type Type,
} from "../../src/frontend/ast.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import type { Span } from "../../src/frontend/token.js";
import {
  SUMMARY_DIAGNOSTIC_RECORDS,
  emitModuleSummary,
  hashSource,
  sourceBlock,
  type SummaryResult,
} from "../../process/summary/emit.js";
import {
  SUMMARY_HASH_PREFIX,
  SUMMARY_ITEM_KINDS,
  SUMMARY_SCHEMA_VERSION,
  SUMMARY_TARGET_LINES,
  compareSummaryItems,
  itemKindRank,
  renderSummary,
  sortSummaryImports,
  sortSummaryItems,
  summaryLineCount,
  typeToString,
  type Summary,
  type SummaryFn,
  type SummaryImpl,
  type SummaryItem,
  type SummaryStruct,
} from "../../process/summary/format.js";

/** The compiled test runs from dist/tests/summary, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "summary");

/** The module path of the main fixture, the file the summary names. */
const FIXTURE_PATH = "src/billing/invoice.setu";

/** The span of a node the test builds itself (the position is not what the test is about). */
const ZERO_SPAN: Span = { start: 0, end: 0 };

/** Lex, parse and lower one source text. Every pass must be silent for a good fixture. */
function astOf(source: string): SourceFile {
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics, [], "the fixture lexes without a diagnostic");
  const parsed = parse(lexed.tokens);
  assert.deepEqual(parsed.diagnostics, [], "the fixture parses without a diagnostic");
  const lowered = lower(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the fixture lowers without a diagnostic");
  return lowered.ast;
}

/** Emit the summary of a fixture module, with the source text and the module path. */
function summarize(source: string, modulePath: string): SummaryResult {
  return emitModuleSummary(astOf(source), { source, modulePath });
}

/** A deep copy of a value, so a test can compare against a value it froze or captured before. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Freeze every node of an AST, so any write by the emitter throws in strict mode. */
function deepFreeze(node: AstNode): void {
  Object.freeze(node);
  for (const child of astChildren(node)) deepFreeze(child);
}

/** The fixture's source text and the summary it must produce. */
const fixtureSource = readFileSync(join(FIXTURES, "billing-invoice.setu"), "utf8");
const fixtureExpectedText = readFileSync(join(FIXTURES, "billing-invoice.summary.json"), "utf8");
const fixtureExpected = JSON.parse(fixtureExpectedText) as Summary;
const fixtureResult = summarize(fixtureSource, FIXTURE_PATH);
const fixtureSummary = fixtureResult.summary;

/** A module of `lines` source lines: two declarations and one function body padded to length. */
function paddedModule(lines: number): string {
  const head = [
    "module padded",
    "",
    "struct Point {",
    "  x: int",
    "  y: int",
    "}",
    "",
    "pub fn heavy(n: int) -> int effect[io] {",
    "  let total = 0",
  ];
  const tail = ["  total", "}"];
  const body: string[] = [];
  for (let i = 0; i < lines - head.length - tail.length; i += 1) body.push("  total += n");
  return [...head, ...body, ...tail].join("\n") + "\n";
}

/** A parameter node the parser never builds: an untyped one (E2007 stops it at the parser). */
function untypedParam(name: string): Param {
  return { kind: "param", span: ZERO_SPAN, name, type: null };
}

/** A type reference node, for the tests that build a declaration by hand. */
function typeRef(name: string): Type {
  return { kind: "typeRef", span: ZERO_SPAN, name, args: [] };
}

// ---- 1. the acceptance test ----------------------------------------------------------------

test("summary: module summary format and emitter", () => {
  // The summary is exactly the expected JSON: the items, their types and the hash of the source.
  assert.deepEqual(fixtureSummary, fixtureExpected, "the fixture emits the expected summary");
  assert.equal(
    renderSummary(fixtureSummary),
    fixtureExpectedText,
    "the rendered summary is the expected text, key order included",
  );

  // The module identity and the hash of the source the summary describes (LONG-027).
  assert.deepEqual(fixtureSummary.module, {
    id: "billing.invoice",
    path: "src/billing/invoice.setu",
    declaredName: "invoice",
  });
  const expectedHash = `${SUMMARY_HASH_PREFIX}${createHash("sha256").update(fixtureSource, "utf8").digest("hex")}`;
  assert.deepEqual(fixtureSummary.source, {
    hash: expectedHash,
    bytes: Buffer.byteLength(fixtureSource, "utf8"),
    lines: fixtureSource.split("\n").length - 1,
  });
  assert.equal(fixtureSummary.schemaVersion, SUMMARY_SCHEMA_VERSION);

  // Every item kind the format describes is in the summary, and the agent block is not.
  const kinds = new Set(fixtureSummary.items.map((item) => item.kind));
  for (const kind of SUMMARY_ITEM_KINDS) assert.ok(kinds.has(kind), `the summary lists a ${kind}`);
  assert.equal(fixtureSummary.items.length, fixtureExpected.items.length);
  assert.equal(
    fixtureSummary.items.length,
    35,
    "35 items: 20 fns, 3 structs, 1 enum, 2 traits, 2 impls, 3 aliases and 4 consts",
  );
  assert.equal(
    fixtureSummary.items.filter((item) => item.kind === "fn").length,
    20,
    "every function of the module is listed, public or not",
  );
  assert.equal(fixtureResult.diagnostics.length, 1, "the agent block is reported, not summarised");
  assert.equal(fixtureResult.diagnostics[0]?.code, "SUM-W002");

  // The signature of a public async function with effects: parameter types, return type, effects.
  const send = fixtureSummary.items.find((item) => item.kind === "fn" && item.name === "send");
  assert.deepEqual(send, {
    kind: "fn",
    name: "send",
    pub: true,
    async: true,
    params: [
      { name: "invoice", type: "Invoice" },
      { name: "address", type: "Text" },
    ],
    returns: "Status",
    effects: ["net", "io"],
  });

  // A private function has no `pub` key; a function with no effects has no `effects` key.
  const validate = fixtureSummary.items.find((item) => item.kind === "fn" && item.name === "validate");
  assert.deepEqual(validate, {
    kind: "fn",
    name: "validate",
    params: [{ name: "invoice", type: "Invoice" }],
    returns: "bool",
  });
  assert.equal("pub" in (validate as SummaryFn), false);

  // A generic struct keeps its generic parameter; an enum keeps its variant payloads.
  const page = fixtureSummary.items.find((item) => item.kind === "struct" && item.name === "Page");
  assert.deepEqual(page, {
    kind: "struct",
    name: "Page",
    generics: ["T"],
    fields: [
      { name: "items", type: "list[T]" },
      { name: "total", type: "int" },
    ],
  });
  const status = fixtureSummary.items.find((item) => item.kind === "enum" && item.name === "Status");
  assert.deepEqual(status, {
    kind: "enum",
    name: "Status",
    variants: [
      { name: "Draft", payload: [] },
      { name: "Issued", payload: ["Text"] },
      { name: "Paid", payload: ["Text", "Amount"] },
      { name: "Void", payload: [] },
    ],
  });

  // A trait impl names the type after `for`; an inherent impl has no `for` key.
  const totalImpl = fixtureSummary.items.find(
    (item): item is SummaryImpl => item.kind === "impl" && item.name === "Total",
  );
  assert.equal(totalImpl?.for, "Invoice");
  assert.deepEqual(totalImpl?.methods.map((m) => m.name), ["total", "isSettled"]);
  const inherent = fixtureSummary.items.find(
    (item): item is SummaryImpl => item.kind === "impl" && item.name === "Invoice",
  );
  assert.equal(inherent === undefined ? "missing" : "for" in inherent, false);

  // The imports are in the summary, sorted, with the alias only where there is one.
  assert.deepEqual(fixtureSummary.imports, [
    { path: "billing/money", alias: "money" },
    { path: "std/text" },
  ]);

  // The summary is much smaller than the source: the plan's point of the whole format.
  const sourceLines = fixtureSource.split("\n").length - 1;
  const summaryLines = summaryLineCount(fixtureSummary);
  assert.ok(
    summaryLines * 5 <= sourceLines,
    `the summary is at most a fifth of the source lines (${summaryLines} of ${sourceLines})`,
  );
  const summaryBytes = Buffer.byteLength(renderSummary(fixtureSummary), "utf8");
  const sourceBytes = Buffer.byteLength(fixtureSource, "utf8");
  assert.ok(
    summaryBytes * 10 <= sourceBytes * 7,
    `the summary is at most seven tenths of the source bytes (${summaryBytes} of ${sourceBytes})`,
  );

  // Deterministic: the same source gives the same summary object and the same bytes.
  const again = summarize(fixtureSource, FIXTURE_PATH);
  assert.deepEqual(again, fixtureResult);
  assert.equal(renderSummary(again.summary), renderSummary(fixtureSummary));
});

// ---- 2. the plan's claim, measured ---------------------------------------------------------

test("summary: a 600-line module summarises to at most 40 lines", () => {
  const source = paddedModule(600);
  assert.equal(source.split("\n").length - 1, 600, "the padded module has 600 lines");
  const result = summarize(source, "src/padded.setu");
  assert.deepEqual(result.diagnostics, []);

  const lines = summaryLineCount(result.summary);
  assert.ok(lines <= SUMMARY_TARGET_LINES, `the summary has ${lines} lines, at most 40`);
  assert.ok(lines * 10 <= 600, "the summary is at most a tenth of the source");
  // The body is where the 600 lines went: the summary lists the signature and nothing else.
  assert.deepEqual(
    result.summary.items.map((item) => item.name),
    ["heavy", "Point"],
  );
  assert.equal(result.summary.source?.lines, 600);
});

test("summary: the summary grows with the declarations, not with the bodies", () => {
  const small = summarize(paddedModule(60), "src/padded.setu");
  const large = summarize(paddedModule(600), "src/padded.setu");
  assert.deepEqual(small.summary.items, large.summary.items);
  assert.equal(summaryLineCount(small.summary), summaryLineCount(large.summary));
  // The hash is the one field that must differ: the source changed (LONG-027).
  assert.notEqual(small.summary.source?.hash, large.summary.source?.hash);
});

// ---- 3. the format -------------------------------------------------------------------------

test("summary: a type prints as its canonical source spelling", () => {
  const typeOf = (source: string): string => {
    const ast = astOf(`module t\ntype X = ${source}\n`);
    const alias = ast.items.find((item) => item.kind === "typeAlias");
    assert.ok(alias !== undefined && alias.kind === "typeAlias");
    return typeToString(alias.type);
  };
  assert.equal(typeOf("Text"), "Text");
  assert.equal(typeOf("money.Money"), "money.Money");
  assert.equal(typeOf("list[int]"), "list[int]");
  assert.equal(typeOf("Map[Text, list[int]]"), "Map[Text,list[int]]");
  assert.equal(typeOf("Text?"), "Text?");
  assert.equal(typeOf("Text | Ident"), "Text|Ident");
  assert.equal(typeOf("Text? | Nothing"), "Text?|Nothing");
  assert.equal(typeOf("fn(int, Text) -> bool"), "fn(int,Text)->bool");
  assert.equal(typeOf("fn() -> unit"), "fn()->unit");
});

test("summary: the rendered text is one line per item, with a fixed key order", () => {
  const text = renderSummary(fixtureSummary);
  const lines = text.split("\n");
  assert.equal(lines[0], "{");
  assert.equal(lines[1], `  "schemaVersion": ${SUMMARY_SCHEMA_VERSION},`);
  assert.ok(lines[2]?.startsWith('  "module": {'), "module follows schemaVersion");
  assert.ok(lines[3]?.startsWith('  "source": {'), "source follows module");
  const importsAt = lines.findIndex((line) => line.startsWith('  "imports": ['));
  const itemsAt = lines.findIndex((line) => line.startsWith('  "items": ['));
  assert.equal(importsAt, 4, "imports follow source");
  assert.ok(itemsAt > importsAt, "items follow imports");
  assert.equal(lines.at(-2), "}");
  assert.equal(lines.at(-1), "", "the text ends with a newline");

  // Every item is on its own line, so a diff of two summaries is a diff of their declarations.
  const itemLines = lines.filter((line) => line.startsWith("    {"));
  assert.equal(itemLines.length, fixtureSummary.items.length + fixtureSummary.imports.length);
  for (const line of itemLines) {
    assert.ok(line.endsWith("}") || line.endsWith("},"), "an entry is one JSON object on one line");
    assert.equal(line.trimStart().startsWith("{"), true);
  }
  assert.equal(text.trimEnd().split("\n").length, summaryLineCount(fixtureSummary));
});

test("summary: an empty module renders empty lists, not missing keys", () => {
  const result = emitModuleSummary(astOf("module empty\n"), {});
  assert.deepEqual(result.summary, {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    module: { id: null, path: null, declaredName: "empty" },
    source: null,
    imports: [],
    items: [],
  });
  const text = renderSummary(result.summary);
  assert.ok(text.includes('  "imports": [],\n'), "an empty import list is []");
  assert.ok(text.includes('  "items": []\n'), "an empty item list is []");
  assert.ok(text.includes('  "source": null,\n'), "a summary with no source says so");
});

test("summary: the item list sorts by kind, then name, then the item itself", () => {
  const result = summarize(fixtureSource, FIXTURE_PATH);
  const sorted = sortSummaryItems(result.summary.items);
  assert.deepEqual(sorted, result.summary.items);
  for (let i = 1; i < sorted.length; i += 1) {
    const previous = sorted[i - 1];
    const current = sorted[i];
    assert.ok(previous !== undefined && current !== undefined);
    assert.ok(compareSummaryItems(previous, current) < 0, "the list is strictly increasing");
  }
  // The kind order is the order of SUMMARY_ITEM_KINDS.
  const ranks = sorted.map((item) => itemKindRank(item.kind));
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
  assert.equal(itemKindRank("fn"), 0);
  assert.equal(itemKindRank("const"), SUMMARY_ITEM_KINDS.length - 1);
  assert.equal(itemKindRank("agent"), SUMMARY_ITEM_KINDS.length, "an unknown kind sorts last");

  // Two items that agree on kind and name keep one fixed order, whatever order they arrive in.
  const a: SummaryFn = { kind: "fn", name: "f", params: [], returns: "int" };
  const b: SummaryFn = { kind: "fn", name: "f", params: [{ name: "x", type: "int" }], returns: "int" };
  assert.deepEqual(sortSummaryItems([a, b]), sortSummaryItems([b, a]));
});

test("summary: the import list sorts by path, then alias", () => {
  const sorted = sortSummaryImports([
    { path: "std/text" },
    { path: "billing/money", alias: "money" },
    { path: "billing/money", alias: "m" },
    { path: "std/io" },
  ]);
  assert.deepEqual(sorted, [
    { path: "billing/money", alias: "m" },
    { path: "billing/money", alias: "money" },
    { path: "std/io" },
    { path: "std/text" },
  ]);
});

// ---- 4. the emitter ------------------------------------------------------------------------

test("summary: the declaration order of the file does not change the summary", () => {
  const ast = astOf(fixtureSource);
  const reversed: SourceFile = { ...ast, items: [...ast.items].reverse() };
  const forward = emitModuleSummary(ast, { source: fixtureSource, modulePath: FIXTURE_PATH });
  const backward = emitModuleSummary(reversed, { source: fixtureSource, modulePath: FIXTURE_PATH });
  assert.deepEqual(backward.summary, forward.summary);
  assert.equal(renderSummary(backward.summary), renderSummary(forward.summary));
  // The diagnostics follow the source, so the reversed file reports the agent block first.
  assert.deepEqual(
    backward.diagnostics.map((d) => d.code),
    forward.diagnostics.map((d) => d.code),
  );
});

test("summary: the module id comes from the file path, and can be overridden", () => {
  const ast = astOf("module m\npub fn f() -> int { 1 }\n");
  assert.deepEqual(emitModuleSummary(ast, { modulePath: "src/billing/invoice.setu" }).summary.module, {
    id: "billing.invoice",
    path: "src/billing/invoice.setu",
    declaredName: "m",
  });
  assert.equal(
    emitModuleSummary(ast, { modulePath: "lib/billing/invoice.setu", root: "lib" }).summary.module.id,
    "billing.invoice",
    "the source root is a parameter, as in the module graph",
  );
  assert.deepEqual(
    emitModuleSummary(ast, { modulePath: "src/billing/invoice.setu", moduleId: "billing.inv" }).summary.module,
    { id: "billing.inv", path: "src/billing/invoice.setu", declaredName: "m" },
    "an explicit module id wins",
  );
  assert.equal(
    emitModuleSummary(ast, { modulePath: "elsewhere/invoice.setu" }).summary.module.id,
    null,
    "a file outside the source root names no module (PASS-001)",
  );
  const bare = emitModuleSummary(ast, {}).summary.module;
  assert.deepEqual(bare, { id: null, path: null, declaredName: "m" });
});

test("summary: a module with no module declaration has no declaredName key", () => {
  const ast = astOf("pub fn f() -> int { 1 }\n");
  const moduleInfo = emitModuleSummary(ast, { modulePath: "src/x.setu" }).summary.module;
  assert.deepEqual(moduleInfo, { id: "x", path: "src/x.setu" });
  assert.equal("declaredName" in moduleInfo, false);
});

test("summary: a constant's value is its literal spelling, or null", () => {
  const source = ["module c", "const N = 42", 'const S = "inr"', "const B = true", "const NEG = -1", "const E = 1 + 2"].join("\n") + "\n";
  const result = emitModuleSummary(astOf(source), { source });
  const consts = result.summary.items.filter((item) => item.kind === "const");
  assert.deepEqual(consts, [
    { kind: "const", name: "B", value: "true" },
    { kind: "const", name: "E", value: null },
    { kind: "const", name: "N", value: "42" },
    { kind: "const", name: "NEG", value: "-1" },
    { kind: "const", name: "S", value: '"inr"' },
  ]);
  assert.deepEqual(result.diagnostics, []);
});

test("summary: a trait keeps its signatures and an impl its methods", () => {
  const source =
    [
      "module tr",
      "trait Show {",
      "  fn show() -> Text",
      "  fn debug(self: Self, depth: int) -> Text effect[io]",
      "}",
      "impl Show for Point {",
      "  pub fn show() -> Text {",
      '    "point"',
      "  }",
      "}",
    ].join("\n") + "\n";
  const result = emitModuleSummary(astOf(source), { source });
  assert.deepEqual(result.diagnostics, []);
  assert.deepEqual(result.summary.items, [
    {
      kind: "trait",
      name: "Show",
      methods: [
        { name: "show", params: [], returns: "Text" },
        {
          name: "debug",
          params: [
            { name: "self", type: "Self" },
            { name: "depth", type: "int" },
          ],
          returns: "Text",
          effects: ["io"],
        },
      ],
    },
    {
      kind: "impl",
      name: "Show",
      for: "Point",
      methods: [{ kind: "fn", name: "show", pub: true, params: [], returns: "Text" }],
    },
  ]);
});

// ---- 5. the diagnostics --------------------------------------------------------------------

test("summary: the emitter reports the items the format leaves out", () => {
  const source = readFileSync(join(FIXTURES, "omitted.setu"), "utf8");
  const result = summarize(source, "src/omitted.setu");
  assert.deepEqual(
    result.diagnostics.map((d) => d.code),
    ["SUM-W001", "SUM-W002", "SUM-W002"],
    "the top-level statement, the macro and the agent, in source order",
  );
  assert.deepEqual(
    result.diagnostics.map((d) => d.cause),
    [
      "The module has a top-level let statement and the summary lists declarations only.",
      "The module has a macro declaration, which the summary format does not describe.",
      "The module has an agent declaration, which the summary format does not describe.",
    ],
  );
  // The declarations the format does describe are still in the summary.
  assert.deepEqual(result.summary.items, [{ kind: "const", name: "LIMIT", value: "3" }]);
  // Each diagnostic carries the span of the node it is about.
  for (const diagnostic of result.diagnostics) {
    assert.ok(diagnostic.span !== null && diagnostic.span.end > diagnostic.span.start);
  }
});

test("summary: a summary emitted without the source carries no hash, and says so", () => {
  const result = emitModuleSummary(astOf("module m\npub fn f() -> int { 1 }\n"), { modulePath: "src/m.setu" });
  assert.equal(result.summary.source, null);
  assert.deepEqual(result.diagnostics.map((d) => d.code), ["SUM-W004"]);
  const diagnostic = result.diagnostics[0];
  assert.equal(diagnostic?.span, null, "the diagnostic is about the whole emission");
});

test("summary: a parameter with no type annotation is recorded as '?'", () => {
  const fn: FnDecl = {
    kind: "fnDecl",
    span: ZERO_SPAN,
    name: "loose",
    exported: true,
    async: false,
    generics: [],
    params: [untypedParam("x")],
    returnType: typeRef("int"),
    effects: [],
    body: { kind: "block", span: ZERO_SPAN, statements: [], value: null },
  };
  const ast: SourceFile = { kind: "sourceFile", span: ZERO_SPAN, items: [fn] };
  const result = emitModuleSummary(ast, {});
  assert.deepEqual(result.summary.items, [
    { kind: "fn", name: "loose", pub: true, params: [{ name: "x", type: "?" }], returns: "int" },
  ]);
  assert.deepEqual(result.diagnostics.map((d) => d.code), ["SUM-W003", "SUM-W004"]);
  assert.equal(
    result.diagnostics[0]?.cause,
    "The parameter x has no type annotation, so the summary records its type as '?'.",
  );
});

test("summary: the diagnostic records follow the wording rules of the style guide", () => {
  const records = Object.values(SUMMARY_DIAGNOSTIC_RECORDS);
  assert.deepEqual(
    records.map((r) => r.code),
    ["SUM-W001", "SUM-W002", "SUM-W003", "SUM-W004"],
  );
  for (const record of records) {
    assert.equal(record.severity, "warning", `${record.code} is a warning: the summary is still emitted`);
    assert.ok(record.title.length > 0 && record.title.length <= 60, `${record.code} title fits 60 characters`);
    assert.ok(!record.title.endsWith("."), `${record.code} title has no trailing period`);
    assert.match(record.title, /^[A-Z]/, `${record.code} title starts with a capital letter`);
    assert.ok(record.cause.endsWith("."), `${record.code} cause ends with a period`);
    assert.ok(record.cause.length <= 160, `${record.code} cause fits 160 characters`);
    assert.ok(record.fix.endsWith("."), `${record.code} fix ends with a period`);
    assert.ok(record.fix.length <= 160, `${record.code} fix fits 160 characters`);
    for (const field of [record.title, record.cause, record.fix]) {
      assert.ok(!/\b(should|will|must)\b/i.test(field), `${record.code} avoids should, will and must`);
      assert.ok(!field.includes("\t"), `${record.code} carries no tab`);
      assert.ok(!field.includes("`"), `${record.code} carries no markdown`);
    }
  }
});

// ---- 6. purity and determinism -------------------------------------------------------------

test("summary: the emitter does not mutate the AST", () => {
  const ast = astOf(fixtureSource);
  const before = copy(ast);
  deepFreeze(ast);
  const result = emitModuleSummary(ast, { source: fixtureSource, modulePath: FIXTURE_PATH });
  assert.deepEqual(copy(ast), before, "the AST is unchanged");
  assert.deepEqual(result.summary, fixtureSummary, "a frozen AST summarises the same");
});

test("summary: the hash is the sha256 of the source text", () => {
  assert.equal(hashSource(""), `${SUMMARY_HASH_PREFIX}e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`);
  assert.equal(hashSource("abc"), `${SUMMARY_HASH_PREFIX}ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`);
  assert.equal(hashSource("abc"), hashSource("abc"), "the same text hashes the same");
  assert.notEqual(hashSource("abc"), hashSource("abd"), "one changed character changes the hash");
  assert.match(hashSource("x"), /^sha256:[0-9a-f]{64}$/);

  assert.deepEqual(sourceBlock("a\nb\n"), { hash: hashSource("a\nb\n"), bytes: 4, lines: 2 });
  assert.deepEqual(sourceBlock("a\nb"), { hash: hashSource("a\nb"), bytes: 3, lines: 2 });
  assert.deepEqual(sourceBlock(""), { hash: hashSource(""), bytes: 0, lines: 0 });
  assert.deepEqual(sourceBlock("é\n"), { hash: hashSource("é\n"), bytes: 3, lines: 1 }, "bytes are UTF-8 bytes");
});

test("summary: the fixture inventory is what the test reads", () => {
  const names = readdirSync(FIXTURES).sort();
  assert.deepEqual(names, ["billing-invoice.setu", "billing-invoice.summary.json", "omitted.setu"]);
});

test("summary: every item of the fixture summary is a shape the format describes", () => {
  const itemKeys: Record<string, readonly string[]> = {
    fn: ["kind", "name", "pub", "async", "generics", "params", "returns", "effects"],
    struct: ["kind", "name", "generics", "fields"],
    enum: ["kind", "name", "generics", "variants"],
    trait: ["kind", "name", "generics", "methods"],
    impl: ["kind", "name", "for", "methods"],
    type: ["kind", "name", "type"],
    const: ["kind", "name", "value"],
  };
  /** The keys of an object, in the order the format declares them, are a subsequence of the
   *  allowed key order: no key is invented, and no key is out of order. */
  const inOrder = (keys: readonly string[], allowed: readonly string[]): boolean => {
    let at = -1;
    for (const key of keys) {
      const index = allowed.indexOf(key);
      if (index <= at) return false;
      at = index;
    }
    return true;
  };
  for (const item of fixtureSummary.items) {
    const allowed = itemKeys[item.kind];
    assert.ok(allowed !== undefined, `${item.kind} is a kind the format describes`);
    for (const key of Object.keys(item)) {
      assert.ok(allowed.includes(key), `${item.kind}.${key} is a key of the format`);
    }
    assert.ok(inOrder(Object.keys(item), allowed), `${item.name} keeps the key order of the format`);
    assert.ok(itemKindRank(item.kind) < SUMMARY_ITEM_KINDS.length);
  }
  // A struct item is readable as its own type: the format's shapes are the exported interfaces.
  const struct = fixtureSummary.items.find((item): item is SummaryStruct => item.kind === "struct");
  assert.ok(struct !== undefined && Array.isArray(struct.fields));
});
