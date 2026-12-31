/** Setu compiler — the ledger review gate: the rule for unmatched changes (WP-113).
 *
 * Plan: LONG-016 / 11-long-tasks/progress-ledger.md — "The ledger is what makes a long task
 * reviewable: a reviewer reads the ledger and the AST diff side by side and sees the difference in
 * one pass." LONG-020 / 11-long-tasks/patch-review-gate.md — the gate "checks that every change
 * maps to a ledger line, that no file outside the ledger was touched ... The gate is a tool with
 * a fixed rule set, so its verdict is reproducible and auditable." LONG-019 /
 * 11-long-tasks/verification-gates.md — the review gate is one of the four gates at a step
 * boundary, and a failed gate stops the task. LONG-005 / 11-long-tasks/half-done-edits.md — "a
 * change that was planned and never applied is visible before the task claims to be done."
 * LONG-012 / 11-long-tasks/wrong-file.md — "a write to another file is a mismatch the gate
 * reports before the edit lands."
 *
 * The rule takes two inputs and reports what disagrees:
 *
 *   - **the ledger** — the `ProgressLedger` of WP-111 (`format.ts` / `writer.ts`): one line per
 *     intended change, each naming a file and a line span;
 *   - **the diff summary** — the list of changed files, each with the line ranges it changed
 *     (`ChangedFile`). It is a summary, not a patch: the path and the changed ranges, nothing else.
 *
 * It reports two kinds of finding, and a verdict:
 *
 *   - `unmatched-ledger-line` — a ledger line whose file or span the diff does not show changed:
 *     a claimed edit that did not happen. A line matches when the diff changes its file **and**
 *     at least one changed range overlaps its span. The whole-file span `*` matches any change to
 *     the file. A line whose span is not a valid span matches nothing and is reported.
 *   - `unplanned-change` — a change the ledger does not name: a changed file with no ledger line
 *     at all (one finding for the file, span `null`), or — inside a file the ledger does name — a
 *     changed range that no ledger span covers (one finding per uncovered run of lines). The
 *     second form is what makes "every change maps to a ledger line" true at line granularity
 *     rather than only at file granularity: a ledger line for lines 1-10 does not cover a change
 *     to lines 20-30 of the same file.
 *   - `verdict` — `pass` when there is no finding at all, `review-required` otherwise. The verdict
 *     is a function of the findings alone; every finding carries its own `reason`, so the report
 *     is reproducible and auditable: the same ledger and the same diff summary give the same
 *     report, field for field.
 *
 * The rule is pure: no I/O, no clock, no global state, no sorting of the ledger. Findings are
 * reported in a fixed order — every `unmatched-ledger-line` first, in ledger order, then every
 * `unplanned-change`, in diff order (files in the order the diff summary lists them, uncovered
 * ranges ascending). The ledger line keeps its own path spelling in the finding's `file`, so the
 * reviewer sees what the ledger wrote; matching is on the normalized path.
 *
 * Paths are compared as repository-relative paths, normalized by `normalizeRepoPath`: backslashes
 * become slashes, and empty and `.` segments are dropped, so `./src/a.ts`, `src//a.ts` and
 * `src/a.ts` are the same file. A path is never resolved against the working directory, and `..`
 * is not resolved: a ledger and a diff summary that disagree about `..` are two different paths.
 *
 * What this module does not decide: whether the named check ran (`writer.ts`), whether the task
 * may report done (`canReportDone`), or whether a behaviour change has a test (that is the rest
 * of the review gate, LONG-020). It compares the ledger with the diff summary and nothing else.
 */

import {
  LEDGER_SPAN_WHOLE_FILE,
  spanStartEnd,
  type LedgerEntry,
  type ProgressLedger,
} from "./format.js";

/** The kinds of finding the gate reports, in the order the report lists them. */
export const REVIEW_FINDING_KINDS = ["unmatched-ledger-line", "unplanned-change"] as const;

/** One kind of finding. */
export type ReviewFindingKind = (typeof REVIEW_FINDING_KINDS)[number];

/** The verdicts the gate reaches, in order of severity. */
export const REVIEW_VERDICTS = ["pass", "review-required"] as const;

/** The verdict on a ledger and a diff summary. */
export type ReviewVerdict = (typeof REVIEW_VERDICTS)[number];

/** One run of changed lines in a file: 1-based, inclusive, `end` not before `start`. */
export interface ChangedRange {
  /** The first changed line, 1-based. */
  readonly start: number;
  /** The last changed line, 1-based and inclusive. */
  readonly end: number;
}

/** One changed file of a diff summary: its repository-relative path and the lines it changed.
 *
 *  `ranges` may be given in any order, may overlap and may be empty. An empty `ranges` is a file
 *  the diff names as changed without line information: it matches a whole-file ledger span (`*`)
 *  and no line span. */
export interface ChangedFile {
  /** The file the diff changed, as a repository-relative path. */
  readonly path: string;
  /** The lines of the file that changed. */
  readonly ranges: readonly ChangedRange[];
}

/** One disagreement between the ledger and the diff summary.
 *
 *  `ledgerId` is the line the finding is about, and is `null` for an `unplanned-change`, which
 *  no line names. `span` is the ledger span for an `unmatched-ledger-line` and the uncovered
 *  changed range (`12` or `12-20`) for an `unplanned-change`, and is `null` when the finding is
 *  about a whole file rather than a span. `reason` says what was seen and what to write instead,
 *  in the wording of `docs/diagnostics/style-guide.md`: the cause, then the fix. */
export interface ReviewFinding {
  /** Which kind of disagreement this is. */
  readonly kind: ReviewFindingKind;
  /** The file the finding is about, as the ledger or the diff summary spelled it. */
  readonly file: string;
  /** The ledger line the finding is about, or `null` when no line names the change. */
  readonly ledgerId: string | null;
  /** The ledger span, the uncovered changed range, or `null` for a whole file. */
  readonly span: string | null;
  /** What was seen, then what to write instead. */
  readonly reason: string;
}

/** The numbers behind a verdict. */
export interface ReviewCounts {
  /** The ledger lines examined. */
  readonly ledgerLines: number;
  /** The ledger lines that matched a change, in ledger order. */
  readonly matchedLines: number;
  /** The distinct changed files in the diff summary. */
  readonly changedFiles: number;
  /** How many findings are `unmatched-ledger-line`. */
  readonly unmatchedLedgerLines: number;
  /** How many findings are `unplanned-change`. */
  readonly unplannedChanges: number;
}

/** The gate's report: the verdict, why, every finding, and the numbers behind them. */
export interface ReviewReport {
  /** `pass` when there is no finding, `review-required` otherwise. */
  readonly verdict: ReviewVerdict;
  /** One sentence saying why the verdict is what it is. */
  readonly reason: string;
  /** Every finding, `unmatched-ledger-line` first in ledger order, then `unplanned-change` in
   *  diff order. Empty when the verdict is `pass`. */
  readonly findings: readonly ReviewFinding[];
  /** The ids of the ledger lines that matched a change, in ledger order. */
  readonly matched: readonly string[];
  /** The numbers behind the verdict. */
  readonly counts: ReviewCounts;
}

/** A repository-relative path as the gate compares it: backslashes as slashes, and the empty and
 *  `.` segments dropped. `./src//a.ts` and `src\a.ts` are both `src/a.ts`. `..` is kept as it is:
 *  the gate does not resolve a path against anything. */
export function normalizeRepoPath(path: string): string {
  return path
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .join("/");
}

/** The lines of a span, or `null` when the span is the whole file or is not a line span. */
function spanRange(span: string): ChangedRange | null {
  const lines = spanStartEnd(span);
  return lines === null ? null : { start: lines.start, end: lines.end };
}

/** Whether two runs of lines share at least one line. */
export function rangesOverlap(a: ChangedRange, b: ChangedRange): boolean {
  return a.start <= b.end && b.start <= a.end;
}

/** One range as the text the report uses: `12` for one line, `12-20` for a run. */
export function formatRange(range: ChangedRange): string {
  return range.start === range.end ? `${range.start}` : `${range.start}-${range.end}`;
}

/** A range as the gate reads it: the start clamped to 1, whole numbers, or `null` when it names no
 *  line at all (`end` before `start`, or a value that is not a finite number). */
function readableRange(range: ChangedRange): ChangedRange | null {
  if (!Number.isFinite(range.start) || !Number.isFinite(range.end)) return null;
  const start = Math.max(1, Math.trunc(range.start));
  const end = Math.trunc(range.end);
  return end < start ? null : { start, end };
}

/** The ranges sorted by start and merged where they touch or overlap: `1-5` and `6-10` become
 *  `1-10`. The input is not changed, and a range that names no line is dropped. */
export function mergeRanges(ranges: readonly ChangedRange[]): ChangedRange[] {
  const readable: ChangedRange[] = [];
  for (const range of ranges) {
    const one = readableRange(range);
    if (one !== null) readable.push(one);
  }
  readable.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: ChangedRange[] = [];
  for (const range of readable) {
    const last = merged[merged.length - 1];
    if (last !== undefined && range.start <= last.end + 1) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }
  return merged;
}

/** What is left of `ranges` once `covered` is taken out of it: the runs of lines that no range of
 *  `covered` touches. Both sides are merged first, so the result is sorted, disjoint and holds no
 *  run of one line it could join to its neighbour. */
export function subtractRanges(
  ranges: readonly ChangedRange[],
  covered: readonly ChangedRange[],
): ChangedRange[] {
  const coveredMerged = mergeRanges(covered);
  const rest: ChangedRange[] = [];
  for (const range of mergeRanges(ranges)) {
    let cursor = range.start;
    for (const hole of coveredMerged) {
      if (hole.end < cursor) continue;
      if (hole.start > range.end) break;
      if (hole.start > cursor) rest.push({ start: cursor, end: hole.start - 1 });
      cursor = Math.max(cursor, hole.end + 1);
      if (cursor > range.end) break;
    }
    if (cursor <= range.end) rest.push({ start: cursor, end: range.end });
  }
  return rest;
}

/** A ledger line's span as the gate reads it. `wholeFile` is the span `*`; `ranges` is the line
 *  span; both are empty when the span is not a valid span. */
interface ReadSpan {
  readonly wholeFile: boolean;
  readonly ranges: readonly ChangedRange[];
}

/** The span of one ledger line, as the gate reads it. */
function readSpan(entry: LedgerEntry): ReadSpan {
  if (entry.span === LEDGER_SPAN_WHOLE_FILE) return { wholeFile: true, ranges: [] };
  const range = spanRange(entry.span);
  return range === null ? { wholeFile: false, ranges: [] } : { wholeFile: false, ranges: [range] };
}

/** The diff summary as the gate reads it: one merged range list per normalized path, the paths in
 *  the order the diff summary first lists them. Two entries for the same path are one file. */
function readDiff(diff: readonly ChangedFile[]): Map<string, ChangedRange[]> {
  const byPath = new Map<string, ChangedRange[]>();
  for (const file of diff) {
    const path = normalizeRepoPath(file.path);
    const ranges = byPath.get(path);
    if (ranges === undefined) byPath.set(path, [...file.ranges]);
    else ranges.push(...file.ranges);
  }
  for (const [path, ranges] of byPath) byPath.set(path, mergeRanges(ranges));
  return byPath;
}

/** What the ledger covers of one file: `wholeFile` when a line names the whole file, otherwise the
 *  merged line spans. `null` when no ledger line names the file at all. */
interface FileCoverage {
  readonly wholeFile: boolean;
  readonly ranges: readonly ChangedRange[];
}

/** The coverage the ledger gives every file it names, by normalized path. */
function readCoverage(ledger: ProgressLedger): Map<string, FileCoverage> {
  const coverage = new Map<string, FileCoverage>();
  for (const entry of ledger.entries) {
    const path = normalizeRepoPath(entry.file);
    const span = readSpan(entry);
    const current = coverage.get(path);
    if (span.wholeFile) {
      coverage.set(path, { wholeFile: true, ranges: [] });
    } else if (current === undefined) {
      coverage.set(path, { wholeFile: false, ranges: span.ranges });
    } else if (!current.wholeFile) {
      coverage.set(path, { wholeFile: false, ranges: [...current.ranges, ...span.ranges] });
    }
  }
  for (const [path, one] of coverage) {
    coverage.set(path, { wholeFile: one.wholeFile, ranges: mergeRanges(one.ranges) });
  }
  return coverage;
}

/** One sentence saying what was seen and what to write instead, for a ledger line the diff does
 *  not show. */
function unmatchedReason(entry: LedgerEntry, ranges: readonly ChangedRange[] | undefined): string {
  if (ranges === undefined) {
    return (
      `Ledger line ${entry.id} names ${entry.file} but the diff changes no such file. ` +
      "Apply the planned edit or drop the line with a reason in its note."
    );
  }
  if (spanRange(entry.span) === null && entry.span !== LEDGER_SPAN_WHOLE_FILE) {
    return (
      `Ledger line ${entry.id} has the span "${entry.span}" in ${entry.file} and that is not a ` +
      "line span. Write one line, a run of lines or * in the ledger."
    );
  }
  const changed = ranges.length === 0 ? "none of it" : ranges.map(formatRange).join(", ");
  return (
    `Ledger line ${entry.id} claims lines ${entry.span} of ${entry.file} but the diff changes ` +
    `${changed}. Apply the planned edit or drop the line with a reason in its note.`
  );
}

/** One sentence saying why the verdict is what it is. */
function verdictReason(unmatched: number, unplanned: number): string {
  if (unmatched === 0 && unplanned === 0) {
    return "Every ledger line matches a change and every change is covered by a ledger line.";
  }
  const parts: string[] = [];
  if (unmatched > 0) {
    parts.push(
      unmatched === 1
        ? "1 ledger line claims a change the diff does not show"
        : `${unmatched} ledger lines claim a change the diff does not show`,
    );
  }
  if (unplanned > 0) {
    parts.push(
      unplanned === 1
        ? "1 change is not covered by a ledger line"
        : `${unplanned} changes are not covered by a ledger line`,
    );
  }
  const joined = parts.length === 1 ? parts[0] : `${parts[0] ?? ""} and ${parts[1] ?? ""}`;
  return `The ledger and the diff disagree: ${joined}.`;
}

/** Apply the review gate rule: compare a ledger with a diff summary and report every ledger line
 *  whose file or span the diff does not show changed, every change no ledger line covers, and the
 *  verdict — `pass` when there is no finding at all, `review-required` otherwise.
 *
 *  Pure and deterministic: the same ledger and the same diff summary give the same report, field
 *  for field, and the inputs are not changed. Findings are ordered `unmatched-ledger-line` first,
 *  in ledger order, then `unplanned-change`, in diff order (files in the order the diff summary
 *  lists them, uncovered ranges ascending). */
export function reviewLedger(ledger: ProgressLedger, diff: readonly ChangedFile[]): ReviewReport {
  const changes = readDiff(diff);
  const coverage = readCoverage(ledger);
  const findings: ReviewFinding[] = [];
  const matched: string[] = [];

  for (const entry of ledger.entries) {
    const path = normalizeRepoPath(entry.file);
    const ranges = changes.get(path);
    const span = readSpan(entry);
    if (ranges === undefined) {
      findings.push({
        kind: "unmatched-ledger-line",
        file: entry.file,
        ledgerId: entry.id,
        span: entry.span,
        reason: unmatchedReason(entry, undefined),
      });
      continue;
    }
    if (span.wholeFile) {
      matched.push(entry.id);
      continue;
    }
    if (ranges.some((changed) => span.ranges.some((one) => rangesOverlap(changed, one)))) {
      matched.push(entry.id);
      continue;
    }
    findings.push({
      kind: "unmatched-ledger-line",
      file: entry.file,
      ledgerId: entry.id,
      span: entry.span,
      reason: unmatchedReason(entry, ranges),
    });
  }

  for (const [path, ranges] of changes) {
    const covered = coverage.get(path);
    if (covered === undefined) {
      findings.push({
        kind: "unplanned-change",
        file: path,
        ledgerId: null,
        span: null,
        reason:
          `${path} is changed but no ledger line names the file. ` +
          "Add a ledger line for the file before the edit.",
      });
      continue;
    }
    if (covered.wholeFile) continue;
    for (const uncovered of subtractRanges(ranges, covered.ranges)) {
      findings.push({
        kind: "unplanned-change",
        file: path,
        ledgerId: null,
        span: formatRange(uncovered),
        reason:
          `${path} lines ${formatRange(uncovered)} are changed but no ledger line covers them. ` +
          "Add a ledger line for the range or widen the span of the line that owns the file.",
      });
    }
  }

  const unmatchedLedgerLines = findings.filter((one) => one.kind === "unmatched-ledger-line").length;
  const unplannedChanges = findings.length - unmatchedLedgerLines;
  const verdict: ReviewVerdict = findings.length === 0 ? "pass" : "review-required";

  return {
    verdict,
    reason: verdictReason(unmatchedLedgerLines, unplannedChanges),
    findings,
    matched,
    counts: {
      ledgerLines: ledger.entries.length,
      matchedLines: matched.length,
      changedFiles: changes.size,
      unmatchedLedgerLines,
      unplannedChanges,
    },
  };
}

/** Whether the report's verdict is `pass`. */
export function isReviewPass(report: ReviewReport): boolean {
  return report.verdict === "pass";
}

/** The findings of one kind, in report order. */
export function findingsOfKind(report: ReviewReport, kind: ReviewFindingKind): ReviewFinding[] {
  return report.findings.filter((one) => one.kind === kind);
}
