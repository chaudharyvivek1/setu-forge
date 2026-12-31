/** Setu compiler — the token benchmark task set, the token estimator and the grader (WP-042).
 *
 * Plan: OVR-009 / token-economy.md ("What the benchmark looks like. A 40-turn task: add a field to
 * a type, update three services, add a test ... Both runs are scored by a grader that checks the
 * same acceptance tests"), SUCCESS-METRICS ("Token saving on a 40-turn task 55% fewer tokens than
 * writing 3 targets by hand — token counter on the benchmark task set"). WP-043 (the benchmark
 * report) reads what this package measures; this package owns the task set, the counter and the
 * grader.
 *
 * **The task set.** A fixed, small set of tasks, each one an edit to one Setu module: add a
 * function, fix a bug, rename an item. A task is data: an `id`, a `kind`, a `title`, the `prompt`
 * an agent is given, the module it edits (`modulePath` plus the `files` that make it up), the
 * `expected` outcome the grader checks, and — when the fixture set ships them — the `correct` and
 * `wrong` answers the acceptance test grades. The set lives in a manifest (`taskset.json`) beside
 * the `.setu` modules it names; `loadTaskSet` reads it from a directory and `parseTaskSet` builds
 * it from the manifest text and a source reader, so a test can load a set without touching the
 * disk.
 *
 * **The token estimator.** A deterministic approximation, not a tokenizer: every document is
 * counted in Unicode code points and divided by `CHARS_PER_TOKEN` (4), rounded up, and the count
 * of a multi-file module is the sum of its files. Four characters per token is the usual rule of
 * thumb for English and for source code in a BPE tokenizer; it is off by a few percent either way
 * and it is off the same way on both sides of the comparison, which is what a saving measured on
 * this counter needs. The estimator adds no dependency, is a pure function of the text, and gives
 * the same number on every machine and every run — the benchmark is reproducible because of that,
 * and the plan's number can be recomputed from the fixture files alone. `estimateTokens` is the
 * whole of it.
 *
 * **The grader.** `gradeAnswer(task, answer)` compares one answer against the task's expected
 * outcome and returns a verdict with the reason. The comparison is on text, after `normalizeAnswer`
 * collapses every run of whitespace to one space and trims the ends — so an answer that indents
 * or wraps differently still matches, while a rename that missed a call site does not. A task's
 * expected outcome has two lists: `requiredSnippets`, every one of which the answer must contain,
 * and `forbiddenSnippets`, none of which it may contain (the code the fix must remove, the old
 * name the rename must leave no trace of). The answer passes only when every required snippet is
 * present and no forbidden snippet is. Matching is case-sensitive and on substrings: the snippets
 * are written in the normal form `normalizeAnswer` produces, and `validateTaskSet` refuses a task
 * whose snippets are empty, or whose required and forbidden lists contradict each other.
 *
 * Nothing here reads the environment, holds global state or writes a file.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The version of the manifest shape this module reads. Bumped only for a breaking change. */
export const BENCHMARK_TASKSET_VERSION = 1;

/** The manifest file a task set directory holds. */
export const BENCHMARK_TASKSET_FILE = "taskset.json";

/** The task kinds the set is built from: one per shape of edit the benchmark measures. */
export const BENCHMARK_TASK_KINDS = ["add-function", "fix-bug", "rename-item"] as const;

/** One kind of task: add a function, fix a bug, rename an item. */
export type BenchmarkTaskKind = (typeof BENCHMARK_TASK_KINDS)[number];

/** The characters one token is estimated to cover. See the header: the counter is
 *  `ceil(codePoints / CHARS_PER_TOKEN)`, a deterministic approximation of a tokenizer. */
export const CHARS_PER_TOKEN = 4;

/** One file of a task's input module: the name in the task set directory and its text. */
export interface BenchmarkFile {
  readonly path: string;
  readonly source: string;
}

/** What a correct answer looks like, as the grader checks it.
 *
 * `summary` is the outcome in words, for a report. `requiredSnippets` must all appear in the
 * answer; `forbiddenSnippets` must not appear. Both are in the normal form of `normalizeAnswer`. */
export interface BenchmarkExpectedOutcome {
  readonly summary: string;
  readonly requiredSnippets: readonly string[];
  readonly forbiddenSnippets: readonly string[];
}

/** The two answers a task's fixture ships: one the grader must accept and one it must reject. */
export interface BenchmarkAnswers {
  readonly correct: string;
  readonly wrong: string;
}

/** One benchmark task: the prompt, the input module and the expected outcome. */
export interface BenchmarkTask {
  readonly id: string;
  readonly kind: BenchmarkTaskKind;
  readonly title: string;
  readonly prompt: string;
  /** The path the module has in the repository, e.g. `src/billing/invoice.setu`. It is the
   *  module path the summary of the task's first file is emitted under. */
  readonly modulePath: string;
  readonly files: readonly BenchmarkFile[];
  readonly expected: BenchmarkExpectedOutcome;
  /** The fixture answers, when the task set ships them. Absent for a set that is only graded. */
  readonly answers?: BenchmarkAnswers;
}

/** A whole task set: the manifest's identity and its tasks. */
export interface BenchmarkTaskSet {
  readonly schemaVersion: number;
  readonly name: string;
  readonly description: string;
  readonly tasks: readonly BenchmarkTask[];
}

/** The number of tokens the estimator counts in one text.
 *
 * Deterministic and dependency-free: the code points of `text` divided by `CHARS_PER_TOKEN`,
 * rounded up, and 0 for the empty text. It is an approximation of a tokenizer (see the header),
 * applied identically to every text the benchmark compares. */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  let codePoints = 0;
  for (const _char of text) codePoints += 1;
  return Math.ceil(codePoints / CHARS_PER_TOKEN);
}

/** The estimated tokens of a module's files: one estimate per file, summed.
 *
 * Per file and not over the concatenation, because a tokenizer counts each document on its own
 * and the file boundary is not free. */
export function estimateTokensOfFiles(files: readonly BenchmarkFile[]): number {
  let total = 0;
  for (const file of files) total += estimateTokens(file.source);
  return total;
}

/** The normal form both the answer and the snippets are compared in: every run of whitespace
 *  collapsed to one space, and the ends trimmed. */
export function normalizeAnswer(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/** One check of the grader: a snippet and whether the answer satisfied it. */
export interface GradeCheck {
  readonly kind: "required" | "forbidden";
  readonly snippet: string;
  readonly satisfied: boolean;
}

/** The grader's verdict on one answer. */
export interface GradeResult {
  readonly taskId: string;
  readonly passed: boolean;
  readonly checks: readonly GradeCheck[];
  /** The required snippets the answer did not contain. */
  readonly missingRequired: readonly string[];
  /** The forbidden snippets the answer did contain. */
  readonly matchedForbidden: readonly string[];
}

/** Grade one answer against a task's expected outcome.
 *
 * The answer and every snippet are normalised with `normalizeAnswer`; a required snippet is
 * satisfied when it is a substring of the normalised answer, a forbidden one when it is not.
 * `passed` is true only when nothing is missing and nothing forbidden matched. */
export function gradeAnswer(task: BenchmarkTask, answer: string): GradeResult {
  const text = normalizeAnswer(answer);
  const checks: GradeCheck[] = [];
  const missingRequired: string[] = [];
  const matchedForbidden: string[] = [];

  for (const snippet of task.expected.requiredSnippets) {
    const needle = normalizeAnswer(snippet);
    const satisfied = needle.length > 0 && text.includes(needle);
    checks.push({ kind: "required", snippet, satisfied });
    if (!satisfied) missingRequired.push(snippet);
  }
  for (const snippet of task.expected.forbiddenSnippets) {
    const needle = normalizeAnswer(snippet);
    const satisfied = needle.length === 0 || !text.includes(needle);
    checks.push({ kind: "forbidden", snippet, satisfied });
    if (!satisfied) matchedForbidden.push(snippet);
  }

  return {
    taskId: task.id,
    passed: missingRequired.length === 0 && matchedForbidden.length === 0,
    checks,
    missingRequired,
    matchedForbidden,
  };
}

/** The problems with a task set, in the order they are found; an empty list is a valid set. */
export function validateTaskSet(taskSet: BenchmarkTaskSet): readonly string[] {
  const issues: string[] = [];
  if (taskSet.schemaVersion !== BENCHMARK_TASKSET_VERSION) {
    issues.push(
      `schemaVersion ${String(taskSet.schemaVersion)} is not the version this reader knows (${BENCHMARK_TASKSET_VERSION})`,
    );
  }
  if (taskSet.name.trim() === "") issues.push("the task set has no name");
  if (taskSet.tasks.length === 0) issues.push("the task set has no tasks");

  const seen = new Set<string>();
  for (const task of taskSet.tasks) {
    const where = `task ${task.id === "" ? "(no id)" : task.id}`;
    if (task.id.trim() === "") issues.push(`${where}: the task has no id`);
    if (seen.has(task.id)) issues.push(`${where}: the id is used by two tasks`);
    seen.add(task.id);
    if ((BENCHMARK_TASK_KINDS as readonly string[]).indexOf(task.kind) < 0) {
      issues.push(`${where}: unknown kind ${JSON.stringify(task.kind)}`);
    }
    if (task.title.trim() === "") issues.push(`${where}: the task has no title`);
    if (task.prompt.trim() === "") issues.push(`${where}: the task has no prompt`);
    if (task.modulePath.trim() === "") issues.push(`${where}: the task has no modulePath`);
    if (task.files.length === 0) issues.push(`${where}: the task has no input files`);
    for (const file of task.files) {
      if (file.path.trim() === "") issues.push(`${where}: an input file has no path`);
      if (file.source.trim() === "") issues.push(`${where}: the input file ${file.path} is empty`);
    }
    if (task.expected.summary.trim() === "") issues.push(`${where}: the expected outcome has no summary`);
    if (task.expected.requiredSnippets.length === 0) {
      issues.push(`${where}: the expected outcome has no required snippet`);
    }
    for (const snippet of task.expected.requiredSnippets) {
      if (normalizeAnswer(snippet) === "") issues.push(`${where}: a required snippet is empty`);
    }
    for (const snippet of task.expected.forbiddenSnippets) {
      if (normalizeAnswer(snippet) === "") issues.push(`${where}: a forbidden snippet is empty`);
    }
    const forbidden = new Set(task.expected.forbiddenSnippets.map(normalizeAnswer));
    for (const snippet of task.expected.requiredSnippets) {
      if (forbidden.has(normalizeAnswer(snippet))) {
        issues.push(`${where}: the snippet ${JSON.stringify(snippet)} is both required and forbidden`);
      }
    }
  }
  return issues;
}

/** A record with string keys: the shape every object of the manifest must have. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read a required string field of a manifest object, or throw naming where it is missing. */
function stringField(record: Record<string, unknown>, key: string, where: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`benchmark task set: ${where}.${key} must be a string`);
  }
  return value;
}

/** Read a required list of strings, or throw naming where it is missing. */
function stringListField(record: Record<string, unknown>, key: string, where: string): string[] {
  const value = record[key];
  if (!Array.isArray(value)) {
    throw new Error(`benchmark task set: ${where}.${key} must be a list of strings`);
  }
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") {
      throw new Error(`benchmark task set: ${where}.${key} must hold strings only`);
    }
    out.push(entry);
  }
  return out;
}

/** Build a task set from the manifest text and a reader for the files it names.
 *
 * `sourceOf(name)` returns the text of a file the manifest lists by name — the module's input
 * files and, when the task ships them, its two answers. A manifest that is not JSON, a field of
 * the wrong type, or a set that fails `validateTaskSet` throws an `Error` that names the task and
 * the field. */
export function parseTaskSet(
  manifestJson: string,
  sourceOf: (fileName: string) => string,
): BenchmarkTaskSet {
  let raw: unknown;
  try {
    raw = JSON.parse(manifestJson) as unknown;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`benchmark task set: the manifest is not JSON (${reason})`);
  }
  if (!isRecord(raw)) throw new Error("benchmark task set: the manifest must be a JSON object");
  const schemaVersion = raw["schemaVersion"];
  if (typeof schemaVersion !== "number") {
    throw new Error("benchmark task set: the manifest has no numeric schemaVersion");
  }
  const rawTasks = raw["tasks"];
  if (!Array.isArray(rawTasks)) throw new Error("benchmark task set: the manifest has no tasks list");

  const tasks: BenchmarkTask[] = [];
  for (const [index, rawTask] of rawTasks.entries()) {
    const where = `tasks[${index}]`;
    if (!isRecord(rawTask)) throw new Error(`benchmark task set: ${where} must be an object`);
    const id = stringField(rawTask, "id", where);
    const kind = stringField(rawTask, "kind", where);
    if ((BENCHMARK_TASK_KINDS as readonly string[]).indexOf(kind) < 0) {
      throw new Error(`benchmark task set: ${where} (${id}) has the unknown kind ${JSON.stringify(kind)}`);
    }
    const files: BenchmarkFile[] = stringListField(rawTask, "files", where).map((path) => ({
      path,
      source: sourceOf(path),
    }));
    const rawExpected = rawTask["expected"];
    if (!isRecord(rawExpected)) {
      throw new Error(`benchmark task set: ${where} (${id}) has no expected outcome`);
    }
    const expected: BenchmarkExpectedOutcome = {
      summary: stringField(rawExpected, "summary", `${where}.expected`),
      requiredSnippets: stringListField(rawExpected, "requiredSnippets", `${where}.expected`),
      forbiddenSnippets: stringListField(rawExpected, "forbiddenSnippets", `${where}.expected`),
    };
    const rawAnswers = rawTask["answers"];
    let answers: BenchmarkAnswers | undefined;
    if (rawAnswers !== undefined) {
      if (!isRecord(rawAnswers)) {
        throw new Error(`benchmark task set: ${where} (${id}) has an answers field that is not an object`);
      }
      answers = {
        correct: sourceOf(stringField(rawAnswers, "correct", `${where}.answers`)),
        wrong: sourceOf(stringField(rawAnswers, "wrong", `${where}.answers`)),
      };
    }
    tasks.push({
      id,
      kind: kind as BenchmarkTaskKind,
      title: stringField(rawTask, "title", where),
      prompt: stringField(rawTask, "prompt", where),
      modulePath: stringField(rawTask, "modulePath", where),
      files,
      expected,
      ...(answers === undefined ? {} : { answers }),
    });
  }

  const taskSet: BenchmarkTaskSet = {
    schemaVersion,
    name: stringField(raw, "name", "manifest"),
    description: stringField(raw, "description", "manifest"),
    tasks,
  };
  const issues = validateTaskSet(taskSet);
  if (issues.length > 0) {
    throw new Error(`benchmark task set: invalid set:\n  - ${issues.join("\n  - ")}`);
  }
  return taskSet;
}

/** Load the task set a directory holds: `taskset.json` and the files it names, read from disk. */
export function loadTaskSet(directory: string): BenchmarkTaskSet {
  const manifestJson = readFileSync(join(directory, BENCHMARK_TASKSET_FILE), "utf8");
  return parseTaskSet(manifestJson, (fileName) => readFileSync(join(directory, fileName), "utf8"));
}

/** The task with this id, or `undefined` when the set has none. */
export function findBenchmarkTask(
  taskSet: BenchmarkTaskSet,
  id: string,
): BenchmarkTask | undefined {
  for (const task of taskSet.tasks) {
    if (task.id === id) return task;
  }
  return undefined;
}
