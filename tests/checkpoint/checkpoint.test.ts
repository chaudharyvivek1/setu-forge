/** WP-114 acceptance test — the checkpoint schema and writer.
 *
 * Plan: LONG-015 ("A checkpoint is the smallest state that lets a fresh session continue: the
 * ledger, the assumption log, the last green test result, the list of changed files with their
 * hashes, and the next step"; "A checkpoint is written at every verified step"; "a checkpoint
 * that cannot be resumed from is a bug in the task, not in the runtime"; "The file format is one
 * JSON object"), LONG-022 (the handoff is the same record the runtime writes at a checkpoint, so
 * there is one format and one test), LONG-029 (a failed run is replayed from its last checkpoint
 * with the recorded effect handlers: same time, same randomness, same tool answers).
 * Work package: WP-114 (checkpoint: schema and writer).
 *
 * The checkpoint is one JSON object: a task id, a step number, the ledger state (a list of JSON
 * values the runtime owns), the changed files with their content hashes, the recorded effect
 * answers (clock, randomness, tool answers) and a schema version. `renderCheckpoint` writes it
 * deterministically, `parseCheckpoint`/`readCheckpoint` read it back, `validate` reports every
 * problem with a path, and `lastCheckpoint` is the lookup a resumed session starts from.
 *
 * Sections of the test:
 *   1. "checkpoint: schema and writer" — the acceptance test: a round trip, the last-checkpoint
 *      lookup, malformed input as an error, and determinism;
 *   2. the fixtures: every valid fixture validates clean and re-renders to its own bytes;
 *   3. the recorded state survives: ledger order, assumption log, clock, randomness, tool answers;
 *   4. the optional fields: omitted when absent, `null` kept when written as `null`;
 *   5. files and the filesystem: write/read, a missing file, an invalid checkpoint not written;
 *   6. validate: every problem with its path, and the values that have no JSON form;
 *   7. the checkpoint list and the last-checkpoint rules (greatest step, ties, per task);
 *   8. normalisation: files sorted, JSON keys sorted, idempotent.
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

import {
  CHECKPOINT_SCHEMA_VERSION,
  emptyEffectAnswers,
  type Checkpoint,
  type CheckpointProblem,
  type JsonValue,
} from "../../process/checkpoint/schema.js";
import {
  CheckpointError,
  lastCheckpoint,
  lastCheckpointFor,
  normalizeCheckpoint,
  parseCheckpoint,
  parseCheckpointList,
  readCheckpoint,
  readCheckpointList,
  renderCheckpoint,
  renderCheckpointList,
  validate,
  writeCheckpoint,
  writeCheckpointList,
} from "../../process/checkpoint/writer.js";

/** The compiled test runs from dist/tests/checkpoint, so the fixtures are three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "checkpoint");

/** The text of a fixture file. */
function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** A fixture file parsed as plain JSON, unvalidated. */
function fixtureJson(name: string): unknown {
  return JSON.parse(fixture(name)) as unknown;
}

/** A content hash in the shape the compiler's `contentHash` produces: 64 hex digits. */
function hash(ch: string): string {
  return ch.repeat(64);
}

/** A checkpoint built in code, with its files deliberately out of path order and its ledger keys
 *  deliberately out of alphabetical order, so normalisation has something to do. */
function sampleCheckpoint(): Checkpoint {
  return {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    taskId: "long-task-200",
    step: 2,
    nextStep: "3: write the writer",
    lastGreenTest: { step: 2, command: "npm test", ok: true },
    ledger: [
      { status: "verified", line: 1, file: "process/checkpoint/schema.ts" },
      { line: 2, status: "applied", file: "process/checkpoint/writer.ts" },
    ],
    assumptions: [{ text: "the suite stays under a minute", id: "A-1" }],
    files: [
      { path: "process/checkpoint/writer.ts", hash: hash("b") },
      { path: "process/checkpoint/schema.ts", hash: hash("a") },
    ],
    effects: {
      clock: [{ step: 1, instant: "2026-01-31T09:00:00Z" }],
      randomness: [{ step: 2, value: 0.5 }],
      tools: [{ step: 2, tool: "run_tests", answer: { passed: 533, failed: 0 } }],
    },
  };
}

/** The paths `validate` reports, in the order it reports them. */
function problemPaths(problems: readonly CheckpointProblem[]): string[] {
  return problems.map((problem) => problem.path);
}

/** A fresh scratch directory for a test that writes files. */
function scratch(): string {
  return mkdtempSync(join(tmpdir(), "setu-checkpoint-"));
}

/** Assert that `text` fails validation at `path`, and that `parseCheckpoint` throws for it with
 *  the same path in its problems and its message. */
function assertRejected(text: string, path: string, pattern?: RegExp): void {
  assert.throws(
    () => parseCheckpoint(text),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError, "the error is a CheckpointError");
      const hit = error.problems.find((problem) => problem.path === path);
      assert.ok(hit !== undefined, `a problem at ${path}, got ${JSON.stringify(error.problems)}`);
      if (pattern !== undefined) {
        assert.match(hit.message, pattern);
        assert.match(error.message, pattern);
      }
      assert.match(error.message, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
      return true;
    },
  );
}

// ---------------------------------------------------------------------------------------------
// 1. the acceptance test
// ---------------------------------------------------------------------------------------------

test("checkpoint: schema and writer", async (t) => {
  await t.test("round-trips a checkpoint", () => {
    const text = fixture("task-ledger-step3.json");
    const checkpoint = parseCheckpoint(text);

    assert.equal(checkpoint.schemaVersion, CHECKPOINT_SCHEMA_VERSION);
    assert.equal(checkpoint.taskId, "long-task-200");
    assert.equal(checkpoint.step, 3);

    // The fixture is the writer's own output: parsing it and rendering it again is the same text.
    assert.equal(renderCheckpoint(checkpoint), text);
    assert.deepEqual(parseCheckpoint(renderCheckpoint(checkpoint)), checkpoint);

    // A checkpoint built in code round-trips to its normal form.
    const built = sampleCheckpoint();
    assert.deepEqual(parseCheckpoint(renderCheckpoint(built)), normalizeCheckpoint(built));

    // ...and through the filesystem: the file holds the rendered text and reads back equal.
    const file = join(scratch(), "step-3.json");
    writeCheckpoint(file, checkpoint);
    assert.equal(readFileSync(file, "utf8"), text);
    assert.deepEqual(readCheckpoint(file), checkpoint);
  });

  await t.test("finds the last checkpoint", () => {
    const list = parseCheckpointList(fixture("checkpoint-list.json"));
    assert.equal(list.length, 4);

    // The list holds step 3, step 5, another task at step 4, then step 5 again: the lookup is by
    // greatest step, and among two entries at the same step the later one in the list wins.
    const last = lastCheckpoint(list);
    assert.notEqual(last, null);
    assert.equal(last?.taskId, "long-task-200");
    assert.equal(last?.step, 5);
    assert.deepEqual(last, list[3]);
    assert.equal(last?.lastGreenTest?.ok, true);

    // Per task: the other task's own last checkpoint, and no checkpoint for a task not in the list.
    const other = lastCheckpointFor(list, "long-task-201");
    assert.equal(other?.taskId, "long-task-201");
    assert.equal(other?.step, 4);
    assert.equal(lastCheckpointFor(list, "long-task-999"), null);
    assert.equal(lastCheckpoint([]), null);
  });

  await t.test("rejects malformed input", () => {
    // Not JSON at all: one problem at the root, and a message that says it is not JSON.
    assert.throws(
      () => parseCheckpoint(fixture("malformed-syntax.json")),
      (error: unknown) => {
        assert.ok(error instanceof CheckpointError);
        assert.deepEqual(problemPaths(error.problems), ["$"]);
        assert.match(error.message, /is not valid JSON/);
        return true;
      },
    );

    assertRejected(fixture("malformed-bad-version.json"), "$.schemaVersion", /unsupported schema version 99/);
    assertRejected(fixture("malformed-missing-task.json"), "$.taskId", /non-empty string/);
    assertRejected(fixture("malformed-unknown-field.json"), "$.checkpointedAt", /not a field of this schema/);
    assertRejected(fixture("malformed-duplicate-file.json"), "$.files[1].path", /duplicates the file/);
    assertRejected(fixture("malformed-effects.json"), "$.effects.clock[1].step", /non-decreasing/);
    assertRejected(fixture("malformed-effects.json"), "$.effects.clock[1].instant", /ISO 8601 instant/);
    assertRejected(fixture("malformed-effects.json"), "$.effects.tools[0].tool", /non-empty string/);

    // The same value fails `validate` without throwing: a caller can report every problem at once.
    const problems = validate(fixtureJson("malformed-effects.json"));
    assert.ok(problems.length >= 3);
    assert.ok(problemPaths(problems).includes("$.effects.clock[1].step"));
    assert.ok(problemPaths(problems).includes("$.effects.tools[0].tool"));

    // Not an object at all.
    assert.deepEqual(validate([]), [{ path: "$", message: "must be a checkpoint object" }]);
    assert.deepEqual(validate(null), [{ path: "$", message: "must be a checkpoint object" }]);
    assert.deepEqual(validate("a checkpoint"), [{ path: "$", message: "must be a checkpoint object" }]);
  });

  await t.test("is deterministic", () => {
    const ordered: Checkpoint = {
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      taskId: "long-task-200",
      step: 2,
      ledger: [{ b: 1, a: 2 }],
      files: [
        { path: "process/checkpoint/schema.ts", hash: hash("a") },
        { path: "process/checkpoint/writer.ts", hash: hash("b") },
      ],
      effects: emptyEffectAnswers(),
    };
    // The same state, built with the keys of the ledger entry and the effect lists in a different
    // insertion order and the files listed the other way round.
    const shuffled: Checkpoint = {
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      taskId: "long-task-200",
      step: 2,
      ledger: [{ a: 2, b: 1 }],
      files: [
        { path: "process/checkpoint/writer.ts", hash: hash("b") },
        { path: "process/checkpoint/schema.ts", hash: hash("a") },
      ],
      effects: { tools: [], randomness: [], clock: [] },
    };

    assert.equal(renderCheckpoint(ordered), renderCheckpoint(shuffled));
    assert.deepEqual(normalizeCheckpoint(ordered), normalizeCheckpoint(shuffled));

    // Rendering the same checkpoint twice gives the same bytes, and the text is its own fixed
    // point: render(parse(render(x))) is render(x).
    const text = renderCheckpoint(sampleCheckpoint());
    assert.equal(text, renderCheckpoint(sampleCheckpoint()));
    assert.equal(renderCheckpoint(parseCheckpoint(text)), text);
    assert.equal(text.endsWith("\n"), true);
    assert.equal(text.endsWith("\n\n"), false);

    // Two files written from the same checkpoint are byte-identical.
    const dir = scratch();
    writeCheckpoint(join(dir, "one.json"), ordered);
    writeCheckpoint(join(dir, "two.json"), shuffled);
    assert.equal(readFileSync(join(dir, "one.json"), "utf8"), readFileSync(join(dir, "two.json"), "utf8"));

    // A different state is different bytes: determinism is not a constant.
    assert.notEqual(renderCheckpoint(ordered), renderCheckpoint({ ...ordered, step: 3 }));
  });
});

// ---------------------------------------------------------------------------------------------
// 2. the fixtures
// ---------------------------------------------------------------------------------------------

test("checkpoint: every valid fixture validates clean and re-renders to its own bytes", () => {
  for (const name of [
    "task-ledger-step3.json",
    "task-ledger-step5.json",
    "task-ledger-step5-retry.json",
    "task-other-step4.json",
  ]) {
    const text = fixture(name);
    assert.deepEqual(validate(fixtureJson(name)), [], `${name} has no problems`);
    const checkpoint = parseCheckpoint(text);
    assert.equal(checkpoint.schemaVersion, CHECKPOINT_SCHEMA_VERSION, name);
    assert.equal(renderCheckpoint(checkpoint), text, `${name} is the writer's canonical text`);
  }

  const listText = fixture("checkpoint-list.json");
  const list = parseCheckpointList(listText);
  assert.equal(list.length, 4);
  assert.equal(renderCheckpointList(list), listText);

  // The list is the four checkpoints, in the order the fixture holds them.
  assert.deepEqual(
    list.map((checkpoint) => [checkpoint.taskId, checkpoint.step]),
    [
      ["long-task-200", 3],
      ["long-task-200", 5],
      ["long-task-201", 4],
      ["long-task-200", 5],
    ],
  );
});

// ---------------------------------------------------------------------------------------------
// 3. the recorded state survives
// ---------------------------------------------------------------------------------------------

test("checkpoint: the ledger, the assumption log and the effect answers survive a round trip", () => {
  const original = parseCheckpoint(fixture("task-ledger-step5.json"));
  const read = parseCheckpoint(renderCheckpoint(original));

  // The ledger is a list of JSON values, in the order the runtime recorded it.
  assert.equal(read.ledger.length, 3);
  assert.deepEqual(read.ledger, original.ledger);
  assert.deepEqual(
    read.ledger.map((entry) => (entry as { file: string }).file),
    ["process/checkpoint/schema.ts", "process/checkpoint/writer.ts", "tests/checkpoint/checkpoint.test.ts"],
  );

  // The recorded effect answers: same clock, same randomness, same tool answers (LONG-029), in
  // the order they were recorded — the order a replay hands them back in.
  assert.deepEqual(read.effects.clock, [
    { step: 1, instant: "2026-01-31T09:00:00Z" },
    { step: 4, instant: "2026-01-31T09:04:30.250Z" },
  ]);
  assert.deepEqual(read.effects.randomness, [
    { step: 2, value: 0.5 },
    { step: 4, value: { draw: 0.25, seed: "abc" } },
  ]);
  assert.deepEqual(read.effects.tools, [
    { step: 3, tool: "run_tests", answer: { failed: 0, passed: 533 } },
    { step: 5, tool: "read_file", answer: { bytes: 12, lines: 1, text: "hello world\n" } },
  ]);

  // A ledger entry may be any JSON value, not just an object: a list, a string, a number, null.
  const entries: JsonValue[] = [[1, 2], "a line", 3.5, null, true, { nested: { deep: [null] } }];
  const odd: Checkpoint = { ...sampleCheckpoint(), ledger: entries };
  assert.deepEqual(parseCheckpoint(renderCheckpoint(odd)).ledger, entries);
});

// ---------------------------------------------------------------------------------------------
// 4. the optional fields
// ---------------------------------------------------------------------------------------------

test("checkpoint: optional fields are omitted when absent and kept when null", () => {
  const minimal: Checkpoint = {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    taskId: "long-task-200",
    step: 0,
    ledger: [],
    files: [],
    effects: emptyEffectAnswers(),
  };
  const text = renderCheckpoint(minimal);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  assert.deepEqual(Object.keys(parsed), ["schemaVersion", "taskId", "step", "ledger", "files", "effects"]);
  assert.equal("nextStep" in parsed, false);
  assert.equal("lastGreenTest" in parsed, false);
  assert.equal("assumptions" in parsed, false);
  assert.deepEqual(parseCheckpoint(text), minimal);

  // `null` is a written value: it comes back as null, not as an absent field.
  const withNulls: Checkpoint = { ...minimal, nextStep: null, lastGreenTest: null };
  const nullText = renderCheckpoint(withNulls);
  const nullParsed = JSON.parse(nullText) as Record<string, unknown>;
  assert.equal(nullParsed["nextStep"], null);
  assert.equal(nullParsed["lastGreenTest"], null);
  assert.deepEqual(parseCheckpoint(nullText), withNulls);

  // The other task's fixture carries `nextStep: null` and no `lastGreenTest`.
  const other = parseCheckpoint(fixture("task-other-step4.json"));
  assert.equal(other.nextStep, null);
  assert.equal(other.lastGreenTest, undefined);
  assert.deepEqual(other.files, []);
});

// ---------------------------------------------------------------------------------------------
// 5. files and the filesystem
// ---------------------------------------------------------------------------------------------

test("checkpoint: write and read files, and refuse an invalid checkpoint", () => {
  const dir = scratch();
  const file = join(dir, "checkpoint.json");
  const checkpoint = sampleCheckpoint();

  writeCheckpoint(file, checkpoint);
  assert.equal(readFileSync(file, "utf8"), renderCheckpoint(checkpoint));
  assert.deepEqual(readCheckpoint(file), normalizeCheckpoint(checkpoint));

  // A missing file is a CheckpointError with no problems list.
  assert.throws(
    () => readCheckpoint(join(dir, "absent.json")),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError);
      assert.deepEqual(error.problems, []);
      assert.match(error.message, /cannot read checkpoint file/);
      return true;
    },
  );

  // A checkpoint that is not valid is not written, and nothing is left behind.
  const broken = { ...checkpoint, step: -1 } as unknown as Checkpoint;
  assert.throws(
    () => writeCheckpoint(join(dir, "broken.json"), broken),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError);
      assert.ok(problemPaths(error.problems).includes("$.step"));
      return true;
    },
  );
  assert.equal(existsSync(join(dir, "broken.json")), false);

  // A file holding something else is a validation error, not a crash.
  writeFileSync(join(dir, "other.json"), '{"schemaVersion": 1}\n', "utf8");
  assert.throws(
    () => readCheckpoint(join(dir, "other.json")),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError);
      assert.ok(problemPaths(error.problems).includes("$.taskId"));
      assert.ok(problemPaths(error.problems).includes("$.ledger"));
      return true;
    },
  );
});

// ---------------------------------------------------------------------------------------------
// 6. validate
// ---------------------------------------------------------------------------------------------

test("checkpoint: validate reports every problem with its path", () => {
  const base = sampleCheckpoint();

  // Every problem in one value, so a caller sees the whole list at once.
  const broken = {
    schemaVersion: 2,
    taskId: "   ",
    step: 1.5,
    nextStep: "",
    lastGreenTest: { step: 2, command: "", ok: "yes" },
    ledger: [{ ok: true }, undefined],
    files: [
      { path: "/etc/passwd", hash: hash("a") },
      { path: "src/../a.ts", hash: hash("a") },
      { path: "src/a.ts", hash: "" },
    ],
    effects: { clock: "soon", randomness: [], tools: [{ step: 0, tool: "t" }] },
  };
  const problems = validate(broken);
  const paths = problemPaths(problems);
  for (const expected of [
    "$.schemaVersion",
    "$.taskId",
    "$.step",
    "$.nextStep",
    "$.lastGreenTest.command",
    "$.lastGreenTest.ok",
    "$.ledger[1]",
    "$.files[0].path",
    "$.files[1].path",
    "$.files[2].hash",
    "$.effects.clock",
    "$.effects.tools[0].answer",
  ]) {
    assert.ok(paths.includes(expected), `expected a problem at ${expected}, got ${JSON.stringify(paths)}`);
  }
  assert.match(
    problems.find((problem) => problem.path === "$.schemaVersion")?.message ?? "",
    /unsupported schema version 2 \(this reader supports 1\)/,
  );
  // A problem message is a phrase, not a sentence: no closing period.
  for (const problem of problems) assert.equal(problem.message.endsWith("."), false, problem.message);

  // A valid checkpoint has no problems.
  assert.deepEqual(validate(base), []);
  assert.deepEqual(validate(parseCheckpoint(renderCheckpoint(base))), []);
});

test("checkpoint: validate rejects values that have no JSON form, a wrong hash and a duplicate file", () => {
  const base = sampleCheckpoint();

  // `NaN`, `Infinity`, `undefined`, a `Date`, a function and a cycle all have no JSON form.
  const cyclic: { self?: unknown } = {};
  cyclic.self = cyclic;
  const ledgerCases: unknown[] = [NaN, Infinity, undefined, new Date(0), () => 1, cyclic, { ok: [Number.NaN] }];
  ledgerCases.forEach((entry, index) => {
    const problems = validate({ ...base, ledger: [entry] });
    assert.deepEqual(problemPaths(problems), ["$.ledger[0]"], `ledger case ${index}`);
    assert.match(problems[0]?.message ?? "", /must be a JSON value/);
  });

  // The same for a recorded effect answer.
  const badRandom = { ...base, effects: { ...base.effects, randomness: [{ step: 1, value: Number.NaN }] } };
  assert.deepEqual(problemPaths(validate(badRandom)), ["$.effects.randomness[0].value"]);

  // A file entry needs both a path and a hash, and a path may be listed once.
  assert.deepEqual(problemPaths(validate({ ...base, files: [{ path: "src/a.ts" }] })), ["$.files[0].hash"]);
  assert.deepEqual(problemPaths(validate({ ...base, files: [{ path: "src/a.ts", hash: "a b" }] })), [
    "$.files[0].hash",
  ]);
  const duplicate = {
    ...base,
    files: [
      { path: "src/a.ts", hash: hash("a") },
      { path: "src/a.ts", hash: hash("b") },
    ],
  };
  assert.deepEqual(problemPaths(validate(duplicate)), ["$.files[1].path"]);
  assert.match(validate(duplicate)[0]?.message ?? "", /already listed at index 0/);
});

test("checkpoint: validate keeps the recorded answers at or before the checkpoint's step", () => {
  const base = sampleCheckpoint(); // step 2

  // A clock answer, a tool answer and the green test after the checkpoint's step are errors.
  const after = {
    ...base,
    lastGreenTest: { step: 3, command: "npm test", ok: true },
    effects: {
      clock: [{ step: 3, instant: "2026-01-31T09:00:00Z" }],
      randomness: [{ step: 3, value: 0.5 }],
      tools: [{ step: 3, tool: "run_tests", answer: null }],
    },
  };
  const paths = problemPaths(validate(after));
  for (const expected of [
    "$.lastGreenTest.step",
    "$.effects.clock[0].step",
    "$.effects.randomness[0].step",
    "$.effects.tools[0].step",
  ]) {
    assert.ok(paths.includes(expected), `expected a problem at ${expected}, got ${JSON.stringify(paths)}`);
  }
  assert.match(
    validate(after).find((problem) => problem.path === "$.effects.clock[0].step")?.message ?? "",
    /must not be after the checkpoint's step 2/,
  );

  // An answer at the checkpoint's own step is fine.
  assert.deepEqual(
    validate({
      ...base,
      lastGreenTest: { step: 2, command: "npm test", ok: true },
      effects: { clock: [{ step: 2, instant: "2026-01-31T09:00:00Z" }], randomness: [], tools: [] },
    }),
    [],
  );

  // A clock instant needs a zone; a bare local time is not an instant.
  for (const instant of ["2026-01-31T09:00:00", "2026-01-31", "09:00", "yesterday"]) {
    const problems = validate({ ...base, effects: { ...base.effects, clock: [{ step: 1, instant }] } });
    assert.deepEqual(problemPaths(problems), ["$.effects.clock[0].instant"], instant);
  }
  for (const instant of ["2026-01-31T09:00:00Z", "2026-01-31T09:00:00.250Z", "2026-01-31T09:00:00+05:30"]) {
    assert.deepEqual(validate({ ...base, effects: { ...base.effects, clock: [{ step: 1, instant }] } }), [], instant);
  }
});

// ---------------------------------------------------------------------------------------------
// 7. the checkpoint list and the last-checkpoint rules
// ---------------------------------------------------------------------------------------------

test("checkpoint: the last-checkpoint lookup is the greatest step, and a tie goes to the later entry", () => {
  const at = (step: number, marker: string): Checkpoint => ({
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    taskId: "long-task-200",
    step,
    ledger: [{ marker }],
    files: [],
    effects: emptyEffectAnswers(),
  });
  const marker = (checkpoint: Checkpoint | null): string =>
    String((checkpoint?.ledger[0] as { marker: string } | undefined)?.marker);

  // Written in step order: the last entry is the last checkpoint.
  const inOrder = [at(1, "one"), at(2, "two"), at(3, "three")];
  assert.equal(marker(lastCheckpoint(inOrder)), "three");

  // Out of order: the greatest step wins, not the last entry of the list.
  const outOfOrder = [at(3, "three"), at(1, "one"), at(2, "two")];
  assert.equal(marker(lastCheckpoint(outOfOrder)), "three");

  // Two entries at the same step: the later entry in the list wins.
  const tie = [at(3, "first"), at(3, "second"), at(2, "older")];
  assert.equal(marker(lastCheckpoint(tie)), "second");

  // The lookup does not sort or modify the list.
  const before = outOfOrder.map((checkpoint) => checkpoint.step);
  lastCheckpoint(outOfOrder);
  assert.deepEqual(
    outOfOrder.map((checkpoint) => checkpoint.step),
    before,
  );

  // The per-task lookup ignores the other tasks' checkpoints.
  const mixed = [
    { ...at(9, "other-task"), taskId: "long-task-201" },
    at(2, "mine"),
    { ...at(7, "other-task-2"), taskId: "long-task-202" },
  ];
  assert.equal(marker(lastCheckpointFor(mixed, "long-task-200")), "mine");
  assert.equal(marker(lastCheckpointFor(mixed, "long-task-202")), "other-task-2");
  assert.equal(lastCheckpointFor(mixed, "long-task-999"), null);
});

test("checkpoint: a checkpoint list round-trips, and a malformed list names the entry", () => {
  const list = [
    sampleCheckpoint(),
    { ...sampleCheckpoint(), step: 3, ledger: [{ line: 3 }] },
  ];
  const text = renderCheckpointList(list);
  const parsed = parseCheckpointList(text);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed, list.map((checkpoint) => normalizeCheckpoint(checkpoint)));
  assert.equal(renderCheckpointList(parsed), text);

  const dir = scratch();
  const file = join(dir, "list.json");
  writeCheckpointList(file, list);
  assert.equal(readFileSync(file, "utf8"), text);
  assert.deepEqual(readCheckpointList(file), parsed);

  // An empty list is a valid list with no last checkpoint.
  assert.equal(renderCheckpointList([]), '{\n  "schemaVersion": 1,\n  "checkpoints": []\n}\n');
  assert.deepEqual(parseCheckpointList(renderCheckpointList([])), []);
  assert.equal(lastCheckpoint([]), null);

  // A malformed list names the entry, not just the list.
  const badEntry = {
    schemaVersion: 1,
    checkpoints: [sampleCheckpoint(), { ...sampleCheckpoint(), step: -1 }],
  };
  assert.throws(
    () => parseCheckpointList(`${JSON.stringify(badEntry)}\n`),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError);
      assert.deepEqual(problemPaths(error.problems), ["$.checkpoints[1].step"]);
      assert.match(error.message, /checkpoint list is invalid/);
      return true;
    },
  );

  // ...and an unknown field of a checkpoint inside a list is caught too.
  assert.throws(
    () => parseCheckpointList(`${JSON.stringify({ schemaVersion: 1, checkpoints: [{ ...sampleCheckpoint(), extra: 1 }] })}\n`),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError);
      assert.deepEqual(problemPaths(error.problems), ["$.checkpoints[0].extra"]);
      return true;
    },
  );

  // The list object itself is validated: version, an array of checkpoints, no other field.
  assert.throws(
    () => parseCheckpointList('{"schemaVersion": 9, "checkpoints": []}\n'),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError);
      assert.deepEqual(problemPaths(error.problems), ["$.schemaVersion"]);
      return true;
    },
  );
  assert.throws(
    () => parseCheckpointList('{"schemaVersion": 1}\n'),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError);
      assert.deepEqual(problemPaths(error.problems), ["$.checkpoints"]);
      return true;
    },
  );
  assert.throws(
    () => parseCheckpointList("not json at all"),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError);
      assert.deepEqual(problemPaths(error.problems), ["$"]);
      return true;
    },
  );
  assert.throws(
    () => parseCheckpointList("[]\n"),
    (error: unknown) => {
      assert.ok(error instanceof CheckpointError);
      assert.deepEqual(problemPaths(error.problems), ["$"]);
      return true;
    },
  );
});

// ---------------------------------------------------------------------------------------------
// 8. normalisation
// ---------------------------------------------------------------------------------------------

test("checkpoint: normalisation sorts the files and the JSON keys, and is idempotent", () => {
  const built = sampleCheckpoint();
  const normalized = normalizeCheckpoint(built);

  // Files in path order.
  assert.deepEqual(
    normalized.files.map((file) => file.path),
    ["process/checkpoint/schema.ts", "process/checkpoint/writer.ts"],
  );
  // The ledger keeps its order; the keys inside an entry are sorted.
  assert.deepEqual(
    normalized.ledger.map((entry) => Object.keys(entry as Record<string, JsonValue>)),
    [
      ["file", "line", "status"],
      ["file", "line", "status"],
    ],
  );
  assert.deepEqual(
    normalized.assumptions?.map((entry) => Object.keys(entry as Record<string, JsonValue>)),
    [["id", "text"]],
  );
  // A tool answer's keys are sorted too, at every depth.
  assert.deepEqual(
    Object.keys(normalized.effects.tools[0]?.answer as Record<string, JsonValue>),
    ["failed", "passed"],
  );

  // Normalising is idempotent, and the normal form is what the text parses back to.
  assert.deepEqual(normalizeCheckpoint(normalized), normalized);
  assert.deepEqual(parseCheckpoint(renderCheckpoint(built)), normalized);

  // Normalisation does not change the state: the same ledger entries and effect answers.
  assert.deepEqual(normalized.ledger, built.ledger);
  assert.deepEqual(normalized.effects.clock, built.effects.clock);
  assert.equal(normalized.nextStep, built.nextStep);

  // `-0` is written as `0` (JSON has one zero), so a checkpoint carrying it still round-trips.
  const withZero: Checkpoint = { ...sampleCheckpoint(), ledger: [{ value: -0 }] };
  const zeroText = renderCheckpoint(withZero);
  assert.match(zeroText, /"value": 0/);
  assert.deepEqual(parseCheckpoint(zeroText).ledger, [{ value: 0 }]);
});
