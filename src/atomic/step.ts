/** Setu compiler — the atomic step: apply and rollback (WP-122).
 *
 * Plan: LONG-025 / 11-long-tasks/rollback.md — "Each ledger line is applied as one atomic change:
 * the edit plus the check that verifies it. If the check fails, the change is reverted to the
 * checkpoint rather than repaired in place." LONG-005 / half-done-edits.md — "A half-done edit is
 * the most expensive mistake in the list, because it looks finished"; a step that is applied and
 * never verified is the ledger's `applied` state, and it is not a finished state. LONG-015 /
 * checkpointing.md — "A checkpoint is the smallest state that lets a fresh session continue"; the
 * checkpoint this module takes is the smallest one a step needs: the before-content of every path
 * the step touches. LONG-030 / recovery-playbook.md — "If the fix needs a new decision ... revert
 * to the checkpoint, record the assumption that was wrong, and hand off with the ledger state."
 * AGT-0093 / 05-agents/rollback-agent.md — "Owns atomic steps: apply, verify, and revert to the
 * checkpoint on failure." Work package: WP-122 (Atomic step: apply and rollback).
 *
 * The model
 * ---------
 * A step is a set of edits to an in-memory file map (`path -> content`) and nothing else:
 *
 *     { id: "step-3", edits: [ { path: "src/a.ts", before: "...", after: "..." } ] }
 *
 * `before` is the content the file is expected to hold now; `after` is the content it holds if the
 * step is committed. `null` on either side means "no file": `before: null` creates a file,
 * `after: null` deletes one. A step touches each path once — two edits to the same path are one
 * edit written twice, not a sequence, and they are refused.
 *
 * Applying a step is one pure call over the map:
 *
 *   - the **checkpoint** of the before-state is taken first: the content of every path the step
 *     touches, as it is now (`stepCheckpoint`). That is the whole rollback source — a step never
 *     reads or writes anything else;
 *   - the **precondition** is checked: every edit's `before` must equal the content the map holds
 *     at that path. A step written against a file that has since changed is a stale step, and it
 *     is refused rather than applied on top of a change it never saw;
 *   - the edits are applied to a **candidate** map, a fresh map — the caller's map is never
 *     mutated;
 *   - the **check** callback runs on the candidate: the one check that verifies this edit
 *     (LONG-025: "the edit plus the check that verifies it");
 *   - the check passes -> the candidate is the result, `{ files, applied: true }`;
 *   - the check fails -> the candidate is dropped and the before-state is rebuilt from the
 *     checkpoint, `{ files, applied: false, rolledBack: true, reason }`. Every touched path is
 *     back at its old content, byte for byte, and a file the step created is gone. The rollback
 *     is not a repair: it restores the checkpoint exactly and reports why (LONG-025: "the failed
 *     attempt stays in the trace for the postmortem", so the reason is a value the caller
 *     records, not an exception it has to catch).
 *
 * The API
 * -------
 *   stepCheckpoint(step, files)      -> the before-state of every path the step touches, sorted
 *   applyStep(step, files, check)    -> StepResult: the whole step in one pure call
 *   apply                            -> alias of `applyStep`, the name LONG-025 gives it
 *   beginStep(step, files)           -> PendingStep: the candidate and the checkpoint, no check run
 *   commitStep(pending, check)       -> StepResult: run the check, keep the candidate or roll back
 *   validateStep(step)               -> the problems with a step, `[]` when it is well formed
 *   StepError                        -> thrown for a malformed step, carrying the code and the fix
 *
 * `applyStep` is the primary model: a step is applied, checked and either kept or rolled back in
 * one deterministic pass, and the caller gets a value that says which happened. It is the shape
 * LONG-025 describes and the shape the acceptance test drives.
 *
 * `beginStep` / `commitStep` are the same step in two halves, for a caller whose check cannot be a
 * callback over the map — a gate that runs a process against the candidate tree, or a runtime that
 * has to write the candidate before it can check it. `beginStep` returns the candidate and the
 * checkpoint and commits nothing; `commitStep` runs the check and returns exactly what `applyStep`
 * would have returned for the same step and the same check. They are not a second implementation:
 * `commitStep` is what `applyStep` calls. A caller that can pass a check callback should call
 * `applyStep` and hold no pending state at all — the pair exists for the caller that cannot.
 *
 * Determinism
 * -----------
 * Nothing here reads the clock, a random source or a file. The same step, map and check give the
 * same result every time, and the result map is a fresh object whose keys are the path order
 * sorted by UTF-16 code unit — so two maps with the same content always render to the same bytes.
 * `stepCheckpoint` sorts its files by path too.
 *
 * Errors
 * ------
 * A **malformed step** (no id, no edits, a duplicate path, a path that is not repository-relative)
 * is a programming error in the code that built the step, not a check that failed, so it throws
 * `StepError` with a stable `STEP-*` code and the fix — never a result. A **stale step** (a
 * `before` that does not match the map) and a **failed check** are results: the files are the
 * before-state either way and the reason says which. The codes are this module's own family, not
 * the compiler's `E`-code catalogue: a step is a working artefact of the long-task runtime, not
 * Setu source. The wording follows docs/diagnostics/style-guide.md — what was seen, then what to
 * write instead.
 */

/** A file map: repository-relative path to file content. The only state a step is pure over. */
export type FileMap = Readonly<Record<string, string>>;

/** One edit of a step. `before` is the content the file holds now, `after` the content it holds
 *  if the step commits; `null` on either side means "no file" (`before: null` creates a file,
 *  `after: null` deletes one). */
export interface FileEdit {
  readonly path: string;
  readonly before: string | null;
  readonly after: string | null;
}

/** One atomic step: an id for the trace and the set of edits it applies together. Each path is
 *  touched once. */
export interface AtomicStep {
  readonly id: string;
  readonly edits: readonly FileEdit[];
}

/** One path of a step's before-state checkpoint. `content` is `null` when the file did not exist
 *  before the step, which is how a rollback knows to remove the file rather than write it. */
export interface StepCheckpointFile {
  readonly path: string;
  readonly content: string | null;
}

/** The checkpoint of a step's before-state: the before-content of every path the step touches,
 *  sorted by path. It is the whole rollback source. */
export interface StepCheckpoint {
  readonly stepId: string;
  readonly files: readonly StepCheckpointFile[];
}

/** What a check answers. `true` is a pass and `false` is a fail with no detail; an object carries
 *  the reason, which the result reports verbatim. */
export type CheckOutcome = boolean | { readonly ok: boolean; readonly reason?: string };

/** The check that verifies a step: a callback over the candidate file map (the tree after the
 *  edits). It must be pure and synchronous — a check that runs a command belongs to the caller,
 *  which wraps it in a callback over the map. A check that throws is a failed check. */
export type StepCheck = (files: FileMap) => CheckOutcome;

/** The result of applying a step. `applied: true` is the candidate; `applied: false` is the
 *  before-state, restored from the checkpoint, with the reason it was rolled back. */
export type StepResult =
  | { readonly files: FileMap; readonly applied: true }
  | {
      readonly files: FileMap;
      readonly applied: false;
      readonly rolledBack: true;
      readonly reason: string;
    };

/** A step that has been applied to a candidate but not yet checked: `before` is the map it was
 *  begun on, `candidate` the map with the edits applied, `checkpoint` the before-state of every
 *  path the step touches. `commitStep` turns it into a `StepResult`. */
export interface PendingStep {
  readonly step: AtomicStep;
  readonly before: FileMap;
  readonly candidate: FileMap;
  readonly checkpoint: StepCheckpoint;
}

/** A malformed step: the code, what was seen and the fix. Thrown, never returned — a step that
 *  cannot be applied is a bug in the code that built it. */
export class StepError extends Error {
  /** The stable code: `STEP-BAD-ID`, `STEP-NO-EDITS`, `STEP-DUPLICATE-PATH`, `STEP-BAD-PATH`. */
  readonly code: string;
  /** The fix: what to write instead. */
  readonly fix: string;

  constructor(code: string, message: string, fix: string) {
    super(`${code}: ${message} (fix: ${fix})`);
    this.name = "StepError";
    this.code = code;
    this.fix = fix;
  }
}

/** The reason a check that answered `false`, or threw, is reported with. */
export const DEFAULT_CHECK_REASON = "check failed";

/** The path problems of one edit: `[]` when the path is repository-relative and unambiguous.
 *
 * A path is a relative path of segments separated by `/`: no leading `/`, no backslash, no NUL,
 * no empty segment, and no `.` or `..` segment. So a step can only ever name a file inside the
 * tree it was handed, and a rollback can never remove a path outside it. */
function pathProblems(path: string): readonly string[] {
  if (path === "") return ["the path is empty"];
  const problems: string[] = [];
  if (path.startsWith("/")) problems.push("the path is absolute");
  if (path.includes("\\")) problems.push("the path holds a backslash");
  if (path.includes("\u0000")) problems.push("the path holds a NUL character");
  for (const segment of path.split("/")) {
    if (segment === "") problems.push("the path holds an empty segment");
    else if (segment === "." || segment === "..") problems.push(`the path holds a "${segment}" segment`);
  }
  return problems;
}

/** Every problem with a step: `[]` when it is well formed. Never throws, so a caller can report
 *  all of them at once. Each problem is one line naming the path or the field it is about. */
export function validateStep(step: AtomicStep): readonly string[] {
  const problems: string[] = [];
  if (step.id === "") problems.push("the step has no id");
  if (step.edits.length === 0) problems.push("the step has no edits");
  const seen = new Set<string>();
  step.edits.forEach((edit, index) => {
    const where = `edits[${index}]`;
    for (const problem of pathProblems(edit.path)) problems.push(`${where}: ${problem}`);
    if (edit.before === edit.after) {
      problems.push(`${where} (${edit.path}): before and after are the same, so the edit changes nothing`);
    }
    if (edit.path !== "" && seen.has(edit.path)) {
      problems.push(`${where}: ${edit.path} is edited twice in one step`);
    }
    seen.add(edit.path);
  });
  return problems;
}

/** The code and fix for the first problem of a step, or `null` when it is well formed. */
function stepError(step: AtomicStep): StepError | null {
  if (step.id === "") {
    return new StepError("STEP-BAD-ID", "the step has no id", "Give the step an id so the trace names it");
  }
  if (step.edits.length === 0) {
    return new StepError(
      "STEP-NO-EDITS",
      "the step has no edits",
      "Give the step at least one edit; a step that changes nothing cannot be verified",
    );
  }
  const seen = new Set<string>();
  for (const [index, edit] of step.edits.entries()) {
    const where = `edits[${index}]`;
    for (const problem of pathProblems(edit.path)) {
      return new StepError(
        "STEP-BAD-PATH",
        `${where}: ${problem} (${JSON.stringify(edit.path)})`,
        "Name the file with a relative path of segments separated by \"/\", such as src/a.ts",
      );
    }
    if (seen.has(edit.path)) {
      return new StepError(
        "STEP-DUPLICATE-PATH",
        `${where}: ${edit.path} is edited twice in one step`,
        "Write one edit per path, with the before-content and the after-content of the whole change",
      );
    }
    if (edit.before === edit.after) {
      return new StepError(
        "STEP-NO-CHANGE",
        `${where} (${edit.path}): before and after are the same, so the edit changes nothing`,
        "Drop the edit, or change the after-content so the edit is the change it claims to be",
      );
    }
    seen.add(edit.path);
  }
  return null;
}

/** The content the map holds at `path`, or `null` when the file does not exist. */
function contentAt(files: FileMap, path: string): string | null {
  return Object.prototype.hasOwnProperty.call(files, path) ? (files[path] ?? null) : null;
}

/** A fresh map with its keys in UTF-16 code-unit order, so the same content always gives the
 *  same bytes whatever order the caller built the map in. */
function sortedMap(entries: Iterable<readonly [string, string]>): FileMap {
  const pairs = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return Object.fromEntries(pairs);
}

/** The checkpoint of a step's before-state: the content of every path the step touches, as the
 *  map holds it now, sorted by path. `null` content means the file does not exist yet.
 *
 *  A malformed step throws `StepError`, like `applyStep`. This is the value a caller records as
 *  the rollback point (LONG-015) — it is small: one entry per edited path, not the whole tree. */
export function stepCheckpoint(step: AtomicStep, files: FileMap): StepCheckpoint {
  const error = stepError(step);
  if (error !== null) throw error;
  const touched = [...new Set(step.edits.map((edit) => edit.path))].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return {
    stepId: step.id,
    files: touched.map((path) => ({ path, content: contentAt(files, path) })),
  };
}

/** The reason the step cannot be applied to this map, or `null` when its precondition holds: for
 *  every edit, the content the map holds at the path is the `before` the edit recorded. */
function preconditionProblem(step: AtomicStep, files: FileMap): string | null {
  for (const edit of step.edits) {
    const actual = contentAt(files, edit.path);
    if (actual === edit.before) continue;
    if (edit.before === null) {
      return `precondition: ${edit.path} exists, and the step expects it to be absent`;
    }
    if (actual === null) {
      return `precondition: ${edit.path} is absent, and the step expects it to exist`;
    }
    return `precondition: ${edit.path} does not hold the before-content the step recorded`;
  }
  return null;
}

/** The map with every edit's after-content written in (a `null` after-content removes the path),
 *  keys sorted. The input map is not touched. */
function applyEdits(step: AtomicStep, files: FileMap): FileMap {
  const entries = new Map<string, string>();
  for (const [path, content] of Object.entries(files)) entries.set(path, content);
  for (const edit of step.edits) {
    if (edit.after === null) entries.delete(edit.path);
    else entries.set(edit.path, edit.after);
  }
  return sortedMap(entries);
}

/** The map restored from a checkpoint: every path the step touches is back at its before-content
 *  byte for byte, and a path that did not exist before the step does not exist after it. The
 *  input map is not touched. */
function restoreCheckpoint(checkpoint: StepCheckpoint, files: FileMap): FileMap {
  const entries = new Map<string, string>();
  for (const [path, content] of Object.entries(files)) entries.set(path, content);
  for (const file of checkpoint.files) {
    if (file.content === null) entries.delete(file.path);
    else entries.set(file.path, file.content);
  }
  return sortedMap(entries);
}

/** Apply the step to a candidate map without running the check: the first half of the two-phase
 *  form. Returns the map the step was begun on, the candidate, and the checkpoint of the
 *  before-state. A malformed step throws `StepError`.
 *
 *  A step whose precondition does not hold still returns a pending step — `commitStep` refuses it
 *  with a `precondition:` reason rather than a result, so a caller cannot check a candidate that
 *  was built from a before-content the tree no longer holds. */
export function beginStep(step: AtomicStep, files: FileMap): PendingStep {
  const error = stepError(step);
  if (error !== null) throw error;
  return {
    step,
    before: files,
    candidate: applyEdits(step, files),
    checkpoint: stepCheckpoint(step, files),
  };
}

/** Run the check on a pending step and settle it: the candidate if the check passes, the
 *  before-state restored from the checkpoint if it fails, with the reason. This is the second
 *  half of the two-phase form and the body of `applyStep`. */
export function commitStep(pending: PendingStep, check: StepCheck): StepResult {
  const stale = preconditionProblem(pending.step, pending.before);
  if (stale !== null) {
    return {
      files: restoreCheckpoint(pending.checkpoint, pending.before),
      applied: false,
      rolledBack: true,
      reason: stale,
    };
  }
  const reason = checkReason(check, pending.candidate);
  if (reason === null) return { files: pending.candidate, applied: true };
  return {
    files: restoreCheckpoint(pending.checkpoint, pending.before),
    applied: false,
    rolledBack: true,
    reason,
  };
}

/** Run the check on the candidate and return `null` on a pass or the reason on a failure. A check
 *  that throws is a failure: the step is rolled back and the error's message is the reason. */
function checkReason(check: StepCheck, candidate: FileMap): string | null {
  let outcome: CheckOutcome;
  try {
    outcome = check(candidate);
  } catch (thrown) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    return `check threw: ${message === "" ? "no message" : message}`;
  }
  if (typeof outcome === "boolean") return outcome ? null : DEFAULT_CHECK_REASON;
  if (outcome.ok) return null;
  const reason = outcome.reason;
  return reason === undefined || reason === "" ? DEFAULT_CHECK_REASON : reason;
}

/** Apply one atomic step to a file map and check it. The whole step in one pure call:
 *
 *     applyStep(step, files, check)
 *       -> { files, applied: true }                                   the check passed
 *       -> { files, applied: false, rolledBack: true, reason }         the check failed, or the
 *                                                                      step was stale
 *
 *  On failure `files` is the before-state, restored from the checkpoint byte for byte: every
 *  edited file is back at its old content and a file the step created is gone. The input map is
 *  never mutated, and the result map's keys are sorted. A malformed step throws `StepError`. */
export function applyStep(step: AtomicStep, files: FileMap, check: StepCheck): StepResult {
  return commitStep(beginStep(step, files), check);
}

/** `applyStep` under the name LONG-025 gives the operation: "apply(step, files)". */
export const apply = applyStep;
