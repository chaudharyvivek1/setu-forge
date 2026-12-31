/** Setu compiler — the token benchmark runner (WP-042).
 *
 * Plan: OVR-009 / token-economy.md ("The benchmark ... The Setu run compiles once and reads
 * summaries. Both runs are scored by a grader that checks the same acceptance tests"), SUCCESS-
 * METRICS ("token counter on the benchmark task set"). WP-043 turns what this module reports into
 * the benchmark report; this module measures and grades.
 *
 * For one task the runner measures two things on the same counter (`estimateTokens`, the
 * deterministic chars/4 approximation `taskset.ts` documents):
 *
 *   - **the full source** — the task's input files as an agent reads them by hand, one estimate
 *     per file, summed;
 *   - **the module summary** — the same module compiled to its summary (`src/summary`: lex, parse,
 *     lower, `emitModuleSummary`, `renderSummary`), the compact JSON description an agent reads
 *     instead of the source. The summary is emitted from the typed AST, not written by hand, and
 *     it is the mechanism OVR-009 measures first ("A 40-line JSON description replaces a 600-line
 *     file").
 *
 * `savedTokens` is `fullSourceTokens - summaryTokens`, `savedPercent` that difference as a
 * percentage of the full source rounded to one decimal, and `savingPositive` is `savedTokens > 0`.
 * The measurement also reports the line counts both sides (`fullSourceLines`, `summaryLines`),
 * the bytes of the source, and every diagnostic code the summary pass reported, so a fixture that
 * does not lower cleanly is visible in the result rather than silent.
 *
 * The runner also grades an answer: `runTask(task, answer)` measures the task and returns the
 * grader's verdict on the answer (`gradeAnswer`), and `runTaskSet(taskSet, answerOf)` does that
 * for every task and totals the tokens of the set. `answerOf` returning `null` means "no answer
 * to grade": the task is measured, `grade` is `null`, and the total counts it as ungraded.
 *
 * A task whose `files` hold more than one file uses `task.modulePath` for the first file and
 * `dirname(modulePath)/<file name>` for the others. `formatMeasurement`, `formatTaskRun` and
 * `formatTaskSetRun` render a result as the lines a report prints.
 */

import { posix } from "node:path";

import { lower } from "../../src/frontend/cst-to-ast.js";
import { lex } from "../../src/frontend/lexer.js";
import { parse } from "../../src/frontend/parser.js";
import { emitModuleSummary } from "../summary/emit.js";
import { renderSummary, summaryLineCount } from "../summary/format.js";
import {
  estimateTokens,
  gradeAnswer,
  type BenchmarkFile,
  type BenchmarkTask,
  type BenchmarkTaskKind,
  type BenchmarkTaskSet,
  type GradeResult,
} from "./taskset.js";

/** The lines a text has: a file that ends with a newline does not count the empty text after it
 *  (the same convention the summary's `source` block uses). */
export function countLines(text: string): number {
  if (text === "") return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/** What the summary pass made of one module: the rendered summary and its size. */
export interface SummaryMeasurement {
  /** The text `renderSummary` produced: the document an agent reads in place of the source. */
  readonly text: string;
  readonly lines: number;
  readonly tokens: number;
  /** Every diagnostic code the lexer, parser, lowerer and summary emitter reported, in that
   *  order. Empty for a module that compiles to a summary cleanly. */
  readonly diagnosticCodes: readonly string[];
}

/** The size of one file of the input module, and of the summary of it. */
export interface FileTokens {
  readonly file: string;
  readonly modulePath: string;
  readonly bytes: number;
  readonly lines: number;
  readonly tokens: number;
  readonly summaryLines: number;
  readonly summaryTokens: number;
}

/** One task measured: the full source on one side, the summary on the other, and the saving. */
export interface TaskMeasurement {
  readonly taskId: string;
  readonly kind: BenchmarkTaskKind;
  readonly modulePath: string;
  readonly files: readonly FileTokens[];
  readonly fullSourceTokens: number;
  readonly fullSourceLines: number;
  readonly fullSourceBytes: number;
  readonly summaryTokens: number;
  readonly summaryLines: number;
  /** The summaries of the task's files, in file order, concatenated. */
  readonly summaryText: string;
  readonly summaryDiagnostics: readonly string[];
  readonly savedTokens: number;
  /** The saving as a percentage of the full source, rounded to one decimal place. */
  readonly savedPercent: number;
  readonly savingPositive: boolean;
}

/** Compile one input file to its module summary and measure it on the token counter. */
export function summarizeFile(file: BenchmarkFile, modulePath: string): SummaryMeasurement {
  const lexed = lex(file.source);
  const parsed = parse(lexed.tokens);
  const lowered = lower(parsed.tree);
  const emitted = emitModuleSummary(lowered.ast, { source: file.source, modulePath });
  const text = renderSummary(emitted.summary);
  const diagnosticCodes = [
    ...lexed.diagnostics.map((diagnostic) => diagnostic.code),
    ...parsed.diagnostics.map((diagnostic) => diagnostic.code),
    ...lowered.diagnostics.map((diagnostic) => diagnostic.code),
    ...emitted.diagnostics.map((diagnostic) => diagnostic.code),
  ];
  return {
    text,
    lines: summaryLineCount(emitted.summary),
    tokens: estimateTokens(text),
    diagnosticCodes,
  };
}

/** The module path of the `index`-th file of a task: the task's own path for the first file, and
 *  the same directory with the file's name for the rest. */
export function modulePathOfFile(task: BenchmarkTask, index: number, file: BenchmarkFile): string {
  if (index === 0) return task.modulePath;
  return posix.join(posix.dirname(task.modulePath), file.path);
}

/** Measure one task: the tokens of the full source files against the tokens of the module
 *  summary, and the saving between them. */
export function measureTask(task: BenchmarkTask): TaskMeasurement {
  const files: FileTokens[] = [];
  const summaries: string[] = [];
  const diagnostics: string[] = [];
  let fullSourceTokens = 0;
  let fullSourceLines = 0;
  let fullSourceBytes = 0;
  let summaryTokens = 0;
  let summaryLines = 0;

  for (const [index, file] of task.files.entries()) {
    const modulePath = modulePathOfFile(task, index, file);
    const summary = summarizeFile(file, modulePath);
    const tokens = estimateTokens(file.source);
    const lines = countLines(file.source);
    const bytes = Buffer.byteLength(file.source, "utf8");
    files.push({
      file: file.path,
      modulePath,
      bytes,
      lines,
      tokens,
      summaryLines: summary.lines,
      summaryTokens: summary.tokens,
    });
    summaries.push(summary.text);
    diagnostics.push(...summary.diagnosticCodes);
    fullSourceTokens += tokens;
    fullSourceLines += lines;
    fullSourceBytes += bytes;
    summaryTokens += summary.tokens;
    summaryLines += summary.lines;
  }

  const savedTokens = fullSourceTokens - summaryTokens;
  const savedPercent =
    fullSourceTokens === 0 ? 0 : Math.round((savedTokens / fullSourceTokens) * 1000) / 10;

  return {
    taskId: task.id,
    kind: task.kind,
    modulePath: task.modulePath,
    files,
    fullSourceTokens,
    fullSourceLines,
    fullSourceBytes,
    summaryTokens,
    summaryLines,
    summaryText: summaries.join(""),
    summaryDiagnostics: diagnostics,
    savedTokens,
    savedPercent,
    savingPositive: savedTokens > 0,
  };
}

/** Measure every task of a set, in the order the set lists them. */
export function measureTaskSet(taskSet: BenchmarkTaskSet): readonly TaskMeasurement[] {
  return taskSet.tasks.map((task) => measureTask(task));
}

/** One task run: its measurement and the grader's verdict on the answer (`null` when the run had
 *  no answer to grade). */
export interface TaskRun {
  readonly measurement: TaskMeasurement;
  readonly grade: GradeResult | null;
}

/** Measure one task and grade an answer against it. Pass `null` for `answer` to measure only. */
export function runTask(task: BenchmarkTask, answer: string | null): TaskRun {
  const measurement = measureTask(task);
  return { measurement, grade: answer === null ? null : gradeAnswer(task, answer) };
}

/** The totals of a whole task set: how many tasks were graded and passed, and the tokens of the
 *  set on both sides of the comparison. */
export interface TaskSetTotal {
  readonly tasks: number;
  readonly graded: number;
  readonly passed: number;
  readonly failed: number;
  readonly fullSourceTokens: number;
  readonly summaryTokens: number;
  readonly savedTokens: number;
  readonly savedPercent: number;
}

/** Every task of a set run, and the set's totals. */
export interface TaskSetRun {
  readonly tasks: readonly TaskRun[];
  readonly total: TaskSetTotal;
}

/** Run every task of a set. `answerOf` gives the answer to grade for a task, or `null` to
 *  measure it without grading it; it defaults to "no answers". */
export function runTaskSet(
  taskSet: BenchmarkTaskSet,
  answerOf: (task: BenchmarkTask) => string | null = () => null,
): TaskSetRun {
  const tasks = taskSet.tasks.map((task) => runTask(task, answerOf(task)));
  let fullSourceTokens = 0;
  let summaryTokens = 0;
  let graded = 0;
  let passed = 0;
  for (const run of tasks) {
    fullSourceTokens += run.measurement.fullSourceTokens;
    summaryTokens += run.measurement.summaryTokens;
    if (run.grade !== null) {
      graded += 1;
      if (run.grade.passed) passed += 1;
    }
  }
  const savedTokens = fullSourceTokens - summaryTokens;
  const savedPercent =
    fullSourceTokens === 0 ? 0 : Math.round((savedTokens / fullSourceTokens) * 1000) / 10;
  return {
    tasks,
    total: {
      tasks: tasks.length,
      graded,
      passed,
      failed: graded - passed,
      fullSourceTokens,
      summaryTokens,
      savedTokens,
      savedPercent,
    },
  };
}

/** One measurement as the report's line: the two token counts and the saving between them. */
export function formatMeasurement(measurement: TaskMeasurement): string {
  const source = `${measurement.fullSourceTokens} tokens full source (${measurement.fullSourceLines} lines, ${measurement.fullSourceBytes} bytes)`;
  const summary = `${measurement.summaryTokens} tokens summary (${measurement.summaryLines} lines)`;
  const saved = `${measurement.savedTokens} tokens saved (${measurement.savedPercent.toFixed(1)}%)`;
  return `${measurement.taskId} [${measurement.kind}]: ${source} -> ${summary}, ${saved}`;
}

/** One task run as the report's line: the measurement and the grade. */
export function formatTaskRun(run: TaskRun): string {
  const line = formatMeasurement(run.measurement);
  if (run.grade === null) return `${line} | grade: not graded`;
  if (run.grade.passed) return `${line} | grade: pass`;
  const reasons: string[] = [];
  for (const snippet of run.grade.missingRequired) reasons.push(`missing ${JSON.stringify(snippet)}`);
  for (const snippet of run.grade.matchedForbidden) reasons.push(`forbidden ${JSON.stringify(snippet)}`);
  return `${line} | grade: fail (${reasons.join("; ")})`;
}

/** A whole task set run as the report's lines, one per task and a total at the end. */
export function formatTaskSetRun(run: TaskSetRun): string {
  const lines = run.tasks.map((task) => formatTaskRun(task));
  const total = run.total;
  lines.push(
    `total: ${total.tasks} tasks, ${total.graded} graded, ${total.passed} passed, ${total.failed} failed; ${total.fullSourceTokens} -> ${total.summaryTokens} tokens, ${total.savedTokens} saved (${total.savedPercent.toFixed(1)}%)`,
  );
  return `${lines.join("\n")}\n`;
}
