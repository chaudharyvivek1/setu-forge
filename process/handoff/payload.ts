/** Setu compiler — the handoff payload: validate, render, parse, measure, shrink (WP-124).
 *
 * Plan: LONG-022 / 11-long-tasks/session-handoff.md — "A fresh session gets a handoff payload, not
 * a transcript: the goal, the ledger, the assumption log, the checkpoint, the last gate result
 * and the next step. The payload is typed and its size is capped (about 1,500 tokens), which is
 * what makes a 200-step task affordable: the agent does not re-read the history, it reads the
 * state." Work package: WP-124 (handoff payload: schema and size cap). The schema and the cap are
 * in `schema.ts`.
 *
 * The API
 * -------
 *   validate(value)              -> the problems with a payload value, `[]` when it is valid
 *   renderHandoff(payload)       -> the deterministic JSON text; refuses an invalid or over-cap one
 *   parseHandoff(text)           -> a payload from its JSON text (validated, cap enforced)
 *   handoffBytes(payload)        -> the size of the rendered payload, in bytes
 *   fitsHandoffBudget(payload)   -> whether that size is within the cap
 *   overBudgetBy(payload)        -> how many bytes over the cap, `0` when it fits
 *   shrinkHandoff(payload, opts) -> trim the optional detail until it fits, or say what to cut
 *
 * Determinism
 * -----------
 * `renderHandoff` writes the keys in the order `schema.ts` declares them (nested objects in their
 * own declared order), two-space indent, one trailing newline. Two payloads that carry the same
 * state render to the same bytes, whatever order the caller built the object's keys in. Lists are
 * written in the order the caller gave them: `done` and `next` are ordered by the task, not by the
 * writer, so the writer never sorts them.
 *
 * The size cap
 * ------------
 * The cap is `HANDOFF_MAX_BYTES` — 6,000 bytes, the plan's 1,500 tokens at four bytes per token —
 * measured on the UTF-8 bytes of the rendered text. `validate` reports the shape of a payload and
 * never the size; the cap is enforced where the bytes exist: `renderHandoff` refuses to write an
 * over-cap payload, `parseHandoff` refuses an over-cap text, and `shrinkHandoff` trims one down.
 * `handoffBytes` measures without enforcing, so a caller can report the size of a payload it has
 * not shrunk yet.
 *
 * Shrinking
 * ---------
 * `shrinkHandoff` applies one fixed ladder of cuts, cheapest loss first, and stops as soon as the
 * payload fits (`HANDOFF_SHRINK_ORDER` is that order):
 *
 *   1. `key-files.why`    — drop the note from every key file;
 *   2. `ledger.lines`     — drop the ledger summary's lines, keeping the counts;
 *   3. `last-gate`        — drop the last gate result;
 *   4. `assumptions`      — drop the assumption log;
 *   5. `open-questions`   — keep the first `HANDOFF_SHRINK_KEEP.openQuestions` questions;
 *   6. `done`             — keep the first `HANDOFF_SHRINK_KEEP.done` done items;
 *   7. `next`             — keep the first `HANDOFF_SHRINK_KEEP.next` next steps;
 *   8. `long-strings`     — shorten every string longer than `HANDOFF_SHRINK_KEEP.string`
 *                           characters, the goal and the list items, ending it with `…`.
 *
 * The head of a list is kept and the tail dropped: the first done item and the first next step
 * are the ones that matter most to the session that continues. A cut is only made when it saves
 * bytes, and every cut is reported in the result's `cuts`, so the caller can see what the next
 * session will not get. The fields a fresh session cannot continue without — `taskId`, `goal`,
 * `keyFiles[].path`, `ledgerSummary` counts, `checkpoint` — are never cut: a payload that is still
 * over the cap after the whole ladder is reported `ok: false` with `payload: null` and the cuts it
 * would take, never returned over the cap.
 */
import {
  CHECKPOINT_REF_FIELDS,
  GATE_FIELDS,
  HANDOFF_BYTES_PER_TOKEN,
  HANDOFF_FIELDS,
  HANDOFF_MAX_BYTES,
  HANDOFF_SCHEMA_VERSION,
  HANDOFF_SHRINK_ELLIPSIS,
  HANDOFF_SHRINK_KEEP,
  HANDOFF_TOKEN_BUDGET,
  KEY_FILE_FIELDS,
  LEDGER_SUMMARY_FIELDS,
  type HandoffCheckpointRef,
  type HandoffGate,
  type HandoffKeyFile,
  type HandoffLedgerSummary,
  type HandoffPayload,
  type HandoffProblem,
} from "./schema.js";

/** A handoff payload that could not be validated, rendered, parsed or shrunk.
 *
 * `problems` is the list `validate` produced, empty when the failure was not a validation one (an
 * over-cap payload, for instance). `message` is one line naming every problem. */
export class HandoffError extends Error {
  readonly problems: readonly HandoffProblem[];

  constructor(message: string, problems: readonly HandoffProblem[] = []) {
    super(message);
    this.name = "HandoffError";
    this.problems = problems;
  }
}

/** The `HandoffError` for a set of validation problems. */
function invalid(what: string, problems: readonly HandoffProblem[]): HandoffError {
  const detail = problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ");
  return new HandoffError(`${what} is invalid: ${detail}`, problems);
}

/** The `HandoffError` for a payload or text over the cap: the size, the cap and the way out. */
function overCap(bytes: number, budget: number): HandoffError {
  const over = bytes - budget;
  return new HandoffError(
    `handoff payload is ${bytes} bytes, over the ${budget}-byte cap by ${over} ` +
      `(${HANDOFF_TOKEN_BUDGET} tokens at ${HANDOFF_BYTES_PER_TOKEN} bytes per token); ` +
      "shrink it with shrinkHandoff",
    [{ path: "$", message: `is ${bytes} bytes, over the ${budget}-byte cap by ${over}` }],
  );
}

/** A JSON object: not null, not an array, not a primitive. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A number that is an integer: `1` yes, `1.5` no, `"1"` no, `NaN` no. */
function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

/** A string with at least one non-whitespace character. */
function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** Whether `path` is a repository-relative file path: not absolute, no backslash, no `.` or `..`
 *  segment, no empty segment. */
function isRepoRelativePath(path: string): boolean {
  if (path.startsWith("/") || path.includes("\\")) return false;
  return !path.split("/").some((segment) => segment === ".." || segment === "." || segment === "");
}

/** Report every field of `record` that is not in `allowed`. */
function rejectUnknownFields(
  record: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  problems: HandoffProblem[],
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) {
      problems.push({ path: `${path}.${key}`, message: "is not a field of this schema" });
    }
  }
}

/** The message of an unknown thrown value. */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---------------------------------------------------------------------------------------------
// validate
// ---------------------------------------------------------------------------------------------

/** Every problem with a candidate handoff payload, `[]` when it is a valid payload.
 *
 * Never throws and never stops at the first problem: a caller can report the whole list, and each
 * problem carries the path of the value it is about. The size cap is not a problem with the shape
 * of a payload and is not reported here — see `renderHandoff`, `parseHandoff` and `shrinkHandoff`. */
export function validate(value: unknown): HandoffProblem[] {
  const problems: HandoffProblem[] = [];
  validatePayload(value, "$", problems);
  return problems;
}

function validatePayload(value: unknown, path: string, problems: HandoffProblem[]): void {
  if (!isRecord(value)) {
    problems.push({ path, message: "must be a handoff payload object" });
    return;
  }
  rejectUnknownFields(value, HANDOFF_FIELDS, path, problems);

  const version = value["schemaVersion"];
  if (!isInteger(version)) {
    problems.push({ path: `${path}.schemaVersion`, message: "must be an integer" });
  } else if (version !== HANDOFF_SCHEMA_VERSION) {
    problems.push({
      path: `${path}.schemaVersion`,
      message: `unsupported schema version ${version} (this reader supports ${HANDOFF_SCHEMA_VERSION})`,
    });
  }

  const taskId = value["taskId"];
  if (!isNonEmptyString(taskId)) {
    problems.push({ path: `${path}.taskId`, message: "must be a non-empty string" });
  }

  if (!isNonEmptyString(value["goal"])) {
    problems.push({ path: `${path}.goal`, message: "must be a non-empty string" });
  }

  validateTextList(value["done"], `${path}.done`, "done items", problems);
  validateTextList(value["next"], `${path}.next`, "next steps", problems);
  validateTextList(value["openQuestions"], `${path}.openQuestions`, "open questions", problems);

  validateKeyFiles(value["keyFiles"], `${path}.keyFiles`, problems);
  validateLedgerSummary(value["ledgerSummary"], `${path}.ledgerSummary`, problems);
  validateCheckpointRef(value["checkpoint"], `${path}.checkpoint`, taskId, problems);

  const assumptions = value["assumptions"];
  if (assumptions !== undefined) {
    validateTextList(assumptions, `${path}.assumptions`, "assumption lines", problems);
  }

  const lastGate = value["lastGate"];
  if (lastGate !== undefined) validateGate(lastGate, `${path}.lastGate`, problems);
}

/** A list of non-empty strings: `done`, `next`, `openQuestions`, `assumptions`. */
function validateTextList(
  value: unknown,
  path: string,
  what: string,
  problems: HandoffProblem[],
): void {
  if (!Array.isArray(value)) {
    problems.push({ path, message: `must be an array of ${what}` });
    return;
  }
  value.forEach((item, index) => {
    if (!isNonEmptyString(item)) {
      problems.push({ path: `${path}[${index}]`, message: "must be a non-empty string" });
    }
  });
}

function validateKeyFiles(value: unknown, path: string, problems: HandoffProblem[]): void {
  if (!Array.isArray(value)) {
    problems.push({ path, message: "must be an array of key files" });
    return;
  }
  const seen = new Map<string, number>();
  value.forEach((entry, index) => {
    const at = `${path}[${index}]`;
    if (!isRecord(entry)) {
      problems.push({ path: at, message: "must be a key file object" });
      return;
    }
    rejectUnknownFields(entry, KEY_FILE_FIELDS, at, problems);

    const file = entry["path"];
    if (!isNonEmptyString(file)) {
      problems.push({ path: `${at}.path`, message: "must be a non-empty string" });
    } else if (!isRepoRelativePath(file)) {
      problems.push({ path: `${at}.path`, message: "must be a repository-relative path" });
    } else {
      const first = seen.get(file);
      if (first !== undefined) {
        problems.push({ path: `${at}.path`, message: `duplicates the key file at ${path}[${first}]` });
      } else {
        seen.set(file, index);
      }
    }

    const why = entry["why"];
    if (why !== undefined && !isNonEmptyString(why)) {
      problems.push({ path: `${at}.why`, message: "must be a non-empty string" });
    }
  });
}

function validateLedgerSummary(value: unknown, path: string, problems: HandoffProblem[]): void {
  if (!isRecord(value)) {
    problems.push({ path, message: "must be a ledger summary object" });
    return;
  }
  rejectUnknownFields(value, LEDGER_SUMMARY_FIELDS, path, problems);

  const counts = ["total", "planned", "applied", "verified", "failed"] as const;
  let sum = 0;
  let sumOk = true;
  for (const field of counts) {
    const count = value[field];
    if (!isInteger(count) || count < 0) {
      problems.push({ path: `${path}.${field}`, message: "must be a non-negative integer" });
      sumOk = false;
      continue;
    }
    if (field !== "total") sum += count;
  }

  const total = value["total"];
  if (sumOk && isInteger(total) && total >= 0 && total !== sum) {
    problems.push({
      path: `${path}.total`,
      message: `must be the sum of the status counts (${sum}), not ${total}`,
    });
  }

  const lines = value["lines"];
  if (lines !== undefined) {
    if (!Array.isArray(lines)) {
      problems.push({ path: `${path}.lines`, message: "must be an array of ledger lines" });
    } else {
      lines.forEach((line, index) => {
        if (!isNonEmptyString(line)) {
          problems.push({ path: `${path}.lines[${index}]`, message: "must be a non-empty string" });
        }
      });
      if (isInteger(total) && total >= 0 && lines.length > total) {
        problems.push({
          path: `${path}.lines`,
          message: `names ${lines.length} entries but the ledger has ${total}`,
        });
      }
    }
  }
}

function validateCheckpointRef(
  value: unknown,
  path: string,
  taskId: unknown,
  problems: HandoffProblem[],
): void {
  if (!isRecord(value)) {
    problems.push({ path, message: "must be a checkpoint reference object" });
    return;
  }
  rejectUnknownFields(value, CHECKPOINT_REF_FIELDS, path, problems);

  const refTask = value["taskId"];
  if (!isNonEmptyString(refTask)) {
    problems.push({ path: `${path}.taskId`, message: "must be a non-empty string" });
  } else if (isNonEmptyString(taskId) && refTask !== taskId) {
    problems.push({
      path: `${path}.taskId`,
      message: `must be the payload's task (${taskId})`,
    });
  }

  const step = value["step"];
  if (!isInteger(step) || step < 0) {
    problems.push({ path: `${path}.step`, message: "must be a non-negative integer" });
  }

  const file = value["path"];
  if (file !== undefined) {
    if (!isNonEmptyString(file)) {
      problems.push({ path: `${path}.path`, message: "must be a non-empty string" });
    } else if (!isRepoRelativePath(file)) {
      problems.push({ path: `${path}.path`, message: "must be a repository-relative path" });
    }
  }
}

function validateGate(value: unknown, path: string, problems: HandoffProblem[]): void {
  if (!isRecord(value)) {
    problems.push({ path, message: "must be a last gate object" });
    return;
  }
  rejectUnknownFields(value, GATE_FIELDS, path, problems);

  if (!isNonEmptyString(value["name"])) {
    problems.push({ path: `${path}.name`, message: "must be a non-empty string" });
  }
  if (typeof value["ok"] !== "boolean") {
    problems.push({ path: `${path}.ok`, message: "must be true or false" });
  }
  const step = value["step"];
  if (step !== undefined && (!isInteger(step) || step < 0)) {
    problems.push({ path: `${path}.step`, message: "must be a non-negative integer" });
  }
}

// ---------------------------------------------------------------------------------------------
// render
// ---------------------------------------------------------------------------------------------

/** One key file in wire form: the fields in declared order, `why` only when it is there. */
function wireKeyFile(file: HandoffKeyFile): Record<string, unknown> {
  const wire: Record<string, unknown> = { path: file.path };
  if (file.why !== undefined) wire["why"] = file.why;
  return wire;
}

function wireLedgerSummary(summary: HandoffLedgerSummary): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    total: summary.total,
    planned: summary.planned,
    applied: summary.applied,
    verified: summary.verified,
    failed: summary.failed,
  };
  if (summary.lines !== undefined) wire["lines"] = [...summary.lines];
  return wire;
}

function wireCheckpointRef(ref: HandoffCheckpointRef): Record<string, unknown> {
  const wire: Record<string, unknown> = { taskId: ref.taskId, step: ref.step };
  if (ref.path !== undefined) wire["path"] = ref.path;
  return wire;
}

function wireGate(gate: HandoffGate): Record<string, unknown> {
  const wire: Record<string, unknown> = { name: gate.name, ok: gate.ok };
  if (gate.step !== undefined) wire["step"] = gate.step;
  return wire;
}

/** The plain object `renderHandoff` serialises: the fields in the order `schema.ts` declares them,
 *  the optional ones only when they are there. */
function wirePayload(payload: HandoffPayload): Record<string, unknown> {
  const wire: Record<string, unknown> = {
    schemaVersion: payload.schemaVersion,
    taskId: payload.taskId,
    goal: payload.goal,
    done: [...payload.done],
    next: [...payload.next],
    openQuestions: [...payload.openQuestions],
    keyFiles: payload.keyFiles.map(wireKeyFile),
    ledgerSummary: wireLedgerSummary(payload.ledgerSummary),
    checkpoint: wireCheckpointRef(payload.checkpoint),
  };
  if (payload.assumptions !== undefined) wire["assumptions"] = [...payload.assumptions];
  if (payload.lastGate !== undefined) wire["lastGate"] = wireGate(payload.lastGate);
  return wire;
}

/** The deterministic text of a payload, without the cap check. */
function renderUncapped(payload: HandoffPayload): string {
  return `${JSON.stringify(wirePayload(payload), null, 2)}\n`;
}

/** The size of a payload in bytes: the UTF-8 byte length of the text `renderHandoff` writes. */
function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

/** The deterministic JSON text of a handoff payload: two-space indent, keys in schema order, one
 *  trailing newline.
 *
 * Validates first and throws `HandoffError` on an invalid payload; throws `HandoffError` on a
 * payload over `HANDOFF_MAX_BYTES` too, naming the size, the cap and the shrink helper — a
 * payload the next session cannot afford is not written. */
export function renderHandoff(payload: HandoffPayload): string {
  const problems = validate(payload);
  if (problems.length > 0) throw invalid("handoff payload", problems);
  const text = renderUncapped(payload);
  const bytes = byteLength(text);
  if (bytes > HANDOFF_MAX_BYTES) throw overCap(bytes, HANDOFF_MAX_BYTES);
  return text;
}

/** Parse JSON text, turning a syntax error into a `HandoffError` at `$`. */
function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new HandoffError(`${what} is not valid JSON: ${describeError(error)}`, [
      { path: "$", message: `is not valid JSON: ${describeError(error)}` },
    ]);
  }
}

/** Build a payload from a value `validate` accepted, dropping the optional fields that are absent
 *  so the result is the same shape a caller would have written. */
function payloadFromWire(value: Record<string, unknown>): HandoffPayload {
  const out: {
    schemaVersion: number;
    taskId: string;
    goal: string;
    done: readonly string[];
    next: readonly string[];
    openQuestions: readonly string[];
    keyFiles: readonly HandoffKeyFile[];
    ledgerSummary: HandoffLedgerSummary;
    checkpoint: HandoffCheckpointRef;
    assumptions?: readonly string[];
    lastGate?: HandoffGate;
  } = {
    schemaVersion: value["schemaVersion"] as number,
    taskId: value["taskId"] as string,
    goal: value["goal"] as string,
    done: value["done"] as readonly string[],
    next: value["next"] as readonly string[],
    openQuestions: value["openQuestions"] as readonly string[],
    keyFiles: (value["keyFiles"] as readonly HandoffKeyFile[]).map(keyFileFromWire),
    ledgerSummary: ledgerSummaryFromWire(value["ledgerSummary"] as Record<string, unknown>),
    checkpoint: checkpointRefFromWire(value["checkpoint"] as Record<string, unknown>),
  };
  if (value["assumptions"] !== undefined) out.assumptions = value["assumptions"] as readonly string[];
  if (value["lastGate"] !== undefined) out.lastGate = gateFromWire(value["lastGate"] as Record<string, unknown>);
  return out;
}

function keyFileFromWire(file: HandoffKeyFile): HandoffKeyFile {
  return file.why === undefined ? { path: file.path } : { path: file.path, why: file.why };
}

function ledgerSummaryFromWire(value: Record<string, unknown>): HandoffLedgerSummary {
  const counts = {
    total: value["total"] as number,
    planned: value["planned"] as number,
    applied: value["applied"] as number,
    verified: value["verified"] as number,
    failed: value["failed"] as number,
  };
  const lines = value["lines"];
  return lines === undefined ? counts : { ...counts, lines: lines as readonly string[] };
}

function checkpointRefFromWire(value: Record<string, unknown>): HandoffCheckpointRef {
  const ref = { taskId: value["taskId"] as string, step: value["step"] as number };
  return value["path"] === undefined ? ref : { ...ref, path: value["path"] as string };
}

function gateFromWire(value: Record<string, unknown>): HandoffGate {
  const gate = { name: value["name"] as string, ok: value["ok"] as boolean };
  return value["step"] === undefined ? gate : { ...gate, step: value["step"] as number };
}

/** A handoff payload from its JSON text. Validates and throws `HandoffError` with every problem
 *  when the text is not a valid payload, and refuses a text over `HANDOFF_MAX_BYTES` — the cap is
 *  checked on the bytes of the text given, which is what a fresh session would read. */
export function parseHandoff(text: string): HandoffPayload {
  const value = parseJson(text, "handoff payload");
  const problems = validate(value);
  if (problems.length > 0) throw invalid("handoff payload", problems);
  const bytes = byteLength(text);
  if (bytes > HANDOFF_MAX_BYTES) throw overCap(bytes, HANDOFF_MAX_BYTES);
  return payloadFromWire(value as Record<string, unknown>);
}

// ---------------------------------------------------------------------------------------------
// the size cap
// ---------------------------------------------------------------------------------------------

/** The size of a handoff payload in bytes: the UTF-8 byte length of the text `renderHandoff`
 *  writes. Throws `HandoffError` on an invalid payload; does not enforce the cap, so a caller can
 *  report how far over a payload is. */
export function handoffBytes(payload: HandoffPayload): number {
  const problems = validate(payload);
  if (problems.length > 0) throw invalid("handoff payload", problems);
  return byteLength(renderUncapped(payload));
}

/** Whether a payload fits the cap (`HANDOFF_MAX_BYTES`, or `maxBytes` when given). */
export function fitsHandoffBudget(payload: HandoffPayload, maxBytes: number = HANDOFF_MAX_BYTES): boolean {
  return handoffBytes(payload) <= maxBytes;
}

/** How many bytes a payload is over the cap, `0` when it fits. */
export function overBudgetBy(payload: HandoffPayload, maxBytes: number = HANDOFF_MAX_BYTES): number {
  return Math.max(0, handoffBytes(payload) - maxBytes);
}

// ---------------------------------------------------------------------------------------------
// shrink
// ---------------------------------------------------------------------------------------------

/** One cut `shrinkHandoff` made (or would make, when the payload could not be brought under the
 *  cap): the ladder step's id and one line on what it removed. */
export interface HandoffCut {
  readonly step: string;
  readonly what: string;
}

/** The result of `shrinkHandoff`.
 *
 * `ok` is true when the payload fits: `payload` is then the payload to use — the original one when
 * it already fitted, a trimmed copy otherwise — and `bytes` its size. `ok` false means even the
 * whole ladder did not fit: `payload` is `null`, `bytes` the size of the smallest candidate,
 * `overBy` the bytes still over the cap, `reason` one line saying so, and `cuts` every cut the
 * ladder would take. */
export interface ShrinkResult {
  readonly ok: boolean;
  readonly payload: HandoffPayload | null;
  readonly bytes: number;
  readonly budget: number;
  readonly overBy: number;
  readonly cuts: readonly HandoffCut[];
  readonly reason: string | null;
}

/** What `shrinkHandoff` may be told. */
export interface ShrinkOptions {
  /** The cap to shrink to. Default `HANDOFF_MAX_BYTES`. */
  readonly maxBytes?: number;
}

/** One step of the shrink ladder: what it removes, and the payload it returns, or `null` when
 *  there is nothing left for it to remove. */
interface ShrinkStep {
  readonly id: string;
  readonly run: (payload: HandoffPayload) => { readonly payload: HandoffPayload; readonly what: string } | null;
}

/** A string shortened to `max` code points, ending with the ellipsis when it was longer. */
function shorten(text: string, max: number): string {
  const chars = [...text];
  if (chars.length <= max) return text;
  return `${chars.slice(0, Math.max(0, max - 1)).join("")}${HANDOFF_SHRINK_ELLIPSIS}`;
}

/** A list cut to its first `max` entries. */
function keepFirst(list: readonly string[], max: number): readonly string[] {
  return list.slice(0, max);
}

const SHRINK_STEPS: readonly ShrinkStep[] = [
  {
    id: "key-files.why",
    run: (payload) => {
      const noted = payload.keyFiles.filter((file) => file.why !== undefined).length;
      if (noted === 0) return null;
      return {
        payload: { ...payload, keyFiles: payload.keyFiles.map((file) => ({ path: file.path })) },
        what: `dropped the note from ${noted} key file${noted === 1 ? "" : "s"}`,
      };
    },
  },
  {
    id: "ledger.lines",
    run: (payload) => {
      const lines = payload.ledgerSummary.lines;
      if (lines === undefined || lines.length === 0) return null;
      const { lines: _dropped, ...counts } = payload.ledgerSummary;
      return {
        payload: { ...payload, ledgerSummary: counts },
        what: `dropped ${lines.length} ledger summary line${lines.length === 1 ? "" : "s"}`,
      };
    },
  },
  {
    id: "last-gate",
    run: (payload) => {
      const gate = payload.lastGate;
      if (gate === undefined) return null;
      const { lastGate: _dropped, ...rest } = payload;
      return {
        payload: rest,
        what: `dropped the last gate result (${gate.name}, ${gate.ok ? "passed" : "failed"})`,
      };
    },
  },
  {
    id: "assumptions",
    run: (payload) => {
      const assumptions = payload.assumptions;
      if (assumptions === undefined) return null;
      const { assumptions: _dropped, ...rest } = payload;
      return {
        payload: rest,
        what: `dropped the assumption log (${assumptions.length} line${assumptions.length === 1 ? "" : "s"})`,
      };
    },
  },
  {
    id: "open-questions",
    run: (payload) => {
      const keep = HANDOFF_SHRINK_KEEP.openQuestions;
      if (payload.openQuestions.length <= keep) return null;
      return {
        payload: { ...payload, openQuestions: keepFirst(payload.openQuestions, keep) },
        what: `kept the first ${keep} of ${payload.openQuestions.length} open questions`,
      };
    },
  },
  {
    id: "done",
    run: (payload) => {
      const keep = HANDOFF_SHRINK_KEEP.done;
      if (payload.done.length <= keep) return null;
      return {
        payload: { ...payload, done: keepFirst(payload.done, keep) },
        what: `kept the first ${keep} of ${payload.done.length} done items`,
      };
    },
  },
  {
    id: "next",
    run: (payload) => {
      const keep = HANDOFF_SHRINK_KEEP.next;
      if (payload.next.length <= keep) return null;
      return {
        payload: { ...payload, next: keepFirst(payload.next, keep) },
        what: `kept the first ${keep} of ${payload.next.length} next steps`,
      };
    },
  },
  {
    id: "long-strings",
    run: (payload) => {
      const max = HANDOFF_SHRINK_KEEP.string;
      let shortened = 0;
      const cut = (text: string): string => {
        const out = shorten(text, max);
        if (out !== text) shortened += 1;
        return out;
      };
      const candidate: HandoffPayload = {
        ...payload,
        goal: cut(payload.goal),
        done: payload.done.map(cut),
        next: payload.next.map(cut),
        openQuestions: payload.openQuestions.map(cut),
      };
      if (shortened === 0) return null;
      return {
        payload: candidate,
        what: `shortened ${shortened} string${shortened === 1 ? "" : "s"} to ${max} characters`,
      };
    },
  },
];

/** The ids of the shrink ladder, in the order `shrinkHandoff` applies them. */
export const HANDOFF_SHRINK_ORDER: readonly string[] = Object.freeze(
  SHRINK_STEPS.map((step) => step.id),
);

/** Trim a handoff payload down to the size cap, or report what to cut.
 *
 * Applies the ladder in `HANDOFF_SHRINK_ORDER` and stops as soon as the payload fits `maxBytes`
 * (default `HANDOFF_MAX_BYTES`). A payload that already fits comes back untouched with no cuts.
 * Throws `HandoffError` when the payload is not a valid payload — shrinking a malformed payload
 * would only make it harder to see what was wrong — and when `maxBytes` is not a positive integer.
 *
 * Pure: returns a new payload and modifies neither the argument nor anything it holds. */
export function shrinkHandoff(payload: HandoffPayload, options: ShrinkOptions = {}): ShrinkResult {
  const problems = validate(payload);
  if (problems.length > 0) throw invalid("handoff payload", problems);

  const budget = options.maxBytes ?? HANDOFF_MAX_BYTES;
  if (!isInteger(budget) || budget <= 0) {
    throw new HandoffError(`shrink budget must be a positive integer number of bytes, got ${String(budget)}`);
  }

  const cuts: HandoffCut[] = [];
  let current = payload;
  let bytes = handoffBytes(current);
  if (bytes <= budget) {
    return { ok: true, payload: current, bytes, budget, overBy: 0, cuts, reason: null };
  }

  for (const step of SHRINK_STEPS) {
    if (bytes <= budget) break;
    const applied = step.run(current);
    if (applied === null) continue;
    const nextBytes = handoffBytes(applied.payload);
    if (nextBytes >= bytes) continue;
    current = applied.payload;
    bytes = nextBytes;
    cuts.push({ step: step.id, what: applied.what });
  }

  if (bytes <= budget) {
    return { ok: true, payload: current, bytes, budget, overBy: 0, cuts, reason: null };
  }
  const over = bytes - budget;
  return {
    ok: false,
    payload: null,
    bytes,
    budget,
    overBy: over,
    cuts,
    reason: `payload is ${bytes} bytes, over the ${budget}-byte cap by ${over} after every optional detail was trimmed`,
  };
}
