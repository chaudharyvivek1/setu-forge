/** WP-035 acceptance test — the contract checker and proof obligations (PASS-015, LANG-071).
 *
 * PASS-015 lists the checks the pass makes — "Contract violation" and "unprovable obligation
 * (warning)" — and its invariants: "the pass never accepts a program it should reject", "the pass
 * is a pure function of its input", "diagnostics carry a stable code, a cause and a fix". LANG-071
 * gives the contract itself (`requires`, `ensures`, `result`). This file pins those down.
 *
 * The parser gap
 *   Grammar v0.1 has no `requires`/`ensures` production — `grammar/setu.ebnf` does not mention
 *   either keyword and `src/frontend/ast.ts` has no contract node — so a clause cannot be read from
 *   source yet. The clauses therefore enter the checker as values (`src/contracts/obligations.ts`)
 *   and the fixtures are JSON programs under tests/fixtures/contracts/ (see the README there).
 *
 * Sections:
 *   1. "contracts: proof obligations" — the acceptance test itself: a satisfied contract passes, a
 *      violated requires or ensures is reported, and an undischarged obligation is reported;
 *   2. the fixture inventory: every fixture reports exactly the diagnostics its name promises;
 *   3. the diagnostic records: W1029 is the plan's record verbatim, every record follows the
 *      wording rules, and every diagnostic the pass emits carries the record of its code;
 *   4. the contract model: evaluation, three-valued logic, tautologies, environments, discharge;
 *   5. ordering, determinism and purity: the same input gives the same result, the order of the
 *      input does not change the report, and the input is not modified.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  allObligationsDischarged,
  checkContracts,
  compareContractDiagnostics,
  CONTRACT_CODES,
  contractDiagnostic,
  DIAGNOSTIC_RECORDS,
  PLAN_SOURCED_CODES,
  PROVISIONAL_CODES,
  undischargedObligations,
  violatedObligations,
  type ContractCheckResult,
  type ContractDiagnostic,
  type ContractDiagnosticCode,
  type ContractSummary,
} from "../../src/contracts/check.js";
import {
  APPROXIMATE_TOLERANCE,
  binary,
  callEnvironment,
  clauseNames,
  compareObligations,
  contractClause,
  describeEnvironment,
  dischargeClause,
  evaluateContractExpr,
  firstUnboundName,
  formatValue,
  isAlwaysFalse,
  isAlwaysTrue,
  literal,
  namesIn,
  obligationId,
  obligationSite,
  opaque,
  RESULT_NAME,
  returnEnvironment,
  unary,
  variable,
  type BinaryOperator,
  type ContractArgument,
  type ContractCallSite,
  type ContractClause,
  type ContractEnvironment,
  type ContractExpr,
  type ContractFunction,
  type ContractKind,
  type ContractProgram,
  type ContractReturnSite,
  type ContractValue,
} from "../../src/contracts/obligations.js";
import type { Span } from "../../src/frontend/token.js";

/** The compiled test runs from dist/tests/contracts, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "contracts");
const PLAN_DIAGNOSTICS = join(ROOT, "docs", "setu-plan", "02-compiler", "diagnostics");

// ---------------------------------------------------------------------------------------------
// Reading a fixture: JSON → ContractProgram
// ---------------------------------------------------------------------------------------------

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function objectAt(value: unknown, where: string): Record<string, unknown> {
  if (!isObject(value)) throw new Error(`${where}: expected an object`);
  return value;
}

function stringAt(value: unknown, where: string): string {
  if (typeof value !== "string") throw new Error(`${where}: expected a string`);
  return value;
}

function numberAt(value: unknown, where: string): number {
  if (typeof value !== "number") throw new Error(`${where}: expected a number`);
  return value;
}

function arrayAt(value: unknown, where: string): readonly unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${where}: expected an array`);
  return value;
}

function valueAt(value: unknown, where: string): ContractValue {
  if (typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return value;
  }
  throw new Error(`${where}: expected a boolean, a number or a string`);
}

const BINARY_OPERATORS: readonly BinaryOperator[] = [
  "and",
  "or",
  "==",
  "!=",
  "<",
  "<=",
  ">",
  ">=",
  "~=",
  "+",
  "-",
  "*",
  "/",
  "%",
];

function exprFromJson(value: unknown, where: string): ContractExpr {
  const obj = objectAt(value, where);
  if ("lit" in obj) return literal(valueAt(obj["lit"], `${where}.lit`));
  if ("var" in obj) return variable(stringAt(obj["var"], `${where}.var`));
  if ("opaque" in obj) return opaque(stringAt(obj["opaque"], `${where}.opaque`));
  if ("un" in obj) {
    const op = stringAt(obj["un"], `${where}.un`);
    if (op !== "not" && op !== "neg") throw new Error(`${where}.un: unknown unary operator ${op}`);
    return unary(op, exprFromJson(obj["operand"], `${where}.operand`));
  }
  if ("op" in obj) {
    const op = stringAt(obj["op"], `${where}.op`);
    const operator = BINARY_OPERATORS.find((candidate) => candidate === op);
    if (operator === undefined) throw new Error(`${where}.op: unknown binary operator ${op}`);
    return binary(
      operator,
      exprFromJson(obj["left"], `${where}.left`),
      exprFromJson(obj["right"], `${where}.right`),
    );
  }
  throw new Error(`${where}: not a contract expression`);
}

function spanFromJson(value: unknown, where: string): Span {
  const array = arrayAt(value, where);
  if (array.length !== 2) throw new Error(`${where}: a span is [start, end]`);
  return { start: numberAt(array[0], `${where}[0]`), end: numberAt(array[1], `${where}[1]`) };
}

function clauseFromJson(kind: ContractKind, value: unknown, where: string): ContractClause {
  const obj = objectAt(value, where);
  const span = obj["span"] === undefined ? undefined : spanFromJson(obj["span"], `${where}.span`);
  return contractClause(
    kind,
    exprFromJson(obj["expr"], `${where}.expr`),
    stringAt(obj["text"], `${where}.text`),
    numberAt(obj["line"], `${where}.line`),
    numberAt(obj["column"], `${where}.column`),
    span,
  );
}

function argumentsFromJson(value: unknown, where: string): readonly ContractArgument[] {
  return arrayAt(value, where).map((entry, index) => {
    const obj = objectAt(entry, `${where}[${index}]`);
    const name = stringAt(obj["name"], `${where}[${index}].name`);
    if (obj["value"] === undefined) return { name };
    return { name, value: valueAt(obj["value"], `${where}[${index}].value`) };
  });
}

function functionFromJson(value: unknown, where: string): ContractFunction {
  const obj = objectAt(value, where);
  return {
    name: stringAt(obj["name"], `${where}.name`),
    params: arrayAt(obj["params"], `${where}.params`).map((param, index) =>
      stringAt(param, `${where}.params[${index}]`),
    ),
    requires: arrayAt(obj["requires"], `${where}.requires`).map((clause, index) =>
      clauseFromJson("requires", clause, `${where}.requires[${index}]`),
    ),
    ensures: arrayAt(obj["ensures"], `${where}.ensures`).map((clause, index) =>
      clauseFromJson("ensures", clause, `${where}.ensures[${index}]`),
    ),
  };
}

function callFromJson(value: unknown, where: string): ContractCallSite {
  const obj = objectAt(value, where);
  const span = obj["span"] === undefined ? undefined : spanFromJson(obj["span"], `${where}.span`);
  const base = {
    callee: stringAt(obj["callee"], `${where}.callee`),
    inFunction: stringAt(obj["inFunction"], `${where}.inFunction`),
    args: argumentsFromJson(obj["args"], `${where}.args`),
    line: numberAt(obj["line"], `${where}.line`),
    column: numberAt(obj["column"], `${where}.column`),
  };
  return span === undefined ? base : { ...base, span };
}

function returnFromJson(value: unknown, where: string): ContractReturnSite {
  const obj = objectAt(value, where);
  const base = {
    function: stringAt(obj["function"], `${where}.function`),
    line: numberAt(obj["line"], `${where}.line`),
    column: numberAt(obj["column"], `${where}.column`),
  };
  const withValue =
    obj["value"] === undefined ? base : { ...base, value: valueAt(obj["value"], `${where}.value`) };
  const withParams =
    obj["params"] === undefined
      ? withValue
      : { ...withValue, params: argumentsFromJson(obj["params"], `${where}.params`) };
  return obj["span"] === undefined
    ? withParams
    : { ...withParams, span: spanFromJson(obj["span"], `${where}.span`) };
}

function programFromJson(value: unknown): ContractProgram {
  const obj = objectAt(value, "program");
  return {
    functions: arrayAt(obj["functions"], "functions").map((entry, index) =>
      functionFromJson(entry, `functions[${index}]`),
    ),
    calls: arrayAt(obj["calls"], "calls").map((entry, index) =>
      callFromJson(entry, `calls[${index}]`),
    ),
    returns: arrayAt(obj["returns"], "returns").map((entry, index) =>
      returnFromJson(entry, `returns[${index}]`),
    ),
  };
}

/** Load one fixture as a program. */
function loadProgram(name: string): ContractProgram {
  const text = readFileSync(join(FIXTURES, name), "utf8");
  return programFromJson(JSON.parse(text) as unknown);
}

/** Every fixture file name, in name order. */
function fixtureNames(): readonly string[] {
  return readdirSync(FIXTURES)
    .filter((name) => name.endsWith(".json"))
    .sort();
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("contracts: proof obligations", () => {
  // A satisfied contract passes: the obligation is recorded and discharged, and nothing is
  // reported.
  const satisfied = checkContracts(loadProgram("01-requires-satisfied.json"));
  assert.deepEqual(satisfied.diagnostics, []);
  assert.equal(satisfied.obligations.length, 1);
  const [discharged] = satisfied.obligations;
  assert.ok(discharged !== undefined);
  assert.equal(discharged.obligation, "precondition");
  assert.equal(discharged.function, "sqrt");
  assert.equal(discharged.discharge.status, "trivial");
  assert.equal(discharged.discharge.reason, "literal-satisfied");
  assert.equal(allObligationsDischarged(satisfied), true);
  assert.deepEqual(satisfied.summary, { total: 1, trivial: 1, needsProof: 0, violated: 0 });

  // A violated requires is reported as an error at the call site.
  const badRequires = checkContracts(loadProgram("fail-requires-violated.json"));
  assert.equal(badRequires.diagnostics.length, 1);
  const [requiresDiagnostic] = badRequires.diagnostics;
  assert.ok(requiresDiagnostic !== undefined);
  assert.equal(requiresDiagnostic.code, "E5021");
  assert.equal(requiresDiagnostic.severity, "error");
  assert.equal(requiresDiagnostic.title, "Contract violated at a call site");
  assert.equal(
    requiresDiagnostic.detail,
    "The requires `x >= 0.0` at the call in `main` is false with x = -1.",
  );
  assert.equal(requiresDiagnostic.span.start, 24);
  assert.equal(requiresDiagnostic.span.end, 32);
  assert.equal(violatedObligations(badRequires).length, 1);
  assert.equal(allObligationsDischarged(badRequires), false);

  // A violated ensures is reported as an error at the return.
  const badEnsures = checkContracts(loadProgram("fail-ensures-violated.json"));
  assert.equal(badEnsures.diagnostics.length, 1);
  const [ensuresDiagnostic] = badEnsures.diagnostics;
  assert.ok(ensuresDiagnostic !== undefined);
  assert.equal(ensuresDiagnostic.code, "E5021");
  assert.equal(ensuresDiagnostic.severity, "error");
  assert.equal(
    ensuresDiagnostic.detail,
    "The ensures `result * result ~= x` at the return in `sqrt` is false with result = 3, x = 4.",
  );
  assert.equal(badEnsures.obligations[0]?.obligation, "postcondition");

  // An obligation the checker cannot discharge is reported as a warning, not dropped.
  const undischarged = checkContracts(loadProgram("warn-requires-undischarged.json"));
  assert.equal(undischarged.diagnostics.length, 1);
  const [warning] = undischarged.diagnostics;
  assert.ok(warning !== undefined);
  assert.equal(warning.code, "W1046");
  assert.equal(warning.severity, "warning");
  assert.equal(warning.title, "Unprovable contract obligation");
  assert.equal(
    warning.detail,
    "The requires `x >= 0.0` at the call in `main` cannot be evaluated: no literal value is known for `x`.",
  );
  assert.equal(undischarged.obligations.length, 1);
  assert.equal(undischarged.obligations[0]?.discharge.status, "needs-proof");
  assert.equal(undischarged.obligations[0]?.discharge.reason, "unknown-binding");
  assert.equal(undischargedObligations(undischarged).length, 1);
  assert.equal(allObligationsDischarged(undischarged), false);

  // The pass never accepts a program it should reject: a violation is never discharged, and an
  // obligation it cannot decide is never turned into a discharge.
  assert.equal(undischarged.summary.trivial, 0);
  assert.equal(undischarged.summary.needsProof, 1);
});

// ---------------------------------------------------------------------------------------------
// 2. The fixture inventory
// ---------------------------------------------------------------------------------------------

interface ExpectedDiagnostic {
  readonly code: ContractDiagnosticCode;
  readonly severity: "error" | "warning";
  readonly detail: string;
}

interface ExpectedFixture {
  readonly diagnostics: readonly ExpectedDiagnostic[];
  readonly summary: ContractSummary;
}

/** Every fixture and what it must report. A fixture not listed here fails the inventory test. */
const EXPECTED: Readonly<Record<string, ExpectedFixture>> = {
  "01-requires-satisfied.json": {
    diagnostics: [],
    summary: { total: 1, trivial: 1, needsProof: 0, violated: 0 },
  },
  "02-ensures-satisfied.json": {
    diagnostics: [],
    summary: { total: 1, trivial: 1, needsProof: 0, violated: 0 },
  },
  "03-no-contract.json": {
    diagnostics: [],
    summary: { total: 0, trivial: 0, needsProof: 0, violated: 0 },
  },
  "04-arithmetic-satisfied.json": {
    diagnostics: [],
    summary: { total: 2, trivial: 2, needsProof: 0, violated: 0 },
  },
  "fail-ensures-violated.json": {
    diagnostics: [
      {
        code: "E5021",
        severity: "error",
        detail:
          "The ensures `result * result ~= x` at the return in `sqrt` is false with result = 3, x = 4.",
      },
    ],
    summary: { total: 1, trivial: 0, needsProof: 0, violated: 1 },
  },
  "fail-requires-violated.json": {
    diagnostics: [
      {
        code: "E5021",
        severity: "error",
        detail: "The requires `x >= 0.0` at the call in `main` is false with x = -1.",
      },
    ],
    summary: { total: 1, trivial: 0, needsProof: 0, violated: 1 },
  },
  "warn-ensures-undischarged.json": {
    diagnostics: [
      {
        code: "W1046",
        severity: "warning",
        detail:
          "The ensures `result * result ~= x` at the return in `sqrt` cannot be evaluated with x = 4: no literal value is known for `result`.",
      },
    ],
    summary: { total: 1, trivial: 0, needsProof: 1, violated: 0 },
  },
  "warn-opaque-clause.json": {
    diagnostics: [
      {
        code: "W1046",
        severity: "warning",
        detail:
          "The requires `is_valid(x)` at the call in `main` contains an expression the checker cannot evaluate with x = 4.",
      },
    ],
    summary: { total: 1, trivial: 0, needsProof: 1, violated: 0 },
  },
  "warn-requires-undischarged.json": {
    diagnostics: [
      {
        code: "W1046",
        severity: "warning",
        detail:
          "The requires `x >= 0.0` at the call in `main` cannot be evaluated: no literal value is known for `x`.",
      },
    ],
    summary: { total: 1, trivial: 0, needsProof: 1, violated: 0 },
  },
  "warn-trivially-true.json": {
    diagnostics: [
      {
        code: "W1029",
        severity: "warning",
        detail: "The requires `true` in `sqrt` is always true.",
      },
    ],
    summary: { total: 2, trivial: 2, needsProof: 0, violated: 0 },
  },
};

test("contracts: the fixture inventory reports what the fixture names promise", () => {
  const names = fixtureNames();
  assert.deepEqual([...names], Object.keys(EXPECTED).sort());
  for (const name of names) {
    const expected = EXPECTED[name];
    assert.ok(expected !== undefined, `${name}: no expectation`);
    const result = checkContracts(loadProgram(name));
    assert.deepEqual(
      result.diagnostics.map((diagnostic) => ({
        code: diagnostic.code,
        severity: diagnostic.severity,
        detail: diagnostic.detail,
      })),
      expected.diagnostics,
      `${name}: diagnostics`,
    );
    assert.deepEqual(result.summary, expected.summary, `${name}: summary`);
    // A `fail-` fixture reports an error and a `warn-` fixture a warning, by name.
    if (name.startsWith("fail-")) {
      assert.ok(result.diagnostics.every((d) => d.severity === "error"), `${name}: an error`);
      assert.ok(result.summary.violated > 0, `${name}: a violated obligation`);
    } else if (name.startsWith("warn-")) {
      assert.ok(result.diagnostics.every((d) => d.severity === "warning"), `${name}: a warning`);
      assert.equal(result.summary.violated, 0, `${name}: no violation`);
    } else {
      assert.deepEqual(result.diagnostics, [], `${name}: clean`);
    }
  }
});

test("contracts: a clause that is always true is reported once, whatever the call sites do", () => {
  // warn-trivially-true.json calls sqrt twice with different literals; W1029 is a property of the
  // clause, not of the call, so it is reported once.
  const result = checkContracts(loadProgram("warn-trivially-true.json"));
  const w1029 = result.diagnostics.filter((diagnostic) => diagnostic.code === "W1029");
  assert.equal(w1029.length, 1);
  // Both obligations are still recorded and discharged as tautologies.
  assert.equal(result.obligations.length, 2);
  assert.deepEqual(
    result.obligations.map((obligation) => obligation.discharge.reason),
    ["clause-tautology", "clause-tautology"],
  );
});

// ---------------------------------------------------------------------------------------------
// 3. The diagnostic records
// ---------------------------------------------------------------------------------------------

/** The `## Compiler record` JSON block of a plan diagnostic page. */
function planRecord(code: string): Readonly<Record<string, string>> {
  const page = readFileSync(join(PLAN_DIAGNOSTICS, `${code}.md`), "utf8");
  const block = /## Compiler record\s*```json\s*([\s\S]*?)```/.exec(page);
  assert.ok(block !== null, `${code}.md has no Compiler record block`);
  const json = block[1] ?? "";
  return JSON.parse(json) as Readonly<Record<string, string>>;
}

test("contracts: W1029 is the plan's record verbatim", () => {
  const record = DIAGNOSTIC_RECORDS.W1029;
  const plan = planRecord("W1029");
  assert.equal(record.code, plan["code"]);
  assert.equal(record.severity, plan["severity"]);
  assert.equal(record.title, plan["title"]);
  assert.equal(record.cause, plan["cause"]);
  assert.equal(record.fix, plan["fix"]);
  assert.equal(record.title, "Contract is trivially true");
});

test("contracts: the code table is complete and its provisional codes are named", () => {
  assert.deepEqual([...CONTRACT_CODES].sort(), Object.keys(DIAGNOSTIC_RECORDS).sort());
  for (const code of CONTRACT_CODES) {
    assert.equal(DIAGNOSTIC_RECORDS[code].code, code, `${code}: the key is the code`);
  }
  // Every code is either the plan's or provisional, never both and never neither.
  const plan = new Set<string>(PLAN_SOURCED_CODES);
  const provisional = new Set<string>(PROVISIONAL_CODES);
  for (const code of CONTRACT_CODES) {
    assert.ok(plan.has(code) !== provisional.has(code), `${code}: plan-sourced or provisional`);
  }
  assert.deepEqual([...plan], ["W1029"]);
  // The plan carries a record for each code it pins.
  for (const code of PLAN_SOURCED_CODES) {
    const record = planRecord(code);
    assert.equal(record["title"], DIAGNOSTIC_RECORDS[code].title);
  }
});

test("contracts: every record follows the diagnostic wording rules", () => {
  const VAGUE_OPENERS = ["This", "That", "It", "These", "Those"];
  const BANNED = ["should", "will", "must"];
  const DETERMINERS = ["a", "an", "the", "this", "that", "these", "those", "it", "there"];
  for (const code of CONTRACT_CODES) {
    const record = DIAGNOSTIC_RECORDS[code];
    const where = `record ${code}`;
    // DS-02: the code is E or W and four digits.
    assert.match(record.code, /^[EW]\d{4}$/, `${where}: code shape`);
    // DS-03: the severity matches the code prefix.
    assert.equal(record.severity, record.code.startsWith("E") ? "error" : "warning", `${where}: severity`);
    // DS-04/DS-05: a title is one line, at most 60 characters, no trailing period, capital first.
    assert.ok(record.title.length > 0 && record.title.length <= 60, `${where}: title length`);
    assert.ok(!record.title.endsWith("."), `${where}: title has no trailing period`);
    assert.equal(record.title, record.title.trim(), `${where}: title has no edge space`);
    assert.match(record.title, /^[A-Z0-9]/, `${where}: title starts with a capital or a digit`);
    // DS-06: a cause starts with a capital and ends with a period, at most 160 characters.
    assert.ok(record.cause.length > 0 && record.cause.length <= 160, `${where}: cause length`);
    assert.match(record.cause, /^[A-Z]/, `${where}: cause starts with a capital`);
    assert.ok(record.cause.endsWith("."), `${where}: cause ends with a period`);
    // DS-07: the cause names what was seen, in the present tense, with no vague opener.
    const firstWord = record.cause.split(/\s+/)[0] ?? "";
    assert.ok(!VAGUE_OPENERS.includes(firstWord), `${where}: cause opens with a vague word`);
    for (const banned of BANNED) {
      assert.ok(!record.cause.includes(banned), `${where}: cause says '${banned}'`);
      assert.ok(!record.fix.includes(banned), `${where}: fix says '${banned}'`);
    }
    // DS-08/DS-09: a fix is an imperative sentence, at most 160 characters.
    assert.ok(record.fix.length > 0 && record.fix.length <= 160, `${where}: fix length`);
    assert.match(record.fix, /^[A-Z]/, `${where}: fix starts with a capital`);
    assert.ok(record.fix.endsWith("."), `${where}: fix ends with a period`);
    const fixFirst = (record.fix.split(/\s+/)[0] ?? "").toLowerCase();
    assert.ok(!DETERMINERS.includes(fixFirst), `${where}: fix opens with a determiner or pronoun`);
    // DS-10: plain text only.
    for (const text of [record.title, record.cause, record.fix]) {
      assert.ok(!/[*_`[\]<>!]/.test(text), `${where}: plain text only`);
      assert.ok(!text.includes("\t"), `${where}: no tab`);
    }
  }
});

test("contracts: every diagnostic the pass emits carries the record of its code", () => {
  for (const name of fixtureNames()) {
    const result = checkContracts(loadProgram(name));
    for (const diagnostic of result.diagnostics) {
      const record = DIAGNOSTIC_RECORDS[diagnostic.code];
      assert.equal(diagnostic.severity, record.severity, `${name}: severity`);
      assert.equal(diagnostic.title, record.title, `${name}: title`);
      assert.equal(diagnostic.cause, record.cause, `${name}: cause`);
      assert.equal(diagnostic.fix, record.fix, `${name}: fix`);
      assert.ok(diagnostic.detail.length > 0, `${name}: a detail`);
      assert.ok(diagnostic.detail.endsWith("."), `${name}: the detail is a sentence`);
      assert.ok(diagnostic.span.start <= diagnostic.span.end, `${name}: a well-formed span`);
    }
  }
});

test("contracts: contractDiagnostic copies the record and keeps the detail", () => {
  const diagnostic: ContractDiagnostic = contractDiagnostic("E5021", { start: 1, end: 5 }, "A detail.");
  assert.equal(diagnostic.code, "E5021");
  assert.equal(diagnostic.severity, "error");
  assert.equal(diagnostic.title, DIAGNOSTIC_RECORDS.E5021.title);
  assert.equal(diagnostic.detail, "A detail.");
  assert.deepEqual(diagnostic.span, { start: 1, end: 5 });
});

// ---------------------------------------------------------------------------------------------
// 4. The contract model
// ---------------------------------------------------------------------------------------------

test("contracts: an expression evaluates to a value or to the reason there is none", () => {
  assert.deepEqual(evaluateContractExpr(literal(4), {}), { kind: "value", value: 4 });
  assert.deepEqual(evaluateContractExpr(variable("x"), { x: 2 }), { kind: "value", value: 2 });
  assert.deepEqual(evaluateContractExpr(variable("x"), {}), {
    kind: "unknown",
    reason: "unknown-binding",
  });
  assert.deepEqual(evaluateContractExpr(opaque("is_valid(x)"), { x: 2 }), {
    kind: "unknown",
    reason: "opaque-expression",
  });

  // Arithmetic, comparisons and the unary operators.
  assert.deepEqual(
    evaluateContractExpr(binary(">=", variable("x"), literal(0)), { x: 4 }),
    { kind: "value", value: true },
  );
  assert.deepEqual(
    evaluateContractExpr(binary("+", binary("*", variable("x"), literal(2)), literal(1)), { x: 3 }),
    { kind: "value", value: 7 },
  );
  assert.deepEqual(evaluateContractExpr(unary("not", binary("<", variable("x"), literal(0))), { x: 3 }), {
    kind: "value",
    value: true,
  });
  assert.deepEqual(evaluateContractExpr(unary("neg", literal(3)), {}), { kind: "value", value: -3 });
  assert.deepEqual(evaluateContractExpr(binary("==", literal("a"), literal("a")), {}), {
    kind: "value",
    value: true,
  });

  // An operator on the wrong type is unknown, never a guess.
  assert.deepEqual(evaluateContractExpr(binary("<", literal("a"), literal(1)), {}), {
    kind: "unknown",
    reason: "type-mismatch",
  });
  assert.deepEqual(evaluateContractExpr(unary("not", literal(1)), {}), {
    kind: "unknown",
    reason: "type-mismatch",
  });
  // A division by zero has no result.
  assert.deepEqual(evaluateContractExpr(binary("/", literal(1), literal(0)), {}), {
    kind: "unknown",
    reason: "undefined-operation",
  });
});

test("contracts: and and or decide a clause when one side is known", () => {
  const unknown = binary(">", variable("x"), literal(0));
  // Kleene logic: a false left side decides `and`, a true left side decides `or`.
  assert.deepEqual(evaluateContractExpr(binary("and", literal(false), unknown), {}), {
    kind: "value",
    value: false,
  });
  assert.deepEqual(evaluateContractExpr(binary("or", literal(true), unknown), {}), {
    kind: "value",
    value: true,
  });
  // Otherwise the unknown side decides.
  assert.deepEqual(evaluateContractExpr(binary("and", literal(true), unknown), {}), {
    kind: "unknown",
    reason: "unknown-binding",
  });
  assert.deepEqual(evaluateContractExpr(binary("or", literal(false), unknown), {}), {
    kind: "unknown",
    reason: "unknown-binding",
  });
  assert.deepEqual(evaluateContractExpr(binary("and", unknown, literal(false)), {}), {
    kind: "value",
    value: false,
  });
  assert.deepEqual(evaluateContractExpr(binary("and", literal(true), literal(true)), {}), {
    kind: "value",
    value: true,
  });
  // A non-boolean operand is a type mismatch, not a truthiness guess.
  assert.deepEqual(evaluateContractExpr(binary("and", literal(1), literal(true)), {}), {
    kind: "unknown",
    reason: "type-mismatch",
  });
});

test("contracts: ~= compares two numbers within the checker's tolerance", () => {
  const approx = (a: number, b: number): ContractExpr => binary("~=", literal(a), literal(b));
  assert.equal(APPROXIMATE_TOLERANCE, 1e-9);
  assert.deepEqual(evaluateContractExpr(approx(4, 4), {}), { kind: "value", value: true });
  assert.deepEqual(evaluateContractExpr(approx(0.1 + 0.2, 0.3), {}), { kind: "value", value: true });
  assert.deepEqual(evaluateContractExpr(approx(1, 1.001), {}), { kind: "value", value: false });
  // Only numbers: ~= on anything else is a type mismatch.
  assert.deepEqual(evaluateContractExpr(binary("~=", literal("a"), literal("a")), {}), {
    kind: "unknown",
    reason: "type-mismatch",
  });
});

test("contracts: a clause that is always true is the W1029 condition", () => {
  assert.equal(isAlwaysTrue(literal(true)), true);
  assert.equal(isAlwaysTrue(binary(">", literal(5), literal(3))), true);
  // Decided by one side even though the other names a parameter.
  assert.equal(isAlwaysTrue(binary("or", binary(">=", variable("x"), literal(0)), literal(true))), true);
  assert.equal(isAlwaysTrue(binary("and", literal(false), binary(">=", variable("x"), literal(0)))), false);
  // A clause about a parameter is not always true, and not always false either.
  const requires = binary(">=", variable("x"), literal(0));
  assert.equal(isAlwaysTrue(requires), false);
  assert.equal(isAlwaysFalse(requires), false);
  assert.equal(isAlwaysFalse(literal(false)), true);
  assert.equal(isAlwaysFalse(binary("<", literal(1), literal(0))), true);
});

test("contracts: a site binds only the literals it is given", () => {
  const fn: ContractFunction = { name: "sqrt", params: ["x"], requires: [], ensures: [] };
  assert.deepEqual(callEnvironment(fn, [{ name: "x", value: 4 }]), { x: 4 });
  // An argument with no value binds nothing.
  assert.deepEqual(callEnvironment(fn, [{ name: "x" }]), {});
  // An argument naming no parameter binds nothing.
  assert.deepEqual(callEnvironment(fn, [{ name: "y", value: 4 }]), {});
  // A parameter left out binds nothing.
  assert.deepEqual(callEnvironment(fn, []), {});

  // A return binds `result` to the returned literal and the parameters the site knows.
  assert.deepEqual(returnEnvironment(2, { x: 4 }), { result: 2, x: 4 });
  assert.deepEqual(returnEnvironment(undefined, { x: 4 }), { x: 4 });
  assert.deepEqual(returnEnvironment(2), { result: 2 });
});

test("contracts: the names a clause mentions are the names it may bind", () => {
  const requires = binary(">=", variable("x"), literal(0));
  assert.deepEqual(namesIn(requires), ["x"]);
  assert.deepEqual(namesIn(binary("~=", binary("*", variable("result"), variable("result")), variable("x"))), [
    "result",
    "x",
  ]);
  assert.deepEqual(namesIn(opaque("is_valid(x)")), []);
  assert.deepEqual(namesIn(literal(true)), []);
  assert.equal(firstUnboundName(requires, {}), "x");
  assert.equal(firstUnboundName(requires, { x: 4 }), undefined);
  // A parameter is in scope in both clauses; `result` only in an `ensures`.
  assert.deepEqual(clauseNames("requires", ["x"]), ["x"]);
  assert.deepEqual(clauseNames("ensures", ["x"]), ["x", RESULT_NAME]);
});

test("contracts: a clause is discharged as trivial, violated or needing a proof", () => {
  const clause = contractClause(
    "requires",
    binary(">=", variable("x"), literal(0)),
    "x >= 0.0",
    2,
    3,
    { start: 24, end: 32 },
  );
  const site = obligationSite("call", "main", 8, 11, { start: 110, end: 119 });

  const satisfied = dischargeClause(clause, { x: 4 }, site);
  assert.equal(satisfied.status, "trivial");
  assert.equal(satisfied.reason, "literal-satisfied");
  assert.equal(satisfied.detail, "The requires `x >= 0.0` at the call in `main` holds with x = 4.");

  const violated = dischargeClause(clause, { x: -1 }, site);
  assert.equal(violated.status, "violated");
  assert.equal(violated.reason, "literal-violated");
  assert.equal(violated.detail, "The requires `x >= 0.0` at the call in `main` is false with x = -1.");

  const unknown = dischargeClause(clause, {}, site);
  assert.equal(unknown.status, "needs-proof");
  assert.equal(unknown.reason, "unknown-binding");
  assert.equal(
    unknown.detail,
    "The requires `x >= 0.0` at the call in `main` cannot be evaluated: no literal value is known for `x`.",
  );

  // A tautology is discharged before the environment is consulted: it holds for any value.
  const tautology = contractClause("requires", literal(true), "true", 2, 3, { start: 24, end: 28 });
  const dischargedTautology = dischargeClause(tautology, { x: -1 }, site);
  assert.equal(dischargedTautology.status, "trivial");
  assert.equal(dischargedTautology.reason, "clause-tautology");
  assert.equal(dischargedTautology.detail, "The requires `true` at the call in `main` is always true.");

  // A clause that is not a boolean is not a discharge.
  const notBoolean = contractClause("requires", literal(3), "3", 2, 3);
  const nonBoolean = dischargeClause(notBoolean, {}, site);
  assert.equal(nonBoolean.status, "needs-proof");
  assert.equal(nonBoolean.reason, "not-boolean");

  // An opaque clause needs a proof.
  const opaqueClause = contractClause("requires", opaque("is_valid(x)"), "is_valid(x)", 2, 3);
  const opaqueDischarge = dischargeClause(opaqueClause, { x: 4 }, site);
  assert.equal(opaqueDischarge.status, "needs-proof");
  assert.equal(opaqueDischarge.reason, "opaque-expression");
});

test("contracts: an obligation's id and order are stable", () => {
  const site = obligationSite("call", "main", 8, 11);
  assert.equal(obligationId("precondition", 0, site), "call:main:8:11#precondition[0]");
  assert.equal(
    obligationId("postcondition", 2, obligationSite("return", "sqrt", 4, 3)),
    "return:sqrt:4:3#postcondition[2]",
  );

  // Ordering: by site line, then column, then site kind, then names, then clause index.
  const program: ContractProgram = {
    functions: [
      {
        name: "f",
        params: ["x"],
        requires: [
          contractClause("requires", binary(">=", variable("x"), literal(0)), "x >= 0", 1, 1),
          contractClause("requires", binary(">", variable("x"), literal(0)), "x > 0", 2, 1),
        ],
        ensures: [],
      },
    ],
    calls: [
      { callee: "f", inFunction: "main", args: [{ name: "x", value: 1 }], line: 9, column: 3 },
      { callee: "f", inFunction: "main", args: [{ name: "x", value: 1 }], line: 7, column: 3 },
    ],
    returns: [],
  };
  const result = checkContracts(program);
  assert.deepEqual(
    result.obligations.map((obligation) => obligation.id),
    ["call:main:7:3#precondition[0]", "call:main:7:3#precondition[1]", "call:main:9:3#precondition[0]", "call:main:9:3#precondition[1]"],
  );
  assert.deepEqual([...result.obligations].sort(compareObligations), [...result.obligations]);
});

test("contracts: the environment and the values are described in name order", () => {
  assert.equal(describeEnvironment({ x: 4, y: -1 }), "x = 4, y = -1");
  assert.equal(describeEnvironment({}), "");
  assert.equal(describeEnvironment({ result: 2, x: 4 }), "result = 2, x = 4");
  assert.equal(formatValue(4), "4");
  assert.equal(formatValue(true), "true");
  assert.equal(formatValue("a"), '"a"');
});

// ---------------------------------------------------------------------------------------------
// 5. Ordering, determinism and purity
// ---------------------------------------------------------------------------------------------

/** Freeze a program (and everything in it) so a mutation throws in strict mode. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const entry of Object.values(value as Record<string, unknown>)) deepFreeze(entry);
    Object.freeze(value);
  }
  return value;
}

test("contracts: the check is a pure function of its input", () => {
  for (const name of fixtureNames()) {
    const program = deepFreeze(loadProgram(name));
    const before = JSON.stringify(program);
    const first: ContractCheckResult = checkContracts(program);
    const second: ContractCheckResult = checkContracts(program);
    // The same input gives the same result, and the input is not modified.
    assert.deepEqual(second, first, `${name}: two runs agree`);
    assert.equal(JSON.stringify(program), before, `${name}: the program is not modified`);
    // The lists are already in the order the comparators define.
    assert.deepEqual([...first.obligations].sort(compareObligations), [...first.obligations], name);
    assert.deepEqual(
      [...first.diagnostics].sort(compareContractDiagnostics),
      [...first.diagnostics],
      name,
    );
  }
});

test("contracts: the order of the input does not change the report", () => {
  const program = loadProgram("warn-trivially-true.json");
  const reversed: ContractProgram = {
    functions: [...program.functions].reverse(),
    calls: [...program.calls].reverse(),
    returns: [...program.returns].reverse(),
  };
  assert.deepEqual(checkContracts(reversed), checkContracts(program));
});

test("contracts: the first definition of a function name wins", () => {
  const first = contractClause("requires", binary(">=", variable("x"), literal(0)), "x >= 0", 1, 1);
  const second = contractClause("requires", literal(true), "true", 2, 1);
  const program: ContractProgram = {
    functions: [
      { name: "f", params: ["x"], requires: [first], ensures: [] },
      { name: "f", params: ["x"], requires: [second], ensures: [] },
    ],
    calls: [{ callee: "f", inFunction: "main", args: [{ name: "x", value: -1 }], line: 5, column: 1 }],
    returns: [],
  };
  const result = checkContracts(program);
  assert.equal(result.obligations.length, 1);
  assert.equal(result.obligations[0]?.discharge.status, "violated");
  assert.deepEqual(
    result.diagnostics.map((diagnostic) => diagnostic.code),
    ["E5021"],
  );
});

test("contracts: a clause with no span is reported at the site's span", () => {
  const clause = contractClause("requires", literal(true), "true", 1, 1);
  const program: ContractProgram = {
    functions: [{ name: "f", params: [], requires: [clause], ensures: [] }],
    calls: [
      { callee: "f", inFunction: "main", args: [], line: 5, column: 1, span: { start: 40, end: 43 } },
    ],
    returns: [],
  };
  const result = checkContracts(program);
  // The W1029 about the clause has no span to point at, so it carries the empty span.
  const w1029 = result.diagnostics.find((diagnostic) => diagnostic.code === "W1029");
  assert.ok(w1029 !== undefined);
  assert.deepEqual(w1029.span, { start: 0, end: 0 });
  // The obligation itself was discharged, so no other diagnostic is reported.
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.summary.trivial, 1);
});
