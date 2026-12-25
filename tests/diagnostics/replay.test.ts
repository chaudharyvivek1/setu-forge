/** WP-086 acceptance test — the diagnostic replay harness and the actionability score
 *  (`src/diagnostics/replay.ts`).
 *
 * Plan: T-044 / `08-testing/T-044.md` — "An agent applies the fix unchanged in 80% of cases." and
 * `00-overview/success-metrics.md` — "Diagnostic actionability | 80% of fixes applied unchanged by
 * an agent | replay harness on the corpus". RES-003 / `10-research/diagnostic-design.md` — "What
 * makes an error message actionable for a model: code, cause, fix, example."
 * Work package: WP-086 (Diagnostic replay harness and actionability score).
 *
 * The acceptance test `diagnostics: replay harness and actionability score` walks the three
 * things WP-086 asks for:
 *
 *   - the corpus replays: every case of the conformance corpus is compiled, every diagnostic it
 *     produces is collected, and two replays of the same corpus give the same report;
 *   - every diagnostic has a score: five checks, the points they add up to, a score of
 *     `points / 5` and one reason per failed check;
 *   - a record with no fix scores lower: the same record with its fix removed loses three of the
 *     five points, and the fixture table pins the score of every way a message can lose a point.
 *
 * Sections:
 *   1. "diagnostics: replay harness and actionability score" — the acceptance test;
 *   2. the whole corpus: the counts, the order and the determinism of the replay;
 *   3. the score: every record has one, and the parts of it add up;
 *   4. a record with no fix scores lower, and a message that names nothing loses its points;
 *   5. the aggregates: per code and overall, and the lowest-scoring records with their reasons;
 *   6. the fixtures in tests/fixtures/diagnostics-replay/: the score table (`scores.json`) and a
 *      small corpus of cases whose diagnostics are known;
 *   7. a broken corpus and an empty corpus: a corpus issue fails the replay instead of scoring a
 *      shorter list;
 *   8. the report as text.
 *
 * The fixtures live in tests/fixtures/diagnostics-replay/: `scores.json` is a table of messages
 * with the points and the failed checks each must produce, and `cases/` is a six-case corpus in
 * the conformance format (WP-030) whose diagnostics are the ones the score is exercised on.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  CASE_SUFFIX,
  EXPECTATION_SUFFIX,
  loadCorpus,
  type LoadedCorpus,
} from "../../src/conformance/corpus.js";
import { compileToJs } from "../../src/conformance/runner.js";
import {
  ACTIONABILITY_CHECKS,
  CORPUS_SUBDIRECTORIES,
  DEFAULT_LOWEST,
  MAX_ACTIONABILITY_POINTS,
  formatReplayReport,
  messageText,
  replayConformanceCorpus,
  replayCorpusDirectories,
  replayCorpusDirectory,
  replayDiagnostics,
  round4,
  scoreDiagnostic,
  scoreMessage,
  type ActionabilityCheckId,
  type ActionabilityScore,
  type MessageFields,
  type ReplayReport,
  type ReplayedDiagnostic,
} from "../../src/diagnostics/replay.js";
import { makeLocation, type DiagnosticRecord } from "../../src/diagnostics/record.js";

/** The compiled test runs from dist/tests/diagnostics, so the repository root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");

/** The conformance corpus the compiler ships: the three case directories of WP-030. */
const CORPUS = join(ROOT, "tests", "fixtures", "corpus");

/** The WP-086 fixtures. */
const FIXTURES = join(ROOT, "tests", "fixtures", "diagnostics-replay");

/** The six-case fixture corpus. */
const FIXTURE_CASES = join(FIXTURES, "cases");

/** The case ids of the fixture corpus, in the ascending order the loader returns them. */
const FIXTURE_CASE_IDS = [
  "r01-clean-print",
  "r02-unresolved-name",
  "r03-unterminated-string",
  "r04-type-mismatch",
  "r05-two-diagnostics",
  "r06-duplicate-name",
];

/** The codes the fixture corpus produces, in the order the cases are replayed. */
const FIXTURE_CODES = ["E3001", "E1001", "E4001", "E3001", "E4001", "E3003"];

/** One sample of the score table. */
interface ScoreSample {
  readonly name: string;
  readonly message: MessageFields;
  readonly points: number;
  readonly failed: readonly ActionabilityCheckId[];
}

/** The score table as `scores.json` writes it. */
interface ScoreTable {
  readonly about: string;
  readonly maxPoints: number;
  readonly samples: readonly ScoreSample[];
}

const scoreTable = JSON.parse(readFileSync(join(FIXTURES, "scores.json"), "utf8")) as ScoreTable;

/** The ids of the checks a score failed, in check order. */
function failedIds(score: ActionabilityScore): ActionabilityCheckId[] {
  return score.checks.filter((check) => !check.passed).map((check) => check.id);
}

/** The score of one message field, written as a value a failure can print. */
function scoreOf(message: MessageFields): string {
  const score = scoreMessage(message);
  return `${score.points}/${score.maxPoints} failed [${failedIds(score).join(", ")}]`;
}

/** A fresh temporary directory, for the corpora this test builds itself. */
function tempDirectory(): string {
  return mkdtempSync(join(tmpdir(), "setu-diagnostics-replay-test-"));
}

/** Write one case into a corpus directory. */
function writeCase(directory: string, id: string, source: string, expectation: unknown): void {
  writeFileSync(join(directory, `${id}${CASE_SUFFIX}`), source, "utf8");
  writeFileSync(
    join(directory, `${id}${EXPECTATION_SUFFIX}`),
    typeof expectation === "string" ? expectation : JSON.stringify(expectation, null, 2),
    "utf8",
  );
}

/** A record with no location of its own, for the scoring checks that need no source. */
function recordOf(message: MessageFields): DiagnosticRecord {
  return {
    code: message.code,
    severity: message.code.startsWith("W") ? "warning" : "error",
    title: message.title,
    cause: message.cause,
    fix: message.fix,
    location: makeLocation(`${message.code}.setu`, 1, 1),
  };
}

// ---- 1. the acceptance test -----------------------------------------------------------------

test("diagnostics: replay harness and actionability score", async (t) => {
  const corpora: LoadedCorpus[] = CORPUS_SUBDIRECTORIES.map((name) => loadCorpus(join(CORPUS, name)));
  const report = replayDiagnostics(corpora);
  const fixtureReport = replayCorpusDirectory(FIXTURE_CASES);

  await t.test("the corpus replays: every case is compiled and every diagnostic collected", () => {
    assert.ok(report.cases > 0, "the corpus has no case to replay");
    assert.equal(report.cases, corpora.reduce((sum, corpus) => sum + corpus.cases.length, 0));
    assert.ok(report.casesWithDiagnostics > 0, "no corpus case reports a diagnostic");
    assert.ok(report.diagnosticCount > 0, "the replay scored no diagnostic");
    assert.ok(report.distinctCodes > 0, "the replay saw no code");
    assert.deepEqual(report.issues, [], "the conformance corpus must load with no issue");
    assert.equal(report.ok, true);
    assert.deepEqual(report.directories, CORPUS_SUBDIRECTORIES.map((name) => join(CORPUS, name)));

    // The records are the diagnostics the pipeline reports, case by case, in case order and in the
    // pipeline's pass order: the replay adds nothing and drops nothing.
    const expected: string[] = [];
    for (const corpus of corpora) {
      for (const item of corpus.cases) {
        for (const diagnostic of compileToJs(item.source).diagnostics) {
          expected.push(`${item.id} ${diagnostic.code} ${String(diagnostic.span.start)}`);
        }
      }
    }
    assert.deepEqual(
      report.diagnostics.map(
        (entry) =>
          `${entry.caseId} ${entry.record.code} ${String(entry.record.location.span?.start ?? -1)}`,
      ),
      expected,
      "the replay is every diagnostic the pipeline reports, in case order then pass order",
    );
    assert.equal(report.diagnosticCount, expected.length);

    // Every record is located in its own case file, and carries the message the pass emitted.
    for (const entry of report.diagnostics) {
      assert.equal(entry.record.location.file, `${entry.caseId}.setu`);
      assert.ok(entry.record.location.line >= 1 && entry.record.location.column >= 1);
      assert.notEqual(entry.record.title.trim(), "", `${entry.caseId} ${entry.record.code} title`);
    }

    // Two replays of the same corpus give the same report, byte for byte.
    const again = replayDiagnostics(corpora);
    assert.equal(JSON.stringify(again), JSON.stringify(report), "the replay is not deterministic");
  });

  await t.test("every diagnostic has a score, and the score adds up", () => {
    assert.equal(report.diagnostics.length, report.diagnosticCount);
    for (const entry of report.diagnostics) {
      const score = entry.score;
      const where = `${entry.caseId} ${entry.record.code}:${String(entry.record.location.line)}`;

      assert.equal(score.maxPoints, MAX_ACTIONABILITY_POINTS, `${where} maxPoints`);
      assert.equal(score.maxPoints, 5);
      assert.equal(score.checks.length, ACTIONABILITY_CHECKS.length, `${where} check count`);
      assert.deepEqual(
        score.checks.map((check) => check.id),
        ACTIONABILITY_CHECKS.map((check) => check.id),
        `${where} check order`,
      );

      const passed = score.checks.filter((check) => check.passed);
      const failed = score.checks.filter((check) => !check.passed);
      assert.equal(
        score.points,
        passed.reduce((sum, check) => sum + check.weight, 0),
        `${where} points are the weights of the checks that passed`,
      );
      assert.equal(score.score, round4(score.points / score.maxPoints), `${where} score`);
      assert.ok(score.score >= 0 && score.score <= 1, `${where} score is in 0..1`);
      assert.equal(score.perfect, score.points === score.maxPoints, `${where} perfect`);

      // A failed check carries a reason and a passed one carries none; `reasons` is those
      // reasons in check order.
      for (const check of passed) assert.equal(check.reason, null, `${where} ${check.id} reason`);
      for (const check of failed) {
        assert.equal(typeof check.reason, "string", `${where} ${check.id} has no reason`);
        assert.notEqual(check.reason?.trim(), "", `${where} ${check.id} reason is empty`);
      }
      assert.deepEqual(
        score.reasons,
        failed.map((check) => check.reason),
        `${where} reasons`,
      );
      assert.equal(score.reasons.length === 0, score.perfect, `${where} reasons vs perfect`);
    }

    // The corpus does have a record that is not perfect, so the failed path is exercised.
    const imperfect = report.diagnostics.filter((entry) => !entry.score.perfect);
    assert.ok(imperfect.length > 0, "every corpus diagnostic scores 1: the score never fires");
  });

  await t.test("a record with no fix scores lower than the same record with its fix", () => {
    const withFix: MessageFields = {
      code: "E1001",
      title: "Unterminated string literal",
      cause: "The lexer reached the end of the line before the closing quote.",
      fix: "Close the quote, or write a raw string r'...' when the text contains quotes.",
    };
    const withoutFix: MessageFields = { ...withFix, fix: "" };

    const fixed = scoreMessage(withFix);
    const unfixed = scoreMessage(withoutFix);
    assert.equal(fixed.points, 5, scoreOf(withFix));
    assert.equal(fixed.score, 1);
    assert.deepEqual(fixed.reasons, []);

    assert.ok(
      unfixed.points < fixed.points,
      `a record with no fix must score lower: ${scoreOf(withoutFix)} vs ${scoreOf(withFix)}`,
    );
    assert.ok(unfixed.score < fixed.score);
    assert.deepEqual(failedIds(unfixed), ["has-fix", "fix-is-instruction", "fix-is-concrete"]);
    assert.equal(unfixed.points, 2, "only has-cause and names-construct survive with no fix");
    assert.equal(unfixed.score, 0.4);

    // The same comparison on a record the corpus produced: the record scores 1, the record with
    // its fix removed scores 0.4, and the record itself is untouched.
    const sample = report.diagnostics.find((entry) => entry.score.perfect);
    assert.ok(sample !== undefined, "the corpus has no perfect record");
    const record = sample.record;
    const stripped: DiagnosticRecord = { ...record, fix: "" };
    const strippedScore = scoreDiagnostic(stripped);
    assert.equal(scoreDiagnostic(record).points, sample.score.points);
    assert.equal(strippedScore.points, 2);
    assert.ok(strippedScore.points < sample.score.points);
    assert.equal(record.fix, sample.record.fix, "scoring never rewrites the record");
  });

  await t.test("a message that names nothing loses the concrete and construct points", () => {
    const vague: MessageFields = {
      code: "E9999",
      title: "Something went wrong",
      cause: "The input is not accepted by the compiler.",
      fix: "Change the input.",
    };
    const score = scoreMessage(vague);
    assert.deepEqual(failedIds(score), ["fix-is-concrete", "names-construct"], scoreOf(vague));
    assert.equal(score.points, 3);
    assert.equal(score.reasons.length, 2);

    // The same message with the pass's detail: the detail names the construct, so the message
    // names it too, but the fix is still vague.
    const withDetail = scoreMessage({ ...vague, detail: "`x` is a float, expected an int" });
    assert.deepEqual(failedIds(withDetail), ["fix-is-concrete"], scoreOf({ ...vague, detail: "`x` is a float, expected an int" }));
    assert.equal(withDetail.points, 4);
    assert.ok(withDetail.points > score.points, "the detail must be able to lift the score");
  });

  await t.test("the fixtures pin the score of every way a message can lose a point", () => {
    assert.equal(scoreTable.maxPoints, MAX_ACTIONABILITY_POINTS);
    assert.ok(scoreTable.samples.length >= 8, "the score table is too small to pin the checks");
    const covered = new Set<string>();
    for (const sample of scoreTable.samples) {
      const score = scoreMessage(sample.message);
      assert.equal(
        score.points,
        sample.points,
        `${sample.name}: expected ${String(sample.points)}/5, got ${scoreOf(sample.message)}`,
      );
      assert.deepEqual(failedIds(score), sample.failed, `${sample.name}: failed checks`);
      for (const id of sample.failed) covered.add(id);
    }
    assert.deepEqual(
      [...covered].sort(),
      ACTIONABILITY_CHECKS.map((check) => check.id).sort(),
      "the score table must exercise every check",
    );
  });

  await t.test("the fixture corpus replays: counts, order and aggregates", () => {
    const loaded = loadCorpus(FIXTURE_CASES);
    assert.deepEqual(loaded.issues, []);
    assert.deepEqual(
      loaded.cases.map((entry) => entry.id),
      FIXTURE_CASE_IDS,
      "the fixture corpus is replayed in ascending id order",
    );
    assert.equal(fixtureReport.cases, FIXTURE_CASE_IDS.length);
    assert.equal(fixtureReport.casesWithDiagnostics, 5, "r01-clean-print reports no diagnostic");
    assert.equal(fixtureReport.diagnosticCount, FIXTURE_CODES.length);
    assert.equal(fixtureReport.distinctCodes, 4);
    assert.equal(fixtureReport.ok, true);
    assert.deepEqual(
      fixtureReport.diagnostics.map((entry) => entry.record.code),
      FIXTURE_CODES,
      "one case reports two codes, in the pipeline's pass order",
    );
    assert.deepEqual(
      fixtureReport.diagnostics.map((entry) => entry.caseId),
      [
        "r02-unresolved-name",
        "r03-unterminated-string",
        "r04-type-mismatch",
        "r05-two-diagnostics",
        "r05-two-diagnostics",
        "r06-duplicate-name",
      ],
    );

    // The detail the pass attached beside the record is carried, and only when there is one.
    const unresolved = fixtureReport.diagnostics[0];
    assert.ok(unresolved !== undefined);
    assert.equal(unresolved.detail, "no declaration in scope has the name `missing_name`");
    assert.match(messageText({ ...unresolved.record, detail: unresolved.detail ?? "" }), /`missing_name`/);
    const unterminated = fixtureReport.diagnostics[1];
    assert.ok(unterminated !== undefined);
    assert.equal(unterminated.detail, null, "the lexer appends its detail to the cause instead");

    // Per code: E3003 is the only code below 1, so it is listed first.
    assert.deepEqual(
      fixtureReport.byCode.map((entry) => entry.code),
      ["E3003", "E1001", "E3001", "E4001"],
      "the per-code aggregate is the worst mean score first, then the code",
    );
    const e3003 = fixtureReport.byCode[0];
    assert.ok(e3003 !== undefined);
    assert.equal(e3003.records, 1);
    assert.equal(e3003.meanScore, 0.8);
    assert.equal(e3003.lowestScore, 0.8);
    assert.equal(e3003.perfect, 0);
    assert.deepEqual(e3003.failures, [{ id: "fix-is-concrete", count: 1 }]);
    for (const entry of fixtureReport.byCode.slice(1)) {
      assert.equal(entry.meanScore, 1, `${entry.code} mean`);
      assert.equal(entry.perfect, entry.records, `${entry.code} perfect count`);
      assert.deepEqual(entry.failures, [], `${entry.code} failures`);
    }

    // Overall: five records at 1 and one at 0.8.
    assert.equal(fixtureReport.overall.records, 6);
    assert.equal(fixtureReport.overall.meanScore, round4(5.8 / 6));
    assert.equal(fixtureReport.overall.lowestScore, 0.8);
    assert.equal(fixtureReport.overall.perfect, 5);
    assert.deepEqual(
      fixtureReport.overall.checks.map((check) => [check.id, check.passed, check.failed]),
      [
        ["has-cause", 6, 0],
        ["has-fix", 6, 0],
        ["fix-is-instruction", 6, 0],
        ["fix-is-concrete", 5, 1],
        ["names-construct", 6, 0],
      ],
    );

    // The lowest-scoring record, with the reason it lost its point.
    assert.equal(fixtureReport.lowest.length, 1);
    const lowest = fixtureReport.lowest[0];
    assert.ok(lowest !== undefined);
    assert.equal(lowest.caseId, "r06-duplicate-name");
    assert.equal(lowest.record.code, "E3003");
    assert.equal(lowest.score.score, 0.8);
    assert.deepEqual(lowest.score.reasons, [
      "the fix names no concrete token, code form, type, construct or line",
    ]);
    assert.deepEqual(failedIds(lowest.score), ["fix-is-concrete"]);

    // The same report through the directory helper and the list helper.
    assert.equal(
      JSON.stringify(replayCorpusDirectories([FIXTURE_CASES])),
      JSON.stringify(fixtureReport),
    );
  });

  await t.test("the corpus aggregates add up: per code, overall, and the lowest list", () => {
    const scores = report.diagnostics.map((entry) => entry.score.score);
    assert.equal(report.overall.records, report.diagnosticCount);
    assert.equal(
      report.overall.meanScore,
      round4(scores.reduce((sum, value) => sum + value, 0) / scores.length),
    );
    assert.equal(report.overall.lowestScore, Math.min(...scores));
    assert.equal(report.overall.perfect, report.diagnostics.filter((e) => e.score.perfect).length);
    assert.equal(report.overall.checks.length, ACTIONABILITY_CHECKS.length);
    for (const check of report.overall.checks) {
      assert.equal(check.passed + check.failed, report.diagnosticCount, `${check.id} counts`);
      assert.equal(check.passRate, round4(check.passed / report.diagnosticCount));
      const failed = report.diagnostics.filter((entry) =>
        entry.score.checks.some((item) => item.id === check.id && !item.passed),
      ).length;
      assert.equal(check.failed, failed, `${check.id} failures`);
    }

    assert.equal(
      report.byCode.reduce((sum, entry) => sum + entry.records, 0),
      report.diagnosticCount,
      "the per-code counts cover every record",
    );
    assert.equal(report.byCode.length, report.distinctCodes);
    assert.equal(new Set(report.byCode.map((entry) => entry.code)).size, report.distinctCodes);

    // Worst mean score first, then the code, and every code's failures are counted from its own
    // records.
    for (let i = 1; i < report.byCode.length; i += 1) {
      const previous = report.byCode[i - 1];
      const current = report.byCode[i];
      assert.ok(previous !== undefined && current !== undefined);
      const ordered =
        previous.meanScore < current.meanScore ||
        (previous.meanScore === current.meanScore && previous.code < current.code);
      assert.ok(ordered, `${previous.code} must come before ${current.code}`);
    }
    for (const entry of report.byCode) {
      const records = report.diagnostics.filter((item) => item.record.code === entry.code);
      assert.equal(entry.records, records.length, `${entry.code} record count`);
      assert.equal(
        entry.meanScore,
        round4(records.reduce((sum, item) => sum + item.score.score, 0) / records.length),
        `${entry.code} mean`,
      );
      assert.equal(
        entry.lowestScore,
        Math.min(...records.map((item) => item.score.score)),
        `${entry.code} lowest`,
      );
      const failures = entry.failures.reduce((sum, item) => sum + item.count, 0);
      const failedChecks = records.reduce(
        (sum, item) => sum + item.score.checks.filter((check) => !check.passed).length,
        0,
      );
      assert.equal(failures, failedChecks, `${entry.code} failure count`);
      assert.equal(
        entry.failures.length > 0,
        entry.meanScore < 1,
        `${entry.code} is below 1 exactly when a check failed on it`,
      );
    }

    // The lowest-scoring records: the records that lost a point, at most the limit, worst first,
    // each with its reasons.
    assert.equal(report.lowestLimit, DEFAULT_LOWEST);
    const imperfect = report.diagnostics.filter((entry) => !entry.score.perfect);
    assert.equal(report.lowest.length, Math.min(DEFAULT_LOWEST, imperfect.length));
    const sorted = [...imperfect].sort((a, b) => a.score.points - b.score.points);
    assert.equal(report.lowest[0]?.score.points, sorted[0]?.score.points);
    assert.ok(
      report.lowest.every((entry) => !entry.score.perfect),
      "a record that scored 1 has no reason to show and is not listed",
    );
    for (let i = 1; i < report.lowest.length; i += 1) {
      const previous = report.lowest[i - 1];
      const current = report.lowest[i];
      assert.ok(previous !== undefined && current !== undefined);
      assert.ok(
        previous.score.points < current.score.points ||
          (previous.score.points === current.score.points &&
            `${previous.caseId} ${previous.record.code}` <= `${current.caseId} ${current.record.code}`),
        "the lowest list is ordered worst score first, then case id and code",
      );
    }
    for (const entry of report.lowest) {
      assert.ok(entry.score.points < MAX_ACTIONABILITY_POINTS, `${entry.caseId} is perfect`);
      assert.ok(entry.score.reasons.length > 0, `${entry.caseId} ${entry.record.code} has no reason`);
    }

    // The limit is honoured, and the report carries the limit it used.
    const one = replayDiagnostics(corpora, { lowest: 1 });
    assert.equal(one.lowest.length, 1);
    assert.equal(one.lowestLimit, 1);
    assert.equal(JSON.stringify(one.lowest[0]), JSON.stringify(report.lowest[0]));
  });

  await t.test("the report renders: the counts, the checks, the codes and the lowest records", () => {
    const text = formatReplayReport(fixtureReport);
    const lines = text.trimEnd().split("\n");
    assert.match(lines[0] ?? "", /^replay: 6 cases, 5 with diagnostics, 6 records scored, 4 codes, mean 0\.97$/);
    assert.match(text, /^check has-cause: 6 passed, 0 failed \(1\.00\) - the message has a cause$/m);
    assert.match(text, /^check fix-is-concrete: 5 passed, 1 failed \(0\.83\) - /m);
    assert.match(text, /^by code \(worst first\):$/m);
    assert.match(text, /^ {2}E3003 mean 0\.80 lowest 0\.80 records 1 \| failed: fix-is-concrete x1$/m);
    assert.match(text, /^ {2}E1001 mean 1\.00 lowest 1\.00 records 1$/m);
    assert.match(text, /^lowest 1 of 6 records below 1\.00:$/m);
    assert.match(text, /^ {2}0\.80 E3003 r06-duplicate-name\.setu:4:1 Duplicate declaration$/m);
    assert.match(text, /^ {4}- the fix names no concrete token, code form, type, construct or line$/m);
    assert.equal(formatReplayReport(fixtureReport), text, "the rendering is deterministic");

    // A corpus issue is printed before the counts, so a broken corpus is visible in the text.
    const broken = tempDirectory();
    writeFileSync(join(broken, "x.setu"), "print(1)\n", "utf8");
    const brokenReport = replayCorpusDirectory(broken);
    assert.match(formatReplayReport(brokenReport), /^ISSUE x\.setu: /m);
  });

  await t.test("a broken corpus fails the replay; an empty corpus scores nothing", () => {
    const directory = tempDirectory();
    // A case with no expectation file is a corpus issue, not a silent skip.
    writeFileSync(join(directory, "orphan.setu"), "print(1)\n", "utf8");
    writeCase(directory, "ok", "print(missing_name)\n", {
      id: "ok",
      kind: "reject",
      expectDiagnostics: ["E3001"],
    });

    const broken = replayCorpusDirectory(directory);
    assert.equal(broken.issues.length, 1);
    assert.equal(broken.issues[0]?.file, "orphan.setu");
    assert.equal(broken.ok, false, "a corpus issue fails the replay");
    assert.equal(broken.cases, 1, "the case that did load is still replayed");
    assert.equal(broken.diagnosticCount, 1);
    assert.equal(broken.diagnostics[0]?.record.code, "E3001");

    const empty = replayDiagnostics([]);
    assert.equal(empty.cases, 0);
    assert.equal(empty.diagnosticCount, 0);
    assert.equal(empty.distinctCodes, 0);
    assert.deepEqual(empty.byCode, []);
    assert.deepEqual(empty.lowest, []);
    assert.equal(empty.overall.records, 0);
    assert.equal(empty.overall.meanScore, 0);
    assert.equal(empty.overall.lowestScore, 1);
    assert.equal(empty.ok, false, "a replay that scored nothing is not ok");
    assert.match(formatReplayReport(empty), /^replay: 0 cases, 0 with diagnostics, 0 records scored, 0 codes, mean 0\.00$/m);
  });

  await t.test("the whole conformance corpus replays through the one-call helper", () => {
    const whole = replayConformanceCorpus(CORPUS);
    assert.equal(whole.cases, report.cases);
    assert.equal(whole.diagnosticCount, report.diagnosticCount);
    assert.equal(whole.distinctCodes, report.distinctCodes);
    assert.equal(whole.overall.meanScore, report.overall.meanScore);
    assert.equal(JSON.stringify(whole.diagnostics), JSON.stringify(report.diagnostics));
    assert.deepEqual(whole.directories, CORPUS_SUBDIRECTORIES.map((name) => join(CORPUS, name)));

    // A single directory replays the same way: the error corpus alone.
    const errors = replayCorpusDirectory(join(CORPUS, "errors"));
    assert.ok(errors.diagnosticCount > 0);
    assert.equal(errors.ok, true);
    const fromList = replayCorpusDirectories([join(CORPUS, "errors")]);
    assert.equal(JSON.stringify(fromList), JSON.stringify(errors));
  });

  await t.test("the score of a record is the score of its message", () => {
    // `scoreDiagnostic` reads the record and, when given one, the pass's detail; it is the same
    // score `scoreMessage` gives the same fields.
    for (const entry of report.diagnostics.slice(0, 25)) {
      const record = entry.record;
      const message: MessageFields =
        entry.detail === null
          ? { code: record.code, title: record.title, cause: record.cause, fix: record.fix }
          : {
              code: record.code,
              title: record.title,
              cause: record.cause,
              fix: record.fix,
              detail: entry.detail,
            };
      assert.equal(JSON.stringify(scoreMessage(message)), JSON.stringify(entry.score));
      const direct =
        entry.detail === null ? scoreDiagnostic(record) : scoreDiagnostic(record, entry.detail);
      assert.equal(JSON.stringify(direct), JSON.stringify(entry.score));
      assert.deepEqual(scoreMessage(recordOf(message)).checks, entry.score.checks);
    }
  });

  await t.test("the replay never touches the corpus files it read", () => {
    // The report is the only thing the replay produces: the loaded corpus is the same before and
    // after, and the second replay over the same loaded corpora agrees with the first.
    const before = JSON.stringify(corpora);
    const after = replayDiagnostics(corpora);
    assert.equal(JSON.stringify(corpora), before);
    assert.equal(JSON.stringify(after), JSON.stringify(report));
    const replay: readonly ReplayedDiagnostic[] = after.diagnostics;
    assert.equal(replay.length, report.diagnosticCount);
  });
});
