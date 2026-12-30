/** Setu compiler — constraint pins: record, enforcement link and change check (WP-117).
 *
 * Plan: LONG-007 / 11-long-tasks/forgotten-constraints.md — "A constraint stated at the start of a
 * task ('do not change the public API', 'keep the function pure', 'this file is generated') is the
 * easiest thing to lose by step 30. A constraint pin is a one-line record attached to the task: the
 * text, the scope it applies to, and the check that enforces it. Where a check exists, the pin names
 * it: the API freeze is a diff against the exported signature list, purity is the effect checker, a
 * generated file is a header marker. Where no check exists, the pin is a review item for the
 * reviewer agent." And: "A constraint without a check is a request, not a constraint. The plan
 * treats the two differently: the first is enforced by CI, the second is a line in the review
 * checklist." LONG-018 / 11-long-tasks/invariant-recheck.md is the cheap re-check at a step boundary
 * this feeds; LONG-008 / 11-long-tasks/scope-creep.md is the other gate on the same diff.
 * Work package: WP-117 (Constraint pin: record and enforcement link).
 *
 * ## The model
 *
 * One pin, `ConstraintPin`:
 *
 *     { id, statement, rule, enforcement?, status, scope?, note?, violation?, waivedReason? }
 *
 *   - `id`            — the stable name of the constraint, unique within the pin log (`C1`). It is
 *                       what a lookup, a status change and a finding refer to, so it never changes.
 *   - `statement`     — the constraint as the task stated it ("do not change the public API"),
 *                       trimmed. This is the one line the task carries and the reviewer reads.
 *   - `rule`          — the rule the constraint encodes, named rather than described: the id of the
 *                       invariant, the export list, the policy line ("public-api-frozen",
 *                       "exported-signatures"). Two pins that encode the same rule carry the same
 *                       string, so the rule is what a lookup can group on.
 *   - `enforcement`   — where the constraint is enforced: a `check` (a named check or command,
 *                       `npm run typecheck`), a `gate` (a gate in `process/gates/`, `compile-gate`) or a
 *                       `test` (a test file, optionally one test in it). Absent when no check exists:
 *                       the pin is then a review item, and `unenforcedPins` reports it.
 *   - `status`        — `pinned` | `violated` | `waived`.
 *   - `scope`         — the repository-relative paths the constraint applies to, as exact paths,
 *                       directory prefixes or globs (`src/api/**`). Absent means the constraint
 *                       applies to the whole task, so every change is checked against it.
 *   - `note`          — a free-text remark.
 *   - `violation`     — what showed the constraint broken; present while the status is `violated`.
 *   - `waivedReason`  — why the constraint was set aside; present while the status is `waived`.
 *
 * ## The lifecycle
 *
 *     record ──▶ pinned ──(the change breaks it)──▶ violated ──(repin)──▶ pinned
 *                  │                                  │
 *                  └──────────────(waive)────────────┴──▶ waived ──(repin)──▶ pinned
 *
 *   - `pinned`   — recorded, and its enforcement (when it has one) names the check that keeps it.
 *   - `violated` — the change showed the constraint broken. A violated pin is always reported, and
 *                  it carries the `violation` text that showed it, so the next step knows what to
 *                  fix.
 *   - `waived`   — deliberately set aside, with a `waivedReason`. A waived pin is not checked
 *                  against a change and is reported apart from the findings, so the reviewer still
 *                  sees that the constraint was set aside and why.
 *
 * ## The enforcement link
 *
 * `whatEnforces(log, id)` is the lookup that answers "what enforces this constraint?": the pin's
 * statement, its rule, the enforcement (or `null`), a printable label, and whether the pin is a
 * review item because nothing enforces it. `enforcementIndex(log)` is the same link read backwards
 * — "which constraints does this check enforce?" — and `unenforcedPins(log)` is the list the
 * reviewer agent's checklist is built from.
 *
 * ## Checking a change
 *
 * `checkChangeAgainstPins(log, change)` takes the change as the caller observed it — the paths it
 * touched, the files that exist after it, and what its checks reported — and returns one finding
 * per pin that is not enforced cleanly:
 *
 *   - `CONSTRAINT-UNENFORCED`            — the pin names no enforcement: a request, not a constraint;
 *   - `CONSTRAINT-ENFORCEMENT-MISSING`   — the check, gate or test file the pin names is gone;
 *   - `CONSTRAINT-ENFORCEMENT-FAILED`    — the enforcement ran and failed;
 *   - `CONSTRAINT-ENFORCEMENT-NOT-RUN`   — the change reported nothing for the enforcement, so the
 *                                          constraint is unverified for this change;
 *   - `CONSTRAINT-VIOLATED`              — the pin is already marked violated.
 *
 * A pin out of scope for the change (its `scope` matches none of the changed paths) is skipped: a
 * constraint on `src/api/**` says nothing about a change to `docs/`. A waived pin is listed in the
 * report's `waived` ids and produces no finding.
 *
 * ## What is pure
 *
 * Every function here is pure and deterministic: no clock, no randomness, no I/O, and no function
 * mutates its arguments. The change is a value the caller builds from whatever ran the checks; the
 * module never runs a check itself. Reading and writing a file is the caller's job:
 * `renderPins` returns the text and `parsePins` reads it back, the same split the assumption log
 * and the checkpoint writer use.
 *
 * ## The JSON form
 *
 *     {
 *       "format": "setu-constraint-pins",
 *       "version": 1,
 *       "pins": [
 *         { "id": "C1", "statement": "do not change the public API",
 *           "rule": "public-api-frozen",
 *           "enforcement": { "kind": "check", "check": "npm run typecheck" },
 *           "status": "pinned", "scope": ["src/api/**"] }
 *       ]
 *     }
 *
 * `renderPins` is deterministic — the same pin log is the same bytes — so
 * `parsePins(renderPins(log))` is the same log as `log`.
 *
 * ## The errors
 *
 * Every failure is a `ConstraintError` carrying a stable `CONSTRAINT-*` code, the id it is about and
 * the fix. The codes are this module's own family, not the compiler's `E`-code catalogue: a pin log
 * is a working artefact, not Setu source. The wording follows `docs/diagnostics/style-guide.md`:
 * what was seen, then what to do instead.
 */

/** The statuses a pin can be in, in the order the lifecycle passes through them. */
export const CONSTRAINT_STATUSES = ["pinned", "violated", "waived"] as const;

/** One status of a constraint pin. */
export type ConstraintStatus = (typeof CONSTRAINT_STATUSES)[number];

/** An id: letters, digits and `. _ : -`, starting with a letter or a digit. The same grammar the
 *  assumption log and the progress ledger give their ids. */
export const CONSTRAINT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/** The value of the JSON `format` key: what makes a JSON object a constraint pin log. */
export const CONSTRAINT_PINS_FORMAT_NAME = "setu-constraint-pins";

/** The version of the pin log format, in both the JSON `version` key and the header. Bumped only
 *  for a breaking change to the shape. */
export const CONSTRAINT_PINS_FORMAT_VERSION = 1;

/** What an enforcement observation can report: the check passed, failed, or no longer exists. */
export const OBSERVATION_OUTCOMES = ["pass", "fail", "missing"] as const;

/** One outcome of an enforcement observation. */
export type ObservationOutcome = (typeof OBSERVATION_OUTCOMES)[number];

/** Where a constraint is enforced: a named check, a gate, or a test file.
 *
 *  `check` is a named check or command (`npm run typecheck`), the same way an assumption's check
 *  evidence names it. `gate` is a gate of `process/gates/` (`compile-gate`). `test` is a test file and,
 *  optionally, one test in it (`name` is `null` for the whole file) — the file is what the pin
 *  links to, so a deleted test file is a missing enforcement. */
export type ConstraintEnforcement =
  | {
      readonly kind: "check";
      /** The name of the check that enforces the constraint. Never empty. */
      readonly check: string;
    }
  | {
      readonly kind: "gate";
      /** The name of the gate that enforces the constraint. Never empty. */
      readonly gate: string;
    }
  | {
      readonly kind: "test";
      /** The repository-relative path of the test file. Never empty. */
      readonly file: string;
      /** The name of the test in `file`, or `null` for the whole file. */
      readonly name: string | null;
    };

/** One constraint pin: one constraint of the task and the enforcement that keeps it. */
export interface ConstraintPin {
  /** The stable id of the pin, unique within the log, e.g. `C1`. */
  readonly id: string;
  /** The constraint as the task stated it, trimmed. Never empty. */
  readonly statement: string;
  /** The rule the constraint encodes, named rather than described, e.g. `public-api-frozen`. */
  readonly rule: string;
  /** Where the constraint is enforced; absent when no check exists and the pin is a review item. */
  readonly enforcement?: ConstraintEnforcement;
  /** Where the pin is in its lifecycle. */
  readonly status: ConstraintStatus;
  /** The repository-relative paths the constraint applies to: exact paths, directory prefixes or
   *  globs. Absent when the constraint applies to the whole task. */
  readonly scope?: readonly string[];
  /** A free-text remark. Trimmed; absent when there is none. */
  readonly note?: string;
  /** What showed the constraint broken. Present while the status is `violated`. */
  readonly violation?: string;
  /** Why the constraint was set aside. Present while the status is `waived`. */
  readonly waivedReason?: string;
}

/** A constraint pin log: its pins, in the order they were recorded. */
export interface ConstraintPinLog {
  readonly pins: readonly ConstraintPin[];
}

/** What `recordPin` needs to add a pin. The status is always `pinned` — the lifecycle starts
 *  there — and is moved by `markPinViolated`, `waivePin` and `repinPin`. */
export interface NewConstraintPin {
  readonly id: string;
  readonly statement: string;
  readonly rule: string;
  /** The enforcement that keeps the constraint; leave it out when no check exists yet. */
  readonly enforcement?: ConstraintEnforcement;
  /** The paths the constraint applies to. Leave it out for a constraint on the whole task. */
  readonly scope?: readonly string[];
  /** A free-text remark to record with the pin. */
  readonly note?: string;
}

/** The answer to "what enforces this constraint?": the pin's text, its rule and the enforcement the
 *  lookup found, or `enforced: false` and a `null` enforcement when the pin is a review item. */
export interface EnforcementLink {
  /** The id of the pin the link is about. */
  readonly constraintId: string;
  /** The constraint as the task stated it. */
  readonly statement: string;
  /** The rule the constraint encodes. */
  readonly rule: string;
  /** The pin's status. */
  readonly status: ConstraintStatus;
  /** Whether anything enforces the constraint: `true` when the pin names an enforcement. */
  readonly enforced: boolean;
  /** The enforcement the pin names, or `null` when it names none. */
  readonly enforcement: ConstraintEnforcement | null;
  /** A printable label for the enforcement (`check npm run typecheck`), or `none`. */
  readonly label: string;
  /** Whether the pin is a review item: it names no enforcement, so the reviewer agent checks it by
   *  hand. LONG-007: "the second is a line in the review checklist". */
  readonly reviewItem: boolean;
}

/** What a change's checks reported about one enforcement, as the caller observed it. */
export interface EnforcementObservation {
  /** The name of what ran: a check name, a gate name, a test file, or `file > test name`. */
  readonly name: string;
  /** What it reported: it passed, it failed, or it no longer exists. */
  readonly outcome: ObservationOutcome;
  /** A remark about the outcome, e.g. the failing assertion. Absent when there is none. */
  readonly detail?: string;
}

/** The change a pin is checked against: the paths it touched, the files that exist after it, and
 *  what its checks reported. A value the caller builds; nothing here runs a check. */
export interface ChangeSet {
  /** The repository-relative paths the change touched. Compared with the pin's `scope`. */
  readonly changedPaths: readonly string[];
  /** The repository-relative paths that exist after the change. When given, a test enforcement
   *  whose file is not among them is reported as missing. Leave it out when the caller cannot say. */
  readonly presentPaths?: readonly string[];
  /** What the change's checks reported, one observation per check, gate or test that ran. */
  readonly observations: readonly EnforcementObservation[];
}

/** The codes `checkChangeAgainstPins` reports a pin under. */
export const PIN_FINDING_CODES = [
  "CONSTRAINT-UNENFORCED",
  "CONSTRAINT-ENFORCEMENT-MISSING",
  "CONSTRAINT-ENFORCEMENT-FAILED",
  "CONSTRAINT-ENFORCEMENT-NOT-RUN",
  "CONSTRAINT-VIOLATED",
] as const;

/** One finding code. */
export type PinFindingCode = (typeof PIN_FINDING_CODES)[number];

/** One thing a change found wrong with a pin: the code, the pin it is about, the enforcement that
 *  did not hold it, what was seen and what to do instead. */
export interface PinFinding {
  readonly code: PinFindingCode;
  /** The id of the pin the finding is about. */
  readonly constraintId: string;
  /** The enforcement the pin names, or `null` when it names none. */
  readonly enforcement: ConstraintEnforcement | null;
  /** What was seen. */
  readonly message: string;
  /** What to do instead. */
  readonly fix: string;
}

/** What `checkChangeAgainstPins` found: the findings in pin order, and the pins sorted into the
 *  buckets a caller reads first. `ok` is true when no pin produced a finding. */
export interface PinCheckReport {
  /** One finding per pin that is not enforced cleanly, in the order the pins were recorded. */
  readonly findings: readonly PinFinding[];
  /** The ids of the pins the change was checked against: in scope and not waived. */
  readonly checked: readonly string[];
  /** The ids of the checked pins that name no enforcement. */
  readonly unenforced: readonly string[];
  /** The ids of the checked pins whose enforcement is missing, failed, did not run, or whose pin is
   *  marked violated. */
  readonly failed: readonly string[];
  /** The ids of the checked pins whose enforcement passed. */
  readonly passed: readonly string[];
  /** The ids of the waived pins, in pin order. They are not checked and produce no finding. */
  readonly waived: readonly string[];
  /** Whether the change satisfies every pin it was checked against: `findings` is empty. */
  readonly ok: boolean;
}

/** One thing wrong with a pin log, as `validatePins` reports it: the code, the cause, the fix and
 *  the id of the pin it is about (`null` when it is about no one pin). */
export interface PinIssue {
  readonly code: string;
  readonly message: string;
  readonly fix: string;
  readonly id: string | null;
}

/** A failure to record, look up or read a constraint pin, carrying a stable code, the id it is
 *  about and the fix. */
export class ConstraintError extends Error {
  /** The stable code: `CONSTRAINT-BAD-ID`, `CONSTRAINT-DUPLICATE-ID`, `CONSTRAINT-UNKNOWN-ID`, ... */
  readonly code: string;
  /** The id of the pin the error is about, or `null` when it is about no one pin. */
  readonly id: string | null;
  /** The fix: what to do instead. */
  readonly fix: string;

  constructor(code: string, message: string, fix: string, id: string | null = null) {
    super(id === null ? `${code}: ${message} (fix: ${fix})` : `${code}: ${id}: ${message} (fix: ${fix})`);
    this.name = "ConstraintError";
    this.code = code;
    this.id = id;
    this.fix = fix;
  }
}

/** A pin log in the JSON form: the format, the version and the pins. */
export interface ConstraintPinLogJson {
  readonly format: string;
  readonly version: number;
  readonly pins: readonly ConstraintPin[];
}

/** The fields a JSON pin may carry. Any other key is an error: the schema is closed, so a typo is
 *  caught when the log is read rather than silently dropped. */
const PIN_KEYS = ["id", "statement", "rule", "enforcement", "status", "scope", "note", "violation", "waivedReason"] as const;

/** The keys a JSON pin log object may carry. */
const LOG_KEYS = ["format", "version", "pins"] as const;

/** Whether `value` is a plain object (not `null`, not an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Normalise a repository-relative path for comparison: backslashes become slashes, a leading `./`
 *  goes, a repeated slash collapses, a trailing slash goes. The path is reported as written; this
 *  is only what the comparison uses. */
export function normalizePinPath(path: string): string {
  let out = path.replace(/\\/g, "/");
  while (out.startsWith("./")) out = out.slice(2);
  out = out.replace(/\/{2,}/g, "/");
  if (out.length > 1 && out.endsWith("/")) out = out.slice(0, -1);
  return out;
}

/** Whether a scope entry carries a glob character. */
function hasGlob(entry: string): boolean {
  return entry.includes("*") || entry.includes("?");
}

/** Turn a glob into a pattern anchored at both ends: a double star matches any run of characters,
 *  a double star followed by a slash matches nothing or a directory, a single star matches within
 *  one path segment, `?` matches one character that is not a slash. Everything else is literal. */
function globPattern(glob: string): RegExp {
  let out = "";
  let i = 0;
  while (i < glob.length) {
    const ch = glob.charAt(i);
    if (ch === "*") {
      if (glob.charAt(i + 1) === "*") {
        if (glob.charAt(i + 2) === "/") {
          out += "(?:.*/)?";
          i += 3;
          continue;
        }
        out += ".*";
        i += 2;
        continue;
      }
      out += "[^/]*";
      i += 1;
      continue;
    }
    if (ch === "?") {
      out += "[^/]";
      i += 1;
      continue;
    }
    out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    i += 1;
  }
  return new RegExp(`^${out}$`);
}

/** Whether `path` falls under one scope entry of a pin. An entry without a glob matches the path
 *  itself and everything under it (`src/api` matches `src/api/emit.ts`); an entry with a glob is
 *  matched as a pattern (`src/api/**` matches everything under `src/api`). Both are compared
 *  normalised. */
export function scopeMatches(path: string, entry: string): boolean {
  const p = normalizePinPath(path);
  const e = normalizePinPath(entry.trim());
  if (e === "") return false;
  if (!hasGlob(e)) return p === e || p.startsWith(`${e}/`);
  return globPattern(e).test(p);
}

/** A printable label for an enforcement: `check npm run typecheck`, `gate compile-gate`,
 *  `test tests/a.test.ts` or `test tests/a.test.ts > rejects a trailing comma`. */
export function enforcementLabel(enforcement: ConstraintEnforcement): string {
  switch (enforcement.kind) {
    case "check":
      return `check ${enforcement.check}`;
    case "gate":
      return `gate ${enforcement.gate}`;
    case "test":
      return enforcement.name === null ? `test ${enforcement.file}` : `test ${enforcement.file} > ${enforcement.name}`;
  }
}

/** The observation names that count as this enforcement, most specific first. A test named in a
 *  file is covered by an observation of the whole file as well, so a file-level run answers for
 *  every pin on a test in it. */
function observationNames(enforcement: ConstraintEnforcement): readonly string[] {
  switch (enforcement.kind) {
    case "check":
      return [enforcement.check];
    case "gate":
      return [enforcement.gate];
    case "test":
      return enforcement.name === null ? [enforcement.file] : [`${enforcement.file} > ${enforcement.name}`, enforcement.file];
  }
}

/** Why `value` is not a well-formed enforcement, or `null` when it is one. */
function enforcementProblem(value: unknown): string | null {
  if (!isRecord(value)) return "the enforcement must be an object: a check, a gate or a test";
  const kind = value["kind"];
  if (kind === "check") {
    const check = value["check"];
    if (typeof check !== "string" || check.trim() === "") return "a check enforcement needs a non-empty check name";
    const unknown = Object.keys(value).find((key) => key !== "kind" && key !== "check");
    if (unknown !== undefined) return `unknown key ${unknown} on a check enforcement`;
    return null;
  }
  if (kind === "gate") {
    const gate = value["gate"];
    if (typeof gate !== "string" || gate.trim() === "") return "a gate enforcement needs a non-empty gate name";
    const unknown = Object.keys(value).find((key) => key !== "kind" && key !== "gate");
    if (unknown !== undefined) return `unknown key ${unknown} on a gate enforcement`;
    return null;
  }
  if (kind === "test") {
    const file = value["file"];
    if (typeof file !== "string" || file.trim() === "") return "a test enforcement needs a non-empty test file path";
    const name = value["name"];
    if (name !== undefined && name !== null && typeof name !== "string") {
      return "a test enforcement name must be a string or null";
    }
    const unknown = Object.keys(value).find((key) => key !== "kind" && key !== "file" && key !== "name");
    if (unknown !== undefined) return `unknown key ${unknown} on a test enforcement`;
    return null;
  }
  return 'the enforcement kind must be "check", "gate" or "test"';
}

/** Validate an enforcement and return it in its canonical form: a check or gate name trimmed, a test
 *  file normalised and its name trimmed or `null` for the whole file. Throws
 *  `CONSTRAINT-BAD-ENFORCEMENT` when it is malformed. */
function readEnforcement(value: unknown, id: string | null): ConstraintEnforcement {
  const problem = enforcementProblem(value);
  if (problem !== null) {
    throw new ConstraintError(
      "CONSTRAINT-BAD-ENFORCEMENT",
      problem,
      'give { kind: "check", check }, { kind: "gate", gate } or { kind: "test", file, name }',
      id,
    );
  }
  const record = value as Record<string, unknown>;
  if (record["kind"] === "check") return { kind: "check", check: (record["check"] as string).trim() };
  if (record["kind"] === "gate") return { kind: "gate", gate: (record["gate"] as string).trim() };
  const name = record["name"];
  const trimmed = typeof name === "string" ? name.trim() : "";
  return { kind: "test", file: normalizePinPath((record["file"] as string).trim()), name: trimmed === "" ? null : trimmed };
}

/** The pieces every pin is built from. `undefined` on an optional piece means the pin has no such
 *  field — under `exactOptionalPropertyTypes` an absent field and an `undefined` one are not the
 *  same, so the builder drops it. */
interface PinParts {
  readonly id: string;
  readonly statement: string;
  readonly rule: string;
  readonly enforcement: ConstraintEnforcement | undefined;
  readonly status: ConstraintStatus;
  readonly scope: readonly string[] | undefined;
  readonly note: string | undefined;
  readonly violation: string | undefined;
  readonly waivedReason: string | undefined;
}

/** Build one pin, in the canonical field order. Every pin in every log goes through here, so the
 *  JSON key order is fixed and `renderPins` is deterministic. */
function buildPin(parts: PinParts): ConstraintPin {
  return {
    id: parts.id,
    statement: parts.statement,
    rule: parts.rule,
    ...(parts.enforcement === undefined ? {} : { enforcement: parts.enforcement }),
    status: parts.status,
    ...(parts.scope === undefined ? {} : { scope: parts.scope }),
    ...(parts.note === undefined ? {} : { note: parts.note }),
    ...(parts.violation === undefined ? {} : { violation: parts.violation }),
    ...(parts.waivedReason === undefined ? {} : { waivedReason: parts.waivedReason }),
  };
}

/** The parts of an existing pin, so a transition can rebuild it with one piece changed. */
function partsOf(pin: ConstraintPin): PinParts {
  return {
    id: pin.id,
    statement: pin.statement,
    rule: pin.rule,
    enforcement: pin.enforcement,
    status: pin.status,
    scope: pin.scope,
    note: pin.note,
    violation: pin.violation,
    waivedReason: pin.waivedReason,
  };
}

/** An empty pin log: no constraints pinned yet. */
export function emptyPinLog(): ConstraintPinLog {
  return { pins: [] };
}

/** Whether `value` is one of the three statuses. */
export function isConstraintStatus(value: unknown): value is ConstraintStatus {
  return typeof value === "string" && (CONSTRAINT_STATUSES as readonly string[]).includes(value);
}

/** Whether `value` is one of the three observation outcomes. */
export function isObservationOutcome(value: unknown): value is ObservationOutcome {
  return typeof value === "string" && (OBSERVATION_OUTCOMES as readonly string[]).includes(value);
}

/** Whether `id` is a well-formed pin id. */
export function isValidConstraintId(id: string): boolean {
  return CONSTRAINT_ID_PATTERN.test(id);
}

/** The pin with this id, or `undefined` when the log has none. */
export function findPin(log: ConstraintPinLog, id: string): ConstraintPin | undefined {
  return log.pins.find((pin) => pin.id === id);
}

/** Record a constraint pin: add a pin in the `pinned` state and return the new log.
 *
 *  Throws `ConstraintError` when the input cannot be a pin:
 *
 *    - `CONSTRAINT-BAD-ID`         — the id is empty or has a character the grammar forbids;
 *    - `CONSTRAINT-DUPLICATE-ID`   — the log already has a pin with that id;
 *    - `CONSTRAINT-EMPTY-STATEMENT`— the statement is empty or only whitespace;
 *    - `CONSTRAINT-EMPTY-RULE`     — the rule is empty or only whitespace;
 *    - `CONSTRAINT-BAD-ENFORCEMENT`— the enforcement is neither a check, a gate nor a test;
 *    - `CONSTRAINT-BAD-SCOPE`      — a scope entry is empty.
 *
 *  The statement, rule and note are trimmed; the scope entries are normalised and de-duplicated in
 *  the order given. A pin recorded without an enforcement is a review item: it is allowed, and
 *  `unenforcedPins` reports it. The log passed in is not modified. */
export function recordPin(log: ConstraintPinLog, input: NewConstraintPin): ConstraintPinLog {
  const id = input.id;
  if (!isValidConstraintId(id)) {
    throw new ConstraintError(
      "CONSTRAINT-BAD-ID",
      `"${id}" is not a valid pin id`,
      "use letters, digits and . _ : - starting with a letter or a digit, e.g. C1",
      null,
    );
  }
  if (findPin(log, id) !== undefined) {
    throw new ConstraintError("CONSTRAINT-DUPLICATE-ID", "the log already has a pin with this id", "choose an id the log does not have yet", id);
  }
  const statement = input.statement.trim();
  if (statement === "") {
    throw new ConstraintError("CONSTRAINT-EMPTY-STATEMENT", "the statement is empty", "write the constraint as the task stated it, e.g. do not change the public API", id);
  }
  const rule = input.rule.trim();
  if (rule === "") {
    throw new ConstraintError("CONSTRAINT-EMPTY-RULE", "the rule is empty", "name the rule the constraint encodes, e.g. public-api-frozen", id);
  }
  const enforcement = input.enforcement === undefined ? undefined : readEnforcement(input.enforcement, id);
  let scope: readonly string[] | undefined;
  if (input.scope !== undefined) {
    const seen = new Set<string>();
    const entries: string[] = [];
    for (const raw of input.scope) {
      if (typeof raw !== "string" || raw.trim() === "") {
        throw new ConstraintError("CONSTRAINT-BAD-SCOPE", "scope has an empty path", "name a repository-relative path or glob, e.g. src/api/**", id);
      }
      const entry = normalizePinPath(raw.trim());
      if (seen.has(entry)) continue;
      seen.add(entry);
      entries.push(entry);
    }
    if (entries.length > 0) scope = entries;
  }
  const note = input.note === undefined ? undefined : input.note.trim();
  const pin = buildPin({
    id,
    statement,
    rule,
    enforcement,
    status: "pinned",
    scope,
    note: note === undefined || note === "" ? undefined : note,
    violation: undefined,
    waivedReason: undefined,
  });
  return { pins: [...log.pins, pin] };
}

/** The pin with this id, or a `CONSTRAINT-UNKNOWN-ID` error. */
function requirePin(log: ConstraintPinLog, id: string): ConstraintPin {
  const pin = findPin(log, id);
  if (pin === undefined) {
    throw new ConstraintError("CONSTRAINT-UNKNOWN-ID", "the log has no pin with this id", "look the pin up with findPin before changing its status", id);
  }
  return pin;
}

/** Replace the pin with this id by a rebuilt one, leaving every other pin alone. */
function replacePin(log: ConstraintPinLog, id: string, parts: PinParts): ConstraintPinLog {
  return { pins: log.pins.map((pin) => (pin.id === id ? buildPin(parts) : pin)) };
}

/** Mark a pin `violated`, recording what showed the constraint broken. Throws
 *  `CONSTRAINT-UNKNOWN-ID` for an id the log does not have and `CONSTRAINT-EMPTY-VIOLATION` for
 *  empty text. A pin that is already violated is updated with the new text; a waived pin can be
 *  marked violated too — the waiver did not hold. Returns the new log. */
export function markPinViolated(log: ConstraintPinLog, id: string, violation: string): ConstraintPinLog {
  const pin = requirePin(log, id);
  const text = violation.trim();
  if (text === "") {
    throw new ConstraintError("CONSTRAINT-EMPTY-VIOLATION", "the violation text is empty", "say what showed the constraint broken, e.g. the exported signature list changed", id);
  }
  return replacePin(log, id, { ...partsOf(pin), status: "violated", violation: text, waivedReason: undefined });
}

/** Waive a pin: set it aside with the reason. A waived pin is not checked against a change and is
 *  reported apart from the findings. Throws `CONSTRAINT-UNKNOWN-ID` for an id the log does not have
 *  and `CONSTRAINT-EMPTY-REASON` for an empty reason — a waiver without a reason is a forgotten
 *  constraint. Returns the new log. */
export function waivePin(log: ConstraintPinLog, id: string, reason: string): ConstraintPinLog {
  const pin = requirePin(log, id);
  const text = reason.trim();
  if (text === "") {
    throw new ConstraintError("CONSTRAINT-EMPTY-REASON", "the waiver reason is empty", "say why the constraint is set aside, e.g. the field is removed in the next release", id);
  }
  return replacePin(log, id, { ...partsOf(pin), status: "waived", waivedReason: text, violation: undefined });
}

/** Put a pin back to `pinned`, dropping the violation text and the waiver reason: the constraint
 *  holds again. Throws `CONSTRAINT-UNKNOWN-ID` for an id the log does not have. Returns the new
 *  log. */
export function repinPin(log: ConstraintPinLog, id: string): ConstraintPinLog {
  const pin = requirePin(log, id);
  return replacePin(log, id, { ...partsOf(pin), status: "pinned", violation: undefined, waivedReason: undefined });
}

/** The lookup that answers "what enforces this constraint?": the pin's statement, rule, status and
 *  enforcement, a printable label, and whether the pin is a review item because nothing enforces
 *  it. `undefined` when the log has no pin with this id. Pure; the pin is not modified. */
export function whatEnforces(log: ConstraintPinLog, id: string): EnforcementLink | undefined {
  const pin = findPin(log, id);
  if (pin === undefined) return undefined;
  const enforcement = pin.enforcement ?? null;
  return {
    constraintId: pin.id,
    statement: pin.statement,
    rule: pin.rule,
    status: pin.status,
    enforced: enforcement !== null,
    enforcement,
    label: enforcement === null ? "none" : enforcementLabel(enforcement),
    reviewItem: enforcement === null,
  };
}

/** The enforcement a pin names, or `undefined` when the pin names none or the log has no such pin.
 *  The short form of `whatEnforces`. */
export function enforcementOf(log: ConstraintPinLog, id: string): ConstraintEnforcement | undefined {
  return findPin(log, id)?.enforcement;
}

/** The pins nothing enforces: they name no enforcement, so they are the reviewer agent's checklist
 *  (LONG-007: "Where no check exists, the pin is a review item for the reviewer agent"). Waived
 *  pins are left out — a waived constraint is already decided. In pin order. */
export function unenforcedPins(log: ConstraintPinLog): readonly ConstraintPin[] {
  return log.pins.filter((pin) => pin.enforcement === undefined && pin.status !== "waived");
}

/** The enforcement link read backwards: for each enforcement label, the ids of the pins it holds,
 *  in pin order. A pin that names no enforcement appears under no label. The map iterates in the
 *  order the labels first appear, so the result is deterministic. */
export function enforcementIndex(log: ConstraintPinLog): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, string[]>();
  for (const pin of log.pins) {
    if (pin.enforcement === undefined) continue;
    const label = enforcementLabel(pin.enforcement);
    const ids = index.get(label);
    if (ids === undefined) index.set(label, [pin.id]);
    else ids.push(pin.id);
  }
  return index;
}

/** The pins that encode one rule, in pin order: `rule` is what a pin groups on. */
export function pinsByRule(log: ConstraintPinLog, rule: string): readonly ConstraintPin[] {
  const wanted = rule.trim();
  return log.pins.filter((pin) => pin.rule === wanted);
}

/** Whether a pin applies to a change: a pin with no scope applies to every change; a pin with a
 *  scope applies when the change touched at least one path the scope matches. */
export function pinAppliesToChange(pin: ConstraintPin, change: ChangeSet): boolean {
  const scope = pin.scope;
  if (scope === undefined || scope.length === 0) return true;
  return change.changedPaths.some((path) => scope.some((entry) => scopeMatches(path, entry)));
}

/** The observation that answers for an enforcement, or `undefined` when the change reported nothing
 *  for it. The first observation matching the most specific name wins. */
function observationFor(enforcement: ConstraintEnforcement, observations: readonly EnforcementObservation[]): EnforcementObservation | undefined {
  for (const name of observationNames(enforcement)) {
    const hit = observations.find((observation) => observation.name === name);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

/** Check a change against the pins and report every pin the change does not satisfy.
 *
 *  A waived pin is listed in `waived` and produces no finding. A pin whose `scope` matches none of
 *  the changed paths is not checked. Every other pin is checked, in pin order:
 *
 *    - `violated` — one `CONSTRAINT-VIOLATED` finding carrying the violation text;
 *    - no enforcement — one `CONSTRAINT-UNENFORCED` finding: the pin is a review item;
 *    - a test enforcement whose file is absent from `presentPaths` (when given) — one
 *      `CONSTRAINT-ENFORCEMENT-MISSING` finding;
 *    - no observation for the enforcement — one `CONSTRAINT-ENFORCEMENT-NOT-RUN` finding;
 *    - an observation of `missing` — one `CONSTRAINT-ENFORCEMENT-MISSING` finding;
 *    - an observation of `fail` — one `CONSTRAINT-ENFORCEMENT-FAILED` finding, with the detail;
 *    - an observation of `pass` — no finding; the pin is listed in `passed`.
 *
 *  Pure and deterministic: the change is a value, the log is not modified, and the same log and
 *  change give the same report. */
export function checkChangeAgainstPins(log: ConstraintPinLog, change: ChangeSet): PinCheckReport {
  const findings: PinFinding[] = [];
  const checked: string[] = [];
  const unenforced: string[] = [];
  const failed: string[] = [];
  const passed: string[] = [];
  const waived: string[] = [];
  for (const pin of log.pins) {
    if (pin.status === "waived") {
      waived.push(pin.id);
      continue;
    }
    if (!pinAppliesToChange(pin, change)) continue;
    checked.push(pin.id);
    const enforcement = pin.enforcement ?? null;
    if (pin.status === "violated") {
      failed.push(pin.id);
      findings.push({
        code: "CONSTRAINT-VIOLATED",
        constraintId: pin.id,
        enforcement,
        message: `the pin is marked violated: ${pin.violation ?? "no violation text is recorded"}`,
        fix: `fix the violation of "${pin.statement}" and repin it, or waive it with a reason`,
      });
      continue;
    }
    if (enforcement === null) {
      unenforced.push(pin.id);
      findings.push({
        code: "CONSTRAINT-UNENFORCED",
        constraintId: pin.id,
        enforcement: null,
        message: `the constraint "${pin.statement}" names no enforcement`,
        fix: "name the check, gate or test file that enforces it, or keep the pin on the review checklist",
      });
      continue;
    }
    const label = enforcementLabel(enforcement);
    if (enforcement.kind === "test" && change.presentPaths !== undefined) {
      const present = new Set(change.presentPaths.map((path) => normalizePinPath(path)));
      if (!present.has(normalizePinPath(enforcement.file))) {
        failed.push(pin.id);
        findings.push({
          code: "CONSTRAINT-ENFORCEMENT-MISSING",
          constraintId: pin.id,
          enforcement,
          message: `the enforcement ${label} no longer exists: the test file ${enforcement.file} is not in the tree`,
          fix: `restore ${enforcement.file} or re-point the pin at the check that replaced it`,
        });
        continue;
      }
    }
    const observation = observationFor(enforcement, change.observations);
    if (observation === undefined) {
      failed.push(pin.id);
      findings.push({
        code: "CONSTRAINT-ENFORCEMENT-NOT-RUN",
        constraintId: pin.id,
        enforcement,
        message: `the enforcement ${label} reported nothing for this change`,
        fix: `run ${label} as part of the change's checks`,
      });
      continue;
    }
    if (observation.outcome === "pass") {
      passed.push(pin.id);
      continue;
    }
    failed.push(pin.id);
    if (observation.outcome === "missing") {
      findings.push({
        code: "CONSTRAINT-ENFORCEMENT-MISSING",
        constraintId: pin.id,
        enforcement,
        message: `the enforcement ${label} no longer exists`,
        fix: `restore ${label} or re-point the pin at the check that replaced it`,
      });
      continue;
    }
    const detail = observation.detail === undefined ? "" : `: ${observation.detail}`;
    findings.push({
      code: "CONSTRAINT-ENFORCEMENT-FAILED",
      constraintId: pin.id,
      enforcement,
      message: `the enforcement ${label} failed${detail}`,
      fix: `fix the violation of "${pin.statement}" or waive the pin with a reason`,
    });
  }
  return { findings, checked, unenforced, failed, passed, waived, ok: findings.length === 0 };
}

/** The pins a report found a given code on, in report order. */
export function findingsWithCode(report: PinCheckReport, code: PinFindingCode): readonly PinFinding[] {
  return report.findings.filter((finding) => finding.code === code);
}

/** The one-line record the task carries: `C1 [pinned] do not change the public API — rule
 *  public-api-frozen — check npm run typecheck`. Deterministic; the statement, the rule, the
 *  status and the enforcement label only. */
export function pinLine(pin: ConstraintPin): string {
  const label = pin.enforcement === undefined ? "unenforced" : enforcementLabel(pin.enforcement);
  return `${pin.id} [${pin.status}] ${pin.statement} — rule ${pin.rule} — ${label}`;
}

/** Every thing wrong with a pin log, as `validatePins` reports it. An empty list means the log is
 *  well formed. It does not judge whether the constraint holds — that is what
 *  `checkChangeAgainstPins` is for. */
export function validatePins(log: ConstraintPinLog): readonly PinIssue[] {
  const issues: PinIssue[] = [];
  const seen = new Set<string>();
  for (const pin of log.pins) {
    const id = pin.id;
    const issue = (code: string, message: string, fix: string): void => {
      issues.push({ code, message, fix, id });
    };
    if (!isValidConstraintId(id)) {
      issue("CONSTRAINT-BAD-ID", `"${id}" is not a valid pin id`, "use letters, digits and . _ : - starting with a letter or a digit");
    }
    if (seen.has(id)) {
      issue("CONSTRAINT-DUPLICATE-ID", "another pin already has this id", "give every pin its own id");
    }
    seen.add(id);
    if (pin.statement.trim() === "") {
      issue("CONSTRAINT-EMPTY-STATEMENT", "the statement is empty", "write the constraint as the task stated it");
    }
    if (pin.rule.trim() === "") {
      issue("CONSTRAINT-EMPTY-RULE", "the rule is empty", "name the rule the constraint encodes");
    }
    if (pin.enforcement !== undefined) {
      const problem = enforcementProblem(pin.enforcement);
      if (problem !== null) {
        issue("CONSTRAINT-BAD-ENFORCEMENT", problem, 'give { kind: "check", check }, { kind: "gate", gate } or { kind: "test", file, name }');
      }
    }
    if (!isConstraintStatus(pin.status)) {
      issue("CONSTRAINT-BAD-STATUS", `"${String(pin.status)}" is not one of ${CONSTRAINT_STATUSES.join(", ")}`, "set the status to pinned, violated or waived");
    }
    if (pin.scope !== undefined) {
      if (pin.scope.length === 0) {
        issue("CONSTRAINT-BAD-SCOPE", "scope is empty", "name the paths the constraint applies to, or leave the field out for the whole task");
      }
      for (const entry of pin.scope) {
        if (entry.trim() === "") {
          issue("CONSTRAINT-BAD-SCOPE", "scope has an empty path", "name a repository-relative path or glob, e.g. src/api/**");
        }
      }
    }
    if (pin.status === "violated" && (pin.violation === undefined || pin.violation.trim() === "")) {
      issue("CONSTRAINT-VIOLATED-NO-REASON", "the pin is violated but no violation text is recorded", "record what showed the constraint broken");
    }
    if (pin.status === "waived" && (pin.waivedReason === undefined || pin.waivedReason.trim() === "")) {
      issue("CONSTRAINT-WAIVED-NO-REASON", "the pin is waived but no reason is recorded", "record why the constraint is set aside");
    }
    if (pin.status === "pinned" && pin.violation !== undefined) {
      issue("CONSTRAINT-STALE-DETAIL", "the pin is pinned but still carries violation text", "repin the pin or mark it violated");
    }
    if (pin.status === "pinned" && pin.waivedReason !== undefined) {
      issue("CONSTRAINT-STALE-DETAIL", "the pin is pinned but still carries a waiver reason", "repin the pin or waive it");
    }
    if (pin.status === "violated" && pin.waivedReason !== undefined) {
      issue("CONSTRAINT-STALE-DETAIL", "the pin is violated but still carries a waiver reason", "mark the pin violated or waive it");
    }
    if (pin.status === "waived" && pin.violation !== undefined) {
      issue("CONSTRAINT-STALE-DETAIL", "the pin is waived but still carries violation text", "waive the pin or mark it violated");
    }
  }
  return issues;
}

/** The log in the JSON form: the format, the version and the pins, every pin built in the canonical
 *  field order. Pure; the log is not modified. */
export function pinsToJson(log: ConstraintPinLog): ConstraintPinLogJson {
  return {
    format: CONSTRAINT_PINS_FORMAT_NAME,
    version: CONSTRAINT_PINS_FORMAT_VERSION,
    pins: log.pins.map((pin) => buildPin(partsOf(pin))),
  };
}

/** Read one JSON pin, or throw `CONSTRAINT-BAD-JSON` naming the path that is wrong. */
function readPin(value: unknown, path: string): ConstraintPin {
  if (!isRecord(value)) {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `${path} must be an object`, "write one pin object per constraint");
  }
  const unknown = Object.keys(value).find((key) => !(PIN_KEYS as readonly string[]).includes(key));
  if (unknown !== undefined) {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `${path} has the unknown key "${unknown}"`, `use only ${PIN_KEYS.join(", ")}`);
  }
  const id = value["id"];
  if (typeof id !== "string") {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `${path}.id must be a string`, "give the pin its id, e.g. C1");
  }
  const statement = value["statement"];
  if (typeof statement !== "string") {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `${path}.statement must be a string`, "write the constraint as the task stated it", id);
  }
  const rule = value["rule"];
  if (typeof rule !== "string") {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `${path}.rule must be a string`, "name the rule the constraint encodes", id);
  }
  let enforcement: ConstraintEnforcement | undefined;
  const enforcementValue = value["enforcement"];
  if (enforcementValue !== undefined) {
    const problem = enforcementProblem(enforcementValue);
    if (problem !== null) {
      throw new ConstraintError("CONSTRAINT-BAD-JSON", `${path}.enforcement: ${problem}`, 'write { kind: "check", check }, { kind: "gate", gate } or { kind: "test", file, name }', id);
    }
    enforcement = readEnforcement(enforcementValue, id);
  }
  const status = value["status"];
  if (!isConstraintStatus(status)) {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `${path}.status must be one of ${CONSTRAINT_STATUSES.join(", ")}`, "set the status to pinned, violated or waived", id);
  }
  let scope: readonly string[] | undefined;
  const scopeValue = value["scope"];
  if (scopeValue !== undefined) {
    if (!Array.isArray(scopeValue) || scopeValue.some((entry) => typeof entry !== "string")) {
      throw new ConstraintError("CONSTRAINT-BAD-JSON", `${path}.scope must be an array of paths`, 'write the paths as strings, e.g. ["src/api/**"]', id);
    }
    scope = (scopeValue as readonly string[]).map((entry) => normalizePinPath(entry.trim()));
  }
  const readText = (key: string): string | undefined => {
    const text = value[key];
    if (text === undefined) return undefined;
    if (typeof text !== "string") {
      throw new ConstraintError("CONSTRAINT-BAD-JSON", `${path}.${key} must be a string`, `write ${key} as a string, or leave it out`, id);
    }
    return text;
  };
  return buildPin({
    id,
    statement,
    rule,
    enforcement,
    status,
    scope,
    note: readText("note"),
    violation: readText("violation"),
    waivedReason: readText("waivedReason"),
  });
}

/** Read a pin log from its JSON value. Throws `ConstraintError` with `CONSTRAINT-BAD-JSON` for a
 *  value that is not a pin log (wrong format or version, a missing or unknown key, a field of the
 *  wrong type) and with the `validatePins` code for a log that reads but does not validate. */
export function pinsFromJson(value: unknown): ConstraintPinLog {
  if (!isRecord(value)) {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", "a pin log must be a JSON object", `write { format: "${CONSTRAINT_PINS_FORMAT_NAME}", version: ${CONSTRAINT_PINS_FORMAT_VERSION}, pins: [...] }`);
  }
  const unknown = Object.keys(value).find((key) => !(LOG_KEYS as readonly string[]).includes(key));
  if (unknown !== undefined) {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `the log has the unknown key "${unknown}"`, `use only ${LOG_KEYS.join(", ")}`);
  }
  if (value["format"] !== CONSTRAINT_PINS_FORMAT_NAME) {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `format must be "${CONSTRAINT_PINS_FORMAT_NAME}"`, `set format to "${CONSTRAINT_PINS_FORMAT_NAME}"`);
  }
  if (value["version"] !== CONSTRAINT_PINS_FORMAT_VERSION) {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `version must be ${CONSTRAINT_PINS_FORMAT_VERSION}`, `set version to ${CONSTRAINT_PINS_FORMAT_VERSION}`);
  }
  const pins = value["pins"];
  if (!Array.isArray(pins)) {
    throw new ConstraintError("CONSTRAINT-BAD-JSON", "pins must be an array", "write one pin object per constraint");
  }
  const log: ConstraintPinLog = { pins: pins.map((pin, index) => readPin(pin, `pins[${index}]`)) };
  const first = validatePins(log)[0];
  if (first !== undefined) {
    throw new ConstraintError(first.code, first.message, first.fix, first.id);
  }
  return log;
}

/** Render the log as the text of a constraint pin log: the JSON form, two-space indented, one
 *  trailing newline. Deterministic — the same log is the same bytes. */
export function renderPins(log: ConstraintPinLog): string {
  return `${JSON.stringify(pinsToJson(log), null, 2)}\n`;
}

/** Read the text of a constraint pin log. Throws `ConstraintError` with `CONSTRAINT-BAD-JSON` when
 *  the text is not JSON, and with the `pinsFromJson` code when it is JSON but not a pin log. */
export function parsePins(text: string): ConstraintPinLog {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ConstraintError("CONSTRAINT-BAD-JSON", `the text is not JSON: ${detail}`, "write the log with renderPins");
  }
  return pinsFromJson(value);
}
