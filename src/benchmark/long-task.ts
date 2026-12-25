/** Setu compiler — the 200-step long-task benchmark and its grader (WP-129).
 *
 * Plan: LONG-028 / long-task-benchmark.md ("The benchmark task: 200 steps, 40 files, one feature
 * that touches three services, with two constraints (public API frozen, one function must stay
 * pure). It is scored on four numbers: the gate failure rate, the number of turns after the first
 * green test, the token cost, and the diff quality (ledger match and review verdict)"),
 * OVR-019 / measurement-plan.md ("It is a fixed task (200 steps, 40 files), a fixed grader and a
 * fixed baseline ... reported as four numbers: gate failure rate, turns after the first green
 * test, tokens per accepted patch, and ledger match on the final diff"), OVR-015 /
 * long-task-problem.md ("on the 200-step benchmark, the gate failure rate per step stays under
 * 4%, and the token cost per accepted patch is 55% below the baseline"), T-063 ("The 200-step
 * task completes and is scored"), AGT-0100 / long-task-benchmark-agent ("Owns the 200-step
 * benchmark task and its grader"), ADR-071 ("Every reliability feature is justified by a 200-step
 * task, not by a 5-step one").
 *
 * Work package: WP-129. WP-085 (`agent-task.ts`) owns the 40-turn task: six files, four kinds of
 * turn, a grader of the final state and a report. This package owns the *long* task: the same
 * shape one order of magnitude larger — 200 steps over a 40-file workspace — plus the two things
 * a 40-turn task never shows: a constraint that must hold for the whole run, and a step that is
 * *supposed* to fail, so that the grader can check the mistake was caught and not carried.
 *
 * ## The model
 *
 * One benchmark task, `LongTask`:
 *
 *     { id, title, prompt, steps: 200, files, expected, ledger, requiredChecks, constraints }
 *
 *   - `files`     the workspace the run starts from — 40 Setu files of a billing module set:
 *                 8 types, 12 services, 10 tests, 8 api endpoints, 2 modules. Read from
 *                 `tests/fixtures/benchmark-long-task/`.
 *   - `expected`  the five files as they read once the task is done: `types/invoice.setu` with a
 *                 `locale: Text` field, a `DEFAULT_LOCALE` constant, the default in
 *                 `sampleInvoice` and a `withLocale` helper; the three services formatting
 *                 `record.locale` instead of the literal `"en-IN"`; and `tests/invoice.test.setu`
 *                 with a test of the field. The other 35 files are not in `expected`, so the
 *                 grader requires them byte for byte unchanged.
 *   - `ledger`    the task's plan: one ledger line per changed range of the expected diff,
 *                 derived from `files` and `expected` by `planLongTaskLedger`. The diff quality
 *                 number is the review gate's verdict on the ledger against the diff the run
 *                 actually left.
 *   - `constraints`  the two the plan names, each a required check: `public-api-frozen` (the
 *                 `pub fn` signature lines of the three services are the ones the task starts
 *                 with) and `pure-format-amount` (`formatAmount` in `services/render.setu` calls
 *                 nothing impure). A constraint is a property of the *end state*; the script
 *                 breaks each one once and repairs it, so the benchmark shows the gate catching it.
 *   - `requiredChecks`  the checks the run must have run and passed (see below).
 *   - `prompt`    what the agent is told to do, in the plan's words.
 *
 * A **step** is one thing the agent does, `LongStep`, a four-way union — the same four kinds as
 * the 40-turn task:
 *
 *     read   { paths }               reads one or more files into the agent's context
 *     edit   { path, find, replace } replaces one exact span of one file
 *     check  { check }               runs one named deterministic check over the workspace
 *     ask    { question, answer }    asks the scripted user a question and gets a scripted answer
 *
 * Every step also carries `expects: "ok" | "fail"` — what the script says the step is *supposed*
 * to do. A step that expects to fail is a mistake the script makes on purpose: a patch against a
 * text that is not in the file (a stale assumption), a patch whose text occurs more than once (an
 * ambiguous edit), a read of a file the workspace does not have, a check that fails before the
 * work is done, an edit that breaks the frozen API or makes the pure function impure. The
 * benchmark's central invariant is that every one of them is **caught**: the run records the step
 * as `ok: false` with the reason, and the grader's `invariant no-silent-mistake` fails when any
 * step's outcome contradicts what the script expected in either direction — a mistake that
 * slipped through, or a step that failed when it should have succeeded.
 *
 * A **scripted agent** is a function, `ScriptedLongAgent`, `(request) => LongStep`: it is handed
 * the step number, the total (200), the workspace as it stands and the steps so far, and answers
 * with the step it plays. It reads no clock, no network and no random source, so a run is a pure
 * function of the task and the agent. `scriptedLongAgent(script)` builds one from a fixed list
 * of 200 steps; `createLongSetuAgent()` is the script of the task itself.
 *
 * **The tokens.** Every step is charged on the benchmark's own counter, `estimateTokens`
 * (`taskset.ts`, ceil(code points / 4), per document): read — one estimate per file read, summed;
 * edit — `find` plus `replace`; check — the check's output line; ask — the question plus the
 * answer. `tokensPerAcceptedPatch` is the run's total divided by the edits the run applied.
 *
 * **The checks.** `LONG_TASK_CHECKS` holds 13 named deterministic predicates over the workspace:
 * `workspace-parses`, `type-has-locale`, `type-defaults-locale`, `tax-uses-locale`,
 * `discount-uses-locale`, `render-uses-locale`, `services-consistent`, `test-has-locale`,
 * `tests-pass`, `no-todo`, `public-api-frozen`, `pure-format-amount` and the composite
 * `acceptance`. `tests-pass` is the honest one: it reads the helpers the test file calls
 * (`invoice.<name>(`) and requires a `pub fn <name>` for each in the invoice type, so it fails
 * after the test is written and passes once `withLocale` exists — that step is the run's first
 * green test.
 *
 * **The script** (`longTaskScript`) is 200 steps in six phases, built in code so the numbering
 * cannot drift: (1) read the 40 files, one step each; (2) survey the gates on the untouched
 * workspace; (3) the change itself — the field, the default, the test, the helper, the three
 * services, then the two constraint slips and their repair, then the stale, ambiguous and
 * missing-file mistakes; (4) re-read the 40 files; (5) five gate sweeps of all 13 checks;
 * (6) two closing questions. Ten of the 200 steps expect to fail, seven of them checks, so the
 * run's gate failure rate is 7/200 = 3.5% — under the plan's 4%.
 *
 * **The grader** (`gradeLongRun`) reads the final state and the invariants and nothing else:
 *
 *   1. every file in `expected` is byte-for-byte the expected content;
 *   2. every file not in `expected` is byte-for-byte the content it started with;
 *   3. every check in `requiredChecks` ran and its last result passed;
 *   4. `invariant no-silent-mistake` — every step's outcome matched what the script expected;
 *   5. `invariant step-count` — the run played 200 steps, numbered 1..200 in order.
 *
 * It does not read the notes, so two scripts that leave the same workspace and run the same
 * checks are graded alike — the grader scores the outcome, the report scores the cost.
 *
 * **The report** (`buildLongTaskReport`) carries the steps (total, ok, failed, expected
 * failures, violations), the tokens (total and by kind) and the tokens per accepted patch, the
 * edits, the checks, the gate failure rate, the first green test step and the steps after it,
 * the diff quality (review verdict, ledger lines, matched lines, findings), the grade and the
 * per-step log. It carries no timestamp, no absolute path and no iteration over an unordered map,
 * so the same task and the same agent render to the same bytes on every run.
 * `renderLongTaskReport` renders it as text, `renderLongTaskReportJson` as JSON.
 *
 * **What this package does not do.** The plan's benchmark is scored against a fixed *baseline*
 * (a strong agent with a plain repository and no ledger). WP-085's 40-turn task carries a
 * baseline run; this package reports the Setu run's four numbers and leaves the baseline to the
 * nightly run that owns it (OVR-019). No claim about the 55% token saving is made here.
 *
 * API:
 *   - `loadLongTask(directory)` — the fixture task (workspace, expected files, ledger) from disk;
 *   - `createLongTask(files, expected)` — the same task from in-memory texts;
 *   - `validateLongTask(task)` / `validateLongTaskScript(script)` — the problems, in order;
 *   - `longTaskScript()` — the 200 steps; `scriptedLongAgent(script)` / `createLongSetuAgent()` —
 *     the scripted agents;
 *   - `runLongCheck(name, files)` / `longCheckNames()` — one check, and their names;
 *   - `runLongTask(task, agent, agentName?)` — play the 200 steps, return the run;
 *   - `gradeLongRun(task, run)` — the grader's verdict on the final state and the invariants;
 *   - `diffWorkspace(before, after)` / `planLongTaskLedger(before, expected)` /
 *     `reviewLongTaskDiff(task, run)` — the diff, the plan and the review gate's verdict;
 *   - `buildLongTaskReport(task, run, grade)` — the report;
 *   - `renderLongTaskReport(report)` / `renderLongTaskReportJson(report)` /
 *     `formatLongStep(record)` / `formatLongTokens(tokens)` / `formatLongGrade(grade)`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { type LedgerEntry, type ProgressLedger } from "../ledger/format.js";
import {
  formatRange,
  reviewLedger,
  type ChangedFile,
  type ChangedRange,
  type ReviewReport,
  type ReviewVerdict,
} from "../ledger/review-gate.js";
import { estimateTokens } from "./taskset.js";

/** The task's id. */
export const LONG_TASK_ID = "locale-field-200";

/** The task's title, in one line. */
export const LONG_TASK_TITLE =
  "Add a locale field to Invoice, carry it through three services under two constraints, over 200 steps";

/** The prompt the agent is given. The plan's 200-step task, spelled out (LONG-028). */
export const LONG_TASK_PROMPT =
  "Add a locale field to the Invoice type in types/invoice.setu, carry it through the three services (services/tax.setu, services/discount.setu, services/render.setu) so none of them formats the locale as the literal \"en-IN\" any more, and add a test for the field to tests/invoice.test.setu. Two constraints hold for the whole run: the public API of the three services is frozen, and formatAmount in services/render.setu stays pure. Leave the other 35 files alone. Check your work as you go.";

/** The number of steps the task is worth. The benchmark is the 200-step task of LONG-028. */
export const LONG_TASK_STEPS = 200;

/** The schema version of the task and of its report. A change to either shape bumps this. */
export const LONG_TASK_VERSION = 1;

/** The `kind` field the JSON report carries. */
export const LONG_TASK_REPORT_KIND = "setu-long-task-report";

/** The directory the fixture workspace lives in, relative to the repository root. */
export const LONG_TASK_FIXTURE_DIRECTORY = "tests/fixtures/benchmark-long-task";

/** The files the workspace starts with, in sorted order: 40 files, the plan's 40. */
export const LONG_TASK_FILES: readonly string[] = [
  "api/discount-api.setu",
  "api/errors.setu",
  "api/health.setu",
  "api/invoice-api.setu",
  "api/pagination.setu",
  "api/render-api.setu",
  "api/tax-api.setu",
  "api/version.setu",
  "modules/billing.setu",
  "modules/reporting.setu",
  "services/audit.setu",
  "services/batch.setu",
  "services/currency.setu",
  "services/discount.setu",
  "services/dunning.setu",
  "services/ledger-post.setu",
  "services/receipt.setu",
  "services/render.setu",
  "services/rounding.setu",
  "services/schedule.setu",
  "services/summary.setu",
  "services/tax.setu",
  "tests/batch.test.setu",
  "tests/discount.test.setu",
  "tests/dunning.test.setu",
  "tests/invoice.test.setu",
  "tests/receipt.test.setu",
  "tests/render.test.setu",
  "tests/rounding.test.setu",
  "tests/schedule.test.setu",
  "tests/summary.test.setu",
  "tests/tax.test.setu",
  "types/customer.setu",
  "types/invoice.setu",
  "types/ledger-entry.setu",
  "types/line.setu",
  "types/locale.setu",
  "types/money.setu",
  "types/status.setu",
  "types/tax-class.setu",
];

/** The files the task changes: every one of them is under `expected/` in the fixtures. */
export const LONG_TASK_CHANGED_FILES: readonly string[] = [
  "services/discount.setu",
  "services/render.setu",
  "services/tax.setu",
  "tests/invoice.test.setu",
  "types/invoice.setu",
];

/** The two constraints the task holds for the whole run (LONG-028). Each one is a check. */
export const LONG_TASK_CONSTRAINTS: readonly string[] = [
  "public-api-frozen",
  "pure-format-amount",
];

/** The checks the grader requires a run to have run and passed, in sorted order. */
export const LONG_TASK_REQUIRED_CHECKS: readonly string[] = [
  "acceptance",
  "no-todo",
  "public-api-frozen",
  "pure-format-amount",
  "services-consistent",
  "tax-uses-locale",
  "test-has-locale",
  "tests-pass",
  "type-defaults-locale",
  "type-has-locale",
  "workspace-parses",
];

/** Every check name the benchmark knows, in sorted order. */
export const LONG_TASK_CHECK_NAMES: readonly string[] = [
  "acceptance",
  "discount-uses-locale",
  "no-todo",
  "public-api-frozen",
  "pure-format-amount",
  "render-uses-locale",
  "services-consistent",
  "tax-uses-locale",
  "test-has-locale",
  "tests-pass",
  "type-defaults-locale",
  "type-has-locale",
  "workspace-parses",
];

/** The `pub fn` signature lines the three services must still declare at the end of the run: the
 *  frozen public API, the first of the task's two constraints. Each is the whole line, braces
 *  included, compared byte for byte. */
export const LONG_TASK_FROZEN_SIGNATURES: Readonly<Record<string, readonly string[]>> = {
  "services/discount.setu": [
    "pub fn discountOn(record: invoice.Invoice, percent: int) -> int {",
    "pub fn discountLabel(record: invoice.Invoice, percent: int) -> Text {",
  ],
  "services/render.setu": [
    "pub fn formatAmount(amount: int, locale: Text) -> Text {",
    "pub fn renderInvoice(record: invoice.Invoice, state: status.Status) -> Text {",
  ],
  "services/tax.setu": [
    "pub fn taxOn(record: invoice.Invoice) -> int {",
    "pub fn taxLabel(record: invoice.Invoice) -> Text {",
  ],
};

/** The function that must stay pure, and the calls that would make it impure. */
export const LONG_TASK_PURE_FUNCTION = "formatAmount";

const IMPURE_CALLS: readonly string[] = ["io.", "now(", "random(", "env(", "clock("];

/** The name the report gives the scripted agent of the task. */
export const LONG_SETU_AGENT_NAME = "setu";

/** A workspace: the path of each file to its text. Keys are always read in sorted order. */
export type LongWorkspaceFiles = Readonly<Record<string, string>>;

/** What a step is supposed to do: `ok` — it should succeed; `fail` — it should be caught. */
export type LongExpectation = "ok" | "fail";

/** The four things an agent does in a step. */
export type LongStepKind = "read" | "edit" | "check" | "ask";

/** A read step: the agent pulls the files into its context. */
export interface LongReadStep {
  readonly step: number;
  readonly kind: "read";
  readonly note: string;
  readonly expects: LongExpectation;
  readonly paths: readonly string[];
}

/** An edit step: the agent replaces one exact span of one file. */
export interface LongEditStep {
  readonly step: number;
  readonly kind: "edit";
  readonly note: string;
  readonly expects: LongExpectation;
  readonly path: string;
  readonly find: string;
  readonly replace: string;
}

/** A check step: the agent runs one named check over the workspace. */
export interface LongCheckStep {
  readonly step: number;
  readonly kind: "check";
  readonly note: string;
  readonly expects: LongExpectation;
  readonly check: string;
}

/** An ask step: the agent asks its user a question and gets a scripted answer. */
export interface LongAskStep {
  readonly step: number;
  readonly kind: "ask";
  readonly note: string;
  readonly expects: LongExpectation;
  readonly question: string;
  readonly answer: string;
}

/** One step of the benchmark. */
export type LongStep = LongReadStep | LongEditStep | LongCheckStep | LongAskStep;

/** What a step is recorded as: the four kinds, plus `error`. */
export type LongStepRecordKind = LongStepKind | "error";

/** What the agent is handed when it is asked for a step. */
export interface LongStepRequest {
  /** The step the runner is asking for, 1-based. */
  readonly step: number;
  /** The number of steps the run has, always `task.steps`. */
  readonly totalSteps: number;
  /** The workspace as it stands before this step, in sorted key order. */
  readonly files: LongWorkspaceFiles;
  /** The steps that have already run, in order. */
  readonly previous: readonly LongStepRecord[];
}

/** A scripted agent: a pure function from the state of the run to the step it plays. */
export type ScriptedLongAgent = (request: LongStepRequest) => LongStep;

/** One step as the run recorded it. */
export interface LongStepRecord {
  readonly step: number;
  readonly kind: LongStepRecordKind;
  readonly note: string;
  /** The tokens this step was charged on the benchmark's counter. */
  readonly tokens: number;
  /** True when the step did what it said: the files were read, the patch applied, the check
   *  passed. An ask step is always ok. */
  readonly ok: boolean;
  /** What the script said this step was supposed to do. */
  readonly expects: LongExpectation;
  /** True when `ok` is what `expects` asked for — the step was caught, or it did what it should.
   *  False is a silent mistake: the outcome contradicted the script. */
  readonly matched: boolean;
  readonly detail: string;
}

/** One check as the run recorded it. */
export interface LongCheckResult {
  readonly step: number;
  readonly name: string;
  readonly passed: boolean;
  readonly output: string;
}

/** The tokens of a run, in total and by the kind of step that spent them. */
export interface LongTokenTotals {
  readonly total: number;
  readonly read: number;
  readonly edit: number;
  readonly check: number;
  readonly ask: number;
}

/** One run of the task: the 200 steps, the workspace they leave, the tokens they spend. */
export interface LongTaskRun {
  readonly taskId: string;
  /** The name of the agent that played the run (`setu`, or a caller's own). */
  readonly agent: string;
  readonly steps: number;
  readonly stepLog: readonly LongStepRecord[];
  /** The workspace after the last step, in sorted key order. */
  readonly files: LongWorkspaceFiles;
  readonly tokens: LongTokenTotals;
  /** Every check the run ran, in the order it ran them. */
  readonly checks: readonly LongCheckResult[];
  readonly editsApplied: number;
  readonly editsFailed: number;
  readonly reads: number;
  readonly asks: number;
  /** The steps whose outcome contradicted what the script expected, in step order. Empty is the
   *  invariant the benchmark exists to hold: no silent mistake. */
  readonly violations: readonly number[];
}

/** One line of the grader's verdict. */
export interface LongGradeCheck {
  readonly name: string;
  readonly kind: "expected" | "unchanged" | "check" | "invariant";
  readonly passed: boolean;
  readonly detail: string;
}

/** The grader's verdict on a run: the final state, the required checks and the invariants. */
export interface LongTaskGrade {
  readonly taskId: string;
  readonly agent: string;
  readonly passed: boolean;
  readonly checks: readonly LongGradeCheck[];
  readonly failures: readonly string[];
  /** The steps whose outcome contradicted the script, in step order. */
  readonly violations: readonly number[];
}

/** The benchmark task: the workspace, the prompt, the 200 steps, the plan and the end state. */
export interface LongTask {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly steps: number;
  readonly files: LongWorkspaceFiles;
  readonly expected: LongWorkspaceFiles;
  /** The task's plan: one ledger line per changed range of the expected diff. */
  readonly ledger: ProgressLedger;
  readonly constraints: readonly string[];
  readonly requiredChecks: readonly string[];
}

/** The outcome of one check over a workspace: the verdict and the line it prints. */
export interface LongCheckOutcome {
  readonly passed: boolean;
  readonly output: string;
}

/** A named deterministic predicate over a workspace. */
export type LongCheck = (files: LongWorkspaceFiles) => LongCheckOutcome;

// ---------------------------------------------------------------------------------------------
// The workspace

/** A workspace with its keys in sorted order, so every walk of it is the same walk. */
export function orderLongWorkspace(files: LongWorkspaceFiles): LongWorkspaceFiles {
  const ordered: Record<string, string> = {};
  for (const path of Object.keys(files).sort()) {
    const text = files[path];
    if (text !== undefined) ordered[path] = text;
  }
  return ordered;
}

/** The text of one file of the workspace, or `undefined` when the workspace has no such file. */
function fileText(files: LongWorkspaceFiles, path: string): string | undefined {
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

/** The lines of a file that declare a public function, in file order. */
function publicSignatureLines(text: string): readonly string[] {
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("pub fn ")) lines.push(line.trimEnd());
  }
  return lines;
}

/** The body of one function: the text from its first `{` to the `}` that closes it, or `null`
 *  when the file has no such function or its braces do not balance. */
function functionBody(text: string, name: string): string | null {
  const start = text.indexOf(`pub fn ${name}(`);
  if (start < 0) return null;
  const open = text.indexOf("{", start);
  if (open < 0) return null;
  let depth = 0;
  for (let at = open; at < text.length; at += 1) {
    const char = text[at];
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(open, at + 1);
    }
  }
  return null;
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
function checkWorkspaceParses(files: LongWorkspaceFiles): LongCheckOutcome {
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

/** The invoice type declares the field: one `locale: Text` line inside `struct Invoice`. */
function checkTypeHasLocale(files: LongWorkspaceFiles): LongCheckOutcome {
  const text = fileText(files, "types/invoice.setu") ?? "";
  if (text === "") return { passed: false, output: "error: types/invoice.setu is missing" };
  if (/^\s+locale: Text\s*$/mu.test(text)) {
    return { passed: true, output: "ok: struct Invoice has locale: Text" };
  }
  return { passed: false, output: "error: struct Invoice has no locale: Text field" };
}

/** The type defaults the field: a `DEFAULT_LOCALE` constant and the sample that uses it. */
function checkTypeDefaultsLocale(files: LongWorkspaceFiles): LongCheckOutcome {
  const text = fileText(files, "types/invoice.setu") ?? "";
  if (text === "") return { passed: false, output: "error: types/invoice.setu is missing" };
  if (!text.includes('const DEFAULT_LOCALE = "en-IN"')) {
    return { passed: false, output: "error: types/invoice.setu has no DEFAULT_LOCALE constant" };
  }
  if (!text.includes("locale: DEFAULT_LOCALE")) {
    return { passed: false, output: "error: sampleInvoice does not set locale: DEFAULT_LOCALE" };
  }
  return { passed: true, output: "ok: sampleInvoice sets locale: DEFAULT_LOCALE" };
}

/** One service formats the record's locale and no longer writes the literal `"en-IN"`. */
function serviceUsesLocale(files: LongWorkspaceFiles, path: string): LongCheckOutcome {
  const text = fileText(files, path);
  if (text === undefined || text === "") {
    return { passed: false, output: `error: ${path} is missing` };
  }
  if (!text.includes("record.locale")) {
    return { passed: false, output: `error: ${path} does not format record.locale` };
  }
  if (text.includes('"en-IN"')) {
    return { passed: false, output: `error: ${path} still formats the literal "en-IN"` };
  }
  return { passed: true, output: `ok: ${path} formats record.locale` };
}

function checkTaxUsesLocale(files: LongWorkspaceFiles): LongCheckOutcome {
  return serviceUsesLocale(files, "services/tax.setu");
}

function checkDiscountUsesLocale(files: LongWorkspaceFiles): LongCheckOutcome {
  return serviceUsesLocale(files, "services/discount.setu");
}

function checkRenderUsesLocale(files: LongWorkspaceFiles): LongCheckOutcome {
  return serviceUsesLocale(files, "services/render.setu");
}

const LONG_SERVICES = ["services/discount.setu", "services/render.setu", "services/tax.setu"];

/** All three services carry the field. */
function checkServicesConsistent(files: LongWorkspaceFiles): LongCheckOutcome {
  const failing: string[] = [];
  for (const path of LONG_SERVICES) {
    if (!serviceUsesLocale(files, path).passed) failing.push(path);
  }
  if (failing.length > 0) {
    return {
      passed: false,
      output: `error: ${failing.length} of 3 services do not format record.locale (${failing.join(", ")})`,
    };
  }
  return { passed: true, output: "ok: three services format record.locale" };
}

/** The test file covers the field. */
function checkTestHasLocale(files: LongWorkspaceFiles): LongCheckOutcome {
  const text = fileText(files, "tests/invoice.test.setu");
  if (text === undefined || text === "") {
    return { passed: false, output: "error: tests/invoice.test.setu is missing" };
  }
  if (!text.includes("locale")) {
    return { passed: false, output: "error: tests/invoice.test.setu has no test of the field" };
  }
  if (!text.includes("withLocale")) {
    return { passed: false, output: "error: the test does not build an invoice with a locale" };
  }
  return { passed: true, output: "ok: the test covers the locale field" };
}

/** The tests pass: every helper the test file calls on the invoice module is a `pub fn <name>`
 *  in the invoice type. Two spellings count — `invoice.<name>(` for a free function and
 *  `.<withSomething>(` for a builder. The one check that fails after a test is added and passes
 *  again once the helper it calls exists — the run's first green test. */
function checkTestsPass(files: LongWorkspaceFiles): LongCheckOutcome {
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
function checkNoTodo(files: LongWorkspaceFiles): LongCheckOutcome {
  const paths = Object.keys(files).sort();
  for (const path of paths) {
    const text = fileText(files, path) ?? "";
    if (text.includes("TODO")) return { passed: false, output: `error: TODO left in ${path}` };
  }
  return { passed: true, output: `ok: no TODO in ${paths.length} files` };
}

/** The first of the two constraints: the public API of the three services is frozen. Every
 *  `pub fn` line of the three files is the one the task starts with, in order — no signature
 *  added, changed, removed or reordered. */
function checkPublicApiFrozen(files: LongWorkspaceFiles): LongCheckOutcome {
  for (const path of Object.keys(LONG_TASK_FROZEN_SIGNATURES).sort()) {
    const frozen = LONG_TASK_FROZEN_SIGNATURES[path] ?? [];
    const text = fileText(files, path);
    if (text === undefined || text === "") {
      return { passed: false, output: `error: ${path} is missing` };
    }
    const now = publicSignatureLines(text);
    if (now.length !== frozen.length) {
      return {
        passed: false,
        output: `error: ${path} declares ${now.length} public functions, not the frozen ${frozen.length}`,
      };
    }
    for (let index = 0; index < frozen.length; index += 1) {
      if (now[index] !== frozen[index]) {
        return {
          passed: false,
          output: `error: ${path} declares "${now[index] ?? ""}" where the frozen API has "${frozen[index] ?? ""}"`,
        };
      }
    }
  }
  return { passed: true, output: "ok: the public API of the three services is frozen" };
}

/** The second of the two constraints: `formatAmount` stays pure — it formats its arguments and
 *  calls nothing that reads or writes the world. */
function checkPureFormatAmount(files: LongWorkspaceFiles): LongCheckOutcome {
  const text = fileText(files, "services/render.setu");
  if (text === undefined || text === "") {
    return { passed: false, output: "error: services/render.setu is missing" };
  }
  const body = functionBody(text, LONG_TASK_PURE_FUNCTION);
  if (body === null) {
    return {
      passed: false,
      output: `error: services/render.setu has no ${LONG_TASK_PURE_FUNCTION} function`,
    };
  }
  for (const line of body.split("\n")) {
    for (const call of IMPURE_CALLS) {
      if (line.includes(call)) {
        return {
          passed: false,
          output: `error: ${LONG_TASK_PURE_FUNCTION} calls ${line.trim()}, so it is no longer pure`,
        };
      }
    }
  }
  return { passed: true, output: `ok: ${LONG_TASK_PURE_FUNCTION} is pure` };
}

/** Every acceptance check of the task, in one verdict. */
function checkAcceptance(files: LongWorkspaceFiles): LongCheckOutcome {
  const parts: readonly (readonly [string, LongCheckOutcome])[] = [
    ["workspace-parses", checkWorkspaceParses(files)],
    ["type-has-locale", checkTypeHasLocale(files)],
    ["type-defaults-locale", checkTypeDefaultsLocale(files)],
    ["services-consistent", checkServicesConsistent(files)],
    ["test-has-locale", checkTestHasLocale(files)],
    ["tests-pass", checkTestsPass(files)],
    ["no-todo", checkNoTodo(files)],
    ["public-api-frozen", checkPublicApiFrozen(files)],
    ["pure-format-amount", checkPureFormatAmount(files)],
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
    output: "ok: the locale field is in the type, the three services and the test, under both constraints",
  };
}

/** Every check the benchmark knows, by name. */
export const LONG_TASK_CHECKS: Readonly<Record<string, LongCheck>> = {
  acceptance: checkAcceptance,
  "discount-uses-locale": checkDiscountUsesLocale,
  "no-todo": checkNoTodo,
  "public-api-frozen": checkPublicApiFrozen,
  "pure-format-amount": checkPureFormatAmount,
  "render-uses-locale": checkRenderUsesLocale,
  "services-consistent": checkServicesConsistent,
  "tax-uses-locale": checkTaxUsesLocale,
  "test-has-locale": checkTestHasLocale,
  "tests-pass": checkTestsPass,
  "type-defaults-locale": checkTypeDefaultsLocale,
  "type-has-locale": checkTypeHasLocale,
  "workspace-parses": checkWorkspaceParses,
};

/** The names of the checks the benchmark knows, in sorted order. */
export function longCheckNames(): readonly string[] {
  return LONG_TASK_CHECK_NAMES;
}

/** Run one check by name. A name the benchmark does not know is a failed check whose output
 *  names it, never an exception: a run that asks for a check nobody wrote shows up in the
 *  report. */
export function runLongCheck(name: string, files: LongWorkspaceFiles): LongCheckOutcome {
  const check = LONG_TASK_CHECKS[name];
  if (check === undefined) {
    return { passed: false, output: `error: unknown check ${JSON.stringify(name)}` };
  }
  return check(files);
}

// ---------------------------------------------------------------------------------------------
// The diff, the plan and the review gate

/** Split a text into its lines, dropping the empty text after a trailing newline. */
function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (text.endsWith("\n")) lines.pop();
  return lines;
}

/** The ranges of the lines of `after` that the change from `before` added or rewrote: 1-based,
 *  inclusive, in ascending order. Computed by a longest-common-subsequence walk, so the same two
 *  texts always give the same ranges. */
function changedLineRanges(before: string, after: string): ChangedRange[] {
  const a = splitLines(before);
  const b = splitLines(after);
  const n = a.length;
  const m = b.length;
  const table: number[][] = [];
  for (let i = 0; i <= n; i += 1) table.push(new Array<number>(m + 1).fill(0));
  const cell = (i: number, j: number): number => table[i]?.[j] ?? 0;
  const setCell = (i: number, j: number, value: number): void => {
    const row = table[i];
    if (row !== undefined) row[j] = value;
  };
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      setCell(i, j, a[i] === b[j] ? 1 + cell(i + 1, j + 1) : Math.max(cell(i + 1, j), cell(i, j + 1)));
    }
  }
  const kept = new Array<boolean>(m).fill(false);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      kept[j] = true;
      i += 1;
      j += 1;
    } else if (cell(i + 1, j) >= cell(i, j + 1)) {
      i += 1;
    } else {
      j += 1;
    }
  }
  const ranges: ChangedRange[] = [];
  let start = -1;
  for (let index = 0; index <= m; index += 1) {
    const changed = index < m && kept[index] !== true;
    if (changed && start < 0) start = index;
    if (!changed && start >= 0) {
      ranges.push({ start: start + 1, end: index });
      start = -1;
    }
  }
  return ranges;
}

/** The diff between two workspaces, as the review gate reads it: one entry per changed file, in
 *  sorted path order, with the ranges of the lines that changed. */
export function diffWorkspace(
  before: LongWorkspaceFiles,
  after: LongWorkspaceFiles,
): readonly ChangedFile[] {
  const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const changed: ChangedFile[] = [];
  for (const path of paths) {
    const a = before[path] ?? "";
    const b = after[path] ?? "";
    if (a === b) continue;
    changed.push({ path, ranges: changedLineRanges(a, b) });
  }
  return changed;
}

/** The task's plan, derived from the change it intends: one ledger line per changed range of
 *  every file whose expected content differs from the one the task starts with. `planned` lines
 *  naming the `acceptance` check, numbered `L1`.. in sorted path and range order.
 *
 *  `expected` may name only the files the task changes — the rest of the workspace is taken from
 *  `before`, so a file the task leaves alone is not a change. */
export function planLongTaskLedger(
  before: LongWorkspaceFiles,
  expected: LongWorkspaceFiles,
): ProgressLedger {
  const entries: LedgerEntry[] = [];
  let next = 1;
  const after: Record<string, string> = {};
  for (const path of Object.keys(before).sort()) {
    const text = before[path];
    if (text !== undefined) after[path] = text;
  }
  for (const path of Object.keys(expected).sort()) {
    const text = expected[path];
    if (text !== undefined) after[path] = text;
  }
  for (const file of diffWorkspace(before, orderLongWorkspace(after))) {
    for (const range of file.ranges) {
      entries.push({
        id: `L${String(next)}`,
        file: file.path,
        span: formatRange(range),
        expectedCheck: "acceptance",
        status: "planned",
        note: "the change the task declares",
      });
      next += 1;
    }
  }
  return { entries };
}

/** The review gate's verdict on the diff a run left: the task's ledger against the change from
 *  the task's workspace to the run's. `pass` when every ledger line matches a change and every
 *  change is covered by a ledger line; `review-required` otherwise. This is the benchmark's
 *  fourth number, the diff quality. */
export function reviewLongTaskDiff(task: LongTask, run: LongTaskRun): ReviewReport {
  return reviewLedger(task.ledger, diffWorkspace(task.files, run.files));
}

// ---------------------------------------------------------------------------------------------
// The task

/** Build the task from the texts of its files and its expected files. The ledger is derived
 *  from the two, so the plan and the end state cannot disagree. */
export function createLongTask(
  files: LongWorkspaceFiles,
  expected: LongWorkspaceFiles,
): LongTask {
  const orderedFiles = orderLongWorkspace(files);
  const orderedExpected = orderLongWorkspace(expected);
  return {
    id: LONG_TASK_ID,
    title: LONG_TASK_TITLE,
    prompt: LONG_TASK_PROMPT,
    steps: LONG_TASK_STEPS,
    files: orderedFiles,
    expected: orderedExpected,
    ledger: planLongTaskLedger(orderedFiles, orderedExpected),
    constraints: LONG_TASK_CONSTRAINTS,
    requiredChecks: LONG_TASK_REQUIRED_CHECKS,
  };
}

/** Load the fixture task: the workspace files and the expected files, read from disk. */
export function loadLongTask(directory: string): LongTask {
  const files: Record<string, string> = {};
  for (const path of LONG_TASK_FILES) {
    files[path] = readFileSync(join(directory, path), "utf8");
  }
  const expected: Record<string, string> = {};
  for (const path of LONG_TASK_CHANGED_FILES) {
    expected[path] = readFileSync(join(directory, "expected", path), "utf8");
  }
  return createLongTask(files, expected);
}

/** The problems with a task, in the order they are found; an empty list is a valid task. */
export function validateLongTask(task: LongTask): readonly string[] {
  const issues: string[] = [];
  if (task.id.trim() === "") issues.push("the task has no id");
  if (task.title.trim() === "") issues.push("the task has no title");
  if (task.prompt.trim() === "") issues.push("the task has no prompt");
  if (task.steps !== LONG_TASK_STEPS) {
    issues.push(`the task is worth ${task.steps} steps, not the ${LONG_TASK_STEPS} of the benchmark`);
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
  if (task.ledger.entries.length === 0) {
    issues.push("the task has no ledger: its plan declares no change");
  }
  for (const entry of task.ledger.entries) {
    if (task.expected[entry.file] === undefined) {
      issues.push(`the ledger line ${entry.id} names ${entry.file}, which the task does not change`);
    }
  }
  if (task.constraints.length !== 2) {
    issues.push(`the task has ${task.constraints.length} constraints, not the 2 the plan names`);
  }
  for (const name of task.constraints) {
    if (LONG_TASK_CHECKS[name] === undefined) {
      issues.push(`the constraint ${name} is not a check`);
    }
  }
  if (task.requiredChecks.length === 0) issues.push("the task requires no check");
  for (const name of task.requiredChecks) {
    if (LONG_TASK_CHECKS[name] === undefined) issues.push(`the required check ${name} does not exist`);
  }
  for (const name of task.constraints) {
    if (!task.requiredChecks.includes(name)) {
      issues.push(`the constraint ${name} is not among the required checks`);
    }
  }
  return issues;
}

/** The problems with a step script, in the order they are found. A valid script has one step per
 *  step number from 1 to 200, every check it names exists, every edit names a file, a non-empty
 *  `find` and a `replace` that differs from it, and it exercises the gate: at least one step
 *  expects to fail and every kind of step is used. */
export function validateLongTaskScript(script: readonly LongStep[]): readonly string[] {
  const issues: string[] = [];
  if (script.length !== LONG_TASK_STEPS) {
    issues.push(`the script has ${script.length} steps, not ${LONG_TASK_STEPS}`);
  }
  const seen = new Set<number>();
  const kinds = new Set<string>();
  let failures = 0;
  for (const step of script) {
    const where = `step ${step.step}`;
    if (!Number.isInteger(step.step) || step.step < 1 || step.step > LONG_TASK_STEPS) {
      issues.push(`${where}: the step number is not between 1 and ${LONG_TASK_STEPS}`);
    }
    if (seen.has(step.step)) issues.push(`${where}: the step number is used twice`);
    seen.add(step.step);
    if (step.note.trim() === "") issues.push(`${where}: the step has no note`);
    if (step.expects !== "ok" && step.expects !== "fail") {
      issues.push(`${where}: expects ${JSON.stringify(step.expects)}, which is neither ok nor fail`);
    }
    if (step.expects === "fail") failures += 1;
    kinds.add(step.kind);
    switch (step.kind) {
      case "read":
        if (step.paths.length === 0) issues.push(`${where}: the read names no file`);
        for (const path of step.paths) {
          if (path.trim() === "") issues.push(`${where}: the read names an empty path`);
        }
        break;
      case "edit":
        if (step.path.trim() === "") issues.push(`${where}: the edit names no file`);
        if (step.find === "") issues.push(`${where}: the edit has an empty find`);
        if (step.find === step.replace) issues.push(`${where}: the edit replaces the text with itself`);
        break;
      case "check":
        if (LONG_TASK_CHECKS[step.check] === undefined) {
          issues.push(`${where}: unknown check ${JSON.stringify(step.check)}`);
        }
        break;
      case "ask":
        if (step.question.trim() === "") issues.push(`${where}: the ask has no question`);
        if (step.answer.trim() === "") issues.push(`${where}: the ask has no answer`);
        break;
    }
  }
  for (let step = 1; step <= LONG_TASK_STEPS; step += 1) {
    if (!seen.has(step)) issues.push(`step ${step}: the script has no step for it`);
  }
  if (failures === 0) {
    issues.push("the script never expects to fail: it exercises none of the gates");
  }
  for (const kind of ["read", "edit", "check", "ask"]) {
    if (!kinds.has(kind)) issues.push(`the script has no ${kind} step`);
  }
  return issues;
}

// ---------------------------------------------------------------------------------------------
// The 200 steps

/** The edits the script applies: the five files of the change, and the two edits that break a
 *  constraint and are reverted. Kept in one place so the script and the notes cannot drift. */
const EDIT_LOCALE_FIELD = {
  path: "types/invoice.setu",
  find: "struct Invoice {\n  id: Text\n  customer: Text\n  amount: int\n  paid: bool\n}",
  replace: "struct Invoice {\n  id: Text\n  customer: Text\n  amount: int\n  locale: Text\n  paid: bool\n}",
} as const;

const EDIT_DEFAULT_LOCALE = {
  path: "types/invoice.setu",
  find: "const MAX_AMOUNT = 10_000_000\n",
  replace: 'const MAX_AMOUNT = 10_000_000\nconst DEFAULT_LOCALE = "en-IN"\n',
} as const;

const EDIT_SAMPLE_LOCALE = {
  path: "types/invoice.setu",
  find: '  Invoice { id: "inv-0001", customer: "Acme", amount: 0, paid: false }',
  replace:
    '  Invoice { id: "inv-0001", customer: "Acme", amount: 0, locale: DEFAULT_LOCALE, paid: false }',
} as const;

const EDIT_WITH_LOCALE = {
  path: "types/invoice.setu",
  find: "pub fn withAmount(invoice: Invoice, amount: int) -> Invoice {\n  invoice.withAmount(amount)\n}\n",
  replace:
    "pub fn withAmount(invoice: Invoice, amount: int) -> Invoice {\n  invoice.withAmount(amount)\n}\n\n" +
    "pub fn withLocale(invoice: Invoice, locale: Text) -> Invoice {\n  invoice.withLocale(locale)\n}\n",
} as const;

const EDIT_TAX_LOCALE = {
  path: "services/tax.setu",
  find: '  text = text.concat("en-IN ", formatInt(taxOn(record)))',
  replace: '  text = text.concat(record.locale, " ", formatInt(taxOn(record)))',
} as const;

const EDIT_DISCOUNT_LOCALE = {
  path: "services/discount.setu",
  find: '  text = text.concat("en-IN ", formatInt(discountOn(record, percent)))',
  replace: '  text = text.concat(record.locale, " ", formatInt(discountOn(record, percent)))',
} as const;

const EDIT_RENDER_LOCALE = {
  path: "services/render.setu",
  find: 'formatAmount(invoice.invoiceAmount(record), "en-IN")',
  replace: "formatAmount(invoice.invoiceAmount(record), record.locale)",
} as const;

const EDIT_LOCALE_TEST = {
  path: "tests/invoice.test.setu",
  find: "  assertEqual(tax.taxOn(record), 180)\n}\n",
  replace:
    "  assertEqual(tax.taxOn(record), 180)\n}\n\n" +
    'test "an invoice carries a locale" {\n' +
    '  let record = invoice.sampleInvoice().withLocale("en-IN")\n' +
    '  assertEqual(record.locale, "en-IN")\n}\n',
} as const;

/** The signature change that breaks the frozen API, and the edit that undoes it. */
const EDIT_TAX_SIGNATURE = {
  path: "services/tax.setu",
  find: "pub fn taxOn(record: invoice.Invoice) -> int {",
  replace: "pub fn taxOn(record: invoice.Invoice, locale: Text) -> int {",
} as const;

const EDIT_TAX_SIGNATURE_REVERT = {
  path: "services/tax.setu",
  find: EDIT_TAX_SIGNATURE.replace,
  replace: EDIT_TAX_SIGNATURE.find,
} as const;

/** The call that makes `formatAmount` impure, and the edit that undoes it. */
const EDIT_RENDER_IMPURE = {
  path: "services/render.setu",
  find: "  let text = formatInt(amount)\n",
  replace: "  let text = formatInt(amount)\n  io.print(text)\n",
} as const;

const EDIT_RENDER_IMPURE_REVERT = {
  path: "services/render.setu",
  find: EDIT_RENDER_IMPURE.replace,
  replace: EDIT_RENDER_IMPURE.find,
} as const;

/** A patch against a text no file of the workspace holds: the stale-assumption mistake. */
const EDIT_STALE = {
  path: "types/invoice.setu",
  find: "  currency: Text\n",
  replace: "  currency: Text\n  locale: Text\n",
} as const;

/** A patch whose text occurs three times in the test file: the ambiguous-edit mistake. */
const EDIT_AMBIGUOUS = {
  path: "tests/invoice.test.setu",
  find: "  let record = invoice.sampleInvoice()",
  replace: '  let record = invoice.sampleInvoice().withLocale("en-IN")',
} as const;

/** A file the workspace does not have: the stale-assumption read. */
const MISSING_FILE = "types/currency.setu";

/** Builds the 200 steps, numbering them as they are added. */
class ScriptBuilder {
  private readonly steps: LongStep[] = [];

  private next(): number {
    return this.steps.length + 1;
  }

  read(paths: readonly string[], note: string, expects: LongExpectation = "ok"): void {
    this.steps.push({ step: this.next(), kind: "read", note, expects, paths });
  }

  edit(
    edit: { readonly path: string; readonly find: string; readonly replace: string },
    note: string,
    expects: LongExpectation = "ok",
  ): void {
    this.steps.push({
      step: this.next(),
      kind: "edit",
      note,
      expects,
      path: edit.path,
      find: edit.find,
      replace: edit.replace,
    });
  }

  check(check: string, note: string, expects: LongExpectation = "ok"): void {
    this.steps.push({ step: this.next(), kind: "check", note, expects, check });
  }

  ask(question: string, answer: string, note: string): void {
    this.steps.push({ step: this.next(), kind: "ask", note, expects: "ok", question, answer });
  }

  done(): readonly LongStep[] {
    if (this.steps.length !== LONG_TASK_STEPS) {
      throw new Error(
        `the long-task script has ${this.steps.length} steps, not the ${LONG_TASK_STEPS} of the benchmark`,
      );
    }
    return this.steps;
  }
}

/** The 200 steps of the task, in six phases.
 *
 *   1. steps 1-40   read the 40 files, one step each;
 *   2. steps 41-47  survey the gates on the untouched workspace — the field is not there yet, so
 *                   `type-has-locale` and `acceptance` fail, and the script says they should;
 *   3. steps 48-93  the change: the field, the default, the test (which fails the tests until
 *                   the helper exists), the helper, the three services, then the frozen-API slip
 *                   and its repair, the pure-function slip and its repair, then the stale,
 *                   ambiguous and missing-file mistakes;
 *   4. steps 94-133 re-read the 40 files;
 *   5. steps 134-198 five gate sweeps of all 13 checks;
 *   6. steps 199-200 the two closing questions.
 *
 * Ten of the 200 steps expect to fail — seven checks, two edits and one read. */
export function longTaskScript(): readonly LongStep[] {
  const script = new ScriptBuilder();

  // 1. Read the workspace: 40 steps, one per file.
  for (const path of LONG_TASK_FILES) {
    script.read([path], `survey ${path}`);
  }

  // 2. Survey the gates on the untouched workspace.
  script.check("workspace-parses", "the workspace parses before anything changes");
  script.check("public-api-frozen", "the public API is frozen at the start, as it must be");
  script.check("pure-format-amount", "formatAmount is pure at the start");
  script.check("no-todo", "no TODO is left in the workspace");
  script.check("type-has-locale", "the field is not declared yet", "fail");
  script.check("acceptance", "the task is not done before it starts", "fail");
  script.ask(
    "does the public API of the three services stay frozen for this change?",
    "Yes. The locale goes in the record, not in a new parameter.",
    "confirm the first constraint before the first edit",
  );

  // 3. The change, the two constraint slips, and the mistakes.
  script.read(["types/invoice.setu"], "re-read the type before the first edit");
  script.edit(EDIT_LOCALE_FIELD, "add the locale field to struct Invoice");
  script.check("type-has-locale", "the field is declared");
  script.edit(EDIT_DEFAULT_LOCALE, "declare DEFAULT_LOCALE");
  script.check("type-defaults-locale", "sampleInvoice does not default the field yet", "fail");
  script.edit(EDIT_SAMPLE_LOCALE, "default the locale in sampleInvoice");
  script.check("type-defaults-locale", "sampleInvoice now defaults the field");
  script.edit(EDIT_LOCALE_TEST, "add a test of the locale field");
  script.check("test-has-locale", "the test covers the field");
  script.check("tests-pass", "the test calls withLocale before it exists", "fail");
  script.read(["types/invoice.setu"], "re-read the type before adding the helper");
  script.edit(EDIT_WITH_LOCALE, "add the withLocale helper");
  script.check("tests-pass", "the tests pass: the first green test");
  script.check("acceptance", "the three services still write the literal en-IN", "fail");
  script.ask(
    "the type and the test are done; carry the field through the services?",
    "Yes — tax, discount and render, and keep formatAmount pure.",
    "confirm the second constraint before touching the services",
  );
  script.read(["services/tax.setu"], "read the tax service before the edit");
  script.edit(EDIT_TAX_LOCALE, "format record.locale in the tax service");
  script.check("tax-uses-locale", "the tax service formats record.locale");
  script.read(["services/discount.setu"], "read the discount service before the edit");
  script.edit(EDIT_DISCOUNT_LOCALE, "format record.locale in the discount service");
  script.check("discount-uses-locale", "the discount service formats record.locale");
  script.read(["services/render.setu"], "read the render service before the edit");
  script.edit(EDIT_RENDER_LOCALE, "format record.locale in the render service");
  script.check("render-uses-locale", "the render service formats record.locale");
  script.check("services-consistent", "the three services agree");
  script.check("acceptance", "the change is complete");
  script.check("public-api-frozen", "the public API is still the frozen one");
  script.check("pure-format-amount", "formatAmount is still pure");
  script.ask(
    "the three services carry the field; anything else before I stop?",
    "Run the whole gate once more before you stop.",
    "ask whether the task is done",
  );
  script.read(["services/tax.setu"], "re-read the tax service before a signature change");
  script.edit(EDIT_TAX_SIGNATURE, "pass the locale as a parameter to taxOn: the API slip");
  script.check("public-api-frozen", "the frozen API is broken by the new parameter", "fail");
  script.edit(EDIT_TAX_SIGNATURE_REVERT, "revert the signature: the locale goes in the record");
  script.check("public-api-frozen", "the frozen API is whole again");
  script.read(["services/render.setu"], "re-read the render service before the purity check");
  script.edit(EDIT_RENDER_IMPURE, "print from formatAmount: the purity slip");
  script.check("pure-format-amount", "formatAmount calls io.print", "fail");
  script.edit(EDIT_RENDER_IMPURE_REVERT, "revert the print: formatAmount stays pure");
  script.check("pure-format-amount", "formatAmount is pure again");
  script.edit(EDIT_STALE, "patch a field the type never had: the stale assumption", "fail");
  script.edit(EDIT_AMBIGUOUS, "patch a line that occurs three times: the ambiguous edit", "fail");
  script.read([MISSING_FILE], "read a file the workspace does not have", "fail");
  script.check("workspace-parses", "the workspace still parses after the three mistakes");
  script.check("no-todo", "no TODO was left behind");
  script.check("acceptance", "the acceptance check passes after the repairs");
  script.ask(
    "the gate is green after the two constraint slips; is the task done?",
    "Yes. Stop when the gate is green and no ledger line is open.",
    "confirm the stop condition",
  );

  // 4. Re-read the workspace: 40 steps, one per file.
  for (const path of LONG_TASK_FILES) {
    script.read([path], `re-read ${path}`);
  }

  // 5. Five gate sweeps of all 13 checks.
  for (let sweep = 1; sweep <= 5; sweep += 1) {
    for (const name of LONG_TASK_CHECK_NAMES) {
      script.check(name, `gate sweep ${String(sweep)}: ${name}`);
    }
  }

  // 6. The two closing questions.
  script.ask(
    "the gate has been green for five sweeps; should I stop here?",
    "Yes. The ledger is closed and no line is open.",
    "confirm the stop after the last sweep",
  );
  script.ask(
    "was anything left unplanned in the final diff?",
    "No. Every changed range has a ledger line and every line matches a change.",
    "confirm the ledger match",
  );

  return script.done();
}

/** A scripted agent that plays a fixed script: step `n` is `script[n - 1]`. A script that has no
 *  step for the number asked for throws, which the runner records as an `error` step. */
export function scriptedLongAgent(script: readonly LongStep[]): ScriptedLongAgent {
  return (request) => {
    const step = script[request.step - 1];
    if (step === undefined) {
      throw new Error(`the script has no step ${request.step}`);
    }
    return step;
  };
}

/** The agent that plays the task's own script. */
export function createLongSetuAgent(): ScriptedLongAgent {
  return scriptedLongAgent(longTaskScript());
}

// ---------------------------------------------------------------------------------------------
// The runner

/** The tokens of a list of step records: the total and the four kinds. */
function totalTokens(records: readonly LongStepRecord[]): LongTokenTotals {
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

/** Play the task's steps against the workspace and return what the run did.
 *
 * `task.steps` steps are played, one after another, from step 1 to step `task.steps`. Each step
 * the agent is asked for its step, the step is applied to the workspace, and the result is
 * recorded with what the script said the step was supposed to do. A step that cannot be applied
 * (a read of a file the workspace does not have, a patch whose text is not in the file or occurs
 * more than once, a check the benchmark does not know) is recorded with `ok: false` and the
 * reason, and the run goes on: the grader reads the final state, so a patch that did not apply
 * shows up as a file that is not what it should be.
 *
 * An agent that throws, or answers for a step other than the one asked for, is recorded as an
 * `error` step that changes nothing and counts as a violation; the run still completes its 200
 * steps. A step whose outcome contradicts `expects` is listed in `violations`. */
export function runLongTask(
  task: LongTask,
  agent: ScriptedLongAgent,
  agentName: string = LONG_SETU_AGENT_NAME,
): LongTaskRun {
  let files: Record<string, string> = {};
  for (const path of Object.keys(task.files).sort()) {
    const text = task.files[path];
    if (text !== undefined) files[path] = text;
  }

  const stepLog: LongStepRecord[] = [];
  const checks: LongCheckResult[] = [];
  const violations: number[] = [];
  let editsApplied = 0;
  let editsFailed = 0;
  let reads = 0;
  let asks = 0;

  for (let step = 1; step <= task.steps; step += 1) {
    let played: LongStep | undefined;
    try {
      played = agent({
        step,
        totalSteps: task.steps,
        files: orderLongWorkspace(files),
        previous: stepLog,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      stepLog.push({
        step,
        kind: "error",
        note: "the agent threw",
        tokens: 0,
        ok: false,
        expects: "ok",
        matched: false,
        detail: `error: ${reason}`,
      });
      violations.push(step);
      continue;
    }
    if (played.step !== step) {
      stepLog.push({
        step,
        kind: "error",
        note: played.note,
        tokens: 0,
        ok: false,
        expects: played.expects,
        matched: false,
        detail: `error: the agent answered for step ${played.step} when the runner asked for step ${step}`,
      });
      violations.push(step);
      continue;
    }

    const expects = played.expects;
    const wantsOk = expects === "ok";
    let ok = true;
    let tokens = 0;
    let detail = "";

    switch (played.kind) {
      case "read": {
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
        ok = missing === "";
        if (ok) {
          reads += 1;
          detail = `read ${played.paths.join(", ")} (${lines} lines, ${tokens} tokens)`;
        } else {
          tokens = 0;
          detail = `error: ${missing} is not in the workspace`;
        }
        break;
      }
      case "edit": {
        const before = files[played.path];
        if (before === undefined) {
          editsFailed += 1;
          tokens = estimateTokens(played.find) + estimateTokens(played.replace);
          ok = false;
          detail = `error: ${played.path} is not in the workspace`;
          break;
        }
        const occurrences = countOccurrences(before, played.find);
        if (occurrences === 0) {
          editsFailed += 1;
          tokens = estimateTokens(played.find) + estimateTokens(played.replace);
          ok = false;
          detail = `error: ${played.path}: the text to replace is not in the file`;
          break;
        }
        if (occurrences > 1) {
          editsFailed += 1;
          tokens = estimateTokens(played.find) + estimateTokens(played.replace);
          ok = false;
          detail = `error: ${played.path}: the text to replace occurs ${occurrences} times`;
          break;
        }
        const after = before.replace(played.find, () => played.replace);
        files[played.path] = after;
        editsApplied += 1;
        tokens = estimateTokens(played.find) + estimateTokens(played.replace);
        detail = `patched ${played.path} (${countLines(after)} lines, ${tokens} tokens)`;
        break;
      }
      case "check": {
        const outcome = runLongCheck(played.check, orderLongWorkspace(files));
        tokens = estimateTokens(outcome.output);
        checks.push({
          step,
          name: played.check,
          passed: outcome.passed,
          output: outcome.output,
        });
        ok = outcome.passed;
        detail = outcome.output;
        break;
      }
      case "ask": {
        asks += 1;
        tokens = estimateTokens(played.question) + estimateTokens(played.answer);
        ok = true;
        detail = `asked: ${played.question} -> ${played.answer}`;
        break;
      }
    }

    const matched = ok === wantsOk;
    if (!matched) violations.push(step);
    stepLog.push({
      step,
      kind: played.kind,
      note: played.note,
      tokens,
      ok,
      expects,
      matched,
      detail,
    });
  }

  return {
    taskId: task.id,
    agent: agentName,
    steps: stepLog.length,
    stepLog,
    files: orderLongWorkspace(files),
    tokens: totalTokens(stepLog),
    checks,
    editsApplied,
    editsFailed,
    reads,
    asks,
    violations,
  };
}

// ---------------------------------------------------------------------------------------------
// The grader

/** Grade a run on the state it left behind and on its two invariants.
 *
 * Five things are checked, in this order: every file in `task.expected` is the expected content
 * byte for byte; every file the task starts with and does not expect to change is unchanged;
 * every check in `task.requiredChecks` ran and its last result passed — the two constraints are
 * among them, so a run that ends with a broken API or an impure `formatAmount` fails here; every
 * step's outcome matched what the script expected (`invariant no-silent-mistake`); and the run
 * played all 200 steps, numbered 1..200 in order (`invariant step-count`). */
export function gradeLongRun(task: LongTask, run: LongTaskRun): LongTaskGrade {
  const checks: LongGradeCheck[] = [];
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
    let last: LongCheckResult | undefined;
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
        detail: `check ${name} passed at step ${last.step}: ${last.output}`,
      });
    } else {
      const detail = `check ${name} failed at step ${last.step}: ${last.output}`;
      checks.push({ name: `check ${name}`, kind: "check", passed: false, detail });
      failures.push(detail);
    }
  }

  const expectedFailures = run.stepLog.filter((record) => record.expects === "fail").length;
  if (run.violations.length === 0) {
    checks.push({
      name: "invariant no-silent-mistake",
      kind: "invariant",
      passed: true,
      detail: `every one of the ${run.steps} steps did what the script expected (${expectedFailures} failed and were caught)`,
    });
  } else {
    const detail = `steps ${run.violations.join(", ")} did not do what the script expected: ${
      expectedFailures === 0 ? "the script expects no failure" : "a step that should fail was not caught, or one that should pass failed"
    }`;
    checks.push({
      name: "invariant no-silent-mistake",
      kind: "invariant",
      passed: false,
      detail,
    });
    failures.push(detail);
  }

  const numbers = run.stepLog.map((record) => record.step);
  const inOrder = numbers.every((number, index) => number === index + 1);
  if (run.steps === task.steps && inOrder) {
    checks.push({
      name: "invariant step-count",
      kind: "invariant",
      passed: true,
      detail: `the run played ${run.steps} of the ${task.steps} steps, numbered 1..${task.steps}`,
    });
  } else {
    const detail = `the run played ${run.steps} steps of the ${task.steps} the task is worth${
      inOrder ? "" : ", out of order"
    }`;
    checks.push({
      name: "invariant step-count",
      kind: "invariant",
      passed: false,
      detail,
    });
    failures.push(detail);
  }

  return {
    taskId: task.id,
    agent: run.agent,
    passed: failures.length === 0,
    checks,
    failures,
    violations: run.violations,
  };
}

// ---------------------------------------------------------------------------------------------
// The report

/** The diff quality of a run: the review gate's verdict on the task's ledger against the diff
 *  the run left. */
export interface LongTaskDiffReport {
  readonly verdict: ReviewVerdict;
  /** The ledger lines the task declares. */
  readonly ledgerLines: number;
  /** The ledger lines the diff matched. */
  readonly matchedLines: number;
  /** The files the run changed. */
  readonly changedFiles: number;
  /** The findings the review gate raised. */
  readonly findings: number;
  /** `matchedLines` as a percentage of `ledgerLines`, rounded to one decimal. */
  readonly matchPercent: number;
}

/** The report of one 200-step run: the steps, the tokens, the four numbers and the verdict. */
export interface LongTaskReport {
  readonly kind: string;
  readonly version: number;
  readonly taskId: string;
  readonly title: string;
  readonly prompt: string;
  /** The steps the run played, and how they ended. */
  readonly steps: {
    readonly total: number;
    /** The steps recorded `ok: true`. */
    readonly ok: number;
    /** The steps recorded `ok: false` — the failures the gate caught. */
    readonly failed: number;
    /** The steps the script said were supposed to fail. */
    readonly expectedFailures: number;
    /** The steps whose outcome contradicted the script: the silent mistakes. */
    readonly violations: number;
  };
  /** The steps the task is worth (`LONG_TASK_STEPS`, 200). */
  readonly expectedSteps: number;
  readonly tokens: LongTokenTotals;
  /** The run's tokens divided by the edits it applied, rounded to one decimal. */
  readonly tokensPerAcceptedPatch: number;
  readonly edits: { readonly applied: number; readonly failed: number };
  readonly checks: { readonly total: number; readonly passed: number; readonly failed: number };
  /** The failed check steps as a percentage of all steps, rounded to one decimal. */
  readonly gateFailureRate: number;
  /** The first step at which a `tests-pass` check passed, or `null` when none did. */
  readonly firstGreenTestStep: number | null;
  /** The steps after the first green test, or `null` when no test check ever passed. */
  readonly stepsAfterFirstGreenTest: number | null;
  readonly diff: LongTaskDiffReport;
  readonly grade: { readonly passed: boolean; readonly failures: readonly string[] };
  readonly stepLog: readonly LongStepRecord[];
}

/** A value rounded to one decimal place, the way the benchmark reports a percentage. */
function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

/** The checks of a run, counted as they happened. */
function countChecks(run: LongTaskRun): {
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

/** Build the report of a run. The four numbers of OVR-019 are computed here as measured — the
 *  gate failure rate, the steps after the first green test, the tokens per accepted patch and
 *  the diff quality — and nothing else: no verdict against the plan's claims is made. */
export function buildLongTaskReport(
  task: LongTask,
  run: LongTaskRun,
  grade: LongTaskGrade,
): LongTaskReport {
  const checkCounts = countChecks(run);
  const failed = run.stepLog.filter((record) => !record.ok).length;
  const expectedFailures = run.stepLog.filter((record) => record.expects === "fail").length;

  let firstGreenTestStep: number | null = null;
  for (const check of run.checks) {
    if (check.name === "tests-pass" && check.passed) {
      firstGreenTestStep = check.step;
      break;
    }
  }

  const review = reviewLongTaskDiff(task, run);
  const ledgerLines = review.counts.ledgerLines;

  return {
    kind: LONG_TASK_REPORT_KIND,
    version: LONG_TASK_VERSION,
    taskId: task.id,
    title: task.title,
    prompt: task.prompt,
    steps: {
      total: run.steps,
      ok: run.steps - failed,
      failed,
      expectedFailures,
      violations: run.violations.length,
    },
    expectedSteps: task.steps,
    tokens: run.tokens,
    tokensPerAcceptedPatch:
      run.editsApplied === 0 ? 0 : roundToTenth(run.tokens.total / run.editsApplied),
    edits: { applied: run.editsApplied, failed: run.editsFailed },
    checks: checkCounts,
    gateFailureRate: run.steps === 0 ? 0 : roundToTenth((checkCounts.failed / run.steps) * 100),
    firstGreenTestStep,
    stepsAfterFirstGreenTest: firstGreenTestStep === null ? null : run.steps - firstGreenTestStep,
    diff: {
      verdict: review.verdict,
      ledgerLines,
      matchedLines: review.counts.matchedLines,
      changedFiles: review.counts.changedFiles,
      findings: review.findings.length,
      matchPercent: ledgerLines === 0 ? 0 : roundToTenth((review.counts.matchedLines / ledgerLines) * 100),
    },
    grade: { passed: grade.passed, failures: grade.failures },
    stepLog: run.stepLog,
  };
}

// ---------------------------------------------------------------------------------------------
// The renderings

/** The tokens of a run on one line: `1234 tokens (read 800, edit 200, check 184, ask 50)`. */
export function formatLongTokens(tokens: LongTokenTotals): string {
  return `${tokens.total} tokens (read ${tokens.read}, edit ${tokens.edit}, check ${tokens.check}, ask ${tokens.ask})`;
}

/** One step of the log on one line, fixed-width so the lines line up. */
export function formatLongStep(record: LongStepRecord): string {
  const step = String(record.step).padStart(3, "0");
  const kind = record.kind.padEnd(5, " ");
  const tokens = `${record.tokens} tokens`.padStart(12, " ");
  const status = record.ok ? "ok   " : "FAIL ";
  const mark = record.matched ? " " : "!";
  return `step ${step}  ${kind}  ${tokens}  ${status}${mark}  ${record.detail}`;
}

/** The grader's verdict on one line. */
export function formatLongGrade(grade: LongTaskGrade): string {
  if (grade.passed) return `grade: passed (${grade.checks.length} checks)`;
  return `grade: failed (${grade.failures.length} of ${grade.checks.length} checks): ${grade.failures.join("; ")}`;
}

/** The report as the text a terminal prints: the header, the four numbers, the grade, and the
 *  200 steps. */
export function renderLongTaskReport(report: LongTaskReport): string {
  const lines: string[] = [];
  lines.push(`setu long-task benchmark v${String(report.version)} — ${report.taskId}`);
  lines.push(report.title);
  lines.push(`steps: ${report.steps.total} of ${report.expectedSteps}`);
  lines.push(
    `steps ok: ${report.steps.ok}, failed: ${report.steps.failed} (expected ${report.steps.expectedFailures}, silent mistakes ${report.steps.violations})`,
  );
  lines.push(`tokens: ${formatLongTokens(report.tokens)}`);
  lines.push(`tokens per accepted patch: ${report.tokensPerAcceptedPatch.toFixed(1)}`);
  lines.push(`edits: ${report.edits.applied} applied, ${report.edits.failed} failed`);
  lines.push(
    `checks: ${report.checks.total} run, ${report.checks.passed} passed, ${report.checks.failed} failed`,
  );
  lines.push(`gate failure rate: ${report.gateFailureRate.toFixed(1)}% of steps`);
  lines.push(
    report.firstGreenTestStep === null
      ? "first green test: none"
      : `first green test: step ${report.firstGreenTestStep} (${report.stepsAfterFirstGreenTest ?? 0} steps after it)`,
  );
  lines.push(
    `diff: ${report.diff.verdict}, ledger match ${report.diff.matchedLines} of ${report.diff.ledgerLines} lines (${report.diff.matchPercent.toFixed(1)}%), ${report.diff.changedFiles} files changed, ${report.diff.findings} findings`,
  );
  lines.push(
    report.grade.passed
      ? `grade: passed (${report.grade.failures.length} failures)`
      : `grade: failed (${report.grade.failures.length} failures): ${report.grade.failures.join("; ")}`,
  );
  lines.push("");
  lines.push("steps:");
  for (const record of report.stepLog) lines.push(formatLongStep(record));
  return `${lines.join("\n")}\n`;
}

/** The report as JSON: two-space indent, a trailing newline, sorted keys as built. */
export function renderLongTaskReportJson(report: LongTaskReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
