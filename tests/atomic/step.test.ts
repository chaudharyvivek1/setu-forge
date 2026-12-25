/** WP-122 acceptance — the atomic step: apply and rollback.
 *
 * The acceptance test `atomic step: apply and rollback` drives the module over the fixtures in
 * `tests/fixtures/atomic/`: it reads a small in-memory tree and three steps written against it,
 * applies the step whose check passes and checks that every edit landed, applies the step whose
 * check fails and checks that every file is back at its old content byte for byte — including
 * the removal of the file the step created — and that the result reports the reason, and applies
 * the deleting step. The stale-step fixture is refused without touching the tree.
 *
 * The tests after it cover the before-state checkpoint, the check outcomes (a boolean, a verdict
 * with its own reason, a check that throws), the precondition, the malformed steps that throw
 * `StepError`, the two-phase `beginStep` / `commitStep` pair, and the determinism of the result
 * map (sorted keys, the input map never mutated).
 *
 * Plan: LONG-025 / 11-long-tasks/rollback.md — "Each ledger line is applied as one atomic change:
 * the edit plus the check that verifies it. If the check fails, the change is reverted to the
 * checkpoint rather than repaired in place." LONG-005 — a half-done edit "looks finished".
 * LONG-015 — the checkpoint is the state a fresh session can continue from. WP-122 (Atomic step:
 * apply and rollback).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_CHECK_REASON,
  StepError,
  apply,
  applyStep,
  beginStep,
  commitStep,
  stepCheckpoint,
  validateStep,
  type AtomicStep,
  type CheckOutcome,
  type FileEdit,
  type FileMap,
  type StepCheck,
  type StepCheckpoint,
} from "../../src/atomic/step.js";

/** The compiled test runs from dist/tests/atomic, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(here, "..", "..", "..", "tests", "fixtures", "atomic");

/** Read one fixture of `tests/fixtures/atomic/`. */
function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

/** A declarative stand-in for the check callback, so a step and its check can live in a fixture.
 *  The kinds are `contains`, `notContains`, `equals`, `present`, `absent` and `all`. */
interface FixtureCheck {
  readonly kind: string;
  readonly path?: string;
  readonly text?: string;
  readonly content?: string;
  readonly checks?: readonly FixtureCheck[];
}

/** One fixture step: the step the module applies, plus the check written as data. */
interface FixtureStep {
  readonly id: string;
  readonly edits: readonly FileEdit[];
  readonly check: FixtureCheck;
}

/** The shape of `tests/fixtures/atomic/steps.json` and `stale.json`. */
interface Fixture {
  readonly schemaVersion: number;
  readonly files: FileMap;
  readonly steps: readonly FixtureStep[];
}

/** Read and type a fixture file. */
function loadFixture(name: string): Fixture {
  return JSON.parse(readFixture(name)) as Fixture;
}

/** The check a fixture step describes, as the callback the module takes. A missing path is a
 *  failed check with a reason, never a throw. */
function checkFromSpec(spec: FixtureCheck): StepCheck {
  return (files: FileMap): CheckOutcome => {
    const content = (path: string | undefined): string | null =>
      path !== undefined && Object.prototype.hasOwnProperty.call(files, path) ? (files[path] ?? null) : null;
    switch (spec.kind) {
      case "contains": {
        const text = content(spec.path);
        if (text !== null && spec.text !== undefined && text.includes(spec.text)) return true;
        return { ok: false, reason: `check: ${String(spec.path)} does not contain ${JSON.stringify(spec.text)}` };
      }
      case "notContains": {
        const text = content(spec.path);
        if (text !== null && spec.text !== undefined && !text.includes(spec.text)) return true;
        return { ok: false, reason: `check: ${String(spec.path)} still contains ${JSON.stringify(spec.text)}` };
      }
      case "equals": {
        if (content(spec.path) === (spec.content ?? null)) return true;
        return { ok: false, reason: `check: ${String(spec.path)} does not hold the expected content` };
      }
      case "present":
        return content(spec.path) === null
          ? { ok: false, reason: `check: ${String(spec.path)} does not exist` }
          : true;
      case "absent":
        return content(spec.path) === null
          ? true
          : { ok: false, reason: `check: ${String(spec.path)} still exists` };
      case "all": {
        for (const inner of spec.checks ?? []) {
          const outcome = checkFromSpec(inner)(files);
          if (outcome === false) return { ok: false, reason: DEFAULT_CHECK_REASON };
          if (outcome !== true) {
            if (!outcome.ok) return outcome;
          }
        }
        return true;
      }
      default:
        return { ok: false, reason: `check: unknown fixture check kind ${JSON.stringify(spec.kind)}` };
    }
  };
}

/** The step as the module takes it: id and edits, with the check kept aside. */
function stepOf(fixtureStep: FixtureStep): AtomicStep {
  return { id: fixtureStep.id, edits: fixtureStep.edits };
}

/** A file map built from pairs, in the order given. */
function mapOf(pairs: readonly (readonly [string, string])[]): FileMap {
  const entries = new Map<string, string>();
  for (const [path, content] of pairs) entries.set(path, content);
  return Object.fromEntries(entries);
}

/** One edit, with the before-content and the after-content written out. */
function edit(path: string, before: string | null, after: string | null): FileEdit {
  return { path, before, after };
}

test("atomic step: apply and rollback", () => {
  const fixture = loadFixture("steps.json");
  const tree = fixture.files;
  const [passing, failing, deleting] = fixture.steps;
  assert.ok(passing !== undefined && failing !== undefined && deleting !== undefined, "three fixture steps");
  assert.equal(fixture.schemaVersion, 1);
  assert.deepEqual(Object.keys(tree).sort(), ["src/greet.ts", "src/main.ts"]);

  // 1. A passing check commits the edits: both the edited file and the created one.
  const passingStep = stepOf(passing);
  assert.deepEqual(validateStep(passingStep), []);
  const committed = applyStep(passingStep, tree, checkFromSpec(passing.check));
  assert.equal(committed.applied, true);
  assert.equal(committed.applied === true ? "files" in committed : false, true);
  assert.equal(committed.files["src/greet.ts"], passing.edits[0]?.after);
  assert.equal(committed.files["src/farewell.ts"], passing.edits[1]?.after);
  assert.equal(committed.files["src/main.ts"], tree["src/main.ts"], "an untouched file is carried over");
  assert.deepEqual(Object.keys(committed.files), ["src/farewell.ts", "src/greet.ts", "src/main.ts"]);
  // The input map is not mutated: the step is pure.
  assert.deepEqual(tree, fixture.files);

  // 2. A failing check restores every file byte for byte, and removes the file the step created.
  const before = committed.files;
  const failingStep = stepOf(failing);
  const rolledBack = applyStep(failingStep, before, checkFromSpec(failing.check));
  assert.equal(rolledBack.applied, false);
  if (rolledBack.applied) assert.fail("the failing check must not apply the step");
  assert.equal(rolledBack.rolledBack, true);
  // Every edited file is back at its old content, exactly — the created file is gone.
  assert.deepEqual(rolledBack.files, before);
  for (const [path, content] of Object.entries(before)) {
    assert.equal(rolledBack.files[path], content, `${path} is restored byte for byte`);
  }
  assert.equal(Object.prototype.hasOwnProperty.call(rolledBack.files, "src/scratch.ts"), false, "the new file is removed");
  assert.deepEqual(Object.keys(rolledBack.files), ["src/farewell.ts", "src/greet.ts", "src/main.ts"]);
  // The candidate is not in the result: no edit of the failed step survived.
  assert.equal(rolledBack.files["src/greet.ts"], before["src/greet.ts"]);
  assert.equal(rolledBack.files["src/main.ts"], before["src/main.ts"]);
  // The result reports the reason the check gave.
  assert.equal(rolledBack.reason, 'check: src/main.ts does not contain "console.log(farewell("');
  assert.match(rolledBack.reason, /src\/main\.ts/);
  // The map the step was applied to is untouched.
  assert.deepEqual(before, committed.files);

  // 3. A step that deletes a file commits the deletion, and the same step rolls back to restore it.
  const deletingStep = stepOf(deleting);
  const deleted = applyStep(deletingStep, before, checkFromSpec(deleting.check));
  assert.equal(deleted.applied, true);
  assert.equal(Object.prototype.hasOwnProperty.call(deleted.files, "src/farewell.ts"), false);
  assert.deepEqual(Object.keys(deleted.files), ["src/greet.ts", "src/main.ts"]);
  const deleteRolledBack = applyStep(deletingStep, before, () => false);
  assert.equal(deleteRolledBack.applied, false);
  assert.deepEqual(deleteRolledBack.files, before, "a rolled-back deletion restores the file");
  assert.equal(deleteRolledBack.files["src/farewell.ts"], deleting.edits[0]?.before);

  // 4. A stale step is refused: the tree is left exactly as it was.
  const stale = loadFixture("stale.json");
  const staleStep = stale.steps[0];
  assert.ok(staleStep !== undefined);
  const refused = applyStep(stepOf(staleStep), stale.files, checkFromSpec(staleStep.check));
  assert.equal(refused.applied, false);
  assert.equal(refused.applied === false ? refused.rolledBack : false, true);
  assert.deepEqual(refused.files, stale.files);
  assert.match(refused.applied === false ? refused.reason : "", /^precondition: src\/greet\.ts/);

  // 5. `apply` is `applyStep` under the name the plan gives it.
  assert.equal(apply, applyStep);
});

test("atomic step: the before-state checkpoint is the rollback source", () => {
  const fixture = loadFixture("steps.json");
  const failing = fixture.steps[1];
  assert.ok(failing !== undefined);
  const checkpoint: StepCheckpoint = stepCheckpoint(stepOf(failing), fixture.files);
  assert.equal(checkpoint.stepId, failing.id);
  // Sorted by path, one entry per edited path, with the content the tree holds now.
  assert.deepEqual(
    checkpoint.files.map((file) => file.path),
    ["src/greet.ts", "src/main.ts", "src/scratch.ts"],
  );
  assert.equal(checkpoint.files[0]?.content, fixture.files["src/greet.ts"]);
  assert.equal(checkpoint.files[1]?.content, fixture.files["src/main.ts"]);
  assert.equal(checkpoint.files[2]?.content, null, "a path the tree does not hold has no before-content");
  // A checkpoint of an unchanged tree is the same value every time.
  assert.deepEqual(stepCheckpoint(stepOf(failing), fixture.files), checkpoint);
  assert.equal(JSON.stringify(stepCheckpoint(stepOf(failing), fixture.files)), JSON.stringify(checkpoint));
  // It names only the paths the step touches, not the whole tree.
  assert.equal(checkpoint.files.length, failing.edits.length);
  // The checkpoint does not carry the after-content: it is the before-state and nothing else.
  assert.equal(JSON.stringify(checkpoint).includes("scratch = 1"), false);
});

test("atomic step: a check answers a boolean, a verdict, or throws", () => {
  const files = mapOf([
    ["src/a.ts", "const a = 1;\n"],
    ["src/b.ts", "const b = 2;\n"],
  ]);
  const step: AtomicStep = { id: "s1", edits: [edit("src/a.ts", "const a = 1;\n", "const a = 3;\n")] };

  // A bare `true` passes; the candidate is the result.
  const passed = applyStep(step, files, () => true);
  assert.equal(passed.applied, true);
  assert.equal(passed.files["src/a.ts"], "const a = 3;\n");

  // A bare `false` fails with the default reason.
  const failed = applyStep(step, files, () => false);
  assert.equal(failed.applied, false);
  assert.equal(failed.applied === false ? failed.reason : "", DEFAULT_CHECK_REASON);
  assert.deepEqual(failed.files, files);

  // A verdict carries its own reason, reported verbatim.
  const verdict = applyStep(step, files, () => ({ ok: false, reason: "the typecheck reports E4001 at src/a.ts" }));
  assert.equal(verdict.applied === false ? verdict.reason : "", "the typecheck reports E4001 at src/a.ts");
  assert.deepEqual(verdict.files, files);

  // A verdict with no reason, or an empty one, falls back to the default.
  const noReason = applyStep(step, files, () => ({ ok: false }));
  assert.equal(noReason.applied === false ? noReason.reason : "", DEFAULT_CHECK_REASON);
  const emptyReason = applyStep(step, files, () => ({ ok: false, reason: "" }));
  assert.equal(emptyReason.applied === false ? emptyReason.reason : "", DEFAULT_CHECK_REASON);

  // A check that throws is a failed check, not a crash: the step is rolled back and the message
  // is the reason.
  const thrown = applyStep(step, files, () => {
    throw new Error("the gate process exited 1");
  });
  assert.equal(thrown.applied, false);
  assert.equal(thrown.applied === false ? thrown.reason : "", "check threw: the gate process exited 1");
  assert.deepEqual(thrown.files, files);
  const thrownString = applyStep(step, files, () => {
    // A check that throws something other than an Error still fails the step.
    throw "not an error";
  });
  assert.equal(thrownString.applied === false ? thrownString.reason : "", "check threw: not an error");

  // The check sees the candidate — every edit applied, nothing else changed.
  let seen: FileMap | null = null;
  applyStep(step, files, (candidate) => {
    seen = candidate;
    return true;
  });
  assert.ok(seen !== null);
  assert.deepEqual(seen, { "src/a.ts": "const a = 3;\n", "src/b.ts": "const b = 2;\n" });

  // The check runs exactly once.
  let calls = 0;
  applyStep(step, files, () => {
    calls += 1;
    return true;
  });
  assert.equal(calls, 1);
});

test("atomic step: a stale step is refused and nothing is written", () => {
  const files = mapOf([["src/a.ts", "const a = 2;\n"]]);
  // The step was written against a file that has since changed.
  const changed: AtomicStep = { id: "stale", edits: [edit("src/a.ts", "const a = 1;\n", "const a = 3;\n")] };
  const result = applyStep(changed, files, () => true);
  assert.equal(result.applied, false);
  if (result.applied) assert.fail("a stale step must not apply");
  assert.equal(result.rolledBack, true);
  assert.equal(result.reason, "precondition: src/a.ts does not hold the before-content the step recorded");
  assert.deepEqual(result.files, files);

  // The check is not run against a candidate the tree cannot vouch for.
  let calls = 0;
  applyStep(changed, files, () => {
    calls += 1;
    return true;
  });
  assert.equal(calls, 0);

  // A step that expects a new file, on a path that already exists, is stale too.
  const create: AtomicStep = { id: "create", edits: [edit("src/a.ts", null, "const a = 3;\n")] };
  const exists = applyStep(create, files, () => true);
  assert.equal(exists.applied === false ? exists.reason : "", "precondition: src/a.ts exists, and the step expects it to be absent");
  assert.deepEqual(exists.files, files);

  // A step that expects a file to exist, on a path that does not, is stale too.
  const modify: AtomicStep = { id: "modify", edits: [edit("src/missing.ts", "const m = 1;\n", "const m = 2;\n")] };
  const absent = applyStep(modify, files, () => true);
  assert.equal(absent.applied === false ? absent.reason : "", "precondition: src/missing.ts is absent, and the step expects it to exist");
  assert.deepEqual(absent.files, files);
});

test("atomic step: a malformed step throws StepError, never a result", () => {
  const files = mapOf([["src/a.ts", "const a = 1;\n"]]);
  const check: StepCheck = () => true;

  const noId: AtomicStep = { id: "", edits: [edit("src/a.ts", "const a = 1;\n", "const a = 2;\n")] };
  assert.throws(() => applyStep(noId, files, check), (thrown: unknown) => {
    assert.ok(thrown instanceof StepError);
    assert.equal(thrown.code, "STEP-BAD-ID");
    assert.equal(thrown.fix, "Give the step an id so the trace names it");
    assert.match(thrown.message, /^STEP-BAD-ID: the step has no id \(fix: /);
    return true;
  });

  const noEdits: AtomicStep = { id: "s", edits: [] };
  assert.throws(() => applyStep(noEdits, files, check), (thrown: unknown) => {
    assert.ok(thrown instanceof StepError);
    assert.equal(thrown.code, "STEP-NO-EDITS");
    return true;
  });

  const duplicate: AtomicStep = {
    id: "s",
    edits: [edit("src/a.ts", "const a = 1;\n", "const a = 2;\n"), edit("src/a.ts", "const a = 2;\n", "const a = 3;\n")],
  };
  assert.throws(() => applyStep(duplicate, files, check), (thrown: unknown) => {
    assert.ok(thrown instanceof StepError);
    assert.equal(thrown.code, "STEP-DUPLICATE-PATH");
    assert.match(thrown.message, /src\/a\.ts is edited twice in one step/);
    return true;
  });

  const noChange: AtomicStep = { id: "s", edits: [edit("src/a.ts", "const a = 1;\n", "const a = 1;\n")] };
  assert.throws(() => applyStep(noChange, files, check), (thrown: unknown) => {
    assert.ok(thrown instanceof StepError);
    assert.equal(thrown.code, "STEP-NO-CHANGE");
    return true;
  });

  // A path outside the tree the step was handed is refused before anything is written.
  for (const path of ["", "/etc/passwd", "src\\a.ts", "src/../a.ts", "./a.ts", "src//a.ts", "src/a.ts/"]) {
    const bad: AtomicStep = { id: "s", edits: [edit(path, null, "x\n")] };
    assert.throws(() => applyStep(bad, files, check), (thrown: unknown) => {
      assert.ok(thrown instanceof StepError);
      assert.equal(thrown.code, "STEP-BAD-PATH", `the path ${JSON.stringify(path)} is refused`);
      return true;
    });
  }

  // `validateStep` reports every problem at once and never throws.
  assert.deepEqual(validateStep({ id: "s", edits: [edit("src/a.ts", "const a = 1;\n", "const a = 2;\n")] }), []);
  const problems = validateStep(duplicate);
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? "", /edited twice in one step/);
  const many = validateStep({ id: "", edits: [edit("/abs.ts", null, "x\n"), edit("src/b.ts", "same", "same")] });
  assert.equal(many.length, 4, "no id, the absolute path, and the no-op edit with both of its fields");
  // The checkpoint and the pending step refuse a malformed step the same way.
  assert.throws(() => stepCheckpoint(duplicate, files), StepError);
  assert.throws(() => beginStep(duplicate, files), StepError);
});

test("atomic step: beginStep and commitStep are the same step in two halves", () => {
  const fixture = loadFixture("steps.json");
  const tree = fixture.files;
  const [passing, failing] = fixture.steps;
  assert.ok(passing !== undefined && failing !== undefined);

  // A pending step commits nothing: the map it was begun on is unchanged, and the candidate holds
  // every edit.
  const pending = beginStep(stepOf(passing), tree);
  assert.deepEqual(tree, fixture.files);
  assert.equal(pending.before, tree);
  assert.equal(pending.candidate["src/greet.ts"], passing.edits[0]?.after);
  assert.equal(pending.candidate["src/farewell.ts"], passing.edits[1]?.after);
  assert.deepEqual(pending.checkpoint, stepCheckpoint(stepOf(passing), tree));

  // commitStep returns what applyStep returns, for the same step and the same check.
  assert.deepEqual(commitStep(pending, checkFromSpec(passing.check)), applyStep(stepOf(passing), tree, checkFromSpec(passing.check)));
  assert.deepEqual(commitStep(pending, checkFromSpec(failing.check)), applyStep(stepOf(passing), tree, checkFromSpec(failing.check)));

  // A failed commit rolls back to the map the step was begun on, not to the candidate.
  const failed = commitStep(pending, () => false);
  assert.equal(failed.applied, false);
  assert.deepEqual(failed.files, tree);

  // A pending step whose precondition does not hold is refused at commit, not at begin.
  const stale = loadFixture("stale.json");
  const staleStep = stale.steps[0];
  assert.ok(staleStep !== undefined);
  const stalePending = beginStep(stepOf(staleStep), stale.files);
  const refused = commitStep(stalePending, () => true);
  assert.equal(refused.applied, false);
  assert.match(refused.applied === false ? refused.reason : "", /^precondition: src\/greet\.ts/);
  assert.deepEqual(refused.files, stale.files);
});

test("atomic step: the result map is fresh, sorted and deterministic", () => {
  const files = mapOf([
    ["src/z.ts", "z\n"],
    ["src/a.ts", "a\n"],
    ["src/m.ts", "m\n"],
  ]);
  const step: AtomicStep = {
    id: "sorted",
    edits: [edit("src/m.ts", "m\n", "m2\n"), edit("src/new.ts", null, "n\n")],
  };
  const first = applyStep(step, files, () => true);
  const second = applyStep(step, files, () => true);
  assert.equal(first.applied, true);
  assert.deepEqual(Object.keys(first.files), ["src/a.ts", "src/m.ts", "src/new.ts", "src/z.ts"]);
  assert.equal(JSON.stringify(first.files), JSON.stringify(second.files));
  // A rollback is sorted the same way, and the input map keeps its own order.
  const rolledBack = applyStep(step, files, () => false);
  assert.deepEqual(Object.keys(rolledBack.files), ["src/a.ts", "src/m.ts", "src/z.ts"]);
  assert.deepEqual(Object.keys(files), ["src/z.ts", "src/a.ts", "src/m.ts"]);
  // The result is a new object: writing to it cannot reach the map the step was applied to.
  assert.notEqual(first.files, files);
  assert.notEqual(rolledBack.files, files);
  // An edit of an empty file, and a step that only creates a file, both work.
  const empty = mapOf([["src/empty.ts", ""]]);
  const fill: AtomicStep = { id: "fill", edits: [edit("src/empty.ts", "", "filled\n")] };
  const filled = applyStep(fill, empty, () => true);
  assert.equal(filled.files["src/empty.ts"], "filled\n");
  const createOnly: AtomicStep = { id: "create", edits: [edit("src/only.ts", null, "only\n")] };
  const created = applyStep(createOnly, empty, () => true);
  assert.deepEqual(created.files, { "src/empty.ts": "", "src/only.ts": "only\n" });
  const createdAndRolledBack = applyStep(createOnly, empty, () => false);
  assert.deepEqual(createdAndRolledBack.files, empty);
  // A step that deletes the only file in the map leaves an empty map, not a hole.
  const deleteOnly: AtomicStep = { id: "delete", edits: [edit("src/empty.ts", "", null)] };
  const emptied = applyStep(deleteOnly, empty, () => true);
  assert.deepEqual(emptied.files, {});
  assert.deepEqual(Object.keys(emptied.files), []);
});
