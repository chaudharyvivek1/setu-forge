/** Setu compiler — the 40-turn agent task benchmark (WP-085).
 *
 * Plan: OVR-009 / token-economy.md ("**What the benchmark looks like.** A 40-turn task: add a
 * field to a type, update three services, add a test. The baseline writes JavaScript, Python and
 * Java by hand and reads files with a naive loop. The Setu run compiles once and reads summaries.
 * Both runs are scored by a grader that checks the same acceptance tests"), SUCCESS-METRICS
 * ("Token saving on a 40-turn task: 55% fewer tokens than writing 3 targets by hand — token
 * counter on the benchmark task set"), roadmap phase 4 ("A 40-turn agent task completes with the
 * runtime"), AGT-0074 / benchmark-agent ("Designs the 40-turn benchmark task and its grader").
 * Work package: WP-085. WP-042 (`taskset.ts`, `run.ts`) owns the one-shot token task set and the
 * token estimator; WP-043 (`report.ts`) owns its report. This package owns the *agent* task: the
 * 40 turns, the scripted agent that plays them, the grader of the final state, and its report.
 *
 * ## The model
 *
 * One benchmark task, `AgentTask`:
 *
 *     { id, title, prompt, turns: 40, files, expected, requiredChecks }
 *
 *   - `files`     the workspace the run starts from — six Setu files of a small billing module
 *                 set: the invoice type, the status enum, three services (tax, discount, render)
 *                 and the invoice test. Read from `tests/fixtures/benchmark-agent-task/`.
 *   - `expected`  the five files as they read once the task is done: the invoice type with a
 *                 `currency: Text` field and a `DEFAULT_CURRENCY`, the three services formatting
 *                 `record.currency` instead of the literal `"INR"`, and the test that covers the
 *                 field. The sixth file (the status enum) is not in `expected`, so the grader
 *                 requires it to come out unchanged.
 *   - `requiredChecks`  the checks the run must have run and passed (see below).
 *   - `prompt`    what the agent is told to do, in the plan's words: add a field to a type,
 *                 update three services, add a test.
 *
 * A **turn** is one step the agent takes, `AgentTurn`, a four-way union:
 *
 *     read   { paths }              reads one or more files into the agent's context
 *     edit   { path, find, replace }  replaces one exact span of one file
 *     check  { check }              runs one named deterministic check over the workspace
 *     ask    { question, answer }   asks the scripted user a question and gets a scripted answer
 *
 * A **scripted agent** is a function, `ScriptedAgent`, `(request) => AgentTurn`: it is handed the
 * turn number, the total (40), the workspace as it stands and the turns so far, and answers with
 * the turn it plays. It reads no clock, no network and no random source, so a run is a pure
 * function of the task and the agent. `scriptedAgent(script)` builds one from a fixed list of 40
 * turns; `createSetuAgent()` is the script of the task itself; `createBaselineAgent()` plays the
 * same 40 turns the naive way — it re-reads *every* file on a read turn and rewrites the *whole*
 * file on an edit turn — so the two runs differ only in how much they read and write, which is
 * the quantity the plan's token claim is about.
 *
 * **The tokens.** Every turn is charged on the benchmark's own counter, `estimateTokens`
 * (`taskset.ts`, ceil(code points / 4), per document, not summed over a concatenation):
 *
 *   - read   — one estimate per file read, summed;
 *   - edit   — the patch the agent writes (`find` plus `replace`), or, for a whole-file rewrite
 *              (`wholeFile: true`, the baseline), the file as it stands after the edit;
 *   - check  — the check's output line;
 *   - ask    — the question plus the answer.
 *
 * **The checks.** A check is a named deterministic predicate over the workspace that returns a
 * verdict and the one line it would print. They are text-level, not the compiler's own gates: the
 * fixture is a workspace of Setu sources with no project around it. `AGENT_TASK_CHECKS` holds
 * them — `workspace-parses`, `type-has-currency`, `type-defaults-currency`, `tax-uses-currency`,
 * `discount-uses-currency`, `render-uses-currency`, `services-consistent`, `test-has-currency`,
 * `tests-pass`, `no-todo` and the composite `acceptance`. `tests-pass` is the honest one: it
 * reads the helpers the test file calls (`invoice.<name>(`) and requires a `pub fn <name>` for
 * each in the invoice type, so the script's check at turn 30 fails until the agent adds
 * `withCurrency` at turn 32 and passes at turn 34. The run records every check result; the report
 * counts them as they are.
 *
 * **The grader** (`gradeAgentRun`) reads the *final state* and nothing else:
 *
 *   1. every file in `expected` is byte-for-byte the expected content;
 *   2. every file not in `expected` is byte-for-byte the content it started with;
 *   3. every check in `requiredChecks` ran and its last result passed — a check that failed and
 *      was repaired passes, and a check that never ran fails the grade.
 *
 * It does not read the turn log, so two different scripts that leave the same workspace and run
 * the same checks are graded alike — the grader scores the outcome, the report scores the cost.
 *
 * **The report** (`buildAgentTaskReport`) carries the turns, the tokens (total and by kind), the
 * edits, the checks (total, passed, failed), the grade, the per-turn log, and — when a baseline
 * run is passed in — the baseline's tokens and the saving between them as a percentage of the
 * baseline. It carries no timestamp, no absolute path and no iteration over an unordered map, so
 * the same task and the same agents render to the same bytes on every run. `renderAgentTaskReport`
 * renders it as text, `renderAgentTaskReportJson` as JSON.
 *
 * API:
 *   - `loadAgentTask(directory)` — the fixture task (workspace and expected files) from disk;
 *   - `createAgentTask(files, expected)` — the same task from in-memory texts;
 *   - `validateAgentTask(task)` / `validateAgentScript(script)` — the problems, in order;
 *   - `agentTaskScript()` — the 40 turns of the task; `scriptedAgent(script)`,
 *     `createSetuAgent()`, `createBaselineAgent()` — the scripted agents;
 *   - `runAgentCheck(name, files)` / `agentCheckNames()` — one check, and their names;
 *   - `runAgentTask(task, agent, agentName?)` — play the 40 turns, return the run;
 *   - `gradeAgentRun(task, run)` — the grader's verdict on the final state;
 *   - `buildAgentTaskReport(task, run, grade, baseline?)` — the report;
 *   - `renderAgentTaskReport(report)` / `renderAgentTaskReportJson(report)` /
 *     `formatAgentTurn(record)` / `formatAgentTokens(tokens)` / `formatAgentGrade(grade)`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { estimateTokens } from "./taskset.js";

/** The task's id. */
export const AGENT_TASK_ID = "add-currency-field";

/** The task's title, in one line. */
export const AGENT_TASK_TITLE =
  "Add a currency field to Invoice, carry it through three services and cover it with a test";

/** The prompt the agent is given. The plan's 40-turn task, spelled out (OVR-009 / token-economy). */
export const AGENT_TASK_PROMPT =
  "Add a currency field to the Invoice type in types/invoice.setu, carry it through the three services (services/tax.setu, services/discount.setu, services/render.setu) so none of them formats the currency as the literal \"INR\" any more, and add a test for the field to tests/invoice.test.setu. Leave types/status.setu alone. Check your work as you go.";

/** The number of turns the task is worth. The benchmark is the 40-turn task of OVR-009. */
export const AGENT_TASK_TURNS = 40;

/** The schema version of the task and of its report. A change to either shape bumps this. */
export const AGENT_TASK_VERSION = 1;

/** The `kind` field the JSON report carries. */
export const AGENT_TASK_REPORT_KIND = "setu-agent-task-report";

/** The directory the fixture workspace lives in, relative to the repository root. */
export const AGENT_TASK_FIXTURE_DIRECTORY = "tests/fixtures/benchmark-agent-task";

/** The files the workspace starts with, in sorted order. */
export const AGENT_TASK_FILES: readonly string[] = [
  "services/discount.setu",
  "services/render.setu",
  "services/tax.setu",
  "tests/invoice.test.setu",
  "types/invoice.setu",
  "types/status.setu",
];

/** The files the task changes: every one of them is under `expected/` in the fixtures. */
export const AGENT_TASK_CHANGED_FILES: readonly string[] = [
  "services/discount.setu",
  "services/render.setu",
  "services/tax.setu",
  "tests/invoice.test.setu",
  "types/invoice.setu",
];

/** The checks the grader requires a run to have run and passed, in sorted order. */
export const AGENT_TASK_REQUIRED_CHECKS: readonly string[] = [
  "acceptance",
  "no-todo",
  "services-consistent",
  "test-has-currency",
  "tests-pass",
  "type-defaults-currency",
  "type-has-currency",
  "workspace-parses",
];

/** Every check name the benchmark knows, in sorted order. */
export const AGENT_TASK_CHECK_NAMES: readonly string[] = [
  "acceptance",
  "discount-uses-currency",
  "no-todo",
  "render-uses-currency",
  "services-consistent",
  "tax-uses-currency",
  "test-has-currency",
  "tests-pass",
  "type-defaults-currency",
  "type-has-currency",
  "workspace-parses",
];

/** The name the report gives the scripted agent of the task, and the naive baseline. */
export const AGENT_SETU_AGENT_NAME = "setu";
export const AGENT_BASELINE_AGENT_NAME = "baseline";

/** A workspace: the path of each file to its text. Keys are always read in sorted order. */
export type AgentWorkspaceFiles = Readonly<Record<string, string>>;

/** The four things an agent does in a turn. */
export type AgentTurnKind = "read" | "edit" | "check" | "ask";

/** A read turn: the agent pulls the files into its context. */
export interface ReadTurn {
  readonly turn: number;
  readonly kind: "read";
  readonly note: string;
  readonly paths: readonly string[];
}

/** An edit turn: the agent replaces one exact span of one file. */
export interface EditTurn {
  readonly turn: number;
  readonly kind: "edit";
  readonly note: string;
  readonly path: string;
  readonly find: string;
  readonly replace: string;
  /** When true the agent writes the whole file rather than sending a patch (the baseline). */
  readonly wholeFile?: boolean;
}

/** A check turn: the agent runs one named check over the workspace. */
export interface CheckTurn {
  readonly turn: number;
  readonly kind: "check";
  readonly note: string;
  readonly check: string;
}

/** An ask turn: the agent asks its user a question and gets a scripted answer. */
export interface AskTurn {
  readonly turn: number;
  readonly kind: "ask";
  readonly note: string;
  readonly question: string;
  readonly answer: string;
}

/** One turn of the benchmark. */
export type AgentTurn = ReadTurn | EditTurn | CheckTurn | AskTurn;

/** What a check turn or an error turn is recorded as: the four kinds, plus `error`. */
export type AgentTurnRecordKind = AgentTurnKind | "error";

/** What the agent is handed when it is asked for a turn. */
export interface AgentTurnRequest {
  /** The turn the runner is asking for, 1-based. */
  readonly turn: number;
  /** The number of turns the run has, always `task.turns`. */
  readonly totalTurns: number;
  /** The workspace as it stands before this turn, in sorted key order. */
  readonly files: AgentWorkspaceFiles;
  /** The turns that have already run, in order. */
  readonly previous: readonly AgentTurnRecord[];
}

/** A scripted agent: a pure function from the state of the run to the turn it plays. */
export type ScriptedAgent = (request: AgentTurnRequest) => AgentTurn;

/** One turn as the run recorded it. */
export interface AgentTurnRecord {
  readonly turn: number;
  readonly kind: AgentTurnRecordKind;
  readonly note: string;
  /** The tokens this turn was charged on the benchmark's counter. */
  readonly tokens: number;
  /** True when the turn did what it said: the files were read, the patch applied, the check
   *  passed. An ask turn is always ok. */
  readonly ok: boolean;
  readonly detail: string;
}

/** One check as the run recorded it. */
export interface AgentCheckResult {
  readonly turn: number;
  readonly name: string;
  readonly passed: boolean;
  readonly output: string;
}

/** The tokens of a run, in total and by the kind of turn that spent them. */
export interface AgentTokenTotals {
  readonly total: number;
  readonly read: number;
  readonly edit: number;
  readonly check: number;
  readonly ask: number;
}

/** One run of the task: the 40 turns, the workspace they leave, the tokens they spend. */
export interface AgentTaskRun {
  readonly taskId: string;
  /** The name of the agent that played the run (`setu`, `baseline`, or a caller's own). */
  readonly agent: string;
  readonly turns: number;
  readonly turnLog: readonly AgentTurnRecord[];
  /** The workspace after the last turn, in sorted key order. */
  readonly files: AgentWorkspaceFiles;
  readonly tokens: AgentTokenTotals;
  /** Every check the run ran, in the order it ran them. */
  readonly checks: readonly AgentCheckResult[];
  readonly editsApplied: number;
  readonly editsFailed: number;
  readonly reads: number;
  readonly asks: number;
}

/** One line of the grader's verdict. */
export interface AgentGradeCheck {
  readonly name: string;
  readonly kind: "expected" | "unchanged" | "check";
  readonly passed: boolean;
  readonly detail: string;
}

/** The grader's verdict on a run: the final state, and the required checks. */
export interface AgentTaskGrade {
  readonly taskId: string;
  readonly agent: string;
  readonly passed: boolean;
  readonly checks: readonly AgentGradeCheck[];
  readonly failures: readonly string[];
}

/** The benchmark task: the workspace, the prompt, the 40 turns and the expected final state. */
export interface AgentTask {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly turns: number;
  readonly files: AgentWorkspaceFiles;
  readonly expected: AgentWorkspaceFiles;
  readonly requiredChecks: readonly string[];
}

/** The outcome of one check over a workspace: the verdict and the line it prints. */
export interface AgentCheckOutcome {
  readonly passed: boolean;
  readonly output: string;
}

/** A named deterministic predicate over a workspace. */
export type AgentCheck = (files: AgentWorkspaceFiles) => AgentCheckOutcome;

// ---------------------------------------------------------------------------------------------
// The workspace

/** A workspace with its keys in sorted order, so every walk of it is the same walk. */
export function orderWorkspace(files: AgentWorkspaceFiles): AgentWorkspaceFiles {
  const ordered: Record<string, string> = {};
  for (const path of Object.keys(files).sort()) {
    const text = files[path];
    if (text !== undefined) ordered[path] = text;
  }
  return ordered;
}

/** The text of one file of the workspace, or `undefined` when the workspace has no such file. */
function fileText(files: AgentWorkspaceFiles, path: string): string | undefined {
  return files[path];
}

/** The lines a text has: a file that ends with a newline does not count the empty text after it. */
function countLines(text: string): number {
  if (text === "") return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** How many times `needle` occurs in `text` (0 when `needle` is empty). */
function countOccurrences(text: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let from = 0;
  for (;;) {
    const at = text.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
}

// ---------------------------------------------------------------------------------------------
// The checks

/** A workspace file must have its braces balanced and not be empty: the fixture is a source
 *  tree, and this is the one structural property a text-level check can hold it to. */
function bracesBalanced(text: string): boolean {
  let depth = 0;
  for (const char of text) {
    if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** `ok: <n> files parse`, or the first file that does not. */
function checkWorkspaceParses(files: AgentWorkspaceFiles): AgentCheckOutcome {
  const paths = Object.keys(files).sort();
  for (const path of paths) {
    const text = fileText(files, path) ?? "";
    if (text.trim() === "") return { passed: false, output: `error: ${path} is empty` };
    if (!bracesBalanced(text)) {
      return { passed: false, output: `error: ${path} has unbalanced braces` };
    }
  }
  return { passed: true, output: `ok: ${paths.length} files parse` };
}

/** The invoice type declares the field: one `currency: Text` line inside `struct Invoice`. */
function checkTypeHasCurrency(files: AgentWorkspaceFiles): AgentCheckOutcome {
  const text = fileText(files, "types/invoice.setu") ?? "";
  if (text === "") return { passed: false, output: "error: types/invoice.setu is missing" };
  if (/^\s+currency: Text\s*$/mu.test(text)) {
    return { passed: true, output: "ok: struct Invoice has currency: Text" };
  }
  return { passed: false, output: "error: struct Invoice has no currency: Text field" };
}

/** The type defaults the field: a `DEFAULT_CURRENCY` constant and the sample that uses it. */
function checkTypeDefaultsCurrency(files: AgentWorkspaceFiles): AgentCheckOutcome {
  const text = fileText(files, "types/invoice.setu") ?? "";
  if (text === "") return { passed: false, output: "error: types/invoice.setu is missing" };
  if (!text.includes('const DEFAULT_CURRENCY = "INR"')) {
    return { passed: false, output: "error: types/invoice.setu has no DEFAULT_CURRENCY constant" };
  }
  if (!text.includes("currency: DEFAULT_CURRENCY")) {
    return { passed: false, output: "error: sampleInvoice does not set currency: DEFAULT_CURRENCY" };
  }
  return { passed: true, output: "ok: sampleInvoice sets currency: DEFAULT_CURRENCY" };
}

/** One service formats the record's currency and no longer writes the literal `"INR"`. */
function serviceUsesCurrency(
  files: AgentWorkspaceFiles,
  path: string,
): AgentCheckOutcome {
  const text = fileText(files, path);
  if (text === undefined || text === "") {
    return { passed: false, output: `error: ${path} is missing` };
  }
  if (!text.includes("record.currency")) {
    return { passed: false, output: `error: ${path} does not format record.currency` };
  }
  if (text.includes('"INR"')) {
    return { passed: false, output: `error: ${path} still formats the literal "INR"` };
  }
  return { passed: true, output: `ok: ${path} formats record.currency` };
}

function checkTaxUsesCurrency(files: AgentWorkspaceFiles): AgentCheckOutcome {
  return serviceUsesCurrency(files, "services/tax.setu");
}

function checkDiscountUsesCurrency(files: AgentWorkspaceFiles): AgentCheckOutcome {
  return serviceUsesCurrency(files, "services/discount.setu");
}

function checkRenderUsesCurrency(files: AgentWorkspaceFiles): AgentCheckOutcome {
  return serviceUsesCurrency(files, "services/render.setu");
}

const SERVICES = ["services/discount.setu", "services/render.setu", "services/tax.setu"];

/** All three services carry the field. */
function checkServicesConsistent(files: AgentWorkspaceFiles): AgentCheckOutcome {
  const failing: string[] = [];
  for (const path of SERVICES) {
    if (!serviceUsesCurrency(files, path).passed) failing.push(path);
  }
  if (failing.length > 0) {
    return {
      passed: false,
      output: `error: ${failing.length} of 3 services do not format record.currency (${failing.join(", ")})`,
    };
  }
  return { passed: true, output: "ok: three services format record.currency" };
}

/** The test file covers the field. */
function checkTestHasCurrency(files: AgentWorkspaceFiles): AgentCheckOutcome {
  const text = fileText(files, "tests/invoice.test.setu");
  if (text === undefined || text === "") {
    return { passed: false, output: "error: tests/invoice.test.setu is missing" };
  }
  if (!text.includes("currency")) {
    return { passed: false, output: "error: tests/invoice.test.setu has no test of the field" };
  }
  if (!text.includes("withCurrency")) {
    return { passed: false, output: "error: the test does not build an invoice with a currency" };
  }
  return { passed: true, output: "ok: the test covers the currency field" };
}

/** The tests pass: every helper the test file calls on the invoice module is a `pub fn <name>`
 *  in the invoice type. Two spellings count — `invoice.<name>(` for a free function and
 *  `.<withSomething>(` for a builder. The one check that can fail after a test is added and pass
 *  again once the helper it calls exists. */
function checkTestsPass(files: AgentWorkspaceFiles): AgentCheckOutcome {
  const testFile = fileText(files, "tests/invoice.test.setu");
  if (testFile === undefined || testFile === "") {
    return { passed: false, output: "error: tests/invoice.test.setu is missing" };
  }
  const typeFile = fileText(files, "types/invoice.setu") ?? "";
  const called = new Set<string>();
  for (const match of testFile.matchAll(/invoice\.([a-z][A-Za-z0-9]*)\(/gu)) {
    const name = match[1];
    if (name !== undefined) called.add(name);
  }
  for (const match of testFile.matchAll(/\.(with[A-Z][A-Za-z0-9]*)\(/gu)) {
    const name = match[1];
    if (name !== undefined) called.add(name);
  }
  const missing = [...called]
    .sort()
    .filter((name) => !new RegExp(`pub fn ${name}\\(`, "u").test(typeFile));
  const first = missing[0];
  if (first !== undefined) {
    return {
      passed: false,
      output: `error: invoice.${first} is not defined in types/invoice.setu`,
    };
  }
  let tests = 0;
  for (const _match of testFile.matchAll(/^test "/gmu)) tests += 1;
  return { passed: true, output: `ok: ${tests} tests pass` };
}

/** No TODO is left anywhere in the workspace. */
function checkNoTodo(files: AgentWorkspaceFiles): AgentCheckOutcome {
  const paths = Object.keys(files).sort();
  for (const path of paths) {
    const text = fileText(files, path) ?? "";
    if (text.includes("TODO")) return { passed: false, output: `error: TODO left in ${path}` };
  }
  return { passed: true, output: `ok: no TODO in ${paths.length} files` };
}

/** Every acceptance check of the task, in one verdict. */
function checkAcceptance(files: AgentWorkspaceFiles): AgentCheckOutcome {
  const parts: readonly (readonly [string, AgentCheckOutcome])[] = [
    ["workspace-parses", checkWorkspaceParses(files)],
    ["type-has-currency", checkTypeHasCurrency(files)],
    ["type-defaults-currency", checkTypeDefaultsCurrency(files)],
    ["services-consistent", checkServicesConsistent(files)],
    ["test-has-currency", checkTestHasCurrency(files)],
    ["tests-pass", checkTestsPass(files)],
    ["no-todo", checkNoTodo(files)],
  ];
  const failing = parts.filter(([, outcome]) => !outcome.passed).map(([name]) => name);
  if (failing.length > 0) {
    return {
      passed: false,
      output: `error: ${failing.length} acceptance checks fail: ${failing.join(", ")}`,
    };
  }
  return {
    passed: true,
    output: "ok: the currency field is in the type, the three services and the test",
  };
}

/** Every check the benchmark knows, by name. */
export const AGENT_TASK_CHECKS: Readonly<Record<string, AgentCheck>> = {
  acceptance: checkAcceptance,
  "discount-uses-currency": checkDiscountUsesCurrency,
  "no-todo": checkNoTodo,
  "render-uses-currency": checkRenderUsesCurrency,
  "services-consistent": checkServicesConsistent,
  "tax-uses-currency": checkTaxUsesCurrency,
  "test-has-currency": checkTestHasCurrency,
  "tests-pass": checkTestsPass,
  "type-defaults-currency": checkTypeDefaultsCurrency,
  "type-has-currency": checkTypeHasCurrency,
  "workspace-parses": checkWorkspaceParses,
};

/** The names of the checks the benchmark knows, in sorted order. */
export function agentCheckNames(): readonly string[] {
  return AGENT_TASK_CHECK_NAMES;
}

/** Run one check by name. A name the benchmark does not know is a failed check whose output
 *  names it, never an exception: a run that asks for a check nobody wrote shows up in the report. */
export function runAgentCheck(name: string, files: AgentWorkspaceFiles): AgentCheckOutcome {
  const check = AGENT_TASK_CHECKS[name];
  if (check === undefined) {
    return { passed: false, output: `error: unknown check ${JSON.stringify(name)}` };
  }
  return check(files);
}

// ---------------------------------------------------------------------------------------------
// The task

/** Build the task from the texts of its files and its expected files. */
export function createAgentTask(
  files: AgentWorkspaceFiles,
  expected: AgentWorkspaceFiles,
): AgentTask {
  return {
    id: AGENT_TASK_ID,
    title: AGENT_TASK_TITLE,
    prompt: AGENT_TASK_PROMPT,
    turns: AGENT_TASK_TURNS,
    files: orderWorkspace(files),
    expected: orderWorkspace(expected),
    requiredChecks: AGENT_TASK_REQUIRED_CHECKS,
  };
}

/** Load the fixture task: the workspace files and the expected files, read from disk. */
export function loadAgentTask(directory: string): AgentTask {
  const files: Record<string, string> = {};
  for (const path of AGENT_TASK_FILES) {
    files[path] = readFileSync(join(directory, path), "utf8");
  }
  const expected: Record<string, string> = {};
  for (const path of AGENT_TASK_CHANGED_FILES) {
    expected[path] = readFileSync(join(directory, "expected", path), "utf8");
  }
  return createAgentTask(files, expected);
}

/** The problems with a task, in the order they are found; an empty list is a valid task. */
export function validateAgentTask(task: AgentTask): readonly string[] {
  const issues: string[] = [];
  if (task.id.trim() === "") issues.push("the task has no id");
  if (task.title.trim() === "") issues.push("the task has no title");
  if (task.prompt.trim() === "") issues.push("the task has no prompt");
  if (task.turns !== AGENT_TASK_TURNS) {
    issues.push(`the task is worth ${task.turns} turns, not the ${AGENT_TASK_TURNS} of the benchmark`);
  }
  if (Object.keys(task.files).length === 0) issues.push("the task has no workspace");
  for (const path of Object.keys(task.files).sort()) {
    if ((task.files[path] ?? "").trim() === "") issues.push(`the workspace file ${path} is empty`);
  }
  if (Object.keys(task.expected).length === 0) issues.push("the task has no expected files");
  for (const path of Object.keys(task.expected).sort()) {
    if (task.files[path] === undefined) {
      issues.push(`the expected file ${path} is not in the workspace`);
    }
    if ((task.expected[path] ?? "").trim() === "") issues.push(`the expected file ${path} is empty`);
    if (task.expected[path] === task.files[path]) {
      issues.push(`the expected file ${path} is the same as the one the task starts with`);
    }
  }
  if (task.requiredChecks.length === 0) issues.push("the task requires no check");
  for (const name of task.requiredChecks) {
    if (AGENT_TASK_CHECKS[name] === undefined) issues.push(`the required check ${name} does not exist`);
  }
  return issues;
}

/** The problems with a turn script, in the order they are found. A valid script has one turn per
 *  turn number from 1 to 40, every check it names exists, and every edit names a file, a non-empty
 *  `find` and a `replace` that differs from it. */
export function validateAgentScript(script: readonly AgentTurn[]): readonly string[] {
  const issues: string[] = [];
  if (script.length !== AGENT_TASK_TURNS) {
    issues.push(`the script has ${script.length} turns, not ${AGENT_TASK_TURNS}`);
  }
  const seen = new Set<number>();
  for (const turn of script) {
    const where = `turn ${turn.turn}`;
    if (!Number.isInteger(turn.turn) || turn.turn < 1 || turn.turn > AGENT_TASK_TURNS) {
      issues.push(`${where}: the turn number is not between 1 and ${AGENT_TASK_TURNS}`);
    }
    if (seen.has(turn.turn)) issues.push(`${where}: the turn number is used twice`);
    seen.add(turn.turn);
    if (turn.note.trim() === "") issues.push(`${where}: the turn has no note`);
    switch (turn.kind) {
      case "read":
        if (turn.paths.length === 0) issues.push(`${where}: the read names no file`);
        for (const path of turn.paths) {
          if (path.trim() === "") issues.push(`${where}: the read names an empty path`);
        }
        break;
      case "edit":
        if (turn.path.trim() === "") issues.push(`${where}: the edit names no file`);
        if (turn.find === "") issues.push(`${where}: the edit has an empty find`);
        if (turn.find === turn.replace) issues.push(`${where}: the edit replaces the text with itself`);
        break;
      case "check":
        if (AGENT_TASK_CHECKS[turn.check] === undefined) {
          issues.push(`${where}: unknown check ${JSON.stringify(turn.check)}`);
        }
        break;
      case "ask":
        if (turn.question.trim() === "") issues.push(`${where}: the ask has no question`);
        if (turn.answer.trim() === "") issues.push(`${where}: the ask has no answer`);
        break;
    }
  }
  for (let turn = 1; turn <= AGENT_TASK_TURNS; turn += 1) {
    if (!seen.has(turn)) issues.push(`turn ${turn}: the script has no turn for it`);
  }
  return issues;
}

// ---------------------------------------------------------------------------------------------
// The 40 turns

/** The 40 turns of the task: read the six files, ask the two questions, add the field to the
 *  type and default it, carry it through the three services, add the test, fail the tests once
 *  and repair them, then check the acceptance and hand back. */
export function agentTaskScript(): readonly AgentTurn[] {
  return [
    {
      turn: 1,
      kind: "read",
      note: "read the type the task changes",
      paths: ["types/invoice.setu"],
    },
    {
      turn: 2,
      kind: "read",
      note: "read the tax service",
      paths: ["services/tax.setu"],
    },
    {
      turn: 3,
      kind: "read",
      note: "read the discount service",
      paths: ["services/discount.setu"],
    },
    {
      turn: 4,
      kind: "read",
      note: "read the render service",
      paths: ["services/render.setu"],
    },
    {
      turn: 5,
      kind: "read",
      note: "read the invoice test",
      paths: ["tests/invoice.test.setu"],
    },
    {
      turn: 6,
      kind: "read",
      note: "read the status enum the services share, which the task leaves alone",
      paths: ["types/status.setu"],
    },
    {
      turn: 7,
      kind: "check",
      note: "the workspace parses before the change",
      check: "workspace-parses",
    },
    {
      turn: 8,
      kind: "ask",
      note: "ask which currency the field defaults to",
      question: "Which currency should the new currency field default to?",
      answer: "INR — add a DEFAULT_CURRENCY constant and default the field to it.",
    },
    {
      turn: 9,
      kind: "edit",
      note: "add the currency field to struct Invoice",
      path: "types/invoice.setu",
      find: "struct Invoice {\n  id: Text\n  customer: Text\n  amount: int\n  paid: bool\n}",
      replace:
        "struct Invoice {\n  id: Text\n  customer: Text\n  amount: int\n  currency: Text\n  paid: bool\n}",
    },
    {
      turn: 10,
      kind: "read",
      note: "read the type back after the edit",
      paths: ["types/invoice.setu"],
    },
    {
      turn: 11,
      kind: "check",
      note: "the type now declares the field",
      check: "type-has-currency",
    },
    {
      turn: 12,
      kind: "edit",
      note: "add the DEFAULT_CURRENCY constant",
      path: "types/invoice.setu",
      find: "const MAX_AMOUNT = 10_000_000\n",
      replace: 'const MAX_AMOUNT = 10_000_000\nconst DEFAULT_CURRENCY = "INR"\n',
    },
    {
      turn: 13,
      kind: "edit",
      note: "default the field in sampleInvoice",
      path: "types/invoice.setu",
      find: '  Invoice { id: "inv-0001", customer: "Acme", amount: 0, paid: false }',
      replace:
        '  Invoice { id: "inv-0001", customer: "Acme", amount: 0, currency: DEFAULT_CURRENCY, paid: false }',
    },
    {
      turn: 14,
      kind: "read",
      note: "read the type back after defaulting the field",
      paths: ["types/invoice.setu"],
    },
    {
      turn: 15,
      kind: "check",
      note: "the type defaults the field",
      check: "type-defaults-currency",
    },
    {
      turn: 16,
      kind: "edit",
      note: "carry the field through the tax service",
      path: "services/tax.setu",
      find: '  text = text.concat("INR ", formatInt(taxOn(record)))',
      replace: '  text = text.concat(record.currency, " ", formatInt(taxOn(record)))',
    },
    {
      turn: 17,
      kind: "read",
      note: "read the tax service back",
      paths: ["services/tax.setu"],
    },
    {
      turn: 18,
      kind: "check",
      note: "the tax service formats the record's currency",
      check: "tax-uses-currency",
    },
    {
      turn: 19,
      kind: "edit",
      note: "carry the field through the discount service",
      path: "services/discount.setu",
      find: '  text = text.concat("INR ", formatInt(discountOn(record, percent)))',
      replace: '  text = text.concat(record.currency, " ", formatInt(discountOn(record, percent)))',
    },
    {
      turn: 20,
      kind: "read",
      note: "read the discount service back",
      paths: ["services/discount.setu"],
    },
    {
      turn: 21,
      kind: "check",
      note: "the discount service formats the record's currency",
      check: "discount-uses-currency",
    },
    {
      turn: 22,
      kind: "edit",
      note: "carry the field through the render service",
      path: "services/render.setu",
      find: '  text = text.concat(" INR (", status.statusLabel(state), ")")',
      replace:
        '  text = text.concat(" ", record.currency, " (", status.statusLabel(state), ")")',
    },
    {
      turn: 23,
      kind: "read",
      note: "read the render service back",
      paths: ["services/render.setu"],
    },
    {
      turn: 24,
      kind: "check",
      note: "the render service formats the record's currency",
      check: "render-uses-currency",
    },
    {
      turn: 25,
      kind: "check",
      note: "all three services agree",
      check: "services-consistent",
    },
    {
      turn: 26,
      kind: "ask",
      note: "ask where the tests live and what shape they take",
      question: "Where do the billing tests live, and how is a test written?",
      answer:
        'tests/invoice.test.setu: a `test "<name>" { ... }` block with assertEqual, using invoice.sampleInvoice() for a record.',
    },
    {
      turn: 27,
      kind: "edit",
      note: "add the test of the currency field",
      path: "tests/invoice.test.setu",
      find:
        'test "the tax is a percent of the amount" {\n  let record = invoice.sampleInvoice().withAmount(1000)\n  assertEqual(tax.taxOn(record), 180)\n}\n',
      replace:
        'test "the tax is a percent of the amount" {\n  let record = invoice.sampleInvoice().withAmount(1000)\n  assertEqual(tax.taxOn(record), 180)\n}\n\ntest "an invoice carries a currency" {\n  let record = invoice.sampleInvoice().withCurrency("INR")\n  assertEqual(record.currency, "INR")\n}\n',
    },
    {
      turn: 28,
      kind: "read",
      note: "read the test file back",
      paths: ["tests/invoice.test.setu"],
    },
    {
      turn: 29,
      kind: "check",
      note: "the test covers the field",
      check: "test-has-currency",
    },
    {
      turn: 30,
      kind: "check",
      note: "run the tests — the new test calls withCurrency, which does not exist yet",
      check: "tests-pass",
    },
    {
      turn: 31,
      kind: "read",
      note: "read the type to find where the helper belongs",
      paths: ["types/invoice.setu"],
    },
    {
      turn: 32,
      kind: "edit",
      note: "add the withCurrency helper the test calls",
      path: "types/invoice.setu",
      find:
        "pub fn withAmount(invoice: Invoice, amount: int) -> Invoice {\n  invoice.withAmount(amount)\n}\n",
      replace:
        "pub fn withAmount(invoice: Invoice, amount: int) -> Invoice {\n  invoice.withAmount(amount)\n}\n\npub fn withCurrency(invoice: Invoice, currency: Text) -> Invoice {\n  invoice.withCurrency(currency)\n}\n",
    },
    {
      turn: 33,
      kind: "read",
      note: "read the type back after adding the helper",
      paths: ["types/invoice.setu"],
    },
    {
      turn: 34,
      kind: "check",
      note: "run the tests again — they pass now",
      check: "tests-pass",
    },
    {
      turn: 35,
      kind: "check",
      note: "no TODO was left behind",
      check: "no-todo",
    },
    {
      turn: 36,
      kind: "check",
      note: "the workspace still parses",
      check: "workspace-parses",
    },
    {
      turn: 37,
      kind: "read",
      note: "review the invoice type",
      paths: ["types/invoice.setu"],
    },
    {
      turn: 38,
      kind: "read",
      note: "review the render service",
      paths: ["services/render.setu"],
    },
    {
      turn: 39,
      kind: "check",
      note: "the whole acceptance, in one verdict",
      check: "acceptance",
    },
    {
      turn: 40,
      kind: "ask",
      note: "confirm the change is complete before handing back",
      question: "The change is complete. Should I hand it back now?",
      answer: "Yes — report the files changed and stop.",
    },
  ];
}

/** Build a scripted agent from a fixed list of turns. The agent answers turn N with the entry
 *  numbered N and throws for a turn the script does not have; it reads nothing else, so two runs
 *  of the same script play the same turns. */
export function scriptedAgent(script: readonly AgentTurn[]): ScriptedAgent {
  const byTurn = new Map<number, AgentTurn>();
  for (const turn of script) {
    if (!byTurn.has(turn.turn)) byTurn.set(turn.turn, turn);
  }
  return (request: AgentTurnRequest): AgentTurn => {
    const turn = byTurn.get(request.turn);
    if (turn === undefined) {
      throw new Error(`the scripted agent has no turn ${request.turn}`);
    }
    return turn;
  };
}

/** The agent of the task: the 40 turns of `agentTaskScript`. */
export function createSetuAgent(): ScriptedAgent {
  return scriptedAgent(agentTaskScript());
}

/** The naive baseline agent: it plays the same 40 turns and leaves the same workspace, but it
 *  re-reads every file of the workspace on each read turn and rewrites the whole file on each
 *  edit turn, which is the "reads files with a naive loop" run of OVR-009. The two runs are
 *  graded by the same grader; only the tokens differ. */
export function createBaselineAgent(
  script: readonly AgentTurn[] = agentTaskScript(),
  workspacePaths: readonly string[] = AGENT_TASK_FILES,
): ScriptedAgent {
  const inner = scriptedAgent(script);
  return (request: AgentTurnRequest): AgentTurn => {
    const turn = inner(request);
    if (turn.kind === "read") {
      return { ...turn, note: `${turn.note} (baseline: re-reads the whole workspace)`, paths: [...workspacePaths] };
    }
    if (turn.kind === "edit") {
      return { ...turn, note: `${turn.note} (baseline: rewrites the whole file)`, wholeFile: true };
    }
    return turn;
  };
}

// ---------------------------------------------------------------------------------------------
// The runner

/** The tokens of a list of turn records: the total and the four kinds. */
function totalTokens(records: readonly AgentTurnRecord[]): AgentTokenTotals {
  let read = 0;
  let edit = 0;
  let check = 0;
  let ask = 0;
  for (const record of records) {
    if (record.kind === "read") read += record.tokens;
    else if (record.kind === "edit") edit += record.tokens;
    else if (record.kind === "check") check += record.tokens;
    else if (record.kind === "ask") ask += record.tokens;
  }
  return { total: read + edit + check + ask, read, edit, check, ask };
}

/** Play the task's turns against the workspace and return what the run did.
 *
 * `task.turns` turns are played, one after another, from turn 1 to turn `task.turns`. Each turn
 * the agent is asked for its turn, the turn is applied to the workspace, and the result is
 * recorded. A turn that cannot be applied (a read of a file the workspace does not have, a patch
 * whose text is not in the file or occurs more than once, a check the benchmark does not know)
 * is recorded with `ok: false` and the reason, and the run goes on: the grader reads the final
 * state, so a patch that did not apply shows up as a file that is not what it should be.
 *
 * An agent that throws, or answers for a turn other than the one asked for, is recorded as an
 * `error` turn that changes nothing; the run still completes its 40 turns. */
export function runAgentTask(
  task: AgentTask,
  agent: ScriptedAgent,
  agentName: string = AGENT_SETU_AGENT_NAME,
): AgentTaskRun {
  let files: Record<string, string> = {};
  for (const path of Object.keys(task.files).sort()) {
    const text = task.files[path];
    if (text !== undefined) files[path] = text;
  }

  const turnLog: AgentTurnRecord[] = [];
  const checks: AgentCheckResult[] = [];
  let editsApplied = 0;
  let editsFailed = 0;
  let reads = 0;
  let asks = 0;

  for (let turn = 1; turn <= task.turns; turn += 1) {
    let played: AgentTurn | undefined;
    try {
      played = agent({ turn, totalTurns: task.turns, files: orderWorkspace(files), previous: turnLog });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      turnLog.push({
        turn,
        kind: "error",
        note: "the agent threw",
        tokens: 0,
        ok: false,
        detail: `error: ${reason}`,
      });
      continue;
    }
    if (played.turn !== turn) {
      turnLog.push({
        turn,
        kind: "error",
        note: played.note,
        tokens: 0,
        ok: false,
        detail: `error: the agent answered for turn ${played.turn} when the runner asked for turn ${turn}`,
      });
      continue;
    }

    switch (played.kind) {
      case "read": {
        let tokens = 0;
        let lines = 0;
        let missing = "";
        for (const path of played.paths) {
          const text = files[path];
          if (text === undefined) {
            missing = path;
            break;
          }
          tokens += estimateTokens(text);
          lines += countLines(text);
        }
        const ok = missing === "";
        if (ok) reads += 1;
        turnLog.push({
          turn,
          kind: "read",
          note: played.note,
          tokens: ok ? tokens : 0,
          ok,
          detail: ok
            ? `read ${played.paths.join(", ")} (${lines} lines, ${tokens} tokens)`
            : `error: ${missing} is not in the workspace`,
        });
        break;
      }
      case "edit": {
        const before = files[played.path];
        if (before === undefined) {
          editsFailed += 1;
          turnLog.push({
            turn,
            kind: "edit",
            note: played.note,
            tokens: estimateTokens(played.find) + estimateTokens(played.replace),
            ok: false,
            detail: `error: ${played.path} is not in the workspace`,
          });
          break;
        }
        const occurrences = countOccurrences(before, played.find);
        if (occurrences === 0) {
          editsFailed += 1;
          turnLog.push({
            turn,
            kind: "edit",
            note: played.note,
            tokens: estimateTokens(played.find) + estimateTokens(played.replace),
            ok: false,
            detail: `error: ${played.path}: the text to replace is not in the file`,
          });
          break;
        }
        if (occurrences > 1) {
          editsFailed += 1;
          turnLog.push({
            turn,
            kind: "edit",
            note: played.note,
            tokens: estimateTokens(played.find) + estimateTokens(played.replace),
            ok: false,
            detail: `error: ${played.path}: the text to replace occurs ${occurrences} times`,
          });
          break;
        }
        const after = before.replace(played.find, () => played.replace);
        files[played.path] = after;
        editsApplied += 1;
        const tokens =
          played.wholeFile === true
            ? estimateTokens(after)
            : estimateTokens(played.find) + estimateTokens(played.replace);
        turnLog.push({
          turn,
          kind: "edit",
          note: played.note,
          tokens,
          ok: true,
          detail:
            played.wholeFile === true
              ? `rewrote ${played.path} (${countLines(after)} lines, ${tokens} tokens)`
              : `patched ${played.path} (${tokens} tokens)`,
        });
        break;
      }
      case "check": {
        const outcome = runAgentCheck(played.check, orderWorkspace(files));
        const tokens = estimateTokens(outcome.output);
        checks.push({
          turn,
          name: played.check,
          passed: outcome.passed,
          output: outcome.output,
        });
        turnLog.push({
          turn,
          kind: "check",
          note: played.note,
          tokens,
          ok: outcome.passed,
          detail: outcome.output,
        });
        break;
      }
      case "ask": {
        asks += 1;
        const tokens = estimateTokens(played.question) + estimateTokens(played.answer);
        turnLog.push({
          turn,
          kind: "ask",
          note: played.note,
          tokens,
          ok: true,
          detail: `asked: ${played.question} -> ${played.answer}`,
        });
        break;
      }
    }
  }

  return {
    taskId: task.id,
    agent: agentName,
    turns: turnLog.length,
    turnLog,
    files: orderWorkspace(files),
    tokens: totalTokens(turnLog),
    checks,
    editsApplied,
    editsFailed,
    reads,
    asks,
  };
}

// ---------------------------------------------------------------------------------------------
// The grader

/** Grade a run on the state it left behind.
 *
 * Three things are checked, in this order: every file in `task.expected` is the expected content
 * byte for byte; every file the task starts with and does not expect to change is unchanged; and
 * every check in `task.requiredChecks` ran and its last result passed. The turn log is not read,
 * so two scripts that leave the same workspace are graded alike. */
export function gradeAgentRun(task: AgentTask, run: AgentTaskRun): AgentTaskGrade {
  const checks: AgentGradeCheck[] = [];
  const failures: string[] = [];

  for (const path of Object.keys(task.expected).sort()) {
    const expected = task.expected[path] ?? "";
    const actual = run.files[path];
    if (actual === undefined) {
      const detail = `${path} is missing from the final workspace`;
      checks.push({ name: `expected ${path}`, kind: "expected", passed: false, detail });
      failures.push(detail);
      continue;
    }
    if (actual === expected) {
      checks.push({
        name: `expected ${path}`,
        kind: "expected",
        passed: true,
        detail: `${path} is the expected content (${expected.length} chars)`,
      });
    } else {
      const detail = `${path} differs from the expected content (expected ${expected.length} chars, got ${actual.length} chars)`;
      checks.push({ name: `expected ${path}`, kind: "expected", passed: false, detail });
      failures.push(detail);
    }
  }

  for (const path of Object.keys(task.files).sort()) {
    if (task.expected[path] !== undefined) continue;
    const before = task.files[path] ?? "";
    const after = run.files[path];
    if (after === before) {
      checks.push({
        name: `unchanged ${path}`,
        kind: "unchanged",
        passed: true,
        detail: `${path} is unchanged`,
      });
    } else {
      const detail = `${path} changed but the task does not change it`;
      checks.push({ name: `unchanged ${path}`, kind: "unchanged", passed: false, detail });
      failures.push(detail);
    }
  }

  for (const name of task.requiredChecks) {
    let last: AgentCheckResult | undefined;
    for (const result of run.checks) {
      if (result.name === name) last = result;
    }
    if (last === undefined) {
      const detail = `check ${name} never ran`;
      checks.push({ name: `check ${name}`, kind: "check", passed: false, detail });
      failures.push(detail);
    } else if (last.passed) {
      checks.push({
        name: `check ${name}`,
        kind: "check",
        passed: true,
        detail: `check ${name} passed at turn ${last.turn}: ${last.output}`,
      });
    } else {
      const detail = `check ${name} failed at turn ${last.turn}: ${last.output}`;
      checks.push({ name: `check ${name}`, kind: "check", passed: false, detail });
      failures.push(detail);
    }
  }

  return {
    taskId: task.id,
    agent: run.agent,
    passed: failures.length === 0,
    checks,
    failures,
  };
}

// ---------------------------------------------------------------------------------------------
// The report

/** The baseline's side of the report: what the naive run cost and what it saved against it. */
export interface AgentTaskBaselineReport {
  readonly agent: string;
  readonly turns: number;
  readonly tokens: AgentTokenTotals;
  readonly edits: { readonly applied: number; readonly failed: number };
  readonly checks: { readonly total: number; readonly passed: number; readonly failed: number };
  readonly grade: { readonly passed: boolean; readonly failures: readonly string[] };
  /** The baseline's tokens less the run's: what the run did not spend. */
  readonly savedTokens: number;
  /** `savedTokens` as a percentage of the baseline's tokens, rounded to one decimal. */
  readonly savedPercent: number;
}

/** The report of one 40-turn run, and of its baseline when one was run. */
export interface AgentTaskReport {
  readonly kind: string;
  readonly version: number;
  readonly taskId: string;
  readonly title: string;
  readonly prompt: string;
  /** The turns the run played. */
  readonly turns: number;
  /** The turns the task is worth (`AGENT_TASK_TURNS`, 40). */
  readonly expectedTurns: number;
  readonly tokens: AgentTokenTotals;
  readonly edits: { readonly applied: number; readonly failed: number };
  readonly checks: { readonly total: number; readonly passed: number; readonly failed: number };
  readonly grade: { readonly passed: boolean; readonly failures: readonly string[] };
  readonly turnLog: readonly AgentTurnRecord[];
  readonly baseline: AgentTaskBaselineReport | null;
}

/** A value rounded to one decimal place, the way the benchmark reports a percentage. */
function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/** The checks of a run, counted as they happened. */
function countChecks(run: AgentTaskRun): {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
} {
  let passed = 0;
  for (const check of run.checks) {
    if (check.passed) passed += 1;
  }
  return { total: run.checks.length, passed, failed: run.checks.length - passed };
}

/** Build the report of a run, and of its baseline when one is given.
 *
 * `baseline` is the other run and its grade — the naive agent over the same task. The saving is
 * reported as measured and nothing else: no verdict against the plan's 55% claim is made here
 * (WP-043's report owns that verdict for the one-shot task set). */
export function buildAgentTaskReport(
  task: AgentTask,
  run: AgentTaskRun,
  grade: AgentTaskGrade,
  baseline: { readonly run: AgentTaskRun; readonly grade: AgentTaskGrade } | null = null,
): AgentTaskReport {
  let baselineReport: AgentTaskBaselineReport | null = null;
  if (baseline !== null) {
    const baselineTokens = baseline.run.tokens.total;
    const savedTokens = baselineTokens - run.tokens.total;
    baselineReport = {
      agent: baseline.run.agent,
      turns: baseline.run.turns,
      tokens: baseline.run.tokens,
      edits: { applied: baseline.run.editsApplied, failed: baseline.run.editsFailed },
      checks: countChecks(baseline.run),
      grade: { passed: baseline.grade.passed, failures: baseline.grade.failures },
      savedTokens,
      savedPercent: baselineTokens === 0 ? 0 : roundToTenth((savedTokens / baselineTokens) * 100),
    };
  }

  return {
    kind: AGENT_TASK_REPORT_KIND,
    version: AGENT_TASK_VERSION,
    taskId: task.id,
    title: task.title,
    prompt: task.prompt,
    turns: run.turns,
    expectedTurns: task.turns,
    tokens: run.tokens,
    edits: { applied: run.editsApplied, failed: run.editsFailed },
    checks: countChecks(run),
    grade: { passed: grade.passed, failures: grade.failures },
    turnLog: run.turnLog,
    baseline: baselineReport,
  };
}

// ---------------------------------------------------------------------------------------------
// The renderings

/** The tokens of a run on one line: `1234 tokens (read 800, edit 200, check 184, ask 50)`. */
export function formatAgentTokens(tokens: AgentTokenTotals): string {
  return `${tokens.total} tokens (read ${tokens.read}, edit ${tokens.edit}, check ${tokens.check}, ask ${tokens.ask})`;
}

/** One turn of the log on one line, fixed-width so the lines line up. */
export function formatAgentTurn(record: AgentTurnRecord): string {
  const turn = String(record.turn).padStart(2, "0");
  const kind = record.kind.padEnd(5, " ");
  const tokens = `${record.tokens} tokens`.padStart(12, " ");
  const status = record.ok ? "ok   " : "FAIL ";
  return `turn ${turn}  ${kind}  ${tokens}  ${status}  ${record.detail}`;
}

/** The grader's verdict on one line. */
export function formatAgentGrade(grade: AgentTaskGrade): string {
  if (grade.passed) return `grade: passed (${grade.checks.length} checks)`;
  return `grade: failed (${grade.failures.length} of ${grade.checks.length} checks): ${grade.failures.join("; ")}`;
}

/** The report as the text a terminal prints: the header, the totals, the checks, the grade, the
 *  baseline comparison when there is one, and the 40 turns. */
export function renderAgentTaskReport(report: AgentTaskReport): string {
  const lines: string[] = [];
  lines.push(`setu agent task benchmark v${String(report.version)} — ${report.taskId}`);
  lines.push(report.title);
  lines.push(`turns: ${report.turns} of ${report.expectedTurns}`);
  lines.push(`tokens: ${formatAgentTokens(report.tokens)}`);
  lines.push(`edits: ${report.edits.applied} applied, ${report.edits.failed} failed`);
  lines.push(
    `checks: ${report.checks.total} run, ${report.checks.passed} passed, ${report.checks.failed} failed`,
  );
  lines.push(
    report.grade.passed
      ? `grade: passed (${report.grade.failures.length} failures)`
      : `grade: failed (${report.grade.failures.length} failures): ${report.grade.failures.join("; ")}`,
  );
  if (report.baseline === null) {
    lines.push("baseline: none");
  } else {
    const baseline = report.baseline;
    lines.push(
      `baseline: ${baseline.agent}, ${baseline.turns} turns, ${formatAgentTokens(baseline.tokens)}, grade ${baseline.grade.passed ? "passed" : "failed"}`,
    );
    lines.push(
      `saving: ${baseline.savedTokens} tokens (${baseline.savedPercent.toFixed(1)}% of the baseline)`,
    );
  }
  lines.push("");
  lines.push("turns:");
  for (const record of report.turnLog) lines.push(formatAgentTurn(record));
  return `${lines.join("\n")}\n`;
}

/** The report as JSON: two-space indent, a trailing newline, sorted keys as built. */
export function renderAgentTaskReportJson(report: AgentTaskReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
