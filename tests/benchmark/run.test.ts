/** WP-042 acceptance test — the token benchmark task set, the token estimator and the grader.
 *
 * Plan: OVR-009 / token-economy.md ("What the benchmark looks like. A 40-turn task ... Both runs
 * are scored by a grader that checks the same acceptance tests"), SUCCESS-METRICS ("Token saving
 * on a 40-turn task 55% fewer tokens than writing 3 targets by hand — token counter on the
 * benchmark task set"). Work package: WP-042 (WP-043, the benchmark report, is the next package
 * and reads what this one measures).
 *
 * The fixtures live in tests/fixtures/benchmark/:
 *   - `taskset.json` — the manifest: three tasks (add a function, fix a bug, rename an item), each
 *     with its prompt, its module, its expected outcome and the two answers below;
 *   - `invoice.setu`, `tax.setu`, `adjustment.setu` — the input modules, each a module with
 *     declarations and real bodies, so the summary is a small fraction of the file;
 *   - `answers/<task>.correct.setu` and `answers/<task>.wrong.setu` — the answer the grader must
 *     accept and the one it must reject.
 *
 * Sections of the acceptance test:
 *   1. "benchmark: token task set and grader" — the acceptance test itself: the task set loads,
 *      the grader accepts each task's correct answer and rejects its wrong one, and the summary
 *      path saves tokens on every task;
 *   2. the token estimator: deterministic, exact at the boundary, 0 for the empty text;
 *   3. the grader: the normal form, a missing required snippet, a matched forbidden snippet, an
 *      empty answer, case sensitivity;
 *   4. the manifest: what loads, what is refused, and `findBenchmarkTask`;
 *   5. the runner: the measurement of one task, the totals of the set, the summary diagnostics,
 *      the module paths of a multi-file task, the report lines;
 *   6. determinism: the same task set measures to the same bytes on every run.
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
  BENCHMARK_TASK_KINDS,
  BENCHMARK_TASKSET_FILE,
  BENCHMARK_TASKSET_VERSION,
  CHARS_PER_TOKEN,
  estimateTokens,
  estimateTokensOfFiles,
  findBenchmarkTask,
  gradeAnswer,
  loadTaskSet,
  normalizeAnswer,
  parseTaskSet,
  validateTaskSet,
  type BenchmarkTask,
  type BenchmarkTaskSet,
} from "../../process/benchmark/taskset.js";
import {
  countLines,
  formatMeasurement,
  formatTaskRun,
  formatTaskSetRun,
  measureTask,
  measureTaskSet,
  modulePathOfFile,
  runTask,
  runTaskSet,
  summarizeFile,
} from "../../process/benchmark/run.js";

/** The compiled test runs from dist/tests/benchmark, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "benchmark");

/** The task set the fixtures hold, loaded once. */
const taskSet: BenchmarkTaskSet = loadTaskSet(FIXTURES);

/** The task with this id, or a failed assertion naming the id. */
function taskOf(id: string): BenchmarkTask {
  const task = findBenchmarkTask(taskSet, id);
  assert.ok(task !== undefined, `the task set has the task ${id}`);
  return task;
}

/** The text of a fixture answer. */
function answerOf(name: string): string {
  return readFileSync(join(FIXTURES, "answers", name), "utf8");
}

// ---------------------------------------------------------------------------------------------
// 1. The acceptance test
// ---------------------------------------------------------------------------------------------

test("benchmark: token task set and grader", () => {
  // The task set loads: a version, a name, and the three shapes of edit the plan names.
  assert.equal(taskSet.schemaVersion, BENCHMARK_TASKSET_VERSION);
  assert.equal(taskSet.name, "setu-token-benchmark");
  assert.ok(taskSet.tasks.length >= 3, "the task set holds at least three tasks");
  assert.deepEqual(validateTaskSet(taskSet), [], "the loaded task set is valid");

  const kinds = new Set(taskSet.tasks.map((task) => task.kind));
  for (const kind of BENCHMARK_TASK_KINDS) {
    assert.ok(kinds.has(kind), `the task set has a ${kind} task`);
  }

  // Every task carries a prompt, an input module and an expected outcome.
  for (const task of taskSet.tasks) {
    assert.ok(task.prompt.length > 0, `${task.id} has a prompt`);
    assert.ok(task.files.length > 0, `${task.id} has an input module`);
    assert.ok(task.files[0]?.source.length ?? 0 > 0, `${task.id} has input source`);
    assert.ok(task.expected.summary.length > 0, `${task.id} has an expected outcome`);
    assert.ok(task.expected.requiredSnippets.length > 0, `${task.id} requires at least one snippet`);
  }

  // The grader accepts each task's correct answer and rejects its wrong one.
  for (const task of taskSet.tasks) {
    assert.ok(task.answers !== undefined, `${task.id} ships its two answers`);
    const correct = gradeAnswer(task, task.answers.correct);
    assert.equal(correct.passed, true, `${task.id}: the correct answer passes`);
    assert.deepEqual(correct.missingRequired, [], `${task.id}: the correct answer misses nothing`);
    assert.deepEqual(correct.matchedForbidden, [], `${task.id}: the correct answer trips nothing`);

    const wrong = gradeAnswer(task, task.answers.wrong);
    assert.equal(wrong.passed, false, `${task.id}: the wrong answer fails`);
    assert.ok(
      wrong.missingRequired.length > 0 || wrong.matchedForbidden.length > 0,
      `${task.id}: the wrong answer fails for a named reason`,
    );
  }

  // The token saving is measured and positive for the summary path on every task.
  for (const measurement of measureTaskSet(taskSet)) {
    assert.ok(
      measurement.fullSourceTokens > 0,
      `${measurement.taskId}: the full source is counted`,
    );
    assert.ok(
      measurement.summaryTokens > 0,
      `${measurement.taskId}: the summary is counted`,
    );
    assert.ok(
      measurement.summaryTokens < measurement.fullSourceTokens,
      `${measurement.taskId}: the summary is smaller than the source (${measurement.summaryTokens} < ${measurement.fullSourceTokens})`,
    );
    assert.ok(measurement.savedTokens > 0, `${measurement.taskId}: the saving is positive`);
    assert.equal(measurement.savingPositive, true, `${measurement.taskId}: the saving is positive`);
    assert.equal(
      measurement.savedTokens,
      measurement.fullSourceTokens - measurement.summaryTokens,
      `${measurement.taskId}: the saving is the difference of the two counts`,
    );
    assert.ok(measurement.savedPercent > 0, `${measurement.taskId}: the saving is a share`);
    assert.deepEqual(
      measurement.summaryDiagnostics,
      [],
      `${measurement.taskId}: the fixture module compiles to a summary without a diagnostic`,
    );
    assert.ok(measurement.summaryText.includes('"schemaVersion"'), `${measurement.taskId}: the summary is the summary format's text`);
  }
});

// ---------------------------------------------------------------------------------------------
// 2. The token estimator
// ---------------------------------------------------------------------------------------------

test("benchmark: the token estimator is a deterministic chars-per-token count", () => {
  assert.equal(CHARS_PER_TOKEN, 4);
  assert.equal(estimateTokens(""), 0, "the empty text has no tokens");
  assert.equal(estimateTokens("a"), 1, "a short text rounds up");
  assert.equal(estimateTokens("abcd"), 1, "four characters are one token");
  assert.equal(estimateTokens("abcde"), 2, "five characters are two tokens");
  assert.equal(estimateTokens("a".repeat(400)), 100, "four hundred characters are a hundred tokens");
  assert.equal(estimateTokens("a".repeat(401)), 101, "the count rounds up");

  // Deterministic: the same text always counts the same.
  const text = "pub fn lineTotal(line: Line) -> Amount {\n  let gross = money.multiply(line.unitPrice, line.quantity)\n  gross\n}\n";
  assert.equal(estimateTokens(text), estimateTokens(text));
  assert.equal(estimateTokens(text), Math.ceil(text.length / 4));

  // Code points and not UTF-16 units: an emoji is one character.
  assert.equal(estimateTokens("😀"), 1);

  // A module's files are counted one by one and summed, not over the concatenation.
  const files = [
    { path: "a.setu", source: "abcd" },
    { path: "b.setu", source: "abcd" },
  ];
  assert.equal(estimateTokensOfFiles(files), 2, "two one-token files are two tokens");
  assert.equal(estimateTokensOfFiles([]), 0, "no files are no tokens");
});

// ---------------------------------------------------------------------------------------------
// 3. The grader
// ---------------------------------------------------------------------------------------------

test("benchmark: the grader checks required and forbidden snippets", () => {
  const task = taskOf("fix-tax-divisor");
  const required = "let tax = money.divide(money.multiply(subtotal, rate), 100)";
  const forbidden = "let tax = money.divide(money.multiply(subtotal, rate), 1000)";

  const good = gradeAnswer(task, `module tax\n\n${required}\n`);
  assert.equal(good.passed, true);
  assert.equal(good.taskId, "fix-tax-divisor");
  assert.deepEqual(good.missingRequired, []);
  assert.deepEqual(good.matchedForbidden, []);
  assert.equal(good.checks.length, task.expected.requiredSnippets.length + task.expected.forbiddenSnippets.length);
  for (const check of good.checks) assert.equal(check.satisfied, true, `${check.snippet} is satisfied`);

  const bad = gradeAnswer(task, `module tax\n\n${forbidden}\n`);
  assert.equal(bad.passed, false);
  assert.deepEqual(bad.missingRequired, [required]);
  assert.deepEqual(bad.matchedForbidden, [forbidden]);

  // An answer that has neither the fix nor the bug is rejected: the fix is required.
  const silent = gradeAnswer(task, "module tax\n\n// nothing to see\n");
  assert.equal(silent.passed, false);
  assert.deepEqual(silent.missingRequired, [required]);
  assert.deepEqual(silent.matchedForbidden, []);

  // An empty answer is rejected.
  assert.equal(gradeAnswer(task, "").passed, false);
  assert.equal(gradeAnswer(task, "   \n\t ").passed, false);
});

test("benchmark: the grader compares in the normal form, case-sensitively", () => {
  assert.equal(normalizeAnswer("  a\n\n\tb  "), "a b");
  assert.equal(normalizeAnswer(""), "");
  assert.equal(normalizeAnswer(" \n "), "");

  const task = taskOf("add-line-total");
  const required = "let gross = lineTotal(line)";
  assert.ok(task.expected.requiredSnippets.includes(required));

  // Different indentation and wrapping of the same code is the same answer.
  const reflowed = "pub fn lineTotal(line: Line) -> Amount {\n    let amount = money.multiply(line.unitPrice,\n      line.quantity)\n    amount\n  }\n\n  let gross   =   lineTotal(line)\n";
  assert.equal(gradeAnswer(task, reflowed).passed, true, "whitespace does not change the verdict");

  // A different case is a different answer.
  const shouted = "pub fn lineTotal(line: Line) -> Amount {\n  LET GROSS = LINETOTAL(LINE)\n}\n";
  assert.equal(gradeAnswer(task, shouted).passed, false, "the comparison is case-sensitive");
  assert.ok(gradeAnswer(task, shouted).missingRequired.includes(required));
});

test("benchmark: the grader rejects the partial rename", () => {
  const task = taskOf("rename-discount");
  const wrong = task.answers?.wrong;
  assert.ok(wrong !== undefined);

  // The field and the constants are renamed; the call sites are not.
  assert.ok(wrong.includes("credit: Amount"), "the wrong answer renamed the field");
  assert.ok(wrong.includes("MAX_CREDIT"), "the wrong answer renamed the constant");

  const grade = gradeAnswer(task, wrong);
  assert.equal(grade.passed, false);
  assert.ok(grade.matchedForbidden.includes("discount"), "the old name is still in the answer");
  assert.ok(grade.matchedForbidden.includes("Discount"), "the old capitalised name is still in the answer");
  assert.ok(grade.missingRequired.includes("adjustment.withCredit(reduced)"));
});

// ---------------------------------------------------------------------------------------------
// 4. The manifest: what loads and what is refused
// ---------------------------------------------------------------------------------------------

test("benchmark: the manifest loads from a directory and from its text", () => {
  const manifestJson = readFileSync(join(FIXTURES, BENCHMARK_TASKSET_FILE), "utf8");
  const fromText = parseTaskSet(manifestJson, (name) => readFileSync(join(FIXTURES, name), "utf8"));
  assert.deepEqual(fromText, taskSet, "the text loader and the directory loader agree");

  assert.deepEqual(
    taskSet.tasks.map((task) => task.id),
    ["add-line-total", "fix-tax-divisor", "rename-discount"],
    "the task order is the manifest's order",
  );
  assert.equal(taskOf("add-line-total").kind, "add-function");
  assert.equal(taskOf("fix-tax-divisor").kind, "fix-bug");
  assert.equal(taskOf("rename-discount").kind, "rename-item");
  assert.equal(taskOf("add-line-total").modulePath, "src/billing/invoice.setu");
  assert.equal(taskOf("add-line-total").files[0]?.path, "invoice.setu");
  assert.equal(findBenchmarkTask(taskSet, "no-such-task"), undefined, "an unknown id finds nothing");

  // The answers are loaded as text and are different files.
  const answers = taskOf("add-line-total").answers;
  assert.ok(answers !== undefined);
  assert.notEqual(answers.correct, answers.wrong);
  assert.ok(answers.correct.includes("pub fn lineTotal(line: Line) -> Amount"));
  assert.ok(!answers.wrong.includes("let gross = lineTotal(line)"));
});

test("benchmark: a malformed manifest is refused with a message that names the field", () => {
  const manifestJson = readFileSync(join(FIXTURES, BENCHMARK_TASKSET_FILE), "utf8");
  const sourceOf = (name: string): string => readFileSync(join(FIXTURES, name), "utf8");

  assert.throws(() => parseTaskSet("not json", sourceOf), /not JSON/);
  assert.throws(() => parseTaskSet("[]", sourceOf), /must be a JSON object/);
  assert.throws(() => parseTaskSet('{"tasks": []}', sourceOf), /schemaVersion/);
  assert.throws(() => parseTaskSet('{"schemaVersion": 1}', sourceOf), /tasks/);

  // A task of an unknown kind, and a task missing its expected outcome.
  const bad = JSON.parse(manifestJson) as { tasks: Record<string, unknown>[] };
  const first = bad.tasks[0];
  assert.ok(first !== undefined);
  first["kind"] = "rewrite-everything";
  assert.throws(() => parseTaskSet(JSON.stringify(bad), sourceOf), /unknown kind/);

  const missingExpected = JSON.parse(manifestJson) as { tasks: Record<string, unknown>[] };
  const zero = missingExpected.tasks[0];
  assert.ok(zero !== undefined);
  delete zero["expected"];
  assert.throws(() => parseTaskSet(JSON.stringify(missingExpected), sourceOf), /expected outcome/);

  // A task whose snippet is required and forbidden at once is refused by the validator.
  const contradiction = JSON.parse(manifestJson) as {
    tasks: { expected: { forbiddenSnippets: string[]; requiredSnippets: string[] } }[];
  };
  const third = contradiction.tasks[0];
  assert.ok(third !== undefined);
  const snippet = third.expected.requiredSnippets[0];
  assert.ok(snippet !== undefined);
  third.expected.forbiddenSnippets.push(snippet);
  assert.throws(() => parseTaskSet(JSON.stringify(contradiction), sourceOf), /both required and forbidden/);
});

test("benchmark: the validator names the problems of a hand-built task set", () => {
  const task = taskOf("fix-tax-divisor");
  const empty: BenchmarkTaskSet = { schemaVersion: 2, name: "", description: "", tasks: [] };
  const issues = validateTaskSet(empty);
  assert.ok(issues.some((issue) => issue.includes("schemaVersion")));
  assert.ok(issues.some((issue) => issue.includes("no name")));
  assert.ok(issues.some((issue) => issue.includes("no tasks")));

  const duplicated: BenchmarkTaskSet = {
    schemaVersion: BENCHMARK_TASKSET_VERSION,
    name: "hand-built",
    description: "a set built in the test",
    tasks: [task, task],
  };
  const duplicateIssues = validateTaskSet(duplicated);
  assert.ok(duplicateIssues.some((issue) => issue.includes("used by two tasks")));

  const snippetless: BenchmarkTaskSet = {
    schemaVersion: BENCHMARK_TASKSET_VERSION,
    name: "hand-built",
    description: "a set built in the test",
    tasks: [
      {
        id: "no-snippets",
        kind: "fix-bug",
        title: "A task with nothing to check",
        prompt: "Fix it.",
        modulePath: "src/billing/tax.setu",
        files: [{ path: "tax.setu", source: "module tax\n" }],
        expected: { summary: "Fixed.", requiredSnippets: [], forbiddenSnippets: [""] },
      },
    ],
  };
  const snippetIssues = validateTaskSet(snippetless);
  assert.ok(snippetIssues.some((issue) => issue.includes("no required snippet")));
  assert.ok(snippetIssues.some((issue) => issue.includes("forbidden snippet is empty")));

  assert.deepEqual(validateTaskSet(taskSet), [], "the fixture set has no issue");
});

// ---------------------------------------------------------------------------------------------
// 5. The runner
// ---------------------------------------------------------------------------------------------

test("benchmark: the runner measures the source against the summary", () => {
  const task = taskOf("add-line-total");
  const measurement = measureTask(task);

  assert.equal(measurement.taskId, "add-line-total");
  assert.equal(measurement.kind, "add-function");
  assert.equal(measurement.modulePath, "src/billing/invoice.setu");
  assert.equal(measurement.files.length, 1);

  const file = measurement.files[0];
  assert.ok(file !== undefined);
  assert.equal(file.file, "invoice.setu");
  assert.equal(file.modulePath, "src/billing/invoice.setu");
  assert.equal(file.bytes, Buffer.byteLength(task.files[0]?.source ?? "", "utf8"));
  assert.equal(file.lines, countLines(task.files[0]?.source ?? ""));
  assert.equal(file.tokens, measurement.fullSourceTokens);
  assert.equal(file.summaryTokens, measurement.summaryTokens);
  assert.equal(measurement.fullSourceLines, file.lines);
  assert.equal(measurement.fullSourceBytes, file.bytes);
  assert.equal(measurement.summaryLines, file.summaryLines);

  // The summary is the summary format's text: it carries the source hash and the declarations,
  // and it leaves the bodies out.
  assert.ok(measurement.summaryText.startsWith("{\n"));
  assert.ok(measurement.summaryText.endsWith("}\n"));
  assert.ok(measurement.summaryText.includes('"schemaVersion": 1'));
  assert.ok(measurement.summaryText.includes('"path":"src/billing/invoice.setu"'));
  assert.ok(measurement.summaryText.includes('"name":"subtotal"'), "the summary lists the public items");
  assert.ok(
    !measurement.summaryText.includes('"name":"lineTotal"'),
    "the summary describes the module as it is, before the task's edit",
  );
  assert.ok(
    !measurement.summaryText.includes("money.multiply"),
    "the summary leaves the function bodies out",
  );

  // The saving is the difference and a share of the source.
  assert.equal(measurement.savedTokens, measurement.fullSourceTokens - measurement.summaryTokens);
  assert.ok(measurement.savedTokens > 0);
  assert.equal(measurement.savingPositive, true);
  assert.equal(
    measurement.savedPercent,
    Math.round((measurement.savedTokens / measurement.fullSourceTokens) * 1000) / 10,
  );
  assert.ok(measurement.savedPercent > 0 && measurement.savedPercent < 100);
  assert.deepEqual(measurement.summaryDiagnostics, []);
});

test("benchmark: the summary of one file is the summary format's text", () => {
  const task = taskOf("fix-tax-divisor");
  const file = task.files[0];
  assert.ok(file !== undefined);
  const summary = summarizeFile(file, task.modulePath);
  assert.ok(summary.text.includes('"id":"billing.tax"'), "the summary names the module");
  assert.ok(summary.text.includes('"name":"taxOn"'));
  assert.ok(summary.lines > 0);
  assert.equal(summary.tokens, estimateTokens(summary.text));
  assert.deepEqual(summary.diagnosticCodes, []);
  assert.ok(summary.tokens < estimateTokens(file.source));
});

test("benchmark: a run grades one answer and a set run totals the tokens", () => {
  const task = taskOf("rename-discount");
  const answers = task.answers;
  assert.ok(answers !== undefined);

  const passed = runTask(task, answers.correct);
  assert.ok(passed.grade !== null);
  assert.equal(passed.grade.passed, true);
  assert.equal(passed.measurement.taskId, "rename-discount");

  const failed = runTask(task, answers.wrong);
  assert.ok(failed.grade !== null);
  assert.equal(failed.grade.passed, false);

  const ungraded = runTask(task, null);
  assert.equal(ungraded.grade, null, "no answer means no grade");
  assert.deepEqual(ungraded.measurement, passed.measurement, "the measurement does not depend on the answer");

  // The whole set, graded with the correct answers, and with the wrong ones.
  const correctRun = runTaskSet(taskSet, (t) => t.answers?.correct ?? null);
  assert.equal(correctRun.total.tasks, taskSet.tasks.length);
  assert.equal(correctRun.total.graded, taskSet.tasks.length);
  assert.equal(correctRun.total.passed, taskSet.tasks.length);
  assert.equal(correctRun.total.failed, 0);
  assert.ok(correctRun.total.savedTokens > 0);
  assert.equal(
    correctRun.total.savedTokens,
    correctRun.total.fullSourceTokens - correctRun.total.summaryTokens,
  );
  assert.equal(
    correctRun.total.fullSourceTokens,
    correctRun.tasks.reduce((sum, run) => sum + run.measurement.fullSourceTokens, 0),
  );

  const wrongRun = runTaskSet(taskSet, (t) => t.answers?.wrong ?? null);
  assert.equal(wrongRun.total.passed, 0);
  assert.equal(wrongRun.total.failed, taskSet.tasks.length);

  const noAnswers = runTaskSet(taskSet);
  assert.equal(noAnswers.total.graded, 0);
  assert.equal(noAnswers.total.passed, 0);
  assert.ok(noAnswers.tasks.every((run) => run.grade === null));
  assert.equal(noAnswers.total.savedTokens, correctRun.total.savedTokens, "the tokens do not depend on the answers");
});

test("benchmark: a run formats as the report's lines", () => {
  const task = taskOf("fix-tax-divisor");
  const answers = task.answers;
  assert.ok(answers !== undefined);
  const run = runTask(task, answers.wrong);

  const measurementLine = formatMeasurement(run.measurement);
  assert.ok(measurementLine.startsWith("fix-tax-divisor [fix-bug]: "));
  assert.ok(measurementLine.includes("tokens full source"));
  assert.ok(measurementLine.includes("tokens summary"));
  assert.ok(measurementLine.includes("tokens saved"));
  assert.ok(measurementLine.includes("%"));

  const runLine = formatTaskRun(run);
  assert.ok(
    runLine.endsWith(
      "| grade: fail (missing \"let tax = money.divide(money.multiply(subtotal, rate), 100)\"; forbidden \"let tax = money.divide(money.multiply(subtotal, rate), 1000)\")",
    ),
  );
  assert.ok(formatTaskRun(runTask(task, answers.correct)).endsWith("| grade: pass"));
  assert.ok(formatTaskRun(runTask(task, null)).endsWith("| grade: not graded"));

  const report = formatTaskSetRun(runTaskSet(taskSet, (t) => t.answers?.correct ?? null));
  const lines = report.trimEnd().split("\n");
  assert.equal(lines.length, taskSet.tasks.length + 1, "one line per task and a total");
  assert.ok(lines[lines.length - 1]?.startsWith("total: 3 tasks, 3 graded, 3 passed, 0 failed; "));
  assert.ok(report.endsWith("\n"));
});

test("benchmark: a multi-file task measures every file and names its module", () => {
  const files = [
    { path: "invoice.setu", source: readFileSync(join(FIXTURES, "invoice.setu"), "utf8") },
    { path: "tax.setu", source: readFileSync(join(FIXTURES, "tax.setu"), "utf8") },
  ];
  const task: BenchmarkTask = {
    id: "two-modules",
    kind: "add-function",
    title: "A task over two modules",
    prompt: "Measure both modules.",
    modulePath: "src/billing/invoice.setu",
    files,
    expected: { summary: "Both modules measured.", requiredSnippets: ["module"], forbiddenSnippets: [] },
  };

  assert.equal(modulePathOfFile(task, 0, files[0]!), "src/billing/invoice.setu");
  assert.equal(modulePathOfFile(task, 1, files[1]!), "src/billing/tax.setu");

  const measurement = measureTask(task);
  assert.equal(measurement.files.length, 2);
  assert.equal(
    measurement.fullSourceTokens,
    measurement.files.reduce((sum, file) => sum + file.tokens, 0),
    "the full source is the sum of the files",
  );
  assert.equal(
    measurement.summaryTokens,
    measurement.files.reduce((sum, file) => sum + file.summaryTokens, 0),
    "the summary is the sum of the summaries",
  );
  assert.equal(measurement.summaryLines, measurement.files.reduce((sum, file) => sum + file.summaryLines, 0));
  assert.ok(measurement.savingPositive);
  assert.ok(measurement.summaryText.includes('"id":"billing.invoice"'));
  assert.ok(measurement.summaryText.includes('"id":"billing.tax"'));
  assert.deepEqual(measurement.summaryDiagnostics, []);
});

test("benchmark: countLines follows the summary's convention", () => {
  assert.equal(countLines(""), 0);
  assert.equal(countLines("a"), 1);
  assert.equal(countLines("a\n"), 1);
  assert.equal(countLines("a\nb"), 2);
  assert.equal(countLines("a\nb\n"), 2);
});

// ---------------------------------------------------------------------------------------------
// 6. Determinism
// ---------------------------------------------------------------------------------------------

test("benchmark: the same task set measures to the same bytes on every run", () => {
  const first = JSON.stringify(measureTaskSet(taskSet));
  const second = JSON.stringify(measureTaskSet(taskSet));
  assert.equal(first, second, "the measurement is deterministic");

  const firstRun = formatTaskSetRun(runTaskSet(taskSet, (t) => t.answers?.correct ?? null));
  const secondRun = formatTaskSetRun(runTaskSet(taskSet, (t) => t.answers?.correct ?? null));
  assert.equal(firstRun, secondRun, "the report is deterministic");

  // The measurement of one task does not depend on the order the set is measured in.
  const reversed: BenchmarkTaskSet = { ...taskSet, tasks: [...taskSet.tasks].reverse() };
  const forwardById = new Map(measureTaskSet(taskSet).map((m) => [m.taskId, JSON.stringify(m)]));
  for (const measurement of measureTaskSet(reversed)) {
    assert.equal(JSON.stringify(measurement), forwardById.get(measurement.taskId));
  }
});
