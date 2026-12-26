/** WP-072 acceptance test — the agent block parsing and checking (`src/agents/check.ts`).
 *
 * WP-072 asks for an agent-block checker over the AST: an agent block declares tools, a budget,
 * tasks and maybe a model; a declared tool must exist in the tool registry, a budget must be well
 * formed, each task has a name and a body, a referenced task exists, and an agent has at most one
 * of each required field. It asks for the diagnostics to use the plan's codes where they exist
 * and documented local codes otherwise.
 *
 * Sections:
 *   1. "agents: agent block parsing and checking" — the acceptance test itself: a well-formed
 *      agent block passes, an unknown tool is reported, a malformed budget is reported;
 *   2. the fixture inventory: every `.setu` fixture under tests/fixtures/agents parses and lowers
 *      clean and reports exactly the codes and lines recorded for it;
 *   3. the registry: the tool table holds the plan's own tool names, and the model and budget
 *      tables hold what the plan spells;
 *   4. the diagnostic records: the five plan codes are the plan's Compiler record verbatim, and
 *      every record of the pass satisfies the style guide (PROC-017) when the style checker runs
 *      over it;
 *   5. the raw item scanner: splitElements, nameOfElement, parseNameList, parseBudgetRecord;
 *   6. budget values: positiveConstant accepts a decimal constant and refuses zero, a negative
 *      number, a float, a hex literal and an expression;
 *   7. the model item: a registered id passes, an unknown id is E9011, two ids are E9030 (a
 *      `model` item cannot be written in source today, so these ASTs are built by hand);
 *   8. the agent items: E9001 when neither tools nor budget is declared, E9026 on a repeat, E2040
 *      on an item name outside tools/budget/model and on a member that is not an item, a
 *      function or a task, and E9028 on a task with no name (hand-built ASTs);
 *   9. task references: a task of this agent resolves, a task of a sibling agent is E9027, and a
 *      name that is no task anywhere is left alone;
 *  10. determinism and purity: two runs give deep-equal reports, the text rendering is stable,
 *      and a deep-frozen AST is checked without a throw;
 *  11. lines: 1-based, counted in UTF-8 bytes, so non-ASCII text above an agent still reports the
 *      right line;
 *  12. the rendered report: one header line, one line per diagnostic, one line when clean.
 *
 * The fixtures live in tests/fixtures/agents/: one `.setu` file per case.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  AGENT_DIAGNOSTIC_RECORDS,
  PLAN_CODES,
  PROVISIONAL_CODES,
  checkAgent,
  checkAgents,
  nameOfElement,
  parseBudgetRecord,
  parseNameList,
  positiveConstant,
  renderAgentReport,
  splitElements,
  type AgentCheckReport,
  type AgentDiagnosticCode,
} from "../../src/agents/check.js";
import {
  AGENT_ITEM_NAMES,
  BUDGET_FIELDS,
  MODEL_REGISTRY,
  TOOL_REGISTRY,
  isBudgetField,
  isRegisteredModel,
  isRegisteredTool,
} from "../../src/agents/registry.js";
import type {
  AgentDecl,
  AgentItem,
  ListLiteral,
  RecordLiteral,
  SourceFile,
  TaskDecl,
} from "../../src/frontend/ast.js";
import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import type { Diagnostic, Span } from "../../src/frontend/token.js";

/** The compiled test runs from dist/tests/agents, so the fixtures and the plan are three levels
 *  up, at the repository root. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "agents");
const PLAN_AGENTS = join(ROOT, "docs", "setu-plan", "05-agents");
const PLAN_DIAGNOSTICS = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

// ---- helpers -----------------------------------------------------------------------------------

/** Lex, parse and lower one source text to its AST. Fails on any frontend diagnostic. */
function astOf(source: string): SourceFile {
  const lexed = lex(source);
  assert.deepEqual(lexed.diagnostics, [], "the source must lex clean");
  const parsed = parse(lexed.tokens);
  assert.deepEqual(parsed.diagnostics, [], "the source must parse clean");
  const lowered = lower(parsed.tree);
  assert.deepEqual(lowered.diagnostics, [], "the source must lower clean");
  return lowered.ast;
}

/** Check one source text and return its report. */
function reportOf(source: string): AgentCheckReport {
  return checkAgents(astOf(source), source);
}

/** The codes of a report, in order. */
function codesOf(report: AgentCheckReport): readonly string[] {
  return report.diagnostics.map((d) => d.code);
}

/** One fixture's text. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** A span for a hand-built node; the byte offsets are arbitrary but ordered. */
function span(start: number, end: number): Span {
  return { start, end };
}

/** A hand-built `tools`/`budget`/`model` item. */
function item(name: string, value: ListLiteral | RecordLiteral, at = 0): AgentItem {
  return { kind: "agentItem", span: span(at, at + 4), name, value };
}

/** A hand-built list literal with the given raw text. */
function list(raw: string, at = 0): ListLiteral {
  return { kind: "listLiteral", span: span(at, at + raw.length), raw, elements: [] };
}

/** A hand-built record literal with the given raw text. */
function record(raw: string, at = 0): RecordLiteral {
  return { kind: "recordLiteral", span: span(at, at + raw.length), raw };
}

/** A hand-built task declaration with the given name and body. */
function task(name: string, bodyStatements = 1, at = 0): TaskDecl {
  const statements =
    bodyStatements === 0
      ? []
      : [
          {
            kind: "exprStmt" as const,
            span: span(at + 10, at + 11),
            expression: {
              kind: "ident" as const,
              span: span(at + 10, at + 11),
              name: "step",
            },
          },
        ];
  return {
    kind: "taskDecl",
    span: span(at, at + 12),
    name,
    params: [],
    returnType: { kind: "typeRef", span: span(at + 5, at + 6), name: "Text", args: [] },
    body: { kind: "block", span: span(at + 8, at + 12), statements, value: null },
  };
}

/** A hand-built agent declaration. */
function agent(name: string, items: readonly AgentDecl["items"][number][], at = 0): AgentDecl {
  return { kind: "agentDecl", span: span(at, at + 20), name, items };
}

/** A hand-built file holding one agent. */
function fileWith(decl: AgentDecl): SourceFile {
  return { kind: "sourceFile", span: span(0, 100), items: [decl] };
}

/** Deep-freeze a value, so a pass that mutates its input throws. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

// ---- 1. the acceptance test --------------------------------------------------------------------

test("agents: agent block parsing and checking", () => {
  // A well-formed agent block passes: the tools are in the registry, the budget is a record of
  // positive constants, and the task has a name and a body.
  const ok = reportOf(fixture("ok-agent.setu"));
  assert.equal(ok.agents, 1);
  assert.deepEqual(ok.diagnostics, [], "a well-formed agent block reports nothing");
  assert.equal(ok.errors, 0);
  assert.equal(ok.warnings, 0);

  // An unknown tool is reported: `grep` is not a tool the plan names.
  const unknown = reportOf(fixture("unknown-tool.setu"));
  assert.deepEqual(codesOf(unknown), ["E9003"]);
  const tool = unknown.diagnostics[0];
  assert.ok(tool !== undefined);
  assert.equal(tool.severity, "error");
  assert.equal(tool.title, "Tool is not in the allow-list");
  assert.match(tool.cause, /Found 'grep' in the tools list\./);
  assert.equal(tool.fix, "Add the tool to the policy or remove the call.");

  // A malformed budget is reported: a zero cap and a negative cap are not positive constants.
  const budget = reportOf(fixture("bad-budget.setu"));
  assert.deepEqual(codesOf(budget), ["E9004", "E9004"]);
  for (const d of budget.diagnostics) {
    assert.equal(d.title, "Budget value must be a positive constant");
    assert.equal(d.fix, "Write a positive constant.");
  }
  assert.match(budget.diagnostics[0]?.cause ?? "", /Found 'tokens: 0'\./);
  assert.match(budget.diagnostics[1]?.cause ?? "", /Found 'seconds: -5'\./);
  assert.equal(budget.errors, 2);
});

// ---- 2. the fixture inventory ------------------------------------------------------------------

/** What each fixture reports: the codes in order, with the 1-based line of each. */
const INVENTORY: Readonly<Record<string, readonly { readonly code: AgentDiagnosticCode; readonly line: number }[]>> =
  Object.freeze({
    "ok-agent.setu": [],
    "ok-agent-two.setu": [],
    "unknown-tool.setu": [{ code: "E9003", line: 3 }],
    "bad-budget.setu": [
      { code: "E9004", line: 4 },
      { code: "E9004", line: 4 },
    ],
    "no-tools-no-budget.setu": [{ code: "E9001", line: 2 }],
    "duplicate-item.setu": [
      { code: "E9026", line: 4 },
      { code: "E9026", line: 6 },
    ],
    "task-ref.setu": [{ code: "E9027", line: 14 }],
    "empty-task-body.setu": [{ code: "E9029", line: 5 }],
    "malformed-item.setu": [
      { code: "E9030", line: 3 },
      { code: "E9030", line: 4 },
    ],
    "unknown-budget-field.setu": [{ code: "W1051", line: 4 }],
    "repeated-budget-cap.setu": [{ code: "E9031", line: 4 }],
  });

test("agents: every fixture reports the codes recorded for it", () => {
  const names = readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".setu"))
    .sort();
  assert.deepEqual(
    names,
    Object.keys(INVENTORY).sort(),
    "every .setu fixture has an entry in the inventory, and every entry has a fixture",
  );
  for (const name of names) {
    const source = fixture(name);
    const report = reportOf(source);
    const expected = INVENTORY[name] ?? [];
    assert.deepEqual(
      report.diagnostics.map((d) => d.code),
      expected.map((e) => e.code),
      `${name}: the codes in order`,
    );
    for (const [index, want] of expected.entries()) {
      const got = report.diagnostics[index];
      assert.ok(got !== undefined, `${name}: diagnostic ${index} exists`);
      const line = source.slice(0, Buffer.from(source, "utf8").subarray(0, got.span.start).length).split("\n").length;
      assert.equal(line, want.line, `${name}: diagnostic ${index} is on line ${want.line}`);
    }
  }
});

test("agents: the fixtures cover every error code the pass can report", () => {
  const seen = new Set<string>();
  for (const name of Object.keys(INVENTORY)) {
    for (const entry of INVENTORY[name] ?? []) seen.add(entry.code);
  }
  const all = Object.keys(AGENT_DIAGNOSTIC_RECORDS);
  // The codes a source fixture cannot reach: a task with no name and a `model` item are only
  // expressible on a hand-built AST (GRAM-009 has no `model` production), and E2040 is raised by
  // the parser for an item it does not allow.
  const handBuilt: readonly string[] = ["E2040", "E9011", "E9028"];
  assert.deepEqual(
    all.filter((code) => !seen.has(code)).sort(),
    [...handBuilt].sort(),
    "only the hand-built-AST codes are missing from the fixture inventory",
  );
});

// ---- 3. the registry ---------------------------------------------------------------------------

test("agents: the tool registry holds the plan's tool names", () => {
  assert.equal(TOOL_REGISTRY.length, 42, "40 plan tool names plus read_file and run_tests");
  assert.deepEqual([...TOOL_REGISTRY], [...TOOL_REGISTRY].sort(), "the table is sorted");
  assert.equal(new Set(TOOL_REGISTRY).size, TOOL_REGISTRY.length, "no name is listed twice");

  // Every tool name on a sub-agent page of the plan is in the registry.
  const planNames = new Set<string>();
  for (const page of readdirSync(PLAN_AGENTS).filter((name) => name.endsWith(".md"))) {
    const text = readFileSync(join(PLAN_AGENTS, page), "utf8");
    const row = /^\| Tools \| (.+?) \|$/m.exec(text);
    if (row === null) continue;
    for (const name of (row[1] ?? "").split(",")) {
      const trimmed = name.trim();
      if (trimmed !== "") planNames.add(trimmed);
    }
  }
  assert.equal(planNames.size, 40, "the plan's sub-agent pages name 40 tools");
  for (const name of planNames) {
    assert.ok(isRegisteredTool(name), `the plan's tool '${name}' is in the registry`);
  }

  // The two names from the language reference's own examples are in the registry too.
  assert.ok(isRegisteredTool("read_file"));
  assert.ok(isRegisteredTool("run_tests"));
  assert.ok(!isRegisteredTool("grep"));
  assert.ok(!isRegisteredTool(""));

  assert.deepEqual([...MODEL_REGISTRY], ["small"], "the plan spells one model id: small (LANG-120)");
  assert.ok(isRegisteredModel("small"));
  assert.ok(!isRegisteredModel("huge"));
  assert.deepEqual([...BUDGET_FIELDS], ["tokens", "calls", "seconds"]);
  assert.ok(isBudgetField("tokens"));
  assert.ok(!isBudgetField("steps"));
  assert.deepEqual([...AGENT_ITEM_NAMES], ["tools", "budget", "model"]);
});

// ---- 4. the diagnostic records -----------------------------------------------------------------

test("agents: the plan codes are the plan's Compiler record verbatim", () => {
  for (const code of PLAN_CODES) {
    const text = readFileSync(join(PLAN_DIAGNOSTICS, `${code}.md`), "utf8");
    const block = /```json\n([\s\S]*?)```/.exec(text)?.[1];
    assert.ok(block !== undefined, `${code}: the plan page has a Compiler record block`);
    const plan = JSON.parse(block) as Record<string, string>;
    const record = AGENT_DIAGNOSTIC_RECORDS[code];
    assert.equal(record.code, plan["code"], `${code}: code`);
    assert.equal(record.severity, plan["severity"], `${code}: severity`);
    assert.equal(record.title, plan["title"], `${code}: title`);
    assert.equal(record.cause, plan["cause"], `${code}: cause`);
    assert.equal(record.fix, plan["fix"], `${code}: fix`);
  }
});

test("agents: every diagnostic record satisfies the style guide", async () => {
  const stylePath = join(ROOT, "tools", "check-diagnostic-style.mjs");
  const style = (await import(pathToFileURL(stylePath).href)) as {
    checkRecord(record: Record<string, unknown>): { rule: string; message: string }[];
  };
  for (const [code, record] of Object.entries(AGENT_DIAGNOSTIC_RECORDS)) {
    const hits = style.checkRecord({ key: code, ...record });
    assert.deepEqual(hits, [], `${code}: the record follows docs/diagnostics/style-guide.md`);
  }
  // The provisional codes are exactly the ones the plan carries no page for.
  assert.deepEqual(
    Object.keys(AGENT_DIAGNOSTIC_RECORDS).sort(),
    [...PLAN_CODES, ...PROVISIONAL_CODES].sort(),
    "every code is either a plan code or a provisional one",
  );
  for (const code of PROVISIONAL_CODES) {
    assert.ok(!PLAN_CODES.includes(code));
    assert.equal(
      recordExists(join(PLAN_DIAGNOSTICS, `${code}.md`)),
      false,
      `${code}: the plan carries no page for a provisional code`,
    );
  }
});

/** True when the plan has a page at `path`. */
function recordExists(path: string): boolean {
  try {
    readFileSync(path, "utf8");
    return true;
  } catch {
    return false;
  }
}

// ---- 5. the raw item scanner -------------------------------------------------------------------

test("agents: splitElements splits a list or a record at top-level commas", () => {
  assert.deepEqual(splitElements("[read_file, run_tests]", "[", "]"), ["read_file", "run_tests"]);
  assert.deepEqual(splitElements("[read_file,run_tests]", "[", "]"), ["read_file", "run_tests"]);
  assert.deepEqual(splitElements("[]", "[", "]"), []);
  assert.deepEqual(splitElements("[a,]", "[", "]"), ["a"], "a trailing comma is allowed");
  assert.deepEqual(splitElements('["a,b", c]', "[", "]"), ['"a,b"', "c"], "a comma inside a string");
  assert.deepEqual(splitElements("{tokens: 1, calls: 2}", "{", "}"), ["tokens: 1", "calls: 2"]);
  assert.deepEqual(splitElements("{a: {b: 1}, c: 2}", "{", "}"), ["a: {b: 1}", "c: 2"]);
  assert.deepEqual(splitElements("{}", "{", "}"), []);

  assert.equal(splitElements("[a, , b]", "[", "]"), null, "an empty element is malformed");
  assert.equal(splitElements("[a", "[", "]"), null, "an unclosed list is malformed");
  assert.equal(splitElements("[a]", "{", "}"), null, "the delimiters must be the ones asked for");
  assert.equal(splitElements('["a]', "[", "]"), null, "an unterminated string is malformed");
  assert.equal(splitElements("", "[", "]"), null);
});

test("agents: nameOfElement reads a bare name or a quoted one", () => {
  assert.equal(nameOfElement("read_file"), "read_file");
  assert.equal(nameOfElement('"read"'), "read");
  assert.equal(nameOfElement("'read'"), "read");
  assert.equal(nameOfElement('"read\\"file"'), null, "a quote inside the name is not a name");
  assert.equal(nameOfElement('"read file"'), null, "a space is not a name");
  assert.equal(nameOfElement('"read'), null, "an unterminated string is not a name");
  assert.equal(nameOfElement("1read"), null, "a digit cannot start a name");
  assert.equal(nameOfElement("read-file"), null);
  assert.equal(nameOfElement(""), null);
});

test("agents: parseNameList reads a tools list", () => {
  assert.deepEqual(parseNameList("[read_file, run_tests]"), {
    names: ["read_file", "run_tests"],
    ok: true,
    elements: 2,
  });
  assert.deepEqual(parseNameList('["read", "grep"]'), {
    names: ["read", "grep"],
    ok: true,
    elements: 2,
  });
  assert.deepEqual(parseNameList("[]"), { names: [], ok: true, elements: 0 });
  assert.deepEqual(parseNameList("[read_file, 42]"), {
    names: ["read_file"],
    ok: false,
    elements: 2,
  });
  assert.deepEqual(parseNameList("[read_file"), { names: [], ok: false, elements: 0 });
});

test("agents: parseBudgetRecord reads a budget record", () => {
  const parsed = parseBudgetRecord("{tokens: 20_000, calls: 40, seconds: 120}");
  assert.deepEqual(parsed.fields, [
    { name: "tokens", value: "20_000" },
    { name: "calls", value: "40" },
    { name: "seconds", value: "120" },
  ]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.elements, 3);
  assert.deepEqual(parsed.repeats, []);

  const empty = parseBudgetRecord("{}");
  assert.equal(empty.ok, false, "an empty budget record is not a budget");
  assert.equal(empty.elements, 0);

  const malformed = parseBudgetRecord("{tokens: 100, oops}");
  assert.deepEqual(malformed.fields, [{ name: "tokens", value: "100" }]);
  assert.equal(malformed.ok, false);
  assert.equal(malformed.elements, 2);

  const repeated = parseBudgetRecord("{tokens: 100, tokens: 200}");
  assert.deepEqual(repeated.fields, [{ name: "tokens", value: "100" }]);
  assert.deepEqual(repeated.repeats, ["tokens"]);
  assert.equal(repeated.ok, false);

  assert.equal(parseBudgetRecord("{tokens}").ok, false, "a cap with no value is malformed");
  assert.equal(parseBudgetRecord("{: 10}").ok, false, "a value with no cap name is malformed");
  assert.equal(parseBudgetRecord("[10]").ok, false);
});

// ---- 6. budget values --------------------------------------------------------------------------

test("agents: positiveConstant accepts a positive decimal constant only", () => {
  assert.equal(positiveConstant("20_000"), 20000);
  assert.equal(positiveConstant("120"), 120);
  assert.equal(positiveConstant("+5"), 5);
  assert.equal(positiveConstant("1"), 1);
  assert.equal(positiveConstant("0"), null, "zero is not positive");
  assert.equal(positiveConstant("-5"), null, "a negative number is not positive");
  assert.equal(positiveConstant("1.5"), null, "a float is not a constant the checker reads");
  assert.equal(positiveConstant("0x10"), null, "a hex literal is not read here");
  assert.equal(positiveConstant("1 + 1"), null, "an expression is not a constant");
  assert.equal(positiveConstant("limit"), null, "an identifier is not a constant");
  assert.equal(positiveConstant(""), null);
});

test("agents: a non-constant budget value is E9004", () => {
  const report = reportOf(
    "agent A {\n  tools: [read_file]\n  budget: { tokens: limit, seconds: 1.5 }\n}\n",
  );
  assert.deepEqual(codesOf(report), ["E9004", "E9004"]);
  assert.match(report.diagnostics[0]?.cause ?? "", /Found 'tokens: limit'\./);
  assert.match(report.diagnostics[1]?.cause ?? "", /Found 'seconds: 1\.5'\./);
});

// ---- 7. the model item -------------------------------------------------------------------------

test("agents: a model item is checked against the model registry", () => {
  // A registered model id passes.
  const ok = checkAgents(
    fileWith(
      agent("A", [
        item("tools", list("[read_file]"), 0),
        item("budget", record("{tokens:100}"), 10),
        item("model", list('["small"]'), 20),
      ]),
    ),
    "",
  );
  assert.deepEqual(ok.diagnostics, []);

  // An unknown model id is E9011.
  const unknown = checkAgents(
    fileWith(agent("A", [item("tools", list("[read_file]")), item("model", list('["huge"]'))])),
    "",
  );
  assert.deepEqual(codesOf(unknown), ["E9011"]);
  assert.equal(unknown.diagnostics[0]?.title, "Model name is not in the model registry");
  assert.match(unknown.diagnostics[0]?.cause ?? "", /Found 'huge'\./);

  // Two ids, an empty list and a record are malformed, not an unknown model.
  for (const value of [list('["small","large"]'), list("[]"), record('{name:"small"}')]) {
    const report = checkAgents(
      fileWith(agent("A", [item("tools", list("[read_file]")), item("model", value)])),
      "",
    );
    assert.deepEqual(codesOf(report), ["E9030"], `model value ${JSON.stringify(value)}`);
  }

  // A model item cannot be written in source today: GRAM-009 has no `model` production.
  const lexed = lex("agent A {\n  tools: [read_file]\n  model: [\"small\"]\n}\n");
  assert.deepEqual(lexed.diagnostics, []);
  assert.ok(
    parse(lexed.tokens).diagnostics.some((d) => d.code === "E2001"),
    "the parser rejects a model item with E2001",
  );
});

// ---- 8. the agent items ------------------------------------------------------------------------

test("agents: an agent declares tools or a budget", () => {
  // Tools alone, and a budget alone, both pass.
  assert.deepEqual(
    codesOf(checkAgents(fileWith(agent("A", [item("tools", list("[read_file]"))])), "")),
    [],
  );
  assert.deepEqual(
    codesOf(checkAgents(fileWith(agent("A", [item("budget", record("{tokens:1}"))])), "")),
    [],
  );
  // Neither is E9001.
  const bare = checkAgents(fileWith(agent("A", [task("run")])), "");
  assert.deepEqual(codesOf(bare), ["E9001"]);
  assert.equal(bare.diagnostics[0]?.title, "Agent declares no tools and no budget");
  // An empty tools list declares no tool, so with no budget it is still E9001.
  const emptyTools = checkAgents(fileWith(agent("A", [item("tools", list("[]"))])), "");
  assert.deepEqual(codesOf(emptyTools), ["E9001"]);
});

test("agents: an agent has at most one of each item", () => {
  const report = checkAgents(
    fileWith(
      agent("A", [
        item("tools", list("[read_file]"), 0),
        item("tools", list("[run_tests]"), 10),
        item("budget", record("{tokens:1}"), 20),
        item("budget", record("{tokens:2}"), 30),
      ]),
    ),
    "",
  );
  assert.deepEqual(codesOf(report), ["E9026", "E9026"]);
  assert.equal(report.diagnostics[0]?.title, "Duplicate agent item");
  assert.match(report.diagnostics[0]?.cause ?? "", /Found a second 'tools' item\./);
  assert.match(report.diagnostics[1]?.cause ?? "", /Found a second 'budget' item\./);
});

test("agents: an item outside tools, budget and model is E2040", () => {
  const report = checkAgents(
    fileWith(agent("A", [item("tools", list("[read_file]")), item("cache", list("[a]"))])),
    "",
  );
  assert.deepEqual(codesOf(report), ["E2040"]);
  assert.equal(report.diagnostics[0]?.title, "Item not allowed in an agent body");
  assert.match(report.diagnostics[0]?.cause ?? "", /Found an item named 'cache'\./);
});

test("agents: a member that is not an item, a function or a task is E2040", () => {
  const struct = {
    kind: "structDecl" as const,
    span: span(0, 4),
    name: "S",
    generics: [],
    fields: [],
  };
  const decl = agent("A", [item("tools", list("[read_file]")), struct as unknown as TaskDecl]);
  const report = checkAgents(fileWith(decl), "");
  assert.deepEqual(codesOf(report), ["E2040"]);
  assert.match(report.diagnostics[0]?.cause ?? "", /not an item, a function or a task\./);
});

test("agents: a task has a name and a body", () => {
  const unnamed = checkAgents(
    fileWith(agent("A", [item("tools", list("[read_file]")), task("", 1, 10)])),
    "",
  );
  assert.deepEqual(codesOf(unnamed), ["E9028"]);
  assert.equal(unnamed.diagnostics[0]?.title, "Task has no name");

  const bodyless = checkAgents(
    fileWith(agent("A", [item("tools", list("[read_file]")), task("run", 0, 10)])),
    "",
  );
  assert.deepEqual(codesOf(bodyless), ["E9029"]);
  assert.equal(bodyless.diagnostics[0]?.title, "Task has no body");
  assert.match(bodyless.diagnostics[0]?.cause ?? "", /Found 'task run'\./);

  const named = checkAgents(
    fileWith(agent("A", [item("tools", list("[read_file]")), task("run", 1, 10)])),
    "",
  );
  assert.deepEqual(named.diagnostics, []);
});

// ---- 9. task references ------------------------------------------------------------------------

test("agents: a task reference resolves to a task of the same agent", () => {
  // Runner's `run` calls `plan`, and Runner declares `plan` itself.
  const own = reportOf(
    [
      "agent Runner {",
      "  tools: [read_file]",
      "  task plan(issue: Issue) -> Plan { outline(issue) }",
      "  task run(issue: Issue) -> Plan { plan(issue) }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(own.diagnostics, []);

  // A task of a sibling agent is E9027.
  const sibling = reportOf(fixture("task-ref.setu"));
  assert.deepEqual(codesOf(sibling), ["E9027"]);
  assert.equal(sibling.diagnostics[0]?.title, "Task reference is not a declared task");
  assert.match(sibling.diagnostics[0]?.cause ?? "", /Found 'review', a task of agent 'Reviewer'\./);
});

test("agents: a name that is no task anywhere is left to name resolution", () => {
  // `helper` is not a declared task, so the checker cannot tell it from a function call.
  const report = reportOf(
    [
      "agent A {",
      "  tools: [read_file]",
      "  task run(x: Text) -> Text { helper(x) }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(report.diagnostics, []);
});

test("agents: a task reference in another agent's agent is its own agent's business", () => {
  // Reviewer's task calls `run`, a task of Runner: reported once, on Reviewer's task.
  const report = reportOf(
    [
      "agent Runner {",
      "  tools: [read_file]",
      "  task run(x: Text) -> Text { helper(x) }",
      "}",
      "agent Reviewer {",
      "  tools: [read_file]",
      "  task review(x: Text) -> Text { run(x) }",
      "}",
      "",
    ].join("\n"),
  );
  assert.deepEqual(codesOf(report), ["E9027"]);
  assert.match(report.diagnostics[0]?.cause ?? "", /Found 'run', a task of agent 'Runner'\./);
});

// ---- 10. determinism and purity ----------------------------------------------------------------

test("agents: the check is deterministic and leaves its input alone", () => {
  const source = fixture("task-ref.setu");
  const ast = deepFreeze(astOf(source));
  const first = checkAgents(ast, source);
  const second = checkAgents(ast, source);
  assert.deepEqual(first, second, "two runs over the same AST give the same report");
  assert.equal(first.text, second.text, "the text rendering is stable");

  // The frozen AST was not written to, and a fresh parse gives the same report.
  assert.deepEqual(checkAgents(astOf(source), source), first);
  assert.equal(ast.items.length, 2);
});

test("agents: an agent with no members still gets the whole-agent check", () => {
  const report = checkAgents(fileWith(agent("Empty", [])), "");
  assert.deepEqual(codesOf(report), ["E9001"]);
  assert.equal(report.agents, 1);
});

test("agents: checkAgent checks one agent without a file", () => {
  const decl = agent("A", [item("tools", list("[grep]"))]);
  const diagnostics: readonly Diagnostic[] = checkAgent(decl);
  assert.deepEqual(
    diagnostics.map((d) => d.code),
    ["E9003"],
  );
  // With no sibling table, a reference to another agent's task is not reported.
  const source = fixture("task-ref.setu");
  const ast = astOf(source);
  const runner = ast.items[1];
  assert.ok(runner !== undefined && runner.kind === "agentDecl");
  assert.deepEqual(checkAgent(runner), []);
});

// ---- 11. lines ---------------------------------------------------------------------------------

test("agents: the reported line counts UTF-8 bytes", () => {
  // A non-ASCII comment above the agent: the span offsets are byte offsets.
  const source = [
    "// ₹ a rupee sign and a é accent above the agent",
    "// देवनागरी in the comment too",
    "agent Searcher {",
    "  tools: [read_file, grep]",
    "  budget: { tokens: 1_000 }",
    "}",
    "",
  ].join("\n");
  const report = reportOf(source);
  assert.deepEqual(codesOf(report), ["E9003"]);
  assert.equal(report.text.split("\n")[1], "  line 4  error   E9003  Tool is not in the allow-list");
});

// ---- 12. the rendered report -------------------------------------------------------------------

test("agents: the rendered report is a header and one line per diagnostic", () => {
  const clean = reportOf(fixture("ok-agent.setu"));
  assert.equal(clean.text, "agents: 1 agent(s), 0 error(s), 0 warning(s)");

  const warn = reportOf(fixture("unknown-budget-field.setu"));
  assert.equal(warn.warnings, 1);
  assert.equal(warn.errors, 0);
  assert.equal(
    warn.text,
    [
      "agents: 1 agent(s), 0 error(s), 1 warning(s)",
      "  line 4  warning W1051  Budget field is not a known cap",
    ].join("\n"),
  );

  const two = reportOf(fixture("task-ref.setu"));
  assert.equal(two.agents, 2);
  assert.equal(
    two.text,
    [
      "agents: 2 agent(s), 1 error(s), 0 warning(s)",
      "  line 14  error   E9027  Task reference is not a declared task",
    ].join("\n"),
  );

  // renderAgentReport takes the diagnostics and the agent count directly.
  assert.equal(renderAgentReport([], 0, ""), "agents: 0 agent(s), 0 error(s), 0 warning(s)");
});
