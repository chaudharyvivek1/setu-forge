/** Setu Forge — the review gate and its verdict record (WP-121, "Gate runner: review gate
 *  verdict record").
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md` — "A gate is a check that must pass
 * before the next step starts. There are four: compile, ledger match, affected tests, and the
 * review gate for a patch that changes behaviour." and "A gate that fails stops the task. The
 * stop is the point: a long task that continues after a failed gate is how a small mistake
 * becomes a large one." `docs/setu-plan/11-long-tasks/patch-review-gate.md` — "The gate takes an
 * AST diff and the ledger and returns accept, ask or reject. It checks that every change maps to
 * a ledger line, that no file outside the ledger was touched ... The gate is a tool with a fixed
 * rule set, so its verdict is reproducible and auditable."
 *
 * The rule is not written here. `process/ledger/review-gate.ts` (WP-113) is the rule:
 * `reviewLedger(ledger, diff)` compares a `ProgressLedger` with a diff summary and answers a
 * `ReviewReport` — the verdict `pass` or `review-required`, the findings, the matched ledger ids
 * and the counts. This module does two things with that report:
 *
 *   1. **the gate** — `createReviewGate({ ledger, diff })` is a `Gate` named `"review"` whose
 *      run applies `reviewLedger` and answers `{ ok, evidence }`: `ok` is true exactly when the
 *      verdict is `pass`, and the evidence is one short line per finding plus a closing verdict
 *      line. The gate adds no rule of its own, so the gate and the rule cannot disagree;
 *   2. **the verdict record** — `recordReviewVerdict(report, options)` turns the report into the
 *      small JSON document a reviewer (or a later step) can store and compare:
 *
 *          {
 *            "verdict": "review-required",
 *            "findings": [
 *              { "kind": "unplanned-change", "file": "src/cli.ts", "ledgerId": null,
 *                "span": "120-140", "reason": "src/cli.ts lines 120-140 are changed but no ..." }
 *            ],
 *            "at": "2026-12-25T00:00:00.000Z",
 *            "by": "long-task-owner",
 *            "note": "WP-121 acceptance"
 *          }
 *
 *      `verdict`, `findings` and `at` are always present; `by` and `note` are written only when
 *      they were given. `renderReviewVerdict` writes the document — two-space indented, a newline
 *      at the end, every key in a fixed order — and `parseReviewVerdict` reads it back, so
 *      `parseReviewVerdict(renderReviewVerdict(record))` is the record it was written from.
 *      `validateReviewVerdict` answers what is wrong with a value without throwing, and
 *      `renderReviewVerdict` / `parseReviewVerdict` refuse a record that does not validate: a
 *      stored verdict that is not a verdict record would compare unequal to every real one.
 *
 * The record is a pure function of the report and the options it is given — `at` is the only
 * clock, and the caller supplies it when the record must be reproducible. The gate takes the
 * same options, so `createReviewGate({ ledger, diff, at, by, note })` answers the same report
 * and the same record on every run; without `at` the record carries the time of the run.
 *
 * What the record does not carry: the report's `reason`, `matched` ids and `counts`. They are
 * derived from `verdict` and `findings` and would be a second copy of the same facts in a
 * document meant to be compared line by line. A reader that needs them calls `reviewLedger`.
 *
 * The gate is synchronous and touches no file and no process, like the compile gate of
 * `process/gates/compile-gate.ts`: the caller hands in the ledger and the diff summary, and the gate
 * is a pure function of what it was built over.
 *
 *     const gate = createReviewGate({ ledger, diff });   // { name: "review", run }
 *     const report = runGates([compileGate, gate]);
 */

import type { ProgressLedger } from "../ledger/format.js";
import {
  REVIEW_FINDING_KINDS,
  REVIEW_VERDICTS,
  reviewLedger,
  type ChangedFile,
  type ReviewFinding,
  type ReviewReport,
  type ReviewVerdict,
} from "../ledger/review-gate.js";
import type { Gate, GateEvidence, GateOutcome } from "./runner.js";

/** The name of the review gate in a report. */
export const REVIEW_GATE_NAME = "review";

/** The keys a verdict record always carries, in the order the record writes them. */
export const REVIEW_VERDICT_REQUIRED_FIELDS = ["verdict", "findings", "at"] as const;

/** The keys a verdict record carries only when they were given, in the order the record writes
 *  them after the required keys. */
export const REVIEW_VERDICT_OPTIONAL_FIELDS = ["by", "note"] as const;

/** The keys of one finding in a verdict record, in the order the record writes them. */
export const REVIEW_FINDING_FIELDS = ["kind", "file", "ledgerId", "span", "reason"] as const;

/** The issue code: a field of the record is missing, of the wrong type, or not a value the field
 *  allows. */
export const REVIEW_VERDICT_BAD_FIELD = "REVIEW-VERDICT-BAD-FIELD";

/** The issue code: the record carries a key the record shape does not have. */
export const REVIEW_VERDICT_UNKNOWN_KEY = "REVIEW-VERDICT-UNKNOWN-KEY";

/** The error code: the text handed to `parseReviewVerdict` is not JSON. */
export const REVIEW_VERDICT_BAD_JSON = "REVIEW-VERDICT-BAD-JSON";

/** The issue code: the verdict disagrees with the findings — `pass` with findings, or
 *  `review-required` with none. */
export const REVIEW_VERDICT_INCONSISTENT = "REVIEW-VERDICT-INCONSISTENT";

/** An ISO-8601 UTC timestamp: the form `Date#toISOString` writes, and the only form `at` takes. */
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

/** The keys a verdict record may carry: the required ones, then the optional ones. */
const VERDICT_KEYS: readonly string[] = [
  ...REVIEW_VERDICT_REQUIRED_FIELDS,
  ...REVIEW_VERDICT_OPTIONAL_FIELDS,
];

/** The keys a finding in a verdict record may carry. */
const FINDING_KEYS: readonly string[] = [...REVIEW_FINDING_FIELDS];

/** The verdict record of the review gate: the verdict, the findings behind it, when it was
 *  recorded, and who recorded it.
 *
 *  A small JSON document with a deterministic shape: `verdict` and `findings` are the rule's own
 *  answer (`reviewLedger`), `at` is an ISO-8601 UTC timestamp, and `by` / `note` are present only
 *  when they were given. The findings keep the order the rule reported them in, so the same
 *  ledger and diff give the same record, field for field. */
export interface ReviewVerdictRecord {
  /** The rule's verdict: `pass` when there is no finding, `review-required` otherwise. */
  readonly verdict: ReviewVerdict;
  /** Every finding of the rule, in report order, each with the five keys of
   *  `REVIEW_FINDING_FIELDS`. */
  readonly findings: readonly ReviewFinding[];
  /** When the verdict was recorded: an ISO-8601 UTC timestamp, e.g.
   *  `2026-12-25T00:00:00.000Z`. */
  readonly at: string;
  /** Who recorded the verdict — a person, an agent or a step name. Absent when it was not given. */
  readonly by?: string;
  /** A free-text remark on the verdict. Absent when it was not given. */
  readonly note?: string;
}

/** What the record adds to the rule's answer: when, by whom, and a note. Every field is optional;
 *  `at` defaults to the current time as `Date#toISOString` writes it. */
export interface ReviewVerdictOptions {
  /** The timestamp to record, ISO-8601 UTC. Default: the current time. */
  readonly at?: string;
  /** Who recorded the verdict. Non-empty. */
  readonly by?: string;
  /** A remark on the verdict. Non-empty. */
  readonly note?: string;
}

/** One thing wrong with a value that is meant to be a verdict record. */
export interface ReviewVerdictIssue {
  /** One of the `REVIEW_VERDICT_*` codes. */
  readonly code: string;
  /** The field the issue is about: `"verdict"`, `"findings[0].file"`, `"by"`, `"(record)"`. */
  readonly field: string;
  /** What is wrong, in one sentence. */
  readonly message: string;
  /** What to write instead, in one sentence. */
  readonly fix: string;
}

/** The result of `validateReviewVerdict`: `ok` is true when there is no issue at all. */
export interface ReviewVerdictValidation {
  readonly ok: boolean;
  readonly issues: readonly ReviewVerdictIssue[];
}

/** The error a record writer or reader throws: the issue code, what is wrong and the fix. */
export class ReviewVerdictError extends Error {
  /** One of the `REVIEW_VERDICT_*` codes. */
  readonly code: string;
  /** What to write instead. */
  readonly fix: string;

  constructor(code: string, message: string, fix: string) {
    super(`${code}: ${message} (fix: ${fix})`);
    this.name = "ReviewVerdictError";
    this.code = code;
    this.fix = fix;
  }
}

/** What the review gate is built over: the ledger and the diff summary the rule compares, plus
 *  the options the verdict record is stamped with. */
export interface ReviewGateOptions extends ReviewVerdictOptions {
  /** The progress ledger: one line per intended change (WP-111). */
  readonly ledger: ProgressLedger;
  /** The diff summary: the changed files and the lines each changed. */
  readonly diff: readonly ChangedFile[];
}

/** The answer of the review gate: the pass/fail and evidence of a `GateOutcome`, plus the rule's
 *  report and the verdict record the run made, so a caller can store the record without calling
 *  the rule again. */
export interface ReviewGateResult extends GateOutcome {
  /** The rule's report, as `reviewLedger` answered it. */
  readonly report: ReviewReport;
  /** The verdict record of this run. */
  readonly record: ReviewVerdictRecord;
}

/** The gate itself: a `Gate` whose run answers the fuller `ReviewGateResult`. It is still a plain
 *  `Gate` for `runGates`. */
export interface ReviewGate extends Gate {
  readonly run: () => ReviewGateResult;
}

/** Whether a value is a timestamp `at` accepts: the ISO-8601 UTC form, on a real instant.
 *
 *  The date part has to survive the round trip through `Date`: the clock reads `2026-02-31` as
 *  the third of March, and a record stamped with a day that does not exist is not a record of
 *  when anything happened. */
function isTimestamp(value: string): boolean {
  if (!TIMESTAMP_PATTERN.test(value)) return false;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return false;
  return new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
}

/** Whether a value is a plain JSON object (not null, not an array). */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One finding as the record carries it: a fresh object with the five keys in record order, so
 *  the record shares nothing with the report it was made from. */
function copyFinding(finding: ReviewFinding): ReviewFinding {
  return {
    kind: finding.kind,
    file: finding.file,
    ledgerId: finding.ledgerId,
    span: finding.span,
    reason: finding.reason,
  };
}

/** The one-sentence fixes the issues carry, by the field they are about. */
function fixForField(field: string): string {
  if (field === "at") return 'write an ISO-8601 UTC timestamp such as "2026-12-25T00:00:00.000Z".';
  if (field === "by") return "write who recorded the verdict, or drop the key.";
  if (field === "note") return "write a remark on the verdict, or drop the key.";
  if (field === "verdict") return 'write "pass" or "review-required".';
  if (field === "findings") return "write the rule's findings as a list of finding objects.";
  return `write ${field} as the record shape defines it.`;
}

/** One finding of a record, checked: the five keys, each of its own type, `kind` one of
 *  `REVIEW_FINDING_KINDS`, `ledgerId` and `span` a string or `null`. */
function findingIssues(value: unknown, path: string, issues: ReviewVerdictIssue[]): void {
  if (!isPlainObject(value)) {
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: path,
      message: `${path} is not an object and a finding is an object with the keys ${FINDING_KEYS.join(", ")}.`,
      fix: fixForField(path),
    });
    return;
  }
  for (const key of Object.keys(value)) {
    if (FINDING_KEYS.includes(key)) continue;
    issues.push({
      code: REVIEW_VERDICT_UNKNOWN_KEY,
      field: `${path}.${key}`,
      message: `${path} has the key ${JSON.stringify(key)} and a finding has only ${FINDING_KEYS.join(", ")}.`,
      fix: `drop the key ${JSON.stringify(key)} from ${path}.`,
    });
  }
  const kind = value["kind"];
  if (typeof kind !== "string" || !(REVIEW_FINDING_KINDS as readonly string[]).includes(kind)) {
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: `${path}.kind`,
      message: `${path}.kind is ${JSON.stringify(kind)} and a finding kind is ${REVIEW_FINDING_KINDS.join(" or ")}.`,
      fix: fixForField(`${path}.kind`),
    });
  }
  const file = value["file"];
  if (typeof file !== "string" || file.trim() === "") {
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: `${path}.file`,
      message: `${path}.file is ${JSON.stringify(file)} and a finding names a file.`,
      fix: fixForField(`${path}.file`),
    });
  }
  const reason = value["reason"];
  if (typeof reason !== "string" || reason.trim() === "") {
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: `${path}.reason`,
      message: `${path}.reason is ${JSON.stringify(reason)} and a finding says why in a sentence.`,
      fix: fixForField(`${path}.reason`),
    });
  }
  for (const key of ["ledgerId", "span"] as const) {
    const field = value[key];
    if (field === null || typeof field === "string") continue;
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: `${path}.${key}`,
      message: `${path}.${key} is ${JSON.stringify(field)} and the key is a string or null.`,
      fix: `write ${path}.${key} as a string, or null when the finding has none.`,
    });
  }
}

/** Validate a value that is meant to be a verdict record: every issue, in field order — the
 *  record's own keys, then `verdict`, `findings`, `at`, `by`, `note`, then whether the verdict
 *  agrees with the findings. Never throws; `ok` is true when there is no issue at all. */
export function validateReviewVerdict(value: unknown): ReviewVerdictValidation {
  const issues: ReviewVerdictIssue[] = [];
  if (!isPlainObject(value)) {
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: "(record)",
      message: "the value is not an object and a verdict record is an object.",
      fix: "read the text with parseReviewVerdict, or write the record with renderReviewVerdict.",
    });
    return { ok: false, issues };
  }

  for (const key of Object.keys(value)) {
    if (VERDICT_KEYS.includes(key)) continue;
    issues.push({
      code: REVIEW_VERDICT_UNKNOWN_KEY,
      field: key,
      message: `the record has the key ${JSON.stringify(key)} and a verdict record has only ${VERDICT_KEYS.join(", ")}.`,
      fix: `drop the key ${JSON.stringify(key)} from the record.`,
    });
  }

  const verdict = value["verdict"];
  const verdictOk =
    typeof verdict === "string" && (REVIEW_VERDICTS as readonly string[]).includes(verdict);
  if (!verdictOk) {
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: "verdict",
      message: `verdict is ${JSON.stringify(verdict)} and a verdict is ${REVIEW_VERDICTS.join(" or ")}.`,
      fix: fixForField("verdict"),
    });
  }

  const findings = value["findings"];
  let findingsOk = Array.isArray(findings);
  if (!Array.isArray(findings)) {
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: "findings",
      message: `findings is ${JSON.stringify(findings)} and the findings of a record are a list.`,
      fix: fixForField("findings"),
    });
  } else {
    const before = issues.length;
    findings.forEach((finding, index) => {
      findingIssues(finding, `findings[${index}]`, issues);
    });
    findingsOk = issues.length === before;
  }

  const at = value["at"];
  if (typeof at !== "string" || !isTimestamp(at)) {
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: "at",
      message: `at is ${JSON.stringify(at)} and a record's at is an ISO-8601 UTC timestamp such as "2026-12-25T00:00:00.000Z".`,
      fix: fixForField("at"),
    });
  }

  for (const key of ["by", "note"] as const) {
    const field = value[key];
    if (field === undefined) continue;
    if (typeof field === "string" && field.trim() !== "") continue;
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: key,
      message: `${key} is ${JSON.stringify(field)} and the key, when it is written, is a non-empty string.`,
      fix: fixForField(key),
    });
  }

  if (verdictOk && findingsOk && Array.isArray(findings)) {
    const expected: ReviewVerdict = findings.length === 0 ? "pass" : "review-required";
    if (verdict !== expected) {
      issues.push({
        code: REVIEW_VERDICT_INCONSISTENT,
        field: "verdict",
        message: `the verdict is ${JSON.stringify(verdict)} with ${findings.length} ${findings.length === 1 ? "finding" : "findings"}, and the verdict of the rule is ${JSON.stringify(expected)}.`,
        fix: "take the verdict from the rule's report with recordReviewVerdict rather than setting it by hand.",
      });
    }
  }

  return { ok: issues.length === 0, issues };
}

/** Throw the first issue as a `ReviewVerdictError`; do nothing when there is none. */
function throwFirstIssue(issues: readonly ReviewVerdictIssue[]): void {
  const issue = issues[0];
  if (issue === undefined) return;
  throw new ReviewVerdictError(issue.code, `${issue.field}: ${issue.message}`, issue.fix);
}

/** A validated value as a record: a fresh object with the required keys, then the optional ones
 *  only when the value carries them, so the record compares equal to the one that was written. */
function recordFromValue(value: Record<string, unknown>): ReviewVerdictRecord {
  const rawFindings = value["findings"] as readonly ReviewFinding[];
  const findings: readonly ReviewFinding[] = rawFindings.map(copyFinding);
  const verdict = value["verdict"] as ReviewVerdict;
  const at = value["at"] as string;
  const by = value["by"];
  const note = value["note"];
  if (typeof by === "string" && typeof note === "string") return { verdict, findings, at, by, note };
  if (typeof by === "string") return { verdict, findings, at, by };
  if (typeof note === "string") return { verdict, findings, at, note };
  return { verdict, findings, at };
}

/** Record a verdict: the rule's report as the JSON document a reviewer stores — the verdict, the
 *  findings, `at`, and `by` / `note` when they were given.
 *
 *  The findings are copied, so the record shares nothing with the report and changing one cannot
 *  change the other. `at` defaults to the current time as `Date#toISOString` writes it; pass it
 *  when the record must be reproducible. The options are checked (`at` a timestamp, `by` and
 *  `note` non-empty) and a report whose verdict disagrees with its findings is refused: the
 *  record would be one `validateReviewVerdict` rejects. */
export function recordReviewVerdict(
  report: ReviewReport,
  options: ReviewVerdictOptions = {},
): ReviewVerdictRecord {
  const at = options.at ?? new Date().toISOString();
  const issues: ReviewVerdictIssue[] = [];
  if (!isTimestamp(at)) {
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: "at",
      message: `at is ${JSON.stringify(at)} and a record's at is an ISO-8601 UTC timestamp such as "2026-12-25T00:00:00.000Z".`,
      fix: fixForField("at"),
    });
  }
  for (const key of ["by", "note"] as const) {
    const field = options[key];
    if (field === undefined) continue;
    if (typeof field === "string" && field.trim() !== "") continue;
    issues.push({
      code: REVIEW_VERDICT_BAD_FIELD,
      field: key,
      message: `${key} is ${JSON.stringify(field)} and the key, when it is written, is a non-empty string.`,
      fix: fixForField(key),
    });
  }
  const findings: readonly ReviewFinding[] = report.findings.map(copyFinding);
  const expected: ReviewVerdict = findings.length === 0 ? "pass" : "review-required";
  if (report.verdict !== expected) {
    issues.push({
      code: REVIEW_VERDICT_INCONSISTENT,
      field: "verdict",
      message: `the report's verdict is ${JSON.stringify(report.verdict)} with ${findings.length} ${findings.length === 1 ? "finding" : "findings"}, and the verdict of the rule is ${JSON.stringify(expected)}.`,
      fix: "take the report from reviewLedger rather than building one by hand.",
    });
  }
  throwFirstIssue(issues);

  const by = options.by;
  const note = options.note;
  if (by !== undefined && note !== undefined) return { verdict: report.verdict, findings, at, by, note };
  if (by !== undefined) return { verdict: report.verdict, findings, at, by };
  if (note !== undefined) return { verdict: report.verdict, findings, at, note };
  return { verdict: report.verdict, findings, at };
}

/** The record as the JSON value `renderReviewVerdict` writes: the required keys, then the optional
 *  ones only when they are present, every object built in a fixed key order. */
function recordDocument(record: ReviewVerdictRecord): Record<string, unknown> {
  const document: Record<string, unknown> = {
    verdict: record.verdict,
    findings: record.findings.map(copyFinding),
    at: record.at,
  };
  if (record.by !== undefined) document["by"] = record.by;
  if (record.note !== undefined) document["note"] = record.note;
  return document;
}

/** Render a verdict record as JSON: two-space indented, a newline at the end, the keys in the
 *  order `REVIEW_VERDICT_REQUIRED_FIELDS` then `REVIEW_VERDICT_OPTIONAL_FIELDS`, and each finding
 *  in the order `REVIEW_FINDING_FIELDS`. Deterministic: the same record renders to the same
 *  text, byte for byte. A record that does not validate is refused rather than written. */
export function renderReviewVerdict(record: ReviewVerdictRecord): string {
  throwFirstIssue(validateReviewVerdict(record).issues);
  return `${JSON.stringify(recordDocument(record), null, 2)}\n`;
}

/** Parse the text of a verdict record: the JSON `renderReviewVerdict` writes, read back as the
 *  record it was written from. A text that is not JSON is `REVIEW-VERDICT-BAD-JSON`; a value that
 *  does not validate throws its first issue, so a text that reads is a record that writes. */
export function parseReviewVerdict(text: string): ReviewVerdictRecord {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    throw new ReviewVerdictError(
      REVIEW_VERDICT_BAD_JSON,
      `the text is not JSON (${cause})`,
      "read the text as renderReviewVerdict writes it.",
    );
  }
  const validation = validateReviewVerdict(value);
  throwFirstIssue(validation.issues);
  return recordFromValue(value as Record<string, unknown>);
}

/** One finding as one line of the gate's evidence. */
function findingEvidence(finding: ReviewFinding): string {
  const where = finding.span === null ? finding.file : `${finding.file} ${finding.span}`;
  if (finding.kind === "unmatched-ledger-line") {
    return `unmatched-ledger-line ${finding.ledgerId ?? "(no id)"}: ${where}`;
  }
  return `unplanned-change: ${where}`;
}

/** The closing line of the gate's evidence: the verdict and the numbers behind it. A passing gate
 *  says what it checked rather than nothing at all, so a reader of the report can tell "the
 *  ledger matched the diff" from "the gate checked nothing". */
function verdictEvidence(report: ReviewReport): string {
  const { ledgerLines, matchedLines, changedFiles, unmatchedLedgerLines, unplannedChanges } =
    report.counts;
  if (report.verdict === "pass") {
    return `verdict: pass (${matchedLines} of ${ledgerLines} ledger ${ledgerLines === 1 ? "line" : "lines"} matched, ${changedFiles} changed ${changedFiles === 1 ? "file" : "files"})`;
  }
  const findings = report.findings.length;
  const unmatchedLabel = unmatchedLedgerLines === 1 ? "line" : "lines";
  const unplannedLabel = unplannedChanges === 1 ? "change" : "changes";
  return `verdict: review-required (${findings} ${findings === 1 ? "finding" : "findings"}: ${unmatchedLedgerLines} unmatched ledger ${unmatchedLabel}, ${unplannedChanges} unplanned ${unplannedLabel})`;
}

/** Run the review gate: apply `reviewLedger(ledger, diff)`, record the verdict, and answer pass
 *  or fail with evidence.
 *
 *  `ok` is true exactly when the rule's verdict is `pass`. The evidence is one line per finding,
 *  in report order, then the closing verdict line:
 *
 *      unplanned-change: src/cli.ts 120-140
 *      verdict: review-required (1 finding: 0 unmatched ledger lines, 1 unplanned change)
 *
 *  Pure: the gate reads no file and starts no process, and with `at` given it answers the same
 *  report, the same record and the same evidence on every run. */
export function reviewGateResult(options: ReviewGateOptions): ReviewGateResult {
  const report = reviewLedger(options.ledger, options.diff);
  const record = recordReviewVerdict(report, options);
  const evidence: GateEvidence = [...report.findings.map(findingEvidence), verdictEvidence(report)];
  return {
    ok: report.verdict === "pass",
    evidence,
    report,
    record,
  };
}

/** Build the review gate: a gate named `"review"` whose run answers `reviewGateResult(options)`.
 *  The gate adds no rule of its own — `process/ledger/review-gate.ts` decides, and this only asks. */
export function createReviewGate(options: ReviewGateOptions): ReviewGate {
  return {
    name: REVIEW_GATE_NAME,
    run: (): ReviewGateResult => reviewGateResult(options),
  };
}
