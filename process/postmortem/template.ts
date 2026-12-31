/** Setu compiler — the postmortem template and the case extraction (WP-132).
 *
 * Plan: `11-long-tasks/failure-replay.md` (LONG-029) — "The replay is what turns a postmortem into
 * a test: the failing step becomes a regression case with the same inputs, and the next run of the
 * benchmark includes it."; `11-long-tasks/regression-memory.md` (LONG-021) — "every fixed bug
 * becomes a corpus case with the input that failed and the expected output … The case is small
 * (one file, one assertion) and permanent."; `05-agents/postmortem-agent.md` (AGT-0102) — "Turns a
 * failed run into a regression case and a short postmortem."; `09-process/incident-process.md`
 * (PROC-029) — "Severity levels, the owner, the postmortem within five days."
 * Work package: WP-132 (Postmortem template and case extraction).
 *
 * ## What this module is
 *
 * Two things, one for each half of the work package.
 *
 * **The template.** A postmortem of a failed long task is one small record with six sections,
 * asked in a fixed order so that a reader can go straight to the step that was wrong:
 *
 *     1. what happened                    — what the task did, and what went wrong
 *     2. the first wrong step             — the earliest step that was wrong, and its evidence
 *     3. the cause                        — why that step was taken
 *     4. the rule that would have caught it — the check that would have failed there, and its gate
 *     5. the fix                          — what changed, and the test that shows it
 *     6. the case to add to the corpus    — the regression case the failure becomes
 *
 * `postmortemTemplate` prints the blank template, `fillPostmortem` fills it from the answers and
 * validates in the same call, `validatePostmortem` reports every problem with a path, and
 * `renderPostmortem` / `parsePostmortem` are the deterministic text form and its reader.
 *
 * **The case extraction.** `extractCase` turns a filled postmortem plus a record of the failed run
 * into one regression case in the conformance corpus format (WP-030, `src/conformance/corpus.ts`):
 * `<id>.setu` holding the input that failed, and `<id>.expected.json` holding what the fixed
 * program must now do. `writeExtractedCase` writes the pair into a corpus directory.
 *
 * ## The model
 *
 *   PostmortemSection  — one of the six sections: `{ id, heading, prompt }`. `id` is the field
 *                        name, `heading` is the Markdown heading, `prompt` is the question the
 *                        template asks for it.
 *   Postmortem         — the filled record: `id` (a slug, and the name a failure is reported
 *                        under), `taskId` (the long task that failed), `step` (the step it failed
 *                        at) and the six sections as text. `POSTMORTEM_FIELDS` is the closed field
 *                        list, in the order the text form emits them.
 *   PostmortemMeta     — the three identifying fields without the prose: `{ id, taskId, step }`.
 *   PostmortemAnswers  — the six sections, each optional: what a caller fills in.
 *   PostmortemFill     — `{ postmortem, problems, complete }`: the filled record (sections trimmed,
 *                        a section that was not answered left empty), every problem, and whether
 *                        the record is complete. It never throws: a half-filled postmortem is a
 *                        normal thing to look at.
 *   PostmortemProblem  — `{ path, message }`: what is wrong, and where. `path` is the field name
 *                        (`whatHappened`, `step`) or `$` for the record itself.
 *   CaseRecord         — the record of the failed run the case is extracted from: `source` (the
 *                        Setu input the failing step ran), `expectation` (what the fixed program
 *                        must do), and optionally `recording` (the replay transcript, WP-084) or
 *                        `checkpoint` (the last checkpoint before the failure, WP-114).
 *   ExtractedCase      — the case: its `id`, the two file texts, the parsed expectation, and the
 *                        number of recorded replay steps (`null` when no record was given).
 *   CaseExtraction     — `{ case, problems }`: the case, or `null` with the reasons it could not be
 *                        built.
 *
 * ## The text form
 *
 * `renderPostmortem` writes the postmortem as Markdown, and `parsePostmortem` reads exactly that
 * back:
 *
 *     # Postmortem: wrong-file-gate
 *
 *     taskId: long-task-200
 *     step: 41
 *
 *     ## What happened
 *
 *     Step 41 edited the lexer instead of the parser …
 *
 *     ## The first wrong step
 *
 *     …
 *
 * A section body is everything up to the next `## ` heading, trimmed, so a body may be several
 * paragraphs. That is also the one thing a body may not contain: a line that starts with `## `,
 * because that is how sections are delimited — `validatePostmortem` reports it rather than
 * letting a render and a parse disagree.
 *
 * ## The extracted case
 *
 * The case id is the postmortem id, prefixed `pm-` (`POSTMORTEM_CASE_PREFIX`) unless it already
 * starts with it, so a corpus failure message names the postmortem it came from.
 *
 * The `.setu` file is the failing input with a three-line header comment naming the case, the
 * postmortem, the task and step, the replay record and the rule that would have caught the
 * failure. Setu comments are `//` to end of line, so the header does not change what the program
 * does; the rest of the source is kept verbatim (line endings normalised, trailing blank lines
 * dropped, one trailing newline).
 *
 * The `.expected.json` file is the expectation the postmortem's fix established — the *fixed*
 * behaviour, not the failure: regression memory keeps the input that failed and the output it
 * must now give. The file is rendered by `renderExpectation` in the byte form the corpus already
 * uses (two-space indent, the field order of `CaseExpectation`, one trailing newline) and is then
 * read back through `parseExpectation`, so a case this module hands out is a case the corpus
 * loader accepts.
 *
 * ## What this module checks against the record
 *
 * A case extracted from a record that does not belong to the postmortem would be a case about
 * something else, so three things are refused:
 *
 *   - the replay transcript or the checkpoint names another task than the postmortem's `taskId`;
 *   - the replay transcript records that the run *finished* (`failure: null`), so there is no
 *     failure to turn into a case;
 *   - the checkpoint was written after the failing step, so it is not the checkpoint replay
 *     resumes from (LONG-029: "replayed from its last checkpoint").
 *
 * When the record carries a checkpoint and no transcript, the checkpoint's recorded effects are
 * read as the transcript (`recordingFromEffects`, WP-084) — the same three answers: same time,
 * same randomness, same tool answers.
 *
 * ## What this module is not
 *
 * It does not run the replay (`process/replay/harness.ts` does), it does not run the corpus
 * (`src/conformance/runner.ts` does) and it does not write a benchmark task set. It does not
 * invent an expectation: if the record does not say what the fixed program must do, `extractCase`
 * returns `null` and the problems, rather than a case that asserts whatever the program happens
 * to do. Errors are `PostmortemError`, not diagnostics: this is a process and test tool and the
 * plan's diagnostic catalogue has no family for it.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Checkpoint } from "../checkpoint/schema.js";
import {
  DEFAULT_TARGETS,
  caseFileName,
  expectationFileName,
  parseExpectation,
  type CaseExpectation,
  type ConformanceCaseKind,
} from "../../src/conformance/corpus.js";
import { recordingFromEffects, type Recording } from "../replay/harness.js";

// ---------------------------------------------------------------------------------------------
// the six sections
// ---------------------------------------------------------------------------------------------

/** The id of one postmortem section: the field name it is stored under. */
export type PostmortemSectionId =
  | "whatHappened"
  | "firstWrongStep"
  | "cause"
  | "rule"
  | "fix"
  | "caseToAdd";

/** One section of the template: the field, the heading the text form uses, and the question the
 *  template asks for it. */
export interface PostmortemSection {
  readonly id: PostmortemSectionId;
  /** The Markdown heading of the section, without the `## `. */
  readonly heading: string;
  /** The question the template asks, one sentence, ending in a full stop. */
  readonly prompt: string;
}

/** The six sections, in the order a postmortem asks them: what happened, the first wrong step,
 *  the cause, the rule that would have caught it, the fix, the case to add to the corpus. */
export const POSTMORTEM_SECTIONS: readonly PostmortemSection[] = Object.freeze([
  Object.freeze({
    id: "whatHappened",
    heading: "What happened",
    prompt: "What the task did, and what went wrong, in the order it happened.",
  }),
  Object.freeze({
    id: "firstWrongStep",
    heading: "The first wrong step",
    prompt: "The earliest step that was wrong, and the evidence that names it.",
  }),
  Object.freeze({
    id: "cause",
    heading: "The cause",
    prompt: "Why that step was taken: the stale assumption, the missing check, the wrong file.",
  }),
  Object.freeze({
    id: "rule",
    heading: "The rule that would have caught it",
    prompt: "The check that would have failed at that step, and the gate it belongs in.",
  }),
  Object.freeze({
    id: "fix",
    heading: "The fix",
    prompt: "What changed, and the test that shows the change works.",
  }),
  Object.freeze({
    id: "caseToAdd",
    heading: "The case to add to the corpus",
    prompt: "The regression case: the input that failed, and what the fixed program must now do.",
  }),
]);

/** The section ids, in the order `POSTMORTEM_SECTIONS` lists them. */
export const POSTMORTEM_SECTION_IDS: readonly PostmortemSectionId[] = Object.freeze(
  POSTMORTEM_SECTIONS.map((section) => section.id),
);

/** The fields a postmortem object may carry, in the order the text form emits them. Any other
 *  field is a validation problem: the schema is closed, so a typo is caught when the postmortem
 *  is read rather than silently dropped when a case is extracted from it. */
export const POSTMORTEM_FIELDS: readonly string[] = Object.freeze([
  "id",
  "taskId",
  "step",
  ...POSTMORTEM_SECTION_IDS,
]);

/** What a postmortem id may be: a lowercase slug, because the id becomes a file name
 *  (`pm-<id>.setu`). */
export const POSTMORTEM_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** The prefix of the corpus case id extracted from a postmortem (`pm-wrong-file-gate`). */
export const POSTMORTEM_CASE_PREFIX = "pm-";

/** The line the text form starts with, before the id. */
const TITLE_PREFIX = "# Postmortem: ";

/** The heading marker the text form delimits sections with. */
const SECTION_MARKER = "## ";

/** The `taskId:` line of the text form. */
const TASK_ID_PREFIX = "taskId: ";

/** The `step:` line of the text form. */
const STEP_PREFIX = "step: ";

/** The placeholder a blank template puts where an answer goes. */
const TODO_PLACEHOLDER = "TODO: ";

/** The section with this id, or `undefined` when there is none. */
export function postmortemSection(id: string): PostmortemSection | undefined {
  return POSTMORTEM_SECTIONS.find((section) => section.id === id);
}

/** The section with this heading, or `undefined` when there is none. */
export function sectionByHeading(heading: string): PostmortemSection | undefined {
  return POSTMORTEM_SECTIONS.find((section) => section.heading === heading);
}

// ---------------------------------------------------------------------------------------------
// the record
// ---------------------------------------------------------------------------------------------

/** The three identifying fields of a postmortem, without the prose. */
export interface PostmortemMeta {
  /** The postmortem id: a lowercase slug, and the name its case is reported under. */
  readonly id: string;
  /** The long task that failed (`long-task-200`). */
  readonly taskId: string;
  /** The step the task failed at: a non-negative integer. */
  readonly step: number;
}

/** A filled postmortem: the three identifying fields and the six sections. */
export interface Postmortem extends PostmortemMeta {
  /** What the task did, and what went wrong. */
  readonly whatHappened: string;
  /** The earliest step that was wrong, and the evidence that names it. */
  readonly firstWrongStep: string;
  /** Why that step was taken. */
  readonly cause: string;
  /** The check that would have failed at that step, and the gate it belongs in. */
  readonly rule: string;
  /** What changed, and the test that shows the change works. */
  readonly fix: string;
  /** The regression case: the input that failed, and what the fixed program must now do. */
  readonly caseToAdd: string;
}

/** The six sections as a caller fills them in: each optional, each a string. */
export interface PostmortemAnswers {
  readonly whatHappened?: string;
  readonly firstWrongStep?: string;
  readonly cause?: string;
  readonly rule?: string;
  readonly fix?: string;
  readonly caseToAdd?: string;
}

/** Something wrong with a postmortem, or with the record a case is extracted from: what is
 *  wrong, and where. `path` is the field name (`whatHappened`, `step`), a dotted path into the
 *  record (`record.recording.taskId`), or `$` for the value itself. */
export interface PostmortemProblem {
  readonly path: string;
  readonly message: string;
}

/** A postmortem, template or extraction that could not be validated, rendered, parsed or
 *  written. `problems` is the list that was reported, empty when the failure was not a validation
 *  one (a case file that already exists, for instance). */
export class PostmortemError extends Error {
  readonly problems: readonly PostmortemProblem[];

  constructor(message: string, problems: readonly PostmortemProblem[] = []) {
    super(message);
    this.name = "PostmortemError";
    this.problems = problems;
  }
}

/** The `PostmortemError` for a set of problems, one line naming each. */
function invalid(what: string, problems: readonly PostmortemProblem[]): PostmortemError {
  const detail = problems.map((problem) => `${problem.path}: ${problem.message}`).join("; ");
  return new PostmortemError(`${what} is invalid: ${detail}`, problems);
}

/** A message for a thrown value. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A JSON object, as opposed to a JSON array or a primitive. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The code-unit order keys and ids are sorted in: no locale, the same on every machine. */
function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** One line of text: every run of whitespace collapsed to one space, trimmed. */
function oneLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/** Section prose: line endings unified, trailing whitespace dropped per line, both ends trimmed. */
function normaliseText(text: string): string {
  return text
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/u, ""))
    .join("\n")
    .trim();
}

/** The input a case keeps: line endings unified, leading and trailing blank lines dropped, the
 *  indentation of every other line kept verbatim, one trailing newline. */
function normaliseSource(text: string): string {
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");
  while (lines.length > 0 && (lines[0] ?? "").trim() === "") lines.shift();
  while (lines.length > 0 && (lines[lines.length - 1] ?? "").trim() === "") lines.pop();
  return `${lines.join("\n")}\n`;
}

/** Whether a section body carries a line that starts with `## `, which is how sections are
 *  delimited in the text form. */
function hasSectionMarker(text: string): boolean {
  return text
    .replace(/\r\n?/gu, "\n")
    .split("\n")
    .some((line) => line.startsWith(SECTION_MARKER));
}

// ---------------------------------------------------------------------------------------------
// validate
// ---------------------------------------------------------------------------------------------

/** Validate a postmortem: every problem, in field order, with its path. An empty list means the
 *  record is complete and can be rendered and extracted from. */
export function validatePostmortem(value: unknown): PostmortemProblem[] {
  const problems: PostmortemProblem[] = [];

  if (!isPlainObject(value)) {
    return [{ path: "$", message: "the postmortem must be a JSON object" }];
  }

  for (const key of Object.keys(value).sort(compareText)) {
    if (!POSTMORTEM_FIELDS.includes(key)) {
      problems.push({ path: key, message: "is not a field of the postmortem schema" });
    }
  }

  const id = value["id"];
  if (typeof id !== "string" || id.length === 0) {
    problems.push({ path: "id", message: "is required and must be a non-empty string" });
  } else if (!POSTMORTEM_ID_PATTERN.test(id)) {
    problems.push({
      path: "id",
      message: "must be a lowercase slug: letters, digits and hyphens, starting with a letter or a digit",
    });
  }

  const taskId = value["taskId"];
  if (typeof taskId !== "string" || taskId.trim().length === 0) {
    problems.push({ path: "taskId", message: "is required and must be a non-empty string" });
  }

  const step = value["step"];
  if (typeof step !== "number" || !Number.isInteger(step) || step < 0) {
    problems.push({ path: "step", message: "is required and must be a non-negative integer" });
  }

  for (const section of POSTMORTEM_SECTIONS) {
    const text = value[section.id];
    if (typeof text !== "string" || text.trim().length === 0) {
      problems.push({
        path: section.id,
        message: `section '${section.heading}' is required and must not be empty`,
      });
      continue;
    }
    if (hasSectionMarker(text)) {
      problems.push({
        path: section.id,
        message: `section '${section.heading}' must not contain a line that starts with '## '`,
      });
    }
  }

  return problems;
}

// ---------------------------------------------------------------------------------------------
// the template, the fill and the text form
// ---------------------------------------------------------------------------------------------

/** The blank template: the postmortem with every section empty, to be filled by
 *  `fillPostmortem`. */
export function blankPostmortem(meta: PostmortemMeta): Postmortem {
  return {
    id: meta.id,
    taskId: meta.taskId,
    step: meta.step,
    whatHappened: "",
    firstWrongStep: "",
    cause: "",
    rule: "",
    fix: "",
    caseToAdd: "",
  };
}

/** The result of filling the template: the record, every problem with it, and whether it is
 *  complete. `postmortem` is always a record — a section that was not answered is empty, and
 *  reported in `problems`. */
export interface PostmortemFill {
  readonly postmortem: Postmortem;
  readonly problems: readonly PostmortemProblem[];
  /** True when `problems` is empty: the postmortem is filled and can be rendered. */
  readonly complete: boolean;
}

/** Fill the template: the identifying fields and the answers, trimmed and validated in one call.
 *  Never throws — a half-filled postmortem is a normal thing to look at, and the problems say
 *  which sections are still missing. */
export function fillPostmortem(
  meta: PostmortemMeta,
  answers: PostmortemAnswers = {},
): PostmortemFill {
  const postmortem: Postmortem = {
    id: typeof meta.id === "string" ? meta.id.trim() : meta.id,
    taskId: typeof meta.taskId === "string" ? meta.taskId.trim() : meta.taskId,
    step: meta.step,
    whatHappened: normaliseText(answers.whatHappened ?? ""),
    firstWrongStep: normaliseText(answers.firstWrongStep ?? ""),
    cause: normaliseText(answers.cause ?? ""),
    rule: normaliseText(answers.rule ?? ""),
    fix: normaliseText(answers.fix ?? ""),
    caseToAdd: normaliseText(answers.caseToAdd ?? ""),
  };
  const problems = validatePostmortem(postmortem);
  return { postmortem, problems, complete: problems.length === 0 };
}

/** The placeholders the blank template prints where the identifying fields go. */
export interface TemplateOptions {
  /** The id to print; `<id>` when absent. */
  readonly id?: string;
  /** The task id to print; `<taskId>` when absent. */
  readonly taskId?: string;
  /** The step to print; `<step>` when absent. */
  readonly step?: number;
}

/** The blank template as text: the six headings in order, each with the question it asks where
 *  the answer goes. A filled copy of this text, rendered back by `parsePostmortem`, is a
 *  postmortem. */
export function postmortemTemplate(options: TemplateOptions = {}): string {
  const id = options.id ?? "<id>";
  const taskId = options.taskId ?? "<taskId>";
  const step = options.step === undefined ? "<step>" : String(options.step);
  const lines: string[] = [
    `${TITLE_PREFIX}${id}`,
    "",
    `${TASK_ID_PREFIX}${taskId}`,
    `${STEP_PREFIX}${step}`,
  ];
  for (const section of POSTMORTEM_SECTIONS) {
    lines.push("", `${SECTION_MARKER}${section.heading}`, "", `<${TODO_PLACEHOLDER}${section.prompt}>`);
  }
  return `${lines.join("\n")}\n`;
}

/** Render a postmortem as its deterministic Markdown text: the title, the two header lines and
 *  the six sections in order. Throws `PostmortemError` on an incomplete record — a rendered
 *  postmortem is one a reader can rely on. */
export function renderPostmortem(postmortem: Postmortem): string {
  const problems = validatePostmortem(postmortem);
  if (problems.length > 0) throw invalid("postmortem", problems);
  const lines: string[] = [
    `${TITLE_PREFIX}${postmortem.id}`,
    "",
    `${TASK_ID_PREFIX}${postmortem.taskId}`,
    `${STEP_PREFIX}${postmortem.step}`,
  ];
  for (const section of POSTMORTEM_SECTIONS) {
    lines.push("", `${SECTION_MARKER}${section.heading}`, "", postmortem[section.id]);
  }
  return `${lines.join("\n")}\n`;
}

/** Read the text form back: the exact inverse of `renderPostmortem`. Throws `PostmortemError`
 *  with every problem when the text is not a complete postmortem — a missing section is a
 *  problem like any other. */
export function parsePostmortem(text: string): Postmortem {
  const problems: PostmortemProblem[] = [];
  const lines = text.replace(/\r\n?/gu, "\n").split("\n");

  let index = 0;
  while (index < lines.length && (lines[index] ?? "").trim() === "") index += 1;

  let id = "";
  const first = lines[index];
  if (first !== undefined) {
    if (first.startsWith(TITLE_PREFIX)) {
      id = first.slice(TITLE_PREFIX.length).trim();
    } else {
      problems.push({ path: "$", message: `the document must start with '${TITLE_PREFIX}<id>'` });
    }
    index += 1;
  }

  let taskId = "";
  let step = -1;
  let seenStep = false;
  const bodies = new Map<PostmortemSectionId, string[]>();
  const headings: { readonly heading: string; readonly body: string[] }[] = [];
  let current: { readonly heading: string; readonly body: string[] } | null = null;

  for (; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.startsWith(SECTION_MARKER)) {
      current = { heading: line.slice(SECTION_MARKER.length).trim(), body: [] };
      headings.push(current);
      continue;
    }
    if (current === null) {
      if (line.startsWith(TASK_ID_PREFIX)) {
        taskId = line.slice(TASK_ID_PREFIX.length).trim();
      } else if (line.startsWith(STEP_PREFIX)) {
        const raw = line.slice(STEP_PREFIX.length).trim();
        if (/^\d+$/u.test(raw)) {
          step = Number(raw);
          seenStep = true;
        } else {
          problems.push({ path: "step", message: `must be a non-negative integer, not '${raw}'` });
        }
      } else if (line.trim() !== "") {
        problems.push({ path: "$", message: `unexpected line '${line.trim()}' before the first section` });
      }
      continue;
    }
    current.body.push(line);
  }

  for (const entry of headings) {
    const section = sectionByHeading(entry.heading);
    if (section === undefined) {
      problems.push({
        path: entry.heading,
        message: "is not a section of the postmortem template",
      });
      continue;
    }
    if (bodies.has(section.id)) {
      problems.push({ path: section.id, message: `section '${section.heading}' appears twice` });
      continue;
    }
    bodies.set(section.id, entry.body);
  }

  const sectionText = (id: PostmortemSectionId): string => {
    const body = bodies.get(id);
    return body === undefined ? "" : normaliseText(body.join("\n"));
  };

  const candidate: Postmortem = {
    id,
    taskId,
    step: seenStep ? step : -1,
    whatHappened: sectionText("whatHappened"),
    firstWrongStep: sectionText("firstWrongStep"),
    cause: sectionText("cause"),
    rule: sectionText("rule"),
    fix: sectionText("fix"),
    caseToAdd: sectionText("caseToAdd"),
  };

  // A `step:` line that does not parse is reported once, with the text it held, not again as a
  // missing step by the validation that follows.
  const stepReported = problems.some((problem) => problem.path === "step");
  const validation = validatePostmortem(candidate).filter(
    (problem) => !(stepReported && problem.path === "step"),
  );
  const all = [...problems, ...validation];
  if (all.length > 0) throw invalid("postmortem text", all);
  return candidate;
}

// ---------------------------------------------------------------------------------------------
// the case to extract
// ---------------------------------------------------------------------------------------------

/** What the extracted case asserts: what the fixed program must do. Every field except `kind`
 *  has the corpus default (`targets: ["js"]`, `expectStdout: ""`, `expectExitCode: 0`,
 *  `expectDiagnostics: []`). */
export interface CaseExpectationDraft {
  /** `run` compiles and executes the case; `reject` expects the compile to fail. */
  readonly kind: ConformanceCaseKind;
  /** The targets the case is written for. */
  readonly targets?: readonly string[];
  /** The exact standard output of the run, without the trailing newline. */
  readonly expectStdout?: string;
  /** The exit code of the run. */
  readonly expectExitCode?: number;
  /** The diagnostic codes the compile must report. */
  readonly expectDiagnostics?: readonly string[];
}

/** The record of the failed run the case is extracted from: the input that failed, what the fix
 *  made the program do, and — optionally — the replay transcript or the checkpoint the failure
 *  was reproduced from. */
export interface CaseRecord {
  /** The Setu source the failing step ran: the input the case keeps. */
  readonly source: string;
  /** What the fixed program must now do: the expectation the case asserts. */
  readonly expectation: CaseExpectationDraft;
  /** The replay transcript of the failed run (WP-084, `process/replay/harness.ts`). */
  readonly recording?: Recording;
  /** The last checkpoint written before the failure (WP-114, `process/checkpoint/schema.ts`). */
  readonly checkpoint?: Checkpoint;
}

/** One file of an extracted case: the name it takes in a corpus directory, and its text. */
export interface ExtractedFile {
  /** The file name, `<case id>.setu` or `<case id>.expected.json`. */
  readonly name: string;
  /** The file's text, verbatim. */
  readonly text: string;
}

/** A case extracted from a postmortem: the two corpus files and what they say. */
export interface ExtractedCase {
  /** The case id: the postmortem id with the `pm-` prefix. */
  readonly id: string;
  /** The `.setu` text: the failing input with the header comment. */
  readonly source: string;
  /** The expectation the `.expected.json` file holds. */
  readonly expectation: CaseExpectation;
  /** The two files, `.setu` first: `{ name, text }`. */
  readonly files: readonly ExtractedFile[];
  /** The recorded steps of the replay the case came from, `null` when the record carried none. */
  readonly replaySteps: number | null;
}

/** The result of an extraction: the case, or `null` with the reasons it could not be built. */
export interface CaseExtraction {
  readonly case: ExtractedCase | null;
  readonly problems: readonly PostmortemProblem[];
}

/** The corpus case id of a postmortem: the id with the `pm-` prefix, unless it already has one. */
export function caseIdFor(postmortemId: string): string {
  return postmortemId.startsWith(POSTMORTEM_CASE_PREFIX)
    ? postmortemId
    : `${POSTMORTEM_CASE_PREFIX}${postmortemId}`;
}

/** Render an expectation as the `.expected.json` text: the corpus field order, two-space indent,
 *  one trailing newline — the byte form every case in `tests/fixtures/corpus/` already uses. */
export function renderExpectation(expectation: CaseExpectation): string {
  const ordered = {
    id: expectation.id,
    kind: expectation.kind,
    targets: [...expectation.targets],
    expectStdout: expectation.expectStdout,
    expectExitCode: expectation.expectExitCode,
    expectDiagnostics: [...expectation.expectDiagnostics],
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** The header comment the extracted `.setu` opens with: the case and the postmortem it came from,
 *  the task and step, the replay record, and the rule that would have caught the failure. */
function caseHeader(postmortem: Postmortem, caseId: string, recording: Recording | null): string {
  const replay =
    recording === null
      ? "no replay record"
      : `replayed from ${recording.steps.length} recorded step${recording.steps.length === 1 ? "" : "s"}`;
  return [
    `// ${caseId} — regression case extracted from postmortem ${postmortem.id}.`,
    `// task ${oneLine(postmortem.taskId)}, step ${postmortem.step}; ${replay}.`,
    `// the rule that would have caught it: ${oneLine(postmortem.rule)}`,
    "",
  ].join("\n");
}

/** Extract the regression case of a postmortem: the two files of a conformance corpus case —
 *  `<id>.setu` holding the input that failed and `<id>.expected.json` holding what the fixed
 *  program must now do — plus the problems that stopped it when it could not be built.
 *
 * Never throws. The postmortem is validated first, then the record: a transcript or a checkpoint
 * that names another task, a transcript that records the run as finished, or a checkpoint written
 * after the failing step each refuse the extraction, and so does an expectation the corpus loader
 * would reject. */
export function extractCase(postmortem: Postmortem, record: CaseRecord): CaseExtraction {
  const problems: PostmortemProblem[] = [...validatePostmortem(postmortem)];

  const source = typeof record.source === "string" ? record.source : "";
  if (source.trim().length === 0) {
    problems.push({
      path: "record.source",
      message: "is required: the case keeps the Setu input the failing step ran",
    });
  }

  // The transcript: the recording the caller recorded, or the one the checkpoint's effects make.
  let recording: Recording | null = null;
  if (record.recording !== undefined) {
    recording = record.recording;
  } else if (record.checkpoint !== undefined) {
    recording = recordingFromEffects(record.checkpoint.effects, record.checkpoint.taskId);
  }

  if (recording !== null) {
    if (recording.taskId !== postmortem.taskId) {
      problems.push({
        path: "record.recording.taskId",
        message: `is '${recording.taskId}' but the postmortem is for task '${postmortem.taskId}'`,
      });
    }
    if (recording.failure === null) {
      problems.push({
        path: "record.recording.failure",
        message: "records that the run finished, so there is no failure to extract a case from",
      });
    }
  }

  if (record.checkpoint !== undefined) {
    const checkpoint = record.checkpoint;
    if (checkpoint.taskId !== postmortem.taskId) {
      problems.push({
        path: "record.checkpoint.taskId",
        message: `is '${checkpoint.taskId}' but the postmortem is for task '${postmortem.taskId}'`,
      });
    }
    if (checkpoint.step > postmortem.step) {
      problems.push({
        path: "record.checkpoint.step",
        message: `is ${checkpoint.step}, after the failing step ${postmortem.step}: replay resumes from the last checkpoint before the failure`,
      });
    }
  }

  const id = caseIdFor(postmortem.id);
  const draft = record.expectation;
  const expectation: CaseExpectation = {
    id,
    kind: draft.kind,
    targets: draft.targets ?? DEFAULT_TARGETS,
    expectStdout: draft.expectStdout ?? "",
    expectExitCode: draft.expectExitCode ?? 0,
    expectDiagnostics: draft.expectDiagnostics ?? [],
  };

  const expectationText = renderExpectation(expectation);
  const parsed = parseExpectation(expectationText, id);
  for (const issue of parsed.issues) {
    problems.push({ path: "record.expectation", message: issue });
  }

  if (problems.length > 0 || parsed.expectation === null) {
    return { case: null, problems };
  }

  const sourceText = `${caseHeader(postmortem, id, recording)}${normaliseSource(source)}`;
  const files: ExtractedFile[] = [
    { name: caseFileName(id), text: sourceText },
    { name: expectationFileName(id), text: expectationText },
  ];

  return {
    case: {
      id,
      source: sourceText,
      expectation: parsed.expectation,
      files,
      replaySteps: recording === null ? null : recording.steps.length,
    },
    problems: [],
  };
}

/** What `writeExtractedCase` may do to a file that is already there. */
export interface WriteCaseOptions {
  /** Replace a case file that already exists. Off by default: a corpus case is permanent
   *  (LONG-021), so replacing one is a decision the caller makes, not a side effect. */
  readonly overwrite?: boolean;
}

/** Write the two files of an extracted case into a corpus directory, and return their paths.
 *
 * Throws `PostmortemError` when the extraction produced no case, and — unless `overwrite` is
 * true — when either file already exists. Both files are checked before either is written, so a
 * refusal leaves the directory as it was. */
export function writeExtractedCase(
  extraction: CaseExtraction,
  directory: string,
  options: WriteCaseOptions = {},
): readonly string[] {
  const extracted = extraction.case;
  if (extracted === null) {
    const detail = extraction.problems
      .map((problem) => `${problem.path}: ${problem.message}`)
      .join("; ");
    throw new PostmortemError(`the postmortem did not extract a case: ${detail}`, extraction.problems);
  }

  const paths = extracted.files.map((file) => join(directory, file.name));
  if (options.overwrite !== true) {
    for (const [index, file] of extracted.files.entries()) {
      const path = paths[index];
      if (path !== undefined && existsSync(path)) {
        throw new PostmortemError(
          `the case file already exists: ${file.name}; pass overwrite: true to replace it`,
          [{ path: file.name, message: "already exists" }],
        );
      }
    }
  }

  for (const [index, file] of extracted.files.entries()) {
    const path = paths[index];
    if (path === undefined) continue;
    try {
      writeFileSync(path, file.text, "utf8");
    } catch (error) {
      throw new PostmortemError(`could not write ${file.name}: ${messageOf(error)}`, [
        { path: file.name, message: messageOf(error) },
      ]);
    }
  }
  return paths;
}
