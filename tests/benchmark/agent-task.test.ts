/** WP-085 acceptance test — the 40-turn agent task benchmark.
 *
 * Plan: OVR-009 / token-economy.md ("**What the benchmark looks like.** A 40-turn task: add a
 * field to a type, update three services, add a test. ... The baseline writes JavaScript, Python
 * and Java by hand and reads files with a naive loop. The Setu run compiles once and reads
 * summaries. Both runs are scored by a grader that checks the same acceptance tests"),
 * SUCCESS-METRICS ("Token saving on a 40-turn task: 55% fewer tokens than writing 3 targets by
 * hand — token counter on the benchmark task set"), roadmap phase 4 ("A 40-turn agent task
 * completes with the runtime"), AGT-0074 / benchmark-agent ("Designs the 40-turn benchmark task
 * and its grader"). Work package: WP-085. WP-042 (`taskset.ts`, `run.ts`) owns the one-shot token
 * task set and the counter; WP-043 (`report.ts`) owns its report; this package owns the agent
 * task: the 40 turns, the scripted agent, the grader of the final state and its report.
 *
 * The fixtures live in tests/fixtures/benchmark-agent-task/:
 *   - `types/invoice.setu`, `types/status.setu`, `services/{tax,discount,render}.setu`,
 *     `tests/invoice.test.setu` — the workspace the run starts from;
 *   - `expected/<the five changed files>` — the same files after the 40 turns.
 *
 * Sections of the acceptance test:
 *   1. "benchmark: 40-turn agent task" — the acceptance test itself: the scripted run completes
 *      40 turns, the grader passes on the correct script and fails on a wrong one, and the report
 *      is deterministic;
 *   2. the task and the script: the fixture workspace, the expected files, the 40 turns, and what
 *      `validateAgentTask` / `validateAgentScript` refuse;
 *   3. the checks: each named check on the workspace before and after the change, and the unknown
 *      check name;
 *   4. the runner: a patch whose text is missing or ambiguous, a read of a missing file, a check
 *      that fails and is repaired, a throwing agent, an answer for the wrong turn;
 *   5. the grader: the expected files, the file the task must not touch, the required checks, and
 *      the honest pass of a check that failed once and was repaired;
 *   6. the report: the totals, the baseline comparison, the text and JSON renderings;
 *   7. determinism: the same task and the same agents give the same bytes on every run, and the
 *      report carries no timestamp and no absolute path;
 *   8. the baseline agent: the same 40 turns, the same workspace, the same grade, more tokens.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  AGENT_BASELINE_AGENT_NAME,
  AGENT_SETU_AGENT_NAME,
  AGENT_TASK_CHANGED_FILES,
  AGENT_TASK_CHECK_NAMES,
  AGENT_TASK_CHECKS,
  AGENT_TASK_FILES,
  AGENT_TASK_FIXTURE_DIRECTORY,
  AGENT_TASK_ID,
  AGENT_TASK_PROMPT,
  AGENT_TASK_REPORT_KIND,
  AGENT_TASK_REQUIRED_CHECKS,
  AGENT_TASK_TURNS,
  AGENT_TASK_VERSION,
  agentCheckNames,
  agentTaskScript,
  buildAgentTaskReport,
  createAgentTask,
  createBaselineAgent,
  createSetuAgent,
  formatAgentGrade,
  formatAgentTokens,
  formatAgentTurn,
  gradeAgentRun,
  loadAgentTask,
  renderAgentTaskReport,
  renderAgentTaskReportJson,
  runAgentCheck,
  runAgentTask,
  scriptedAgent,
  validateAgentScript,
  validateAgentTask,
  type AgentTask,
  type AgentTaskGrade,
  type AgentTaskReport,
  type AgentTaskRun,
  type AgentTurn,
  type AgentTurnRecord,
  type ScriptedAgent,
} from "../../process/benchmark/agent-task.js";
import { estimateTokens } from "../../process/benchmark/taskset.js";

/** The compiled test runs from dist/tests/benchmark, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "benchmark-agent-task");

/** The task the fixtures hold, loaded once. */
const TASK: AgentTask = loadAgentTask(FIXTURES);

/** The correct run of the task, its grade, and the naive baseline run and its grade. */
const SETU_RUN: AgentTaskRun = runAgentTask(TASK, createSetuAgent(), AGENT_SETU_AGENT_NAME);
const SETU_GRADE: AgentTaskGrade = gradeAgentRun(TASK, SETU_RUN);
const BASELINE_RUN: AgentTaskRun = runAgentTask(
  TASK,
  createBaselineAgent(),
  AGENT_BASELINE_AGENT_NAME,
);
const BASELINE_GRADE: AgentTaskGrade = gradeAgentRun(TASK, BASELINE_RUN);

/** The report of the correct run against the baseline. */
const REPORT: AgentTaskReport = buildAgentTaskReport(TASK, SETU_RUN, SETU_GRADE, {
  run: BASELINE_RUN,
  grade: BASELINE_GRADE,
});

/** A script with one turn replaced by another. */
function withTurn(script: readonly AgentTurn[], turn: number, replacement: AgentTurn): AgentTurn[] {
  return script.map((entry) => (entry.turn === turn ? replacement : entry));
}

/** The turn of a script with this number. */
function turnOf(script: readonly AgentTurn[], turn: number): AgentTurn {
  const found = script.find((entry) => entry.turn === turn);
  assert.ok(found !== undefined, `the script has a turn ${turn}`);
  return found;
}

/** The last record of a run's turn log with this number. */
function recordOf(run: AgentTaskRun, turn: number): AgentTurnRecord {
  const found = run.turnLog.find((record) => record.turn === turn);
  assert.ok(found !== undefined, `the run has a record for turn ${turn}`);
  return found;
}

/** Play a script and grade it, as the benchmark's own run does. */
function playAndGrade(script: readonly AgentTurn[]): { run: AgentTaskRun; grade: AgentTaskGrade } {
  const run = runAgentTask(TASK, scriptedAgent(script), "scripted");
  return { run, grade: gradeAgentRun(TASK, run) };
}

// ---------------------------------------------------------------------------------------------

test("benchmark: 40-turn agent task", () => {
  // The task and its script are well formed.
  assert.deepEqual(validateAgentTask(TASK), []);
  assert.deepEqual(validateAgentScript(agentTaskScript()), []);
  assert.equal(TASK.id, AGENT_TASK_ID);
  assert.equal(TASK.turns, AGENT_TASK_TURNS);
  assert.equal(AGENT_TASK_TURNS, 40);

  // The scripted run completes 40 turns, one after another, 1..40.
  assert.equal(SETU_RUN.turns, 40);
  assert.equal(SETU_RUN.turnLog.length, 40);
  assert.deepEqual(
    SETU_RUN.turnLog.map((record) => record.turn),
    Array.from({ length: 40 }, (_, index) => index + 1),
  );

  // Every turn is one of the four things an agent does, and the run used all four.
  const kinds = new Set(SETU_RUN.turnLog.map((record) => record.kind));
  for (const kind of ["read", "edit", "check", "ask"]) assert.ok(kinds.has(kind as never), kind);
  assert.equal(SETU_RUN.reads, 16);
  assert.equal(SETU_RUN.asks, 3);
  assert.equal(SETU_RUN.editsApplied, 8);
  assert.equal(SETU_RUN.editsFailed, 0);

  // Exactly one turn failed on the way: the test at turn 30 calls withCurrency before the agent
  // has written it, and turn 34 passes. The run says so rather than hiding it.
  const failedTurns = SETU_RUN.turnLog.filter((record) => !record.ok).map((record) => record.turn);
  assert.deepEqual(failedTurns, [30]);
  assert.match(recordOf(SETU_RUN, 30).detail, /withCurrency/u);
  assert.equal(recordOf(SETU_RUN, 34).ok, true);

  // The grader passes on the correct script: the files are as expected and the checks pass.
  assert.equal(SETU_GRADE.passed, true, SETU_GRADE.failures.join("; "));
  assert.deepEqual(SETU_GRADE.failures, []);
  for (const path of AGENT_TASK_CHANGED_FILES) {
    assert.equal(SETU_RUN.files[path], TASK.expected[path], path);
    assert.equal(
      SETU_RUN.files[path],
      readFileSync(join(FIXTURES, "expected", path), "utf8"),
      path,
    );
  }
  // ... and the file the task does not change came out unchanged.
  assert.equal(SETU_RUN.files["types/status.setu"], TASK.files["types/status.setu"]);

  // The grader fails on a wrong script: one that never updates the tax service.
  const skipped = agentTaskScript().map((entry) =>
    entry.turn === 16
      ? ({ turn: 16, kind: "read", note: "skipped the tax service", paths: ["services/tax.setu"] } as AgentTurn)
      : entry,
  );
  const wrong = playAndGrade(skipped);
  assert.equal(wrong.run.turns, 40);
  assert.equal(wrong.grade.passed, false);
  assert.ok(
    wrong.grade.failures.some((failure) => failure.startsWith("services/tax.setu differs")),
    wrong.grade.failures.join("; "),
  );

  // ... and on one that leaves a service formatting the literal "INR".
  const literal = withTurn(agentTaskScript(), 22, {
    turn: 22,
    kind: "edit",
    note: "carry the field through the render service, badly",
    path: "services/render.setu",
    find: '  text = text.concat(" INR (", status.statusLabel(state), ")")',
    replace: '  text = text.concat(" INR ", record.currency, " (", status.statusLabel(state), ")")',
  });
  const literalRun = playAndGrade(literal);
  assert.equal(literalRun.grade.passed, false);
  assert.ok(
    literalRun.grade.failures.some((failure) => failure.startsWith("services/render.setu differs")),
    literalRun.grade.failures.join("; "),
  );

  // The baseline plays the same 40 turns, leaves the same workspace, and is graded the same.
  assert.equal(BASELINE_RUN.turns, 40);
  assert.equal(BASELINE_GRADE.passed, true, BASELINE_GRADE.failures.join("; "));
  assert.deepEqual(BASELINE_RUN.files, SETU_RUN.files);

  // The report: 40 turns, the tokens estimated, the checks counted, the grade, and the saving
  // against the baseline — the same numbers on every run.
  assert.equal(REPORT.kind, AGENT_TASK_REPORT_KIND);
  assert.equal(REPORT.version, AGENT_TASK_VERSION);
  assert.equal(REPORT.turns, 40);
  assert.equal(REPORT.expectedTurns, 40);
  assert.deepEqual(REPORT.tokens, { total: 3719, read: 3093, edit: 392, check: 135, ask: 99 });
  assert.deepEqual(REPORT.checks, { total: 13, passed: 12, failed: 1 });
  assert.equal(REPORT.grade.passed, true);
  assert.ok(REPORT.baseline !== null);
  assert.equal(REPORT.baseline.tokens.total, 17382);
  assert.equal(REPORT.baseline.savedTokens, 13663);
  assert.equal(REPORT.baseline.savedPercent, 78.6);
  assert.equal(REPORT.baseline.grade.passed, true);

  const json = renderAgentTaskReportJson(REPORT);
  const text = renderAgentTaskReport(REPORT);
  const again = buildAgentTaskReport(
    TASK,
    runAgentTask(TASK, createSetuAgent(), AGENT_SETU_AGENT_NAME),
    gradeAgentRun(TASK, runAgentTask(TASK, createSetuAgent(), AGENT_SETU_AGENT_NAME)),
    {
      run: runAgentTask(TASK, createBaselineAgent(), AGENT_BASELINE_AGENT_NAME),
      grade: gradeAgentRun(TASK, runAgentTask(TASK, createBaselineAgent(), AGENT_BASELINE_AGENT_NAME)),
    },
  );
  assert.equal(renderAgentTaskReportJson(again), json);
  assert.equal(renderAgentTaskReport(again), text);
  assert.equal(JSON.parse(json).kind, AGENT_TASK_REPORT_KIND);
});

// ---------------------------------------------------------------------------------------------

test("agent task: the fixture workspace, the expected files and the prompt", () => {
  assert.deepEqual(Object.keys(TASK.files), [...AGENT_TASK_FILES].sort());
  assert.equal(AGENT_TASK_FILES.length, 6);
  assert.equal(AGENT_TASK_CHANGED_FILES.length, 5);
  assert.deepEqual(Object.keys(TASK.expected), [...AGENT_TASK_CHANGED_FILES].sort());
  for (const path of AGENT_TASK_FILES) {
    assert.ok((TASK.files[path] ?? "").length > 0, path);
  }
  // The task is OVR-009's 40-turn task: a field, three services and a test.
  assert.match(AGENT_TASK_PROMPT, /currency field/u);
  assert.match(AGENT_TASK_PROMPT, /three services/u);
  assert.match(AGENT_TASK_PROMPT, /add a test/u);
  // The prompt names the file the task must not change.
  assert.match(AGENT_TASK_PROMPT, /types\/status\.setu/u);

  // The task can be built in memory from the same texts and validates the same way.
  const inMemory = createAgentTask(TASK.files, TASK.expected);
  assert.deepEqual(validateAgentTask(inMemory), []);
  assert.deepEqual(
    runAgentTask(inMemory, createSetuAgent()).files,
    runAgentTask(TASK, createSetuAgent()).files,
  );

  // What the validator refuses.
  const noExpected = createAgentTask(TASK.files, {});
  assert.ok(validateAgentTask(noExpected).some((issue) => issue.includes("no expected files")));
  const sameAsStart = createAgentTask(TASK.files, { "types/status.setu": TASK.files["types/status.setu"] ?? "" });
  assert.ok(
    validateAgentTask(sameAsStart).some((issue) => issue.includes("the same as the one the task starts with")),
  );
  const missingFile = createAgentTask(TASK.files, { "types/nowhere.setu": "module nowhere\n" });
  assert.ok(validateAgentTask(missingFile).some((issue) => issue.includes("not in the workspace")));
  const shortTask: AgentTask = { ...TASK, turns: 12 };
  assert.ok(validateAgentTask(shortTask).some((issue) => issue.includes("turns")));
  const unknownCheck: AgentTask = { ...TASK, requiredChecks: ["does-not-exist"] };
  assert.ok(validateAgentTask(unknownCheck).some((issue) => issue.includes("does-not-exist")));
});

test("agent task: the 40 turns of the script", () => {
  const script = agentTaskScript();
  assert.equal(script.length, 40);
  assert.deepEqual(
    script.map((entry) => entry.turn),
    Array.from({ length: 40 }, (_, index) => index + 1),
  );
  const count = (kind: string): number => script.filter((entry) => entry.kind === kind).length;
  assert.equal(count("read"), 16);
  assert.equal(count("edit"), 8);
  assert.equal(count("check"), 13);
  assert.equal(count("ask"), 3);
  assert.equal(count("read") + count("edit") + count("check") + count("ask"), 40);

  // The script is a fresh array each time: a caller cannot mutate the benchmark's own turns.
  const again = agentTaskScript();
  assert.notEqual(again, script);
  assert.deepEqual(again, script);

  // Every edit names a file of the workspace and a span that is really in it.
  for (const entry of script) {
    if (entry.kind !== "edit") continue;
    assert.ok(AGENT_TASK_FILES.includes(entry.path), entry.path);
    assert.ok(entry.find !== entry.replace, `turn ${entry.turn}`);
  }
  // Every check names a check the benchmark has.
  for (const entry of script) {
    if (entry.kind !== "check") continue;
    assert.ok(AGENT_TASK_CHECK_NAMES.includes(entry.check), entry.check);
  }
  // Every ask carries the question and the scripted answer.
  for (const entry of script) {
    if (entry.kind !== "ask") continue;
    assert.ok(entry.question.length > 0 && entry.answer.length > 0, `turn ${entry.turn}`);
  }

  // What the validator refuses.
  assert.ok(validateAgentScript(script.slice(0, 39)).some((issue) => issue.includes("39 turns")));
  assert.ok(validateAgentScript(script.slice(0, 39)).some((issue) => issue.includes("turn 40")));
  const doubled = [...script.slice(0, 39), turnOf(script, 1)];
  assert.ok(validateAgentScript(doubled).some((issue) => issue.includes("used twice")));
  const outOfRange = withTurn(script, 1, { turn: 41, kind: "ask", note: "late", question: "q?", answer: "a" });
  assert.ok(validateAgentScript(outOfRange).some((issue) => issue.includes("between 1 and 40")));
  const unknownCheck = withTurn(script, 7, { turn: 7, kind: "check", note: "a check nobody wrote", check: "nope" });
  assert.ok(validateAgentScript(unknownCheck).some((issue) => issue.includes("unknown check")));
  const noopEdit = withTurn(script, 9, {
    turn: 9,
    kind: "edit",
    note: "replaces the text with itself",
    path: "types/invoice.setu",
    find: "module invoice",
    replace: "module invoice",
  });
  assert.ok(validateAgentScript(noopEdit).some((issue) => issue.includes("replaces the text with itself")));
  const emptyRead = withTurn(script, 1, { turn: 1, kind: "read", note: "reads nothing", paths: [] });
  assert.ok(validateAgentScript(emptyRead).some((issue) => issue.includes("names no file")));
  const silent = withTurn(script, 1, { turn: 1, kind: "read", note: "", paths: ["types/invoice.setu"] });
  assert.ok(validateAgentScript(silent).some((issue) => issue.includes("no note")));
});

// ---------------------------------------------------------------------------------------------

test("agent task: the checks on the workspace", () => {
  // Every name the module exports is in the table, and the table is sorted.
  assert.deepEqual(Object.keys(AGENT_TASK_CHECKS).sort(), [...AGENT_TASK_CHECK_NAMES].sort());
  assert.deepEqual(agentCheckNames(), AGENT_TASK_CHECK_NAMES);
  for (const name of AGENT_TASK_REQUIRED_CHECKS) {
    assert.ok(AGENT_TASK_CHECK_NAMES.includes(name), name);
  }

  // Before the change: the workspace parses and has no TODO; the field and its checks do not.
  assert.deepEqual(runAgentCheck("workspace-parses", TASK.files), {
    passed: true,
    output: "ok: 6 files parse",
  });
  assert.equal(runAgentCheck("no-todo", TASK.files).passed, true);
  assert.deepEqual(runAgentCheck("type-has-currency", TASK.files), {
    passed: false,
    output: "error: struct Invoice has no currency: Text field",
  });
  assert.equal(runAgentCheck("type-defaults-currency", TASK.files).passed, false);
  for (const name of ["tax-uses-currency", "discount-uses-currency", "render-uses-currency"]) {
    assert.equal(runAgentCheck(name, TASK.files).passed, false, name);
  }
  assert.equal(runAgentCheck("services-consistent", TASK.files).passed, false);
  assert.equal(runAgentCheck("test-has-currency", TASK.files).passed, false);
  assert.equal(runAgentCheck("tests-pass", TASK.files).passed, true);
  assert.equal(runAgentCheck("acceptance", TASK.files).passed, false);

  // After the change: every check passes.
  for (const name of AGENT_TASK_CHECK_NAMES) {
    const outcome = runAgentCheck(name, SETU_RUN.files);
    assert.equal(outcome.passed, true, `${name}: ${outcome.output}`);
    assert.ok(outcome.output.startsWith("ok: "), `${name}: ${outcome.output}`);
  }
  assert.deepEqual(runAgentCheck("acceptance", SETU_RUN.files), {
    passed: true,
    output: "ok: the currency field is in the type, the three services and the test",
  });

  // A service that keeps the literal "INR" fails its check, and the composite names it.
  const withLiteral = {
    ...SETU_RUN.files,
    "services/tax.setu": (SETU_RUN.files["services/tax.setu"] ?? "").replace(
      'text.concat(record.currency, " "',
      'text.concat("INR", record.currency, " "',
    ),
  };
  assert.deepEqual(runAgentCheck("tax-uses-currency", withLiteral), {
    passed: false,
    output: 'error: services/tax.setu still formats the literal "INR"',
  });
  assert.match(runAgentCheck("acceptance", withLiteral).output, /acceptance checks fail/u);

  // A test that calls a helper the type does not define fails tests-pass.
  const noHelper = {
    ...SETU_RUN.files,
    "types/invoice.setu": (SETU_RUN.files["types/invoice.setu"] ?? "").replace(
      "pub fn withCurrency(invoice: Invoice, currency: Text) -> Invoice {",
      "fn hiddenCurrency(invoice: Invoice, currency: Text) -> Invoice {",
    ),
  };
  assert.deepEqual(runAgentCheck("tests-pass", noHelper), {
    passed: false,
    output: "error: invoice.withCurrency is not defined in types/invoice.setu",
  });

  // An empty workspace file and an unbalanced one fail workspace-parses.
  assert.deepEqual(runAgentCheck("workspace-parses", { ...SETU_RUN.files, "services/tax.setu": "" }), {
    passed: false,
    output: "error: services/tax.setu is empty",
  });
  assert.deepEqual(
    runAgentCheck("workspace-parses", { ...SETU_RUN.files, "services/tax.setu": "module tax {\n" }),
    { passed: false, output: "error: services/tax.setu has unbalanced braces" },
  );

  // A TODO left behind fails no-todo.
  const todo = {
    ...SETU_RUN.files,
    "services/render.setu": `${SETU_RUN.files["services/render.setu"] ?? ""}// TODO: currency\n`,
  };
  assert.deepEqual(runAgentCheck("no-todo", todo), {
    passed: false,
    output: "error: TODO left in services/render.setu",
  });

  // A check nobody wrote is a failed check that names itself, not an exception.
  assert.deepEqual(runAgentCheck("no-such-check", SETU_RUN.files), {
    passed: false,
    output: 'error: unknown check "no-such-check"',
  });
});

// ---------------------------------------------------------------------------------------------

test("agent task: the runner applies, refuses and records each turn", () => {
  // A patch whose text is not in the file changes nothing and is recorded as a failure.
  const missing = playAndGrade(
    withTurn(agentTaskScript(), 16, {
      turn: 16,
      kind: "edit",
      note: "patch a line that is not there",
      path: "services/tax.setu",
      find: "  text = text.concat(record.currency, \" \", formatInt(taxOn(record)))",
      replace: "  text = text.concat(record.currency, \" \", formatInt(taxOn(record))) // twice",
    }),
  );
  const missingRecord = recordOf(missing.run, 16);
  assert.equal(missingRecord.ok, false);
  assert.equal(missingRecord.kind, "edit");
  assert.match(missingRecord.detail, /not in the file/u);
  assert.equal(missing.run.editsFailed, 1);
  assert.equal(missing.run.turns, 40);
  assert.equal(missing.run.files["services/tax.setu"], TASK.files["services/tax.setu"]);
  assert.equal(missing.grade.passed, false);
  // The patch is charged for the tokens it writes even when it does not apply.
  assert.ok(missingRecord.tokens > 0);

  // A patch whose text occurs more than once is refused rather than guessed at.
  const ambiguous = playAndGrade(
    withTurn(agentTaskScript(), 9, {
      turn: 9,
      kind: "edit",
      note: "patch a span that occurs twice",
      path: "types/invoice.setu",
      find: "invoice.amount",
      replace: "invoice.amount + 0",
    }),
  );
  const ambiguousRecord = recordOf(ambiguous.run, 9);
  assert.equal(ambiguousRecord.ok, false);
  assert.equal(ambiguousRecord.detail, "error: types/invoice.setu: the text to replace occurs 3 times");
  // The refused patch changed nothing: the field it would have added is not in the file, and the
  // edits the script makes to the same file afterwards still applied.
  assert.equal(runAgentCheck("type-has-currency", ambiguous.run.files).passed, false);
  assert.ok((ambiguous.run.files["types/invoice.setu"] ?? "").includes('const DEFAULT_CURRENCY = "INR"'));
  assert.equal(ambiguous.grade.passed, false);

  // An edit of a file the workspace does not have, and a read of one, both fail cleanly.
  const noFile = runAgentTask(
    TASK,
    scriptedAgent(
      withTurn(agentTaskScript(), 1, {
        turn: 1,
        kind: "read",
        note: "read a file that is not there",
        paths: ["types/nowhere.setu"],
      }),
    ),
  );
  assert.deepEqual(
    { ok: recordOf(noFile, 1).ok, detail: recordOf(noFile, 1).detail, tokens: recordOf(noFile, 1).tokens },
    { ok: false, detail: "error: types/nowhere.setu is not in the workspace", tokens: 0 },
  );
  const editNoFile = runAgentTask(
    TASK,
    scriptedAgent(
      withTurn(agentTaskScript(), 9, {
        turn: 9,
        kind: "edit",
        note: "edit a file that is not there",
        path: "types/nowhere.setu",
        find: "a",
        replace: "b",
      }),
    ),
  );
  assert.equal(recordOf(editNoFile, 9).ok, false);
  assert.match(recordOf(editNoFile, 9).detail, /not in the workspace/u);

  // A check the benchmark does not know is recorded as a failed check and counted as one.
  const unknownCheck = runAgentTask(
    TASK,
    scriptedAgent(withTurn(agentTaskScript(), 7, { turn: 7, kind: "check", note: "x", check: "nope" })),
  );
  const unknownResult = unknownCheck.checks.find((result) => result.turn === 7);
  assert.ok(unknownResult !== undefined);
  assert.equal(unknownResult.passed, false);
  assert.equal(unknownResult.output, 'error: unknown check "nope"');
  assert.equal(recordOf(unknownCheck, 7).ok, false);

  // A run whose required check never ran fails the grade, even with the right files.
  const withoutAcceptance = agentTaskScript().map((entry) =>
    entry.turn === 39
      ? ({ turn: 39, kind: "read", note: "skip the acceptance check", paths: ["types/invoice.setu"] } as AgentTurn)
      : entry,
  );
  const skippedCheck = playAndGrade(withoutAcceptance);
  assert.equal(skippedCheck.grade.passed, false);
  assert.ok(
    skippedCheck.grade.failures.includes("check acceptance never ran"),
    skippedCheck.grade.failures.join("; "),
  );

  // An agent that throws is recorded as an error turn; the run still completes its 40 turns.
  const throwing: ScriptedAgent = (request) => {
    if (request.turn === 12) throw new Error("the model fell over");
    return scriptedAgent(agentTaskScript())(request);
  };
  const threw = runAgentTask(TASK, throwing, "throwing");
  assert.equal(threw.turns, 40);
  const threwRecord = recordOf(threw, 12);
  assert.equal(threwRecord.kind, "error");
  assert.equal(threwRecord.ok, false);
  assert.equal(threwRecord.tokens, 0);
  assert.equal(threwRecord.detail, "error: the model fell over");
  assert.equal(threw.editsApplied, 7);

  // An agent that answers for the wrong turn is recorded as an error and changes nothing.
  const confused: ScriptedAgent = (request) => {
    if (request.turn === 3) return turnOf(agentTaskScript(), 4);
    return scriptedAgent(agentTaskScript())(request);
  };
  const wrongTurn = runAgentTask(TASK, confused, "confused");
  assert.equal(wrongTurn.turns, 40);
  assert.equal(recordOf(wrongTurn, 3).kind, "error");
  assert.match(recordOf(wrongTurn, 3).detail, /answered for turn 4 when the runner asked for turn 3/u);

  // The agent is handed the state of the run: the turn number, the total, the workspace and the
  // turns already played.
  const seen: { turn: number; total: number; files: number; previous: number }[] = [];
  const watching: ScriptedAgent = (request) => {
    seen.push({
      turn: request.turn,
      total: request.totalTurns,
      files: Object.keys(request.files).length,
      previous: request.previous.length,
    });
    return scriptedAgent(agentTaskScript())(request);
  };
  runAgentTask(TASK, watching, "watching");
  assert.equal(seen.length, 40);
  assert.deepEqual(seen[0], { turn: 1, total: 40, files: 6, previous: 0 });
  assert.deepEqual(seen[39], { turn: 40, total: 40, files: 6, previous: 39 });

  // The scripted agent throws for a turn its script does not have.
  assert.throws(() => scriptedAgent(agentTaskScript().slice(0, 10))({ turn: 11, totalTurns: 40, files: TASK.files, previous: [] }), /no turn 11/u);
});

// ---------------------------------------------------------------------------------------------

test("agent task: the grader reads the final state", () => {
  assert.equal(SETU_GRADE.passed, true);
  assert.equal(SETU_GRADE.taskId, AGENT_TASK_ID);
  assert.equal(SETU_GRADE.agent, AGENT_SETU_AGENT_NAME);
  // One check per expected file, one per untouched file, one per required check.
  assert.equal(SETU_GRADE.checks.length, 5 + 1 + AGENT_TASK_REQUIRED_CHECKS.length);
  assert.deepEqual(SETU_GRADE.failures, []);

  // A file the task changes and the run did not: the grade names it.
  const stale: AgentTaskRun = {
    ...SETU_RUN,
    files: { ...SETU_RUN.files, "services/discount.setu": TASK.files["services/discount.setu"] ?? "" },
  };
  const staleGrade = gradeAgentRun(TASK, stale);
  assert.equal(staleGrade.passed, false);
  assert.equal(staleGrade.failures.length, 1);
  assert.match(staleGrade.failures[0] ?? "", /^services\/discount\.setu differs from the expected content/u);

  // A file the task must not touch that the run changed: the grade names it.
  const touched: AgentTaskRun = {
    ...SETU_RUN,
    files: { ...SETU_RUN.files, "types/status.setu": `${TASK.files["types/status.setu"] ?? ""}// edited\n` },
  };
  const touchedGrade = gradeAgentRun(TASK, touched);
  assert.equal(touchedGrade.passed, false);
  assert.deepEqual(touchedGrade.failures, ["types/status.setu changed but the task does not change it"]);
  assert.equal(
    touchedGrade.checks.find((check) => check.name === "unchanged types/status.setu")?.passed,
    false,
  );

  // A required check that never ran fails; one that failed and was repaired passes.
  const noChecks: AgentTaskRun = { ...SETU_RUN, checks: [] };
  const noChecksGrade = gradeAgentRun(TASK, noChecks);
  assert.equal(noChecksGrade.passed, false);
  assert.equal(noChecksGrade.failures.length, AGENT_TASK_REQUIRED_CHECKS.length);
  assert.ok(noChecksGrade.failures.includes("check acceptance never ran"));

  // The run's own log has tests-pass failing at turn 30 and passing at turn 34 — the grade reads
  // the last result, so it passes, and the report still counts both.
  const testsPass = SETU_RUN.checks.filter((result) => result.name === "tests-pass");
  assert.deepEqual(
    testsPass.map((result) => [result.turn, result.passed]),
    [
      [30, false],
      [34, true],
    ],
  );
  assert.equal(SETU_GRADE.checks.find((check) => check.name === "check tests-pass")?.passed, true);

  // A check whose last result failed fails the grade.
  const neverFixed: AgentTaskRun = {
    ...SETU_RUN,
    checks: SETU_RUN.checks.map((result) =>
      result.name === "tests-pass" ? { ...result, passed: false } : result,
    ),
  };
  const neverFixedGrade = gradeAgentRun(TASK, neverFixed);
  assert.equal(neverFixedGrade.passed, false);
  assert.ok(
    neverFixedGrade.failures.some((failure) => failure.startsWith("check tests-pass failed at turn 34")),
    neverFixedGrade.failures.join("; "),
  );

  // The grader does not read the turn log: two different scripts that leave the same workspace
  // and run the same checks are graded alike.
  const reworded = runAgentTask(
    TASK,
    scriptedAgent(agentTaskScript().map((entry) => ({ ...entry, note: `a different note for turn ${entry.turn}` }))),
    "reworded",
  );
  const rewordedGrade = gradeAgentRun(TASK, reworded);
  assert.equal(rewordedGrade.passed, true);
  assert.equal(rewordedGrade.checks.length, SETU_GRADE.checks.length);
  assert.notEqual(reworded.agent, SETU_RUN.agent);
  assert.equal(formatAgentGrade(SETU_GRADE), `grade: passed (${SETU_GRADE.checks.length} checks)`);
  assert.match(formatAgentGrade(staleGrade), /^grade: failed \(1 of \d+ checks\): services\/discount\.setu differs/u);
});

// ---------------------------------------------------------------------------------------------

test("agent task: the report, its totals and its renderings", () => {
  // The report is the run's own numbers.
  assert.equal(REPORT.taskId, AGENT_TASK_ID);
  assert.equal(REPORT.title, TASK.title);
  assert.equal(REPORT.prompt, AGENT_TASK_PROMPT);
  assert.equal(REPORT.turns, SETU_RUN.turns);
  assert.deepEqual(REPORT.tokens, SETU_RUN.tokens);
  assert.deepEqual(REPORT.edits, { applied: 8, failed: 0 });
  assert.deepEqual(REPORT.checks, { total: 13, passed: 12, failed: 1 });
  assert.equal(REPORT.turnLog.length, 40);
  // The tokens are the sum of the four kinds and of the turns.
  assert.equal(
    REPORT.tokens.read + REPORT.tokens.edit + REPORT.tokens.check + REPORT.tokens.ask,
    REPORT.tokens.total,
  );
  let summed = 0;
  for (const record of REPORT.turnLog) summed += record.tokens;
  assert.equal(summed, REPORT.tokens.total);
  // A read turn is charged the estimate of the file it read; an edit, the patch it wrote.
  assert.equal(recordOf(SETU_RUN, 1).tokens, estimateTokens(TASK.files["types/invoice.setu"] ?? ""));
  const editTurn = turnOf(agentTaskScript(), 9);
  assert.ok(editTurn.kind === "edit");
  assert.equal(
    recordOf(SETU_RUN, 9).tokens,
    estimateTokens(editTurn.find) + estimateTokens(editTurn.replace),
  );

  // The baseline comparison: the baseline's tokens, what the run saved, and the percentage.
  assert.ok(REPORT.baseline !== null);
  const baseline = REPORT.baseline;
  assert.equal(baseline.agent, AGENT_BASELINE_AGENT_NAME);
  assert.equal(baseline.turns, 40);
  assert.equal(baseline.grade.passed, true);
  assert.equal(baseline.tokens.total, BASELINE_RUN.tokens.total);
  assert.equal(baseline.savedTokens, BASELINE_RUN.tokens.total - SETU_RUN.tokens.total);
  assert.equal(
    baseline.savedPercent,
    Math.round((baseline.savedTokens / BASELINE_RUN.tokens.total) * 1000) / 10,
  );
  assert.ok(baseline.savedTokens > 0);
  assert.ok(baseline.savedPercent > 0 && baseline.savedPercent < 100);

  // Without a baseline the report says so rather than inventing a comparison.
  const alone = buildAgentTaskReport(TASK, SETU_RUN, SETU_GRADE);
  assert.equal(alone.baseline, null);
  assert.match(renderAgentTaskReport(alone), /^baseline: none$/mu);

  // The text rendering: the header, the totals, the grade, the saving and one line per turn.
  const text = renderAgentTaskReport(REPORT);
  const lines = text.split("\n");
  assert.equal(lines[0], `setu agent task benchmark v${String(AGENT_TASK_VERSION)} — ${AGENT_TASK_ID}`);
  assert.equal(lines[1], TASK.title);
  assert.ok(lines.includes("turns: 40 of 40"));
  assert.ok(lines.includes(`tokens: ${formatAgentTokens(REPORT.tokens)}`));
  assert.ok(lines.includes("edits: 8 applied, 0 failed"));
  assert.ok(lines.includes("checks: 13 run, 12 passed, 1 failed"));
  assert.ok(lines.includes("grade: passed (0 failures)"));
  assert.ok(
    lines.some((line) => line.startsWith("baseline: baseline, 40 turns, 17382 tokens")),
    lines.join("\n"),
  );
  assert.ok(lines.some((line) => line.startsWith("saving: 13663 tokens (78.6% of the baseline)")));
  const turnLines = lines.filter((line) => line.startsWith("turn "));
  assert.equal(turnLines.length, 40);
  assert.ok(turnLines[0]?.startsWith("turn 01  read  "));
  assert.ok(turnLines[29]?.includes("FAIL"), turnLines[29] ?? "");
  assert.ok(turnLines[33]?.includes("ok"), turnLines[33] ?? "");
  assert.ok(text.endsWith("\n"));

  // The one-line formatters.
  assert.equal(formatAgentTokens({ total: 10, read: 4, edit: 3, check: 2, ask: 1 }), "10 tokens (read 4, edit 3, check 2, ask 1)");
  assert.equal(
    formatAgentTurn({ turn: 9, kind: "edit", note: "n", tokens: 42, ok: true, detail: "patched x" }),
    "turn 09  edit      42 tokens  ok     patched x",
  );
  assert.equal(
    formatAgentTurn({ turn: 30, kind: "check", note: "n", tokens: 16, ok: false, detail: "error: nope" }),
    "turn 30  check     16 tokens  FAIL   error: nope",
  );

  // The JSON rendering: two-space indent, a trailing newline, and the report round-trips.
  const json = renderAgentTaskReportJson(REPORT);
  assert.ok(json.endsWith("}\n"));
  assert.equal(json, `${JSON.stringify(REPORT, null, 2)}\n`);
  const parsed = JSON.parse(json) as AgentTaskReport;
  assert.equal(parsed.turns, 40);
  assert.equal(parsed.tokens.total, 3719);
  assert.equal(parsed.turnLog.length, 40);
  assert.equal(parsed.baseline?.savedPercent, 78.6);
});

test("agent task: the report carries nothing that varies between runs", () => {
  // Two runs, two reports: the same bytes, text and JSON alike.
  const first = buildAgentTaskReport(TASK, SETU_RUN, SETU_GRADE, {
    run: BASELINE_RUN,
    grade: BASELINE_GRADE,
  });
  const second = buildAgentTaskReport(
    TASK,
    runAgentTask(TASK, createSetuAgent(), AGENT_SETU_AGENT_NAME),
    gradeAgentRun(TASK, runAgentTask(TASK, createSetuAgent(), AGENT_SETU_AGENT_NAME)),
    {
      run: runAgentTask(TASK, createBaselineAgent(), AGENT_BASELINE_AGENT_NAME),
      grade: gradeAgentRun(TASK, runAgentTask(TASK, createBaselineAgent(), AGENT_BASELINE_AGENT_NAME)),
    },
  );
  assert.equal(renderAgentTaskReportJson(first), renderAgentTaskReportJson(second));
  assert.equal(renderAgentTaskReport(first), renderAgentTaskReport(second));
  assert.equal(renderAgentTaskReportJson(first), renderAgentTaskReportJson(REPORT));

  // Nothing in it is a timestamp, an absolute path, or an iteration over an unordered map: the
  // turn log is in turn order and the files of the workspace are in sorted key order.
  const json = renderAgentTaskReportJson(REPORT);
  assert.equal(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/u.test(json), false);
  assert.equal(json.includes("/scratch"), false);
  assert.deepEqual(
    REPORT.turnLog.map((record) => record.turn),
    Array.from({ length: 40 }, (_, index) => index + 1),
  );
  assert.deepEqual(Object.keys(SETU_RUN.files), [...AGENT_TASK_FILES].sort());
  assert.deepEqual(Object.keys(TASK.files), [...AGENT_TASK_FILES].sort());
  // The report is a plain value: the same task and the same agents give the same object.
  assert.deepEqual(JSON.parse(json), JSON.parse(renderAgentTaskReportJson(REPORT)));
  assert.equal(AGENT_TASK_FIXTURE_DIRECTORY, "tests/fixtures/benchmark-agent-task");
});

test("agent task: the baseline plays the same turns the naive way", () => {
  // The same 40 turns, the same workspace, the same grade.
  assert.equal(BASELINE_RUN.turns, 40);
  assert.equal(BASELINE_GRADE.passed, true, BASELINE_GRADE.failures.join("; "));
  assert.deepEqual(BASELINE_RUN.files, SETU_RUN.files);
  assert.deepEqual(
    BASELINE_RUN.turnLog.map((record) => record.kind),
    SETU_RUN.turnLog.map((record) => record.kind),
  );

  // Every read turn re-reads all six files, so it is charged the estimate of the whole workspace.
  const baseline = createBaselineAgent();
  const all = agentTaskScript();
  const readTurn = turnOf(all, 1);
  const baselineRead = baseline({ turn: 1, totalTurns: 40, files: TASK.files, previous: [] });
  assert.equal(baselineRead.kind, "read");
  assert.ok(baselineRead.kind === "read" && readTurn.kind === "read");
  assert.deepEqual(baselineRead.paths, [...AGENT_TASK_FILES].sort());
  assert.ok(readTurn.paths.length === 1);
  let workspaceTokens = 0;
  for (const path of AGENT_TASK_FILES) workspaceTokens += estimateTokens(TASK.files[path] ?? "");
  assert.equal(recordOf(BASELINE_RUN, 1).tokens, workspaceTokens);
  assert.ok(recordOf(BASELINE_RUN, 1).tokens > recordOf(SETU_RUN, 1).tokens);

  // Every edit turn rewrites the whole file, so it is charged the file as it stands after.
  const baselineEdit = baseline({
    turn: 9,
    totalTurns: 40,
    files: TASK.files,
    previous: [],
  });
  assert.equal(baselineEdit.kind, "edit");
  assert.equal(baselineEdit.kind === "edit" ? baselineEdit.wholeFile : undefined, true);
  const afterInvoice = SETU_RUN.files["types/invoice.setu"] ?? "";
  assert.equal(recordOf(BASELINE_RUN, 32).tokens, estimateTokens(afterInvoice));
  assert.ok(recordOf(BASELINE_RUN, 32).tokens > recordOf(SETU_RUN, 32).tokens);

  // The checks and the asks cost the same in both runs: they are the runner's, not the agent's.
  assert.equal(BASELINE_RUN.tokens.check, SETU_RUN.tokens.check);
  assert.equal(BASELINE_RUN.tokens.ask, SETU_RUN.tokens.ask);
  // The reads and the edits are where the baseline pays.
  assert.ok(BASELINE_RUN.tokens.read > SETU_RUN.tokens.read);
  assert.ok(BASELINE_RUN.tokens.edit > SETU_RUN.tokens.edit);
  assert.ok(BASELINE_RUN.tokens.total > SETU_RUN.tokens.total);

  // The baseline's own check at turn 30 fails for the same reason, and is repaired the same way.
  assert.deepEqual(
    BASELINE_RUN.turnLog.filter((record) => !record.ok).map((record) => record.turn),
    [30],
  );
});
