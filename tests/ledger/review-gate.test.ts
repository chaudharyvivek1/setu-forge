/** WP-113 acceptance — the ledger review gate: the rule for unmatched changes.
 *
 * The acceptance test `ledger: review gate for unmatched changes` drives the module over the
 * fixtures in `tests/fixtures/ledger-review/`: it reads the ledger of this work package
 * (`wp-113.ledger`), checks that a diff summary matching it passes, that an unplanned change is
 * flagged, and that a ledger line with no matching change is flagged. It checks the verdict, the
 * finding's kind, file, line, span and reason, and that the same inputs give the same report.
 *
 * The tests after it cover the parts of the rule one at a time: the whole-file span, a match by
 * overlap and the uncovered lines that match leaves, one finding per uncovered run, a changed
 * file with no ledger line, path normalization, an invalid span, a changed file with no ranges, a
 * line still in the planned state, the empty ledger and the empty diff, the order and the count
 * of the findings, the helpers and determinism.
 *
 * Plan: LONG-016 / 11-long-tasks/progress-ledger.md — "a reviewer reads the ledger and the AST
 * diff side by side and sees the difference in one pass." LONG-020 /
 * 11-long-tasks/patch-review-gate.md — "every change maps to a ledger line ... no file outside
 * the ledger was touched ... a fixed rule set, so its verdict is reproducible and auditable."
 * LONG-019 / verification-gates.md, LONG-005 / half-done-edits.md, LONG-012 / wrong-file.md.
 * WP-113 (Ledger: review gate rule for unmatched changes).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { LedgerEntry, ProgressLedger } from "../../process/ledger/format.js";
import { parseLedger } from "../../process/ledger/writer.js";
import {
  REVIEW_FINDING_KINDS,
  REVIEW_VERDICTS,
  findingsOfKind,
  formatRange,
  isReviewPass,
  mergeRanges,
  normalizeRepoPath,
  rangesOverlap,
  reviewLedger,
  subtractRanges,
  type ChangedFile,
  type ChangedRange,
  type ReviewReport,
} from "../../process/ledger/review-gate.js";

/** The compiled test runs from dist/tests/ledger, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "ledger-review");

/** Read one fixture of `tests/fixtures/ledger-review/`. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** One diff summary fixture, as its list of changed files. */
function diffFixture(name: string): readonly ChangedFile[] {
  const parsed = JSON.parse(fixture(name)) as { readonly files: readonly ChangedFile[] };
  return parsed.files;
}

/** A ledger line to start a case from: `L1` on `src/a.ts`, lines 1-10, check `npm test`, planned. */
function entry(overrides: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id: "L1",
    file: "src/a.ts",
    span: "1-10",
    expectedCheck: "npm test",
    status: "planned",
    note: "",
    ...overrides,
  };
}

/** A ledger of the given lines. */
function ledgerOf(...entries: readonly LedgerEntry[]): ProgressLedger {
  return { entries };
}

/** One changed file with the given ranges as `start-end` pairs. */
function changed(path: string, ...ranges: readonly (readonly [number, number])[]): ChangedFile {
  return { path, ranges: ranges.map(([start, end]) => ({ start, end })) };
}

/** The spans the `unplanned-change` findings name, in report order. */
function unplannedSpans(report: ReviewReport): readonly (string | null)[] {
  return findingsOfKind(report, "unplanned-change").map((one) => one.span);
}

test("ledger: review gate for unmatched changes", () => {
  const ledger = parseLedger(fixture("wp-113.ledger"));
  assert.equal(ledger.entries.length, 3);

  // A matching ledger and diff passes: every line matches a change and every change is covered.
  const matching = diffFixture("matching.diff.json");
  const pass = reviewLedger(ledger, matching);
  assert.equal(pass.verdict, "pass");
  assert.equal(isReviewPass(pass), true);
  assert.deepEqual(pass.findings, []);
  assert.deepEqual(pass.matched, ["L1", "L2", "L3"]);
  assert.equal(
    pass.reason,
    "Every ledger line matches a change and every change is covered by a ledger line.",
  );
  assert.deepEqual(pass.counts, {
    ledgerLines: 3,
    matchedLines: 3,
    changedFiles: 3,
    unmatchedLedgerLines: 0,
    unplannedChanges: 0,
  });

  // An unplanned change is flagged: a changed file no ledger line names, and a changed run of
  // lines inside a file the ledger does name but no line covers.
  const unplanned = reviewLedger(ledger, diffFixture("unplanned-change.diff.json"));
  assert.equal(unplanned.verdict, "review-required");
  assert.equal(isReviewPass(unplanned), false);
  assert.deepEqual(unplanned.matched, ["L1", "L2", "L3"]);
  assert.deepEqual(unplannedSpans(unplanned), ["426-450", null]);
  // The findings are in diff order: the range in the file the ledger names comes first, then the
  // file no ledger line names.
  const extraRange = findingsOfKind(unplanned, "unplanned-change")[0];
  assert.deepEqual(extraRange, {
    kind: "unplanned-change",
    file: "process/ledger/review-gate.ts",
    ledgerId: null,
    span: "426-450",
    reason:
      "process/ledger/review-gate.ts lines 426-450 are changed but no ledger line covers them. " +
      "Add a ledger line for the range or widen the span of the line that owns the file.",
  });
  const extraFile = findingsOfKind(unplanned, "unplanned-change")[1];
  assert.deepEqual(extraFile, {
    kind: "unplanned-change",
    file: "src/cli.ts",
    ledgerId: null,
    span: null,
    reason:
      "src/cli.ts is changed but no ledger line names the file. " +
      "Add a ledger line for the file before the edit.",
  });
  assert.equal(unplanned.findings.length, 2);
  assert.deepEqual(unplanned.counts, {
    ledgerLines: 3,
    matchedLines: 3,
    changedFiles: 4,
    unmatchedLedgerLines: 0,
    unplannedChanges: 2,
  });

  // A ledger line with no matching change is flagged: the diff changes the first file only, so
  // the lines for the test and for the fixtures claim an edit that did not happen.
  const unmatched = reviewLedger(ledger, diffFixture("unmatched-line.diff.json"));
  assert.equal(unmatched.verdict, "review-required");
  assert.deepEqual(unmatched.matched, ["L1"]);
  assert.deepEqual(
    findingsOfKind(unmatched, "unmatched-ledger-line").map((one) => one.ledgerId),
    ["L2", "L3"],
  );
  assert.equal(findingsOfKind(unmatched, "unplanned-change").length, 0);
  assert.deepEqual(findingsOfKind(unmatched, "unmatched-ledger-line")[0], {
    kind: "unmatched-ledger-line",
    file: "tests/ledger/review-gate.test.ts",
    ledgerId: "L2",
    span: "1-482",
    reason:
      "Ledger line L2 names tests/ledger/review-gate.test.ts but the diff changes no such file. " +
      "Apply the planned edit or drop the line with a reason in its note.",
  });
  assert.deepEqual(findingsOfKind(unmatched, "unmatched-ledger-line")[1], {
    kind: "unmatched-ledger-line",
    file: "tests/fixtures/ledger-review/wp-113.ledger",
    ledgerId: "L3",
    span: "*",
    reason:
      "Ledger line L3 names tests/fixtures/ledger-review/wp-113.ledger but the diff changes " +
      "no such file. Apply the planned edit or drop the line with a reason in its note.",
  });
  assert.equal(
    unmatched.reason,
    "The ledger and the diff disagree: 2 ledger lines claim a change the diff does not show.",
  );

  // Deterministic: the same ledger and the same diff give the same report, field for field.
  assert.deepEqual(reviewLedger(ledger, matching), pass);
  assert.equal(JSON.stringify(reviewLedger(ledger, matching)), JSON.stringify(pass));
  assert.deepEqual(reviewLedger(ledger, diffFixture("unplanned-change.diff.json")), unplanned);
  assert.deepEqual(reviewLedger(ledger, diffFixture("unmatched-line.diff.json")), unmatched);
});

test("ledger review gate: the whole-file span matches any change to the file", () => {
  const ledger = ledgerOf(entry({ span: "*" }));
  const report = reviewLedger(ledger, [changed("src/a.ts", [37, 40])]);
  assert.equal(report.verdict, "pass");
  assert.deepEqual(report.matched, ["L1"]);

  // The whole-file span covers every changed range in the file, so nothing is unplanned either.
  const wide = reviewLedger(ledger, [changed("src/a.ts", [1, 5], [90, 120])]);
  assert.equal(wide.verdict, "pass");
  assert.deepEqual(wide.findings, []);

  // A file the diff does not name at all is still an unmatched line.
  const absent = reviewLedger(ledger, [changed("src/b.ts", [1, 5])]);
  assert.equal(absent.verdict, "review-required");
  assert.deepEqual(
    absent.findings.map((one) => [one.kind, one.ledgerId, one.file]),
    [
      ["unmatched-ledger-line", "L1", "src/a.ts"],
      ["unplanned-change", null, "src/b.ts"],
    ],
  );
});

test("ledger review gate: a line matches on overlap and the rest of the change is unplanned", () => {
  // The line claims lines 10-20; the diff changes 18-25. They overlap, so the line matches, and
  // lines 21-25 are a change no ledger span covers.
  const report = reviewLedger(ledgerOf(entry({ span: "10-20" })), [changed("src/a.ts", [18, 25])]);
  assert.deepEqual(report.matched, ["L1"]);
  assert.equal(report.verdict, "review-required");
  assert.deepEqual(unplannedSpans(report), ["21-25"]);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0]?.kind, "unplanned-change");
  assert.equal(report.findings[0]?.ledgerId, null);

  // Touching the span at one line is a match; a gap of one line is not.
  assert.deepEqual(reviewLedger(ledgerOf(entry({ span: "10-20" })), [changed("src/a.ts", [20, 20])]).matched, [
    "L1",
  ]);
  const apart = reviewLedger(ledgerOf(entry({ span: "10-20" })), [changed("src/a.ts", [21, 30])]);
  assert.deepEqual(apart.matched, []);
  assert.equal(apart.findings.length, 2);
  assert.deepEqual(
    apart.findings.map((one) => one.kind),
    ["unmatched-ledger-line", "unplanned-change"],
  );
});

test("ledger review gate: a changed file with no ledger line is one finding for the file", () => {
  const report = reviewLedger(ledgerOf(entry()), [changed("src/a.ts", [1, 10]), changed("src/b.ts", [3, 9], [40, 44])]);
  assert.equal(report.verdict, "review-required");
  assert.equal(report.findings.length, 1);
  assert.deepEqual(report.findings[0], {
    kind: "unplanned-change",
    file: "src/b.ts",
    ledgerId: null,
    span: null,
    reason:
      "src/b.ts is changed but no ledger line names the file. " +
      "Add a ledger line for the file before the edit.",
  });
  assert.equal(report.counts.changedFiles, 2);
  assert.equal(report.counts.unplannedChanges, 1);
});

test("ledger review gate: one finding per uncovered run of changed lines", () => {
  const report = reviewLedger(ledgerOf(entry({ span: "1-10" })), [
    changed("src/a.ts", [1, 5], [20, 30], [40, 40]),
  ]);
  assert.deepEqual(report.matched, ["L1"]);
  assert.deepEqual(unplannedSpans(report), ["20-30", "40"]);

  // Two ledger lines in one file cover both runs: nothing is left over.
  const two = ledgerOf(entry({ id: "L1", span: "1-10" }), entry({ id: "L2", span: "20-30" }));
  const covered = reviewLedger(two, [changed("src/a.ts", [1, 5], [20, 30], [40, 40])]);
  assert.deepEqual(covered.matched, ["L1", "L2"]);
  assert.deepEqual(unplannedSpans(covered), ["40"]);

  // The findings are listed by file in diff order and, within a file, by range ascending.
  const many = reviewLedger(ledgerOf(entry()), [
    changed("src/z.ts", [1, 2]),
    changed("src/a.ts", [50, 60], [20, 30]),
  ]);
  assert.deepEqual(
    many.findings.map((one) => [one.file, one.span]),
    [
      ["src/a.ts", "1-10"],
      ["src/z.ts", null],
      ["src/a.ts", "20-30"],
      ["src/a.ts", "50-60"],
    ],
  );
});

test("ledger review gate: ranges are merged before coverage is measured", () => {
  // Two touching ranges are one run: 1-5 and 6-10 leave nothing uncovered in a 1-10 span.
  const touching = reviewLedger(ledgerOf(entry()), [changed("src/a.ts", [1, 5], [6, 10])]);
  assert.equal(touching.verdict, "pass");

  // Overlapping ranges merge too, and the order they are given in does not matter.
  const overlapping = reviewLedger(ledgerOf(entry({ span: "1-20" })), [
    changed("src/a.ts", [8, 12], [1, 9], [11, 20]),
  ]);
  assert.equal(overlapping.verdict, "pass");

  // Two diff entries for the same path are one file: the ranges join and the file is counted once.
  const twice = reviewLedger(ledgerOf(entry({ span: "1-30" })), [
    changed("src/a.ts", [1, 10]),
    changed("./src/a.ts", [11, 30]),
  ]);
  assert.equal(twice.verdict, "pass");
  assert.equal(twice.counts.changedFiles, 1);
});

test("ledger review gate: paths are compared normalized and reported as written", () => {
  const ledger = ledgerOf(entry({ file: "./src/a.ts" }));
  const report = reviewLedger(ledger, [changed("src\\a.ts", [1, 10])]);
  assert.equal(report.verdict, "pass");

  // The finding keeps the ledger's own spelling, so the reviewer sees what the ledger wrote.
  const missing = reviewLedger(ledger, [changed("src/b.ts", [1, 10])]);
  assert.equal(missing.findings[0]?.file, "./src/a.ts");

  assert.equal(normalizeRepoPath("./src//a.ts"), "src/a.ts");
  assert.equal(normalizeRepoPath("process\\ledger\\a.ts"), "process/ledger/a.ts");
  assert.equal(normalizeRepoPath("/src/a.ts"), "src/a.ts");
  assert.equal(normalizeRepoPath("src/a.ts"), "src/a.ts");
  // `..` is not resolved: the gate compares paths, it does not resolve them.
  assert.equal(normalizeRepoPath("src/../a.ts"), "src/../a.ts");
});

test("ledger review gate: a span that is not a line span matches nothing", () => {
  const report = reviewLedger(ledgerOf(entry({ span: "10-5" })), [changed("src/a.ts", [1, 10])]);
  assert.equal(report.verdict, "review-required");
  assert.deepEqual(report.matched, []);
  const line = findingsOfKind(report, "unmatched-ledger-line")[0];
  assert.equal(line?.ledgerId, "L1");
  assert.equal(line?.span, "10-5");
  assert.equal(
    line?.reason,
    "Ledger line L1 has the span \"10-5\" in src/a.ts and that is not a line span. " +
      "Write one line, a run of lines or * in the ledger.",
  );
  // The line covers nothing, so the change it named is unplanned as well.
  assert.deepEqual(unplannedSpans(report), ["1-10"]);
});

test("ledger review gate: a changed file with no line ranges", () => {
  // A file the diff names as changed with no line information matches a whole-file span only.
  const lineSpan = reviewLedger(ledgerOf(entry()), [changed("src/a.ts")]);
  assert.equal(lineSpan.verdict, "review-required");
  const finding = lineSpan.findings[0];
  assert.equal(finding?.kind, "unmatched-ledger-line");
  assert.equal(
    finding?.reason,
    "Ledger line L1 claims lines 1-10 of src/a.ts but the diff changes none of it. " +
      "Apply the planned edit or drop the line with a reason in its note.",
  );
  assert.equal(lineSpan.findings.length, 1);

  const wholeFile = reviewLedger(ledgerOf(entry({ span: "*" })), [changed("src/a.ts")]);
  assert.equal(wholeFile.verdict, "pass");
});

test("ledger review gate: a line still in the planned state is checked like any other", () => {
  const ledger = ledgerOf(entry({ id: "L1", status: "planned" }), entry({ id: "L2", status: "verified", span: "20-30" }));
  const report = reviewLedger(ledger, [changed("src/a.ts", [1, 10])]);
  assert.deepEqual(report.matched, ["L1"]);
  assert.deepEqual(
    findingsOfKind(report, "unmatched-ledger-line").map((one) => one.ledgerId),
    ["L2"],
  );
});

/** The spans of the findings of a report that has no unmatched line, in report order. */
function oneSpans(report: ReviewReport): readonly (string | null)[] {
  return report.findings.map((one) => one.span);
}

test("ledger review gate: an empty ledger and an empty diff", () => {
  assert.deepEqual(reviewLedger(ledgerOf(), []), {
    verdict: "pass",
    reason: "Every ledger line matches a change and every change is covered by a ledger line.",
    findings: [],
    matched: [],
    counts: {
      ledgerLines: 0,
      matchedLines: 0,
      changedFiles: 0,
      unmatchedLedgerLines: 0,
      unplannedChanges: 0,
    },
  });

  // A change with no ledger at all is one unplanned-change finding.
  const one = reviewLedger(ledgerOf(), [changed("src/a.ts", [1, 4])]);
  assert.equal(one.verdict, "review-required");
  assert.deepEqual(oneSpans(one), [null]);
  assert.equal(one.reason, "The ledger and the diff disagree: 1 change is not covered by a ledger line.");
});

test("ledger review gate: findings are ordered, counted and explained", () => {
  const ledger = ledgerOf(
    entry({ id: "L1", file: "src/a.ts", span: "1-10" }),
    entry({ id: "L2", file: "src/gone.ts", span: "1-5" }),
    entry({ id: "L3", file: "src/b.ts", span: "40-50" }),
  );
  const report = reviewLedger(ledger, [changed("src/a.ts", [1, 10]), changed("src/b.ts", [1, 10]), changed("src/c.ts", [7, 9])]);

  // Unmatched ledger lines first, in ledger order, then the unplanned changes in diff order.
  assert.deepEqual(
    report.findings.map((one) => [one.kind, one.ledgerId, one.file, one.span]),
    [
      ["unmatched-ledger-line", "L2", "src/gone.ts", "1-5"],
      ["unmatched-ledger-line", "L3", "src/b.ts", "40-50"],
      ["unplanned-change", null, "src/b.ts", "1-10"],
      ["unplanned-change", null, "src/c.ts", null],
    ],
  );
  assert.deepEqual(report.matched, ["L1"]);
  assert.deepEqual(report.counts, {
    ledgerLines: 3,
    matchedLines: 1,
    changedFiles: 3,
    unmatchedLedgerLines: 2,
    unplannedChanges: 2,
  });
  assert.equal(
    report.reason,
    "The ledger and the diff disagree: 2 ledger lines claim a change the diff does not show " +
      "and 2 changes are not covered by a ledger line.",
  );

  // One of each: the reason names both sides.
  const both = reviewLedger(ledgerOf(entry({ file: "src/gone.ts" })), [changed("src/b.ts", [1, 5])]);
  assert.equal(
    both.reason,
    "The ledger and the diff disagree: 1 ledger line claims a change the diff does not show " +
      "and 1 change is not covered by a ledger line.",
  );

  // The report's own surface: the kinds, the verdicts, and the two helpers.
  assert.deepEqual(REVIEW_FINDING_KINDS, ["unmatched-ledger-line", "unplanned-change"]);
  assert.deepEqual(REVIEW_VERDICTS, ["pass", "review-required"]);
  assert.equal(findingsOfKind(report, "unmatched-ledger-line").length, 2);
  assert.equal(findingsOfKind(report, "unplanned-change").length, 2);
  assert.equal(findingsOfKind(reviewLedger(ledgerOf(), []), "unplanned-change").length, 0);
  assert.equal(isReviewPass(reviewLedger(ledgerOf(), [])), true);
  assert.equal(isReviewPass(report), false);
});

test("ledger review gate: the range helpers", () => {
  assert.equal(rangesOverlap({ start: 1, end: 10 }, { start: 10, end: 20 }), true);
  assert.equal(rangesOverlap({ start: 1, end: 10 }, { start: 11, end: 20 }), false);
  assert.equal(rangesOverlap({ start: 5, end: 5 }, { start: 5, end: 5 }), true);

  assert.deepEqual(mergeRanges([]), []);
  assert.deepEqual(mergeRanges([{ start: 5, end: 6 }, { start: 1, end: 2 }]), [
    { start: 1, end: 2 },
    { start: 5, end: 6 },
  ]);
  assert.deepEqual(mergeRanges([{ start: 1, end: 5 }, { start: 6, end: 10 }]), [{ start: 1, end: 10 }]);
  assert.deepEqual(mergeRanges([{ start: 1, end: 10 }, { start: 3, end: 4 }]), [{ start: 1, end: 10 }]);
  // A range that names no line is dropped, and a start below 1 is clamped to 1.
  assert.deepEqual(mergeRanges([{ start: 5, end: 2 }, { start: 0, end: 3 }]), [{ start: 1, end: 3 }]);

  const covered: readonly ChangedRange[] = [{ start: 10, end: 20 }];
  assert.deepEqual(subtractRanges([{ start: 1, end: 30 }], covered), [
    { start: 1, end: 9 },
    { start: 21, end: 30 },
  ]);
  assert.deepEqual(subtractRanges([{ start: 10, end: 20 }], covered), []);
  assert.deepEqual(subtractRanges([{ start: 1, end: 5 }], covered), [{ start: 1, end: 5 }]);
  assert.deepEqual(subtractRanges([{ start: 15, end: 15 }], covered), []);
  assert.deepEqual(subtractRanges([], covered), []);

  assert.equal(formatRange({ start: 7, end: 7 }), "7");
  assert.equal(formatRange({ start: 7, end: 9 }), "7-9");
});

test("ledger review gate: the rule does not change its inputs", () => {
  const ledger = ledgerOf(entry({ file: "src/a.ts" }), entry({ id: "L2", file: "src/b.ts" }));
  const diff: ChangedFile[] = [changed("src/b.ts", [20, 30], [1, 5]), changed("src/c.ts", [3, 4])];
  const ledgerBefore = JSON.stringify(ledger);
  const diffBefore = JSON.stringify(diff);

  const first = reviewLedger(ledger, diff);
  const second = reviewLedger(ledger, diff);
  assert.equal(JSON.stringify(ledger), ledgerBefore);
  assert.equal(JSON.stringify(diff), diffBefore);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
});
