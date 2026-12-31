/** WP-132 acceptance test — the postmortem template and the case extraction.
 *
 * Plan: `docs/setu-plan/07-engineering/workpackages/WP-132.md` — "Postmortem template and case
 * extraction."; `11-long-tasks/failure-replay.md` (LONG-029) — "The replay is what turns a
 * postmortem into a test: the failing step becomes a regression case with the same inputs, and the
 * next run of the benchmark includes it."; `11-long-tasks/regression-memory.md` (LONG-021) —
 * "every fixed bug becomes a corpus case with the input that failed and the expected output … The
 * case is small (one file, one assertion) and permanent."; `05-agents/postmortem-agent.md`
 * (AGT-0102) — "Turns a failed run into a regression case and a short postmortem."
 *
 * The acceptance test is the one named "postmortem: template and case extraction": a filled
 * postmortem validates, a missing section is reported, and extraction produces a case file pair —
 * the pair written into a corpus directory, loaded by the corpus loader and run by the conformance
 * runner, where it passes and where a changed expectation fails.
 *
 * Sections of the test:
 *   1. "postmortem: template and case extraction" — the acceptance test: a filled postmortem
 *      validates, renders and parses back; a missing section is reported by every reader; the
 *      extraction produces `<id>.setu` and `<id>.expected.json`, and the pair is a corpus case;
 *   2. "postmortem: the template and its text form" — the six sections, the blank template, the
 *      fill, the text form, and every problem `validatePostmortem` reports;
 *   3. "postmortem: an extraction that refuses the record" — the record checks, the checkpoint
 *      read as a transcript, the expectation the corpus loader rejects, and the write.
 *
 * The test fails when the behaviour differs from the spec; a failing case is kept as a
 * regression case.
 */
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import type { Checkpoint } from "../../process/checkpoint/schema.js";
import { loadCorpus, parseExpectation } from "../../src/conformance/corpus.js";
import { runCorpusDirectory } from "../../src/conformance/runner.js";
import type { Recording } from "../../process/replay/harness.js";
import {
  POSTMORTEM_CASE_PREFIX,
  POSTMORTEM_FIELDS,
  POSTMORTEM_SECTIONS,
  POSTMORTEM_SECTION_IDS,
  PostmortemError,
  blankPostmortem,
  caseIdFor,
  extractCase,
  fillPostmortem,
  parsePostmortem,
  postmortemTemplate,
  renderExpectation,
  renderPostmortem,
  validatePostmortem,
  writeExtractedCase,
  type CaseRecord,
  type Postmortem,
  type PostmortemAnswers,
} from "../../process/postmortem/template.js";

/** The compiled test runs from dist/tests/postmortem, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "postmortem");
const CORPUS_EDGE = join(here, "..", "..", "..", "tests", "fixtures", "corpus", "edge");

/** The text of a postmortem fixture. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** The filled postmortem of the fixtures. */
const POSTMORTEM = JSON.parse(fixture("postmortem.json")) as Postmortem;

/** The rendered form of `POSTMORTEM`. */
const POSTMORTEM_TEXT = fixture("postmortem.md");

/** The record of the failed run the case is extracted from. */
const RECORD = JSON.parse(fixture("case-record.json")) as CaseRecord;

/** The identifying fields of `POSTMORTEM`, without the prose. */
const META = { id: POSTMORTEM.id, taskId: POSTMORTEM.taskId, step: POSTMORTEM.step };

/** The six answers of `POSTMORTEM`, as a caller fills them in. */
const ANSWERS: PostmortemAnswers = {
  whatHappened: POSTMORTEM.whatHappened,
  firstWrongStep: POSTMORTEM.firstWrongStep,
  cause: POSTMORTEM.cause,
  rule: POSTMORTEM.rule,
  fix: POSTMORTEM.fix,
  caseToAdd: POSTMORTEM.caseToAdd,
};

/** The recording of the fixture record, with the fields a test changes. */
function recordingWith(overrides: Partial<Recording>): Recording {
  return {
    taskId: RECORD.recording?.taskId ?? POSTMORTEM.taskId,
    steps: RECORD.recording?.steps ?? [],
    failure: RECORD.recording?.failure ?? "gate failed: npm test exited 1",
    ...overrides,
  };
}

/** The checkpoint of the fixture record, with the fields a test changes. */
function checkpointWith(overrides: Partial<Checkpoint>): Checkpoint {
  const checkpoint = RECORD.checkpoint;
  assert.ok(checkpoint !== undefined, "the fixture record must carry a checkpoint");
  return { ...checkpoint, ...overrides };
}

/** A fresh temporary directory, for the corpus the test builds itself. */
function tempDirectory(): string {
  return mkdtempSync(join(tmpdir(), "setu-postmortem-test-"));
}

/** The problem list of a `PostmortemError` a call threw. */
function problemsOf(run: () => unknown): readonly { path: string; message: string }[] {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof PostmortemError, "the call must throw a PostmortemError");
    return error.problems;
  }
  assert.fail("the call must throw a PostmortemError");
}

// ---------------------------------------------------------------------------------------------
// 1. the acceptance test
// ---------------------------------------------------------------------------------------------

test("postmortem: template and case extraction", async (t) => {
  await t.test("a filled postmortem validates", () => {
    assert.deepEqual(validatePostmortem(POSTMORTEM), [], "the filled fixture postmortem is valid");
    assert.equal(POSTMORTEM.id, "wrong-file-gate");
    assert.equal(POSTMORTEM.taskId, "long-task-200");
    assert.equal(POSTMORTEM.step, 41);
    for (const id of POSTMORTEM_SECTION_IDS) {
      assert.ok(POSTMORTEM[id].length > 0, `the fixture postmortem answers the ${id} section`);
    }

    const fill = fillPostmortem(META, ANSWERS);
    assert.deepEqual(fill.problems, [], "a postmortem filled from all six answers has no problem");
    assert.equal(fill.complete, true);
    assert.deepEqual(fill.postmortem, POSTMORTEM, "the fill gives back the postmortem it was given");
  });

  await t.test("a filled postmortem renders to its text form and parses back", () => {
    assert.equal(renderPostmortem(POSTMORTEM), POSTMORTEM_TEXT, "the render is the fixture's text");
    assert.deepEqual(parsePostmortem(POSTMORTEM_TEXT), POSTMORTEM, "the parse is the fixture record");
    assert.equal(renderPostmortem(parsePostmortem(POSTMORTEM_TEXT)), POSTMORTEM_TEXT);
  });

  await t.test("a missing section is reported", () => {
    const { cause: _cause, ...withoutCause } = POSTMORTEM;
    assert.deepEqual(validatePostmortem(withoutCause), [
      { path: "cause", message: "section 'The cause' is required and must not be empty" },
    ]);

    const { cause: _dropped, ...answers } = ANSWERS;
    const fill = fillPostmortem(META, answers);
    assert.equal(fill.complete, false);
    assert.deepEqual(fill.problems, [
      { path: "cause", message: "section 'The cause' is required and must not be empty" },
    ]);
    assert.equal(fill.postmortem.cause, "", "the unanswered section is left empty");

    // The same postmortem, rendered with the section removed from the text: the reader reports it.
    const text = POSTMORTEM_TEXT;
    const start = text.indexOf("## The cause");
    const end = text.indexOf("## The rule");
    assert.ok(start > 0 && end > start, "the fixture text carries the cause section");
    const missing = `${text.slice(0, start)}${text.slice(end)}`;
    assert.deepEqual(problemsOf(() => parsePostmortem(missing)), [
      { path: "cause", message: "section 'The cause' is required and must not be empty" },
    ]);

    // A section that is there but blank is the same as a missing one.
    assert.deepEqual(validatePostmortem({ ...POSTMORTEM, rule: "  \n " }), [
      { path: "rule", message: "section 'The rule that would have caught it' is required and must not be empty" },
    ]);
  });

  await t.test("extraction produces a case file pair", () => {
    const extraction = extractCase(POSTMORTEM, RECORD);
    assert.deepEqual(extraction.problems, [], "the fixture record extracts with no problem");
    const extracted = extraction.case;
    assert.ok(extracted !== null, "a clean extraction gives a case");

    assert.equal(extracted.id, "pm-wrong-file-gate");
    assert.deepEqual(
      extracted.files.map((file) => file.name),
      ["pm-wrong-file-gate.setu", "pm-wrong-file-gate.expected.json"],
      "one case is two files that share an id",
    );
    assert.equal(extracted.replaySteps, 2, "the case records the steps of the replay it came from");

    const [sourceFile, expectationFile] = extracted.files;
    assert.ok(sourceFile !== undefined && expectationFile !== undefined);
    assert.equal(extracted.source, sourceFile.text);
    assert.ok(
      sourceFile.text.startsWith(
        "// pm-wrong-file-gate — regression case extracted from postmortem wrong-file-gate.\n",
      ),
      "the source opens with the header comment naming the case and the postmortem",
    );
    assert.ok(sourceFile.text.includes("task long-task-200, step 41; replayed from 2 recorded steps."));
    assert.ok(sourceFile.text.endsWith("print(1 + 2)\n"), "the failing input is kept verbatim");
    assert.equal(sourceFile.text.split("print(1 + 2)").length - 1, 1, "the input appears once");

    assert.deepEqual(
      extracted.expectation,
      {
        id: "pm-wrong-file-gate",
        kind: "run",
        targets: ["js"],
        expectStdout: "3",
        expectExitCode: 0,
        expectDiagnostics: [],
      },
      "the case asserts the fixed behaviour",
    );
    assert.equal(expectationFile.text, renderExpectation(extracted.expectation));
    assert.deepEqual(parseExpectation(expectationFile.text, extracted.id).issues, []);

    // The same postmortem and record give the same two files.
    assert.deepEqual(extractCase(POSTMORTEM, RECORD), extraction);
  });

  await t.test("the extracted pair is a corpus case the runner passes", () => {
    const extraction = extractCase(POSTMORTEM, RECORD);
    const directory = tempDirectory();
    const paths = writeExtractedCase(extraction, directory);
    assert.deepEqual(
      paths.map((path) => path.slice(path.lastIndexOf("/") + 1)),
      ["pm-wrong-file-gate.setu", "pm-wrong-file-gate.expected.json"],
    );
    assert.equal(
      readFileSync(join(directory, "pm-wrong-file-gate.expected.json"), "utf8"),
      extraction.case?.files[1]?.text,
      "the file written is the text the extraction gave",
    );

    const loaded = loadCorpus(directory);
    assert.deepEqual(loaded.issues, [], "the corpus loader accepts the pair");
    assert.deepEqual(loaded.cases.map((entry) => entry.id), ["pm-wrong-file-gate"]);

    const report = runCorpusDirectory(directory);
    assert.deepEqual(report.issues, []);
    assert.equal(report.total, 1);
    assert.equal(report.passed, 1, "the extracted case passes the conformance runner");
    assert.equal(report.failed, 0);
    assert.equal(report.ok, true);
    assert.deepEqual(report.divergences, []);
  });

  await t.test("the extracted case fails when the expectation is not what the program does", () => {
    const wrong: CaseRecord = {
      ...RECORD,
      expectation: { ...RECORD.expectation, expectStdout: "4" },
    };
    const extraction = extractCase(POSTMORTEM, wrong);
    assert.deepEqual(extraction.problems, []);
    const directory = tempDirectory();
    writeExtractedCase(extraction, directory);

    const report = runCorpusDirectory(directory);
    assert.equal(report.failed, 1, "a case that asserts the wrong output fails: it is a real test");
    assert.equal(report.ok, false);
    assert.equal(report.results[0]?.status, "fail");
  });
});

// ---------------------------------------------------------------------------------------------
// 2. the template and its text form
// ---------------------------------------------------------------------------------------------

test("postmortem: the template and its text form", async (t) => {
  await t.test("the six sections are the ones the work package names", () => {
    assert.deepEqual(
      POSTMORTEM_SECTIONS.map((section) => section.heading),
      [
        "What happened",
        "The first wrong step",
        "The cause",
        "The rule that would have caught it",
        "The fix",
        "The case to add to the corpus",
      ],
    );
    assert.deepEqual(POSTMORTEM_SECTION_IDS, [
      "whatHappened",
      "firstWrongStep",
      "cause",
      "rule",
      "fix",
      "caseToAdd",
    ]);
    assert.deepEqual(POSTMORTEM_FIELDS, ["id", "taskId", "step", ...POSTMORTEM_SECTION_IDS]);
    for (const section of POSTMORTEM_SECTIONS) {
      assert.ok(section.prompt.endsWith("."), `${section.id} asks one sentence`);
      assert.ok(!section.heading.startsWith("## "), "a heading is stored without its marker");
    }
  });

  await t.test("the blank template prints every heading and every question", () => {
    const template = postmortemTemplate();
    assert.ok(template.startsWith("# Postmortem: <id>\n"));
    assert.ok(template.includes("taskId: <taskId>\n"));
    assert.ok(template.includes("step: <step>\n"));
    for (const section of POSTMORTEM_SECTIONS) {
      assert.ok(template.includes(`## ${section.heading}\n`), `${section.id} has its heading`);
      assert.ok(template.includes(`TODO: ${section.prompt}`), `${section.id} asks its question`);
    }
    assert.equal(template.split("\n## ").length - 1, POSTMORTEM_SECTIONS.length);

    const filled = postmortemTemplate({ id: "wrong-file-gate", taskId: "long-task-200", step: 41 });
    assert.ok(filled.startsWith("# Postmortem: wrong-file-gate\n\ntaskId: long-task-200\nstep: 41\n"));
  });

  await t.test("the blank postmortem is invalid in exactly its six sections", () => {
    const blank = blankPostmortem(META);
    const problems = validatePostmortem(blank);
    assert.deepEqual(
      problems.map((problem) => problem.path),
      [...POSTMORTEM_SECTION_IDS],
      "one problem per section, none for the identifying fields",
    );
    for (const problem of problems) {
      assert.ok(problem.message.includes("is required and must not be empty"));
    }
    assert.deepEqual(problemsOf(() => renderPostmortem(blank)).length, 6);
  });

  await t.test("the fill trims, normalises line endings and reports what is missing", () => {
    const fill = fillPostmortem(
      { id: "  wrong-file-gate ", taskId: " long-task-200 ", step: 41 },
      {
        whatHappened: "  first line  \r\nsecond line\t \r\n\r\n",
        firstWrongStep: "step 37",
        cause: "a stale assumption",
        rule: "re-read the ledger",
        fix: "the gate compares paths",
        caseToAdd: "print(1 + 2) prints 3",
      },
    );
    assert.deepEqual(fill.problems, []);
    assert.equal(fill.complete, true);
    assert.equal(fill.postmortem.id, "wrong-file-gate");
    assert.equal(fill.postmortem.taskId, "long-task-200");
    assert.equal(fill.postmortem.whatHappened, "first line\nsecond line");

    const empty = fillPostmortem(META);
    assert.equal(empty.complete, false);
    assert.equal(empty.problems.length, 6);
    assert.deepEqual(empty.postmortem, blankPostmortem(META));
  });

  await t.test("a postmortem with an unknown field, a bad id or a bad step is refused", () => {
    assert.deepEqual(validatePostmortem({ ...POSTMORTEM, severity: "high" }), [
      { path: "severity", message: "is not a field of the postmortem schema" },
    ]);
    assert.deepEqual(validatePostmortem({ ...POSTMORTEM, id: "Wrong File" }), [
      {
        path: "id",
        message:
          "must be a lowercase slug: letters, digits and hyphens, starting with a letter or a digit",
      },
    ]);
    assert.deepEqual(validatePostmortem({ ...POSTMORTEM, taskId: "" }), [
      { path: "taskId", message: "is required and must be a non-empty string" },
    ]);
    assert.deepEqual(validatePostmortem({ ...POSTMORTEM, step: -1 }), [
      { path: "step", message: "is required and must be a non-negative integer" },
    ]);
    assert.deepEqual(validatePostmortem({ ...POSTMORTEM, step: 1.5 }), [
      { path: "step", message: "is required and must be a non-negative integer" },
    ]);
    assert.deepEqual(validatePostmortem("not a postmortem"), [
      { path: "$", message: "the postmortem must be a JSON object" },
    ]);
  });

  await t.test("a section body may not carry a section heading of its own", () => {
    const problems = validatePostmortem({
      ...POSTMORTEM,
      whatHappened: "the task did this\n## The fix\nand then this",
    });
    assert.deepEqual(problems, [
      {
        path: "whatHappened",
        message: "section 'What happened' must not contain a line that starts with '## '",
      },
    ]);
  });

  await t.test("the reader refuses text that is not a postmortem, and says why", () => {
    assert.deepEqual(problemsOf(() => parsePostmortem("no title here")), [
      { path: "$", message: "the document must start with '# Postmortem: <id>'" },
      { path: "id", message: "is required and must be a non-empty string" },
      { path: "taskId", message: "is required and must be a non-empty string" },
      { path: "step", message: "is required and must be a non-negative integer" },
      { path: "whatHappened", message: "section 'What happened' is required and must not be empty" },
      { path: "firstWrongStep", message: "section 'The first wrong step' is required and must not be empty" },
      { path: "cause", message: "section 'The cause' is required and must not be empty" },
      {
        path: "rule",
        message: "section 'The rule that would have caught it' is required and must not be empty",
      },
      { path: "fix", message: "section 'The fix' is required and must not be empty" },
      {
        path: "caseToAdd",
        message: "section 'The case to add to the corpus' is required and must not be empty",
      },
    ]);

    const renamed = POSTMORTEM_TEXT.replace("## The cause", "## The reason");
    assert.deepEqual(
      problemsOf(() => parsePostmortem(renamed)).map((problem) => problem.path),
      ["The reason", "cause"],
      "an unknown heading is reported, and the section it replaced is reported missing",
    );

    const badStep = POSTMORTEM_TEXT.replace("step: 41", "step: forty-one");
    assert.deepEqual(problemsOf(() => parsePostmortem(badStep)), [
      { path: "step", message: "must be a non-negative integer, not 'forty-one'" },
    ]);

    const twice = `${POSTMORTEM_TEXT}\n## The fix\n\nagain\n`;
    assert.deepEqual(problemsOf(() => parsePostmortem(twice)), [
      { path: "fix", message: "section 'The fix' appears twice" },
    ]);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. an extraction that refuses the record
// ---------------------------------------------------------------------------------------------

test("postmortem: an extraction that refuses the record", async (t) => {
  await t.test("the case id is the postmortem id with one pm- prefix", () => {
    assert.equal(POSTMORTEM_CASE_PREFIX, "pm-");
    assert.equal(caseIdFor("wrong-file-gate"), "pm-wrong-file-gate");
    assert.equal(caseIdFor("pm-wrong-file-gate"), "pm-wrong-file-gate");
  });

  await t.test("an empty source, a transcript of another task and a finished run are refused", () => {
    const emptySource = extractCase(POSTMORTEM, { ...RECORD, source: "  \n " });
    assert.equal(emptySource.case, null);
    assert.deepEqual(emptySource.problems, [
      {
        path: "record.source",
        message: "is required: the case keeps the Setu input the failing step ran",
      },
    ]);

    const otherTask = extractCase(POSTMORTEM, {
      ...RECORD,
      recording: recordingWith({ taskId: "long-task-199" }),
    });
    assert.equal(otherTask.case, null);
    assert.deepEqual(otherTask.problems, [
      {
        path: "record.recording.taskId",
        message: "is 'long-task-199' but the postmortem is for task 'long-task-200'",
      },
    ]);

    const finished = extractCase(POSTMORTEM, {
      ...RECORD,
      recording: recordingWith({ failure: null }),
    });
    assert.equal(finished.case, null);
    assert.deepEqual(finished.problems, [
      {
        path: "record.recording.failure",
        message: "records that the run finished, so there is no failure to extract a case from",
      },
    ]);
  });

  await t.test("a checkpoint after the failing step, or of another task, is refused", () => {
    const after = extractCase(POSTMORTEM, {
      ...RECORD,
      checkpoint: checkpointWith({ step: 44 }),
    });
    assert.equal(after.case, null);
    assert.deepEqual(after.problems, [
      {
        path: "record.checkpoint.step",
        message:
          "is 44, after the failing step 41: replay resumes from the last checkpoint before the failure",
      },
    ]);

    const otherTask = extractCase(POSTMORTEM, {
      ...RECORD,
      checkpoint: checkpointWith({ taskId: "long-task-199" }),
    });
    assert.equal(otherTask.case, null);
    assert.deepEqual(otherTask.problems, [
      {
        path: "record.checkpoint.taskId",
        message: "is 'long-task-199' but the postmortem is for task 'long-task-200'",
      },
    ]);
  });

  await t.test("a checkpoint alone is read as the replay transcript", () => {
    const { recording: _dropped, ...withCheckpoint } = RECORD;
    const extraction = extractCase(POSTMORTEM, withCheckpoint);
    assert.deepEqual(extraction.problems, [], "a checkpoint with no transcript still extracts");
    const extracted = extraction.case;
    assert.ok(extracted !== null);
    assert.equal(
      extracted.replaySteps,
      1,
      "the one clock answer the checkpoint records is the one step of the transcript",
    );
    assert.ok(extracted.source.includes("replayed from 1 recorded step."));
    const recorded = extractCase(POSTMORTEM, RECORD).case;
    assert.ok(recorded !== null);
    assert.equal(
      extracted.files[1]?.text,
      recorded.files[1]?.text,
      "the expectation does not depend on how the transcript was read",
    );
  });

  await t.test("a record with no replay and no checkpoint says so", () => {
    const { recording: _recording, checkpoint: _checkpoint, ...bare } = RECORD;
    const extraction = extractCase(POSTMORTEM, bare);
    assert.deepEqual(extraction.problems, []);
    const extracted = extraction.case;
    assert.ok(extracted !== null);
    assert.equal(extracted.replaySteps, null);
    assert.ok(extracted.source.includes("task long-task-200, step 41; no replay record."));
  });

  await t.test("an expectation the corpus loader would reject is refused", () => {
    const rejectWithOutput = extractCase(POSTMORTEM, {
      ...RECORD,
      expectation: { kind: "reject", expectStdout: "3", expectDiagnostics: ["E2001"] },
    });
    assert.equal(rejectWithOutput.case, null);
    assert.deepEqual(rejectWithOutput.problems, [
      {
        path: "record.expectation",
        message: "a 'reject' case is never executed, so 'expectStdout' must be empty",
      },
    ]);

    const noKind = extractCase(POSTMORTEM, {
      ...RECORD,
      expectation: {} as CaseRecord["expectation"],
    });
    assert.equal(noKind.case, null);
    assert.deepEqual(noKind.problems, [
      {
        path: "record.expectation",
        message: "'kind' is required and must be one of run, reject",
      },
    ]);

    const runWithDiagnostics = extractCase(POSTMORTEM, {
      ...RECORD,
      expectation: { kind: "run", expectDiagnostics: ["E2001"] },
    });
    assert.equal(runWithDiagnostics.case, null);
    assert.deepEqual(runWithDiagnostics.problems, [
      {
        path: "record.expectation",
        message: "a 'run' case must compile clean, so 'expectDiagnostics' must be empty",
      },
    ]);
  });

  await t.test("the expectation file is rendered in the byte form the corpus already uses", () => {
    const file = readFileSync(join(CORPUS_EDGE, "num01-zero.expected.json"), "utf8");
    const parsed = parseExpectation(file, "num01-zero");
    assert.deepEqual(parsed.issues, []);
    assert.ok(parsed.expectation !== null);
    assert.equal(
      renderExpectation(parsed.expectation),
      file,
      "an existing corpus expectation re-renders to its own bytes",
    );
  });

  await t.test("an incomplete postmortem extracts nothing and reports its own problems", () => {
    const extraction = extractCase(blankPostmortem(META), RECORD);
    assert.equal(extraction.case, null);
    assert.deepEqual(
      extraction.problems.map((problem) => problem.path),
      [...POSTMORTEM_SECTION_IDS],
    );
    assert.deepEqual(problemsOf(() => writeExtractedCase(extraction, tempDirectory())).length, 6);
  });

  await t.test("the write refuses to replace a case that is already there", () => {
    const extraction = extractCase(POSTMORTEM, RECORD);
    const directory = tempDirectory();
    const first = writeExtractedCase(extraction, directory);
    assert.equal(first.length, 2);

    const problems = problemsOf(() => writeExtractedCase(extraction, directory));
    assert.deepEqual(problems, [
      { path: "pm-wrong-file-gate.setu", message: "already exists" },
    ]);

    const again = writeExtractedCase(extraction, directory, { overwrite: true });
    assert.deepEqual(again, first, "overwrite: true replaces the pair with the same two files");

    // Both files are checked before either is written: a refusal on the second file leaves no
    // first file behind.
    const other = tempDirectory();
    writeFileSync(join(other, "pm-wrong-file-gate.expected.json"), "kept\n", "utf8");
    const changed: CaseRecord = {
      ...RECORD,
      source: "print(9)\n",
      expectation: { kind: "run", expectStdout: "9" },
    };
    const refused = problemsOf(() => writeExtractedCase(extractCase(POSTMORTEM, changed), other));
    assert.deepEqual(refused, [
      { path: "pm-wrong-file-gate.expected.json", message: "already exists" },
    ]);
    assert.equal(
      existsSync(join(other, "pm-wrong-file-gate.setu")),
      false,
      "a refused write leaves the directory as it was",
    );
    assert.equal(readFileSync(join(other, "pm-wrong-file-gate.expected.json"), "utf8"), "kept\n");
  });
});
