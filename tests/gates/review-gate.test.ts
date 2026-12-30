/** WP-121 acceptance test — the review gate and its verdict record.
 *
 * Plan: `docs/setu-plan/11-long-tasks/verification-gates.md` — "A gate is a check that must pass
 * before the next step starts. There are four: compile, ledger match, affected tests, and the
 * review gate for a patch that changes behaviour." and "A gate that fails stops the task. The
 * stop is the point: a long task that continues after a failed gate is how a small mistake
 * becomes a large one." `docs/setu-plan/11-long-tasks/patch-review-gate.md` — "The gate is a
 * tool with a fixed rule set, so its verdict is reproducible and auditable."
 *
 * Sections:
 *   1. "gates: review gate verdict record" — the acceptance test: a matching ledger and diff
 *      pass the gate and the verdict record round-trips, an unplanned change fails the gate with
 *      evidence, and the verdict record validates;
 *   2. the rule the gate applies: the gate is `reviewLedger` and nothing else — its report is
 *      the rule's report, its ok is the rule's verdict, an unmatched ledger line fails it too;
 *   3. the record: the fields, the order, the optional keys, the copy of the findings, and the
 *      options the record refuses;
 *   4. render and parse: the deterministic text, the round-trip, and every way a value that is
 *      not a verdict record is refused;
 *   5. the gate in the runner: the name, the stop, the report text, and a gate run twice.
 *
 * The fixtures live in tests/fixtures/gates-review/: `wp-121.ledger` (the ledger this work
 * package plans, three lines), `matching.diff.json` (a diff summary that matches it line for
 * line), `unplanned.diff.json` (the same, plus a change to `src/cli.ts` that no ledger line
 * covers), `unplanned-range.diff.json` (the same, plus a change to lines 600-620 of the source
 * file, outside the span `L1` claims), `unmatched.diff.json` (only the source file changed, so
 * two ledger lines are unmatched), and the two stored verdict records `verdict-pass.json` and
 * `verdict-review-required.json`, the text `renderReviewVerdict` writes for the two runs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  REVIEW_FINDING_FIELDS,
  REVIEW_GATE_NAME,
  REVIEW_VERDICT_BAD_FIELD,
  REVIEW_VERDICT_BAD_JSON,
  REVIEW_VERDICT_INCONSISTENT,
  REVIEW_VERDICT_OPTIONAL_FIELDS,
  REVIEW_VERDICT_REQUIRED_FIELDS,
  REVIEW_VERDICT_UNKNOWN_KEY,
  ReviewVerdictError,
  createReviewGate,
  parseReviewVerdict,
  recordReviewVerdict,
  renderReviewVerdict,
  reviewGateResult,
  validateReviewVerdict,
  type ReviewVerdictRecord,
} from "../../process/gates/review-gate.js";
import { formatGateReport, runGates, type Gate, type GateOutcome } from "../../process/gates/runner.js";
import type { ProgressLedger } from "../../process/ledger/format.js";
import {
  reviewLedger,
  type ChangedFile,
  type ReviewFinding,
  type ReviewReport,
} from "../../process/ledger/review-gate.js";
import { parseLedger } from "../../process/ledger/writer.js";

/** The compiled test runs from dist/tests/gates, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "gates-review");

function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The ledger this work package plans, as the fixtures write it. */
const LEDGER: ProgressLedger = parseLedger(fixture("wp-121.ledger"));

/** One diff summary fixture: the JSON the fixtures write, as the rule's `ChangedFile[]`. */
function diffFixture(name: string): ChangedFile[] {
  const parsed = JSON.parse(fixture(name)) as { files: ChangedFile[] };
  return parsed.files;
}

const MATCHING_DIFF: readonly ChangedFile[] = diffFixture("matching.diff.json");
const UNPLANNED_DIFF: readonly ChangedFile[] = diffFixture("unplanned.diff.json");
const UNPLANNED_RANGE_DIFF: readonly ChangedFile[] = diffFixture("unplanned-range.diff.json");
const UNMATCHED_DIFF: readonly ChangedFile[] = diffFixture("unmatched.diff.json");

/** The clock the records of this test are stamped with, so the text is reproducible. */
const AT = "2026-12-25T00:00:00.000Z";
const BY = "long-task-owner";
const NOTE = "WP-121 acceptance";

/** A gate that always passes, to run before the review gate. */
const PASSING_GATE: Gate = {
  name: "compile",
  run: (): GateOutcome => ({ ok: true, evidence: [] }),
};

/** A gate that records whether the runner reached it, to see the stop after a failed gate. */
function probeGate(name: string, reached: string[]): Gate {
  return {
    name,
    run: (): GateOutcome => {
      reached.push(name);
      return { ok: true, evidence: [] };
    },
  };
}

/** A report with one finding and `pass` for its verdict: a report the rule never makes. */
function inconsistentReport(): ReviewReport {
  const report = reviewLedger(LEDGER, UNPLANNED_DIFF);
  return { ...report, verdict: "pass" };
}

/** The finding of a record as it is written, for a key-order check. */
function findingKeys(finding: ReviewFinding): string[] {
  return Object.keys(finding);
}

// 1. The acceptance test.

test("gates: review gate verdict record", () => {
  // A matching ledger and diff passes the gate.
  const gate = createReviewGate({ ledger: LEDGER, diff: MATCHING_DIFF, at: AT, by: BY, note: NOTE });
  assert.equal(gate.name, REVIEW_GATE_NAME);
  assert.equal(gate.name, "review");

  const report = runGates([gate], { now: () => 0 });
  assert.equal(report.ok, true);
  assert.equal(report.failedGate, null);
  assert.equal(report.entries.length, 1);
  const entry = report.entries[0];
  assert.equal(entry?.name, "review");
  assert.equal(entry?.status, "pass");
  assert.deepEqual(entry?.evidence, [
    "verdict: pass (3 of 3 ledger lines matched, 3 changed files)",
  ]);

  // The verdict record round-trips: render, parse, render again.
  const result = gate.run();
  assert.equal(result.ok, true);
  assert.equal(result.record.verdict, "pass");
  assert.deepEqual(result.record.findings, []);
  assert.deepEqual(result.record, { verdict: "pass", findings: [], at: AT, by: BY, note: NOTE });
  const text = renderReviewVerdict(result.record);
  assert.equal(text, fixture("verdict-pass.json"));
  const back = parseReviewVerdict(text);
  assert.deepEqual(back, result.record);
  assert.equal(renderReviewVerdict(back), text);

  // The verdict record validates — the one just made and the one read back.
  assert.deepEqual(validateReviewVerdict(result.record), { ok: true, issues: [] });
  assert.deepEqual(validateReviewVerdict(back), { ok: true, issues: [] });

  // An unplanned change fails the gate with evidence.
  const failing = createReviewGate({ ledger: LEDGER, diff: UNPLANNED_DIFF, at: AT });
  const failed = runGates([failing], { now: () => 0 });
  assert.equal(failed.ok, false);
  assert.equal(failed.failedGate, "review");
  const failedEntry = failed.entries[0];
  assert.equal(failedEntry?.name, "review");
  assert.equal(failedEntry?.status, "fail");
  assert.deepEqual(failedEntry?.evidence, [
    "unplanned-change: src/cli.ts",
    "verdict: review-required (1 finding: 0 unmatched ledger lines, 1 unplanned change)",
  ]);

  // The record of the failed run is a verdict record too, and it round-trips as well.
  const failedResult = failing.run();
  assert.equal(failedResult.ok, false);
  assert.equal(failedResult.record.verdict, "review-required");
  assert.equal(failedResult.record.findings.length, 1);
  assert.equal(failedResult.record.findings[0]?.kind, "unplanned-change");
  assert.equal(failedResult.record.findings[0]?.file, "src/cli.ts");
  assert.equal(failedResult.record.findings[0]?.ledgerId, null);
  assert.equal(failedResult.record.findings[0]?.span, null);
  assert.equal(validateReviewVerdict(failedResult.record).ok, true);
  const failedText = renderReviewVerdict(failedResult.record);
  assert.equal(failedText, fixture("verdict-review-required.json"));
  assert.deepEqual(parseReviewVerdict(failedText), failedResult.record);
  assert.equal(validateReviewVerdict(parseReviewVerdict(failedText)).ok, true);
});

// 2. The rule the gate applies.

test("gates: the review gate applies the ledger rule and adds none of its own", () => {
  const matching = reviewGateResult({ ledger: LEDGER, diff: MATCHING_DIFF, at: AT });
  const rule = reviewLedger(LEDGER, MATCHING_DIFF);
  assert.deepEqual(matching.report, rule);
  assert.equal(matching.ok, rule.verdict === "pass");
  assert.equal(matching.record.verdict, rule.verdict);
  assert.deepEqual(matching.record.findings, rule.findings);
  assert.deepEqual(matching.evidence, [
    "verdict: pass (3 of 3 ledger lines matched, 3 changed files)",
  ]);

  // An unplanned change: the finding is the rule's finding, word for word.
  const unplanned = reviewGateResult({ ledger: LEDGER, diff: UNPLANNED_DIFF, at: AT });
  assert.equal(unplanned.ok, false);
  assert.equal(unplanned.record.verdict, "review-required");
  assert.deepEqual(unplanned.record.findings, ruleFindings(UNPLANNED_DIFF));
  assert.equal(unplanned.evidence.length, 2);

  // A change to a range no ledger line covers: the finding names the range, and the evidence
  // names it too.
  const range = reviewGateResult({ ledger: LEDGER, diff: UNPLANNED_RANGE_DIFF, at: AT });
  assert.equal(range.ok, false);
  assert.deepEqual(range.record.findings, ruleFindings(UNPLANNED_RANGE_DIFF));
  assert.equal(range.record.findings[0]?.file, "process/gates/review-gate.ts");
  assert.equal(range.record.findings[0]?.span, "600-620");
  assert.deepEqual(range.evidence, [
    "unplanned-change: process/gates/review-gate.ts 600-620",
    "verdict: review-required (1 finding: 0 unmatched ledger lines, 1 unplanned change)",
  ]);
  assert.equal(validateReviewVerdict(range.record).ok, true);

  // An unmatched ledger line fails the gate too, and the evidence names the line.
  const unmatched = reviewGateResult({ ledger: LEDGER, diff: UNMATCHED_DIFF, at: AT });
  assert.equal(unmatched.ok, false);
  assert.equal(unmatched.record.verdict, "review-required");
  assert.equal(unmatched.report.counts.unmatchedLedgerLines, 2);
  assert.equal(unmatched.report.counts.unplannedChanges, 0);
  assert.equal(unmatched.evidence.length, 3);
  const lines = unmatched.evidence;
  assert.match(lines[0] ?? "", /^unmatched-ledger-line L2: tests\/gates\/review-gate\.test\.ts \d+(-\d+)?$/);
  assert.match(lines[1] ?? "", /^unmatched-ledger-line L3: tests\/fixtures\/gates-review\/wp-121\.ledger \*$/);
  assert.equal(
    lines[2],
    "verdict: review-required (2 findings: 2 unmatched ledger lines, 0 unplanned changes)",
  );

  // A ledger line that names a file the diff does not touch is an unmatched line, not a crash.
  const emptyLedger: ProgressLedger = { entries: [] };
  const empty = reviewGateResult({ ledger: emptyLedger, diff: [], at: AT });
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.evidence, ["verdict: pass (0 of 0 ledger lines matched, 0 changed files)"]);
});

/** The rule's findings for a diff summary, straight from `reviewLedger`. */
function ruleFindings(diff: readonly ChangedFile[]): readonly ReviewFinding[] {
  return reviewLedger(LEDGER, diff).findings;
}

// 3. The record.

test("gates: the verdict record carries the verdict, the findings, when, and who", () => {
  const report = reviewLedger(LEDGER, UNPLANNED_DIFF);
  const record = recordReviewVerdict(report, { at: AT, by: BY, note: NOTE });
  assert.deepEqual(record, {
    verdict: "review-required",
    findings: report.findings,
    at: AT,
    by: BY,
    note: NOTE,
  });
  assert.deepEqual(Object.keys(record), ["verdict", "findings", "at", "by", "note"]);
  assert.deepEqual(Object.keys(record), [
    ...REVIEW_VERDICT_REQUIRED_FIELDS,
    ...REVIEW_VERDICT_OPTIONAL_FIELDS,
  ]);
  assert.deepEqual(findingKeys(record.findings[0] as ReviewFinding), [
    ...REVIEW_FINDING_FIELDS,
  ]);

  // The optional keys are absent, not empty, when they were not given.
  const bare = recordReviewVerdict(report, { at: AT });
  assert.deepEqual(Object.keys(bare), ["verdict", "findings", "at"]);
  assert.equal("by" in bare, false);
  assert.equal("note" in bare, false);
  const withBy = recordReviewVerdict(report, { at: AT, by: BY });
  assert.deepEqual(Object.keys(withBy), ["verdict", "findings", "at", "by"]);
  const withNote = recordReviewVerdict(report, { at: AT, note: NOTE });
  assert.deepEqual(Object.keys(withNote), ["verdict", "findings", "at", "note"]);

  // The findings are copied: the record shares nothing with the report.
  assert.notEqual(record.findings, report.findings);
  assert.notEqual(record.findings[0], report.findings[0]);
  assert.deepEqual(record.findings, report.findings);

  // The record is a pure function of the report and the options.
  assert.deepEqual(recordReviewVerdict(report, { at: AT, by: BY, note: NOTE }), record);

  // Without `at` the record is stamped with the current time, as ISO-8601 UTC.
  const now = recordReviewVerdict(report);
  assert.match(now.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(validateReviewVerdict(now).ok, true);

  // The options are checked.
  const badAt = catchVerdictError(() => recordReviewVerdict(report, { at: "2026-12-25 00:00" }));
  assert.equal(badAt.code, REVIEW_VERDICT_BAD_FIELD);
  assert.match(badAt.message, /at/);
  const emptyBy = catchVerdictError(() => recordReviewVerdict(report, { at: AT, by: "  " }));
  assert.equal(emptyBy.code, REVIEW_VERDICT_BAD_FIELD);
  assert.match(emptyBy.message, /by/);
  const emptyNote = catchVerdictError(() => recordReviewVerdict(report, { at: AT, note: "" }));
  assert.equal(emptyNote.code, REVIEW_VERDICT_BAD_FIELD);
  assert.match(emptyNote.message, /note/);

  // A report whose verdict disagrees with its findings is refused, not recorded.
  const bad = catchVerdictError(() => recordReviewVerdict(inconsistentReport(), { at: AT }));
  assert.equal(bad.code, REVIEW_VERDICT_INCONSISTENT);
  assert.match(bad.message, /verdict/);
});

/** Run a function that should throw a `ReviewVerdictError` and answer the error. */
function catchVerdictError(fn: () => unknown): ReviewVerdictError {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof ReviewVerdictError, `expected a ReviewVerdictError, got ${String(error)}`);
    return error;
  }
  assert.fail("expected a ReviewVerdictError, nothing was thrown");
}

// 4. Render and parse.

test("gates: the verdict record renders to a fixed text and parses back", () => {
  const report = reviewLedger(LEDGER, UNPLANNED_DIFF);
  const record = recordReviewVerdict(report, { at: AT, by: BY, note: NOTE });
  const text = renderReviewVerdict(record);

  // Deterministic: the same record renders to the same bytes, every time.
  assert.equal(renderReviewVerdict(record), text);
  assert.equal(renderReviewVerdict(recordReviewVerdict(report, { at: AT, by: BY, note: NOTE })), text);
  assert.ok(text.endsWith("}\n"));
  assert.equal(text.includes("\t"), false);

  // Fixed key order in the text: the record's keys, and the keys of the finding inside it.
  const order = [
    '"verdict"',
    '"findings"',
    '"kind"',
    '"file"',
    '"ledgerId"',
    '"span"',
    '"reason"',
    '"at"',
    '"by"',
    '"note"',
  ];
  let last = -1;
  for (const key of order) {
    const at = text.indexOf(key);
    assert.ok(at > last, `${key} is out of order in the rendered record`);
    last = at;
  }

  // The round-trip: parse(render(record)) is the record, and renders the same again.
  const parsed = parseReviewVerdict(text);
  assert.deepEqual(parsed, record);
  assert.equal(renderReviewVerdict(parsed), text);
  assert.deepEqual(Object.keys(parsed), Object.keys(record));

  // A record without the optional keys round-trips too, and so does a passing one.
  const bare = recordReviewVerdict(report, { at: AT });
  assert.deepEqual(parseReviewVerdict(renderReviewVerdict(bare)), bare);
  const passing = recordReviewVerdict(reviewLedger(LEDGER, MATCHING_DIFF), { at: AT });
  assert.deepEqual(parseReviewVerdict(renderReviewVerdict(passing)), passing);
  assert.deepEqual(JSON.parse(renderReviewVerdict(passing)), {
    verdict: "pass",
    findings: [],
    at: AT,
  });

  // The text of a stored record parses to the record the fixtures pin.
  assert.deepEqual(parseReviewVerdict(fixture("verdict-pass.json")), {
    verdict: "pass",
    findings: [],
    at: AT,
    by: BY,
    note: NOTE,
  });
  assert.deepEqual(parseReviewVerdict(fixture("verdict-review-required.json")), bare);
});

test("gates: a value that is not a verdict record is refused", () => {
  const report = reviewLedger(LEDGER, UNPLANNED_DIFF);
  const record = recordReviewVerdict(report, { at: AT, by: BY, note: NOTE });
  const finding = record.findings[0] as ReviewFinding;

  // Not JSON at all.
  const notJson = catchVerdictError(() => parseReviewVerdict("{ not json"));
  assert.equal(notJson.code, REVIEW_VERDICT_BAD_JSON);

  // Not an object.
  const list = validateReviewVerdict([]);
  assert.equal(list.ok, false);
  assert.equal(list.issues[0]?.field, "(record)");
  assert.equal(list.issues[0]?.code, REVIEW_VERDICT_BAD_FIELD);
  assert.equal(catchVerdictError(() => parseReviewVerdict("[]")).code, REVIEW_VERDICT_BAD_FIELD);
  assert.equal(catchVerdictError(() => parseReviewVerdict("null")).code, REVIEW_VERDICT_BAD_FIELD);

  // A key the record shape does not have.
  const unknown = validateReviewVerdict({ ...record, reason: "the rule's sentence" });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.issues[0]?.code, REVIEW_VERDICT_UNKNOWN_KEY);
  assert.equal(unknown.issues[0]?.field, "reason");

  // Each required field, wrong.
  const { verdict: _verdict, ...noVerdict } = record;
  assert.equal(fieldOf(validateReviewVerdict(noVerdict), "verdict"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, verdict: "accept" }), "verdict"), REVIEW_VERDICT_BAD_FIELD);
  const { findings: _findings, ...noFindings } = record;
  assert.equal(fieldOf(validateReviewVerdict(noFindings), "findings"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, findings: "none" }), "findings"), REVIEW_VERDICT_BAD_FIELD);
  const { at: _at, ...noAt } = record;
  assert.equal(fieldOf(validateReviewVerdict(noAt), "at"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, at: "yesterday" }), "at"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, at: "2026-02-31T00:00:00Z" }), "at"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, by: "" }), "by"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, by: 7 }), "by"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, note: "" }), "note"), REVIEW_VERDICT_BAD_FIELD);

  // A finding, wrong.
  assert.equal(fieldOf(validateReviewVerdict({ ...record, findings: ["src/cli.ts"] }), "findings[0]"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, findings: [{ ...finding, kind: "lint" }] }), "findings[0].kind"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, findings: [{ ...finding, file: "" }] }), "findings[0].file"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, findings: [{ ...finding, reason: "" }] }), "findings[0].reason"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, findings: [{ ...finding, ledgerId: 3 }] }), "findings[0].ledgerId"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, findings: [{ ...finding, span: 120 }] }), "findings[0].span"), REVIEW_VERDICT_BAD_FIELD);
  const { reason: _reason, ...noReason } = finding;
  assert.equal(fieldOf(validateReviewVerdict({ ...record, findings: [noReason] }), "findings[0].reason"), REVIEW_VERDICT_BAD_FIELD);
  assert.equal(fieldOf(validateReviewVerdict({ ...record, findings: [{ ...finding, extra: 1 }] }), "findings[0].extra"), REVIEW_VERDICT_UNKNOWN_KEY);

  // The verdict disagrees with the findings.
  assert.equal(fieldOf(validateReviewVerdict({ ...record, verdict: "pass" }), "verdict"), REVIEW_VERDICT_INCONSISTENT);
  assert.equal(fieldOf(validateReviewVerdict({ verdict: "review-required", findings: [], at: AT }), "verdict"), REVIEW_VERDICT_INCONSISTENT);

  // A record that does not validate is not rendered either.
  assert.equal(catchVerdictError(() => renderReviewVerdict({ ...record, at: "soon" })).code, REVIEW_VERDICT_BAD_FIELD);

  // Every issue is reported, not only the first.
  const many = validateReviewVerdict({ verdict: "maybe", findings: "none", at: "soon" });
  assert.equal(many.ok, false);
  assert.deepEqual(
    many.issues.map((issue) => issue.field),
    ["verdict", "findings", "at"],
  );
  for (const issue of many.issues) assert.ok(issue.message.length > 0 && issue.fix.length > 0);
});

/** The code of the first issue `validation` reports about `field`, or `undefined` when it reports
 *  none. */
function fieldOf(validation: ReturnType<typeof validateReviewVerdict>, field: string): string | undefined {
  return validation.issues.find((issue) => issue.field === field)?.code;
}

// 5. The gate in the runner.

test("gates: the review gate stops the runner and answers the same on a second run", () => {
  const failing = createReviewGate({ ledger: LEDGER, diff: UNPLANNED_DIFF, at: AT });
  const reached: string[] = [];
  const report = runGates([PASSING_GATE, failing, probeGate("affected-tests", reached)], {
    now: () => 0,
  });
  assert.equal(report.ok, false);
  assert.equal(report.failedGate, "review");
  assert.equal(reached.length, 0);
  assert.deepEqual(
    report.entries.map((entry) => [entry.name, entry.status]),
    [
      ["compile", "pass"],
      ["review", "fail"],
      ["affected-tests", "not-run"],
    ],
  );
  assert.deepEqual(report.entries[2]?.evidence, []);
  assert.deepEqual(
    formatGateReport(report).split("\n"),
    [
      "compile: pass (0.00 ms) [no evidence]",
      "review: fail (0.00 ms) [unplanned-change: src/cli.ts, verdict: review-required (1 finding: 0 unmatched ledger lines, 1 unplanned change)]",
      "affected-tests: not-run",
    ],
  );

  // With `at` given, the gate is a pure function of what it was built over.
  const first = failing.run();
  const second = failing.run();
  assert.deepEqual(second, first);
  assert.equal(renderReviewVerdict(second.record), renderReviewVerdict(first.record));

  // The passing gate leaves the runner ok and the report names it `review`.
  const passing = createReviewGate({ ledger: LEDGER, diff: MATCHING_DIFF, at: AT });
  const ok = runGates([PASSING_GATE, passing], { now: () => 0 });
  assert.equal(ok.ok, true);
  assert.equal(ok.failedGate, null);
  assert.equal(formatGateReport(ok).split("\n")[1], "review: pass (0.00 ms) [verdict: pass (3 of 3 ledger lines matched, 3 changed files)]");

  // A record that was stored and read back renders the same text as the gate's own record.
  const stored: ReviewVerdictRecord = parseReviewVerdict(fixture("verdict-pass.json"));
  assert.equal(
    renderReviewVerdict(stored),
    renderReviewVerdict(createReviewGate({ ledger: LEDGER, diff: MATCHING_DIFF, at: AT, by: BY, note: NOTE }).run().record),
  );
});
