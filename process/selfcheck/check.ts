/** Setu Forge — the self-check: the five questions an agent answers before claiming done
 *  (WP-148, "Self-check script: the five questions").
 *
 * Plan: `docs/setu-plan/11-long-tasks/self-check.md` — "Five questions, answered from the ledger
 * and the gate results, not from memory: does the tree compile, are the ledger lines verified, do
 * the affected tests pass, is the exported signature list unchanged (or is the change intended),
 * and is every assumption either re-checked or recorded?" and "A task that cannot answer all five
 * is not done. This is the cheapest part of the plan: it is a prompt plus a script, and it
 * prevents the '95% done' ending."
 *
 * ## The five questions
 *
 * The five questions are the plan page's, in the plan page's words, and they are read from the
 * page rather than remembered: `parsePlanQuestions` extracts them from the text of
 * `docs/setu-plan/11-long-tasks/self-check.md`, and `PLAN_QUESTIONS` is the same five as the
 * module's own constants — the acceptance test asserts that the two agree, so a page edit that
 * changes a question fails the test instead of drifting away from the script.
 *
 * Each question is answered from one part of the state, never from the caller's memory:
 *
 *   | id               | question                                              | answered from            |
 *   | ---------------- | ----------------------------------------------------- | ------------------------ |
 *   | `compile`        | does the tree compile                                 | the `compile` gate       |
 *   | `ledger`         | are the ledger lines verified                         | the ledger lines         |
 *   | `affected-tests` | do the affected tests pass                            | the `affected-tests` gate|
 *   | `signatures`     | is the exported signature list unchanged (or is the   | the `signature-freeze`   |
 *   |                  | change intended)                                      | gate + the intent flag   |
 *   | `assumptions`    | is every assumption either re-checked or recorded     | the assumption log       |
 *
 * The gate names are the constants of `process/gates/*` (`COMPILE_GATE_NAME`, `AFFECTED_TESTS_GATE_NAME`,
 * `SIGNATURE_FREEZE_GATE_NAME`), so a state built from `runGates(...).entries` or from a
 * `GateReport`'s entries is read with the names the runner wrote.
 *
 * ## The three answers
 *
 * An answer is `yes`, `no` or `unknown`. `no` is a fact the state states against the task — a
 * failed gate, a ledger line not verified, an assumption expired and not re-checked. `unknown` is
 * the state not carrying what the question needs — no gate result, no ledger, no assumption log —
 * because "the question was never answered" and "the answer is no" are different facts and the
 * plan's rule is "answered from the ledger and the gate results, not from memory". A question the
 * state cannot answer is not a pass: `ok` is true only when all five are `yes`, so a task that
 * cannot answer all five is not done, which is the plan's sentence.
 *
 * ## What the state is
 *
 * One plain object, all fields optional so a partial state answers `unknown` rather than throwing:
 *
 *     {
 *       ledger:      LedgerEntry[]            // process/ledger/format.ts, from parseLedger(...).entries
 *       gates:       { name, status, evidence? }[]   // runGates(...).entries fits as it is
 *       checkpoint:  { step, taskId?, files? }       // the last checkpoint (process/checkpoint/schema.ts)
 *       changedFiles: string[]                // repository-relative paths the task changed
 *       assumptions: AssumptionEntry[]        // process/assumptions/log.ts
 *       signatureChangeIntended: boolean      // the task meant to change the exported signatures
 *       planPage:    { path, updated }        // the plan page for the behaviour that changed
 *       remainingWork: string[]               // what the task says is left to do
 *     }
 *
 * The last three fields are not among the plan's five questions: the plan asks nothing about the
 * plan page or the remaining work here (the stale-summary detector and the ledger own those). They
 * are carried as **advisories** — facts the five questions do not score — so a caller can print
 * them next to the answers without them changing `ok`. See `advisoriesFor`.
 *
 * ## Printing
 *
 * `formatSelfCheck` renders the result as the text a person reads: the five questions numbered, the
 * answer to each, the evidence under it, then the result line and the advisories. `printSelfCheck`
 * takes the state, renders it and writes it out, so a caller that has a state has the whole script:
 *
 *     const result = printSelfCheck(state);       // writes to stdout, returns the result
 *     if (!result.ok) process.exitCode = 1;
 *
 * `process/selfcheck/cli.ts` is the same thing over a JSON state file.
 *
 * ## Purity
 *
 * `runSelfCheck` is a pure function of the state: it reads no file, starts no process and does not
 * mutate the state, so the same state gives the same result every time. Nothing in this module
 * adds a diagnostic code: the codes it prints are the ones the gates put in their evidence.
 */

import { isAssumptionDue, isAssumptionStatus, type AssumptionEntry } from "../assumptions/log.js";
import { AFFECTED_TESTS_GATE_NAME } from "../gates/affected-tests.js";
import { COMPILE_GATE_NAME } from "../gates/compile-gate.js";
import type { GateStatus } from "../gates/runner.js";
import { SIGNATURE_FREEZE_GATE_NAME } from "../gates/signature-freeze.js";
import { LEDGER_STATUSES, isLedgerStatus, type LedgerEntry } from "../ledger/format.js";

/** The plan page the five questions are read from, repository-relative. The page is read, never
 *  written: it is the plan. */
export const PLAN_PAGE_PATH = "docs/setu-plan/11-long-tasks/self-check.md";

/** The phrase on the plan page that opens the sentence holding the five questions. */
export const PLAN_QUESTIONS_MARKER = "Five questions";

/** The three answers a question can have. */
export type SelfCheckAnswer = "yes" | "no" | "unknown";

/** The five question ids, in the order the plan page asks them. */
export const SELF_CHECK_QUESTION_IDS = [
  "compile",
  "ledger",
  "affected-tests",
  "signatures",
  "assumptions",
] as const;

/** One question id. */
export type SelfCheckQuestionId = (typeof SELF_CHECK_QUESTION_IDS)[number];

/** One of the five questions: its stable id and the question in the plan page's words. */
export interface SelfCheckQuestion {
  readonly id: SelfCheckQuestionId;
  readonly question: string;
}

/** The plan's five questions, in the plan page's order and words.
 *
 *  `parsePlanQuestions` reads the same five out of the plan page's text; the acceptance test asserts
 *  that the two are equal, so this table is the page, checked. */
export const PLAN_QUESTIONS: readonly SelfCheckQuestion[] = [
  { id: "compile", question: "does the tree compile" },
  { id: "ledger", question: "are the ledger lines verified" },
  { id: "affected-tests", question: "do the affected tests pass" },
  {
    id: "signatures",
    question: "is the exported signature list unchanged (or is the change intended)",
  },
  { id: "assumptions", question: "is every assumption either re-checked or recorded" },
];

/** One gate result, as the state carries it. `GateReportEntry` (`process/gates/runner.ts`) fits this
 *  shape as it is, so `runGates(...).entries` can be handed in directly. */
export interface SelfCheckGateEntry {
  readonly name: string;
  readonly status: GateStatus;
  readonly evidence?: readonly string[];
}

/** One changed file in a checkpoint: the path and, when recorded, its content hash. */
export interface SelfCheckCheckpointFile {
  readonly path: string;
  readonly hash?: string;
}

/** The last checkpoint, as the state carries it. The checkpoint of `process/checkpoint/schema.ts`
 *  fits this shape as it is. */
export interface SelfCheckCheckpoint {
  readonly taskId?: string;
  /** The step the checkpoint was written after. */
  readonly step: number;
  /** The changed files the checkpoint recorded. */
  readonly files?: readonly SelfCheckCheckpointFile[];
}

/** The plan page for the behaviour the task changed, and whether the task updated it. */
export interface SelfCheckPlanPage {
  readonly path: string;
  readonly updated: boolean;
}

/** The state the five questions are answered from: the ledger, the gate results, the last
 *  checkpoint, the changed files, the assumption log, and the task's own declarations. Every field
 *  is optional: a field that is absent makes the question that needs it answer `unknown`. */
export interface SelfCheckState {
  /** The progress ledger's lines (LONG-016, `parseLedger(text).entries`). */
  readonly ledger?: readonly LedgerEntry[];
  /** The gate results of the last gate run (`runGates(...).entries`). */
  readonly gates?: readonly SelfCheckGateEntry[];
  /** The last checkpoint the task wrote. */
  readonly checkpoint?: SelfCheckCheckpoint;
  /** The files the task changed, repository-relative. */
  readonly changedFiles?: readonly string[];
  /** The assumption log's entries (LONG-017, `parseAssumptions(text).entries`). */
  readonly assumptions?: readonly AssumptionEntry[];
  /** True when the task set out to change the exported signatures. */
  readonly signatureChangeIntended?: boolean;
  /** The plan page for the behaviour that changed, and whether it was updated. */
  readonly planPage?: SelfCheckPlanPage;
  /** What the task says is left to do. */
  readonly remainingWork?: readonly string[];
}

/** The answer to one question: which question, its answer, and the evidence for it. */
export interface SelfCheckQuestionAnswer {
  readonly id: SelfCheckQuestionId;
  readonly question: string;
  readonly answer: SelfCheckAnswer;
  readonly evidence: readonly string[];
}

/** The result of one self-check: the five answers, whether all five are yes, and the advisories
 *  the five questions do not score. */
export interface SelfCheckResult {
  /** One answer per question, in the plan page's order — always five. */
  readonly questions: readonly SelfCheckQuestionAnswer[];
  /** True only when every question was answered `yes`. A `no` and an `unknown` both make it false:
   *  a task that cannot answer all five is not done. */
  readonly ok: boolean;
  /** Facts the five questions do not score: the plan page, the checkpoint's changed files and the
   *  recorded remaining work. Printed next to the answers; they never change `ok`. */
  readonly advisories: readonly string[];
}

/** A state value the reader could not accept: which field, what it saw, and what to write. */
export class SelfCheckStateError extends Error {
  /** The field the error is about, e.g. `gates[1].status`. */
  readonly field: string;

  constructor(field: string, message: string, fix: string) {
    super(`${field}: ${message} (fix: ${fix})`);
    this.name = "SelfCheckStateError";
    this.field = field;
  }
}

/** The answer to one question before it is paired with the question text. */
interface Outcome {
  readonly answer: SelfCheckAnswer;
  readonly evidence: readonly string[];
}

// ---- reading the five questions off the plan page ----------------------------------------------

/** Split `text` on `", "` at parenthesis depth 0, so a comma inside `(or is the change intended)`
 *  does not split a question in two. */
function splitQuestions(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0 && text[i + 1] === " ") {
      parts.push(text.slice(start, i));
      start = i + 2;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/** Read the five questions out of the text of the plan page.
 *
 *  The page asks them in one sentence that opens with `Five questions` and ends at the question
 *  mark: "Five questions, answered from the ledger and the gate results, not from memory: does the
 *  tree compile, are the ledger lines verified, do the affected tests pass, is the exported
 *  signature list unchanged (or is the change intended), and is every assumption either re-checked
 *  or recorded?" The text is flattened first, so the page may wrap the sentence over lines.
 *
 *  Returns the questions in the page's order, with the leading `and` of the last one dropped. An
 *  empty list means the sentence was not found in the text — the caller decides what that means;
 *  nothing is guessed. */
export function parsePlanQuestions(text: string): readonly string[] {
  const flat = text.replace(/\s+/g, " ");
  const marker = flat.indexOf(PLAN_QUESTIONS_MARKER);
  if (marker === -1) return [];
  const rest = flat.slice(marker + PLAN_QUESTIONS_MARKER.length);
  const colon = rest.indexOf(":");
  const questionMark = rest.indexOf("?");
  if (colon === -1 || questionMark === -1 || questionMark < colon) return [];
  const body = rest.slice(colon + 1, questionMark).trim();
  return splitQuestions(body).map((question) => question.replace(/^and\s+/i, "").trim());
}

// ---- the gate questions ------------------------------------------------------------------------

/** The gate result the state carries under `name`, or `undefined` when the state has none. */
function gateOf(state: SelfCheckState, name: string): SelfCheckGateEntry | undefined {
  return state.gates?.find((entry) => entry.name === name);
}

/** The answer a gate gives: `pass` is yes, `fail` is no, `not-run` is unknown (the gate did not
 *  run, so nothing is known), and a gate the state does not carry is unknown too. */
function gateOutcome(state: SelfCheckState, name: string): Outcome {
  const gate = gateOf(state, name);
  if (gate === undefined) return { answer: "unknown", evidence: [`no ${name} gate result in the state`] };
  const evidence = gate.evidence ?? [];
  if (gate.status === "pass") return { answer: "yes", evidence: [`gate ${name}: pass`, ...evidence] };
  if (gate.status === "fail") return { answer: "no", evidence: [`gate ${name}: fail`, ...evidence] };
  return { answer: "unknown", evidence: [`gate ${name}: not-run`] };
}

// ---- 1. does the tree compile ------------------------------------------------------------------

function compileCheck(state: SelfCheckState): Outcome {
  const outcome = gateOutcome(state, COMPILE_GATE_NAME);
  const changed = state.changedFiles;
  if (changed === undefined || changed.length === 0) return outcome;
  return {
    answer: outcome.answer,
    evidence: [...outcome.evidence, `${changed.length} changed files`],
  };
}

// ---- 2. are the ledger lines verified ----------------------------------------------------------

/** How many lines of the ledger are in each status, in the format's status order. */
function countStatuses(entries: readonly LedgerEntry[]): Record<(typeof LEDGER_STATUSES)[number], number> {
  const counts = { planned: 0, applied: 0, verified: 0, failed: 0 };
  for (const entry of entries) counts[entry.status] += 1;
  return counts;
}

function ledgerCheck(state: SelfCheckState): Outcome {
  const entries = state.ledger;
  if (entries === undefined) return { answer: "unknown", evidence: ["no ledger in the state"] };
  if (entries.length === 0) {
    return {
      answer: "unknown",
      evidence: ["ledger has no lines: the plan was never written, so there is nothing verified"],
    };
  }
  const counts = countStatuses(entries);
  const summary =
    `${entries.length} ledger lines: ${counts.verified} verified, ${counts.applied} applied, ` +
    `${counts.planned} planned, ${counts.failed} failed`;
  const open = entries.filter((entry) => entry.status !== "verified");
  if (open.length === 0) return { answer: "yes", evidence: [summary] };
  return {
    answer: "no",
    evidence: [
      summary,
      `${open.length} of ${entries.length} ledger lines not verified`,
      ...open.map(
        (entry) => `${entry.status} ${entry.id}: ${entry.file} ${entry.span} (check: ${entry.expectedCheck})`,
      ),
    ],
  };
}

// ---- 4. is the exported signature list unchanged (or is the change intended) -------------------

function signaturesCheck(state: SelfCheckState): Outcome {
  const gate = gateOf(state, SIGNATURE_FREEZE_GATE_NAME);
  if (gate === undefined) {
    return { answer: "unknown", evidence: [`no ${SIGNATURE_FREEZE_GATE_NAME} gate result in the state`] };
  }
  const evidence = gate.evidence ?? [];
  if (gate.status === "pass") {
    return { answer: "yes", evidence: [`gate ${gate.name}: pass`, ...evidence] };
  }
  if (gate.status === "not-run") {
    return { answer: "unknown", evidence: [`gate ${gate.name}: not-run`] };
  }
  const failed: readonly string[] = [`gate ${gate.name}: fail`, ...evidence];
  if (state.signatureChangeIntended === true) {
    return { answer: "yes", evidence: ["the signature change is intended", ...failed] };
  }
  return { answer: "no", evidence: failed };
}

// ---- 5. is every assumption either re-checked or recorded --------------------------------------

/** Whether an assumption entry carries what "recorded" means: a statement and its evidence. */
function isRecorded(entry: AssumptionEntry): boolean {
  if (typeof entry.statement !== "string" || entry.statement.trim() === "") return false;
  const evidence = entry.evidence;
  if (evidence === undefined || evidence === null) return false;
  if (evidence.kind === "file") return typeof evidence.file === "string" && evidence.file.trim() !== "";
  if (evidence.kind === "check") return typeof evidence.check === "string" && evidence.check.trim() !== "";
  return false;
}

function assumptionsCheck(state: SelfCheckState): Outcome {
  const entries = state.assumptions;
  if (entries === undefined) return { answer: "unknown", evidence: ["no assumption log in the state"] };
  if (entries.length === 0) {
    return { answer: "yes", evidence: ["the assumption log is empty: no assumption was recorded"] };
  }
  const step = state.checkpoint?.step;
  const problems: string[] = [];
  for (const entry of entries) {
    if (!isRecorded(entry)) {
      problems.push(`${entry.id} is not recorded: it has no statement or no evidence`);
    }
    if (entry.status === "expired") {
      problems.push(`${entry.id} is expired and not re-checked (recorded at step ${entry.recordedAtStep})`);
    } else if (
      (entry.status === "held" || entry.status === "refuted") &&
      entry.recheckedAtStep === undefined
    ) {
      problems.push(`${entry.id} is ${entry.status} with no re-check step recorded`);
    } else if (step !== undefined && isAssumptionDue(entry, step)) {
      problems.push(
        `${entry.id} is due for re-check at step ${step} (it expires at step ${entry.expiresAtStep ?? "?"})`,
      );
    }
  }
  const counts = { open: 0, held: 0, expired: 0, refuted: 0 };
  for (const entry of entries) counts[entry.status] += 1;
  const summary =
    `${entries.length} assumptions: ${counts.held} held, ${counts.refuted} refuted, ` +
    `${counts.open} open, ${counts.expired} expired`;
  if (problems.length === 0) return { answer: "yes", evidence: [summary] };
  return { answer: "no", evidence: [summary, ...problems] };
}

// ---- the five questions ------------------------------------------------------------------------

/** The check behind each question id. Every check reads the state only. */
const CHECKS: Readonly<Record<SelfCheckQuestionId, (state: SelfCheckState) => Outcome>> = {
  compile: compileCheck,
  ledger: ledgerCheck,
  "affected-tests": (state) => gateOutcome(state, AFFECTED_TESTS_GATE_NAME),
  signatures: signaturesCheck,
  assumptions: assumptionsCheck,
};

/** Facts the five questions do not score: the plan page, the last checkpoint's changed files, and
 *  the recorded remaining work. Each advisory is one sentence, and none of them changes `ok`. */
function advisoriesFor(state: SelfCheckState): string[] {
  const advisories: string[] = [];

  if (state.planPage !== undefined && !state.planPage.updated) {
    advisories.push(`plan page not updated: ${state.planPage.path}`);
  }

  const checkpoint = state.checkpoint;
  const changed = state.changedFiles ?? [];
  if (checkpoint !== undefined && changed.length > 0) {
    const recorded = checkpoint.files;
    if (recorded === undefined) {
      advisories.push(`the last checkpoint (step ${checkpoint.step}) records no changed files`);
    } else {
      const known = new Set(recorded.map((file) => file.path));
      const missing = changed.filter((path) => !known.has(path));
      if (missing.length > 0) {
        advisories.push(
          `changed files not in the last checkpoint (step ${checkpoint.step}): ${missing.join(", ")}`,
        );
      }
    }
  }

  const openIds = (state.ledger ?? [])
    .filter((entry) => entry.status !== "verified")
    .map((entry) => entry.id);
  const remaining = state.remainingWork;
  if (openIds.length > 0 && remaining === undefined) {
    advisories.push(`remaining work not recorded while ledger lines are open: ${openIds.join(", ")}`);
  } else if (openIds.length > 0 && remaining !== undefined && remaining.length === 0) {
    advisories.push(
      `remaining work recorded as none while ledger lines are open: ${openIds.join(", ")}`,
    );
  }

  return advisories;
}

/** Run the self-check: answer the plan's five questions from `state`.
 *
 *  The result always carries five answers, in the plan page's order, each with its evidence, and
 *  `ok` is true only when all five are `yes`. The state is not mutated and nothing outside it is
 *  read: the same state gives the same result every time.
 *
 *      const result = runSelfCheck({ ledger: parseLedger(text).entries, gates: report.entries });
 *      if (!result.ok) { console.log(formatSelfCheck(result)); process.exit(1); } */
export function runSelfCheck(state: SelfCheckState): SelfCheckResult {
  const questions: SelfCheckQuestionAnswer[] = PLAN_QUESTIONS.map((question) => {
    const outcome = CHECKS[question.id](state);
    return {
      id: question.id,
      question: question.question,
      answer: outcome.answer,
      evidence: outcome.evidence,
    };
  });
  const ok = questions.every((question) => question.answer === "yes");
  return { questions, ok, advisories: advisoriesFor(state) };
}

/** Render a result as the text a person reads: the five questions numbered with their answer and
 *  evidence, then the result line and the advisories. Deterministic: the same result is the same
 *  text, ending in one newline. */
export function formatSelfCheck(result: SelfCheckResult): string {
  const lines: string[] = [`self-check: the five questions (${PLAN_PAGE_PATH})`];
  result.questions.forEach((question, index) => {
    lines.push(`${index + 1}. ${question.question}? ${question.answer}`);
    for (const evidence of question.evidence) lines.push(`     ${evidence}`);
  });
  const no = result.questions.filter((question) => question.answer === "no").length;
  const unknown = result.questions.filter((question) => question.answer === "unknown").length;
  const answered = result.questions.length - no - unknown;
  lines.push(
    result.ok
      ? `result: done — all ${result.questions.length} questions answered yes`
      : `result: not done — ${answered} yes, ${no} no, ${unknown} unknown of ${result.questions.length}`,
  );
  if (result.advisories.length > 0) {
    lines.push("advisories (not scored by the five questions):");
    for (const advisory of result.advisories) lines.push(`  - ${advisory}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Where `printSelfCheck` writes. Defaults to `process.stdout.write`. */
export interface SelfCheckPrintIo {
  readonly write?: (text: string) => void;
}

/** Answer the five questions for `state`, print them and return the result.
 *
 *      const result = printSelfCheck(state, { write: (text) => lines.push(text) });
 *      if (!result.ok) process.exitCode = 1;
 *
 *  The default writer is `process.stdout.write`, so a caller with a state has the whole script. */
export function printSelfCheck(state: SelfCheckState, io: SelfCheckPrintIo = {}): SelfCheckResult {
  const write = io.write ?? ((text: string) => void process.stdout.write(text));
  const result = runSelfCheck(state);
  write(formatSelfCheck(result));
  return result;
}

// ---- reading a state from JSON -----------------------------------------------------------------

const GATE_STATUSES = ["pass", "fail", "not-run"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Read one field of an object, or `undefined` when it is absent. `null` is absent too, so a JSON
 *  state may write `null` for a field it does not have. */
function field(value: Record<string, unknown>, key: string): unknown {
  const found = value[key];
  return found === null ? undefined : found;
}

function requireArray(value: unknown, at: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new SelfCheckStateError(at, "expected an array", `write ${at} as a JSON array`);
  }
  return value;
}

function requireString(value: unknown, at: string): string {
  if (typeof value !== "string") {
    throw new SelfCheckStateError(at, "expected a string", `write ${at} as a JSON string`);
  }
  return value;
}

function requireNumber(value: unknown, at: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new SelfCheckStateError(at, "expected a finite number", `write ${at} as a JSON number`);
  }
  return value;
}

function optionalStringArray(value: unknown, at: string): readonly string[] | undefined {
  if (value === undefined) return undefined;
  return requireArray(value, at).map((item, index) => requireString(item, `${at}[${index}]`));
}

function readLedger(value: unknown): readonly LedgerEntry[] {
  const items = requireArray(value, "ledger");
  return items.map((item, index) => {
    const at = `ledger[${index}]`;
    if (!isPlainObject(item)) {
      throw new SelfCheckStateError(at, "expected an object", `write ${at} as a ledger entry`);
    }
    const status = field(item, "status");
    if (!isLedgerStatus(status)) {
      throw new SelfCheckStateError(
        `${at}.status`,
        `expected one of ${LEDGER_STATUSES.join(", ")}`,
        `write ${at}.status as one of ${LEDGER_STATUSES.join(", ")}`,
      );
    }
    return {
      id: requireString(field(item, "id"), `${at}.id`),
      file: requireString(field(item, "file"), `${at}.file`),
      span: requireString(field(item, "span"), `${at}.span`),
      expectedCheck: requireString(field(item, "expectedCheck"), `${at}.expectedCheck`),
      status,
      note: field(item, "note") === undefined ? "" : requireString(field(item, "note"), `${at}.note`),
    };
  });
}

function readGates(value: unknown): readonly SelfCheckGateEntry[] {
  const items = requireArray(value, "gates");
  return items.map((item, index) => {
    const at = `gates[${index}]`;
    if (!isPlainObject(item)) {
      throw new SelfCheckStateError(at, "expected an object", `write ${at} as a gate result`);
    }
    const status = field(item, "status");
    if (typeof status !== "string" || !(GATE_STATUSES as readonly string[]).includes(status)) {
      throw new SelfCheckStateError(
        `${at}.status`,
        `expected one of ${GATE_STATUSES.join(", ")}`,
        `write ${at}.status as one of ${GATE_STATUSES.join(", ")}`,
      );
    }
    const evidence = optionalStringArray(field(item, "evidence"), `${at}.evidence`);
    return {
      name: requireString(field(item, "name"), `${at}.name`),
      status: status as GateStatus,
      ...(evidence === undefined ? {} : { evidence }),
    };
  });
}

function readCheckpoint(value: unknown): SelfCheckCheckpoint {
  if (!isPlainObject(value)) {
    throw new SelfCheckStateError("checkpoint", "expected an object", "write checkpoint as an object with a step");
  }
  const taskId = field(value, "taskId");
  const filesValue = field(value, "files");
  const files =
    filesValue === undefined
      ? undefined
      : requireArray(filesValue, "checkpoint.files").map((item, index) => {
          const at = `checkpoint.files[${index}]`;
          if (!isPlainObject(item)) {
            throw new SelfCheckStateError(at, "expected an object", `write ${at} as { path, hash? }`);
          }
          const hash = field(item, "hash");
          return {
            path: requireString(field(item, "path"), `${at}.path`),
            ...(hash === undefined ? {} : { hash: requireString(hash, `${at}.hash`) }),
          };
        });
  return {
    step: requireNumber(field(value, "step"), "checkpoint.step"),
    ...(taskId === undefined ? {} : { taskId: requireString(taskId, "checkpoint.taskId") }),
    ...(files === undefined ? {} : { files }),
  };
}

function readAssumptions(value: unknown): readonly AssumptionEntry[] {
  const items = requireArray(value, "assumptions");
  return items.map((item, index) => {
    const at = `assumptions[${index}]`;
    if (!isPlainObject(item)) {
      throw new SelfCheckStateError(at, "expected an object", `write ${at} as an assumption entry`);
    }
    const status = field(item, "status");
    if (!isAssumptionStatus(status)) {
      throw new SelfCheckStateError(
        `${at}.status`,
        "expected one of open, held, expired, refuted",
        `write ${at}.status as one of open, held, expired, refuted`,
      );
    }
    const evidence = field(item, "evidence");
    if (!isPlainObject(evidence)) {
      throw new SelfCheckStateError(
        `${at}.evidence`,
        "expected an object",
        `write ${at}.evidence as { kind: "file", file, line } or { kind: "check", check }`,
      );
    }
    const expiresAtStep = field(item, "expiresAtStep");
    const recheckedAtStep = field(item, "recheckedAtStep");
    const note = field(item, "note");
    return {
      id: requireString(field(item, "id"), `${at}.id`),
      statement: requireString(field(item, "statement"), `${at}.statement`),
      evidence: evidence as unknown as AssumptionEntry["evidence"],
      recordedAtStep: requireNumber(field(item, "recordedAtStep"), `${at}.recordedAtStep`),
      status,
      ...(expiresAtStep === undefined
        ? {}
        : { expiresAtStep: requireNumber(expiresAtStep, `${at}.expiresAtStep`) }),
      ...(recheckedAtStep === undefined
        ? {}
        : { recheckedAtStep: requireNumber(recheckedAtStep, `${at}.recheckedAtStep`) }),
      ...(note === undefined ? {} : { note: requireString(note, `${at}.note`) }),
    };
  });
}

/** Read a state from a JSON value — the shape `process/selfcheck/cli.ts` reads out of a file.
 *
 *  The fields are checked for the shape the five questions read, and a field that is wrong is a
 *  `SelfCheckStateError` naming the field, what it saw and what to write instead. An absent field
 *  (or a `null` one) is not an error: the question that needs it answers `unknown`. Unknown extra
 *  keys are ignored, so a state may carry the rest of a run record. */
export function stateFromJson(value: unknown): SelfCheckState {
  if (!isPlainObject(value)) {
    throw new SelfCheckStateError("state", "expected a JSON object", "write the state as a JSON object");
  }
  const ledgerValue = field(value, "ledger");
  const gatesValue = field(value, "gates");
  const checkpointValue = field(value, "checkpoint");
  const assumptionsValue = field(value, "assumptions");
  const planPageValue = field(value, "planPage");
  const intended = field(value, "signatureChangeIntended");
  if (intended !== undefined && typeof intended !== "boolean") {
    throw new SelfCheckStateError(
      "signatureChangeIntended",
      "expected a boolean",
      "write signatureChangeIntended as true or false",
    );
  }
  let planPage: SelfCheckPlanPage | undefined;
  if (planPageValue !== undefined) {
    if (!isPlainObject(planPageValue)) {
      throw new SelfCheckStateError("planPage", "expected an object", "write planPage as { path, updated }");
    }
    const updated = field(planPageValue, "updated");
    if (typeof updated !== "boolean") {
      throw new SelfCheckStateError("planPage.updated", "expected a boolean", "write planPage.updated as true or false");
    }
    planPage = { path: requireString(field(planPageValue, "path"), "planPage.path"), updated };
  }
  const changedFiles = optionalStringArray(field(value, "changedFiles"), "changedFiles");
  const remainingWork = optionalStringArray(field(value, "remainingWork"), "remainingWork");
  return {
    ...(ledgerValue === undefined ? {} : { ledger: readLedger(ledgerValue) }),
    ...(gatesValue === undefined ? {} : { gates: readGates(gatesValue) }),
    ...(checkpointValue === undefined ? {} : { checkpoint: readCheckpoint(checkpointValue) }),
    ...(assumptionsValue === undefined ? {} : { assumptions: readAssumptions(assumptionsValue) }),
    ...(changedFiles === undefined ? {} : { changedFiles }),
    ...(remainingWork === undefined ? {} : { remainingWork }),
    ...(planPage === undefined ? {} : { planPage }),
    ...(intended === undefined ? {} : { signatureChangeIntended: intended }),
  };
}
