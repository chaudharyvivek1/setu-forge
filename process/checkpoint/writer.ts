/** Setu compiler — the checkpoint writer (WP-114).
 *
 * Plan: LONG-015 ("A checkpoint is the smallest state that lets a fresh session continue"; "A
 * checkpoint is written at every verified step"; "a checkpoint that cannot be resumed from is a
 * bug in the task, not in the runtime"; "The file format is one JSON object"), LONG-022 (one
 * format and one test for the handoff), LONG-029 (replay from the last checkpoint). Work package:
 * WP-114 (checkpoint: schema and writer).
 *
 * The API
 * -------
 *   validate(value)                 -> the problems with a checkpoint value, `[]` when it is valid
 *   parseCheckpoint(text)           -> a checkpoint from its JSON text (validated, normalised)
 *   renderCheckpoint(checkpoint)    -> the deterministic JSON text of a checkpoint
 *   readCheckpoint(path)            -> parseCheckpoint of a file
 *   writeCheckpoint(path, cp)       -> renderCheckpoint into a file
 *   renderCheckpointList / parseCheckpointList / readCheckpointList / writeCheckpointList
 *   lastCheckpoint(checkpoints)     -> the checkpoint with the greatest step, or null
 *   lastCheckpointFor(list, taskId) -> the same, for one task's checkpoints
 *   normalizeCheckpoint(checkpoint) -> the canonical form: files sorted, JSON keys sorted
 *
 * Determinism
 * -----------
 * `renderCheckpoint` writes keys in the order `schema.ts` declares them, writes the nested JSON
 * of the ledger, the assumption log and the effect answers with its object keys sorted, sorts
 * `files` by path, and emits two-space indented JSON with one trailing newline. So the same
 * state always gives the same bytes: the order the caller built the object in does not show, and
 * writing the same checkpoint twice gives two identical files. `parseCheckpoint` returns the
 * normalised form, so `renderCheckpoint(parseCheckpoint(text)) === text` for any checkpoint this
 * writer produced.
 *
 * Validation
 * ----------
 * `validate` never throws: it returns every problem it finds, each with a path and a message, so
 * a caller can report all of them at once. `parseCheckpoint`, `renderCheckpoint` and the list
 * functions validate and throw `CheckpointError` carrying the same problems — a checkpoint that
 * is not valid is not written and not resumed from. JSON that does not parse is a
 * `CheckpointError` with a single problem at `$` too.
 *
 * Errors are `CheckpointError`, not diagnostics: this is a data structure the runtime calls, and
 * the plan's diagnostic catalogue has no family for it.
 *
 * The file format
 * ---------------
 *
 *     {
 *       "schemaVersion": 1,
 *       "taskId": "long-task-200",
 *       "step": 3,
 *       "nextStep": "4: run the gate",
 *       "lastGreenTest": {"step": 3, "command": "npm test", "ok": true},
 *       "ledger": [
 *         {"check": "npm test", "file": "src/a.ts", "status": "verified"},
 *         {"check": "npm test", "file": "src/b.ts", "status": "applied"}
 *       ],
 *       "files": [
 *         {"path": "src/a.ts", "hash": "9f2c..."}
 *       ],
 *       "effects": {
 *         "clock": [{"step": 1, "instant": "2026-01-31T09:00:00Z"}],
 *         "randomness": [{"step": 2, "value": 0.5}],
 *         "tools": [{"step": 3, "tool": "run_tests", "answer": {"passed": 533}}]
 *       }
 *     }
 *
 * A checkpoint list is one object holding the checkpoints in the order they were written:
 *
 *     {"schemaVersion": 1, "checkpoints": [ ... ]}
 */

import { readFileSync, writeFileSync } from "node:fs";

import {
  CHECKPOINT_FIELDS,
  CHECKPOINT_SCHEMA_VERSION,
  CLOCK_ANSWER_FIELDS,
  EFFECT_FIELDS,
  FILE_FIELDS,
  GREEN_TEST_FIELDS,
  RANDOM_ANSWER_FIELDS,
  TOOL_ANSWER_FIELDS,
  type AssumptionEntry,
  type Checkpoint,
  type CheckpointFile,
  type CheckpointProblem,
  type ClockAnswer,
  type EffectAnswers,
  type GreenTest,
  type JsonValue,
  type LedgerEntry,
  type RandomAnswer,
  type ToolAnswer,
} from "./schema.js";

/** A checkpoint that could not be read, validated or written.
 *
 * `problems` is the list `validate` produced, empty when the failure was not a validation one
 * (a file that could not be read, for instance). `message` is one line naming every problem. */
export class CheckpointError extends Error {
  readonly problems: readonly CheckpointProblem[];

  constructor(message: string, problems: readonly CheckpointProblem[] = []) {
    super(message);
    this.name = "CheckpointError";
    this.problems = problems;
  }
}

/** The fields a checkpoint-list object may carry. */
const CHECKPOINT_LIST_FIELDS = Object.freeze(["schemaVersion", "checkpoints"]);

/** An ISO 8601 instant with a zone: `2026-01-31T09:00:00Z` or `2026-01-31T09:00:00.250+05:30`. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** Code-point order, independent of the host locale. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A JSON object: not null, not an array, not a primitive. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A plain object: an object literal (or `Object.create(null)`), not a `Date`, `Map` or class
 *  instance. Only a plain object has a JSON form. */
function isPlainObject(value: object): boolean {
  const prototype = Object.getPrototypeOf(value) as object | null;
  return prototype === Object.prototype || prototype === null;
}

/** A number that is an integer: `1` yes, `1.5` no, `"1"` no, `NaN` no. */
function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

/** Whether a value has a JSON form: null, a boolean, a finite number, a string, an array of JSON
 *  values, or a plain object of JSON values. `undefined`, `NaN`, `Infinity`, a `Date`, a `Map` and
 *  a cycle all fail — none of them survives a round trip through JSON. */
function isJsonValue(value: unknown, seen: Set<object> = new Set<object>()): boolean {
  if (value === null) return true;
  switch (typeof value) {
    case "boolean":
    case "string":
      return true;
    case "number":
      return Number.isFinite(value);
    case "object":
      break;
    default:
      return false;
  }
  const object = value as object;
  if (seen.has(object)) return false;
  seen.add(object);
  let ok: boolean;
  if (Array.isArray(value)) {
    ok = value.every((item) => isJsonValue(item, seen));
  } else if (isRecord(value) && isPlainObject(value)) {
    ok = Object.keys(value).every((key) => isJsonValue(value[key], seen));
  } else {
    // A `Date`, a `Map`, a `RegExp`, a class instance: an object JSON would flatten to `{}` or to
    // nothing, so it has no JSON form.
    ok = false;
  }
  seen.delete(object);
  return ok;
}

/** The canonical form of a JSON value: a deep copy with every object's keys in code-point order
 *  and `-0` written as `0`, so two equal values serialise to the same text whatever order their
 *  keys were inserted in. Only called on values `validate` accepted. */
function canonicalJsonValue(value: JsonValue): JsonValue {
  if (value === null) return null;
  if (typeof value === "number") return value === 0 ? 0 : value;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => canonicalJsonValue(item));
  const record = value as Record<string, JsonValue>;
  const sorted: { [key: string]: JsonValue } = {};
  for (const key of Object.keys(record).sort(compareText)) {
    const entry = record[key];
    if (entry !== undefined) sorted[key] = canonicalJsonValue(entry);
  }
  return sorted;
}

/** Report every field of `record` that is not in `allowed`. */
function rejectUnknownFields(
  record: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  problems: CheckpointProblem[],
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      problems.push({ path: `${path}.${key}`, message: "is not a field of this schema" });
    }
  }
}

/** Whether `path` is a repository-relative file path: not absolute, no backslash, no `..` segment. */
function isRepoRelativePath(path: string): boolean {
  if (path.startsWith("/") || path.includes("\\")) return false;
  return !path.split("/").some((segment) => segment === ".." || segment === "." || segment === "");
}

/** The message of an unknown thrown value. */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------------------------
// validate
// ---------------------------------------------------------------------------------------------

/** Every problem with a candidate checkpoint value, `[]` when it is a valid checkpoint.
 *
 * Never throws and never stops at the first problem: a caller can report the whole list, and each
 * problem carries the path of the value it is about. */
export function validate(value: unknown): CheckpointProblem[] {
  const problems: CheckpointProblem[] = [];
  validateCheckpoint(value, "$", problems);
  return problems;
}

function validateCheckpoint(value: unknown, path: string, problems: CheckpointProblem[]): void {
  if (!isRecord(value)) {
    problems.push({ path, message: "must be a checkpoint object" });
    return;
  }
  rejectUnknownFields(value, CHECKPOINT_FIELDS, path, problems);

  const version = value["schemaVersion"];
  if (!isInteger(version)) {
    problems.push({ path: `${path}.schemaVersion`, message: "must be an integer" });
  } else if (version !== CHECKPOINT_SCHEMA_VERSION) {
    problems.push({
      path: `${path}.schemaVersion`,
      message: `unsupported schema version ${version} (this reader supports ${CHECKPOINT_SCHEMA_VERSION})`,
    });
  }

  const taskId = value["taskId"];
  if (typeof taskId !== "string" || taskId.trim() === "") {
    problems.push({ path: `${path}.taskId`, message: "must be a non-empty string" });
  }

  const step = value["step"];
  let maxStep: number | null = null;
  if (!isInteger(step) || step < 0) {
    problems.push({ path: `${path}.step`, message: "must be a non-negative integer" });
  } else {
    maxStep = step;
  }

  const nextStep = value["nextStep"];
  if (nextStep !== undefined && nextStep !== null) {
    if (typeof nextStep !== "string" || nextStep.trim() === "") {
      problems.push({ path: `${path}.nextStep`, message: "must be a non-empty string or null" });
    }
  }

  const greenTest = value["lastGreenTest"];
  if (greenTest !== undefined && greenTest !== null) {
    validateGreenTest(greenTest, `${path}.lastGreenTest`, maxStep, problems);
  }

  const ledger = value["ledger"];
  if (!Array.isArray(ledger)) {
    problems.push({ path: `${path}.ledger`, message: "must be an array of ledger entries" });
  } else {
    ledger.forEach((entry, index) => {
      if (!isJsonValue(entry)) {
        problems.push({ path: `${path}.ledger[${index}]`, message: "must be a JSON value" });
      }
    });
  }

  const assumptions = value["assumptions"];
  if (assumptions !== undefined) {
    if (!Array.isArray(assumptions)) {
      problems.push({ path: `${path}.assumptions`, message: "must be an array of assumption entries" });
    } else {
      assumptions.forEach((entry, index) => {
        if (!isJsonValue(entry)) {
          problems.push({ path: `${path}.assumptions[${index}]`, message: "must be a JSON value" });
        }
      });
    }
  }

  validateFiles(value["files"], `${path}.files`, problems);
  validateEffects(value["effects"], `${path}.effects`, maxStep, problems);
}

function validateGreenTest(
  value: unknown,
  path: string,
  maxStep: number | null,
  problems: CheckpointProblem[],
): void {
  if (!isRecord(value)) {
    problems.push({ path, message: "must be a {step, command, ok} object" });
    return;
  }
  rejectUnknownFields(value, GREEN_TEST_FIELDS, path, problems);

  const step = value["step"];
  if (!isInteger(step) || step < 0) {
    problems.push({ path: `${path}.step`, message: "must be a non-negative integer" });
  } else if (maxStep !== null && step > maxStep) {
    problems.push({ path: `${path}.step`, message: `must not be after the checkpoint's step ${maxStep}` });
  }

  const command = value["command"];
  if (typeof command !== "string" || command.trim() === "") {
    problems.push({ path: `${path}.command`, message: "must be a non-empty string" });
  }

  if (typeof value["ok"] !== "boolean") {
    problems.push({ path: `${path}.ok`, message: "must be true or false" });
  }
}

function validateFiles(value: unknown, path: string, problems: CheckpointProblem[]): void {
  if (!Array.isArray(value)) {
    problems.push({ path, message: "must be an array of {path, hash} entries" });
    return;
  }
  const firstIndex = new Map<string, number>();
  value.forEach((entry, index) => {
    const entryPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      problems.push({ path: entryPath, message: "must be a {path, hash} object" });
      return;
    }
    rejectUnknownFields(entry, FILE_FIELDS, entryPath, problems);

    const filePath = entry["path"];
    if (typeof filePath !== "string" || filePath.trim() === "") {
      problems.push({ path: `${entryPath}.path`, message: "must be a non-empty string" });
    } else if (!isRepoRelativePath(filePath)) {
      problems.push({
        path: `${entryPath}.path`,
        message: "must be a repository-relative path (no leading slash, no backslash, no '..' or '.' segment)",
      });
    } else {
      const previous = firstIndex.get(filePath);
      if (previous === undefined) {
        firstIndex.set(filePath, index);
      } else {
        problems.push({
          path: `${entryPath}.path`,
          message: `duplicates the file "${filePath}" already listed at index ${previous}`,
        });
      }
    }

    const hash = entry["hash"];
    if (typeof hash !== "string" || hash.trim() === "" || /\s/.test(hash)) {
      problems.push({ path: `${entryPath}.hash`, message: "must be a non-empty hash string with no whitespace" });
    }
  });
}

function validateEffects(
  value: unknown,
  path: string,
  maxStep: number | null,
  problems: CheckpointProblem[],
): void {
  if (!isRecord(value)) {
    problems.push({ path, message: "must be an object with clock, randomness and tools arrays" });
    return;
  }
  rejectUnknownFields(value, EFFECT_FIELDS, path, problems);
  validateClockAnswers(value["clock"], `${path}.clock`, maxStep, problems);
  validateRandomAnswers(value["randomness"], `${path}.randomness`, maxStep, problems);
  validateToolAnswers(value["tools"], `${path}.tools`, maxStep, problems);
}

/** The step of one answer in an effect-answer list, checked for order against the answer before. */
function validateAnswerStep(
  value: Record<string, unknown>,
  path: string,
  maxStep: number | null,
  previousStep: number | null,
  problems: CheckpointProblem[],
): number | null {
  const step = value["step"];
  if (!isInteger(step) || step < 0) {
    problems.push({ path: `${path}.step`, message: "must be a non-negative integer" });
    return null;
  }
  if (previousStep !== null && step < previousStep) {
    problems.push({
      path: `${path}.step`,
      message: `must be in non-decreasing step order (the answer before it is at step ${previousStep})`,
    });
  }
  if (maxStep !== null && step > maxStep) {
    problems.push({ path: `${path}.step`, message: `must not be after the checkpoint's step ${maxStep}` });
  }
  return step;
}

function validateClockAnswers(
  value: unknown,
  path: string,
  maxStep: number | null,
  problems: CheckpointProblem[],
): void {
  if (!Array.isArray(value)) {
    problems.push({ path, message: "must be an array of {step, instant} answers" });
    return;
  }
  let previousStep: number | null = null;
  value.forEach((entry, index) => {
    const entryPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      problems.push({ path: entryPath, message: "must be a {step, instant} object" });
      return;
    }
    rejectUnknownFields(entry, CLOCK_ANSWER_FIELDS, entryPath, problems);
    const step = validateAnswerStep(entry, entryPath, maxStep, previousStep, problems);
    if (step !== null) previousStep = step;

    const instant = entry["instant"];
    if (typeof instant !== "string" || !ISO_INSTANT.test(instant) || Number.isNaN(Date.parse(instant))) {
      problems.push({
        path: `${entryPath}.instant`,
        message: "must be an ISO 8601 instant with a zone (for example 2026-01-31T09:00:00Z)",
      });
    }
  });
}

function validateRandomAnswers(
  value: unknown,
  path: string,
  maxStep: number | null,
  problems: CheckpointProblem[],
): void {
  if (!Array.isArray(value)) {
    problems.push({ path, message: "must be an array of {step, value} answers" });
    return;
  }
  let previousStep: number | null = null;
  value.forEach((entry, index) => {
    const entryPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      problems.push({ path: entryPath, message: "must be a {step, value} object" });
      return;
    }
    rejectUnknownFields(entry, RANDOM_ANSWER_FIELDS, entryPath, problems);
    const step = validateAnswerStep(entry, entryPath, maxStep, previousStep, problems);
    if (step !== null) previousStep = step;

    if (!("value" in entry) || !isJsonValue(entry["value"])) {
      problems.push({ path: `${entryPath}.value`, message: "must be a JSON value" });
    }
  });
}

function validateToolAnswers(
  value: unknown,
  path: string,
  maxStep: number | null,
  problems: CheckpointProblem[],
): void {
  if (!Array.isArray(value)) {
    problems.push({ path, message: "must be an array of {step, tool, answer} answers" });
    return;
  }
  let previousStep: number | null = null;
  value.forEach((entry, index) => {
    const entryPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      problems.push({ path: entryPath, message: "must be a {step, tool, answer} object" });
      return;
    }
    rejectUnknownFields(entry, TOOL_ANSWER_FIELDS, entryPath, problems);
    const step = validateAnswerStep(entry, entryPath, maxStep, previousStep, problems);
    if (step !== null) previousStep = step;

    const tool = entry["tool"];
    if (typeof tool !== "string" || tool.trim() === "") {
      problems.push({ path: `${entryPath}.tool`, message: "must be a non-empty string" });
    }
    if (!("answer" in entry) || !isJsonValue(entry["answer"])) {
      problems.push({ path: `${entryPath}.answer`, message: "must be a JSON value" });
    }
  });
}

// ---------------------------------------------------------------------------------------------
// normalise and render
// ---------------------------------------------------------------------------------------------

/** The canonical form of a checkpoint: `files` sorted by path (then hash), the JSON of the ledger,
 *  the assumption log and the effect answers with every object's keys in code-point order, `-0`
 *  written as `0`. Nothing else changes: the ledger keeps its order, the effect answers keep
 *  theirs. `parseCheckpoint` returns this form, and `renderCheckpoint` writes it. */
export function normalizeCheckpoint(checkpoint: Checkpoint): Checkpoint {
  const out: {
    schemaVersion: number;
    taskId: string;
    step: number;
    nextStep?: string | null;
    lastGreenTest?: GreenTest | null;
    ledger: readonly LedgerEntry[];
    assumptions?: readonly AssumptionEntry[];
    files: readonly CheckpointFile[];
    effects: EffectAnswers;
  } = {
    schemaVersion: checkpoint.schemaVersion,
    taskId: checkpoint.taskId,
    step: checkpoint.step,
    ledger: checkpoint.ledger.map((entry) => canonicalJsonValue(entry)),
    files: [...checkpoint.files]
      .sort((a, b) => compareText(a.path, b.path) || compareText(a.hash, b.hash))
      .map((file) => ({ path: file.path, hash: file.hash })),
    effects: {
      clock: checkpoint.effects.clock.map((answer): ClockAnswer => ({ step: answer.step, instant: answer.instant })),
      randomness: checkpoint.effects.randomness.map((answer): RandomAnswer => ({
        step: answer.step,
        value: canonicalJsonValue(answer.value),
      })),
      tools: checkpoint.effects.tools.map((answer): ToolAnswer => ({
        step: answer.step,
        tool: answer.tool,
        answer: canonicalJsonValue(answer.answer),
      })),
    },
  };
  if (checkpoint.nextStep !== undefined) out.nextStep = checkpoint.nextStep;
  if (checkpoint.lastGreenTest !== undefined) {
    const green = checkpoint.lastGreenTest;
    out.lastGreenTest = green === null ? null : { step: green.step, command: green.command, ok: green.ok };
  }
  if (checkpoint.assumptions !== undefined) {
    out.assumptions = checkpoint.assumptions.map((entry) => canonicalJsonValue(entry));
  }
  return out;
}

/** The plain object `renderCheckpoint` serialises: the fields in the order `schema.ts` declares
 *  them, the optional ones left out when the checkpoint does not carry them. */
function wireCheckpoint(checkpoint: Checkpoint): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    schemaVersion: checkpoint.schemaVersion,
    taskId: checkpoint.taskId,
    step: checkpoint.step,
  };
  if (checkpoint.nextStep !== undefined) wire["nextStep"] = checkpoint.nextStep;
  if (checkpoint.lastGreenTest !== undefined) {
    const green = checkpoint.lastGreenTest;
    wire["lastGreenTest"] = green === null ? null : { step: green.step, command: green.command, ok: green.ok };
  }
  wire["ledger"] = checkpoint.ledger;
  if (checkpoint.assumptions !== undefined) wire["assumptions"] = checkpoint.assumptions;
  wire["files"] = checkpoint.files.map((file) => ({ path: file.path, hash: file.hash }));
  wire["effects"] = {
    clock: checkpoint.effects.clock.map((answer) => ({ step: answer.step, instant: answer.instant })),
    randomness: checkpoint.effects.randomness.map((answer) => ({ step: answer.step, value: answer.value })),
    tools: checkpoint.effects.tools.map((answer) => ({
      step: answer.step,
      tool: answer.tool,
      answer: answer.answer,
    })),
  };
  return wire;
}

/** The `CheckpointError` for a set of problems. */
function invalid(what: string, problems: readonly CheckpointProblem[]): CheckpointError {
  const detail = problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ");
  return new CheckpointError(`${what} is invalid: ${detail}`, problems);
}

/** The deterministic JSON text of a checkpoint: two-space indent, keys in schema order, files
 *  sorted by path, ledger and effect-answer JSON with its own keys sorted, one trailing newline.
 *
 * Validates first and throws `CheckpointError` on an invalid checkpoint: a checkpoint that cannot
 * be resumed from is not written. */
export function renderCheckpoint(checkpoint: Checkpoint): string {
  const problems = validate(checkpoint);
  if (problems.length > 0) throw invalid("checkpoint", problems);
  const wire = wireCheckpoint(normalizeCheckpoint(checkpoint));
  return `${JSON.stringify(wire, null, 2)}\n`;
}

/** Parse JSON text, turning a syntax error into a `CheckpointError` at `$`. */
function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new CheckpointError(`${what} is not valid JSON: ${describeError(error)}`, [
      { path: "$", message: `is not valid JSON: ${describeError(error)}` },
    ]);
  }
}

/** Build a checkpoint from a value `validate` accepted. */
function checkpointFromWire(value: Record<string, unknown>): Checkpoint {
  const out: {
    schemaVersion: number;
    taskId: string;
    step: number;
    nextStep?: string | null;
    lastGreenTest?: GreenTest | null;
    ledger: readonly LedgerEntry[];
    assumptions?: readonly AssumptionEntry[];
    files: readonly CheckpointFile[];
    effects: EffectAnswers;
  } = {
    schemaVersion: value["schemaVersion"] as number,
    taskId: value["taskId"] as string,
    step: value["step"] as number,
    ledger: value["ledger"] as readonly LedgerEntry[],
    files: value["files"] as readonly CheckpointFile[],
    effects: value["effects"] as EffectAnswers,
  };
  if (value["nextStep"] !== undefined) out.nextStep = value["nextStep"] as string | null;
  if (value["lastGreenTest"] !== undefined) out.lastGreenTest = value["lastGreenTest"] as GreenTest | null;
  if (value["assumptions"] !== undefined) out.assumptions = value["assumptions"] as readonly AssumptionEntry[];
  return out;
}

/** A checkpoint from its JSON text. Validates and throws `CheckpointError` with every problem
 *  when the text is not a valid checkpoint, and returns the canonical form when it is. */
export function parseCheckpoint(text: string): Checkpoint {
  const value = parseJson(text, "checkpoint");
  const problems = validate(value);
  if (problems.length > 0) throw invalid("checkpoint", problems);
  return normalizeCheckpoint(checkpointFromWire(value as Record<string, unknown>));
}

/** Read a checkpoint file. `CheckpointError` when the file cannot be read, is not JSON, or is not
 *  a valid checkpoint. */
export function readCheckpoint(filePath: string): Checkpoint {
  return parseCheckpoint(readText(filePath, "checkpoint"));
}

/** Write a checkpoint file: the text `renderCheckpoint` produces, in UTF-8. Validates first, so an
 *  invalid checkpoint throws `CheckpointError` and the file is left as it was. */
export function writeCheckpoint(filePath: string, checkpoint: Checkpoint): void {
  const text = renderCheckpoint(checkpoint);
  writeFileSync(filePath, text, "utf8");
}

function readText(filePath: string, what: string): string {
  try {
    return readFileSync(filePath, "utf8");
  } catch (error) {
    throw new CheckpointError(`cannot read ${what} file ${filePath}: ${describeError(error)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// the checkpoint list and the last-checkpoint lookup
// ---------------------------------------------------------------------------------------------

/** The deterministic JSON text of a checkpoint list: the checkpoints in the order given, each one
 *  in the form `renderCheckpoint` writes. Validates every checkpoint first and throws
 *  `CheckpointError` with paths like `$.checkpoints[2].step`. */
export function renderCheckpointList(checkpoints: readonly Checkpoint[]): string {
  const problems: CheckpointProblem[] = [];
  checkpoints.forEach((checkpoint, index) => {
    validateCheckpoint(checkpoint, `$.checkpoints[${index}]`, problems);
  });
  if (problems.length > 0) throw invalid("checkpoint list", problems);
  const wire = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    checkpoints: checkpoints.map((checkpoint) => wireCheckpoint(normalizeCheckpoint(checkpoint))),
  };
  return `${JSON.stringify(wire, null, 2)}\n`;
}

/** A checkpoint list from its JSON text: `{"schemaVersion": 1, "checkpoints": [...]}`. Validates
 *  and throws `CheckpointError` with every problem when the text is not a valid list. */
export function parseCheckpointList(text: string): Checkpoint[] {
  const value = parseJson(text, "checkpoint list");
  if (!isRecord(value)) {
    throw new CheckpointError("checkpoint list is invalid: $: must be a checkpoint list object", [
      { path: "$", message: "must be a checkpoint list object" },
    ]);
  }
  const problems: CheckpointProblem[] = [];
  rejectUnknownFields(value, CHECKPOINT_LIST_FIELDS, "$", problems);

  const version = value["schemaVersion"];
  if (!isInteger(version)) {
    problems.push({ path: "$.schemaVersion", message: "must be an integer" });
  } else if (version !== CHECKPOINT_SCHEMA_VERSION) {
    problems.push({
      path: "$.schemaVersion",
      message: `unsupported schema version ${version} (this reader supports ${CHECKPOINT_SCHEMA_VERSION})`,
    });
  }

  const entries = value["checkpoints"];
  if (!Array.isArray(entries)) {
    problems.push({ path: "$.checkpoints", message: "must be an array of checkpoints" });
  } else {
    entries.forEach((entry, index) => {
      validateCheckpoint(entry, `$.checkpoints[${index}]`, problems);
    });
  }
  if (problems.length > 0) throw invalid("checkpoint list", problems);

  return (entries as Record<string, unknown>[]).map((entry) => normalizeCheckpoint(checkpointFromWire(entry)));
}

/** Read a checkpoint-list file. `CheckpointError` when the file cannot be read, is not JSON, or is
 *  not a valid list. */
export function readCheckpointList(filePath: string): Checkpoint[] {
  return parseCheckpointList(readText(filePath, "checkpoint list"));
}

/** Write a checkpoint-list file: the text `renderCheckpointList` produces, in UTF-8. */
export function writeCheckpointList(filePath: string, checkpoints: readonly Checkpoint[]): void {
  const text = renderCheckpointList(checkpoints);
  writeFileSync(filePath, text, "utf8");
}

/** The last checkpoint in a list: the one with the greatest `step`.
 *
 * A task's checkpoints are written in step order, so the last one written is the one with the
 * greatest step; when two entries share a step the later entry in the list wins, because it is
 * the one written later. An empty list has no last checkpoint and gives `null`. The list is not
 * sorted and not modified. */
export function lastCheckpoint(checkpoints: readonly Checkpoint[]): Checkpoint | null {
  let last: Checkpoint | null = null;
  for (const checkpoint of checkpoints) {
    if (last === null || checkpoint.step >= last.step) last = checkpoint;
  }
  return last;
}

/** The last checkpoint of one task in a list that may hold several tasks: the same lookup as
 *  `lastCheckpoint`, over the entries whose `taskId` is `taskId`. `null` when the list holds none
 *  for that task. */
export function lastCheckpointFor(checkpoints: readonly Checkpoint[], taskId: string): Checkpoint | null {
  return lastCheckpoint(checkpoints.filter((checkpoint) => checkpoint.taskId === taskId));
}
