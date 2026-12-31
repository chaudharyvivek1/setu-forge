/** Setu compiler — the assumption log: record, expiry and re-check (WP-116).
 *
 * Plan: LONG-017 / 11-long-tasks/assumption-log.md — "One record per assumption: the statement,
 * where it came from, the step that created it, the changes that would invalidate it, and the
 * check that confirms it. An entry is re-checked when its expiry triggers, and it is deleted when
 * the task ends: an assumption that outlives its task is a fact, and facts belong in the project
 * memory store, not in a task log." LONG-004 / 11-long-tasks/stale-assumptions.md — "An assumption
 * is a sentence the agent treated as true without checking it ... unchecked assumptions that never
 * expire are how a long task goes wrong." The log "costs about 40 tokens per entry", so an entry
 * is small and typed, not prose. LONG-018 / 11-long-tasks/invariant-recheck.md is the other half of
 * the same habit: a cheap re-check at a step boundary.
 * Work package: WP-116 (Assumption log: record, expiry and re-check).
 *
 * ## The model
 *
 * One entry, `AssumptionEntry`:
 *
 *     { id, statement, evidence, recordedAtStep, expiresAtStep?, status }
 *
 *   - `id`             — the stable name of the assumption, unique within the log (`A1`). The id is
 *                        what a re-check and a later step refer to, so it never changes.
 *   - `statement`      — the sentence the task treated as true ("the field is nullable"), trimmed.
 *   - `evidence`       — where the assumption came from: a file and an optional line
 *                        (`{ kind: "file", file: "src/a.ts", line: 12 }`) or a check that confirms
 *                        it (`{ kind: "check", check: "npm run typecheck" }`).
 *   - `recordedAtStep` — the step that created the entry: the step the task recorded it at.
 *   - `expiresAtStep`  — optional: the first step at which the entry is due for re-check. Absent
 *                        means the entry has no step expiry (it can still be invalidated by a
 *                        change, see `invalidatedBy`).
 *   - `status`         — `open` | `held` | `expired` | `refuted`.
 *
 * An entry also carries three optional fields that the lifecycle fills in:
 *
 *   - `invalidatedBy`   — the files whose change would invalidate the assumption (LONG-004: "the
 *                         expiry: the set of changes that would invalidate it");
 *   - `expiredAtStep`   — the step at which the entry went `expired` (the step expiry arrived, or a
 *                         file in `invalidatedBy` changed);
 *   - `recheckedAtStep` — the step of the last re-check; `note` is that re-check's remark.
 *
 * ## The lifecycle
 *
 *     record ──▶ open ──(step reaches expiresAtStep, or a file changes)──▶ expired
 *                  │                                                        │
 *                  └──────────────(re-check)───────────────────────────────┤
 *                                                                           ▼
 *                                                                    held ──▶ (expiry again)
 *                                                                      │
 *                                                                      └─▶ refuted (terminal)
 *
 *   - `open`    — recorded and not yet re-checked. The task is relying on it.
 *   - `expired` — due for re-check: its expiry step arrived, or a file it names as an invalidator
 *                 changed. It is not reliable until it is re-checked.
 *   - `held`    — re-checked and still true. A held re-check re-arms the expiry to the same
 *                 lifetime measured from the step of the re-check, so a held entry becomes due
 *                 again rather than living forever. The lifetime is the entry's expiry minus the
 *                 step it was last armed at — the re-check step when it has been re-checked, the
 *                 step it was recorded at otherwise — so a held entry keeps expiring every N
 *                 steps rather than drifting.
 *   - `refuted` — re-checked and false. Terminal: a refuted assumption is not re-checked again, it
 *                 is replaced by a new entry with a new id.
 *
 * `expiresAtStep` is the *first step at which the entry is due*, so an assumption recorded at step
 * 1 with `expiresIn: 3` expires at step 4 and is due at step 4, 5, 6, ... — "after N steps".
 *
 * ## What is pure
 *
 * Every function here is pure and deterministic: no clock, no randomness, no I/O, and no function
 * mutates its arguments. The log is a value; a step returns a new log and leaves the one it was
 * given alone, so a checkpoint can hold the old one and the new one side by side. Reading and
 * writing a file is the caller's job: `renderAssumptions` returns the text and `parseAssumptions`
 * reads it back, which is the same split the checkpoint writer uses.
 *
 * ## The JSON form
 *
 *     {
 *       "format": "setu-assumptions",
 *       "version": 1,
 *       "entries": [
 *         { "id": "A1", "statement": "the field is nullable",
 *           "evidence": { "kind": "file", "file": "src/a.ts", "line": 12 },
 *           "recordedAtStep": 1, "expiresAtStep": 4, "status": "open" }
 *       ]
 *     }
 *
 * The JSON form is the checkpoint's `assumptions` list (LONG-015, `process/checkpoint/schema.ts`) with
 * the format and version wrapped around it. `renderAssumptions` is deterministic — the same log is
 * the same bytes — so `parseAssumptions(renderAssumptions(log))` is the same log as `log`.
 *
 * ## The errors
 *
 * Every failure is an `AssumptionError` carrying a stable `ASSUMPTION-*` code, the id it is about
 * and the fix. The codes are this module's own family, not the compiler's `E`-code catalogue: an
 * assumption log is a working artefact, not Setu source. The wording follows
 * `docs/diagnostics/style-guide.md`: what was seen, then what to do instead.
 */

/** The statuses an entry can be in, in the order the lifecycle passes through them. */
export const ASSUMPTION_STATUSES = ["open", "held", "expired", "refuted"] as const;

/** One status of an assumption entry. */
export type AssumptionStatus = (typeof ASSUMPTION_STATUSES)[number];

/** An id: letters, digits and `. _ : -`, starting with a letter or a digit. The same grammar the
 *  progress ledger gives its line ids. */
export const ASSUMPTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** The value of the JSON `format` key: what makes a JSON object an assumption log. */
export const ASSUMPTIONS_FORMAT_NAME = "setu-assumptions";

/** The version of the assumption log format, in both the JSON `version` key and the header. Bumped
 *  only for a breaking change to the shape. */
export const ASSUMPTIONS_FORMAT_VERSION = 1;

/** Where an assumption came from: a file and the line in it, or a check that confirms it.
 *
 *  `line` is `null` when the assumption is about the file as a whole. A check is a command or a
 *  named check (`npm run typecheck`), the same way a ledger line names its expected check. */
export type AssumptionEvidence =
  | {
      readonly kind: "file";
      /** The repository-relative path the assumption came from. Never empty. */
      readonly file: string;
      /** The 1-based line in `file`, or `null` for the whole file. */
      readonly line: number | null;
    }
  | {
      readonly kind: "check";
      /** The name of the check that confirms the assumption. Never empty. */
      readonly check: string;
    };

/** One entry of the assumption log: one sentence the task treated as true. */
export interface AssumptionEntry {
  /** The stable id of the entry, unique within the log, e.g. `A1`. */
  readonly id: string;
  /** The sentence the task treated as true, trimmed. Never empty. */
  readonly statement: string;
  /** Where the assumption came from: a file and line, or a check. */
  readonly evidence: AssumptionEvidence;
  /** The step that created the entry. A non-negative integer. */
  readonly recordedAtStep: number;
  /** The first step at which the entry is due for re-check; absent when it has no step expiry. */
  readonly expiresAtStep?: number;
  /** Where the entry is in its lifecycle. */
  readonly status: AssumptionStatus;
  /** The files whose change would invalidate the assumption, as repository-relative paths. Absent
   *  when nothing but the step expiry can invalidate it. */
  readonly invalidatedBy?: readonly string[];
  /** The step at which the entry went `expired`, by step expiry or by an invalidating change.
   *  Absent while the entry has never expired, and dropped again by a held re-check. */
  readonly expiredAtStep?: number;
  /** The step of the last re-check, held or refuted. Absent until the entry is re-checked. */
  readonly recheckedAtStep?: number;
  /** The remark of the last re-check, or the remark the entry was recorded with. Trimmed; absent
   *  when there is none. */
  readonly note?: string;
}

/** An assumption log: its entries, in the order they were recorded. */
export interface AssumptionLog {
  readonly entries: readonly AssumptionEntry[];
}

/** What `recordAssumption` needs to add an entry. The status is always `open` — the lifecycle
 *  starts there — and `expiresIn` is the "expire it after N steps" spelling of `expiresAtStep`. */
export interface NewAssumption {
  readonly id: string;
  readonly statement: string;
  readonly evidence: AssumptionEvidence;
  readonly recordedAtStep: number;
  /** The first step at which the entry is due, absolute. Give this or `expiresIn`, not both. */
  readonly expiresAtStep?: number;
  /** The number of steps after `recordedAtStep` at which the entry is due: `expiresIn: 3` recorded
   *  at step 1 expires at step 4. */
  readonly expiresIn?: number;
  /** The files whose change would invalidate the assumption. */
  readonly invalidatedBy?: readonly string[];
  /** A free-text remark to record with the entry. */
  readonly note?: string;
}

/** What a re-check found. `held` is the assumption still true, `refuted` is the assumption false. */
export interface RecheckOutcome {
  readonly status: "held" | "refuted";
  /** The evidence the re-check found. When absent the entry keeps the evidence it had. */
  readonly evidence?: AssumptionEvidence;
  /** A remark about the re-check. When absent the entry keeps the note it had. */
  readonly note?: string;
}

/** The check a re-check runs: given the entry, does the assumption still hold? Pure and
 *  deterministic from the caller's point of view — the same entry answers the same way. */
export type AssumptionCheck = (entry: AssumptionEntry) => boolean;

/** One thing wrong with an assumption log, as `validateAssumptions` reports it: the code, the
 *  cause, the fix and the id of the entry it is about (`null` when it is about no one entry). */
export interface AssumptionIssue {
  readonly code: string;
  readonly message: string;
  readonly fix: string;
  readonly id: string | null;
}

/** A failure to record, re-check or read an assumption entry, carrying a stable code, the id it is
 *  about and the fix. */
export class AssumptionError extends Error {
  /** The stable code: `ASSUMPTION-BAD-ID`, `ASSUMPTION-DUPLICATE-ID`, `ASSUMPTION-UNKNOWN-ID`, ... */
  readonly code: string;
  /** The id of the entry the error is about, or `null` when it is about no one entry. */
  readonly id: string | null;
  /** The fix: what to do instead. */
  readonly fix: string;

  constructor(code: string, message: string, fix: string, id: string | null = null) {
    super(id === null ? `${code}: ${message} (fix: ${fix})` : `${code}: ${id}: ${message} (fix: ${fix})`);
    this.name = "AssumptionError";
    this.code = code;
    this.id = id;
    this.fix = fix;
  }
}

/** An assumption log in the JSON form: the format, the version and the entries. */
export interface AssumptionLogJson {
  readonly format: string;
  readonly version: number;
  readonly entries: readonly AssumptionEntry[];
}

/** The fields a JSON entry may carry. Any other key is an error: the schema is closed, so a typo
 *  is caught when the log is read rather than silently dropped. */
const ENTRY_KEYS = [
  "id",
  "statement",
  "evidence",
  "recordedAtStep",
  "expiresAtStep",
  "status",
  "invalidatedBy",
  "expiredAtStep",
  "recheckedAtStep",
  "note",
] as const;

/** The keys a JSON log object may carry. */
const LOG_KEYS = ["format", "version", "entries"] as const;

/** Whether `value` is a non-negative integer. */
function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** Whether `value` is a positive integer. */
function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

/** Whether `value` is a plain object (not `null`, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Normalise a repository-relative path for comparison: backslashes become slashes, a leading
 *  `./` goes, a repeated slash collapses, a trailing slash goes. The path is reported as written;
 *  this is only what the comparison uses. */
export function normalizeAssumptionPath(path: string): string {
  let out = path.replace(/\\/g, "/");
  while (out.startsWith("./")) out = out.slice(2);
  out = out.replace(/\/{2,}/g, "/");
  if (out.length > 1 && out.endsWith("/")) out = out.slice(0, -1);
  return out;
}

/** Why `value` is not a well-formed evidence, or `null` when it is one. */
function evidenceProblem(value: unknown): string | null {
  if (!isRecord(value)) return "evidence must be an object: a file or a check";
  const kind = value["kind"];
  if (kind === "file") {
    const file = value["file"];
    if (typeof file !== "string" || file.trim() === "") return "file evidence needs a non-empty file path";
    const line = value["line"];
    if (line !== undefined && line !== null && !isPositiveInteger(line)) {
      return "file evidence line must be a positive integer or null";
    }
    const unknown = Object.keys(value).find((key) => key !== "kind" && key !== "file" && key !== "line");
    if (unknown !== undefined) return `unknown key ${unknown} on file evidence`;
    return null;
  }
  if (kind === "check") {
    const check = value["check"];
    if (typeof check !== "string" || check.trim() === "") return "check evidence needs a non-empty check name";
    const unknown = Object.keys(value).find((key) => key !== "kind" && key !== "check");
    if (unknown !== undefined) return `unknown key ${unknown} on check evidence`;
    return null;
  }
  return 'evidence kind must be "file" or "check"';
}

/** Validate an evidence and return it in its canonical form (a file evidence always carries `line`,
 *  `null` for the whole file). Throws `ASSUMPTION-BAD-EVIDENCE` when it is malformed. */
function readEvidence(value: unknown, id: string | null): AssumptionEvidence {
  const problem = evidenceProblem(value);
  if (problem !== null) {
    throw new AssumptionError("ASSUMPTION-BAD-EVIDENCE", problem, 'give { kind: "file", file, line } or { kind: "check", check }', id);
  }
  const record = value as Record<string, unknown>;
  if (record["kind"] === "file") {
    const line = record["line"];
    return { kind: "file", file: record["file"] as string, line: line === undefined || line === null ? null : (line as number) };
  }
  return { kind: "check", check: record["check"] as string };
}

/** The pieces every entry is built from. `undefined` on an optional piece means the entry has no
 *  such field — under `exactOptionalPropertyTypes` an absent field and an `undefined` one are not
 *  the same, so the builder drops it. */
interface EntryParts {
  readonly id: string;
  readonly statement: string;
  readonly evidence: AssumptionEvidence;
  readonly recordedAtStep: number;
  readonly status: AssumptionStatus;
  readonly expiresAtStep: number | undefined;
  readonly invalidatedBy: readonly string[] | undefined;
  readonly expiredAtStep: number | undefined;
  readonly recheckedAtStep: number | undefined;
  readonly note: string | undefined;
}

/** Build one entry, in the canonical field order. Every entry in every log goes through here, so
 *  the JSON key order is fixed and `renderAssumptions` is deterministic. */
function buildEntry(parts: EntryParts): AssumptionEntry {
  return {
    id: parts.id,
    statement: parts.statement,
    evidence: parts.evidence,
    recordedAtStep: parts.recordedAtStep,
    ...(parts.expiresAtStep === undefined ? {} : { expiresAtStep: parts.expiresAtStep }),
    status: parts.status,
    ...(parts.invalidatedBy === undefined ? {} : { invalidatedBy: parts.invalidatedBy }),
    ...(parts.expiredAtStep === undefined ? {} : { expiredAtStep: parts.expiredAtStep }),
    ...(parts.recheckedAtStep === undefined ? {} : { recheckedAtStep: parts.recheckedAtStep }),
    ...(parts.note === undefined ? {} : { note: parts.note }),
  };
}

/** The parts of an existing entry, so a step can rebuild it with one piece changed. */
function partsOf(entry: AssumptionEntry): EntryParts {
  return {
    id: entry.id,
    statement: entry.statement,
    evidence: entry.evidence,
    recordedAtStep: entry.recordedAtStep,
    status: entry.status,
    expiresAtStep: entry.expiresAtStep,
    invalidatedBy: entry.invalidatedBy,
    expiredAtStep: entry.expiredAtStep,
    recheckedAtStep: entry.recheckedAtStep,
    note: entry.note,
  };
}

/** An empty log: no assumptions recorded yet. */
export function emptyAssumptionLog(): AssumptionLog {
  return { entries: [] };
}

/** Whether `value` is one of the four statuses. */
export function isAssumptionStatus(value: unknown): value is AssumptionStatus {
  return typeof value === "string" && (ASSUMPTION_STATUSES as readonly string[]).includes(value);
}

/** Whether `id` is a well-formed entry id. */
export function isValidAssumptionId(id: string): boolean {
  return ASSUMPTION_ID_PATTERN.test(id);
}

/** Whether an entry in this status still has a re-check in front of it: `open` and `held` are
 *  live, `expired` is waiting for a re-check, `refuted` is closed. */
export function isLiveStatus(status: AssumptionStatus): boolean {
  return status === "open" || status === "held";
}

/** The entry with this id, or `undefined` when the log has none. */
export function findAssumption(log: AssumptionLog, id: string): AssumptionEntry | undefined {
  return log.entries.find((entry) => entry.id === id);
}

/** Record an assumption: add an entry in the `open` state and return the new log.
 *
 *  Throws `AssumptionError` when the input cannot be an entry:
 *
 *    - `ASSUMPTION-BAD-ID`         — the id is empty or has a character the grammar forbids;
 *    - `ASSUMPTION-DUPLICATE-ID`   — the log already has an entry with that id;
 *    - `ASSUMPTION-EMPTY-STATEMENT`— the statement is empty or only whitespace;
 *    - `ASSUMPTION-BAD-STEP`       — `recordedAtStep` is not a non-negative integer;
 *    - `ASSUMPTION-BAD-EXPIRY`     — `expiresAtStep` is not an integer after `recordedAtStep`,
 *                                    `expiresIn` is not a positive integer, or both were given;
 *    - `ASSUMPTION-BAD-EVIDENCE`   — the evidence is neither a file nor a check;
 *    - `ASSUMPTION-BAD-INVALIDATOR`— an entry of `invalidatedBy` is empty.
 *
 *  The statement and the note are trimmed; the invalidator paths are normalised and de-duplicated
 *  in the order given. The log passed in is not modified. */
export function recordAssumption(log: AssumptionLog, input: NewAssumption): AssumptionLog {
  const id = input.id;
  if (!isValidAssumptionId(id)) {
    throw new AssumptionError(
      "ASSUMPTION-BAD-ID",
      `"${id}" is not a valid entry id`,
      "use letters, digits and . _ : - starting with a letter or a digit, e.g. A1",
      null,
    );
  }
  if (findAssumption(log, id) !== undefined) {
    throw new AssumptionError("ASSUMPTION-DUPLICATE-ID", "the log already has an entry with this id", "choose an id the log does not have yet", id);
  }
  const statement = input.statement.trim();
  if (statement === "") {
    throw new AssumptionError("ASSUMPTION-EMPTY-STATEMENT", "the statement is empty", "write the sentence the task treats as true", id);
  }
  if (!isNonNegativeInteger(input.recordedAtStep)) {
    throw new AssumptionError("ASSUMPTION-BAD-STEP", "recordedAtStep must be a non-negative integer", "pass the step the assumption was recorded at", id);
  }
  const recordedAtStep = input.recordedAtStep;
  if (input.expiresAtStep !== undefined && input.expiresIn !== undefined) {
    throw new AssumptionError("ASSUMPTION-BAD-EXPIRY", "both expiresAtStep and expiresIn were given", "give one of them: the absolute step or the number of steps", id);
  }
  let expiresAtStep: number | undefined;
  if (input.expiresIn !== undefined) {
    if (!isPositiveInteger(input.expiresIn)) {
      throw new AssumptionError("ASSUMPTION-BAD-EXPIRY", "expiresIn must be a positive integer", "give the number of steps after which the entry is due, e.g. expiresIn: 3", id);
    }
    expiresAtStep = recordedAtStep + input.expiresIn;
  } else if (input.expiresAtStep !== undefined) {
    if (!Number.isInteger(input.expiresAtStep) || input.expiresAtStep <= recordedAtStep) {
      throw new AssumptionError(
        "ASSUMPTION-BAD-EXPIRY",
        "expiresAtStep must be an integer after recordedAtStep",
        "give an expiry step later than the step the entry is recorded at",
        id,
      );
    }
    expiresAtStep = input.expiresAtStep;
  }
  const evidence = readEvidence(input.evidence, id);
  let invalidatedBy: readonly string[] | undefined;
  if (input.invalidatedBy !== undefined) {
    const seen = new Set<string>();
    const paths: string[] = [];
    for (const raw of input.invalidatedBy) {
      if (typeof raw !== "string" || raw.trim() === "") {
        throw new AssumptionError("ASSUMPTION-BAD-INVALIDATOR", "invalidatedBy has an empty path", "name a repository-relative file path, e.g. src/a.ts", id);
      }
      const path = normalizeAssumptionPath(raw.trim());
      if (seen.has(path)) continue;
      seen.add(path);
      paths.push(path);
    }
    invalidatedBy = paths;
  }
  const note = input.note === undefined ? undefined : input.note.trim();
  const entry = buildEntry({
    id,
    statement,
    evidence,
    recordedAtStep,
    status: "open",
    expiresAtStep,
    invalidatedBy,
    expiredAtStep: undefined,
    recheckedAtStep: undefined,
    note: note === undefined || note === "" ? undefined : note,
  });
  return { entries: [...log.entries, entry] };
}

/** Whether the entry's step expiry has arrived at `step`. */
function expiryReached(entry: AssumptionEntry, step: number): boolean {
  return entry.expiresAtStep !== undefined && step >= entry.expiresAtStep;
}

/** Whether the entry is due for re-check at `step`: it is `expired` (by step or by an invalidating
 *  change) and has not been re-checked since, or it is live (`open`/`held`) and its expiry step has
 *  arrived. A `refuted` entry is never due. */
export function isAssumptionDue(entry: AssumptionEntry, step: number): boolean {
  if (entry.status === "refuted") return false;
  if (entry.status === "expired") return true;
  return expiryReached(entry, step);
}

/** The entries due for re-check at `step`, in the order they were recorded. Pure: it reads the log
 *  and does not move any status, so a caller can ask "what is due" before deciding to expire. */
export function assumptionsDue(log: AssumptionLog, step: number): readonly AssumptionEntry[] {
  return log.entries.filter((entry) => isAssumptionDue(entry, step));
}

/** Move every live entry whose expiry step has arrived at `step` to `expired`, recording
 *  `expiredAtStep`. An entry that is already `expired` keeps the step it expired at, so the call
 *  is idempotent. Returns the new log. */
export function expireAssumptions(log: AssumptionLog, step: number): AssumptionLog {
  return {
    entries: log.entries.map((entry) => {
      if (!isLiveStatus(entry.status)) return entry;
      if (!expiryReached(entry, step)) return entry;
      return buildEntry({ ...partsOf(entry), status: "expired", expiredAtStep: step });
    }),
  };
}

/** Mark every live entry that names one of `changedPaths` in its `invalidatedBy` as `expired` at
 *  `step` — LONG-004: "When a file in the expiry set changes, the entry is marked stale and the
 *  agent must re-check it before relying on it again." Paths are compared normalised. Entries that
 *  are already expired or refuted are left alone. Returns the new log. */
export function invalidateAssumptions(log: AssumptionLog, changedPaths: readonly string[], step: number): AssumptionLog {
  const changed = new Set(changedPaths.map((path) => normalizeAssumptionPath(path)));
  if (changed.size === 0) return log;
  return {
    entries: log.entries.map((entry) => {
      if (!isLiveStatus(entry.status)) return entry;
      const invalidators = entry.invalidatedBy;
      if (invalidators === undefined) return entry;
      if (!invalidators.some((path) => changed.has(normalizeAssumptionPath(path)))) return entry;
      return buildEntry({ ...partsOf(entry), status: "expired", expiredAtStep: step });
    }),
  };
}

/** The replacement of entry `index` in the log, as a new log. */
function replaceEntry(log: AssumptionLog, index: number, entry: AssumptionEntry): AssumptionLog {
  const entries = log.entries.slice();
  entries[index] = entry;
  return { entries };
}

/** Re-check one assumption with a known outcome and return the new log.
 *
 *  A `held` re-check re-arms the expiry: the entry keeps its lifetime — `expiresAtStep` minus the
 *  step it was last armed at, which is `recheckedAtStep` when it has been re-checked and
 *  `recordedAtStep` otherwise — measured from the step of the re-check. An entry recorded at step 1
 *  with an expiry at step 4 is due at 4; re-checked held at step 4 it is next due at step 7, and
 *  re-checked held again at step 7 it is next due at step 10: the entry expires every three steps
 *  rather than drifting. An entry recorded without an expiry keeps none. `expiredAtStep` is
 *  dropped, because the entry is no longer expired.
 *
 *  A `refuted` re-check is terminal: the entry keeps its other fields and is never due again. A
 *  second re-check of a refuted entry throws `ASSUMPTION-REFUTED`.
 *
 *  Throws `ASSUMPTION-UNKNOWN-ID`, `ASSUMPTION-REFUTED`, `ASSUMPTION-BAD-STEP` (the step is before
 *  the step the entry was recorded at, or not a non-negative integer), `ASSUMPTION-BAD-OUTCOME`
 *  (the outcome is neither `held` nor `refuted`) or `ASSUMPTION-BAD-EVIDENCE`. The log passed in is
 *  not modified. */
export function recheckAssumption(log: AssumptionLog, id: string, step: number, outcome: RecheckOutcome): AssumptionLog {
  const index = log.entries.findIndex((entry) => entry.id === id);
  const entry = index === -1 ? undefined : log.entries[index];
  if (index === -1 || entry === undefined) {
    throw new AssumptionError("ASSUMPTION-UNKNOWN-ID", "the log has no entry with this id", "record the assumption first, or re-check an id the log has", id);
  }
  if (entry.status === "refuted") {
    throw new AssumptionError("ASSUMPTION-REFUTED", "the entry was refuted and is closed", "record a new assumption with a new id instead of re-checking a refuted one", id);
  }
  if (!isNonNegativeInteger(step) || step < entry.recordedAtStep) {
    throw new AssumptionError("ASSUMPTION-BAD-STEP", "the re-check step must be an integer at or after recordedAtStep", "pass the step the re-check ran at", id);
  }
  const status = outcome.status;
  if (status !== "held" && status !== "refuted") {
    throw new AssumptionError("ASSUMPTION-BAD-OUTCOME", `"${String(status)}" is not a re-check outcome`, 'answer "held" or "refuted"', id);
  }
  const evidence = outcome.evidence === undefined ? entry.evidence : readEvidence(outcome.evidence, id);
  const trimmedNote = outcome.note === undefined ? entry.note : outcome.note.trim();
  const note = trimmedNote === undefined || trimmedNote === "" ? undefined : trimmedNote;
  const parts = partsOf(entry);
  if (status === "refuted") {
    const refuted = buildEntry({ ...parts, evidence, note, status: "refuted", recheckedAtStep: step });
    return replaceEntry(log, index, refuted);
  }
  const armedAt = entry.recheckedAtStep ?? entry.recordedAtStep;
  const lifetime = entry.expiresAtStep === undefined ? undefined : Math.max(1, entry.expiresAtStep - armedAt);
  const held = buildEntry({
    ...parts,
    evidence,
    note,
    status: "held",
    expiresAtStep: lifetime === undefined ? undefined : step + lifetime,
    expiredAtStep: undefined,
    recheckedAtStep: step,
  });
  return replaceEntry(log, index, held);
}

/** Re-check one assumption by running its check: `true` holds it, `false` refutes it. The entry's
 *  evidence is left as it is. A check that throws propagates and leaves the log as it was. */
export function runRecheck(log: AssumptionLog, id: string, step: number, check: AssumptionCheck): AssumptionLog {
  const entry = findAssumption(log, id);
  if (entry === undefined) {
    throw new AssumptionError("ASSUMPTION-UNKNOWN-ID", "the log has no entry with this id", "record the assumption first, or re-check an id the log has", id);
  }
  const held = check(entry);
  return recheckAssumption(log, id, step, { status: held ? "held" : "refuted" });
}

/** Re-check every entry due at `step`, in the order they were recorded, by running `check` for
 *  each. Entries that are not due are left alone. This is the call a step boundary makes: ask what
 *  is due, run the check, take the new log. Returns the new log. */
export function recheckDue(log: AssumptionLog, step: number, check: AssumptionCheck): AssumptionLog {
  let out = log;
  for (const entry of assumptionsDue(log, step)) {
    out = runRecheck(out, entry.id, step, check);
  }
  return out;
}

/** Whether the task may rely on the assumption at `step`: the entry exists, is live (`open` or
 *  `held`), and is not due. An `expired` or `refuted` entry, or a live entry whose expiry step has
 *  arrived, cannot be relied on until it is re-checked. */
export function canRelyOn(log: AssumptionLog, id: string, step: number): boolean {
  const entry = findAssumption(log, id);
  if (entry === undefined) return false;
  if (!isLiveStatus(entry.status)) return false;
  return !isAssumptionDue(entry, step);
}

/** The entries that outlive the task: the ones a re-check held. LONG-017: "it is deleted when the
 *  task ends: an assumption that outlives its task is a fact, and facts belong in the project
 *  memory store, not in a task log." The caller hands these on and drops the log. */
export function assumptionsOutlivingTask(log: AssumptionLog): readonly AssumptionEntry[] {
  return log.entries.filter((entry) => entry.status === "held");
}

/** Every thing wrong with an assumption log, as `validateAssumptions` reports it. An empty list
 *  means the log is well formed. It does not judge whether an assumption is true — that is what a
 *  re-check is for. */
export function validateAssumptions(log: AssumptionLog): readonly AssumptionIssue[] {
  const issues: AssumptionIssue[] = [];
  const seen = new Set<string>();
  for (const entry of log.entries) {
    const id = entry.id;
    const issue = (code: string, message: string, fix: string): void => {
      issues.push({ code, message, fix, id });
    };
    if (!isValidAssumptionId(id)) {
      issue("ASSUMPTION-BAD-ID", `"${id}" is not a valid entry id`, "use letters, digits and . _ : - starting with a letter or a digit");
    }
    if (seen.has(id)) {
      issue("ASSUMPTION-DUPLICATE-ID", "another entry already has this id", "give every entry its own id");
    }
    seen.add(id);
    if (entry.statement.trim() === "") {
      issue("ASSUMPTION-EMPTY-STATEMENT", "the statement is empty", "write the sentence the task treats as true");
    }
    if (!isNonNegativeInteger(entry.recordedAtStep)) {
      issue("ASSUMPTION-BAD-STEP", "recordedAtStep is not a non-negative integer", "record the step the assumption was recorded at");
    }
    if (entry.expiresAtStep !== undefined) {
      if (!Number.isInteger(entry.expiresAtStep) || entry.expiresAtStep <= entry.recordedAtStep) {
        issue("ASSUMPTION-BAD-EXPIRY", "expiresAtStep is not an integer after recordedAtStep", "give an expiry step later than the step the entry is recorded at");
      }
    }
    const evidenceIssue = evidenceProblem(entry.evidence);
    if (evidenceIssue !== null) {
      issue("ASSUMPTION-BAD-EVIDENCE", evidenceIssue, 'give { kind: "file", file, line } or { kind: "check", check }');
    }
    if (!isAssumptionStatus(entry.status)) {
      issue("ASSUMPTION-BAD-STATUS", `"${String(entry.status)}" is not one of ${ASSUMPTION_STATUSES.join(", ")}`, "set the status to open, held, expired or refuted");
    }
    if (entry.invalidatedBy !== undefined) {
      if (entry.invalidatedBy.length === 0) {
        issue("ASSUMPTION-BAD-INVALIDATOR", "invalidatedBy is empty", "name the files that would invalidate the assumption, or leave the field out");
      }
      for (const path of entry.invalidatedBy) {
        if (path.trim() === "") {
          issue("ASSUMPTION-BAD-INVALIDATOR", "invalidatedBy has an empty path", "name a repository-relative file path, e.g. src/a.ts");
        }
      }
    }
    if (entry.status === "expired" && entry.expiresAtStep === undefined && entry.expiredAtStep === undefined && entry.invalidatedBy === undefined) {
      issue("ASSUMPTION-EXPIRED-NO-REASON", "the entry is expired but nothing can expire it", "give it an expiry step or a set of invalidating files, or re-check it");
    }
    if (entry.status === "held" && entry.recheckedAtStep === undefined) {
      issue("ASSUMPTION-HELD-NO-RECHECK", "the entry is held but no re-check is recorded", "record the step the re-check ran at");
    }
    if (entry.status === "refuted" && entry.recheckedAtStep === undefined) {
      issue("ASSUMPTION-REFUTED-NO-RECHECK", "the entry is refuted but no re-check is recorded", "record the step the re-check ran at");
    }
    if (entry.recheckedAtStep !== undefined && entry.recheckedAtStep < entry.recordedAtStep) {
      issue("ASSUMPTION-BAD-STEP", "recheckedAtStep is before recordedAtStep", "record the step the re-check ran at");
    }
    if (entry.expiredAtStep !== undefined && entry.expiredAtStep < entry.recordedAtStep) {
      issue("ASSUMPTION-BAD-STEP", "expiredAtStep is before recordedAtStep", "record the step the entry expired at");
    }
  }
  return issues;
}

/** The log in the JSON form: the format, the version and the entries, every entry built in the
 *  canonical field order. Pure; the log is not modified. */
export function assumptionsToJson(log: AssumptionLog): AssumptionLogJson {
  return {
    format: ASSUMPTIONS_FORMAT_NAME,
    version: ASSUMPTIONS_FORMAT_VERSION,
    entries: log.entries.map((entry) => buildEntry(partsOf(entry))),
  };
}

/** Read one JSON entry, or throw `ASSUMPTION-BAD-JSON` naming the path that is wrong. */
function readEntry(value: unknown, path: string): AssumptionEntry {
  if (!isRecord(value)) {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `${path} must be an object`, "write one entry object per assumption");
  }
  const unknown = Object.keys(value).find((key) => !(ENTRY_KEYS as readonly string[]).includes(key));
  if (unknown !== undefined) {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `${path} has the unknown key "${unknown}"`, `use only ${ENTRY_KEYS.join(", ")}`);
  }
  const id = value["id"];
  if (typeof id !== "string") {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `${path}.id must be a string`, "give the entry its id, e.g. A1");
  }
  const statement = value["statement"];
  if (typeof statement !== "string") {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `${path}.statement must be a string`, "write the sentence the task treats as true", id);
  }
  const evidenceValue = value["evidence"];
  const evidenceIssue = evidenceProblem(evidenceValue);
  if (evidenceIssue !== null) {
    throw new AssumptionError(
      "ASSUMPTION-BAD-JSON",
      `${path}.evidence: ${evidenceIssue}`,
      'write { kind: "file", file, line } or { kind: "check", check }',
      id,
    );
  }
  const evidence = readEvidence(evidenceValue, id);
  const recordedAtStep = value["recordedAtStep"];
  if (!isNonNegativeInteger(recordedAtStep)) {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `${path}.recordedAtStep must be a non-negative integer`, "write the step the assumption was recorded at", id);
  }
  const status = value["status"];
  if (!isAssumptionStatus(status)) {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `${path}.status must be one of ${ASSUMPTION_STATUSES.join(", ")}`, "set the status to open, held, expired or refuted", id);
  }
  const readStep = (key: string): number | undefined => {
    const step = value[key];
    if (step === undefined) return undefined;
    if (!isNonNegativeInteger(step)) {
      throw new AssumptionError("ASSUMPTION-BAD-JSON", `${path}.${key} must be a non-negative integer`, `write ${key} as the step it happened at, or leave it out`, id);
    }
    return step;
  };
  const expiresAtStep = readStep("expiresAtStep");
  const expiredAtStep = readStep("expiredAtStep");
  const recheckedAtStep = readStep("recheckedAtStep");
  let invalidatedBy: readonly string[] | undefined;
  const invalidators = value["invalidatedBy"];
  if (invalidators !== undefined) {
    if (!Array.isArray(invalidators) || invalidators.some((path) => typeof path !== "string")) {
      throw new AssumptionError("ASSUMPTION-BAD-JSON", `${path}.invalidatedBy must be an array of file paths`, "write the paths as strings, e.g. [\"src/a.ts\"]", id);
    }
    invalidatedBy = (invalidators as readonly string[]).map((one) => normalizeAssumptionPath(one));
  }
  const note = value["note"];
  if (note !== undefined && typeof note !== "string") {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `${path}.note must be a string`, "write the remark as a string, or leave it out", id);
  }
  return buildEntry({
    id,
    statement,
    evidence,
    recordedAtStep,
    status,
    expiresAtStep,
    invalidatedBy,
    expiredAtStep,
    recheckedAtStep,
    note,
  });
}

/** Read a log from its JSON value. Throws `AssumptionError` with `ASSUMPTION-BAD-JSON` for a value
 *  that is not an assumption log (wrong format or version, a missing or unknown key, a field of the
 *  wrong type) and with the `validateAssumptions` code for a log that reads but does not validate. */
export function assumptionsFromJson(value: unknown): AssumptionLog {
  if (!isRecord(value)) {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", "an assumption log must be a JSON object", `write { format: "${ASSUMPTIONS_FORMAT_NAME}", version: ${ASSUMPTIONS_FORMAT_VERSION}, entries: [...] }`);
  }
  const unknown = Object.keys(value).find((key) => !(LOG_KEYS as readonly string[]).includes(key));
  if (unknown !== undefined) {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `the log has the unknown key "${unknown}"`, `use only ${LOG_KEYS.join(", ")}`);
  }
  if (value["format"] !== ASSUMPTIONS_FORMAT_NAME) {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `format must be "${ASSUMPTIONS_FORMAT_NAME}"`, `set format to "${ASSUMPTIONS_FORMAT_NAME}"`);
  }
  if (value["version"] !== ASSUMPTIONS_FORMAT_VERSION) {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `version must be ${ASSUMPTIONS_FORMAT_VERSION}`, `set version to ${ASSUMPTIONS_FORMAT_VERSION}`);
  }
  const entries = value["entries"];
  if (!Array.isArray(entries)) {
    throw new AssumptionError("ASSUMPTION-BAD-JSON", "entries must be an array", "write one entry object per assumption");
  }
  const log: AssumptionLog = { entries: entries.map((entry, index) => readEntry(entry, `entries[${index}]`)) };
  const first = validateAssumptions(log)[0];
  if (first !== undefined) {
    throw new AssumptionError(first.code, first.message, first.fix, first.id);
  }
  return log;
}

/** Render the log as the text of an assumption log: the JSON form, two-space indented, one trailing
 *  newline. Deterministic — the same log is the same bytes. */
export function renderAssumptions(log: AssumptionLog): string {
  return `${JSON.stringify(assumptionsToJson(log), null, 2)}\n`;
}

/** Read the text of an assumption log. Throws `AssumptionError` with `ASSUMPTION-BAD-JSON` when the
 *  text is not JSON, and with the `assumptionsFromJson` code when it is JSON but not a log. */
export function parseAssumptions(text: string): AssumptionLog {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new AssumptionError("ASSUMPTION-BAD-JSON", `the text is not JSON: ${detail}`, "write the log with renderAssumptions");
  }
  return assumptionsFromJson(value);
}
