import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  GOLDEN_SUFFIX,
  SNAPSHOT_UPDATE_ENV,
  checkSnapshot,
  firstDifference,
  goldenFile,
  listFixtures,
  listGoldens,
  roundTripFixture,
  roundTripText,
  snapshotFixtures,
  snapshotFunction,
  snapshotMessage,
  snapshotModule,
  snapshotNameOf,
  snapshotUpdateRequested,
} from "../../src/sir/snapshot.js";
import { parseModule, printModule, type SirModule } from "../../src/sir/text.js";

/** The compiled test runs from dist/tests/sir, so the repo root is three levels up. */
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, "..", "..", "..");
const FIXTURES = join(ROOT, "tests", "fixtures", "sir");
const GOLDENS = join(ROOT, "tests", "fixtures", "sir-snapshots");

/** The fixtures the corpus is known to hold: the snapshot set is never smaller than this. */
const KNOWN_FIXTURES = ["arith", "control", "effects", "verified"];

/** Run `body` with a fresh temporary directory, and remove it afterwards. */
function withTempDir(body: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "sir-snapshots-"));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A small module built in code: the snapshot helper must render one, not only a file. */
const ADD_MODULE: SirModule = {
  functions: [
    {
      name: "add",
      params: [
        { name: "%a", type: "int" },
        { name: "%b", type: "int" },
      ],
      result: "int",
      blocks: [
        {
          label: "entry",
          instructions: [
            { opcode: "add", result: "%0", operands: ["%a", "+", "%b"], type: "int" },
            { opcode: "return", result: null, operands: ["%0"], type: null },
          ],
        },
      ],
    },
  ],
};

test("sir: textual snapshots", () => {
  const fixtures = listFixtures(FIXTURES);
  assert.ok(fixtures.length >= KNOWN_FIXTURES.length, "the SIR fixture corpus has files");
  for (const known of KNOWN_FIXTURES) {
    assert.ok(fixtures.includes(`${known}.sir`), `the corpus holds ${known}.sir`);
  }

  // --- every fixture parses, re-prints byte-identically, and matches its golden --------------
  for (const file of fixtures) {
    const name = snapshotNameOf(file);
    assert.equal(name, file.slice(0, -".sir".length), `${file}: the snapshot name is the fixture stem`);

    const trip = roundTripFixture(join(FIXTURES, file));
    assert.ok(trip.module.functions.length >= 1, `${file}: parses to at least one function`);
    assert.equal(
      trip.printed,
      trip.text,
      `${file}: the canonical text is the fixture, byte for byte ` +
        `(first difference at line ${trip.difference?.line ?? 0})`,
    );
    assert.equal(trip.identical, true, `${file}: the round trip is exact`);
    assert.equal(trip.difference, null, `${file}: no differing line`);
    assert.equal(printModule(parseModule(trip.printed)), trip.printed, `${file}: printing is idempotent`);

    const golden = checkSnapshot(trip.printed, { dir: GOLDENS, name });
    assert.equal(golden.status, "match", snapshotMessage(golden));
    assert.equal(golden.difference, null, `${name}: the golden has no differing line`);
    assert.equal(golden.expected, trip.text, `${name}: the golden is the fixture text`);
    assert.equal(golden.golden, goldenFile(GOLDENS, name), `${name}: the golden path is <dir>/<name>.golden.txt`);
    assert.equal(snapshotMessage(golden), "", `${name}: a matching snapshot has no message`);
  }

  // --- the golden directory holds exactly one golden per fixture, and nothing else -----------
  const goldens = listGoldens(GOLDENS);
  assert.deepEqual(
    goldens,
    fixtures.map((file) => `${snapshotNameOf(file)}${GOLDEN_SUFFIX}`),
    "one golden per fixture, in fixture-name order, with no orphan",
  );
  for (const golden of goldens) {
    assert.ok(golden.endsWith(GOLDEN_SUFFIX), `${golden} is a golden file`);
  }

  // --- the batch helper agrees with the per-fixture loop -------------------------------------
  const batch = snapshotFixtures(FIXTURES, GOLDENS);
  assert.equal(batch.length, fixtures.length, "the batch covers every fixture");
  for (const result of batch) {
    assert.equal(result.status, "match", snapshotMessage(result));
  }
  assert.deepEqual(
    batch.map((result) => result.name),
    fixtures.map((file) => snapshotNameOf(file)),
    "the batch is in fixture-name order",
  );

  // --- the snapshot helper renders a module and a function in code ---------------------------
  const text = snapshotModule(ADD_MODULE);
  assert.equal(
    text,
    "fn add(%a: int, %b: int) -> int {\n" +
      "  entry:\n" +
      "      add %0 = %a + %b : int\n" +
      "      return %0\n" +
      "}\n",
    "snapshotModule writes the canonical text of a module",
  );
  assert.equal(text, printModule(ADD_MODULE), "snapshotModule is printModule");
  assert.equal(snapshotFunction(ADD_MODULE.functions[0]!), text, "snapshotFunction is printFunction");
  const trip = roundTripText(text);
  assert.equal(trip.identical, true, "the rendered text round-trips");
  assert.equal(trip.printed, text);
  assert.equal(trip.path, null, "a round trip of a text has no path");
});

test("sir: a changed golden is detected and the update switch refreshes it", () => {
  const fixtures = listFixtures(FIXTURES);
  const sample = "control";
  const sampleText = readFileSync(join(FIXTURES, `${sample}.sir`), "utf8");

  // --- the switch itself: only the exact value `1` refreshes --------------------------------
  assert.equal(snapshotUpdateRequested({ [SNAPSHOT_UPDATE_ENV]: "1" }), true, "`1` refreshes");
  assert.equal(snapshotUpdateRequested({}), false, "unset does not refresh");
  assert.equal(snapshotUpdateRequested({ [SNAPSHOT_UPDATE_ENV]: "0" }), false, "`0` does not refresh");
  assert.equal(snapshotUpdateRequested({ [SNAPSHOT_UPDATE_ENV]: "true" }), false, "`true` does not refresh");
  assert.equal(snapshotUpdateRequested({ [SNAPSHOT_UPDATE_ENV]: "" }), false, "empty does not refresh");
  assert.equal(snapshotUpdateRequested({ [SNAPSHOT_UPDATE_ENV]: "yes" }), false, "`yes` does not refresh");

  withTempDir((dir) => {
    // A working copy of the goldens: the real ones under tests/fixtures are never written here.
    const goldenDir = join(dir, "goldens");
    mkdirSync(goldenDir, { recursive: true });

    // --- an empty directory: every snapshot is missing, and nothing is written ----------------
    const missing = checkSnapshot(sampleText, { dir: goldenDir, name: sample, update: false });
    assert.equal(missing.status, "missing", "a snapshot with no golden is missing");
    assert.equal(missing.expected, null, "and it has no expected text");
    assert.equal(missing.difference, null, "there is nothing to differ from");
    assert.match(snapshotMessage(missing), /no golden at /, "the message names the missing golden");
    assert.equal(listGoldens(goldenDir).length, 0, "a read-only check writes nothing");

    // --- the update switch creates it ---------------------------------------------------------
    const created = checkSnapshot(sampleText, { dir: goldenDir, name: sample, update: true });
    assert.equal(created.status, "created", "the switch creates a missing golden");
    assert.equal(readFileSync(goldenFile(goldenDir, sample), "utf8"), sampleText, "with the canonical text");
    assert.equal(
      checkSnapshot(sampleText, { dir: goldenDir, name: sample, update: false }).status,
      "match",
      "and the next read-only check matches",
    );

    // --- the whole corpus, written into the copy by the switch --------------------------------
    for (const file of fixtures) {
      const name = snapshotNameOf(file);
      const text = readFileSync(join(FIXTURES, file), "utf8");
      if (name === sample) continue;
      assert.equal(
        checkSnapshot(text, { dir: goldenDir, name, update: true }).status,
        "created",
        `${name}: the switch creates the golden`,
      );
    }
    assert.equal(listGoldens(goldenDir).length, fixtures.length, "one golden per fixture");
    assert.deepEqual(
      snapshotFixtures(FIXTURES, goldenDir).map((result) => result.status),
      fixtures.map(() => "match"),
      "the copy matches the corpus exactly",
    );

    // --- a changed golden is a mismatch, and the mismatch is read-only ------------------------
    const goldenPath = goldenFile(goldenDir, sample);
    const tampered = sampleText.replace("const %0 = 1 : int", "const %0 = 7 : int");
    assert.notEqual(tampered, sampleText, "the tampered golden really differs");
    writeFileSync(goldenPath, tampered, "utf8");

    const changed = checkSnapshot(sampleText, { dir: goldenDir, name: sample, update: false });
    assert.equal(changed.status, "mismatch", "a stale golden is a mismatch");
    assert.equal(changed.expected, tampered, "the result reports what the golden held");
    assert.equal(changed.actual, sampleText, "and what the text is");
    assert.equal(changed.difference?.line, 5, "the first differing line is named");
    assert.equal(changed.difference?.expected, "      const %0 = 7 : int", "the golden's line is quoted");
    assert.equal(changed.difference?.actual, "      const %0 = 1 : int", "the text's line is quoted");
    assert.match(snapshotMessage(changed), /line 5/, "the message names the line");
    assert.match(snapshotMessage(changed), /UPDATE_SIR_SNAPSHOTS=1/, "and says how to refresh");
    assert.equal(readFileSync(goldenPath, "utf8"), tampered, "a read-only check leaves the golden alone");

    // --- the environment switch refreshes it without an explicit `update` ---------------------
    const refreshed = checkSnapshot(sampleText, {
      dir: goldenDir,
      name: sample,
      env: { [SNAPSHOT_UPDATE_ENV]: "1" },
    });
    assert.equal(refreshed.status, "updated", "the environment switch rewrites a stale golden");
    assert.equal(refreshed.expected, tampered, "the result reports what it replaced");
    assert.equal(readFileSync(goldenPath, "utf8"), sampleText, "the golden holds the canonical text again");
    assert.equal(
      checkSnapshot(sampleText, { dir: goldenDir, name: sample, update: false }).status,
      "match",
      "and the corpus matches again",
    );

    // --- any other environment value is read-only ---------------------------------------------
    writeFileSync(goldenPath, tampered, "utf8");
    const notUpdated = checkSnapshot(sampleText, {
      dir: goldenDir,
      name: sample,
      env: { [SNAPSHOT_UPDATE_ENV]: "true" },
    });
    assert.equal(notUpdated.status, "mismatch", "a value other than `1` does not refresh");
    assert.equal(readFileSync(goldenPath, "utf8"), tampered, "and leaves the golden as it was");

    // --- an explicit `update: false` beats the environment ------------------------------------
    const forcedRead = checkSnapshot(sampleText, {
      dir: goldenDir,
      name: sample,
      update: false,
      env: { [SNAPSHOT_UPDATE_ENV]: "1" },
    });
    assert.equal(forcedRead.status, "mismatch", "an explicit false wins over the environment");
    assert.equal(readFileSync(goldenPath, "utf8"), tampered, "so nothing is written");

    // --- a fixture copy that already matches is not rewritten by the switch -------------------
    writeFileSync(goldenPath, sampleText, "utf8");
    const untouched = checkSnapshot(sampleText, { dir: goldenDir, name: sample, update: true });
    assert.equal(untouched.status, "match", "a matching golden is reported as a match, not updated");
    assert.equal(untouched.difference, null, "and has no difference");

    // --- the real goldens are untouched by all of this ----------------------------------------
    assert.equal(
      checkSnapshot(sampleText, { dir: GOLDENS, name: sample, update: false }).status,
      "match",
      "the real golden still matches the fixture",
    );
    assert.equal(
      readFileSync(goldenFile(GOLDENS, sample), "utf8"),
      sampleText,
      "the real golden still holds the fixture text",
    );
  });

  // --- a copy of the real goldens can be refreshed in place, the originals staying put --------
  withTempDir((dir) => {
    for (const golden of listGoldens(GOLDENS)) {
      copyFileSync(join(GOLDENS, golden), join(dir, golden));
    }
    const before = readFileSync(join(dir, `${sample}${GOLDEN_SUFFIX}`), "utf8");
    writeFileSync(join(dir, `${sample}${GOLDEN_SUFFIX}`), `${before}      nop\n`, "utf8");
    const stale = checkSnapshot(sampleText, { dir, name: sample, update: false });
    assert.equal(stale.status, "mismatch", "a trailing line is a mismatch");
    assert.equal(stale.difference?.expected, "      nop", "the extra golden line is quoted");
    assert.equal(stale.difference?.actual, "", "the text ends there");
    const fixed = checkSnapshot(sampleText, { dir, name: sample, update: true });
    assert.equal(fixed.status, "updated", "the copy is refreshed");
    assert.equal(readFileSync(join(dir, `${sample}${GOLDEN_SUFFIX}`), "utf8"), sampleText);
    assert.equal(
      readFileSync(goldenFile(GOLDENS, sample), "utf8"),
      sampleText,
      "the real golden was never written",
    );
  });
});

test("sir: the snapshot diff names the first line that differs", () => {
  assert.equal(firstDifference("a\nb\n", "a\nb\n"), null, "identical texts differ nowhere");
  assert.deepEqual(firstDifference("a\nb\n", "a\nc\n"), { line: 2, expected: "b", actual: "c" });
  assert.deepEqual(firstDifference("a\nb\n", "a\nb\nc\n"), { line: 3, expected: "", actual: "c" });
  assert.deepEqual(firstDifference("a\nb\nc\n", "a\nb\n"), { line: 3, expected: "c", actual: "" });
  assert.deepEqual(
    firstDifference("a\n", "a"),
    { line: 2, expected: "", actual: null },
    "a missing trailing newline is the difference",
  );
  assert.deepEqual(firstDifference("", "x\n"), { line: 1, expected: "", actual: "x" });
  assert.deepEqual(firstDifference("x\n", ""), { line: 1, expected: "x", actual: "" });
  assert.equal(firstDifference("", ""), null, "two empty texts are identical");

  // the difference of a real round trip is reported at the line it happens on
  const text = readFileSync(join(FIXTURES, "arith.sir"), "utf8");
  const trip = roundTripText(text);
  assert.equal(trip.identical, true);
  assert.equal(trip.difference, null);
  assert.equal(snapshotNameOf("tests/fixtures/sir/arith.sir"), "arith", "the name ignores the directory");
  assert.equal(snapshotNameOf("plain"), "plain", "a name without the extension is kept as it is");
});
